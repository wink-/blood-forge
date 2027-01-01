// Codemode JS API wrapping the zero-import Blood `blood_poly.wasm` kernel.
import { withArena } from './wasm_loader.mjs';
import { exportDXF, exportCutSVG } from './export_dxf.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { sliceSolid, renderSliceLayerSVG, renderSliceLayerPNG } from './slicer.mjs';
import { parseLengthMm } from './units.mjs';
import { ForgeError } from './diagnostics.mjs';
import {
  bindMechanisms,
  gearProfileData,
  rackProfileData,
  createSpurGearSolid,
  createGearRackSolid,
  createHelicalSpringSolid,
} from './mechanisms.mjs';
import {
  Frame3D,
  Workplane,
  Port,
  pathFillet3D,
  mat4Det3,
  mat4Mul,
  mat4Translation,
  mat4RotationAxisAngle,
} from './frame3d.mjs';

function _poParseLen(val, label, { allowZero = false } = {}) {
  let mm;
  try {
    mm = parseLengthMm(val, NaN);
  } catch (err) {
    throw new ForgeError(err?.code || 'INPUT_UNIT_PARSE', `${label}: ${err.message}`, { fix: err?.fix });
  }
  if (!Number.isFinite(mm) || (allowZero ? mm < 0 : mm <= 0)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `${label} must be ${allowZero ? '>= 0' : '> 0'} mm or a valid length string (got ${JSON.stringify(val)}).`);
  }
  return mm;
}

function _poParseSignedLen(val, label) {
  let mm;
  try {
    const input = typeof val === 'string'
      ? val.trim().replace(/^([+-]?\d+)-(\d+\s*\/\s*\d+)/, '$1 $2')
      : val;
    mm = parseLengthMm(input, NaN);
  } catch (err) {
    throw new Error(`${label}: ${err.message}`);
  }
  if (!Number.isFinite(mm)) {
    throw new Error(`${label} must be a finite number (mm) or valid length string (got ${JSON.stringify(val)}).`);
  }
  return mm === 0 ? 0 : mm;
}

function _poParsePt3(pt, label = 'point') {
  if (!(Array.isArray(pt) || ArrayBuffer.isView(pt)) || pt.length !== 3) {
    throw new Error(`${label} must be a 3-element [x, y, z] array (got ${JSON.stringify(pt)}).`);
  }
  return [
    _poParseSignedLen(pt[0], `${label}[0]`),
    _poParseSignedLen(pt[1], `${label}[1]`),
    _poParseSignedLen(pt[2], `${label}[2]`),
  ];
}

function _poParseAxis3(axis, label = 'axis') {
  if (typeof axis === 'string') {
    const k = axis.trim().toLowerCase();
    if (k === 'x') return [1, 0, 0];
    if (k === 'y') return [0, 1, 0];
    if (k === 'z') return [0, 0, 1];
    throw new Error(`Invalid ${label} "${axis}". Use 'x', 'y', 'z', or [ax, ay, az].`);
  }
  if (!(Array.isArray(axis) || ArrayBuffer.isView(axis)) || axis.length !== 3) {
    throw new Error(`Invalid ${label}: expected 'x'|'y'|'z' or a 3-element vector.`);
  }
  const x = Number(axis[0]), y = Number(axis[1]), z = Number(axis[2]);
  const len = Math.hypot(x, y, z);
  if (!Number.isFinite(len) || len <= 1e-12) {
    throw new Error(`Invalid ${label}: must be a non-zero finite vector.`);
  }
  return [x / len, y / len, z / len];
}

function _poCheckCount(count, label) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`${label} must be an integer >= 1 (got ${JSON.stringify(count)}).`);
  }
}

function _poMirrorMatrix(plane = 'x') {
  let normal;
  let origin = [0, 0, 0];
  if (typeof plane === 'string') {
    const k = plane.trim().toLowerCase();
    if (k === 'x' || k === 'yz') normal = [1, 0, 0];
    else if (k === 'y' || k === 'xz') normal = [0, 1, 0];
    else if (k === 'z' || k === 'xy') normal = [0, 0, 1];
    else throw new Error(`Unknown mirror plane "${plane}". Use 'x'|'yz', 'y'|'xz', 'z'|'xy', or { normal, origin? }.`);
  } else if (plane && typeof plane === 'object' && plane.normal !== undefined) {
    normal = _poParseAxis3(plane.normal, 'mirror plane normal');
    if (plane.origin !== undefined && plane.origin !== null) {
      origin = _poParsePt3(plane.origin, 'mirror plane origin');
    }
  } else {
    throw new Error(`Invalid mirror plane "${String(plane)}". Use 'x'|'yz', 'y'|'xz', 'z'|'xy', or { normal, origin? }.`);
  }
  const nx = normal[0], ny = normal[1], nz = normal[2];
  const d = 2 * (nx * origin[0] + ny * origin[1] + nz * origin[2]);
  return [
    1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * nz, d * nx,
    -2 * ny * nx, 1 - 2 * ny * ny, -2 * ny * nz, d * ny,
    -2 * nz * nx, -2 * nz * ny, 1 - 2 * nz * nz, d * nz,
    0, 0, 0, 1,
  ];
}

function _poCsBboxDisjoint(a, b, tol = 1e-6) {
  return (
    a.max[0] < b.min[0] - tol || b.max[0] < a.min[0] - tol ||
    a.max[1] < b.min[1] - tol || b.max[1] < a.min[1] - tol
  );
}

function _poScaleCs(cs, scaleSpec, CsCtor, label) {
  let sx, sy;
  if (Array.isArray(scaleSpec) || ArrayBuffer.isView(scaleSpec)) {
    if (scaleSpec.length < 2) throw new Error(`${label} scale array must have 2 elements [sx, sy].`);
    sx = Number(scaleSpec[0]);
    sy = Number(scaleSpec[1]);
  } else {
    sx = Number(scaleSpec);
    sy = sx;
  }
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx === 0 || sy === 0) {
    throw new Error(`${label} scale must be non-zero finite number(s) (got ${JSON.stringify(scaleSpec)}).`);
  }
  const xy = cs.xy.slice();
  for (let i = 0; i < xy.length; i += 2) {
    xy[i] *= sx;
    xy[i + 1] *= sy;
  }
  if (sx * sy < 0) {
    const nv = Math.floor(xy.length / 2);
    for (let r = 0; r < cs.offsets.length; r++) {
      const s = cs.offsets[r];
      const e = r + 1 < cs.offsets.length ? cs.offsets[r + 1] : nv;
      for (let i = s, j = e - 1; i < j; i++, j--) {
        const tx = xy[i * 2], ty = xy[i * 2 + 1];
        xy[i * 2] = xy[j * 2]; xy[i * 2 + 1] = xy[j * 2 + 1];
        xy[j * 2] = tx; xy[j * 2 + 1] = ty;
      }
    }
  }
  return new CsCtor(xy, cs.offsets.slice());
}

function _poCloneMetaVal(val) {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(Number);
  if (ArrayBuffer.isView(val)) return Array.from(val, Number);
  return undefined;
}

function _poCloneProfile2D(prof) {
  if (!prof || !prof.xy || !prof.offsets) return undefined;
  return { xy: prof.xy.slice(), offsets: prof.offsets.slice() };
}

function _poRingSignedArea2(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return a;
}

function normalizeRings(rings) {
  // Accepts [{xy, offsets}] (CrossSection), or array of [[x,y], ...] rings, or single ring [[x,y], ...]
  if (rings && rings.xy && rings.offsets) return rings;
  const list = Array.isArray(rings[0]?.[0]) ? rings : [rings];
  const xy = [];
  const offsets = [];
  for (const ring of list) {
    if (!ring || ring.length < 3) continue;
    offsets.push(xy.length / 2);
    for (const p of ring) {
      xy.push(Number(p[0]), Number(p[1]));
    }
  }
  return { xy: Float64Array.from(xy), offsets: Uint32Array.from(offsets) };
}

function _polyResolveFastener(catalog, spec) {
  const fMap = catalog?.fasteners || {};
  if (typeof spec === 'string') {
    const raw = spec.trim().toLowerCase();
    const norm = raw
      .replace(/^#/, 'sae_')
      .replace(/^(\d+)\/(\d+)$/, 'sae_$1_$2')
      .replace(/\./g, '_')
      .replace(/[-\s]+/g, '_');
    const found = fMap[raw] || fMap[norm];
    if (!found) {
      throw new Error(`Unknown fastener "${spec}". Valid: ${Object.keys(fMap).join(', ')}`);
    }
    return found;
  }
  if (spec && typeof spec === 'object') {
    if (spec.fastener && typeof spec.fastener === 'string') {
      return { ..._polyResolveFastener(catalog, spec.fastener), ...spec };
    }
    return spec;
  }
  const fallback = fMap.m3;
  if (fallback) return fallback;
  return { name: 'M3', nominalMm: 3.0, clearanceMm: 3.4, closeClearanceMm: 3.2, tapDrillMm: 2.5, headDiaMm: 5.8, headHeightMm: 3.2, cskDiaMm: 6.4, cskAngleDeg: 90, hexNutAfMm: 5.7, hexNutThickMm: 2.6, insertOdMm: 4.6, insertDepthMm: 5.7 };
}

export function createPolyApi(ex, Catalog = null, stiff = null) {
  const earcut = (coords, holes = null, dim = 2) => withArena(ex, (a) => {
    const cArr = coords instanceof Float64Array ? coords : Float64Array.from(coords);
    const hArr = holes && holes.length ? (holes instanceof Uint32Array ? holes : Uint32Array.from(holes)) : new Uint32Array(0);
    const nVerts = Math.floor(cArr.length / dim);
    if (nVerts < 3) return [];
    const maxIndices = Math.max(12, nVerts * 9);
    const cIn = a.f64In(cArr);
    const hIn = a.u32In(hArr);
    const out = a.u32Out(maxIndices);
    const count = ex.poly_earcut_f64(cIn.ptr, cIn.len, hIn.ptr, hIn.len, dim >>> 0, out.ptr, out.len) >>> 0;
    return Array.from(out.read(count));
  });

  const deviation = (coords, holes, dim, tris) => withArena(ex, (a) => {
    const cIn = a.f64In(coords);
    const hIn = a.u32In(holes && holes.length ? holes : new Uint32Array(0));
    const tIn = a.u32In(tris);
    return ex.poly_deviation_f64(cIn.ptr, cIn.len, hIn.ptr, hIn.len, dim >>> 0, tIn.ptr, tIn.len);
  });

  function callCsOut(fn, initXyCap = 2048, initOffCap = 64) {
    let xyCap = initXyCap;
    let offCap = initOffCap;
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = withArena(ex, (a) => {
        const outXy = a.f64Out(xyCap);
        const outOff = a.u32Out(offCap);
        const counts = a.u32Out(2);
        const ok = fn(a, outXy, outOff, counts) >>> 0;
        const [needXy, needOff] = counts.read(2);
        if (ok === 1) {
          return { ok: true, xy: outXy.read(needXy), offsets: outOff.read(needOff) };
        }
        return { ok: false, needXy, needOff };
      });
      if (res.ok) return new CrossSection(res.xy, res.offsets);
      xyCap = Math.max(xyCap * 2, res.needXy + 16);
      offCap = Math.max(offCap * 2, res.needOff + 8);
    }
    throw new Error('CrossSection buffer expansion exceeded retries');
  }

  function callMeshOut(fn, initV = 4096 * 3, initT = 8192 * 3) {
    let vCap = initV;
    let tCap = initT;
    for (let attempt = 0; attempt < 6; attempt++) {
      const res = withArena(ex, (a) => {
        const outV = a.f64Out(vCap);
        const outT = a.u32Out(tCap);
        const counts = a.u32Out(2);
        const ok = fn(a, outV, outT, counts) >>> 0;
        const [needV, needT] = counts.read(2);
        if (ok === 1) {
          return { ok: true, verts: outV.read(needV), tris: outT.read(needT) };
        }
        return { ok: false, needV, needT };
      });
      if (res.ok) return new Solid(res.verts, res.tris);
      vCap = Math.max(vCap * 2, res.needV + 64);
      tCap = Math.max(tCap * 2, res.needT + 64);
    }
    throw new Error('Solid mesh buffer expansion exceeded retries');
  }

  class CrossSection {
    constructor(xy, offsets) {
      this.xy = xy instanceof Float64Array ? xy : Float64Array.from(xy);
      this.offsets = offsets instanceof Uint32Array ? offsets : Uint32Array.from(offsets);
    }
    static from(rings) {
      const n = normalizeRings(rings);
      return new CrossSection(n.xy, n.offsets);
    }
    static rect(w, h, centered = true) {
      const x0 = centered ? -w / 2 : 0;
      const y0 = centered ? -h / 2 : 0;
      return new CrossSection([x0, y0, x0 + w, y0, x0 + w, y0 + h, x0, y0 + h], [0]);
    }
    static circle(r, segs = 32) {
      const xy = new Float64Array(segs * 2);
      for (let i = 0; i < segs; i++) {
        const a = (Math.PI * 2 * i) / segs;
        xy[i * 2] = r * Math.cos(a);
        xy[i * 2 + 1] = r * Math.sin(a);
      }
      return new CrossSection(xy, [0]);
    }
    static roundedRect(w, h, r, arcSegs = 6, centered = true) {
      const rr = Math.max(0, Math.min(r, Math.min(w, h) * 0.5 - 1e-4));
      if (rr < 1e-6) return CrossSection.rect(w, h, centered);
      const x0 = centered ? -w / 2 : 0;
      const y0 = centered ? -h / 2 : 0;
      const x1 = x0 + w;
      const y1 = y0 + h;
      const cxs = [x1 - rr, x1 - rr, x0 + rr, x0 + rr];
      const cys = [y0 + rr, y1 - rr, y1 - rr, y0 + rr];
      const a0s = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
      const xy = [];
      for (let c = 0; c < 4; c++) {
        for (let k = 0; k <= arcSegs; k++) {
          const a = a0s[c] + (Math.PI / 2) * (k / arcSegs);
          xy.push(cxs[c] + rr * Math.cos(a), cys[c] + rr * Math.sin(a));
        }
      }
      return new CrossSection(xy, [0]);
    }
    static slot(len, width, arcSegs = 10) {
      const r = width * 0.5;
      const half = Math.max(0, len * 0.5 - r);
      const xy = [];
      for (let k = 0; k <= arcSegs; k++) {
        const a = -Math.PI / 2 + Math.PI * (k / arcSegs);
        xy.push(half + r * Math.cos(a), r * Math.sin(a));
      }
      for (let k = 0; k <= arcSegs; k++) {
        const a = Math.PI / 2 + Math.PI * (k / arcSegs);
        xy.push(-half + r * Math.cos(a), r * Math.sin(a));
      }
      return new CrossSection(xy, [0]);
    }
    static teardrop(r, overhangDeg = 45, segs = 24) {
      const rr = Math.max(1e-3, Number(r) || 1);
      const phi = (Math.max(20, Math.min(75, Number(overhangDeg) || 45)) * Math.PI) / 180;
      const aStart = Math.PI - phi;
      const aEnd = 2 * Math.PI + phi;
      const nArc = Math.max(8, Math.round(Number(segs) || 24));
      const xy = [];
      for (let i = 0; i <= nArc; i++) {
        const a = aStart + ((aEnd - aStart) * i) / nArc;
        xy.push(rr * Math.cos(a), rr * Math.sin(a));
      }
      xy.push(0, rr / Math.sin(phi));
      return new CrossSection(xy, [0]);
    }
    static involuteGear(opts = {}) {
      return CrossSection.from(gearProfileData(ex, opts).profile);
    }
    static gearRack(opts = {}) {
      return CrossSection.from(rackProfileData(ex, opts).profile);
    }
    translate(tx, ty) {
      const xy = this.xy.slice();
      for (let i = 0; i < xy.length; i += 2) { xy[i] += tx; xy[i + 1] += ty; }
      return new CrossSection(xy, this.offsets.slice());
    }
    rotate(deg) {
      const rad = (deg * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const xy = this.xy.slice();
      for (let i = 0; i < xy.length; i += 2) {
        const x = xy[i], y = xy[i + 1];
        xy[i] = x * c - y * s;
        xy[i + 1] = x * s + y * c;
      }
      return new CrossSection(xy, this.offsets.slice());
    }
    offset(delta, joinType = 'miter', miterLimit = 2.0, arcSegs = 6) {
      const jt = joinType === 'round' ? 1 : joinType === 'bevel' ? 2 : 0;
      return callCsOut((a, outXy, outOff, counts) => {
        const xIn = a.f64In(this.xy);
        const oIn = a.u32In(this.offsets);
        return ex.poly_offset_2d(
          xIn.ptr, xIn.len, oIn.ptr, oIn.len,
          delta, jt, miterLimit, arcSegs >>> 0,
          outXy.ptr, outXy.len, outOff.ptr, outOff.len, counts.ptr, counts.len,
        );
      }, Math.max(512, this.xy.length * 4), Math.max(32, this.offsets.length * 2));
    }
    boolean(op, other) {
      const code = op === 'union' ? 0 : op === 'difference' ? 1 : 2;
      const b = other instanceof CrossSection ? other : CrossSection.from(other);
      return callCsOut((a, outXy, outOff, counts) => {
        const ax = a.f64In(this.xy);
        const ao = a.u32In(this.offsets);
        const bx = a.f64In(b.xy);
        const bo = a.u32In(b.offsets);
        return ex.poly_boolean_2d(
          code, ax.ptr, ax.len, ao.ptr, ao.len, bx.ptr, bx.len, bo.ptr, bo.len,
          outXy.ptr, outXy.len, outOff.ptr, outOff.len, counts.ptr, counts.len,
        );
      }, Math.max(1024, (this.xy.length + b.xy.length) * 6), Math.max(32, (this.offsets.length + b.offsets.length) * 4));
    }
    union(other) { return this.boolean('union', other); }
    subtract(other) { return this.boolean('difference', other); }
    intersect(other) { return this.boolean('intersection', other); }
    isEmpty() { return this.offsets.length === 0 || this.xy.length < 6; }
    kerfCompensate(kerf = 0, opts = {}) {
      const jt = opts.joinType === 'round' ? 1 : opts.joinType === 'bevel' ? 2 : 0;
      const dbRaw = opts.dogbone ?? 'none';
      const dbMode = dbRaw === 'dogbone' || dbRaw === 1 ? 1
        : (dbRaw === 'tbone_x' || dbRaw === 2 ? 2 : (dbRaw === 'tbone_y' || dbRaw === 3 ? 3 : 0));
      const toolR = Number(opts.toolRadius ?? 0);
      const miterLimit = Number(opts.miterLimit ?? 2.0);
      const arcSegs = (opts.arcSegs ?? 6) >>> 0;
      let xyCap = Math.max(512, this.xy.length * 6);
      let offCap = Math.max(32, this.offsets.length * 2 + 8);
      for (let attempt = 0; attempt < 5; attempt++) {
        const res = withArena(ex, (a) => {
          const xIn = a.f64In(this.xy);
          const oIn = a.u32In(this.offsets);
          const outXy = a.f64Out(xyCap);
          const outOff = a.u32Out(offCap);
          const counts = a.u32Out(3);
          const ok = ex.poly_kerf_compensate_2d(
            xIn.ptr, xIn.len, oIn.ptr, oIn.len,
            Number(kerf) || 0, toolR, dbMode >>> 0, jt >>> 0, miterLimit, arcSegs,
            outXy.ptr, outXy.len, outOff.ptr, outOff.len, counts.ptr, counts.len,
          ) >>> 0;
          const [needXy, needOff, relieved] = counts.read(3);
          if (ok === 1) {
            return { ok: true, xy: outXy.read(needXy), offsets: outOff.read(needOff), relieved };
          }
          return { ok: false, needXy, needOff };
        });
        if (res.ok) {
          const out = new CrossSection(res.xy, res.offsets);
          out.cornersRelieved = res.relieved;
          return out;
        }
        xyCap = Math.max(xyCap * 2, res.needXy + 64);
        offCap = Math.max(offCap * 2, res.needOff + 16);
      }
      throw new Error('CrossSection.kerfCompensate buffer expansion exceeded retries');
    }
    addDogbones(toolRadius, mode = 'dogbone', opts = {}) {
      return this.kerfCompensate(0, { ...opts, toolRadius, dogbone: mode });
    }
    applyDogbones(toolRadius, mode = 'dogbone', opts = {}) {
      return this.kerfCompensate(0, { toolRadius, dogbone: mode, ...opts });
    }
    bbox() {
      if (this.isEmpty()) {
        return { min: [0, 0], max: [0, 0], size: [0, 0], center: [0, 0] };
      }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < this.xy.length; i += 2) {
        const x = this.xy[i], y = this.xy[i + 1];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      return {
        min: [minX, minY],
        max: [maxX, maxY],
        size: [maxX - minX, maxY - minY],
        center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5],
      };
    }
    toDXF(opts = {}) { return exportDXF(this, opts, _polyApiRef); }
    toSVG(opts = {}) { return exportCutSVG(this, opts, _polyApiRef); }
    extrude(height, opts = {}) {
      if (!(Number.isFinite(height) && height > 0)) {
        throw new Error(`CrossSection.extrude height must be > 0 (got ${height})`);
      }
      if (this.isEmpty()) {
        throw new Error('CrossSection.extrude called on an empty CrossSection (an inward offset may have collapsed the profile to nothing).');
      }
      const { divisions = 1, twistDeg = 0, scaleX = 1, scaleY = 1 } = opts;
      const out = callMeshOut((a, outV, outT, counts) => {
        const xIn = a.f64In(this.xy);
        const oIn = a.u32In(this.offsets);
        return ex.poly_extrude(
          xIn.ptr, xIn.len, oIn.ptr, oIn.len,
          height, divisions >>> 0, twistDeg, scaleX, scaleY,
          outV.ptr, outV.len, outT.ptr, outT.len, counts.ptr, counts.len,
        );
      }, Math.max(1024, this.xy.length * (divisions + 2) * 3), Math.max(1024, this.xy.length * (divisions + 2) * 6));
      if (Math.abs(Number(twistDeg) || 0) < 1e-9 && Math.abs((Number(scaleX) || 1) - 1) < 1e-9 && Math.abs((Number(scaleY) || 1) - 1) < 1e-9) {
        out._profile2D = _poCloneProfile2D(this);
      }
      return out;
    }
    revolve(segs = 48, deg = 360) {
      if (this.isEmpty()) {
        throw new Error('CrossSection.revolve called on an empty CrossSection (an inward offset may have collapsed the profile to nothing).');
      }
      return callMeshOut((a, outV, outT, counts) => {
        const xIn = a.f64In(this.xy);
        const oIn = a.u32In(this.offsets);
        return ex.poly_revolve(
          xIn.ptr, xIn.len, oIn.ptr, oIn.len, segs >>> 0, deg,
          outV.ptr, outV.len, outT.ptr, outT.len, counts.ptr, counts.len,
        );
      }, Math.max(1024, this.xy.length * (segs + 2) * 3), Math.max(1024, this.xy.length * (segs + 2) * 6));
    }
    sweep(pathPoints, opts = {}) {
      if (this.isEmpty()) {
        throw new Error('CrossSection.sweep called on an empty CrossSection.');
      }
      if (!Array.isArray(pathPoints)) {
        throw new Error('CrossSection.sweep pathPoints must be an array of [x, y, z] points.');
      }
      const o = opts && typeof opts === 'object' ? opts : {};
      const closed = Boolean(o.closed);
      const minPts = closed ? 3 : 2;
      let pts = pathPoints.map((p, i) => _poParsePt3(p, `pathPoints[${i}]`));
      if (pts.length < minPts) {
        throw new Error(`CrossSection.sweep requires at least ${minPts} path points${closed ? ' for a closed loop' : ''} (got ${pts.length}).`);
      }
      const bendR = o.bendRadius !== undefined && o.bendRadius !== null && o.bendRadius !== ''
        ? _poParseLen(o.bendRadius, 'CrossSection.sweep bendRadius', { allowZero: true })
        : 0;
      if (bendR > 0) {
        pts = pathFillet3D(pts, bendR, o.bendSegs ?? 8, { closed });
      }
      if (pts.length < minPts) {
        throw new Error(`CrossSection.sweep requires at least ${minPts} distinct path points after filtering/filleting (got ${pts.length}).`);
      }
      const twistDeg = Number(o.twistDeg ?? 0);
      const scaleX = Number(o.scaleX ?? 1);
      const scaleY = Number(o.scaleY ?? 1);
      const miterLimit = Number(o.miterLimit ?? 2.5);
      if (!Number.isFinite(twistDeg) || !Number.isFinite(scaleX) || !Number.isFinite(scaleY) || !Number.isFinite(miterLimit)) {
        throw new Error('CrossSection.sweep options twistDeg, scaleX, scaleY, and miterLimit must be finite numbers.');
      }
      const flatPath = new Float64Array(pts.length * 3);
      for (let i = 0; i < pts.length; i++) {
        flatPath[i * 3] = pts[i][0];
        flatPath[i * 3 + 1] = pts[i][1];
        flatPath[i * 3 + 2] = pts[i][2];
      }
      const flags = closed ? 1 : 0;
      const out = callMeshOut((a, outV, outT, counts) => {
        const xIn = a.f64In(this.xy);
        const oIn = a.u32In(this.offsets);
        const pIn = a.f64In(flatPath);
        return ex.poly_sweep_3d(
          xIn.ptr, xIn.len, oIn.ptr, oIn.len, pIn.ptr, pIn.len,
          flags >>> 0, twistDeg, scaleX, scaleY, miterLimit,
          outV.ptr, outV.len, outT.ptr, outT.len, counts.ptr, counts.len,
        );
      }, Math.max(1024, this.xy.length * (pts.length + 2) * 3), Math.max(1024, this.xy.length * (pts.length + 2) * 6));
      if (out.isEmpty()) {
        throw new Error('CrossSection.sweep produced an empty mesh (check path points, twist/scale, and bendRadius).');
      }
      return o.meta ? out.withMeta(o.meta) : out;
    }
    linearPattern(count, dx, dy = 0) {
      _poCheckCount(count, 'CrossSection.linearPattern count');
      const sx = _poParseSignedLen(dx, 'CrossSection.linearPattern dx');
      const sy = _poParseSignedLen(dy, 'CrossSection.linearPattern dy');
      if (this.isEmpty()) return new CrossSection(new Float64Array(0), new Uint32Array(0));
      const copies = [];
      for (let i = 0; i < count; i++) {
        copies.push(this.translate(sx * i, sy * i));
      }
      return _poCombineCrossSections(copies);
    }
    circularPattern(count, radius = 0, startDeg = 0, spanDeg = 360, opts = {}) {
      _poCheckCount(count, 'CrossSection.circularPattern count');
      const r = _poParseSignedLen(radius, 'CrossSection.circularPattern radius');
      const start = Number(startDeg);
      const span = Number(spanDeg);
      if (!Number.isFinite(start) || !Number.isFinite(span)) {
        throw new Error('CrossSection.circularPattern startDeg and spanDeg must be finite numbers.');
      }
      if (this.isEmpty()) return new CrossSection(new Float64Array(0), new Uint32Array(0));
      const o = opts && typeof opts === 'object' ? opts : {};
      const cx = o.center ? _poParseSignedLen(o.center[0], 'center[0]') : 0;
      const cy = o.center ? _poParseSignedLen(o.center[1], 'center[1]') : 0;
      const rotate = o.rotate !== false;
      const step = Math.abs(span - 360) < 1e-6 ? 360 / count : (count > 1 ? span / (count - 1) : 0);
      const copies = [];
      for (let i = 0; i < count; i++) {
        const deg = start + step * i;
        if (r !== 0) {
          if (rotate) {
            copies.push(this.translate(r, 0).rotate(deg).translate(cx, cy));
          } else {
            const rad = (deg * Math.PI) / 180;
            copies.push(this.translate(cx + r * Math.cos(rad), cy + r * Math.sin(rad)));
          }
        } else if (rotate) {
          copies.push(cx === 0 && cy === 0 ? this.rotate(deg) : this.translate(-cx, -cy).rotate(deg).translate(cx, cy));
        } else {
          copies.push(new CrossSection(this.xy.slice(), this.offsets.slice()));
        }
      }
      return _poCombineCrossSections(copies);
    }
    mirror(axis = 'x') {
      const key = String(axis ?? 'x').trim().toLowerCase();
      let flipX = false;
      if (key === 'x' || key === 'yz') flipX = true;
      else if (key === 'y' || key === 'xz') flipX = false;
      else throw new Error(`Unknown CrossSection.mirror axis "${axis}". Use 'x'|'yz' or 'y'|'xz'.`);
      const xy = this.xy.slice();
      for (let i = 0; i < xy.length; i += 2) {
        if (flipX) xy[i] = xy[i] === 0 ? 0 : -xy[i];
        else xy[i + 1] = xy[i + 1] === 0 ? 0 : -xy[i + 1];
      }
      const nv = Math.floor(xy.length / 2);
      for (let r = 0; r < this.offsets.length; r++) {
        const s = this.offsets[r];
        const e = r + 1 < this.offsets.length ? this.offsets[r + 1] : nv;
        for (let i = s, j = e - 1; i < j; i++, j--) {
          const tx = xy[i * 2], ty = xy[i * 2 + 1];
          xy[i * 2] = xy[j * 2]; xy[i * 2 + 1] = xy[j * 2 + 1];
          xy[j * 2] = tx; xy[j * 2 + 1] = ty;
        }
      }
      return new CrossSection(xy, this.offsets.slice());
    }
  }

  function _poCombineCrossSections(list) {
    if (list.length === 0) return new CrossSection(new Float64Array(0), new Uint32Array(0));
    if (list.length === 1) return list[0];
    const items = list.map((cs) => ({ cs, bb: cs.bbox() }));
    let anyOverlap = false;
    for (let i = 0; i < items.length && !anyOverlap; i++) {
      for (let j = i + 1; j < items.length; j++) {
        if (!_poCsBboxDisjoint(items[i].bb, items[j].bb, 1e-6)) {
          anyOverlap = true;
          break;
        }
      }
    }
    if (!anyOverlap) {
      let xyLen = 0;
      let offLen = 0;
      for (const { cs } of items) {
        xyLen += cs.xy.length;
        offLen += cs.offsets.length;
      }
      const xy = new Float64Array(xyLen);
      const offsets = new Uint32Array(offLen);
      let xPos = 0, oPos = 0, vBase = 0;
      for (const { cs } of items) {
        xy.set(cs.xy, xPos);
        for (let r = 0; r < cs.offsets.length; r++) {
          offsets[oPos + r] = cs.offsets[r] + vBase;
        }
        xPos += cs.xy.length;
        oPos += cs.offsets.length;
        vBase += Math.floor(cs.xy.length / 2);
      }
      return new CrossSection(xy, offsets);
    }
    let acc = list[0];
    for (let i = 1; i < list.length; i++) {
      acc = acc.union(list[i]);
    }
    return acc;
  }

  function normalizeFeaMembers(value) {
    if (value === null || value === undefined) return [];
    const list = Array.isArray(value) ? value : [value];
    const out = [];
    const seen = new Set();
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out;
  }

  function normalizeSolidRole(value) {
    if (value === null || value === undefined || value === '') return undefined;
    const r = String(value).trim().toLowerCase();
    if (!r || r === 'part') return undefined;
    return r;
  }

  function inferSharedRole(list) {
    if (!list || list.length === 0) return undefined;
    const first = normalizeSolidRole(list[0]?.role);
    for (let i = 1; i < list.length; i++) {
      if (normalizeSolidRole(list[i]?.role) !== first) return undefined;
    }
    return first;
  }

  function mergeSolidMeta(base, override) {
    if (!override) return base;
    const merged = { ...base, ...override };
    if (override.feaMember !== undefined && override.feaMembers === undefined) {
      delete merged.feaMembers;
    }
    if (override.role !== undefined) {
      const normRole = normalizeSolidRole(override.role);
      if (normRole) merged.role = normRole;
      else delete merged.role;
    }
    return merged;
  }

  class Solid {
    constructor(verts, tris, meta = {}) {
      this.verts = verts instanceof Float64Array ? verts : Float64Array.from(verts);
      this.tris = tris instanceof Uint32Array ? tris : Uint32Array.from(tris);
      this.name = meta.name || 'solid';
      this.color = meta.color || [0.68, 0.72, 0.78];
      this.roughness = meta.roughness ?? 0.45;
      this.metalness = meta.metalness ?? 0.05;
      this.material = meta.material || 'generic';
      if (meta.slicerMeta) this.slicerMeta = { ...meta.slicerMeta };
      if (meta.modifierInfo) this.modifierInfo = { ...meta.modifierInfo };
      if (Array.isArray(meta.modifierHistory) && meta.modifierHistory.length > 0) {
        this.modifierHistory = meta.modifierHistory.map((m) => ({ ...m }));
      }
      const feaList = normalizeFeaMembers(meta.feaMembers !== undefined ? meta.feaMembers : meta.feaMember);
      if (feaList.length > 0) this.feaMembers = feaList;
      const role = normalizeSolidRole(meta.role);
      if (role) this.role = role;
      const pullAxis = _poCloneMetaVal(meta.pullAxis);
      if (pullAxis !== undefined) this.pullAxis = pullAxis;
      const printOrient = _poCloneMetaVal(meta.printOrient);
      if (printOrient !== undefined) this.printOrient = printOrient;
      const explodeDir = _poCloneMetaVal(meta.explodeDir);
      if (explodeDir !== undefined) this.explodeDir = explodeDir;
      if (meta.bought !== undefined) this.bought = Boolean(meta.bought);
      if (meta.designation !== undefined && meta.designation !== '') this.designation = String(meta.designation);
      if (meta.colorName !== undefined && meta.colorName !== '') this.colorName = String(meta.colorName);
      if (meta.gearMeta && typeof meta.gearMeta === 'object') this.gearMeta = { ...meta.gearMeta };
      if (meta.rackMeta && typeof meta.rackMeta === 'object') this.rackMeta = { ...meta.rackMeta };
      if (meta.springMeta && typeof meta.springMeta === 'object') this.springMeta = { ...meta.springMeta };
    }
    withMeta(meta = {}) {
      const m = meta || {};
      const mergedSlicer = m.slicerMeta !== undefined
        ? (m.slicerMeta ? { ...(this.slicerMeta || {}), ...m.slicerMeta } : undefined)
        : this.slicerMeta;
      const mergedModifier = m.modifierInfo !== undefined ? m.modifierInfo : this.modifierInfo;
      const mergedHistory = m.modifierHistory !== undefined ? m.modifierHistory : this.modifierHistory;
      const hasFeaOverride = m.feaMembers !== undefined || m.feaMember !== undefined;
      const mergedFea = hasFeaOverride
        ? normalizeFeaMembers(m.feaMembers !== undefined ? m.feaMembers : m.feaMember)
        : normalizeFeaMembers(this.feaMembers);
      const mergedRole = m.role !== undefined
        ? normalizeSolidRole(m.role)
        : normalizeSolidRole(this.role);
      const mergedPullAxis = m.pullAxis !== undefined ? _poCloneMetaVal(m.pullAxis) : _poCloneMetaVal(this.pullAxis);
      const mergedPrintOrient = m.printOrient !== undefined ? _poCloneMetaVal(m.printOrient) : _poCloneMetaVal(this.printOrient);
      const mergedExplodeDir = m.explodeDir !== undefined ? _poCloneMetaVal(m.explodeDir) : _poCloneMetaVal(this.explodeDir);
      const mergedBought = m.bought !== undefined ? Boolean(m.bought) : this.bought;
      const mergedDesignation = m.designation !== undefined ? m.designation : this.designation;
      const mergedColorName = m.colorName !== undefined ? m.colorName : this.colorName;
      const mergedGearMeta = m.gearMeta !== undefined ? m.gearMeta : this.gearMeta;
      const mergedRackMeta = m.rackMeta !== undefined ? m.rackMeta : this.rackMeta;
      const mergedSpringMeta = m.springMeta !== undefined ? m.springMeta : this.springMeta;
      const out = new Solid(this.verts, this.tris, {
        name: m.name ?? this.name,
        color: m.color ?? this.color,
        roughness: m.roughness ?? this.roughness,
        metalness: m.metalness ?? this.metalness,
        material: m.material ?? this.material,
        ...(mergedSlicer ? { slicerMeta: mergedSlicer } : {}),
        ...(mergedModifier ? { modifierInfo: mergedModifier } : {}),
        ...(Array.isArray(mergedHistory) && mergedHistory.length > 0 ? { modifierHistory: mergedHistory } : {}),
        ...(mergedFea.length > 0 ? { feaMembers: mergedFea } : {}),
        ...(mergedRole ? { role: mergedRole } : {}),
        ...(mergedPullAxis !== undefined ? { pullAxis: mergedPullAxis } : {}),
        ...(mergedPrintOrient !== undefined ? { printOrient: mergedPrintOrient } : {}),
        ...(mergedExplodeDir !== undefined ? { explodeDir: mergedExplodeDir } : {}),
        ...(mergedBought !== undefined ? { bought: mergedBought } : {}),
        ...(mergedDesignation !== undefined ? { designation: mergedDesignation } : {}),
        ...(mergedColorName !== undefined ? { colorName: mergedColorName } : {}),
        ...(mergedGearMeta ? { gearMeta: mergedGearMeta } : {}),
        ...(mergedRackMeta ? { rackMeta: mergedRackMeta } : {}),
        ...(mergedSpringMeta ? { springMeta: mergedSpringMeta } : {}),
      });
      if (this._profile2D && m._profile2D !== null) {
        out._profile2D = _poCloneProfile2D(this._profile2D);
      }
      return out;
    }
    withSlicerMeta(slicerMeta) {
      return this.withMeta({ slicerMeta: slicerMeta ? { ...slicerMeta } : null });
    }
    static box(sx, sy, sz, centered = true, meta = {}) {
      const s = CrossSection.rect(sx, sz, centered).extrude(sy);
      const out = centered ? s.translate(0, -sy * 0.5, 0) : s;
      return out.withMeta(meta);
    }
    static spurGear(opts = {}) {
      return createSpurGearSolid({ CrossSection, Solid }, opts);
    }
    static gearRack(opts = {}) {
      return createGearRackSolid({ CrossSection, Solid }, opts);
    }
    static helicalSpring(opts = {}) {
      return createHelicalSpringSolid({ CrossSection, Solid }, opts);
    }
    static cylinder(height, rBot, rTop = rBot, segs = 32, centered = false, meta = {}) {
      const y0 = centered ? -height * 0.5 : 0;
      const y1 = y0 + height;
      const pts = [];
      pts.push([0, y0]);
      if (rBot > 1e-6) pts.push([rBot, y0]);
      if (rTop > 1e-6) pts.push([rTop, y1]);
      pts.push([0, y1]);
      return CrossSection.from(pts).revolve(segs, 360).withMeta(meta);
    }
    static sphere(radius, segs = 28, stacks = 16, meta = {}) {
      const pts = [];
      for (let i = 0; i <= stacks; i++) {
        const a = -Math.PI / 2 + (Math.PI * i) / stacks;
        const r = (i === 0 || i === stacks) ? 0 : radius * Math.cos(a);
        pts.push([r, radius * Math.sin(a)]);
      }
      return CrossSection.from(pts).revolve(segs, 360).withMeta(meta);
    }
    static miteredPrism(w, h, wallT, length, startDeg = 0, endDeg = 0, meta = {}) {
      return callMeshOut((a, outV, outT, counts) => ex.poly_mitered_prism(
        w, h, wallT, length, startDeg, endDeg,
        outV.ptr, outV.len, outT.ptr, outT.len, counts.ptr, counts.len,
      ), 256, 256).withMeta(meta);
    }
    static sweep(cs, pathPoints, opts = {}) {
      const profile = cs instanceof CrossSection ? cs : CrossSection.from(cs);
      return profile.sweep(pathPoints, opts);
    }
    static loft(stations, opts = {}) {
      if (!Array.isArray(stations)) {
        throw new Error('Solid.loft stations must be an array of station descriptors.');
      }
      const o = opts && typeof opts === 'object' ? opts : {};
      const closed = Boolean(o.closed);
      const minK = closed ? 3 : 2;
      if (stations.length < minK) {
        throw new Error(`Solid.loft requires at least ${minK} stations${closed ? ' for a closed loop' : ''} (got ${stations.length}).`);
      }
      const stationsXy = [];
      const ringOff = [];
      const stRingOff = [];
      const framesF64 = [];
      let expectedRingCount = -1;
      for (let k = 0; k < stations.length; k++) {
        const st = stations[k];
        if (!st || typeof st !== 'object') {
          throw new Error(`Solid.loft station[${k}] must be an object with section and frame/z/y or origin+normal.`);
        }
        let cs = st.section instanceof CrossSection ? st.section : CrossSection.from(st.section);
        if (cs.isEmpty()) {
          throw new Error(`Solid.loft station[${k}] section is empty.`);
        }
        if (st.scale !== undefined && st.scale !== null) {
          cs = _poScaleCs(cs, st.scale, CrossSection, `Solid.loft station[${k}]`);
        }
        const hasOriginNormalFrame = (st.frame === undefined || st.frame === null)
          && st.origin !== undefined && st.normal !== undefined;
        const rotDeg = st.rotateDeg !== undefined && st.rotateDeg !== null ? Number(st.rotateDeg) : 0;
        if (!Number.isFinite(rotDeg)) {
          throw new Error(`Solid.loft station[${k}] rotateDeg must be a finite number.`);
        }
        if (!hasOriginNormalFrame && rotDeg !== 0) {
          cs = cs.rotate(rotDeg);
        }
        if (st.translate !== undefined && st.translate !== null) {
          if (!(Array.isArray(st.translate) || ArrayBuffer.isView(st.translate)) || st.translate.length < 2) {
            throw new Error(`Solid.loft station[${k}] translate must be [dx, dy].`);
          }
          cs = cs.translate(
            _poParseSignedLen(st.translate[0], `station[${k}].translate[0]`),
            _poParseSignedLen(st.translate[1], `station[${k}].translate[1]`),
          );
        }
        let frame;
        if (st.frame !== undefined && st.frame !== null) {
          if (st.frame instanceof Frame3D) {
            frame = st.frame;
          } else if (typeof st.frame === 'object' && st.frame.origin !== undefined && st.frame.xAxis !== undefined && st.frame.yAxis !== undefined) {
            frame = new Frame3D(st.frame.origin, st.frame.xAxis, st.frame.yAxis, st.frame.zAxis ?? null);
          } else if (typeof st.frame === 'object' && st.frame.origin !== undefined && st.frame.normal !== undefined) {
            frame = Frame3D.fromOriginNormal(st.frame.origin, st.frame.normal, st.frame.xHint ?? null);
          } else {
            throw new Error(`Solid.loft station[${k}] has invalid frame (expected Frame3D or { origin, xAxis, yAxis[, zAxis] }).`);
          }
        } else if (hasOriginNormalFrame) {
          frame = Frame3D.fromOriginNormal(st.origin, st.normal, st.xHint ?? null);
          if (rotDeg !== 0) frame = frame.rotateLocalZ(rotDeg);
        } else if (st.z !== undefined && st.z !== null) {
          frame = Frame3D.XY(st.z);
        } else if (st.y !== undefined && st.y !== null) {
          frame = Frame3D.XZ(st.y);
        } else {
          throw new Error(`Solid.loft station[${k}] must specify frame, z, y, or { origin, normal }.`);
        }
        const rCnt = cs.offsets.length;
        if (rCnt < 1) {
          throw new Error(`Solid.loft station[${k}] must contain at least 1 ring.`);
        }
        if (expectedRingCount < 0) {
          expectedRingCount = rCnt;
        } else if (rCnt !== expectedRingCount) {
          throw new Error(`Solid.loft station[${k}] has ${rCnt} rings, expected ${expectedRingCount} to match station[0].`);
        }
        stRingOff.push(ringOff.length);
        const vBase = stationsXy.length / 2;
        const nv = Math.floor(cs.xy.length / 2);
        for (let r = 0; r < rCnt; r++) {
          const rs = cs.offsets[r];
          const re = r + 1 < rCnt ? cs.offsets[r + 1] : nv;
          if (re - rs < 3) {
            throw new Error(`Solid.loft station[${k}] ring[${r}] has fewer than 3 vertices.`);
          }
          ringOff.push(vBase + rs);
        }
        for (let i = 0; i < nv * 2; i++) {
          stationsXy.push(cs.xy[i]);
        }
        const f12 = frame.toFlat12();
        for (let i = 0; i < 12; i++) {
          framesF64.push(f12[i]);
        }
      }
      const samplesPerRing = Number(o.samplesPerRing ?? o.samples ?? 0);
      if (!Number.isFinite(samplesPerRing) || samplesPerRing < 0) {
        throw new Error(`Solid.loft samplesPerRing must be a finite integer >= 0 (got ${String(o.samplesPerRing ?? o.samples)}).`);
      }
      const flags = closed ? 1 : 0;
      const out = callMeshOut((a, outV, outT, counts) => {
        const sXyIn = a.f64In(stationsXy);
        const roIn = a.u32In(ringOff);
        const sroIn = a.u32In(stRingOff);
        const frIn = a.f64In(framesF64);
        return ex.poly_loft_3d(
          sXyIn.ptr, sXyIn.len, roIn.ptr, roIn.len, sroIn.ptr, sroIn.len, frIn.ptr, frIn.len,
          samplesPerRing >>> 0, flags >>> 0,
          outV.ptr, outV.len, outT.ptr, outT.len, counts.ptr, counts.len,
        );
      }, Math.max(1024, stationsXy.length * 3), Math.max(1024, stationsXy.length * 6));
      if (out.isEmpty()) {
        throw new Error('Solid.loft produced an empty mesh (check station profiles and frames).');
      }
      return o.meta ? out.withMeta(o.meta) : out;
    }
    static pocketHole(fastenerOrOpts = 'pocket_screw_coarse', stockThickMm = 19.05, opts = {}, meta = {}) {
      const f = _polyResolveFastener(Catalog, fastenerOrOpts);
      const rawT = (stockThickMm === undefined || stockThickMm === null || stockThickMm === '')
        ? 19.05
        : _poParseLen(stockThickMm, 'Solid.pocketHole stockThickMm', { allowZero: false });
      const t = Math.max(6, rawT);
      const optLen = (val, fallback, label, allowZero = false) => {
        if (val === undefined || val === null || val === '') return fallback;
        if (typeof val === 'string') return _poParseLen(val, `Solid.pocketHole ${label}`, { allowZero });
        return Number(val);
      };
      const pilotDia = optLen(opts.pilotDia, f.pocketPilotMm ?? 4.37, 'pilotDia', false);
      const boreDia = optLen(opts.boreDia, f.pocketBoreMm ?? 9.525, 'boreDia', false);
      const angleDeg = Math.max(5, Math.min(45, Number(opts.angleDeg ?? f.pocketAngleDeg ?? 15)));
      if (!(Number.isFinite(pilotDia) && pilotDia > 0)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Solid.pocketHole pilotDia must be finite and > 0 (got ${JSON.stringify(pilotDia)}).`);
      }
      if (!(Number.isFinite(boreDia) && boreDia > pilotDia)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Solid.pocketHole boreDia (${boreDia}) must be > pilotDia (${pilotDia}).`);
      }
      const rPilot = pilotDia * 0.5;
      const rBore = boreDia * 0.5;
      const pilotLen = Math.max(2, optLen(opts.pilotLen, Math.max(10, t * 0.65), 'pilotLen', false));
      const boreLen = Math.max(10, optLen(opts.boreLen, Math.max(45, t * 2.8), 'boreLen', false));
      const extraBot = Math.max(0, optLen(opts.extraBot, 2.0, 'extraBot', true));
      const segs = Math.max(12, Math.round(Number(opts.segs ?? 24)));
      const pts = [
        [0, -extraBot],
        [rPilot, -extraBot],
        [rPilot, pilotLen],
        [rBore, pilotLen],
        [rBore, pilotLen + boreLen],
        [0, pilotLen + boreLen],
      ];
      let cutter = CrossSection.from(pts).revolve(segs, 360);
      if (opts.tilt !== false) {
        // Revolve builds along +Y; tilt -(90 - angleDeg) around Z so bore rises along (+cos a, +sin a, 0) and pilot exits toward -X.
        cutter = cutter.rotateZ(-(90 - angleDeg));
      }
      return cutter.withMeta(meta);
    }
    static counterboreHole(fastenerOrOpts, depth, opts = {}, meta = {}) {
      const f = _polyResolveFastener(Catalog, fastenerOrOpts);
      const d = Math.max(0.5, Number(depth) || 10);
      const rShaft = Math.max(0.2, Number(opts.shaftDia ?? f.clearanceMm ?? (f.nominalMm * 1.12)) * 0.5);
      const rHead = Math.max(rShaft + 0.1, Number(opts.headDia ?? f.headDiaMm ?? (rShaft * 3.4)) * 0.5);
      const headDepth = Math.max(0.2, Math.min(d - 0.1, Number(opts.headDepth ?? f.headHeightMm ?? 3.2)));
      const extraTop = Math.max(0, Number(opts.extraTop ?? 0.5));
      const extraBot = Math.max(0, Number(opts.extraBot ?? 0.5));
      const segs = Math.max(12, Math.round(Number(opts.segs ?? 28)));
      const yBot = -extraBot;
      const yStep = d - headDepth;
      const yTop = d + extraTop;
      const pts = [[0, yBot], [rShaft, yBot], [rShaft, yStep], [rHead, yStep], [rHead, yTop], [0, yTop]];
      return CrossSection.from(pts).revolve(segs, 360).withMeta(meta);
    }
    static countersinkHole(fastenerOrOpts, depth, opts = {}, meta = {}) {
      const f = _polyResolveFastener(Catalog, fastenerOrOpts);
      if (opts.cskAngleDeg === undefined && Number(f.cskAngleDeg) >= 170) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Fastener "${f.name || fastenerOrOpts}" has a flat washer head (cskAngleDeg=${f.cskAngleDeg}) — use Solid.counterboreHole() or Solid.pocketHole() instead of countersinkHole().`);
      }
      const d = Math.max(0.5, Number(depth) || 10);
      const rShaft = Math.max(0.2, Number(opts.shaftDia ?? f.clearanceMm ?? (f.nominalMm * 1.12)) * 0.5);
      const rCsk = Math.max(rShaft + 0.15, Number(opts.cskDia ?? f.cskDiaMm ?? (rShaft * 3.6)) * 0.5);
      const angleDeg = Math.max(30, Math.min(150, Number(opts.cskAngleDeg ?? f.cskAngleDeg ?? 90)));
      const halfRad = (angleDeg * 0.5 * Math.PI) / 180;
      const coneH = (rCsk - rShaft) / Math.tan(halfRad);
      const extraTop = Math.max(0, Number(opts.extraTop ?? 0.5));
      const extraBot = Math.max(0, Number(opts.extraBot ?? 0.5));
      const segs = Math.max(12, Math.round(Number(opts.segs ?? 28)));
      const yBot = -extraBot;
      const yTop = d + extraTop;
      const yConeStart = d - coneH;
      const pts = yConeStart > 0.05
        ? [[0, yBot], [rShaft, yBot], [rShaft, yConeStart], [rCsk, d], [rCsk, yTop], [0, yTop]]
        : [[0, yBot], [rShaft, yBot], [rCsk, Math.min(d, Math.max(0.2, coneH))], [rCsk, yTop], [0, yTop]];
      return CrossSection.from(pts).revolve(segs, 360).withMeta(meta);
    }
    static heatSetBoss(fastenerOrOpts, height, opts = {}, meta = {}) {
      const f = _polyResolveFastener(Catalog, fastenerOrOpts);
      if (opts.id === undefined && !(Number(f.insertOdMm) > 0)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Fastener "${f.name || fastenerOrOpts}" has no heat-set insert dimensions (insertOdMm=${f.insertOdMm ?? 0}). Pass explicit opts.id or use a metric/SAE threaded insert fastener.`);
      }
      const h = Math.max(1.0, Number(height) || 6);
      const rIn = Math.max(0.4, Number(opts.id ?? f.insertOdMm ?? 4.6) * 0.5);
      const wallT = Math.max(0.8, Number(opts.wallThick ?? 1.8));
      const rOut = Math.max(rIn + 0.8, Number(opts.od ?? (rIn * 2 + wallT * 2)) * 0.5);
      const segs = Math.max(16, Math.round(Number(opts.segs ?? 28)));
      const through = Boolean(opts.through);
      const lead = Math.min(0.4, (rOut - rIn) * 0.35, h * 0.25);
      let pts;
      if (through) {
        pts = [[rIn, 0], [rOut, 0], [rOut, h], [rIn + lead, h], [rIn, h - lead]];
      } else {
        const reqDepth = Number(opts.boreDepth ?? f.insertDepthMm ?? 5.7);
        const boreDepth = Math.max(0.5, Math.min(h - 0.8, reqDepth));
        const yBoreBot = h - boreDepth;
        const yLeadBot = Math.max(yBoreBot + 0.05, h - lead);
        pts = [[0, 0], [rOut, 0], [rOut, h], [rIn + lead, h], [rIn, yLeadBot], [rIn, yBoreBot], [0, yBoreBot]];
      }
      return CrossSection.from(pts).revolve(segs, 360).withMeta(meta);
    }
    static hexNutPocket(fastenerOrOpts, depth, opts = {}, meta = {}) {
      const f = _polyResolveFastener(Catalog, fastenerOrOpts);
      if (opts.af === undefined && !(Number(f.hexNutAfMm) > 0)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Fastener "${f.name || fastenerOrOpts}" has no hex nut dimensions (hexNutAfMm=${f.hexNutAfMm ?? 0}). Pass explicit opts.af or use a machine bolt/nut fastener.`);
      }
      const af = Math.max(1.0, Number(opts.af ?? f.hexNutAfMm ?? 5.7));
      const d = Math.max(0.4, Number(depth ?? f.hexNutThickMm ?? 2.6));
      const rCorner = af / Math.sqrt(3);
      const rotRad = ((Number(opts.rotDeg ?? 0) || 0) * Math.PI) / 180;
      const coneDegRaw = Number(opts.ceilingConeDeg ?? 0);
      if (Number.isFinite(coneDegRaw) && coneDegRaw > 0) {
        const angleDeg = Math.max(15, Math.min(65, coneDegRaw));
        const clearanceDiaRaw = opts.blind === true
          ? 0
          : (opts.clearanceDia !== undefined ? Number(opts.clearanceDia) : Number(f.clearanceMm ?? 3.4));
        if (!(Number.isFinite(clearanceDiaRaw) && clearanceDiaRaw > 0)) {
          // Blind tapered pocket to apex (all faces outward-wound for positive volume)
          const coneH = Math.max(0.2, (af * 0.5) / Math.tan((angleDeg * Math.PI) / 180));
          const verts = [];
          for (let ring = 0; ring < 2; ring++) {
            const y = ring === 0 ? 0 : d;
            for (let i = 0; i < 6; i++) {
              const a = rotRad + (i * Math.PI) / 3;
              verts.push(rCorner * Math.cos(a), y, -rCorner * Math.sin(a));
            }
          }
          verts.push(0, d + coneH, 0);
          const tris = [];
          // Bottom cap (normal -Y)
          for (let i = 1; i < 5; i++) tris.push(0, i + 1, i);
          // Side walls (outward radial)
          for (let i = 0; i < 6; i++) {
            const n = (i + 1) % 6;
            tris.push(i, n, 6 + i, n, 6 + n, 6 + i);
          }
          // Cone cap (outward radial + +Y)
          for (let i = 0; i < 6; i++) {
            const n = (i + 1) % 6;
            tris.push(6 + i, 6 + n, 12);
          }
          return new Solid(new Float64Array(verts), new Uint32Array(tris), meta);
        }
        const clearanceDia = Math.max(0.8, clearanceDiaRaw);
        const rTopCorner = Math.max(0.25, Math.min(rCorner - 0.1, clearanceDia * 0.48));
        const flatSpan = Math.max(0.05, (af * 0.5) - (rTopCorner * Math.cos(Math.PI / 6)));
        const coneH = Math.max(0.2, flatSpan / Math.tan((angleDeg * Math.PI) / 180));
        // Build closed outward-oriented 3-ring hex solid: 0..5 bottom (Y=0), 6..11 shoulder (Y=d), 12..17 top (Y=d+coneH)
        const verts = [];
        for (let ring = 0; ring < 3; ring++) {
          const y = ring === 0 ? 0 : (ring === 1 ? d : d + coneH);
          const rad = ring === 2 ? rTopCorner : rCorner;
          for (let i = 0; i < 6; i++) {
            const a = rotRad + (i * Math.PI) / 3;
            verts.push(rad * Math.cos(a), y, -rad * Math.sin(a));
          }
        }
        const tris = [];
        // Bottom cap (normal -Y)
        for (let i = 1; i < 5; i++) tris.push(0, i + 1, i);
        // Side walls (0..5 -> 6..11): outward normal facing radially out
        for (let i = 0; i < 6; i++) {
          const n = (i + 1) % 6;
          tris.push(i, n, 6 + i, n, 6 + n, 6 + i);
        }
        // Tapered ceiling frustum (6..11 -> 12..17): outward normal facing radially out and +Y
        for (let i = 0; i < 6; i++) {
          const n = (i + 1) % 6;
          tris.push(6 + i, 6 + n, 12 + i, 6 + n, 12 + n, 12 + i);
        }
        // Top cap (normal +Y)
        for (let i = 1; i < 5; i++) tris.push(12, 12 + i, 12 + i + 1);
        return new Solid(new Float64Array(verts), new Uint32Array(tris), meta);
      }
      const xy = [];
      for (let i = 0; i < 6; i++) {
        const a = rotRad + (i * Math.PI) / 3;
        xy.push(rCorner * Math.cos(a), rCorner * Math.sin(a));
      }
      return new CrossSection(xy, [0]).extrude(d).withMeta(meta);
    }
    static merge(solids, meta = {}) {
      const list = solids.filter(Boolean);
      let vTotal = 0, tTotal = 0;
      for (const s of list) { vTotal += s.verts.length; tTotal += s.tris.length; }
      const verts = new Float64Array(vTotal);
      const tris = new Uint32Array(tTotal);
      let vOff = 0, tOff = 0, vBase = 0;
      for (const s of list) {
        verts.set(s.verts, vOff);
        for (let i = 0; i < s.tris.length; i++) tris[tOff + i] = s.tris[i] + vBase;
        vOff += s.verts.length;
        tOff += s.tris.length;
        vBase += s.verts.length / 3;
      }
      const m = meta || {};
      const mergedFea = (m.feaMembers === undefined && m.feaMember === undefined)
        ? normalizeFeaMembers(list.flatMap((s) => s.feaMembers || []))
        : [];
      const mergedRole = m.role === undefined ? inferSharedRole(list) : undefined;
      const outMeta = {
        ...m,
        ...(mergedFea.length > 0 ? { feaMembers: mergedFea } : {}),
        ...(mergedRole ? { role: mergedRole } : {}),
      };
      return new Solid(verts, tris, outMeta);
    }
    static unionAll(solids, meta = {}) {
      let layer = (solids || []).filter((s) => s && s.tris && s.tris.length > 0);
      const m = meta || {};
      const mergedFea = (m.feaMembers === undefined && m.feaMember === undefined)
        ? normalizeFeaMembers(layer.flatMap((s) => s.feaMembers || []))
        : [];
      const outMeta = {
        ...m,
        ...(mergedFea.length > 0 ? { feaMembers: mergedFea } : {}),
        ...(m.role === undefined ? { role: inferSharedRole(layer) ?? null } : {}),
      };
      if (layer.length === 0) return new Solid(new Float64Array(0), new Uint32Array(0), outMeta);
      if (layer.length === 1) return layer[0].withMeta(outMeta);
      const isDisjoint = (a, b, tol = 1e-4) => (
        a.max[0] < b.min[0] - tol || b.max[0] < a.min[0] - tol ||
        a.max[1] < b.min[1] - tol || b.max[1] < a.min[1] - tol ||
        a.max[2] < b.min[2] - tol || b.max[2] < a.min[2] - tol
      );
      while (layer.length > 1) {
        const next = [];
        for (let i = 0; i < layer.length; i += 2) {
          if (i + 1 < layer.length) {
            if (isDisjoint(layer[i].bbox(), layer[i + 1].bbox(), 1e-4)) {
              next.push(Solid.merge([layer[i], layer[i + 1]]));
            } else {
              next.push(layer[i].union(layer[i + 1]));
            }
          } else {
            next.push(layer[i]);
          }
        }
        layer = next;
      }
      return layer[0].withMeta(outMeta);
    }
    static subtractAll(base, cutters, meta = null) {
      if (!base || !base.verts || !base.tris) {
        throw new Error('Solid.subtractAll expects a base Solid instance.');
      }
      let cur = base;
      const list = (cutters || []).filter((c) => c && c.tris && c.tris.length > 0);
      const nextMeta = meta
        ? ((meta.role === undefined && base.role) ? { ...meta, role: base.role } : meta)
        : base;
      if (list.length === 0 || cur.isEmpty()) {
        return cur.withMeta(nextMeta);
      }
      const isDisjoint = (a, b, tol = 1e-4) => (
        a.max[0] < b.min[0] - tol || b.max[0] < a.min[0] - tol ||
        a.max[1] < b.min[1] - tol || b.max[1] < a.min[1] - tol ||
        a.max[2] < b.min[2] - tol || b.max[2] < a.min[2] - tol
      );
      const baseBox = cur.bbox();
      const active = [];
      for (const cutter of list) {
        const bb = cutter.bbox();
        if (!isDisjoint(baseBox, bb, 1e-4)) {
          active.push({ solid: cutter, bbox: bb });
        }
      }
      // Greedily batch pairwise-disjoint cutters so a single CSG subtract cuts all of them.
      const batches = [];
      for (const item of active) {
        let placed = false;
        for (const batch of batches) {
          if (batch.every((b) => isDisjoint(b.bbox, item.bbox, 1e-3))) {
            batch.push(item);
            placed = true;
            break;
          }
        }
        if (!placed) batches.push([item]);
      }
      for (const batch of batches) {
        if (cur.isEmpty()) break;
        const tool = batch.length === 1 ? batch[0].solid : Solid.merge(batch.map((b) => b.solid));
        cur = cur.subtract(tool);
      }
      return cur.withMeta(nextMeta);
    }
    static beamBetween(p0, p1, w, h, wallT = 0, startDeg = 0, endDeg = 0, meta = {}, rotationDeg = 0) {
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
      const len = Math.hypot(dx, dy, dz);
      if (!(Number.isFinite(len) && len > 1e-6)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Solid.beamBetween requires distinct endpoints (len=${len}, p0=[${p0}], p1=[${p1}]).`);
      }
      const s = Solid.miteredPrism(w, h, wallT, len, startDeg, endDeg, meta);
      const ux = dx / len, uy = dy / len, uz = dz / len;
      let vx, vy, vz;
      if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) {
        vx = uy > 0 ? -1 : 1; vy = 0; vz = 0;
      } else {
        // Orthogonal up vector projected onto plane normal to u
        const d = uy;
        vx = -d * ux; vy = 1 - d * uy; vz = -d * uz;
        const m = Math.hypot(vx, vy, vz);
        vx /= m; vy /= m; vz /= m;
      }
      let wx = uy * vz - uz * vy;
      let wy = uz * vx - ux * vz;
      let wz = ux * vy - uy * vx;
      const rotDeg = Number(rotationDeg || meta?.rotationDeg || 0);
      if (Math.abs(rotDeg) > 1e-12) {
        const th = (rotDeg * Math.PI) / 180;
        const c = Math.cos(th);
        const sn = Math.sin(th);
        const nvx = vx * c + wx * sn, nvy = vy * c + wy * sn, nvz = vz * c + wz * sn;
        const nwx = wx * c - vx * sn, nwy = wy * c - vy * sn, nwz = wz * c - vz * sn;
        vx = nvx; vy = nvy; vz = nvz;
        wx = nwx; wy = nwy; wz = nwz;
      }
      const mx = (p0[0] + p1[0]) * 0.5;
      const my = (p0[1] + p1[1]) * 0.5;
      const mz = (p0[2] + p1[2]) * 0.5;
      const verts = new Float64Array(s.verts.length);
      for (let i = 0; i < s.verts.length; i += 3) {
        const lx = s.verts[i], ly = s.verts[i + 1], lz = s.verts[i + 2];
        verts[i] = mx + lx * ux + ly * vx + lz * wx;
        verts[i + 1] = my + lx * uy + ly * vy + lz * wy;
        verts[i + 2] = mz + lx * uz + ly * vz + lz * wz;
      }
      return new Solid(verts, s.tris.slice(), s);
    }
    static wallWithCutouts(width, height, thickness, cutouts = [], meta = {}) {
      if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 && Number.isFinite(thickness) && thickness > 0)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Solid.wallWithCutouts requires positive width, height, and thickness (got ${width}, ${height}, ${thickness}).`);
      }
      const _pyCsArea = (cs) => {
        if (!cs || !cs.xy || !cs.offsets) return 0;
        const xy = cs.xy;
        const offs = cs.offsets;
        let total = 0;
        for (let r = 0; r < offs.length; r++) {
          const s = offs[r] * 2;
          const e = r + 1 < offs.length ? offs[r + 1] * 2 : xy.length;
          let sum = 0;
          for (let i = s; i < e; i += 2) {
            const j = i + 2 < e ? i + 2 : s;
            sum += xy[i] * xy[j + 1] - xy[j] * xy[i + 1];
          }
          total += sum * 0.5;
        }
        return Math.abs(total);
      };
      const noopCutouts = [];
      let profile = CrossSection.rect(width, height, true).translate(0, height * 0.5);
      for (let i = 0; i < cutouts.length; i++) {
        const c = cutouts[i];
        if (!c || typeof c !== 'object') {
          throw new ForgeError('INPUT_INVALID_PARAM', `Solid.wallWithCutouts cutout[${i}] must be an object.`);
        }
        let hole;
        if (c.type === 'circle') {
          if (!(Number.isFinite(c.r) && c.r > 0)) {
            throw new ForgeError('INPUT_INVALID_PARAM', `Solid.wallWithCutouts cutout[${i}] (circle) requires r > 0 (got ${c.r}).`);
          }
          hole = CrossSection.circle(c.r, c.segs || 24);
        } else if (c.type === 'teardrop') {
          if (!(Number.isFinite(c.r) && c.r > 0)) {
            throw new ForgeError('INPUT_INVALID_PARAM', `Solid.wallWithCutouts cutout[${i}] (teardrop) requires r > 0 (got ${c.r}).`);
          }
          hole = CrossSection.teardrop(c.r, c.overhangDeg ?? 45, c.segs || 24);
        } else if (c.type === 'roundedRect') {
          if (!(Number.isFinite(c.w) && c.w > 0 && Number.isFinite(c.h) && c.h > 0)) {
            throw new ForgeError('INPUT_INVALID_PARAM', `Solid.wallWithCutouts cutout[${i}] (roundedRect) requires w > 0 and h > 0 (got w=${c.w}, h=${c.h}).`);
          }
          hole = CrossSection.roundedRect(c.w, c.h, c.r ?? Math.min(c.w, c.h) * 0.2, c.segs || 5, true);
        } else if (c.type === 'slot') {
          const slen = c.len ?? c.w;
          const swid = c.width ?? c.h;
          if (!(Number.isFinite(slen) && slen > 0 && Number.isFinite(swid) && swid > 0)) {
            throw new ForgeError('INPUT_INVALID_PARAM', `Solid.wallWithCutouts cutout[${i}] (slot) requires positive len/w and width/h (got len=${slen}, width=${swid}).`);
          }
          hole = CrossSection.slot(slen, swid, c.segs || 8);
        } else {
          if (!(Number.isFinite(c.w) && c.w > 0 && Number.isFinite(c.h) && c.h > 0)) {
            throw new ForgeError('INPUT_INVALID_PARAM', `Solid.wallWithCutouts cutout[${i}] (rect) requires w > 0 and h > 0 (got w=${c.w}, h=${c.h}).`);
          }
          hole = CrossSection.rect(c.w, c.h, true);
        }
        if (c.rotDeg) hole = hole.rotate(c.rotDeg);
        hole = hole.translate(c.x || 0, c.y || 0);
        const areaBefore = _pyCsArea(profile);
        profile = profile.subtract(hole);
        const areaAfter = _pyCsArea(profile);
        if (areaBefore > 1e-5 && (areaBefore - areaAfter) <= 1e-5) {
          noopCutouts.push({ index: i, x: c.x || 0, y: c.y || 0, type: c.type || 'rect' });
        }
      }
      // Extrude maps 2D (x,y) -> 3D (x,h,-y). rotateX(+90) maps (x,h,-y) -> (x,+y,+h), so wall stands upright in XY centered on Z=0 sitting on Y=0.
      const out = profile.extrude(thickness).rotateX(90).translate(0, 0, -thickness * 0.5).withMeta(meta);
      if (noopCutouts.length > 0) {
        Object.defineProperty(out, '_noopCutouts', { value: noopCutouts, enumerable: false });
      }
      return out;
    }
    bbox() {
      const v = this.verts;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i], y = v[i + 1], z = v[i + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      if (!Number.isFinite(minX)) {
        return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], center: [0, 0, 0] };
      }
      return {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        size: [maxX - minX, maxY - minY, maxZ - minZ],
        center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
      };
    }
    restOnFloor(y = 0) {
      return this.translate(0, y - this.bbox().min[1], 0);
    }
    centerXZ(x = 0, z = 0) {
      const c = this.bbox().center;
      return this.translate(x - c[0], 0, z - c[2]);
    }
    placeOnTopOf(other, gap = 0) {
      const topY = other.bbox().max[1];
      return this.translate(0, topY + gap - this.bbox().min[1], 0);
    }
    align(spec = {}) {
      const b = this.bbox();
      let dx = 0, dy = 0, dz = 0;
      if (spec.minX !== undefined) dx = spec.minX - b.min[0];
      else if (spec.maxX !== undefined) dx = spec.maxX - b.max[0];
      else if (spec.centerX !== undefined) dx = spec.centerX - b.center[0];
      if (spec.minY !== undefined) dy = spec.minY - b.min[1];
      else if (spec.maxY !== undefined) dy = spec.maxY - b.max[1];
      else if (spec.centerY !== undefined) dy = spec.centerY - b.center[1];
      if (spec.minZ !== undefined) dz = spec.minZ - b.min[2];
      else if (spec.maxZ !== undefined) dz = spec.maxZ - b.max[2];
      else if (spec.centerZ !== undefined) dz = spec.centerZ - b.center[2];
      return this.translate(dx, dy, dz);
    }
    translate(tx, ty, tz) {
      const v = this.verts.slice();
      for (let i = 0; i < v.length; i += 3) { v[i] += tx; v[i + 1] += ty; v[i + 2] += tz; }
      const out = new Solid(v, this.tris.slice(), this);
      if (this._profile2D) {
        const xy = this._profile2D.xy.slice();
        const dx = Number(tx) || 0;
        const dz = Number(tz) || 0;
        if (dx !== 0 || dz !== 0) {
          for (let i = 0; i < xy.length; i += 2) { xy[i] += dx; xy[i + 1] -= dz; }
        }
        out._profile2D = { xy, offsets: this._profile2D.offsets.slice() };
      }
      return out;
    }
    rotateX(deg) {
      const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      const v = this.verts.slice();
      for (let i = 0; i < v.length; i += 3) {
        const y = v[i + 1], z = v[i + 2];
        v[i + 1] = y * c - z * s;
        v[i + 2] = y * s + z * c;
      }
      return new Solid(v, this.tris.slice(), this);
    }
    rotateY(deg) {
      const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      const v = this.verts.slice();
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i], z = v[i + 2];
        v[i] = x * c + z * s;
        v[i + 2] = -x * s + z * c;
      }
      return new Solid(v, this.tris.slice(), this);
    }
    rotateZ(deg) {
      const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      const v = this.verts.slice();
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i], y = v[i + 1];
        v[i] = x * c - y * s;
        v[i + 1] = x * s + y * c;
      }
      return new Solid(v, this.tris.slice(), this);
    }
    scale(sx, sy = sx, sz = sx) {
      const v = this.verts.slice();
      const flip = sx * sy * sz < 0;
      for (let i = 0; i < v.length; i += 3) { v[i] *= sx; v[i + 1] *= sy; v[i + 2] *= sz; }
      const t = this.tris.slice();
      if (flip) {
        for (let i = 0; i < t.length; i += 3) { const tmp = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = tmp; }
      }
      return new Solid(v, t, this);
    }
    transform(mat4) {
      if (!(Array.isArray(mat4) || ArrayBuffer.isView(mat4)) || mat4.length !== 16) {
        throw new Error('Solid.transform expects a 16-element row-major affine matrix.');
      }
      for (let i = 0; i < 16; i++) {
        if (typeof mat4[i] !== 'number' || !Number.isFinite(mat4[i])) {
          throw new Error(`Solid.transform: matrix entry [${i}] must be a finite number.`);
        }
      }
      const v = this.verts.slice();
      const m0 = mat4[0], m1 = mat4[1], m2 = mat4[2], m3 = mat4[3];
      const m4 = mat4[4], m5 = mat4[5], m6 = mat4[6], m7 = mat4[7];
      const m8 = mat4[8], m9 = mat4[9], m10 = mat4[10], m11 = mat4[11];
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i], y = v[i + 1], z = v[i + 2];
        v[i] = m0 * x + m1 * y + m2 * z + m3;
        v[i + 1] = m4 * x + m5 * y + m6 * z + m7;
        v[i + 2] = m8 * x + m9 * y + m10 * z + m11;
      }
      const t = this.tris.slice();
      if (mat4Det3(mat4) < 0) {
        for (let i = 0; i < t.length; i += 3) {
          const tmp = t[i + 1];
          t[i + 1] = t[i + 2];
          t[i + 2] = tmp;
        }
      }
      return new Solid(v, t, this);
    }
    mirror(plane = 'x') {
      return this.transform(_poMirrorMatrix(plane));
    }
    linearPattern(count, step, opts = {}) {
      _poCheckCount(count, 'Solid.linearPattern count');
      const [dx, dy, dz] = _poParsePt3(step, 'Solid.linearPattern step');
      const o = opts && typeof opts === 'object' ? opts : {};
      const copies = [];
      for (let i = 0; i < count; i++) {
        copies.push(this.translate(dx * i, dy * i, dz * i));
      }
      if (o.asArray === true) return copies;
      return Solid.unionAll(copies, mergeSolidMeta(this, o.meta));
    }
    circularPattern(count, opts = {}) {
      _poCheckCount(count, 'Solid.circularPattern count');
      const o = opts && typeof opts === 'object' ? opts : {};
      const radius = o.radius !== undefined && o.radius !== null && o.radius !== ''
        ? _poParseSignedLen(o.radius, 'Solid.circularPattern radius')
        : 0;
      const axis = _poParseAxis3(o.axis ?? 'y', 'Solid.circularPattern axis');
      const center = o.center !== undefined && o.center !== null
        ? _poParsePt3(o.center, 'Solid.circularPattern center')
        : [0, 0, 0];
      const startDeg = Number(o.startDeg ?? 0);
      const spanDeg = Number(o.spanDeg ?? 360);
      if (!Number.isFinite(startDeg) || !Number.isFinite(spanDeg)) {
        throw new Error('Solid.circularPattern startDeg and spanDeg must be finite numbers.');
      }
      const rotate = o.rotate !== false;
      const angleStep = Math.abs(spanDeg - 360) < 1e-6
        ? 360 / count
        : (count > 1 ? spanDeg / (count - 1) : 0);
      const ref = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
      const rDot = ref[0] * axis[0] + ref[1] * axis[1] + ref[2] * axis[2];
      const rvx = ref[0] - rDot * axis[0];
      const rvy = ref[1] - rDot * axis[1];
      const rvz = ref[2] - rDot * axis[2];
      const rvLen = Math.hypot(rvx, rvy, rvz);
      const rv = [rvx / rvLen, rvy / rvLen, rvz / rvLen];
      const bbCenter = (!rotate && radius === 0) ? this.bbox().center : [0, 0, 0];
      const tToCenter = mat4Translation(center[0], center[1], center[2]);
      const tFromCenter = mat4Translation(-center[0], -center[1], -center[2]);
      const tRadius = radius !== 0 ? mat4Translation(radius * rv[0], radius * rv[1], radius * rv[2]) : null;
      const copies = [];
      for (let i = 0; i < count; i++) {
        const deg = startDeg + angleStep * i;
        const rotMat = mat4RotationAxisAngle(axis, deg);
        if (rotate) {
          const mat = tRadius
            ? mat4Mul(tToCenter, mat4Mul(rotMat, tRadius))
            : mat4Mul(tToCenter, mat4Mul(rotMat, tFromCenter));
          copies.push(this.transform(mat));
        } else {
          const ox = radius !== 0 ? radius * rv[0] : bbCenter[0] - center[0];
          const oy = radius !== 0 ? radius * rv[1] : bbCenter[1] - center[1];
          const oz = radius !== 0 ? radius * rv[2] : bbCenter[2] - center[2];
          const rdx = rotMat[0] * ox + rotMat[1] * oy + rotMat[2] * oz;
          const rdy = rotMat[4] * ox + rotMat[5] * oy + rotMat[6] * oz;
          const rdz = rotMat[8] * ox + rotMat[9] * oy + rotMat[10] * oz;
          if (radius !== 0) {
            copies.push(this.translate(center[0] + rdx, center[1] + rdy, center[2] + rdz));
          } else {
            copies.push(this.translate(
              center[0] + rdx - bbCenter[0],
              center[1] + rdy - bbCenter[1],
              center[2] + rdz - bbCenter[2],
            ));
          }
        }
      }
      if (o.asArray === true) return copies;
      return Solid.unionAll(copies, mergeSolidMeta(this, o.meta));
    }
    faceFrame(face = 'top') {
      return Frame3D.fromFace(this, face);
    }
    isEmpty() {
      return !this.tris || this.tris.length === 0;
    }
    boolean(op, other, meta = null) {
      if (!other || !other.verts || !other.tris) {
        throw new ForgeError('INPUT_INVALID_PARAM', 'Solid.boolean expects another Solid instance.');
      }
      let opCode;
      if (op === 0 || op === 'union') opCode = 0;
      else if (op === 1 || op === 'subtract' || op === 'difference') opCode = 1;
      else if (op === 2 || op === 'intersect' || op === 'intersection') opCode = 2;
      else throw new ForgeError('INPUT_INVALID_PARAM', `Unknown Solid boolean op "${op}". Use union, subtract, or intersect.`, { validOptions: ['union', 'subtract', 'intersect'] });
      const initV = Math.max(4096 * 3, (this.verts.length + other.verts.length) * 2);
      const initT = Math.max(8192 * 3, (this.tris.length + other.tris.length) * 2);
      const out = callMeshOut((a, outV, outT, counts) => {
        const va = a.f64In(this.verts);
        const ta = a.u32In(this.tris);
        const vb = a.f64In(other.verts);
        const tb = a.u32In(other.tris);
        return ex.poly_boolean_3d(
          opCode,
          va.ptr, va.len, ta.ptr, ta.len,
          vb.ptr, vb.len, tb.ptr, tb.len,
          outV.ptr, outV.len, outT.ptr, outT.len, counts.ptr, counts.len,
        );
      }, initV, initT);
      const nextMeta = meta
        ? {
            ...meta,
            ...(meta.feaMembers === undefined && meta.feaMember === undefined && this.feaMembers ? { feaMembers: this.feaMembers } : {}),
            ...(meta.role === undefined && this.role ? { role: this.role } : {}),
            ...(meta.pullAxis === undefined && this.pullAxis !== undefined ? { pullAxis: this.pullAxis } : {}),
            ...(meta.printOrient === undefined && this.printOrient !== undefined ? { printOrient: this.printOrient } : {}),
            ...(meta.explodeDir === undefined && this.explodeDir !== undefined ? { explodeDir: this.explodeDir } : {}),
          }
        : this;
      return out.withMeta(nextMeta);
    }
    union(other, meta = null) {
      return this.boolean(0, other, meta);
    }
    subtract(other, meta = null) {
      return this.boolean(1, other, meta);
    }
    intersect(other, meta = null) {
      return this.boolean(2, other, meta);
    }
    chamfer(distance, opts = {}) {
      const dist = Number(distance);
      if (!Number.isFinite(dist) || dist < 0) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Solid.chamfer requires a finite non-negative distance (got ${distance}).`);
      }
      if (this.isEmpty() || dist <= 1e-9) {
        const cloned = new Solid(this.verts.slice(), this.tris.slice(), mergeSolidMeta(this, opts.meta));
        const info = { kind: (opts.segments ?? 1) > 1 ? 'fillet' : 'chamfer', requestedDistance: dist, appliedDistance: 0, segments: Math.max(1, Math.min(16, Math.round(opts.segments ?? 1))), edgeFilter: opts.edgeFilter || 'all', edgesModified: 0, clamped: false };
        const prevHist = this.modifierHistory || (this.modifierInfo ? [this.modifierInfo] : []);
        cloned.modifierInfo = info;
        cloned.modifierHistory = [...prevHist, info];
        return cloned;
      }
      const segs = Math.max(1, Math.min(16, Math.round(opts.segments ?? 1)));
      const minAngleDeg = Number(opts.minAngleDeg ?? 30);
      const filtStr = String(opts.edgeFilter || 'all').toLowerCase();
      const filtMap = { all: 0, convex: 1, concave: 2, top: 3, bottom: 4, vertical: 5, horizontal: 6 };
      if (!Object.prototype.hasOwnProperty.call(filtMap, filtStr)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Unknown Solid.chamfer edgeFilter "${opts.edgeFilter}". Valid filters: ${Object.keys(filtMap).join(', ')}.`, { validOptions: Object.keys(filtMap) });
      }
      const filtCode = filtMap[filtStr];
      const flags = opts.clamp === false ? 0 : 1;

      let vCap = Math.max(2048 * 3, this.verts.length * (segs + 3));
      let tCap = Math.max(4096 * 3, this.tris.length * (segs + 4));
      let outRes = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        const res = withArena(ex, (a) => {
          const vIn = a.f64In(this.verts);
          const tIn = a.u32In(this.tris);
          const outV = a.f64Out(vCap);
          const outT = a.u32Out(tCap);
          const cnt = a.u32Out(4);
          const app = a.f64Out(1);
          const ok = ex.poly_chamfer_3d(
            vIn.ptr, vIn.len, tIn.ptr, tIn.len,
            dist, segs >>> 0, minAngleDeg, filtCode >>> 0, flags >>> 0,
            outV.ptr, outV.len, outT.ptr, outT.len, cnt.ptr, cnt.len, app.ptr, app.len,
          ) >>> 0;
          const c = cnt.read(4);
          if (ok === 1) {
            return { ok: true, verts: outV.read(c[0]), tris: outT.read(c[1]), edgesModified: c[2], clamped: c[3] === 1, appliedDistance: app.read(1)[0] };
          }
          return { ok: false, needV: c[0], needT: c[1] };
        });
        if (res.ok) { outRes = res; break; }
        vCap = Math.max(vCap * 2, res.needV + 64);
        tCap = Math.max(tCap * 2, res.needT + 64);
      }
      if (!outRes) throw new Error('Solid.chamfer buffer expansion exceeded retries');
      const s = new Solid(outRes.verts, outRes.tris, mergeSolidMeta(this, opts.meta));
      const info = {
        kind: segs > 1 ? 'fillet' : 'chamfer',
        requestedDistance: dist,
        appliedDistance: outRes.appliedDistance,
        segments: segs,
        edgeFilter: filtStr,
        edgesModified: outRes.edgesModified,
        clamped: outRes.clamped,
      };
      const prevHist = this.modifierHistory || (this.modifierInfo ? [this.modifierInfo] : []);
      s.modifierInfo = info;
      s.modifierHistory = [...prevHist, info];
      return s;
    }
    fillet(radius, opts = {}) {
      return this.chamfer(radius, { ...opts, segments: opts.segments ?? 4 });
    }
    shell(thickness, opts = {}) {
      const rawT = Number(thickness);
      if (!Number.isFinite(rawT)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Solid.shell requires a finite thickness (got ${thickness}).`);
      }
      const outward = opts.outward !== undefined ? Boolean(opts.outward) : rawT < 0;
      const signedT = outward ? -Math.abs(rawT) : Math.abs(rawT);
      if (this.isEmpty() || Math.abs(signedT) <= 1e-9) {
        const cloned = new Solid(this.verts.slice(), this.tris.slice(), mergeSolidMeta(this, opts.meta));
        const info = { kind: 'shell', requestedThickness: signedT, appliedThickness: 0, outward, openFacesRemoved: 0, clamped: false };
        const prevHist = this.modifierHistory || (this.modifierInfo ? [this.modifierInfo] : []);
        cloned.modifierInfo = info;
        cloned.modifierHistory = [...prevHist, info];
        return cloned;
      }
      let openMask = 0;
      const openList = Array.isArray(opts.openFaces) ? opts.openFaces : (opts.openFaces ? [opts.openFaces] : []);
      const openDirs = [];
      for (const f of openList) {
        if (typeof f === 'string') {
          const k = f.toLowerCase();
          if (k === 'top' || k === '+y') openMask |= 1;
          else if (k === 'bottom' || k === '-y') openMask |= 2;
          else if (k === 'front' || k === '+z') openMask |= 4;
          else if (k === 'back' || k === '-z') openMask |= 8;
          else if (k === 'right' || k === '+x') openMask |= 16;
          else if (k === 'left' || k === '-x') openMask |= 32;
        } else if (Array.isArray(f) && f.length >= 3) {
          openDirs.push(Number(f[0]), Number(f[1]), Number(f[2]));
        }
      }
      if (Array.isArray(opts.openDirs)) {
        for (const d of opts.openDirs) {
          if (Array.isArray(d) && d.length >= 3) openDirs.push(Number(d[0]), Number(d[1]), Number(d[2]));
        }
      }
      const miterLimit = Number(opts.miterLimit ?? 3.0);
      const flags = opts.clamp === false ? 0 : 1;

      let vCap = Math.max(2048 * 3, this.verts.length * 3);
      let tCap = Math.max(4096 * 3, this.tris.length * 4);
      let outRes = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        const res = withArena(ex, (a) => {
          const vIn = a.f64In(this.verts);
          const tIn = a.u32In(this.tris);
          const odIn = a.f64In(openDirs);
          const outV = a.f64Out(vCap);
          const outT = a.u32Out(tCap);
          const cnt = a.u32Out(4);
          const app = a.f64Out(1);
          const ok = ex.poly_shell_3d(
            vIn.ptr, vIn.len, tIn.ptr, tIn.len,
            signedT, openMask >>> 0, odIn.ptr, odIn.len, miterLimit, flags >>> 0,
            outV.ptr, outV.len, outT.ptr, outT.len, cnt.ptr, cnt.len, app.ptr, app.len,
          ) >>> 0;
          const c = cnt.read(4);
          if (ok === 1) {
            return { ok: true, verts: outV.read(c[0]), tris: outT.read(c[1]), openFacesRemoved: c[2], clamped: c[3] === 1, appliedThickness: app.read(1)[0] };
          }
          return { ok: false, needV: c[0], needT: c[1] };
        });
        if (res.ok) { outRes = res; break; }
        vCap = Math.max(vCap * 2, res.needV + 64);
        tCap = Math.max(tCap * 2, res.needT + 64);
      }
      if (!outRes) throw new Error('Solid.shell buffer expansion exceeded retries');
      const s = new Solid(outRes.verts, outRes.tris, mergeSolidMeta(this, opts.meta));
      const info = {
        kind: 'shell',
        requestedThickness: signedT,
        appliedThickness: outRes.appliedThickness,
        outward,
        openFacesRemoved: outRes.openFacesRemoved,
        clamped: outRes.clamped,
      };
      const prevHist = this.modifierHistory || (this.modifierInfo ? [this.modifierInfo] : []);
      s.modifierInfo = info;
      s.modifierHistory = [...prevHist, info];
      return s;
    }
    validate() {
      return withArena(ex, (a) => {
        const vIn = a.f64In(this.verts);
        const tIn = a.u32In(this.tris);
        const stats = a.f64Out(11);
        const flags = a.u32Out(9);
        const ok = ex.poly_validate_mesh(vIn.ptr, vIn.len, tIn.ptr, tIn.len, stats.ptr, stats.len, flags.ptr, flags.len) >>> 0;
        if (!ok) throw new Error('poly_validate_mesh failed');
        const st = stats.read(11);
        const fl = flags.read(9);
        const i32 = new Int32Array(fl.buffer, fl.byteOffset, fl.length);
        return {
          vertCount: fl[0],
          triCount: fl[1],
          edgeCount: fl[2],
          openEdges: fl[3],
          nonManifoldEdges: fl[4],
          components: fl[5],
          euler: i32[6],
          genus: i32[7],
          isManifold: fl[8] === 1,
          volumeMm3: st[0],
          volumeCm3: st[0] / 1000,
          volumeLiters: st[0] / 1e6,
          surfaceAreaMm2: st[1],
          centerOfMass: [st[2], st[3], st[4]],
          bbox: { min: [st[5], st[6], st[7]], max: [st[8], st[9], st[10]] },
        };
      });
    }
    analyzeOverhangs(maxOverhangDeg = 45, bedYTol = 0.5) {
      return withArena(ex, (a) => {
        const vIn = a.f64In(this.verts);
        const tIn = a.u32In(this.tris);
        const risk = a.f32Out(this.verts.length / 3);
        const sum = a.f64Out(4);
        ex.poly_analyze_dfm(0, vIn.ptr, vIn.len, tIn.ptr, tIn.len, maxOverhangDeg, bedYTol, 0, 0, risk.ptr, risk.len, sum.ptr, sum.len);
        const s = sum.read(4);
        return {
          mode: 'overhang',
          maxAllowedDeg: maxOverhangDeg,
          flaggedTris: Math.round(s[0]),
          flaggedAreaMm2: s[1],
          worstAngleDeg: s[2],
          severeTris: Math.round(s[3]),
          vertRisk: risk.read(),
        };
      });
    }
    analyzeMoldDraft(pullDir = [0, 1, 0], minDraftDeg = 3.0) {
      return withArena(ex, (a) => {
        const vIn = a.f64In(this.verts);
        const tIn = a.u32In(this.tris);
        const risk = a.f32Out(this.verts.length / 3);
        const sum = a.f64Out(4);
        ex.poly_analyze_dfm(1, vIn.ptr, vIn.len, tIn.ptr, tIn.len, pullDir[0], pullDir[1], pullDir[2], minDraftDeg, risk.ptr, risk.len, sum.ptr, sum.len);
        const s = sum.read(4);
        return {
          mode: 'mold_draft',
          pullDir,
          minDraftDeg,
          flaggedTris: Math.round(s[0]),
          flaggedAreaMm2: s[1],
          minFoundDeg: s[2],
          undercutTris: Math.round(s[3]),
          vertRisk: risk.read(),
        };
      });
    }
    intersects(other, tol = 0.15) {
      if (!other || !other.verts || !other.tris) {
        throw new Error('Solid.intersects expects another Solid instance.');
      }
      return withArena(ex, (a) => {
        const va = a.f64In(this.verts);
        const ta = a.u32In(this.tris);
        const vb = a.f64In(other.verts);
        const tb = a.u32In(other.tris);
        const sum = a.f64Out(6);
        const hit = ex.poly_check_interference(
          va.ptr, va.len, ta.ptr, ta.len,
          vb.ptr, vb.len, tb.ptr, tb.len,
          Number.isFinite(tol) ? tol : 0.15,
          sum.ptr, sum.len,
        ) >>> 0;
        const s = sum.read(6);
        return {
          collides: hit === 1,
          intersectingTris: Math.round(s[0]),
          contained: s[1] > 0.5,
          samplePoint: [s[2], s[3], s[4]],
          maxPenetration: s[5],
        };
      });
    }
    transform3x3(mat9) {
      const v = this.verts.slice();
      const m0 = mat9[0], m1 = mat9[1], m2 = mat9[2];
      const m3 = mat9[3], m4 = mat9[4], m5 = mat9[5];
      const m6 = mat9[6], m7 = mat9[7], m8 = mat9[8];
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i], y = v[i + 1], z = v[i + 2];
        v[i] = m0 * x + m1 * y + m2 * z;
        v[i + 1] = m3 * x + m4 * y + m5 * z;
        v[i + 2] = m6 * x + m7 * y + m8 * z;
      }
      return new Solid(v, this.tris.slice(), this);
    }
    convexHull(meta = null) {
      const nextMeta = meta
        ? {
            ...meta,
            ...(meta.feaMembers === undefined && meta.feaMember === undefined && this.feaMembers ? { feaMembers: this.feaMembers } : {}),
            ...(meta.role === undefined && this.role ? { role: this.role } : {}),
          }
        : null;
      if (this.verts.length < 12) {
        return new Solid(new Float64Array(0), new Uint32Array(0), nextMeta || this);
      }
      const out = callMeshOut((a, outV, outT, counts) => {
        const vIn = a.f64In(this.verts);
        return ex.poly_convex_hull_3d(vIn.ptr, vIn.len, outV.ptr, outV.len, outT.ptr, outT.len, counts.ptr, counts.len);
      }, Math.max(256, this.verts.length), Math.max(256, this.tris.length));
      return out.withMeta(nextMeta || {
        name: `${this.name}_hull`,
        color: this.color,
        material: this.material,
        ...(this.feaMembers ? { feaMembers: this.feaMembers } : {}),
        ...(this.role ? { role: this.role } : {}),
      });
    }
    autoOrient(opts = {}) {
      if (this.verts.length < 9 || this.tris.length < 3) {
        return {
          solid: this,
          matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
          downDir: [0, -1, 0],
          tiltDeg: 0,
          rotated: false,
          flipped: false,
          bedContactAreaMm2: 0,
          overhangAreaMm2: 0,
          supportVolumeMm3: 0,
          printHeightMm: 0,
          score: 0,
          candidatesEvaluated: 0,
          hullFacets: 0,
          hullVerts: 0,
          uprightOverhangAreaMm2: 0,
          uprightSupportVolumeMm3: 0,
          uprightBedContactAreaMm2: 0,
          supportSavedPct: 0,
        };
      }
      const maxOverhangDeg = opts.maxOverhangDeg ?? 45;
      const bedYTol = opts.bedYTol ?? 0.35;
      const r = withArena(ex, (a) => {
        const vIn = a.f64In(this.verts);
        const tIn = a.u32In(this.tris);
        const res = a.f64Out(24);
        const ok = ex.poly_auto_orient_3d(vIn.ptr, vIn.len, tIn.ptr, tIn.len, maxOverhangDeg, bedYTol, res.ptr, res.len) >>> 0;
        if (!ok) throw new Error('poly_auto_orient_3d failed');
        return res.read(24);
      });
      const matrix = Array.from(r.subarray(0, 9));
      const downDir = [r[9], r[10], r[11]];
      const tiltDeg = Number(r[12].toFixed(2));
      const rotated = tiltDeg >= 1e-4;
      const solid = (rotated ? this.transform3x3(matrix) : this).restOnFloor(0);
      const upSup = r[22];
      const sup = r[15];
      const supportSavedPct = upSup > 1e-6 ? Number((((upSup - sup) / upSup) * 100).toFixed(1)) : 0;
      return {
        solid,
        matrix,
        downDir,
        tiltDeg,
        rotated,
        flipped: tiltDeg > 1.0,
        bedContactAreaMm2: Number(r[13].toFixed(2)),
        overhangAreaMm2: Number(r[14].toFixed(2)),
        supportVolumeMm3: Number(r[15].toFixed(2)),
        printHeightMm: Number(r[16].toFixed(2)),
        score: Number(r[17].toFixed(5)),
        candidatesEvaluated: Math.round(r[18]),
        hullFacets: Math.round(r[19]),
        hullVerts: Math.round(r[20]),
        uprightOverhangAreaMm2: Number(r[21].toFixed(2)),
        uprightSupportVolumeMm3: Number(upSup.toFixed(2)),
        uprightBedContactAreaMm2: Number(r[23].toFixed(2)),
        supportSavedPct,
      };
    }
    _sliceRaw(opts = {}) {
      const params = Float64Array.from([
        opts.layerHeightMm ?? 0.2,
        opts.nozzleWidthMm ?? 0.4,
        opts.lineWidthMm ?? opts.nozzleWidthMm ?? 0.4,
        opts.wallLoops ?? 2,
        opts.topLayers ?? 4,
        opts.bottomLayers ?? 4,
        opts.infillPct ?? 15,
        opts.infillPattern === 'grid' ? 1 : 0,
        opts.filamentDiameterMm ?? 1.75,
        opts.densityGCm3 ?? 1.24,
        opts.overhangDeg ?? 45,
        opts.supportDensityPct ?? 15,
        opts.printSpeedMmS ?? 60,
      ]);
      return withArena(ex, (a) => {
        const vIn = a.f64In(this.verts);
        const tIn = a.u32In(this.tris);
        const pIn = a.f64In(params);
        const sumOut = a.f64Out(26);
        const thinOut = a.f64Out(64 * 6);
        const cntOut = a.u32Out(1);
        const ok = ex.poly_slice_mesh(
          vIn.ptr, vIn.len, tIn.ptr, tIn.len, pIn.ptr, pIn.len,
          sumOut.ptr, sumOut.len, thinOut.ptr, thinOut.len, cntOut.ptr, cntOut.len,
        ) >>> 0;
        if (!ok) throw new Error(`poly_slice_mesh failed on "${this.name}"`);
        const s = sumOut.read(26);
        const thinCnt = cntOut.read(1)[0] >>> 0;
        const thinArr = thinOut.read(thinCnt * 6);
        const thinWallLayers = [];
        for (let i = 0; i < thinCnt; i++) {
          const o = i * 6;
          thinWallLayers.push({
            layerIndex: Math.round(thinArr[o]),
            yMm: Number(thinArr[o + 1].toFixed(3)),
            minWallMm: Number(thinArr[o + 2].toFixed(3)),
            sampleXZ: [Number(thinArr[o + 3].toFixed(2)), Number(thinArr[o + 4].toFixed(2))],
            hits: Math.round(thinArr[o + 5]),
          });
        }
        return {
          layerCount: Math.round(s[0]),
          heightMm: s[1],
          minY: s[2],
          maxY: s[3],
          volumeMm3: { part: s[4], walls: s[5], skin: s[6], infill: s[7], support: s[8], total: s[9] },
          massG: { total: s[10], walls: s[11], skin: s[12], infill: s[13], support: s[14] },
          filamentLengthM: s[15],
          timeMin: { total: s[16], walls: s[17], skin: s[18], infill: s[19], support: s[20], overhead: s[21] },
          minWallThicknessMm: s[22] >= 0 ? s[22] : null,
          thinWallLayerCount: Math.round(s[23]),
          thinWallSegmentCount: Math.round(s[24]),
          supportProjectedAreaMm2: s[25],
          thinWallLayers,
        };
      });
    }
    slice(opts = {}) {
      return sliceSolid({ Solid, render: null }, this, opts);
    }
    sliceLayer(opts = {}) {
      const bb = this.bbox();
      const minY = bb.min[1];
      const maxY = bb.max[1];
      const height = Math.max(0, maxY - minY);
      const layerH = opts.layerHeightMm ?? 0.2;
      const nozzleW = opts.nozzleWidthMm ?? 0.4;
      const lineW = opts.lineWidthMm ?? nozzleW;
      const usePartMeta = !opts.ignorePartSlicerMeta;
      const wallLoops = (opts.wallLoops === undefined && usePartMeta && Number.isFinite(this.slicerMeta?.wallLoops) && this.slicerMeta.wallLoops >= 0)
        ? Math.round(this.slicerMeta.wallLoops)
        : (opts.wallLoops ?? 2);
      const topLayers = opts.topLayers ?? 4;
      const bottomLayers = opts.bottomLayers ?? 4;
      const infillPct = (opts.infillPct === undefined && usePartMeta && Number.isFinite(this.slicerMeta?.infillPct) && this.slicerMeta.infillPct >= 0 && this.slicerMeta.infillPct <= 100)
        ? Number(this.slicerMeta.infillPct)
        : (opts.infillPct ?? 15);
      const infillPattern = opts.infillPattern === 'grid' ? 'grid' : 'rectilinear';
      const hatchAngleDeg = opts.hatchAngleDeg ?? 45;
      const layerCount = Math.max(1, Math.ceil(height / Math.max(0.04, layerH)));

      let yPlane;
      if (Number.isFinite(opts.layerY)) yPlane = opts.layerY;
      else if (Number.isFinite(opts.y)) yPlane = opts.y;
      else if (Number.isFinite(opts.layerZ)) yPlane = opts.layerZ;
      else if (Number.isFinite(opts.z)) yPlane = opts.z;
      else if (Number.isInteger(opts.layerIndex)) yPlane = minY + (Math.max(0, opts.layerIndex) + 0.5) * layerH;
      else yPlane = minY + height * (Math.max(0.5, Math.min(99.5, opts.layerPct ?? 50)) / 100);

      const layerIndex = Math.max(0, Math.min(layerCount - 1, Math.floor((yPlane - minY) / Math.max(0.04, layerH))));
      let isSolidSkin = opts.isSolidSkin !== undefined
        ? Boolean(opts.isSolidSkin)
        : (layerIndex < bottomLayers || layerIndex >= layerCount - topLayers);
      if (opts.isSolidSkin === undefined && !isSolidSkin && topLayers > 0 && this.tris && this.verts) {
        const yTopLo = yPlane + 1e-4;
        const yTopHi = yPlane + topLayers * layerH + 1e-4;
        let ledgeTopArea = 0;
        const v = this.verts;
        const t = this.tris;
        for (let i = 0; i < t.length; i += 3) {
          const i0 = t[i] * 3, i1 = t[i + 1] * 3, i2 = t[i + 2] * 3;
          const y0 = v[i0 + 1], y1 = v[i1 + 1], y2 = v[i2 + 1];
          if (!(Math.abs(y0 - y1) < 1e-4 && Math.abs(y1 - y2) < 1e-4)) continue;
          const yAvg = (y0 + y1 + y2) / 3;
          if (yAvg <= yTopLo || yAvg > yTopHi) continue;
          const x0 = v[i0], z0 = v[i0 + 2];
          const e1x = v[i1] - x0, e1z = v[i1 + 2] - z0;
          const e2x = v[i2] - x0, e2z = v[i2 + 2] - z0;
          const ny = e1z * e2x - e1x * e2z;
          if (ny > 0) ledgeTopArea += 0.5 * ny;
        }
        const footprintArea = Math.max(0, (bb.max[0] - bb.min[0]) * (bb.max[2] - bb.min[2]));
        if (ledgeTopArea >= 25 && ledgeTopArea >= 0.25 * footprintArea) {
          isSolidSkin = true;
        }
      }

      const params = Float64Array.from([
        yPlane, nozzleW, lineW, wallLoops, infillPct,
        infillPattern === 'grid' ? 1 : 0,
        hatchAngleDeg,
        isSolidSkin ? 1 : 0,
      ]);

      let xyCap = 4096;
      let ringCap = 64;
      let segCap = 8192;
      let raw = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        const res = withArena(ex, (a) => {
          const vIn = a.f64In(this.verts);
          const tIn = a.u32In(this.tris);
          const pIn = a.f64In(params);
          const xyOut = a.f64Out(xyCap);
          const offOut = a.u32Out(ringCap);
          const kindOut = a.u32Out(ringCap);
          const segOut = a.f64Out(segCap);
          const cntOut = a.u32Out(3);
          const stOut = a.f64Out(14);
          const ok = ex.poly_slice_layer(
            vIn.ptr, vIn.len, tIn.ptr, tIn.len, pIn.ptr, pIn.len,
            xyOut.ptr, xyOut.len, offOut.ptr, offOut.len, kindOut.ptr, kindOut.len,
            segOut.ptr, segOut.len, cntOut.ptr, cntOut.len, stOut.ptr, stOut.len,
          ) >>> 0;
          const cnt = cntOut.read(3);
          if (ok === 1) {
            return {
              ok: true,
              xy: xyOut.read(cnt[0]),
              off: offOut.read(cnt[1]),
              kind: kindOut.read(cnt[1]),
              segs: segOut.read(cnt[2]),
              stats: stOut.read(14),
            };
          }
          return { ok: false, needXy: cnt[0], needRing: cnt[1], needSeg: cnt[2] };
        });
        if (res.ok) { raw = res; break; }
        xyCap = Math.max(xyCap * 2, res.needXy + 64);
        ringCap = Math.max(ringCap * 2, res.needRing + 16);
        segCap = Math.max(segCap * 2, res.needSeg + 128);
      }
      if (!raw) throw new Error('sliceLayer buffer expansion exceeded retries');

      const rings = [];
      for (let r = 0; r < raw.off.length; r++) {
        const s = raw.off[r];
        const e = r + 1 < raw.off.length ? raw.off[r + 1] : raw.xy.length / 2;
        const pts = [];
        for (let i = s; i < e; i++) pts.push([raw.xy[i * 2], raw.xy[i * 2 + 1]]);
        rings.push({ kind: raw.kind[r], points: pts });
      }
      const segments = [];
      for (let i = 0; i < raw.segs.length; i += 5) {
        segments.push({
          x0: raw.segs[i],
          z0: raw.segs[i + 1],
          x1: raw.segs[i + 2],
          z1: raw.segs[i + 3],
          kind: Math.round(raw.segs[i + 4]),
        });
      }
      const st = raw.stats;
      const layerObj = {
        partName: this.name,
        yMm: Number(st[0].toFixed(3)),
        layerIndex,
        layerCount,
        nozzleWidthMm: nozzleW,
        lineWidthMm: lineW,
        wallLoops,
        infillPct,
        infillPattern,
        hatchAngleDeg,
        isSolidSkin,
        areaMm2: Number(st[1].toFixed(2)),
        perimeterMm: Number(st[2].toFixed(2)),
        outerRingCount: Math.round(st[3]),
        holeRingCount: Math.round(st[4]),
        wallLoopCount: Math.round(st[5]),
        infillLengthMm: Number(st[6].toFixed(2)),
        skinLengthMm: Number(st[7].toFixed(2)),
        thinWallHits: Math.round(st[8]),
        minWallThicknessMm: st[9] >= 0 ? Number(st[9].toFixed(3)) : null,
        bbox: { minX: st[10], maxX: st[11], minZ: st[12], maxZ: st[13] },
        rings,
        segments,
        toSVG(svgOpts = {}) { return renderSliceLayerSVG(layerObj, svgOpts); },
        toPNG(pngOpts = {}) { return renderSliceLayerPNG(layerObj, pngOpts); },
      };
      return layerObj;
    }
    toBinarySTL(opts = {}) {
      const zUp = opts?.zUp === true;
      const bedD = Number(opts?.bedD ?? 0);
      let verts = this.verts;
      if (zUp) {
        const shiftY = Number.isFinite(bedD) ? bedD : 0;
        verts = new Float64Array(this.verts.length);
        for (let i = 0; i < verts.length; i += 3) {
          const x = this.verts[i];
          const y = this.verts[i + 1];
          const z = this.verts[i + 2];
          verts[i] = x;
          verts[i + 1] = shiftY - z;
          verts[i + 2] = y;
        }
      }
      const nt = Math.floor(this.tris.length / 3);
      const byteLen = 84 + nt * 50;
      return withArena(ex, (a) => {
        const vIn = a.f64In(verts);
        const tIn = a.u32In(this.tris);
        const out = a.u8Out(byteLen);
        const written = ex.poly_write_stl(vIn.ptr, vIn.len, tIn.ptr, tIn.len, out.ptr, out.len) >>> 0;
        if (written !== byteLen) throw new Error(`poly_write_stl returned ${written}, expected ${byteLen}`);
        const bytes = out.read(written);
        if (zUp && bytes.byteLength >= 80) {
          bytes.fill(0, 0, 80);
          const hdr = 'blood-forge binary STL (Z-up mm)';
          for (let i = 0; i < hdr.length; i++) bytes[i] = hdr.charCodeAt(i);
        }
        return bytes;
      });
    }
    footprint2D(gridRes = 64) {
      if (this.verts.length < 9 || this.tris.length < 3) {
        return new CrossSection(new Float64Array(0), new Uint32Array(0));
      }
      return callCsOut((a, outXy, outOff, counts) => {
        const vIn = a.f64In(this.verts);
        const tIn = a.u32In(this.tris);
        return ex.poly_project_footprint_2d(
          vIn.ptr, vIn.len, tIn.ptr, tIn.len, (gridRes ?? 64) >>> 0,
          outXy.ptr, outXy.len, outOff.ptr, outOff.len, counts.ptr, counts.len,
        );
      }, 512, 32);
    }
    extractProfile2D(opts = {}) {
      const o = opts || {};
      if (!o.forceSlice && !o.axis && this._profile2D) {
        return new CrossSection(this._profile2D.xy.slice(), this._profile2D.offsets.slice());
      }
      if (this.isEmpty()) {
        throw new Error(`Solid.extractProfile2D: solid "${this.name}" is empty (no triangles).`);
      }
      const b = this.bbox();
      let axis;
      if (o.axis !== undefined && o.axis !== null && o.axis !== '') {
        axis = String(o.axis).trim().toLowerCase();
        if (axis !== 'x' && axis !== 'y' && axis !== 'z') {
          throw new Error(`Solid.extractProfile2D: invalid axis "${o.axis}" (expected 'x', 'y', or 'z').`);
        }
      } else {
        axis = 'y';
        let minDim = b.size[1];
        if (b.size[0] < minDim) { minDim = b.size[0]; axis = 'x'; }
        if (b.size[2] < minDim) { minDim = b.size[2]; axis = 'z'; }
      }
      const work = axis === 'x' ? this.rotateZ(90) : (axis === 'z' ? this.rotateX(90) : this);
      const wb = work.bbox();
      const midY = (wb.min[1] + wb.max[1]) * 0.5;
      const sl = work.sliceLayer({ layerY: midY, wallLoops: 0, infillPct: 0, isSolidSkin: false });
      const outers = [];
      const holes = [];
      for (const ring of (sl.rings || [])) {
        if (!ring || (ring.kind !== 0 && ring.kind !== 1) || !Array.isArray(ring.points) || ring.points.length < 3) continue;
        // Map sliceLayer (x, z) back to CrossSection (x, -z) to match CrossSection.extrude() handedness.
        const pts = ring.points.map(([x, z]) => [x, -z]);
        if (pts.length > 3) {
          const first = pts[0];
          const last = pts[pts.length - 1];
          if (Math.hypot(last[0] - first[0], last[1] - first[1]) < 1e-9) pts.pop();
        }
        if (pts.length < 3) continue;
        const area2 = _poRingSignedArea2(pts);
        if (Math.abs(area2) < 1e-6) continue;
        if (ring.kind === 0) {
          if (area2 < 0) pts.reverse();
          outers.push(pts);
        } else {
          if (area2 > 0) pts.reverse();
          holes.push(pts);
        }
      }
      const ordered = [...outers, ...holes];
      if (ordered.length === 0) {
        throw new Error(`Solid.extractProfile2D: no valid contour rings found for "${this.name}" along axis "${axis}" at y=${midY.toFixed(2)}.`);
      }
      const xy = [];
      const offsets = [];
      for (const pts of ordered) {
        offsets.push(xy.length / 2);
        for (let i = 0; i < pts.length; i++) xy.push(pts[i][0], pts[i][1]);
      }
      return new CrossSection(xy, offsets);
    }
  }

  const writeDXF2D = (polylines, sheetRects = []) => {
    const xyList = [];
    const ringOff = [];
    const layerIds = [];
    for (let i = 0; i < (polylines || []).length; i++) {
      const pl = polylines[i];
      if (!pl || !Array.isArray(pl.pts) || pl.pts.length < 3) continue;
      ringOff.push(xyList.length / 2);
      const lname = String(pl.layer || '').toUpperCase();
      layerIds.push(lname === 'CUT' ? 1 : (lname === 'HOLES' ? 2 : (lname === 'SHEET' ? 3 : 0)));
      for (let j = 0; j < pl.pts.length; j++) {
        xyList.push(Number(pl.pts[j][0]), Number(pl.pts[j][1]));
      }
    }
    const rectArr = [];
    for (let i = 0; i < (sheetRects || []).length; i++) {
      const sr = sheetRects[i];
      if (!sr || sr.length < 4) continue;
      rectArr.push(Number(sr[0]), Number(sr[1]), Number(sr[2]), Number(sr[3]));
    }
    let byteCap = Math.max(2048, xyList.length * 32 + rectArr.length * 64 + 1024);
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = withArena(ex, (a) => {
        const xyIn = a.f64In(xyList);
        const roIn = a.u32In(ringOff);
        const liIn = a.u32In(layerIds);
        const srIn = a.f64In(rectArr);
        const outB = a.u8Out(byteCap);
        const outL = a.u32Out(1);
        const ok = ex.poly_write_dxf_2d(
          xyIn.ptr, xyIn.len, roIn.ptr, roIn.len, liIn.ptr, liIn.len, srIn.ptr, srIn.len,
          outB.ptr, outB.len, outL.ptr, outL.len,
        ) >>> 0;
        const need = outL.read(1)[0] >>> 0;
        if (ok === 1) return { ok: true, bytes: outB.read(need) };
        return { ok: false, need };
      });
      if (res.ok) return new TextDecoder('ascii').decode(res.bytes);
      byteCap = Math.max(byteCap * 2, res.need + 256);
    }
    throw new Error('poly.writeDXF2D buffer expansion exceeded retries');
  };

  const nestPolygons = (items, rawSheetW, rawSheetH, opts = {}) => {
    const sheetW = _poParseLen(rawSheetW, 'nestPolygons sheetW', { allowZero: false });
    const sheetH = _poParseLen(rawSheetH, 'nestPolygons sheetH', { allowZero: false });
    const kerf = _poParseLen(opts.kerf ?? 3.2, 'nestPolygons kerf', { allowZero: true });
    const margin = _poParseLen(opts.margin ?? 5, 'nestPolygons margin', { allowZero: true });
    const defaultRotSteps = opts.rotationSteps ?? (opts.allowRotate === false ? 1 : 4);
    const allowHoles = opts.allowHoles ?? true;
    const title = opts.title ?? 'Polygon Nesting Cut Map';
    if (sheetW <= 2 * margin || sheetH <= 2 * margin) {
      throw new ForgeError('INPUT_INVALID_PARAM', `nestPolygons usable sheet size must be positive after margin=${margin} (sheet=${sheetW}x${sheetH}).`);
    }

    const toCsWithHoles = (rawShape, holes) => {
      if (!rawShape) return null;
      if (rawShape instanceof CrossSection || (rawShape.xy && rawShape.offsets)) {
        return rawShape instanceof CrossSection ? rawShape : new CrossSection(rawShape.xy, rawShape.offsets);
      }
      if (!Array.isArray(rawShape) || rawShape.length === 0) return null;
      const baseList = Array.isArray(rawShape[0]?.[0]) ? rawShape : [rawShape];
      const extraHoles = Array.isArray(holes) && holes.length > 0
        ? (Array.isArray(holes[0]?.[0]) ? holes : [holes])
        : [];
      return CrossSection.from([...baseList, ...extraHoles]);
    };

    const expanded = [];
    for (let i = 0; i < (items || []).length; i++) {
      const it = items[i];
      const lbl = (it && typeof it === 'object') ? (it.label ?? it.name ?? `Part ${i + 1}`) : `Part ${i + 1}`;
      const geomErr = () => new ForgeError(
        'INPUT_INVALID_PARAM',
        `nestPolygons item[${i}] ("${lbl}") has no valid geometry (expected rings, outer/polygon/profile [+ holes], crossSection, or w/h).`,
        { target: lbl },
      );
      if (!it || typeof it !== 'object') {
        throw geomErr();
      }
      let cs = null;
      const polyRaw = it.outer ?? it.polygon ?? it.profile;
      const rawW = it.width ?? it.w;
      const rawH = it.height ?? it.h;
      if (it instanceof CrossSection || (it.xy && it.offsets)) {
        cs = it instanceof CrossSection ? it : new CrossSection(it.xy, it.offsets);
      } else if (it.crossSection) {
        cs = toCsWithHoles(it.crossSection, it.holes);
      } else if (it.rings) {
        cs = toCsWithHoles(it.rings, it.holes);
      } else if (polyRaw) {
        cs = toCsWithHoles(polyRaw, it.holes);
      } else if (rawW !== undefined && rawH !== undefined) {
        const w = _poParseLen(rawW, `nestPolygons item[${i}] ("${lbl}") width`, { allowZero: false });
        const h = _poParseLen(rawH, `nestPolygons item[${i}] ("${lbl}") height`, { allowZero: false });
        cs = CrossSection.rect(w, h, false);
      }
      if (!cs || cs.isEmpty()) {
        throw geomErr();
      }
      const rawQty = it.qty ?? it.count ?? 1;
      const qty = Number(rawQty);
      if (!Number.isInteger(qty) || qty < 1) {
        throw new ForgeError('INPUT_INVALID_PARAM', `nestPolygons item[${i}] ("${lbl}") qty must be a finite integer >= 1 (got ${JSON.stringify(rawQty)}).`, { target: lbl });
      }
      const rSteps = Math.max(1, Math.min(36, Math.round(it.rotationSteps ?? (it.allowRotate === false ? 1 : defaultRotSteps))));
      for (let q = 0; q < qty; q++) {
        expanded.push({
          label: qty > 1 ? `${lbl} #${q + 1}` : lbl,
          layer: it.layer || 'CUT',
          material: it.material,
          cs,
          rotSteps: rSteps,
        });
      }
    }

    if (expanded.length === 0) {
      const emptyRes = {
        sheetW, sheetH, kerf, margin, packingMode: 'polygon',
        sheetsUsed: 0, totalSheetAreaMm2: 0, totalPartsAreaMm2: 0, bboxAreaSumMm2: 0, efficiencyGainPct: 0, wastePct: 0,
        sheets: [], placements: [],
        toSVG(o = {}) { return renderSheetNestSVG(emptyRes, { title, ...o }); },
        toDXF(o = {}) { return exportDXF(emptyRes, o, _polyApiRef); },
        toCutSVG(o = {}) { return exportCutSVG(emptyRes, o, _polyApiRef); },
      };
      return emptyRes;
    }

    const allXy = [];
    const ringOff = [];
    const partRingOff = [];
    const partRotSteps = [];
    for (let i = 0; i < expanded.length; i++) {
      const cs = expanded[i].cs;
      partRingOff.push(ringOff.length);
      partRotSteps.push(expanded[i].rotSteps);
      const vBase = allXy.length / 2;
      const totalV = Math.floor(cs.xy.length / 2);
      for (let r = 0; r < cs.offsets.length; r++) {
        const s = cs.offsets[r];
        const e = r + 1 < cs.offsets.length ? cs.offsets[r + 1] : totalV;
        if (e - s < 3) continue;
        ringOff.push(allXy.length / 2);
        for (let v = s; v < e; v++) {
          allXy.push(cs.xy[v * 2], cs.xy[v * 2 + 1]);
        }
      }
      if (ringOff.length === partRingOff[partRingOff.length - 1]) {
        throw new ForgeError('INPUT_INVALID_PARAM', `nestPolygons item "${expanded[i].label}" has no valid polygon rings.`, { target: expanded[i].label });
      }
      void vBase;
    }

    const modeFlags = allowHoles ? 1 : 0;
    return withArena(ex, (a) => {
      const xIn = a.f64In(allXy);
      const roIn = a.u32In(ringOff);
      const prIn = a.u32In(partRingOff);
      const rsIn = a.u32In(partRotSteps);
      const outP = a.f64Out(expanded.length * 8);
      const outS = a.f64Out(6);
      const ok = ex.poly_nest_polygons_2d(
        xIn.ptr, xIn.len, roIn.ptr, roIn.len, prIn.ptr, prIn.len, rsIn.ptr, rsIn.len,
        sheetW, sheetH, kerf, margin, modeFlags >>> 0,
        outP.ptr, outP.len, outS.ptr, outS.len,
      ) >>> 0;
      if (ok !== 1) {
        const usableW = Math.max(0, sheetW - 2 * margin);
        const usableH = Math.max(0, sheetH - 2 * margin);
        const oversized = [];
        for (const it of expanded) {
          const xy = it.cs.xy;
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (let vi = 0; vi < xy.length; vi += 2) {
            if (xy[vi] < bx0) bx0 = xy[vi];
            if (xy[vi] > bx1) bx1 = xy[vi];
            if (xy[vi + 1] < by0) by0 = xy[vi + 1];
            if (xy[vi + 1] > by1) by1 = xy[vi + 1];
          }
          const pw = Math.max(0, bx1 - bx0);
          const ph = Math.max(0, by1 - by0);
          const fitsUnrot = pw <= usableW + 1e-4 && ph <= usableH + 1e-4;
          const fitsRot = it.rotSteps > 1 && ph <= usableW + 1e-4 && pw <= usableH + 1e-4;
          if (!fitsUnrot && !fitsRot) {
            oversized.push(`${it.label} (${pw.toFixed(1)}×${ph.toFixed(1)} mm)`);
          }
        }
        const detail = oversized.length > 0
          ? ` Oversized part(s): ${oversized.slice(0, 5).join(', ')}${oversized.length > 5 ? ` +${oversized.length - 5} more` : ''}`
          : '';
        throw new ForgeError(
          'INPUT_INVALID_PARAM',
          `nestPolygons failed on usable sheet ${usableW.toFixed(1)}×${usableH.toFixed(1)} mm (sheet ${sheetW}×${sheetH}, margin ${margin}).${detail || ' Check polygon dimensions, rotationSteps, and spacing/kerf against usable sheet size.'}`,
          { target: oversized[0] || undefined },
        );
      }
      const pl = outP.read();
      const s = outS.read();
      const sheetsUsed = Math.round(s[0]);
      const sheets = Array.from({ length: sheetsUsed }, (_, idx) => ({
        sheet: idx + 1,
        sheetW,
        sheetH,
        margin,
        kerf,
        usedAreaMm2: 0,
        wastePct: 0,
        placements: [],
      }));
      const placements = [];
      const _polyArea = (cs) => {
        let sum = 0;
        const nv = Math.floor(cs.xy.length / 2);
        for (let r = 0; r < cs.offsets.length; r++) {
          const st = cs.offsets[r];
          const en = r + 1 < cs.offsets.length ? cs.offsets[r + 1] : nv;
          if (en - st < 3) continue;
          let acc = 0;
          for (let k = st, j = en - 1; k < en; j = k++) {
            acc += cs.xy[j * 2] * cs.xy[k * 2 + 1] - cs.xy[k * 2] * cs.xy[j * 2 + 1];
          }
          sum += (r === 0 ? Math.abs(acc) : -Math.abs(acc)) * 0.5;
        }
        return Math.max(0, sum);
      };
      for (let i = 0; i < expanded.length; i++) {
        const b = i * 8;
        const sIdx = Math.round(pl[b]);
        const tx = pl[b + 1];
        const ty = pl[b + 2];
        const rotDeg = pl[b + 3];
        const contours = (Math.abs(rotDeg % 360) > 1e-4 ? expanded[i].cs.rotate(rotDeg) : expanded[i].cs).translate(tx, ty);
        const areaMm2 = _polyArea(expanded[i].cs);
        const entry = {
          index: i,
          sheet: sIdx,
          label: expanded[i].label,
          layer: expanded[i].layer,
          material: expanded[i].material,
          tx,
          ty,
          rotDeg,
          rotated: Math.abs(rotDeg % 360) > 1e-4,
          x: pl[b + 4],
          y: pl[b + 5],
          width: pl[b + 6],
          height: pl[b + 7],
          areaMm2,
          contours,
        };
        placements.push(entry);
        sheets[sIdx].placements.push(entry);
        sheets[sIdx].usedAreaMm2 += areaMm2;
      }
      const sheetArea = sheetW * sheetH;
      for (const sh of sheets) {
        sh.wastePct = sheetArea > 0 ? ((sheetArea - sh.usedAreaMm2) / sheetArea) * 100 : 0;
      }
      const result = {
        sheetW,
        sheetH,
        kerf,
        margin,
        packingMode: 'polygon',
        sheetsUsed,
        totalSheetAreaMm2: s[1],
        totalPartsAreaMm2: s[2],
        wastePct: s[3],
        bboxAreaSumMm2: s[4],
        efficiencyGainPct: s[5],
        sheets,
        placements,
        toSVG(o = {}) { return renderSheetNestSVG(result, { title, ...o }); },
        toDXF(o = {}) { return exportDXF(result, o, _polyApiRef); },
        toCutSVG(o = {}) { return exportCutSVG(result, o, _polyApiRef); },
      };
      return result;
    });
  };

  // The last frame is always the endpoint. Blood checks moved pairs only in
  // intermediate frames. Mesh identity is cached for this invocation only.
  function interferenceBatch(frames, excludedPairs = null, tolMm = 0.15) {
    const meshes = new Map(), verts = [], tris = [], offsets = [0, 0];
    const slots = [], names = [], starts = [0], skip = [];
    const results = frames.map(() => []);
    for (const { entries, sleevePairs } of frames) {
      const byName = new Map();
      for (const { solid, name = solid.name, role, moved, allowOverlap } of entries) {
        if (allowOverlap) continue;
        let id = meshes.get(solid);
        if (id === undefined) {
          id = meshes.size;
          meshes.set(solid, id);
          verts.push(solid.verts);
          tris.push(solid.tris);
          offsets.push(offsets[2 * id] + solid.verts.length, offsets[2 * id + 1] + solid.tris.length);
        }
        slots.push(id, (role === 'keepout' ? 1 : 0) | (moved ? 2 : 0));
        if (excludedPairs?.size || sleevePairs?.size) {
          if (!byName.has(name)) byName.set(name, []);
          byName.get(name).push(names.length);
        }
        names.push(name);
      }
      starts.push(names.length);
      for (const pairs of [excludedPairs, sleevePairs]) {
        if (!pairs) continue;
        for (const key of pairs) {
          const [left, right] = key.split('\0');
          const a = byName.get(left), b = byName.get(right);
          if (a && b) for (const i of a) for (const j of b) skip.push(Math.min(i, j), Math.max(i, j));
        }
      }
    }
    if (names.length < 2) return results;
    return withArena(ex, a => {
      const v = a.f64Chunks(verts), t = a.u32Chunks(tris);
      const off = a.u32In(offsets), ids = a.u32In(slots), framesIn = a.u32In(starts), omit = a.u32In(skip);
      let out = a.f64Out(Math.max(8, 8 * names.length));
      const run = () => (ex.poly_interference_batch(
        v.ptr, v.len, t.ptr, t.len, off.ptr, off.len, ids.ptr, ids.len,
        framesIn.ptr, framesIn.len, omit.ptr, omit.len, tolMm, out.ptr, out.len,
      ) >>> 0) - 1;
      const count = run();
      if (count < 0 || count > 0x7fffffff / 64) throw new Error('Invalid interference batch');
      if (count * 8 > out.len) {
        out = a.f64Out(count * 8);
        if (run() !== count) throw new Error('Inconsistent interference batch');
      }
      const hits = out.read(count * 8);
      let frame = 0;
      for (let k = 0; k < hits.length; k += 8) {
        while (hits[k] >= starts[frame + 1]) frame++;
        results[frame].push({
          partA: names[hits[k]], partB: names[hits[k + 1]],
          intersectingTris: hits[k + 2], contained: hits[k + 3] > 0.5,
          samplePoint: [hits[k + 4], hits[k + 5], hits[k + 6]], maxPenetration: hits[k + 7],
        });
      }
      return results;
    });
  }

  const profiles = bindMechanisms(CrossSection, ex, stiff, callMeshOut);
  Solid._earcut = earcut;
  const _polyApiRef = {
    version: ex.poly_version() >>> 0,
    memory: ex.memory,
    earcut,
    deviation,
    CrossSection,
    Solid,
    Frame3D,
    Workplane,
    Port,
    pathFillet3D,
    writeDXF2D,
    interferenceBatch,
    ...profiles,
    nestPolygons,
  };
  return _polyApiRef;
}

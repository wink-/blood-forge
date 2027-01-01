// 1-call fluent assembly builder & verifier for codemode AI agents.
// Validates watertightness, runs domain-appropriate DFM, solves FEA, packs cut-list,
// checks trailer balance, frames camera, and provides .toSTL() / .to3MF() / .toBlueprintSVG().
import { export3MF } from './export_3mf.mjs';
import { exportGLB, buildSceneManifest } from './export_glb.mjs';
import { renderBlueprintSVG, renderBlueprintPNG } from './blueprint.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { renderCutListSVG } from './cut_list.mjs';
import { exportDXF, exportCutSVG } from './export_dxf.mjs';
import { packForPrintBed } from './print_bed.mjs';
import { renderShopMarkdown } from './packet.mjs';
import { parseLengthMm, parseAngleDeg, parseMassKg, formatCompared } from './units.mjs';
import { Frame3D, Port, mat4Mul, mat4Invert, mat4TransformPoint, mat4TransformDir } from './frame3d.mjs';
import { defaultComponentRegistry, computeHardwareBomRollup, normalizeSourcing } from './component.mjs';
import { ForgeError, createDiagnostic, pushDiagnostic } from './diagnostics.mjs';
import { computeShoppingList, normalizeAssemblyBuildPlan, renderPrintableShopPacketHtml } from './build_plan.mjs';

const _asIdentityMat4 = Object.freeze([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function _asIsIdentityMat4(m) {
  if (!m || m.length !== 16) return true;
  for (let i = 0; i < 16; i++) {
    const exp = (i === 0 || i === 5 || i === 10 || i === 15) ? 1 : 0;
    if (Math.abs(m[i] - exp) > 1e-12) return false;
  }
  return true;
}

function _asDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function _asCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function _asSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function _asAdd(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function _asScale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function _asMag(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

function _asVecNorm(v, fallback = [0, 0, 1]) {
  const m = _asMag(v);
  if (!(m > 1e-12) || !Number.isFinite(m)) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / m, v[1] / m, v[2] / m];
}

function _asClamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _asParseLen(v, fallback = 0) {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  const s = typeof v === 'string' ? v.trim().replace(/^([+-]?\d+)-(\d+\s*\/\s*\d+)/, '$1 $2') : v;
  const n = parseLengthMm(s, NaN);
  return Number.isFinite(n) ? n : fallback;
}

function _asParseVec3(v, label = 'vector') {
  if (!(Array.isArray(v) || ArrayBuffer.isView(v)) || v.length !== 3) {
    throw new Error(`Expected ${label} to be a 3-element array, got ${String(v)}.`);
  }
  return [
    _asParseLen(v[0], 0),
    _asParseLen(v[1], 0),
    _asParseLen(v[2], 0),
  ];
}

const _AS_DIR_NAMES = {
  x: [1, 0, 0], '+x': [1, 0, 0], right: [1, 0, 0],
  '-x': [-1, 0, 0], left: [-1, 0, 0],
  y: [0, 1, 0], '+y': [0, 1, 0], top: [0, 1, 0], up: [0, 1, 0],
  '-y': [0, -1, 0], bottom: [0, -1, 0], down: [0, -1, 0],
  z: [0, 0, 1], '+z': [0, 0, 1], front: [0, 0, 1],
  '-z': [0, 0, -1], back: [0, 0, -1],
};

function _asParseDir3(v) {
  if (typeof v === 'string') {
    const key = v.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(_AS_DIR_NAMES, key)) {
      return [..._AS_DIR_NAMES[key]];
    }
    throw new ForgeError('INPUT_INVALID_PARAM', `Unknown axis/face direction "${v}". Supported: +x, -x, +y, -y, +z, -z, top, bottom, left, right, front, back, or [dx, dy, dz].`, { validOptions: Object.keys(_AS_DIR_NAMES) });
  }
  if (!(Array.isArray(v) || ArrayBuffer.isView(v)) || v.length !== 3) return null;
  const d = [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
  return _asMag(d) > 1e-9 ? _asVecNorm(d) : null;
}

function _asPickPerpUnit(dirUnit, hint, fallbacks = [[0, 0, 1], [1, 0, 0], [0, 1, 0]]) {
  const tryVec = (cand) => {
    if (!cand) return null;
    const magC = _asMag(cand);
    if (!(magC > 1e-9) || !Number.isFinite(magC)) return null;
    const proj = _asSub(cand, _asScale(dirUnit, _asDot(cand, dirUnit)));
    if (_asMag(proj) > 1e-4 * Math.max(1, magC)) {
      return _asVecNorm(proj);
    }
    return null;
  };
  const h = tryVec(hint);
  if (h) return h;
  for (const fb of fallbacks) {
    const r = tryVec(fb);
    if (r) return r;
  }
  return [0, 0, 1];
}

function _asBuildSpanBasis(dirUnit, upHint, fallbackZ = null) {
  const y = _asVecNorm(dirUnit, [0, 1, 0]);
  const z = _asPickPerpUnit(y, upHint, fallbackZ ? [fallbackZ, [0, 0, 1], [1, 0, 0], [0, 1, 0]] : [[0, 0, 1], [1, 0, 0], [0, 1, 0]]);
  // x = y × z guarantees x × y = (y × z) × y = z (right-handed, det = +1).
  const x = _asVecNorm(_asCross(y, z), [1, 0, 0]);
  const zOrtho = _asVecNorm(_asCross(x, y), z);
  return { x, y, z: zOrtho };
}

function _asApplyMat3Vec(m9, v) {
  return [
    m9[0] * v[0] + m9[1] * v[1] + m9[2] * v[2],
    m9[3] * v[0] + m9[4] * v[1] + m9[5] * v[2],
    m9[6] * v[0] + m9[7] * v[1] + m9[8] * v[2],
  ];
}

function _asBuildSpanMat4(originLocal, dirLocal, targetOrigin, targetDir, upHint = null, localUp = [0, 0, 1]) {
  const srcB = _asBuildSpanBasis(dirLocal, localUp);
  const dstB = _asBuildSpanBasis(targetDir, upHint, localUp);
  const srcFrame = new Frame3D(originLocal, srcB.x, srcB.y, srcB.z);
  const dstFrame = new Frame3D(targetOrigin, dstB.x, dstB.y, dstB.z);
  return {
    mat4: srcFrame.transformTo(dstFrame),
    srcBasis: srcB,
    dstBasis: dstB,
  };
}

function _asTransformFrameByFn(frame, xf, p0) {
  if (!frame || !xf) return frame;
  const pt = xf(p0);
  const xPt = xf(_asAdd(p0, frame.xAxis));
  const yPt = xf(_asAdd(p0, frame.yAxis));
  const xDir = _asVecNorm(_asSub(xPt, pt), frame.xAxis);
  const yDir = _asVecNorm(_asSub(yPt, pt), frame.yAxis);
  try {
    return new Frame3D(pt, xDir, yDir);
  } catch {
    return Frame3D.fromOriginNormal(pt, _asVecNorm(_asSub(xf(_asAdd(p0, frame.zAxis)), pt), frame.zAxis), xDir);
  }
}

function _asApplyFrameModifiers(frame, spec, fallbackSpec = null) {
  let out = frame;
  const flip = spec?.flip !== undefined ? Boolean(spec.flip) : Boolean(fallbackSpec?.flip);
  if (flip) out = out.flip();
  const spinDeg = spec?.spinDeg !== undefined ? spec.spinDeg : fallbackSpec?.spinDeg;
  if (spinDeg !== undefined && spinDeg !== null && Number.isFinite(Number(spinDeg)) && Math.abs(Number(spinDeg)) > 1e-12) {
    out = out.rotateLocalZ(Number(spinDeg));
  }
  const off = spec?.offset !== undefined ? spec.offset : fallbackSpec?.offset;
  if (off !== undefined && off !== null && off !== '') {
    if (Array.isArray(off) || ArrayBuffer.isView(off)) {
      const ov = _asParseVec3(off, 'mount offset');
      out = out.offset(ov[0], ov[1], ov[2]);
    } else {
      out = out.offset(0, 0, _asParseLen(off, 0));
    }
  }
  return out;
}

function _asResolvePointRef(ref, portLookup, xformPtByPart, bcMap = null, bbMap = null) {
  const idPt = (pt) => [Number(pt[0] ?? 0) || 0, Number(pt[1] ?? 0) || 0, Number(pt[2] ?? 0) || 0];
  if (ref instanceof Port) {
    const p0 = [ref.origin[0], ref.origin[1], ref.origin[2]];
    return { p0, pt: p0, frame: ref.frame, partName: null, port: ref };
  }
  if (ref instanceof Frame3D) {
    const p0 = [ref.origin[0], ref.origin[1], ref.origin[2]];
    return { p0, pt: p0, frame: ref, partName: null, port: null };
  }
  if (Array.isArray(ref) || ArrayBuffer.isView(ref)) {
    const p = _asParseVec3(ref, 'point reference');
    return { p0: p, pt: p, frame: null, partName: null, port: null };
  }
  if (typeof ref === 'string') {
    if (portLookup && portLookup.has(ref)) {
      const rec = portLookup.get(ref);
      const p0 = [rec.port.origin[0], rec.port.origin[1], rec.port.origin[2]];
      const xf = (rec.partName && xformPtByPart && xformPtByPart.get(rec.partName)) || null;
      const pt = xf ? xf(p0) : p0;
      const frame = xf ? _asTransformFrameByFn(rec.port.frame, xf, p0) : rec.port.frame;
      return { p0, pt, frame, partName: rec.partName || null, port: rec.port };
    }
    if (bcMap && bcMap.has(ref)) {
      const bc = bcMap.get(ref);
      const p0 = [bc[0], bc[1], bc[2]];
      const xf = (xformPtByPart && xformPtByPart.get(ref)) || idPt;
      return { p0, pt: xf(p0), frame: null, partName: ref, port: null };
    }
    const availPorts = portLookup ? [...portLookup.keys()] : [];
    const availParts = bcMap ? [...bcMap.keys()] : [];
    throw new Error(
      `Unknown port or part reference "${ref}". Available ports: ${availPorts.length ? availPorts.join(', ') : '(none)'}; parts: ${availParts.length ? availParts.join(', ') : '(none)'}.`,
    );
  }
  if (ref && typeof ref === 'object') {
    if (ref.port !== undefined && ref.port !== null) {
      const base = _asResolvePointRef(ref.port, portLookup, xformPtByPart, bcMap, bbMap);
      const frame = base.frame ? _asApplyFrameModifiers(base.frame, ref) : null;
      const pt = frame ? [frame.origin[0], frame.origin[1], frame.origin[2]] : base.pt;
      return { p0: base.p0, pt, frame, partName: base.partName, port: base.port };
    }
    if (typeof ref.part === 'string' && ref.part) {
      if (bcMap && !bcMap.has(ref.part)) {
        const avail = [...bcMap.keys()];
        throw new Error(`Anchor references missing part "${ref.part}". Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`);
      }
      const xf = (xformPtByPart && xformPtByPart.get(ref.part)) || null;
      const rawDir = ref.face ?? ref.axis ?? ref.normal;
      const d0 = rawDir !== undefined ? (_asParseDir3(rawDir) || [0, 1, 0]) : null;
      const hasNamedFace = typeof ref.face === 'string' || (typeof ref.axis === 'string' && Object.prototype.hasOwnProperty.call(_AS_DIR_NAMES, ref.axis.trim().toLowerCase()));
      let p0;
      if (ref.origin !== undefined) {
        p0 = _asParseVec3(ref.origin, 'anchor.origin');
      } else if (Array.isArray(ref.point) || ArrayBuffer.isView(ref.point)) {
        p0 = _asParseVec3(ref.point, 'anchor.point');
      } else {
        const bc = (bcMap && bcMap.get(ref.part)) || [0, 0, 0];
        const bb = bbMap && bbMap.get(ref.part);
        if (hasNamedFace && bb && d0) {
          p0 = [
            d0[0] > 0.5 ? bb.max[0] : (d0[0] < -0.5 ? bb.min[0] : bc[0]),
            d0[1] > 0.5 ? bb.max[1] : (d0[1] < -0.5 ? bb.min[1] : bc[1]),
            d0[2] > 0.5 ? bb.max[2] : (d0[2] < -0.5 ? bb.min[2] : bc[2]),
          ];
        } else {
          p0 = [bc[0], bc[1], bc[2]];
        }
      }
      const rawLoc = ref.offset !== undefined ? ref.offset : ref.local;
      if (rawLoc !== undefined && rawLoc !== null && rawLoc !== '') {
        if (Array.isArray(rawLoc) || ArrayBuffer.isView(rawLoc)) {
          const loc = _asParseVec3(rawLoc, 'anchor.offset');
          p0 = [p0[0] + loc[0], p0[1] + loc[1], p0[2] + loc[2]];
        } else {
          const scalarOff = _asParseLen(rawLoc, 0);
          const nDir = d0 || [0, 1, 0];
          p0 = [p0[0] + nDir[0] * scalarOff, p0[1] + nDir[1] * scalarOff, p0[2] + nDir[2] * scalarOff];
        }
      }
      const pt = xf ? xf(p0) : p0;
      let frame = null;
      if (rawDir !== undefined) {
        const xh = _asParseDir3(ref.xHint);
        const f0 = Frame3D.fromOriginNormal(p0, d0 || [0, 1, 0], xh);
        frame = xf ? _asTransformFrameByFn(f0, xf, p0) : f0;
        frame = _asApplyFrameModifiers(frame, { flip: ref.flip, spinDeg: ref.spinDeg });
      }
      return { p0, pt, frame, partName: ref.part, port: null };
    }
    if (ref.origin !== undefined) {
      const p0 = _asParseVec3(ref.origin, 'origin');
      let frame;
      if (ref.xAxis !== undefined && ref.yAxis !== undefined) {
        frame = new Frame3D(p0, ref.xAxis, ref.yAxis, ref.zAxis ?? null);
      } else {
        const zDir = _asParseDir3(ref.axis ?? ref.normal) || [0, 1, 0];
        frame = Frame3D.fromOriginNormal(p0, zDir, _asParseDir3(ref.xHint));
      }
      frame = _asApplyFrameModifiers(frame, { flip: ref.flip, spinDeg: ref.spinDeg, offset: ref.offset });
      return { p0, pt: [frame.origin[0], frame.origin[1], frame.origin[2]], frame, partName: null, port: null };
    }
  }
  throw new Error(`Invalid point/port reference: ${String(ref)}.`);
}

function _asSerializeMountVal(v) {
  if (v === null || v === undefined) return v;
  if (typeof v !== 'object') return v;
  if (typeof v.toJSON === 'function') return v.toJSON();
  if (Array.isArray(v)) return v.map(_asSerializeMountVal);
  if (ArrayBuffer.isView(v)) return Array.from(v);
  const out = {};
  for (const [k, val] of Object.entries(v)) out[k] = _asSerializeMountVal(val);
  return out;
}

function _asClonePlain(v) {
  if (v === null || v === undefined || typeof v !== 'object') return v;
  if (typeof v.toJSON === 'function') {
    const j = v.toJSON();
    if (j !== v) return _asClonePlain(j);
  }
  if (Array.isArray(v)) return v.map(_asClonePlain);
  if (ArrayBuffer.isView(v)) return Array.from(v);
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'function' || val === undefined) continue;
    out[k] = _asClonePlain(val);
  }
  return out;
}

function _asCloneVecOrStr(val) {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(Number);
  if (ArrayBuffer.isView(val)) return Array.from(val, Number);
  return undefined;
}

function _asPairKey(a, b) {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

function _asMulMat3(A, B) {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

function _asRodriguesMat(u0, u1) {
  const dot = Math.max(-1, Math.min(1, u0[0] * u1[0] + u0[1] * u1[1] + u0[2] * u1[2]));
  if (dot > 1 - 1e-10) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (dot < -1 + 1e-10) {
    const ref = Math.abs(u0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ax = u0[1] * ref[2] - u0[2] * ref[1];
    let ay = u0[2] * ref[0] - u0[0] * ref[2];
    let az = u0[0] * ref[1] - u0[1] * ref[0];
    const al = Math.hypot(ax, ay, az) || 1;
    ax /= al; ay /= al; az /= al;
    return [
      2 * ax * ax - 1, 2 * ax * ay, 2 * ax * az,
      2 * ay * ax, 2 * ay * ay - 1, 2 * ay * az,
      2 * az * ax, 2 * az * ay, 2 * az * az - 1,
    ];
  }
  const vx = u0[1] * u1[2] - u0[2] * u1[1];
  const vy = u0[2] * u1[0] - u0[0] * u1[2];
  const vz = u0[0] * u1[1] - u0[1] * u1[0];
  const k = 1 / (1 + dot);
  const vxx = vx * vx, vyy = vy * vy, vzz = vz * vz;
  const vxy = vx * vy, vxz = vx * vz, vyz = vy * vz;
  return [
    1 + k * (-vyy - vzz), -vz + k * vxy, vy + k * vxz,
    vz + k * vxy, 1 + k * (-vxx - vzz), -vx + k * vyz,
    -vy + k * vxz, vx + k * vyz, 1 + k * (-vxx - vyy),
  ];
}

function _asResolvePrintOrient(solid, spec, maxOverhangDeg) {
  if (spec === 'auto') {
    return solid.autoOrient({ maxOverhangDeg }).solid.restOnFloor(0);
  }
  if (Array.isArray(spec) && spec.length >= 3) {
    let ps = solid;
    const rx = Number(spec[0] ?? 0) || 0;
    const ry = Number(spec[1] ?? 0) || 0;
    const rz = Number(spec[2] ?? 0) || 0;
    if (Math.abs(rx) > 1e-12) ps = ps.rotateX(rx);
    if (Math.abs(ry) > 1e-12) ps = ps.rotateY(ry);
    if (Math.abs(rz) > 1e-12) ps = ps.rotateZ(rz);
    return ps.restOnFloor(0);
  }
  return null;
}

function _asConvexHull2D(pts) {
  if (!pts || pts.length === 0) return [];
  const sorted = pts.slice().sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const uniq = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    if (uniq.length === 0 || Math.hypot(p[0] - uniq[uniq.length - 1][0], p[1] - uniq[uniq.length - 1][1]) > 1e-6) {
      uniq.push([p[0], p[1]]);
    }
  }
  if (uniq.length <= 2) return uniq;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-9) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-9) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function _asAlignSolidToSegment(solid, A0, B0, endMode, isStretch, offsetA, offsetB, baseAxis) {
  if (!solid || solid.isEmpty()) return solid;
  const vx = B0[0] - A0[0], vy = B0[1] - A0[1], vz = B0[2] - A0[2];
  const L0 = Math.hypot(vx, vy, vz);
  if (L0 <= 1e-9) return solid;
  const u0 = [vx / L0, vy / L0, vz / L0];
  const b = solid.bbox();
  const c = b.center;

  if (!Array.isArray(baseAxis) || baseAxis.length < 3) {
    const wx = c[0] - A0[0], wy = c[1] - A0[1], wz = c[2] - A0[2];
    const projC = wx * u0[0] + wy * u0[1] + wz * u0[2];
    const distToLine = Math.hypot(wx - projC * u0[0], wy - projC * u0[1], wz - projC * u0[2]);
    let minAlong = Infinity, maxAlong = -Infinity, maxPerp = 0;
    const verts = solid.verts;
    for (let i = 0; i < verts.length; i += 3) {
      const dx = verts[i] - A0[0], dy = verts[i + 1] - A0[1], dz = verts[i + 2] - A0[2];
      const along = dx * u0[0] + dy * u0[1] + dz * u0[2];
      if (along < minAlong) minAlong = along;
      if (along > maxAlong) maxAlong = along;
      const perp = Math.hypot(dx - along * u0[0], dy - along * u0[1], dz - along * u0[2]);
      if (perp > maxPerp) maxPerp = perp;
    }
    const alongSpan = maxAlong - minAlong;
    if (
      distToLine <= Math.max(1.0, 0.1 * L0)
      && alongSpan > 1e-6
      && (maxPerp / alongSpan) < 0.35
      && minAlong >= -L0 * 0.25
      && maxAlong <= L0 * 1.25
    ) {
      return solid;
    }
  }

  let sU0, sA0, sB0, sL0;
  if (Array.isArray(baseAxis) && baseAxis.length >= 3) {
    const al = Math.hypot(Number(baseAxis[0]) || 0, Number(baseAxis[1]) || 0, Number(baseAxis[2]) || 0) || 1;
    sU0 = [(Number(baseAxis[0]) || 0) / al, (Number(baseAxis[1]) || 0) / al, (Number(baseAxis[2]) || 0) / al];
    let minP = Infinity, maxP = -Infinity;
    const verts = solid.verts;
    for (let i = 0; i < verts.length; i += 3) {
      const p = (verts[i] - c[0]) * sU0[0] + (verts[i + 1] - c[1]) * sU0[1] + (verts[i + 2] - c[2]) * sU0[2];
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
    }
    sA0 = [c[0] + minP * sU0[0], c[1] + minP * sU0[1], c[2] + minP * sU0[2]];
    sB0 = [c[0] + maxP * sU0[0], c[1] + maxP * sU0[1], c[2] + maxP * sU0[2]];
    sL0 = maxP - minP;
  } else {
    const axIdx = (b.size[0] >= b.size[1] && b.size[0] >= b.size[2]) ? 0 : (b.size[1] >= b.size[2] ? 1 : 2);
    sU0 = [axIdx === 0 ? 1 : 0, axIdx === 1 ? 1 : 0, axIdx === 2 ? 1 : 0];
    sA0 = [c[0], c[1], c[2]];
    sB0 = [c[0], c[1], c[2]];
    sA0[axIdx] = b.min[axIdx];
    sB0[axIdx] = b.max[axIdx];
    sL0 = b.size[axIdx];
  }

  const R = _asRodriguesMat(sU0, u0);
  let mat9 = R;
  if (isStretch && sL0 > 1e-9) {
    const k = (L0 / sL0) - 1;
    const S = [
      1 + k * u0[0] * u0[0], k * u0[0] * u0[1], k * u0[0] * u0[2],
      k * u0[1] * u0[0], 1 + k * u0[1] * u0[1], k * u0[1] * u0[2],
      k * u0[2] * u0[0], k * u0[2] * u0[1], 1 + k * u0[2] * u0[2],
    ];
    mat9 = _asMulMat3(S, R);
  }
  let pivot0, pivot1;
  if (endMode === 'b') {
    pivot0 = sB0;
    pivot1 = [B0[0] - offsetB * u0[0], B0[1] - offsetB * u0[1], B0[2] - offsetB * u0[2]];
  } else if (endMode === 'mid') {
    pivot0 = [(sA0[0] + sB0[0]) * 0.5, (sA0[1] + sB0[1]) * 0.5, (sA0[2] + sB0[2]) * 0.5];
    pivot1 = [(A0[0] + B0[0]) * 0.5, (A0[1] + B0[1]) * 0.5, (A0[2] + B0[2]) * 0.5];
  } else {
    pivot0 = sA0;
    pivot1 = [A0[0] + offsetA * u0[0], A0[1] + offsetA * u0[1], A0[2] + offsetA * u0[2]];
  }
  return solid
    .translate(-pivot0[0], -pivot0[1], -pivot0[2])
    .transform3x3(mat9)
    .translate(pivot1[0], pivot1[1], pivot1[2]);
}

export function createAssembly(forge, title = 'Assembly', opts = {}) {
  const entries = [];
  let frameModel = null;
  let frameCombo = { Default: 1.0 };
  let frameStations = 11;
  let jointSpec = null;
  let cutSpec = null;
  let sheetSpec = null;
  let polyNestSpec = null;
  let balSpec = null;
  let posesSpec = null;
  let posesOpts = {};
  let stabSpec = null;
  let holdSpec = null;
  let bomItems = opts.bom || [];
  let consumablesSpec = Array.isArray(opts.consumables) ? opts.consumables.slice() : null;
  let toolsSpec = opts.tools ?? null;
  let inputsSpec = Array.isArray(opts.inputs) ? opts.inputs.slice() : null;
  let buildPlanSpec = opts.buildPlan && typeof opts.buildPlan === 'object' ? opts.buildPlan : null;
  const assemblyPorts = new Map(); // name -> { port: Port, partName: string|null, localFrame: Frame3D|null }
  const mountedComponents = [];
  const unverifiedComponentWarnings = [];
  const componentInternalPairs = new Set();
  const explicitExemptions = new Set();
  const componentLinks = [];
  const componentStrokeViolations = [];
  const mountLinks = [];
  const explicitConnections = [];
  const hardwareEntries = [];
  let standaloneComponentMeta = null;

  const api = {
    add(solid, entryOpts = {}) {
      if (!solid) return api;
      const rawRole = entryOpts.role !== undefined ? entryOpts.role : solid.role;
      const role = (rawRole ? String(rawRole).trim().toLowerCase() : '') || 'part';
      const isKeepout = role === 'keepout';
      const isBought = entryOpts.bought !== undefined
        ? Boolean(entryOpts.bought)
        : Boolean(solid.meta?.bought || solid.bought);
      const designation = entryOpts.designation !== undefined
        ? String(entryOpts.designation || '').trim()
        : String(solid.meta?.designation || solid.designation || '').trim();
      const colorName = entryOpts.colorName !== undefined
        ? String(entryOpts.colorName || '').trim()
        : String(solid.meta?.colorName || solid.colorName || '').trim();
      const exportable = entryOpts.exportable !== undefined ? entryOpts.exportable !== false : !isKeepout;
      const printable = entryOpts.printable !== undefined
        ? entryOpts.printable !== false
        : (isBought ? false : (solid.slicerMeta?.printable !== false));
      const dfm = entryOpts.dfm !== undefined ? entryOpts.dfm !== false : (isKeepout || isBought ? false : exportable);
      const metaPatch = {};
      if (entryOpts.name) metaPatch.name = entryOpts.name;
      if (entryOpts.material !== undefined) metaPatch.material = entryOpts.material;
      if (entryOpts.color !== undefined) metaPatch.color = entryOpts.color;
      if (entryOpts.roughness !== undefined) metaPatch.roughness = entryOpts.roughness;
      if (entryOpts.metalness !== undefined) metaPatch.metalness = entryOpts.metalness;
      if (entryOpts.feaMember !== undefined) metaPatch.feaMember = entryOpts.feaMember;
      if (entryOpts.feaMembers !== undefined) metaPatch.feaMembers = entryOpts.feaMembers;
      if (entryOpts.pullAxis !== undefined) metaPatch.pullAxis = entryOpts.pullAxis === null ? null : _asCloneVecOrStr(entryOpts.pullAxis);
      if (entryOpts.printOrient !== undefined) metaPatch.printOrient = entryOpts.printOrient === null ? null : _asCloneVecOrStr(entryOpts.printOrient);
      if (entryOpts.explodeDir !== undefined) metaPatch.explodeDir = entryOpts.explodeDir === null ? null : _asCloneVecOrStr(entryOpts.explodeDir);
      if (entryOpts.bought !== undefined) metaPatch.bought = isBought;
      if (designation) metaPatch.designation = designation;
      if (colorName) metaPatch.colorName = colorName;
      if (isKeepout && solid.role !== 'keepout') metaPatch.role = 'keepout';
      else if (role !== 'part' && solid.role !== role) metaPatch.role = role;
      else if (entryOpts.role !== undefined && role === 'part' && solid.role) metaPatch.role = null;
      const storedSolid = Object.keys(metaPatch).length > 0 ? solid.withMeta(metaPatch) : solid;
      if (isBought) {
        const buyQty = (Number.isFinite(Number(entryOpts.qty)) && Number(entryOpts.qty) > 0) ? Math.round(Number(entryOpts.qty)) : 1;
        const buyId = entryOpts.buyGroup || designation || storedSolid.name;
        const buyLabel = entryOpts.buyLabel || entryOpts.buyGroup || storedSolid.name;
        const buySourcing = entryOpts.sourcing
          ? normalizeSourcing({ ...(designation ? { designation } : {}), ...entryOpts.sourcing })
          : normalizeSourcing({ kind: 'cots', ...(designation ? { designation } : {}) });
        hardwareEntries.push({
          id: buyId,
          title: buyLabel,
          ...(designation ? { designation } : {}),
          qty: buyQty,
          sourcing: buySourcing,
          ...(entryOpts.note ? { note: String(entryOpts.note) } : {}),
        });
      }
      const pullAxis = _asCloneVecOrStr(storedSolid.pullAxis);
      const printOrient = _asCloneVecOrStr(storedSolid.printOrient);
      const explodeDir = _asCloneVecOrStr(storedSolid.explodeDir);
      entries.push({
        solid: storedSolid,
        role,
        exportable,
        printable,
        dfm,
        ...(isBought ? { bought: true } : {}),
        ...(designation ? { designation } : {}),
        ...(colorName ? { colorName } : {}),
        ...(entryOpts.componentAs ? { componentAs: String(entryOpts.componentAs) } : {}),
        allowFloating: entryOpts.allowFloating === true,
        allowOverlap: Boolean(entryOpts.allowOverlap),
        ...(pullAxis !== undefined ? { pullAxis } : {}),
        ...(printOrient !== undefined ? { printOrient } : {}),
        ...(explodeDir !== undefined ? { explodeDir } : {}),
      });
      return api;
    },
    addMany(solids, entryOpts = {}) {
      for (const s of solids) api.add(s, entryOpts);
      return api;
    },
    addPort(nameOrPort, frameOrSpec, portOpts = {}) {
      let port;
      let partName = null;
      if (nameOrPort instanceof Port) {
        port = nameOrPort;
        const optObj = (frameOrSpec && typeof frameOrSpec === 'object') ? frameOrSpec : {};
        partName = (typeof optObj.part === 'string' && optObj.part.trim()) ? optObj.part.trim() : null;
      } else {
        const name = typeof nameOrPort === 'string' ? nameOrPort.trim() : '';
        if (!name) {
          throw new Error('asm.addPort requires a Port instance or non-empty port name.');
        }
        const optObj = (portOpts && typeof portOpts === 'object') ? portOpts : {};
        let frame;
        let metaSrc = optObj;
        if (frameOrSpec instanceof Frame3D) {
          frame = frameOrSpec;
        } else if (frameOrSpec && typeof frameOrSpec === 'object') {
          metaSrc = { ...frameOrSpec, ...optObj };
          const origin = _asParseVec3(frameOrSpec.origin, `port "${name}" origin`);
          if (frameOrSpec.xAxis !== undefined && frameOrSpec.yAxis !== undefined) {
            frame = new Frame3D(origin, frameOrSpec.xAxis, frameOrSpec.yAxis, frameOrSpec.zAxis ?? null);
          } else {
            const zDir = _asParseDir3(frameOrSpec.axis ?? frameOrSpec.normal) || [0, 1, 0];
            frame = Frame3D.fromOriginNormal(origin, zDir, _asParseDir3(frameOrSpec.xHint));
          }
        } else {
          throw new Error(`asm.addPort("${name}") requires a Frame3D or { origin, axis?, normal?, xHint? } specification.`);
        }
        const pOpts = {};
        if (metaSrc.kind !== undefined) pOpts.kind = metaSrc.kind;
        if (metaSrc.dia !== undefined) pOpts.dia = metaSrc.dia;
        if (metaSrc.thread !== undefined) pOpts.thread = metaSrc.thread;
        if (metaSrc.clearLen !== undefined) pOpts.clearLen = metaSrc.clearLen;
        if (metaSrc.meta !== undefined) pOpts.meta = metaSrc.meta;
        port = new Port(name, frame, pOpts);
        partName = (typeof metaSrc.part === 'string' && metaSrc.part.trim()) ? metaSrc.part.trim() : null;
      }
      assemblyPorts.set(port.name, { port, partName, localFrame: port.frame });
      return api;
    },
    getPort(name) {
      if (typeof name !== 'string' || !assemblyPorts.has(name)) return null;
      return assemblyPorts.get(name).port;
    },
    addComponent(compOrId, params = {}, compOpts = {}) {
      const optsObj = (compOpts && typeof compOpts === 'object') ? compOpts : {};
      const reg = optsObj.registry || (forge && forge.components) || defaultComponentRegistry;
      const target = reg.resolve(compOrId);
      if (target && target._libStatus && !target._libStatus.verified) {
        const st = target._libStatus;
        unverifiedComponentWarnings.push(
          `Component "${st.id || target.id || compOrId}" is unverified${st.tampered ? ' (modified since last verification)' : ''}. Run \`blood-forge lib verify ${st.id || target.id}\` to re-verify.`,
        );
      }
      const isBuilder = typeof target.build === 'function';
      const usedAs = new Set(mountedComponents.map((c) => c.as));
      const explicitAs = optsObj.as !== undefined ? optsObj.as : optsObj.name;
      let asName;
      if (explicitAs !== undefined && explicitAs !== null && String(explicitAs).trim() !== '') {
        asName = String(explicitAs).trim();
        if (usedAs.has(asName)) {
          throw new Error(`Component alias "${asName}" is already mounted in this assembly.`);
        }
      } else {
        const baseId = String(target.id || target.componentId || 'component');
        asName = baseId;
        let suffix = 2;
        while (usedAs.has(asName)) {
          asName = `${baseId}_${suffix}`;
          suffix++;
        }
      }

      const buildInst = (p) => (isBuilder ? target.build(forge, p || {}, { registry: reg }) : target);
      const rawMount = (optsObj.mount && typeof optsObj.mount === 'object' && !Array.isArray(optsObj.mount))
        ? optsObj.mount
        : null;
      const mountKeys = rawMount ? Object.keys(rawMount) : [];
      const bcMap = new Map();
      const bbMap = new Map();
      for (const e of entries) {
        if (e.solid && e.solid.name && typeof e.solid.bbox === 'function') {
          try {
            const bb = e.solid.bbox();
            bcMap.set(e.solid.name, bb.center);
            bbMap.set(e.solid.name, bb);
          } catch {
            // Skip degenerate solids without bbox.
          }
        }
      }
      const emptyXf = new Map();

      let inst = buildInst(params);
      let mountMat4 = _asIdentityMat4;
      let linkRecord = null;
      let matchedDof = null;

      if (mountKeys.length === 2) {
        // Mode A: 2-port kinematic mount (prismatic DOF re-solved across poses & sweepSteps).
        const [rawPortA, rawPortB] = mountKeys;
        inst.getPort(rawPortA);
        inst.getPort(rawPortB);
        let matchRev = false;
        const dofEntries = Object.values(inst.dof || {});
        for (const d of dofEntries) {
          if (!d || typeof d !== 'object' || d.kind !== 'prismatic') continue;
          const matchFwd = d.fromPort === rawPortA && d.toPort === rawPortB;
          const matchRevCand = d.fromPort === rawPortB && d.toPort === rawPortA;
          if (matchFwd || matchRevCand) {
            matchedDof = d;
            matchRev = matchRevCand;
            break;
          }
        }
        // Canonicalize portA = fixed/fromPort and portB = moving/toPort so reversed mount keys never swap barrel and rod.
        const portA = matchRev ? rawPortB : rawPortA;
        const portB = matchRev ? rawPortA : rawPortB;

        const tA = rawMount[portA];
        const tB = rawMount[portB];
        const resA = _asResolvePointRef(tA, assemblyPorts, emptyXf, bcMap, bbMap);
        const resB = _asResolvePointRef(tB, assemblyPorts, emptyXf, bcMap, bbMap);
        const diff = _asSub(resB.pt, resA.pt);
        const dist = _asMag(diff);
        if (!(dist > 1e-6)) {
          throw new Error(`Component "${asName}" 2-port mount targets "${portA}" and "${portB}" coincide.`);
        }

        let initialExt = 0;
        let dofInfo = null;
        if (matchedDof) {
          const compLen = Number(matchedDof.compressedLen);
          const extLen = Number(matchedDof.extendedLen);
          const dofMin = Number.isFinite(Number(matchedDof.min)) ? Number(matchedDof.min) : 0;
          const dofMax = Number.isFinite(Number(matchedDof.max))
            ? Number(matchedDof.max)
            : (Number.isFinite(Number(matchedDof.stroke)) ? Number(matchedDof.stroke) : Math.max(0, extLen - compLen));
          const extParam = matchedDof.param || 'extension';
          const neededExt = dist - compLen;
          const clampedExt = _asClamp(neededExt, dofMin, dofMax);
          initialExt = clampedExt;
          dofInfo = {
            param: extParam,
            compressedLen: compLen,
            extendedLen: extLen,
            min: dofMin,
            max: dofMax,
          };
          const primaryPart = (matchedDof.fixedParts && matchedDof.fixedParts[0]) || (inst.fixedParts && inst.fixedParts[0]) || 'body';
          if (Number.isFinite(compLen) && dist < compLen - 0.5) {
            componentStrokeViolations.push({
              component: asName,
              part: `${asName}.${primaryPart}`,
              kind: 'bottom_out',
              actualLen: Number(dist.toFixed(2)),
              limitLen: Number(compLen.toFixed(2)),
              atT: 0,
            });
          } else if (Number.isFinite(extLen) && dist > extLen + 0.5) {
            componentStrokeViolations.push({
              component: asName,
              part: `${asName}.${primaryPart}`,
              kind: 'over_stroke',
              actualLen: Number(dist.toFixed(2)),
              limitLen: Number(extLen.toFixed(2)),
              atT: 0,
            });
          }
          if (isBuilder) {
            inst = buildInst({ ...(params || {}), [extParam]: clampedExt });
          }
        }

        const pALocal = inst.getPort(portA).origin;
        const pBLocal = inst.getPort(portB).origin;
        const dirLocal = _asVecNorm(_asSub(pBLocal, pALocal), [0, 1, 0]);
        const targetDir = _asScale(diff, 1 / dist);
        const explicitUp = _asParseDir3(optsObj.upHint);
        let upHint = explicitUp;
        if (!upHint && resA.frame) {
          const zProj = _asSub(resA.frame.zAxis, _asScale(targetDir, _asDot(resA.frame.zAxis, targetDir)));
          if (_asMag(zProj) > 1e-3) {
            upHint = _asVecNorm(zProj);
          } else {
            const yProj = _asSub(resA.frame.yAxis, _asScale(targetDir, _asDot(resA.frame.yAxis, targetDir)));
            if (_asMag(yProj) > 1e-3) upHint = _asVecNorm(yProj);
          }
        }
        const span = _asBuildSpanMat4(pALocal, dirLocal, resA.pt, targetDir, upHint, [0, 0, 1]);
        mountMat4 = span.mat4;
        const initWorldZ = _asVecNorm(mat4TransformDir(mountMat4, span.srcBasis.z), span.dstBasis.z);

        const rawFixed = (inst.fixedParts && inst.fixedParts.length > 0)
          ? inst.fixedParts
          : (matchedDof?.fixedParts || []);
        const rawMoving = (inst.movingParts && inst.movingParts.length > 0)
          ? inst.movingParts
          : (matchedDof?.movingParts || []);
        const fixedSet = new Set(rawFixed.map(String));
        const movingSet = new Set(rawMoving.map(String));
        const fixedNames = [];
        const movingNames = [];
        for (const p of inst.parts) {
          const sn = p.name || 'part';
          const fn = `${asName}.${sn}`;
          if (movingSet.has(sn)) movingNames.push(fn);
          else if (fixedSet.has(sn) || rawFixed.length === 0) fixedNames.push(fn);
          else fixedNames.push(fn);
        }
        const stretchKeepoutNames = [];
        for (const k of inst.keepouts) {
          const sn = k.name || 'keepout';
          const fn = `${asName}.${sn}`;
          if (sn === 'body_keepout') stretchKeepoutNames.push(fn);
          else fixedNames.push(fn);
        }

        linkRecord = {
          as: asName,
          portA,
          portB,
          targetA: tA,
          targetB: tB,
          targetAPart: resA.partName || null,
          targetBPart: resB.partName || null,
          staticAnchor: !resA.partName && !resB.partName,
          dof: dofInfo,
          fixedNames,
          movingNames,
          stretchKeepoutNames,
          initialP0: [resA.pt[0], resA.pt[1], resA.pt[2]],
          initialP1: [resB.pt[0], resB.pt[1], resB.pt[2]],
          initialLen: dist,
          initialDir: [targetDir[0], targetDir[1], targetDir[2]],
          initialX0: [span.dstBasis.x[0], span.dstBasis.x[1], span.dstBasis.x[2]],
          initialY0: [span.dstBasis.y[0], span.dstBasis.y[1], span.dstBasis.y[2]],
          initialZ0: [initWorldZ[0], initWorldZ[1], initWorldZ[2]],
          initialExt,
          upHint: upHint ? [upHint[0], upHint[1], upHint[2]] : null,
        };
        if (resA.partName) mountLinks.push({ compAs: asName, hostPart: resA.partName, kind: 'mount' });
        if (resB.partName && resB.partName !== resA.partName) mountLinks.push({ compAs: asName, hostPart: resB.partName, kind: 'mount' });
      } else if (mountKeys.length === 1) {
        // Mode B: 1-port rigid mate.
        const [localPortName] = mountKeys;
        const srcPort = inst.getPort(localPortName);
        const tgtSpec = rawMount[localPortName];
        const resTgt = _asResolvePointRef(tgtSpec, assemblyPorts, emptyXf, bcMap, bbMap);
        if (resTgt.partName) mountLinks.push({ compAs: asName, hostPart: resTgt.partName, kind: 'mount' });
        let tgtFrame = resTgt.frame || Frame3D.fromOriginNormal(resTgt.pt, [0, 1, 0]);
        // Avoid double-applying modifiers already applied by _asResolvePointRef on { port, origin, part } objects.
        const alreadyModified = Boolean(
          tgtSpec && typeof tgtSpec === 'object' && !(tgtSpec instanceof Port) && !(tgtSpec instanceof Frame3D) && !Array.isArray(tgtSpec)
          && (tgtSpec.port !== undefined || tgtSpec.origin !== undefined || tgtSpec.part !== undefined),
        );
        tgtFrame = alreadyModified
          ? _asApplyFrameModifiers(tgtFrame, {
              flip: tgtSpec.flip === undefined ? optsObj.flip : undefined,
              spinDeg: tgtSpec.spinDeg === undefined ? optsObj.spinDeg : undefined,
              offset: (tgtSpec.offset === undefined && tgtSpec.part === undefined) ? optsObj.offset : undefined,
            })
          : _asApplyFrameModifiers(tgtFrame, optsObj);
        mountMat4 = srcPort.frame.transformTo(tgtFrame);
      } else if (mountKeys.length > 2) {
        throw new Error(`Component "${asName}" mount supports 1 (rigid mate) or 2 (kinematic span) ports, got ${mountKeys.length}.`);
      } else if (optsObj.at instanceof Frame3D) {
        mountMat4 = optsObj.at.toMatrix4();
      } else if (Array.isArray(optsObj.at) || ArrayBuffer.isView(optsObj.at)) {
        const [tx, ty, tz] = _asParseVec3(optsObj.at, 'at');
        mountMat4 = [1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz, 0, 0, 0, 1];
      }

      if (!_asIsIdentityMat4(mountMat4)) {
        inst = inst.transform(mountMat4);
      }

      const fullPartNames = [];
      for (const p of inst.parts) {
        const shortName = p.name || 'part';
        const fullName = `${asName}.${shortName}`;
        fullPartNames.push(fullName);
        const pRole = p.role || inst.role || 'part';
        const isCotsLike = pRole === 'cots' || pRole === 'hardware';
        api.add(p, {
          name: fullName,
          role: pRole,
          componentAs: asName,
          exportable: optsObj.exportable !== undefined ? optsObj.exportable !== false : true,
          ...(optsObj.dfm !== undefined ? { dfm: optsObj.dfm !== false } : (isCotsLike ? { dfm: false } : {})),
          allowFloating: Boolean(optsObj.allowFloating),
          allowOverlap: Boolean(optsObj.allowOverlap),
          ...(p.material !== undefined ? { material: p.material } : {}),
          ...(p.color !== undefined ? { color: p.color } : {}),
          ...(p.roughness !== undefined ? { roughness: p.roughness } : {}),
          ...(p.metalness !== undefined ? { metalness: p.metalness } : {}),
        });
      }

      const fullKeepoutNames = [];
      for (const k of inst.keepouts) {
        const shortName = k.name || 'keepout';
        const fullName = `${asName}.${shortName}`;
        fullKeepoutNames.push(fullName);
        api.add(k, {
          name: fullName,
          role: 'keepout',
          exportable: false,
          dfm: false,
          allowFloating: true,
        });
      }

      for (const pair of (inst.internalPairs || [])) {
        if (Array.isArray(pair) && pair.length >= 2) {
          componentInternalPairs.add(_asPairKey(`${asName}.${pair[0]}`, `${asName}.${pair[1]}`));
        }
      }
      // Keepouts authored inside a component guard against external assembly parts, not the component's own solids.
      for (const koName of fullKeepoutNames) {
        for (const pName of fullPartNames) {
          componentInternalPairs.add(_asPairKey(koName, pName));
        }
      }

      if (linkRecord) componentLinks.push(linkRecord);

      const movingShortSet = new Set((inst.movingParts || []).map(String));
      const defaultFixedOwner = (inst.fixedParts && inst.fixedParts[0]) ? `${asName}.${inst.fixedParts[0]}` : (fullPartNames[0] || null);
      const defaultMovingOwner = (inst.movingParts && inst.movingParts[0]) ? `${asName}.${inst.movingParts[0]}` : defaultFixedOwner;
      const transformedPortsJson = {};
      for (const [portName, portVal] of Object.entries(inst.ports || {})) {
        const fullPortName = `${asName}.${portName}`;
        const isMovingPort = (matchedDof && matchedDof.toPort === portName)
          || movingShortSet.has(portName)
          || portName.startsWith('rod_');
        const ownerPart = isMovingPort ? defaultMovingOwner : defaultFixedOwner;
        assemblyPorts.set(fullPortName, {
          port: portVal,
          partName: ownerPart,
          localFrame: portVal.frame,
        });
        transformedPortsJson[portName] = portVal.toJSON();
      }

      const instBom = Array.isArray(inst.bom) ? inst.bom : [];
      const overrideSourcing = optsObj.sourcing !== undefined ? normalizeSourcing(optsObj.sourcing) : null;
      if (instBom.length > 0) {
        for (const b of instBom) {
          const bSourcing = overrideSourcing || (b.sourcing ? normalizeSourcing(b.sourcing) : (inst.sourcing ? normalizeSourcing(inst.sourcing) : null));
          hardwareEntries.push({
            ...b,
            id: b.id || inst.id,
            presetId: b.presetId !== undefined ? b.presetId : inst.presetId,
            title: b.title || inst.title,
            qty: b.qty !== undefined ? b.qty : 1,
            sourcing: bSourcing,
            ...(b.note ? { note: b.note } : {}),
          });
        }
      } else if (overrideSourcing || inst.sourcing) {
        const s = overrideSourcing || normalizeSourcing(inst.sourcing);
        hardwareEntries.push({
          id: inst.id,
          presetId: inst.presetId,
          title: inst.title,
          qty: 1,
          sourcing: s,
          ...(s && s.notes ? { note: s.notes } : {}),
        });
      }

      mountedComponents.push({
        as: asName,
        id: inst.id,
        componentId: inst.componentId,
        presetId: inst.presetId,
        title: inst.title,
        role: inst.role,
        params: { ...inst.params },
        ...(typeof reg.sourcesFor === 'function' && typeof compOrId === 'string' ? { sources: reg.sourcesFor(compOrId) } : {}),
        ports: transformedPortsJson,
        dof: inst.dof && typeof inst.dof === 'object' ? _asClonePlain(inst.dof) : {},
        metrics: inst.metrics ? { ...inst.metrics } : {},
        sourcing: overrideSourcing ? { ...overrideSourcing } : (inst.sourcing ? { ...inst.sourcing } : null),
        mount: rawMount
          ? _asSerializeMountVal(rawMount)
          : (optsObj.at !== undefined ? _asSerializeMountVal(optsObj.at) : null),
        partNames: fullPartNames,
        keepoutNames: fullKeepoutNames,
        internalPairs: Array.isArray(inst.internalPairs) ? inst.internalPairs.map((pair) => [String(pair[0]), String(pair[1])]) : [],
      });

      return api;
    },
    withComponentMeta(meta) {
      standaloneComponentMeta = meta && typeof meta === 'object' ? _asClonePlain(meta) : null;
      return api;
    },
    withFrame(fm, comboFactors = { Default: 1.0 }, nStations = 11) {
      frameModel = fm;
      frameCombo = comboFactors;
      frameStations = nStations;
      return api;
    },
    withJoints(specs) {
      jointSpec = Array.isArray(specs) ? specs : null;
      return api;
    },
    withCutList(items, stockLen, kerf = 3.2, cutOpts = {}) {
      cutSpec = { items, stockLen, kerf, opts: cutOpts && typeof cutOpts === 'object' ? cutOpts : {} };
      return api;
    },
    withSheetNest(items, sheetW, sheetH, sheetOpts = {}) {
      sheetSpec = { items, sheetW, sheetH, opts: sheetOpts };
      return api;
    },
    withPolyNest(items, sheetW, sheetH, polyOpts = {}) {
      polyNestSpec = { items, sheetW, sheetH, opts: polyOpts && typeof polyOpts === 'object' ? polyOpts : {} };
      return api;
    },
    withTrailerBalance(components, hitchX, axleX) {
      balSpec = { components, hitchX, axleX };
      return api;
    },
    withPoses(spec, poseOpts = {}) {
      posesSpec = spec && typeof spec === 'object' ? spec : null;
      posesOpts = poseOpts && typeof poseOpts === 'object' ? poseOpts : {};
      return api;
    },
    withStability(spec = {}) {
      stabSpec = spec && typeof spec === 'object' ? { ...spec } : {};
      return api;
    },
    withMechanismHold(spec = {}) {
      holdSpec = spec && typeof spec === 'object' ? { ...spec } : {};
      return api;
    },
    withConsumables(list) {
      consumablesSpec = Array.isArray(list) ? list.slice() : null;
      return api;
    },
    withTools(tools) {
      toolsSpec = tools ?? null;
      return api;
    },
    withInputs(inputs) {
      inputsSpec = Array.isArray(inputs) ? inputs.slice() : null;
      return api;
    },
    withBuildPlan(planSpec) {
      buildPlanSpec = planSpec && typeof planSpec === 'object' ? planSpec : null;
      return api;
    },
    withBom(items) {
      bomItems = items;
      return api;
    },
    exemptPair(partA, partB) {
      if (typeof partA === 'string' && partA && typeof partB === 'string' && partB) {
        explicitExemptions.add(_asPairKey(String(partA), String(partB)));
      }
      return api;
    },
    connect(partA, partB, kind = 'fastened') {
      if (typeof partA === 'string' && partA && typeof partB === 'string' && partB) {
        explicitConnections.push({ a: String(partA), b: String(partB), kind: String(kind || 'fastened') });
      }
      return api;
    },
    verify(domain = 'generic', thresholds = {}) {
      const warnings = unverifiedComponentWarnings.slice();
      const hints = [];
      const diagnostics = [];
      const addDiag = (code, opts = {}) => pushDiagnostic(diagnostics, createDiagnostic(code, opts), warnings, hints);
      const minSF = thresholds.minSafetyFactor ?? 1.5;
      const minBucklingSF = thresholds.minBucklingSF ?? minSF;
      const minJointSF = thresholds.minJointSF ?? 1.0;
      const maxOverhangDeg = thresholds.maxOverhangDeg ?? 45;
      const minDraftDeg = thresholds.minDraftDeg ?? 3.0;
      const pullDir = thresholds.pullDir ?? [0, 1, 0];
      const floatingTolMm = thresholds.floatingTolMm ?? 1.5;

      const identityPt = (pt) => [Number(pt[0] ?? 0) || 0, Number(pt[1] ?? 0) || 0, Number(pt[2] ?? 0) || 0];
      const makeResolveAnchor = (bcMap) => (anc, xformPtByPart) => {
        if (Array.isArray(anc)) {
          const p = [_asParseLen(anc[0], 0), _asParseLen(anc[1], 0), _asParseLen(anc[2], 0)];
          return { p0: p, pt: p };
        }
        if (typeof anc === 'string') {
          if (!bcMap.has(anc)) {
            const avail = [...bcMap.keys()];
            throw new ForgeError('INPUT_UNKNOWN_PART', `trackBetween anchor "${anc}" does not match any assembly part. Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: anc, validOptions: avail });
          }
          const bc = bcMap.get(anc);
          const p0 = [bc[0], bc[1], bc[2]];
          const xf = xformPtByPart.get(anc) || identityPt;
          return { p0, pt: xf(p0) };
        }
        if (anc && typeof anc === 'object') {
          const partName = anc.part;
          if (partName && !bcMap.has(partName)) {
            const avail = [...bcMap.keys()];
            throw new ForgeError('INPUT_UNKNOWN_PART', `trackBetween anchor references unknown part "${partName}". Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: partName, validOptions: avail });
          }
          const xf = (partName && xformPtByPart.get(partName)) || identityPt;
          let p0;
          if (Array.isArray(anc.point)) {
            p0 = [_asParseLen(anc.point[0], 0), _asParseLen(anc.point[1], 0), _asParseLen(anc.point[2], 0)];
          } else {
            const bc = (partName && bcMap.get(partName)) || [0, 0, 0];
            const loc = Array.isArray(anc.local) ? anc.local : [0, 0, 0];
            p0 = [bc[0] + _asParseLen(loc[0], 0), bc[1] + _asParseLen(loc[1], 0), bc[2] + _asParseLen(loc[2], 0)];
          }
          return { p0, pt: xf(p0) };
        }
        return { p0: [0, 0, 0], pt: [0, 0, 0] };
      };

      // Shallow-copy entries so baseTrackBetween / applyToBase alignment stays idempotent across verify() calls.
      const activeEntries = entries.map((e) => ({ ...e }));
      const baseSleevePairs = new Set();
      {
        const baseTrackJobs = [];
        const seenBaseTrack = new Set();
        const addBaseTrackJob = (partName, tb) => {
          if (!partName || !tb || typeof tb !== 'object' || seenBaseTrack.has(partName)) return;
          seenBaseTrack.add(partName);
          baseTrackJobs.push({ part: partName, tb });
        };
        const rawBtb = posesOpts.baseTrackBetween;
        if (Array.isArray(rawBtb)) {
          for (const item of rawBtb) {
            if (item && typeof item === 'object' && typeof item.part === 'string') {
              addBaseTrackJob(item.part, item);
            }
          }
        } else if (rawBtb && typeof rawBtb === 'object') {
          if (typeof rawBtb.part === 'string' && rawBtb.a !== undefined && rawBtb.b !== undefined) {
            addBaseTrackJob(rawBtb.part, rawBtb);
          } else {
            for (const [partName, tb] of Object.entries(rawBtb)) {
              addBaseTrackJob(partName, tb);
            }
          }
        }
        if (posesSpec && typeof posesSpec === 'object') {
          for (const rawPoseCfg of Object.values(posesSpec)) {
            if (!rawPoseCfg || typeof rawPoseCfg !== 'object') continue;
            const po = (rawPoseCfg.transforms && typeof rawPoseCfg.transforms === 'object' && !Array.isArray(rawPoseCfg.transforms))
              ? rawPoseCfg.transforms
              : Object.fromEntries(Object.entries(rawPoseCfg).filter(([k]) => k !== 'sweepSteps' && k !== 'transforms' && k !== 'stages'));
            for (const [partName, ov] of Object.entries(po)) {
              if (ov && typeof ov === 'object' && ov.trackBetween && typeof ov.trackBetween === 'object' && ov.trackBetween.applyToBase === true) {
                addBaseTrackJob(partName, ov.trackBetween);
              }
            }
          }
        }
        if (baseTrackJobs.length > 0) {
          const initCenters = new Map();
          const initIndex = new Map();
          for (let i = 0; i < activeEntries.length; i++) {
            const s = activeEntries[i].solid;
            const bb = s.bbox();
            initCenters.set(s.name, bb.center);
            initIndex.set(s.name, i);
          }
          const resolveInitAnchor = makeResolveAnchor(initCenters);
          const emptyXf = new Map();
          for (const job of baseTrackJobs) {
            if (!initIndex.has(job.part)) {
              const avail = [...initIndex.keys()];
              throw new ForgeError('INPUT_UNKNOWN_PART', `baseTrackBetween part "${job.part}" does not match any assembly part. Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: job.part, validOptions: avail });
            }
            const tb = job.tb;
            const { p0: A0 } = resolveInitAnchor(tb.a, emptyXf);
            const { p0: B0 } = resolveInitAnchor(tb.b, emptyXf);
            const endMode = tb.anchorEnd === 'b' ? 'b' : (tb.anchorEnd === 'mid' ? 'mid' : 'a');
            const isStretch = tb.mode === 'stretch';
            const offsetA = (tb.offsetA !== undefined && tb.offsetA !== null && tb.offsetA !== '')
              ? parseLengthMm(tb.offsetA, 0)
              : 0;
            const offsetB = (tb.offsetB !== undefined && tb.offsetB !== null && tb.offsetB !== '')
              ? parseLengthMm(tb.offsetB, 0)
              : 0;
            const bodyIdx = initIndex.get(job.part);
            activeEntries[bodyIdx].solid = _asAlignSolidToSegment(
              activeEntries[bodyIdx].solid, A0, B0, endMode, isStretch, offsetA, offsetB, tb.baseAxis,
            );
            const rodName = (typeof tb.rodPart === 'string' && tb.rodPart) ? tb.rodPart : null;
            if (rodName) {
              if (!initIndex.has(rodName)) {
                const avail = [...initIndex.keys()];
                throw new ForgeError('INPUT_UNKNOWN_PART', `baseTrackBetween rodPart "${rodName}" (for "${job.part}") does not match any assembly part. Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: rodName, validOptions: avail });
              }
              const rodIdx = initIndex.get(rodName);
              activeEntries[rodIdx].solid = _asAlignSolidToSegment(
                activeEntries[rodIdx].solid, A0, B0, 'b', false, offsetA, offsetB, tb.rodAxis ?? tb.baseAxis,
              );
              baseSleevePairs.add(_asPairKey(job.part, rodName));
            }
          }
        }
      }

      const partReports = [];
      const partsSummary = [];
      const partsWithDfm = [];
      const exportParts = [];
      const printParts = [];
      let hasNonPrintable = false;
      const overhangByPart = [];
      const flaggedUnorientedParts = [];
      let totalVolMm3 = 0;
      let nonKeepoutVolMm3 = 0;
      let exportableVolMm3 = 0;
      let exportableMassG = 0;
      let printableMassG = 0;
      let printableVolMm3 = 0;
      let cgMassKg = 0;
      let cgSumMx = 0;
      let cgSumMy = 0;
      let cgSumMz = 0;
      let totalTris = 0;
      let openEdges = 0;
      let nonManifoldEdges = 0;
      let allManifold = activeEntries.length > 0;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let nkMinX = Infinity, nkMinY = Infinity, nkMinZ = Infinity;
      let nkMaxX = -Infinity, nkMaxY = -Infinity, nkMaxZ = -Infinity;
      let nkEnvCount = 0;
      let exMinX = Infinity, exMinY = Infinity, exMinZ = Infinity;
      let exMaxX = -Infinity, exMaxY = -Infinity, exMaxZ = -Infinity;
      let exEnvCount = 0;

      let flaggedOverhangTris = 0;
      let severeOverhangTris = 0;
      let worstOverhangDeg = 0;
      let draftPartCount = 0;
      let undercutTris = 0;
      let shallowDraftTris = 0;
      let minDraftFoundDeg = 90;

      const matCatalog = forge.Catalog?.materials || {};
      const matByName = new Map();
      for (const [mk, mv] of Object.entries(matCatalog)) {
        matByName.set(mk.toLowerCase(), mv.rho);
        if (mv?.name) matByName.set(String(mv.name).toLowerCase(), mv.rho);
      }
      const defaultPrintRho = matCatalog.pla?.rho ?? 1.24e-6;
      const r1 = (n) => Number.isFinite(n) ? Number(n.toFixed(1)) : 0;
      const r2 = (n) => Number.isFinite(n) ? Number(n.toFixed(2)) : 0;

      if (activeEntries.length === 0) {
        addDiag('GEOM_EMPTY_ASSEMBLY', {
          message: 'Assembly has 0 parts.',
          fix: 'Add at least one Solid via .add(solid) or .addMany([...]) before calling .verify().',
        });
      }

      let stabPartMassMap = null;
      const stabMatchedParts = new Set();
      if (stabSpec && stabSpec.partMassKg !== undefined) {
        if (!stabSpec.partMassKg || typeof stabSpec.partMassKg !== 'object' || Array.isArray(stabSpec.partMassKg)) {
          throw new ForgeError('INPUT_INVALID_PARAM', 'stability.partMassKg must be an object mapping part names to non-negative masses.', { target: 'stability.partMassKg' });
        }
        stabPartMassMap = stabSpec.partMassKg;
      }

      for (const e of activeEntries) {
        const s = e.solid;
        const rep = s.validate();
        const partRep = { name: s.name, ...rep };
        partReports.push(partRep);
        const bmin = rep.bbox.min;
        const bmax = rep.bbox.max;
        const isKeepout = e.role === 'keepout';
        const isPrintable = e.printable !== false && s.slicerMeta?.printable !== false;
        if (!isKeepout && e.exportable && !isPrintable) hasNonPrintable = true;
        partsSummary.push({
          name: s.name,
          material: s.material,
          min: [r1(bmin[0]), r1(bmin[1]), r1(bmin[2])],
          max: [r1(bmax[0]), r1(bmax[1]), r1(bmax[2])],
          size: [r1(bmax[0] - bmin[0]), r1(bmax[1] - bmin[1]), r1(bmax[2] - bmin[2])],
          center: [r1((bmin[0] + bmax[0]) * 0.5), r1((bmin[1] + bmax[1]) * 0.5), r1((bmin[2] + bmax[2]) * 0.5)],
          volumeCm3: r2(rep.volumeCm3),
          watertight: rep.isManifold,
          openEdges: rep.openEdges,
          ...(e.role && e.role !== 'part' ? { role: e.role } : {}),
          ...(e.exportable ? {} : { exportable: false }),
          ...(isPrintable ? {} : { printable: false }),
          ...(e.bought ? { bought: true } : {}),
          ...(e.designation ? { designation: e.designation } : {}),
          ...(e.colorName ? { colorName: e.colorName } : {}),
          ...(s.modifierInfo ? { modifierInfo: s.modifierInfo } : {}),
          ...(Array.isArray(s.modifierHistory) && s.modifierHistory.length > 1 ? { modifierHistory: s.modifierHistory } : {}),
          ...(s.slicerMeta ? { slicerMeta: s.slicerMeta } : {}),
        });
        if (!rep.isManifold) {
          allManifold = false;
          if (rep.triCount === 0) {
            addDiag('GEOM_EMPTY_SOLID', {
              target: s.name,
              actual: 0,
              expected: '> 0 triangles',
              message: `Part "${s.name}" is empty (0 triangles) — boolean subtract/intersect or profile offset produced no geometry.`,
              fix: `Check operand alignment/overlap for "${s.name}" (ensure subtract cutter does not engulf base, and intersect operands overlap).`,
            });
          } else {
            addDiag('GEOM_NON_MANIFOLD', {
              target: s.name,
              actual: { openEdges: rep.openEdges, nonManifoldEdges: rep.nonManifoldEdges },
              expected: 'watertight (0 open, 0 non-manifold)',
              message: `Part "${s.name}" is not watertight (openEdges=${rep.openEdges}, nonManifold=${rep.nonManifoldEdges}, vol=${rep.volumeCm3.toFixed(2)} cm3).`,
            });
          }
        }
        openEdges += rep.openEdges;
        nonManifoldEdges += rep.nonManifoldEdges;
        totalVolMm3 += rep.volumeMm3;
        totalTris += rep.triCount;
        minX = Math.min(minX, bmin[0]);
        minY = Math.min(minY, bmin[1]);
        minZ = Math.min(minZ, bmin[2]);
        maxX = Math.max(maxX, bmax[0]);
        maxY = Math.max(maxY, bmax[1]);
        maxZ = Math.max(maxZ, bmax[2]);
        if (!isKeepout) {
          nonKeepoutVolMm3 += rep.volumeMm3;
          nkEnvCount++;
          nkMinX = Math.min(nkMinX, bmin[0]);
          nkMinY = Math.min(nkMinY, bmin[1]);
          nkMinZ = Math.min(nkMinZ, bmin[2]);
          nkMaxX = Math.max(nkMaxX, bmax[0]);
          nkMaxY = Math.max(nkMaxY, bmax[1]);
          nkMaxZ = Math.max(nkMaxZ, bmax[2]);
        }

        const needOverhang = e.dfm && isPrintable && (domain === '3d_print' || thresholds.checkOverhang);
        const needDraft = e.dfm && (domain === 'cast_cement' || thresholds.checkDraft);
        const printOrientSpec = e.printOrient ?? s.printOrient ?? s.slicerMeta?.printOrient;
        const hasExplicitPrintOrient = domain === '3d_print'
          && printOrientSpec !== undefined && printOrientSpec !== null && printOrientSpec !== '';
        let ovSolid = s;
        if (needOverhang && hasExplicitPrintOrient) {
          try {
            ovSolid = _asResolvePrintOrient(s, printOrientSpec, maxOverhangDeg) || s;
          } catch (_err) {
            ovSolid = s;
          }
        }
        const ov = needOverhang ? ovSolid.analyzeOverhangs(maxOverhangDeg, 0.5) : null;
        const hasCustomPull = (Array.isArray(e.pullAxis) && e.pullAxis.length >= 3)
          || (Array.isArray(s.pullAxis) && s.pullAxis.length >= 3);
        const partPull = (Array.isArray(e.pullAxis) && e.pullAxis.length >= 3)
          ? e.pullAxis
          : ((Array.isArray(s.pullAxis) && s.pullAxis.length >= 3) ? s.pullAxis : pullDir);
        const dr = needDraft ? s.analyzeMoldDraft(partPull, minDraftDeg) : null;
        if (ov) {
          flaggedOverhangTris += ov.flaggedTris;
          severeOverhangTris += ov.severeTris;
          worstOverhangDeg = Math.max(worstOverhangDeg, ov.worstAngleDeg);
          if (hasExplicitPrintOrient) {
            partRep.dfm = {
              ...(partRep.dfm || {}),
              mode: 'overhang',
              printOrient: _asCloneVecOrStr(printOrientSpec),
              flaggedTris: ov.flaggedTris,
              severeTris: ov.severeTris,
              worstAngleDeg: r1(ov.worstAngleDeg),
            };
          } else if (domain === '3d_print' && ov.flaggedTris > 0) {
            flaggedUnorientedParts.push({ name: s.name, solid: s });
          }
          if (ov.flaggedTris > 0) {
            let ovMinY = Infinity;
            let ovMaxY = -Infinity;
            const vr = ov.vertRisk;
            const sv = ovSolid.verts;
            for (let vi = 0; vi < vr.length; vi++) {
              if (vr[vi] >= 0.5) {
                const vy = sv[vi * 3 + 1];
                if (vy < ovMinY) ovMinY = vy;
                if (vy > ovMaxY) ovMaxY = vy;
              }
            }
            overhangByPart.push({
              name: s.name,
              flaggedTris: ov.flaggedTris,
              severeTris: ov.severeTris,
              worstAngleDeg: r1(ov.worstAngleDeg),
              minY: Number.isFinite(ovMinY) ? r1(ovMinY) : r1(bmin[1]),
              maxY: Number.isFinite(ovMaxY) ? r1(ovMaxY) : r1(bmax[1]),
              ...(hasExplicitPrintOrient ? { printOrient: _asCloneVecOrStr(printOrientSpec) } : {}),
            });
          }
        }
        if (dr) {
          draftPartCount++;
          undercutTris += dr.undercutTris;
          shallowDraftTris += dr.flaggedTris - dr.undercutTris;
          minDraftFoundDeg = Math.min(minDraftFoundDeg, dr.minFoundDeg);
          if (hasCustomPull) {
            partRep.dfm = {
              ...(partRep.dfm || {}),
              mode: 'mold_draft',
              pullAxis: partPull.slice(0, 3),
              minDraftReqDeg: minDraftDeg,
              minFoundDeg: Number(dr.minFoundDeg.toFixed(1)),
              undercutTris: dr.undercutTris,
              shallowDraftTris: dr.flaggedTris - dr.undercutTris,
            };
          }
        }
        partsWithDfm.push({
          solid: s,
          ...(e.role && e.role !== 'part' ? { role: e.role } : {}),
          overhangRisk: ov ? ov.vertRisk : new Float32Array(s.verts.length / 3),
          draftRisk: dr ? dr.vertRisk : new Float32Array(s.verts.length / 3),
        });
        if (e.exportable) {
          exportParts.push(s);
          if (!isKeepout) {
            if (isPrintable) printParts.push(s);
            exportableVolMm3 += rep.volumeMm3;
            exEnvCount++;
            exMinX = Math.min(exMinX, bmin[0]);
            exMinY = Math.min(exMinY, bmin[1]);
            exMinZ = Math.min(exMinZ, bmin[2]);
            exMaxX = Math.max(exMaxX, bmax[0]);
            exMaxY = Math.max(exMaxY, bmax[1]);
            exMaxZ = Math.max(exMaxZ, bmax[2]);
            const mKey = String(s.material || '').toLowerCase();
            const ftKey = String(s.slicerMeta?.filamentType || '').toLowerCase();
            const rho = matByName.get(mKey) ?? matByName.get(ftKey)
              ?? (mKey.includes('petg') ? 1.27e-6 : (mKey.includes('tpu') ? 1.21e-6 : (mKey.includes('abs') ? 1.04e-6 : defaultPrintRho)));
            const partMassKg = Math.max(0, rep.volumeMm3) * rho;
            exportableMassG += partMassKg * 1000;
            if (isPrintable) {
              printableVolMm3 += rep.volumeMm3;
              printableMassG += partMassKg * 1000;
            }
            // A measured or sliced mass replaces the solid-volume estimate for stability only.
            let cgPartMass = partMassKg;
            if (stabPartMassMap && Object.hasOwn(stabPartMassMap, s.name)) {
              stabMatchedParts.add(s.name);
              cgPartMass = parseMassKg(stabPartMassMap[s.name], NaN);
              if (!Number.isFinite(cgPartMass) || cgPartMass < 0) {
                throw new ForgeError('INPUT_INVALID_PARAM', `Invalid stability mass for "${s.name}". Expected a non-negative mass.`, { target: s.name });
              }
            }
            if (cgPartMass > 0 && Array.isArray(rep.centerOfMass)) {
              cgMassKg += cgPartMass;
              cgSumMx += cgPartMass * rep.centerOfMass[0];
              cgSumMy += cgPartMass * rep.centerOfMass[1];
              cgSumMz += cgPartMass * rep.centerOfMass[2];
            }
          }
        }
      }

      if (stabPartMassMap) {
        const availStabilityParts = activeEntries
          .filter((e) => e.exportable && e.role !== 'keepout')
          .map((e) => e.solid?.name)
          .filter(Boolean);
        for (const key of Object.keys(stabPartMassMap)) {
          if (!stabMatchedParts.has(key)) {
            throw new ForgeError(
              'INPUT_UNKNOWN_PART',
              `stability.partMassKg references unknown or non-exportable part "${key}". Available parts: ${availStabilityParts.length ? availStabilityParts.join(', ') : '(none)'}.`,
              { target: key, validOptions: availStabilityParts },
            );
          }
        }
      }

      let printOrientedSummary = null;
      if (domain === '3d_print' && flaggedUnorientedParts.length > 0) {
        let minOverhangAreaMm2 = 0;
        const suggestions = [];
        for (const item of flaggedUnorientedParts) {
          try {
            const ao = item.solid.autoOrient({ maxOverhangDeg });
            const area = Number(ao.overhangAreaMm2 ?? 0) || 0;
            minOverhangAreaMm2 += area;
            suggestions.push({
              part: item.name,
              tiltDeg: Number((ao.tiltDeg ?? 0).toFixed(2)),
              supportSavedPct: Number((ao.supportSavedPct ?? 0).toFixed(1)),
              overhangAreaMm2: Number(area.toFixed(2)),
            });
          } catch (_err) {
            // Skip advisory orientation check on degenerate parts.
          }
        }
        if (suggestions.length > 0) {
          printOrientedSummary = {
            flaggedPartsChecked: suggestions.length,
            minOverhangAreaMm2: Number(minOverhangAreaMm2.toFixed(2)),
            suggestions,
          };
        }
      }

      // Global super-node connectivity graph traversal (fixes W1-8, W1-10, W5-15, S6-12).
      const detachedParts = [];
      if (activeEntries.length > 1 && !thresholds.allowFloatingParts) {
        const _asIsKinematic = (e) => {
          const r = String(e.role || e.solid?.role || '').toLowerCase();
          return r === 'kinematic' || r === 'moving';
        };
        const _asBboxGap = (bi, bj) => {
          const dx = Math.max(0, bi.min[0] - bj.max[0], bj.min[0] - bi.max[0]);
          const dy = Math.max(0, bi.min[1] - bj.max[1], bj.min[1] - bi.max[1]);
          const dz = Math.max(0, bi.min[2] - bj.max[2], bj.min[2] - bi.max[2]);
          return Math.hypot(dx, dy, dz);
        };
        const superMap = new Map(); // id -> superNode
        const partToSuper = new Map();
        const compToSuper = new Map();
        for (let i = 0; i < activeEntries.length; i++) {
          const e = activeEntries[i];
          if (e.role === 'keepout' || !e.exportable) continue;
          const b = partReports[i].bbox;
          const vol = Math.max(0, partReports[i].volumeMm3 || 0);
          const isComp = Boolean(e.componentAs);
          const snId = isComp ? `comp:${e.componentAs}` : `part:${partReports[i].name}`;
          let sn = superMap.get(snId);
          if (!sn) {
            sn = {
              id: snId,
              name: isComp ? e.componentAs : partReports[i].name,
              isComponent: isComp,
              entryIndices: [],
              minY: b.min[1],
              totalVol: 0,
              groundedToBed: false,
              allAllowFloating: true,
            };
            superMap.set(snId, sn);
            if (isComp) compToSuper.set(e.componentAs, snId);
          }
          sn.entryIndices.push(i);
          sn.minY = Math.min(sn.minY, b.min[1]);
          sn.totalVol += vol;
          if (!e.allowFloating) sn.allAllowFloating = false;
          const plateI = e.solid.slicerMeta?.plate;
          const hasExplicitPlate = plateI !== undefined && plateI !== null;
          if ((domain === '3d_print' || hasExplicitPlate) && Math.abs(b.min[1]) <= 0.5) {
            sn.groundedToBed = true;
          }
          partToSuper.set(partReports[i].name, snId);
        }
        const superNodes = [...superMap.values()];
        if (superNodes.length > 1) {
          const snAdj = superNodes.map(() => new Set());
          const pairMinGap = (u, v) => {
            let best = Infinity;
            let bestPeer = '';
            let hasKin = false;
            for (const ei of superNodes[u].entryIndices) {
              const bi = partReports[ei].bbox;
              const ki = _asIsKinematic(activeEntries[ei]);
              for (const ej of superNodes[v].entryIndices) {
                const bj = partReports[ej].bbox;
                const g = _asBboxGap(bi, bj);
                if (g < best) {
                  best = g;
                  bestPeer = partReports[ej].name;
                }
                if (ki || _asIsKinematic(activeEntries[ej])) hasKin = true;
              }
            }
            return { gap: best, nearestPart: bestPeer, hasKin };
          };
          const explicitEdgeSet = new Set();
          for (const ml of mountLinks) {
            const uId = compToSuper.get(ml.compAs);
            const vId = partToSuper.get(ml.hostPart);
            if (uId && vId && uId !== vId) {
              explicitEdgeSet.add(_asPairKey(uId, vId));
            }
          }
          for (const ec of explicitConnections) {
            const uId = partToSuper.get(ec.a) || compToSuper.get(ec.a);
            const vId = partToSuper.get(ec.b) || compToSuper.get(ec.b);
            if (uId && vId && uId !== vId) {
              explicitEdgeSet.add(_asPairKey(uId, vId));
            }
          }
          const nearestInfo = superNodes.map(() => ({ gap: Infinity, nearestPart: '' }));
          let totalEdges = 0;
          for (let u = 0; u < superNodes.length; u++) {
            for (let v = u + 1; v < superNodes.length; v++) {
              const { gap, nearestPart: peerForU, hasKin } = pairMinGap(u, v);
              const { nearestPart: peerForV } = pairMinGap(v, u);
              if (gap < nearestInfo[u].gap) {
                nearestInfo[u].gap = gap;
                nearestInfo[u].nearestPart = peerForU;
              }
              if (gap < nearestInfo[v].gap) {
                nearestInfo[v].gap = gap;
                nearestInfo[v].nearestPart = peerForV;
              }
              const isExplicit = explicitEdgeSet.has(_asPairKey(superNodes[u].id, superNodes[v].id));
              const tol = isExplicit ? 15.0 : (hasKin ? 12.0 : floatingTolMm);
              if (gap <= tol) {
                snAdj[u].add(v);
                snAdj[v].add(u);
                totalEdges++;
              }
            }
          }
          const visited = new Uint8Array(superNodes.length);
          const comps = [];
          for (let u = 0; u < superNodes.length; u++) {
            if (visited[u]) continue;
            const q = [u];
            visited[u] = 1;
            const members = [];
            let minY = Infinity;
            let totalVol = 0;
            let bedGrounded = false;
            let hasFloatingExemption = false;
            while (q.length > 0) {
              const cur = q.shift();
              members.push(cur);
              const sn = superNodes[cur];
              if (sn.minY < minY) minY = sn.minY;
              totalVol += sn.totalVol;
              if (sn.groundedToBed) bedGrounded = true;
              if (sn.allAllowFloating) hasFloatingExemption = true;
              for (const nxt of snAdj[cur]) {
                if (!visited[nxt]) {
                  visited[nxt] = 1;
                  q.push(nxt);
                }
              }
            }
            comps.push({ members, minY, totalVol, bedGrounded, hasFloatingExemption });
          }
          const minGlobalY = Math.min(...superNodes.map((sn) => sn.minY));
          const allEqualFloorSingletons = domain !== '3d_print'
            && totalEdges === 0
            && comps.every((c) => c.members.length === 1 && Math.abs(c.minY - minGlobalY) <= 0.5 && !c.bedGrounded && !c.hasFloatingExemption);
          const groundedSet = new Set();
          if (allEqualFloorSingletons) {
            // Leave groundedSet empty so all isolated equal-minY singletons are flagged (preserves proxy-bridge test).
          } else if (comps.some((c) => c.bedGrounded)) {
            for (const c of comps) {
              if (c.bedGrounded) for (const idx of c.members) groundedSet.add(idx);
            }
          } else if (comps.length > 1) {
            const floorCands = comps.filter((c) => Math.abs(c.minY - minGlobalY) <= 0.5);
            const pool = floorCands.length > 0 ? floorCands : comps;
            pool.sort((a, b) => (b.members.length - a.members.length) || (b.totalVol - a.totalVol));
            for (const idx of pool[0].members) groundedSet.add(idx);
          } else {
            for (const idx of comps[0].members) groundedSet.add(idx);
          }
          for (let u = 0; u < superNodes.length; u++) {
            const sn = superNodes[u];
            if (sn.allAllowFloating || groundedSet.has(u)) continue;
            const gRounded = Number.isFinite(nearestInfo[u].gap) ? r1(nearestInfo[u].gap) : 0;
            const nearestPart = nearestInfo[u].nearestPart || '';
            if (sn.isComponent) {
              detachedParts.push({ part: sn.name, component: sn.name, nearestPart, gapMm: gRounded });
              addDiag('GEOM_FLOATING_COMPONENT', {
                target: sn.name,
                actual: gRounded,
                expected: `<= ${floatingTolMm} mm`,
                message: `Component "${sn.name}" is disconnected (${gRounded} mm away from nearest part "${nearestPart}").`,
                fix: `Seat component "${sn.name}" onto a host part port/surface within contact tolerance, or pass { allowFloating: true } if intentionally standalone.`,
                meta: { nearestPart, component: sn.name },
              });
            } else {
              detachedParts.push({ part: sn.name, nearestPart, gapMm: gRounded });
              addDiag('GEOM_FLOATING_PART', {
                target: sn.name,
                actual: gRounded,
                expected: `<= ${floatingTolMm} mm`,
                message: `Part "${sn.name}" is floating ${gRounded} mm away from nearest part "${nearestPart}".`,
                fix: `Seat "${sn.name}" with .placeOnTopOf() or .align(), mark role: "kinematic" for moving clearances, or pass { allowFloating: true } if intentionally exploded.`,
                meta: { nearestPart },
              });
            }
          }
        }
      }

      if (severeOverhangTris > 0 && domain === '3d_print') {
        addDiag('DFM_OVERHANG', {
          actual: severeOverhangTris,
          expected: 0,
          message: `${severeOverhangTris} severe overhang triangle(s) exceed ${maxOverhangDeg + 10}° (flagged threshold ${maxOverhangDeg}°, ${flaggedOverhangTris} total flagged).`,
          fix: 'Add chamfers, split the part, or rotate the print orientation to eliminate severe overhangs.',
        });
      }
      if (undercutTris > 0 && domain === 'cast_cement') {
        addDiag('DFM_UNDERCUT', {
          actual: undercutTris,
          expected: 0,
          message: `${undercutTris} triangles form mold undercuts along pull axis [${pullDir.join(',')}].`,
          fix: 'Increase draft taper or split the casting mold into additional parting halves.',
        });
      }

      const isMultiCombo = Boolean(
        frameModel && (
          Array.isArray(frameCombo) ||
          (frameCombo && typeof frameCombo === 'object' && Object.values(frameCombo).length > 0 && typeof Object.values(frameCombo)[0] === 'object')
        )
      );
      let fea = null;
      let feaEnvelopes = null;
      let feaComboList = null;
      let feaTopologyFailed = false;
      if (frameModel) {
        if (typeof frameModel.analyzeTopology === 'function') {
          const topo = frameModel.analyzeTopology(1.0);
          if (topo.coincidentPairs.length > 0) {
            feaTopologyFailed = true;
            for (const cp of topo.coincidentPairs) {
              addDiag('FEA_COINCIDENT_NODES', {
                severity: 'blocker',
                target: `${cp.nodeA}<->${cp.nodeB}`,
                actual: cp.distMm,
                expected: '>= 1.0 mm (or single shared node)',
                message: `FEA nodes "${cp.nodeA}" and "${cp.nodeB}" are coincident (${cp.distMm} mm apart) and will not share loads.`,
                fix: `Merge "${cp.nodeB}" into "${cp.nodeA}" in fea.nodes and update member endpoints to use one shared node name.`,
              });
            }
          }
          if (topo.orphanNodes.length > 0) {
            for (const on of topo.orphanNodes) {
              addDiag('FEA_ORPHAN_NODE', {
                severity: 'warning',
                target: on,
                message: `FEA node "${on}" has no attached members (degree 0).`,
                fix: `Connect node "${on}" with a member or remove it from fea.nodes.`,
              });
            }
          }
          if (topo.disconnectedUnsupported.length > 0) {
            feaTopologyFailed = true;
            for (const dc of topo.disconnectedUnsupported) {
              addDiag('FEA_DISCONNECTED_GRAPH', {
                severity: 'blocker',
                target: dc.nodes.join(','),
                message: `Disconnected FEA subgraph (${dc.members.length} member(s): ${dc.members.slice(0, 5).join(', ')}) has no supported node.`,
                fix: `Connect nodes [${dc.nodes.slice(0, 5).join(', ')}] to the supported frame or add supports.`,
              });
            }
          }
        }
        if (isMultiCombo && typeof frameModel.solveEnvelopes === 'function') {
          feaComboList = Array.isArray(frameCombo)
            ? frameCombo
            : Object.entries(frameCombo).map(([name, factors]) => ({ name, factors }));
          feaEnvelopes = frameModel.solveEnvelopes(feaComboList, frameStations);
          if (feaEnvelopes.ok) {
            const govEntry = feaComboList.find((c) => c.name === feaEnvelopes.governingStressCombo) || feaComboList[0];
            fea = frameModel.solve(govEntry.factors || govEntry, frameStations, { suppressUnusedCaseWarn: true });
            if (fea?.ok) {
              fea.envelopes = feaEnvelopes;
              fea.summary.maxDisp = Math.max(fea.summary.maxDisp, feaEnvelopes.summary.maxDisp ?? 0);
              fea.summary.governingStressCombo = feaEnvelopes.governingStressCombo;
              fea.summary.governingDispCombo = feaEnvelopes.governingDispCombo;
              fea.summary.governingBucklingCombo = feaEnvelopes.governingBucklingCombo;
              const govBCombo = feaEnvelopes.combos?.find((c) => c.name === feaEnvelopes.governingBucklingCombo);
              fea.summary.minBucklingSF = feaEnvelopes.summary.minBucklingSF;
              fea.summary.governingBucklingMember = govBCombo?.governingBucklingMember ?? null;
              if (Array.isArray(feaEnvelopes.members) && feaEnvelopes.members.length > 0) {
                const memByName = new Map((fea.members || []).map((m) => [m.name, m]));
                const govStressComboObj = feaEnvelopes.combos?.find((c) => c.name === feaEnvelopes.governingStressCombo);
                const govStressMemName = govStressComboObj?.governingStressMember ?? null;
                fea.hotspots = [...feaEnvelopes.members]
                  .map((em) => {
                    const bm = memByName.get(em.name);
                    const util = bm?.fy > 0 ? em.peakVmStress / bm.fy : 0;
                    const entry = {
                      name: em.name,
                      section: bm?.section || '',
                      material: bm?.material || '',
                      peakVmStress: Number(em.peakVmStress.toFixed(2)),
                      safetyFactor: em.peakVmStress > 1e-9 && bm?.fy > 0 ? Number((bm.fy / em.peakVmStress).toFixed(2)) : Number(em.minSafetyFactor.toFixed(2)),
                      peakUtilization: Number(util.toFixed(3)),
                      peakDisp: Number(em.maxDisp.toFixed(2)),
                      governingCombo: em.governingStressCombo,
                      governingStressCombo: em.governingStressCombo,
                    };
                    if (em.governingStressCombo === feaEnvelopes.governingStressCombo && bm?.peakDisp !== undefined) {
                      entry.governingStressDisp = Number(bm.peakDisp.toFixed(2));
                    }
                    return { entry, rawUtil: util, rawMinSF: em.minSafetyFactor };
                  })
                  .sort((a, b) => {
                    if (Math.abs(b.rawUtil - a.rawUtil) > 1e-9) return b.rawUtil - a.rawUtil;
                    if (Math.abs(a.rawMinSF - b.rawMinSF) > 1e-9) return a.rawMinSF - b.rawMinSF;
                    const aGov = a.entry.name === govStressMemName ? 1 : 0;
                    const bGov = b.entry.name === govStressMemName ? 1 : 0;
                    if (bGov !== aGov) return bGov - aGov;
                    return a.entry.name.localeCompare(b.entry.name);
                  })
                  .slice(0, 3)
                  .map((x) => x.entry);
                if (fea.buckling) {
                  // Each member's peak compression can occur in a different
                  // combination from the peak stress used for the frame plot.
                  fea.buckling.members = feaEnvelopes.members.map((m) => ({
                    name: m.name, kEff: m.kEff, ky: m.ky, kz: m.kz,
                    slenderness: m.slenderness, critAxis: m.critAxis,
                    pCompN: m.maxCompAxial, pCrN: m.pCrN, bucklingSF: m.minBucklingSF,
                    utilization: m.pCrN > 0 ? m.maxCompAxial / m.pCrN : 0,
                    governingCombo: m.governingBucklingCombo,
                  }));
                  const compressed = fea.buckling.members.filter((m) => m.pCompN > 1e-9)
                    .sort((a, b) => b.utilization - a.utilization);
                  Object.assign(fea.buckling.summary, {
                    governingCombo: fea.summary.governingBucklingCombo,
                    governingMember: fea.summary.governingBucklingMember,
                    minBucklingSF: fea.summary.minBucklingSF,
                    compressedMembers: compressed.length,
                  });
                  fea.buckling.hotspots = compressed.slice(0, 3).map((m) => ({
                    name: m.name, kEff: m.kEff, slenderness: Number(m.slenderness.toFixed(1)),
                    pCompN: Number(m.pCompN.toFixed(1)), pCrN: Number(m.pCrN.toFixed(1)),
                    bucklingSF: Number(m.bucklingSF.toFixed(2)), utilization: Number(m.utilization.toFixed(3)),
                    governingCombo: m.governingCombo,
                  }));
                  fea.bucklingHotspots = fea.buckling.hotspots;
                }
              }
            }
          } else {
            fea = feaEnvelopes;
          }
        } else {
          fea = frameModel.solve(frameCombo, frameStations);
        }
      }
      const feaBuckling = fea?.ok ? (fea.buckling || null) : null;
      let feaJoints = null;
      if (fea?.ok && jointSpec && typeof frameModel?.checkJoints === 'function') {
        if (feaComboList && feaComboList.length > 0) {
          const govName = feaEnvelopes?.governingStressCombo;
          let worstJoints = null;
          let govJointCombo = govName || feaComboList[0].name || 'Combo_1';
          let worstMinSF = Infinity;
          const seenJointWarn = new Set();
          const jointWarningsAll = [];
          const jointDiagnosticsAll = [];
          for (let ci = 0; ci < feaComboList.length; ci++) {
            const cl = feaComboList[ci];
            const cName = cl.name || `Combo_${ci + 1}`;
            const cSolve = (cName === govName) ? fea : frameModel.solve(cl.factors || cl, 2);
            if (!cSolve?.ok) continue;
            const cj = frameModel.checkJoints(cSolve, jointSpec);
            for (const jw of (cj.warnings || [])) {
              if (!seenJointWarn.has(jw)) { seenJointWarn.add(jw); jointWarningsAll.push(jw); }
            }
            for (const jd of (cj.diagnostics || [])) {
              pushDiagnostic(jointDiagnosticsAll, jd);
            }
            if (!worstJoints) {
              worstJoints = {
                ok: true,
                summary: { ...cj.summary, governingJointCombo: cName },
                joints: cj.joints.map((j) => ({ ...j, governingCombo: cName })),
                warnings: [],
                diagnostics: [],
              };
              worstMinSF = cj.summary.minJointSF;
              govJointCombo = cName;
            } else {
              for (let ji = 0; ji < cj.joints.length; ji++) {
                const cand = cj.joints[ji];
                const cur = worstJoints.joints[ji];
                const candProhibBeats = Boolean(cand.prohibited) && !cur?.prohibited;
                if (!cur || candProhibBeats || (Boolean(cand.prohibited) === Boolean(cur.prohibited) && (cand.safetyFactor < cur.safetyFactor || (cand.safetyFactor === cur.safetyFactor && cand.utilization > cur.utilization)))) {
                  worstJoints.joints[ji] = { ...cand, governingCombo: cName };
                }
              }
              if (cj.summary.minJointSF < worstMinSF) {
                worstMinSF = cj.summary.minJointSF;
                govJointCombo = cName;
              }
            }
          }
          if (worstJoints) {
            let minSFJ = Infinity;
            let maxUtilJ = -Infinity;
            let govLabelJ = null;
            let govComboJ = govJointCombo;
            let pCount = 0;
            for (const j of worstJoints.joints) {
              if (j.prohibited) pCount += 1;
              if (j.safetyFactor < minSFJ) {
                minSFJ = j.safetyFactor;
                govLabelJ = j.label;
                govComboJ = j.governingCombo;
              }
              if (j.utilization > maxUtilJ) maxUtilJ = j.utilization;
            }
            if (pCount > 0) worstJoints.prohibitedCount = pCount;
            worstJoints.summary = {
              minJointSF: Number.isFinite(minSFJ) ? minSFJ : 999,
              maxUtilization: Number.isFinite(maxUtilJ) ? maxUtilJ : 0,
              governingJoint: govLabelJ,
              governingJointCombo: govComboJ,
            };
            worstJoints.warnings = jointWarningsAll;
            worstJoints.diagnostics = jointDiagnosticsAll;
            feaJoints = worstJoints;
          }
        } else {
          feaJoints = frameModel.checkJoints(fea, jointSpec);
        }
        const hasProhibitedJoint = feaJoints ? (Array.isArray(feaJoints.joints) && feaJoints.joints.some((j) => j.prohibited)) : false;
        if (feaJoints) {
          const jointsPass = feaJoints.summary.minJointSF >= minJointSF && !hasProhibitedJoint;
          feaJoints.passedTarget = jointsPass;
          feaJoints.minJointSFTarget = minJointSF;
          feaJoints.ok = jointsPass;
        }
      }
      if (fea?.ok && feaJoints) fea.joints = feaJoints;

      const feaWarnings = [...new Set([
        ...(Array.isArray(feaEnvelopes?.warnings) ? feaEnvelopes.warnings : []),
        ...(Array.isArray(fea?.warnings) ? fea.warnings : []),
      ])];
      if (fea && feaWarnings.length > 0) fea.warnings = feaWarnings;
      const feaHotspots = fea?.ok ? (fea.hotspots || []) : [];
      let feaZeroLoadError = false;
      for (const fw of feaWarnings) {
        if (fw.includes('apply 0 load')) {
          feaZeroLoadError = true;
          addDiag('FEA_ZERO_LOAD', {
            severity: 'blocker',
            message: fw,
            fix: 'Match comboFactors keys in withFrame(fm, comboFactors) to the load case names passed to add*Load().',
          });
        } else if (fw.includes('were NOT included in the FEA solve')) {
          addDiag('FEA_OMITTED_LOAD_CASE', {
            message: fw,
            fix: 'Include all loaded case names (e.g. "Dead": 1.0 or 1.2 when addSelfWeight is true) in combo/combos.',
          });
        } else if (fw.includes('Unbraced sway column')) {
          addDiag('FEA_SWAY_COLUMN_K', {
            message: fw,
            fix: 'Set explicit effectiveLengthK (e.g. 1.5-2.0) on unbraced sway columns or add diagonal/knee bracing.',
          });
        } else {
          addDiag('FEA_SOLVE_FAILED', {
            severity: 'warning',
            message: fw,
            fix: null,
          });
        }
      }
      if (Array.isArray(feaJoints?.diagnostics) && feaJoints.diagnostics.length > 0) {
        for (const jd of feaJoints.diagnostics) {
          pushDiagnostic(diagnostics, { ...jd, ...(jd.meta ? { meta: { ...jd.meta } } : {}) }, warnings, hints);
        }
      } else if (feaJoints?.warnings?.length) {
        for (const jw of feaJoints.warnings) {
          if (!warnings.includes(jw)) warnings.push(jw);
        }
      }
      if (fea && !fea.ok) {
        addDiag('FEA_SOLVE_FAILED', {
          severity: 'blocker',
          message: `FEA solve failed (${fea.status}): ${fea.diagnostic?.hint || 'Check supports and sections.'}`,
          fix: fea.diagnostic?.hint || 'Check supports and sections.',
          meta: fea.diagnostic || undefined,
        });
      } else if (fea) {
        if (fea.summary.minSafetyFactor < minSF) {
          const hs = feaHotspots[0];
          if (hs) {
            addDiag('FEA_LOW_SF', {
              severity: 'blocker',
              target: hs.name,
              actual: Number(fea.summary.minSafetyFactor.toFixed(2)),
              expected: `>= ${minSF}`,
              message: `FEA safety factor ${fea.summary.minSafetyFactor.toFixed(2)} below target ${minSF} (hotspot: "${hs.name}" [${hs.section}], ${hs.peakVmStress} MPa, SF=${hs.safetyFactor}).`,
              fix: `Upsize member "${hs.name}" (section "${hs.section}") via setSection()/setMemberSection() or add bracing to reduce bending span.`,
            });
          } else {
            addDiag('FEA_LOW_SF', {
              severity: 'blocker',
              actual: Number(fea.summary.minSafetyFactor.toFixed(2)),
              expected: `>= ${minSF}`,
              message: `FEA safety factor ${fea.summary.minSafetyFactor.toFixed(2)} below target ${minSF}.`,
              fix: 'Upsize the highest-utilization member section or add bracing to reduce bending span.',
            });
          }
        }
        if (Number.isFinite(fea.summary.minBucklingSF) && fea.summary.minBucklingSF < minBucklingSF) {
          const govB = fea.summary.governingBucklingMember || feaBuckling?.summary?.governingMember || 'member';
          addDiag('FEA_LOW_BUCKLING_SF', {
            severity: 'blocker',
            target: govB,
            actual: Number(fea.summary.minBucklingSF.toFixed(2)),
            expected: `>= ${minBucklingSF}`,
            message: `Euler buckling SF ${fea.summary.minBucklingSF.toFixed(2)} below target ${minBucklingSF} (member: "${govB}").`,
            fix: `Reduce unbraced length, add lateral bracing, or upsize weak-axis stiffness (Iy/Iz) on "${govB}".`,
          });
        }
        const hasProhibitedInVerify = feaJoints && Array.isArray(feaJoints.joints) && feaJoints.joints.some((j) => j.prohibited);
        if (feaJoints && (feaJoints.summary.minJointSF < minJointSF || hasProhibitedInVerify)) {
          const failingJoints = feaJoints.joints.filter((j) => j.safetyFactor < minJointSF || j.prohibited);
          const toWarn = failingJoints.length > 0 ? failingJoints : [{ label: feaJoints.summary.governingJoint || 'joint', safetyFactor: feaJoints.summary.minJointSF, mode: 'check' }];
          for (const jRec of toWarn) {
            const gj = jRec.label || 'joint';
            const gcNote = jRec.governingCombo ? `, combo "${jRec.governingCombo}"` : '';
            if (jRec.prohibited) {
              const pCode = jRec.mode === 'prohibited_non_wood' ? 'JOINT_PROHIBITED_NON_WOOD' : 'JOINT_PROHIBITED_MDF';
              const existingP = diagnostics.find((d) => d && d.code === pCode && d.target === gj);
              if (existingP) {
                if (jRec.governingCombo) {
                  existingP.meta = { ...(existingP.meta || {}), governingCombo: jRec.governingCombo };
                }
                continue;
              }
              const pHint = jRec.mode === 'prohibited_non_wood'
                ? `Replace prohibited non-wood joint "${gj}" with type: "bolt", "weld", "pin", or material-appropriate inserts/anchors.`
                : `Replace prohibited MDF pocket-hole joint "${gj}" with baltic_birch_ply/solid wood, or use dadoes, cleats, or straight wood/confirmat screws.`;
              addDiag(pCode, {
                severity: 'blocker',
                target: gj,
                message: `Joint "${gj}" (${jRec.mode || 'prohibited'}${gcNote}) is prohibited: ${jRec.prohibitedReason || 'disallowed material/fastener combination'}.`,
                fix: pHint,
                meta: {
                  mode: jRec.mode,
                  ...(jRec.governingCombo ? { governingCombo: jRec.governingCombo } : {}),
                },
              });
              continue;
            }
            const jFix = jRec.type === 'weld'
              ? `Increase fillet weld legMm or weldGrade strength on joint "${gj}".`
              : jRec.type === 'pin'
                ? `Increase pin diaMm, grade, shearPlanes, or bracket plateThickMm on joint "${gj}".`
                : (jRec.type === 'pocket_screw' || jRec.type === 'pocket_hole')
                  ? `Pocket-hole joint "${gj}" failed — upgrade to straight wood_screw, lag_bolt, through-bolts, mortise/tenon, add cleats/bracing, or release end rotations if simply supported.`
                  : (jRec.type === 'wood_screw' || jRec.type === 'lag_bolt')
                    ? `Increase fastener diaMm, count, embedMm, or spacingMm on wood joint "${gj}", or upgrade to through-bolts.`
                    : `Increase bolt diaMm, count, grade, shearPlanes, or plateThickMm on joint "${gj}".`;
            const actualSF = formatCompared(jRec.safetyFactor, minJointSF);
            addDiag('JOINT_LOW_SF', {
              severity: 'blocker',
              target: gj,
              actual: Number(actualSF),
              expected: `>= ${minJointSF}`,
              message: `Joint "${gj}" (${jRec.mode || 'check'}${gcNote}) safety factor ${actualSF} below target ${minJointSF}.`,
              fix: jFix,
              meta: {
                mode: jRec.mode,
                ...(jRec.governingCombo ? { governingCombo: jRec.governingCombo } : {}),
              },
            });
          }
        }
      }
      if (entries.length > 0) {
        const knownMembers = frameModel ? new Set(frameModel.members.map((m) => m.name)) : null;
        for (const e of entries) {
          const s = e.solid;
          const refs = [];
          if (typeof s?.feaMember === 'string' && s.feaMember) refs.push(s.feaMember);
          else if (Array.isArray(s?.feaMember)) {
            for (const fmName of s.feaMember) if (typeof fmName === 'string' && fmName) refs.push(fmName);
          }
          if (Array.isArray(s?.feaMembers)) {
            for (const fmName of s.feaMembers) if (typeof fmName === 'string' && fmName) refs.push(fmName);
          }
          if (refs.length === 0) continue;
          if (!knownMembers) {
            addDiag('INPUT_UNKNOWN_MEMBER', {
              severity: 'warning',
              target: s.name,
              message: `Part "${s.name}" sets feaMember (${refs.join(', ')}), but no FEA frame model is attached to this assembly.`,
              fix: 'Attach an fea block to the assembly or remove feaMember/feaMembers from this part.',
            });
          } else {
            const avail = [...knownMembers];
            for (const ref of refs) {
              if (!knownMembers.has(ref)) {
                throw new ForgeError('INPUT_UNKNOWN_MEMBER', `Part "${s.name}" references unknown feaMember "${ref}". Available members: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: ref, validOptions: avail });
              }
            }
          }
        }
      }
      if (fea?.ok && entries.length > 0) {
        const mappedFea = new Set();
        for (const e of entries) {
          const s = e.solid;
          if (s?.name) mappedFea.add(s.name);
          if (Array.isArray(s?.feaMembers)) {
            for (const fmName of s.feaMembers) if (typeof fmName === 'string' && fmName) mappedFea.add(fmName);
          }
          if (typeof s?.feaMember === 'string' && s.feaMember) mappedFea.add(s.feaMember);
          else if (Array.isArray(s?.feaMember)) {
            for (const fmName of s.feaMember) if (typeof fmName === 'string' && fmName) mappedFea.add(fmName);
          }
        }
        const fyByMem = new Map((fea.members || []).map((m) => [m.name, m.fy]));
        const unmappedHigh = [];
        const seenUnmapped = new Set();
        const addUnmapped = (name, util) => {
          if (!name || mappedFea.has(name) || seenUnmapped.has(name) || !(util >= 0.15)) return;
          seenUnmapped.add(name);
          unmappedHigh.push({ name, util });
        };
        for (const hs of feaHotspots) addUnmapped(hs.name, Number(hs.peakUtilization ?? 0));
        if (Array.isArray(feaEnvelopes?.members)) {
          for (const em of feaEnvelopes.members) {
            const fy = fyByMem.get(em.name) || 0;
            const util = fy > 0 ? em.peakVmStress / fy : (em.minSafetyFactor > 0 ? 1 / em.minSafetyFactor : 0);
            addUnmapped(em.name, util);
          }
        } else if (Array.isArray(fea.members)) {
          for (const m of fea.members) {
            addUnmapped(m.name, Number(m.peakUtilization ?? (m.fy > 0 ? m.peakVmStress / m.fy : 0)));
          }
        }
        if (unmappedHigh.length > 0) {
          unmappedHigh.sort((a, b) => b.util - a.util);
          const sample = unmappedHigh.slice(0, 4).map((x) => `${x.name} (${Math.round(x.util * 100)}%)`);
          const extra = unmappedHigh.length > 4 ? ` +${unmappedHigh.length - 4} more` : '';
          const msg = `High-stress FEA member(s) [${sample.join(', ')}${extra}] are unmapped to assembly solids; attach .withMeta({ feaMember: '...' }) or { feaMembers: [...] }.`;
          addDiag('FEA_UNMAPPED_HOTSPOT', {
            severity: 'info',
            message: msg,
            fix: msg,
          });
        }
      }

      const feaConfig = frameModel ? {
        combos: feaComboList
          ? feaComboList.map((cl) => ({ name: cl.name, factors: cl.factors || cl }))
          : [{ name: 'Default', factors: frameCombo }],
        explicitKCount: frameModel.members.filter((m) => m.effectiveK > 0).length,
        kEffValues: [...new Set((feaBuckling?.members || []).map((m) => Number(m.kEff.toFixed(2))))].sort((a, b) => a - b),
        jointCount: feaJoints?.joints?.length || 0,
      } : null;

      // Pairwise 3D BVH + Moller interference detection across assembly parts.
      const interferenceTolMm = thresholds.interferenceTolMm === undefined ? 0.15 : thresholds.interferenceTolMm;
      const validateTolerance = (tolMm) => {
        if (typeof tolMm !== 'number' || !Number.isFinite(tolMm) || tolMm < 0) {
          throw new Error(`Invalid interference tolerance tolMm (${String(tolMm)}): must be a finite, non-negative number in mm.`);
        }
      };
      validateTolerance(interferenceTolMm);
      // Keep the verified pair exclusions even if the caller later edits the assembly.
      const excludedPairs = new Set([...componentInternalPairs, ...explicitExemptions]);
      const interferenceChecked = activeEntries.length > 1 && Boolean(thresholds.checkInterference || thresholds.strictInterference);
      const measureBaseInterferences = (tolMm = interferenceTolMm, emitDiagnostics = false) => {
        validateTolerance(tolMm);
        const found = [];
        for (let i = 0; i < activeEntries.length; i++) {
          if (activeEntries[i].allowOverlap) continue;
          for (let j = i + 1; j < activeEntries.length; j++) {
            if (activeEntries[j].allowOverlap) continue;
            if (activeEntries[i].role === 'keepout' && activeEntries[j].role === 'keepout') continue;
            if (baseSleevePairs.has(_asPairKey(activeEntries[i].solid.name, activeEntries[j].solid.name))) continue;
            if (excludedPairs.has(_asPairKey(activeEntries[i].solid.name, activeEntries[j].solid.name))) continue;
            const hit = activeEntries[i].solid.intersects(activeEntries[j].solid, tolMm);
            if (hit.collides) {
              const keepoutTag = (activeEntries[i].role === 'keepout' || activeEntries[j].role === 'keepout') ? ' [keepout]' : '';
              found.push({
                partA: activeEntries[i].solid.name,
                partB: activeEntries[j].solid.name,
                intersectingTris: hit.intersectingTris,
                contained: hit.contained,
                samplePoint: hit.samplePoint,
                maxPenetration: hit.maxPenetration,
              });
              if (emitDiagnostics) {
                addDiag('GEOM_INTERFERENCE', {
                  severity: thresholds.strictInterference ? 'blocker' : 'warning',
                  target: `${activeEntries[i].solid.name} <-> ${activeEntries[j].solid.name}`,
                  message: `Parts "${activeEntries[i].solid.name}" and "${activeEntries[j].solid.name}" interfere (${hit.contained ? 'contained' : `${hit.intersectingTris} crossing tri pairs`})${keepoutTag}.`,
                  fix: `Separate "${activeEntries[i].solid.name}" and "${activeEntries[j].solid.name}" via .placeOnTopOf()/.align(), or pass { allowOverlap: true } for intentional press/joinery overlap.`,
                  meta: {
                    partA: activeEntries[i].solid.name,
                    partB: activeEntries[j].solid.name,
                    intersectingTris: hit.intersectingTris,
                    contained: hit.contained,
                  },
                });
              }
            }
          }
        }
        return found;
      };
      const interferences = interferenceChecked ? measureBaseInterferences(interferenceTolMm, true) : [];
      if (componentStrokeViolations.length > 0) {
        for (const sv of componentStrokeViolations) {
          addDiag('POSE_STROKE_LIMIT', {
            severity: thresholds.strictInterference ? 'blocker' : 'warning',
            target: sv.part,
            actual: sv.actualLen,
            expected: sv.limitLen,
            message: `Component "${sv.component}" (${sv.part}) ${sv.kind} in base pose (len=${sv.actualLen} mm vs limit=${sv.limitLen} mm).`,
            fix: 'Adjust mount anchor positions or select a component preset with a matching compressed/extended length range.',
          });
        }
      }

      const fmtDim = (n) => {
        const v = Math.max(0, n);
        const rounded = Math.round(v + 1e-9);
        if (v >= 100 || Math.abs(v - rounded) < 0.05) return String(rounded);
        const d1 = Number(v.toFixed(1));
        return Math.abs(d1 - Math.round(d1)) < 1e-9 ? String(Math.round(d1)) : d1.toFixed(1);
      };

      const pairKey = _asPairKey;
      const mulMat3 = _asMulMat3;
      const rodriguesMat = _asRodriguesMat;
      const makeRigidXform = (ov, baseCenter, t) => {
        const rot = Array.isArray(ov?.rotate) ? ov.rotate : null;
        const rx = parseAngleDeg(rot?.[0], 0) * t;
        const ry = parseAngleDeg(rot?.[1], 0) * t;
        const rz = parseAngleDeg(rot?.[2], 0) * t;
        const tr = Array.isArray(ov?.translate) ? ov.translate : null;
        const tx = _asParseLen(tr?.[0], 0) * t;
        const ty = _asParseLen(tr?.[1], 0) * t;
        const tz = _asParseLen(tr?.[2], 0) * t;
        const hasRot = Math.abs(rx) > 1e-12 || Math.abs(ry) > 1e-12 || Math.abs(rz) > 1e-12;
        const hasTr = Math.abs(tx) > 1e-12 || Math.abs(ty) > 1e-12 || Math.abs(tz) > 1e-12;
        let px = 0, py = 0, pz = 0;
        if (hasRot) {
          if (ov.pivot === 'center') {
            px = baseCenter[0]; py = baseCenter[1]; pz = baseCenter[2];
          } else if (Array.isArray(ov.pivot)) {
            px = _asParseLen(ov.pivot[0], 0);
            py = _asParseLen(ov.pivot[1], 0);
            pz = _asParseLen(ov.pivot[2], 0);
          }
        }
        const hasPivot = hasRot && (Math.abs(px) > 1e-12 || Math.abs(py) > 1e-12 || Math.abs(pz) > 1e-12);
        const moved = Math.abs(rx) > 1e-9 || Math.abs(ry) > 1e-9 || Math.abs(rz) > 1e-9
          || Math.abs(tx) > 1e-9 || Math.abs(ty) > 1e-9 || Math.abs(tz) > 1e-9;
        const cx = Math.cos((rx * Math.PI) / 180), sx = Math.sin((rx * Math.PI) / 180);
        const cy = Math.cos((ry * Math.PI) / 180), sy = Math.sin((ry * Math.PI) / 180);
        const cz = Math.cos((rz * Math.PI) / 180), sz = Math.sin((rz * Math.PI) / 180);
        const xformPt = (pt) => {
          let x = Number(pt[0] ?? 0) || 0;
          let y = Number(pt[1] ?? 0) || 0;
          let z = Number(pt[2] ?? 0) || 0;
          if (hasRot) {
            if (hasPivot) { x -= px; y -= py; z -= pz; }
            if (Math.abs(rx) > 1e-12) { const ny = y * cx - z * sx; const nz = y * sx + z * cx; y = ny; z = nz; }
            if (Math.abs(ry) > 1e-12) { const nx = x * cy + z * sy; const nz = -x * sy + z * cy; x = nx; z = nz; }
            if (Math.abs(rz) > 1e-12) { const nx = x * cz - y * sz; const ny = x * sz + y * cz; x = nx; y = ny; }
            if (hasPivot) { x += px; y += py; z += pz; }
          }
          if (hasTr) { x += tx; y += ty; z += tz; }
          return [x, y, z];
        };
        const applyToSolid = (solid) => {
          let ps = solid;
          if (hasRot) {
            if (hasPivot) ps = ps.translate(-px, -py, -pz);
            if (Math.abs(rx) > 1e-12) ps = ps.rotateX(rx);
            if (Math.abs(ry) > 1e-12) ps = ps.rotateY(ry);
            if (Math.abs(rz) > 1e-12) ps = ps.rotateZ(rz);
            if (hasPivot) ps = ps.translate(px, py, pz);
          }
          if (hasTr) ps = ps.translate(tx, ty, tz);
          return ps;
        };
        return { xformPt, applyToSolid, moved, rx, ry, rz };
      };
      const baseCenterByPart = new Map();
      const baseBboxByPart = new Map();
      const entryIndexByName = new Map();
      for (let i = 0; i < activeEntries.length; i++) {
        const b = partReports[i].bbox;
        const bc = [(b.min[0] + b.max[0]) * 0.5, (b.min[1] + b.max[1]) * 0.5, (b.min[2] + b.max[2]) * 0.5];
        baseCenterByPart.set(activeEntries[i].solid.name, bc);
        baseBboxByPart.set(activeEntries[i].solid.name, b);
        entryIndexByName.set(activeEntries[i].solid.name, i);
      }
      const resolveAnchor = makeResolveAnchor(baseCenterByPart);
      for (const [pName, pRec] of assemblyPorts.entries()) {
        if (pRec.partName && !entryIndexByName.has(pRec.partName)) {
          warnings.push(`Port "${pName}" references missing assembly part "${pRec.partName}".`);
        }
      }
      const applyLinkageXform = (solid, A0, B0, A1, B1, mat9, u1, endMode, offsetA, offsetB) => {
        let pivot0, pivot1;
        if (endMode === 'b') {
          pivot0 = B0;
          pivot1 = [B1[0] - offsetB * u1[0], B1[1] - offsetB * u1[1], B1[2] - offsetB * u1[2]];
        } else if (endMode === 'mid') {
          pivot0 = [(A0[0] + B0[0]) * 0.5, (A0[1] + B0[1]) * 0.5, (A0[2] + B0[2]) * 0.5];
          pivot1 = [(A1[0] + B1[0]) * 0.5, (A1[1] + B1[1]) * 0.5, (A1[2] + B1[2]) * 0.5];
        } else {
          pivot0 = A0;
          pivot1 = [A1[0] + offsetA * u1[0], A1[1] + offsetA * u1[1], A1[2] + offsetA * u1[2]];
        }
        return solid
          .translate(-pivot0[0], -pivot0[1], -pivot0[2])
          .transform3x3(mat9)
          .translate(pivot1[0], pivot1[1], pivot1[2]);
      };
      const resolvePartT = (ov, t, poseStages) => {
        if (Array.isArray(ov?.tRange) && ov.tRange.length >= 2) {
          const t0 = Number(ov.tRange[0]);
          const t1 = Number(ov.tRange[1]);
          if (Number.isFinite(t0) && Number.isFinite(t1)) {
            return Math.max(0, Math.min(1, (t - t0) / Math.max(1e-9, t1 - t0)));
          }
        }
        if (ov?.stage !== undefined && ov?.stage !== null) {
          const k = Number(ov.stage);
          const nRaw = ov.stages !== undefined ? ov.stages : poseStages;
          const N = Number.isFinite(Number(nRaw)) && Number(nRaw) >= 1 ? Number(nRaw) : 2;
          if (Number.isFinite(k)) {
            const t0 = (k - 1) / N;
            const t1 = k / N;
            return Math.max(0, Math.min(1, (t - t0) / Math.max(1e-9, t1 - t0)));
          }
        }
        return t;
      };
      const evalPoseAt = (partOverrides, t, poseStages, includePorts = false) => {
        const availParts = [...entryIndexByName.keys()];
        for (const pKey of Object.keys(partOverrides || {})) {
          if (!entryIndexByName.has(pKey)) {
            throw new ForgeError('INPUT_UNKNOWN_PART', `Pose transform references unknown part "${pKey}". Available parts: ${availParts.length ? availParts.join(', ') : '(none)'}.`, { target: pKey, validOptions: availParts });
          }
        }
        const rodPartNames = new Set();
        const pass2Names = new Set();
        const compLinkPartNames = new Set();
        for (const cl of componentLinks) {
          for (const n of cl.fixedNames) compLinkPartNames.add(n);
          for (const n of cl.movingNames) compLinkPartNames.add(n);
          for (const n of cl.stretchKeepoutNames) compLinkPartNames.add(n);
        }
        const hiddenIdx = new Set();
        for (let i = 0; i < activeEntries.length; i++) {
          const e = activeEntries[i];
          const ov = partOverrides[e.solid.name];
          if (!ov || typeof ov !== 'object') continue;
          if (ov.visible === false || ov.hidden === true) {
            hiddenIdx.add(i);
            continue;
          }
          const tb = ov.trackBetween;
          if (tb && typeof tb === 'object') {
            pass2Names.add(e.solid.name);
            if (typeof tb.rodPart === 'string' && tb.rodPart) {
              if (!entryIndexByName.has(tb.rodPart)) {
                throw new ForgeError('INPUT_UNKNOWN_PART', `Pose trackBetween rodPart "${tb.rodPart}" (for "${e.solid.name}") does not match any assembly part. Available parts: ${availParts.length ? availParts.join(', ') : '(none)'}.`, { target: tb.rodPart, validOptions: availParts });
              }
              rodPartNames.add(tb.rodPart);
            }
          }
        }
        const slots = new Array(activeEntries.length).fill(null);
        const xformPtByPart = new Map();
        const rigidXfByPart = new Map();
        const linkMat4ByPart = new Map();
        const sleevePairs = new Set();
        const linkSamples = [];

        // Pass 1: collect rigid part indices and topologically sort parent-child chains.
        const pass1Idx = [];
        const pass1Set = new Set();
        for (let i = 0; i < activeEntries.length; i++) {
          const name = activeEntries[i].solid.name;
          if (hiddenIdx.has(i) || pass2Names.has(name) || rodPartNames.has(name) || compLinkPartNames.has(name)) {
            xformPtByPart.set(name, identityPt);
            continue;
          }
          pass1Idx.push(i);
          pass1Set.add(i);
        }

        const visitState = new Uint8Array(activeEntries.length); // 0=unvisited, 1=visiting, 2=visited
        const topoOrder = [];
        const visit = (idx) => {
          if (visitState[idx] === 2) return;
          const name = activeEntries[idx].solid.name;
          visitState[idx] = 1;
          const ov = partOverrides[name];
          const depNames = [];
          if (ov && typeof ov === 'object' && typeof ov.parent === 'string' && ov.parent) depNames.push({ field: 'parent', name: ov.parent });
          if (ov && typeof ov === 'object' && ov.coupledTo && typeof ov.coupledTo === 'object' && typeof ov.coupledTo.part === 'string' && ov.coupledTo.part) {
            depNames.push({ field: 'coupledTo', name: ov.coupledTo.part });
          }
          for (const dep of depNames) {
            const pName = dep.name;
            if (!entryIndexByName.has(pName)) {
              const avail = [...entryIndexByName.keys()];
              throw new Error(`Pose part "${name}" references missing ${dep.field} "${pName}". Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`);
            }
            const pIdx = entryIndexByName.get(pName);
            if (pass2Names.has(pName) || rodPartNames.has(pName) || compLinkPartNames.has(pName)) {
              throw new Error(`Pose part "${name}" cannot reference kinematic linkage or rodPart "${pName}" via ${dep.field}.`);
            }
            if (pass1Set.has(pIdx)) {
              if (visitState[pIdx] === 1) {
                throw new Error(`Cycle detected in pose ${dep.field} hierarchy involving "${name}" -> "${pName}".`);
              }
              if (visitState[pIdx] === 0) visit(pIdx);
            }
          }
          visitState[idx] = 2;
          topoOrder.push(idx);
        };
        for (const idx of pass1Idx) visit(idx);

        // Pass 1: evaluate local rigid transforms at tLocal and compose with parent world transform.
        for (const i of topoOrder) {
          const e = activeEntries[i];
          const name = e.solid.name;
          const ov = partOverrides[name];
          const bc = baseCenterByPart.get(name) || [0, 0, 0];
          const parentName = (ov && typeof ov === 'object' && typeof ov.parent === 'string' && ov.parent) ? ov.parent : null;
          const parentRec = parentName ? rigidXfByPart.get(parentName) : null;
          let localXf = null;
          if (ov && typeof ov === 'object') {
            const tLocal = resolvePartT(ov, t, poseStages);
            if (ov.coupledTo && typeof ov.coupledTo === 'object' && typeof ov.coupledTo.part === 'string') {
              const ct = ov.coupledTo;
              const drvRec = rigidXfByPart.get(ct.part);
              const drvAxis = (ct.rotAxis || ct.axis || 'z').toLowerCase();
              const drvAngleDeg = drvRec
                ? (drvAxis === 'x' ? drvRec.rx : (drvAxis === 'y' ? drvRec.ry : drvRec.rz))
                : 0;
              const baseRot = Array.isArray(ov.rotate) ? ov.rotate.slice() : [0, 0, 0];
              const baseTr = Array.isArray(ov.translate) ? ov.translate.slice() : [0, 0, 0];
              let effOv = { ...ov, rotate: baseRot, translate: baseTr };
              if (ct.kind === 'rack') {
                const pr = Number(ct.pitchRadiusMm ?? 0);
                const sign = ct.sign === -1 ? -1 : 1;
                const ds = sign * pr * (drvAngleDeg * Math.PI / 180);
                const mvAxis = (ct.moveAxis || 'y').toLowerCase();
                if (mvAxis === 'x') effOv.translate = [ds, 0, 0];
                else if (mvAxis === 'z') effOv.translate = [0, 0, ds];
                else effOv.translate = [0, ds, 0];
                localXf = makeRigidXform(effOv, bc, 1);
              } else {
                const ratio = Number(ct.ratio ?? 1);
                const tgtAxis = (ct.axis || drvAxis).toLowerCase();
                const rotDeg = drvAngleDeg * ratio;
                if (tgtAxis === 'x') effOv.rotate = [rotDeg, 0, 0];
                else if (tgtAxis === 'y') effOv.rotate = [0, rotDeg, 0];
                else effOv.rotate = [0, 0, rotDeg];
                if (ct.pivot !== undefined) effOv.pivot = ct.pivot;
                localXf = makeRigidXform(effOv, bc, 1);
              }
            } else {
              localXf = makeRigidXform(ov, bc, tLocal);
            }
          }
          const xformPt = parentRec
            ? (localXf ? (pt) => parentRec.xformPt(localXf.xformPt(pt)) : parentRec.xformPt)
            : (localXf ? localXf.xformPt : identityPt);
          const applyToSolid = parentRec
            ? (localXf ? (solid) => parentRec.applyToSolid(localXf.applyToSolid(solid)) : parentRec.applyToSolid)
            : (localXf ? localXf.applyToSolid : (solid) => solid);
          const moved = Boolean(localXf?.moved || parentRec?.moved);
          const rx = (localXf?.rx || 0) + (parentRec?.rx || 0);
          const ry = (localXf?.ry || 0) + (parentRec?.ry || 0);
          const rz = (localXf?.rz || 0) + (parentRec?.rz || 0);
          const xfRec = { xformPt, applyToSolid, moved, rx, ry, rz };
          rigidXfByPart.set(name, xfRec);
          xformPtByPart.set(name, xformPt);
          slots[i] = { solid: applyToSolid(e.solid), role: e.role, allowOverlap: e.allowOverlap, moved };
        }

        // Pass 2: trackBetween linkages and their telescoping rodPart companions.
        for (let i = 0; i < activeEntries.length; i++) {
          const e = activeEntries[i];
          const name = e.solid.name;
          const ov = partOverrides[name];
          if (!ov || typeof ov !== 'object') continue;
          if (ov.visible === false || ov.hidden === true) continue;
          const tb = ov.trackBetween;
          if (!tb || typeof tb !== 'object') continue;

          const { p0: A0, pt: A1 } = resolveAnchor(tb.a, xformPtByPart);
          const { p0: B0, pt: B1 } = resolveAnchor(tb.b, xformPtByPart);
          const v0x = B0[0] - A0[0], v0y = B0[1] - A0[1], v0z = B0[2] - A0[2];
          const v1x = B1[0] - A1[0], v1y = B1[1] - A1[1], v1z = B1[2] - A1[2];
          const L0 = Math.hypot(v0x, v0y, v0z);
          const L1 = Math.hypot(v1x, v1y, v1z);
          const u0 = L0 > 1e-9 ? [v0x / L0, v0y / L0, v0z / L0] : [1, 0, 0];
          const u1 = L1 > 1e-9 ? [v1x / L1, v1y / L1, v1z / L1] : u0;
          const R = (L0 > 1e-9 && L1 > 1e-9) ? rodriguesMat(u0, u1) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
          const mode = tb.mode === 'stretch' ? 'stretch' : 'rigid';
          const anchorEnd = tb.anchorEnd === 'b' ? 'b' : (tb.anchorEnd === 'mid' ? 'mid' : 'a');
          const offsetA = (tb.offsetA !== undefined && tb.offsetA !== null && tb.offsetA !== '')
            ? parseLengthMm(tb.offsetA, 0)
            : 0;
          const offsetB = (tb.offsetB !== undefined && tb.offsetB !== null && tb.offsetB !== '')
            ? parseLengthMm(tb.offsetB, 0)
            : 0;
          let mat9 = R;
          if (mode === 'stretch' && L0 > 1e-9 && L1 > 1e-9) {
            const s = L1 / L0;
            const k = s - 1;
            const S = [
              1 + k * u1[0] * u1[0], k * u1[0] * u1[1], k * u1[0] * u1[2],
              k * u1[1] * u1[0], 1 + k * u1[1] * u1[1], k * u1[1] * u1[2],
              k * u1[2] * u1[0], k * u1[2] * u1[1], 1 + k * u1[2] * u1[2],
            ];
            mat9 = mulMat3(S, R);
          }
          const linkMoved = Math.hypot(A1[0] - A0[0], A1[1] - A0[1], A1[2] - A0[2]) > 1e-6
            || Math.hypot(B1[0] - B0[0], B1[1] - B0[1], B1[2] - B0[2]) > 1e-6;
          slots[i] = {
            solid: applyLinkageXform(e.solid, A0, B0, A1, B1, mat9, u1, anchorEnd, offsetA, offsetB),
            role: e.role,
            allowOverlap: e.allowOverlap,
            moved: linkMoved,
          };

          const rodName = (typeof tb.rodPart === 'string' && tb.rodPart) ? tb.rodPart : null;
          if (rodName && entryIndexByName.has(rodName)) {
            const rodIdx = entryIndexByName.get(rodName);
            const rodEntry = activeEntries[rodIdx];
            const rodOv = partOverrides[rodName];
            const rodHidden = rodOv && typeof rodOv === 'object' && (rodOv.visible === false || rodOv.hidden === true);
            if (!rodHidden) {
              const rodMat9 = mode === 'stretch' ? R : mat9;
              slots[rodIdx] = {
                solid: applyLinkageXform(rodEntry.solid, A0, B0, A1, B1, rodMat9, u1, 'b', offsetA, offsetB),
                role: rodEntry.role,
                allowOverlap: rodEntry.allowOverlap,
                moved: linkMoved,
              };
              sleevePairs.add(pairKey(name, rodName));
            }
          }

          const parseOptLen = (v) => {
            if (v === undefined || v === null || v === '') return null;
            if (typeof v === 'number' && !Number.isFinite(v)) return null;
            const n = parseLengthMm(v, null);
            return Number.isFinite(n) ? n : null;
          };
          linkSamples.push({
            part: name,
            rodPart: rodName,
            mode,
            anchorEnd,
            L0,
            L1,
            minLen: parseOptLen(tb.minLen),
            maxLen: parseOptLen(tb.maxLen),
            t,
          });
        }

        // Pass 2b: re-solve 2-port kinematic component links across poses & sweepSteps.
        for (const cl of componentLinks) {
          const resA = _asResolvePointRef(cl.targetA, assemblyPorts, xformPtByPart, baseCenterByPart, baseBboxByPart);
          const resB = _asResolvePointRef(cl.targetB, assemblyPorts, xformPtByPart, baseCenterByPart, baseBboxByPart);
          const pA = resA.pt;
          const pB = resB.pt;
          const diff = _asSub(pB, pA);
          const span = _asMag(diff);
          const newDir = span > 1e-6 ? _asScale(diff, 1 / span) : cl.initialY0;

          let z1 = null;
          const upCand = cl.upHint || cl.initialZ0;
          if (upCand) {
            const upMag = _asMag(upCand);
            const proj = _asSub(upCand, _asScale(newDir, _asDot(upCand, newDir)));
            if (upMag > 1e-9 && _asMag(proj) > 1e-4 * Math.max(1, upMag)) {
              z1 = _asVecNorm(proj);
            }
          }
          if (!z1) {
            const rMat = rodriguesMat(cl.initialY0, newDir);
            const zRot = _asApplyMat3Vec(rMat, cl.initialZ0);
            const proj = _asSub(zRot, _asScale(newDir, _asDot(zRot, newDir)));
            z1 = _asMag(proj) > 1e-6 ? _asVecNorm(proj) : _asPickPerpUnit(newDir, cl.initialZ0);
          }
          const x1 = _asVecNorm(_asCross(newDir, z1), cl.initialX0);
          const zOrtho = _asVecNorm(_asCross(x1, newDir), z1);

          const srcFixed = new Frame3D(cl.initialP0, cl.initialX0, cl.initialY0, cl.initialZ0);
          const dstFixed = new Frame3D(pA, x1, newDir, zOrtho);
          const fixedMat4 = srcFixed.transformTo(dstFixed);

          const srcMoving = new Frame3D(cl.initialP1, cl.initialX0, cl.initialY0, cl.initialZ0);
          const dstMoving = new Frame3D(pB, x1, newDir, zOrtho);
          const movingMat4 = srcMoving.transformTo(dstMoving);

          const linkMoved = _asMag(_asSub(pA, cl.initialP0)) > 1e-6
            || _asMag(_asSub(pB, cl.initialP1)) > 1e-6;
          if (linkMoved) {
            for (const fn of cl.fixedNames) linkMat4ByPart.set(fn, fixedMat4);
            for (const mn of cl.movingNames) linkMat4ByPart.set(mn, movingMat4);
          }

          for (const fn of cl.fixedNames) {
            const idx = entryIndexByName.get(fn);
            if (idx === undefined || hiddenIdx.has(idx)) continue;
            const entry = activeEntries[idx];
            slots[idx] = {
              solid: linkMoved ? entry.solid.transform(fixedMat4) : entry.solid,
              role: entry.role,
              allowOverlap: entry.allowOverlap,
              moved: linkMoved,
            };
          }
          for (const mn of cl.movingNames) {
            const idx = entryIndexByName.get(mn);
            if (idx === undefined || hiddenIdx.has(idx)) continue;
            const entry = activeEntries[idx];
            slots[idx] = {
              solid: linkMoved ? entry.solid.transform(movingMat4) : entry.solid,
              role: entry.role,
              allowOverlap: entry.allowOverlap,
              moved: linkMoved,
            };
          }
          for (const kn of cl.stretchKeepoutNames) {
            const idx = entryIndexByName.get(kn);
            if (idx === undefined || hiddenIdx.has(idx)) continue;
            const entry = activeEntries[idx];
            let kSolid = linkMoved ? entry.solid.transform(fixedMat4) : entry.solid;
            if (cl.initialLen > 1e-6 && span > 1e-6 && Math.abs(span - cl.initialLen) > 1e-4) {
              const k = (span / cl.initialLen) - 1;
              const S = [
                1 + k * newDir[0] * newDir[0], k * newDir[0] * newDir[1], k * newDir[0] * newDir[2],
                k * newDir[1] * newDir[0], 1 + k * newDir[1] * newDir[1], k * newDir[1] * newDir[2],
                k * newDir[2] * newDir[0], k * newDir[2] * newDir[1], 1 + k * newDir[2] * newDir[2],
              ];
              kSolid = kSolid
                .translate(-pA[0], -pA[1], -pA[2])
                .transform3x3(S)
                .translate(pA[0], pA[1], pA[2]);
            }
            slots[idx] = {
              solid: kSolid,
              role: entry.role,
              allowOverlap: entry.allowOverlap,
              moved: linkMoved,
            };
          }

          linkSamples.push({
            part: cl.as,
            component: cl.as,
            rodPart: cl.movingNames[0] || null,
            mode: 'component',
            anchorEnd: 'a',
            staticAnchor: Boolean(cl.staticAnchor),
            L0: cl.initialLen,
            L1: span,
            minLen: cl.dof && Number.isFinite(cl.dof.compressedLen) ? cl.dof.compressedLen : null,
            maxLen: cl.dof && Number.isFinite(cl.dof.extendedLen) ? cl.dof.extendedLen : null,
            tol: 0.5,
            t,
          });
        }

        const posedEntries = [];
        const posedSolids = [];
        for (let i = 0; i < slots.length; i++) {
          if (!slots[i]) continue;
          posedEntries.push(slots[i]);
          posedSolids.push(slots[i].solid);
        }
        let posedPorts = null;
        if (includePorts && assemblyPorts.size > 0) {
          posedPorts = {};
          for (const [pName, pRec] of assemblyPorts.entries()) {
            if (pRec.partName && linkMat4ByPart.has(pRec.partName)) {
              posedPorts[pName] = pRec.port.transform(linkMat4ByPart.get(pRec.partName)).toJSON();
            } else if (pRec.partName && xformPtByPart.has(pRec.partName) && xformPtByPart.get(pRec.partName) !== identityPt) {
              const xf = xformPtByPart.get(pRec.partName);
              const f = pRec.port.frame;
              const o = xf(f.origin);
              const xAx = _asVecNorm(_asSub(xf(_asAdd(f.origin, f.xAxis)), o), f.xAxis);
              const yAx = _asVecNorm(_asSub(xf(_asAdd(f.origin, f.yAxis)), o), f.yAxis);
              const zAx = _asVecNorm(_asSub(xf(_asAdd(f.origin, f.zAxis)), o), f.zAxis);
              const pOpts = {};
              if (pRec.port.kind !== undefined) pOpts.kind = pRec.port.kind;
              if (pRec.port.dia !== null && pRec.port.dia !== undefined) pOpts.dia = pRec.port.dia;
              if (pRec.port.thread !== null && pRec.port.thread !== undefined) pOpts.thread = pRec.port.thread;
              if (pRec.port.clearLen !== null && pRec.port.clearLen !== undefined) pOpts.clearLen = pRec.port.clearLen;
              if (pRec.port.meta !== undefined) pOpts.meta = pRec.port.meta;
              posedPorts[pName] = new Port(pRec.port.name, new Frame3D(o, xAx, yAx, zAx), pOpts).toJSON();
            } else {
              posedPorts[pName] = pRec.port.toJSON();
            }
          }
        }
        return { posedEntries, posedSolids, sleevePairs, linkSamples, posedPorts };
      };

      const poses = {};
      const poseSummary = {};
      let poseInterferences = 0;
      let totalSweepInterferences = 0;
      let totalStrokeViolations = componentStrokeViolations.length;
      let anyStrokeViolation = componentStrokeViolations.length > 0;
      let anyStaticLink = false;
      const poseChecks = new Map();
      const defaultSteps = posesOpts.sweepSteps;
      const measurePose = (rawPoseCfg, tolMm = interferenceTolMm, emitDiagnostics = false, poseName = '') => {
        validateTolerance(tolMm);
        const rawSteps = rawPoseCfg.sweepSteps !== undefined ? rawPoseCfg.sweepSteps : defaultSteps;
        const stepsNum = Number(rawSteps);
        const steps = Number.isFinite(stepsNum) ? Math.max(0, Math.min(24, Math.floor(stepsNum))) : 0;
        const poseStages = rawPoseCfg.stages;
        const partOverrides = (rawPoseCfg.transforms && typeof rawPoseCfg.transforms === 'object' && !Array.isArray(rawPoseCfg.transforms))
          ? rawPoseCfg.transforms
          : Object.fromEntries(Object.entries(rawPoseCfg).filter(([k]) => k !== 'sweepSteps' && k !== 'transforms' && k !== 'stages'));

        const sweepMap = new Map();
        const linkStatsMap = new Map();
        const strokeViolMap = new Map();
        const checkStroke = (ls, length, t, tol) => {
          const low = ls.minLen !== null && length < ls.minLen - tol;
          const high = ls.maxLen !== null && length > ls.maxLen + tol;
          if (!low && !high) return;
          const kind = low ? 'bottom_out' : 'over_stroke';
          const key = `${ls.part}\0${kind}`;
          const prev = strokeViolMap.get(key);
          if (prev && (low ? length >= prev.rawLen : length <= prev.rawLen)) return;
          strokeViolMap.set(key, {
            part: ls.part,
            ...(ls.component ? { component: ls.component } : {}),
            ...(ls.rodPart ? { rodPart: ls.rodPart } : {}),
            kind,
            actualLen: Number(length.toFixed(2)),
            limitLen: low ? ls.minLen : ls.maxLen,
            atT: Number(t.toFixed(3)),
            rawLen: length,
          });
        };
        const recordLinkSamples = (samples, isEnd) => {
          for (const ls of samples) {
            const lsTol = ls.tol !== undefined && Number.isFinite(Number(ls.tol)) ? Number(ls.tol) : 1e-6;
            let rec = linkStatsMap.get(ls.part);
            if (!rec) {
              rec = {
                part: ls.part,
                ...(ls.component ? { component: ls.component } : {}),
                ...(ls.rodPart ? { rodPart: ls.rodPart } : {}),
                mode: ls.mode,
                anchorEnd: ls.anchorEnd,
                ...(ls.staticAnchor ? { staticAnchor: true } : {}),
                baseLenMm: Number(ls.L0.toFixed(2)),
                endLenMm: Number(ls.L1.toFixed(2)),
                minObservedMm: ls.L0,
                maxObservedMm: ls.L0,
                ...(ls.minLen !== null ? { minLenMm: ls.minLen } : {}),
                ...(ls.maxLen !== null ? { maxLenMm: ls.maxLen } : {}),
                _tol: lsTol,
              };
              linkStatsMap.set(ls.part, rec);
              // Mounted component base faults are counted once at assembly level.
              if (!ls.component && !ls.staticAnchor) checkStroke(ls, ls.L0, 0, lsTol);
            }
            rec.minObservedMm = Math.min(rec.minObservedMm, ls.L1);
            rec.maxObservedMm = Math.max(rec.maxObservedMm, ls.L1);
            if (isEnd) rec.endLenMm = Number(ls.L1.toFixed(2));
            if (!ls.staticAnchor) checkStroke(ls, ls.L1, ls.t, lsTol);
          }
        };

        if (steps >= 2) {
          for (let k = 1; k < steps; k++) {
            const t = k / steps;
            const stepRes = evalPoseAt(partOverrides, t, poseStages);
            recordLinkSamples(stepRes.linkSamples, false);
            const se = stepRes.posedEntries;
            for (let i = 0; i < se.length; i++) {
              if (se[i].allowOverlap) continue;
              for (let j = i + 1; j < se.length; j++) {
                if (se[j].allowOverlap) continue;
                if (!se[i].moved && !se[j].moved) continue;
                if (se[i].role === 'keepout' && se[j].role === 'keepout') continue;
                const pk = pairKey(se[i].solid.name, se[j].solid.name);
                if (stepRes.sleevePairs.has(pk) || excludedPairs.has(pk)) continue;
                const hit = se[i].solid.intersects(se[j].solid, tolMm);
                if (hit.collides) {
                  const pen = Number(hit.maxPenetration ?? 0) || 0;
                  const rec = sweepMap.get(pk);
                  if (!rec) {
                    sweepMap.set(pk, {
                      partA: se[i].solid.name,
                      partB: se[j].solid.name,
                      firstT: Number(t.toFixed(3)),
                      worstT: Number(t.toFixed(3)),
                      maxPenetration: pen,
                      hitSteps: 1,
                      samplePoint: hit.samplePoint,
                    });
                  } else {
                    rec.hitSteps += 1;
                    if (pen > rec.maxPenetration || (pen === rec.maxPenetration && hit.contained)) {
                      rec.maxPenetration = pen;
                      rec.worstT = Number(t.toFixed(3));
                      rec.samplePoint = hit.samplePoint;
                    }
                  }
                }
              }
            }
          }
        }

        const endRes = evalPoseAt(partOverrides, 1, poseStages, true);
        recordLinkSamples(endRes.linkSamples, true);
        const posedEntries = endRes.posedEntries;
        const posedSolids = endRes.posedSolids;

        const pInts = [];
        for (let i = 0; i < posedEntries.length; i++) {
          if (posedEntries[i].allowOverlap) continue;
          for (let j = i + 1; j < posedEntries.length; j++) {
            if (posedEntries[j].allowOverlap) continue;
            if (posedEntries[i].role === 'keepout' && posedEntries[j].role === 'keepout') continue;
            const pk = pairKey(posedEntries[i].solid.name, posedEntries[j].solid.name);
            if (endRes.sleevePairs.has(pk) || excludedPairs.has(pk)) continue;
            const hit = posedEntries[i].solid.intersects(posedEntries[j].solid, tolMm);
            if (hit.collides) {
              pInts.push({
                partA: posedEntries[i].solid.name,
                partB: posedEntries[j].solid.name,
                intersectingTris: hit.intersectingTris,
                contained: hit.contained,
                samplePoint: hit.samplePoint,
                maxPenetration: hit.maxPenetration,
              });
            }
          }
        }

        let pMinX = Infinity, pMinY = Infinity, pMinZ = Infinity;
        let pMaxX = -Infinity, pMaxY = -Infinity, pMaxZ = -Infinity;
        let nkPMinX = Infinity, nkPMinY = Infinity, nkPMinZ = Infinity;
        let nkPMaxX = -Infinity, nkPMaxY = -Infinity, nkPMaxZ = -Infinity;
        let nkPCount = 0;
        for (const pe of posedEntries) {
          const b = pe.solid.bbox();
          if (b.min[0] < pMinX) pMinX = b.min[0]; if (b.max[0] > pMaxX) pMaxX = b.max[0];
          if (b.min[1] < pMinY) pMinY = b.min[1]; if (b.max[1] > pMaxY) pMaxY = b.max[1];
          if (b.min[2] < pMinZ) pMinZ = b.min[2]; if (b.max[2] > pMaxZ) pMaxZ = b.max[2];
          if (pe.role !== 'keepout') {
            nkPCount++;
            if (b.min[0] < nkPMinX) nkPMinX = b.min[0]; if (b.max[0] > nkPMaxX) nkPMaxX = b.max[0];
            if (b.min[1] < nkPMinY) nkPMinY = b.min[1]; if (b.max[1] > nkPMaxY) nkPMaxY = b.max[1];
            if (b.min[2] < nkPMinZ) nkPMinZ = b.min[2]; if (b.max[2] > nkPMaxZ) nkPMaxZ = b.max[2];
          }
        }
        const sizeMm = nkPCount > 0 && Number.isFinite(nkPMinX)
          ? [nkPMaxX - nkPMinX, nkPMaxY - nkPMinY, nkPMaxZ - nkPMinZ]
          : (posedSolids.length > 0 && Number.isFinite(pMinX)
            ? [pMaxX - pMinX, pMaxY - pMinY, pMaxZ - pMinZ]
            : [0, 0, 0]);
        const poseDims = posedSolids.length > 0
          ? `${fmtDim(sizeMm[0])} × ${fmtDim(sizeMm[1])} × ${fmtDim(sizeMm[2])}`
          : '0 × 0 × 0';

        const sweepPairs = [...sweepMap.values()];
        const staticLinks = [];
        const linkages = [...linkStatsMap.values()].map(({ _tol, ...rec }) => {
          if (rec.staticAnchor) {
            staticLinks.push(rec);
            return {
              ...rec,
              minObservedMm: Number(rec.minObservedMm.toFixed(2)),
              maxObservedMm: Number(rec.maxObservedMm.toFixed(2)),
              inRange: null,
            };
          }
          const hasLimit = rec.minLenMm !== undefined || rec.maxLenMm !== undefined;
          const inRange = (rec.minLenMm === undefined || rec.minObservedMm >= rec.minLenMm - _tol)
            && (rec.maxLenMm === undefined || rec.maxObservedMm <= rec.maxLenMm + _tol);
          return {
            ...rec,
            minObservedMm: Number(rec.minObservedMm.toFixed(2)),
            maxObservedMm: Number(rec.maxObservedMm.toFixed(2)),
            ...(hasLimit ? { inRange } : {}),
          };
        });
        const strokeViolations = [...strokeViolMap.values()].map(({ rawLen: _rawLen, ...rest }) => rest);

        const poseOk = pInts.length === 0 && sweepPairs.length === 0 && strokeViolations.length === 0 && staticLinks.length === 0;
        if (emitDiagnostics) {
          if (staticLinks.length > 0) {
            for (const sl of staticLinks) {
              addDiag('POSE_STATIC_LINK', {
                severity: 'blocker',
                target: `${poseName}:${sl.part}`,
                message: `Pose "${poseName}": 2-port kinematic component "${sl.part}" has neither anchor bound to a part (static world { origin, normal }), so stroke tracking cannot follow moving parts.`,
                fix: 'Bind at least one mount anchor to a moving part ({ part: "<partName>", local/origin, normal }) or a part-bound port.',
                meta: { pose: poseName, component: sl.part },
              });
            }
          }
          if (pInts.length > 0) {
            for (const pi of pInts) {
              addDiag('POSE_COLLISION', {
                severity: thresholds.strictInterference ? 'blocker' : 'warning',
                target: `${poseName}:${pi.partA}<->${pi.partB}`,
                message: `Pose "${poseName}": parts "${pi.partA}" and "${pi.partB}" interfere (${pi.contained ? 'contained' : `${pi.intersectingTris} crossing tri pairs`}).`,
                fix: `Adjust pivot, rotate, translate, or part clearance in pose "${poseName}" (or set allowOverlap: true for intentional contact).`,
                meta: { pose: poseName, partA: pi.partA, partB: pi.partB },
              });
            }
          }
          if (sweepPairs.length > 0) {
            for (const sw of sweepPairs) {
              addDiag('POSE_SWEEP_COLLISION', {
                severity: thresholds.strictInterference ? 'blocker' : 'warning',
                target: `${poseName}:${sw.partA}<->${sw.partB}`,
                message: `Pose "${poseName}": swept collision between "${sw.partA}" and "${sw.partB}" (firstT=${sw.firstT}, worstT=${sw.worstT}, maxPen=${Number(sw.maxPenetration).toFixed(2)} mm, ${sw.hitSteps} step(s)).`,
                fix: `Clear mid-travel interference in pose "${poseName}" by adjusting pivot, path, clearance, or staging motion.`,
                meta: { pose: poseName, partA: sw.partA, partB: sw.partB, firstT: sw.firstT, worstT: sw.worstT },
              });
            }
          }
          if (strokeViolations.length > 0) {
            for (const sv of strokeViolations) {
              addDiag('POSE_STROKE_LIMIT', {
                severity: thresholds.strictInterference ? 'blocker' : 'warning',
                target: `${poseName}:${sv.part}`,
                actual: sv.actualLen,
                expected: sv.limitLen,
                message: `Pose "${poseName}": linkage "${sv.part}"${sv.rodPart ? ` (rod "${sv.rodPart}")` : ''} ${sv.kind} at t=${sv.atT} (len=${sv.actualLen} mm vs limit=${sv.limitLen} mm).`,
                fix: `Adjust anchor locations, travel angle, or minLen/maxLen stroke limits in pose "${poseName}".`,
                meta: { pose: poseName, kind: sv.kind, atT: sv.atT },
              });
            }
          }
        }
        const basePoseMeta = {
          tolMm,
          ok: poseOk,
          interferenceCount: pInts.length,
          interferences: pInts,
          dimensionsMm: poseDims,
          sizeMm,
          ...(steps >= 2 ? {
            sweepSteps: steps,
            sweepInterferenceCount: sweepPairs.length,
            sweepInterferences: sweepPairs,
          } : {}),
          ...(linkages.length > 0 ? { linkages } : {}),
          ...(strokeViolations.length > 0 ? { strokeViolations } : {}),
        };
        return { summary: basePoseMeta, parts: posedSolids, ports: endRes.posedPorts, ...(staticLinks.length > 0 ? { hasStaticLink: true } : {}) };
      };
      if (posesSpec && typeof posesSpec === 'object' && Object.keys(posesSpec).length > 0) {
        for (const [poseName, rawPoseCfg] of Object.entries(posesSpec)) {
          if (!rawPoseCfg || typeof rawPoseCfg !== 'object') continue;
          const config = _asClonePlain(rawPoseCfg);
          const { summary: basePoseMeta, parts, ports, hasStaticLink } = measurePose(config, interferenceTolMm, true, poseName);
          if (hasStaticLink) anyStaticLink = true;
          poseChecks.set(poseName, (tolMm = interferenceTolMm) => measurePose(config, tolMm, false, poseName).summary);
          const { interferences: pInts, sweepInterferences: sweepPairs = [], strokeViolations = [] } = basePoseMeta;
          poses[poseName] = { ...basePoseMeta, parts, ...(ports ? { ports } : {}) };
          poseSummary[poseName] = basePoseMeta;
          poseInterferences += pInts.length + sweepPairs.length;
          totalSweepInterferences += sweepPairs.length;
          totalStrokeViolations += strokeViolations.length;
          if (strokeViolations.length > 0) anyStrokeViolation = true;
        }
      }
      const poseCount = Object.keys(poses).length;

      const cutList = cutSpec ? forge.optimizeCutList(cutSpec.items, cutSpec.stockLen, cutSpec.kerf, cutSpec.opts) : null;
      const sheetNest = (polyNestSpec && typeof forge.nestPolygons === 'function')
        ? forge.nestPolygons(polyNestSpec.items, polyNestSpec.sheetW, polyNestSpec.sheetH, polyNestSpec.opts)
        : (sheetSpec ? forge.nestSheets(sheetSpec.items, sheetSpec.sheetW, sheetSpec.sheetH, sheetSpec.opts) : null);
      const balance = balSpec ? forge.analyzeTrailerBalance(balSpec.components, balSpec.hitchX, balSpec.axleX) : null;
      if (balance && !balance.inSafeBand) {
        addDiag('BALANCE_TONGUE_WEIGHT', {
          severity: 'blocker',
          actual: Number(balance.tongueWeightPct.toFixed(1)),
          expected: '10-15%',
          message: `Trailer tongue weight ${balance.tongueWeightPct.toFixed(1)}% is outside the 10-15% safe towing band.`,
          fix: 'Shift axle position rearward to raise tongue weight, or forward to lower tongue weight.',
        });
      }

      const hasBounds = Number.isFinite(minX);
      const sx = hasBounds ? maxX - minX : 0;
      const sy = hasBounds ? maxY - minY : 0;
      const sz = hasBounds ? maxZ - minZ : 0;
      const maxDim = Math.max(sx, sy, sz, 50);
      const boundRadius = hasBounds ? 0.5 * Math.hypot(sx, sy, sz) : 50;
      const fitDist = Math.max(maxDim * 1.65, (boundRadius / Math.sin((21 * Math.PI) / 180)) * 1.08);
      const camera = {
        yaw: 0.68,
        pitch: 0.42,
        dist: fitDist,
        target: hasBounds ? [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5] : [0, 0, 0],
      };

      let stability = null;
      if (stabSpec) {
        let totalMassKg = cgMassKg;
        let sumMx = cgSumMx;
        let sumMy = cgSumMy;
        let sumMz = cgSumMz;
        const loads = Array.isArray(stabSpec.loads) ? stabSpec.loads : [];
        for (const ld of loads) {
          if (!ld || typeof ld !== 'object') continue;
          const mKg = Number(ld.massKg ?? ld.mass ?? 0);
          if (!Number.isFinite(mKg) || mKg <= 0 || !Array.isArray(ld.pos) || ld.pos.length < 3) continue;
          totalMassKg += mKg;
          sumMx += mKg * (Number(ld.pos[0]) || 0);
          sumMy += mKg * (Number(ld.pos[1]) || 0);
          sumMz += mKg * (Number(ld.pos[2]) || 0);
        }
        const cgMmRaw = totalMassKg > 1e-12 ? [sumMx / totalMassKg, sumMy / totalMassKg, sumMz / totalMassKg] : [0, 0, 0];
        const floorMinY = nkEnvCount > 0 && Number.isFinite(nkMinY) ? nkMinY : 0;
        const floorPts = [];
        for (const e of activeEntries) {
          if (e.role === 'keepout') continue;
          const v = e.solid.verts;
          for (let vi = 0; vi < v.length; vi += 3) {
            if (v[vi + 1] <= floorMinY + 2.5) {
              floorPts.push([v[vi], v[vi + 2]]);
            }
          }
        }
        let hull = _asConvexHull2D(floorPts);
        if (hull.length < 3 && nkEnvCount > 0 && Number.isFinite(nkMinX)) {
          hull = _asConvexHull2D([
            [nkMinX, nkMinZ],
            [nkMaxX, nkMinZ],
            [nkMaxX, nkMaxZ],
            [nkMinX, nkMaxZ],
          ]);
        }
        const rawDirs = (Array.isArray(stabSpec.directions) && stabSpec.directions.length > 0)
          ? stabSpec.directions
          : [[1, 0], [-1, 0], [0, 1], [0, -1]];
        const tippingForceN = Math.max(0, Number(stabSpec.tippingForceN ?? 0) || 0);
        const minTippingSFTarget = Number.isFinite(Number(stabSpec.minTippingSF)) ? Number(stabSpec.minTippingSF) : 1.5;
        const heightYMm = Number.isFinite(Number(stabSpec.heightY))
          ? Number(stabSpec.heightY)
          : (nkEnvCount > 0 && Number.isFinite(nkMaxY) ? nkMaxY : floorMinY);
        const leverMm = Math.max(1, heightYMm - floorMinY);
        const cases = [];
        let minTippingSF = hull.length > 0 ? Infinity : 0;
        let governingDirection = [1, 0];
        for (const rawDir of rawDirs) {
          if (!Array.isArray(rawDir) || rawDir.length < 2) continue;
          const rx = Number(rawDir[0]) || 0;
          const rz = Number(rawDir[1]) || 0;
          const dLen = Math.hypot(rx, rz);
          if (dLen < 1e-9) continue;
          const dx = rx / dLen;
          const dz = rz / dLen;
          if (hull.length === 0) continue;
          let maxDot = -Infinity;
          for (const hv of hull) {
            const dot = hv[0] * dx + hv[1] * dz;
            if (dot > maxDot) maxDot = dot;
          }
          const dEdge = maxDot - (cgMmRaw[0] * dx + cgMmRaw[2] * dz);
          const restoring = totalMassKg * 9.81 * Math.max(0, dEdge);
          const overturning = tippingForceN * leverMm;
          const sf = dEdge < 0 ? 0 : (overturning > 1e-9 ? restoring / overturning : 999);
          const dirOut = [Number(dx.toFixed(3)), Number(dz.toFixed(3))];
          cases.push({
            direction: dirOut,
            edgeDistMm: Number(dEdge.toFixed(2)),
            restoringMomentNmm: Number(restoring.toFixed(1)),
            overturningMomentNmm: Number(overturning.toFixed(1)),
            tippingSF: Number(sf.toFixed(2)),
          });
          if (sf < minTippingSF) {
            minTippingSF = sf;
            governingDirection = dirOut;
          }
        }
        if (!Number.isFinite(minTippingSF)) minTippingSF = 0;
        const cgInsideSupport = cases.length > 0 && cases.every((c) => c.edgeDistMm >= 0);
        const hasHorizontalDemand = tippingForceN > 0;
        const tippingOk = minTippingSF >= minTippingSFTarget;

        // Optional sliding resistance check (foot friction vs horizontal operating force)
        const footFrictionMuRaw = Number(stabSpec.footFrictionMu);
        const hasSlidingCheck = Number.isFinite(footFrictionMuRaw) && footFrictionMuRaw > 0;
        let slidingFields = {};
        let slidingOk = true;
        if (hasSlidingCheck) {
          const explicitSlideF = Number(stabSpec.slidingForceN ?? stabSpec.operatingForceN);
          const crankTq = Number(stabSpec.crankTorqueNm);
          const crankR = Number(stabSpec.crankRadiusMm);
          const derivedSlideF = (Number.isFinite(crankTq) && crankTq > 0 && Number.isFinite(crankR) && crankR > 0)
            ? crankTq / (crankR / 1000)
            : tippingForceN;
          const slidingForceN = Math.max(0, Number.isFinite(explicitSlideF) && explicitSlideF >= 0 ? explicitSlideF : derivedSlideF);
          const maxStaticFrictionN = footFrictionMuRaw * totalMassKg * 9.81;
          const minSlidingSF = slidingForceN > 1e-9 ? maxStaticFrictionN / slidingForceN : 999;
          const minSlidingSFTarget = Number.isFinite(Number(stabSpec.minSlidingSF)) ? Number(stabSpec.minSlidingSF) : 1.5;
          slidingOk = minSlidingSF >= minSlidingSFTarget;
          slidingFields = {
            footFrictionMu: Number(footFrictionMuRaw.toFixed(3)),
            slidingForceN: Number(slidingForceN.toFixed(2)),
            maxStaticFrictionN: Number(maxStaticFrictionN.toFixed(2)),
            minSlidingSF: Number(minSlidingSF.toFixed(2)),
            minSlidingSFTarget,
            slidingOk,
          };
          if (!slidingOk) {
            addDiag('BALANCE_LOW_SLIDING_SF', {
              severity: 'blocker',
              actual: Number(minSlidingSF.toFixed(2)),
              expected: `>= ${minSlidingSFTarget}`,
              message: `Base sliding SF ${minSlidingSF.toFixed(2)} below target ${minSlidingSFTarget} (friction=${maxStaticFrictionN.toFixed(2)} N vs force=${slidingForceN.toFixed(2)} N, mu=${footFrictionMuRaw}).`,
              fix: 'Add base ballast weight, increase foot friction (e.g. adhesive rubber bumpers), or reduce horizontal operating/crank force.',
            });
          }
        }

        const stabOk = tippingOk && slidingOk;
        stability = {
          ok: stabOk,
          totalMassKg: Number(totalMassKg.toFixed(3)),
          cgMm: [r1(cgMmRaw[0]), r1(cgMmRaw[1]), r1(cgMmRaw[2])],
          supportPolygonXZ: hull.map(([hx, hz]) => [r1(hx), r1(hz)]),
          minTippingSF: Number(minTippingSF.toFixed(2)),
          governingDirection,
          minTippingSFTarget,
          tippingForceN,
          cgInsideSupport,
          hasHorizontalDemand,
          ...(!hasHorizontalDemand && cgInsideSupport ? { note: 'No horizontal tipping force supplied (tippingForceN = 0); tipping SF 999 is a no-demand sentinel.' } : {}),
          heightYMm: r1(heightYMm),
          cases,
          ...slidingFields,
        };
        if (!tippingOk) {
          addDiag('BALANCE_LOW_TIPPING_SF', {
            severity: 'blocker',
            actual: Number(minTippingSF.toFixed(2)),
            expected: `>= ${minTippingSFTarget}`,
            message: `Stability tipping SF ${minTippingSF.toFixed(2)} below target ${minTippingSFTarget} (dir=[${governingDirection.join(', ')}]).`,
            fix: 'Widen the floor footprint, lower the center of gravity, add ballast, or reduce lateral tipping force height.',
            meta: { governingDirection },
          });
        }
      }

      // Optional mechanism friction-hold / backdrive check
      let mechanismHold = null;
      if (holdSpec) {
        const loadMassKg = Math.max(0, Number(holdSpec.loadMassKg ?? 0) || 0);
        const pitchRadiusMm = Math.max(1e-6, Number(holdSpec.pitchRadiusMm ?? 1) || 1);
        const backdriveTorqueNm = loadMassKg * 9.81 * (pitchRadiusMm / 1000);
        const explicitHoldTq = Number(holdSpec.frictionTorqueNm);
        const springF = Number(holdSpec.springForceN ?? 0) || 0;
        const fricMu = Number(holdSpec.frictionMu ?? 0) || 0;
        const fricR = Number(holdSpec.frictionRadiusMm ?? 0) || 0;
        const holdTorqueNm = (Number.isFinite(explicitHoldTq) && holdSpec.frictionTorqueNm !== undefined)
          ? Math.max(0, explicitHoldTq)
          : Math.max(0, springF * fricMu * (fricR / 1000));
        const slickFactor = (Number.isFinite(Number(holdSpec.slickFactor)) && Number(holdSpec.slickFactor) > 0)
          ? Number(holdSpec.slickFactor)
          : 0.7;
        const minHoldSF = Number.isFinite(Number(holdSpec.minHoldSF)) ? Number(holdSpec.minHoldSF) : 1.3;
        const holdSF = backdriveTorqueNm > 1e-9 ? holdTorqueNm / backdriveTorqueNm : 999;
        const holdSfSlick = holdSF * slickFactor;
        const holdOk = holdSF >= minHoldSF;
        const holdBlocker = holdSF < 1.0 || Boolean(holdSpec.strict && !holdOk);
        mechanismHold = {
          ok: holdOk,
          strictFail: holdBlocker,
          loadMassKg: Number(loadMassKg.toFixed(4)),
          pitchRadiusMm: Number(pitchRadiusMm.toFixed(3)),
          backdriveTorqueNm: Number(backdriveTorqueNm.toFixed(5)),
          holdTorqueNm: Number(holdTorqueNm.toFixed(5)),
          slickFactor,
          holdSF: Number(holdSF.toFixed(2)),
          holdSfSlick: Number(holdSfSlick.toFixed(2)),
          minHoldSF,
        };
        if (!holdOk || holdBlocker) {
          addDiag('POSE_LOW_HOLD_MARGIN', {
            severity: holdBlocker ? 'blocker' : 'warning',
            actual: Number(holdSF.toFixed(2)),
            expected: `>= ${minHoldSF}`,
            message: `Mechanism hold SF ${holdSF.toFixed(2)}× (${holdSfSlick.toFixed(2)}× if slick @ ${slickFactor}×) below target ${minHoldSF}× (hold=${holdTorqueNm.toFixed(4)} N·m vs backdrive=${backdriveTorqueNm.toFixed(4)} N·m).`,
          });
        }
      }

      // Automatic gear undercut, gear-rack pinch hazard, and spring coil-bind checks
      let hasGearPart = false;
      let hasRackPart = false;
      let springCoilBindFailed = false;
      for (const e of activeEntries) {
        const gm = e.solid.meta?.gearMeta || e.solid.gearMeta;
        if (gm && gm.kind === 'spur_gear') {
          hasGearPart = true;
          if (gm.undercutRisk) {
            addDiag('DFM_GEAR_UNDERCUT', {
              target: e.solid.name,
              severity: 'warning',
              actual: gm.teeth,
              expected: `>= ${gm.minTeethNoUndercut} teeth`,
              message: `Spur gear "${e.solid.name}" has ${gm.teeth} teeth (< ${gm.minTeethNoUndercut} undercut limit at ${gm.pressureAngleDeg}° pressure angle). Roots may be undercut.`,
            });
          }
        }
        const rm = e.solid.meta?.rackMeta || e.solid.rackMeta;
        if (rm && rm.kind === 'gear_rack') hasRackPart = true;
        const sm = e.solid.meta?.springMeta || e.solid.springMeta;
        if (sm && sm.coilBind) {
          springCoilBindFailed = true;
          addDiag('DFM_SPRING_COIL_BIND', {
            target: e.solid.name,
            severity: 'blocker',
            actual: sm.compressedLenMm,
            expected: `> ${sm.solidHeightMm} mm (solid height)`,
            message: `Spring "${e.solid.name}" binds at compressed length ${sm.compressedLenMm} mm (solid height ${sm.solidHeightMm} mm).`,
          });
        }
      }
      if (hasGearPart && hasRackPart && thresholds.pinchGuarded !== true) {
        addDiag('DFM_PINCH_HAZARD', {
          severity: 'info',
          message: 'Exposed rack-and-pinion gear mesh detected (pinch hazard). Keep fingers clear during operation or add a guard shroud.',
        });
      }

      const draft = (domain === 'cast_cement' || thresholds.checkDraft) ? {
        mode: 'mold_draft',
        draftPartCount,
        minDraftReqDeg: minDraftDeg,
        minFoundDeg: Number(minDraftFoundDeg.toFixed(1)),
        undercutTris,
        shallowDraftTris,
      } : null;
      const dfm = (domain === '3d_print' || thresholds.checkOverhang)
        ? {
            mode: 'overhang',
            ...(draft ? { draft } : {}),
            maxAllowedDeg: maxOverhangDeg,
            severeThresholdDeg: maxOverhangDeg + 10,
            flaggedTris: flaggedOverhangTris,
            severeTris: severeOverhangTris,
            worstAngleDeg: Number(worstOverhangDeg.toFixed(1)),
            ...(overhangByPart.length > 0 ? { byPart: overhangByPart } : {}),
            ...(printOrientedSummary ? { printOrientedSummary } : {}),
          }
        : draft;

      const useExBounds = exEnvCount > 0 && Number.isFinite(exMinX);
      const useNkBounds = !useExBounds && nkEnvCount > 0 && Number.isFinite(nkMinX);
      const msx = useExBounds ? (exMaxX - exMinX) : (useNkBounds ? (nkMaxX - nkMinX) : sx);
      const msy = useExBounds ? (exMaxY - exMinY) : (useNkBounds ? (nkMaxY - nkMinY) : sy);
      const msz = useExBounds ? (exMaxZ - exMinZ) : (useNkBounds ? (nkMaxZ - nkMinZ) : sz);
      const envelopeMm = activeEntries.length === 0 ? [0, 0, 0] : [msx, msy, msz];
      const metrics = {
        dimensionsMm: activeEntries.length === 0 ? '0 × 0 × 0' : `${fmtDim(msx)} × ${fmtDim(msy)} × ${fmtDim(msz)}`,
        partCount: activeEntries.length,
        totalTris,
        volumeCm3: Number(((exEnvCount > 0 ? exportableVolMm3 : (nkEnvCount > 0 ? nonKeepoutVolMm3 : 0)) / 1000).toFixed(2)),
        watertight: allManifold,
        openEdges,
        nonManifoldEdges,
      };
      if (domain === '3d_print' && (hasNonPrintable ? printableVolMm3 > 0 : exportableVolMm3 > 0)) {
        metrics.estimatedMassG = Number((hasNonPrintable ? printableMassG : exportableMassG).toFixed(1));
      }
      if (fea?.ok) {
        metrics.maxVmStressMpa = Number(fea.summary.maxVmStress.toFixed(2));
        metrics.safetyFactor = Number(fea.summary.minSafetyFactor.toFixed(2));
        metrics.maxDeflectionMm = Number(fea.summary.maxDisp.toFixed(2));
        if (Number.isFinite(fea.summary.minBucklingSF)) {
          metrics.minBucklingSF = Number(fea.summary.minBucklingSF.toFixed(2));
        }
      }
      if (feaJoints && Number.isFinite(feaJoints.summary.minJointSF)) {
        metrics.minJointSF = Number(formatCompared(feaJoints.summary.minJointSF, minJointSF));
      }
      if (balance) {
        metrics.tongueWeightPct = Number(balance.tongueWeightPct.toFixed(1));
        metrics.hitchLoadKg = Number(balance.hitchLoadKg.toFixed(1));
        metrics.axleLoadKg = Number(balance.axleLoadKg.toFixed(1));
      }
      if (stability) {
        metrics.minTippingSF = stability.minTippingSF;
        if (Number.isFinite(stability.minSlidingSF)) {
          metrics.minSlidingSF = stability.minSlidingSF;
        }
      }
      if (mechanismHold) {
        metrics.holdSF = mechanismHold.holdSF;
        metrics.holdSfSlick = mechanismHold.holdSfSlick;
      }
      if (cutList) {
        metrics.sticksNeeded = cutList.sticksUsed;
        metrics.cutWastePct = Number(cutList.wastePct.toFixed(2));
      }
      if (sheetNest) {
        metrics.sheetsNeeded = sheetNest.sheetsUsed;
        metrics.sheetWastePct = Number(sheetNest.wastePct.toFixed(2));
      }
      if (poseCount > 0) {
        metrics.poseCount = poseCount;
        metrics.poseInterferences = poseInterferences;
        metrics.sweepInterferences = totalSweepInterferences;
      }
      if (anyStrokeViolation) {
        metrics.strokeViolationCount = totalStrokeViolations;
      }

      const portsJson = {};
      for (const [pName, pRec] of assemblyPorts.entries()) {
        portsJson[pName] = pRec.port.toJSON();
      }
      const componentsSummary = mountedComponents.slice();
      const hwEntries = hardwareEntries.slice();
      if (hwEntries.length === 0 && Array.isArray(bomItems)) {
        for (const b of bomItems) {
          if (b && b.sourcing) hwEntries.push(b);
        }
      }
      const hardwareBom = computeHardwareBomRollup(hwEntries);

      const ok = allManifold
        && detachedParts.length === 0
        && !anyStaticLink
        && !feaTopologyFailed
        && !springCoilBindFailed
        && (!thresholds.strictInterference || (interferences.length === 0 && poseInterferences === 0 && !anyStrokeViolation))
        && (!fea || (fea.ok && !feaZeroLoadError && fea.summary.minSafetyFactor >= minSF && (!Number.isFinite(fea.summary.minBucklingSF) || fea.summary.minBucklingSF >= minBucklingSF)))
        && (!feaJoints || (feaJoints.ok !== false && feaJoints.summary.minJointSF >= minJointSF))
        && (!balance || balance.inSafeBand)
        && (!stability || stability.ok)
        && (!mechanismHold || !mechanismHold.strictFail);

      // Track user-selected exceptions independently of built-in mating pairs.
      const exemptions = {};
      for (const key of ['allowOverlap', 'allowFloating']) {
        const names = activeEntries.filter((e) => e[key] && e.role !== 'keepout').map((e) => e.solid.name).sort();
        if (names.length) exemptions[key] = names;
      }
      if (explicitExemptions.size) exemptions.exemptPairs = [...explicitExemptions].sort().map((k) => k.split('\0'));
      if (thresholds.allowFloatingParts) exemptions.allowFloatingParts = true;
      if (floatingTolMm !== 1.5) exemptions.floatingTolMm = floatingTolMm;
      if (interferenceTolMm !== 0.15) exemptions.interferenceTolMm = interferenceTolMm;
      const report = {
        ok,
        ...(Object.keys(exemptions).length ? { exemptions } : {}),
        domain,
        title,
        defaultMode: fea?.ok ? 'fea' : (domain === 'cast_cement' ? 'mold_draft' : 'pbr'),
        parts: partsWithDfm,
        exportParts,
        printParts,
        partReports,
        partsSummary,
        detachedParts,
        interferences,
        interferenceChecked,
        interferenceTolMm,
        measureBaseInterferences: (tolMm) => measureBaseInterferences(tolMm === undefined ? interferenceTolMm : tolMm, false),
        measurePoseInterferences(name, tolMm = interferenceTolMm) {
          const check = poseChecks.get(name);
          if (!check) throw new Error(`Unknown pose "${name}".`);
          return check(tolMm);
        },
        ...(poseCount > 0 ? { poses, poseSummary } : {}),
        ...(componentStrokeViolations.length > 0 ? { strokeViolations: componentStrokeViolations.slice() } : {}),
        ports: portsJson,
        components: componentsSummary,
        ...(standaloneComponentMeta ? { component: _asClonePlain(standaloneComponentMeta) } : {}),
        hardwareBom,
        envelopeMm,
        metrics,
        dfm,
        fea,
        feaHotspots,
        feaBuckling,
        feaJoints,
        feaEnvelopes,
        feaWarnings,
        feaConfig,
        balance,
        ...(stability ? { stability } : {}),
        ...(mechanismHold ? { mechanismHold } : {}),
        ...(consumablesSpec ? { consumables: consumablesSpec } : {}),
        ...(toolsSpec ? { tools: toolsSpec } : {}),
        ...(inputsSpec ? { inputs: inputsSpec } : {}),
        cutList,
        sheetNest,
        bom: bomItems,
        diagnostics,
        warnings,
        hints,
        camera,
        toJSON() {
          return {
            ok: report.ok,
            domain: report.domain,
            title: report.title,
            envelopeMm: report.envelopeMm,
            metrics: report.metrics,
            partsSummary: report.partsSummary,
            detachedParts: report.detachedParts,
            interferences: report.interferences,
            ...(report.exemptions ? { exemptions: report.exemptions } : {}),
            interferenceChecked: report.interferenceChecked,
            interferenceTolMm: report.interferenceTolMm,
            ...(report.poseSummary ? { poseSummary: report.poseSummary } : {}),
            ...(report.strokeViolations ? { strokeViolations: report.strokeViolations } : {}),
            ports: report.ports,
            components: report.components,
            ...(report.componentChanges ? { componentChanges: report.componentChanges } : {}),
            ...(report.component ? { component: report.component } : {}),
            hardwareBom: report.hardwareBom,
            dfm: report.dfm,
            feaOk: fea ? fea.ok : null,
            feaDiagnostic: fea && !fea.ok ? fea.diagnostic : null,
            feaSummary: fea?.ok ? fea.summary : null,
            feaHotspots: report.feaHotspots,
            feaBuckling: report.feaBuckling ? { summary: report.feaBuckling.summary, hotspots: report.feaBuckling.hotspots } : null,
            feaJoints: report.feaJoints,
            feaEnvelopes: report.feaEnvelopes ? { summary: report.feaEnvelopes.summary, governingStressCombo: report.feaEnvelopes.governingStressCombo, governingDispCombo: report.feaEnvelopes.governingDispCombo, governingBucklingCombo: report.feaEnvelopes.governingBucklingCombo, combos: report.feaEnvelopes.combos } : null,
            feaWarnings: report.feaWarnings,
            feaConfig: report.feaConfig,
            balance: report.balance,
            ...(report.stability ? { stability: report.stability } : {}),
            ...(report.mechanismHold ? { mechanismHold: report.mechanismHold } : {}),
            cutListSummary: report.cutList
              ? {
                  stockLen: report.cutList.stockLen,
                  kerf: report.cutList.kerf,
                  ...(Number(report.cutList.endTrim) > 0 ? { endTrim: report.cutList.endTrim } : {}),
                  sticksUsed: report.cutList.sticksUsed,
                  wastePct: Number(report.cutList.wastePct.toFixed(2)),
                }
              : null,
            cutListSticks: report.cutList
              ? report.cutList.sticks.map((st) => ({
                  stick: st.stick,
                  ...(st.section ? { section: st.section } : {}),
                  stockLen: st.stockLen,
                  rem: Number(st.rem.toFixed(1)),
                  cuts: st.cuts.map((c) => ({ label: c.label, length: c.length, miterStart: c.miterStart || 0, miterEnd: c.miterEnd || 0 })),
                }))
              : null,
            ...(report.cutListsBySection ? {
              cutListsBySection: Object.fromEntries(
                Object.entries(report.cutListsBySection).map(([sec, cl]) => [
                  sec,
                  {
                    sticksUsed: cl.sticksUsed,
                    wastePct: Number(cl.wastePct.toFixed(2)),
                    stockLen: cl.stockLen,
                    kerf: cl.kerf,
                  },
                ]),
              ),
            } : {}),
            sheetNestSummary: report.sheetNest
              ? { sheetW: report.sheetNest.sheetW, sheetH: report.sheetNest.sheetH, kerf: report.sheetNest.kerf, margin: report.sheetNest.margin, sheetsUsed: report.sheetNest.sheetsUsed, wastePct: Number(report.sheetNest.wastePct.toFixed(2)), ...(report.sheetNest.packingMode ? { packingMode: report.sheetNest.packingMode } : {}) }
              : null,
            sheetNestSheets: report.sheetNest
              ? report.sheetNest.sheets.map((sh) => ({
                  sheet: sh.sheet,
                  wastePct: Number(sh.wastePct.toFixed(2)),
                  placements: sh.placements.map((p) => ({ label: p.label, x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)), width: p.width, height: p.height, rotated: p.rotated, ...(p.rotDeg ? { rotDeg: p.rotDeg } : {}) })),
                }))
              : null,
            bom: report.bom,
            diagnostics: report.diagnostics.map((d) => ({ ...d })),
            warnings: [...report.warnings],
            hints: [...report.hints],
          };
        },
        toSTL(stlOpts = {}) {
          const optsObj = stlOpts && typeof stlOpts === 'object' ? stlOpts : {};
          const partsToExport = (hasNonPrintable && !optsObj.includeNonPrintable)
            ? printParts
            : exportParts;
          if (!partsToExport.length) return new Uint8Array(0);
          const merged = partsToExport.length === 1 ? partsToExport[0] : forge.Solid.merge(partsToExport);
          const zUp = optsObj.zUp !== undefined ? Boolean(optsObj.zUp) : (domain === '3d_print');
          return merged.toBinarySTL({ ...optsObj, zUp });
        },
        to3MF(mfOpts) {
          const defaultBed = {};
          if (Number.isFinite(report.metrics?.bedW) && report.metrics.bedW > 0) defaultBed.bedW = report.metrics.bedW;
          if (Number.isFinite(report.metrics?.bedD) && report.metrics.bedD > 0) defaultBed.bedD = report.metrics.bedD;
          const hasDefaultBed = Object.keys(defaultBed).length > 0;
          const arg = typeof mfOpts === 'string'
            ? (hasDefaultBed ? { title: mfOpts, ...defaultBed } : mfOpts)
            : (mfOpts && typeof mfOpts === 'object'
              ? { title, ...defaultBed, ...mfOpts }
              : (hasDefaultBed ? { title, ...defaultBed } : title));
          const includeNonPrintable = Boolean(mfOpts && typeof mfOpts === 'object' && mfOpts.includeNonPrintable);
          const partsToExport = (hasNonPrintable && !includeNonPrintable)
            ? printParts
            : (report.printParts?.length ? report.printParts : exportParts);
          return export3MF(partsToExport, arg, forge.render);
        },
        toGLB(glbOpts = {}) {
          const optsObj = glbOpts && typeof glbOpts === 'object' ? glbOpts : {};
          return exportGLB(report, { title, ...optsObj });
        },
        toSceneManifest(manifestOpts = {}) {
          const optsObj = manifestOpts && typeof manifestOpts === 'object' ? manifestOpts : {};
          return buildSceneManifest(report, { title, ...optsObj });
        },
        toBlueprintSVG(svgOpts = {}) {
          return renderBlueprintSVG(report, svgOpts, forge.render);
        },
        toBlueprintPNG(pngOpts = {}) {
          return renderBlueprintPNG(report, pngOpts, forge.render);
        },
        toPoseComparePNG(pcOpts = {}) {
          return forge.renderPoseComparePNG(report, pcOpts);
        },
        toSheetNestSVG(snOpts = {}) {
          if (!sheetNest) return '';
          return typeof sheetNest.toSVG === 'function' ? sheetNest.toSVG(snOpts) : renderSheetNestSVG(sheetNest, snOpts);
        },
        toCutListSVG(clOpts = {}) {
          let cl = (report.cutList && Array.isArray(report.cutList.sticks) && report.cutList.sticks.length > 0)
            ? report.cutList
            : null;
          if (!cl && report.cutListsBySection && typeof report.cutListsBySection === 'object') {
            const bySecEntries = Object.entries(report.cutListsBySection)
              .filter(([, scl]) => scl && Array.isArray(scl.sticks) && scl.sticks.length > 0);
            if (bySecEntries.length > 0) {
              const sticks = [];
              let totalStockLen = 0;
              let totalUsedLen = 0;
              let maxEndTrim = 0;
              let kerfVal = Number.isFinite(Number(report.cutList?.kerf)) ? Number(report.cutList.kerf) : null;
              let firstStockLen = null;
              for (const [sec, scl] of bySecEntries) {
                if (kerfVal === null && Number.isFinite(Number(scl.kerf))) kerfVal = Number(scl.kerf);
                if (firstStockLen === null && Number.isFinite(Number(scl.stockLen))) firstStockLen = Number(scl.stockLen);
                if (Number.isFinite(Number(scl.endTrim))) maxEndTrim = Math.max(maxEndTrim, Number(scl.endTrim));
                const secStockLen = Number(scl.stockLen) || 0;
                totalStockLen += Number.isFinite(Number(scl.totalStockLen))
                  ? Number(scl.totalStockLen)
                  : scl.sticks.length * secStockLen;
                totalUsedLen += Number.isFinite(Number(scl.totalUsedLen))
                  ? Number(scl.totalUsedLen)
                  : scl.sticks.reduce((a, st) => a + (st.cuts || []).reduce((ca, c) => ca + (Number(c.length) || 0), 0), 0);
                for (const st of scl.sticks) {
                  sticks.push({
                    ...st,
                    stick: sticks.length + 1,
                    section: st.section ? String(st.section) : sec,
                  });
                }
              }
              cl = {
                sticks,
                sticksUsed: sticks.length,
                totalStockLen,
                totalUsedLen,
                wastePct: totalStockLen > 0 ? Math.max(0, ((totalStockLen - totalUsedLen) / totalStockLen) * 100) : 0,
                kerf: kerfVal ?? 3.2,
                stockLen: firstStockLen ?? (sticks[0]?.stockLen || 0),
                ...(maxEndTrim > 0 ? { endTrim: maxEndTrim } : {}),
              };
            }
          }
          if (!cl) return '';
          return renderCutListSVG(cl === report.cutList ? report : { ...report, cutList: cl }, clOpts);
        },
        toDXF(dxfOpts = {}) {
          if (!sheetNest) return '';
          return typeof sheetNest.toDXF === 'function' ? sheetNest.toDXF(dxfOpts) : exportDXF(sheetNest, dxfOpts, forge.poly);
        },
        toCutSVG(cutOpts = {}) {
          if (!sheetNest) return '';
          return typeof sheetNest.toCutSVG === 'function' ? sheetNest.toCutSVG(cutOpts) : exportCutSVG(sheetNest, cutOpts, forge.poly);
        },
        toPrintBed(pbOpts = {}) {
          const optsObj = pbOpts && typeof pbOpts === 'object' ? pbOpts : {};
          const partsToPack = (hasNonPrintable && !optsObj.includeNonPrintable)
            ? printParts
            : (report.printParts?.length ? report.printParts : exportParts);
          return packForPrintBed(forge, partsToPack, optsObj);
        },
        toShopMarkdown(mdOpts = {}) {
          return renderShopMarkdown(report, report.spec || null, mdOpts);
        },
        toBuildPacketHtml(htmlOpts = {}) {
          if (!report.buildPlan) {
            report.buildPlan = normalizeAssemblyBuildPlan(report, {
              title,
              consumables: consumablesSpec || [],
              tools: toolsSpec || [],
              inputs: inputsSpec || [],
              steps: [{ title: 'Assemble parts', phase: 'final_assembly', summary: `Assemble all ${activeEntries.length} parts.`, activeSolids: activeEntries.filter((e) => e.role !== 'keepout').map((e) => e.solid.name) }],
            }, { shoppingList: report.shoppingList });
          }
          return renderPrintableShopPacketHtml(report, htmlOpts);
        },
        slice(sliceOpts = {}) {
          const optsObj = sliceOpts && typeof sliceOpts === 'object' ? sliceOpts : {};
          const partsToSlice = (hasNonPrintable && !optsObj.includeNonPrintable)
            ? printParts
            : (report.printParts?.length ? report.printParts : exportParts);
          const sr = forge.slice(partsToSlice, { title, ...optsObj });
          report.sliceSummary = sr;
          report._sliceOptsKey = JSON.stringify(sliceOpts);
          report.shoppingList = computeShoppingList(report, {
            consumables: consumablesSpec || buildPlanSpec?.consumables || buildPlanSpec?.buy,
            tools: toolsSpec ?? buildPlanSpec?.tools,
            sliceSummary: sr,
          });
          if (report.buildPlan) {
            report.buildPlan.unifiedShopping = report.shoppingList;
          }
          if (sr && sr.ok === false && sr.thinWallLayerCount > 0 && !report.diagnostics.some((d) => d.code === 'SLICE_THIN_WALLS')) {
            pushDiagnostic(report.diagnostics, createDiagnostic('SLICE_THIN_WALLS', {
              severity: 'blocker',
              actual: sr.minWallThicknessMm ?? sr.thinWallLayerCount,
              expected: `>= ${sr.nozzleWidthMm} mm wall`,
              message: `Thin walls detected (< ${sr.nozzleWidthMm} mm nozzle) across ${sr.thinWallLayerCount} sliced layer(s)${sr.minWallThicknessMm !== null ? ` (min ${sr.minWallThicknessMm} mm)` : ''}.`,
              fix: `Thicken walls to >= ${(sr.nozzleWidthMm * 2).toFixed(2)} mm (2 perimeters) or reduce nozzleWidthMm.`,
            }), report.warnings, report.hints);
          }
          return sr;
        },
        toLayerSVG(layerOpts = {}) {
          const sr = report.slice(layerOpts);
          return sr.toLayerSVG({ title, ...layerOpts });
        },
        toLayerPNG(layerOpts = {}) {
          const sr = report.slice(layerOpts);
          return sr.toLayerPNG({ title, ...layerOpts });
        },
      };
      report.shoppingList = computeShoppingList(report, {
        consumables: consumablesSpec || buildPlanSpec?.consumables || buildPlanSpec?.buy,
        tools: toolsSpec ?? buildPlanSpec?.tools,
      });
      if (buildPlanSpec) {
        report.buildPlan = normalizeAssemblyBuildPlan(report, {
          ...buildPlanSpec,
          consumables: buildPlanSpec.consumables || buildPlanSpec.buy || consumablesSpec,
          tools: buildPlanSpec.tools ?? toolsSpec,
          inputs: buildPlanSpec.inputs || inputsSpec,
        }, { shoppingList: report.shoppingList, params: report.params });
      }
      return report;
    },
  };
  return api;
}

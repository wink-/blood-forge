// Zero-dependency canonical glTF 2.0 binary (.glb) and Contract 2 scene manifest exporter.
// Produces right-handed +Y-up SI-meter (mm * 0.001) GLB 2.0 files compatible with
// Bloodshot's `Geometry3D.glb_scene` and Blender/Baku core glTF import with zero add-ons.
// All private helpers and constants use the `_gb` prefix for bundler concatenation safety.
import { reportReadyToShip } from './diagnostics.mjs';
import { formatLength } from './units.mjs';
import { VERSION } from './version.mjs';

const _gbMmToM = 0.001;
const _gbGlbMagic = 0x46546C67; // "glTF"
const _gbChunkJson = 0x4E4F534A; // "JSON"
const _gbChunkBin = 0x004E4942; // "BIN\0"
const _gbSha256K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function _gbSha256Hex(input) {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  const len = data.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const padLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(padLen);
  buf.set(data);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, bitLenHi, false);
  dv.setUint32(padLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + _gbSha256K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

function _gbClamp01(n) {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function _gbRound(n, digits = 6) {
  if (!Number.isFinite(n)) return 0;
  const f = Math.pow(10, digits);
  const v = Math.round(n * f) / f;
  return Object.is(v, -0) ? 0 : v;
}

function _gbParseColorSrgb(col) {
  if (typeof col === 'string') {
    const hex = col.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
        1.0,
      ];
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
        parseInt(hex.slice(6, 8), 16) / 255,
      ];
    }
  }
  if (Array.isArray(col) || col instanceof Float32Array || col instanceof Float64Array) {
    const r = Number(col[0] ?? 0.68);
    const g = Number(col[1] ?? 0.72);
    const b = Number(col[2] ?? 0.78);
    const a = col.length >= 4 ? Number(col[3]) : 1.0;
    const scale = (r <= 1.0 && g <= 1.0 && b <= 1.0 && a <= 1.0) ? 1.0 : (1.0 / 255.0);
    return [_gbClamp01(r * scale), _gbClamp01(g * scale), _gbClamp01(b * scale), _gbClamp01(a * scale)];
  }
  return [0.68, 0.72, 0.78, 1.0];
}

function _gbSrgbToLinear(c) {
  const x = _gbClamp01(c);
  if (x <= 0.04045) return _gbClamp01(x / 12.92);
  return _gbClamp01(Math.pow((x + 0.055) / 1.055, 2.4));
}

function _gbSlugify(text, fallback = 'default_material') {
  const s = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s || fallback;
}

function _gbSanitizeNodeId(rawName, fallback) {
  const s = String(rawName ?? '')
    .trim()
    .replace(/[\s\x00-\x1f\x7f]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s || fallback;
}

function _gbInferMetalness(solid) {
  if (solid?.metalness !== undefined && solid?.metalness !== null && Number.isFinite(Number(solid.metalness))) {
    return _gbClamp01(Number(solid.metalness));
  }
  const mat = String(solid?.material || '').toLowerCase();
  if (/steel|iron|alum|brass|copper|bronze|chrome|titanium|stainless|metal|bolt|screw|nut|pin|weld|axle|hub/.test(mat)) {
    return 0.85;
  }
  return 0.0;
}

function _gbInferRoughness(solid) {
  if (solid?.roughness !== undefined && solid?.roughness !== null && Number.isFinite(Number(solid.roughness))) {
    return _gbClamp01(Number(solid.roughness));
  }
  return 0.65;
}

function _gbIsSolid(x) {
  return Boolean(x && x.verts && x.tris);
}

function _gbCollectParts(input, opts = {}) {
  if (!input) return [];
  const rawList = [];
  const isReport = !Array.isArray(input) && typeof input === 'object' && !_gbIsSolid(input);

  if (isReport) {
    if (opts.pose) {
      const posed = input.poses?.[opts.pose];
      if (!posed) {
        const avail = input.poses && typeof input.poses === 'object' ? Object.keys(input.poses) : [];
        throw new Error(`Unknown pose "${opts.pose}". Available: ${avail.length ? avail.join(', ') : '(none)'}`);
      }
      const pList = Array.isArray(posed) ? posed : (Array.isArray(posed.parts) ? posed.parts : []);
      for (const item of pList) {
        const solid = _gbIsSolid(item) ? item : (_gbIsSolid(item?.solid) ? item.solid : null);
        if (!solid) continue;
        const role = String(item?.role || solid.role || 'part').trim().toLowerCase();
        if (role === 'keepout') continue;
        rawList.push({ solid, name: item?.name || solid.name, role });
      }
    } else {
      const usePrint = opts.usePrintParts !== false && Array.isArray(input.printParts) && input.printParts.length > 0;
      const primary = usePrint
        ? input.printParts
        : (Array.isArray(input.exportParts) ? input.exportParts : (Array.isArray(input.parts) ? input.parts : []));
      const exportRefSet = new Set();
      if (Array.isArray(input.exportParts)) {
        for (const ep of input.exportParts) {
          const s = _gbIsSolid(ep) ? ep : ep?.solid;
          if (s) exportRefSet.add(s);
        }
      }
      const includedRefSet = new Set();
      for (const item of primary) {
        const solid = _gbIsSolid(item) ? item : (_gbIsSolid(item?.solid) ? item.solid : null);
        if (!solid) continue;
        const role = String(item?.role || solid.role || 'part').trim().toLowerCase();
        if (role === 'keepout') continue;
        rawList.push({ solid, name: item?.name || solid.name, role });
        includedRefSet.add(solid);
      }
      if (opts.includeProxies === true && Array.isArray(input.parts)) {
        for (const item of input.parts) {
          const solid = _gbIsSolid(item) ? item : (_gbIsSolid(item?.solid) ? item.solid : null);
          if (!solid) continue;
          const role = String(item?.role || solid.role || 'part').trim().toLowerCase();
          if (role === 'keepout') continue;
          if (includedRefSet.has(solid) || exportRefSet.has(solid)) continue;
          rawList.push({ solid, name: item?.name || solid.name, role: 'proxy' });
          includedRefSet.add(solid);
        }
      }
    }
  } else {
    const arr = Array.isArray(input) ? input : [input];
    for (const item of arr) {
      const solid = _gbIsSolid(item) ? item : (_gbIsSolid(item?.solid) ? item.solid : null);
      if (!solid) continue;
      const role = String(item?.role || solid.role || 'part').trim().toLowerCase();
      if (role === 'keepout') continue;
      rawList.push({ solid, name: item?.name || solid.name, role });
    }
  }

  return rawList.filter((entry) => entry.solid.verts.length >= 9 && entry.solid.tris.length >= 3);
}

function _gbExtractValidTriangles(solid) {
  const verts = solid.verts;
  const tris = solid.tris;
  const vCount = Math.floor(verts.length / 3);
  const tCount = Math.floor(tris.length / 3);
  const valid = [];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let t = 0; t < tCount; t++) {
    const a = tris[t * 3];
    const b = tris[t * 3 + 1];
    const c = tris[t * 3 + 2];
    if (a >= vCount || b >= vCount || c >= vCount) continue;
    const ax = verts[a * 3];
    const ay = verts[a * 3 + 1];
    const az = verts[a * 3 + 2];
    const bx = verts[b * 3];
    const by = verts[b * 3 + 1];
    const bz = verts[b * 3 + 2];
    const cx = verts[c * 3];
    const cy = verts[c * 3 + 1];
    const cz = verts[c * 3 + 2];
    if (
      !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)
      || !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)
      || !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)
    ) {
      continue;
    }
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!(len >= 1e-18) || !Number.isFinite(len)) continue;
    const fnx = nx / len;
    const fny = ny / len;
    const fnz = nz / len;
    const absX = Math.abs(fnx);
    const absY = Math.abs(fny);
    const absZ = Math.abs(fnz);
    const uvAxis = (absX >= absY && absX >= absZ) ? 0 : (absY >= absZ ? 1 : 2);
    valid.push({ a, b, c, fnx, fny, fnz, uvAxis, weight: len });

    if (ax < minX) minX = ax; if (ax > maxX) maxX = ax;
    if (ay < minY) minY = ay; if (ay > maxY) maxY = ay;
    if (az < minZ) minZ = az; if (az > maxZ) maxZ = az;
    if (bx < minX) minX = bx; if (bx > maxX) maxX = bx;
    if (by < minY) minY = by; if (by > maxY) maxY = by;
    if (bz < minZ) minZ = bz; if (bz > maxZ) maxZ = bz;
    if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
    if (cz < minZ) minZ = cz; if (cz > maxZ) maxZ = cz;
  }

  if (valid.length === 0) return null;
  return {
    triangles: valid,
    aabbMm: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
    centroidMm: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
  };
}

function _gbBuildPartGeometry(solid, triangles, pCenterMm, creaseAngleDeg = 35) {
  const verts = solid.verts;
  const vCount = Math.floor(verts.length / 3);
  const pCx = pCenterMm[0];
  const pCy = pCenterMm[1];
  const pCz = pCenterMm[2];
  const smooth = creaseAngleDeg > 0;
  const cosCrease = smooth ? Math.cos((Math.min(180, creaseAngleDeg) * Math.PI) / 180) : 2.0;

  const clustersByVert = new Array(vCount);
  const emitPos = [];
  const emitUv = [];
  const clusterNorms = [];
  const emitIndices = new Array(triangles.length * 3);

  const assignCorner = (origIdx, tri) => {
    let list = clustersByVert[origIdx];
    if (!list) {
      list = [];
      clustersByVert[origIdx] = list;
    }
    let chosen = null;
    if (smooth) {
      for (let i = 0; i < list.length; i++) {
        const cl = list[i];
        if (cl.uvAxis !== tri.uvAxis) continue;
        const dot = cl.repNx * tri.fnx + cl.repNy * tri.fny + cl.repNz * tri.fnz;
        if (dot >= cosCrease) {
          chosen = cl;
          break;
        }
      }
    }
    if (chosen) {
      chosen.sumNx += tri.fnx * tri.weight;
      chosen.sumNy += tri.fny * tri.weight;
      chosen.sumNz += tri.fnz * tri.weight;
      return chosen.emitIdx;
    }
    const emitIdx = emitPos.length / 3;
    const lx = (verts[origIdx * 3] - pCx) * _gbMmToM;
    const ly = (verts[origIdx * 3 + 1] - pCy) * _gbMmToM;
    const lz = (verts[origIdx * 3 + 2] - pCz) * _gbMmToM;
    emitPos.push(lx, ly, lz);
    if (tri.uvAxis === 0) emitUv.push(lz, ly);
    else if (tri.uvAxis === 1) emitUv.push(lx, lz);
    else emitUv.push(lx, ly);

    const cl = {
      uvAxis: tri.uvAxis,
      repNx: tri.fnx,
      repNy: tri.fny,
      repNz: tri.fnz,
      sumNx: tri.fnx * tri.weight,
      sumNy: tri.fny * tri.weight,
      sumNz: tri.fnz * tri.weight,
      emitIdx,
    };
    list.push(cl);
    clusterNorms.push(cl);
    return emitIdx;
  };

  for (let t = 0; t < triangles.length; t++) {
    const tri = triangles[t];
    emitIndices[t * 3] = assignCorner(tri.a, tri);
    emitIndices[t * 3 + 1] = assignCorner(tri.b, tri);
    emitIndices[t * 3 + 2] = assignCorner(tri.c, tri);
  }

  const emitCount = emitPos.length / 3;
  const positions = new Float32Array(emitPos.length);
  const normals = new Float32Array(emitPos.length);
  const uvs = new Float32Array(emitUv.length);

  let posMinX = Infinity;
  let posMinY = Infinity;
  let posMinZ = Infinity;
  let posMaxX = -Infinity;
  let posMaxY = -Infinity;
  let posMaxZ = -Infinity;

  for (let i = 0; i < emitCount; i++) {
    const px = Number.isFinite(emitPos[i * 3]) ? emitPos[i * 3] : 0;
    const py = Number.isFinite(emitPos[i * 3 + 1]) ? emitPos[i * 3 + 1] : 0;
    const pz = Number.isFinite(emitPos[i * 3 + 2]) ? emitPos[i * 3 + 2] : 0;
    positions[i * 3] = px;
    positions[i * 3 + 1] = py;
    positions[i * 3 + 2] = pz;
    const fx = positions[i * 3];
    const fy = positions[i * 3 + 1];
    const fz = positions[i * 3 + 2];
    if (fx < posMinX) posMinX = fx; if (fx > posMaxX) posMaxX = fx;
    if (fy < posMinY) posMinY = fy; if (fy > posMaxY) posMaxY = fy;
    if (fz < posMinZ) posMinZ = fz; if (fz > posMaxZ) posMaxZ = fz;

    const cl = clusterNorms[i];
    const nLen = Math.sqrt(cl.sumNx * cl.sumNx + cl.sumNy * cl.sumNy + cl.sumNz * cl.sumNz);
    if (nLen > 1e-12 && Number.isFinite(nLen)) {
      normals[i * 3] = cl.sumNx / nLen;
      normals[i * 3 + 1] = cl.sumNy / nLen;
      normals[i * 3 + 2] = cl.sumNz / nLen;
    } else {
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 1;
      normals[i * 3 + 2] = 0;
    }

    const u = Number.isFinite(emitUv[i * 2]) ? emitUv[i * 2] : 0;
    const v = Number.isFinite(emitUv[i * 2 + 1]) ? emitUv[i * 2 + 1] : 0;
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }

  const useU16 = emitCount <= 65535;
  const indices = useU16 ? new Uint16Array(emitIndices.length) : new Uint32Array(emitIndices.length);
  for (let i = 0; i < emitIndices.length; i++) {
    indices[i] = emitIndices[i];
  }

  return {
    positions,
    normals,
    uvs,
    indices,
    vertexCount: emitCount,
    indexCount: indices.length,
    indexComponentType: useU16 ? 5123 : 5125,
    posMin: [posMinX, posMinY, posMinZ],
    posMax: [posMaxX, posMaxY, posMaxZ],
  };
}

function _gbInferGroup(partId) {
  let g = String(partId || '').trim();
  g = g.replace(/_r\d+(?:_[fblrt])?$/i, '');
  g = g.replace(/_\d+$/, '');
  g = g.replace(/_(?:fl|fr|bl|br|f|b|l|r|t)$/i, '');
  return g || partId;
}

function _gbTokens(s) {
  return String(s || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length > 0 && !/^(r\d+|\d+|f|b|l|r|fl|fr|bl|br|part)$/.test(tok));
}

function _gbMatchCutRef(partId, group, aabbMm, report, unitOpts) {
  const lists = [];
  if (Array.isArray(report?.cutList?.sticks)) {
    for (const st of report.cutList.sticks) lists.push({ stick: st, section: st.section || '' });
  }
  if (report?.cutListsBySection && typeof report.cutListsBySection === 'object') {
    for (const [sec, cl] of Object.entries(report.cutListsBySection)) {
      if (Array.isArray(cl?.sticks)) {
        for (const st of cl.sticks) lists.push({ stick: st, section: st.section || sec });
      }
    }
  }
  if (lists.length === 0) return null;

  const sx = aabbMm.max[0] - aabbMm.min[0];
  const sy = aabbMm.max[1] - aabbMm.min[1];
  const sz = aabbMm.max[2] - aabbMm.min[2];
  const maxDim = Math.max(sx, sy, sz);
  const pIdNorm = String(partId || '').toLowerCase();
  const grpNorm = String(group || '').toLowerCase();
  const pTokens = new Set(_gbTokens(`${partId} ${group}`));

  let best = null;
  let bestScore = -1;
  for (const entry of lists) {
    const st = entry.stick;
    const cuts = Array.isArray(st?.cuts) ? st.cuts : [];
    for (const cut of cuts) {
      const cutLen = Number(cut?.length);
      if (!Number.isFinite(cutLen)) continue;
      const diff = Math.abs(cutLen - maxDim);
      if (diff > 5.0) continue;
      const cLabel = String(cut?.label || '');
      const cNorm = cLabel.toLowerCase();
      let score = diff <= 1.5 ? 2.0 : 0.5;
      if (cNorm && (cNorm === pIdNorm || cNorm === grpNorm)) score += 10.0;
      else if (cNorm && (pIdNorm.includes(cNorm) || grpNorm.includes(cNorm))) score += 5.0;
      else {
        const cTokens = _gbTokens(cLabel);
        let overlap = 0;
        for (const tok of cTokens) {
          if (pTokens.has(tok)) overlap++;
        }
        if (overlap > 0) score += overlap * 3.0;
      }
      if (score > bestScore && score >= 3.0) {
        bestScore = score;
        best = {
          section: entry.section || '',
          stick: st.stick ?? 1,
          label: cLabel,
          length_mm: _gbRound(cutLen, 2),
          miter_start_deg: Number(cut.miterStart || 0),
          miter_end_deg: Number(cut.miterEnd || 0),
          display: formatLength(cutLen, unitOpts),
        };
      }
    }
  }
  return best;
}

function _gbMatchBomRef(partId, group, matName, cutRef, report) {
  const bom = Array.isArray(report?.bom) ? report.bom : [];
  if (bom.length === 0) return null;
  const searchToks = new Set(_gbTokens(`${matName || ''} ${cutRef?.section || ''} ${group || ''} ${partId || ''}`));
  if (searchToks.size === 0) return null;

  let best = null;
  let bestOverlap = 0;
  for (const item of bom) {
    const refText = item?.id || item?.part || item?.item || item?.name || '';
    if (!refText) continue;
    const itemToks = _gbTokens(`${refText} ${item?.spec || ''} ${item?.material || ''}`);
    let overlap = 0;
    for (const tok of itemToks) {
      if (searchToks.has(tok)) overlap++;
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = String(item?.id || item?.part || item?.item || item?.name);
    }
  }
  return bestOverlap > 0 ? best : null;
}

function _gbMatchFeaPeakRatio(solid, partId, report) {
  const memberIds = [];
  if (typeof solid?.feaMember === 'string' && solid.feaMember) memberIds.push(solid.feaMember);
  if (Array.isArray(solid?.feaMembers)) {
    for (const m of solid.feaMembers) {
      if (typeof m === 'string' && m) memberIds.push(m);
    }
  }
  if (memberIds.length === 0) {
    if (typeof solid?.name === 'string' && solid.name) memberIds.push(solid.name);
    if (partId && partId !== solid?.name) memberIds.push(partId);
  }
  if (memberIds.length === 0) return null;

  const lookup = new Map();
  const addRecord = (name, val) => {
    const n = Number(val);
    if (!name || !Number.isFinite(n)) return;
    const prev = lookup.get(name);
    if (prev === undefined || n > prev) lookup.set(name, n);
  };
  if (Array.isArray(report?.feaHotspots)) {
    for (const hs of report.feaHotspots) {
      addRecord(hs?.name, hs?.peakUtilization ?? hs?.utilization ?? hs?.ratio);
    }
  }
  if (report?.fea?.members && typeof report.fea.members === 'object') {
    const list = Array.isArray(report.fea.members) ? report.fea.members : Object.values(report.fea.members);
    for (const m of list) {
      addRecord(m?.name, m?.peakUtilization ?? m?.utilization ?? m?.ratio ?? (Number(m?.safetyFactor) > 0 ? 1 / Number(m.safetyFactor) : undefined));
    }
  }

  let peak = -Infinity;
  for (const id of memberIds) {
    if (lookup.has(id)) peak = Math.max(peak, lookup.get(id));
  }
  return Number.isFinite(peak) ? _gbRound(peak, 4) : null;
}

function _gbBuildScene(input, opts = {}) {
  const isReport = Boolean(input && !Array.isArray(input) && typeof input === 'object' && !_gbIsSolid(input));
  const title = String(opts.title || (isReport ? input.title : '') || 'blood-forge model');
  const domain = String(opts.domain || (isReport ? input.domain : '') || 'generic');
  const centerFloor = opts.centerFloor !== false;
  const creaseAngleDeg = opts.creaseAngleDeg !== undefined && Number.isFinite(Number(opts.creaseAngleDeg))
    ? Math.max(0, Number(opts.creaseAngleDeg))
    : 35;

  const collected = _gbCollectParts(input, opts);
  const usedIds = new Set();
  const extracted = [];

  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMinZ = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;
  let gMaxZ = -Infinity;

  for (let i = 0; i < collected.length; i++) {
    const entry = collected[i];
    const ex = _gbExtractValidTriangles(entry.solid);
    if (!ex) continue;
    const baseId = _gbSanitizeNodeId(entry.name, `part_${extracted.length + 1}`);
    let partId = baseId;
    if (usedIds.has(partId)) {
      let suffix = 2;
      while (usedIds.has(`${baseId}_${suffix}`)) suffix++;
      partId = `${baseId}_${suffix}`;
    }
    usedIds.add(partId);
    extracted.push({
      solid: entry.solid,
      partId,
      label: String(entry.name || partId),
      role: entry.role || 'part',
      triangles: ex.triangles,
      aabbMm: ex.aabbMm,
      centroidMm: ex.centroidMm,
    });
    gMinX = Math.min(gMinX, ex.aabbMm.min[0]);
    gMinY = Math.min(gMinY, ex.aabbMm.min[1]);
    gMinZ = Math.min(gMinZ, ex.aabbMm.min[2]);
    gMaxX = Math.max(gMaxX, ex.aabbMm.max[0]);
    gMaxY = Math.max(gMaxY, ex.aabbMm.max[1]);
    gMaxZ = Math.max(gMaxZ, ex.aabbMm.max[2]);
  }

  if (extracted.length === 0) {
    throw new Error('Cannot export GLB: no non-degenerate mesh geometry found.');
  }

  const originOffsetMm = centerFloor
    ? [(gMinX + gMaxX) * 0.5, gMinY, (gMinZ + gMaxZ) * 0.5]
    : [0, 0, 0];
  const ox = originOffsetMm[0];
  const oy = originOffsetMm[1];
  const oz = originOffsetMm[2];
  const gSx = Math.max(1e-3, gMaxX - gMinX);
  const gSy = Math.max(1e-3, gMaxY - gMinY);
  const gSz = Math.max(1e-3, gMaxZ - gMinZ);
  const gCx = (gMinX + gMaxX) * 0.5;
  const gCy = (gMinY + gMaxY) * 0.5;
  const gCz = (gMinZ + gMaxZ) * 0.5;

  const materials = [];
  const manifestMaterials = [];
  const matIndexByKey = new Map();
  const ensureMaterial = (solid) => {
    const matLabel = String(solid?.material || 'Default');
    const matTag = _gbSlugify(matLabel, 'default_material');
    const srgb = _gbParseColorSrgb(solid?.color);
    const lin = [_gbSrgbToLinear(srgb[0]), _gbSrgbToLinear(srgb[1]), _gbSrgbToLinear(srgb[2]), srgb[3]];
    const metallic = _gbInferMetalness(solid);
    const roughness = _gbInferRoughness(solid);
    const key = `${matTag}|${lin.map((v) => v.toFixed(4)).join(',')}|${metallic.toFixed(3)}|${roughness.toFixed(3)}`;
    if (matIndexByKey.has(key)) {
      return { index: matIndexByKey.get(key), tag: matTag, label: matLabel };
    }
    const index = materials.length;
    matIndexByKey.set(key, index);
    materials.push({
      name: matTag,
      alphaMode: 'OPAQUE',
      doubleSided: false,
      pbrMetallicRoughness: {
        baseColorFactor: [
          _gbRound(lin[0], 6),
          _gbRound(lin[1], 6),
          _gbRound(lin[2], 6),
          _gbRound(lin[3], 6),
        ],
        metallicFactor: _gbRound(metallic, 4),
        roughnessFactor: _gbRound(roughness, 4),
      },
    });
    manifestMaterials.push({
      tag: matTag,
      label: matLabel,
      base_color_linear: [_gbRound(lin[0], 6), _gbRound(lin[1], 6), _gbRound(lin[2], 6), _gbRound(lin[3], 6)],
      roughness: _gbRound(roughness, 4),
      metallic: _gbRound(metallic, 4),
    });
    return { index, tag: matTag, label: matLabel };
  };

  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  const binChunks = [];
  let rawBinLen = 0;

  const appendView = (typedArr, target) => {
    const bytes = new Uint8Array(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
    const aligned = (rawBinLen + 3) & ~3;
    if (aligned > rawBinLen) {
      binChunks.push(new Uint8Array(aligned - rawBinLen));
      rawBinLen = aligned;
    }
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: rawBinLen,
      byteLength: bytes.byteLength,
      target,
    });
    binChunks.push(bytes);
    rawBinLen += bytes.byteLength;
    return viewIndex;
  };

  const builtParts = [];
  for (let i = 0; i < extracted.length; i++) {
    const p = extracted[i];
    const mat = ensureMaterial(p.solid);
    const geom = _gbBuildPartGeometry(p.solid, p.triangles, p.centroidMm, creaseAngleDeg);

    const posView = appendView(geom.positions, 34962);
    const normView = appendView(geom.normals, 34962);
    const uvView = appendView(geom.uvs, 34962);
    const idxView = appendView(geom.indices, 34963);

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126,
      count: geom.vertexCount,
      type: 'VEC3',
      min: geom.posMin,
      max: geom.posMax,
    });
    const normAcc = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126,
      count: geom.vertexCount,
      type: 'VEC3',
    });
    const uvAcc = accessors.length;
    accessors.push({
      bufferView: uvView,
      componentType: 5126,
      count: geom.vertexCount,
      type: 'VEC2',
    });
    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: geom.indexComponentType,
      count: geom.indexCount,
      type: 'SCALAR',
    });

    const meshIndex = meshes.length;
    meshes.push({
      name: p.partId,
      primitives: [{
        mode: 4,
        attributes: {
          POSITION: posAcc,
          NORMAL: normAcc,
          TEXCOORD_0: uvAcc,
        },
        indices: idxAcc,
        material: mat.index,
      }],
    });

    const tx = (p.centroidMm[0] - ox) * _gbMmToM;
    const ty = (p.centroidMm[1] - oy) * _gbMmToM;
    const tz = (p.centroidMm[2] - oz) * _gbMmToM;
    nodes.push({
      name: p.partId,
      mesh: meshIndex,
      translation: [tx, ty, tz],
    });

    const psx = p.aabbMm.max[0] - p.aabbMm.min[0];
    const psy = p.aabbMm.max[1] - p.aabbMm.min[1];
    const psz = p.aabbMm.max[2] - p.aabbMm.min[2];
    const nm = p.partId.toLowerCase();
    const factor = 0.5;
    const edx = (p.centroidMm[0] - gCx) * factor * 0.65;
    let edy = (p.centroidMm[1] - gCy) * factor * 0.65;
    let edz = (p.centroidMm[2] - gCz) * factor * 0.65;
    const isTopPlate = (psy < Math.max(psx, psz) * 0.15 && (psx * psz) > (gSx * gSz * 0.22) && p.aabbMm.max[1] >= gMaxY - gSy * 0.18)
      || nm === 'deck_plate'
      || nm === 'birch_benchtop'
      || nm === 'enclosure_lid'
      || nm === 'lid_seal_lip'
      || nm.startsWith('cap_long')
      || nm.startsWith('cap_short');
    if (isTopPlate) {
      const extraDy = Math.max(gSy * 0.22, Math.max(gSx, gSz) * 0.16) * factor;
      edy += nm === 'lid_seal_lip' ? extraDy * 0.85 : extraDy;
    }
    if (nm.includes('tire') || nm.includes('rim')) {
      edz *= 1.4;
    }
    const eDistMm = Math.hypot(edx, edy, edz);
    const insertAxisUnit = eDistMm > 1e-6
      ? [_gbRound(edx / eDistMm, 4), _gbRound(edy / eDistMm, 4), _gbRound(edz / eDistMm, 4)]
      : [0, 1, 0];
    const explodeDistM = eDistMm > 1e-6 ? _gbRound(Math.max(0.05, eDistMm * _gbMmToM), 4) : 0.15;

    builtParts.push({
      solid: p.solid,
      partId: p.partId,
      label: p.label,
      role: p.role,
      materialTag: mat.tag,
      materialName: mat.label,
      aabbMm: p.aabbMm,
      centroidMm: p.centroidMm,
      aabbM: {
        min: [
          _gbRound((p.aabbMm.min[0] - ox) * _gbMmToM, 6),
          _gbRound((p.aabbMm.min[1] - oy) * _gbMmToM, 6),
          _gbRound((p.aabbMm.min[2] - oz) * _gbMmToM, 6),
        ],
        max: [
          _gbRound((p.aabbMm.max[0] - ox) * _gbMmToM, 6),
          _gbRound((p.aabbMm.max[1] - oy) * _gbMmToM, 6),
          _gbRound((p.aabbMm.max[2] - oz) * _gbMmToM, 6),
        ],
      },
      centroidM: [_gbRound(tx, 6), _gbRound(ty, 6), _gbRound(tz, 6)],
      sizeM: [_gbRound(psx * _gbMmToM, 6), _gbRound(psy * _gbMmToM, 6), _gbRound(psz * _gbMmToM, 6)],
      insertAxisUnit,
      explodeDistM,
    });
  }

  let glbBytes = null;
  if (!opts.skipGlbEncode) {
    const doc = {
      asset: {
        version: '2.0',
        generator: `blood-forge ${VERSION}`,
      },
      scene: 0,
      scenes: [{ name: title, nodes: nodes.map((_, idx) => idx) }],
      nodes,
      meshes,
      materials,
      accessors,
      bufferViews,
      buffers: [{ byteLength: rawBinLen }],
    };
    const jsonRaw = new TextEncoder().encode(JSON.stringify(doc));
    const jsonPaddedLen = (jsonRaw.byteLength + 3) & ~3;
    const binPaddedLen = (rawBinLen + 3) & ~3;
    const totalLen = 12 + 8 + jsonPaddedLen + 8 + binPaddedLen;
    glbBytes = new Uint8Array(totalLen);
    const dv = new DataView(glbBytes.buffer);

    dv.setUint32(0, _gbGlbMagic, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, totalLen, true);

    dv.setUint32(12, jsonPaddedLen, true);
    dv.setUint32(16, _gbChunkJson, true);
    glbBytes.set(jsonRaw, 20);
    for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i++) {
      glbBytes[20 + i] = 0x20;
    }

    const binHeaderOff = 20 + jsonPaddedLen;
    dv.setUint32(binHeaderOff, binPaddedLen, true);
    dv.setUint32(binHeaderOff + 4, _gbChunkBin, true);
    let cursor = binHeaderOff + 8;
    for (let i = 0; i < binChunks.length; i++) {
      glbBytes.set(binChunks[i], cursor);
      cursor += binChunks[i].byteLength;
    }
  }

  return {
    title,
    domain,
    isReport,
    originConvention: centerFloor ? 'floor_center_y_up_m' : 'world_y_up_m',
    originOffsetMm,
    envelopeM: {
      min: [
        _gbRound((gMinX - ox) * _gbMmToM, 6),
        _gbRound((gMinY - oy) * _gbMmToM, 6),
        _gbRound((gMinZ - oz) * _gbMmToM, 6),
      ],
      max: [
        _gbRound((gMaxX - ox) * _gbMmToM, 6),
        _gbRound((gMaxY - oy) * _gbMmToM, 6),
        _gbRound((gMaxZ - oz) * _gbMmToM, 6),
      ],
    },
    manifestMaterials,
    builtParts,
    glbBytes,
  };
}

export function exportGLB(input, opts = {}) {
  const built = _gbBuildScene(input, { ...opts, skipGlbEncode: false });
  return built.glbBytes;
}

function _gbIsPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);
}

function _gbClonePlain(v) {
  if (v === null || v === undefined || typeof v !== 'object') return v;
  if (typeof v.toJSON === 'function') {
    const j = v.toJSON();
    if (j !== v) return _gbClonePlain(j);
  }
  if (Array.isArray(v)) return v.map((item) => _gbClonePlain(item));
  if (ArrayBuffer.isView(v)) return Array.from(v);
  const out = {};
  for (const key of Object.keys(v)) {
    const val = v[key];
    if (typeof val === 'function' || val === undefined) continue;
    out[key] = _gbClonePlain(val);
  }
  return out;
}

function _gbOptStr(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function _gbOptFinite(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? (Object.is(n, -0) ? 0 : n) : null;
}

function _gbVec3Or(v, fallback) {
  if ((Array.isArray(v) || ArrayBuffer.isView(v)) && v.length >= 3) {
    const x = Number(v[0]);
    const y = Number(v[1]);
    const z = Number(v[2]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) return [x, y, z];
  }
  return [fallback[0], fallback[1], fallback[2]];
}

function _gbNormAxis(v, fallback) {
  if ((Array.isArray(v) || ArrayBuffer.isView(v)) && v.length >= 3) {
    const x = Number(v[0]);
    const y = Number(v[1]);
    const z = Number(v[2]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      const len = Math.hypot(x, y, z);
      if (len > 1e-12) return [x / len, y / len, z / len];
      return [0, 0, 0];
    }
  }
  return [fallback[0], fallback[1], fallback[2]];
}

function _gbNormalizeSourcingSnake(raw) {
  if (!_gbIsPlainObj(raw)) return null;
  const packRaw = raw.packQty ?? raw.pack_qty;
  const packNum = Number(packRaw);
  const packQty = Number.isFinite(packNum) && packNum >= 1 ? Math.round(packNum) : 1;
  const altRaw = raw.altSources ?? raw.alt_sources;
  return {
    kind: _gbOptStr(raw.kind) || 'cots',
    vendor: _gbOptStr(raw.vendor),
    brand: _gbOptStr(raw.brand),
    sku: _gbOptStr(raw.sku),
    asin: _gbOptStr(raw.asin),
    url: _gbOptStr(raw.url),
    pack_qty: packQty,
    price_usd: _gbOptFinite(raw.priceUsd ?? raw.price_usd),
    price_per: _gbOptStr(raw.pricePer ?? raw.price_per) || 'each',
    weight_each_g: _gbOptFinite(raw.weightEachG ?? raw.weight_each_g),
    load_rating_n: _gbOptFinite(raw.loadRatingN ?? raw.load_rating_n),
    load_rating_lb: _gbOptFinite(raw.loadRatingLb ?? raw.load_rating_lb),
    included_hardware: _gbOptStr(raw.includedHardware ?? raw.included_hardware),
    alt_sources: Array.isArray(altRaw) ? _gbClonePlain(altRaw) : [],
    verified_date: _gbOptStr(raw.verifiedDate ?? raw.verified_date),
    notes: _gbOptStr(raw.notes),
  };
}

function _gbNormalizeSourcingRollup(report) {
  const hb = report?.hardwareBom;
  if (!_gbIsPlainObj(hb)) {
    return { items: [], total_usd: 0, total_items: 0 };
  }
  const rawItems = Array.isArray(hb.items) ? hb.items : [];
  const items = rawItems
    .filter((it) => _gbIsPlainObj(it))
    .map((it) => {
      const neededRaw = _gbOptFinite(it.neededQty ?? it.needed_qty);
      const packRaw = _gbOptFinite(it.packQty ?? it.pack_qty);
      const packsRaw = _gbOptFinite(it.packsToBuy ?? it.packs_to_buy);
      return {
        key: it.key !== undefined && it.key !== null ? String(it.key) : '',
        id: _gbOptStr(it.id),
        preset_id: _gbOptStr(it.presetId ?? it.preset_id),
        title: it.title !== undefined && it.title !== null ? String(it.title) : '',
        needed_qty: neededRaw !== null ? neededRaw : 0,
        pack_qty: packRaw !== null && packRaw >= 1 ? Math.round(packRaw) : 1,
        price_per: _gbOptStr(it.pricePer ?? it.price_per) || 'each',
        packs_to_buy: packsRaw !== null ? packsRaw : 0,
        unit_price_usd: _gbOptFinite(it.unitPriceUsd ?? it.unit_price_usd),
        line_total_usd: _gbOptFinite(it.lineTotalUsd ?? it.line_total_usd),
        buy_summary: it.buySummary !== undefined && it.buySummary !== null
          ? String(it.buySummary)
          : (it.buy_summary !== undefined && it.buy_summary !== null ? String(it.buy_summary) : ''),
        vendor: _gbOptStr(it.vendor),
        brand: _gbOptStr(it.brand),
        sku: _gbOptStr(it.sku),
        asin: _gbOptStr(it.asin),
        url: _gbOptStr(it.url),
        included_hardware: _gbOptStr(it.includedHardware ?? it.included_hardware),
        note: _gbOptStr(it.note),
      };
    });
  const totalUsdRaw = _gbOptFinite(hb.totalUsd ?? hb.total_usd);
  const totalItemsRaw = _gbOptFinite(hb.totalItems ?? hb.total_items);
  return {
    items,
    total_usd: totalUsdRaw !== null ? _gbRound(totalUsdRaw, 2) : 0,
    total_items: totalItemsRaw !== null ? Math.round(totalItemsRaw) : items.length,
  };
}

function _gbMatchComponentByPrefix(name, compRecsByLongestAlias) {
  if (!name) return null;
  const s = String(name);
  const san = _gbSanitizeNodeId(s, '');
  for (let i = 0; i < compRecsByLongestAlias.length; i++) {
    const rec = compRecsByLongestAlias[i];
    if (rec.alias && s.startsWith(`${rec.alias}.`)) return rec;
    if (rec.sanAlias && san && san.startsWith(`${rec.sanAlias}.`)) return rec;
  }
  return null;
}

export function buildSceneManifest(input, opts = {}) {
  const hasExternalGlb = opts.glbBytes instanceof Uint8Array || opts.glbBytes instanceof ArrayBuffer;
  const externalBytes = opts.glbBytes instanceof ArrayBuffer ? new Uint8Array(opts.glbBytes) : opts.glbBytes;
  const built = _gbBuildScene(input, { ...opts, skipGlbEncode: hasExternalGlb });
  const glbBytes = hasExternalGlb ? externalBytes : built.glbBytes;
  const glbSha256 = _gbSha256Hex(glbBytes);

  const unitMode = (opts.units === 'mm' || opts.units === 'in_frac' || opts.units === 'both') ? opts.units : 'mm';
  const fracDenom = Number.isFinite(Number(opts.fractionDenom)) && Number(opts.fractionDenom) >= 1
    ? Math.round(Number(opts.fractionDenom))
    : 16;
  const unitOpts = { units: unitMode, fractionDenom: fracDenom };
  const report = built.isReport ? input : null;
  const ox = built.originOffsetMm[0];
  const oy = built.originOffsetMm[1];
  const oz = built.originOffsetMm[2];

  const hasMountedComponents = Array.isArray(report?.components) && report.components.length > 0;
  const isStandaloneComponent = !hasMountedComponents && _gbIsPlainObj(report?.component);
  const rawComponents = hasMountedComponents
    ? report.components.filter((c) => _gbIsPlainObj(c))
    : (isStandaloneComponent ? [report.component] : []);

  const compRecs = rawComponents.map((raw) => {
    const id = _gbOptStr(raw.id) || _gbOptStr(raw.presetId) || _gbOptStr(raw.componentId) || 'component';
    const alias = _gbOptStr(raw.as) || id;
    const componentId = _gbOptStr(raw.componentId) || _gbOptStr(raw.id) || id;
    const presetId = _gbOptStr(raw.presetId) ?? null;
    return {
      raw,
      alias,
      sanAlias: _gbSanitizeNodeId(alias, ''),
      id,
      component_id: componentId,
      preset_id: presetId,
      title: _gbOptStr(raw.title) || id,
      role: _gbOptStr(raw.role) || 'part',
      params: _gbIsPlainObj(raw.params) ? _gbClonePlain(raw.params) : {},
      part_ids: [],
      partIdSet: new Set(),
      keepout_ids: [],
      keepoutIdSet: new Set(),
      port_names: [],
      portNameSet: new Set(),
      dof: _gbIsPlainObj(raw.dof) ? _gbClonePlain(raw.dof) : {},
      metrics: _gbIsPlainObj(raw.metrics) ? _gbClonePlain(raw.metrics) : {},
      mount: raw.mount !== undefined && raw.mount !== null ? _gbClonePlain(raw.mount) : null,
      sourcing: _gbNormalizeSourcingSnake(raw.sourcing),
    };
  });

  const compRecsByLongestAlias = compRecs.slice().sort((a, b) => b.alias.length - a.alias.length);
  const partOwnerByRaw = new Map();
  const partOwnerBySan = new Map();
  const keepoutOwnerByRaw = new Map();
  const keepoutOwnerBySan = new Map();
  const standalonePortOwner = new Map();

  for (let i = 0; i < compRecs.length; i++) {
    const rec = compRecs[i];
    const pNames = Array.isArray(rec.raw.partNames) ? rec.raw.partNames : [];
    for (let j = 0; j < pNames.length; j++) {
      const pn = pNames[j];
      if (!pn) continue;
      const s = String(pn);
      if (!partOwnerByRaw.has(s)) partOwnerByRaw.set(s, rec);
      const san = _gbSanitizeNodeId(s, '');
      if (san && !partOwnerBySan.has(san)) partOwnerBySan.set(san, rec);
    }
    const kNames = Array.isArray(rec.raw.keepoutNames) ? rec.raw.keepoutNames : [];
    for (let j = 0; j < kNames.length; j++) {
      const kn = kNames[j];
      if (!kn) continue;
      const s = String(kn);
      if (!keepoutOwnerByRaw.has(s)) keepoutOwnerByRaw.set(s, rec);
      const san = _gbSanitizeNodeId(s, '');
      if (san && !keepoutOwnerBySan.has(san)) keepoutOwnerBySan.set(san, rec);
    }
    if (isStandaloneComponent && _gbIsPlainObj(rec.raw.ports)) {
      for (const pk of Object.keys(rec.raw.ports)) {
        if (!standalonePortOwner.has(pk)) standalonePortOwner.set(pk, rec);
      }
    }
  }

  const findPartOwner = (label, partId) => (
    partOwnerByRaw.get(label)
    || partOwnerBySan.get(partId)
    || partOwnerBySan.get(_gbSanitizeNodeId(label, ''))
    || _gbMatchComponentByPrefix(label, compRecsByLongestAlias)
    || null
  );

  const findKeepoutOwner = (label, partId) => (
    keepoutOwnerByRaw.get(label)
    || keepoutOwnerBySan.get(partId)
    || keepoutOwnerBySan.get(_gbSanitizeNodeId(label, ''))
    || _gbMatchComponentByPrefix(label, compRecsByLongestAlias)
    || null
  );

  const parts = built.builtParts.map((p) => {
    const group = _gbInferGroup(p.partId);
    const cutRef = _gbMatchCutRef(p.partId, group, p.aabbMm, report, unitOpts);
    const bomRef = _gbMatchBomRef(p.partId, group, p.materialName, cutRef, report);
    const feaPeakRatio = _gbMatchFeaPeakRatio(p.solid, p.partId, report);
    const owner = findPartOwner(p.label, p.partId);
    if (owner && !owner.partIdSet.has(p.partId)) {
      owner.partIdSet.add(p.partId);
      owner.part_ids.push(p.partId);
    }
    return {
      part_id: p.partId,
      label: p.label,
      group,
      role: p.role,
      component_alias: owner ? owner.alias : null,
      component_id: owner ? owner.component_id : null,
      preset_id: owner ? owner.preset_id : null,
      material_tag: p.materialTag,
      material_name: p.materialName,
      aabb_m: p.aabbM,
      centroid_m: p.centroidM,
      size_m: p.sizeM,
      insert_axis_unit: p.insertAxisUnit,
      explode_dist_m: p.explodeDistM,
      cut_ref: cutRef,
      bom_ref: bomRef,
      fea_peak_ratio: feaPeakRatio,
    };
  });

  const keepouts = [];
  const rawKeepoutSource = report
    ? (opts.pose
        ? (Array.isArray(report.poses?.[opts.pose]) ? report.poses[opts.pose] : (Array.isArray(report.poses?.[opts.pose]?.parts) ? report.poses[opts.pose].parts : []))
        : (Array.isArray(report.parts) ? report.parts : []))
    : [];
  const usedKeepoutIds = new Set();
  for (let i = 0; i < rawKeepoutSource.length; i++) {
    const item = rawKeepoutSource[i];
    const solid = _gbIsSolid(item) ? item : (_gbIsSolid(item?.solid) ? item.solid : null);
    if (!solid) continue;
    const role = String(item?.role || solid.role || 'part').trim().toLowerCase();
    if (role !== 'keepout') continue;
    const ex = _gbExtractValidTriangles(solid);
    if (!ex) continue;
    const rawName = String(item?.name || solid.name || `keepout_${keepouts.length + 1}`);
    const baseId = _gbSanitizeNodeId(rawName, `keepout_${keepouts.length + 1}`);
    let partId = baseId;
    if (usedKeepoutIds.has(partId)) {
      let suffix = 2;
      while (usedKeepoutIds.has(`${baseId}_${suffix}`)) suffix++;
      partId = `${baseId}_${suffix}`;
    }
    usedKeepoutIds.add(partId);
    const owner = findKeepoutOwner(rawName, partId);
    if (owner && !owner.keepoutIdSet.has(partId)) {
      owner.keepoutIdSet.add(partId);
      owner.keepout_ids.push(partId);
    }
    const ksx = ex.aabbMm.max[0] - ex.aabbMm.min[0];
    const ksy = ex.aabbMm.max[1] - ex.aabbMm.min[1];
    const ksz = ex.aabbMm.max[2] - ex.aabbMm.min[2];
    keepouts.push({
      part_id: partId,
      label: rawName,
      component_alias: owner ? owner.alias : null,
      aabb_m: {
        min: [
          _gbRound((ex.aabbMm.min[0] - ox) * _gbMmToM, 6),
          _gbRound((ex.aabbMm.min[1] - oy) * _gbMmToM, 6),
          _gbRound((ex.aabbMm.min[2] - oz) * _gbMmToM, 6),
        ],
        max: [
          _gbRound((ex.aabbMm.max[0] - ox) * _gbMmToM, 6),
          _gbRound((ex.aabbMm.max[1] - oy) * _gbMmToM, 6),
          _gbRound((ex.aabbMm.max[2] - oz) * _gbMmToM, 6),
        ],
      },
      centroid_m: [
        _gbRound((ex.centroidMm[0] - ox) * _gbMmToM, 6),
        _gbRound((ex.centroidMm[1] - oy) * _gbMmToM, 6),
        _gbRound((ex.centroidMm[2] - oz) * _gbMmToM, 6),
      ],
      size_m: [
        _gbRound(ksx * _gbMmToM, 6),
        _gbRound(ksy * _gbMmToM, 6),
        _gbRound(ksz * _gbMmToM, 6),
      ],
    });
  }

  const rawPorts = (opts.pose && _gbIsPlainObj(report?.poses?.[opts.pose]?.ports))
    ? report.poses[opts.pose].ports
    : (_gbIsPlainObj(report?.ports) ? report.ports : {});
  const ports = {};
  for (const [portName, rawPort] of Object.entries(rawPorts)) {
    if (!rawPort || typeof rawPort !== 'object') continue;
    const frame = rawPort.frame && typeof rawPort.frame === 'object' ? rawPort.frame : null;
    const origMm = _gbVec3Or(frame?.origin ?? rawPort.origin, [0, 0, 0]);
    const az = _gbNormAxis(frame?.zAxis ?? rawPort.axis ?? rawPort.normal, [0, 0, 1]);
    const ax = _gbNormAxis(frame?.xAxis ?? rawPort.xAxis, [1, 0, 0]);
    const ay = _gbNormAxis(frame?.yAxis ?? rawPort.yAxis, [0, 1, 0]);
    const dia = _gbOptFinite(rawPort.dia);
    const clearLen = _gbOptFinite(rawPort.clearLen ?? rawPort.clear_len);
    const owner = _gbMatchComponentByPrefix(portName, compRecsByLongestAlias)
      || (isStandaloneComponent ? (standalonePortOwner.get(portName) || null) : null);
    if (owner && !owner.portNameSet.has(portName)) {
      owner.portNameSet.add(portName);
      owner.port_names.push(portName);
    }
    ports[portName] = {
      name: portName,
      kind: _gbOptStr(rawPort.kind) || 'generic',
      origin_m: [
        _gbRound((origMm[0] - ox) * _gbMmToM, 6),
        _gbRound((origMm[1] - oy) * _gbMmToM, 6),
        _gbRound((origMm[2] - oz) * _gbMmToM, 6),
      ],
      origin_mm: [
        _gbRound(origMm[0], 3),
        _gbRound(origMm[1], 3),
        _gbRound(origMm[2], 3),
      ],
      axis_unit: [_gbRound(az[0], 6), _gbRound(az[1], 6), _gbRound(az[2], 6)],
      x_axis_unit: [_gbRound(ax[0], 6), _gbRound(ax[1], 6), _gbRound(ax[2], 6)],
      y_axis_unit: [_gbRound(ay[0], 6), _gbRound(ay[1], 6), _gbRound(ay[2], 6)],
      dia_m: dia !== null ? _gbRound(dia * _gbMmToM, 6) : null,
      dia_mm: dia !== null ? _gbRound(dia, 3) : null,
      thread: rawPort.thread !== undefined && rawPort.thread !== null && String(rawPort.thread).trim() !== ''
        ? String(rawPort.thread)
        : null,
      clear_len_m: clearLen !== null ? _gbRound(clearLen * _gbMmToM, 6) : null,
      component_alias: owner ? owner.alias : null,
      meta: _gbIsPlainObj(rawPort.meta) ? _gbClonePlain(rawPort.meta) : {},
    };
  }

  const components = compRecs.map((rec) => ({
    alias: rec.alias,
    id: rec.id,
    component_id: rec.component_id,
    preset_id: rec.preset_id,
    title: rec.title,
    role: rec.role,
    params: rec.params,
    part_ids: rec.part_ids,
    keepout_ids: rec.keepout_ids,
    port_names: rec.port_names,
    dof: rec.dof,
    metrics: rec.metrics,
    mount: rec.mount,
    sourcing: rec.sourcing,
  }));

  const sourcing = _gbNormalizeSourcingRollup(report);

  const poses = {};
  if (!opts.pose && report?.poses && typeof report.poses === 'object') {
    const restByName = new Map();
    for (let i = 0; i < built.builtParts.length; i++) {
      const bp = built.builtParts[i];
      if (!restByName.has(bp.label)) restByName.set(bp.label, bp);
      if (!restByName.has(bp.partId)) restByName.set(bp.partId, bp);
    }

    for (const [poseName, poseEntry] of Object.entries(report.poses)) {
      const pList = Array.isArray(poseEntry) ? poseEntry : (Array.isArray(poseEntry?.parts) ? poseEntry.parts : []);
      const poseParts = [];
      const usedPoseNames = new Set();
      for (let i = 0; i < pList.length; i++) {
        const item = pList[i];
        const solid = _gbIsSolid(item) ? item : (_gbIsSolid(item?.solid) ? item.solid : null);
        if (!solid) continue;
        const role = String(item?.role || solid.role || 'part').trim().toLowerCase();
        if (role === 'keepout') continue;
        const ex = _gbExtractValidTriangles(solid);
        if (!ex) continue;
        const rawNm = item?.name || solid.name;
        const baseId = _gbSanitizeNodeId(rawNm, `part_${i + 1}`);
        let partId = baseId;
        if (usedPoseNames.has(partId)) {
          let suffix = 2;
          while (usedPoseNames.has(`${baseId}_${suffix}`)) suffix++;
          partId = `${baseId}_${suffix}`;
        }
        usedPoseNames.add(partId);
        const rest = restByName.get(partId) || restByName.get(rawNm) || built.builtParts[i] || null;
        const restCx = rest ? rest.centroidMm[0] : ex.centroidMm[0];
        const restCy = rest ? rest.centroidMm[1] : ex.centroidMm[1];
        const restCz = rest ? rest.centroidMm[2] : ex.centroidMm[2];
        poseParts.push({
          part_id: rest ? rest.partId : partId,
          delta_translation_m: [
            _gbRound((ex.centroidMm[0] - restCx) * _gbMmToM, 6),
            _gbRound((ex.centroidMm[1] - restCy) * _gbMmToM, 6),
            _gbRound((ex.centroidMm[2] - restCz) * _gbMmToM, 6),
          ],
          centroid_m: [
            _gbRound((ex.centroidMm[0] - ox) * _gbMmToM, 6),
            _gbRound((ex.centroidMm[1] - oy) * _gbMmToM, 6),
            _gbRound((ex.centroidMm[2] - oz) * _gbMmToM, 6),
          ],
          aabb_m: {
            min: [
              _gbRound((ex.aabbMm.min[0] - ox) * _gbMmToM, 6),
              _gbRound((ex.aabbMm.min[1] - oy) * _gbMmToM, 6),
              _gbRound((ex.aabbMm.min[2] - oz) * _gbMmToM, 6),
            ],
            max: [
              _gbRound((ex.aabbMm.max[0] - ox) * _gbMmToM, 6),
              _gbRound((ex.aabbMm.max[1] - oy) * _gbMmToM, 6),
              _gbRound((ex.aabbMm.max[2] - oz) * _gbMmToM, 6),
            ],
          },
        });
      }
      poses[poseName] = { parts: poseParts };
    }
  }

  const artIn = opts.artifacts && typeof opts.artifacts === 'object' ? opts.artifacts : {};
  return {
    schema_version: 1,
    generator: 'blood-forge',
    generator_version: VERSION,
    origin_convention: built.originConvention,
    title: built.title,
    domain: built.domain,
    glb_path: opts.glbPath ?? 'model.glb',
    glb_sha256: glbSha256,
    report_path: opts.reportPath ?? 'report.json',
    ready_to_ship: reportReadyToShip(report),
    units_display: { units: unitMode, fraction_denom: fracDenom },
    origin_offset_mm: built.originOffsetMm.map((v) => _gbRound(v, 3)),
    envelope_m: built.envelopeM,
    materials: built.manifestMaterials,
    parts,
    components,
    ports,
    sourcing,
    keepouts,
    poses,
    parity_scores: [],
    artifacts: {
      cut_list_svg: artIn.cut_list_svg ?? null,
      sheet_nest_svg: artIn.sheet_nest_svg ?? null,
      shop_md: artIn.shop_md ?? null,
      threemf: artIn.threemf ?? null,
      dxf: artIn.dxf ?? null,
    },
  };
}

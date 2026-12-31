// Thin JS orchestration over zero-import Blood `blood_render.wasm` (v0.7.0) for dimensioned SVG & PNG blueprints.
// All banded 2x SSAA Z-buffer rasterization, section cuts, FEA/DFM colormaps, CAD crease/silhouette outlines,
// bitmap text, HUD drawing, 2-way PNG filtering, CRC-32, Adler-32, and RFC 1951 DEFLATE run inside Blood WASM.
// All private helpers use the `_BP_`/`_bp` prefix for pack_studio.mjs concatenation safety.
import { getDefaultRenderApi } from './render.mjs';
import { formatInchesFrac, formatCompared } from './units.mjs';

function _bpBytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)));
  }
  return btoa(bin);
}

function _bpEscXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function _bpFmt(n) {
  return Number.isFinite(n) ? n.toFixed(1) : '0.0';
}

function _bpExtractPartEntries(input, opts = {}) {
  if (!input) return [];
  let raw;
  if (opts?.pose && opts.pose !== 'base' && opts.pose !== 'default') {
    if (!input.poses || !input.poses[opts.pose]) {
      const avail = input.poses ? Object.keys(input.poses) : [];
      throw new Error(`Unknown pose "${opts.pose}". Available: ${avail.length ? avail.join(', ') : '(none)'}`);
    }
    const posed = input.poses[opts.pose];
    if (posed?.parts) {
      raw = posed.parts;
    } else if (Array.isArray(posed)) {
      raw = posed;
    } else {
      raw = input.parts || input.exportParts || (Array.isArray(input) ? input : [input]);
    }
  } else {
    raw = input.parts || input.exportParts || (Array.isArray(input) ? input : [input]);
  }
  const out = [];
  for (const p of raw) {
    const solid = p && p.solid ? p.solid : p;
    if (solid && solid.verts && solid.tris) {
      out.push({
        solid,
        overhangRisk: p?.overhangRisk || null,
        draftRisk: p?.draftRisk || null,
      });
    }
  }
  return out;
}

function _bpExtractParts(input, opts = {}) {
  return _bpExtractPartEntries(input, opts).map((e) => e.solid);
}

function _bpHasNonZero(arr) {
  if (!arr || !arr.length) return false;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > 1e-6) return true;
  }
  return false;
}

function _bpResolveRiskArrays(entries, colorBy, domain) {
  if (colorBy !== 'overhang' && colorBy !== 'mold_draft') return null;
  const isDraft = colorBy === 'mold_draft';
  const expectedDomain = isDraft ? 'cast_cement' : '3d_print';
  return entries.map((e) => {
    const existing = isDraft ? e.draftRisk : e.overhangRisk;
    if (existing && existing.length > 0 && (domain === expectedDomain || _bpHasNonZero(existing))) {
      return existing;
    }
    const s = e.solid;
    if (isDraft && typeof s.analyzeMoldDraft === 'function') {
      try { return s.analyzeMoldDraft([0, 1, 0], 3.0).vertRisk; } catch { /* fallback below */ }
    } else if (!isDraft && typeof s.analyzeOverhangs === 'function') {
      try { return s.analyzeOverhangs(45, 0.5).vertRisk; } catch { /* fallback below */ }
    }
    return existing || new Float32Array(Math.floor(s.verts.length / 3));
  });
}

function _bpComputeBounds(parts) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const s of parts) {
    const v = s.verts;
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minX)) {
    return { minX: -50, maxX: 50, minY: 0, maxY: 50, minZ: -50, maxZ: 50, sx: 100, sy: 50, sz: 100, cx: 0, cy: 25, cz: 0 };
  }
  return {
    minX, maxX, minY, maxY, minZ, maxZ,
    sx: Math.max(1e-3, maxX - minX),
    sy: Math.max(1e-3, maxY - minY),
    sz: Math.max(1e-3, maxZ - minZ),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
    cz: (minZ + maxZ) * 0.5,
  };
}

function _bpResolveExplodeFactor(opts = {}) {
  let raw = 0;
  if (opts.explode !== undefined && Number.isFinite(Number(opts.explode))) raw = Number(opts.explode);
  else if (opts.explodePct !== undefined && Number.isFinite(Number(opts.explodePct))) raw = Number(opts.explodePct) / 100;
  return Math.max(0, Math.min(2, raw));
}

function _bpApplyExplode(entries, opts = {}) {
  const factor = _bpResolveExplodeFactor(opts);
  if (!(factor > 1e-4) || entries.length <= 1) {
    return { entries, exploded: false, factor: 0 };
  }
  const origParts = entries.map((e) => e.solid);
  const realOrigParts = origParts.filter((s) => s?.role !== 'keepout');
  const b = _bpComputeBounds(realOrigParts.length > 0 ? realOrigParts : origParts);
  const maxSpan = Math.max(b.sx, b.sy, b.sz, 50);
  const aabbs = origParts.map((s) => _bpSolidAabb(s));
  const centroids = aabbs.map((bb) => {
    if (!bb) return [b.cx, b.cy, b.cz];
    return [(bb[0] + bb[3]) * 0.5, (bb[1] + bb[4]) * 0.5, (bb[2] + bb[5]) * 0.5];
  });
  const seenKeyCounts = new Map();
  const outEntries = entries.map((e, i) => {
    const s = e.solid;
    const bb = aabbs[i];
    const nm = String(s.name || '').toLowerCase();
    const [px, py, pz] = centroids[i];
    const key = `${Math.round(px * 1000)}|${Math.round(py * 1000)}|${Math.round(pz * 1000)}`;
    const rank = seenKeyCounts.get(key) || 0;
    seenKeyCounts.set(key, rank + 1);
    let dx = 0;
    let dy = 0;
    let dz = 0;
    const ed = Array.isArray(s.explodeDir) && s.explodeDir.length === 3
      ? s.explodeDir.map(Number)
      : null;
    const edLen = ed && ed.every(Number.isFinite) ? Math.hypot(ed[0], ed[1], ed[2]) : 0;
    if (edLen > 1e-6) {
      const mag = factor * maxSpan * 0.55;
      dx = (ed[0] / edLen) * mag;
      dy = (ed[1] / edLen) * mag;
      dz = (ed[2] / edLen) * mag;
    } else {
      dx = (px - b.cx) * factor * 0.65;
      dy = (py - b.cy) * factor * 0.65 + (rank > 0 ? 0.12 * maxSpan * factor * rank : 0);
      dz = (pz - b.cz) * factor * 0.65;
      if (bb) {
        const psx = bb[3] - bb[0];
        const psy = bb[4] - bb[1];
        const psz = bb[5] - bb[2];
        const isTopPlate = (psy < Math.max(psx, psz) * 0.15 && (psx * psz) > (b.sx * b.sz * 0.22) && bb[4] >= b.maxY - b.sy * 0.18)
          || nm === 'deck_plate'
          || nm === 'birch_benchtop'
          || nm === 'enclosure_lid'
          || nm === 'lid_seal_lip';
        if (isTopPlate) {
          const extraDy = Math.max(b.sy * 0.22, Math.max(b.sx, b.sz) * 0.16) * factor;
          dy += nm === 'lid_seal_lip' ? extraDy * 0.85 : extraDy;
        } else if (s?.role !== 'keepout') {
          const isFlatRingLike = psy < 0.22 * Math.max(psx, psz);
          const xzDist = Math.hypot(px - b.cx, pz - b.cz);
          const hasTallerPartBelow = origParts.some((other, j) => {
            if (j === i || other?.role === 'keepout') return false;
            const ob = aabbs[j];
            if (!ob) return false;
            const osy = ob[4] - ob[1];
            return osy > psy && ob[1] < bb[1] - 2.0;
          });
          if (isFlatRingLike && xzDist <= 0.15 * maxSpan && py < b.cy - 0.05 * b.sy && hasTallerPartBelow) {
            dy = Math.max(Math.abs(py - b.cy) * factor * 0.65, b.sy * 0.1 * factor)
              + (rank > 0 ? 0.12 * maxSpan * factor * rank : 0);
          }
        }
      }
      if (nm.includes('tire') || nm.includes('rim')) {
        dz *= 1.4;
      }
    }
    const srcV = s.verts;
    if (typeof s.translate === 'function') {
      return {
        ...e,
        solid: s.translate(dx, dy, dz),
      };
    }
    const vCopy = new Float64Array(srcV.length);
    for (let k = 0; k < srcV.length; k += 3) {
      vCopy[k] = srcV[k] + dx;
      vCopy[k + 1] = srcV[k + 1] + dy;
      vCopy[k + 2] = srcV[k + 2] + dz;
    }
    return {
      ...e,
      solid: {
        ...s,
        verts: vCopy,
        tris: s.tris,
        name: s.name,
        color: s.color,
        material: s.material,
        sliceLayer: typeof s.sliceLayer === 'function' ? s.sliceLayer.bind(s) : undefined,
      },
    };
  });
  return { entries: outEntries, exploded: true, factor };
}

function _bpRayHitsAabb(ox, oy, oz, dx, dy, dz, bb, tMin = 0.05) {
  let lo = tMin;
  let hi = Infinity;
  if (Math.abs(dx) < 1e-12) {
    if (ox < bb[0] || ox > bb[3]) return false;
  } else {
    const inv = 1 / dx;
    let t1 = (bb[0] - ox) * inv;
    let t2 = (bb[3] - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > lo) lo = t1;
    if (t2 < hi) hi = t2;
    if (lo > hi) return false;
  }
  if (Math.abs(dy) < 1e-12) {
    if (oy < bb[1] || oy > bb[4]) return false;
  } else {
    const inv = 1 / dy;
    let t1 = (bb[1] - oy) * inv;
    let t2 = (bb[4] - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > lo) lo = t1;
    if (t2 < hi) hi = t2;
    if (lo > hi) return false;
  }
  if (Math.abs(dz) < 1e-12) {
    if (oz < bb[2] || oz > bb[5]) return false;
  } else {
    const inv = 1 / dz;
    let t1 = (bb[2] - oz) * inv;
    let t2 = (bb[5] - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > lo) lo = t1;
    if (t2 < hi) hi = t2;
    if (lo > hi) return false;
  }
  return hi >= lo;
}

function _bpRayHitsSolid(ox, oy, oz, dx, dy, dz, solid, bb, tMin = 0.05) {
  if (!bb || !_bpRayHitsAabb(ox, oy, oz, dx, dy, dz, bb, tMin)) return false;
  const v = solid?.verts;
  const t = solid?.tris;
  if (!v || !t || t.length < 3) return false;
  const nTris = Math.floor(t.length / 3);
  const idxStep = (nTris > 600 ? Math.max(1, Math.floor(nTris / 600)) : 1) * 3;
  for (let i = 0; i + 2 < t.length; i += idxStep) {
    const i0 = t[i] * 3, i1 = t[i + 1] * 3, i2 = t[i + 2] * 3;
    const v0x = v[i0], v0y = v[i0 + 1], v0z = v[i0 + 2];
    const e1x = v[i1] - v0x, e1y = v[i1 + 1] - v0y, e1z = v[i1 + 2] - v0z;
    const e2x = v[i2] - v0x, e2y = v[i2 + 1] - v0y, e2z = v[i2 + 2] - v0z;
    const px = dy * e2z - dz * e2y;
    const py = dz * e2x - dx * e2z;
    const pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det > -1e-8 && det < 1e-8) continue;
    const invDet = 1 / det;
    const tx = ox - v0x, ty = oy - v0y, tz = oz - v0z;
    const u = (tx * px + ty * py + tz * pz) * invDet;
    if (u < -1e-6 || u > 1 + 1e-6) continue;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const w = (dx * qx + dy * qy + dz * qz) * invDet;
    if (w < -1e-6 || u + w > 1 + 1e-6) continue;
    const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
    if (dist > tMin) return true;
  }
  return false;
}

function _bpPickVisibleSurfaceAnchor(s, bb, dir, otherParts = null) {
  const cx = (bb[0] + bb[3]) * 0.5;
  const cy = (bb[1] + bb[4]) * 0.5;
  const cz = (bb[2] + bb[5]) * 0.5;
  const v = s?.verts;
  const t = s?.tris;
  if (!v || !t || t.length < 3 || !dir) return [cx, cy, cz];
  const dLen = Math.hypot(dir[0], dir[1], dir[2]);
  if (dLen < 1e-9) return [cx, cy, cz];
  const dx = dir[0] / dLen, dy = dir[1] / dLen, dz = dir[2] / dLen;
  const diag2 = Math.max(1e-3, (bb[3] - bb[0]) ** 2 + (bb[4] - bb[1]) ** 2 + (bb[5] - bb[2]) ** 2);
  const diag = Math.sqrt(diag2);
  let fallbackScore = Infinity;
  let fallbackPt = null;
  const facingCands = [];
  const nTris = t.length / 3;
  const isLowPoly = nTris <= 64;
  const stride = Math.max(1, Math.floor(nTris / 180)) * 3;
  for (let i = 0; i + 2 < t.length; i += stride) {
    const i0 = t[i] * 3, i1 = t[i + 1] * 3, i2 = t[i + 2] * 3;
    const x0 = v[i0], y0 = v[i0 + 1], z0 = v[i0 + 2];
    const x1 = v[i1], y1 = v[i1 + 1], z1 = v[i1 + 2];
    const x2 = v[i2], y2 = v[i2 + 1], z2 = v[i2 + 2];
    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const wx = x2 - x0, wy = y2 - y0, wz = z2 - z0;
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-8) continue;
    const mx = (x0 + x1 + x2) / 3;
    const my = (y0 + y1 + y2) / 3;
    const mz = (z0 + z1 + z2) / 3;
    const dist2 = ((mx - cx) ** 2 + (my - cy) ** 2 + (mz - cz) ** 2) / diag2;
    const depthBias = -((mx - cx) * dx + (my - cy) * dy + (mz - cz) * dz) / diag;
    const sc = dist2 + 0.35 * depthBias;
    if (sc < fallbackScore) {
      fallbackScore = sc;
      fallbackPt = [mx, my, mz];
    }
    const facing = (nx * dx + ny * dy + nz * dz) / nLen;
    if (facing > 0.08) {
      facingCands.push({ pt: [mx, my, mz], sc });
      if (isLowPoly) {
        const vs = [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2]];
        for (let k = 0; k < 3; k++) {
          const vk = vs[k];
          for (const wv of [0.2, 0.65]) {
            const wc = 1 - wv;
            const px = wv * vk[0] + wc * mx;
            const py = wv * vk[1] + wc * my;
            const pz = wv * vk[2] + wc * mz;
            const pd2 = ((px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2) / diag2;
            const pdb = -((px - cx) * dx + (py - cy) * dy + (pz - cz) * dz) / diag;
            facingCands.push({ pt: [px, py, pz], sc: pd2 + 0.35 * pdb });
          }
        }
      }
    }
  }
  if (facingCands.length === 0) return fallbackPt || [cx, cy, cz];
  facingCands.sort((a, b) => a.sc - b.sc);
  if (!Array.isArray(otherParts) || otherParts.length === 0) {
    return facingCands[0].pt;
  }
  const occluders = [];
  for (const op of otherParts) {
    const oSolid = op && op.solid ? op.solid : op;
    if (!oSolid || oSolid === s) continue;
    const oBb = op && op.bb ? op.bb : _bpSolidAabb(oSolid);
    if (oBb) occluders.push({ solid: oSolid, bb: oBb });
  }
  if (occluders.length === 0) return facingCands[0].pt;

  // Test best-first with last-occluder coherence so unoccluded parts finish in 1 ray.
  let lastHitIdx = 0;
  for (let ci = 0; ci < facingCands.length; ci++) {
    const pt = facingCands[ci].pt;
    const ox = pt[0] + dx * 0.05;
    const oy = pt[1] + dy * 0.05;
    const oz = pt[2] + dz * 0.05;
    let occluded = false;
    const first = occluders[lastHitIdx];
    if (first && _bpRayHitsSolid(ox, oy, oz, dx, dy, dz, first.solid, first.bb, 0.05)) {
      occluded = true;
    } else {
      for (let oi = 0; oi < occluders.length; oi++) {
        if (oi === lastHitIdx) continue;
        const o = occluders[oi];
        if (_bpRayHitsSolid(ox, oy, oz, dx, dy, dz, o.solid, o.bb, 0.05)) {
          lastHitIdx = oi;
          occluded = true;
          break;
        }
      }
    }
    if (!occluded) return pt;
  }
  return facingCands[0].pt;
}

function _bpCalloutLegendRows(callouts, maxCharsPerRow) {
  if (!callouts || callouts.length === 0) return [];
  const rows = [];
  let cur = '';
  for (const c of callouts) {
    const shortName = c.name.length > 18 ? `${c.name.slice(0, 17)}…` : c.name;
    const tok = `${c.num}:${shortName}`;
    if (!cur) cur = tok;
    else if (cur.length + 2 + tok.length <= maxCharsPerRow) cur += `  ${tok}`;
    else {
      rows.push(cur);
      if (rows.length >= 2) break;
      cur = tok;
    }
  }
  if (cur && rows.length < 2) rows.push(cur);
  return rows;
}

function _bpSegCross2D(ax1, ay1, bx1, by1, ax2, ay2, bx2, by2) {
  const ccw = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = ccw(ax1, ay1, bx1, by1, ax2, ay2);
  const d2 = ccw(ax1, ay1, bx1, by1, bx2, by2);
  const d3 = ccw(ax2, ay2, bx2, by2, ax1, ay1);
  const d4 = ccw(ax2, ay2, bx2, by2, bx1, by1);
  return ((d1 > 1e-4 && d2 < -1e-4) || (d1 < -1e-4 && d2 > 1e-4)) &&
    ((d3 > 1e-4 && d4 < -1e-4) || (d3 < -1e-4 && d4 > 1e-4));
}

function _bpComputeCalloutLayout(parts, box, pad = 42, showNames = false, maxCallouts = 48) {
  const realParts = parts.filter((s) => s && s.role !== 'keepout' && !String(s.name || '').endsWith('__cutcap') && s.verts?.length >= 3);
  const limited = realParts.slice(0, Math.max(1, Math.round(maxCallouts || 48)));
  if (limited.length === 0) return [];
  const [m00, m01, m02, m10, m11, m12] = box.mat;
  let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
  for (const s of parts) {
    const v = s?.verts;
    if (!v) continue;
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      const px = m00 * x + m01 * y + m02 * z;
      const py = m10 * x + m11 * y + m12 * z;
      if (px < pMinX) pMinX = px; if (px > pMaxX) pMaxX = px;
      if (py < pMinY) pMinY = py; if (py > pMaxY) pMaxY = py;
    }
  }
  if (!Number.isFinite(pMinX)) return [];
  const pw = Math.max(20, Math.round(box.w - 2));
  const ph = Math.max(20, Math.round(box.h - 2));
  const boxW = pw + 2;
  const boxH = ph + 2;
  const iw = Math.max(20, boxW - pad * 2);
  const ih = Math.max(20, boxH - pad * 2);
  const spanX = Math.max(1e-3, pMaxX - pMinX);
  const spanY = Math.max(1e-3, pMaxY - pMinY);
  const scale = Math.min(iw / spanX, ih / spanY);
  const lx = boxW * 0.5 - ((pMinX + pMaxX) * 0.5) * scale;
  const ly = boxH * 0.5 + ((pMinY + pMaxY) * 0.5) * scale;

  const projectPt = (x, y, z) => {
    const px = m00 * x + m01 * y + m02 * z;
    const py = m10 * x + m11 * y + m12 * z;
    return [box.x + lx + px * scale, box.y + ly - py * scale];
  };

  // Precompute AABBs across all real parts once for occlusion ray-casting.
  const allEntries = [];
  for (const s of realParts) {
    const bb = _bpSolidAabb(s);
    if (bb) allEntries.push({ solid: s, bb });
  }
  const bbBySolid = new Map(allEntries.map((e) => [e.solid, e.bb]));

  const midX = box.x + box.w * 0.5;
  const left = [];
  const right = [];
  const maxNameChars = showNames ? Math.max(8, Math.min(20, Math.floor(box.w * 0.22 / 6))) : 0;

  limited.forEach((s, idx) => {
    const bb = bbBySolid.get(s);
    if (!bb) return;
    const [ax, ay, az] = _bpPickVisibleSurfaceAnchor(s, bb, box.dir, allEntries);
    const [sx, sy] = projectPt(ax, ay, az);
    const num = idx + 1;
    const rawName = String(s.name || `part_${num}`);
    const label = showNames
      ? `${num}:${rawName.length > maxNameChars ? rawName.slice(0, maxNameChars - 1) + '.' : rawName}`
      : `${num}`;
    const badgeW = Math.max(20, _bpTextWidth(label, 1) + 8);
    const item = { num, name: rawName, label, tx: sx, ty: sy, bw: badgeW, bh: 13, side: sx < midX ? 'left' : 'right' };
    if (item.side === 'left') left.push(item);
    else right.push(item);
  });

  const badgeH = 13;
  const yMin = box.y + 26;
  const yMax = Math.max(yMin + badgeH, box.y + box.h - 36);
  const availH = Math.max(0, yMax - yMin);
  const minStepAbs = badgeH + 1;
  const colCap = Math.max(1, Math.floor(availH / minStepAbs) + 1);

  // Balance overcrowded or heavily skewed sides by migrating anchors closest to midX.
  const balanceSides = (src, dst, dstSide) => {
    while (src.length > dst.length + 2 || (src.length > colCap && dst.length < colCap)) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < src.length; i++) {
        const d = Math.abs(src[i].tx - midX);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;
      if (src.length <= colCap && bestDist > box.w * 0.22) break;
      const moved = src.splice(bestIdx, 1)[0];
      moved.side = dstSide;
      dst.push(moved);
    }
  };
  if (left.length > right.length) balanceSides(left, right, 'right');
  else if (right.length > left.length) balanceSides(right, left, 'left');

  const railColumns = [];
  const placeColumn = (arr, side, edgeX) => {
    if (arr.length === 0) return 0;
    arr.sort((a, b) => a.ty - b.ty || a.tx - b.tx);
    const idealStep = arr.length > 1 ? Math.min(18, availH / (arr.length - 1)) : 18;
    const minStep = Math.max(minStepAbs, Math.floor(idealStep));
    const ys = arr.map((it) => Math.round(Math.max(yMin, Math.min(yMax, it.ty))));
    for (let i = 1; i < ys.length; i++) {
      if (ys[i] < ys[i - 1] + minStep) ys[i] = ys[i - 1] + minStep;
    }
    if (ys[ys.length - 1] > yMax) {
      ys[ys.length - 1] = Math.round(yMax);
      for (let i = ys.length - 2; i >= 0; i--) {
        if (ys[i] > ys[i + 1] - minStep) ys[i] = Math.max(Math.round(yMin), ys[i + 1] - minStep);
      }
    }
    let maxW = 0;
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i];
      if (it.bw > maxW) maxW = it.bw;
      const by = Math.round(ys[i] - badgeH * 0.5);
      const bx = side === 'left' ? Math.round(edgeX) : Math.round(edgeX - it.bw);
      it.bx = bx;
      it.by = by;
      it.ax = side === 'left' ? bx + it.bw : bx;
      it.ay = by + Math.round(badgeH * 0.5);
    }
    railColumns.push({ arr, side, edgeX });
    return maxW;
  };

  const placeRail = (arr, side) => {
    if (arr.length === 0) return;
    const baseEdge = side === 'left' ? box.x + 8 : box.x + box.w - 8;
    if (arr.length <= colCap) {
      placeColumn(arr, side, baseEdge);
      return;
    }
    // Split dense rail into outer/inner columns so badges never overlap vertically.
    const byX = [...arr].sort((a, b) => (side === 'left' ? a.tx - b.tx : b.tx - a.tx));
    let curEdge = baseEdge;
    for (let start = 0; start < byX.length; start += colCap) {
      const chunk = byX.slice(start, start + colCap);
      const usedW = placeColumn(chunk, side, curEdge);
      curEdge = side === 'left' ? curEdge + usedW + 4 : curEdge - usedW - 4;
    }
  };
  placeRail(left, 'left');
  placeRail(right, 'right');

  // 2-opt slot-swap pass within each column to eliminate leader crossings.
  const all = [...left, ...right];
  const countCross = (item) => {
    let c = 0;
    for (let k = 0; k < all.length; k++) {
      const o = all[k];
      if (o === item) continue;
      if (_bpSegCross2D(item.ax, item.ay, item.tx, item.ty, o.ax, o.ay, o.tx, o.ty)) c++;
    }
    return c;
  };
  for (let pass = 0; pass < 12; pass++) {
    let improved = false;
    for (const col of railColumns) {
      const arr = col.arr;
      const side = col.side;
      const edgeX = col.edgeX;
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          const a = arr[i];
          const b = arr[j];
          const before = countCross(a) + countCross(b) - (_bpSegCross2D(a.ax, a.ay, a.tx, a.ty, b.ax, b.ay, b.tx, b.ty) ? 1 : 0);
          const distBefore = Math.abs(a.ay - a.ty) + Math.abs(b.ay - b.ty);
          const aBy = a.by, bBy = b.by;
          a.by = bBy;
          b.by = aBy;
          a.bx = side === 'left' ? Math.round(edgeX) : Math.round(edgeX - a.bw);
          b.bx = side === 'left' ? Math.round(edgeX) : Math.round(edgeX - b.bw);
          a.ax = side === 'left' ? a.bx + a.bw : a.bx;
          b.ax = side === 'left' ? b.bx + b.bw : b.bx;
          a.ay = a.by + Math.round(badgeH * 0.5);
          b.ay = b.by + Math.round(badgeH * 0.5);
          const after = countCross(a) + countCross(b) - (_bpSegCross2D(a.ax, a.ay, a.tx, a.ty, b.ax, b.ay, b.tx, b.ty) ? 1 : 0);
          const distAfter = Math.abs(a.ay - a.ty) + Math.abs(b.ay - b.ty);
          if (after < before || (after === before && distAfter + 0.5 < distBefore)) {
            improved = true;
          } else {
            a.by = aBy;
            b.by = bBy;
            a.bx = side === 'left' ? Math.round(edgeX) : Math.round(edgeX - a.bw);
            b.bx = side === 'left' ? Math.round(edgeX) : Math.round(edgeX - b.bw);
            a.ax = side === 'left' ? a.bx + a.bw : a.bx;
            b.ax = side === 'left' ? b.bx + b.bw : b.bx;
            a.ay = a.by + Math.round(badgeH * 0.5);
            b.ay = b.by + Math.round(badgeH * 0.5);
          }
        }
      }
    }
    if (!improved) break;
  }
  return all.sort((a, b) => a.num - b.num);
}

function _bpRenderCalloutsSvg(callouts) {
  if (!callouts || callouts.length === 0) return '';
  return callouts.map((c) => [
    `<line x1="${_bpFmt(c.ax)}" y1="${_bpFmt(c.ay)}" x2="${_bpFmt(c.tx)}" y2="${_bpFmt(c.ty)}" stroke="#38bdf8" stroke-width="0.9" stroke-opacity="0.82"/>`,
    `<circle cx="${_bpFmt(c.tx)}" cy="${_bpFmt(c.ty)}" r="2.2" fill="#38bdf8" stroke="#0b0e14" stroke-width="0.7"/>`,
    `<rect x="${_bpFmt(c.bx)}" y="${_bpFmt(c.by)}" width="${_bpFmt(c.bw)}" height="${_bpFmt(c.bh)}" rx="2" fill="#0b0e14" stroke="#38bdf8" stroke-width="0.9"/>`,
    `<text x="${_bpFmt(c.bx + c.bw * 0.5)}" y="${_bpFmt(c.by + 9.5)}" fill="#e2e8f0" font-family="ui-monospace,monospace" font-size="8.5" font-weight="700" text-anchor="middle">${_bpEscXml(c.label)}</text>`,
  ].join('')).join('');
}

function _bpOrbitProj(yawRad, pitchRad) {
  const cy = Math.cos(yawRad), sy = Math.sin(yawRad);
  const cp = Math.cos(pitchRad), sp = Math.sin(pitchRad);
  return {
    mat: [
      cy, 0, -sy,
      -sy * sp, cp, -cy * sp,
      sy * cp, sp, cy * cp,
    ],
    dir: [sy * cp, sp, cy * cp],
  };
}

function _bpProjMatrices(opts = {}) {
  const hasOrbit = opts.yawDeg !== undefined || opts.pitchDeg !== undefined;
  const yawRad = hasOrbit ? (Number(opts.yawDeg ?? 38.96) * Math.PI) / 180 : 0.68;
  const pitchRad = hasOrbit ? (Math.max(-89, Math.min(89, Number(opts.pitchDeg ?? 26.36))) * Math.PI) / 180 : 0.46;
  return {
    top: { mat: [1, 0, 0, 0, 0, -1, 0, 1, 0], dir: [0, 1, 0] },
    bottom: { mat: [1, 0, 0, 0, 0, 1, 0, -1, 0], dir: [0, -1, 0] },
    front: { mat: [1, 0, 0, 0, 1, 0, 0, 0, 1], dir: [0, 0, 1] },
    back: { mat: [-1, 0, 0, 0, 1, 0, 0, 0, -1], dir: [0, 0, -1] },
    right: { mat: [0, 0, -1, 0, 1, 0, 1, 0, 0], dir: [1, 0, 0] },
    left: { mat: [0, 0, 1, 0, 1, 0, -1, 0, 0], dir: [-1, 0, 0] },
    iso: _bpOrbitProj(yawRad, pitchRad),
    iso_back: _bpOrbitProj(0.68 + Math.PI, 0.46),
  };
}

function _bpResolveSection(b, opts = {}) {
  const span = Math.max(b.sx, b.sy, b.sz, 100);
  const rimBand = Math.max(1.5, span * 0.008);
  if (opts.sectionY !== undefined && Number.isFinite(Number(opts.sectionY))) {
    return { enabled: true, y: Number(opts.sectionY), rimBand };
  }
  if (opts.sectionPct !== undefined && Number.isFinite(Number(opts.sectionPct))) {
    const pct = Math.max(1, Math.min(99.9, Number(opts.sectionPct)));
    const y = b.minY + (b.maxY - b.minY) * (pct / 100);
    return { enabled: true, y, rimBand };
  }
  return null;
}

function _bpResolveDims(opts = {}) {
  const isFast = opts.detail === 'fast';
  const defW = isFast ? 960 : 1200;
  const defH = isFast ? 640 : 800;
  return {
    W: Math.max(320, Math.round(opts.width || defW)),
    H: Math.max(240, Math.round(opts.height || defH)),
  };
}

function _bpSolidAabb(s) {
  const v = s?.verts;
  if (!v || v.length < 3) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return null;
  return [minX, minY, minZ, maxX, maxY, maxZ];
}

function _bpPointToAabbDist2(px, py, pz, bb) {
  const dx = px < bb[0] ? bb[0] - px : (px > bb[3] ? px - bb[3] : 0);
  const dy = py < bb[1] ? bb[1] - py : (py > bb[4] ? py - bb[4] : 0);
  const dz = pz < bb[2] ? bb[2] - pz : (pz > bb[5] ? pz - bb[5] : 0);
  return dx * dx + dy * dy + dz * dz;
}

function _bpNormalizeFeaMembers(s) {
  const raw = s?.feaMembers !== undefined ? s.feaMembers : s?.feaMember;
  if (raw === undefined || raw === null) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

function _bpBuildFeaMap(input, parts, opts) {
  const hasFea = !!(input?.fea?.ok && input.fea.members?.length);
  let feaByName = null;
  let matchedExactCount = 0;
  let matchedFeaCount = 0;
  let feaLegendRight = 'YIELD';
  if (hasFea) {
    const envMembers = input?.feaEnvelopes?.members || input?.fea?.envelopes?.members || null;
    const envByName = Array.isArray(envMembers) && envMembers.length > 0
      ? new Map(envMembers.map((em) => [em.name, em]))
      : null;
    const memberUtil = (m) => {
      let u = m.peakUtilization || 0;
      const em = envByName?.get(m.name);
      if (em) {
        const eu = m.fy > 0 && Number.isFinite(em.peakVmStress)
          ? (em.peakVmStress / m.fy)
          : (em.minSafetyFactor > 0 ? 1 / em.minSafetyFactor : 0);
        if (eu > u) u = eu;
      }
      return u;
    };
    const maxU = Math.max(0.01, ...input.fea.members.map(memberUtil));
    let peakMpa = 0;
    for (const m of input.fea.members) {
      const vm = Number(m.peakVmStress || 0);
      if (vm > peakMpa) peakMpa = vm;
      const em = envByName?.get(m.name);
      if (em && Number.isFinite(em.peakVmStress) && em.peakVmStress > peakMpa) {
        peakMpa = em.peakVmStress;
      }
    }
    const scaleU = maxU < 0.75 ? 1.0 / maxU : 1.0;
    const envTag = envByName ? ' ENV' : '';
    if (scaleU > 1.0) {
      if (maxU < 0.25) {
        feaLegendRight = `${(maxU * 100).toFixed(maxU < 0.1 ? 1 : 0)}% FY${envTag}`;
      } else if (peakMpa > 0) {
        feaLegendRight = `${Math.round(peakMpa)}MPA${envTag}`;
      } else {
        feaLegendRight = `${Math.round(maxU * 100)}% FY${envTag}`;
      }
    } else {
      feaLegendRight = `YIELD${envTag}`;
    }
    feaByName = new Map();
    const rawUtilByMember = new Map();
    for (const m of input.fea.members) {
      const u = memberUtil(m);
      const prev = rawUtilByMember.get(m.name);
      const best = prev === undefined || u > prev ? u : prev;
      rawUtilByMember.set(m.name, best);
      feaByName.set(m.name, { util: Math.min(1, best * scaleU) });
    }
    const explicitSolidNames = new Set();
    for (const s of parts) {
      if (s?.role === 'keepout') continue;
      const linked = _bpNormalizeFeaMembers(s);
      if (linked.length > 0) {
        let found = false;
        let peakU = 0;
        for (const mName of linked) {
          if (rawUtilByMember.has(mName)) {
            const u = rawUtilByMember.get(mName);
            if (!found || u > peakU) peakU = u;
            found = true;
          }
        }
        if (found) {
          feaByName.set(s.name, { util: Math.min(1, peakU * scaleU) });
          explicitSolidNames.add(s.name);
          matchedExactCount++;
          continue;
        }
      }
      if (!explicitSolidNames.has(s.name) && feaByName.has(s.name)) {
        matchedExactCount++;
      }
    }
    matchedFeaCount = matchedExactCount;
    if (opts.colorBy === 'fea' && matchedExactCount === 0) {
      const membersWithPos = input.fea.members.filter((m) => Array.isArray(m.stations) && m.stations.length > 0);
      if (membersWithPos.length > 0) {
        for (const s of parts) {
          if (s?.role === 'keepout') continue;
          const nm = String(s.name || '');
          if (
            nm === 'wet_soil_bed' ||
            nm === 'water_surface' ||
            nm === 'birch_benchtop' ||
            nm === 'birch_lower_shelf' ||
            nm.startsWith('deck_') ||
            s.material === 'Wet Soil' ||
            s.material === 'Water' ||
            s.material === 'Baltic Birch Ply'
          ) {
            continue;
          }
          const bb = _bpSolidAabb(s);
          if (!bb) continue;
          let nearMaxU = -1;
          let bestDist2 = Infinity;
          let bestU = 0;
          for (const m of membersWithPos) {
            let mDist2 = Infinity;
            for (const st of m.stations) {
              const p = st?.pos;
              if (!p || p.length < 3) continue;
              const d2 = _bpPointToAabbDist2(p[0], p[1], p[2], bb);
              if (d2 < mDist2) mDist2 = d2;
              if (mDist2 === 0) break;
            }
            const u = memberUtil(m);
            if (mDist2 <= 1600 && u > nearMaxU) nearMaxU = u;
            if (mDist2 < bestDist2 || (mDist2 === bestDist2 && u > bestU)) {
              bestDist2 = mDist2;
              bestU = u;
            }
          }
          const chosenU = nearMaxU >= 0 ? nearMaxU : bestU;
          feaByName.set(s.name, { util: Math.min(1, chosenU * scaleU) });
          matchedFeaCount++;
        }
      }
    }
  }
  const isWoodDefault = input?.domain === 'wood' || input?.domain === 'wood_frame';
  const colorByFea = opts.colorBy === 'fea'
    ? matchedFeaCount > 0
    : (opts.colorBy === undefined && !opts.pose && !isWoodDefault && matchedExactCount > 0);
  return { feaByName, colorByFea, feaLegendRight };
}

function _bpColorSuffix(colorBy, useFea) {
  if (colorBy === 'overhang') return ' (OVERHANG DFM)';
  if (colorBy === 'mold_draft') return ' (MOLD DRAFT)';
  if (colorBy === 'part') return ' (PARTS)';
  if (useFea) return ' (FEA)';
  return '';
}

function _bpDimH(x0, x1, y, label) {
  const mx = (x0 + x1) * 0.5;
  const pillW = Math.max(56, Math.ceil(String(label).length * 6.4 + 10));
  const half = pillW === 56 ? '28' : _bpFmt(pillW * 0.5);
  return [
    `<line x1="${_bpFmt(x0)}" y1="${_bpFmt(y)}" x2="${_bpFmt(x1)}" y2="${_bpFmt(y)}" stroke="#38bdf8" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`,
    `<line x1="${_bpFmt(x0)}" y1="${_bpFmt(y - 6)}" x2="${_bpFmt(x0)}" y2="${_bpFmt(y + 6)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<line x1="${_bpFmt(x1)}" y1="${_bpFmt(y - 6)}" x2="${_bpFmt(x1)}" y2="${_bpFmt(y + 6)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<rect x="${_bpFmt(mx - Number(half))}" y="${_bpFmt(y - 8)}" width="${pillW}" height="14" rx="2" fill="#0b0e14"/>`,
    `<text x="${_bpFmt(mx)}" y="${_bpFmt(y + 3)}" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${_bpEscXml(label)}</text>`,
  ].join('');
}

function _bpDimV(x, y0, y1, label) {
  const my = (y0 + y1) * 0.5;
  const pillW = Math.max(56, Math.ceil(String(label).length * 6.4 + 10));
  const half = pillW === 56 ? '28' : _bpFmt(pillW * 0.5);
  return [
    `<line x1="${_bpFmt(x)}" y1="${_bpFmt(y0)}" x2="${_bpFmt(x)}" y2="${_bpFmt(y1)}" stroke="#38bdf8" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`,
    `<line x1="${_bpFmt(x - 6)}" y1="${_bpFmt(y0)}" x2="${_bpFmt(x + 6)}" y2="${_bpFmt(y0)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<line x1="${_bpFmt(x - 6)}" y1="${_bpFmt(y1)}" x2="${_bpFmt(x + 6)}" y2="${_bpFmt(y1)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<g transform="translate(${_bpFmt(x)},${_bpFmt(my)}) rotate(-90)">`,
    `<rect x="-${half}" y="-8" width="${pillW}" height="14" rx="2" fill="#0b0e14"/>`,
    `<text x="0" y="3" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${_bpEscXml(label)}</text>`,
    `</g>`,
  ].join('');
}

function _bpRoundMm(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  if (Math.abs(v) < 100 && Math.abs(v - Math.round(v)) >= 0.05) {
    return Number(v.toFixed(1));
  }
  return Math.round(v + 1e-9);
}

function _bpResolveUnits(opts = {}) {
  const raw = opts?.units;
  const units = raw === 'in_frac' || raw === 'both' ? raw : 'mm';
  const denomRaw = Number(opts?.fractionDenom);
  const denom = Number.isFinite(denomRaw) && denomRaw >= 2 ? Math.round(denomRaw) : 16;
  return { units, denom };
}

function _bpFmtDim(v, units, denom, png = false) {
  if (units === 'in_frac') return formatInchesFrac(v, denom);
  if (units === 'both') return `${_bpRoundMm(v)}mm (${formatInchesFrac(v, denom)})`;
  return png ? `${_bpRoundMm(v)} MM` : `${_bpRoundMm(v)} mm`;
}

function _bpFmtHeaderUnits(units, denom) {
  if (units === 'in_frac') return `Y-UP IN (1/${denom})`;
  if (units === 'both') return `Y-UP MM / IN (1/${denom})`;
  return 'Y-UP MM';
}

function _bpFmtEnvelope(b, units, denom, png = false) {
  if (units === 'in_frac') {
    const sep = png ? 'X' : ' × ';
    return ['ENVELOPE (IN)', `${formatInchesFrac(b.sx, denom)}${sep}${formatInchesFrac(b.sy, denom)}${sep}${formatInchesFrac(b.sz, denom)}`];
  }
  if (units === 'both') {
    const mmPart = png
      ? `${_bpRoundMm(b.sx)}X${_bpRoundMm(b.sy)}X${_bpRoundMm(b.sz)}`
      : `${_bpRoundMm(b.sx)} × ${_bpRoundMm(b.sy)} × ${_bpRoundMm(b.sz)}`;
    const inPart = png
      ? `${formatInchesFrac(b.sx, denom)}X${formatInchesFrac(b.sy, denom)}X${formatInchesFrac(b.sz, denom)}`
      : `${formatInchesFrac(b.sx, denom)} × ${formatInchesFrac(b.sy, denom)} × ${formatInchesFrac(b.sz, denom)}`;
    return ['ENVELOPE (MM/IN)', `${mmPart} (${inPart})`];
  }
  return png
    ? ['ENVELOPE (MM)', `${_bpRoundMm(b.sx)}X${_bpRoundMm(b.sy)}X${_bpRoundMm(b.sz)}`]
    : ['ENVELOPE (mm)', `${_bpRoundMm(b.sx)} × ${_bpRoundMm(b.sy)} × ${_bpRoundMm(b.sz)}`];
}

function _bpFmtMaxDisp(input, units, png = false) {
  const d = input.fea.summary.maxDisp;
  const v = Number.isFinite(d) ? d : 0;
  const limit = input.review?.goals?.maxDeflectionMm ?? input.metrics?.deflectionLimitMm;
  const inch = formatCompared(v / 25.4, limit / 25.4, 3) + '"';
  if (units === 'in_frac') return inch;
  const mm = formatCompared(v, limit);
  if (units === 'both') return png ? `${mm}MM (${inch})` : `${mm} mm (${inch})`;
  return png ? `${mm} MM` : `${mm} mm`;
}

function _bpRingArea2D(pts) {
  let sum = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    sum += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  }
  return sum * 0.5;
}

function _bpPointInRing2D(px, pz, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], zi = pts[i][1];
    const xj = pts[j][0], zj = pts[j][1];
    const hit = ((zi > pz) !== (zj > pz)) && (px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-30) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}

function _bpBuildSectionCaps(parts, section, polyApi = null) {
  if (!section || !section.enabled) return [];
  const caps = [];
  const yCap = section.y - 0.02;
  for (const s of parts) {
    if (s?.role === 'keepout') continue;
    const v = s.verts;
    if (!v || v.length < 9 || typeof s.sliceLayer !== 'function') continue;
    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < v.length; i += 3) {
      if (v[i] < minY) minY = v[i];
      if (v[i] > maxY) maxY = v[i];
    }
    if (section.y <= minY + 1e-4 || section.y >= maxY - 1e-4) continue;
    const earcutFn = polyApi?.earcut || s.constructor?._earcut;
    if (typeof earcutFn !== 'function') continue;
    try {
      const ld = s.sliceLayer({ layerY: section.y, wallLoops: 0, infillPct: 0, isSolidSkin: false });
      const rings = Array.isArray(ld?.rings) ? ld.rings : [];
      const outers = rings
        .filter((rg) => rg.kind === 0 && Array.isArray(rg.points) && rg.points.length >= 3)
        .map((rg) => ({ pts: rg.points, area: Math.abs(_bpRingArea2D(rg.points)), holes: [] }))
        .filter((o) => o.area > 1e-3);
      if (outers.length === 0) continue;
      const holes = rings.filter((rg) => rg.kind === 1 && Array.isArray(rg.points) && rg.points.length >= 3);
      for (const h of holes) {
        const hx = h.points[0][0], hz = h.points[0][1];
        let best = null;
        for (const o of outers) {
          if (_bpPointInRing2D(hx, hz, o.pts) && (!best || o.area < best.area)) best = o;
        }
        if (best) best.holes.push(h.points);
      }
      const capVerts = [];
      const capTris = [];
      for (const o of outers) {
        const coords = [];
        const holeIndices = [];
        const vOff = Math.floor(capVerts.length / 3);
        for (const pt of o.pts) {
          coords.push(pt[0], pt[1]);
          capVerts.push(pt[0], yCap, pt[1]);
        }
        for (const hp of o.holes) {
          holeIndices.push(Math.floor(coords.length / 2));
          for (const pt of hp) {
            coords.push(pt[0], pt[1]);
            capVerts.push(pt[0], yCap, pt[1]);
          }
        }
        const idx = earcutFn(coords, holeIndices.length > 0 ? holeIndices : null, 2);
        for (let k = 0; k + 2 < idx.length; k += 3) {
          const i0 = vOff + idx[k];
          const i1 = vOff + idx[k + 1];
          const i2 = vOff + idx[k + 2];
          const x0 = capVerts[i0 * 3], z0 = capVerts[i0 * 3 + 2];
          const x1 = capVerts[i1 * 3], z1 = capVerts[i1 * 3 + 2];
          const x2 = capVerts[i2 * 3], z2 = capVerts[i2 * 3 + 2];
          const crossY = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
          if (crossY < 0) capTris.push(i0, i2, i1);
          else capTris.push(i0, i1, i2);
        }
      }
      if (capTris.length === 0) continue;
      const bc = s.color || [0.68, 0.72, 0.78];
      const capColor = [
        0.78 * 0.94 + 0.22 * bc[0],
        0.78 * 0.54 + 0.22 * bc[1],
        0.78 * 0.14 + 0.22 * bc[2],
      ];
      caps.push({
        name: `${s.name || 'part'}__cutcap`,
        verts: new Float64Array(capVerts),
        tris: new Uint32Array(capTris),
        color: capColor,
      });
    } catch {
      // Skip parts whose slice contour fails cleanly without aborting the blueprint render.
    }
  }
  return caps;
}

function _bpAabbEdges(v) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return [];
  const c = [
    [minX, minY, minZ], [maxX, minY, minZ], [maxX, maxY, minZ], [minX, maxY, minZ],
    [minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ],
  ];
  const pairs = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  return pairs.map(([a, b]) => [c[a][0], c[a][1], c[a][2], c[b][0], c[b][1], c[b][2]]);
}

function _bpExtractWireEdges(solid, creaseDeg = 20) {
  const v = solid?.verts;
  const t = solid?.tris;
  if (!v || v.length < 3) return [];
  if (!t || t.length < 3) return _bpAabbEdges(v);
  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);
  const edgeMap = new Map();
  const keyOf = (x, y, z) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
  const nVerts = Math.floor(v.length / 3);
  for (let i = 0; i + 2 < t.length; i += 3) {
    const ia = t[i], ib = t[i + 1], ic = t[i + 2];
    if (ia >= nVerts || ib >= nVerts || ic >= nVerts) continue;
    const ax = v[ia * 3], ay = v[ia * 3 + 1], az = v[ia * 3 + 2];
    const bx = v[ib * 3], by = v[ib * 3 + 1], bz = v[ib * 3 + 2];
    const cx = v[ic * 3], cy = v[ic * 3 + 1], cz = v[ic * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const wx = cx - ax, wy = cy - ay, wz = cz - az;
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-10) continue;
    const unx = nx / nLen, uny = ny / nLen, unz = nz / nLen;
    const pts = [[ax, ay, az], [bx, by, bz], [cx, cy, cz]];
    const keys = [keyOf(ax, ay, az), keyOf(bx, by, bz), keyOf(cx, cy, cz)];
    for (let e = 0; e < 3; e++) {
      const p0 = pts[e];
      const p1 = pts[(e + 1) % 3];
      const k0 = keys[e];
      const k1 = keys[(e + 1) % 3];
      if (k0 === k1) continue;
      const eKey = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
      let rec = edgeMap.get(eKey);
      if (!rec) {
        rec = { ax: p0[0], ay: p0[1], az: p0[2], bx: p1[0], by: p1[1], bz: p1[2], n0x: unx, n0y: uny, n0z: unz, count: 1, sharp: false };
        edgeMap.set(eKey, rec);
      } else {
        rec.count++;
        if (!rec.sharp) {
          const dot = rec.n0x * unx + rec.n0y * uny + rec.n0z * unz;
          if (dot < cosThresh || rec.count >= 3) rec.sharp = true;
        }
      }
    }
  }
  const out = [];
  for (const rec of edgeMap.values()) {
    if (rec.count === 1 || rec.sharp) {
      out.push([rec.ax, rec.ay, rec.az, rec.bx, rec.by, rec.bz]);
    }
  }
  if (out.length === 0) return _bpAabbEdges(v);
  if (out.length > 600) {
    out.sort((e1, e2) => {
      const d1 = (e1[3] - e1[0]) ** 2 + (e1[4] - e1[1]) ** 2 + (e1[5] - e1[2]) ** 2;
      const d2 = (e2[3] - e2[0]) ** 2 + (e2[4] - e2[1]) ** 2 + (e2[5] - e2[2]) ** 2;
      return d2 - d1;
    });
    return out.slice(0, 600);
  }
  return out;
}

function _bpPanelProjector(allParts, box, pad = 42) {
  const [m00, m01, m02, m10, m11, m12] = box.mat;
  let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
  for (const s of allParts) {
    const v = s?.verts;
    if (!v) continue;
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      const px = m00 * x + m01 * y + m02 * z;
      const py = m10 * x + m11 * y + m12 * z;
      if (px < pMinX) pMinX = px; if (px > pMaxX) pMaxX = px;
      if (py < pMinY) pMinY = py; if (py > pMaxY) pMaxY = py;
    }
  }
  if (!Number.isFinite(pMinX)) {
    pMinX = -50; pMaxX = 50; pMinY = -50; pMaxY = 50;
  }
  const pw = Math.max(20, Math.round(box.w - 2));
  const ph = Math.max(20, Math.round(box.h - 2));
  const boxW = pw + 2;
  const boxH = ph + 2;
  const iw = Math.max(20, boxW - pad * 2);
  const ih = Math.max(20, boxH - pad * 2);
  const spanX = Math.max(1e-3, pMaxX - pMinX);
  const spanY = Math.max(1e-3, pMaxY - pMinY);
  const scale = Math.min(iw / spanX, ih / spanY);
  const lx = boxW * 0.5 - ((pMinX + pMaxX) * 0.5) * scale;
  const ly = boxH * 0.5 + ((pMinY + pMaxY) * 0.5) * scale;
  const projectPt = (x, y, z) => {
    const px = m00 * x + m01 * y + m02 * z;
    const py = m10 * x + m11 * y + m12 * z;
    return [box.x + lx + px * scale, box.y + ly - py * scale];
  };
  return { projectPt, scale, lx, ly, boxW, boxH, pw, ph };
}

function _bpProjectPartsRect(targetParts, proj) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of targetParts) {
    const v = s?.verts;
    if (!v) continue;
    for (let i = 0; i < v.length; i += 3) {
      const [sx, sy] = proj.projectPt(v[i], v[i + 1], v[i + 2]);
      if (sx < x0) x0 = sx; if (sx > x1) x1 = sx;
      if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
    }
  }
  if (!Number.isFinite(x0)) return null;
  return { x0, y0, x1, y1 };
}

function _bpClipSegment2D(x0, y0, x1, y1, xmin, ymin, xmax, ymax) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, x0 - xmin],
    [dx, xmax - x0],
    [-dy, y0 - ymin],
    [dy, ymax - y0],
  ];
  for (let i = 0; i < 4; i++) {
    const p = checks[i][0];
    const q = checks[i][1];
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
}

function _bpDrawDashedLine(drawLine, x0, y0, x1, y1, clip, rgb, dashLen = 6, gapLen = 4) {
  const seg = _bpClipSegment2D(x0, y0, x1, y1, clip[0], clip[1], clip[2], clip[3]);
  if (!seg) return;
  const [sx0, sy0, sx1, sy1] = seg;
  const dx = sx1 - sx0;
  const dy = sy1 - sy0;
  const len = Math.hypot(dx, dy);
  if (len < 0.75) return;
  const step = dashLen + gapLen;
  const ux = dx / len;
  const uy = dy / len;
  let d = 0;
  while (d < len) {
    const dEnd = Math.min(len, d + dashLen);
    drawLine(sx0 + ux * d, sy0 + uy * d, sx0 + ux * dEnd, sy0 + uy * dEnd, rgb);
    d += step;
  }
}

function _bpEdgeKey(x0, y0, z0, x1, y1, z1) {
  const k0 = `${Math.round(x0 * 1000)},${Math.round(y0 * 1000)},${Math.round(z0 * 1000)}`;
  const k1 = `${Math.round(x1 * 1000)},${Math.round(y1 * 1000)},${Math.round(z1 * 1000)}`;
  return k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
}

function _bpExtractSilhouetteEdges(solid, viewDir, skipKeys = null) {
  const v = solid?.verts;
  const t = solid?.tris;
  if (!v || v.length < 3 || !t || t.length < 3) return [];
  let dvx = 0, dvy = 0, dvz = 1;
  if (Array.isArray(viewDir) && viewDir.length === 3) {
    const dLen = Math.hypot(viewDir[0], viewDir[1], viewDir[2]);
    if (dLen > 1e-10) {
      dvx = viewDir[0] / dLen;
      dvy = viewDir[1] / dLen;
      dvz = viewDir[2] / dLen;
    }
  }
  const keyOf = (x, y, z) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
  const edgeMap = new Map();
  const nVerts = Math.floor(v.length / 3);
  for (let i = 0; i + 2 < t.length; i += 3) {
    const ia = t[i], ib = t[i + 1], ic = t[i + 2];
    if (ia >= nVerts || ib >= nVerts || ic >= nVerts) continue;
    const ax = v[ia * 3], ay = v[ia * 3 + 1], az = v[ia * 3 + 2];
    const bx = v[ib * 3], by = v[ib * 3 + 1], bz = v[ib * 3 + 2];
    const cx = v[ic * 3], cy = v[ic * 3 + 1], cz = v[ic * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const wx = cx - ax, wy = cy - ay, wz = cz - az;
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-10) continue;
    const dot = (nx * dvx + ny * dvy + nz * dvz) / nLen;
    const sign = dot > 1e-6 ? 1 : (dot < -1e-6 ? -1 : 0);
    if (sign === 0) continue;
    const pts = [[ax, ay, az], [bx, by, bz], [cx, cy, cz]];
    const keys = [keyOf(ax, ay, az), keyOf(bx, by, bz), keyOf(cx, cy, cz)];
    for (let e = 0; e < 3; e++) {
      const p0 = pts[e];
      const p1 = pts[(e + 1) % 3];
      const k0 = keys[e];
      const k1 = keys[(e + 1) % 3];
      if (k0 === k1) continue;
      const eKey = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
      if (skipKeys && skipKeys.has(eKey)) continue;
      let rec = edgeMap.get(eKey);
      if (!rec) {
        rec = { ax: p0[0], ay: p0[1], az: p0[2], bx: p1[0], by: p1[1], bz: p1[2], hasFront: sign > 0, hasBack: sign < 0 };
        edgeMap.set(eKey, rec);
      } else {
        if (sign > 0) rec.hasFront = true;
        if (sign < 0) rec.hasBack = true;
      }
    }
  }
  const out = [];
  for (const rec of edgeMap.values()) {
    if (rec.hasFront && rec.hasBack) {
      out.push([rec.ax, rec.ay, rec.az, rec.bx, rec.by, rec.bz]);
    }
  }
  if (out.length > 600) {
    out.sort((e1, e2) => {
      const d1 = (e1[3] - e1[0]) ** 2 + (e1[4] - e1[1]) ** 2 + (e1[5] - e1[2]) ** 2;
      const d2 = (e2[3] - e2[0]) ** 2 + (e2[4] - e2[1]) ** 2 + (e2[5] - e2[2]) ** 2;
      return d2 - d1;
    });
    return out.slice(0, 600);
  }
  return out;
}

function _bpRenderKeepoutWireOps(keepoutParts, allParts, box, drawLine, pad = 42, rgb = [56, 189, 248], edgeCache = null) {
  if (!keepoutParts || keepoutParts.length === 0) return;
  const proj = _bpPanelProjector(allParts, box, pad);
  const viewDir = box.dir || [0, 0, 1];
  const clip = [box.x + 2, box.y + 2, box.x + box.w - 2, box.y + box.h - 2];
  for (const s of keepoutParts) {
    let edges = edgeCache ? edgeCache.get(s) : null;
    if (!edges) {
      edges = _bpExtractWireEdges(s, 20);
      if (edgeCache) edgeCache.set(s, edges);
    }
    const skipKeys = new Set();
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      skipKeys.add(_bpEdgeKey(e[0], e[1], e[2], e[3], e[4], e[5]));
    }
    const silEdges = _bpExtractSilhouetteEdges(s, viewDir, skipKeys);
    const allEdges = silEdges.length > 0 ? edges.concat(silEdges) : edges;
    for (let i = 0; i < allEdges.length; i++) {
      const e = allEdges[i];
      const [px0, py0] = proj.projectPt(e[0], e[1], e[2]);
      const [px1, py1] = proj.projectPt(e[3], e[4], e[5]);
      _bpDrawDashedLine(drawLine, px0, py0, px1, py1, clip, rgb, 6, 4);
    }
  }
}

function _bpConvexHull2D(pts) {
  if (pts.length <= 3) return pts;
  const sorted = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const p of sorted) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
    lo.push(p);
  }
  const hi = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop();
    hi.push(p);
  }
  lo.pop();
  hi.pop();
  return lo.concat(hi);
}

function _bpRenderKeepoutSvg(keepoutParts, allParts, box, pad = 42, edgeCache = null) {
  if (!keepoutParts || keepoutParts.length === 0) return '';
  const proj = _bpPanelProjector(allParts, box, pad);
  const viewDir = box.dir || [0, 0, 1];
  const [vx, vy, vz] = viewDir;
  const chunks = [];
  for (const s of keepoutParts) {
    const v = s?.verts;
    const t = s?.tris;
    if (v && t && t.length >= 3) {
      const nTris = Math.floor(t.length / 3);
      if (nTris <= 300) {
        const nVerts = Math.floor(v.length / 3);
        for (let i = 0; i + 2 < t.length; i += 3) {
          const ia = t[i], ib = t[i + 1], ic = t[i + 2];
          if (ia >= nVerts || ib >= nVerts || ic >= nVerts) continue;
          const ax = v[ia * 3], ay = v[ia * 3 + 1], az = v[ia * 3 + 2];
          const bx = v[ib * 3], by = v[ib * 3 + 1], bz = v[ib * 3 + 2];
          const cx = v[ic * 3], cy = v[ic * 3 + 1], cz = v[ic * 3 + 2];
          const ux = bx - ax, uy = by - ay, uz = bz - az;
          const wx = cx - ax, wy = cy - ay, wz = cz - az;
          const nx = uy * wz - uz * wy;
          const ny = uz * wx - ux * wz;
          const nz = ux * wy - uy * wx;
          if (nx * vx + ny * vy + nz * vz <= 0) continue;
          const [p0x, p0y] = proj.projectPt(ax, ay, az);
          const [p1x, p1y] = proj.projectPt(bx, by, bz);
          const [p2x, p2y] = proj.projectPt(cx, cy, cz);
          chunks.push(`<polygon points="${_bpFmt(p0x)},${_bpFmt(p0y)} ${_bpFmt(p1x)},${_bpFmt(p1y)} ${_bpFmt(p2x)},${_bpFmt(p2y)}" fill="#38bdf8" fill-opacity="0.06"/>`);
        }
      } else {
        const pts = [];
        const step = Math.max(1, Math.floor(v.length / 3 / 400)) * 3;
        for (let i = 0; i + 2 < v.length; i += step) {
          pts.push(proj.projectPt(v[i], v[i + 1], v[i + 2]));
        }
        const hull = _bpConvexHull2D(pts);
        if (hull.length >= 3) {
          const ptsAttr = hull.map(([hx, hy]) => `${_bpFmt(hx)},${_bpFmt(hy)}`).join(' ');
          chunks.push(`<polygon points="${ptsAttr}" fill="#38bdf8" fill-opacity="0.06"/>`);
        }
      }
    }
    let edges = edgeCache ? edgeCache.get(s) : null;
    if (!edges) {
      edges = _bpExtractWireEdges(s, 20);
      if (edgeCache) edgeCache.set(s, edges);
    }
    const skipKeys = new Set();
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      skipKeys.add(_bpEdgeKey(e[0], e[1], e[2], e[3], e[4], e[5]));
    }
    const silEdges = _bpExtractSilhouetteEdges(s, viewDir, skipKeys);
    const allEdges = silEdges.length > 0 ? edges.concat(silEdges) : edges;
    for (let i = 0; i < allEdges.length; i++) {
      const e = allEdges[i];
      const [px0, py0] = proj.projectPt(e[0], e[1], e[2]);
      const [px1, py1] = proj.projectPt(e[3], e[4], e[5]);
      chunks.push(`<line x1="${_bpFmt(px0)}" y1="${_bpFmt(py0)}" x2="${_bpFmt(px1)}" y2="${_bpFmt(py1)}" stroke="#38bdf8" stroke-dasharray="5,3" stroke-width="1" stroke-opacity="0.82"/>`);
    }
  }
  return chunks.join('');
}

function _bpExtractPorts(input, opts = {}) {
  const raw = (opts?.ports !== undefined && opts?.ports !== null) ? opts.ports : input?.ports;
  if (!raw || typeof raw !== 'object') return [];
  const entries = [];
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      entries.push([`PORT_${i + 1}`, raw[i]]);
    }
  } else {
    const proto = Object.getPrototypeOf(raw);
    if (proto !== Object.prototype && proto !== null) return [];
    for (const [k, v] of Object.entries(raw)) {
      entries.push([k, v]);
    }
  }
  const readVec3 = (v) => {
    if (!v || (!Array.isArray(v) && !ArrayBuffer.isView(v)) || v.length < 3) return null;
    const x = Number(v[0]);
    const y = Number(v[1]);
    const z = Number(v[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    return [x, y, z];
  };
  const pickUnit = (cands) => {
    for (let i = 0; i < cands.length; i++) {
      const v = readVec3(cands[i]);
      if (!v) continue;
      const len = Math.hypot(v[0], v[1], v[2]);
      if (len > 1e-9 && Number.isFinite(len)) {
        return [v[0] / len, v[1] / len, v[2] / len];
      }
    }
    return [0, 1, 0];
  };
  const out = [];
  for (let i = 0; i < entries.length; i++) {
    const [fallbackName, p] = entries[i];
    if (!p || typeof p !== 'object') continue;
    const origin = readVec3(p.origin) || readVec3(p.frame?.origin);
    if (!origin) continue;
    const axis = pickUnit([p.axis, p.frame?.zAxis, p.normal, p.frame?.yAxis]);
    const name = (typeof p.name === 'string' && p.name.trim()) ? p.name.trim() : String(fallbackName || `PORT_${i + 1}`);
    const key = String(fallbackName || name);
    const kind = (typeof p.kind === 'string' && p.kind.trim()) ? p.kind.trim() : 'generic';
    out.push({ name, key, origin, axis, kind });
  }
  return out;
}

function _bpRectOverlaps(a, b, pad = 2) {
  return (
    a.x < b.x + b.w + pad
    && a.x + a.w + pad > b.x
    && a.y < b.y + b.h + pad
    && a.y + a.h + pad > b.y
  );
}

function _bpPortLabelText(name, extraCount = 0, isPng = false) {
  const raw = String(name || 'PORT').toUpperCase();
  const suffix = extraCount > 0 ? ` (+${extraCount})` : '';
  const maxTotal = 20;
  const maxBase = Math.max(4, maxTotal - suffix.length);
  const ell = isPng ? '.' : '…';
  const base = raw.length > maxBase ? `${raw.slice(0, maxBase - 1)}${ell}` : raw;
  return `${base}${suffix}`;
}

function _bpPortLabelPriority(entry) {
  const key = String(entry?.key ?? entry ?? '');
  const name = String(entry?.name ?? entry ?? '');
  const hasDot = key.includes('.');
  return [hasDot ? 1 : 0, name.length, name];
}

function _bpComparePortPriority(a, b) {
  const pa = _bpPortLabelPriority(a);
  const pb = _bpPortLabelPriority(b);
  if (pa[0] !== pb[0]) return pa[0] - pb[0];
  if (pa[1] !== pb[1]) return pa[1] - pb[1];
  return pa[2] < pb[2] ? -1 : (pa[2] > pb[2] ? 1 : 0);
}

function _bpLayoutPortLabels(ports, proj, arrowLen, box, layoutOpts = {}) {
  const isPng = Boolean(layoutOpts.isPng);
  const pillH = isPng ? 11 : 12;
  const minX = box.x + (isPng ? 4 : 4);
  const maxX = box.x + box.w - (isPng ? 4 : 4);
  const minY = box.y + 20;
  const maxY = box.y + box.h - 22 - (Number(layoutOpts.bottomLift) || 0);

  const measureW = (txt) => (isPng ? (_bpTextWidth(txt, 1) + 6) : Math.max(24, txt.length * 5.4 + 8));

  const occupied = [];
  if (layoutOpts.panelLabel) {
    const lbl = String(layoutOpts.panelLabel);
    const hw = (isPng ? _bpTextWidth(lbl, 1) : lbl.length * 6.4) + 14;
    occupied.push({ x: box.x + 4, y: box.y + 4, w: hw, h: 16 });
  }
  if (layoutOpts.legend) {
    const lift = Number(layoutOpts.bottomLift) || 0;
    const ly = box.y + box.h - 24 - lift;
    if (layoutOpts.hasKeepouts) {
      occupied.push({ x: box.x + 4, y: ly, w: 78, h: 18 });
    }
    const px = layoutOpts.hasKeepouts ? box.x + 82 : box.x + 4;
    occupied.push({ x: px, y: ly, w: 62, h: 18 });
    if (layoutOpts.rightLegendW > 0) {
      occupied.push({ x: box.x + box.w - layoutOpts.rightLegendW - 6, y: ly - 4, w: layoutOpts.rightLegendW + 6, h: 22 });
    }
  }
  if (layoutOpts.dims && layoutOpts.dimRect) {
    const dr = layoutOpts.dimRect;
    const hStr = String(layoutOpts.dims[0] || '');
    const vStr = String(layoutOpts.dims[1] || '');
    if (hStr) {
      const dw = (isPng ? _bpTextWidth(hStr, 1) : hStr.length * 5.8) + 16;
      const hy = Math.max(box.y + 28, dr.y0 - 16);
      occupied.push({ x: (dr.x0 + dr.x1) * 0.5 - dw * 0.5, y: hy - 8, w: dw, h: 16 });
    }
    if (vStr) {
      const dw = (isPng ? _bpTextWidth(vStr, 1) : vStr.length * 5.8) + 16;
      const vx = isPng
        ? Math.round(dr.x1 + 24)
        : Math.min(box.x + box.w - 16, dr.x1 + 18);
      occupied.push({ x: vx - dw * 0.5, y: (dr.y0 + dr.y1) * 0.5 - 8, w: dw, h: 16 });
    }
  }

  // Project every port (arrows/crosshairs are always drawn for every port).
  const projected = [];
  for (let i = 0; i < ports.length; i++) {
    const p = ports[i];
    const [ox, oy] = proj.projectPt(p.origin[0], p.origin[1], p.origin[2]);
    const [tx, ty] = proj.projectPt(
      p.origin[0] + p.axis[0] * arrowLen,
      p.origin[1] + p.axis[1] * arrowLen,
      p.origin[2] + p.axis[2] * arrowLen,
    );
    if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(tx) || !Number.isFinite(ty)) continue;
    const dx = tx - ox;
    const dy = ty - oy;
    const len = Math.hypot(dx, dy);
    const ux = len > 2.5 ? dx / len : 1;
    const uy = len > 2.5 ? dy / len : 0;
    projected.push({ p, ox, oy, tx, ty, dx, dy, len, ux, uy });
  }

  // Collapse co-located anchors (within 6 px) into a single label cluster.
  const clusters = [];
  for (let i = 0; i < projected.length; i++) {
    const item = projected[i];
    let target = null;
    for (let c = 0; c < clusters.length; c++) {
      if (Math.hypot(item.ox - clusters[c].ox, item.oy - clusters[c].oy) <= 6) {
        target = clusters[c];
        break;
      }
    }
    if (!target) {
      target = {
        ox: item.ox,
        oy: item.oy,
        tx: item.tx,
        ty: item.ty,
        len: item.len,
        ux: item.ux,
        uy: item.uy,
        names: [{ name: item.p.name || 'PORT', key: item.p.key || item.p.name || 'PORT' }],
      };
      clusters.push(target);
    } else {
      target.names.push({ name: item.p.name || 'PORT', key: item.p.key || item.p.name || 'PORT' });
      if (item.len > target.len) {
        target.tx = item.tx;
        target.ty = item.ty;
        target.len = item.len;
        target.ux = item.ux;
        target.uy = item.uy;
      }
    }
  }

  const labels = [];
  for (let c = 0; c < clusters.length; c++) {
    const cl = clusters[c];
    const uniq = [];
    const seen = new Set();
    for (let k = 0; k < cl.names.length; k++) {
      const entry = cl.names[k];
      const nm = String(entry.name || 'PORT');
      const ky = `${String(entry.key || nm).toUpperCase()}`;
      if (seen.has(ky)) continue;
      seen.add(ky);
      uniq.push({ name: nm, key: String(entry.key || nm) });
    }
    uniq.sort(_bpComparePortPriority);
    const chosen = uniq[0].name;
    const shortOf = (s) => {
      const dot = s.lastIndexOf('.');
      return (dot >= 0 ? s.slice(dot + 1) : s).toUpperCase();
    };
    const distinctShorts = new Set(uniq.map((u) => shortOf(u.name)));
    const extraCount = distinctShorts.size > 1 ? distinctShorts.size - 1 : 0;
    const text = _bpPortLabelText(chosen, extraCount, isPng);
    const pillW = measureW(text);
    if (pillW > (maxX - minX) || pillH > (maxY - minY)) continue;

    const anchorX = cl.len > 2.5 ? cl.tx : cl.ox;
    const anchorY = cl.len > 2.5 ? cl.ty : cl.oy;
    const prefRight = cl.len > 2.5 ? (cl.ux >= -0.2) : true;
    const baseY = cl.len > 2.5
      ? (anchorY - pillH * 0.5 + cl.uy * 4)
      : (anchorY - pillH * 0.5);

    const candidates = [];
    const pushCand = (lx, ly) => {
      const x = Math.max(minX, Math.min(maxX - pillW, Math.round(lx)));
      const y = Math.max(minY, Math.min(maxY - pillH, Math.round(ly)));
      candidates.push({ x, y, w: pillW, h: pillH });
    };
    // Preferred arrow-tip side, opposite side, above, below, and 4 diagonals.
    pushCand(prefRight ? anchorX + 6 : anchorX - pillW - 6, baseY);
    pushCand(prefRight ? anchorX - pillW - 6 : anchorX + 6, baseY);
    pushCand(anchorX - pillW * 0.5, anchorY - pillH - 6);
    pushCand(anchorX - pillW * 0.5, anchorY + 7);
    pushCand(anchorX + 6, anchorY - pillH - 6);
    pushCand(anchorX - pillW - 6, anchorY - pillH - 6);
    pushCand(anchorX + 6, anchorY + 7);
    pushCand(anchorX - pillW - 6, anchorY + 7);
    // Stepped radial offsets for crowded areas.
    const rings = [18, 30, 44];
    for (let r = 0; r < rings.length; r++) {
      const rad = rings[r];
      pushCand(anchorX + rad, anchorY - pillH * 0.5);
      pushCand(anchorX - pillW - rad, anchorY - pillH * 0.5);
      pushCand(anchorX - pillW * 0.5, anchorY - pillH - rad);
      pushCand(anchorX - pillW * 0.5, anchorY + rad);
      pushCand(anchorX + rad * 0.75, anchorY - pillH - rad * 0.65);
      pushCand(anchorX - pillW - rad * 0.75, anchorY - pillH - rad * 0.65);
      pushCand(anchorX + rad * 0.75, anchorY + rad * 0.65);
      pushCand(anchorX - pillW - rad * 0.75, anchorY + rad * 0.65);
    }

    let placed = null;
    for (let k = 0; k < candidates.length; k++) {
      const cand = candidates[k];
      let hits = false;
      for (let o = 0; o < occupied.length; o++) {
        if (_bpRectOverlaps(cand, occupied[o], 2)) {
          hits = true;
          break;
        }
      }
      if (!hits) {
        placed = cand;
        break;
      }
    }
    if (!placed) continue;
    occupied.push(placed);

    const cx = Math.max(placed.x, Math.min(placed.x + placed.w, cl.ox));
    const cy = Math.max(placed.y, Math.min(placed.y + placed.h, cl.oy));
    const shiftDist = Math.hypot(cx - cl.ox, cy - cl.oy);
    labels.push({
      text,
      x: placed.x,
      y: placed.y,
      w: placed.w,
      h: placed.h,
      ox: cl.ox,
      oy: cl.oy,
      lx: cx,
      ly: cy,
      leader: shiftDist > 14,
    });
  }

  return { projected, labels };
}

function _bpRenderPortsSvg(ports, allParts, box, pad = 42, bboxDiag = 100, layoutOpts = {}) {
  if (!ports || ports.length === 0) return '';
  const diag = (Number.isFinite(bboxDiag) && bboxDiag > 0) ? bboxDiag : 100;
  const arrowLen = Math.max(12, Math.min(80, diag * 0.08));
  const proj = _bpPanelProjector(allParts, box, pad);
  const { projected, labels } = _bpLayoutPortLabels(ports, proj, arrowLen, box, { ...layoutOpts, isPng: false });
  const chunks = ['<g class="bf-ports">'];
  for (let i = 0; i < projected.length; i++) {
    const { ox, oy, tx, ty, len, ux, uy } = projected[i];
    if (len > 2.5) {
      const px = -uy;
      const py = ux;
      const headLen = Math.min(7, Math.max(4, len * 0.4));
      const headHalfW = headLen * 0.45;
      const sx1 = tx - ux * headLen * 0.6;
      const sy1 = ty - uy * headLen * 0.6;
      const b1x = tx - ux * headLen + px * headHalfW;
      const b1y = ty - uy * headLen + py * headHalfW;
      const b2x = tx - ux * headLen - px * headHalfW;
      const b2y = ty - uy * headLen - py * headHalfW;
      chunks.push(
        `<line x1="${_bpFmt(ox)}" y1="${_bpFmt(oy)}" x2="${_bpFmt(sx1)}" y2="${_bpFmt(sy1)}" stroke="#0b0e14" stroke-width="2.8" stroke-linecap="round" stroke-opacity="0.78"/>`,
        `<line x1="${_bpFmt(ox)}" y1="${_bpFmt(oy)}" x2="${_bpFmt(sx1)}" y2="${_bpFmt(sy1)}" stroke="#ec4899" stroke-width="1.4" stroke-linecap="round"/>`,
        `<polygon points="${_bpFmt(tx)},${_bpFmt(ty)} ${_bpFmt(b1x)},${_bpFmt(b1y)} ${_bpFmt(b2x)},${_bpFmt(b2y)}" fill="#ec4899" stroke="#0b0e14" stroke-width="0.7"/>`,
      );
    } else {
      chunks.push(`<circle cx="${_bpFmt(ox)}" cy="${_bpFmt(oy)}" r="5" fill="none" stroke="#ec4899" stroke-width="1.1" stroke-opacity="0.85"/>`);
    }
    chunks.push(
      `<line x1="${_bpFmt(ox - 5)}" y1="${_bpFmt(oy)}" x2="${_bpFmt(ox + 5)}" y2="${_bpFmt(oy)}" stroke="#0b0e14" stroke-width="2.4"/>`,
      `<line x1="${_bpFmt(ox)}" y1="${_bpFmt(oy - 5)}" x2="${_bpFmt(ox)}" y2="${_bpFmt(oy + 5)}" stroke="#0b0e14" stroke-width="2.4"/>`,
      `<line x1="${_bpFmt(ox - 5)}" y1="${_bpFmt(oy)}" x2="${_bpFmt(ox + 5)}" y2="${_bpFmt(oy)}" stroke="#ec4899" stroke-width="1.1"/>`,
      `<line x1="${_bpFmt(ox)}" y1="${_bpFmt(oy - 5)}" x2="${_bpFmt(ox)}" y2="${_bpFmt(oy + 5)}" stroke="#ec4899" stroke-width="1.1"/>`,
      `<circle cx="${_bpFmt(ox)}" cy="${_bpFmt(oy)}" r="2.2" fill="#ec4899" stroke="#0b0e14" stroke-width="0.8"/>`,
    );
  }
  for (let i = 0; i < labels.length; i++) {
    const lb = labels[i];
    if (lb.leader) {
      chunks.push(
        `<line x1="${_bpFmt(lb.ox)}" y1="${_bpFmt(lb.oy)}" x2="${_bpFmt(lb.lx)}" y2="${_bpFmt(lb.ly)}" stroke="#ec4899" stroke-opacity="0.5" stroke-width="0.8" stroke-dasharray="2,2"/>`,
      );
    }
    chunks.push(
      `<rect x="${_bpFmt(lb.x)}" y="${_bpFmt(lb.y)}" width="${_bpFmt(lb.w)}" height="${lb.h}" rx="2" fill="#0b0e14" fill-opacity="0.88" stroke="#ec4899" stroke-opacity="0.7" stroke-width="0.7"/>`,
      `<text x="${_bpFmt(lb.x + lb.w * 0.5)}" y="${_bpFmt(lb.y + 8.8)}" fill="#f9a8d4" font-family="ui-monospace,monospace" font-size="8" font-weight="700" text-anchor="middle">${_bpEscXml(lb.text)}</text>`,
    );
  }
  chunks.push('</g>');
  return chunks.join('');
}

function _bpRenderPortsPng(ports, allParts, box, pad, bboxDiag, drawLine, drawText, drawRect, layoutOpts = {}) {
  if (!ports || ports.length === 0) return;
  const diag = (Number.isFinite(bboxDiag) && bboxDiag > 0) ? bboxDiag : 100;
  const arrowLen = Math.max(12, Math.min(80, diag * 0.08));
  const proj = _bpPanelProjector(allParts, box, pad === undefined ? 42 : pad);
  const clip = [box.x + 2, box.y + 2, box.x + box.w - 2, box.y + box.h - 2];
  const portRgb = [236, 72, 153];
  const leaderRgb = [157, 56, 108];
  const darkRgb = [11, 14, 20];
  const drawClippedLine = (x0, y0, x1, y1, rgb) => {
    const seg = _bpClipSegment2D(x0, y0, x1, y1, clip[0], clip[1], clip[2], clip[3]);
    if (seg) drawLine(seg[0], seg[1], seg[2], seg[3], rgb);
  };
  const { projected, labels } = _bpLayoutPortLabels(ports, proj, arrowLen, box, { ...layoutOpts, isPng: true });
  for (let i = 0; i < projected.length; i++) {
    const { ox, oy, tx, ty, len, ux, uy } = projected[i];
    if (len > 2.5) {
      const px = -uy;
      const py = ux;
      const headLen = Math.min(7, Math.max(4, len * 0.4));
      const headHalfW = headLen * 0.45;
      drawClippedLine(ox, oy, tx, ty, portRgb);
      const b1x = tx - ux * headLen + px * headHalfW;
      const b1y = ty - uy * headLen + py * headHalfW;
      const b2x = tx - ux * headLen - px * headHalfW;
      const b2y = ty - uy * headLen - py * headHalfW;
      for (let s = 0; s <= 4; s++) {
        const f = s / 4;
        const bx = b1x + (b2x - b1x) * f;
        const by = b1y + (b2y - b1y) * f;
        drawClippedLine(bx, by, tx, ty, portRgb);
      }
    } else {
      const segs = 8;
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        drawClippedLine(ox + Math.cos(a0) * 5, oy + Math.sin(a0) * 5, ox + Math.cos(a1) * 5, oy + Math.sin(a1) * 5, portRgb);
      }
    }
    if (typeof drawRect === 'function' && ox >= clip[0] + 2 && ox <= clip[2] - 2 && oy >= clip[1] + 2 && oy <= clip[3] - 2) {
      drawRect(ox - 2, oy - 2, 5, 5, darkRgb);
      drawRect(ox - 1, oy - 1, 3, 3, portRgb);
    }
    drawClippedLine(ox - 5, oy, ox + 5, oy, portRgb);
    drawClippedLine(ox, oy - 5, ox, oy + 5, portRgb);
  }
  for (let i = 0; i < labels.length; i++) {
    const lb = labels[i];
    if (lb.leader) {
      drawClippedLine(lb.ox, lb.oy, lb.lx, lb.ly, leaderRgb);
    }
    if (typeof drawRect === 'function') {
      drawRect(lb.x, lb.y, lb.w, lb.h, darkRgb);
    }
    drawText(lb.x + 3, lb.y + 2, lb.text, portRgb, 1, 0);
  }
}

function _bpThemePalette(theme) {
  if (theme === 'light') {
    return {
      isLight: true,
      bg: '#ffffff',
      bgRgb: [255, 255, 255],
      panelBg: '#f8fafc',
      panelBgRgb: [248, 250, 252],
      border: '#cbd5e1',
      borderRgb: [203, 213, 225],
      title: '#0f172a',
      titleRgb: [15, 23, 42],
      labelBgRgb: [241, 245, 249],
      labelTextHex: '#334155',
      labelTextRgb: [51, 65, 85],
      footerBg: '#f8fafc',
      footerBgRgb: [248, 250, 252],
      footerKey: '#475569',
      footerKeyRgb: [71, 85, 105],
      footerVal: '#0f172a',
      footerValRgb: [15, 23, 42],
      divider: '#e2e8f0',
      dividerRgb: [226, 232, 240],
      statusOk: '#15803d',
      statusOkRgb: [21, 128, 61],
      statusWarn: '#b45309',
      statusWarnRgb: [180, 83, 9],
      statusErr: '#dc2626',
      statusErrRgb: [220, 38, 38],
      legendTextHex: '#334155',
      legendTextRgb: [51, 65, 85],
    };
  }
  return {
    isLight: false,
    bg: '#0b0e14',
    bgRgb: [11, 14, 20],
    panelBg: '#0f1520',
    panelBgRgb: [15, 21, 32],
    border: '#253145',
    borderRgb: [37, 49, 69],
    title: '#f1f5f9',
    titleRgb: [241, 245, 249],
    labelBgRgb: [11, 14, 20],
    labelTextHex: '#94a3b8',
    labelTextRgb: [148, 163, 184],
    footerBg: '#101723',
    footerBgRgb: [16, 23, 35],
    footerKey: '#7f91aa',
    footerKeyRgb: [127, 145, 170],
    footerVal: '#e2e8f0',
    footerValRgb: [226, 232, 240],
    divider: '#232f42',
    dividerRgb: [35, 47, 66],
    statusOk: '#4ade80',
    statusOkRgb: [74, 222, 128],
    statusWarn: '#fbbf24',
    statusWarnRgb: [251, 191, 36],
    statusErr: '#f87171',
    statusErrRgb: [248, 113, 113],
    legendTextHex: '#cbd5e1',
    legendTextRgb: [203, 213, 225],
  };
}

export function renderBlueprintSVG(input, opts = {}, renderApi = null, polyApi = null) {
  const r = renderApi || opts.renderApi || getDefaultRenderApi();
  const pal = _bpThemePalette(opts.theme);
  const rawEntries = _bpExtractPartEntries(input, opts);
  const rawParts = rawEntries.map((e) => e.solid);
  const realRawParts = rawParts.filter((s) => s?.role !== 'keepout');
  const keepoutRawParts = rawParts.filter((s) => s?.role === 'keepout');
  const hasKeepouts = keepoutRawParts.length > 0;
  const showPorts = Boolean(opts.showPorts);
  const ports = showPorts ? _bpExtractPorts(input, opts) : [];
  const hasPorts = showPorts && ports.length > 0;
  const b = realRawParts.length > 0 ? _bpComputeBounds(realRawParts) : _bpComputeBounds(rawParts);
  const bboxDiag = Math.hypot(b.sx, b.sy, b.sz);
  const exp = _bpApplyExplode(rawEntries, opts);
  const entries = exp.entries;
  const parts = entries.map((e) => e.solid);
  const realParts = parts.filter((s) => s?.role !== 'keepout');
  const keepoutParts = parts.filter((s) => s?.role === 'keepout');
  const { units, denom } = _bpResolveUnits(opts);
  const activePose = (opts?.pose && (input?.poses?.[opts.pose]?.parts || Array.isArray(input?.poses?.[opts.pose])))
    ? String(opts.pose)
    : '';
  const poseTag = activePose ? ` · POSE: ${activePose.toUpperCase()}` : '';
  const expTag = exp.exploded ? ` · EXPLODED ${Math.round(exp.factor * 100)}%` : '';
  const { W, H } = _bpResolveDims(opts);
  const title = opts.title || input?.title || 'blood-forge Blueprint';
  const domain = opts.domain || input?.domain || 'generic';
  const ok = input?.ok !== false;
  const nInter = Array.isArray(input?.interferences) ? input.interferences.length : 0;
  const nWarn = Array.isArray(input?.warnings) ? input.warnings.length : 0;
  const hasOverlapWarn = ok && nInter > 0;
  const reviewNotReady = ok && input?.review && input.review.readyToShip === false;
  const hasAdvisoryWarn = ok && !hasOverlapWarn && nWarn > 0;
  const statusColor = !ok ? pal.statusErr : ((hasOverlapWarn || reviewNotReady || hasAdvisoryWarn) ? pal.statusWarn : pal.statusOk);
  const statusLabel = !ok
    ? 'CHECK'
    : (hasOverlapWarn ? `CHECK (${nInter} OVERLAP${nInter === 1 ? '' : 'S'})` : (reviewNotReady ? 'NEEDS CHANGES' : (hasAdvisoryWarn ? `PASS (${nWarn} WARN)` : 'PASS')));
  const edges = opts.edges !== false;
  const colorBy = opts.colorBy;
  const colorMode = colorBy === 'overhang' ? 3 : (colorBy === 'mold_draft' ? 2 : 0);
  const partColoring = colorBy === 'part';
  const riskArrays = _bpResolveRiskArrays(entries, colorBy, domain);
  const section = _bpResolveSection(exp.exploded ? _bpComputeBounds(realParts.length > 0 ? realParts : parts) : b, opts);
  const cutTag = section ? ` · CUT Y=${Math.round(section.y)}` : '';
  const totalTris = rawParts.reduce((acc, s) => acc + Math.floor(s.tris.length / 3), 0);
  const capParts = section ? _bpBuildSectionCaps(parts, section, polyApi || opts.polyApi || null) : [];
  const renderParts = capParts.length > 0 ? [...parts, ...capParts] : parts;
  const renderRisks = (riskArrays && capParts.length > 0)
    ? [...riskArrays, ...capParts.map((c) => new Float32Array(Math.floor(c.verts.length / 3)))]
    : riskArrays;

  const { feaByName, colorByFea } = _bpBuildFeaMap(input, parts, opts);
  const projs = _bpProjMatrices(opts);

  const headerH = 38;
  const footerH = 74;
  const gw = (W - 24) / 2;
  const gh = (H - headerH - footerH - 24) / 2;
  const forceFeaAll = colorBy === 'fea' && colorByFea && colorMode === 0 && !partColoring;
  const boxes = [
    { key: 'TOP', label: `TOP VIEW (X × Z)${_bpColorSuffix(colorBy, forceFeaAll)}${cutTag}${expTag}${poseTag}`, x: 8, y: headerH + 8, w: gw, h: gh, ...projs.top, fea: forceFeaAll },
    { key: 'ISO', label: `ISOMETRIC 3D${_bpColorSuffix(colorBy, colorByFea)}${cutTag}${expTag}${poseTag}`, x: 16 + gw, y: headerH + 8, w: gw, h: gh, ...projs.iso, fea: colorByFea && colorMode === 0 && !partColoring },
    { key: 'FRONT', label: `FRONT VIEW (X × Y)${_bpColorSuffix(colorBy, forceFeaAll)}${cutTag}${expTag}${poseTag}`, x: 8, y: headerH + 16 + gh, w: gw, h: gh, ...projs.front, fea: forceFeaAll },
    { key: 'RIGHT', label: `RIGHT VIEW (Z × Y)${_bpColorSuffix(colorBy, forceFeaAll)}${cutTag}${expTag}${poseTag}`, x: 16 + gw, y: headerH + 16 + gh, w: gw, h: gh, ...projs.right, fea: forceFeaAll },
  ];

  // Single WASM arena pass across all 4 SVG panels (zero 4x geometry re-marshaling)
  const panelRes = typeof r.rasterPanelsPng === 'function'
    ? r.rasterPanelsPng(renderParts, boxes, { feaByName, pad: 42, edges, section, colorMode, partColoring, riskArrays: renderRisks, theme: opts.theme })
    : boxes.map((box) => r.rasterPanelPng(renderParts, box, feaByName, box.fea, 42, edges, { section, colorMode, partColoring, riskArrays: renderRisks, theme: opts.theme }));

  const edgeCache = hasKeepouts ? new Map() : null;
  const realRenderParts = hasKeepouts ? renderParts.filter((s) => s?.role !== 'keepout') : renderParts;
  const panels = panelRes.map((p, idx) => {
    const box = boxes[idx];
    const b64 = _bpBytesToBase64(p.png);
    const keepoutSvg = hasKeepouts ? _bpRenderKeepoutSvg(keepoutParts, renderParts, box, 42, edgeCache) : '';
    const dimRect = (hasKeepouts && realRenderParts.length > 0)
      ? (_bpProjectPartsRect(realRenderParts, _bpPanelProjector(renderParts, box, 42)) || p.rect)
      : p.rect;
    const panelDims = (!exp.exploded && idx !== 1)
      ? (idx === 0
        ? [_bpFmtDim(b.sx, units, denom, false), _bpFmtDim(b.sz, units, denom, false)]
        : idx === 2
          ? [_bpFmtDim(b.sx, units, denom, false), _bpFmtDim(b.sy, units, denom, false)]
          : [_bpFmtDim(b.sz, units, denom, false), _bpFmtDim(b.sy, units, denom, false)])
      : null;
    const portsSvg = hasPorts
      ? _bpRenderPortsSvg(ports, renderParts, box, 42, bboxDiag, {
          panelLabel: box.label,
          dims: panelDims,
          dimRect,
          legend: idx === 1,
          hasKeepouts,
        })
      : '';
    return {
      svg: `<image x="${_bpFmt(box.x + 1)}" y="${_bpFmt(box.y + 1)}" width="${p.pw}" height="${p.ph}" href="data:image/png;base64,${b64}" />${keepoutSvg}${portsSvg}`,
      rect: dimRect,
    };
  });

  const dimsTop = exp.exploded ? '' : (_bpDimH(panels[0].rect.x0, panels[0].rect.x1, Math.max(boxes[0].y + 28, panels[0].rect.y0 - 16), _bpFmtDim(b.sx, units, denom, false))
    + _bpDimV(Math.min(boxes[0].x + boxes[0].w - 16, panels[0].rect.x1 + 18), panels[0].rect.y0, panels[0].rect.y1, _bpFmtDim(b.sz, units, denom, false)));
  const dimsFront = exp.exploded ? '' : (_bpDimH(panels[2].rect.x0, panels[2].rect.x1, Math.max(boxes[2].y + 28, panels[2].rect.y0 - 16), _bpFmtDim(b.sx, units, denom, false))
    + _bpDimV(Math.min(boxes[2].x + boxes[2].w - 16, panels[2].rect.x1 + 18), panels[2].rect.y0, panels[2].rect.y1, _bpFmtDim(b.sy, units, denom, false)));
  const dimsRight = exp.exploded ? '' : (_bpDimH(panels[3].rect.x0, panels[3].rect.x1, Math.max(boxes[3].y + 28, panels[3].rect.y0 - 16), _bpFmtDim(b.sz, units, denom, false))
    + _bpDimV(Math.min(boxes[3].x + boxes[3].w - 16, panels[3].rect.x1 + 18), panels[3].rect.y0, panels[3].rect.y1, _bpFmtDim(b.sy, units, denom, false)));
  const isoCallouts = opts.callouts ? _bpComputeCalloutLayout(renderParts, boxes[1], 42, false) : [];
  let isoCalloutsSvg = opts.callouts ? _bpRenderCalloutsSvg(isoCallouts) : '';
  let isoBottomLift = 0;
  if (opts.callouts && isoCallouts.length > 0) {
    const legRows = _bpCalloutLegendRows(isoCallouts, Math.max(28, Math.floor((boxes[1].w - 24) / 5.4)));
    if (legRows.length > 0) {
      const stripH = legRows.length * 11 + 6;
      const sy = boxes[1].y + boxes[1].h - stripH - 4;
      isoBottomLift = stripH + 4;
      isoCalloutsSvg += `<rect x="${_bpFmt(boxes[1].x + 6)}" y="${_bpFmt(sy)}" width="${_bpFmt(boxes[1].w - 12)}" height="${stripH}" rx="2" fill="#0b0e14" fill-opacity="0.92" stroke="#253145" stroke-width="0.8"/>`;
      legRows.forEach((rowTxt, ri) => {
        isoCalloutsSvg += `<text x="${_bpFmt(boxes[1].x + 12)}" y="${_bpFmt(sy + 11 + ri * 11)}" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="8.5">${_bpEscXml(rowTxt)}</text>`;
      });
    }
  }
  if (hasKeepouts) {
    const kx = boxes[1].x + 6;
    const ky = boxes[1].y + boxes[1].h - 22 - isoBottomLift;
    isoCalloutsSvg += `<rect x="${_bpFmt(kx)}" y="${_bpFmt(ky)}" width="74" height="16" rx="2" fill="#0b0e14" fill-opacity="0.92" stroke="#253145" stroke-width="0.8"/>`
      + `<line x1="${_bpFmt(kx + 6)}" y1="${_bpFmt(ky + 8)}" x2="${_bpFmt(kx + 22)}" y2="${_bpFmt(ky + 8)}" stroke="#38bdf8" stroke-dasharray="4,2" stroke-width="1.2"/>`
      + `<text x="${_bpFmt(kx + 27)}" y="${_bpFmt(ky + 11)}" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="8.5" font-weight="700">KEEPOUT</text>`;
  }
  if (hasPorts) {
    const px = hasKeepouts ? boxes[1].x + 84 : boxes[1].x + 6;
    const py = boxes[1].y + boxes[1].h - 22 - isoBottomLift;
    isoCalloutsSvg += `<rect x="${_bpFmt(px)}" y="${_bpFmt(py)}" width="58" height="16" rx="2" fill="#0b0e14" fill-opacity="0.92" stroke="#253145" stroke-width="0.8"/>`
      + `<line x1="${_bpFmt(px + 6)}" y1="${_bpFmt(py + 8)}" x2="${_bpFmt(px + 14)}" y2="${_bpFmt(py + 8)}" stroke="#ec4899" stroke-width="1.2"/>`
      + `<line x1="${_bpFmt(px + 10)}" y1="${_bpFmt(py + 4)}" x2="${_bpFmt(px + 10)}" y2="${_bpFmt(py + 12)}" stroke="#ec4899" stroke-width="1.2"/>`
      + `<text x="${_bpFmt(px + 19)}" y="${_bpFmt(py + 11)}" fill="#f9a8d4" font-family="ui-monospace,monospace" font-size="8.5" font-weight="700">PORTS</text>`;
  }

  const viewSvg = (box, content, dims = '') => `
    <g>
      <rect x="${_bpFmt(box.x)}" y="${_bpFmt(box.y)}" width="${_bpFmt(box.w)}" height="${_bpFmt(box.h)}" rx="4" fill="${pal.panelBg}" stroke="${pal.border}" stroke-width="1"/>
      <clipPath id="clip_${box.key}"><rect x="${_bpFmt(box.x + 1)}" y="${_bpFmt(box.y + 1)}" width="${_bpFmt(box.w - 2)}" height="${_bpFmt(box.h - 2)}" rx="3"/></clipPath>
      <g clip-path="url(#clip_${box.key})">
        ${content}
        ${dims}
      </g>
      <text x="${_bpFmt(box.x + 10)}" y="${_bpFmt(box.y + 16)}" fill="${pal.labelTextHex}" font-family="ui-monospace,monospace" font-size="10" font-weight="700" letter-spacing="0.06em">${_bpEscXml(box.label)}</text>
    </g>`;

  const statPairs = [
    _bpFmtEnvelope(b, units, denom, false),
    ['PARTS / TRIS', `${rawParts.length} / ${totalTris}`],
  ];
  if (input?.fea?.ok && input.fea.summary) {
    statPairs.push(['FEA MAX / SF', `${input.fea.summary.maxVmStress.toFixed(1)} MPa · SF ${input.fea.summary.minSafetyFactor.toFixed(2)}`]);
    statPairs.push(['MAX DISP', _bpFmtMaxDisp(input, units, false)]);
  }
  if (input?.balance) {
    statPairs.push(['TONGUE WT', `${input.balance.tongueWeightPct.toFixed(1)}% (${input.balance.inSafeBand ? 'SAFE' : 'CHECK'})`]);
  }
  if (input?.cutList) {
    statPairs.push(['CUT-LIST', `${input.cutList.sticksUsed} sticks · ${input.cutList.wastePct.toFixed(1)}% waste`]);
  }
  if (input?.metrics?.estimatedMassG !== undefined) {
    statPairs.push(['EST. MASS', `${input.metrics.estimatedMassG} g`]);
  } else if (input?.metrics?.curedWeightKg !== undefined) {
    statPairs.push(['CURED WT', `${input.metrics.curedWeightKg} kg`]);
  }
  if (input?.review?.totalGoals > 0) {
    statPairs.push(['GOALS', `${input.review.passedGoals}/${input.review.totalGoals} ${input.review.readyToShip ? 'READY' : 'CHK'}`]);
  }
  if (nInter > 0) {
    statPairs.push(['INTERFERE', `${nInter} pairs`]);
  }
  const cols = statPairs.slice(0, 5);
  const colW = (W - 24) / Math.max(1, cols.length);
  const availValW = colW - 16;
  const footerCells = cols.map(([k, v], i) => {
    const cx = 14 + i * colW;
    const vLen = String(v).length;
    const valFs = vLen * 7.8 <= availValW ? 13 : Math.max(7.5, Number((availValW / (vLen * 0.62)).toFixed(1)));
    return `<line x1="${_bpFmt(cx - 2)}" y1="${H - footerH + 8}" x2="${_bpFmt(cx - 2)}" y2="${H - 14}" stroke="${pal.divider}" stroke-width="${i === 0 ? 0 : 1}"/>` +
      `<text x="${_bpFmt(cx + 8)}" y="${H - footerH + 26}" fill="${pal.footerKey}" font-family="ui-monospace,monospace" font-size="9.5" font-weight="700">${_bpEscXml(k)}</text>` +
      `<text x="${_bpFmt(cx + 8)}" y="${H - footerH + 46}" fill="${pal.footerVal}" font-family="ui-monospace,monospace" font-size="${valFs}" font-weight="700">${_bpEscXml(v)}</text>`;
  }).join('');

  const svgBadgeText = `${domain.toUpperCase()} · ${statusLabel} · ${_bpFmtHeaderUnits(units, denom) + poseTag}`;
  const svgBadgeW = svgBadgeText.length * 6.8 + 24;
  const availSvgTitleW = Math.max(120, W - 30 - svgBadgeW);
  let titleFs = 15;
  if (title.length * (15 * 0.58) > availSvgTitleW) titleFs = 13;
  if (title.length * (13 * 0.58) > availSvgTitleW) titleFs = 11;
  let svgTitle = title;
  const maxSvgChars = Math.max(8, Math.floor(availSvgTitleW / (titleFs * 0.58)));
  if (svgTitle.length > maxSvgChars) svgTitle = `${svgTitle.slice(0, Math.max(1, maxSvgChars - 1))}…`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <marker id="arr" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto-start-reverse">
      <path d="M0,1 L6,3 L0,5 Z" fill="#38bdf8"/>
    </marker>
  </defs>
  <rect width="${W}" height="${H}" fill="${pal.bg}"/>
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="${pal.border}"/>
  <text x="14" y="25" fill="${pal.title}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="${titleFs}" font-weight="700">${_bpEscXml(svgTitle)}</text>
  <text x="${W - 16}" y="25" fill="${statusColor}" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">${_bpEscXml(svgBadgeText)}</text>
  ${viewSvg(boxes[0], panels[0].svg, dimsTop)}
  ${viewSvg(boxes[1], panels[1].svg, isoCalloutsSvg)}
  ${viewSvg(boxes[2], panels[2].svg, dimsFront)}
  ${viewSvg(boxes[3], panels[3].svg, dimsRight)}
  <rect x="8" y="${H - footerH}" width="${W - 16}" height="${footerH - 8}" rx="4" fill="${pal.footerBg}" stroke="${pal.border}"/>
  ${footerCells}
</svg>`;
}

function _bpNormFontText(str) {
  return String(str ?? '')
    .replace(/[×]/g, 'X')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–]/g, '-')
    .replace(/[°]/g, 'DEG')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/[^\x20-\x7E]/g, ' ')
    .toUpperCase();
}

function _bpTextWidth(text, scale = 1) {
  const s = _bpNormFontText(text);
  return s.length ? s.length * 6 * scale - scale : 0;
}

function _bpFitText(str, scale, maxW) {
  const s = _bpNormFontText(str);
  if (_bpTextWidth(s, scale) <= maxW) return str;
  const maxChars = Math.max(1, Math.floor((maxW + scale) / (6 * scale)));
  return s.slice(0, maxChars);
}

function _bpStatPairs(input, parts, b, totalTris, units = 'mm', denom = 16) {
  const statPairs = [
    _bpFmtEnvelope(b, units, denom, true),
    ['PARTS / TRIS', `${parts.length} / ${totalTris}`],
  ];
  if (input?.fea?.ok && input.fea.summary) {
    statPairs.push(['FEA MAX / SF', `${input.fea.summary.maxVmStress.toFixed(1)}MPA SF ${input.fea.summary.minSafetyFactor.toFixed(2)}`]);
    statPairs.push(['MAX DISP', _bpFmtMaxDisp(input, units, true)]);
  }
  if (input?.balance) {
    statPairs.push(['TONGUE WT', `${input.balance.tongueWeightPct.toFixed(1)}% ${input.balance.inSafeBand ? 'SAFE' : 'CHK'}`]);
  }
  if (input?.cutList) {
    statPairs.push(['CUT-LIST', `${input.cutList.sticksUsed} STKS ${input.cutList.wastePct.toFixed(1)}%`]);
  }
  if (input?.sheetNest) {
    statPairs.push(['SHEETS', `${input.sheetNest.sheetsUsed} SHT ${input.sheetNest.wastePct.toFixed(1)}%`]);
  }
  if (input?.metrics?.estimatedMassG !== undefined) {
    statPairs.push(['EST MASS', `${input.metrics.estimatedMassG} G`]);
  } else if (input?.metrics?.curedWeightKg !== undefined) {
    statPairs.push(['CURED WT', `${input.metrics.curedWeightKg} KG`]);
  }
  if (input?.review?.totalGoals > 0) {
    statPairs.push(['GOALS', `${input.review.passedGoals}/${input.review.totalGoals} ${input.review.readyToShip ? 'READY' : 'CHK'}`]);
  }
  if (Array.isArray(input?.interferences) && input.interferences.length > 0) {
    statPairs.push(['INTERFERE', `${input.interferences.length} PAIRS`]);
  }
  return statPairs.slice(0, 5);
}

export function renderBlueprintPNG(input, opts = {}, renderApi = null, polyApi = null) {
  const r = renderApi || opts.renderApi || getDefaultRenderApi();
  const rawEntries = _bpExtractPartEntries(input, opts);
  const rawParts = rawEntries.map((e) => e.solid);
  const realRawParts = rawParts.filter((s) => s?.role !== 'keepout');
  const keepoutRawParts = rawParts.filter((s) => s?.role === 'keepout');
  const hasKeepouts = keepoutRawParts.length > 0;
  const showPorts = Boolean(opts.showPorts);
  const ports = showPorts ? _bpExtractPorts(input, opts) : [];
  const hasPorts = showPorts && ports.length > 0;
  const b = realRawParts.length > 0 ? _bpComputeBounds(realRawParts) : _bpComputeBounds(rawParts);
  const bboxDiag = Math.hypot(b.sx, b.sy, b.sz);
  const exp = _bpApplyExplode(rawEntries, opts);
  const entries = exp.entries;
  const parts = entries.map((e) => e.solid);
  const realParts = parts.filter((s) => s?.role !== 'keepout');
  const keepoutParts = parts.filter((s) => s?.role === 'keepout');
  const { units, denom } = _bpResolveUnits(opts);
  const activePose = (opts?.pose && (input?.poses?.[opts.pose]?.parts || Array.isArray(input?.poses?.[opts.pose])))
    ? String(opts.pose)
    : '';
  const poseTag = activePose ? ` - POSE: ${activePose.toUpperCase()}` : '';
  const expTag = exp.exploded ? ` - EXPLODED ${Math.round(exp.factor * 100)}%` : '';
  const { W, H } = _bpResolveDims(opts);
  const title = opts.title || input?.title || 'BLOOD-FORGE BLUEPRINT';
  const domain = opts.domain || input?.domain || 'generic';
  const ok = input?.ok !== false;
  const nInter = Array.isArray(input?.interferences) ? input.interferences.length : 0;
  const hasOverlapWarn = ok && nInter > 0;
  const edges = opts.edges !== false;
  const colorBy = opts.colorBy;
  const colorMode = colorBy === 'overhang' ? 3 : (colorBy === 'mold_draft' ? 2 : 0);
  const partColoring = colorBy === 'part';
  const riskArrays = _bpResolveRiskArrays(entries, colorBy, domain);
  const section = _bpResolveSection(exp.exploded ? _bpComputeBounds(realParts.length > 0 ? realParts : parts) : b, opts);
  const cutTag = section ? ` - CUT Y=${Math.round(section.y)}` : '';
  const hasOrbit = opts.yawDeg !== undefined || opts.pitchDeg !== undefined;
  const viewMode = (opts.view || (hasOrbit ? 'orbit' : 'all')).toLowerCase();
  const totalTris = rawParts.reduce((acc, s) => acc + Math.floor(s.tris.length / 3), 0);
  const capParts = section ? _bpBuildSectionCaps(parts, section, polyApi || opts.polyApi || null) : [];
  const renderParts = capParts.length > 0 ? [...parts, ...capParts] : parts;
  const renderRisks = (riskArrays && capParts.length > 0)
    ? [...riskArrays, ...capParts.map((c) => new Float32Array(Math.floor(c.verts.length / 3)))]
    : riskArrays;

  const { feaByName, colorByFea, feaLegendRight } = _bpBuildFeaMap(input, parts, opts);
  const projs = _bpProjMatrices(opts);
  const explicitFea = colorBy === 'fea' && colorByFea;
  const riskSuffix = _bpColorSuffix(colorBy, false);
  const feaSuffix = _bpColorSuffix(colorBy, colorByFea);

  const headerH = 38;
  const footerH = 74;
  const viewDefs = {
    top: { key: 'TOP', label: `TOP VIEW (XZ)${colorMode || partColoring ? riskSuffix : (explicitFea ? ' (FEA)' : '')}${cutTag}${expTag}${poseTag}`, ...projs.top, fea: explicitFea, dims: exp.exploded ? null : [_bpFmtDim(b.sx, units, denom, true), _bpFmtDim(b.sz, units, denom, true)] },
    bottom: { key: 'BOTTOM', label: `BOTTOM VIEW (XZ)${colorMode || partColoring ? riskSuffix : (explicitFea ? ' (FEA)' : '')}${cutTag}${expTag}${poseTag}`, ...projs.bottom, fea: explicitFea, dims: exp.exploded ? null : [_bpFmtDim(b.sx, units, denom, true), _bpFmtDim(b.sz, units, denom, true)] },
    front: { key: 'FRONT', label: `FRONT VIEW (XY)${colorMode || partColoring ? riskSuffix : (explicitFea ? ' (FEA)' : '')}${cutTag}${expTag}${poseTag}`, ...projs.front, fea: explicitFea, dims: exp.exploded ? null : [_bpFmtDim(b.sx, units, denom, true), _bpFmtDim(b.sy, units, denom, true)] },
    back: { key: 'BACK', label: `BACK VIEW (XY)${colorMode || partColoring ? riskSuffix : (explicitFea ? ' (FEA)' : '')}${cutTag}${expTag}${poseTag}`, ...projs.back, fea: explicitFea, dims: exp.exploded ? null : [_bpFmtDim(b.sx, units, denom, true), _bpFmtDim(b.sy, units, denom, true)] },
    right: { key: 'RIGHT', label: `RIGHT VIEW (ZY)${colorMode || partColoring ? riskSuffix : (explicitFea ? ' (FEA)' : '')}${cutTag}${expTag}${poseTag}`, ...projs.right, fea: explicitFea, dims: exp.exploded ? null : [_bpFmtDim(b.sz, units, denom, true), _bpFmtDim(b.sy, units, denom, true)] },
    left: { key: 'LEFT', label: `LEFT VIEW (ZY)${colorMode || partColoring ? riskSuffix : (explicitFea ? ' (FEA)' : '')}${cutTag}${expTag}${poseTag}`, ...projs.left, fea: explicitFea, dims: exp.exploded ? null : [_bpFmtDim(b.sz, units, denom, true), _bpFmtDim(b.sy, units, denom, true)] },
    iso: { key: 'ISO', label: `ISOMETRIC 3D${feaSuffix}${cutTag}${expTag}${poseTag}`, ...projs.iso, fea: colorByFea && colorMode === 0 && !partColoring, dims: null },
    iso_back: { key: 'ISO_BACK', label: `ISOMETRIC BACK 3D${feaSuffix}${cutTag}${expTag}${poseTag}`, ...projs.iso_back, fea: colorByFea && colorMode === 0 && !partColoring, dims: null },
    orbit: {
      key: 'ORBIT',
      label: `ORBIT YAW ${Math.round(Number(opts.yawDeg ?? 39))} PITCH ${Math.round(Number(opts.pitchDeg ?? 26))}${feaSuffix}${cutTag}${expTag}${poseTag}`,
      ...projs.iso,
      fea: colorByFea && colorMode === 0 && !partColoring,
      dims: null,
    },
  };

  let layout;
  if (viewMode !== 'all' && viewDefs[viewMode]) {
    layout = [{ ...viewDefs[viewMode], x: 8, y: headerH + 8, w: W - 16, h: H - headerH - footerH - 16, legend: true }];
  } else {
    const gw = Math.floor((W - 24) / 2);
    const gh = Math.floor((H - headerH - footerH - 24) / 2);
    layout = [
      { ...viewDefs.top, x: 8, y: headerH + 8, w: gw, h: gh, legend: false },
      { ...viewDefs.iso, x: 16 + gw, y: headerH + 8, w: gw, h: gh, legend: true },
      { ...viewDefs.front, x: 8, y: headerH + 16 + gh, w: gw, h: gh, legend: false },
      { ...viewDefs.right, x: 16 + gw, y: headerH + 16 + gh, w: gw, h: gh, legend: false },
    ];
  }

  const buildHudOps = (panelRects) => {
    const ops = [];
    let text = '';
    const pushStr = (raw) => {
      const s = _bpNormFontText(raw);
      const off = text.length;
      text += s;
      return [off, s.length];
    };
    const fillRect = (x, y, w, h, rgb) => ops.push(2, Math.round(x), Math.round(y), Math.round(w), Math.round(h), rgb[0], rgb[1], rgb[2]);
    const strokeRect = (x, y, w, h, rgb) => ops.push(3, Math.round(x), Math.round(y), Math.round(w), Math.round(h), rgb[0], rgb[1], rgb[2]);
    const drawLine = (x0, y0, x1, y1, rgb) => ops.push(4, Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1), rgb[0], rgb[1], rgb[2]);
    const drawText = (x, y, str, rgb, scale = 1, align = 0) => {
      const [off, len] = pushStr(str);
      ops.push(5, Math.round(x), Math.round(y), scale, align, rgb[0], rgb[1], rgb[2], off, len);
    };

    const pal = _bpThemePalette(opts.theme);
    const nWarn = Array.isArray(input?.warnings) ? input.warnings.length : 0;
    const reviewNotReady = ok && input?.review && input.review.readyToShip === false;
    const hasAdvisoryWarn = ok && !hasOverlapWarn && nWarn > 0;
    const borderCol = pal.borderRgb;
    const okCol = !ok ? pal.statusErrRgb : ((hasOverlapWarn || reviewNotReady || hasAdvisoryWarn) ? pal.statusWarnRgb : pal.statusOkRgb);
    const statusLabel = !ok
      ? 'CHECK'
      : (hasOverlapWarn ? `CHECK (${nInter} OVERLAP${nInter === 1 ? '' : 'S'})` : (reviewNotReady ? 'NEEDS CHANGES' : (hasAdvisoryWarn ? `PASS (${nWarn} WARN)` : 'PASS')));
    const rightHdr = `${domain.toUpperCase()} - ${statusLabel} - ${_bpFmtHeaderUnits(units, denom)}${poseTag}`;
    const availTitleW = Math.max(100, W - 30 - _bpTextWidth(rightHdr, 1) - 16);
    const titleScale = _bpTextWidth(title, 2) <= availTitleW ? 2 : 1;
    fillRect(0, 0, W, 3, okCol);
    strokeRect(0, 0, W, H, borderCol);
    drawText(14, titleScale === 2 ? 14 : 17, _bpFitText(title, titleScale, availTitleW), pal.titleRgb, titleScale, 0);
    drawText(W - 16, 17, rightHdr, okCol, 1, 2);

    const calloutPanelIdx = opts.callouts ? (layout.length === 1 ? 0 : 1) : -1;
    const edgeCache = hasKeepouts ? new Map() : null;
    const realRenderParts = hasKeepouts ? renderParts.filter((s) => s?.role !== 'keepout') : renderParts;
    let multiCallouts = null;
    for (let i = 0; i < layout.length; i++) {
      const box = layout[i];
      const rect = panelRects[i];
      let dimRect = rect;
      if (hasKeepouts) {
        _bpRenderKeepoutWireOps(keepoutParts, renderParts, box, drawLine, 42, [56, 189, 248], edgeCache);
        if (realRenderParts.length > 0) {
          dimRect = _bpProjectPartsRect(realRenderParts, _bpPanelProjector(renderParts, box, 42)) || rect;
        }
      }
      if (hasPorts) {
        const rightLegendW = (box.legend && colorMode === 0 && box.fea)
          ? Math.max(162, 124 + _bpTextWidth(feaLegendRight, 1))
          : ((box.legend && (colorMode === 1 || colorMode === 2 || colorMode === 3))
            ? (colorMode === 2 ? 204 : 186)
            : 0);
        _bpRenderPortsPng(ports, renderParts, box, 42, bboxDiag, drawLine, drawText, fillRect, {
          panelLabel: box.label,
          dims: box.dims || null,
          dimRect,
          legend: Boolean(box.legend),
          hasKeepouts,
          rightLegendW,
        });
      }
      strokeRect(box.x, box.y, box.w, box.h, borderCol);
      if (box.dims) {
        const [offH, lenH] = pushStr(box.dims[0]);
        ops.push(7, Math.round(dimRect.x0), Math.round(dimRect.x1), Math.round(dimRect.y0 - 16), box.x, box.y, box.w, box.h, offH, lenH);
        const [offV, lenV] = pushStr(box.dims[1]);
        ops.push(8, Math.round(dimRect.x1 + 24), Math.round(dimRect.y0), Math.round(dimRect.y1), box.x, box.y, box.w, box.h, offV, lenV);
      }
      if (i === calloutPanelIdx) {
        const items = _bpComputeCalloutLayout(renderParts, box, 42, layout.length === 1);
        if (layout.length > 1 && items.length > 0) multiCallouts = items;
        for (const c of items) {
          drawLine(c.ax, c.ay, c.tx, c.ty, [56, 189, 248]);
          fillRect(c.tx - 2, c.ty - 2, 5, 5, [56, 189, 248]);
          fillRect(c.bx, c.by, c.bw, c.bh, pal.labelBgRgb);
          strokeRect(c.bx, c.by, c.bw, c.bh, [56, 189, 248]);
          drawText(c.bx + c.bw * 0.5, c.by + 3, c.label, pal.footerValRgb, 1, 1);
        }
      }
      if (box.legend && hasKeepouts) {
        const kx = box.x + 6;
        const ky = box.y + box.h - 22;
        fillRect(kx, ky, 68, 16, pal.labelBgRgb);
        strokeRect(kx, ky, 68, 16, borderCol);
        drawLine(kx + 5, ky + 8, kx + 10, ky + 8, [56, 189, 248]);
        drawLine(kx + 13, ky + 8, kx + 18, ky + 8, [56, 189, 248]);
        drawText(kx + 22, ky + 5, 'KEEPOUT', pal.isLight ? [2, 132, 199] : [125, 211, 252], 1, 0);
      }
      if (box.legend && hasPorts) {
        const px = hasKeepouts ? box.x + 78 : box.x + 6;
        const py = box.y + box.h - 22;
        fillRect(px, py, 58, 16, pal.labelBgRgb);
        strokeRect(px, py, 58, 16, borderCol);
        drawLine(px + 6, py + 8, px + 14, py + 8, [236, 72, 153]);
        drawLine(px + 10, py + 4, px + 10, py + 12, [236, 72, 153]);
        drawText(px + 19, py + 5, 'PORTS', pal.isLight ? [190, 24, 93] : [249, 168, 212], 1, 0);
      }
      if (box.legend && colorMode === 0 && box.fea) {
        const rightW = _bpTextWidth(feaLegendRight, 1);
        const boxW = Math.max(162, 124 + rightW);
        const lx = box.x + box.w - boxW - 4;
        const ly = box.y + box.h - 22;
        fillRect(lx - 6, ly - 5, boxW, 20, pal.labelBgRgb);
        strokeRect(lx - 6, ly - 5, boxW, 20, borderCol);
        drawText(lx, ly + 1, '0%', pal.labelTextRgb, 1, 0);
        ops.push(6, Math.round(lx + 18), Math.round(ly + 1), 90, 7);
        drawText(lx + 114, ly + 1, feaLegendRight, pal.statusErrRgb, 1, 0);
      } else if (box.legend && (colorMode === 1 || colorMode === 2 || colorMode === 3)) {
        const isDraft = colorMode === 2;
        const leftLbl = isDraft ? 'DRAFT' : 'SAFE';
        const rightLbl = isDraft ? 'UNDERCUT' : '>55DEG';
        const boxW = isDraft ? 204 : 186;
        const lx = box.x + box.w - boxW - 4;
        const ly = box.y + box.h - 22;
        fillRect(lx - 6, ly - 5, boxW, 20, pal.labelBgRgb);
        strokeRect(lx - 6, ly - 5, boxW, 20, borderCol);
        drawText(lx, ly + 1, leftLbl, pal.statusOkRgb, 1, 0);
        const barX = lx + _bpTextWidth(leftLbl, 1) + 6;
        ops.push(9, Math.round(barX), Math.round(ly + 1), 90, 7, isDraft ? 1 : 0);
        drawText(barX + 96, ly + 1, rightLbl, isDraft ? [224, 36, 199] : pal.statusErrRgb, 1, 0);
      }
      fillRect(box.x + 6, box.y + 5, _bpTextWidth(box.label, 1) + 8, 13, pal.labelBgRgb);
      drawText(box.x + 10, box.y + 8, box.label, pal.labelTextRgb, 1, 0);
    }
    // Compact callout index legend strip above footer for 4-view callout PNGs (avoids overlapping ISO FEA/DFM legend).
    if (multiCallouts && multiCallouts.length > 0) {
      const stripMaxChars = Math.max(40, Math.floor((W - 40) / 6));
      const rows = _bpCalloutLegendRows(multiCallouts, stripMaxChars);
      if (rows.length > 0) {
        const stripH = rows.length * 10 + 6;
        const sy = H - footerH - stripH - 4;
        fillRect(12, sy, W - 24, stripH, pal.labelBgRgb);
        strokeRect(12, sy, W - 24, stripH, borderCol);
        rows.forEach((rt, ri) => {
          drawText(18, sy + 4 + ri * 10, rt, pal.legendTextRgb, 1, 0);
        });
      }
    }

    // Footer engineering stats table
    fillRect(8, H - footerH, W - 16, footerH - 8, pal.footerBgRgb);
    strokeRect(8, H - footerH, W - 16, footerH - 8, borderCol);
    const cols = _bpStatPairs(input, rawParts, b, totalTris, units, denom);
    const colW = (W - 24) / Math.max(1, cols.length);
    const maxW = colW - 20;
    const valScale = cols.every(([, v]) => _bpTextWidth(v, 2) <= maxW) ? 2 : 1;
    const vy = valScale === 2 ? H - footerH + 34 : H - footerH + 38;
    for (let i = 0; i < cols.length; i++) {
      const [k, v] = cols[i];
      const cx = Math.round(14 + i * colW);
      if (i > 0) fillRect(cx - 2, H - footerH + 8, 1, footerH - 22, pal.dividerRgb);
      drawText(cx + 10, H - footerH + 16, _bpFitText(k, 1, maxW), pal.footerKeyRgb, 1, 0);
      drawText(cx + 10, vy, _bpFitText(v, valScale, maxW), pal.footerValRgb, valScale, 0);
    }
    return { ops, text };
  };

  return r.renderBlueprintCompositePng(W, H, renderParts, layout, feaByName, buildHudOps, edges, 42, {
    section,
    colorMode,
    partColoring,
    riskArrays: renderRisks,
    theme: opts.theme,
  });
}

function _bpPoseStatusInfo(input, poseKey, isBase) {
  if (isBase) {
    const nInter = Array.isArray(input?.interferences) ? input.interferences.length : 0;
    if (nInter > 0) {
      return {
        label: `${nInter} OVERLAP${nInter === 1 ? '' : 'S'}`,
        color: [248, 113, 113],
        ok: false,
        nInter,
        nSweep: 0,
        nStroke: 0,
        sweepSteps: 0,
        sweepFirstT: null,
        linkages: [],
      };
    }
    return {
      label: 'CLEAR',
      color: [74, 222, 128],
      ok: true,
      nInter: 0,
      nSweep: 0,
      nStroke: 0,
      sweepSteps: 0,
      sweepFirstT: null,
      linkages: [],
    };
  }
  const pObj = input?.poses?.[poseKey] || {};
  const pSum = input?.poseSummary?.[poseKey] || {};
  const nInter = Array.isArray(pObj.interferences)
    ? pObj.interferences.length
    : Number(pObj.interferenceCount ?? pSum.interferenceCount ?? 0);
  const sweepArr = Array.isArray(pObj.sweepInterferences)
    ? pObj.sweepInterferences
    : (Array.isArray(pSum.sweepInterferences) ? pSum.sweepInterferences : []);
  const nSweep = sweepArr.length > 0
    ? sweepArr.length
    : Number(pObj.sweepInterferenceCount ?? pSum.sweepInterferenceCount ?? 0);
  const strokeArr = Array.isArray(pObj.strokeViolations)
    ? pObj.strokeViolations
    : (Array.isArray(pSum.strokeViolations) ? pSum.strokeViolations : []);
  const nStroke = strokeArr.length;
  const sweepSteps = Number(pObj.sweepSteps ?? pSum.sweepSteps ?? 0);
  const sweepFirstT = sweepArr.length > 0 && Number.isFinite(Number(sweepArr[0].firstT))
    ? Number(sweepArr[0].firstT)
    : null;
  const linkages = Array.isArray(pObj.linkages)
    ? pObj.linkages
    : (Array.isArray(pSum.linkages) ? pSum.linkages : []);

  let label = 'CLEAR';
  let ok = true;
  if (nInter > 0) {
    label = `${nInter} OVERLAP${nInter === 1 ? '' : 'S'}`;
    ok = false;
  } else if (nStroke > 0) {
    label = 'STROKE LIMIT';
    ok = false;
  } else if (nSweep > 0) {
    label = 'SWEEP HIT';
    ok = false;
  } else if (pObj.ok === false || pSum.ok === false) {
    label = 'CHECK';
    ok = false;
  }
  return {
    label,
    color: ok ? [74, 222, 128] : [248, 113, 113],
    ok,
    nInter,
    nSweep,
    nStroke,
    sweepSteps,
    sweepFirstT,
    linkages,
  };
}

function _bpPoseSweepLinkSummary(infoA, infoB, units, denom) {
  const parts = [];
  const hasIssueA = infoA.nSweep > 0 || infoA.nStroke > 0;
  const hasIssueB = infoB.nSweep > 0 || infoB.nStroke > 0;
  if (hasIssueA || hasIssueB) {
    const pushIssue = (tag, info) => {
      if (info.nSweep > 0) {
        const tTxt = info.sweepFirstT !== null ? ` @ T=${info.sweepFirstT.toFixed(2)}` : '';
        parts.push(`${tag}: ${info.nSweep} SWEEP HIT${info.nSweep === 1 ? '' : 'S'}${tTxt}`);
      } else if (info.nStroke > 0) {
        parts.push(`${tag}: ${info.nStroke} STROKE LIMIT`);
      } else if (info.sweepSteps >= 2) {
        parts.push(`${tag}: ${info.sweepSteps}-STEP CLR`);
      }
    };
    pushIssue('A', infoA);
    pushIssue('B', infoB);
  } else if (infoA.sweepSteps >= 2 && infoB.sweepSteps >= 2 && infoA.sweepSteps === infoB.sweepSteps) {
    parts.push(`A/B: ${infoA.sweepSteps}-STEP CLR`);
  } else {
    if (infoA.sweepSteps >= 2) parts.push(`A: ${infoA.sweepSteps}-STEP CLR`);
    if (infoB.sweepSteps >= 2) parts.push(`B: ${infoB.sweepSteps}-STEP CLR`);
  }

  const allLinks = [...(infoA.linkages || []), ...(infoB.linkages || [])];
  if (allLinks.length > 0) {
    let minLo = Infinity;
    let maxHi = -Infinity;
    let allOk = infoA.nStroke === 0 && infoB.nStroke === 0;
    for (let i = 0; i < allLinks.length; i++) {
      const lk = allLinks[i];
      if (lk.ok === false || lk.inRange === false) allOk = false;
      const lo = Number(lk.minObservedMm ?? lk.minLenMm);
      const hi = Number(lk.maxObservedMm ?? lk.maxLenMm);
      if (Number.isFinite(lo) && lo < minLo) minLo = lo;
      if (Number.isFinite(hi) && hi > maxHi) maxHi = hi;
    }
    if (Number.isFinite(minLo) && Number.isFinite(maxHi)) {
      parts.push(`${_bpFmtDim(minLo, units, denom, true)}-${_bpFmtDim(maxHi, units, denom, true)} ${allOk ? 'OK' : 'LIM'}`);
    } else {
      parts.push(`LINK ${allOk ? 'OK' : 'LIM'}`);
    }
  }
  if (parts.length > 0) return parts.join(' | ');
  if (infoA.ok && infoB.ok) return 'CLEAR (STATIC)';
  return `CHECK (${infoA.nInter + infoB.nInter} OVERLAP${infoA.nInter + infoB.nInter === 1 ? '' : 'S'})`;
}

export function renderPoseComparePNG(input, opts = {}, renderApi = null, polyApi = null) {
  const r = renderApi || opts.renderApi || getDefaultRenderApi();
  const posesObj = input?.poses;
  const poseKeys = posesObj && typeof posesObj === 'object' ? Object.keys(posesObj) : [];
  if (poseKeys.length === 0) {
    throw new Error('renderPoseComparePNG requires an assembly report with non-empty poses.');
  }

  let poseAKey = null;
  let poseAIsBase = true;
  if (opts.poseA !== undefined && opts.poseA !== null && String(opts.poseA).trim() !== '') {
    const reqA = String(opts.poseA);
    if (Object.prototype.hasOwnProperty.call(posesObj, reqA)) {
      poseAKey = reqA;
      poseAIsBase = false;
    } else if (reqA.toLowerCase() === 'base') {
      poseAKey = 'base';
      poseAIsBase = true;
    } else {
      throw new Error(`Unknown poseA "${reqA}". Available: base, ${poseKeys.join(', ')}`);
    }
  } else {
    poseAKey = 'base';
    poseAIsBase = true;
  }

  let poseBKey = null;
  let poseBIsBase = false;
  if (opts.poseB !== undefined && opts.poseB !== null && String(opts.poseB).trim() !== '') {
    const reqB = String(opts.poseB);
    if (Object.prototype.hasOwnProperty.call(posesObj, reqB)) {
      poseBKey = reqB;
      poseBIsBase = false;
    } else if (reqB.toLowerCase() === 'base') {
      poseBKey = 'base';
      poseBIsBase = true;
    } else {
      throw new Error(`Unknown poseB "${reqB}". Available: base, ${poseKeys.join(', ')}`);
    }
  } else {
    const nonIntermediate = poseKeys.filter((k) => !/^(deployed|base|home|rest|zero|0deg)$/i.test(k) && !/half|mid|_45|45deg|partial/i.test(k));
    const pool = nonIntermediate.length > 0 ? nonIntermediate : poseKeys;
    const termRe = /fold.*90|folded$|stow|retract|exten|open|jounce|flip.*180|180/i;
    poseBKey = pool.find((k) => termRe.test(k)) || (nonIntermediate.length > 0 ? nonIntermediate[nonIntermediate.length - 1] : poseKeys[poseKeys.length - 1]);
    poseBIsBase = false;
  }

  const isFast = opts.detail === 'fast';
  const W = Math.max(320, Math.round(opts.width || (isFast ? 960 : 1200)));
  const H = Math.max(240, Math.round(opts.height || (isFast ? 520 : 640)));
  const { units, denom } = _bpResolveUnits(opts);
  const edges = opts.edges !== false;
  const colorBy = opts.colorBy || 'material';
  const colorMode = colorBy === 'overhang' ? 3 : (colorBy === 'mold_draft' ? 2 : 0);
  const partColoring = colorBy === 'part';
  const projs = _bpProjMatrices(opts);
  const viewKey = (opts.view && projs[String(opts.view).toLowerCase()]) ? String(opts.view).toLowerCase() : 'iso';
  const proj = projs[viewKey];
  const domain = opts.domain || input?.domain || 'generic';
  const title = opts.title || input?.title || 'BLOOD-FORGE POSE COMPARE';

  const prepSide = (poseKey, isBase, boxKey) => {
    const rawEntries = _bpExtractPartEntries(input, isBase ? { ...opts, pose: undefined } : { ...opts, pose: poseKey });
    const rawParts = rawEntries.map((e) => e.solid);
    const realParts = rawParts.filter((s) => s?.role !== 'keepout');
    const keepoutParts = rawParts.filter((s) => s?.role === 'keepout');
    const bounds = realParts.length > 0 ? _bpComputeBounds(realParts) : _bpComputeBounds(rawParts);
    const riskArrays = _bpResolveRiskArrays(rawEntries, colorBy, domain);
    const section = _bpResolveSection(bounds, opts);
    const capParts = section ? _bpBuildSectionCaps(rawParts, section, polyApi || opts.polyApi || null) : [];
    const renderParts = capParts.length > 0 ? [...rawParts, ...capParts] : rawParts;
    const renderRisks = (riskArrays && capParts.length > 0)
      ? [...riskArrays, ...capParts.map((c) => new Float32Array(Math.floor(c.verts.length / 3)))]
      : riskArrays;
    const { feaByName, colorByFea } = _bpBuildFeaMap(input, rawParts, { ...opts, colorBy });
    const status = _bpPoseStatusInfo(input, poseKey, isBase);
    const shortName = isBase ? 'BASE' : String(poseKey).toUpperCase();
    const headerTitle = isBase ? 'BASE' : `POSE: ${shortName}`;
    return {
      key: boxKey,
      shortName,
      headerTitle,
      status,
      bounds,
      parts: renderParts,
      keepoutParts,
      feaByName,
      useFea: colorBy === 'fea' && colorByFea && colorMode === 0 && !partColoring,
      riskArrays: renderRisks,
      section,
    };
  };

  const sideA = prepSide(poseAKey, poseAIsBase, 'POSE_A');
  const sideB = prepSide(poseBKey, poseBIsBase, 'POSE_B');

  const headerH = 38;
  const footerH = 74;
  const gap = 8;
  const pw = Math.floor((W - 24) / 2);
  const ph = H - headerH - footerH - 16;
  const boxA = { key: 'POSE_A', x: 8, y: headerH + 8, w: pw, h: ph, ...proj, fea: sideA.useFea };
  const boxB = { key: 'POSE_B', x: 8 + pw + gap, y: headerH + 8, w: W - 16 - pw - gap, h: ph, ...proj, fea: sideB.useFea };

  const panels = [
    {
      parts: sideA.parts,
      box: boxA,
      feaByName: sideA.feaByName,
      colorMode,
      partColoring,
      riskArrays: sideA.riskArrays,
      section: sideA.section,
    },
    {
      parts: sideB.parts,
      box: boxB,
      feaByName: sideB.feaByName,
      colorMode,
      partColoring,
      riskArrays: sideB.riskArrays,
      section: sideB.section,
    },
  ];

  const sides = [sideA, sideB];
  const boxes = [boxA, boxB];

  const buildHudOps = () => {
    const ops = [];
    let text = '';
    const pushStr = (raw) => {
      const s = _bpNormFontText(raw);
      const off = text.length;
      text += s;
      return [off, s.length];
    };
    const fillRect = (x, y, w, h, rgb) => ops.push(2, Math.round(x), Math.round(y), Math.round(w), Math.round(h), rgb[0], rgb[1], rgb[2]);
    const strokeRect = (x, y, w, h, rgb) => ops.push(3, Math.round(x), Math.round(y), Math.round(w), Math.round(h), rgb[0], rgb[1], rgb[2]);
    const drawLine = (x0, y0, x1, y1, rgb) => ops.push(4, Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1), rgb[0], rgb[1], rgb[2]);
    const drawText = (x, y, str, rgb, scale = 1, align = 0) => {
      const [off, len] = pushStr(str);
      ops.push(5, Math.round(x), Math.round(y), scale, align, rgb[0], rgb[1], rgb[2], off, len);
    };

    const pal = _bpThemePalette(opts.theme);
    const borderCol = pal.borderRgb;
    const allOk = sideA.status.ok && sideB.status.ok;
    const topCol = allOk ? pal.statusOkRgb : pal.statusErrRgb;
    const topStatus = allOk ? 'CLEAR' : 'CHECK';
    const rightHdr = `POSE COMPARE - ${topStatus} - ${_bpFmtHeaderUnits(units, denom)}`;
    const availTitleW = Math.max(100, W - 30 - _bpTextWidth(rightHdr, 1) - 16);
    const titleScale = _bpTextWidth(title, 2) <= availTitleW ? 2 : 1;
    fillRect(0, 0, W, 3, topCol);
    strokeRect(0, 0, W, H, borderCol);
    drawText(14, titleScale === 2 ? 14 : 17, _bpFitText(title, titleScale, availTitleW), pal.titleRgb, titleScale, 0);
    drawText(W - 16, 17, rightHdr, topCol, 1, 2);

    const edgeCache = new Map();
    for (let i = 0; i < 2; i++) {
      const side = sides[i];
      const box = boxes[i];
      if (side.keepoutParts.length > 0) {
        _bpRenderKeepoutWireOps(side.keepoutParts, side.parts, box, drawLine, 42, [56, 189, 248], edgeCache);
      }
      strokeRect(box.x, box.y, box.w, box.h, borderCol);

      const badgeText = `${side.headerTitle} - ${side.status.label}`;
      const badgeW = _bpTextWidth(badgeText, 1) + 10;
      const sideCol = side.status.ok ? pal.statusOkRgb : pal.statusErrRgb;
      fillRect(box.x + 6, box.y + 5, badgeW, 14, pal.labelBgRgb);
      strokeRect(box.x + 6, box.y + 5, badgeW, 14, borderCol);
      drawText(box.x + 11, box.y + 9, badgeText, sideCol, 1, 0);

      if (side.keepoutParts.length > 0) {
        const kx = box.x + 6;
        const ky = box.y + box.h - 22;
        fillRect(kx, ky, 68, 16, pal.labelBgRgb);
        strokeRect(kx, ky, 68, 16, borderCol);
        drawLine(kx + 5, ky + 8, kx + 10, ky + 8, [56, 189, 248]);
        drawLine(kx + 13, ky + 8, kx + 18, ky + 8, [56, 189, 248]);
        drawText(kx + 22, ky + 5, 'KEEPOUT', pal.isLight ? [2, 132, 199] : [125, 211, 252], 1, 0);
      }
    }

    const [envKeyA, envValA] = _bpFmtEnvelope(sideA.bounds, units, denom, true);
    const [, envValB] = _bpFmtEnvelope(sideB.bounds, units, denom, true);
    const envUnitMatch = envKeyA.match(/\(([^)]+)\)/);
    const envUnitTag = envUnitMatch ? ` (${envUnitMatch[1]})` : '';
    const sweepSummary = _bpPoseSweepLinkSummary(sideA.status, sideB.status, units, denom);

    const cols = [
      [`${sideA.shortName} ENV${envUnitTag}`, envValA],
      [`${sideB.shortName} ENV${envUnitTag}`, envValB],
      ['SWEEP / LINKAGES', sweepSummary],
    ];
    fillRect(8, H - footerH, W - 16, footerH - 8, pal.footerBgRgb);
    strokeRect(8, H - footerH, W - 16, footerH - 8, borderCol);
    const colW = (W - 24) / cols.length;
    const maxW = colW - 20;
    const valScale = cols.every(([, v]) => _bpTextWidth(v, 2) <= maxW) ? 2 : 1;
    const vy = valScale === 2 ? H - footerH + 34 : H - footerH + 38;
    for (let i = 0; i < cols.length; i++) {
      const [k, v] = cols[i];
      const cx = Math.round(14 + i * colW);
      if (i > 0) fillRect(cx - 2, H - footerH + 8, 1, footerH - 22, pal.dividerRgb);
      drawText(cx + 10, H - footerH + 16, _bpFitText(k, 1, maxW), pal.footerKeyRgb, 1, 0);
      drawText(cx + 10, vy, _bpFitText(v, valScale, maxW), pal.footerValRgb, valScale, 0);
    }
    return { ops, text };
  };

  return r.renderMultiSceneCompositePng(W, H, panels, buildHudOps, edges, 42, { theme: opts.theme });
}

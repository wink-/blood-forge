// Slicer-native 3MF exporter delegating ALL XML generation, IEEE CRC-32, RFC 1951 DEFLATE,
// and PKZIP packing to zero-import Blood `blood_render.wasm` (`render_pack_3mf`).
// Compatible with Bambu Studio, PrusaSlicer, OrcaSlicer, Cura, and Windows 3D Builder.
// All private helpers use the `_mf` prefix for pack_studio.mjs concatenation safety.
import { getDefaultRenderApi } from './render.mjs';

function _mfInferFilamentType(matName) {
  const s = String(matName || '').toUpperCase();
  if (s.includes('PETG')) return 'PETG';
  if (s.includes('ASA')) return 'ASA';
  if (s.includes('ABS')) return 'ABS';
  if (s.includes('TPU')) return 'TPU';
  if (s.includes('NYLON') || s.includes('PA12') || s.includes('PA6')) return 'PA';
  if (s.includes('PC')) return 'PC';
  if (s.includes('STEEL') || s.includes('IRON')) return 'Steel';
  if (s.includes('ALUM')) return 'Aluminum';
  if (s.includes('CEDAR') || s.includes('FIR') || s.includes('BIRCH') || s.includes('WOOD') || s.includes('PLY')) return 'Wood';
  if (s.includes('CONCRETE') || s.includes('CEMENT')) return 'Concrete';
  if (s.includes('SILICONE') || s.includes('MOLD')) return 'Silicone';
  return 'PLA';
}

function _mfClampU8(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function _mfParseColor(col) {
  if (typeof col === 'string') {
    const hex = col.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        255,
      ];
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        parseInt(hex.slice(6, 8), 16),
      ];
    }
  }
  if (Array.isArray(col) || col instanceof Float32Array || col instanceof Float64Array) {
    const r = Number(col[0] ?? 0.68);
    const g = Number(col[1] ?? 0.72);
    const b = Number(col[2] ?? 0.78);
    const a = col.length >= 4 ? Number(col[3]) : 1.0;
    const scale = (r <= 1.0 && g <= 1.0 && b <= 1.0 && a <= 1.0) ? 255 : 1;
    return [_mfClampU8(r * scale), _mfClampU8(g * scale), _mfClampU8(b * scale), _mfClampU8(a * scale)];
  }
  return [173, 184, 199, 255];
}

function _mfDocFlags(slicer) {
  const k = String(slicer || 'all').toLowerCase();
  if (k === 'core') return 0;
  if (k === 'bambu' || k === 'orca') return 1 | 4;
  if (k === 'prusa') return 2;
  return 1 | 2 | 4;
}

export function export3MF(parts, titleOrOpts = 'blood-forge model', renderApi = null) {
  const list = Array.isArray(parts) ? parts : (parts ? [parts] : []);
  const opts = typeof titleOrOpts === 'string'
    ? { title: titleOrOpts }
    : (titleOrOpts && typeof titleOrOpts === 'object' ? titleOrOpts : {});

  const title = String(opts.title || 'blood-forge model');
  const designer = opts.designer ? String(opts.designer) : '';
  const description = opts.description ? String(opts.description) : '';
  const docFlags = _mfDocFlags(opts.slicer);
  const coordFlags = opts.coordsAlreadyZUp ? 1 : 0;

  const enc = new TextEncoder();
  const strChunks = [];
  let strLen = 0;
  const internStr = (s) => {
    const text = String(s ?? '');
    if (!text) return [0, 0];
    const bytes = enc.encode(text);
    const off = strLen;
    strChunks.push(bytes);
    strLen += bytes.length;
    return [off, bytes.length];
  };

  const paletteRgba = [];
  const paletteMeta = [];
  const paletteMap = new Map();
  const ensurePaletteSlot = (matName, filType, rgba) => {
    const key = `${matName}|${filType}|${rgba[0]},${rgba[1]},${rgba[2]},${rgba[3]}`;
    if (paletteMap.has(key)) return paletteMap.get(key);
    const slot = paletteMap.size;
    paletteMap.set(key, slot);
    paletteRgba.push(rgba[0], rgba[1], rgba[2], rgba[3]);
    const [mOff, mLen] = internStr(matName);
    const [fOff, fLen] = internStr(filType);
    paletteMeta.push(mOff, mLen, fOff, fLen);
    return slot;
  };

  const [titleOff, titleLen] = internStr(title);
  const [desOff, desLen] = internStr(designer);
  const [descOff, descLen] = internStr(description);

  const customMeta = [];
  if (opts.metadata && typeof opts.metadata === 'object') {
    for (const [k, v] of Object.entries(opts.metadata)) {
      if (v === undefined || v === null) continue;
      const [kOff, kLen] = internStr(k);
      const [vOff, vLen] = internStr(v);
      customMeta.push(0xFFFFFFFF, kOff, kLen, vOff, vLen);
    }
  }

  let totalVerts = 0;
  let totalTris = 0;
  let totalTriCols = 0;
  const normParts = [];
  let maxPlateSeen = 1;

  for (let idx = 0; idx < list.length; idx++) {
    const raw = list[idx];
    if (!raw) continue;
    const isDesc = raw.solid && raw.solid.verts && raw.solid.tris;
    const solid = isDesc ? raw.solid : raw;
    if (!solid || !solid.verts || !solid.tris) continue;
    const sm = { ...(solid.slicerMeta || {}), ...(isDesc ? raw : {}) };
    const name = sm.name || solid.name || `part_${idx + 1}`;
    const matName = sm.material || solid.material || 'PLA';
    const filType = sm.filamentType || _mfInferFilamentType(matName);
    const rgba = _mfParseColor(sm.color ?? solid.color);
    const colIdx = ensurePaletteSlot(matName, filType, rgba);

    const verts = solid.verts;
    const tris = solid.tris;
    const vCnt = Math.floor(verts.length / 3);
    const tCnt = Math.floor(tris.length / 3);

    let triCols = null;
    if (Array.isArray(sm.triColors) || sm.triColors instanceof Int32Array || sm.triColors instanceof Uint32Array) {
      triCols = new Int32Array(tCnt);
      for (let ti = 0; ti < tCnt; ti++) {
        const entry = sm.triColors[ti];
        if (entry === undefined || entry === null || entry === -1) {
          triCols[ti] = -1;
        } else if (typeof entry === 'number') {
          triCols[ti] = entry >= 0 ? Math.round(entry) : -1;
        } else {
          const tcRgba = _mfParseColor(entry);
          triCols[ti] = ensurePaletteSlot(matName, filType, tcRgba);
        }
      }
      totalTriCols += tCnt;
    }

    const plateId = Math.max(1, Math.round(sm.plate ?? 1));
    if (plateId > maxPlateSeen) maxPlateSeen = plateId;
    const extruder = Math.max(1, Math.round(sm.extruder ?? (colIdx + 1)));
    const wallLoops = sm.wallLoops ?? opts.defaultWallLoops ?? 0;
    const infillPct = sm.infillPct ?? opts.defaultInfillPct ?? -1;
    const supportFlag = sm.support === undefined || sm.support === null ? -1 : (sm.support ? 1 : 0);
    const printable = sm.printable === false ? 0 : 1;
    const xf = (Array.isArray(sm.transform) && sm.transform.length === 12)
      ? sm.transform
      : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

    const [nmOff, nmLen] = internStr(name);
    const [mOff, mLen] = internStr(matName);
    if (sm.metadata && typeof sm.metadata === 'object') {
      for (const [k, v] of Object.entries(sm.metadata)) {
        if (v === undefined || v === null) continue;
        const [kOff, kLen] = internStr(k);
        const [vOff, vLen] = internStr(v);
        customMeta.push(normParts.length, kOff, kLen, vOff, vLen);
      }
    }

    normParts.push({
      verts, tris, vCnt, tCnt,
      vOff: totalVerts,
      tOff: totalTris,
      triCols,
      triColOff: triCols ? (totalTriCols - tCnt) : -1,
      objId: 10 + normParts.length,
      nmOff, nmLen,
      colIdx,
      extruder,
      plateId,
      wallLoops: Number.isFinite(Number(wallLoops)) ? Math.max(0, Math.round(Number(wallLoops))) : 0,
      infillPct: Number.isFinite(Number(infillPct)) ? Number(infillPct) : -1,
      supportFlag,
      printable,
      mOff, mLen,
      xf,
    });
    totalVerts += vCnt;
    totalTris += tCnt;
  }

  const flatVerts = new Float64Array(totalVerts * 3);
  const flatTris = new Uint32Array(totalTris * 3);
  const flatTriCols = new Int32Array(totalTriCols);
  const partMeta = new Float64Array(normParts.length * 17);
  const partXforms = new Float64Array(normParts.length * 12);

  for (let i = 0; i < normParts.length; i++) {
    const p = normParts[i];
    flatVerts.set(p.verts.length > p.vCnt * 3 ? p.verts.subarray(0, p.vCnt * 3) : p.verts, p.vOff * 3);
    flatTris.set(p.tris.length > p.tCnt * 3 ? p.tris.subarray(0, p.tCnt * 3) : p.tris, p.tOff * 3);
    if (p.triCols && p.triColOff >= 0) flatTriCols.set(p.triCols, p.triColOff);
    const b = i * 17;
    partMeta[b] = p.vOff;
    partMeta[b + 1] = p.vCnt;
    partMeta[b + 2] = p.tOff;
    partMeta[b + 3] = p.tCnt;
    partMeta[b + 4] = p.triColOff;
    partMeta[b + 5] = p.objId;
    partMeta[b + 6] = p.nmOff;
    partMeta[b + 7] = p.nmLen;
    partMeta[b + 8] = p.colIdx;
    partMeta[b + 9] = p.extruder;
    partMeta[b + 10] = p.plateId;
    partMeta[b + 11] = p.wallLoops;
    partMeta[b + 12] = p.infillPct;
    partMeta[b + 13] = p.supportFlag;
    partMeta[b + 14] = p.printable;
    partMeta[b + 15] = p.mOff;
    partMeta[b + 16] = p.mLen;
    partXforms.set(p.xf, i * 12);
  }

  const platesInput = Array.isArray(opts.plates) && opts.plates.length > 0
    ? opts.plates
    : Array.from({ length: maxPlateSeen }, (_, k) => ({ id: k + 1, name: `Plate ${k + 1}`, bedW: opts.bedW ?? 250, bedD: opts.bedD ?? 210 }));
  const plateMeta = new Float64Array(platesInput.length * 5);
  for (let i = 0; i < platesInput.length; i++) {
    const pl = platesInput[i];
    const pid = Math.max(1, Math.round(pl.id ?? (i + 1)));
    const [pOff, pLen] = internStr(pl.name || `Plate ${pid}`);
    plateMeta[i * 5] = pid;
    plateMeta[i * 5 + 1] = pOff;
    plateMeta[i * 5 + 2] = pLen;
    plateMeta[i * 5 + 3] = Number(pl.bedW ?? opts.bedW ?? 250);
    plateMeta[i * 5 + 4] = Number(pl.bedD ?? opts.bedD ?? 210);
  }

  const headerMeta = Uint32Array.from([
    titleOff, titleLen, desOff, desLen, descOff, descLen, docFlags, coordFlags, 0, 0,
  ]);
  const strBuf = new Uint8Array(strLen);
  let pos = 0;
  for (const ch of strChunks) { strBuf.set(ch, pos); pos += ch.length; }

  const r = renderApi || getDefaultRenderApi();
  return r.pack3MF({
    verts: flatVerts,
    tris: flatTris,
    triColors: flatTriCols,
    partMeta,
    partXforms,
    paletteRgba: Uint32Array.from(paletteRgba),
    paletteMeta: Uint32Array.from(paletteMeta),
    plateMeta,
    headerMeta,
    customMeta: Uint32Array.from(customMeta),
    strBuf,
  });
}

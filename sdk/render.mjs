// JS API wrapping zero-import Blood `blood_render.wasm` (v0.7.0):
//   - RFC 1951 hash-chain LZ77 DEFLATE (LUT), RFC 1950 Zlib, IEEE CRC-32, Adler-32
//   - Fast 2-way Sub/Up PNG RGB encoder & DEFLATE-compressed PKZIP (.3MF) packer
//   - Banded 2x SSAA Z-buffer with section cuts, Blood-native FEA/DFM colormaps & CAD outlines
//   - Bit-packed 5x7 bitmap text & HUD canvas command interpreter (incl. FEA_BAR & RISK_BAR)
//   - Zero-copy Blood -> WebGPU vertex/normal/FEA-beam/ground-grid buffer packer
// All private helpers use the `_rn`/`_RN_` prefix for pack_studio.mjs concatenation safety.
import { withArena } from './wasm_loader.mjs';
import { loadLocalKernelSync } from './standalone.mjs';

let _rnDefaultRender = null;

const _RN_PART_PALETTE = [
  [0.24, 0.64, 0.94],
  [0.96, 0.56, 0.18],
  [0.20, 0.80, 0.52],
  [0.86, 0.36, 0.82],
  [0.96, 0.80, 0.22],
  [0.22, 0.82, 0.86],
  [0.94, 0.34, 0.36],
  [0.58, 0.48, 0.96],
  [0.62, 0.84, 0.28],
  [0.92, 0.46, 0.62],
  [0.44, 0.74, 0.68],
  [0.88, 0.68, 0.44],
  [0.98, 0.92, 0.52],
  [0.18, 0.50, 0.88],
  [0.98, 0.64, 0.78],
  [0.42, 0.94, 0.34],
  [0.78, 0.22, 0.48],
  [0.56, 0.86, 0.98],
  [0.72, 0.32, 0.14],
  [0.84, 0.86, 0.90],
];

export function setDefaultRenderApi(api) {
  _rnDefaultRender = api;
}

export function getDefaultRenderApi(loadLocal = false) {
  if (loadLocal && !_rnDefaultRender && typeof loadLocalKernelSync === 'function') {
    return createRenderApi(loadLocalKernelSync('render'));
  }
  if (!_rnDefaultRender) {
    throw new Error('blood_render.wasm is not initialized yet. Call await createForge() first.');
  }
  return _rnDefaultRender;
}

function _rnToU8(data) {
  if (data instanceof Uint8Array) return data;
  if (typeof data === 'string') return new TextEncoder().encode(data);
  return Uint8Array.from(data || []);
}

function _rnFeaMemberNames(s) {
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

function _rnSolidHasFeaMember(s, feaNameSet) {
  if (!feaNameSet || !s) return false;
  if (feaNameSet.has(s.name)) return true;
  const linked = _rnFeaMemberNames(s);
  for (const nm of linked) {
    if (feaNameSet.has(nm)) return true;
  }
  return false;
}

function _rnKeepoutAabbEdges(v) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return [];
  const corners = [
    [minX, minY, minZ], [maxX, minY, minZ], [maxX, maxY, minZ], [minX, maxY, minZ],
    [minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ],
  ];
  const pairs = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  return pairs.map(([a, b]) => [
    corners[a][0], corners[a][1], corners[a][2],
    corners[b][0], corners[b][1], corners[b][2],
  ]);
}

function _rnExtractKeepoutEdges(solid, creaseDeg = 20) {
  const v = solid?.verts;
  const t = solid?.tris;
  if (!v || v.length < 3) return [];
  if (!t || t.length < 3) return _rnKeepoutAabbEdges(v);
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
  if (out.length === 0) return _rnKeepoutAabbEdges(v);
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

export function createRenderApi(ex) {
  const version = ex.render_version() >>> 0;

  // Persistent reusable WASM output buffers for zero-copy WebGPU vertex/line streaming.
  let solidPtr = 0;
  let solidCapBytes = 0;
  let linePtr = 0;
  let lineCapBytes = 0;

  const ensurePersistent = (kind, neededBytes) => {
    const safeBytes = Math.max(256, Math.ceil(neededBytes / 256) * 256);
    if (kind === 'solid') {
      if (safeBytes > solidCapBytes) {
        if (solidPtr) ex.blood_free(solidPtr, solidCapBytes);
        solidCapBytes = Math.max(safeBytes, solidCapBytes * 2);
        solidPtr = ex.blood_alloc(solidCapBytes, 16) >>> 0;
        if (!solidPtr) throw new Error(`blood_alloc(${solidCapBytes}, 16) failed for WebGPU solid buffer`);
      }
      return solidPtr;
    }
    if (safeBytes > lineCapBytes) {
      if (linePtr) ex.blood_free(linePtr, lineCapBytes);
      lineCapBytes = Math.max(safeBytes, lineCapBytes * 2);
      linePtr = ex.blood_alloc(lineCapBytes, 16) >>> 0;
      if (!linePtr) throw new Error(`blood_alloc(${lineCapBytes}, 16) failed for WebGPU line buffer`);
    }
    return linePtr;
  };

  const crc32 = (data) => withArena(ex, (a) => {
    const src = _rnToU8(data);
    if (src.length === 0) return 0;
    const buf = a.u8In(src);
    return ex.render_crc32(buf.ptr, buf.len) >>> 0;
  });

  const adler32 = (data) => withArena(ex, (a) => {
    const src = _rnToU8(data);
    if (src.length === 0) return 1;
    const buf = a.u8In(src);
    return ex.render_adler32(buf.ptr, buf.len) >>> 0;
  });

  const deflateRaw = (data) => withArena(ex, (a) => {
    const src = _rnToU8(data);
    const inBuf = a.u8In(src);
    const maxOut = src.length + Math.ceil(src.length / 65535 + 1) * 5 + 16;
    const outBuf = a.u8Out(maxOut);
    const written = ex.render_deflate_raw(inBuf.ptr, inBuf.len, outBuf.ptr, outBuf.len) >>> 0;
    if (!written) throw new Error(`render_deflate_raw failed (in=${src.length}, cap=${maxOut})`);
    return outBuf.read(written);
  });

  const zlibCompress = (data) => withArena(ex, (a) => {
    const src = _rnToU8(data);
    const inBuf = a.u8In(src);
    const maxOut = src.length + Math.ceil(src.length / 65535 + 1) * 5 + 24;
    const outBuf = a.u8Out(maxOut);
    const written = ex.render_zlib_compress(inBuf.ptr, inBuf.len, outBuf.ptr, outBuf.len) >>> 0;
    if (!written) throw new Error(`render_zlib_compress failed (in=${src.length}, cap=${maxOut})`);
    return outBuf.read(written);
  });

  const encodePngRgb = (rgb, width, height) => withArena(ex, (a) => {
    const src = _rnToU8(rgb);
    const rawLen = height * (width * 3 + 1);
    const maxOut = rawLen + Math.ceil(rawLen / 65535 + 1) * 5 + 128;
    const inBuf = a.u8In(src);
    const outBuf = a.u8Out(maxOut);
    const written = ex.render_encode_png_rgb(inBuf.ptr, inBuf.len, width >>> 0, height >>> 0, outBuf.ptr, outBuf.len) >>> 0;
    if (!written) throw new Error(`render_encode_png_rgb failed (${width}x${height})`);
    return outBuf.read(written);
  });

  const zipPack = (entries) => withArena(ex, (a) => {
    const enc = new TextEncoder();
    const list = Array.isArray(entries) ? entries : [];
    const nameChunks = [];
    const dataChunks = [];
    const meta = new Uint32Array(list.length * 4);
    let nOff = 0;
    let dOff = 0;
    for (let i = 0; i < list.length; i++) {
      const nameBytes = enc.encode(list[i].name);
      const bodyBytes = list[i].data instanceof Uint8Array ? list[i].data : enc.encode(list[i].data);
      meta[i * 4] = nOff;
      meta[i * 4 + 1] = nameBytes.length;
      meta[i * 4 + 2] = dOff;
      meta[i * 4 + 3] = bodyBytes.length;
      nameChunks.push(nameBytes);
      dataChunks.push(bodyBytes);
      nOff += nameBytes.length;
      dOff += bodyBytes.length;
    }
    const allNames = new Uint8Array(nOff);
    let p = 0;
    for (const c of nameChunks) { allNames.set(c, p); p += c.length; }
    const allData = new Uint8Array(dOff);
    p = 0;
    for (const c of dataChunks) { allData.set(c, p); p += c.length; }

    const mIn = a.u32In(meta);
    const nIn = a.u8In(allNames);
    const dIn = a.u8In(allData);
    const maxOut = dOff + nOff * 2 + list.length * 100 + Math.ceil(dOff / 65535 + 1) * 16 + 128;
    const outBuf = a.u8Out(maxOut);
    const written = ex.render_zip_pack(mIn.ptr, mIn.len, nIn.ptr, nIn.len, dIn.ptr, dIn.len, outBuf.ptr, outBuf.len) >>> 0;
    if (!written) throw new Error(`render_zip_pack failed (entries=${list.length}, data=${dOff})`);
    return outBuf.read(written);
  });

  // Pack all parts once into flat typed arrays shared across all blueprint view panels.
  const _rnPackRasterScene = (parts, opts = {}) => {
    const feaByName = opts.feaByName || null;
    const colorMode = opts.colorMode || 0;
    const partColoring = Boolean(opts.partColoring);
    const riskArrays = opts.riskArrays || null;
    const needRisks = colorMode === 1 || colorMode === 2;

    let totalVF = 0;
    let totalTI = 0;
    let totalVerts = 0;
    for (const s of parts) {
      const isKeepout = s?.role === 'keepout';
      totalVF += s.verts.length;
      if (!isKeepout) totalTI += s.tris.length;
      totalVerts += Math.floor(s.verts.length / 3);
    }
    const flatVerts = new Float64Array(totalVF);
    const flatTris = new Uint32Array(totalTI);
    const flatRisks = new Float32Array(needRisks ? totalVerts : 0);
    const partMeta = new Float64Array(parts.length * 9);
    const partColors = [];
    let vBase = 0;
    let tBase = 0;
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i];
      const isKeepout = s?.role === 'keepout';
      flatVerts.set(s.verts, vBase * 3);
      const vCnt = Math.floor(s.verts.length / 3);
      let tCnt = 0;
      if (!isKeepout) {
        flatTris.set(s.tris, tBase * 3);
        tCnt = Math.floor(s.tris.length / 3);
      }
      if (!isKeepout && needRisks && riskArrays && riskArrays[i] && riskArrays[i].length > 0) {
        const src = riskArrays[i];
        flatRisks.set(src.length > vCnt ? src.subarray(0, vCnt) : src, vBase);
      }
      const baseCol = partColoring
        ? _RN_PART_PALETTE[i % _RN_PART_PALETTE.length]
        : (s.color || [0.68, 0.74, 0.82]);
      let feaMem = null;
      if (feaByName) {
        const linked = _rnFeaMemberNames(s);
        if (linked.length > 0) {
          let bestUtil = -1;
          for (const nm of linked) {
            const m = feaByName.get(nm);
            if (m) {
              const u = Number.isFinite(m.util) ? m.util : 0;
              if (u > bestUtil) {
                bestUtil = u;
                feaMem = m;
              }
            }
          }
        }
        if (!feaMem) feaMem = feaByName.get(s.name) || null;
      }
      partColors.push({ baseCol, feaMem });
      const mb = i * 9;
      partMeta[mb] = vBase;
      partMeta[mb + 1] = vCnt;
      partMeta[mb + 2] = tBase;
      partMeta[mb + 3] = tCnt;
      partMeta[mb + 4] = baseCol[0];
      partMeta[mb + 5] = baseCol[1];
      partMeta[mb + 6] = baseCol[2];
      partMeta[mb + 7] = 0;
      partMeta[mb + 8] = i + 1;
      vBase += vCnt;
      tBase += tCnt;
    }
    return { flatVerts, flatTris, flatRisks, partMeta, partColors };
  };

  // Encode FEA utilization natively in part_meta[mb+7] = 1.0 + util (Blood calls stress_color_rgb).
  const _rnUpdateMetaForPanel = (partMeta, partColors, useFea, hasFeaMap) => {
    for (let i = 0; i < partColors.length; i++) {
      const { baseCol, feaMem } = partColors[i];
      const mb = i * 9;
      if (useFea && feaMem) {
        const u = Math.max(0, Math.min(1, feaMem.util || 0));
        partMeta[mb + 4] = baseCol[0];
        partMeta[mb + 5] = baseCol[1];
        partMeta[mb + 6] = baseCol[2];
        partMeta[mb + 7] = 1.0 + u;
      } else if (useFea && hasFeaMap) {
        partMeta[mb + 4] = 0.22;
        partMeta[mb + 5] = 0.26;
        partMeta[mb + 6] = 0.33;
        partMeta[mb + 7] = 0;
      } else {
        partMeta[mb + 4] = baseCol[0];
        partMeta[mb + 5] = baseCol[1];
        partMeta[mb + 6] = baseCol[2];
        partMeta[mb + 7] = 0;
      }
    }
  };

  const _rnBuildProjCfg = (box, pw, ph, dstX, dstY, dstStride, pad, edges, section, colorMode, bgRgb = null) => {
    const bg = Array.isArray(bgRgb) && bgRgb.length === 3 ? bgRgb : [15, 21, 32];
    const cfg = new Float64Array(26);
    cfg.set(box.mat, 0);
    cfg.set(box.dir, 9);
    cfg[12] = box.x; cfg[13] = box.y; cfg[14] = pw; cfg[15] = ph;
    cfg[16] = dstX; cfg[17] = dstY; cfg[18] = dstStride;
    cfg[19] = pad;
    cfg[20] = edges ? 1.0 : 0.0;
    cfg[21] = (bg[0] << 16) | (bg[1] << 8) | bg[2];
    cfg[22] = section?.enabled ? 1.0 : 0.0;
    cfg[23] = section?.enabled ? Number(section.y) : 0.0;
    cfg[24] = section?.rimBand > 0 ? Number(section.rimBand) : 2.0;
    cfg[25] = colorMode || 0;
    return cfg;
  };

  // Single-arena batch rasterizer + PNG encoder for multiple SVG view panels (zero 4x re-marshal).
  const rasterPanelsPng = (parts, boxes, opts = {}) => withArena(ex, (a) => {
    const feaByName = opts.feaByName || null;
    const pad = opts.pad ?? 42;
    const edges = opts.edges !== false;
    const section = opts.section || null;
    const colorMode = opts.colorMode || 0;
    const partColoring = Boolean(opts.partColoring);
    const riskArrays = opts.riskArrays || null;
    const panelBg = opts.panelBg || (opts.theme === 'light' ? [248, 250, 252] : null);

    const scene = _rnPackRasterScene(parts, { feaByName, colorMode, partColoring, riskArrays });
    const vIn = a.f64In(scene.flatVerts);
    const tIn = a.u32In(scene.flatTris);
    const rIn = a.f32In(scene.flatRisks);
    const rectOut = a.f64Out(4);

    let maxPx = 400;
    let maxRawLen = 400 * 3 + 1;
    const dims = boxes.map((box) => {
      const pw = Math.max(20, Math.round(box.w - 2));
      const ph = Math.max(20, Math.round(box.h - 2));
      maxPx = Math.max(maxPx, pw * ph);
      maxRawLen = Math.max(maxRawLen, ph * (pw * 3 + 1));
      return { pw, ph };
    });

    const rgbOut = a.u8Out(maxPx * 3);
    const maxPng = maxRawLen + Math.ceil(maxRawLen / 65535 + 1) * 5 + 128;
    const pngOut = a.u8Out(maxPng);

    const results = [];
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      const { pw, ph } = dims[i];
      _rnUpdateMetaForPanel(scene.partMeta, scene.partColors, Boolean(box.fea) && colorMode === 0 && !partColoring, Boolean(feaByName));
      const mIn = a.f64In(scene.partMeta);
      const cfg = _rnBuildProjCfg(box, pw, ph, 0, 0, pw, pad, edges, section, colorMode, panelBg);
      const cIn = a.f64In(cfg);
      const ok = ex.render_raster_panel(
        vIn.ptr, vIn.len,
        tIn.ptr, tIn.len,
        rIn.ptr, rIn.len,
        mIn.ptr, mIn.len,
        cIn.ptr, cIn.len,
        rgbOut.ptr, pw * ph * 3,
        rectOut.ptr, rectOut.len,
      ) >>> 0;
      if (!ok) throw new Error(`render_raster_panel failed on ${box.key || i}`);

      const written = ex.render_encode_png_rgb(rgbOut.ptr, pw * ph * 3, pw >>> 0, ph >>> 0, pngOut.ptr, pngOut.len) >>> 0;
      if (!written) throw new Error('render_encode_png_rgb failed on panel');
      const r = rectOut.read(4);
      results.push({
        png: pngOut.read(written),
        pw,
        ph,
        rect: { x0: r[0], y0: r[1], x1: r[2], y1: r[3] },
      });
    }
    return results;
  });

  const rasterPanelPng = (parts, projCfg, feaByName, useFea, pad = 42, edges = true, extraOpts = {}) => {
    return rasterPanelsPng(parts, [{ ...projCfg, fea: useFea }], {
      feaByName,
      pad,
      edges,
      ...extraOpts,
    })[0];
  };

  // Single-allocation WASM blueprint compositor: clears canvas, rasterizes all panels directly
  // into the WASM canvas buffer, draws crisp bitmap HUD/dims/FEA/RISK bar, and PNG-encodes in-place.
  const renderBlueprintCompositePng = (W, H, parts, layout, feaByName, buildHudOps, edges = true, pad = 42, extraOpts = {}) => withArena(ex, (a) => {
    const section = extraOpts.section || null;
    const colorMode = extraOpts.colorMode || 0;
    const partColoring = Boolean(extraOpts.partColoring);
    const riskArrays = extraOpts.riskArrays || null;
    const isLight = extraOpts?.theme === 'light';
    const panelBg = extraOpts.panelBg || (isLight ? [248, 250, 252] : null);

    const canvasOut = a.u8Out(W * H * 3);
    const enc = new TextEncoder();

    const runOps = (opsArr, textStr) => {
      const txtBytes = enc.encode(textStr);
      const oIn = a.i32In(opsArr);
      const sIn = a.u8In(txtBytes);
      const ok = ex.render_canvas_draw(W >>> 0, H >>> 0, oIn.ptr, oIn.len, sIn.ptr, sIn.len, canvasOut.ptr, canvasOut.len) >>> 0;
      if (!ok) throw new Error('render_canvas_draw failed');
    };

    // 1. Background clear (#0b0e14 dark, #ffffff light)
    runOps(isLight ? [1, 255, 255, 255] : [1, 11, 14, 20], '');

    // 2. Pack scene geometry ONCE inside WASM arena & rasterize every panel straight into canvasOut
    const scene = _rnPackRasterScene(parts, { feaByName, colorMode, partColoring, riskArrays });
    const vIn = a.f64In(scene.flatVerts);
    const tIn = a.u32In(scene.flatTris);
    const rIn = a.f32In(scene.flatRisks);
    const rectOut = a.f64Out(4);
    const panelRects = [];

    for (const box of layout) {
      const pw = Math.max(20, Math.round(box.w - 2));
      const ph = Math.max(20, Math.round(box.h - 2));
      _rnUpdateMetaForPanel(scene.partMeta, scene.partColors, Boolean(box.fea) && colorMode === 0 && !partColoring, Boolean(feaByName));
      const mIn = a.f64In(scene.partMeta);
      const cfg = _rnBuildProjCfg(box, pw, ph, box.x + 1, box.y + 1, W, pad, edges, section, colorMode, panelBg);
      const cIn = a.f64In(cfg);
      const ok = ex.render_raster_panel(
        vIn.ptr, vIn.len,
        tIn.ptr, tIn.len,
        rIn.ptr, rIn.len,
        mIn.ptr, mIn.len,
        cIn.ptr, cIn.len,
        canvasOut.ptr, canvasOut.len,
        rectOut.ptr, rectOut.len,
      ) >>> 0;
      if (!ok) throw new Error(`render_raster_panel failed on ${box.key}`);
      const r = rectOut.read(4);
      panelRects.push({ x0: r[0], y0: r[1], x1: r[2], y1: r[3] });
    }

    // 3. Draw header, borders, cyan dimensions, FEA/RISK legend bar, panel labels & footer stats
    const { ops, text } = buildHudOps(panelRects);
    runOps(ops, text);

    // 4. Encode PNG directly from WASM canvas buffer — only final compressed bytes cross back to JS
    const rawLen = H * (W * 3 + 1);
    const maxPng = rawLen + Math.ceil(rawLen / 65535 + 1) * 5 + 128;
    const pngOut = a.u8Out(maxPng);
    const written = ex.render_encode_png_rgb(canvasOut.ptr, canvasOut.len, W >>> 0, H >>> 0, pngOut.ptr, pngOut.len) >>> 0;
    if (!written) throw new Error('render_encode_png_rgb failed on composite canvas');
    return pngOut.read(written);
  });

  // Single-arena compositor for side-by-side panels with distinct part sets (e.g. pose compare).
  const renderMultiSceneCompositePng = (W, H, panels, buildHudOps, edges = true, pad = 42, extraOpts = {}) => withArena(ex, (a) => {
    const isLight = extraOpts?.theme === 'light';
    const panelBg = extraOpts?.panelBg || (isLight ? [248, 250, 252] : null);
    const canvasOut = a.u8Out(W * H * 3);
    const enc = new TextEncoder();

    const runOps = (opsArr, textStr) => {
      const txtBytes = enc.encode(textStr);
      const oIn = a.i32In(opsArr);
      const sIn = a.u8In(txtBytes);
      const ok = ex.render_canvas_draw(W >>> 0, H >>> 0, oIn.ptr, oIn.len, sIn.ptr, sIn.len, canvasOut.ptr, canvasOut.len) >>> 0;
      if (!ok) throw new Error('render_canvas_draw failed');
    };

    runOps(isLight ? [1, 255, 255, 255] : [1, 11, 14, 20], '');

    const rectOut = a.f64Out(4);
    const panelRects = [];
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i];
      const box = p.box;
      const pParts = p.parts || [];
      const pFea = p.feaByName || null;
      const pColorMode = p.colorMode || 0;
      const pPartColoring = Boolean(p.partColoring);
      const pRisks = p.riskArrays || null;
      const pSection = p.section || null;
      const pEdges = p.edges !== undefined ? p.edges : edges;
      const pPad = p.pad !== undefined ? p.pad : pad;

      const scene = _rnPackRasterScene(pParts, { feaByName: pFea, colorMode: pColorMode, partColoring: pPartColoring, riskArrays: pRisks });
      _rnUpdateMetaForPanel(scene.partMeta, scene.partColors, Boolean(box.fea) && pColorMode === 0 && !pPartColoring, Boolean(pFea));
      const vIn = a.f64In(scene.flatVerts);
      const tIn = a.u32In(scene.flatTris);
      const rIn = a.f32In(scene.flatRisks);
      const mIn = a.f64In(scene.partMeta);
      const pw = Math.max(20, Math.round(box.w - 2));
      const ph = Math.max(20, Math.round(box.h - 2));
      const cfg = _rnBuildProjCfg(box, pw, ph, box.x + 1, box.y + 1, W, pPad, pEdges, pSection, pColorMode, panelBg);
      const cIn = a.f64In(cfg);
      const ok = ex.render_raster_panel(
        vIn.ptr, vIn.len,
        tIn.ptr, tIn.len,
        rIn.ptr, rIn.len,
        mIn.ptr, mIn.len,
        cIn.ptr, cIn.len,
        canvasOut.ptr, canvasOut.len,
        rectOut.ptr, rectOut.len,
      ) >>> 0;
      if (!ok) throw new Error(`render_raster_panel failed on ${box.key || i}`);
      const r = rectOut.read(4);
      panelRects.push({ x0: r[0], y0: r[1], x1: r[2], y1: r[3] });
    }

    const { ops, text } = buildHudOps(panelRects);
    runOps(ops, text);

    const rawLen = H * (W * 3 + 1);
    const maxPng = rawLen + Math.ceil(rawLen / 65535 + 1) * 5 + 128;
    const pngOut = a.u8Out(maxPng);
    const written = ex.render_encode_png_rgb(canvasOut.ptr, canvasOut.len, W >>> 0, H >>> 0, pngOut.ptr, pngOut.len) >>> 0;
    if (!written) throw new Error('render_encode_png_rgb failed on multi-scene composite canvas');
    return pngOut.read(written);
  });

  // Zero-copy Blood -> WebGPU vertex/normal/FEA-beam/ground-grid packer.
  // Returns Float32Array views directly into ex.memory.buffer (valid until next packStudioScene call),
  // unless opts.copy === true is passed, which returns independent copied TypedArrays.
  const packStudioScene = (recipeRes, visualMode, feaExag = 12, opts = {}) => {
    const parts = recipeRes?.parts || [];
    const feaMode = visualMode === 'fea' && recipeRes?.fea && recipeRes.fea.ok;
    const useDraft = visualMode === 'mold_draft';
    const useOverhang = visualMode === 'overhang';
    const feaMembers = feaMode ? recipeRes.fea.members : [];
    const feaNameSet = feaMode ? new Set(feaMembers.map((m) => m.name)) : null;

    let totalVF = 0;
    let totalTI = 0;
    let totalRF = 0;
    let activeParts = 0;
    const keepoutSolids = [];
    for (const p of parts) {
      const s = p.solid;
      if (s?.role === 'keepout') {
        keepoutSolids.push(s);
        continue;
      }
      if (feaMode && _rnSolidHasFeaMember(s, feaNameSet)) continue;
      totalVF += s.verts.length;
      totalTI += s.tris.length;
      const riskArr = useDraft ? p.draftRisk : (useOverhang ? p.overhangRisk : null);
      if (riskArr && riskArr.length) totalRF += riskArr.length;
      activeParts++;
    }

    const flatVerts = new Float64Array(totalVF);
    const flatTris = new Uint32Array(totalTI);
    const flatRisks = new Float32Array(totalRF);
    const partMeta = new Float64Array(activeParts * 11);

    let vBase = 0;
    let tBase = 0;
    let rBase = 0;
    let pIdx = 0;
    for (const p of parts) {
      const s = p.solid;
      if (s?.role === 'keepout') continue;
      if (feaMode && _rnSolidHasFeaMember(s, feaNameSet)) continue;
      flatVerts.set(s.verts, vBase * 3);
      flatTris.set(s.tris, tBase * 3);
      const riskArr = useDraft ? p.draftRisk : (useOverhang ? p.overhangRisk : null);
      const hasRisk = Boolean(riskArr && riskArr.length);
      if (hasRisk) flatRisks.set(riskArr, rBase);
      const col = s.color || [0.68, 0.72, 0.78];
      const mb = pIdx * 11;
      partMeta[mb] = vBase;
      partMeta[mb + 1] = tBase;
      partMeta[mb + 2] = Math.floor(s.tris.length / 3);
      partMeta[mb + 3] = col[0];
      partMeta[mb + 4] = col[1];
      partMeta[mb + 5] = col[2];
      partMeta[mb + 6] = s.roughness ?? 0.45;
      partMeta[mb + 7] = s.metalness ?? 0.05;
      partMeta[mb + 8] = rBase;
      partMeta[mb + 9] = hasRisk ? 1 : 0;
      partMeta[mb + 10] = feaMode ? -1.0 : 0.0;

      vBase += Math.floor(s.verts.length / 3);
      tBase += Math.floor(s.tris.length / 3);
      if (hasRisk) rBase += riskArr.length;
      pIdx++;
    }

    let totalSt = 0;
    let feaSegs = 0;
    let utilScale = 1.0;
    if (feaMode && feaMembers.length > 0) {
      const maxUtilRaw = Math.max(0.01, ...feaMembers.map((m) => m.peakUtilization));
      utilScale = maxUtilRaw < 0.25 ? (0.85 / maxUtilRaw) : 1.0;
      for (const mem of feaMembers) {
        const len = mem.stations.length;
        totalSt += len;
        if (len >= 2) feaSegs += len - 1;
      }
    }

    const flatStations = new Float64Array(totalSt * 7);
    const memberMeta = new Float64Array(feaMembers.length * 4);
    let stBase = 0;
    for (let mi = 0; mi < feaMembers.length; mi++) {
      const mem = feaMembers[mi];
      const sts = mem.stations;
      const bw = Math.max(18, (mem.sectionDims?.[0] || 50) * 0.55);
      const bh = Math.max(18, (mem.sectionDims?.[1] || 50) * 0.55);
      memberMeta[mi * 4] = stBase;
      memberMeta[mi * 4 + 1] = sts.length;
      memberMeta[mi * 4 + 2] = bw;
      memberMeta[mi * 4 + 3] = bh;
      for (let k = 0; k < sts.length; k++) {
        const s = sts[k];
        const o = (stBase + k) * 7;
        flatStations[o] = s.pos[0];
        flatStations[o + 1] = s.pos[1];
        flatStations[o + 2] = s.pos[2];
        flatStations[o + 3] = s.disp[0];
        flatStations[o + 4] = s.disp[1];
        flatStations[o + 5] = s.disp[2];
        flatStations[o + 6] = s.utilization;
      }
      stBase += sts.length;
    }

    const maxSolidVerts = totalTI + feaSegs * 24;
    const maxLineVerts = feaSegs * 2 + 256;
    const solidF32Cap = Math.max(13, maxSolidVerts * 13);
    const lineF32Cap = Math.max(6, maxLineVerts * 6);

    // Ensure persistent output buffers before allocating temporary arena inputs.
    const sPtr = ensurePersistent('solid', solidF32Cap * 4);
    const lPtr = ensurePersistent('line', lineF32Cap * 4);

    let solidVertCount = 0;
    let lineVertCount = 0;
    let boundsArr;

    withArena(ex, (a) => {
      const vIn = a.f64In(flatVerts);
      const tIn = a.u32In(flatTris);
      const rIn = a.f32In(flatRisks);
      const pmIn = a.f64In(partMeta);
      const bOut = a.f64Out(7);
      const solidOff = ex.render_pack_scene_solids(
        vIn.ptr, vIn.len,
        tIn.ptr, tIn.len,
        rIn.ptr, rIn.len,
        pmIn.ptr, pmIn.len,
        sPtr, solidF32Cap,
        bOut.ptr, bOut.len,
      ) >>> 0;

      const stIn = a.f64In(flatStations);
      const mmIn = a.f64In(memberMeta);
      const cOut = a.u32Out(2);
      const ok = ex.render_pack_fea_and_grid(
        stIn.ptr, stIn.len,
        mmIn.ptr, mmIn.len,
        feaExag, utilScale,
        solidOff,
        sPtr, solidF32Cap,
        lPtr, lineF32Cap,
        bOut.ptr, bOut.len,
        cOut.ptr, cOut.len,
      ) >>> 0;
      if (!ok) throw new Error('render_pack_fea_and_grid failed');
      const cnt = cOut.read(2);
      solidVertCount = cnt[0];
      lineVertCount = cnt[1];
      boundsArr = bOut.read(7);
    });

    // Zero-copy typed-array views directly onto WASM linear memory (created AFTER any memory.grow).
    const vertsView = new Float32Array(ex.memory.buffer, sPtr, solidVertCount * 13);
    const linesView = new Float32Array(ex.memory.buffer, lPtr, lineVertCount * 6);
    const doCopy = Boolean(opts && opts.copy);
    if (keepoutSolids.length === 0) {
      return {
        verts: doCopy ? vertsView.slice() : vertsView,
        vertCount: solidVertCount,
        lines: doCopy ? linesView.slice() : linesView,
        lineVertCount,
        zeroCopy: !doCopy,
        bounds: {
          minX: boundsArr[0],
          maxX: boundsArr[1],
          minY: boundsArr[2],
          maxY: boundsArr[3],
          minZ: boundsArr[4],
          maxZ: boundsArr[5],
          span: boundsArr[6],
        },
      };
    }

    const koEdges = [];
    for (const ks of keepoutSolids) {
      const kEdges = _rnExtractKeepoutEdges(ks);
      for (let i = 0; i < kEdges.length; i++) koEdges.push(kEdges[i]);
    }
    const extraVerts = koEdges.length * 2;
    const combinedLines = new Float32Array((lineVertCount + extraVerts) * 6);
    combinedLines.set(linesView, 0);
    let lo = lineVertCount * 6;
    for (let i = 0; i < koEdges.length; i++) {
      const e = koEdges[i];
      combinedLines[lo] = e[0];
      combinedLines[lo + 1] = e[1];
      combinedLines[lo + 2] = e[2];
      combinedLines[lo + 3] = 0.22;
      combinedLines[lo + 4] = 0.74;
      combinedLines[lo + 5] = 0.97;
      combinedLines[lo + 6] = e[3];
      combinedLines[lo + 7] = e[4];
      combinedLines[lo + 8] = e[5];
      combinedLines[lo + 9] = 0.22;
      combinedLines[lo + 10] = 0.74;
      combinedLines[lo + 11] = 0.97;
      lo += 12;
    }
    let minX = boundsArr[0], maxX = boundsArr[1];
    let minY = boundsArr[2], maxY = boundsArr[3];
    let minZ = boundsArr[4], maxZ = boundsArr[5];
    let span = boundsArr[6];
    if (activeParts === 0 || !Number.isFinite(minX)) {
      minX = Infinity; minY = Infinity; minZ = Infinity;
      maxX = -Infinity; maxY = -Infinity; maxZ = -Infinity;
      for (const ks of keepoutSolids) {
        const kv = ks?.verts;
        if (!kv) continue;
        for (let i = 0; i < kv.length; i += 3) {
          const x = kv[i], y = kv[i + 1], z = kv[i + 2];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        }
      }
      if (!Number.isFinite(minX)) {
        minX = -50; maxX = 50; minY = 0; maxY = 50; minZ = -50; maxZ = 50;
      }
      span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
    }
    return {
      verts: doCopy ? vertsView.slice() : vertsView,
      vertCount: solidVertCount,
      lines: combinedLines,
      lineVertCount: lineVertCount + extraVerts,
      zeroCopy: false,
      bounds: { minX, maxX, minY, maxY, minZ, maxZ, span },
    };
  };

  const renderCanvasPng = (W, H, ops, textStr = '') => withArena(ex, (a) => {
    const canvasOut = a.u8Out(W * H * 3);
    const enc = new TextEncoder();
    const txtBytes = enc.encode(textStr);
    const oIn = a.i32In(ops);
    const sIn = a.u8In(txtBytes);
    const ok = ex.render_canvas_draw(W >>> 0, H >>> 0, oIn.ptr, oIn.len, sIn.ptr, sIn.len, canvasOut.ptr, canvasOut.len) >>> 0;
    if (!ok) throw new Error('render_canvas_draw failed');

    const rawLen = H * (W * 3 + 1);
    const maxPng = rawLen + Math.ceil(rawLen / 65535 + 1) * 5 + 128;
    const pngOut = a.u8Out(maxPng);
    const written = ex.render_encode_png_rgb(canvasOut.ptr, W * H * 3, W >>> 0, H >>> 0, pngOut.ptr, pngOut.len) >>> 0;
    if (!written) throw new Error('render_encode_png_rgb failed on canvas');
    return pngOut.read(written);
  });

  const pack3MF = (payload) => {
    const verts = payload.verts instanceof Float64Array ? payload.verts : Float64Array.from(payload.verts || []);
    const tris = payload.tris instanceof Uint32Array ? payload.tris : Uint32Array.from(payload.tris || []);
    const triColors = payload.triColors instanceof Int32Array ? payload.triColors : Int32Array.from(payload.triColors || []);
    const partMeta = payload.partMeta instanceof Float64Array ? payload.partMeta : Float64Array.from(payload.partMeta || []);
    const partXforms = payload.partXforms instanceof Float64Array ? payload.partXforms : Float64Array.from(payload.partXforms || []);
    const paletteRgba = payload.paletteRgba instanceof Uint32Array ? payload.paletteRgba : Uint32Array.from(payload.paletteRgba || []);
    const paletteMeta = payload.paletteMeta instanceof Uint32Array ? payload.paletteMeta : Uint32Array.from(payload.paletteMeta || []);
    const plateMeta = payload.plateMeta instanceof Float64Array ? payload.plateMeta : Float64Array.from(payload.plateMeta || []);
    const headerMeta = payload.headerMeta instanceof Uint32Array ? payload.headerMeta : Uint32Array.from(payload.headerMeta || []);
    const customMeta = payload.customMeta instanceof Uint32Array ? payload.customMeta : Uint32Array.from(payload.customMeta || []);
    const strBuf = payload.strBuf instanceof Uint8Array ? payload.strBuf : new Uint8Array(0);

    let byteCap = Math.max(4096, Math.ceil((verts.length * 4 + tris.length * 4 + strBuf.length * 4 + 4096) / 2));
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = withArena(ex, (a) => {
        const vIn = a.f64In(verts);
        const tIn = a.u32In(tris);
        const tcIn = a.i32In(triColors);
        const pmIn = a.f64In(partMeta);
        const xfIn = a.f64In(partXforms);
        const prIn = a.u32In(paletteRgba);
        const plmIn = a.u32In(paletteMeta);
        const pltIn = a.f64In(plateMeta);
        const hIn = a.u32In(headerMeta);
        const cmIn = a.u32In(customMeta);
        const sIn = a.u8In(strBuf);
        const outB = a.u8Out(byteCap);
        const outL = a.u32Out(1);
        const ok = ex.render_pack_3mf(
          vIn.ptr, vIn.len,
          tIn.ptr, tIn.len,
          tcIn.ptr, tcIn.len,
          pmIn.ptr, pmIn.len,
          xfIn.ptr, xfIn.len,
          prIn.ptr, prIn.len,
          plmIn.ptr, plmIn.len,
          pltIn.ptr, pltIn.len,
          hIn.ptr, hIn.len,
          cmIn.ptr, cmIn.len,
          sIn.ptr, sIn.len,
          outB.ptr, outB.len,
          outL.ptr, outL.len,
        ) >>> 0;
        const need = outL.read(1)[0] >>> 0;
        if (ok === 1) return { ok: true, bytes: outB.read(need) };
        return { ok: false, need };
      });
      if (res.ok) return res.bytes;
      if (!res.need) throw new Error('render_pack_3mf failed (returned 0 bytes)');
      byteCap = Math.max(byteCap * 2, res.need + 256);
    }
    throw new Error('render_pack_3mf buffer expansion exceeded retries');
  };

  const blueprintAnchors = (parts, direction, limit) => withArena(ex, a => {
    const meshes = Array.from(new Set(parts));
    const count = Math.min(limit, meshes.length);
    const offsets = new Uint32Array((meshes.length + 1) * 2);
    for (let i = 0; i < meshes.length; i++) {
      offsets[2*i + 2] = offsets[2*i] + meshes[i].verts.length;
      offsets[2*i + 3] = offsets[2*i + 1] + (meshes[i].tris?.length ?? 0);
    }
    const verts = a.f64Chunks(meshes.map(s => s.verts));
    const tris = a.u32Chunks(meshes.map(s => s.tris ?? []));
    const off = a.u32In(offsets), dir = a.f64In(direction), out = a.f64Out(count * 3);
    if (!ex.render_blueprint_anchors(verts.ptr, verts.len, tris.ptr, tris.len, off.ptr, off.len,
      dir.ptr, dir.len, out.ptr, out.len)) throw new Error('render_blueprint_anchors failed');
    const points = out.read();
    const result = new Map();
    for (let i = 0; i < count; i++) result.set(meshes[i], points.subarray(i * 3, i * 3 + 3));
    return result;
  });

  const blueprintEdges = (solid, panels, fill) => withArena(ex, a => {
    const v = a.f64In(solid.verts ?? []), t = a.u32In(solid.tris ?? []), cfg = a.f64Chunks(panels);
    // At most 600 crease + 600 silhouette lines and 300 triangles per panel.
    const out = a.f64Out(panels.length * (4 * 1200 + (fill ? 6 * 300 : 0)));
    const counts = a.u32Out(panels.length * 3);
    if (!ex.render_blueprint_edges(v.ptr, v.len, t.ptr, t.len, cfg.ptr, cfg.len, 20, fill ? 1 : 0,
      out.ptr, out.len, counts.ptr, counts.len)) throw new Error('render_blueprint_edges failed');
    const offsets = counts.read();
    const xy = out.read(offsets[offsets.length - 2]);
    return panels.map((_, i) => {
      const start = i ? offsets[i * 3 - 2] : 0;
      const mid = offsets[i * 3], end = offsets[i * 3 + 1];
      return { lines: xy.subarray(start, mid), fill: xy.subarray(mid, end), polygonSize: offsets[i * 3 + 2] };
    });
  });

  // A skipped encode only needs validated bounds. Full GLB geometry can split
  // every corner at a crease or a planar UV seam, so reserve at most one per index.
  const glbMesh = (solid, creaseAngleDeg = null) => withArena(ex, a => {
    const v = a.f64In(solid.verts);
    const indices = solid.tris;
    const t = a.u32In(indices instanceof Uint32Array || indices instanceof Uint16Array ? indices :
      Uint32Array.from(indices, i => Number.isInteger(i) && i >= 0 && i <= 0xffffffff ? i : 0xffffffff));
    const stats = a.f64Out(17);
    const size = creaseAngleDeg === null ? 0 : t.len;
    const pos = a.f32Out(3 * size), norm = a.f32Out(3 * size), uv = a.f32Out(2 * size);
    const idx = a.u32Out(size);
    if (!ex.render_glb_mesh(v.ptr, v.len, t.ptr, t.len, creaseAngleDeg ?? 0, stats.ptr, stats.len,
      pos.ptr, pos.len, norm.ptr, norm.len, uv.ptr, uv.len, idx.ptr, idx.len)) {
      throw new Error('render_glb_mesh failed');
    }
    const values = stats.read();
    const [indexCount, vertexCount] = values;
    if (!indexCount) return null;
    const vec = offset => [values[offset], values[offset + 1], values[offset + 2]];
    const small = vertexCount <= 65535;
    return {
      aabbMm: { min: vec(2), max: vec(5) },
      centroidMm: vec(8),
      geometry: size ? {
        positions: pos.read(3 * vertexCount), normals: norm.read(3 * vertexCount),
        uvs: uv.read(2 * vertexCount), vertexCount, indexCount,
        indices: small ? new Uint16Array(new Uint32Array(ex.memory.buffer, idx.ptr, indexCount)) : idx.read(indexCount),
        indexComponentType: small ? 5123 : 5125, posMin: vec(11), posMax: vec(14),
      } : null,
    };
  });

  const api = {
    version,
    glbMesh,
    blueprintAnchors,
    blueprintEdges,
    get memory() { return ex.memory; },
    crc32,
    adler32,
    deflateRaw,
    zlibCompress,
    encodePngRgb,
    zipPack,
    pack3MF,
    rasterPanelsPng,
    rasterPanelPng,
    renderBlueprintCompositePng,
    renderMultiSceneCompositePng,
    renderCanvasPng,
    packStudioScene,
  };
  setDefaultRenderApi(api);
  return api;
}

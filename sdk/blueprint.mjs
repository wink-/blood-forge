// Pure-JS zero-dependency 4-view dimensioned orthographic + isometric SVG blueprint renderer.
// Renders each view panel with a 2x supersampled software Z-buffer encoded as an inline PNG
// (zero-dep RFC 1951 fixed-Huffman DEFLATE) inside crisp vector SVG borders, labels, and dimension lines.

const _BP_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

const _BP_LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const _BP_LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const _BP_DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const _BP_DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function _bpCrc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = _BP_CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function _bpAdler32(bytes) {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function _bpWriteU32BE(buf, off, val) {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function _bpDeflateFixed(raw, rowStride) {
  const out = [];
  let bitBuf = 0;
  let bitLen = 0;
  const writeBits = (val, n) => {
    bitBuf |= (val << bitLen);
    bitLen += n;
    while (bitLen >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitLen -= 8;
    }
  };
  const writeCodeMsb = (code, n) => {
    let rev = 0;
    for (let i = 0; i < n; i++) rev = (rev << 1) | ((code >>> i) & 1);
    writeBits(rev, n);
  };
  const writeLit = (sym) => {
    if (sym <= 143) writeCodeMsb(48 + sym, 8);
    else if (sym <= 255) writeCodeMsb(400 + (sym - 144), 9);
    else if (sym <= 279) writeCodeMsb(sym - 256, 7);
    else writeCodeMsb(192 + (sym - 280), 8);
  };
  const writeMatch = (len, dist) => {
    let li = _BP_LEN_BASE.length - 1;
    for (let k = 0; k < _BP_LEN_BASE.length - 1; k++) {
      if (len < _BP_LEN_BASE[k + 1]) { li = k; break; }
    }
    writeLit(257 + li);
    if (_BP_LEN_EXTRA[li] > 0) writeBits(len - _BP_LEN_BASE[li], _BP_LEN_EXTRA[li]);

    let di = _BP_DIST_BASE.length - 1;
    for (let k = 0; k < _BP_DIST_BASE.length - 1; k++) {
      if (dist < _BP_DIST_BASE[k + 1]) { di = k; break; }
    }
    writeCodeMsb(di, 5);
    if (_BP_DIST_EXTRA[di] > 0) writeBits(dist - _BP_DIST_BASE[di], _BP_DIST_EXTRA[di]);
  };

  // Zlib header (CM=8, CINFO=7 => 0x78; FLG=0x01 satisfies header % 31 === 0)
  out.push(0x78, 0x01);
  // BFINAL=1, BTYPE=01 (fixed Huffman)
  writeBits(1, 1);
  writeBits(1, 2);

  const cands = rowStride > 3 && rowStride <= 32768 ? [1, 3, rowStride] : [1, 3];
  const n = raw.length;
  let i = 0;
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    const maxLen = Math.min(258, n - i);
    if (maxLen >= 3) {
      for (let c = 0; c < cands.length; c++) {
        const d = cands[c];
        if (d > i || d > 32768) continue;
        let l = 0;
        while (l < maxLen && raw[i - d + l] === raw[i + l]) l++;
        if (l > bestLen) {
          bestLen = l;
          bestDist = d;
          if (l === maxLen) break;
        }
      }
    }
    if (bestLen >= 3) {
      writeMatch(bestLen, bestDist);
      i += bestLen;
    } else {
      writeLit(raw[i]);
      i++;
    }
  }
  // End-of-block symbol (256)
  writeLit(256);
  if (bitLen > 0) out.push(bitBuf & 0xff);

  const adler = _bpAdler32(raw);
  out.push((adler >>> 24) & 0xff, (adler >>> 16) & 0xff, (adler >>> 8) & 0xff, adler & 0xff);
  return Uint8Array.from(out);
}

function _bpMakeChunk(typeStr, data) {
  const chunk = new Uint8Array(12 + data.length);
  _bpWriteU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
  chunk.set(data, 8);
  const crc = _bpCrc32(chunk, 4, 8 + data.length);
  _bpWriteU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

function _bpEncodePngRgb(rgb, width, height) {
  const rowStride = width * 3 + 1;
  const filtered = new Uint8Array(height * rowStride);
  for (let y = 0; y < height; y++) {
    const srcOff = y * width * 3;
    const dstOff = y * rowStride;
    filtered[dstOff] = 1; // Sub filter (bpp = 3)
    for (let x = 0; x < width * 3; x++) {
      const left = x >= 3 ? rgb[srcOff + x - 3] : 0;
      filtered[dstOff + 1 + x] = (rgb[srcOff + x] - left) & 0xff;
    }
  }

  const ihdr = new Uint8Array(13);
  _bpWriteU32BE(ihdr, 0, width);
  _bpWriteU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idatData = _bpDeflateFixed(filtered, rowStride);
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = _bpMakeChunk('IHDR', ihdr);
  const idatChunk = _bpMakeChunk('IDAT', idatData);
  const iendChunk = _bpMakeChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let pos = 0;
  out.set(sig, pos); pos += sig.length;
  out.set(ihdrChunk, pos); pos += ihdrChunk.length;
  out.set(idatChunk, pos); pos += idatChunk.length;
  out.set(iendChunk, pos);
  return out;
}

function _bpBytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)));
  }
  return btoa(bin);
}

function escXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmt(n) {
  return Number.isFinite(n) ? n.toFixed(1) : '0.0';
}

function stressColor(u) {
  const t = Math.max(0, Math.min(1, u));
  const stops = [
    [0.0, [31, 92, 235]],
    [0.25, [20, 204, 219]],
    [0.5, [56, 219, 92]],
    [0.75, [250, 199, 31]],
    [1.0, [240, 41, 46]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return [
        (c0[0] + (c1[0] - c0[0]) * k) / 255,
        (c0[1] + (c1[1] - c0[1]) * k) / 255,
        (c0[2] + (c1[2] - c0[2]) * k) / 255,
      ];
    }
  }
  return [240 / 255, 41 / 255, 46 / 255];
}

function shadeRgbBytes(base, nx, ny, nz) {
  const kl = Math.hypot(0.45, 0.80, 0.55);
  const fl = Math.hypot(-0.55, 0.25, -0.45);
  const ndlKey = Math.max(0, (nx * 0.45 + ny * 0.80 + nz * 0.55) / kl);
  const ndlFill = Math.max(0, (nx * -0.55 + ny * 0.25 + nz * -0.45) / fl);
  const hemi = 0.5 + 0.5 * ny;
  const lum = 0.26 + 0.16 * hemi + 0.56 * ndlKey + 0.20 * ndlFill;
  const r = Math.max(0, Math.min(255, Math.round(base[0] * 255 * lum)));
  const g = Math.max(0, Math.min(255, Math.round(base[1] * 255 * lum)));
  const b = Math.max(0, Math.min(255, Math.round(base[2] * 255 * lum)));
  return [r, g, b];
}

function extractParts(input) {
  if (!input) return [];
  const raw = input.parts || input.exportParts || (Array.isArray(input) ? input : [input]);
  return raw.map((p) => (p && p.solid ? p.solid : p)).filter((s) => s && s.verts && s.tris);
}

function computeBounds(parts) {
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

function rasterizePanel(parts, projectFn, box, viewDir, feaByName, colorByFea, returnRaw = false) {
  const pw = Math.max(20, Math.round(box.w - 2));
  const ph = Math.max(20, Math.round(box.h - 2));
  const rw = pw * 2;
  const rh = ph * 2;
  const pad = 42;
  const iw = Math.max(20, box.w - pad * 2);
  const ih = Math.max(20, box.h - pad * 2);

  let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
  for (const s of parts) {
    const v = s.verts;
    for (let i = 0; i < v.length; i += 3) {
      const [px, py] = projectFn(v[i], v[i + 1], v[i + 2]);
      if (px < pMinX) pMinX = px; if (px > pMaxX) pMaxX = px;
      if (py < pMinY) pMinY = py; if (py > pMaxY) pMaxY = py;
    }
  }
  if (!Number.isFinite(pMinX)) {
    pMinX = -50; pMaxX = 50; pMinY = -50; pMaxY = 50;
  }
  const spanX = Math.max(1e-3, pMaxX - pMinX);
  const spanY = Math.max(1e-3, pMaxY - pMinY);
  const scale = Math.min(iw / spanX, ih / spanY);
  // Panel-local coords for SVG dimension callouts
  const lx = box.w * 0.5 - ((pMinX + pMaxX) * 0.5) * scale;
  const ly = box.h * 0.5 + ((pMinY + pMaxY) * 0.5) * scale;
  // 2x SSAA pixel mapping inside (pw x ph) shifted by (-1, -1) panel border
  const scale2 = scale * 2;
  const ox2 = (lx - 1) * 2;
  const oy2 = (ly - 1) * 2;

  // Allocate 2x RGB buffer (#0f1520 = [15, 21, 32]) & exact depth buffer
  const rgb2 = new Uint8Array(rw * rh * 3);
  for (let i = 0; i < rgb2.length; i += 3) {
    rgb2[i] = 15;
    rgb2[i + 1] = 21;
    rgb2[i + 2] = 32;
  }
  const zbuf = new Float32Array(rw * rh);
  zbuf.fill(-Infinity);

  for (const s of parts) {
    const v = s.verts;
    const t = s.tris;
    const feaMem = colorByFea && feaByName ? feaByName.get(s.name) : null;
    const baseRgb = feaMem
      ? stressColor(feaMem.util)
      : (colorByFea && feaByName ? [0.22, 0.26, 0.33] : (s.color || [0.68, 0.74, 0.82]));

    for (let i = 0; i < t.length; i += 3) {
      const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
      const ax = v[a], ay = v[a + 1], az = v[a + 2];
      const bx = v[b], by = v[b + 1], bz = v[b + 2];
      const cx = v[c], cy = v[c + 1], cz = v[c + 2];
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz);
      if (nl <= 1e-12) continue;
      nx /= nl; ny /= nl; nz /= nl;

      const facing = nx * viewDir[0] + ny * viewDir[1] + nz * viewDir[2];
      if (facing <= -1e-4) continue;

      const pa = projectFn(ax, ay, az);
      const pb = projectFn(bx, by, bz);
      const pc = projectFn(cx, cy, cz);

      const x0 = ox2 + pa[0] * scale2;
      const y0 = oy2 - pa[1] * scale2;
      const z0 = pa[2];
      const x1 = ox2 + pb[0] * scale2;
      const y1 = oy2 - pb[1] * scale2;
      const z1 = pb[2];
      const x2 = ox2 + pc[0] * scale2;
      const y2 = oy2 - pc[1] * scale2;
      const z2 = pc[2];

      const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (Math.abs(area) < 1e-5) continue;
      const invArea = 1 / area;
      const sign = area > 0 ? 1 : -1;

      const minPx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxPx = Math.min(rw - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minPy = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxPy = Math.min(rh - 1, Math.ceil(Math.max(y0, y1, y2)));
      if (minPx > maxPx || minPy > maxPy) continue;

      const [cr, cg, cb] = shadeRgbBytes(baseRgb, nx, ny, nz);

      for (let py = minPy; py <= maxPy; py++) {
        const sy = py + 0.5;
        const rowOff = py * rw;
        for (let px = minPx; px <= maxPx; px++) {
          const sx = px + 0.5;
          const w0 = ((x1 - sx) * (y2 - sy) - (y1 - sy) * (x2 - sx)) * sign;
          if (w0 < -1e-4) continue;
          const w1 = ((x2 - sx) * (y0 - sy) - (y2 - sy) * (x0 - sx)) * sign;
          if (w1 < -1e-4) continue;
          const w2 = ((x0 - sx) * (y1 - sy) - (y0 - sy) * (x1 - sx)) * sign;
          if (w2 < -1e-4) continue;

          const b0 = (w0 * sign) * invArea;
          const b1 = (w1 * sign) * invArea;
          const b2 = (w2 * sign) * invArea;
          const z = b0 * z0 + b1 * z1 + b2 * z2;
          const idx = rowOff + px;
          if (z > zbuf[idx]) {
            zbuf[idx] = z;
            const cOff = idx * 3;
            rgb2[cOff] = cr;
            rgb2[cOff + 1] = cg;
            rgb2[cOff + 2] = cb;
          }
        }
      }
    }
  }

  // Downsample 2x2 box average into final pw x ph RGB image
  const rgb = new Uint8Array(pw * ph * 3);
  for (let y = 0; y < ph; y++) {
    const sy0 = (y * 2) * rw * 3;
    const sy1 = (y * 2 + 1) * rw * 3;
    const dy = y * pw * 3;
    for (let x = 0; x < pw; x++) {
      const sx = x * 6;
      const d = dy + x * 3;
      rgb[d] = (rgb2[sy0 + sx] + rgb2[sy0 + sx + 3] + rgb2[sy1 + sx] + rgb2[sy1 + sx + 3] + 2) >> 2;
      rgb[d + 1] = (rgb2[sy0 + sx + 1] + rgb2[sy0 + sx + 4] + rgb2[sy1 + sx + 1] + rgb2[sy1 + sx + 4] + 2) >> 2;
      rgb[d + 2] = (rgb2[sy0 + sx + 2] + rgb2[sy0 + sx + 5] + rgb2[sy1 + sx + 2] + rgb2[sy1 + sx + 5] + 2) >> 2;
    }
  }

  if (returnRaw) {
    return {
      rgb,
      pw,
      ph,
      rect: {
        x0: box.x + lx + pMinX * scale,
        y0: box.y + ly - pMaxY * scale,
        x1: box.x + lx + pMaxX * scale,
        y1: box.y + ly - pMinY * scale,
      },
    };
  }

  const png = _bpEncodePngRgb(rgb, pw, ph);
  const b64 = _bpBytesToBase64(png);
  const imgTag = `<image x="${fmt(box.x + 1)}" y="${fmt(box.y + 1)}" width="${pw}" height="${ph}" href="data:image/png;base64,${b64}" />`;

  return {
    svg: imgTag,
    rect: {
      x0: box.x + lx + pMinX * scale,
      y0: box.y + ly - pMaxY * scale,
      x1: box.x + lx + pMaxX * scale,
      y1: box.y + ly - pMinY * scale,
    },
  };
}

function dimH(x0, x1, y, label) {
  const mx = (x0 + x1) * 0.5;
  return [
    `<line x1="${fmt(x0)}" y1="${fmt(y)}" x2="${fmt(x1)}" y2="${fmt(y)}" stroke="#38bdf8" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`,
    `<line x1="${fmt(x0)}" y1="${fmt(y - 6)}" x2="${fmt(x0)}" y2="${fmt(y + 6)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<line x1="${fmt(x1)}" y1="${fmt(y - 6)}" x2="${fmt(x1)}" y2="${fmt(y + 6)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<rect x="${fmt(mx - 28)}" y="${fmt(y - 8)}" width="56" height="14" rx="2" fill="#0b0e14"/>`,
    `<text x="${fmt(mx)}" y="${fmt(y + 3)}" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${escXml(label)}</text>`,
  ].join('');
}

function dimV(x, y0, y1, label) {
  const my = (y0 + y1) * 0.5;
  return [
    `<line x1="${fmt(x)}" y1="${fmt(y0)}" x2="${fmt(x)}" y2="${fmt(y1)}" stroke="#38bdf8" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`,
    `<line x1="${fmt(x - 6)}" y1="${fmt(y0)}" x2="${fmt(x + 6)}" y2="${fmt(y0)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<line x1="${fmt(x - 6)}" y1="${fmt(y1)}" x2="${fmt(x + 6)}" y2="${fmt(y1)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<g transform="translate(${fmt(x)},${fmt(my)}) rotate(-90)">`,
    `<rect x="-28" y="-8" width="56" height="14" rx="2" fill="#0b0e14"/>`,
    `<text x="0" y="3" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${escXml(label)}</text>`,
    `</g>`,
  ].join('');
}

export function renderBlueprintSVG(input, opts = {}) {
  const parts = extractParts(input);
  const b = computeBounds(parts);
  const W = opts.width || 1200;
  const H = opts.height || 800;
  const title = opts.title || input?.title || 'blood-forge Blueprint';
  const domain = opts.domain || input?.domain || 'generic';
  const ok = input?.ok !== false;
  const totalTris = parts.reduce((acc, s) => acc + Math.floor(s.tris.length / 3), 0);

  const hasFea = !!(input?.fea?.ok && input.fea.members?.length);
  let feaByName = null;
  let matchedFeaCount = 0;
  if (hasFea) {
    const maxU = Math.max(0.01, ...input.fea.members.map((m) => m.peakUtilization || 0));
    const scaleU = maxU < 0.25 ? 0.85 / maxU : 1.0;
    feaByName = new Map();
    for (const m of input.fea.members) {
      feaByName.set(m.name, { util: Math.min(1, (m.peakUtilization || 0) * scaleU) });
    }
    for (const s of parts) {
      if (feaByName.has(s.name)) matchedFeaCount++;
    }
  }
  const colorByFea = opts.colorBy === 'fea'
    ? matchedFeaCount > 0
    : (opts.colorBy === undefined && matchedFeaCount > 0);

  const headerH = 38;
  const footerH = 74;
  const gw = (W - 24) / 2;
  const gh = (H - headerH - footerH - 24) / 2;
  const boxes = [
    { key: 'TOP', label: 'TOP VIEW (X × Z)', x: 8, y: headerH + 8, w: gw, h: gh },
    { key: 'ISO', label: colorByFea ? 'ISOMETRIC 3D (FEA UTILIZATION)' : 'ISOMETRIC 3D', x: 16 + gw, y: headerH + 8, w: gw, h: gh },
    { key: 'FRONT', label: 'FRONT VIEW (X × Y)', x: 8, y: headerH + 16 + gh, w: gw, h: gh },
    { key: 'RIGHT', label: 'RIGHT VIEW (Z × Y)', x: 16 + gw, y: headerH + 16 + gh, w: gw, h: gh },
  ];

  // Projection functions return [px, py, depth] with larger depth closer to viewer.
  const projTop = (x, y, z) => [x, -z, y];
  const projFront = (x, y, z) => [x, y, z];
  const projRight = (x, y, z) => [-z, y, x];
  const cy = Math.cos(0.68), sy = Math.sin(0.68);
  const cp = Math.cos(0.46), sp = Math.sin(0.46);
  const projIso = (x, y, z) => {
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    const ry = y * cp - rz * sp;
    const dz = y * sp + rz * cp;
    return [rx, ry, dz];
  };
  const isoDir = [sy * cp, sp, cy * cp];

  const vTop = rasterizePanel(parts, projTop, boxes[0], [0, 1, 0], feaByName, false);
  const vIso = rasterizePanel(parts, projIso, boxes[1], isoDir, feaByName, colorByFea);
  const vFront = rasterizePanel(parts, projFront, boxes[2], [0, 0, 1], feaByName, false);
  const vRight = rasterizePanel(parts, projRight, boxes[3], [1, 0, 0], feaByName, false);

  const dimsTop = dimH(vTop.rect.x0, vTop.rect.x1, Math.max(boxes[0].y + 28, vTop.rect.y0 - 16), `${Math.round(b.sx)} mm`)
    + dimV(Math.min(boxes[0].x + boxes[0].w - 16, vTop.rect.x1 + 18), vTop.rect.y0, vTop.rect.y1, `${Math.round(b.sz)} mm`);
  const dimsFront = dimH(vFront.rect.x0, vFront.rect.x1, Math.max(boxes[2].y + 28, vFront.rect.y0 - 16), `${Math.round(b.sx)} mm`)
    + dimV(Math.min(boxes[2].x + boxes[2].w - 16, vFront.rect.x1 + 18), vFront.rect.y0, vFront.rect.y1, `${Math.round(b.sy)} mm`);
  const dimsRight = dimH(vRight.rect.x0, vRight.rect.x1, Math.max(boxes[3].y + 28, vRight.rect.y0 - 16), `${Math.round(b.sz)} mm`)
    + dimV(Math.min(boxes[3].x + boxes[3].w - 16, vRight.rect.x1 + 18), vRight.rect.y0, vRight.rect.y1, `${Math.round(b.sy)} mm`);

  const viewSvg = (box, content, dims = '') => `
    <g>
      <rect x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" rx="4" fill="#0f1520" stroke="#253145" stroke-width="1"/>
      <clipPath id="clip_${box.key}"><rect x="${fmt(box.x + 1)}" y="${fmt(box.y + 1)}" width="${fmt(box.w - 2)}" height="${fmt(box.h - 2)}" rx="3"/></clipPath>
      <g clip-path="url(#clip_${box.key})">
        ${content}
        ${dims}
      </g>
      <text x="${fmt(box.x + 10)}" y="${fmt(box.y + 16)}" fill="#94a3b8" font-family="ui-monospace,monospace" font-size="10" font-weight="700" letter-spacing="0.06em">${escXml(box.label)}</text>
    </g>`;

  // Title block stats
  const statPairs = [
    ['ENVELOPE (mm)', `${Math.round(b.sx)} × ${Math.round(b.sy)} × ${Math.round(b.sz)}`],
    ['PARTS / TRIS', `${parts.length} / ${totalTris}`],
  ];
  if (input?.fea?.ok && input.fea.summary) {
    statPairs.push(['FEA MAX / SF', `${input.fea.summary.maxVmStress.toFixed(1)} MPa · SF ${input.fea.summary.minSafetyFactor.toFixed(2)}`]);
    statPairs.push(['MAX DISP', `${input.fea.summary.maxDisp.toFixed(2)} mm`]);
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
  const cols = statPairs.slice(0, 5);
  const colW = (W - 24) / Math.max(1, cols.length);
  const footerCells = cols.map(([k, v], i) => {
    const cx = 14 + i * colW;
    return `<line x1="${fmt(cx - 2)}" y1="${H - footerH + 8}" x2="${fmt(cx - 2)}" y2="${H - 14}" stroke="#232f42" stroke-width="${i === 0 ? 0 : 1}"/>` +
      `<text x="${fmt(cx + 8)}" y="${H - footerH + 26}" fill="#7f91aa" font-family="ui-monospace,monospace" font-size="9.5" font-weight="700">${escXml(k)}</text>` +
      `<text x="${fmt(cx + 8)}" y="${H - footerH + 46}" fill="#e2e8f0" font-family="ui-monospace,monospace" font-size="13" font-weight="700">${escXml(v)}</text>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <marker id="arr" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto-start-reverse">
      <path d="M0,1 L6,3 L0,5 Z" fill="#38bdf8"/>
    </marker>
  </defs>
  <rect width="${W}" height="${H}" fill="#0b0e14"/>
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="#253145"/>
  <text x="14" y="25" fill="#f1f5f9" font-family="ui-sans-serif,system-ui,sans-serif" font-size="15" font-weight="700">${escXml(title)}</text>
  <text x="${W - 16}" y="25" fill="${ok ? '#4ade80' : '#f87171'}" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">${escXml(domain.toUpperCase())} · ${ok ? 'PASS' : 'CHECK'} · Y-UP MM</text>
  ${viewSvg(boxes[0], vTop.svg, dimsTop)}
  ${viewSvg(boxes[1], vIso.svg)}
  ${viewSvg(boxes[2], vFront.svg, dimsFront)}
  ${viewSvg(boxes[3], vRight.svg, dimsRight)}
  <rect x="8" y="${H - footerH}" width="${W - 16}" height="${footerH - 8}" rx="4" fill="#101723" stroke="#253145"/>
  ${footerCells}
</svg>`;
}

function _bpBlitRgb(dst, dstW, dstH, src, srcW, srcH, dx, dy) {
  const x0 = Math.max(0, Math.round(dx));
  const y0 = Math.max(0, Math.round(dy));
  for (let y = 0; y < srcH; y++) {
    const ty = y0 + y;
    if (ty < 0 || ty >= dstH) continue;
    const sRow = y * srcW * 3;
    const dRow = (ty * dstW + x0) * 3;
    const copyW = Math.min(srcW, dstW - x0);
    if (copyW <= 0) continue;
    dst.set(src.subarray(sRow, sRow + copyW * 3), dRow);
  }
}

function _bpFillRect(dst, dstW, dstH, x, y, w, h, rgb) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(dstW, Math.round(x + w));
  const y1 = Math.min(dstH, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    const row = py * dstW * 3;
    for (let px = x0; px < x1; px++) {
      const o = row + px * 3;
      dst[o] = rgb[0];
      dst[o + 1] = rgb[1];
      dst[o + 2] = rgb[2];
    }
  }
}

function _bpStrokeRect(dst, dstW, dstH, x, y, w, h, rgb) {
  _bpFillRect(dst, dstW, dstH, x, y, w, 1, rgb);
  _bpFillRect(dst, dstW, dstH, x, y + h - 1, w, 1, rgb);
  _bpFillRect(dst, dstW, dstH, x, y, 1, h, rgb);
  _bpFillRect(dst, dstW, dstH, x + w - 1, y, 1, h, rgb);
}

export function renderBlueprintPNG(input, opts = {}) {
  const parts = extractParts(input);
  const W = Math.max(240, Math.round(opts.width || 1200));
  const H = Math.max(160, Math.round(opts.height || 800));
  const ok = input?.ok !== false;

  const hasFea = !!(input?.fea?.ok && input.fea.members?.length);
  let feaByName = null;
  let matchedFeaCount = 0;
  if (hasFea) {
    const maxU = Math.max(0.01, ...input.fea.members.map((m) => m.peakUtilization || 0));
    const scaleU = maxU < 0.25 ? 0.85 / maxU : 1.0;
    feaByName = new Map();
    for (const m of input.fea.members) {
      feaByName.set(m.name, { util: Math.min(1, (m.peakUtilization || 0) * scaleU) });
    }
    for (const s of parts) {
      if (feaByName.has(s.name)) matchedFeaCount++;
    }
  }
  const colorByFea = opts.colorBy === 'fea'
    ? matchedFeaCount > 0
    : (opts.colorBy === undefined && matchedFeaCount > 0);

  const headerH = 38;
  const footerH = 74;
  const gw = Math.floor((W - 24) / 2);
  const gh = Math.floor((H - headerH - footerH - 24) / 2);
  const boxes = [
    { x: 8, y: headerH + 8, w: gw, h: gh },
    { x: 16 + gw, y: headerH + 8, w: gw, h: gh },
    { x: 8, y: headerH + 16 + gh, w: gw, h: gh },
    { x: 16 + gw, y: headerH + 16 + gh, w: gw, h: gh },
  ];

  const projTop = (x, y, z) => [x, -z, y];
  const projFront = (x, y, z) => [x, y, z];
  const projRight = (x, y, z) => [-z, y, x];
  const cy = Math.cos(0.68), sy = Math.sin(0.68);
  const cp = Math.cos(0.46), sp = Math.sin(0.46);
  const projIso = (x, y, z) => {
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    const ry = y * cp - rz * sp;
    const dz = y * sp + rz * cp;
    return [rx, ry, dz];
  };
  const isoDir = [sy * cp, sp, cy * cp];

  const panels = [
    rasterizePanel(parts, projTop, boxes[0], [0, 1, 0], feaByName, false, true),
    rasterizePanel(parts, projIso, boxes[1], isoDir, feaByName, colorByFea, true),
    rasterizePanel(parts, projFront, boxes[2], [0, 0, 1], feaByName, false, true),
    rasterizePanel(parts, projRight, boxes[3], [1, 0, 0], feaByName, false, true),
  ];

  const canvas = new Uint8Array(W * H * 3);
  const borderCol = [37, 49, 69]; // #253145
  for (let i = 0; i < canvas.length; i += 3) {
    canvas[i] = 11;      // #0b0e14
    canvas[i + 1] = 14;
    canvas[i + 2] = 20;
  }
  _bpFillRect(canvas, W, H, 0, 0, W, 3, ok ? [74, 222, 128] : [248, 113, 113]);
  _bpStrokeRect(canvas, W, H, 0, 0, W, H, borderCol);

  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    const p = panels[i];
    _bpStrokeRect(canvas, W, H, box.x, box.y, box.w, box.h, borderCol);
    _bpBlitRgb(canvas, W, H, p.rgb, p.pw, p.ph, box.x + 1, box.y + 1);
  }

  _bpFillRect(canvas, W, H, 8, H - footerH, W - 16, footerH - 8, [16, 23, 35]);
  _bpStrokeRect(canvas, W, H, 8, H - footerH, W - 16, footerH - 8, borderCol);

  return _bpEncodePngRgb(canvas, W, H);
}


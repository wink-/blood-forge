// Zero-dependency dark-theme dimensioned SVG cutting map renderer for 2D sheet nesting results.
// All internal helpers and constants use the `_sn` prefix for safe studio bundle concatenation.

import { formatDimPair, formatInchesFrac, formatLength } from './units.mjs';

const _snFills = [
  '#17304d', '#153e47', '#1e3f35', '#34294a',
  '#422f24', '#1d3654', '#163f3d', '#3e2940',
];

const _snStrokes = [
  '#38bdf8', '#22d3ee', '#34d399', '#a78bfa',
  '#fb923c', '#60a5fa', '#2dd4bf', '#f472b6',
];

const _snLightFills = [
  '#e0f2fe', '#cffafe', '#dcfce7', '#ede9fe',
  '#ffedd5', '#dbeafe', '#ccfbf1', '#fce7f3',
];

const _snLightStrokes = [
  '#0369a1', '#0e7490', '#15803d', '#6d28d9',
  '#c2410c', '#1d4ed8', '#0f766e', '#be185d',
];

function _snPalette(theme) {
  if (theme === 'light') {
    return {
      bg: '#ffffff',
      border: '#cbd5e1',
      hdrBg: '#f8fafc',
      title: '#0f172a',
      accent: '#0284c7',
      cardBg: '#f8fafc',
      cardBorder: '#cbd5e1',
      cardTitle: '#0f172a',
      cardSub: '#475569',
      divider: '#e2e8f0',
      sheetBg: '#ffffff',
      sheetStroke: '#64748b',
      marginStroke: '#0284c7',
      dimStroke: '#0284c7',
      dimPillBg: '#ffffff',
      dimPillBorder: '#cbd5e1',
      dimText: '#0369a1',
      wasteGood: '#15803d',
      wasteWarn: '#b45309',
      wasteBad: '#dc2626',
      labelText: '#0f172a',
      dimPartText: '#334155',
      inPartText: '#0369a1',
      shortText: '#0f172a',
      badgeBg: '#fef3c7',
      badgeBorder: '#b45309',
      badgeText: '#b45309',
      footerText: '#334155',
      footerBrand: '#64748b',
      fills: _snLightFills,
      strokes: _snLightStrokes,
    };
  }
  return {
    bg: '#0b0e14',
    border: '#253145',
    hdrBg: '#0f1520',
    title: '#f1f5f9',
    accent: '#38bdf8',
    cardBg: '#0f1520',
    cardBorder: '#253145',
    cardTitle: '#e2e8f0',
    cardSub: '#94a3b8',
    divider: '#1e293b',
    sheetBg: '#0b111c',
    sheetStroke: '#64748b',
    marginStroke: '#38bdf8',
    dimStroke: '#38bdf8',
    dimPillBg: '#0f1520',
    dimPillBorder: '#1e293b',
    dimText: '#7dd3fc',
    wasteGood: '#4ade80',
    wasteWarn: '#fbbf24',
    wasteBad: '#f87171',
    labelText: '#f1f5f9',
    dimPartText: '#bae6fd',
    inPartText: '#93c5fd',
    shortText: '#e2e8f0',
    badgeBg: '#2d230d',
    badgeBorder: '#fbbf24',
    badgeText: '#fbbf24',
    footerText: '#94a3b8',
    footerBrand: '#7f91aa',
    fills: _snFills,
    strokes: _snStrokes,
  };
}

function _snEscXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function _snFmt(n, digits = 1) {
  const v = Number.isFinite(n) ? n : 0;
  return Number(v.toFixed(digits)).toString();
}

function _snFmtIn(mm, digits = 1) {
  return `${(Number(mm) / 25.4).toFixed(digits)}"`;
}

function _snDimLabel(w, h, showInches = false, unitMode = null, fracDenom = 16) {
  if (unitMode) {
    const dec = Math.abs(w - Math.round(w)) < 0.05 && Math.abs(h - Math.round(h)) < 0.05 ? 0 : 1;
    return formatDimPair(w, h, { units: unitMode, fractionDenom: fracDenom, decimalsMm: dec });
  }
  const rw = Math.abs(w - Math.round(w)) < 0.05 ? String(Math.round(w)) : _snFmt(w, 1);
  const rh = Math.abs(h - Math.round(h)) < 0.05 ? String(Math.round(h)) : _snFmt(h, 1);
  if (!showInches) return `${rw} × ${rh} mm`;
  return `${rw} × ${rh} mm (${_snFmt(w / 25.4, 1)}×${_snFmt(h / 25.4, 1)}")`;
}

function _snNormalize(nestResult) {
  const src = nestResult && typeof nestResult === 'object' ? nestResult : {};
  const defW = Number(src.sheetW ?? src.sheetWidth ?? 2440) || 2440;
  const defH = Number(src.sheetH ?? src.sheetHeight ?? 1220) || 1220;
  const kerf = Number(src.kerf ?? 0) || 0;
  const margin = Number(src.margin ?? 0) || 0;

  let sheets = [];
  if (Array.isArray(src.sheets)) {
    sheets = src.sheets.map((s, sIdx) => {
      const sw = Number(s?.sheetW ?? s?.sheetWidth ?? defW) || defW;
      const sh = Number(s?.sheetH ?? s?.sheetHeight ?? defH) || defH;
      const rawParts = Array.isArray(s?.parts)
        ? s.parts
        : (Array.isArray(s?.placements)
          ? s.placements
          : (Array.isArray(s?.items) ? s.items : []));
      const parts = rawParts.map((p, pIdx) => _snNormPart(p, sIdx, pIdx));
      const partsArea = Number.isFinite(s?.partsArea)
        ? s.partsArea
        : parts.reduce((acc, p) => acc + p.width * p.height, 0);
      const sheetArea = sw * sh;
      const wastePct = Number.isFinite(s?.wastePct)
        ? s.wastePct
        : (sheetArea > 0 ? ((sheetArea - partsArea) / sheetArea) * 100 : 0);
      return {
        index: Number.isFinite(s?.index) ? s.index : sIdx,
        sheetW: sw,
        sheetH: sh,
        margin: Number.isFinite(s?.margin) ? s.margin : margin,
        parts,
        partsArea,
        wastePct,
      };
    });
  } else if (Array.isArray(src.placements) && src.placements.length > 0) {
    const bySheet = new Map();
    src.placements.forEach((p, idx) => {
      const sIdx = Math.max(0, Math.floor(Number(p?.sheet ?? p?.sheetIdx ?? p?.sheetIndex ?? 0) || 0));
      if (!bySheet.has(sIdx)) bySheet.set(sIdx, []);
      bySheet.get(sIdx).push(_snNormPart(p, sIdx, idx));
    });
    const maxIdx = Math.max(...bySheet.keys());
    for (let sIdx = 0; sIdx <= maxIdx; sIdx++) {
      const parts = bySheet.get(sIdx) || [];
      const partsArea = parts.reduce((acc, p) => acc + p.width * p.height, 0);
      const sheetArea = defW * defH;
      sheets.push({
        index: sIdx,
        sheetW: defW,
        sheetH: defH,
        margin,
        parts,
        partsArea,
        wastePct: sheetArea > 0 ? ((sheetArea - partsArea) / sheetArea) * 100 : 0,
      });
    }
  }

  const totalParts = sheets.reduce((acc, s) => acc + s.parts.length, 0);
  const totalSheetArea = Number.isFinite(src.totalSheetArea)
    ? src.totalSheetArea
    : sheets.reduce((acc, s) => acc + s.sheetW * s.sheetH, 0);
  const totalPartsArea = Number.isFinite(src.totalPartsArea)
    ? src.totalPartsArea
    : sheets.reduce((acc, s) => acc + s.partsArea, 0);
  const wastePct = Number.isFinite(src.wastePct)
    ? src.wastePct
    : (totalSheetArea > 0 ? ((totalSheetArea - totalPartsArea) / totalSheetArea) * 100 : 0);

  return {
    sheetW: defW,
    sheetH: defH,
    kerf,
    margin,
    sheets,
    sheetsUsed: Number.isFinite(src.sheetsUsed) ? src.sheetsUsed : sheets.length,
    totalParts,
    totalSheetArea,
    totalPartsArea,
    wastePct,
  };
}

function _snNormPart(p, sIdx, pIdx) {
  const w = Math.max(0, Number(p?.width ?? p?.w ?? 0) || 0);
  const h = Math.max(0, Number(p?.height ?? p?.h ?? 0) || 0);
  const colorIdx = Number.isFinite(p?.index) ? Math.abs(Math.floor(p.index)) : (sIdx * 5 + pIdx);
  const rotDeg = Number.isFinite(p?.rotDeg) ? p.rotDeg : (p?.rotated ? 90 : 0);
  const contours = p?.contours && p.contours.xy && p.contours.offsets ? p.contours : null;
  return {
    x: Number(p?.x ?? 0) || 0,
    y: Number(p?.y ?? 0) || 0,
    width: w,
    height: h,
    rotated: Boolean(p?.rotated || Math.abs(rotDeg % 360) > 1e-4),
    rotDeg,
    contours,
    label: String(p?.label ?? p?.name ?? `P${pIdx + 1}`),
    colorIdx,
  };
}

function _snTruncate(text, maxChars) {
  if (maxChars <= 1) return '';
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  return text.slice(0, maxChars - 1) + '…';
}

function _snDimH(x0, x1, y, label, pal = _snPalette('dark')) {
  const mx = (x0 + x1) * 0.5;
  const pillW = Math.max(48, label.length * 6.4 + 12);
  return [
    `<line x1="${_snFmt(x0)}" y1="${_snFmt(y)}" x2="${_snFmt(x1)}" y2="${_snFmt(y)}" stroke="${pal.dimStroke}" stroke-width="1" marker-start="url(#_sn_arr)" marker-end="url(#_sn_arr)"/>`,
    `<line x1="${_snFmt(x0)}" y1="${_snFmt(y - 5)}" x2="${_snFmt(x0)}" y2="${_snFmt(y + 5)}" stroke="${pal.dimStroke}" stroke-width="0.9"/>`,
    `<line x1="${_snFmt(x1)}" y1="${_snFmt(y - 5)}" x2="${_snFmt(x1)}" y2="${_snFmt(y + 5)}" stroke="${pal.dimStroke}" stroke-width="0.9"/>`,
    `<rect x="${_snFmt(mx - pillW * 0.5)}" y="${_snFmt(y - 8)}" width="${_snFmt(pillW)}" height="15" rx="3" fill="${pal.dimPillBg}" stroke="${pal.dimPillBorder}" stroke-width="0.6"/>`,
    `<text x="${_snFmt(mx)}" y="${_snFmt(y + 3)}" fill="${pal.dimText}" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${_snEscXml(label)}</text>`,
  ].join('');
}

function _snDimV(x, y0, y1, label, pal = _snPalette('dark')) {
  const my = (y0 + y1) * 0.5;
  const pillW = Math.max(48, label.length * 6.4 + 12);
  return [
    `<line x1="${_snFmt(x)}" y1="${_snFmt(y0)}" x2="${_snFmt(x)}" y2="${_snFmt(y1)}" stroke="${pal.dimStroke}" stroke-width="1" marker-start="url(#_sn_arr)" marker-end="url(#_sn_arr)"/>`,
    `<line x1="${_snFmt(x - 5)}" y1="${_snFmt(y0)}" x2="${_snFmt(x + 5)}" y2="${_snFmt(y0)}" stroke="${pal.dimStroke}" stroke-width="0.9"/>`,
    `<line x1="${_snFmt(x - 5)}" y1="${_snFmt(y1)}" x2="${_snFmt(x + 5)}" y2="${_snFmt(y1)}" stroke="${pal.dimStroke}" stroke-width="0.9"/>`,
    `<g transform="translate(${_snFmt(x)},${_snFmt(my)}) rotate(-90)">`,
    `<rect x="${_snFmt(-pillW * 0.5)}" y="-8" width="${_snFmt(pillW)}" height="15" rx="3" fill="${pal.dimPillBg}" stroke="${pal.dimPillBorder}" stroke-width="0.6"/>`,
    `<text x="0" y="3" fill="${pal.dimText}" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${_snEscXml(label)}</text>`,
    `</g>`,
  ].join('');
}

function _snContourPathD(contours, ox, oy, scale) {
  const xy = contours.xy;
  const off = contours.offsets;
  const nVerts = Math.floor(xy.length / 2);
  const segs = [];
  for (let r = 0; r < off.length; r++) {
    const s = off[r];
    const e = r + 1 < off.length ? off[r + 1] : nVerts;
    if (e - s < 3) continue;
    const parts = [];
    for (let i = s; i < e; i++) {
      parts.push(`${i === s ? 'M' : 'L'}${_snFmt(ox + xy[i * 2] * scale)},${_snFmt(oy + xy[i * 2 + 1] * scale)}`);
    }
    segs.push(parts.join(' ') + ' Z');
  }
  return segs.join(' ');
}

function _snPtInRing(xy, s, e, x, y) {
  let inside = false;
  for (let i = s, j = e - 1; i < e; j = i++) {
    const xi = xy[i * 2], yi = xy[i * 2 + 1];
    const xj = xy[j * 2], yj = xy[j * 2 + 1];
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function _snMinDistToRing(xy, s, e, x, y) {
  let best2 = Infinity;
  for (let i = s, j = e - 1; i < e; j = i++) {
    const ax = xy[j * 2], ay = xy[j * 2 + 1];
    const bx = xy[i * 2], by = xy[i * 2 + 1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
    const px = ax + t * dx, py = ay + t * dy;
    const d2 = (x - px) * (x - px) + (y - py) * (y - py);
    if (d2 < best2) best2 = d2;
  }
  return Math.sqrt(best2);
}

function _snPickLabelPos(part, labelWmm = 0, labelHmm = 0) {
  const cx0 = part.x + part.width * 0.5;
  const cy0 = part.y + part.height * 0.5;
  const c = part.contours;
  if (!c || !c.offsets || c.offsets.length <= 1 || !c.xy) return [cx0, cy0];
  const xy = c.xy;
  const off = c.offsets;
  const nVerts = Math.floor(xy.length / 2);
  const ringRanges = [];
  for (let r = 0; r < off.length; r++) {
    const s = off[r];
    const e = r + 1 < off.length ? off[r + 1] : nVerts;
    if (e - s >= 3) ringRanges.push([s, e]);
  }
  if (ringRanges.length <= 1) return [cx0, cy0];
  const minDim = Math.max(1e-6, Math.min(part.width, part.height));
  const halfW = Math.max(0, labelWmm * 0.5);
  const halfH = Math.max(0, labelHmm * 0.5);

  const isSolid = (x, y) => {
    let parity = 0;
    for (const [s, e] of ringRanges) {
      if (_snPtInRing(xy, s, e, x, y)) parity ^= 1;
    }
    return parity === 1;
  };
  const minDistAll = (x, y) => {
    let minD = Infinity;
    for (const [s, e] of ringRanges) {
      const d = _snMinDistToRing(xy, s, e, x, y);
      if (d < minD) minD = d;
    }
    return minD;
  };
  const minDistHole = (x, y) => {
    let minD = Infinity;
    for (let r = 1; r < ringRanges.length; r++) {
      const [s, e] = ringRanges[r];
      const d = _snMinDistToRing(xy, s, e, x, y);
      if (d < minD) minD = d;
    }
    return minD;
  };
  const samplePts = (x, y) => [
    [x, y],
    [x - halfW * 0.85, y],
    [x + halfW * 0.85, y],
    [x, y - halfH * 0.45],
    [x, y + halfH * 0.45],
  ];

  // Fast keep centered if all 5 footprint points are solid and clear of interior holes.
  const cPts = samplePts(cx0, cy0);
  const cAllSolid = cPts.every(([px, py]) => isSolid(px, py));
  const cHoleClear = Math.min(...cPts.map(([px, py]) => minDistHole(px, py)));
  if (cAllSolid && cHoleClear >= Math.max(0.06 * minDim, halfH * 0.6)) return [cx0, cy0];

  const padX = Math.min(part.width * 0.1, Math.max(2, halfW + 2));
  const minX = part.x + padX;
  const maxX = part.x + part.width - padX;
  const useFixedX = minX >= maxX;

  const padY = Math.min(part.height * 0.15, Math.max(2, halfH * 0.75 + 2));
  const minY = part.y + padY;
  const maxY = part.y + part.height - padY;
  const useFixedY = minY >= maxY;

  const cands = [];
  for (const fy of [0.14, 0.20, 0.28, 0.72, 0.80, 0.86]) {
    const ry = part.y + part.height * fy;
    const cy = useFixedY ? cy0 : Math.max(minY, Math.min(maxY, ry));
    cands.push([cx0, cy]);
  }
  const steps = 5;
  for (let ix = 0; ix < steps; ix++) {
    const x = useFixedX ? cx0 : (minX + ((maxX - minX) * ix) / (steps - 1));
    for (let iy = 0; iy < steps; iy++) {
      const y = useFixedY ? cy0 : (minY + ((maxY - minY) * iy) / (steps - 1));
      cands.push([x, y]);
    }
  }

  let bestScore = -Infinity;
  let best = [cx0, cy0];
  for (const [x, y] of cands) {
    if (!isSolid(x, y)) continue;
    const pts = samplePts(x, y);
    let solidCount = 0;
    let minHoleClear = Infinity;
    for (const [px, py] of pts) {
      if (isSolid(px, py)) solidCount++;
      const hd = minDistHole(px, py);
      if (hd < minHoleClear) minHoleClear = hd;
    }
    const minAnyClear = minDistAll(x, y);
    const score = solidCount * 1000 + Math.min(minHoleClear, minAnyClear) * 2 - 0.18 * Math.abs(x - cx0) - 0.04 * Math.abs(y - cy0);
    if (score > bestScore) {
      bestScore = score;
      best = [x, y];
    }
  }
  return best;
}

function _snRenderPart(part, ox, oy, scale, clipId, showInches = true, pal = _snPalette('dark'), unitMode = null, fracDenom = 16) {
  const px = ox + part.x * scale;
  const py = oy + part.y * scale;
  const pw = Math.max(0.5, part.width * scale);
  const ph = Math.max(0.5, part.height * scale);
  const fill = pal.fills[part.colorIdx % pal.fills.length];
  const stroke = pal.strokes[part.colorIdx % pal.strokes.length];
  const dimTextMm = unitMode === 'in_frac'
    ? _snDimLabel(part.width, part.height, false, 'in_frac', fracDenom)
    : _snDimLabel(part.width, part.height, false, unitMode ? 'mm' : null, fracDenom);
  const dimText = _snDimLabel(part.width, part.height, showInches, unitMode, fracDenom);
  const inText = unitMode
    ? formatDimPair(part.width, part.height, { units: 'in_frac', fractionDenom: fracDenom })
    : `${_snFmt(part.width / 25.4, 1)}×${_snFmt(part.height / 25.4, 1)}"`;
  const compactInText = unitMode === 'in_frac'
    ? formatDimPair(part.width, part.height, { units: 'in_frac', fractionDenom: fracDenom, compact: true })
    : inText;
  const rotTag = part.rotDeg && Math.abs(part.rotDeg % 360) > 1e-4 ? `, rotated ${Math.round(part.rotDeg)}°` : (part.rotated ? ', rotated 90°' : '');
  const tooltip = `${part.label} (${dimText}${rotTag})`;

  const shapeSvg = part.contours
    ? `<path d="${_snContourPathD(part.contours, ox, oy, scale)}" fill="${fill}" fill-rule="evenodd" stroke="${stroke}" stroke-width="1.1"/>`
    : `<rect x="${_snFmt(px)}" y="${_snFmt(py)}" width="${_snFmt(pw)}" height="${_snFmt(ph)}" rx="1.5" fill="${fill}" stroke="${stroke}" stroke-width="1.1"/>`;

  const lines = [
    `<clipPath id="${clipId}"><rect x="${_snFmt(px)}" y="${_snFmt(py)}" width="${_snFmt(pw)}" height="${_snFmt(ph)}" rx="2"/></clipPath>`,
    `<g>`,
    `<title>${_snEscXml(tooltip)}</title>`,
    shapeSvg,
    `<g clip-path="url(#${clipId})">`,
  ];

  // Rotation badge in top-right corner when rotated and there is room.
  let badgeReserve = 0;
  if (part.rotated && pw >= 20 && ph >= 18) {
    badgeReserve = 16;
    const bx = px + pw - 16;
    const by = py + 3;
    lines.push(
      `<rect x="${_snFmt(bx)}" y="${_snFmt(by)}" width="13" height="13" rx="3" fill="${pal.badgeBg}" stroke="${pal.badgeBorder}" stroke-width="0.9"/>`,
      `<text x="${_snFmt(bx + 6.5)}" y="${_snFmt(by + 10)}" fill="${pal.badgeText}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="9.5" font-weight="700" text-anchor="middle">↻</text>`,
    );
  }

  if (pw >= 48 && ph >= 32) {
    const labelFs = Math.min(12, Math.max(8.5, Math.min(pw / 9, ph / 3.4)));
    const dimFs = Math.min(10, Math.max(7.5, labelFs - 1.5));
    const maxLabelChars = Math.floor((pw - 10) / (labelFs * 0.62));
    const maxDimChars = Math.floor((pw - 8) / (dimFs * 0.58));
    const showLabel = _snTruncate(part.label, maxLabelChars);
    let showDim;
    let showInchLine = false;
    if (unitMode === 'in_frac') {
      showDim = dimText.length <= maxDimChars ? dimText : compactInText;
    } else if (showInches && dimText.length <= maxDimChars) {
      showDim = dimText;
    } else if (showInches && ph >= 48 && dimTextMm.length <= maxDimChars && inText.length <= maxDimChars) {
      showDim = dimTextMm;
      showInchLine = true;
    } else if (dimTextMm.length <= maxDimChars) {
      showDim = dimTextMm;
    } else {
      showDim = `${Math.round(part.width)}×${Math.round(part.height)}`;
    }
    const labelWmm = Math.max(
      showLabel.length * labelFs * 0.62,
      showDim.length * dimFs * 0.58,
      showInchLine ? inText.length * dimFs * 0.58 : 0,
    ) / Math.max(1e-6, scale);
    const labelHmm = (labelFs + dimFs * (showInchLine ? 2.1 : 1) + 4) / Math.max(1e-6, scale);
    const [lxMm, lyMm] = _snPickLabelPos(part, labelWmm, labelHmm);
    const cx = ox + lxMm * scale;
    const cy = oy + lyMm * scale;
    const rawTy = (badgeReserve > 0 && ph < 50 && Math.abs(lyMm - (part.y + part.height * 0.5)) < 1) ? cy + 4 : cy;
    const tyMin = py + labelFs + 2;
    const tyMax = showInchLine ? (py + ph - dimFs * 1.8 - 3) : (py + ph - dimFs - 2);
    const ty = tyMin <= tyMax ? Math.max(tyMin, Math.min(tyMax, rawTy)) : cy;
    if (showInchLine) {
      lines.push(
        `<text x="${_snFmt(cx)}" y="${_snFmt(ty - dimFs * 0.65)}" fill="${pal.labelText}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="${_snFmt(labelFs)}" font-weight="600" text-anchor="middle">${_snEscXml(showLabel)}</text>`,
        `<text x="${_snFmt(cx)}" y="${_snFmt(ty + labelFs * 0.55)}" fill="${pal.dimPartText}" font-family="ui-monospace,monospace" font-size="${_snFmt(dimFs)}" text-anchor="middle">${_snEscXml(showDim)}</text>`,
        `<text x="${_snFmt(cx)}" y="${_snFmt(ty + labelFs * 0.55 + dimFs * 1.1)}" fill="${pal.inPartText}" font-family="ui-monospace,monospace" font-size="${_snFmt(dimFs)}" text-anchor="middle">${_snEscXml(inText)}</text>`,
      );
    } else {
      lines.push(
        `<text x="${_snFmt(cx)}" y="${_snFmt(ty - dimFs * 0.25)}" fill="${pal.labelText}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="${_snFmt(labelFs)}" font-weight="600" text-anchor="middle">${_snEscXml(showLabel)}</text>`,
        `<text x="${_snFmt(cx)}" y="${_snFmt(ty + labelFs * 0.95)}" fill="${pal.dimPartText}" font-family="ui-monospace,monospace" font-size="${_snFmt(dimFs)}" text-anchor="middle">${_snEscXml(showDim)}</text>`,
      );
    }
  } else if (pw >= 22 && ph >= 14) {
    const fs = Math.min(9.5, Math.max(7, Math.min(pw / 5, ph * 0.58)));
    const availW = Math.max(8, pw - 6 - (ph < 28 ? badgeReserve : 0));
    const maxChars = Math.floor(availW / (fs * 0.62));
    const shortTxt = _snTruncate(part.label, maxChars) || (part.rotated ? '↻' : '');
    const labelWmm = (shortTxt.length * fs * 0.62) / Math.max(1e-6, scale);
    const labelHmm = (fs + 2) / Math.max(1e-6, scale);
    const [lxMm, lyMm] = _snPickLabelPos(part, labelWmm, labelHmm);
    const cx = ox + lxMm * scale;
    const cy = oy + lyMm * scale;
    const tx = part.contours && part.contours.offsets?.length > 1 ? cx : (px + Math.max(4, availW * 0.5));
    const tyMin = py + fs * 0.55 + 1;
    const tyMax = py + ph - fs * 0.55 - 1;
    const ty = tyMin <= tyMax ? Math.max(tyMin, Math.min(tyMax, cy)) : cy;
    if (shortTxt) {
      lines.push(
        `<text x="${_snFmt(tx)}" y="${_snFmt(ty + fs * 0.35)}" fill="${pal.shortText}" font-family="ui-monospace,monospace" font-size="${_snFmt(fs)}" text-anchor="middle">${_snEscXml(shortTxt)}</text>`,
      );
    }
  }

  lines.push(`</g></g>`);
  return lines.join('');
}

export function renderSheetNestSVG(nestResult, opts = {}) {
  const data = _snNormalize(nestResult);
  const title = opts.title || nestResult?.title || 'Sheet Nesting Cut Map';
  const unitMode = (opts.units === 'mm' || opts.units === 'in_frac' || opts.units === 'both') ? opts.units : null;
  const fracDenom = Number.isFinite(Number(opts.fractionDenom)) && Number(opts.fractionDenom) >= 1
    ? Math.round(Number(opts.fractionDenom))
    : 16;
  const showInches = unitMode ? unitMode !== 'mm' : (opts.showInches !== false);
  const theme = opts.theme === 'light' ? 'light' : 'dark';
  const pal = _snPalette(theme);
  const totalW = Math.max(480, Number(opts.width) || 1200);
  const headerH = 44;
  const footerH = 34;
  const pad = 14;
  const gap = 14;

  const sheetCount = data.sheets.length;
  const cols = sheetCount === 0
    ? 1
    : Math.max(1, Math.min(sheetCount, Number(opts.columns) || (sheetCount === 1 ? 1 : 2)));
  const rows = Math.max(1, Math.ceil(sheetCount / cols));
  const cardW = (totalW - pad * 2 - gap * (cols - 1)) / cols;
  const cardHeaderH = 30;
  const dimPadTop = 26;
  const dimPadRight = 34;
  const dimPadLeft = 18;
  const dimPadBottom = 18;
  const innerMaxW = Math.max(120, cardW - dimPadLeft - dimPadRight);
  const targetMaxH = sheetCount === 1 ? 520 : 320;
  const innerMaxH = Math.max(120, Number(opts.maxSheetHeight) || targetMaxH);

  let maxCardH = 180;
  const cardLayouts = data.sheets.map((s) => {
    const scale = Math.min(innerMaxW / s.sheetW, innerMaxH / s.sheetH);
    const drawW = s.sheetW * scale;
    const drawH = s.sheetH * scale;
    const cardH = cardHeaderH + dimPadTop + drawH + dimPadBottom;
    if (cardH > maxCardH) maxCardH = cardH;
    return { sheet: s, scale, drawW, drawH };
  });

  const totalH = sheetCount === 0
    ? headerH + 220 + footerH
    : headerH + pad * 2 + rows * maxCardH + (rows - 1) * gap + footerH;

  const body = [];
  if (sheetCount === 0) {
    body.push(
      `<rect x="${pad}" y="${headerH + pad}" width="${totalW - pad * 2}" height="${220 - pad * 2}" rx="6" fill="${pal.cardBg}" stroke="${pal.cardBorder}" stroke-width="1"/>`,
      `<text x="${_snFmt(totalW * 0.5)}" y="${_snFmt(headerH + 110)}" fill="${pal.cardSub}" font-family="ui-monospace,monospace" font-size="13" text-anchor="middle">0 sheets · No parts to nest</text>`,
    );
  } else {
    cardLayouts.forEach((layout, i) => {
      const s = layout.sheet;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = pad + col * (cardW + gap);
      const cy = headerH + pad + row * (maxCardH + gap);
      const availH = maxCardH - cardHeaderH - dimPadTop - dimPadBottom;
      const ox = cx + dimPadLeft + (innerMaxW - layout.drawW) * 0.5;
      const oy = cy + cardHeaderH + dimPadTop + (availH - layout.drawH) * 0.5;
      const wasteColor = s.wastePct <= 25
        ? pal.wasteGood
        : (s.wastePct <= 45 || (data.sheetsUsed === 1 && s.wastePct < 65) ? pal.wasteWarn : pal.wasteBad);
      const utilPct = Math.max(0, 100 - s.wastePct);

      body.push(
        `<g>`,
        `<rect x="${_snFmt(cx)}" y="${_snFmt(cy)}" width="${_snFmt(cardW)}" height="${_snFmt(maxCardH)}" rx="6" fill="${pal.cardBg}" stroke="${pal.cardBorder}" stroke-width="1"/>`,
        `<text x="${_snFmt(cx + 12)}" y="${_snFmt(cy + 19)}" fill="${pal.cardTitle}" font-family="ui-monospace,monospace" font-size="11" font-weight="700">SHEET ${s.index + 1} OF ${sheetCount}</text>`,
        `<text x="${_snFmt(cx + 132)}" y="${_snFmt(cy + 19)}" fill="${pal.cardSub}" font-family="ui-monospace,monospace" font-size="10">${s.parts.length} ${s.parts.length === 1 ? 'part' : 'parts'} · ${_snFmt(utilPct, 1)}% yield</text>`,
        `<text x="${_snFmt(cx + cardW - 12)}" y="${_snFmt(cy + 19)}" fill="${wasteColor}" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">WASTE ${_snFmt(s.wastePct, 1)}%</text>`,
        `<line x1="${_snFmt(cx + 1)}" y1="${_snFmt(cy + cardHeaderH)}" x2="${_snFmt(cx + cardW - 1)}" y2="${_snFmt(cy + cardHeaderH)}" stroke="${pal.divider}" stroke-width="1"/>`,
      );

      // Sheet outer bounds.
      body.push(
        `<rect x="${_snFmt(ox)}" y="${_snFmt(oy)}" width="${_snFmt(layout.drawW)}" height="${_snFmt(layout.drawH)}" fill="${pal.sheetBg}" stroke="${pal.sheetStroke}" stroke-width="1.3"/>`,
      );

      // Dashed usable margin boundary.
      if (s.margin > 0 && s.sheetW > 2 * s.margin && s.sheetH > 2 * s.margin) {
        const mx = ox + s.margin * layout.scale;
        const my = oy + s.margin * layout.scale;
        const mw = (s.sheetW - 2 * s.margin) * layout.scale;
        const mh = (s.sheetH - 2 * s.margin) * layout.scale;
        body.push(
          `<rect x="${_snFmt(mx)}" y="${_snFmt(my)}" width="${_snFmt(mw)}" height="${_snFmt(mh)}" fill="none" stroke="${pal.marginStroke}" stroke-width="0.9" stroke-dasharray="5 4" stroke-opacity="0.6"/>`,
        );
      }

      // Placed parts.
      s.parts.forEach((part, pIdx) => {
        body.push(_snRenderPart(part, ox, oy, layout.scale, `_sn_c_${i}_${pIdx}`, showInches, pal, unitMode, fracDenom));
      });

      // Overall sheet dimension lines.
      const sheetWLbl = unitMode
        ? formatLength(s.sheetW, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 0 })
        : (showInches ? `${_snFmt(s.sheetW, 0)} mm (${_snFmtIn(s.sheetW, 1)})` : `${_snFmt(s.sheetW, 0)} mm`);
      const sheetHLbl = unitMode
        ? formatLength(s.sheetH, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 0 })
        : (showInches ? `${_snFmt(s.sheetH, 0)} mm (${_snFmtIn(s.sheetH, 1)})` : `${_snFmt(s.sheetH, 0)} mm`);
      body.push(
        _snDimH(ox, ox + layout.drawW, oy - 13, sheetWLbl, pal),
        _snDimV(ox + layout.drawW + 16, oy, oy + layout.drawH, sheetHLbl, pal),
        `</g>`,
      );
    });
  }

  const hdrIn = showInches ? ` (${_snFmt(data.sheetW / 25.4, 1)}×${_snFmt(data.sheetH / 25.4, 1)}")` : '';
  const hdrSheetDim = unitMode
    ? formatDimPair(data.sheetW, data.sheetH, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 0 })
    : `${_snFmt(data.sheetW, 0)}×${_snFmt(data.sheetH, 0)} mm${hdrIn}`;
  const headerStats = `${data.sheetsUsed} ${data.sheetsUsed === 1 ? 'SHEET' : 'SHEETS'} · ${data.totalParts} PARTS · ${hdrSheetDim} · WASTE ${_snFmt(data.wastePct, 1)}%`;
  const fy = totalH - footerH;

  const isPoly = nestResult?.packingMode === 'polygon';
  const useSpacingLabel = isPoly || opts.spacingLabel === true;
  const gapPrefix = useSpacingLabel ? 'Part spacing' : 'Kerf';
  const kerfLabel = _snFmt(data.kerf, 3);
  const hasRotated = data.sheets.some((s) => s.parts.some((p) => p.rotated));
  const rotLegend = isPoly ? 'Rotated' : 'Rotated 90°';
  const unitLabel = unitMode === 'in_frac' ? 'in' : (showInches ? 'mm / in' : 'mm');
  let footerItems;
  if (unitMode) {
    const marginTxt = unitMode === 'in_frac'
      ? formatInchesFrac(data.margin, fracDenom)
      : formatLength(data.margin, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 1 });
    const kerfTxt = unitMode === 'in_frac'
      ? formatInchesFrac(data.kerf, fracDenom)
      : formatLength(data.kerf, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 3 });
    const marginLbl = totalW < 760
      ? (unitMode === 'both' ? `Margin: ${marginTxt}` : `Margin (${marginTxt})`)
      : (unitMode === 'both' ? `Usable margin: ${marginTxt}` : `Usable margin (${marginTxt})`);
    const kerfLbl = `${gapPrefix}: ${kerfTxt}`;
    const swatchW = totalW < 760 ? 18 : 22;
    let fx = 14;
    footerItems = [
      `<rect x="${fx}" y="${_snFmt(fy + 11)}" width="${swatchW}" height="12" fill="none" stroke="${pal.marginStroke}" stroke-width="1" stroke-dasharray="4 3"/>`,
      `<text x="${fx + swatchW + 6}" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">${_snEscXml(marginLbl)}</text>`,
    ];
    fx += swatchW + 6 + marginLbl.length * 6.2 + 16;
    footerItems.push(
      `<text x="${_snFmt(fx, 0)}" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">${_snEscXml(kerfLbl)}</text>`,
    );
    fx += kerfLbl.length * 6.2 + 16;
    if (hasRotated) {
      footerItems.push(
        `<rect x="${_snFmt(fx, 0)}" y="${_snFmt(fy + 10)}" width="14" height="14" rx="3" fill="${pal.badgeBg}" stroke="${pal.badgeBorder}" stroke-width="0.9"/>`,
        `<text x="${_snFmt(fx + 7, 0)}" y="${_snFmt(fy + 20.5)}" fill="${pal.badgeText}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="9.5" font-weight="700" text-anchor="middle">↻</text>`,
        `<text x="${_snFmt(fx + 20, 0)}" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">${rotLegend}</text>`,
      );
    }
    const brandTxt = totalW < 760
      ? (isPoly ? `Polygon Nest · ${unitLabel}` : `MaxRects · ${unitLabel}`)
      : (isPoly ? `Blood Polygon Nest · Top-left origin · ${unitLabel}` : `MaxRects BSSF · Top-left origin · ${unitLabel}`);
    footerItems.push(`<text x="${_snFmt(totalW - 14, 0)}" y="${_snFmt(fy + 21)}" fill="${pal.footerBrand}" font-family="ui-monospace,monospace" font-size="10" text-anchor="end">${brandTxt}</text>`);
  } else {
    const gapText = `${gapPrefix}: ${kerfLabel} mm`;
    const gapX = totalW < 760 ? 162 : 235;
    const minRotX = totalW < 760 ? 278 : 355;
    const rotX = Math.max(minRotX, Math.round(gapX + gapText.length * 6.2 + 16));
    footerItems = totalW < 760
      ? [
          `<rect x="14" y="${_snFmt(fy + 11)}" width="18" height="12" fill="none" stroke="${pal.marginStroke}" stroke-width="1" stroke-dasharray="4 3"/>`,
          `<text x="38" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">Margin (${_snFmt(data.margin, 1)} mm)</text>`,
          `<text x="${gapX}" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">${_snEscXml(gapText)}</text>`,
          ...(hasRotated ? [
            `<rect x="${rotX}" y="${_snFmt(fy + 10)}" width="14" height="14" rx="3" fill="${pal.badgeBg}" stroke="${pal.badgeBorder}" stroke-width="0.9"/>`,
            `<text x="${rotX + 7}" y="${_snFmt(fy + 20.5)}" fill="${pal.badgeText}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="9.5" font-weight="700" text-anchor="middle">↻</text>`,
            `<text x="${rotX + 20}" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">${rotLegend}</text>`,
          ] : []),
          `<text x="${_snFmt(totalW - 14, 0)}" y="${_snFmt(fy + 21)}" fill="${pal.footerBrand}" font-family="ui-monospace,monospace" font-size="10" text-anchor="end">${isPoly ? `Polygon Nest · ${unitLabel}` : `MaxRects · ${unitLabel}`}</text>`,
        ]
      : [
          `<rect x="14" y="${_snFmt(fy + 11)}" width="22" height="12" fill="none" stroke="${pal.marginStroke}" stroke-width="1" stroke-dasharray="4 3"/>`,
          `<text x="42" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">Usable margin (${_snFmt(data.margin, 1)} mm)</text>`,
          `<text x="${gapX}" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">${_snEscXml(gapText)}</text>`,
          ...(hasRotated ? [
            `<rect x="${rotX}" y="${_snFmt(fy + 10)}" width="14" height="14" rx="3" fill="${pal.badgeBg}" stroke="${pal.badgeBorder}" stroke-width="0.9"/>`,
            `<text x="${rotX + 7}" y="${_snFmt(fy + 20.5)}" fill="${pal.badgeText}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="9.5" font-weight="700" text-anchor="middle">↻</text>`,
            `<text x="${rotX + 20}" y="${_snFmt(fy + 21)}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="10">${rotLegend}</text>`,
          ] : []),
          `<text x="${_snFmt(totalW - 14, 0)}" y="${_snFmt(fy + 21)}" fill="${pal.footerBrand}" font-family="ui-monospace,monospace" font-size="10" text-anchor="end">${isPoly ? `Blood Polygon Nest · Top-left origin · ${unitLabel}` : `MaxRects BSSF · Top-left origin · ${unitLabel}`}</text>`,
        ];
  }
  const footerSvg = footerItems.join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${_snFmt(totalW, 0)}" height="${_snFmt(totalH, 0)}" viewBox="0 0 ${_snFmt(totalW, 0)} ${_snFmt(totalH, 0)}">
  <defs>
    <marker id="_sn_arr" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto-start-reverse">
      <path d="M0,1 L6,3 L0,5 Z" fill="${pal.dimStroke}"/>
    </marker>
  </defs>
  <rect width="${_snFmt(totalW, 0)}" height="${_snFmt(totalH, 0)}" fill="${pal.bg}"/>
  <rect x="0.5" y="0.5" width="${_snFmt(totalW - 1, 0)}" height="${_snFmt(totalH - 1, 0)}" fill="none" stroke="${pal.border}"/>
  <rect x="1" y="1" width="${_snFmt(totalW - 2, 0)}" height="${headerH - 2}" fill="${pal.hdrBg}"/>
  <line x1="0" y1="${headerH}" x2="${_snFmt(totalW, 0)}" y2="${headerH}" stroke="${pal.border}" stroke-width="1"/>
  <text x="14" y="27" fill="${pal.title}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="15" font-weight="700">${_snEscXml(title)}</text>
  <text x="${_snFmt(totalW - 14, 0)}" y="26" fill="${pal.accent}" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">${_snEscXml(headerStats)}</text>
  ${body.join('\n  ')}
  <line x1="0" y1="${_snFmt(fy, 0)}" x2="${_snFmt(totalW, 0)}" y2="${_snFmt(fy, 0)}" stroke="${pal.border}" stroke-width="1"/>
  ${footerSvg}
</svg>`;
}

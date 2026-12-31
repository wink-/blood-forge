// Zero-dependency AutoCAD R12 (AC1009) DXF and 1:1 mm hairline SVG exporter.
// Works in Node.js, Cloudflare Workers, and browsers.
// All internal helpers/constants use the `_dxf` prefix for pack_studio.mjs concatenation safety.

const _dxfDefaultLayers = [
  { name: 'SHEET', color: 5, stroke: '#0066cc' },
  { name: 'CUT', color: 7, stroke: '#000000' },
  { name: 'HOLES', color: 1, stroke: '#ff0000' },
  { name: 'LABELS', color: 5, stroke: '#0066cc' },
];

const _dxfStrokeByLayer = {
  SHEET: '#0066cc',
  CUT: '#000000',
  HOLES: '#ff0000',
  LABELS: '#0066cc',
};

function _dxfFmt(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  const r = Math.abs(v) < 1e-9 ? 0 : v;
  return r.toFixed(4).replace(/\.?0+$/, '') || '0';
}

function _dxfEscapeXml(s) {
  return String(s ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function _dxfSanitizeText(s) {
  return String(s ?? '')
    .replace(/\u00d7/g, 'x')
    .replace(/\u21bb/g, '[R]')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00b0/g, 'deg')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\s+/g, ' ')
    .trim();
}

function _dxfSanitizeLayer(name) {
  const clean = _dxfSanitizeText(name).replace(/[^A-Za-z0-9_$-]/g, '_');
  return clean || 'CUT';
}

function _dxfIsCrossSection(obj) {
  return Boolean(obj && obj.xy && obj.offsets && typeof obj.xy.length === 'number' && typeof obj.offsets.length === 'number');
}

function _dxfIsSheetNest(obj) {
  return Boolean(obj && Array.isArray(obj.sheets));
}

function _dxfSignedArea(pts) {
  let area2 = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * area2;
}

function _dxfRectPts(x, y, w, h) {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

function _dxfExtractCrossSectionRings(cs) {
  const xy = cs.xy;
  const offsets = cs.offsets;
  const totalVerts = Math.floor(xy.length / 2);
  const rings = [];
  for (let r = 0; r < offsets.length; r++) {
    const start = Number(offsets[r]);
    const end = r + 1 < offsets.length ? Number(offsets[r + 1]) : totalVerts;
    const pts = [];
    for (let k = start; k < end && k < totalVerts; k++) {
      const x = Number(xy[k * 2]);
      const y = Number(xy[k * 2 + 1]);
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
    }
    if (pts.length >= 3) {
      rings.push({ pts, area: _dxfSignedArea(pts) });
    }
  }
  return rings;
}

function _dxfRingsBbox(rings) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let r = 0; r < rings.length; r++) {
    const pts = rings[r].pts;
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i][0];
      const y = pts[i][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function _dxfTextHeight(w, h, text, override) {
  if (Number.isFinite(override) && override > 0) return override;
  const len = Math.max(1, String(text || '').length);
  const byBox = Math.min(w, h) * 0.16;
  const byWidth = (w * 0.8) / (len * 0.65);
  return Math.max(1.5, Math.min(12, byBox, byWidth));
}

function _dxfCountConcaveCorners(rings, toolRadius = 0) {
  let count = 0;
  const minEdge = toolRadius > 0 ? toolRadius * 0.6 : 0;
  for (let r = 0; r < rings.length; r++) {
    const pts = rings[r].pts;
    const n = pts.length;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i + n - 1) % n];
      const cur = pts[i];
      const next = pts[(i + 1) % n];
      const e1x = cur[0] - prev[0];
      const e1y = cur[1] - prev[1];
      const e2x = next[0] - cur[0];
      const e2y = next[1] - cur[1];
      const l1 = Math.hypot(e1x, e1y);
      const l2 = Math.hypot(e2x, e2y);
      if (l1 <= 1e-9 || l2 <= 1e-9) continue;
      const u1x = e1x / l1;
      const u1y = e1y / l1;
      const u2x = e2x / l2;
      const u2y = e2y / l2;
      const crossU = u1x * u2y - u1y * u2x;
      const dotU = u1x * u2x + u1y * u2y;
      if (crossU < -0.7 && dotU < 0.26 && l1 >= minEdge && l2 >= minEdge) count++;
    }
  }
  return count;
}

function _dxfCollectScene(source, opts = {}, polyApi = null) {
  const polylines = [];
  const texts = [];
  const spacing = Number.isFinite(opts.spacing) ? opts.spacing : 10;
  const sheetGap = Number.isFinite(opts.sheetGap) ? opts.sheetGap : 100;
  const api = polyApi || opts.poly || null;
  const kerf = Number.isFinite(opts.kerf) ? opts.kerf : 0;
  const toolRadius = Number.isFinite(opts.toolRadius) ? opts.toolRadius : 0;
  const dogbone = opts.dogbone || 'none';
  const hasDogbone = Boolean(dogbone && dogbone !== 'none' && toolRadius > 1e-6);
  // A live CrossSection carries its own kernel even in a rectangular nest.
  const needComp = kerf > 1e-9 || hasDogbone;
  let dogboneRelieved = 0;

  const maybeCompensate = (cs) => {
    if (!needComp) return cs;
    if (typeof cs.kerfCompensate === 'function') {
      return cs.kerfCompensate(kerf, { toolRadius, dogbone, joinType: opts.joinType, miterLimit: opts.miterLimit, arcSegs: opts.arcSegs });
    }
    if (api?.CrossSection) {
      const inst = new api.CrossSection(cs.xy, cs.offsets);
      return inst.kerfCompensate(kerf, { toolRadius, dogbone, joinType: opts.joinType, miterLimit: opts.miterLimit, arcSegs: opts.arcSegs });
    }
    return cs;
  };

  const pushCrossSection = (rawCs, offsetX, offsetY, outerLayer, labelName) => {
    const rawRings = hasDogbone ? _dxfExtractCrossSectionRings(rawCs) : null;
    const rawVertCount = rawRings ? rawRings.reduce((acc, r) => acc + r.pts.length, 0) : 0;
    const rawConcave = rawRings ? _dxfCountConcaveCorners(rawRings, toolRadius) : 0;
    const cs = maybeCompensate(rawCs);
    const rings = _dxfExtractCrossSectionRings(cs);
    if (rings.length === 0) return null;
    if (hasDogbone && rawConcave > 0) {
      const newVertCount = rings.reduce((acc, r) => acc + r.pts.length, 0);
      if (newVertCount > rawVertCount) dogboneRelieved += rawConcave;
    }
    const shifted = rings.map((r) => ({
      area: r.area,
      pts: r.pts.map(([x, y]) => [x + offsetX, y + offsetY]),
    }));
    const cutLayer = outerLayer ? _dxfSanitizeLayer(outerLayer) : 'CUT';
    for (let i = 0; i < shifted.length; i++) {
      const ring = shifted[i];
      // CCW (positive signed area) is outer contour; CW (negative) is hole.
      const layer = ring.area < 0 ? 'HOLES' : cutLayer;
      polylines.push({ layer, pts: ring.pts });
    }
    const bb = _dxfRingsBbox(shifted);
    if (labelName && bb) {
      const label = _dxfSanitizeText(labelName);
      if (label) {
        texts.push({
          layer: 'LABELS',
          x: (bb.minX + bb.maxX) * 0.5,
          y: (bb.minY + bb.maxY) * 0.5,
          text: label,
          height: _dxfTextHeight(bb.width, bb.height, label, opts.textHeight),
        });
      }
    }
    return bb;
  };

  const sheetRects = [];
  if (_dxfIsCrossSection(source)) {
    pushCrossSection(source, 0, 0, opts.layer || 'CUT', opts.label || '');
  } else if (_dxfIsSheetNest(source)) {
    for (let sIdx = 0; sIdx < source.sheets.length; sIdx++) {
      const s = source.sheets[sIdx] || {};
      const sw = Number(s.sheetW ?? source.sheetW ?? 0);
      const sh = Number(s.sheetH ?? source.sheetH ?? 0);
      const ox = sIdx * (sw + sheetGap);
      if (sw > 0 && sh > 0) {
        sheetRects.push([ox, 0, sw, sh]);
        polylines.push({ layer: 'SHEET', pts: _dxfRectPts(ox, 0, sw, sh) });
      }
      const list = Array.isArray(s.placements)
        ? s.placements
        : Array.isArray(s.parts)
          ? s.parts
          : Array.isArray(s.items)
            ? s.items
            : [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (!p) continue;
        const rawLabel = _dxfSanitizeText(p.label ?? p.name ?? '');
        const rotLabel = p.rotDeg && Math.abs(p.rotDeg % 360) > 1e-4 ? ` [R${Math.round(p.rotDeg)}]` : (p.rotated ? ' [R]' : '');
        const label = rawLabel ? `${rawLabel}${rotLabel}` : rotLabel.trim();
        if (p.contours && _dxfIsCrossSection(p.contours)) {
          pushCrossSection(p.contours, ox, 0, p.layer || 'CUT', label);
          continue;
        }
        const px = ox + Number(p.x || 0);
        const py = Number(p.y || 0);
        const pw = Number(p.width ?? p.w ?? 0);
        const ph = Number(p.height ?? p.h ?? 0);
        if (pw > 0 && ph > 0) {
          if ((kerf !== 0 || (dogbone && dogbone !== 'none' && toolRadius > 1e-6)) && api?.CrossSection) {
            const rectCs = api.CrossSection.rect(pw, ph, false).translate(px, py);
            pushCrossSection(rectCs, 0, 0, p.layer || 'CUT', label);
            continue;
          }
          const kHalf = kerf !== 0 ? kerf * 0.5 : 0;
          polylines.push({
            layer: p.layer ? _dxfSanitizeLayer(p.layer) : 'CUT',
            pts: _dxfRectPts(px - kHalf, py - kHalf, pw + kerf, ph + kerf),
          });
        }
        if (label) {
          texts.push({
            layer: 'LABELS',
            x: px + pw * 0.5,
            y: py + ph * 0.5,
            text: label,
            height: _dxfTextHeight(pw, ph, label, opts.textHeight),
          });
        }
      }
    }
  } else if (Array.isArray(source)) {
    let cursorX = 0;
    for (let i = 0; i < source.length; i++) {
      const entry = source[i];
      if (!entry) continue;
      const isBare = _dxfIsCrossSection(entry);
      const cs = isBare ? entry : entry.crossSection;
      if (!_dxfIsCrossSection(cs)) continue;
      const rings = _dxfExtractCrossSectionRings(cs);
      const bb = _dxfRingsBbox(rings);
      if (!bb) continue;
      const offsetX = cursorX - bb.minX;
      const offsetY = opts.alignBottom ? -bb.minY : 0;
      const layer = isBare ? (opts.layer || 'CUT') : (entry.layer || opts.layer || 'CUT');
      const name = isBare ? '' : (entry.name || '');
      pushCrossSection(cs, offsetX, offsetY, layer, name);
      cursorX += bb.width + spacing;
    }
  } else if (source !== null && source !== undefined) {
    throw new TypeError('exportDXF/exportCutSVG expects a CrossSection, SheetNestResult, or array of cross-section items');
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < polylines.length; i++) {
    const pts = polylines[i].pts;
    for (let j = 0; j < pts.length; j++) {
      const x = pts[j][0];
      const y = pts[j][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    if (t.x < minX) minX = t.x;
    if (t.x > maxX) maxX = t.x;
    if (t.y < minY) minY = t.y;
    if (t.y > maxY) maxY = t.y;
  }
  const bbox = Number.isFinite(minX)
    ? { minX, minY, maxX, maxY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) }
    : { minX: 0, minY: 0, maxX: 10, maxY: 10, width: 10, height: 10 };

  return { polylines, texts, sheetRects, bbox, dogboneRelieved };
}

function _dxfCollectLayers(scene) {
  const seen = new Set();
  const layers = [];
  for (let i = 0; i < _dxfDefaultLayers.length; i++) {
    const def = _dxfDefaultLayers[i];
    seen.add(def.name);
    layers.push(def);
  }
  for (let i = 0; i < scene.polylines.length; i++) {
    const name = scene.polylines[i].layer;
    if (!seen.has(name)) {
      seen.add(name);
      layers.push({ name, color: 7, stroke: _dxfStrokeByLayer[name] || '#000000' });
    }
  }
  for (let i = 0; i < scene.texts.length; i++) {
    const name = scene.texts[i].layer;
    if (!seen.has(name)) {
      seen.add(name);
      layers.push({ name, color: 5, stroke: _dxfStrokeByLayer[name] || '#0066cc' });
    }
  }
  return layers;
}

function _dxfCompComment(opts, dogboneRelieved = null) {
  const kerf = Number.isFinite(opts?.kerf) ? opts.kerf : 0;
  const toolRadius = Number.isFinite(opts?.toolRadius) ? opts.toolRadius : 0;
  const dogbone = opts?.dogbone || 'none';
  const hasKerf = kerf > 1e-9;
  const hasDogbone = Boolean(dogbone && dogbone !== 'none' && toolRadius > 1e-6);
  if (!hasKerf && !hasDogbone) return '';
  let msg = `blood-forge kerf=${_dxfFmt(kerf)} mm`;
  if (hasDogbone) {
    msg += `, toolRadius=${_dxfFmt(toolRadius)} mm, dogbone=${dogbone}`;
    if (dogboneRelieved === 0) msg += ' (0 concave corners relieved)';
  }
  return msg;
}

/**
 * Checks whether the clear gap between adjacent nested sheet parts (nestSpacing - dxfKerf)
 * can accommodate the CNC endmill diameter (2 * toolRadius) without overcutting neighbors.
 */
export function checkDxfClearance(sheetNest, dxfOpts = {}) {
  if (!sheetNest || !Array.isArray(sheetNest.sheets)) return { ok: true, warning: null };
  const toolRadius = Number(dxfOpts?.toolRadius ?? 0);
  if (!(Number.isFinite(toolRadius) && toolRadius > 1e-6)) return { ok: true, warning: null };
  const hasAdjacent = sheetNest.sheets.some((sh) => {
    const list = sh?.placements || sh?.parts || sh?.items || [];
    return list.length >= 2;
  });
  if (!hasAdjacent) return { ok: true, warning: null };
  const nestSpacingMm = Number(sheetNest.kerf ?? 0);
  const dxfKerfMm = Number(dxfOpts?.kerf ?? 0);
  const clearGapMm = Number((nestSpacingMm - dxfKerfMm).toFixed(3));
  const toolDiameterMm = Number((2 * toolRadius).toFixed(3));
  if (clearGapMm >= toolDiameterMm - 1e-6) return { ok: true, nestSpacingMm, dxfKerfMm, clearGapMm, toolDiameterMm, warning: null };
  const minRecommendedGapMm = Number((toolDiameterMm + dxfKerfMm).toFixed(2));
  return {
    ok: false,
    nestSpacingMm,
    dxfKerfMm,
    clearGapMm,
    toolDiameterMm,
    minRecommendedGapMm,
    warning: `CNC cutter diameter (${toolDiameterMm} mm) exceeds clear gap between nested sheet parts (${clearGapMm} mm = nest spacing ${nestSpacingMm} mm - DXF kerf ${dxfKerfMm} mm). Re-nest with sheetGap >= ${minRecommendedGapMm} mm (or --min-gap ${minRecommendedGapMm}) to prevent adjacent part overcut.`,
  };
}

export function exportDXF(source, opts = {}, polyApi = null) {
  const api = polyApi || opts.poly || null;
  const useInches = String(opts?.dxfUnits || 'mm').toLowerCase() === 'in'
    || (opts?.units === 'in_frac' && opts?.scaleToInches === true);
  const unitScale = useInches ? (1 / 25.4) : 1;
  const insunits = useInches ? 1 : 4;
  const measurement = useInches ? 0 : 1;
  const unitDesc = useInches ? 'inches' : 'millimeters';
  const scene = _dxfCollectScene(source, opts, api);
  const layers = _dxfCollectLayers(scene);
  const bb = scene.bbox;
  const compComment = _dxfCompComment(opts, scene.dogboneRelieved);
  let clearanceComment = '';
  if (_dxfIsSheetNest(source) && Number(opts.toolRadius) > 0) {
    const clr = checkDxfClearance(source, opts);
    if (!clr.ok && clr.warning) {
      clearanceComment = `blood-forge WARNING: ${clr.warning}`;
    }
  }

  // Use Blood-native AC1009 DXF emitter when poly kernel is available, output is mm, and no custom layers require override.
  const canUseBlood = Boolean(!useInches && api && typeof api.writeDXF2D === 'function' && layers.length === _dxfDefaultLayers.length);
  if (canUseBlood) {
    const nonSheet = scene.polylines.filter((pl) => pl.layer !== 'SHEET' || scene.sheetRects.length === 0);
    let dxf = api.writeDXF2D(nonSheet, scene.sheetRects);
    if (scene.texts.length > 0) {
      const txtLines = [];
      for (let i = 0; i < scene.texts.length; i++) {
        const t = scene.texts[i];
        txtLines.push(
          '0', 'TEXT',
          '8', String(t.layer),
          '10', _dxfFmt(t.x),
          '20', _dxfFmt(t.y),
          '30', '0',
          '40', _dxfFmt(t.height),
          '1', String(t.text),
          '72', '1',
          '11', _dxfFmt(t.x),
          '21', _dxfFmt(t.y),
          '31', '0',
          '73', '2',
        );
      }
      const marker = '0\nENDSEC\n0\nEOF\n';
      if (dxf.endsWith(marker)) {
        dxf = dxf.slice(0, -marker.length) + txtLines.join('\n') + '\n' + marker;
      }
    }
    const header = (compComment ? `999\n${compComment}\n` : '')
      + (clearanceComment ? `999\n${clearanceComment}\n` : '');
    return header ? `${header}${dxf}` : dxf;
  }

  const out = [];
  const push = (code, val) => { out.push(String(code), String(val)); };

  if (compComment) push(999, compComment);
  if (clearanceComment) push(999, clearanceComment);
  push(999, `blood-forge AutoCAD R12 (AC1009) DXF - $INSUNITS = ${insunits} (${unitDesc})`);
  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1009');
  push(9, '$INSUNITS');
  push(70, insunits);
  push(9, '$MEASUREMENT');
  push(70, measurement);
  push(9, '$EXTMIN');
  push(10, _dxfFmt(bb.minX * unitScale));
  push(20, _dxfFmt(bb.minY * unitScale));
  push(30, '0');
  push(9, '$EXTMAX');
  push(10, _dxfFmt(bb.maxX * unitScale));
  push(20, _dxfFmt(bb.maxY * unitScale));
  push(30, '0');
  push(0, 'ENDSEC');

  push(0, 'SECTION');
  push(2, 'TABLES');
  push(0, 'TABLE');
  push(2, 'LTYPE');
  push(70, 1);
  push(0, 'LTYPE');
  push(2, 'CONTINUOUS');
  push(70, 0);
  push(3, 'Solid line');
  push(72, 65);
  push(73, 0);
  push(40, '0');
  push(0, 'ENDTAB');

  push(0, 'TABLE');
  push(2, 'LAYER');
  push(70, layers.length);
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    push(0, 'LAYER');
    push(2, l.name);
    push(70, 0);
    push(62, l.color);
    push(6, 'CONTINUOUS');
  }
  push(0, 'ENDTAB');
  push(0, 'ENDSEC');

  push(0, 'SECTION');
  push(2, 'ENTITIES');
  for (let i = 0; i < scene.polylines.length; i++) {
    const pl = scene.polylines[i];
    push(0, 'POLYLINE');
    push(8, pl.layer);
    push(66, 1);
    push(10, '0');
    push(20, '0');
    push(30, '0');
    push(70, 1);
    for (let j = 0; j < pl.pts.length; j++) {
      push(0, 'VERTEX');
      push(8, pl.layer);
      push(10, _dxfFmt(pl.pts[j][0] * unitScale));
      push(20, _dxfFmt(pl.pts[j][1] * unitScale));
      push(30, '0');
    }
    push(0, 'SEQEND');
    push(8, pl.layer);
  }
  for (let i = 0; i < scene.texts.length; i++) {
    const t = scene.texts[i];
    push(0, 'TEXT');
    push(8, t.layer);
    push(10, _dxfFmt(t.x * unitScale));
    push(20, _dxfFmt(t.y * unitScale));
    push(30, '0');
    push(40, _dxfFmt(t.height * unitScale));
    push(1, t.text);
    push(72, 1);
    push(11, _dxfFmt(t.x * unitScale));
    push(21, _dxfFmt(t.y * unitScale));
    push(31, '0');
    push(73, 2);
  }
  push(0, 'ENDSEC');
  push(0, 'EOF');

  return out.join('\n') + '\n';
}

export function exportCutSVG(source, opts = {}, polyApi = null) {
  const scene = _dxfCollectScene(source, opts, polyApi || opts.poly || null);
  const pad = Number.isFinite(opts.padding) ? Math.max(0, opts.padding) : 5;
  const bb = scene.bbox;
  const width = Math.max(1, bb.width + pad * 2);
  const height = Math.max(1, bb.height + pad * 2);
  const toSvgX = (x) => x - bb.minX + pad;
  // Flip Y so CAD/DXF Y-up contours render upright in SVG Y-down coordinates.
  const toSvgY = (y) => bb.maxY - y + pad;
  const strokeWidth = Number.isFinite(opts.strokeWidth) && opts.strokeWidth > 0 ? opts.strokeWidth : 0.1;

  const byLayer = new Map();
  for (let i = 0; i < scene.polylines.length; i++) {
    const pl = scene.polylines[i];
    if (!byLayer.has(pl.layer)) byLayer.set(pl.layer, []);
    byLayer.get(pl.layer).push(pl);
  }

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${_dxfFmt(width)}mm" height="${_dxfFmt(height)}mm" viewBox="0 0 ${_dxfFmt(width)} ${_dxfFmt(height)}">`,
  ];
  if (opts.title) {
    lines.push(`  <title>${_dxfEscapeXml(opts.title)}</title>`);
  }

  const layerOrder = ['SHEET', 'CUT', 'HOLES'];
  for (const name of byLayer.keys()) {
    if (!layerOrder.includes(name)) layerOrder.push(name);
  }
  for (let lIdx = 0; lIdx < layerOrder.length; lIdx++) {
    const name = layerOrder[lIdx];
    const items = byLayer.get(name);
    if (!items || items.length === 0) continue;
    const stroke = _dxfStrokeByLayer[name] || '#000000';
    lines.push(`  <g id="${_dxfEscapeXml(name)}" fill="none" stroke="${stroke}" stroke-width="${_dxfFmt(strokeWidth)}">`);
    for (let i = 0; i < items.length; i++) {
      const pts = items[i].pts.map(([x, y]) => `${_dxfFmt(toSvgX(x))},${_dxfFmt(toSvgY(y))}`).join(' ');
      lines.push(`    <polygon points="${pts}" />`);
    }
    lines.push('  </g>');
  }

  if (scene.texts.length > 0) {
    lines.push('  <g id="LABELS" fill="#0066cc" stroke="none" font-family="sans-serif" text-anchor="middle" dominant-baseline="central">');
    for (let i = 0; i < scene.texts.length; i++) {
      const t = scene.texts[i];
      lines.push(
        `    <text x="${_dxfFmt(toSvgX(t.x))}" y="${_dxfFmt(toSvgY(t.y))}" font-size="${_dxfFmt(t.height)}">${_dxfEscapeXml(t.text)}</text>`
      );
    }
    lines.push('  </g>');
  }

  lines.push('</svg>');
  return lines.join('\n') + '\n';
}

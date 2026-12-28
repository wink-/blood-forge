// Zero-dependency dark-theme dimensioned SVG cut-diagram renderer for 1D board/tube cut lists.
// All internal helpers and constants use the `_cl` prefix for safe studio bundle concatenation.

const _clFills = [
  '#17304d', '#153e47', '#1e3f35', '#34294a',
  '#422f24', '#1d3654', '#163f3d', '#3e2940',
];

const _clStrokes = [
  '#38bdf8', '#22d3ee', '#34d399', '#a78bfa',
  '#fb923c', '#60a5fa', '#2dd4bf', '#f472b6',
];

function _clEscXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function _clFmt(n, digits = 1) {
  const v = Number.isFinite(n) ? n : 0;
  return Number(v.toFixed(digits)).toString();
}

function _clFmtLen(mm, showInches) {
  const r = Math.round(Number(mm) || 0);
  if (!showInches) return `${r} mm`;
  const inches = Number(mm) / 25.4;
  return `${r} mm (${inches.toFixed(1)}")`;
}

function _clTruncate(text, maxChars) {
  const s = String(text ?? '');
  if (maxChars <= 1) return '';
  if (s.length <= maxChars) return s;
  if (maxChars <= 3) return s.slice(0, maxChars);
  return s.slice(0, maxChars - 1) + '…';
}

function _clNormalize(input) {
  if (!input || typeof input !== 'object') return null;
  const title = input.title || '1D Stock Cut-List Diagram';
  const cl = input.cutList && typeof input.cutList === 'object'
    ? input.cutList
    : (Array.isArray(input.sticks) ? input : null);
  const bySecObj = input.cutListsBySection && typeof input.cutListsBySection === 'object'
    ? input.cutListsBySection
    : null;

  let sticks = [];
  if (cl && Array.isArray(cl.sticks) && cl.sticks.length > 0) {
    sticks = cl.sticks.map((st, idx) => ({
      stick: Number.isFinite(st?.stick) ? st.stick : idx + 1,
      section: st?.section ? String(st.section) : '',
      stockLen: Number(st?.stockLen ?? cl.stockLen ?? 2438) || 2438,
      rem: Math.max(0, Number(st?.rem ?? 0) || 0),
      cuts: Array.isArray(st?.cuts)
        ? st.cuts.map((c) => ({
            label: String(c?.label ?? 'Cut'),
            length: Math.max(0, Number(c?.length ?? 0) || 0),
            miterStart: Number(c?.miterStart ?? 0) || 0,
            miterEnd: Number(c?.miterEnd ?? 0) || 0,
          }))
        : [],
    }));
  } else if (bySecObj) {
    let idx = 1;
    for (const [sec, scl] of Object.entries(bySecObj)) {
      for (const st of (scl?.sticks || [])) {
        sticks.push({
          stick: idx++,
          section: sec,
          stockLen: Number(st?.stockLen ?? scl.stockLen ?? 2438) || 2438,
          rem: Math.max(0, Number(st?.rem ?? 0) || 0),
          cuts: Array.isArray(st?.cuts)
            ? st.cuts.map((c) => ({
                label: String(c?.label ?? 'Cut'),
                length: Math.max(0, Number(c?.length ?? 0) || 0),
                miterStart: Number(c?.miterStart ?? 0) || 0,
                miterEnd: Number(c?.miterEnd ?? 0) || 0,
              }))
            : [],
        });
      }
    }
  }
  if (sticks.length === 0) return null;

  const kerf = Number(cl?.kerf ?? 3.2);
  const totalStockLen = Number.isFinite(cl?.totalStockLen)
    ? cl.totalStockLen
    : sticks.reduce((acc, st) => acc + st.stockLen, 0);
  const totalCutLen = sticks.reduce((acc, st) => acc + st.cuts.reduce((a, c) => a + c.length, 0), 0);
  const wastePct = Number.isFinite(cl?.wastePct)
    ? cl.wastePct
    : (totalStockLen > 0 ? Math.max(0, ((totalStockLen - totalCutLen) / totalStockLen) * 100) : 0);

  return {
    title,
    sticks,
    sticksUsed: Number.isFinite(cl?.sticksUsed) ? cl.sticksUsed : sticks.length,
    stockLen: Number(cl?.stockLen ?? sticks[0].stockLen) || sticks[0].stockLen,
    kerf: Number.isFinite(kerf) ? kerf : 3.2,
    wastePct,
  };
}

function _clCutShape(x, y, w, h, miterStart, miterEnd) {
  const bevel = Math.min(h * 0.42, w * 0.24, 14);
  const hasStart = Math.abs(miterStart) > 0.1;
  const hasEnd = Math.abs(miterEnd) > 0.1;
  if (!hasStart && !hasEnd) {
    return {
      tag: 'rect',
      geom: `x="${_clFmt(x)}" y="${_clFmt(y)}" width="${_clFmt(Math.max(1, w))}" height="${_clFmt(h)}" rx="2"`,
    };
  }
  const sTop = hasStart ? bevel : 0;
  const eTop = hasEnd ? bevel : 0;
  const x0 = x;
  const x1 = x + Math.max(2, w);
  const pts = [
    `${_clFmt(x0 + sTop)},${_clFmt(y)}`,
    `${_clFmt(x1 - eTop)},${_clFmt(y)}`,
    `${_clFmt(x1)},${_clFmt(y + h)}`,
    `${_clFmt(x0)},${_clFmt(y + h)}`,
  ].join(' ');
  return { tag: 'polygon', geom: `points="${pts}"` };
}

export function renderCutListSVG(input, opts = {}) {
  const data = _clNormalize(input);
  if (!data) return '';
  const width = Math.max(460, Math.round(Number(opts.width ?? 1040) || 1040));
  const title = String(opts.title ?? data.title ?? '1D Stock Cut-List Diagram');
  const showInches = opts.showInches !== false;
  const groupBySection = opts.groupBySection !== false;

  const padX = 20;
  const headerH = 58;
  const rulerH = 26;
  const barH = 38;
  const rowGap = 16;
  const rowLabelH = 18;
  const secHdrH = 28;
  const footerH = 40;
  const innerX = padX + 10;
  const barW = Math.max(200, width - padX * 2 - 20);
  const maxStockLen = Math.max(...data.sticks.map((s) => s.stockLen), 1);

  const groups = [];
  const hasMultipleSections = new Set(data.sticks.map((s) => s.section || 'default')).size > 1;
  if (groupBySection && hasMultipleSections) {
    const bySec = new Map();
    for (const st of data.sticks) {
      const k = st.section || 'default';
      if (!bySec.has(k)) bySec.set(k, []);
      bySec.get(k).push(st);
    }
    for (const [sec, items] of bySec.entries()) groups.push({ section: sec, sticks: items });
  } else {
    groups.push({ section: data.sticks[0]?.section || '', sticks: data.sticks });
  }

  let bodyH = rulerH;
  for (const g of groups) {
    if (groupBySection && hasMultipleSections) bodyH += secHdrH;
    bodyH += g.sticks.length * (rowLabelH + barH + rowGap);
  }
  const height = headerH + 14 + bodyH + 8 + footerH;

  // Deterministic color map per normalized cut label so repeated cuts match visually.
  const labelColorMap = new Map();
  let nextCol = 0;
  const colorFor = (lbl) => {
    const key = String(lbl).replace(/#\d+|\bR\d+\b|\b[LRFB]\b/gi, '').trim().toLowerCase() || String(lbl).toLowerCase();
    if (!labelColorMap.has(key)) {
      labelColorMap.set(key, nextCol % _clFills.length);
      nextCol++;
    }
    return labelColorMap.get(key);
  };

  const parts = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`  <defs>`);
  parts.push(`    <pattern id="_cl_waste" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`);
  parts.push(`      <rect width="8" height="8" fill="#111827"/>`);
  parts.push(`      <line x1="0" y1="0" x2="0" y2="8" stroke="#334155" stroke-width="2"/>`);
  parts.push(`    </pattern>`);
  parts.push(`  </defs>`);
  parts.push(`  <rect width="${width}" height="${height}" fill="#0b0e14"/>`);
  parts.push(`  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="#253145"/>`);
  parts.push(`  <rect x="0" y="0" width="${width}" height="3" fill="#38bdf8"/>`);

  // Header
  const ripNotes = [];
  const slatRipMm = Number(input?.metrics?.slatRipHeightMm);
  if (Number.isFinite(slatRipMm) && slatRipMm > 0) {
    ripNotes.push(`rip slats to ${_clFmt(slatRipMm, 1)} mm${showInches ? ` (${(slatRipMm / 25.4).toFixed(1)}")` : ''}`);
  }
  const drainRipMm = Number(input?.metrics?.drainRipWidthMm);
  if (Number.isFinite(drainRipMm) && drainRipMm > 0) {
    ripNotes.push(`rip drains to ${_clFmt(drainRipMm, 1)} mm${showInches ? ` (${(drainRipMm / 25.4).toFixed(1)}")` : ''}`);
  }
  const ripSuffix = ripNotes.length > 0 ? ` · ${ripNotes.join(' · ')}` : '';
  const kerfTxt = _clFmt(data.kerf, 3);
  const subTxt = `${data.sticksUsed} stick${data.sticksUsed === 1 ? '' : 's'} · ${data.wastePct.toFixed(1)}% waste · ${kerfTxt} mm kerf · max stock ${_clFmtLen(maxStockLen, showInches)}${ripSuffix}`;
  parts.push(`  <text x="${padX}" y="27" fill="#f1f5f9" font-family="ui-sans-serif,system-ui,sans-serif" font-size="16" font-weight="700">${_clEscXml(_clTruncate(title, Math.floor((width - 260) / 8)))}</text>`);
  parts.push(`  <text x="${padX}" y="45" fill="#94a3b8" font-family="ui-monospace,monospace" font-size="11">${_clEscXml(subTxt)}</text>`);
  parts.push(`  <text x="${width - padX}" y="27" fill="#38bdf8" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">1D CUT DIAGRAM</text>`);
  parts.push(`  <line x1="${padX}" y1="${headerH}" x2="${width - padX}" y2="${headerH}" stroke="#1e293b"/>`);

  // Top proportional ruler
  let curY = headerH + 14;
  const ticks = Math.max(4, Math.min(8, Math.floor(barW / 110)));
  parts.push(`  <line x1="${innerX}" y1="${curY + 14}" x2="${innerX + barW}" y2="${curY + 14}" stroke="#334155" stroke-width="1"/>`);
  for (let i = 0; i <= ticks; i++) {
    const frac = i / ticks;
    const tx = innerX + barW * frac;
    const mm = maxStockLen * frac;
    const lbl = showInches && i > 0 ? `${Math.round(mm)}mm / ${(mm / 25.4).toFixed(0)}"` : `${Math.round(mm)}mm`;
    const anchor = i === 0 ? 'start' : (i === ticks ? 'end' : 'middle');
    parts.push(`  <line x1="${_clFmt(tx)}" y1="${curY + 9}" x2="${_clFmt(tx)}" y2="${curY + 15}" stroke="#475569" stroke-width="1"/>`);
    parts.push(`  <text x="${_clFmt(tx)}" y="${curY + 6}" fill="#64748b" font-family="ui-monospace,monospace" font-size="9.5" text-anchor="${anchor}">${_clEscXml(lbl)}</text>`);
  }
  curY += rulerH;

  const hasAnyMiter = data.sticks.some((st) => st.cuts.some((c) => Math.abs(c.miterStart) > 0.1 || Math.abs(c.miterEnd) > 0.1));

  // Stick rows grouped by section
  for (const g of groups) {
    if (groupBySection && hasMultipleSections) {
      const secWasteStock = g.sticks.reduce((a, s) => a + s.stockLen, 0);
      const secCut = g.sticks.reduce((a, s) => a + s.cuts.reduce((b, c) => b + c.length, 0), 0);
      const secWastePct = secWasteStock > 0 ? Math.max(0, ((secWasteStock - secCut) / secWasteStock) * 100) : 0;
      parts.push(`  <rect x="${padX}" y="${curY + 2}" width="${width - padX * 2}" height="21" rx="3" fill="#101723" stroke="#1e293b"/>`);
      parts.push(`  <text x="${padX + 8}" y="${curY + 16}" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="11" font-weight="700">${_clEscXml(g.section.toUpperCase())}</text>`);
      parts.push(`  <text x="${width - padX - 8}" y="${curY + 16}" fill="#94a3b8" font-family="ui-monospace,monospace" font-size="10" text-anchor="end">${g.sticks.length} stick${g.sticks.length === 1 ? '' : 's'} · ${secWastePct.toFixed(1)}% waste</text>`);
      curY += secHdrH;
    }

    for (const st of g.sticks) {
      const pxPerMm = barW / maxStockLen;
      const stickPx = Math.max(12, st.stockLen * pxPerMm);
      const secBadge = (!hasMultipleSections && st.section) ? ` [${st.section}]` : '';
      const hdrLeft = `Stick #${st.stick}${secBadge} — ${_clFmtLen(st.stockLen, showInches)}`;
      const remTxt = `offcut ${_clFmtLen(st.rem, showInches)}`;
      const remCol = st.rem > st.stockLen * 0.25 ? '#4ade80' : '#fbbf24';

      parts.push(`  <text x="${innerX}" y="${curY + 13}" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="10.5" font-weight="700">${_clEscXml(hdrLeft)}</text>`);
      parts.push(`  <text x="${_clFmt(innerX + stickPx)}" y="${curY + 13}" fill="${remCol}" font-family="ui-monospace,monospace" font-size="10" text-anchor="end">${_clEscXml(remTxt)}</text>`);

      const by = curY + rowLabelH;
      parts.push(`  <rect x="${innerX}" y="${by}" width="${_clFmt(stickPx)}" height="${barH}" rx="3" fill="#0f1520" stroke="#334155" stroke-width="1"/>`);

      let cursorMm = 0;
      for (let ci = 0; ci < st.cuts.length; ci++) {
        const c = st.cuts[ci];
        if (ci > 0 && data.kerf > 0) {
          const kx = innerX + cursorMm * pxPerMm;
          const kw = Math.max(1.4, data.kerf * pxPerMm);
          parts.push(`  <rect x="${_clFmt(kx)}" y="${by + 1}" width="${_clFmt(kw)}" height="${barH - 2}" fill="#f59e0b" opacity="0.88"><title>Kerf: ${kerfTxt} mm</title></rect>`);
          cursorMm += data.kerf;
        }
        const cx = innerX + cursorMm * pxPerMm;
        const cw = Math.max(1, c.length * pxPerMm);
        const colIdx = colorFor(c.label);
        const fill = _clFills[colIdx];
        const stroke = _clStrokes[colIdx];
        const hasMiter = Math.abs(c.miterStart) > 0.1 || Math.abs(c.miterEnd) > 0.1;
        const miterTag = hasMiter ? ` ∠${_clFmt(c.miterStart, 0)}°/${_clFmt(c.miterEnd, 0)}°` : '';
        const shape = _clCutShape(cx, by + 2, cw, barH - 4, c.miterStart, c.miterEnd);

        parts.push(`  <g>`);
        parts.push(`    <title>${_clEscXml(`${c.label}: ${_clFmtLen(c.length, showInches)}${miterTag}`)}</title>`);
        parts.push(`    <${shape.tag} ${shape.geom} fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`);

        if (cw >= 52) {
          const maxChars = Math.max(4, Math.floor((cw - 8) / 5.4));
          const midX = cx + cw * 0.5;
          parts.push(`    <text x="${_clFmt(midX)}" y="${by + 16}" fill="#f8fafc" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10" font-weight="600" text-anchor="middle">${_clEscXml(_clTruncate(c.label, maxChars))}</text>`);
          const baseLen = (showInches && cw >= 96)
            ? `${Math.round(c.length)}mm (${(c.length / 25.4).toFixed(1)}")`
            : `${Math.round(c.length)}mm`;
          const lenLine = `${baseLen}${hasMiter ? ` ∠${_clFmt(c.miterStart, 0)}/${_clFmt(c.miterEnd, 0)}` : ''}`;
          parts.push(`    <text x="${_clFmt(midX)}" y="${by + 29}" fill="#bae6fd" font-family="ui-monospace,monospace" font-size="9" text-anchor="middle">${_clEscXml(_clTruncate(lenLine, maxChars + 4))}</text>`);
        } else if (cw >= 26) {
          const midX = cx + cw * 0.5;
          parts.push(`    <text x="${_clFmt(midX)}" y="${by + 22}" fill="#e2e8f0" font-family="ui-monospace,monospace" font-size="8.5" text-anchor="middle">${Math.round(c.length)}</text>`);
        }
        parts.push(`  </g>`);
        cursorMm += c.length;
      }

      // Hatched offcut remainder block
      const remMm = Math.max(0, st.stockLen - cursorMm);
      if (remMm > 0.5) {
        const rx = innerX + cursorMm * pxPerMm;
        const rw = Math.max(1, remMm * pxPerMm);
        parts.push(`  <g>`);
        parts.push(`    <title>Offcut / waste: ${_clFmtLen(remMm, showInches)}</title>`);
        parts.push(`    <rect x="${_clFmt(rx)}" y="${by + 2}" width="${_clFmt(rw)}" height="${barH - 4}" rx="1" fill="url(#_cl_waste)" stroke="#475569" stroke-width="0.9" stroke-dasharray="3,2"/>`);
        if (rw >= 46) {
          parts.push(`    <text x="${_clFmt(rx + rw * 0.5)}" y="${by + 22}" fill="#94a3b8" font-family="ui-monospace,monospace" font-size="9" text-anchor="middle">${Math.round(remMm)}mm</text>`);
        }
        parts.push(`  </g>`);
      }

      curY += rowLabelH + barH + rowGap;
    }
  }

  // Footer legend
  const fy = height - footerH;
  parts.push(`  <rect x="${padX}" y="${fy}" width="${width - padX * 2}" height="${footerH - 10}" rx="4" fill="#101723" stroke="#1e293b"/>`);
  const ly = fy + 10;
  const items = [];
  let legX = padX + 12;
  items.push({ x: legX, label: 'CUT PIECE', swatch: `<rect x="${legX}" y="${ly}" width="16" height="10" rx="2" fill="#17304d" stroke="#38bdf8"/>`, textOff: 22 });
  legX += 96;
  if (hasAnyMiter) {
    items.push({ x: legX, label: 'MITER CUT', swatch: `<polygon points="${legX + 4},${ly} ${legX + 16},${ly} ${legX + 20},${ly + 10} ${legX},${ly + 10}" fill="#153e47" stroke="#22d3ee"/>`, textOff: 22 });
    legX += 98;
  }
  items.push({ x: legX, label: `KERF (${kerfTxt} MM)`, swatch: `<rect x="${legX}" y="${ly}" width="6" height="10" fill="#f59e0b"/>`, textOff: 12 });
  legX += 110 + kerfTxt.length * 6;
  items.push({ x: legX, label: 'OFFCUT / WASTE', swatch: `<rect x="${legX}" y="${ly}" width="16" height="10" rx="1" fill="url(#_cl_waste)" stroke="#475569" stroke-dasharray="2,2"/>`, textOff: 22 });
  for (const it of items) {
    parts.push(`  ${it.swatch}`);
    parts.push(`  <text x="${it.x + it.textOff}" y="${ly + 8.5}" fill="#94a3b8" font-family="ui-monospace,monospace" font-size="9.5" font-weight="700">${_clEscXml(it.label)}</text>`);
  }
  parts.push(`  <text x="${width - padX - 10}" y="${ly + 8.5}" fill="#64748b" font-family="ui-monospace,monospace" font-size="9.5" text-anchor="end">BLOOD-FORGE CUT-LIST</text>`);
  parts.push(`</svg>`);
  return parts.join('\n');
}

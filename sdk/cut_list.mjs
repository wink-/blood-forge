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

const _clLightFills = [
  '#e0f2fe', '#cffafe', '#dcfce7', '#ede9fe',
  '#ffedd5', '#dbeafe', '#ccfbf1', '#fce7f3',
];

const _clLightStrokes = [
  '#0369a1', '#0e7490', '#15803d', '#6d28d9',
  '#c2410c', '#1d4ed8', '#0f766e', '#be185d',
];

function _clPalette(theme) {
  if (theme === 'light') {
    return {
      bg: '#ffffff',
      outerBorder: '#cbd5e1',
      accent: '#0284c7',
      title: '#0f172a',
      sub: '#475569',
      badge: '#0369a1',
      divider: '#e2e8f0',
      rulerLine: '#94a3b8',
      rulerTick: '#64748b',
      rulerText: '#475569',
      secBg: '#f1f5f9',
      secBorder: '#cbd5e1',
      secText: '#0369a1',
      secSub: '#475569',
      rowLabel: '#0f172a',
      remGood: '#15803d',
      remLow: '#b45309',
      barBg: '#f8fafc',
      barBorder: '#94a3b8',
      wasteBg: '#f8fafc',
      wasteLine: '#cbd5e1',
      wasteBorder: '#94a3b8',
      wasteText: '#475569',
      kerfFill: '#ea580c',
      kerfOpacity: '1',
      cutText: '#0f172a',
      cutSub: '#334155',
      cutShort: '#0f172a',
      footnoteText: '#475569',
      footerBg: '#f8fafc',
      footerBorder: '#cbd5e1',
      footerText: '#334155',
      brand: '#64748b',
      fills: _clLightFills,
      strokes: _clLightStrokes,
      legendCutFill: '#e0f2fe',
      legendCutStroke: '#0369a1',
      legendMiterFill: '#cffafe',
      legendMiterStroke: '#0e7490',
    };
  }
  return {
    bg: '#0b0e14',
    outerBorder: '#253145',
    accent: '#38bdf8',
    title: '#f1f5f9',
    sub: '#94a3b8',
    badge: '#38bdf8',
    divider: '#1e293b',
    rulerLine: '#334155',
    rulerTick: '#475569',
    rulerText: '#64748b',
    secBg: '#101723',
    secBorder: '#1e293b',
    secText: '#7dd3fc',
    secSub: '#94a3b8',
    rowLabel: '#cbd5e1',
    remGood: '#4ade80',
    remLow: '#fbbf24',
    barBg: '#0f1520',
    barBorder: '#334155',
    wasteBg: '#111827',
    wasteLine: '#334155',
    wasteBorder: '#475569',
    wasteText: '#94a3b8',
    kerfFill: '#f59e0b',
    kerfOpacity: '0.96',
    cutText: '#f8fafc',
    cutSub: '#bae6fd',
    cutShort: '#e2e8f0',
    footnoteText: '#94a3b8',
    footerBg: '#101723',
    footerBorder: '#1e293b',
    footerText: '#94a3b8',
    brand: '#64748b',
    fills: _clFills,
    strokes: _clStrokes,
    legendCutFill: '#17304d',
    legendCutStroke: '#38bdf8',
    legendMiterFill: '#153e47',
    legendMiterStroke: '#22d3ee',
  };
}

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
  const sTop = miterStart > 0.1 ? bevel : 0;
  const sBot = miterStart < -0.1 ? bevel : 0;
  const eTop = miterEnd > 0.1 ? bevel : 0;
  const eBot = miterEnd < -0.1 ? bevel : 0;
  const x0 = x;
  const x1 = x + Math.max(2, w);
  const pts = [
    `${_clFmt(x0 + sTop)},${_clFmt(y)}`,
    `${_clFmt(x1 - eTop)},${_clFmt(y)}`,
    `${_clFmt(x1 - eBot)},${_clFmt(y + h)}`,
    `${_clFmt(x0 + sBot)},${_clFmt(y + h)}`,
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
  const theme = opts.theme === 'light' ? 'light' : 'dark';
  const pal = _clPalette(theme);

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

  // Deterministic color map per normalized cut label so repeated cuts match visually.
  const labelColorMap = new Map();
  let nextCol = 0;
  const colorFor = (lbl) => {
    const key = String(lbl).replace(/#\d+|\bR\d+\b|\b[LRFB]\b/gi, '').trim().toLowerCase() || String(lbl).toLowerCase();
    if (!labelColorMap.has(key)) {
      labelColorMap.set(key, nextCol % pal.fills.length);
      nextCol++;
    }
    return labelColorMap.get(key);
  };

  const kerfTxt = _clFmt(data.kerf, 3);
  const hasAnyMiter = data.sticks.some((st) => st.cuts.some((c) => Math.abs(c.miterStart) > 0.1 || Math.abs(c.miterEnd) > 0.1));

  // Pre-build body elements so narrow-block footnote height is known before finalizing viewBox.
  const bodyParts = [];
  const narrowMap = new Map();
  const narrowEntries = [];
  const registerNarrow = (c, miterTag) => {
    const key = `${c.label}|${Math.round(c.length)}|${miterTag}`;
    if (!narrowMap.has(key)) {
      const entry = { idx: narrowEntries.length + 1, label: c.label, length: c.length, miterTag };
      narrowMap.set(key, entry);
      narrowEntries.push(entry);
    }
    return narrowMap.get(key).idx;
  };

  let curY = headerH + 14;
  const ticks = Math.max(4, Math.min(8, Math.floor(barW / 110)));
  const rulerEndX = innerX + barW;
  bodyParts.push(`  <line x1="${innerX}" y1="${curY + 14}" x2="${rulerEndX}" y2="${curY + 14}" stroke="${pal.rulerLine}" stroke-width="1"/>`);
  for (let i = 0; i <= ticks; i++) {
    const frac = i / ticks;
    const tx = innerX + barW * frac;
    if (i > 0 && i < ticks && (rulerEndX - tx) < 72) continue;
    const mm = maxStockLen * frac;
    const lbl = showInches && i > 0 ? `${Math.round(mm)}mm / ${(mm / 25.4).toFixed(0)}"` : `${Math.round(mm)}mm`;
    const anchor = i === 0 ? 'start' : (i === ticks ? 'end' : 'middle');
    bodyParts.push(`  <line x1="${_clFmt(tx)}" y1="${curY + 9}" x2="${_clFmt(tx)}" y2="${curY + 15}" stroke="${pal.rulerTick}" stroke-width="1"/>`);
    bodyParts.push(`  <text x="${_clFmt(tx)}" y="${curY + 6}" fill="${pal.rulerText}" font-family="ui-monospace,monospace" font-size="9.5" text-anchor="${anchor}">${_clEscXml(lbl)}</text>`);
  }
  curY += rulerH;

  // Stick rows grouped by section
  const strokePad = 0.65;
  for (const g of groups) {
    if (groupBySection && hasMultipleSections) {
      const secWasteStock = g.sticks.reduce((a, s) => a + s.stockLen, 0);
      const secCut = g.sticks.reduce((a, s) => a + s.cuts.reduce((b, c) => b + c.length, 0), 0);
      const secWastePct = secWasteStock > 0 ? Math.max(0, ((secWasteStock - secCut) / secWasteStock) * 100) : 0;
      bodyParts.push(`  <rect x="${padX}" y="${curY + 2}" width="${width - padX * 2}" height="21" rx="3" fill="${pal.secBg}" stroke="${pal.secBorder}"/>`);
      bodyParts.push(`  <text x="${padX + 8}" y="${curY + 16}" fill="${pal.secText}" font-family="ui-monospace,monospace" font-size="11" font-weight="700">${_clEscXml(g.section.toUpperCase())}</text>`);
      bodyParts.push(`  <text x="${width - padX - 8}" y="${curY + 16}" fill="${pal.secSub}" font-family="ui-monospace,monospace" font-size="10" text-anchor="end">${g.sticks.length} stick${g.sticks.length === 1 ? '' : 's'} · ${secWastePct.toFixed(1)}% waste</text>`);
      curY += secHdrH;
    }

    for (const st of g.sticks) {
      const pxPerMm = barW / maxStockLen;
      const stickPx = Math.max(12, st.stockLen * pxPerMm);
      const secBadge = (!hasMultipleSections && st.section) ? ` [${st.section}]` : '';
      const hdrLeft = `Stick #${st.stick}${secBadge} — ${_clFmtLen(st.stockLen, showInches)}`;
      const remTxt = `offcut ${_clFmtLen(st.rem, showInches)}`;
      const remCol = st.rem > st.stockLen * 0.25 ? pal.remGood : pal.remLow;

      bodyParts.push(`  <text x="${innerX}" y="${curY + 13}" fill="${pal.rowLabel}" font-family="ui-monospace,monospace" font-size="10.5" font-weight="700">${_clEscXml(hdrLeft)}</text>`);
      bodyParts.push(`  <text x="${_clFmt(innerX + stickPx)}" y="${curY + 13}" fill="${remCol}" font-family="ui-monospace,monospace" font-size="10" text-anchor="end">${_clEscXml(remTxt)}</text>`);

      const by = curY + rowLabelH;
      bodyParts.push(`  <rect x="${innerX}" y="${by}" width="${_clFmt(stickPx)}" height="${barH}" rx="3" fill="${pal.barBg}" stroke="${pal.barBorder}" stroke-width="1"/>`);

      // Compute raw mm/px spans and visible kerf rects first so adjacent cut boxes inset cleanly.
      const cutMetas = [];
      const kerfMetas = [];
      let cursorMm = 0;
      for (let ci = 0; ci < st.cuts.length; ci++) {
        const c = st.cuts[ci];
        if (ci > 0 && data.kerf > 0) {
          const midK = innerX + (cursorMm + data.kerf * 0.5) * pxPerMm;
          const kw = Math.max(2.2, data.kerf * pxPerMm);
          kerfMetas.push({ ci, kx: midK - kw * 0.5, kx1: midK + kw * 0.5, kw });
          cursorMm += data.kerf;
        } else {
          kerfMetas.push(null);
        }
        const rawX0 = innerX + cursorMm * pxPerMm;
        const rawW = Math.max(1, c.length * pxPerMm);
        cutMetas.push({ c, rawX0, rawX1: rawX0 + rawW, rawW });
        cursorMm += c.length;
      }

      for (let ci = 0; ci < cutMetas.length; ci++) {
        const { c, rawX0, rawX1, rawW } = cutMetas[ci];
        const prevKerf = kerfMetas[ci];
        const nextKerf = ci + 1 < kerfMetas.length ? kerfMetas[ci + 1] : null;
        let li = prevKerf ? Math.max(0, (prevKerf.kx1 + strokePad) - rawX0) : 0;
        let ri = nextKerf ? Math.max(0, rawX1 - (nextKerf.kx - strokePad)) : 0;
        const maxTotalInset = Math.max(0, rawW - 1.5);
        if (li + ri > maxTotalInset && (li + ri) > 0) {
          const scaleIn = maxTotalInset / (li + ri);
          li *= scaleIn;
          ri *= scaleIn;
        }
        const vx = rawX0 + li;
        const vw = Math.max(1, rawW - li - ri);
        const cw = rawW;

        const colIdx = colorFor(c.label);
        const fill = pal.fills[colIdx];
        const stroke = pal.strokes[colIdx];
        const hasMiter = Math.abs(c.miterStart) > 0.1 || Math.abs(c.miterEnd) > 0.1;
        const miterTag = hasMiter ? ` ∠${_clFmt(c.miterStart, 0)}°/${_clFmt(c.miterEnd, 0)}°` : '';
        const bevel = hasMiter ? Math.min((barH - 4) * 0.42, vw * 0.24, 14) : 0;
        const usableW = Math.max(
          12,
          vw - 8
          - (Math.abs(c.miterStart) > 0.1 ? bevel * 0.75 : 0)
          - (Math.abs(c.miterEnd) > 0.1 ? bevel * 0.75 : 0),
        );
        const shape = _clCutShape(vx, by + 2, vw, barH - 4, c.miterStart, c.miterEnd);

        bodyParts.push(`  <g>`);
        bodyParts.push(`    <title>${_clEscXml(`${c.label}: ${_clFmtLen(c.length, showInches)}${miterTag}`)}</title>`);
        bodyParts.push(`    <${shape.tag} ${shape.geom} fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`);

        if (cw >= 52) {
          const maxChars = Math.max(4, Math.floor(usableW / 5.4));
          const midX = vx + vw * 0.5;
          bodyParts.push(`    <text x="${_clFmt(midX)}" y="${by + 16}" fill="${pal.cutText}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10" font-weight="600" text-anchor="middle">${_clEscXml(_clTruncate(c.label, maxChars))}</text>`);
          if (hasMiter) {
            const miterStr = ` ∠${_clFmt(c.miterStart, 0)}/${_clFmt(c.miterEnd, 0)}`;
            const fullLen = showInches ? `${Math.round(c.length)}mm (${(c.length / 25.4).toFixed(1)}")${miterStr}` : `${Math.round(c.length)}mm${miterStr}`;
            const mmMiter = `${Math.round(c.length)}mm${miterStr}`;
            let lenLine = '';
            let lenFs = 9;
            if (showInches && fullLen.length * 5.4 <= usableW) {
              lenLine = fullLen;
              lenFs = 9;
            } else if (showInches && fullLen.length * 4.8 <= usableW) {
              lenLine = fullLen;
              lenFs = 8;
            } else if (mmMiter.length * 5.4 <= usableW) {
              lenLine = mmMiter;
              lenFs = 9;
            } else if (mmMiter.length * 4.55 <= usableW) {
              lenLine = mmMiter;
              lenFs = 7.6;
            } else {
              registerNarrow(c, miterTag);
              lenLine = `${Math.round(c.length)}mm`;
              lenFs = 8.5;
            }
            bodyParts.push(`    <text x="${_clFmt(midX)}" y="${by + 29}" fill="${pal.cutSub}" font-family="ui-monospace,monospace" font-size="${lenFs}" text-anchor="middle">${_clEscXml(lenLine)}</text>`);
          } else {
            const baseLen = (showInches && cw >= 72)
              ? `${Math.round(c.length)}mm (${(c.length / 25.4).toFixed(1)}")`
              : `${Math.round(c.length)}mm`;
            const lenFs = (showInches && cw >= 72 && usableW < 84) ? 8 : 9;
            const lenMaxChars = lenFs === 8 ? Math.max(baseLen.length, Math.floor(usableW / 4.8)) : (maxChars + 4);
            bodyParts.push(`    <text x="${_clFmt(midX)}" y="${by + 29}" fill="${pal.cutSub}" font-family="ui-monospace,monospace" font-size="${lenFs}" text-anchor="middle">${_clEscXml(_clTruncate(baseLen, lenMaxChars))}</text>`);
          }
        } else {
          const refIdx = registerNarrow(c, miterTag);
          if (cw >= 36) {
            const midX = vx + vw * 0.5;
            const compactLbl = `#${refIdx} ${Math.round(c.length)}`;
            const fs = vw < 34 ? '7.5' : '8.2';
            bodyParts.push(`    <text x="${_clFmt(midX)}" y="${by + 22}" fill="${pal.cutShort}" font-family="ui-monospace,monospace" font-size="${fs}" text-anchor="middle">${_clEscXml(compactLbl)}</text>`);
          } else if (cw >= 24) {
            const midX = vx + vw * 0.5;
            bodyParts.push(`    <text x="${_clFmt(midX)}" y="${by + 22}" fill="${pal.cutShort}" font-family="ui-monospace,monospace" font-size="8" text-anchor="middle">${Math.round(c.length)}</text>`);
          }
        }
        bodyParts.push(`  </g>`);
      }

      // Draw orange kerf bars after cuts so borders never obscure kerf width.
      for (const km of kerfMetas) {
        if (!km) continue;
        bodyParts.push(`  <rect x="${_clFmt(km.kx)}" y="${by + 1}" width="${_clFmt(km.kw)}" height="${barH - 2}" fill="${pal.kerfFill}" opacity="${pal.kerfOpacity}"><title>${_clEscXml(`Kerf: ${kerfTxt} mm`)}</title></rect>`);
      }

      // Hatched offcut remainder block
      const remMm = Math.max(0, st.stockLen - cursorMm);
      if (remMm > 0.5) {
        const rx = innerX + cursorMm * pxPerMm;
        const rw = Math.max(1, remMm * pxPerMm);
        bodyParts.push(`  <g>`);
        bodyParts.push(`    <title>${_clEscXml(`Offcut / waste: ${_clFmtLen(remMm, showInches)}`)}</title>`);
        bodyParts.push(`    <rect x="${_clFmt(rx)}" y="${by + 2}" width="${_clFmt(rw)}" height="${barH - 4}" rx="1" fill="url(#_cl_waste)" stroke="${pal.wasteBorder}" stroke-width="0.9" stroke-dasharray="3,2"/>`);
        if (rw >= 46) {
          bodyParts.push(`    <text x="${_clFmt(rx + rw * 0.5)}" y="${by + 22}" fill="${pal.wasteText}" font-family="ui-monospace,monospace" font-size="9" text-anchor="middle">${Math.round(remMm)}mm</text>`);
        }
        bodyParts.push(`  </g>`);
      }

      curY += rowLabelH + barH + rowGap;
    }
  }

  // Optional compact footnote legend when narrow blocks omitted their full part names.
  const footnoteLines = [];
  if (narrowEntries.length > 0) {
    const maxCharsPerLine = Math.max(40, Math.floor((width - padX * 2 - 12) / 5.7));
    const tokens = narrowEntries.map((e) => `#${e.idx} ${e.label} (${_clFmtLen(e.length, showInches)}${e.miterTag})`);
    let line = 'Short cuts: ';
    for (let i = 0; i < tokens.length; i++) {
      const sep = i === 0 || line === '            ' ? '' : ' · ';
      const candidate = line + sep + tokens[i];
      if (candidate.length > maxCharsPerLine && line.trim().length > 0 && line !== 'Short cuts: ') {
        footnoteLines.push(line);
        line = '            ' + tokens[i];
      } else {
        line = candidate;
      }
    }
    if (line.trim().length > 0) footnoteLines.push(line);
  }
  const footnoteH = footnoteLines.length > 0 ? footnoteLines.length * 14 + 10 : 0;
  const height = headerH + 14 + bodyH + footnoteH + 8 + footerH;

  const parts = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`  <defs>`);
  parts.push(`    <pattern id="_cl_waste" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`);
  parts.push(`      <rect width="8" height="8" fill="${pal.wasteBg}"/>`);
  parts.push(`      <line x1="0" y1="0" x2="0" y2="8" stroke="${pal.wasteLine}" stroke-width="2"/>`);
  parts.push(`    </pattern>`);
  parts.push(`  </defs>`);
  parts.push(`  <rect width="${width}" height="${height}" fill="${pal.bg}"/>`);
  parts.push(`  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="${pal.outerBorder}"/>`);
  parts.push(`  <rect x="0" y="0" width="${width}" height="3" fill="${pal.accent}"/>`);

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
  const subTxt = `${data.sticksUsed} stick${data.sticksUsed === 1 ? '' : 's'} · ${data.wastePct.toFixed(1)}% waste · ${kerfTxt} mm kerf · max stock ${_clFmtLen(maxStockLen, showInches)}${ripSuffix}`;
  parts.push(`  <text x="${padX}" y="27" fill="${pal.title}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="16" font-weight="700">${_clEscXml(_clTruncate(title, Math.floor((width - 260) / 8)))}</text>`);
  parts.push(`  <text x="${padX}" y="45" fill="${pal.sub}" font-family="ui-monospace,monospace" font-size="11">${_clEscXml(subTxt)}</text>`);
  parts.push(`  <text x="${width - padX}" y="27" fill="${pal.badge}" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">1D CUT DIAGRAM</text>`);
  parts.push(`  <line x1="${padX}" y1="${headerH}" x2="${width - padX}" y2="${headerH}" stroke="${pal.divider}"/>`);

  parts.push(...bodyParts);

  // Footnote lines
  if (footnoteLines.length > 0) {
    let fny = curY + 8;
    for (const fl of footnoteLines) {
      parts.push(`  <text x="${innerX}" y="${fny}" fill="${pal.footnoteText}" font-family="ui-monospace,monospace" font-size="9.5">${_clEscXml(fl)}</text>`);
      fny += 14;
    }
  }

  // Footer legend
  const fy = height - footerH;
  parts.push(`  <rect x="${padX}" y="${fy}" width="${width - padX * 2}" height="${footerH - 10}" rx="4" fill="${pal.footerBg}" stroke="${pal.footerBorder}"/>`);
  const ly = fy + 10;
  const items = [];
  let legX = padX + 12;
  items.push({ x: legX, label: 'CUT PIECE', swatch: `<rect x="${legX}" y="${ly}" width="16" height="10" rx="2" fill="${pal.legendCutFill}" stroke="${pal.legendCutStroke}"/>`, textOff: 22 });
  legX += 96;
  if (hasAnyMiter) {
    items.push({ x: legX, label: 'MITER CUT', swatch: `<polygon points="${legX + 4},${ly} ${legX + 16},${ly} ${legX + 20},${ly + 10} ${legX},${ly + 10}" fill="${pal.legendMiterFill}" stroke="${pal.legendMiterStroke}"/>`, textOff: 26 });
    legX += 104;
  }
  items.push({ x: legX, label: `KERF (${kerfTxt} MM)`, swatch: `<rect x="${legX}" y="${ly}" width="6" height="10" fill="${pal.kerfFill}"/>`, textOff: 12 });
  legX += 110 + kerfTxt.length * 6;
  items.push({ x: legX, label: 'OFFCUT / WASTE', swatch: `<rect x="${legX}" y="${ly}" width="16" height="10" rx="1" fill="url(#_cl_waste)" stroke="${pal.wasteBorder}" stroke-dasharray="2,2"/>`, textOff: 22 });
  for (const it of items) {
    parts.push(`  ${it.swatch}`);
    parts.push(`  <text x="${it.x + it.textOff}" y="${ly + 8.5}" fill="${pal.footerText}" font-family="ui-monospace,monospace" font-size="9.5" font-weight="700">${_clEscXml(it.label)}</text>`);
  }
  parts.push(`  <text x="${width - padX - 10}" y="${ly + 8.5}" fill="${pal.brand}" font-family="ui-monospace,monospace" font-size="9.5" text-anchor="end">BLOOD-FORGE CUT-LIST</text>`);
  parts.push(`</svg>`);
  return parts.join('\n');
}

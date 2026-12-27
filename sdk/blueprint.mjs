// Thin JS orchestration over zero-import Blood `blood_render.wasm` for 4-view dimensioned SVG & PNG blueprints.
// All 2x SSAA Z-buffer rasterization, CAD crease/silhouette outlines, bitmap text, HUD drawing,
// adaptive PNG filtering, CRC-32, Adler-32, and RFC 1951 DEFLATE run inside Blood WASM.
// All private helpers use the `_BP_`/`_bp` prefix for pack_studio.mjs concatenation safety.
import { getDefaultRenderApi } from './render.mjs';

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

function _bpExtractParts(input) {
  if (!input) return [];
  const raw = input.parts || input.exportParts || (Array.isArray(input) ? input : [input]);
  return raw.map((p) => (p && p.solid ? p.solid : p)).filter((s) => s && s.verts && s.tris);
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

function _bpProjMatrices() {
  const cy = Math.cos(0.68), sy = Math.sin(0.68);
  const cp = Math.cos(0.46), sp = Math.sin(0.46);
  return {
    top: { mat: [1, 0, 0, 0, 0, -1, 0, 1, 0], dir: [0, 1, 0] },
    front: { mat: [1, 0, 0, 0, 1, 0, 0, 0, 1], dir: [0, 0, 1] },
    right: { mat: [0, 0, -1, 0, 1, 0, 1, 0, 0], dir: [1, 0, 0] },
    iso: {
      mat: [
        cy, 0, -sy,
        -sy * sp, cp, -cy * sp,
        sy * cp, sp, cy * cp,
      ],
      dir: [sy * cp, sp, cy * cp],
    },
  };
}

function _bpBuildFeaMap(input, parts, opts) {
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
  return { feaByName, colorByFea };
}

function _bpDimH(x0, x1, y, label) {
  const mx = (x0 + x1) * 0.5;
  return [
    `<line x1="${_bpFmt(x0)}" y1="${_bpFmt(y)}" x2="${_bpFmt(x1)}" y2="${_bpFmt(y)}" stroke="#38bdf8" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`,
    `<line x1="${_bpFmt(x0)}" y1="${_bpFmt(y - 6)}" x2="${_bpFmt(x0)}" y2="${_bpFmt(y + 6)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<line x1="${_bpFmt(x1)}" y1="${_bpFmt(y - 6)}" x2="${_bpFmt(x1)}" y2="${_bpFmt(y + 6)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<rect x="${_bpFmt(mx - 28)}" y="${_bpFmt(y - 8)}" width="56" height="14" rx="2" fill="#0b0e14"/>`,
    `<text x="${_bpFmt(mx)}" y="${_bpFmt(y + 3)}" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${_bpEscXml(label)}</text>`,
  ].join('');
}

function _bpDimV(x, y0, y1, label) {
  const my = (y0 + y1) * 0.5;
  return [
    `<line x1="${_bpFmt(x)}" y1="${_bpFmt(y0)}" x2="${_bpFmt(x)}" y2="${_bpFmt(y1)}" stroke="#38bdf8" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`,
    `<line x1="${_bpFmt(x - 6)}" y1="${_bpFmt(y0)}" x2="${_bpFmt(x + 6)}" y2="${_bpFmt(y0)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<line x1="${_bpFmt(x - 6)}" y1="${_bpFmt(y1)}" x2="${_bpFmt(x + 6)}" y2="${_bpFmt(y1)}" stroke="#38bdf8" stroke-width="0.8"/>`,
    `<g transform="translate(${_bpFmt(x)},${_bpFmt(my)}) rotate(-90)">`,
    `<rect x="-28" y="-8" width="56" height="14" rx="2" fill="#0b0e14"/>`,
    `<text x="0" y="3" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="10" text-anchor="middle">${_bpEscXml(label)}</text>`,
    `</g>`,
  ].join('');
}

export function renderBlueprintSVG(input, opts = {}, renderApi = null) {
  const r = renderApi || opts.renderApi || getDefaultRenderApi();
  const parts = _bpExtractParts(input);
  const b = _bpComputeBounds(parts);
  const W = opts.width || 1200;
  const H = opts.height || 800;
  const title = opts.title || input?.title || 'blood-forge Blueprint';
  const domain = opts.domain || input?.domain || 'generic';
  const ok = input?.ok !== false;
  const edges = opts.edges !== false;
  const totalTris = parts.reduce((acc, s) => acc + Math.floor(s.tris.length / 3), 0);

  const { feaByName, colorByFea } = _bpBuildFeaMap(input, parts, opts);
  const projs = _bpProjMatrices();

  const headerH = 38;
  const footerH = 74;
  const gw = (W - 24) / 2;
  const gh = (H - headerH - footerH - 24) / 2;
  const boxes = [
    { key: 'TOP', label: 'TOP VIEW (X × Z)', x: 8, y: headerH + 8, w: gw, h: gh, ...projs.top, fea: false },
    { key: 'ISO', label: colorByFea ? 'ISOMETRIC 3D (FEA UTILIZATION)' : 'ISOMETRIC 3D', x: 16 + gw, y: headerH + 8, w: gw, h: gh, ...projs.iso, fea: colorByFea },
    { key: 'FRONT', label: 'FRONT VIEW (X × Y)', x: 8, y: headerH + 16 + gh, w: gw, h: gh, ...projs.front, fea: false },
    { key: 'RIGHT', label: 'RIGHT VIEW (Z × Y)', x: 16 + gw, y: headerH + 16 + gh, w: gw, h: gh, ...projs.right, fea: false },
  ];

  const panels = boxes.map((box) => {
    const p = r.rasterPanelPng(parts, box, feaByName, box.fea, 42, edges);
    const b64 = _bpBytesToBase64(p.png);
    return {
      svg: `<image x="${_bpFmt(box.x + 1)}" y="${_bpFmt(box.y + 1)}" width="${p.pw}" height="${p.ph}" href="data:image/png;base64,${b64}" />`,
      rect: p.rect,
    };
  });

  const dimsTop = _bpDimH(panels[0].rect.x0, panels[0].rect.x1, Math.max(boxes[0].y + 28, panels[0].rect.y0 - 16), `${Math.round(b.sx)} mm`)
    + _bpDimV(Math.min(boxes[0].x + boxes[0].w - 16, panels[0].rect.x1 + 18), panels[0].rect.y0, panels[0].rect.y1, `${Math.round(b.sz)} mm`);
  const dimsFront = _bpDimH(panels[2].rect.x0, panels[2].rect.x1, Math.max(boxes[2].y + 28, panels[2].rect.y0 - 16), `${Math.round(b.sx)} mm`)
    + _bpDimV(Math.min(boxes[2].x + boxes[2].w - 16, panels[2].rect.x1 + 18), panels[2].rect.y0, panels[2].rect.y1, `${Math.round(b.sy)} mm`);
  const dimsRight = _bpDimH(panels[3].rect.x0, panels[3].rect.x1, Math.max(boxes[3].y + 28, panels[3].rect.y0 - 16), `${Math.round(b.sz)} mm`)
    + _bpDimV(Math.min(boxes[3].x + boxes[3].w - 16, panels[3].rect.x1 + 18), panels[3].rect.y0, panels[3].rect.y1, `${Math.round(b.sy)} mm`);

  const viewSvg = (box, content, dims = '') => `
    <g>
      <rect x="${_bpFmt(box.x)}" y="${_bpFmt(box.y)}" width="${_bpFmt(box.w)}" height="${_bpFmt(box.h)}" rx="4" fill="#0f1520" stroke="#253145" stroke-width="1"/>
      <clipPath id="clip_${box.key}"><rect x="${_bpFmt(box.x + 1)}" y="${_bpFmt(box.y + 1)}" width="${_bpFmt(box.w - 2)}" height="${_bpFmt(box.h - 2)}" rx="3"/></clipPath>
      <g clip-path="url(#clip_${box.key})">
        ${content}
        ${dims}
      </g>
      <text x="${_bpFmt(box.x + 10)}" y="${_bpFmt(box.y + 16)}" fill="#94a3b8" font-family="ui-monospace,monospace" font-size="10" font-weight="700" letter-spacing="0.06em">${_bpEscXml(box.label)}</text>
    </g>`;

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
    return `<line x1="${_bpFmt(cx - 2)}" y1="${H - footerH + 8}" x2="${_bpFmt(cx - 2)}" y2="${H - 14}" stroke="#232f42" stroke-width="${i === 0 ? 0 : 1}"/>` +
      `<text x="${_bpFmt(cx + 8)}" y="${H - footerH + 26}" fill="#7f91aa" font-family="ui-monospace,monospace" font-size="9.5" font-weight="700">${_bpEscXml(k)}</text>` +
      `<text x="${_bpFmt(cx + 8)}" y="${H - footerH + 46}" fill="#e2e8f0" font-family="ui-monospace,monospace" font-size="13" font-weight="700">${_bpEscXml(v)}</text>`;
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
  <text x="14" y="25" fill="#f1f5f9" font-family="ui-sans-serif,system-ui,sans-serif" font-size="15" font-weight="700">${_bpEscXml(title)}</text>
  <text x="${W - 16}" y="25" fill="${ok ? '#4ade80' : '#f87171'}" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">${_bpEscXml(domain.toUpperCase())} · ${ok ? 'PASS' : 'CHECK'} · Y-UP MM</text>
  ${viewSvg(boxes[0], panels[0].svg, dimsTop)}
  ${viewSvg(boxes[1], panels[1].svg)}
  ${viewSvg(boxes[2], panels[2].svg, dimsFront)}
  ${viewSvg(boxes[3], panels[3].svg, dimsRight)}
  <rect x="8" y="${H - footerH}" width="${W - 16}" height="${footerH - 8}" rx="4" fill="#101723" stroke="#253145"/>
  ${footerCells}
</svg>`;
}

function _bpNormFontText(str) {
  return String(str ?? '')
    .replace(/[×]/g, 'X')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–]/g, '-')
    .replace(/[°]/g, 'DEG')
    .replace(/[^\x20-\x7E]/g, ' ')
    .toUpperCase();
}

function _bpTextWidth(text, scale = 1) {
  const s = _bpNormFontText(text);
  return s.length ? s.length * 6 * scale - scale : 0;
}

function _bpStatPairs(input, parts, b, totalTris) {
  const statPairs = [
    ['ENVELOPE (MM)', `${Math.round(b.sx)}X${Math.round(b.sy)}X${Math.round(b.sz)}`],
    ['PARTS / TRIS', `${parts.length} / ${totalTris}`],
  ];
  if (input?.fea?.ok && input.fea.summary) {
    statPairs.push(['FEA MAX / SF', `${input.fea.summary.maxVmStress.toFixed(1)}MPA SF ${input.fea.summary.minSafetyFactor.toFixed(2)}`]);
    statPairs.push(['MAX DISP', `${input.fea.summary.maxDisp.toFixed(2)} MM`]);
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
  if (Array.isArray(input?.interferences) && input.interferences.length > 0) {
    statPairs.push(['INTERFERE', `${input.interferences.length} PAIRS`]);
  }
  return statPairs.slice(0, 5);
}

export function renderBlueprintPNG(input, opts = {}, renderApi = null) {
  const r = renderApi || opts.renderApi || getDefaultRenderApi();
  const parts = _bpExtractParts(input);
  const b = _bpComputeBounds(parts);
  const W = Math.max(320, Math.round(opts.width || 1200));
  const H = Math.max(240, Math.round(opts.height || 800));
  const title = opts.title || input?.title || 'BLOOD-FORGE BLUEPRINT';
  const domain = opts.domain || input?.domain || 'generic';
  const ok = input?.ok !== false;
  const edges = opts.edges !== false;
  const viewMode = (opts.view || 'all').toLowerCase();
  const totalTris = parts.reduce((acc, s) => acc + Math.floor(s.tris.length / 3), 0);

  const { feaByName, colorByFea } = _bpBuildFeaMap(input, parts, opts);
  const projs = _bpProjMatrices();

  const headerH = 38;
  const footerH = 74;
  const viewDefs = {
    top: { key: 'TOP', label: 'TOP VIEW (XZ)', ...projs.top, fea: false, dims: [`${Math.round(b.sx)} MM`, `${Math.round(b.sz)} MM`] },
    iso: { key: 'ISO', label: colorByFea ? 'ISOMETRIC 3D (FEA)' : 'ISOMETRIC 3D', ...projs.iso, fea: colorByFea, dims: null },
    front: { key: 'FRONT', label: 'FRONT VIEW (XY)', ...projs.front, fea: false, dims: [`${Math.round(b.sx)} MM`, `${Math.round(b.sy)} MM`] },
    right: { key: 'RIGHT', label: 'RIGHT VIEW (ZY)', ...projs.right, fea: false, dims: [`${Math.round(b.sz)} MM`, `${Math.round(b.sy)} MM`] },
  };

  let layout;
  if (viewMode !== 'all' && viewDefs[viewMode]) {
    layout = [{ ...viewDefs[viewMode], x: 8, y: headerH + 8, w: W - 16, h: H - headerH - footerH - 16 }];
  } else {
    const gw = Math.floor((W - 24) / 2);
    const gh = Math.floor((H - headerH - footerH - 24) / 2);
    layout = [
      { ...viewDefs.top, x: 8, y: headerH + 8, w: gw, h: gh },
      { ...viewDefs.iso, x: 16 + gw, y: headerH + 8, w: gw, h: gh },
      { ...viewDefs.front, x: 8, y: headerH + 16 + gh, w: gw, h: gh },
      { ...viewDefs.right, x: 16 + gw, y: headerH + 16 + gh, w: gw, h: gh },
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
    const drawText = (x, y, str, rgb, scale = 1, align = 0) => {
      const [off, len] = pushStr(str);
      ops.push(5, Math.round(x), Math.round(y), scale, align, rgb[0], rgb[1], rgb[2], off, len);
    };

    const borderCol = [37, 49, 69];
    const okCol = ok ? [74, 222, 128] : [248, 113, 113];
    fillRect(0, 0, W, 3, okCol);
    strokeRect(0, 0, W, H, borderCol);
    drawText(14, 14, title, [241, 245, 249], 2, 0);
    drawText(W - 16, 17, `${domain.toUpperCase()} - ${ok ? 'PASS' : 'CHECK'} - Y-UP MM`, okCol, 1, 2);

    for (let i = 0; i < layout.length; i++) {
      const box = layout[i];
      const rect = panelRects[i];
      strokeRect(box.x, box.y, box.w, box.h, borderCol);
      if (box.dims) {
        const [offH, lenH] = pushStr(box.dims[0]);
        ops.push(7, Math.round(rect.x0), Math.round(rect.x1), Math.round(rect.y0 - 16), box.x, box.y, box.w, box.h, offH, lenH);
        const [offV, lenV] = pushStr(box.dims[1]);
        ops.push(8, Math.round(rect.x1 + 24), Math.round(rect.y0), Math.round(rect.y1), box.x, box.y, box.w, box.h, offV, lenV);
      }
      if (box.fea) {
        const lx = box.x + box.w - 170;
        const ly = box.y + box.h - 22;
        fillRect(lx - 6, ly - 5, 166, 20, [11, 14, 20]);
        strokeRect(lx - 6, ly - 5, 166, 20, borderCol);
        drawText(lx, ly + 1, 'LOW', [148, 163, 184], 1, 0);
        ops.push(6, Math.round(lx + 24), Math.round(ly + 1), 90, 7);
        drawText(lx + 120, ly + 1, 'PEAK', [248, 113, 113], 1, 0);
      }
      fillRect(box.x + 6, box.y + 5, _bpTextWidth(box.label, 1) + 8, 13, [11, 14, 20]);
      drawText(box.x + 10, box.y + 8, box.label, [148, 163, 184], 1, 0);
    }

    // Footer engineering stats table
    fillRect(8, H - footerH, W - 16, footerH - 8, [16, 23, 35]);
    strokeRect(8, H - footerH, W - 16, footerH - 8, borderCol);
    const cols = _bpStatPairs(input, parts, b, totalTris);
    const colW = (W - 24) / Math.max(1, cols.length);
    for (let i = 0; i < cols.length; i++) {
      const [k, v] = cols[i];
      const cx = Math.round(14 + i * colW);
      if (i > 0) fillRect(cx - 2, H - footerH + 8, 1, footerH - 22, [35, 47, 66]);
      drawText(cx + 10, H - footerH + 16, k, [127, 145, 170], 1, 0);
      const maxW = colW - 20;
      const sc = _bpTextWidth(v, 2) <= maxW ? 2 : 1;
      const vy = sc === 2 ? H - footerH + 34 : H - footerH + 38;
      drawText(cx + 10, vy, v, [226, 232, 240], sc, 0);
    }
    return { ops, text };
  };

  return r.renderBlueprintCompositePng(W, H, parts, layout, feaByName, buildHudOps, edges, 42);
}

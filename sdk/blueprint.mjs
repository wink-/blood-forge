// Pure-JS zero-dependency 4-view dimensioned orthographic + isometric SVG blueprint renderer.
// Enables headless AI agents to visually inspect geometry, alignment, proportions, and FEA stress in Node (<10 ms).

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
        Math.round(c0[0] + (c1[0] - c0[0]) * k),
        Math.round(c0[1] + (c1[1] - c0[1]) * k),
        Math.round(c0[2] + (c1[2] - c0[2]) * k),
      ];
    }
  }
  return [240, 41, 46];
}

function shadeRgb(base, nx, ny, nz, lx = 0.45, ly = 0.80, lz = 0.55) {
  const ll = Math.hypot(lx, ly, lz) || 1;
  const ndl = Math.max(0, (nx * lx + ny * ly + nz * lz) / ll);
  const hemi = 0.5 + 0.5 * ny;
  const f = 0.30 + 0.18 * hemi + 0.62 * ndl;
  const r = Math.max(0, Math.min(255, Math.round(base[0] * 255 * f)));
  const g = Math.max(0, Math.min(255, Math.round(base[1] * 255 * f)));
  const b = Math.max(0, Math.min(255, Math.round(base[2] * 255 * f)));
  return `rgb(${r},${g},${b})`;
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

function renderProjectedTris(parts, projectFn, box, viewDir, feaByName, colorByFea) {
  const { x, y, w, h } = box;
  const pad = 42;
  const iw = Math.max(20, w - pad * 2);
  const ih = Math.max(20, h - pad * 2);

  // First pass: measure projected extents
  let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
  for (const s of parts) {
    const v = s.verts;
    for (let i = 0; i < v.length; i += 3) {
      const [px, py] = projectFn(v[i], v[i + 1], v[i + 2]);
      if (px < pMinX) pMinX = px; if (px > pMaxX) pMaxX = px;
      if (py < pMinY) pMinY = py; if (py > pMaxY) pMaxY = py;
    }
  }
  const spanX = Math.max(1e-3, pMaxX - pMinX);
  const spanY = Math.max(1e-3, pMaxY - pMinY);
  const scale = Math.min(iw / spanX, ih / spanY);
  const ox = x + w * 0.5 - ((pMinX + pMaxX) * 0.5) * scale;
  const oy = y + h * 0.5 + ((pMinY + pMaxY) * 0.5) * scale;

  const mapPt = (px, py) => [ox + px * scale, oy - py * scale];

  // Gather triangles with depth & flat-shaded color
  const trisOut = [];
  let totalTris = 0;
  for (const s of parts) totalTris += Math.floor(s.tris.length / 3);
  const cullSmall = totalTris > 4000;

  for (const s of parts) {
    const v = s.verts;
    const t = s.tris;
    const feaMem = colorByFea && feaByName ? feaByName.get(s.name) : null;
    const baseRgb = feaMem
      ? stressColor(feaMem.util).map((c) => c / 255)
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

      // Backface cull for clean painter-sorted orthographic/iso views
      const facing = nx * viewDir[0] + ny * viewDir[1] + nz * viewDir[2];
      if (facing <= -1e-4) continue;

      const pa = projectFn(ax, ay, az);
      const pb = projectFn(bx, by, bz);
      const pc = projectFn(cx, cy, cz);
      const [sx0, sy0] = mapPt(pa[0], pa[1]);
      const [sx1, sy1] = mapPt(pb[0], pb[1]);
      const [sx2, sy2] = mapPt(pc[0], pc[1]);

      if (cullSmall) {
        const area2 = Math.abs((sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0));
        if (area2 < 0.35) continue;
      }

      const depth = (pa[2] + pb[2] + pc[2]) / 3;
      const fill = shadeRgb(baseRgb, nx, ny, nz);
      trisOut.push({ depth, sx0, sy0, sx1, sy1, sx2, sy2, fill });
    }
  }

  trisOut.sort((a, b) => a.depth - b.depth);
  const paths = trisOut.map(
    (q) => `<polygon points="${fmt(q.sx0)},${fmt(q.sy0)} ${fmt(q.sx1)},${fmt(q.sy1)} ${fmt(q.sx2)},${fmt(q.sy2)}" fill="${q.fill}" stroke="${q.fill}" stroke-width="0.35"/>`,
  );

  const [bx0, by0] = mapPt(pMinX, pMaxY);
  const [bx1, by1] = mapPt(pMaxX, pMinY);
  return { svg: paths.join('\n'), rect: { x0: bx0, y0: by0, x1: bx1, y1: by1 } };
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
  const colorByFea = opts.colorBy === 'fea' || (opts.colorBy === undefined && hasFea);
  let feaByName = null;
  if (hasFea) {
    const maxU = Math.max(0.01, ...input.fea.members.map((m) => m.peakUtilization || 0));
    const scaleU = maxU < 0.25 ? 0.85 / maxU : 1.0;
    feaByName = new Map();
    for (const m of input.fea.members) {
      feaByName.set(m.name, { util: Math.min(1, (m.peakUtilization || 0) * scaleU) });
    }
  }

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

  const vTop = renderProjectedTris(parts, projTop, boxes[0], [0, 1, 0], feaByName, false);
  const vIso = renderProjectedTris(parts, projIso, boxes[1], isoDir, feaByName, colorByFea);
  const vFront = renderProjectedTris(parts, projFront, boxes[2], [0, 0, 1], feaByName, false);
  const vRight = renderProjectedTris(parts, projRight, boxes[3], [1, 0, 0], feaByName, false);

  const dimsTop = dimH(vTop.rect.x0, vTop.rect.x1, Math.max(boxes[0].y + 28, vTop.rect.y0 - 16), `${Math.round(b.sx)} mm`)
    + dimV(Math.min(boxes[0].x + boxes[0].w - 16, vTop.rect.x1 + 18), vTop.rect.y0, vTop.rect.y1, `${Math.round(b.sz)} mm`);
  const dimsFront = dimH(vFront.rect.x0, vFront.rect.x1, Math.max(boxes[2].y + 28, vFront.rect.y0 - 16), `${Math.round(b.sx)} mm`)
    + dimV(Math.min(boxes[2].x + boxes[2].w - 16, vFront.rect.x1 + 18), vFront.rect.y0, vFront.rect.y1, `${Math.round(b.sy)} mm`);
  const dimsRight = dimH(vRight.rect.x0, vRight.rect.x1, Math.max(boxes[3].y + 28, vRight.rect.y0 - 16), `${Math.round(b.sz)} mm`)
    + dimV(Math.min(boxes[3].x + boxes[3].w - 16, vRight.rect.x1 + 18), vRight.rect.y0, vRight.rect.y1, `${Math.round(b.sy)} mm`);

  const viewSvg = (box, content, dims = '') => `
    <g>
      <rect x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" rx="4" fill="#0f1520" stroke="#253145" stroke-width="1"/>
      <clipPath id="clip_${box.key}"><rect x="${fmt(box.x + 1)}" y="${fmt(box.y + 1)}" width="${fmt(box.w - 2)}" height="${fmt(box.h - 2)}"/></clipPath>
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

// Zero-dependency shop-ready fabrication packet Markdown renderer (`README_SHOP.md`).
// All internal helpers use the `_pk` prefix for pack_studio.mjs concatenation safety.

function _pkEsc(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function _pkFmtMmIn(mm) {
  const n = Number(mm);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n + 1e-9)} mm (${(n / 25.4).toFixed(1)} in)`;
}

export function renderShopMarkdown(report, spec = null) {
  const r = report || {};
  const title = r.title || spec?.title || 'blood-forge Build';
  const domain = r.domain || spec?.kind || 'generic';
  const ok = Boolean(r.ok);
  const metrics = r.metrics || {};
  const interCount = Array.isArray(r.interferences) ? r.interferences.length : 0;
  const warnCount = Array.isArray(r.warnings) ? r.warnings.length : 0;
  const reviewNotReady = ok && r.review && r.review.readyToShip === false;
  const failedGoalsCount = Array.isArray(r.review?.failedGoals)
    ? r.review.failedGoals.length
    : Array.isArray(r.review?.goalChecks)
      ? r.review.goalChecks.filter((g) => (g.status ? g.status !== 'PASS' : !(g.pass ?? g.ok))).length
      : 0;
  const statusLabel = !ok
    ? 'CHECK WARNINGS'
    : interCount > 0
      ? `PASS WITH WARNINGS (${interCount} interference pair${interCount === 1 ? '' : 's'})`
      : reviewNotReady
        ? `NEEDS CHANGES (${failedGoalsCount > 0 ? `${failedGoalsCount} goal${failedGoalsCount === 1 ? '' : 's'} unmet` : 'goals unmet'})`
        : warnCount > 0
          ? `PASS (${warnCount} WARNING${warnCount === 1 ? '' : 'S'})`
          : 'PASS';
  const lines = [];

  lines.push(`# ${title} — Shop Build Packet`);
  lines.push('');
  lines.push(`- **Status:** ${statusLabel}`);
  lines.push(`- **Domain:** \`${domain}\``);
  lines.push(`- **Coordinate System:** Right-handed Y-up (\`+Y\` vertical, millimeters)`);

  // Envelope summary (mm + in), excluding non-exportable reference parts when exportable parts exist.
  if (Array.isArray(r.partsSummary) && r.partsSummary.length > 0) {
    const envParts = r.partsSummary.filter((p) => p.exportable !== false);
    const boundParts = envParts.length > 0 ? envParts : r.partsSummary;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of boundParts) {
      if (p.min) {
        minX = Math.min(minX, p.min[0]); minY = Math.min(minY, p.min[1]); minZ = Math.min(minZ, p.min[2]);
      }
      if (p.max) {
        maxX = Math.max(maxX, p.max[0]); maxY = Math.max(maxY, p.max[1]); maxZ = Math.max(maxZ, p.max[2]);
      }
    }
    if (Number.isFinite(minX)) {
      lines.push(`- **Envelope (X × Y × Z):** ${_pkFmtMmIn(maxX - minX)} × ${_pkFmtMmIn(maxY - minY)} × ${_pkFmtMmIn(maxZ - minZ)}`);
    }
  } else if (metrics.dimensionsMm) {
    lines.push(`- **Dimensions:** ${metrics.dimensionsMm} mm`);
  }

  const watertight = metrics.watertight !== undefined ? metrics.watertight : (r.partReports ? r.partReports.every((p) => p.isManifold) : null);
  if (watertight !== null) {
    lines.push(`- **Watertight Manifold:** ${watertight ? 'YES (0 open edges)' : 'NO'}`);
  }
  lines.push(`- **3D Interference Pairs:** ${interCount === 0 ? '0 (Clear)' : `${interCount} (CHECK)`}`);
  lines.push('');

  // Goal Acceptance Review
  if (Array.isArray(r.review?.goalChecks) && r.review.goalChecks.length > 0) {
    lines.push('## Goal Acceptance Review');
    lines.push('');
    lines.push(`- **Ready to Ship:** ${r.review.readyToShip ? 'YES' : 'NO'} (\`${r.review.status}\`)`);
    lines.push('');
    lines.push('| Goal | Status | Actual | Target | Hint |');
    lines.push('| --- | :---: | --- | --- | --- |');
    const noCompBuckling = !r.fea?.summary?.governingBucklingMember;
    for (const g of r.review.goalChecks) {
      const gName = g.goal ?? g.name ?? g.key ?? '';
      const gStatus = g.status ?? ((g.pass ?? g.ok) ? 'PASS' : 'FAIL');
      const gActual = (gName === 'minBucklingSF' && Number(g.actual) >= 998.5 && noCompBuckling)
        ? 'N/A (no compression)'
        : (g.actual ?? '—');
      lines.push(`| \`${_pkEsc(gName)}\` | ${_pkEsc(gStatus)} | ${_pkEsc(gActual)} | ${_pkEsc(g.target ?? '—')} | ${_pkEsc(g.hint ?? '')} |`);
    }
    lines.push('');
  }

  // Key Metrics Table
  const metricEntries = Object.entries(metrics);
  if (metricEntries.length > 0) {
    const noCompBuckling = !r.fea?.summary?.governingBucklingMember;
    lines.push('## Engineering Metrics');
    lines.push('');
    lines.push('| Metric | Value |');
    lines.push('| --- | ---: |');
    for (const [k, v] of metricEntries) {
      const disp = (k === 'minBucklingSF' && Number(v) >= 998.5 && noCompBuckling)
        ? 'N/A (no compression)'
        : v;
      lines.push(`| \`${_pkEsc(k)}\` | ${_pkEsc(disp)} |`);
    }
    lines.push('');
  }

  // Parts & Callout Index (matches exploded blueprint callout numbering 1..N)
  if (Array.isArray(r.partsSummary) && r.partsSummary.length > 0 && r.partsSummary.length <= 60) {
    lines.push('## Parts & Callout Index');
    lines.push('');
    lines.push('| # | Part | Material | Size (mm) | Vol (cm³) |');
    lines.push('| ---: | --- | --- | --- | ---: |');
    r.partsSummary.forEach((p, idx) => {
      const sz = Array.isArray(p.size) ? p.size.map((n) => Number(n).toFixed(1)).join(' × ') : '—';
      const refTag = p.exportable === false ? ' *(ref)*' : '';
      lines.push(`| ${idx + 1} | \`${_pkEsc(p.name)}\`${refTag} | ${_pkEsc(p.material || 'generic')} | ${sz} | ${p.volumeCm3 !== undefined ? Number(p.volumeCm3).toFixed(2) : '—'} |`);
    });
    lines.push('');
  }

  // Structural FEA
  if (r.fea) {
    lines.push('## Structural FEA Summary');
    lines.push('');
    if (r.fea.ok && r.fea.summary) {
      const s = r.fea.summary;
      lines.push(`- **Peak von Mises Stress:** ${s.maxVmStress.toFixed(2)} MPa`);
      lines.push(`- **Min Safety Factor:** ${s.minSafetyFactor.toFixed(2)}`);
      if (Number.isFinite(s.minBucklingSF)) {
        if (s.minBucklingSF >= 998.5 && !s.governingBucklingMember) {
          lines.push('- **Min Euler Buckling SF:** N/A (no members in axial compression; sentinel 999)');
        } else {
          const bGov = s.governingBucklingMember ? ` (\`${s.governingBucklingMember}\`)` : '';
          lines.push(`- **Min Euler Buckling SF:** ${s.minBucklingSF.toFixed(2)}${bGov}`);
        }
      }
      lines.push(`- **Max Deflection:** ${s.maxDisp.toFixed(2)} mm`);
      lines.push(`- **Frame Mass:** ${s.totalMassKg.toFixed(2)} kg`);
      const hotspots = r.feaHotspots || r.fea.hotspots || [];
      if (hotspots.length > 0) {
        lines.push('');
        lines.push('| Hotspot Member | Section | Material | Peak σvM (MPa) | SF | Utilization |');
        lines.push('| --- | --- | --- | ---: | ---: | ---: |');
        for (const h of hotspots) {
          lines.push(`| \`${_pkEsc(h.name)}\` | ${_pkEsc(h.section)} | ${_pkEsc(h.material)} | ${h.peakVmStress} | ${h.safetyFactor} | ${(h.peakUtilization * 100).toFixed(1)}% |`);
        }
      }
      const env = r.feaEnvelopes || r.fea.envelopes;
      if (env && Array.isArray(env.combos) && env.combos.length > 0) {
        lines.push('');
        lines.push('### Load Combination Envelopes');
        lines.push('');
        lines.push('| Load Combo | Max Disp (mm) | Peak σvM (MPa) | Min Yield SF | Min Buckling SF | Gov. Stress Member |');
        lines.push('| --- | ---: | ---: | ---: | ---: | --- |');
        for (const c of env.combos) {
          const star = c.name === env.governingStressCombo ? ' ★' : '';
          const bsfStr = (c.minBucklingSF >= 998.5 && !c.governingBucklingMember)
            ? 'N/A (999)'
            : `${c.minBucklingSF.toFixed(2)}${c.governingBucklingMember ? ` (\`${_pkEsc(c.governingBucklingMember)}\`)` : ''}`;
          lines.push(`| \`${_pkEsc(c.name)}\`${star} | ${c.maxDisp.toFixed(2)} | ${c.maxVmStress.toFixed(2)} | ${c.minSafetyFactor.toFixed(2)} | ${bsfStr} | \`${_pkEsc(c.governingStressMember || '—')}\` |`);
        }
      }
      const joints = r.feaJoints || r.fea.joints;
      if (joints && Array.isArray(joints.joints) && joints.joints.length > 0) {
        const hasComboCol = joints.joints.some((jt) => Boolean(jt.governingCombo));
        const hasSpecCol = joints.joints.some((jt) => jt.legMm !== undefined || jt.diaMm !== undefined);
        const hasWeld = joints.joints.some((jt) => jt.type === 'weld');
        lines.push('');
        lines.push('### Joint Checks (Weld Throat / Bolt Shear & Bearing)');
        lines.push('');
        const cols = ['Joint', 'Type', 'Mode'];
        const align = ['---', '---', '---'];
        if (hasSpecCol) { cols.push('Spec'); align.push('---'); }
        if (hasComboCol) { cols.push('Combo'); align.push('---'); }
        cols.push('Demand (MPa)', 'Capacity (MPa)', 'Util', 'SF');
        align.push('---:', '---:', '---:', '---:');
        lines.push(`| ${cols.join(' | ')} |`);
        lines.push(`| ${align.join(' | ')} |`);
        for (const jt of joints.joints) {
          const row = [`\`${_pkEsc(jt.label)}\``, jt.type, jt.mode];
          if (hasSpecCol) {
            const spTxt = jt.type === 'weld' && jt.legMm !== undefined
              ? `${jt.legMm}mm ${jt.pattern || 'all_around'}${jt.weldGrade ? ` ${jt.weldGrade}` : ''}`
              : (jt.type === 'bolt' && jt.diaMm !== undefined ? `${jt.count || 1}×Ø${jt.diaMm}mm ${jt.grade || ''}`.trim() : '—');
            row.push(_pkEsc(spTxt));
          }
          if (hasComboCol) row.push(`\`${_pkEsc(jt.governingCombo || '—')}\``);
          row.push(jt.demandMpa.toFixed(1), jt.capacityMpa.toFixed(1), `${(jt.utilization * 100).toFixed(1)}%`, jt.safetyFactor.toFixed(2));
          lines.push(`| ${row.join(' | ')} |`);
        }
        if (hasWeld) {
          lines.push('');
          lines.push('*Weld capacity uses AWS D1.1 nominal throat strength (`0.6·FEXX`) without LRFD φ; `minJointSF` acts as the ASD safety factor Ω.*');
        }
      }
    } else {
      lines.push(`- **Solve Status:** \`${r.fea.status || 'FAILED'}\` — ${_pkEsc(r.fea.diagnostic?.hint || 'Check supports and sections.')}`);
    }
    lines.push('');
  }

  // Trailer Balance
  if (r.balance) {
    const b = r.balance;
    lines.push('## Trailer Weight Balance');
    lines.push('');
    lines.push(`- **Total Mass:** ${b.totalMassKg.toFixed(1)} kg (${(b.totalMassKg / 0.45359237).toFixed(0)} lb)`);
    lines.push(`- **Hitch Load:** ${b.hitchLoadKg.toFixed(1)} kg (${(b.hitchLoadKg / 0.45359237).toFixed(0)} lb)`);
    lines.push(`- **Axle Load:** ${b.axleLoadKg.toFixed(1)} kg (${(b.axleLoadKg / 0.45359237).toFixed(0)} lb)`);
    lines.push(`- **Tongue Weight %:** ${b.tongueWeightPct.toFixed(1)}% (${b.inSafeBand ? 'SAFE 10–15%' : 'OUTSIDE SAFE BAND'})`);
    lines.push('');
  }

  // DFM Summary
  if (r.dfm && typeof r.dfm === 'object') {
    lines.push('## Manufacturing (DFM) Check');
    lines.push('');
    for (const [k, v] of Object.entries(r.dfm)) {
      if (k === 'byPart' && Array.isArray(v)) {
        lines.push(`- **byPart:**`);
        for (const bp of v) {
          lines.push(`  - \`${_pkEsc(bp.name)}\`: ${bp.flaggedTris} flagged (${bp.severeTris} severe), worst ${bp.worstAngleDeg}°, Y=[${bp.minY}, ${bp.maxY}] mm`);
        }
      } else {
        lines.push(`- **${k}:** ${v}`);
      }
    }
    lines.push('');
  }

  // 2.5D Print Slice Estimate
  if (r.sliceSummary && typeof r.sliceSummary === 'object') {
    const sl = r.sliceSummary;
    lines.push('## 3D Print Slice Estimate (2.5D)');
    lines.push('');
    const slParts = Array.isArray(sl.parts) ? sl.parts : [];
    const uniformPartLoops = slParts.length > 0 && slParts.every((p) => p.wallLoops === slParts[0].wallLoops) ? slParts[0].wallLoops : null;
    const loopsText = (uniformPartLoops !== null && uniformPartLoops !== sl.wallLoops)
      ? `${uniformPartLoops} wall loops (part override; default ${sl.wallLoops})`
      : `${sl.wallLoops} wall loops`;
    lines.push(`- **Layers:** ${sl.layerCount} @ ${sl.layerHeightMm} mm (nozzle ${sl.nozzleWidthMm} mm, ${loopsText}, ${sl.infillPct}% ${sl.infillPattern || 'rectilinear'})`);
    lines.push(`- **Filament Mass:** ${sl.massG?.total ?? sl.massG} g (${sl.filamentLengthM} m) *(vs \`estimatedMassG\` which assumes 100% solid volume)*`);
    lines.push(`- **Print Time:** ${sl.timeMin?.total ?? sl.timeMin} min`);
    if (sl.massG?.support !== undefined) lines.push(`- **Support Mass:** ${sl.massG.support} g`);
    lines.push(`- **Min Wall Thickness:** ${sl.minWallThicknessMm !== null && sl.minWallThicknessMm !== undefined ? `${sl.minWallThicknessMm} mm` : 'N/A'} (${sl.thinWallLayerCount || 0} thin-wall layer(s))`);
    if (Array.isArray(sl.plates) && sl.plates.length > 1) {
      lines.push(`- **Per-Plate Breakdown:** ${sl.plates.map((pl) => `Plate ${pl.plate} (${pl.parts.join(', ')}): ${pl.massG} g, ${pl.timeMin} min, ${pl.layerCount} layers`).join(' · ')}`);
    }
    if (Array.isArray(sl.parts) && sl.parts.some((p) => p.wallLoops !== sl.wallLoops || p.infillPct !== sl.infillPct)) {
      lines.push(`- **Per-Part Slicer Overrides:** ${sl.parts.map((p) => `${p.name} (${p.material ? `${p.material}, ` : ''}${p.wallLoops} loops, ${p.infillPct}% infill)`).join(' · ')}`);
    }
    lines.push('');
  }

  // 1D Cut-List
  if (r.cutList && Array.isArray(r.cutList.sticks) && r.cutList.sticks.length > 0) {
    const cl = r.cutList;
    lines.push(`## 1D Stock Cut-List (${cl.sticksUsed} sticks · ${cl.wastePct.toFixed(1)}% waste @ ${cl.kerf} mm kerf)`);
    lines.push('');
    lines.push(`Stock length: ${_pkFmtMmIn(cl.stockLen)}`);
    if (domain === 'steel_frame') {
      lines.push('*Lengths are node-to-node centerlines; deduct half-width or add cope/miter allowance at intersecting joints.*');
    }
    lines.push('');
    for (const st of cl.sticks) {
      const secTag = st.section ? ` [${st.section}]` : '';
      const cutsStr = (st.cuts || []).map((c) => {
        const mit = (c.miterStart || c.miterEnd) ? ` [${c.miterStart || 0}°/${c.miterEnd || 0}°]` : '';
        return `${c.label}: ${Math.round(c.length)} mm${mit}`;
      }).join(' · ');
      lines.push(`- **Stick #${st.stick}${secTag}** (rem ${Math.round(st.rem)} mm): ${cutsStr}`);
    }
    lines.push('');
  }

  // 2D Sheet-Goods Nesting
  if (r.sheetNest && Array.isArray(r.sheetNest.sheets) && r.sheetNest.sheets.length > 0) {
    const sn = r.sheetNest;
    lines.push(`## 2D Sheet-Goods Nesting (${sn.sheetsUsed} sheet${sn.sheetsUsed === 1 ? '' : 's'} · ${sn.wastePct.toFixed(1)}% waste)`);
    lines.push('');
    const gapLabel = (r.cutList && Number.isFinite(r.cutList.kerf) && Math.abs(Number(sn.kerf) - Number(r.cutList.kerf)) > 1e-6)
      ? `Sheet Gap: ${sn.kerf} mm`
      : `Kerf: ${sn.kerf} mm`;
    lines.push(`Sheet size: ${_pkFmtMmIn(sn.sheetW)} × ${_pkFmtMmIn(sn.sheetH)} · ${gapLabel} · Margin: ${sn.margin} mm`);
    if (r.dxfExportMeta && typeof r.dxfExportMeta === 'object') {
      const m = r.dxfExportMeta;
      const dxfParts = [`kerf=${m.kerf ?? 0} mm`, `toolRadius=${m.toolRadius ?? 0} mm`, `dogbone=${m.dogbone || 'none'}`];
      if (Number.isFinite(m.clearGapMm)) dxfParts.push(`clearGap=${m.clearGapMm} mm`);
      if (Number.isFinite(m.minRecommendedGapMm)) dxfParts.push(`minRecGap=${m.minRecommendedGapMm} mm`);
      lines.push(`- **DXF Toolpath:** ${dxfParts.join(' · ')}`);
    }
    lines.push('');
    for (const sh of sn.sheets) {
      lines.push(`### Sheet #${sh.sheet} (${sh.wastePct.toFixed(1)}% waste)`);
      lines.push('');
      lines.push('| Part | X (mm) | Y (mm) | W × H (mm) | Rotated |');
      lines.push('| --- | ---: | ---: | --- | :---: |');
      for (const p of (sh.placements || [])) {
        lines.push(`| ${_pkEsc(p.label)} | ${p.x.toFixed(1)} | ${p.y.toFixed(1)} | ${p.width.toFixed(1)} × ${p.height.toFixed(1)} | ${p.rotated ? 'Yes' : 'No'} |`);
      }
      lines.push('');
    }
  }

  // 3D Interferences detail
  if (interCount > 0) {
    lines.push('## 3D Interference Details');
    lines.push('');
    for (const it of r.interferences) {
      lines.push(`- **\`${_pkEsc(it.partA)}\` × \`${_pkEsc(it.partB)}\`:** ${it.contained ? 'Contained solid overlap' : `${it.intersectingTris} crossing triangle pairs`}`);
    }
    lines.push('');
  }

  // Bill of Materials
  if (Array.isArray(r.bom) && r.bom.length > 0) {
    lines.push('## Bill of Materials');
    lines.push('');
    lines.push('| Item | Qty | Notes |');
    lines.push('| --- | --- | --- |');
    for (const b of r.bom) {
      lines.push(`| ${_pkEsc(b.item)} | ${_pkEsc(b.qty)} | ${_pkEsc(b.note || '')} |`);
    }
    lines.push('');
  }

  // Warnings & Hints
  if ((r.warnings && r.warnings.length > 0) || (r.hints && r.hints.length > 0)) {
    lines.push('## Warnings & Recommended Actions');
    lines.push('');
    for (const w of (r.warnings || [])) lines.push(`- **Warning:** ${w}`);
    for (const h of (r.hints || [])) lines.push(`- **Hint:** ${h}`);
    lines.push('');
  }

  if (spec && typeof spec === 'object') {
    lines.push('## Declarative Spec');
    lines.push('');
    lines.push('```json');
    lines.push(JSON.stringify(spec, null, 2));
    lines.push('```');
    lines.push('');
  }

  return lines.join('\n');
}

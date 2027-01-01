// Zero-dependency shop-ready fabrication packet Markdown renderer (`README_SHOP.md`).
// All internal helpers use the `_pk` prefix for pack_studio.mjs concatenation safety.

import { reportReadyToShip } from './diagnostics.mjs';
import { formatCompared, formatDimPair, formatInchesFrac, formatLength } from './units.mjs';

function _pkEsc(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function _pkFmtMmIn(mm) {
  const n = Number(mm);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n + 1e-9)} mm (${(n / 25.4).toFixed(1)} in)`;
}

function _pkIsNum(v) {
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
}

const _PK_LENGTH_METRIC_KEYS = new Set([
  'interiorDepthMm',
  'soilDepthMm',
  'floorTopYMm',
  'legClearanceMm',
  'topOpeningWidthMm',
  'drainSideVoidMm',
  'stockLenMm',
  'deflectionLimitMm',
  'tireClearanceMm',
  'slatRipHeightMm',
  'drainRipWidthMm',
]);

function _pkIsPoint(p) {
  if (Array.isArray(p)) return p.length >= 2 && p.length <= 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v));
  return Boolean(p && typeof p === 'object' && !Array.isArray(p) && typeof p.x === 'number' && typeof p.y === 'number');
}

function _pkCompactSpec(val, key = '') {
  if (Array.isArray(val)) {
    if ((key === 'rings' || key === 'profile') && val.length > 8 && val.every(_pkIsPoint)) {
      return `[... ${val.length} points truncated ...]`;
    }
    if (key === 'rings' || key === 'profile') {
      const mapped = val.map((item) => {
        if (Array.isArray(item) && item.length > 8 && item.every(_pkIsPoint)) {
          return `[... ${item.length} points truncated ...]`;
        }
        return _pkCompactSpec(item, key);
      });
      if (mapped.length > 8 && mapped.every((m) => typeof m === 'string' && m.includes('truncated'))) {
        return `[... ${val.length} rings truncated ...]`;
      }
      return mapped;
    }
    return val.map((item) => _pkCompactSpec(item, ''));
  }
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = _pkCompactSpec(v, k);
    }
    return out;
  }
  return val;
}

export function renderShopMarkdown(report, spec = null, opts = {}) {
  const r = report || {};
  const unitMode = (opts?.units === 'mm' || opts?.units === 'in_frac' || opts?.units === 'both')
    ? opts.units
    : null;
  const fracDenom = Number.isFinite(Number(opts?.fractionDenom)) && Number(opts.fractionDenom) >= 1
    ? Math.round(Number(opts.fractionDenom))
    : 16;
  const fmtLen = (mm, decimalsMm = 0) => {
    const n = Number(mm);
    if (!Number.isFinite(n)) return '—';
    if (!unitMode) return _pkFmtMmIn(n);
    return formatLength(n, { units: unitMode, fractionDenom: fracDenom, decimalsMm });
  };
  const fmtSize3 = (arr) => {
    if (!Array.isArray(arr)) return '—';
    if (!unitMode) return arr.map((n) => Number(n).toFixed(1)).join(' × ');
    if (unitMode === 'in_frac') return arr.map((n) => formatInchesFrac(Number(n), fracDenom)).join(' × ');
    const mmStr = arr.map((n) => Number(n).toFixed(1)).join(' × ');
    if (unitMode === 'both') {
      const inStr = arr.map((n) => formatInchesFrac(Number(n), fracDenom)).join(' × ');
      return `${mmStr} mm (${inStr})`;
    }
    return mmStr;
  };
  const fmtPair = (w, h, decimalsMm = 1) => {
    if (!unitMode) return `${Number(w).toFixed(decimalsMm)} × ${Number(h).toFixed(decimalsMm)}`;
    if (unitMode === 'in_frac') return formatDimPair(Number(w), Number(h), { units: 'in_frac', fractionDenom: fracDenom });
    if (unitMode === 'both') {
      return `${Number(w).toFixed(decimalsMm)} × ${Number(h).toFixed(decimalsMm)} mm (${formatDimPair(Number(w), Number(h), { units: 'in_frac', fractionDenom: fracDenom })})`;
    }
    return `${Number(w).toFixed(decimalsMm)} × ${Number(h).toFixed(decimalsMm)}`;
  };
  const fmtDimsStr = (dims) => {
    if (Array.isArray(dims) && dims.length > 0) return fmtSize3(dims);
    if (typeof dims === 'string' && dims.trim()) {
      const m = dims.trim().match(/^(-?\d+(?:\.\d+)?)\s*[×x]\s*(-?\d+(?:\.\d+)?)\s*[×x]\s*(-?\d+(?:\.\d+)?)(?:\s*mm)?$/i);
      if (m && unitMode === 'in_frac') {
        return [m[1], m[2], m[3]].map((v) => formatInchesFrac(Number(v), fracDenom)).join(' × ');
      }
      if (m && unitMode === 'both') {
        const inStr = [m[1], m[2], m[3]].map((v) => formatInchesFrac(Number(v), fracDenom)).join(' × ');
        return `${m[1]} × ${m[2]} × ${m[3]} mm (${inStr})`;
      }
      return dims.trim();
    }
    return '—';
  };
  const limit = r.review?.goals?.maxDeflectionMm ?? r.metrics?.deflectionLimitMm;
  const jointsObj = r.feaJoints || r.fea?.joints || null;
  const jointSfLimit = r.review?.goals?.minJointSF ?? jointsObj?.minJointSFTarget;
  const fmtDisp = (mm, cell = false) => {
    if (!_pkIsNum(mm)) return '—';
    const n = Number(mm);
    const inch = formatCompared(n / 25.4, limit / 25.4, 3) + '"';
    if (unitMode === 'in_frac') return inch;
    const text = formatCompared(n, limit) + (cell ? '' : ' mm');
    return unitMode === 'both' ? `${text} (${inch})` : text;
  };
  const fmtSmallDim = (mm) => {
    if (!_pkIsNum(mm)) return '—';
    const n = Number(mm);
    const denom = Math.max(fracDenom, 32);
    if (unitMode === 'in_frac') return formatInchesFrac(n, denom);
    if (unitMode === 'both') return `${n.toFixed(2).replace(/\.?0+$/, '')}mm (${formatInchesFrac(n, denom)})`;
    return `${mm}mm`;
  };
  const fmtWallDim = (mm) => {
    if (!_pkIsNum(mm)) return '—';
    const n = Number(mm);
    const denom = Math.max(fracDenom, 32);
    if (unitMode === 'in_frac') return formatInchesFrac(n, denom);
    if (unitMode === 'both') return `${n.toFixed(2)}mm (${formatInchesFrac(n, denom)})`;
    return `${n.toFixed(2)}mm`;
  };
  const title = r.title || spec?.title || 'blood-forge Build';
  const domain = r.domain || spec?.kind || 'generic';
  const ok = Boolean(r.ok);
  const metrics = r.metrics || {};
  const interCount = Array.isArray(r.interferences) ? r.interferences.length : 0;
  const warnCount = Array.isArray(r.warnings) ? r.warnings.length : 0;
  const ready = reportReadyToShip(r);
  const failedGoalsCount = Array.isArray(r.review?.failedGoals)
    ? r.review.failedGoals.length
    : Array.isArray(r.review?.goalChecks)
      ? r.review.goalChecks.filter((g) => (g.outcome ? (g.outcome === 'fail' || g.outcome === 'missing') : (g.status ? (g.status === 'FAIL' || g.status === 'NA') : !(g.pass ?? g.ok)))).length
      : 0;
  const statusLabel = !ok
    ? 'CHECK WARNINGS'
    : !ready
      ? `NEEDS CHANGES (${failedGoalsCount > 0 ? `${failedGoalsCount} goal${failedGoalsCount === 1 ? '' : 's'} unmet` : 'review blockers'})`
      : interCount > 0
        ? `PASS WITH WARNINGS (${interCount} interference pair${interCount === 1 ? '' : 's'})`
        : warnCount > 0
          ? `PASS (${warnCount} WARNING${warnCount === 1 ? '' : 'S'})`
          : 'PASS';
  const lines = [];

  lines.push(`# ${title} — Shop Build Packet`);
  lines.push('');
  lines.push(`- **Status:** ${statusLabel}`);
  lines.push(`- **Domain:** \`${domain}\``);
  lines.push(`- **Coordinate System:** Right-handed Y-up (\`+Y\` vertical, millimeters)`);

  // Envelope summary (mm + in): prefer exact raw float r.envelopeMm over 0.1mm-rounded partsSummary bounds.
  let baseEnv = null;
  if (Array.isArray(r.envelopeMm) && r.envelopeMm.length === 3 && r.envelopeMm.every(_pkIsNum)) {
    baseEnv = r.envelopeMm.map(Number);
  } else if (Array.isArray(r.partsSummary) && r.partsSummary.length > 0) {
    const envParts = r.partsSummary.filter((p) => p.exportable !== false && p.role !== 'keepout');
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
    if (Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minY) && Number.isFinite(maxY) && Number.isFinite(minZ) && Number.isFinite(maxZ)) {
      baseEnv = [maxX - minX, maxY - minY, maxZ - minZ];
    }
  }
  if (baseEnv) {
    lines.push(`- **Envelope (X × Y × Z):** ${fmtLen(baseEnv[0])} × ${fmtLen(baseEnv[1])} × ${fmtLen(baseEnv[2])}`);
  } else if (metrics.dimensionsMm) {
    if (unitMode === 'in_frac' || unitMode === 'both') {
      lines.push(`- **Dimensions:** ${fmtDimsStr(metrics.dimensionsMm)}`);
    } else {
      lines.push(`- **Dimensions:** ${metrics.dimensionsMm} mm`);
    }
  }

  const watertight = metrics.watertight !== undefined ? metrics.watertight : (r.partReports ? r.partReports.every((p) => p.isManifold) : null);
  if (watertight !== null) {
    lines.push(`- **Watertight Manifold:** ${watertight ? 'YES (0 open edges)' : 'NO'}`);
  }
  lines.push(`- **3D Interference Pairs:** ${interCount === 0 ? '0 (Clear)' : `${interCount} (CHECK)`}`);
  if (_pkIsNum(metrics.shelfClearHeightMm)) {
    lines.push(`- **Shelf Clear Height (\`shelfClearHeightMm\`):** ${fmtLen(metrics.shelfClearHeightMm)}`);
  }
  if (_pkIsNum(metrics.toeKickHeightMm)) {
    lines.push(`- **Toe-Kick Height (\`toeKickHeightMm\`):** ${fmtLen(metrics.toeKickHeightMm)}`);
  }
  lines.push('');

  // Keep the first brief visible even if the active review dropped every goal.
  if (r.review?.originalBrief) {
    const original = r.review.originalBrief;
    lines.push('## Brief Changes', '');
    lines.push(`- Active brief (revision ${r.review.briefRevision}) **${r.review.status}**`);
    lines.push(`- Original brief **${original.status}**`);
    if (original.reason) lines.push(`- ${_pkEsc(original.reason)}`);
    if (original.failedGoals.length) lines.push(`- Original failed goals - ${original.failedGoals.join(', ')}`);
    for (const c of original.changes) {
      lines.push(`- ${c.name} (${c.kind}) ${_pkEsc(JSON.stringify(c.before))} -> ${_pkEsc(JSON.stringify(c.after))}${c.unit ? ' ' + c.unit : ''}`);
    }
    lines.push('');
  }

  // Goal Acceptance Review
  if (Array.isArray(r.review?.goalChecks) && r.review.goalChecks.length > 0) {
    lines.push('## Goal Acceptance Review');
    lines.push('');
    lines.push(`- **Ready to Ship:** ${ready ? 'YES' : 'NO'} (\`${r.review.status}\`)`);
    lines.push('');
    lines.push('| Goal | Status | Actual | Target | Hint |');
    lines.push('| --- | :---: | --- | --- | --- |');
    const noCompBuckling = !r.fea?.summary?.governingBucklingMember;
    for (const g of r.review.goalChecks) {
      const gName = g.goal ?? g.name ?? g.key ?? '';
      const gStatus = g.status ?? g.outcome?.toUpperCase() ?? ((g.pass ?? g.ok) ? 'PASS' : 'FAIL');
      const isNA = gStatus === 'NA' || gStatus === 'MISSING' || gStatus === 'INAPPLICABLE';
      const gActual = (gStatus === 'NA' || gStatus === 'MISSING')
        ? 'N/A'
        : ((gName === 'minBucklingSF' && Number(g.actual) >= 999 && noCompBuckling)
          ? 'N/A (no compression)'
          : (g.actual ?? '—'));
      const gHint = isNA ? (g.naReason || g.hint || '') : (g.hint ?? '');
      lines.push(`| \`${_pkEsc(gName)}\` | ${_pkEsc(gStatus)} | ${_pkEsc(gActual)} | ${_pkEsc(g.target ?? '—')} | ${_pkEsc(gHint)} |`);
    }
    lines.push('');
  }

  // Key Metrics Table
  const metricEntries = Object.entries(metrics);
  if (metricEntries.length > 0) {
    const noCompBuckling = !r.fea?.summary?.governingBucklingMember;
    const noTipDemand = r.stability && !r.stability.hasHorizontalDemand && r.stability.tippingForceN === 0 && r.stability.cgInsideSupport !== false;
    lines.push('## Engineering Metrics');
    lines.push('');
    lines.push('| Metric | Value |');
    lines.push('| --- | ---: |');
    for (const [k, v] of metricEntries) {
      let label = k;
      let disp;
      if (k === 'minBucklingSF' && Number(v) >= 999 && noCompBuckling) {
        disp = 'N/A (no compression)';
      } else if (k === 'minTippingSF' && noTipDemand && Number(v) >= 998.5) {
        disp = 'N/A (no horizontal demand)';
      } else if (k === 'maxDeflectionMm' && _pkIsNum(r.fea?.summary?.maxDisp)) {
        label = 'Max deflection';
        disp = fmtDisp(r.fea.summary.maxDisp);
      } else if (k === 'minJointSF' && _pkIsNum(jointsObj?.summary?.minJointSF)) {
        disp = Number(formatCompared(Number(jointsObj.summary.minJointSF), jointSfLimit));
      } else if ((unitMode === 'in_frac' || unitMode === 'both') && _PK_LENGTH_METRIC_KEYS.has(k) && _pkIsNum(v)) {
        label = k.replace(/Mm$/, '');
        disp = fmtLen(v, 1);
      } else {
        disp = v;
      }
      lines.push(`| \`${_pkEsc(label)}\` | ${_pkEsc(disp)} |`);
    }
    lines.push('');
  }

  // Parts & Callout Index (matches exploded blueprint callout numbering 1..N)
  if (Array.isArray(r.partsSummary) && r.partsSummary.length > 0 && r.partsSummary.length <= 60) {
    const sizeCol = unitMode === 'in_frac' ? 'Size (in)' : (unitMode === 'both' ? 'Size' : 'Size (mm)');
    lines.push('## Parts & Callout Index');
    lines.push('');
    lines.push(`| # | Part | Material | ${sizeCol} | Vol (cm³) |`);
    lines.push('| ---: | --- | --- | --- | ---: |');
    r.partsSummary.forEach((p, idx) => {
      const sz = fmtSize3(p.size);
      const tags = [];
      if (p.role === 'keepout') tags.push('*(keep-out)*');
      else if (p.exportable === false) tags.push('*(ref)*');
      else if (p.printable === false) tags.push('*(non-printable)*');
      const refTag = tags.length ? ` ${tags.join(' ')}` : '';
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
        if (s.minBucklingSF >= 999 && !s.governingBucklingMember) {
          lines.push('- **Min Euler Buckling SF:** N/A (no members in axial compression; sentinel 999)');
        } else {
          const bGov = s.governingBucklingMember ? ` (\`${s.governingBucklingMember}\`)` : '';
          lines.push(`- **Min Euler Buckling SF:** ${s.minBucklingSF >= 999 ? '≥999' : s.minBucklingSF.toFixed(2)}${bGov}`);
        }
      }
      lines.push(`- **Max Deflection:** ${fmtDisp(s.maxDisp)}`);
      lines.push(`- **Frame Mass:** ${s.totalMassKg.toFixed(2)} kg`);
      const hotspots = r.feaHotspots || r.fea.hotspots || [];
      if (hotspots.length > 0) {
        lines.push('');
        lines.push('| Hotspot Member | Section | Material | Peak σvM (MPa) | SF | Utilization |');
        lines.push('| --- | --- | --- | ---: | ---: | ---: |');
        for (const h of hotspots) {
          const secStr = (h.section && typeof h.section === 'object') ? (h.section.name || JSON.stringify(h.section)) : String(h.section ?? '—');
          lines.push(`| \`${_pkEsc(h.name)}\` | ${_pkEsc(secStr)} | ${_pkEsc(h.material)} | ${h.peakVmStress} | ${h.safetyFactor} | ${(h.peakUtilization * 100).toFixed(1)}% |`);
        }
      }
      const env = r.feaEnvelopes || r.fea.envelopes;
      if (env && Array.isArray(env.combos) && env.combos.length > 0) {
        const dispCol = unitMode === 'in_frac'
          ? 'Max Disp (in)'
          : (unitMode === 'both' ? 'Max Disp (mm / in)' : 'Max Disp (mm)');
        lines.push('');
        lines.push('### Load Combination Envelopes');
        lines.push('');
        lines.push(`| Load Combo | ${dispCol} | Peak σvM (MPa) | Min Yield SF | Min Buckling SF | Gov. Stress Member |`);
        lines.push('| --- | ---: | ---: | ---: | ---: | --- |');
        for (const c of env.combos) {
          const star = c.name === env.governingStressCombo ? ' ★' : '';
          const bsfStr = (c.minBucklingSF >= 999 && !c.governingBucklingMember)
            ? 'N/A (no compression)'
            : (c.minBucklingSF >= 999 && c.governingBucklingMember
              ? `≥999 (\`${_pkEsc(c.governingBucklingMember)}\`)`
              : `${c.minBucklingSF.toFixed(2)}${c.governingBucklingMember ? ` (\`${_pkEsc(c.governingBucklingMember)}\`)` : ''}`);
          lines.push(`| \`${_pkEsc(c.name)}\`${star} | ${fmtDisp(c.maxDisp, true)} | ${c.maxVmStress.toFixed(2)} | ${c.minSafetyFactor.toFixed(2)} | ${bsfStr} | \`${_pkEsc(c.governingStressMember || '—')}\` |`);
        }
      }
      const bk = r.feaBuckling || r.fea.buckling;
      if (bk && Array.isArray(bk.members)) {
        const compressed = bk.members
          .filter((m) => m && Number(m.pCompN ?? m.pComp ?? 0) > 1e-9)
          .sort((a, b) => (
            (Number(a.bucklingSF ?? Infinity) - Number(b.bucklingSF ?? Infinity))
            || String(a.name ?? '').localeCompare(String(b.name ?? ''))
          ));
        if (compressed.length > 0) {
          const maxRows = 24;
          lines.push('');
          lines.push('### Euler Buckling Check (All Compressed Members)');
          lines.push('');
          if (env?.combos?.length) {
            lines.push('Each member uses its highest compression across all load combinations. The star above marks peak stress.');
            lines.push('');
          }
          lines.push('| Member | K_eff | KL/r | P_comp (N) | P_cr (N) | Buckling SF | Axis |');
          lines.push('| --- | ---: | ---: | ---: | ---: | ---: | :---: |');
          for (const m of compressed.slice(0, maxRows)) {
            const pComp = Number(m.pCompN ?? m.pComp ?? 0);
            const pCrRaw = m.pCrN ?? m.pCr;
            const kEffStr = _pkIsNum(m.kEff)
              ? ((_pkIsNum(m.ky) && _pkIsNum(m.kz) && Math.abs(Number(m.ky) - Number(m.kz)) > 1e-3)
                ? `${Number(m.kEff).toFixed(2)} (y:${Number(m.ky).toFixed(2)}/z:${Number(m.kz).toFixed(2)})`
                : Number(m.kEff).toFixed(2))
              : '—';
            const slendStr = _pkIsNum(m.slenderness) ? Number(m.slenderness).toFixed(1) : '—';
            const pCrStr = _pkIsNum(pCrRaw) ? Number(pCrRaw).toFixed(1) : '—';
            const sfStr = _pkIsNum(m.bucklingSF)
              ? (Number(m.bucklingSF) >= 999 ? '≥999' : Number(m.bucklingSF).toFixed(2))
              : '—';
            const axisStr = _pkEsc(m.critAxis || m.axis || '—');
            lines.push(`| \`${_pkEsc(m.name || '—')}\` | ${kEffStr} | ${slendStr} | ${pComp.toFixed(1)} | ${pCrStr} | ${sfStr} | ${axisStr} |`);
          }
          if (compressed.length > maxRows) {
            const omitted = compressed.length - maxRows;
            lines.push('');
            lines.push(`*Showing lowest ${maxRows} of ${compressed.length} compressed members sorted by ascending Buckling SF (${omitted} additional member${omitted === 1 ? '' : 's'} omitted).*`);
          }
        }
      }
      const joints = r.feaJoints || r.fea.joints;
      if (joints && Array.isArray(joints.joints) && joints.joints.length > 0) {
        const hasComboCol = joints.joints.some((jt) => Boolean(jt.governingCombo));
        const hasSpecCol = joints.joints.some((jt) => (
          jt.legMm !== undefined || jt.diaMm !== undefined || _pkIsNum(jt.plateThickMm) || _pkIsNum(jt.minConnectedWallMm) || _pkIsNum(jt.embedMm)
        ));
        const hasShearCol = joints.joints.some((jt) => _pkIsNum(jt.shearStressMpa));
        const hasPlateThick = joints.joints.some((jt) => _pkIsNum(jt.plateThickMm));
        const hasMinWall = joints.joints.some((jt) => _pkIsNum(jt.minConnectedWallMm));
        const hasWeld = joints.joints.some((jt) => jt.type === 'weld');
        const hasPin = joints.joints.some((jt) => jt.type === 'pin');
        const hasWood = joints.joints.some((jt) => jt.type === 'wood_screw' || jt.type === 'lag_bolt' || jt.type === 'pocket_screw' || jt.type === 'pocket_hole');
        const hasPocket = joints.joints.some((jt) => jt.type === 'pocket_screw' || jt.type === 'pocket_hole');
        const hasMdf = joints.joints.some((jt) => jt.compositeDerate?.material === 'mdf');
        const hasProhibited = joints.joints.some((jt) => Boolean(jt.prohibited));
        const fmtStress = (v) => {
          const n = Number(v);
          if (!Number.isFinite(n)) return '—';
          if (Math.abs(n) > 0 && Math.abs(n) < 0.05) return n.toFixed(3);
          if (Math.abs(n) > 0 && Math.abs(n) < 1.0) return n.toFixed(2);
          return n.toFixed(1);
        };
        lines.push('');
        lines.push(hasWood
          ? '### Joint Checks (Weld Throat / Bolt, Pin & Wood/Pocket Fasteners)'
          : '### Joint Checks (Weld Throat / Bolt & Pin Shear / Bearing)');
        lines.push('');
        const cols = ['Joint', 'Type', 'Mode'];
        const align = ['---', '---', '---'];
        if (hasSpecCol) { cols.push('Spec'); align.push('---'); }
        if (hasComboCol) { cols.push('Combo'); align.push('---'); }
        cols.push('Demand (MPa)', 'Capacity (MPa)');
        align.push('---:', '---:');
        if (hasShearCol) { cols.push('Shear (MPa)'); align.push('---:'); }
        cols.push('Util', 'SF');
        align.push('---:', '---:');
        lines.push(`| ${cols.join(' | ')} |`);
        lines.push(`| ${align.join(' | ')} |`);
        for (const jt of joints.joints) {
          const row = [`\`${_pkEsc(jt.label)}\``, jt.type, jt.mode];
          if (hasSpecCol) {
            const specParts = [];
            if (jt.type === 'weld' && jt.legMm !== undefined) {
              specParts.push(`${fmtSmallDim(jt.legMm)} ${jt.pattern || 'all_around'}${jt.weldGrade ? ` ${jt.weldGrade}` : ''}`);
            } else if (jt.type === 'bolt' && jt.diaMm !== undefined) {
              specParts.push(`${jt.count || 1}×Ø${fmtSmallDim(jt.diaMm)} ${jt.grade || ''}`.trim());
            } else if (jt.type === 'pin' && jt.diaMm !== undefined) {
              const spTxt = _pkIsNum(jt.shearPlanes) ? ` (${jt.shearPlanes}-shear)` : '';
              specParts.push(`${jt.count || 1}×Ø${fmtSmallDim(jt.diaMm)} pin${spTxt}${jt.grade ? ` ${jt.grade}` : ''}`.trim());
            } else if ((jt.type === 'pocket_screw' || jt.type === 'pocket_hole' || jt.type === 'wood_screw' || jt.type === 'lag_bolt') && jt.diaMm !== undefined) {
              const kindLbl = (jt.type === 'pocket_screw' || jt.type === 'pocket_hole')
                ? 'pocket'
                : (jt.type === 'lag_bolt' ? 'lag' : 'screw');
              specParts.push(`${jt.count || 1}×Ø${fmtSmallDim(jt.diaMm)} ${kindLbl}`);
              if (_pkIsNum(jt.embedMm)) {
                const effNote = _pkIsNum(jt.effectiveEmbedMm) ? ` (clamped ${fmtSmallDim(jt.effectiveEmbedMm)})` : '';
                specParts.push(`embed ${fmtSmallDim(jt.embedMm)}${effNote}`);
              }
              if (_pkIsNum(jt.woodSg)) specParts.push(`SG ${Number(jt.woodSg).toFixed(2)}`);
              if (jt.prohibited) specParts.push(jt.mode === 'prohibited_non_wood' ? 'PROHIBITED (NON-WOOD)' : 'PROHIBITED (MDF)');
              else if (jt.compositeDerate?.material === 'mdf') specParts.push('MDF derate');
            }
            if (_pkIsNum(jt.plateThickMm)) specParts.push(`plate ${fmtSmallDim(Number(jt.plateThickMm))}`);
            if (_pkIsNum(jt.minConnectedWallMm)) specParts.push(`min wall ${fmtWallDim(jt.minConnectedWallMm)}`);
            row.push(_pkEsc(specParts.length > 0 ? specParts.join(', ') : '—'));
          }
          if (hasComboCol) row.push(`\`${_pkEsc(jt.governingCombo || '—')}\``);
          row.push(fmtStress(jt.demandMpa), fmtStress(jt.capacityMpa));
          if (hasShearCol) row.push(_pkIsNum(jt.shearStressMpa) ? fmtStress(jt.shearStressMpa) : '—');
          row.push(jt.prohibited ? 'PROHIBITED' : `${(jt.utilization * 100).toFixed(1)}%`, jt.prohibited ? '0.00' : formatCompared(jt.safetyFactor, jointSfLimit));
          lines.push(`| ${row.join(' | ')} |`);
        }
        const notes = [];
        if (hasWeld) {
          notes.push('Weld capacity uses AWS D1.1 nominal throat strength (`0.6·FEXX`) without LRFD φ; `minJointSF` acts as the ASD safety factor Ω.');
        }
        if (hasWood) {
          notes.push('Wood fasteners use NDS Table 12.2B withdrawal (Table 12.2A for `lag_bolt`), NDS Section 12.3.1 Yield Limit lateral `Z`, bending-moment prying, and combined tension+shear interaction.');
        }
        if (hasPocket) {
          notes.push('Pocket-hole joints (`pocket_screw`) are derated `0.55×` withdrawal / `0.65×` lateral with `15°` shear-to-withdrawal coupling; treat as non-structural angled joinery.');
        }
        if (hasProhibited && joints.joints.some((jt) => jt.prohibited && jt.mode !== 'prohibited_non_wood')) {
          notes.push('Pocket screws are prohibited in MDF (`prohibited_mdf`, SF = 0); switch material to Baltic birch plywood / solid wood or use dadoes, cleats, or straight screws.');
        }
        if (joints.joints.some((jt) => jt.prohibited && jt.mode === 'prohibited_non_wood')) {
          notes.push('Wood/pocket screws are prohibited in non-wood materials (`prohibited_non_wood`, SF = 0); use bolts, welds, pins, or material-appropriate inserts/anchors.');
        }
        if (hasMdf) {
          notes.push('MDF applies an additional composite fastener derate (`0.30×` withdrawal / `0.40×` lateral).');
        }
        if (hasPlateThick || hasMinWall) {
          notes.push('Connected member minimum wall thickness (`minConnectedWallMm`) and plate thickness (`plateThickMm`) are listed in Spec when present.');
        }
        if (hasShearCol) {
          notes.push(`${hasPin ? 'Bolt/pin/joint' : 'Bolt/joint'} shear stress (\`shearStressMpa\`) is shown separately in Shear (MPa).`);
        }
        if (notes.length > 0) {
          lines.push('');
          lines.push(`*${notes.join(' ')}*`);
        }
      }
    } else {
      lines.push(`- **Solve Status:** \`${r.fea.status || 'FAILED'}\` — ${_pkEsc(r.fea.diagnostic?.hint || 'Check supports and sections.')}`);
    }
    lines.push('');
  }

  // Mechanism Poses
  const poseSource = (r.poseSummary && typeof r.poseSummary === 'object' && Object.keys(r.poseSummary).length > 0)
    ? r.poseSummary
    : ((r.poses && typeof r.poses === 'object' && Object.keys(r.poses).length > 0) ? r.poses : null);
  if (poseSource) {
    const poseEntries = Object.entries(poseSource);
    const hasLinkages = poseEntries.some(([, pInfo]) => (
      (Array.isArray(pInfo?.linkages) && pInfo.linkages.length > 0)
      || (Array.isArray(pInfo?.strokeViolations) && pInfo.strokeViolations.length > 0)
    ));
    const poseDimCol = unitMode === 'in_frac' ? 'Dimensions (in)' : (unitMode === 'both' ? 'Dimensions' : 'Dimensions (mm)');
    lines.push('## Mechanism Poses');
    lines.push('');
    const pCols = ['Pose', poseDimCol, 'Interference Pairs'];
    const pAlign = ['---', '---', '---'];
    if (hasLinkages) { pCols.push('Linkages / Stroke'); pAlign.push('---'); }
    pCols.push('Status'); pAlign.push(':---:');
    lines.push(`| ${pCols.join(' | ')} |`);
    lines.push(`| ${pAlign.join(' | ')} |`);
    for (const [poseName, pInfo] of poseEntries) {
      const pObj = pInfo || {};
      const pInters = Array.isArray(pObj.interferences) ? pObj.interferences : [];
      const pInterCount = _pkIsNum(pObj.interferenceCount) ? Number(pObj.interferenceCount) : pInters.length;
      const sw = Array.isArray(pObj.sweepInterferences) ? pObj.sweepInterferences : [];
      const violations = Array.isArray(pObj.strokeViolations) ? pObj.strokeViolations : [];
      const sweepSteps = _pkIsNum(pObj.sweepSteps) ? Number(pObj.sweepSteps) : 0;
      const pOk = pObj.ok !== undefined
        ? Boolean(pObj.ok)
        : (pInterCount === 0 && sw.length === 0 && violations.length === 0);
      const pStatus = (pOk && pInterCount === 0 && sw.length === 0 && violations.length === 0) ? 'PASS' : 'CHECK';
      const pDims = (Array.isArray(pObj.sizeMm) && pObj.sizeMm.length === 3 && pObj.sizeMm.every(_pkIsNum))
        ? `${fmtLen(pObj.sizeMm[0])} × ${fmtLen(pObj.sizeMm[1])} × ${fmtLen(pObj.sizeMm[2])}`
        : fmtDimsStr(pObj.dimensionsMm);
      const fmtPairList = (arr) => {
        const valid = arr.filter((it) => it && (it.partA || it.partB));
        return valid.slice(0, 2).map((it) => `${it.partA}×${it.partB}`).join(', ') + (valid.length > 2 ? ', …' : '');
      };
      const swNote = (() => {
        if (sw.length === 0) return '';
        const firstT = _pkIsNum(sw[0]?.firstT) ? ` @ t=${Number(sw[0].firstT).toFixed(2)}` : '';
        const swPairs = fmtPairList(sw);
        return `${sw.length} mid-travel${firstT}${swPairs ? ` (${swPairs})` : ''}`;
      })();
      let interLabel;
      if (pInterCount === 0 && sw.length === 0) {
        interLabel = sweepSteps >= 2 ? `0 (Clear, ${sweepSteps}-step sweep)` : '0 (Clear)';
      } else if (pInterCount === 0) {
        interLabel = `0 end; ${swNote}`;
      } else {
        const endPairs = pInters.length > 0 ? fmtPairList(pInters) : '';
        interLabel = `${pInterCount}${endPairs ? ` (${endPairs})` : ''}${swNote ? `; ${swNote}` : ''}`;
      }
      const pRow = [`\`${_pkEsc(poseName)}\``, _pkEsc(pDims), _pkEsc(interLabel)];
      if (hasLinkages) {
        const lkList = Array.isArray(pObj.linkages) ? pObj.linkages : [];
        const fmtViolKind = (k) => (k === 'bottom_out' ? 'BOTTOM-OUT' : (k === 'over_stroke' ? 'OVER-STROKE' : String(k || 'LIMIT').toUpperCase().replace(/_/g, '-')));
        const lkParts = [];
        for (const lk of lkList) {
          const lkName = lk?.part || lk?.name || 'linkage';
          const lkViols = violations.filter((v) => v && v.part === lkName);
          const vLabels = Array.from(new Set(lkViols.map((v) => fmtViolKind(v.kind))));
          let stTxt = 'ok';
          if (vLabels.length > 0) stTxt = vLabels.join('/');
          else if (lk?.status === 'bottom_out' || lk?.status === 'over_stroke') stTxt = fmtViolKind(lk.status);
          else if (lk?.ok === false || lk?.inRange === false) stTxt = 'LIMIT';
          const minObs = _pkIsNum(lk?.minObservedMm) ? Number(lk.minObservedMm) : null;
          const maxObs = _pkIsNum(lk?.maxObservedMm) ? Number(lk.maxObservedMm) : null;
          if (minObs !== null && maxObs !== null) {
            lkParts.push(`${lkName}: ${fmtLen(minObs)}–${fmtLen(maxObs)} (${stTxt})`);
          } else if (_pkIsNum(lk?.lengthMm)) {
            lkParts.push(`${lkName}: ${fmtLen(lk.lengthMm)} (${stTxt})`);
          } else {
            lkParts.push(`${lkName}: ${stTxt}`);
          }
        }
        if (lkParts.length === 0 && violations.length > 0) {
          for (const v of violations) {
            const vName = v?.part || 'linkage';
            lkParts.push(`${vName}: ${fmtViolKind(v?.kind)}`);
          }
        }
        pRow.push(_pkEsc(lkParts.length > 0 ? lkParts.join('; ') : '—'));
      }
      pRow.push(pStatus);
      lines.push(`| ${pRow.join(' | ')} |`);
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

  // Tipping & Stability
  if (r.stability && typeof r.stability === 'object') {
    const st = r.stability;
    const stStatus = st.ok === false ? 'FAIL' : 'PASS';
    lines.push('## Tipping & Stability Check');
    lines.push('');
    lines.push(`- **Status:** ${stStatus}`);
    if (_pkIsNum(st.totalMassKg)) {
      const mk = Number(st.totalMassKg);
      lines.push(`- **Total Mass:** ${mk.toFixed(1)} kg (${(mk / 0.45359237).toFixed(0)} lb)`);
    }
    if (Array.isArray(st.cgMm) && st.cgMm.length === 3 && st.cgMm.every(_pkIsNum)) {
      lines.push(`- **CG Coordinates (X, Y, Z):** (${fmtLen(st.cgMm[0], 1)}, ${fmtLen(st.cgMm[1], 1)}, ${fmtLen(st.cgMm[2], 1)})`);
    }
    if (_pkIsNum(st.tippingForceN)) {
      const tf = Number(st.tippingForceN);
      lines.push(`- **Tipping Force:** ${tf.toFixed(1)} N (${(tf / 4.4482216).toFixed(1)} lbf)`);
    }
    if (_pkIsNum(st.heightYMm)) {
      lines.push(`- **Height:** ${fmtLen(st.heightYMm, 1)}`);
    }
    if (_pkIsNum(st.minTippingSF)) {
      const sfVal = Number(st.minTippingSF);
      const noTipDemand = !st.hasHorizontalDemand && st.tippingForceN === 0 && st.cgInsideSupport !== false;
      const sfStr = (noTipDemand && sfVal >= 998.5)
        ? 'N/A (no horizontal demand)'
        : (sfVal >= 998.5 ? '>999' : sfVal.toFixed(2));
      const tgtStr = (!noTipDemand && _pkIsNum(st.minTippingSFTarget)) ? ` (target ≥ ${Number(st.minTippingSFTarget).toFixed(2)})` : '';
      lines.push(`- **Min Tipping SF:** ${sfStr}${tgtStr}`);
    }
    if (st.governingDirection !== undefined && st.governingDirection !== null) {
      const dirStr = Array.isArray(st.governingDirection)
        ? `[${st.governingDirection.map((v) => (_pkIsNum(v) ? Number(v).toFixed(2) : v)).join(', ')}]`
        : String(st.governingDirection);
      lines.push(`- **Governing Direction:** \`${_pkEsc(dirStr)}\``);
    }
    if (_pkIsNum(st.minSlidingSF)) {
      lines.push(`- **Foot Friction (μ):** ${st.footFrictionMu ?? '—'} · **Sliding Force:** ${Number(st.slidingForceN ?? 0).toFixed(2)} N · **Max Static Friction:** ${Number(st.maxStaticFrictionN ?? 0).toFixed(2)} N`);
      lines.push(`- **Min Sliding SF:** ${Number(st.minSlidingSF) >= 998.5 ? '>999' : Number(st.minSlidingSF).toFixed(2)} (target ≥ ${Number(st.minSlidingSFTarget ?? 1.5).toFixed(2)}) — ${st.slidingOk === false ? 'FAIL' : 'PASS'}`);
    }
    lines.push('');
  }

  // Mechanism Hold & Backdrive Margin
  if (r.mechanismHold && typeof r.mechanismHold === 'object') {
    const mh = r.mechanismHold;
    lines.push('## Mechanism Hold & Backdrive Margin');
    lines.push('');
    lines.push(`- **Load Mass:** ${Number(mh.loadMassKg ?? 0).toFixed(3)} kg · **Pitch Radius:** ${fmtLen(mh.pitchRadiusMm, 2)}`);
    lines.push(`- **Backdrive Torque:** ${Number(mh.backdriveTorqueNm ?? 0).toFixed(4)} N·m · **Hold Torque:** ${Number(mh.holdTorqueNm ?? 0).toFixed(4)} N·m`);
    lines.push(`- **Hold Margin (SF):** ${Number(mh.holdSF ?? 0).toFixed(2)}× nominal${_pkIsNum(mh.holdSfSlick) ? ` (${Number(mh.holdSfSlick).toFixed(2)}× if slick @ ${mh.slickFactor ?? 0.7}×)` : ''} (target ≥ ${Number(mh.minHoldSF ?? 1.3).toFixed(2)}×) — ${mh.ok === false ? 'WARN/FAIL' : 'PASS'}`);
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

  // Print Bed Layout
  const pb = opts.printBed ?? r.printBed;
  if (pb && typeof pb === 'object') {
    lines.push('## Print Bed Layout');
    lines.push('');
    const bedParts = [];
    if (_pkIsNum(pb.bedW) && _pkIsNum(pb.bedD)) {
      bedParts.push(`**Bed Size:** ${fmtLen(pb.bedW)} × ${fmtLen(pb.bedD)}`);
    }
    if (_pkIsNum(pb.platesUsed)) {
      bedParts.push(`**Plates Used:** ${pb.platesUsed}${pb.fitsSinglePlate === false ? ' (multi-plate)' : ''}`);
    }
    if (pb.packingMode) bedParts.push(`**Packing:** \`${_pkEsc(pb.packingMode)}\``);
    if (bedParts.length > 0) lines.push(`- ${bedParts.join(' · ')}`);
    const pls = Array.isArray(pb.placements) ? pb.placements : [];
    if (pls.some((p) => Boolean(p?.flipped))) {
      lines.push('- *Flip-lid / auto-orient guidance: parts marked **Yes (flip flat-side down)** are flipped upside-down onto their largest flat face to reduce overhangs and supports.*');
    }
    if (pls.length > 0) {
      const hasContact = pls.some((p) => _pkIsNum(p?.orientation?.bedContactAreaMm2 ?? p?.bedContactAreaMm2));
      lines.push('');
      const cols = ['Part', 'Plate', 'Pos X, Z (mm)', 'Rot (°)', 'Flipped'];
      const align = ['---', '---:', '---:', '---:', ':---:'];
      if (hasContact) { cols.push('Bed Contact (mm²)'); align.push('---:'); }
      lines.push(`| ${cols.join(' | ')} |`);
      lines.push(`| ${align.join(' | ')} |`);
      for (const p of pls) {
        const plateNum = p.plateNumber ?? (_pkIsNum(p.plate) ? Number(p.plate) + 1 : 1);
        const posStr = (_pkIsNum(p.x) && _pkIsNum(p.z))
          ? `${Number(p.x).toFixed(1)}, ${Number(p.z).toFixed(1)}`
          : '—';
        const rotDeg = _pkIsNum(p.rotDeg) ? Number(p.rotDeg) : (p.rotated ? 90 : 0);
        const row = [
          `\`${_pkEsc(p.name || p.label || 'part')}\``,
          String(plateNum),
          posStr,
          `${rotDeg}°`,
          p.flipped ? 'Yes (flip flat-side down)' : 'No',
        ];
        if (hasContact) {
          const area = p?.orientation?.bedContactAreaMm2 ?? p?.bedContactAreaMm2;
          row.push(_pkIsNum(area) ? Number(area).toFixed(1) : '—');
        }
        lines.push(`| ${row.join(' | ')} |`);
      }
    }
    lines.push('');
  }

  // 2.5D Print Slice Estimate
  const sl = opts.sliceSummary ?? r.sliceSummary;
  if (sl && typeof sl === 'object') {
    lines.push('## 3D Print Slice Estimate (2.5D)');
    lines.push('');
    if (sl.source) lines.push(`- **Geometry:** ${sl.source === 'printBed' ? 'Packed print bed' : 'Assembly'}`);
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
  let cl = (r.cutList && Array.isArray(r.cutList.sticks) && r.cutList.sticks.length > 0)
    ? r.cutList
    : null;
  const clBySecEntries = (r.cutListsBySection && typeof r.cutListsBySection === 'object')
    ? Object.entries(r.cutListsBySection).filter(([, scl]) => scl && Array.isArray(scl.sticks) && scl.sticks.length > 0)
    : [];
  if (!cl && clBySecEntries.length > 0) {
    const sticks = [];
    let totalStockLen = 0;
    let totalUsedLen = 0;
    let maxEndTrim = 0;
    let kerfVal = Number.isFinite(Number(r.cutList?.kerf)) ? Number(r.cutList.kerf) : null;
    let firstStockLen = null;
    for (const [sec, scl] of clBySecEntries) {
      if (kerfVal === null && Number.isFinite(Number(scl.kerf))) kerfVal = Number(scl.kerf);
      if (firstStockLen === null && Number.isFinite(Number(scl.stockLen))) firstStockLen = Number(scl.stockLen);
      if (_pkIsNum(scl.endTrim)) maxEndTrim = Math.max(maxEndTrim, Number(scl.endTrim));
      const secStockLen = Number(scl.stockLen) || 0;
      totalStockLen += Number.isFinite(Number(scl.totalStockLen))
        ? Number(scl.totalStockLen)
        : scl.sticks.length * secStockLen;
      totalUsedLen += Number.isFinite(Number(scl.totalUsedLen))
        ? Number(scl.totalUsedLen)
        : scl.sticks.reduce((a, st) => a + (st.cuts || []).reduce((ca, c) => ca + (Number(c.length) || 0), 0), 0);
      for (const st of scl.sticks) {
        sticks.push({
          ...st,
          stick: sticks.length + 1,
          section: st.section ? String(st.section) : sec,
        });
      }
    }
    cl = {
      sticks,
      sticksUsed: sticks.length,
      wastePct: totalStockLen > 0 ? Math.max(0, ((totalStockLen - totalUsedLen) / totalStockLen) * 100) : 0,
      kerf: kerfVal ?? 3.2,
      stockLen: firstStockLen ?? (sticks[0]?.stockLen || 0),
      ...(maxEndTrim > 0 ? { endTrim: maxEndTrim } : {}),
      isCenterline: Boolean(r.cutList?.isCenterline) || clBySecEntries.some(([, scl]) => scl.isCenterline === true),
    };
  }
  if (cl && Array.isArray(cl.sticks) && cl.sticks.length > 0) {
    const clKerfStr = unitMode
      ? formatLength(cl.kerf, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 3 })
      : `${cl.kerf} mm`;
    lines.push(`## 1D Stock Cut-List (${cl.sticksUsed} sticks · ${cl.wastePct.toFixed(1)}% waste @ ${clKerfStr} kerf)`);
    lines.push('');
    const clTrimNote = (_pkIsNum(cl.endTrim) && Number(cl.endTrim) > 0)
      ? ` · End trim: ${fmtLen(cl.endTrim, 1)}`
      : '';
    const secStockEntries = (r.cutListsBySection && typeof r.cutListsBySection === 'object')
      ? Object.entries(r.cutListsBySection).filter(([, scl]) => scl && _pkIsNum(scl.stockLen))
      : [];
    const distinctStockLens = new Set(secStockEntries.map(([, scl]) => Math.round(Number(scl.stockLen) * 100) / 100));
    const stockLenLabel = distinctStockLens.size > 1
      ? secStockEntries.map(([sec, scl]) => `${_pkEsc(sec)}: ${fmtLen(scl.stockLen)}`).join(' · ')
      : fmtLen(cl.stockLen);
    lines.push(`Stock length: ${stockLenLabel}${clTrimNote}`);
    if (cl.isCenterline === true) {
      lines.push('*Lengths are node-to-node centerlines; deduct half-width or add cope/miter allowance at intersecting joints.*');
    }
    lines.push('');
    const cutGroups = new Map();
    let clHasSection = false;
    let clHasMiter = false;
    for (const st of cl.sticks) {
      const sec = st.section ? String(st.section) : '';
      if (sec) clHasSection = true;
      for (const c of (st.cuts || [])) {
        const len = Number(c.length);
        if (!Number.isFinite(len)) continue;
        const ms = Number(c.miterStart || 0) || 0;
        const me = Number(c.miterEnd || 0) || 0;
        if (ms !== 0 || me !== 0) clHasMiter = true;
        const key = `${sec}\0${Math.round(len * 10)}\0${ms}\0${me}`;
        let g = cutGroups.get(key);
        if (!g) {
          g = { section: sec, lengthMm: len, miterStart: ms, miterEnd: me, qty: 0, labelCounts: new Map() };
          cutGroups.set(key, g);
        }
        g.qty += 1;
        const lbl = String(c.label ?? '').trim() || 'cut';
        g.labelCounts.set(lbl, (g.labelCounts.get(lbl) || 0) + 1);
      }
    }
    if (cutGroups.size > 0) {
      const sortedGroups = Array.from(cutGroups.values()).sort((a, b) => (
        (b.qty - a.qty)
        || (b.lengthMm - a.lengthMm)
        || a.section.localeCompare(b.section)
        || (a.miterStart - b.miterStart)
        || (a.miterEnd - b.miterEnd)
      ));
      const cbCols = ['Qty', 'Length'];
      const cbAlign = ['---:', '---:'];
      if (clHasSection) { cbCols.push('Section'); cbAlign.push('---'); }
      if (clHasMiter) { cbCols.push('Miter'); cbAlign.push('---'); }
      cbCols.push('Parts'); cbAlign.push('---');
      lines.push('### Batch Stop-Block Cut Summary');
      lines.push('');
      lines.push(`| ${cbCols.join(' | ')} |`);
      lines.push(`| ${cbAlign.join(' | ')} |`);
      for (const g of sortedGroups) {
        const gLenStr = unitMode ? fmtLen(g.lengthMm) : `${Math.round(g.lengthMm)} mm`;
        const partEntries = Array.from(g.labelCounts.entries());
        const maxLabels = 6;
        const shownParts = partEntries.slice(0, maxLabels).map(([lbl, cnt]) => (cnt > 1 ? `${lbl} ×${cnt}` : lbl));
        if (partEntries.length > maxLabels) {
          shownParts.push(`+${partEntries.length - maxLabels} more`);
        }
        const cbRow = [String(g.qty), _pkEsc(gLenStr)];
        if (clHasSection) cbRow.push(_pkEsc(g.section || '—'));
        if (clHasMiter) cbRow.push(_pkEsc((g.miterStart || g.miterEnd) ? `${g.miterStart}°/${g.miterEnd}°` : '0°/0°'));
        cbRow.push(_pkEsc(shownParts.join(', ')));
        lines.push(`| ${cbRow.join(' | ')} |`);
      }
      lines.push('');
    }
    lines.push('### Stick-by-Stick Cut Plan');
    lines.push('');
    for (const st of cl.sticks) {
      const secTag = st.section ? ` [${st.section}]` : '';
      const cutsStr = (st.cuts || []).map((c) => {
        const mit = (c.miterStart || c.miterEnd) ? ` [${c.miterStart || 0}°/${c.miterEnd || 0}°]` : '';
        return `${c.label}: ${unitMode ? fmtLen(c.length) : `${Math.round(c.length)} mm`}${mit}`;
      }).join(' · ');
      const remStr = unitMode ? fmtLen(st.rem) : `${Math.round(st.rem)} mm`;
      lines.push(`- **Stick #${st.stick}${secTag}** (rem ${remStr}): ${cutsStr}`);
    }
    lines.push('');
  }

  // 2D Sheet-Goods Nesting
  if (r.sheetNest && Array.isArray(r.sheetNest.sheets) && r.sheetNest.sheets.length > 0) {
    const sn = r.sheetNest;
    lines.push(`## 2D Sheet-Goods Nesting (${sn.sheetsUsed} sheet${sn.sheetsUsed === 1 ? '' : 's'} · ${sn.wastePct.toFixed(1)}% waste)`);
    lines.push('');
    const isDiffGap = r.cutList && Number.isFinite(r.cutList.kerf) && Math.abs(Number(sn.kerf) - Number(r.cutList.kerf)) > 1e-6;
    const snKerfStr = unitMode
      ? formatLength(sn.kerf, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 3 })
      : `${sn.kerf} mm`;
    const isSpacingLabel = sn.packingMode === 'polygon' || isDiffGap;
    const gapLabel = isSpacingLabel
      ? `Part spacing: ${snKerfStr}${isDiffGap ? ' *(Sheet Gap: differs from 1D saw kerf)*' : ''}`
      : `Kerf: ${snKerfStr}`;
    const marginStr = unitMode
      ? formatLength(sn.margin, { units: unitMode, fractionDenom: fracDenom, decimalsMm: 1 })
      : `${sn.margin} mm`;
    lines.push(`Sheet size: ${fmtLen(sn.sheetW)} × ${fmtLen(sn.sheetH)} · ${gapLabel} · Margin: ${marginStr}`);
    if (r.dxfExportMeta && typeof r.dxfExportMeta === 'object') {
      const m = r.dxfExportMeta;
      const dxfParts = [`kerf=${m.kerf ?? 0} mm`, `toolRadius=${m.toolRadius ?? 0} mm`, `dogbone=${m.dogbone || 'none'}`];
      if (Number.isFinite(m.clearGapMm)) dxfParts.push(`clearGap=${m.clearGapMm} mm`);
      if (Number.isFinite(m.minRecommendedGapMm)) dxfParts.push(`minRecGap=${m.minRecommendedGapMm} mm`);
      lines.push(`- **DXF Toolpath:** ${dxfParts.join(' · ')}`);
    }
    lines.push('');
    const snXCol = unitMode === 'in_frac' ? 'X (in)' : (unitMode === 'both' ? 'X' : 'X (mm)');
    const snYCol = unitMode === 'in_frac' ? 'Y (in)' : (unitMode === 'both' ? 'Y' : 'Y (mm)');
    const snWHCol = unitMode === 'in_frac' ? 'W × H (in)' : (unitMode === 'both' ? 'W × H' : 'W × H (mm)');
    for (const sh of sn.sheets) {
      lines.push(`### Sheet #${sh.sheet} (${sh.wastePct.toFixed(1)}% waste)`);
      lines.push('');
      lines.push(`| Part | ${snXCol} | ${snYCol} | ${snWHCol} | Rotated |`);
      lines.push('| --- | ---: | ---: | --- | :---: |');
      for (const p of (sh.placements || [])) {
        const px = unitMode === 'in_frac'
          ? formatInchesFrac(p.x, fracDenom)
          : (unitMode === 'both' ? `${p.x.toFixed(1)} mm (${formatInchesFrac(p.x, fracDenom)})` : p.x.toFixed(1));
        const py = unitMode === 'in_frac'
          ? formatInchesFrac(p.y, fracDenom)
          : (unitMode === 'both' ? `${p.y.toFixed(1)} mm (${formatInchesFrac(p.y, fracDenom)})` : p.y.toFixed(1));
        const pwh = fmtPair(p.width, p.height, 1);
        lines.push(`| ${_pkEsc(p.label)} | ${px} | ${py} | ${pwh} | ${p.rotated ? 'Yes' : 'No'} |`);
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

  // Hardware & Purchased Parts BOM (COTS / component pack rollup)
  if (Array.isArray(r.hardwareBom?.items) && r.hardwareBom.items.length > 0) {
    lines.push('## Hardware & Purchased Parts BOM');
    lines.push('');
    lines.push('| Part | Needed | Buy | Est. Cost | Vendor / SKU | Notes |');
    lines.push('| --- | ---: | --- | ---: | --- | --- |');
    let hasAnyPrice = false;
    for (const item of r.hardwareBom.items) {
      if (!item || typeof item !== 'object') continue;
      const partName = _pkEsc(item.title || item.presetId || item.id || item.key || 'Part');
      const needed = _pkEsc(item.neededQty ?? 1);
      const buy = _pkEsc(item.buySummary || `${item.neededQty ?? 1} ea`);
      const hasLinePrice = item.lineTotalUsd !== null && item.lineTotalUsd !== undefined && Number.isFinite(Number(item.lineTotalUsd));
      if (hasLinePrice) hasAnyPrice = true;
      const cost = hasLinePrice ? `$${Number(item.lineTotalUsd).toFixed(2)}` : '—';
      const rawUrl = (typeof item.url === 'string' && item.url.trim())
        ? item.url.trim().replace(/\|/g, '%7C').replace(/\)/g, '%29').replace(/\r?\n/g, '')
        : '';
      const vendorLabel = item.vendor && item.sku
        ? `${item.vendor} (${item.sku})`
        : (item.vendor || item.sku || '');
      const vendorCell = vendorLabel
        ? (rawUrl ? `[${_pkEsc(vendorLabel)}](${rawUrl})` : _pkEsc(vendorLabel))
        : (rawUrl ? `[Link](${rawUrl})` : '—');
      const noteParts = [];
      if (item.includedHardware) noteParts.push(`Includes: ${item.includedHardware}`);
      if (item.note) noteParts.push(item.note);
      const notesCell = noteParts.length > 0 ? _pkEsc(noteParts.join(' · ')) : '—';
      lines.push(`| ${partName} | ${needed} | ${buy} | ${cost} | ${vendorCell} | ${notesCell} |`);
    }
    lines.push('');
    if (hasAnyPrice && r.hardwareBom.totalUsd !== null && r.hardwareBom.totalUsd !== undefined && Number.isFinite(Number(r.hardwareBom.totalUsd))) {
      lines.push(`**Estimated Purchased Hardware Subtotal:** $${Number(r.hardwareBom.totalUsd).toFixed(2)}`);
    } else {
      lines.push('**Estimated Purchased Hardware Subtotal:** —');
    }
    lines.push('');
  }

  // Unified Shopping List (Hardware designations + color-grouped filament + consumables)
  const slBuy = r.shoppingList;
  if (slBuy && typeof slBuy === 'object' && ((slBuy.hardware?.length || 0) + (slBuy.filament?.length || 0) + (slBuy.consumables?.length || 0)) > 0) {
    lines.push('## Shopping List (Buy)');
    lines.push('');
    for (const h of (slBuy.hardware || [])) {
      lines.push(`- [ ] ${_pkEsc(h.line)}`);
    }
    for (const f of (slBuy.filament || [])) {
      lines.push(`- [ ] ${_pkEsc(f.line)}${f.massSource === 'sliced' ? ' *(sliced)*' : ''}`);
    }
    for (const c of (slBuy.consumables || [])) {
      lines.push(`- [ ] ${_pkEsc(c.line)}`);
    }
    lines.push('');
    if (slBuy.tools?.all?.length) {
      lines.push('## Tools Required');
      lines.push('');
      for (const t of slBuy.tools.all) lines.push(`- [ ] ${_pkEsc(t)}`);
      lines.push('');
    }
  }

  // Parameter Validity Bounds
  if (Array.isArray(r.buildPlan?.inputChecks) && r.buildPlan.inputChecks.length > 0) {
    lines.push('## Parameter Validity Bounds');
    lines.push('');
    lines.push('| Guardrail | Actual | Status |');
    lines.push('| --- | ---: | :---: |');
    for (const ic of r.buildPlan.inputChecks) {
      const stStr = ic.ok === true ? 'PASS' : (ic.ok === false ? 'OUT OF RANGE' : 'INFO');
      lines.push(`| \`${_pkEsc(ic.expr)}\` | ${_pkEsc(ic.actual ?? '—')} | ${stStr} |`);
    }
    lines.push('');
  }

  // Step-by-Step Assembly Guide
  if (Array.isArray(r.buildPlan?.steps) && r.buildPlan.steps.length > 0) {
    lines.push(`## Step-by-Step Assembly Guide (${r.buildPlan.steps.length} Steps)`);
    lines.push('');
    for (const st of r.buildPlan.steps) {
      lines.push(`${st.number}. **${_pkEsc(st.title)}** — ${_pkEsc(st.summary || '')}`);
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
    lines.push(JSON.stringify(_pkCompactSpec(spec), null, 2));
    lines.push('```');
    lines.push('');
  }

  return lines.join('\n');
}

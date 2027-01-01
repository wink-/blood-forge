// Zero-dependency codemode script normalizer & semantic report differ for AI agents.

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

/**
 * Normalizes an ESM codemode script (stripping top-level imports, CLI footers, and export keywords)
 * so it can execute cleanly inside Node `--eval` or the browser WebGPU Studio.
 */
export function normalizeCodemodeScript(source) {
  let code = String(source ?? '');
  // Strip CLI self-run footer (`if (import.meta.url ...`)
  code = code.replace(/^[ \t]*if\s*\(\s*import\.meta\.url[\s\S]*$/m, '');
  // Strip multi-line and single-line ES imports (with or without trailing semicolon)
  code = code.replace(/^[ \t]*import\s+(?:[\s\S]*?\s+from\s+)?['"][^'"]+['"];?\s*$/gm, '');
  // Strip re-export / named export lists
  code = code.replace(/^[ \t]*export\s+\{[^}]*\}\s*(?:from\s+['"][^'"]+['"])?;?\s*$/gm, '');
  // Rewrite export default functions into a known local binding
  code = code.replace(/^[ \t]*export\s+default\s+async\s+function(?:\s+[A-Za-z0-9_$]+)?\s*\(/gm, 'const __bf_default_build = async function(');
  code = code.replace(/^[ \t]*export\s+default\s+function(?:\s+[A-Za-z0-9_$]+)?\s*\(/gm, 'const __bf_default_build = function(');
  // Rewrite export const/let/var/function/class declarations to plain local bindings
  code = code.replace(/^[ \t]*export\s+(const|let|var)\s+meta\b/gm, '$1 meta');
  code = code.replace(/^[ \t]*export\s+(async\s+function|function)\s+build\b/gm, '$1 build');
  code = code.replace(/^[ \t]*export\s+(?=(?:async\s+)?function\b|(?:const|let|var|class)\b)/gm, '');
  return code;
}

/**
 * Compiles and evaluates a codemode script via AsyncFunction('forge', 'params', ...).
 * Returns `{ meta, build, directResult }` so callers can handle both module-style scripts
 * (`export const meta; export async function build(forge, params)`) and inline `--eval` bodies.
 */
export async function compileCodemodeScript(source, forge, params = {}) {
  const code = normalizeCodemodeScript(source);
  const tail = `
const __bf_meta = (typeof meta !== 'undefined' && meta && typeof meta === 'object') ? meta : null;
const __bf_build = (typeof build === 'function')
  ? build
  : (typeof __bf_default_build === 'function' ? __bf_default_build : null);
return { __bf_is_module__: true, meta: __bf_meta, build: __bf_build };
`;
  const fn = new AsyncFunction('forge', 'params', `${code}\n${tail}`);
  const out = await fn(forge, params);
  if (out && out.__bf_is_module__) {
    return { meta: out.meta, build: out.build, directResult: undefined };
  }
  return { meta: null, build: null, directResult: out };
}

function round(v, dp = 3) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return v;
  const p = 10 ** dp;
  return Math.round(v * p) / p;
}

function toJsonReport(r) {
  if (!r) return {};
  return typeof r.toJSON === 'function' ? r.toJSON() : r;
}

// Match aliases, then compare both the preset and its underlying component.
export function compareComponentSources(before, after) {
  const mounts = (report) => report?.component?.sources ? [{ ...report.component, as: report.component.id }] : report?.components || [];
  const previous = new Map(mounts(before).map((m) => [m.as, m]));
  const changes = [];
  for (const mount of mounts(after)) {
    const prior = previous.get(mount.as);
    if (!prior?.sources || !mount.sources) continue;
    const byKind = (list) => new Map(list.map((s) => [s.kind, s]));
    const from = byKind(prior.sources), to = byKind(mount.sources);
    for (const kind of new Set([...from.keys(), ...to.keys()])) {
      const a = from.get(kind), b = to.get(kind);
      if (a?.id !== b?.id || a?.scope !== b?.scope || a?.sha256 !== b?.sha256) {
        changes.push({ as: mount.as, kind, before: a ?? null, after: b ?? null });
      }
    }
  }
  return changes;
}

// Apply drift warnings before checking zeroWarnings, including during optimization.
export function noteSourceChanges(report, previousReport) {
  if (!previousReport) return;
  const changes = compareComponentSources(previousReport, report);
  if (!changes.length) return;
  report.componentChanges = changes;
  report.warnings ??= [];
  for (const { as, kind, before, after } of changes) {
    const warning = `${kind} "${after?.id ?? before.id}" source changed for "${as}". Check componentChanges before comparing results.`;
    if (!report.warnings.includes(warning)) report.warnings.push(warning);
  }
  return changes;
}

// Reviews store goals in canonical units. Include disabled goals absent from executed checks.
export function compareBriefs(before, after) {
  const changes = [];
  const ordered = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]])) : value;
  for (const section of ['goals', 'exemptions']) {
    const from = before?.[section] || {};
    const to = after?.[section] || {};
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const a = from[key], b = to[key];
      if (JSON.stringify(ordered(a)) === JSON.stringify(ordered(b))) continue;
      const name = section === 'goals' ? key : `exemptions.${key}`;
      const kind = b === undefined ? 'removed' : b === false ? 'disabled' : a === undefined ? 'added' : 'changed';
      const unit = /Mm$|^bed[WD]$/.test(key) ? 'mm' : /Kg$/.test(key) ? 'kg' : /G$/.test(key) ? 'g'
        : /Pct$|^tongueWeightRange$/.test(key) ? '%' : /Deg$/.test(key) ? 'deg' : /Min$/.test(key) ? 'min' : null;
      changes.push({ name, kind, before: a ?? null, after: b ?? null, ...(unit ? { unit } : {}) });
    }
  }
  return changes;
}

export function briefAffectsCheck(changes, name) {
  return changes.some((c) => c.name === name || c.name.startsWith('exemptions.')
    || (['fitsSinglePrintPlate', 'maxPlates'].includes(name) && (c.name === 'bedW' || c.name === 'bedD')));
}

/**
 * Computes a concise semantic diff between two blood-forge reports (before -> after)
 * for iterative agent change-response loops.
 */
export function diffReports(beforeRaw, afterRaw) {
  const b = toJsonReport(beforeRaw);
  const a = toJsonReport(afterRaw);

  const componentChanges = compareComponentSources(b, a);
  const bMetrics = b.metrics || {};
  const aMetrics = a.metrics || {};
  const metricKeys = new Set([...Object.keys(bMetrics), ...Object.keys(aMetrics)]);
  const metricsDelta = {};
  for (const k of metricKeys) {
    const bv = bMetrics[k];
    const av = aMetrics[k];
    if (typeof bv === 'number' || typeof av === 'number') {
      const bn = typeof bv === 'number' ? bv : null;
      const an = typeof av === 'number' ? av : null;
      const d = bn !== null && an !== null ? round(an - bn, 3) : null;
      if (bn !== an) {
        metricsDelta[k] = { before: bn, after: an, delta: d };
      }
    } else if (bv !== av) {
      metricsDelta[k] = { before: bv ?? null, after: av ?? null, delta: null };
    }
  }

  const bParts = new Map((b.partsSummary || []).map((p) => [p.name, p]));
  const aParts = new Map((a.partsSummary || []).map((p) => [p.name, p]));
  const partsAdded = [];
  const partsRemoved = [];
  const partsMoved = [];
  for (const [name, ap] of aParts) {
    if (!bParts.has(name)) {
      partsAdded.push(name);
    } else {
      const bp = bParts.get(name);
      const movedCenter = ap.center && bp.center
        ? Math.hypot(...[0, 1, 2].map((i) => (ap.center[i] ?? 0) - (bp.center[i] ?? 0)))
        : 0;
      const movedSize = ap.size && bp.size
        ? Math.max(...[0, 1, 2].map((i) => Math.abs((ap.size[i] ?? 0) - (bp.size[i] ?? 0))))
        : 0;
      const volDiff = Math.abs((ap.volumeCm3 ?? 0) - (bp.volumeCm3 ?? 0));
      if (movedCenter > 0.05 || movedSize > 0.05 || volDiff > 0.05) {
        partsMoved.push({
          name,
          centerShiftMm: round(movedCenter, 2),
          sizeShiftMm: round(movedSize, 2),
          volumeDeltaCm3: round((ap.volumeCm3 ?? 0) - (bp.volumeCm3 ?? 0), 2),
        });
      }
    }
  }
  for (const name of bParts.keys()) {
    if (!aParts.has(name)) partsRemoved.push(name);
  }

  const bf = b.feaSummary || (b.fea?.ok ? b.fea.summary : null);
  const af = a.feaSummary || (a.fea?.ok ? a.fea.summary : null);
  const bjs = b.feaJoints?.summary || null;
  const ajs = a.feaJoints?.summary || null;
  const feaDelta = (bf || af || bjs || ajs) ? (() => {
    const beforeMaxVm = bf ? round(bf.maxVmStress, 2) : null;
    const afterMaxVm = af ? round(af.maxVmStress, 2) : null;
    const beforeSF = bf ? round(bf.minSafetyFactor, 2) : null;
    const afterSF = af ? round(af.minSafetyFactor, 2) : null;
    const beforeMaxDisp = bf ? round(bf.maxDisp, 2) : null;
    const afterMaxDisp = af ? round(af.maxDisp, 2) : null;
    const beforeBucklingSF = bf && Number.isFinite(bf.minBucklingSF) ? round(bf.minBucklingSF, 2) : null;
    const afterBucklingSF = af && Number.isFinite(af.minBucklingSF) ? round(af.minBucklingSF, 2) : null;
    const beforeJointSF = bjs && Number.isFinite(bjs.minJointSF) ? round(bjs.minJointSF, 2) : null;
    const afterJointSF = ajs && Number.isFinite(ajs.minJointSF) ? round(ajs.minJointSF, 2) : null;
    return {
      beforeMaxVm,
      afterMaxVm,
      deltaMaxVm: beforeMaxVm !== null && afterMaxVm !== null ? round(afterMaxVm - beforeMaxVm, 2) : null,
      beforeSF,
      afterSF,
      deltaSF: beforeSF !== null && afterSF !== null ? round(afterSF - beforeSF, 2) : null,
      beforeMaxDisp,
      afterMaxDisp,
      deltaMaxDisp: beforeMaxDisp !== null && afterMaxDisp !== null ? round(afterMaxDisp - beforeMaxDisp, 2) : null,
      beforeBucklingSF,
      afterBucklingSF,
      deltaBucklingSF: beforeBucklingSF !== null && afterBucklingSF !== null ? round(afterBucklingSF - beforeBucklingSF, 2) : null,
      beforeJointSF,
      afterJointSF,
      deltaJointSF: beforeJointSF !== null && afterJointSF !== null ? round(afterJointSF - beforeJointSF, 2) : null,
    };
  })() : null;

  const bb = b.balance || null;
  const ab = a.balance || null;
  const balanceDelta = (bb || ab) ? (() => {
    const beforeTonguePct = bb ? round(bb.tongueWeightPct, 2) : null;
    const afterTonguePct = ab ? round(ab.tongueWeightPct, 2) : null;
    return {
      beforeTonguePct,
      afterTonguePct,
      deltaTonguePct: beforeTonguePct !== null && afterTonguePct !== null ? round(afterTonguePct - beforeTonguePct, 2) : null,
      beforeInSafeBand: bb ? Boolean(bb.inSafeBand) : null,
      afterInSafeBand: ab ? Boolean(ab.inSafeBand) : null,
    };
  })() : null;

  const bc = b.cutListSummary || (b.cutList ? { sticksUsed: b.cutList.sticksUsed, wastePct: b.cutList.wastePct } : null);
  const ac = a.cutListSummary || (a.cutList ? { sticksUsed: a.cutList.sticksUsed, wastePct: a.cutList.wastePct } : null);
  const cutListDelta = (bc || ac) ? (() => {
    const beforeWastePct = bc ? round(bc.wastePct, 2) : null;
    const afterWastePct = ac ? round(ac.wastePct, 2) : null;
    return {
      beforeSticks: bc ? bc.sticksUsed : null,
      afterSticks: ac ? ac.sticksUsed : null,
      deltaSticks: bc && ac ? ac.sticksUsed - bc.sticksUsed : null,
      beforeWastePct,
      afterWastePct,
      deltaWastePct: beforeWastePct !== null && afterWastePct !== null ? round(afterWastePct - beforeWastePct, 2) : null,
    };
  })() : null;

  const bs = b.sheetNestSummary || (b.sheetNest ? { sheetsUsed: b.sheetNest.sheetsUsed, wastePct: b.sheetNest.wastePct } : null);
  const as = a.sheetNestSummary || (a.sheetNest ? { sheetsUsed: a.sheetNest.sheetsUsed, wastePct: a.sheetNest.wastePct } : null);
  const sheetNestDelta = (bs || as) ? (() => {
    const beforeWastePct = bs ? round(bs.wastePct, 2) : null;
    const afterWastePct = as ? round(as.wastePct, 2) : null;
    return {
      beforeSheets: bs ? bs.sheetsUsed : null,
      afterSheets: as ? as.sheetsUsed : null,
      deltaSheets: bs && as ? as.sheetsUsed - bs.sheetsUsed : null,
      beforeWastePct,
      afterWastePct,
      deltaWastePct: beforeWastePct !== null && afterWastePct !== null ? round(afterWastePct - beforeWastePct, 2) : null,
    };
  })() : null;

  const bInter = Array.isArray(b.interferences) ? b.interferences.length : 0;
  const aInter = Array.isArray(a.interferences) ? a.interferences.length : 0;
  const interferenceDelta = {
    beforeCount: bInter,
    afterCount: aInter,
    deltaCount: aInter - bInter,
  };

  const bw = new Set(b.warnings || []);
  const aw = new Set(a.warnings || []);
  const warningsAdded = [...aw].filter((w) => !bw.has(w));
  const warningsResolved = [...bw].filter((w) => !aw.has(w));

  const _cmDiagKey = (d) => `${d.code}\0${d.target ?? ''}`;
  const _cmBuildDiagMap = (arr) => {
    const m = new Map();
    if (!Array.isArray(arr)) return m;
    for (const d of arr) {
      if (!d || typeof d !== 'object' || !d.code) continue;
      let k = _cmDiagKey(d);
      if (m.has(k) && m.get(k).message !== d.message) k = `${k}\0${d.message || ''}`;
      m.set(k, {
        code: d.code,
        severity: d.severity,
        domain: d.domain,
        ...(d.target ? { target: d.target } : {}),
        message: d.message,
      });
    }
    return m;
  };
  const bDiagMap = _cmBuildDiagMap(b.diagnostics);
  const aDiagMap = _cmBuildDiagMap(a.diagnostics);
  const diagnosticsAdded = [];
  const diagnosticsResolved = [];
  for (const [k, d] of aDiagMap) {
    if (!bDiagMap.has(k)) diagnosticsAdded.push(d);
  }
  for (const [k, d] of bDiagMap) {
    if (!aDiagMap.has(k)) diagnosticsResolved.push(d);
  }

  const slicerMetaDelta = [];
  const allPartNames = new Set([...bParts.keys(), ...aParts.keys()]);
  for (const name of allPartNames) {
    const bsm = bParts.get(name)?.slicerMeta || null;
    const asm = aParts.get(name)?.slicerMeta || null;
    if (JSON.stringify(bsm) !== JSON.stringify(asm)) {
      slicerMetaDelta.push({ name, before: bsm, after: asm });
    }
  }

  const _cmNormJoint = (j) => ({
    label: j.label,
    type: j.type,
    ...(j.legMm !== undefined ? { legMm: j.legMm } : {}),
    ...(j.pattern !== undefined ? { pattern: j.pattern } : {}),
    ...(j.weldGrade !== undefined ? { weldGrade: j.weldGrade } : {}),
    ...(j.fExx !== undefined ? { fExx: j.fExx } : {}),
    ...(j.diaMm !== undefined ? { diaMm: j.diaMm } : {}),
    ...(j.count !== undefined ? { count: j.count } : {}),
    ...(j.grade !== undefined ? { grade: j.grade } : {}),
  });
  const bFc = b.feaConfig || null;
  const aFc = a.feaConfig || null;
  const bJointMap = new Map(((b.feaJoints?.joints) || []).map((j) => [j.label, _cmNormJoint(j)]));
  const aJointMap = new Map(((a.feaJoints?.joints) || []).map((j) => [j.label, _cmNormJoint(j)]));
  const jointsAdded = [];
  const jointsRemoved = [];
  const jointsModified = [];
  for (const [lbl, aj] of aJointMap) {
    if (!bJointMap.has(lbl)) jointsAdded.push(lbl);
    else if (JSON.stringify(bJointMap.get(lbl)) !== JSON.stringify(aj)) {
      jointsModified.push({ label: lbl, before: bJointMap.get(lbl), after: aj });
    }
  }
  for (const lbl of bJointMap.keys()) {
    if (!aJointMap.has(lbl)) jointsRemoved.push(lbl);
  }
  const combosChanged = Boolean((bFc || aFc) && JSON.stringify(bFc?.combos || null) !== JSON.stringify(aFc?.combos || null));
  const kEffChanged = Boolean((bFc || aFc) && (
    JSON.stringify(bFc?.kEffValues || null) !== JSON.stringify(aFc?.kEffValues || null) ||
    (bFc?.explicitKCount ?? null) !== (aFc?.explicitKCount ?? null)
  ));
  const jointsChanged = jointsAdded.length > 0 || jointsRemoved.length > 0 || jointsModified.length > 0 || bJointMap.size !== aJointMap.size;
  const feaConfigDelta = (combosChanged || kEffChanged || jointsChanged)
    ? {
        combosChanged,
        ...(combosChanged ? { beforeCombos: bFc?.combos || null, afterCombos: aFc?.combos || null } : {}),
        kEffChanged,
        ...(kEffChanged ? {
          beforeKEffValues: bFc?.kEffValues || null,
          afterKEffValues: aFc?.kEffValues || null,
          beforeExplicitKCount: bFc?.explicitKCount ?? null,
          afterExplicitKCount: aFc?.explicitKCount ?? null,
        } : {}),
        jointsChanged,
        ...(jointsChanged ? {
          beforeJointCount: bJointMap.size,
          afterJointCount: aJointMap.size,
          jointsAdded,
          jointsRemoved,
          jointsModified,
        } : {}),
      }
    : null;

  const _cmIsSliceLike = (obj) => Boolean(
    obj && typeof obj === 'object' && (
      obj.massG !== undefined || obj.timeMin !== undefined || obj.thinWallLayerCount !== undefined || obj.supportMassG !== undefined
    )
  );
  const _cmPickSlice = (rep) => {
    if (_cmIsSliceLike(rep?.slice)) return rep.slice;
    if (rep?.sliceSummary && typeof rep.sliceSummary === 'object') return rep.sliceSummary;
    if (rep?.slice && typeof rep.slice === 'object') return rep.slice;
    return null;
  };
  const _cmFiniteNum = (v, dp = 2) => (typeof v === 'number' && Number.isFinite(v) ? round(v, dp) : null);
  const _cmFiniteInt = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
  const _cmSliceTotal = (val) => (typeof val === 'number' ? val : val?.total);
  const bSlice = _cmPickSlice(b) || _cmPickSlice(beforeRaw);
  const aSlice = _cmPickSlice(a) || _cmPickSlice(afterRaw);
  const sliceDelta = (bSlice || aSlice) ? (() => {
    const beforeMassG = _cmFiniteNum(_cmSliceTotal(bSlice?.massG), 2);
    const afterMassG = _cmFiniteNum(_cmSliceTotal(aSlice?.massG), 2);
    const beforeSupportG = _cmFiniteNum(bSlice?.massG?.support ?? bSlice?.supportMassG, 2);
    const afterSupportG = _cmFiniteNum(aSlice?.massG?.support ?? aSlice?.supportMassG, 2);
    const beforeTimeMin = _cmFiniteNum(_cmSliceTotal(bSlice?.timeMin), 2);
    const afterTimeMin = _cmFiniteNum(_cmSliceTotal(aSlice?.timeMin), 2);
    const beforeThinWallLayers = _cmFiniteInt(bSlice?.thinWallLayerCount);
    const afterThinWallLayers = _cmFiniteInt(aSlice?.thinWallLayerCount);
    return {
      beforeMassG,
      afterMassG,
      deltaMassG: beforeMassG !== null && afterMassG !== null ? round(afterMassG - beforeMassG, 2) : null,
      beforeSupportG,
      afterSupportG,
      deltaSupportG: beforeSupportG !== null && afterSupportG !== null ? round(afterSupportG - beforeSupportG, 2) : null,
      beforeTimeMin,
      afterTimeMin,
      deltaTimeMin: beforeTimeMin !== null && afterTimeMin !== null ? round(afterTimeMin - beforeTimeMin, 2) : null,
      beforeThinWallLayers,
      afterThinWallLayers,
      deltaThinWallLayers: beforeThinWallLayers !== null && afterThinWallLayers !== null ? afterThinWallLayers - beforeThinWallLayers : null,
    };
  })() : null;

  const _cmPickGoalChecks = (rep) => {
    if (Array.isArray(rep?.review?.goalChecks)) return rep.review.goalChecks;
    if (Array.isArray(rep?.goalChecks)) return rep.goalChecks;
    return null;
  };
  const _cmGoalKey = (c) => (c && typeof c.name === 'string' ? c.name : (c && typeof c.goal === 'string' ? c.goal : null));
  const _cmNormTarget = (t) => (t === undefined || t === null ? '' : (typeof t === 'object' ? JSON.stringify(t) : String(t).trim()));
  const bChecks = _cmPickGoalChecks(b) || _cmPickGoalChecks(beforeRaw);
  const aChecks = _cmPickGoalChecks(a) || _cmPickGoalChecks(afterRaw);
  const goalsFlipped = ((Array.isArray(bChecks) && bChecks.length > 0) || (Array.isArray(aChecks) && aChecks.length > 0)) ? (() => {
    const bGoalMap = new Map();
    const aGoalMap = new Map();
    if (Array.isArray(bChecks)) {
      for (const c of bChecks) {
        const k = _cmGoalKey(c);
        if (k) bGoalMap.set(k, Boolean(c.pass ?? (c.status ? c.status === 'PASS' : c.ok)));
      }
    }
    if (Array.isArray(aChecks)) {
      for (const c of aChecks) {
        const k = _cmGoalKey(c);
        if (k) aGoalMap.set(k, Boolean(c.pass ?? (c.status ? c.status === 'PASS' : c.ok)));
      }
    }
    const passed = [];
    const regressed = [];
    const stillFailing = [];
    for (const [name, nextPass] of aGoalMap) {
      if (!bGoalMap.has(name)) continue;
      const prevPass = bGoalMap.get(name);
      if (prevPass === false && nextPass === true) passed.push(name);
      else if (prevPass === true && nextPass === false) regressed.push(name);
      else if (prevPass === false && nextPass === false) stillFailing.push(name);
    }
    return { passed, regressed, stillFailing };
  })() : null;

  const beforeReview = b.review ?? beforeRaw?.review ?? b;
  const afterReview = a.review ?? afterRaw?.review ?? a;
  const compareReviews = beforeReview.goals && afterReview.goals;
  const goalChanges = compareReviews ? compareBriefs(beforeReview, afterReview) : [];
  const _cmThresholdChangedSet = new Set(goalChanges.map((c) => c.name));
  if (Array.isArray(bChecks) && Array.isArray(aChecks)) {
    const bTargetMap = new Map();
    for (const c of bChecks) {
      const k = _cmGoalKey(c);
      if (k) bTargetMap.set(k, _cmNormTarget(c.target));
    }
    for (const c of aChecks) {
      const k = _cmGoalKey(c);
      if (k && bTargetMap.has(k) && bTargetMap.get(k) !== _cmNormTarget(c.target)) {
        _cmThresholdChangedSet.add(k);
      }
    }
  }
  const _cmPickThresholdChanged = (rep) => (
    Array.isArray(rep?.review?.thresholdChanged)
      ? rep.review.thresholdChanged
      : (Array.isArray(rep?.thresholdChanged) ? rep.thresholdChanged : [])
  );
  if (!compareReviews) {
    for (const k of [..._cmPickThresholdChanged(a), ..._cmPickThresholdChanged(afterRaw)]) {
      if (typeof k === 'string' && k) _cmThresholdChangedSet.add(k);
    }
  }
  if (!compareReviews && Array.isArray(aChecks)) {
    for (const c of aChecks) {
      const k = _cmGoalKey(c);
      if (k && c.targetChanged === true) _cmThresholdChangedSet.add(k);
    }
  }
  const thresholdChanged = [..._cmThresholdChangedSet];
  if (goalsFlipped) {
    for (const key of ['passed', 'regressed']) {
      goalsFlipped[key] = goalsFlipped[key].filter((name) => !_cmThresholdChangedSet.has(name) && !briefAffectsCheck(goalChanges, name));
    }
  }

  return {
    okChanged: Boolean(b.ok) !== Boolean(a.ok),
    beforeOk: Boolean(b.ok),
    afterOk: Boolean(a.ok),
    metricsDelta,
    ...(componentChanges.length ? { componentChanges } : {}),
    partsAdded,
    partsRemoved,
    partsMoved,
    slicerMetaDelta,
    feaDelta,
    feaConfigDelta,
    balanceDelta,
    cutListDelta,
    sheetNestDelta,
    sliceDelta,
    goalsFlipped,
    thresholdChanged,
    ...(goalChanges.length ? { goalChanges } : {}),
    interferenceDelta,
    warningsAdded,
    warningsResolved,
    diagnosticsAdded,
    diagnosticsResolved,
  };
}

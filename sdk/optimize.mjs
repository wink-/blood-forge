// Goal-driven WASM constraint auto-solver for blood-forge v0.5.0.
// All private helpers use the `_op` prefix for pack_studio.mjs concatenation safety.
import { buildDesign, patchSpec } from './builders.mjs';
import { briefAffectsCheck, compareBriefs, compileCodemodeScript, diffReports, noteSourceChanges } from './codemode.mjs';
import { parseLengthMm, parseMassKg, parseForceN, parseDistributedLoadNPerMm, parseMomentNmm, formatCompared } from './units.mjs';
import { Catalog } from './stiff.mjs';
import { checkDxfClearance } from './export_dxf.mjs';
import { ForgeError, appendReportDiagnostic, serializeForgeError, verificationEvidence } from './diagnostics.mjs';

function _opExpandRange(spec) {
  if (Array.isArray(spec)) return spec;
  if (spec && typeof spec === 'object' && spec.min !== undefined && spec.max !== undefined) {
    const min = Number(spec.min);
    const max = Number(spec.max);
    if (spec.step !== undefined && Number(spec.step) > 0) {
      const step = Number(spec.step);
      const out = [];
      for (let v = min; v <= max + 1e-9; v += step) out.push(Number(v.toFixed(4)));
      return out;
    }
    const steps = Math.max(2, Math.round(Number(spec.steps ?? 5)));
    const out = [];
    for (let i = 0; i < steps; i++) {
      out.push(Number((min + ((max - min) * i) / (steps - 1)).toFixed(4)));
    }
    return out;
  }
  return [spec];
}

function _opExtractMetric(report, objective, evalOpts = {}) {
  const m = report?.metrics || {};
  if (objective === 'mass') {
    if (Number.isFinite(m.frameMassKg)) return m.frameMassKg;
    if (Number.isFinite(report?.fea?.summary?.totalMassKg)) return report.fea.summary.totalMassKg;
    if (Number.isFinite(m.estimatedMassG)) return m.estimatedMassG;
    if (Number.isFinite(m.curedWeightKg)) return m.curedWeightKg;
    return Number(m.volumeCm3 ?? Infinity);
  }
  if (objective === 'waste') {
    if (Number.isFinite(report?.sheetNest?.wastePct)) return report.sheetNest.wastePct;
    if (Number.isFinite(report?.cutList?.wastePct)) return report.cutList.wastePct;
    return Number(m.sheetWastePct ?? m.cutWastePct ?? Infinity);
  }
  if (objective === 'sheets') return Number(report?.sheetNest?.sheetsUsed ?? m.sheets4x8Needed ?? m.sheetsNeeded ?? Infinity);
  if (objective === 'sticks') return Number(report?.cutList?.sticksUsed ?? m.sticksNeeded ?? m.boards8ftNeeded ?? Infinity);
  if (objective === 'deflection') return Number(report?.fea?.summary?.maxDisp ?? m.maxDeflectionMm ?? Infinity);
  if (objective === 'safetyFactor') return Number(report?.fea?.summary?.minSafetyFactor ?? m.safetyFactor ?? 0);
  if (objective === 'filament') {
    const ss = _opEnsureSlice(report, evalOpts?.sliceOpts, evalOpts);
    if (Number.isFinite(ss?.massG?.total)) return ss.massG.total;
    return Number(m.estimatedMassG ?? Infinity);
  }
  if (objective === 'volume') return Number(m.volumeCm3 ?? Infinity);
  if (Number.isFinite(m[objective])) return m[objective];
  return Number(m.volumeCm3 ?? 0);
}

const _opValidGoalTopKeys = new Set([
  'constraints', 'goals', 'objective', 'direction', 'search', 'lock', 'title', 'maxEvaluations', 'useWasmSweep',
]);
const _opValidConstraintKeys = new Set([
  'ok', 'minSafetyFactor', 'minBucklingSF', 'minJointSF', 'minTippingSF', 'minSlidingSF', 'minHoldSF', 'maxDeflectionMm', 'tongueWeightRange',
  'maxSheets', 'maxSticks', 'maxWeightKg', 'maxMassG', 'maxFilamentG', 'zeroInterference', 'zeroUndercuts',
  'zeroShallowDraft', 'minDraftDeg', 'fitsSinglePrintPlate', 'bedW', 'bedD',
  'zeroWarnings', 'zeroThinWalls', 'maxPrintTimeMin', 'maxCutWastePct', 'maxSheetWastePct',
  'maxPlates', 'dxfClearance',
]);
const _opConstraintAliases = {
  maxCuredWeightKg: 'maxWeightKg',
  maxCuredKg: 'maxWeightKg',
  maxFrameMassKg: 'maxWeightKg',
  maxMassKg: 'maxWeightKg',
  maxSlicedMassG: 'maxFilamentG',
  maxSlicedG: 'maxFilamentG',
  minSF: 'minSafetyFactor',
  minYieldSF: 'minSafetyFactor',
  minDraft: 'minDraftDeg',
  draftDeg: 'minDraftDeg',
  maxDispMm: 'maxDeflectionMm',
  maxDisp: 'maxDeflectionMm',
  tongueWeightPct: 'tongueWeightRange',
  zeroShallowDraftTris: 'zeroShallowDraft',
};
const _opEnvelopeDimKeys = new Set([
  'length', 'width', 'depth', 'height', 'deckLength', 'deckWidth', 'tongueLength',
  'basinRadius', 'basinHeight', 'wallThick',
]);

function _opLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[n];
}

function _opSuggestKey(key, validSet, aliases = {}) {
  if (aliases[key]) return aliases[key];
  const lk = String(key).toLowerCase();
  for (const [ak, target] of Object.entries(aliases)) {
    if (ak.toLowerCase() === lk) return target;
  }
  let best = null;
  let bestDist = Infinity;
  for (const vk of validSet) {
    const lvk = vk.toLowerCase();
    if (lvk.includes(lk) || lk.includes(lvk)) {
      const d = Math.abs(lvk.length - lk.length) * 0.5;
      if (d < bestDist) { bestDist = d; best = vk; }
    } else {
      const d = _opLevenshtein(lk, lvk);
      if (d <= 4 && d < bestDist) { bestDist = d; best = vk; }
    }
  }
  return best;
}

function _opNormalizeLock(lock) {
  if (lock === undefined || lock === null) return [];
  if (typeof lock === 'string') {
    const t = lock.trim();
    if (!t) throw new Error('Optimize option "lock" must be a parameter name string or array of parameter name strings.');
    return [t];
  }
  if (!Array.isArray(lock)) {
    throw new Error('Optimize option "lock" must be a parameter name string or array of parameter name strings.');
  }
  const seen = new Set();
  const out = [];
  for (const item of lock) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error('Optimize option "lock" must be a parameter name string or array of parameter name strings.');
    }
    const t = item.trim();
    if (!seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function _opFmtTarget(v, digits = 3) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return Number(n.toFixed(digits));
}

function _opValidateGoalSpec(goalSpec) {
  const gs = goalSpec && typeof goalSpec === 'object' ? goalSpec : {};
  for (const k of Object.keys(gs)) {
    if (_opValidGoalTopKeys.has(k)) continue;
    if (_opValidConstraintKeys.has(k) || _opConstraintAliases[k]) {
      const target = _opConstraintAliases[k] || k;
      throw new ForgeError('INPUT_INVALID_PARAM', `Unknown optimize option "${k}". Put constraint keys inside "goals" or "constraints": { goals: { ${target}: ... } }.`, { target: k });
    }
    const sug = _opSuggestKey(k, _opValidGoalTopKeys);
    throw new ForgeError('INPUT_INVALID_PARAM', `Unknown optimize option "${k}"${sug ? ` (did you mean "${sug}"?)` : ''}. Valid options: ${[..._opValidGoalTopKeys].join(', ')}.`, { target: k, validOptions: [..._opValidGoalTopKeys] });
  }
  if (gs.constraints !== undefined && (typeof gs.constraints !== 'object' || Array.isArray(gs.constraints) || !gs.constraints)) {
    throw new ForgeError('INPUT_INVALID_PARAM', 'Optimize option "constraints" must be a plain object.');
  }
  if (gs.goals !== undefined && (typeof gs.goals !== 'object' || Array.isArray(gs.goals) || !gs.goals)) {
    throw new ForgeError('INPUT_INVALID_PARAM', 'Optimize option "goals" must be a plain object.');
  }
  if (gs.constraints !== undefined && gs.goals !== undefined) {
    throw new ForgeError('INPUT_INVALID_PARAM', 'Specify either "goals" or "constraints" in an optimize request.');
  }
  if (gs.maxEvaluations !== undefined) {
    const me = Number(gs.maxEvaluations);
    if (!Number.isInteger(me) || me < 1) {
      throw new ForgeError('INPUT_INVALID_PARAM', `Optimize option "maxEvaluations" must be an integer >= 1 (got ${JSON.stringify(gs.maxEvaluations)}).`, { target: 'maxEvaluations' });
    }
  }
  const constraints = gs.constraints || gs.goals || {};
  for (const k of Object.keys(constraints)) {
    if (_opValidConstraintKeys.has(k)) continue;
    const sug = _opSuggestKey(k, _opValidConstraintKeys, _opConstraintAliases);
    throw new ForgeError('INPUT_INVALID_PARAM', `Unknown optimize constraint "${k}"${sug ? ` (did you mean "${sug}"?)` : ''}. Valid constraints: ${[..._opValidConstraintKeys].join(', ')}.`, { target: k, validOptions: [..._opValidConstraintKeys] });
  }
  if (gs.direction !== undefined && gs.direction !== 'min' && gs.direction !== 'max') {
    throw new ForgeError('INPUT_INVALID_PARAM', `Invalid optimize direction "${gs.direction}". Valid: min, max.`, { target: 'direction', validOptions: ['min', 'max'] });
  }
  const lockList = _opNormalizeLock(gs.lock);
  if (gs.search && typeof gs.search === 'object') {
    for (const k of lockList) {
      if (Object.prototype.hasOwnProperty.call(gs.search, k)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Optimize parameter "${k}" cannot appear in both "lock" and "search".`, { target: k });
      }
    }
  }
  return { constraints: _opNormalizeConstraints(constraints), lockList, lockedSet: new Set(lockList) };
}

function _opIsPlainObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function _opEnsureSlice(report, sliceOpts = null, opts = null) {
  if (opts?.exportSlice !== undefined) return opts.exportSlice;
  const hasCustom = _opIsPlainObject(sliceOpts) && Object.keys(sliceOpts).length > 0;
  const resolved = { autoOrient: true, ...(hasCustom ? sliceOpts : {}) };
  const key = JSON.stringify(resolved);
  const cached = (report?.sliceSummary && typeof report.sliceSummary === 'object')
    ? report.sliceSummary
    : ((report?.slice && typeof report.slice === 'object') ? report.slice : null);
  if (cached && (cached.orientationSource === 'print_bed' || report?._sliceOptsKey === key || (!hasCustom && typeof report?.slice !== 'function' && !report?._sliceOptsKey))) {
    return cached;
  }
  if (typeof report?.slice === 'function') {
    try {
      const ss = report.slice(resolved);
      if (ss && typeof ss === 'object') {
        report.sliceSummary = ss;
        report._sliceOptsKey = key;
        return ss;
      }
    } catch { /* ignore */ }
  }
  return null;
}

function _opEnsurePrintBed(report, constraints = {}, opts = {}) {
  if (opts?.exportBed !== undefined) return opts.exportBed;
  const bedW = constraints.bedW ?? opts?.bedOpts?.bedW ?? 250;
  const bedD = constraints.bedD ?? opts?.bedOpts?.bedD ?? 210;
  const hasExplicitBed = constraints.bedW !== undefined || constraints.bedD !== undefined
    || opts?.bedOpts?.bedW !== undefined || opts?.bedOpts?.bedD !== undefined;
  if (!hasExplicitBed && report?.printBed && typeof report.printBed.fitsSinglePlate === 'boolean') {
    return report.printBed;
  }
  if (!hasExplicitBed && typeof report?.metrics?.fitsSinglePrintPlate === 'boolean') {
    return {
      fitsSinglePlate: report.metrics.fitsSinglePrintPlate,
      platesUsed: report?.printBed?.platesUsed ?? (report.metrics.fitsSinglePrintPlate ? 1 : Infinity),
    };
  }
  if (typeof report?.toPrintBed === 'function') {
    try {
      const pb = report.toPrintBed({ bedW, bedD });
      if (pb && typeof pb === 'object') {
        if (!hasExplicitBed) report.printBed = pb;
        return pb;
      }
    } catch {
      return { fitsSinglePlate: false, platesUsed: Infinity };
    }
  }
  return hasExplicitBed ? null : (report?.printBed || null);
}

function _opParseGrams(val, label) {
  if (val === undefined || val === null || val === '') return NaN;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new ForgeError('INPUT_UNIT_PARSE', `Invalid mass "${val}" for ${label}.`, { target: label });
    return val;
  }
  if (typeof val === 'string') {
    const t = val.trim();
    if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(t)) return Number(t);
    return parseMassKg(t, NaN) * 1000;
  }
  throw new ForgeError('INPUT_UNIT_PARSE', `Invalid mass ${JSON.stringify(val)} for ${label}. Use grams or a mass string like "140 g" / "0.3 lb".`, { target: label });
}

const _opBooleanGoals = new Set([
  'ok', 'zeroInterference', 'zeroUndercuts', 'zeroShallowDraft', 'fitsSinglePrintPlate', 'zeroWarnings', 'zeroThinWalls',
]);

function _opNormalizeConstraints(raw) {
  const out = {};
  for (const [key, value] of Object.entries(raw || {})) {
    const invalid = (example) => {
      throw new ForgeError('INPUT_INVALID_PARAM', `Invalid goals.${key}. Expected ${example}.`, {
        target: `goals.${key}`,
        fix: `Set ${key} to ${example}.`,
      });
    };
    if (_opBooleanGoals.has(key)) {
      if (typeof value !== 'boolean') invalid('a boolean, e.g. true');
      out[key] = value;
    } else if (key === 'tongueWeightRange') {
      if (!Array.isArray(value) || value.length !== 2 || !Number.isFinite(value[0])
          || !Number.isFinite(value[1]) || value[0] > value[1]) {
        invalid('two ordered finite percentages, e.g. [10, 15]');
      }
      out[key] = [...value];
    } else if (key === 'dxfClearance') {
      if (typeof value !== 'boolean' && (!_opIsPlainObject(value) || !Number.isFinite(value.toolRadius)
          || value.toolRadius <= 0 || (value.kerf !== undefined && (!Number.isFinite(value.kerf) || value.kerf < 0)))) {
        invalid('a boolean or cutter dimensions in mm, e.g. { toolRadius: 3, kerf: 0.2 }');
      }
      out[key] = typeof value === 'object' ? { ...value } : value;
    } else {
      let n = value;
      try {
        if (key === 'maxDeflectionMm' || key === 'bedW' || key === 'bedD') n = parseLengthMm(value, NaN);
        if (key === 'maxWeightKg') n = parseMassKg(value, NaN);
        if (key === 'maxMassG' || key === 'maxFilamentG') n = _opParseGrams(value, key);
      } catch (err) {
        err.message = `Invalid goals.${key}. ${err.message}`;
        throw err;
      }
      if (!Number.isFinite(n)) invalid('a finite number, e.g. 1');
      if ((key === 'bedW' || key === 'bedD') && n <= 0) invalid('a positive length, e.g. 250');
      out[key] = n;
    }
  }
  return out;
}

export function validateGoals(rawGoals) {
  if (!_opIsPlainObject(rawGoals)) {
    throw new ForgeError('INPUT_INVALID_PARAM', 'Goals must be a plain object.');
  }
  let flat = rawGoals;
  const hasGoals = Object.prototype.hasOwnProperty.call(rawGoals, 'goals');
  const hasConstraints = Object.prototype.hasOwnProperty.call(rawGoals, 'constraints');
  if (hasGoals || hasConstraints) {
    for (const tk of Object.keys(rawGoals)) {
      if (tk !== 'goals' && tk !== 'constraints') {
        throw new ForgeError('INPUT_INVALID_PARAM', `Unknown goal wrapper option "${tk}". Put goal keys inside "goals" or "constraints".`, { target: tk });
      }
    }
    if (hasGoals && hasConstraints && rawGoals.goals !== undefined && rawGoals.constraints !== undefined) {
      throw new ForgeError('INPUT_INVALID_PARAM', 'Goal wrapper cannot specify both "goals" and "constraints".');
    }
    const inner = rawGoals.goals !== undefined ? rawGoals.goals : rawGoals.constraints;
    if (!_opIsPlainObject(inner)) {
      throw new ForgeError('INPUT_INVALID_PARAM', 'Goal wrapper property "goals"/"constraints" must be a plain object.');
    }
    flat = inner;
  }
  for (const k of Object.keys(flat)) {
    if (_opValidConstraintKeys.has(k)) continue;
    const sug = _opSuggestKey(k, _opValidConstraintKeys, _opConstraintAliases);
    throw new ForgeError('INPUT_INVALID_PARAM', `Unknown goal "${k}"${sug ? ` (did you mean "${sug}"?)` : ''}. Valid goals: ${[..._opValidConstraintKeys].join(', ')}.`, { target: k, validOptions: [..._opValidConstraintKeys] });
  }
  return _opNormalizeConstraints(flat);
}

function _opCheckConstraints(report, constraints = {}, opts = {}) {
  const checks = [];
  const slice = () => (opts?.exportSlice !== undefined ? opts.exportSlice : _opEnsureSlice(report, opts?.sliceOpts, opts));
  const add = (name, pass, actual, target, hint = null, explicitOutcome = null) => {
    if (explicitOutcome === 'inapplicable') {
      checks.push({
        name,
        pass: true,
        outcome: 'inapplicable',
        status: 'INAPPLICABLE',
        applicable: false,
        actual: actual ?? null,
        target,
        hint: hint || null,
      });
      return;
    }
    const missing = explicitOutcome === 'missing'
      || actual == null
      || (typeof actual === 'number' && !Number.isFinite(actual));
    if (missing) {
      const reason = hint || null;
      checks.push({
        name,
        pass: false,
        outcome: 'missing',
        status: 'NA',
        applicable: false,
        actual: null,
        target,
        hint: reason,
        naReason: reason,
      });
      return;
    }
    const ok = Boolean(pass);
    checks.push({
      name,
      pass: ok,
      outcome: ok ? 'pass' : 'fail',
      status: ok ? 'PASS' : 'FAIL',
      applicable: true,
      actual,
      target,
      hint: ok ? null : (hint || null),
    });
  };

  const { blocked, blockers, prohibitedJoints, poseCnt, strokeCnt } = verificationEvidence(report);
  const prohibitedHint = prohibitedJoints.length > 0
    ? `Prohibited joint(s): ${prohibitedJoints.map((j) => `${j.label} (${j.prohibitedReason || j.mode})`).join('; ')}.${Array.isArray(report?.hints) && report.hints.length > 0 ? ` ${report.hints.find((h) => /prohibited|pocket|non-wood|mdf/i.test(h)) || report.hints[0]}` : ''}`
    : null;

  if (constraints.ok !== false || blocked) {
    add(
      'ok',
      report?.ok === true && !blocked,
      report?.ok === true && !blocked,
      true,
      prohibitedHint || blockers.find((d) => d.fix)?.fix || (Array.isArray(report?.hints) && report.hints.length > 0
        ? `Fix build errors before shipping: ${report.hints[0]}`
        : 'Fix build errors, geometry failures, or interferences in report.warnings before shipping.'),
    );
  }
  if (constraints.minSafetyFactor !== undefined) {
    const sf = report?.fea?.ok ? report.fea.summary?.minSafetyFactor : (report?.feaSummary?.minSafetyFactor ?? report?.metrics?.safetyFactor);
    const tgt = _opFmtTarget(constraints.minSafetyFactor);
    add(
      'minSafetyFactor',
      sf >= constraints.minSafetyFactor,
      Number.isFinite(sf) ? Number(sf.toFixed(2)) : null,
      `>= ${tgt}`,
      Number.isFinite(sf)
        ? `Increase member/wall cross-section, choose a stronger material, or reduce load to achieve SF >= ${tgt}.`
        : 'Builder report has no FEA solver output.',
    );
  }
  if (constraints.minBucklingSF !== undefined) {
    const bsf = report?.fea?.ok ? report.fea.summary?.minBucklingSF : (report?.feaSummary?.minBucklingSF ?? report?.metrics?.minBucklingSF);
    const tgt = _opFmtTarget(constraints.minBucklingSF);
    add(
      'minBucklingSF',
      bsf >= constraints.minBucklingSF,
      Number.isFinite(bsf) ? Number(bsf.toFixed(2)) : null,
      `>= ${tgt}`,
      Number.isFinite(bsf)
        ? `Increase compression member section stiffness or add bracing to achieve buckling SF >= ${tgt}.`
        : 'Builder report has no buckling analysis output.',
    );
  }
  if (constraints.minJointSF !== undefined) {
    const jsf = report?.feaJoints?.summary?.minJointSF ?? report?.fea?.joints?.summary?.minJointSF ?? report?.metrics?.minJointSF;
    const tgt = _opFmtTarget(constraints.minJointSF);
    add(
      'minJointSF',
      prohibitedJoints.length === 0 && jsf >= constraints.minJointSF,
      Number.isFinite(jsf) ? Number(formatCompared(jsf, constraints.minJointSF)) : null,
      `>= ${tgt}`,
      prohibitedHint || (Number.isFinite(jsf)
        ? `Upgrade fasteners/welds or reinforce governing joints to achieve joint SF >= ${tgt}.`
        : 'Builder report has no FEA joint check output.'),
    );
  }
  if (constraints.minTippingSF !== undefined) {
    const tgt = _opFmtTarget(constraints.minTippingSF);
    const st = report?.stability;
    const noDemand = !st
      || st.hasHorizontalDemand === false
      || (Number.isFinite(st.tippingForceN) && st.tippingForceN <= 0);
    if (noDemand) {
      add(
        'minTippingSF',
        false,
        null,
        `>= ${tgt}`,
        !st
          ? `Builder "${report?.domain || 'design'}" has no stability solver output; add stability config on an assembly spec.`
          : 'No horizontal tippingForceN was supplied (tippingForceN <= 0); tipping SF cannot be meaningfully checked against a no-demand sentinel.',
        'missing',
      );
    } else {
      const tsf = st.minTippingSF ?? report?.metrics?.minTippingSF;
      add(
        'minTippingSF',
        Number.isFinite(tsf) && tsf >= constraints.minTippingSF,
        Number.isFinite(tsf) ? Number(tsf.toFixed(2)) : null,
        `>= ${tgt}`,
        `Widen the support base, lower the center of gravity, add ballast, or reduce tipping force to achieve tipping SF >= ${tgt}.`,
      );
    }
  }
  if (constraints.minSlidingSF !== undefined) {
    const tgt = _opFmtTarget(constraints.minSlidingSF);
    const st = report?.stability;
    const ssf = st?.minSlidingSF ?? report?.metrics?.minSlidingSF;
    if (!Number.isFinite(ssf)) {
      add(
        'minSlidingSF',
        false,
        null,
        `>= ${tgt}`,
        'Add stability.footFrictionMu and slidingForceN/crankTorqueNm on the assembly spec to evaluate sliding SF.',
        'missing',
      );
    } else {
      add(
        'minSlidingSF',
        ssf >= constraints.minSlidingSF,
        Number(ssf.toFixed(2)),
        `>= ${tgt}`,
        `Add base ballast weight, increase footFrictionMu (e.g. rubber feet), or reduce slidingForceN to achieve sliding SF >= ${tgt}.`,
      );
    }
  }
  if (constraints.minHoldSF !== undefined) {
    const tgt = _opFmtTarget(constraints.minHoldSF);
    const mh = report?.mechanismHold;
    const hsf = mh?.holdSF ?? report?.metrics?.holdSF;
    if (!Number.isFinite(hsf)) {
      add(
        'minHoldSF',
        false,
        null,
        `>= ${tgt}`,
        'Add mechanismHold config on the assembly spec to evaluate friction-hold/backdrive margin.',
        'missing',
      );
    } else {
      add(
        'minHoldSF',
        hsf >= constraints.minHoldSF,
        Number(hsf.toFixed(2)),
        `>= ${tgt}`,
        `Increase friction drag torque (spring preload/radius/mu) or reduce load/pitch radius to achieve hold SF >= ${tgt}.`,
      );
    }
  }
  if (constraints.maxDeflectionMm !== undefined) {
    const targetDisp = constraints.maxDeflectionMm;
    const d = report?.fea?.ok ? report.fea.summary?.maxDisp : (report?.feaSummary?.maxDisp ?? report?.metrics?.maxDeflectionMm);
    add(
      'maxDeflectionMm',
      d <= targetDisp,
      Number.isFinite(d) ? d : null,
      `<= ${targetDisp}`,
      Number.isFinite(d)
        ? `Use a stiffer/deeper section, reduce span, or add support to keep deflection <= ${targetDisp} mm.`
        : 'Builder report has no FEA deflection output.',
    );
  }
  if (Array.isArray(constraints.tongueWeightRange) && constraints.tongueWeightRange.length === 2) {
    const [lo, hi] = constraints.tongueWeightRange;
    const tw = report?.balance?.tongueWeightPct ?? report?.metrics?.tongueWeightPct;
    add(
      'tongueWeightRange',
      Number.isFinite(tw) && tw >= lo && tw <= hi,
      Number.isFinite(tw) ? Number(tw.toFixed(2)) : null,
      `[${lo}, ${hi}]%`,
      Number.isFinite(tw)
        ? `Adjust axleOffsetPct or payload position to bring tongue weight within [${lo}, ${hi}]%.`
        : 'Builder report has no trailer balance output.',
    );
  }
  if (constraints.maxSheets !== undefined) {
    if (!report?.sheetNest) {
      add('maxSheets', false, null, `<= ${constraints.maxSheets}`, 'Builder report has no 2D sheetNest output.', 'missing');
    } else {
      const sh = report.sheetNest.sheetsUsed ?? report?.metrics?.sheets4x8Needed ?? report?.metrics?.sheetsNeeded;
      add(
        'maxSheets',
        Number.isFinite(sh) && sh > 0 && sh <= constraints.maxSheets,
        Number.isFinite(sh) ? sh : null,
        `<= ${constraints.maxSheets}`,
        !Number.isFinite(sh)
          ? 'Builder report has no valid sheet count in sheetNest.'
          : (sh === 0
            ? 'Sheet nest produced 0 sheets (check sheetNest/polyNest item schema — expected rings, outer/polygon, or w/h).'
            : `Reduce panel sizes, plies, or shelf count (or adjust sheetGap/sheet size) to fit within ${constraints.maxSheets} sheet(s).`),
      );
    }
  }
  if (constraints.maxSticks !== undefined) {
    if (!report?.cutList) {
      add('maxSticks', false, null, `<= ${constraints.maxSticks}`, 'Builder report has no 1D cutList output.', 'missing');
    } else {
      const st = report.cutList.sticksUsed ?? report?.metrics?.sticksNeeded ?? report?.metrics?.boards8ftNeeded;
      add(
        'maxSticks',
        Number.isFinite(st) && st > 0 && st <= constraints.maxSticks,
        Number.isFinite(st) ? st : null,
        `<= ${constraints.maxSticks}`,
        !Number.isFinite(st)
          ? 'Builder report has no valid stick count in cutList.'
          : (st === 0
            ? 'Cut-list produced 0 sticks (check cutList.items).'
            : `Shorten member lengths, adjust layout, or use longer stock to fit within ${constraints.maxSticks} stick(s).`),
      );
    }
  }
  if (constraints.maxWeightKg !== undefined) {
    const tgt = _opFmtTarget(constraints.maxWeightKg);
    const wt = report?.metrics?.curedWeightKg ?? report?.metrics?.frameMassKg ?? report?.fea?.summary?.totalMassKg ?? report?.metrics?.wetSoilWeightKg;
    add(
      'maxWeightKg',
      wt <= constraints.maxWeightKg,
      Number.isFinite(wt) ? Number(Number(wt).toFixed(2)) : null,
      `<= ${tgt}`,
      Number.isFinite(wt)
        ? `Reduce section/wall thickness, switch to a lighter material, or trim dimensions to stay <= ${tgt} kg.`
        : 'Builder report has no weight/mass output.',
    );
  }
  if (constraints.maxMassG !== undefined) {
    const tgt = _opFmtTarget(constraints.maxMassG);
    const mg = report?.metrics?.estimatedMassG
      ?? (report?.domain === '3d_print' && Number.isFinite(report?.metrics?.volumeCm3)
        ? Number((report.metrics.volumeCm3 * 1.24).toFixed(1))
        : undefined);
    add(
      'maxMassG',
      mg <= constraints.maxMassG,
      Number.isFinite(mg) ? mg : null,
      `<= ${tgt}`,
      Number.isFinite(mg)
        ? `Reduce wall/floor/lid thickness or part volume to keep estimated mass <= ${tgt} g.`
        : 'Builder report has no mass estimate output.',
    );
  }
  if (constraints.maxFilamentG !== undefined) {
    const tgt = _opFmtTarget(constraints.maxFilamentG);
    const ss = slice();
    const fg = Number.isFinite(ss?.massG?.total) ? ss.massG.total : null;
    add(
      'maxFilamentG',
      fg !== null && fg <= constraints.maxFilamentG,
      fg !== null ? Number(fg.toFixed(2)) : null,
      `<= ${tgt}`,
      fg !== null
        ? `Reduce wall thickness/loops, lower infill, re-orient to reduce supports, or trim dimensions to stay <= ${tgt} g filament.`
        : 'Slice output unavailable to measure filament mass.',
    );
  }
  if (constraints.zeroInterference) {
    // A disabled preview check is not evidence. Live assemblies can check on demand
    // without changing the cached build, its warning policy or the agent's spec.
    const partList = Array.isArray(report?.partsSummary)
      ? report.partsSummary
      : (Array.isArray(report?.parts) ? report.parts : null);
    const count = partList
      ? partList.filter((p) => String(p?.role || p?.solid?.role || 'part').trim().toLowerCase() !== 'keepout').length
      : (Number.isFinite(report?.metrics?.partCount) ? report.metrics.partCount : undefined);
    const single = count === 1;
    let hits = report?.interferences;
    if (!single && !hits?.length && report?.interferenceChecked !== true) {
      hits = report?.measureBaseInterferences?.();
    }
    const baseCnt = single ? 0 : (Array.isArray(hits) ? hits.length : undefined);
    const details = [];
    if (baseCnt > 0) details.push(`${baseCnt} base interference(s)`);
    if (poseCnt > 0) details.push(`${poseCnt} pose/sweep collision(s)`);
    if (strokeCnt > 0) details.push(`${strokeCnt} stroke violation(s)`);
    if (details.length) {
      add(
        'zeroInterference',
        false,
        (baseCnt ?? 0) + poseCnt + strokeCnt,
        0,
        `Eliminate ${details.join(', ')} by adjusting part positions, pivots, travel paths, clearances, or stroke limits.`,
      );
    } else if (single) {
      add('zeroInterference', true, 0, 0, 'One part has no pairs to check.', 'inapplicable');
    } else {
      add('zeroInterference', baseCnt === 0, baseCnt, 0, 'Rebuild with checkInterference: true to verify pairwise clearance.');
    }
  }
  const analysis = report?.dfm?.mode === 'mold_draft' ? report.dfm : report?.dfm?.draft;
  const draft = analysis?.draftPartCount === 0 ? null : analysis;
  const draftHint = 'Run mold draft analysis with checkDraft: true or use the cast_cement domain with DFM enabled.';
  if (constraints.zeroUndercuts) {
    const uc = draft?.undercutTris;
    add(
      'zeroUndercuts',
      uc === 0,
      uc,
      0,
      uc == null
        ? draftHint
        : 'Remove overhangs or undercuts along the mold pull axis so the cast part releases cleanly.',
    );
  }
  if (constraints.zeroShallowDraft) {
    const sd = draft?.shallowDraftTris;
    add(
      'zeroShallowDraft',
      sd === 0,
      sd,
      0,
      sd == null
        ? draftHint
        : 'Increase draft angle on steep walls to eliminate shallow draft triangles.',
    );
  }
  if (constraints.minDraftDeg !== undefined) {
    const tgt = _opFmtTarget(constraints.minDraftDeg);
    const deg = draft?.minFoundDeg;
    add(
      'minDraftDeg',
      Number.isFinite(deg) && deg >= constraints.minDraftDeg - 0.01,
      Number.isFinite(deg) ? Number(deg.toFixed(2)) : null,
      `>= ${tgt}`,
      deg == null
        ? draftHint
        : `Increase draftDeg to at least ${tgt} deg for reliable mold release.`,
    );
  }
  if (constraints.fitsSinglePrintPlate) {
    const pb = _opEnsurePrintBed(report, constraints, opts);
    const fits = pb?.fitsSinglePlate;
    add(
      'fitsSinglePrintPlate',
      fits,
      typeof fits === 'boolean' ? fits : null,
      true,
      typeof fits === 'boolean'
        ? 'Shrink part footprints, split oversized parts, or increase bedW/bedD so all parts fit on one plate.'
        : 'Print-bed packing output unavailable.',
    );
  }
  if (constraints.zeroThinWalls) {
    const ss = slice();
    const twc = Number.isFinite(ss?.thinWallLayerCount) ? ss.thinWallLayerCount : null;
    add(
      'zeroThinWalls',
      twc === 0,
      twc,
      0,
      twc === null
        ? 'Slice output unavailable to measure thin walls.'
        : 'Thicken walls, floor, or lid (or reduce nozzle width) to eliminate thin-wall layers.',
    );
  }
  if (constraints.maxPrintTimeMin !== undefined) {
    const tgt = _opFmtTarget(constraints.maxPrintTimeMin);
    const ss = slice();
    const tm = Number(ss?.timeMin?.total ?? (typeof ss?.timeMin === 'number' ? ss.timeMin : NaN));
    add(
      'maxPrintTimeMin',
      Number.isFinite(tm) && tm <= constraints.maxPrintTimeMin,
      Number.isFinite(tm) ? Number(tm.toFixed(2)) : null,
      `<= ${tgt}`,
      Number.isFinite(tm)
        ? `Reduce wall loops, infill, print volume, or support volume (try autoOrient) to keep print time <= ${tgt} min.`
        : 'Slice output unavailable to measure print time.',
    );
  }
  if (constraints.maxCutWastePct !== undefined) {
    const tgt = _opFmtTarget(constraints.maxCutWastePct);
    const cw = report?.cutList?.wastePct ?? report?.metrics?.cutWastePct;
    add(
      'maxCutWastePct',
      Number.isFinite(cw) && cw <= constraints.maxCutWastePct,
      Number.isFinite(cw) ? Number(cw.toFixed(2)) : null,
      `<= ${tgt}%`,
      Number.isFinite(cw)
        ? `Adjust member lengths or stock lengths to improve linear nesting and keep cut waste <= ${tgt}%.`
        : 'Builder report has no 1D cutList output.',
    );
  }
  if (constraints.maxSheetWastePct !== undefined) {
    const tgt = _opFmtTarget(constraints.maxSheetWastePct);
    const sw = report?.sheetNest?.wastePct ?? report?.metrics?.sheetWastePct;
    add(
      'maxSheetWastePct',
      Number.isFinite(sw) && sw <= constraints.maxSheetWastePct,
      Number.isFinite(sw) ? Number(sw.toFixed(2)) : null,
      `<= ${tgt}%`,
      Number.isFinite(sw)
        ? `Resize panels, adjust plies/shelves, or tune sheet gap/size to keep sheet waste <= ${tgt}%.`
        : 'Builder report has no 2D sheetNest output.',
    );
  }
  if (constraints.maxPlates !== undefined) {
    const pb = _opEnsurePrintBed(report, constraints, opts);
    const pl = pb?.platesUsed ?? (pb?.fitsSinglePlate ? 1 : undefined);
    add(
      'maxPlates',
      Number.isFinite(pl) && pl > 0 && pl <= constraints.maxPlates,
      Number.isFinite(pl) ? pl : null,
      `<= ${constraints.maxPlates}`,
      Number.isFinite(pl)
        ? `Shrink part footprints, split/re-pack parts, or increase bedW/bedD to fit within ${constraints.maxPlates} print plate(s).`
        : 'Print-bed packing output unavailable to count plates.',
    );
  }
  // Run dxfClearance before zeroWarnings so emitted clearance warnings turn zeroWarnings red immediately.
  if (constraints.dxfClearance) {
    const dxfOpts = { ...(_opIsPlainObject(constraints.dxfClearance) ? constraints.dxfClearance : {}), ...opts?.dxfOpts };
    const hasNest = Array.isArray(report?.sheetNest?.sheets) && report.sheetNest.sheets.length > 0;
    const clr = hasNest && Number.isFinite(dxfOpts.toolRadius) && dxfOpts.toolRadius > 0
      ? checkDxfClearance(report.sheetNest, dxfOpts)
      : null;
    if (clr && !clr.ok && clr.warning && report && typeof report === 'object') {
      appendReportDiagnostic(report, 'DFM_DXF_CLEARANCE', {
        actual: clr.clearGapMm ?? undefined,
        expected: clr.toolDiameterMm ? `>= ${clr.toolDiameterMm} mm` : 'clear',
        message: clr.warning,
        fix: 'Increase sheetGap/kerf or reduce toolDiameterMm so nested parts have >= toolDiameter clearance.',
      });
    }
    if (!clr) {
      add('dxfClearance', false, null, 'clear', 'Provide a sheet nest and a positive toolRadius in mm.', 'missing');
    } else if (clr.clearGapMm == null) {
      add('dxfClearance', true, 'no adjacent parts', 'clear', 'No sheet has two parts.', 'inapplicable');
    } else {
      add('dxfClearance', clr.ok, clr.clearGapMm, `>= ${clr.toolDiameterMm} mm clear`, clr.warning);
    }
  }
  if (constraints.zeroWarnings) {
    const wc = Array.isArray(report?.warnings) ? report.warnings.length : null;
    add(
      'zeroWarnings',
      wc === 0,
      wc,
      0,
      wc === null
        ? 'Builder report has no warnings array to verify.'
        : 'Resolve advisory/structural warnings reported in report.warnings before shipping.',
    );
  }
  return checks;
}

export function evaluateGoals(report, rawGoals, opts = {}) {
  if (rawGoals === null || rawGoals === undefined) {
    return {
      goals: {},
      metAllGoals: report?.ok === true && !verificationEvidence(report).blocked,
      passedCount: 0,
      totalCount: 0,
      failedGoals: [],
      naGoals: [],
      checks: [],
    };
  }
  const goals = validateGoals(rawGoals);
  if (Object.keys(goals).length === 0) {
    return {
      goals: {},
      metAllGoals: report?.ok === true && !verificationEvidence(report).blocked,
      passedCount: 0,
      totalCount: 0,
      failedGoals: [],
      naGoals: [],
      checks: [],
    };
  }
  const checks = _opCheckConstraints(report, goals, opts);
  const failedGoals = checks.filter((c) => !c.pass).map((c) => c.name);
  const naGoals = checks.filter((c) => c.outcome === 'missing').map((c) => c.name);
  const passedCount = checks.filter((c) => c.pass).length;
  return {
    goals,
    metAllGoals: failedGoals.length === 0 && naGoals.length === 0,
    passedCount,
    totalCount: checks.length,
    failedGoals,
    naGoals,
    checks,
  };
}

export function recommendViews(report) {
  const recs = [];
  const byKey = new Map();
  const pushRec = (entry) => {
    const clean = {};
    if (entry.view !== undefined) clean.view = entry.view;
    if (entry.section !== undefined) clean.section = entry.section;
    if (entry.sectionPct !== undefined) clean.sectionPct = entry.sectionPct;
    if (entry.layerY !== undefined) clean.layerY = entry.layerY;
    if (entry.colorBy !== undefined) clean.colorBy = entry.colorBy;
    clean.reason = entry.reason;
    const key = `${clean.view ?? ''}|${clean.section ?? ''}|${clean.sectionPct ?? ''}|${clean.layerY ?? ''}|${clean.colorBy ?? ''}`;
    if (byKey.has(key)) {
      const existing = byKey.get(key);
      if (clean.reason && !existing.reason.includes(clean.reason)) {
        existing.reason = `${existing.reason}; ${clean.reason}`;
      }
      return;
    }
    byKey.set(key, clean);
    recs.push(clean);
  };

  if (report?.spec?.kind === 'enclosure' && Array.isArray(report.spec.cutouts)) {
    const present = new Set(report.spec.cutouts.map((c) => String(c?.face || '').toLowerCase()));
    for (const face of ['left', 'back', 'bottom']) {
      if (present.has(face)) {
        pushRec({ view: face, colorBy: 'part', reason: `Verify ${face} face cutout (hidden in default 4-view)` });
      }
    }
  }
  if (report?.spec?.kind === 'enclosure' && (Number(report.spec.edgeChamfer) > 0 || Number(report.spec.edgeFillet) > 0)) {
    const seamY = Math.max(Number(report.spec.edgeChamfer) || 0, Number(report.spec.edgeFillet) || 0);
    if (report.spec.mountingEars) {
      pushRec({ section: 'layer', layerY: 0.2, reason: 'Verify layer-1 bed contact & mounting ear attachment' });
    }
    pushRec({ section: 'layer', layerY: seamY, reason: 'Verify chamfer/fillet seam slice integrity' });
  }
  const ss = report?.sliceSummary || (report?.slice && typeof report.slice === 'object' ? report.slice : null);
  if (Array.isArray(ss?.thinWallLayers) && ss.thinWallLayers.length > 0 && Number.isFinite(ss.thinWallLayers[0]?.yMm)) {
    pushRec({ section: 'layer', layerY: ss.thinWallLayers[0].yMm, reason: 'Inspect thin-wall layer' });
  }
  if (Number(report?.dfm?.severeTris) > 0) {
    pushRec({ view: 'iso', colorBy: 'overhang', reason: 'Inspect severe overhangs' });
  }
  if (Number(report?.dfm?.undercutTris) > 0 || Number(report?.dfm?.shallowDraftTris) > 0) {
    pushRec({ view: 'iso', colorBy: 'mold_draft', reason: 'Inspect draft/undercuts' });
  }
  if ((report?.fea && !report.fea.ok) || (Number.isFinite(report?.fea?.summary?.minSafetyFactor) && report.fea.summary.minSafetyFactor < 2)) {
    pushRec({ view: 'iso', colorBy: 'fea', reason: 'Inspect high-stress hotspots' });
  }
  return recs;
}

export function buildReview(report, rawGoals = null, prevReportOrReview = null, opts = {}) {
  let goalEval = null;
  if (rawGoals !== null && rawGoals !== undefined) {
    const ev = evaluateGoals(report, rawGoals, opts);
    if (ev.totalCount > 0 || Object.keys(ev.goals).length > 0) goalEval = ev;
  }
  const { poseCnt: poseInts, strokeCnt: strokeViols, prohibitedJoints, blockers: blockerDiags, blocked } = verificationEvidence(report);
  const diags = Array.isArray(report?.diagnostics) ? report.diagnostics : [];
  const blockerCodes = [...new Set(blockerDiags.map((d) => d.code))];
  const diagnosticCounts = diags.length > 0 ? {
    blocker: blockerDiags.length,
    warning: diags.filter((d) => d && d.severity === 'warning').length,
    info: diags.filter((d) => d && d.severity === 'info').length,
  } : null;
  const blockers = [];
  if (prohibitedJoints.length > 0) {
    blockers.push(`${prohibitedJoints.length} prohibited joint(s): ${prohibitedJoints.map((j) => `${j.label} (${j.mode})`).join(', ')}`);
  }
  if (poseInts > 0) blockers.push(`${poseInts} pose/sweep collision(s)`);
  if (strokeViols > 0) blockers.push(`${strokeViols} linkage stroke violation(s)`);
  if (goalEval && Array.isArray(goalEval.naGoals) && goalEval.naGoals.length > 0) {
    blockers.push(`${goalEval.naGoals.length} uncheckable/N/A goal(s): ${goalEval.naGoals.join(', ')}`);
  }
  const packingFailed = opts.exportBed?.ok === false;
  if (packingFailed) {
    blockers.push('print-bed packing failed');
  }
  const sliceFail = (opts.exportSlice !== undefined ? opts.exportSlice : report?.sliceSummary)?.ok === false;
  if (sliceFail) {
    blockers.push('slicer check failed (thin walls below nozzle width)');
  }
  const readyToShip = report?.ok === true && !blocked && !packingFailed && !sliceFail && (goalEval ? goalEval.metAllGoals : true);
  const status = !report?.ok ? 'FAILED_BUILD' : (readyToShip ? 'READY' : 'NEEDS_CHANGES');
  let goalsFlipped = null;
  const previous = prevReportOrReview?.review ?? prevReportOrReview;
  const brief = { goals: goalEval?.goals ?? {}, ...(report?.exemptions ? { exemptions: report.exemptions } : {}) };
  const goalChanges = previous?.goals ? compareBriefs(previous, brief) : [];
  const briefRevision = (previous?.briefRevision ?? 1) + (goalChanges.length ? 1 : 0);
  const thresholdChanged = goalChanges.map((c) => c.name);
  let originalBrief;
  if (previous?.originalBrief || goalChanges.length) {
    const first = previous.originalBrief ?? previous;
    const changes = compareBriefs(first, brief);
    const differentExemptions = changes.some((c) => c.name.startsWith('exemptions.'));
    // A report generated under a new exception cannot establish original clearance.
    // Otherwise re-evaluate the current geometry, isolating any lazy diagnostics.
    const original = differentExemptions ? null : buildReview({
      ...report, diagnostics: [...diags], warnings: [...(report.warnings || [])], hints: [...(report.hints || [])],
    }, first.goals, null, opts);
    originalBrief = {
      goals: first.goals, ...(first.exemptions ? { exemptions: first.exemptions } : {}),
      changes, status: original?.status ?? 'UNVERIFIED', readyToShip: original?.readyToShip ?? false,
      failedGoals: original?.failedGoals ?? first.failedGoals ?? [],
      ...(differentExemptions ? { reason: 'Exemptions changed. Rebuild with the original exemptions to verify. Failed goals are from the last comparable review.' } : {}),
    };
  }
  const prevChecks = prevReportOrReview?.review?.goalChecks
    || prevReportOrReview?.goalChecks
    || prevReportOrReview?.checks
    || null;
  if (Array.isArray(prevChecks) && prevChecks.length > 0 && goalEval) {
    const prevMap = new Map();
    for (const c of prevChecks) {
      if (c && typeof c.name === 'string') prevMap.set(c.name, c);
    }
    const isSkipped = (c) => (
      c.status === 'NA'
      || c.status === 'INAPPLICABLE'
      || c.outcome === 'missing'
      || c.outcome === 'inapplicable'
    );
    const passed = [];
    const regressed = [];
    const stillFailing = [];
    for (const c of goalEval.checks) {
      if (!prevMap.has(c.name) || isSkipped(c)) continue;
      const prevC = prevMap.get(c.name);
      if (isSkipped(prevC)) continue;
      const was = Boolean(prevC.pass);
      const now = Boolean(c.pass);
      if (prevC.target !== undefined && c.target !== undefined && String(prevC.target) !== String(c.target)) {
        c.targetChanged = true;
        if (!thresholdChanged.includes(c.name)) thresholdChanged.push(c.name);
      }
      if (c.targetChanged || briefAffectsCheck(goalChanges, c.name)) continue;
      if (!was && now) passed.push(c.name);
      else if (was && !now) regressed.push(c.name);
      else if (!was && !now) stillFailing.push(c.name);
    }
    goalsFlipped = {
      passed,
      regressed,
      stillFailing,
      ...(thresholdChanged.length > 0 ? { thresholdChanged } : {}),
    };
  }
  const recommendedViews = recommendViews(report);
  const warningCount = Array.isArray(report?.warnings) ? report.warnings.length : 0;
  let nextAction;
  if (!report?.ok || blockerDiags.length) {
    const topHint = (
      blockerDiags.find((d) => typeof d.code === 'string' && d.code.startsWith('JOINT_PROHIBITED_') && d.fix)?.fix
      || blockerDiags.find((d) => d.fix)?.fix
      || (Array.isArray(report?.hints) && report.hints.length > 0 ? report.hints[0] : null)
    );
    nextAction = topHint
      ? `Fix build errors and rebuild before re-evaluating goals. Next fix: ${topHint}`
      : 'Fix build errors/warnings in report.warnings and rebuild before re-evaluating goals.';
  } else if (!readyToShip) {
    const parts = [];
    if (packingFailed) parts.push('Repack on a larger bed or split the oversized parts');
    const missing = goalEval?.checks.find((c) => c.outcome === 'missing');
    if (missing?.hint) parts.push(missing.hint);
    if (goalEval && goalEval.failedGoals.length > 0) {
      parts.push(`Address failed goal(s) [${goalEval.failedGoals.join(', ')}] via patch or optimize`);
    }
    if (blockers.length > 0) {
      parts.push(`Resolve ${blockers.join(' and ')} (adjust pivots, travel paths, clearances, stroke limits, or prohibited joints)`);
    }
    nextAction = parts.length > 0
      ? `${parts.join('; ')}, then re-review.`
      : 'Resolve review blockers and re-review.';
  } else if (recommendedViews.length > 0) {
    nextAction = 'Visually check recommended views/slices, then export shop packet.';
  } else {
    nextAction = 'Export shop packet.';
  }
  return {
    readyToShip,
    status,
    warningCount,
    ...brief,
    briefRevision,
    ...(goalChanges.length ? { goalChanges } : {}),
    ...(originalBrief ? { originalBrief } : {}),
    metAllGoals: goalEval ? goalEval.metAllGoals : readyToShip,
    passedGoals: goalEval ? goalEval.passedCount : 0,
    totalGoals: goalEval ? goalEval.totalCount : 0,
    failedGoals: goalEval ? goalEval.failedGoals : [],
    ...(goalEval && goalEval.naGoals?.length > 0 ? { naGoals: goalEval.naGoals } : {}),
    goalChecks: goalEval ? goalEval.checks : [],
    goalsFlipped,
    thresholdChanged,
    recommendedViews,
    ...(blockers.length > 0 ? { blockers } : {}),
    ...(blockerCodes.length > 0 ? { blockerCodes } : {}),
    ...(diagnosticCounts ? { diagnosticCounts } : {}),
    nextAction,
  };
}

function _opDefaultCandidatesForSpec(baseSpec, constraints, objective, lockedSet = new Set()) {
  const kind = String(baseSpec.kind || '').toLowerCase();
  const cands = [];
  if (kind === 'trailer') {
    const rails = ['shs_1_5x1_5x0120', 'shs_2x2x0120', 'rhs_2x3x0120', 'rhs_2x4x0120'];
    const crosses = ['shs_1x1x0083', 'shs_1_5x1_5x0083', 'shs_1_5x1_5x0120', 'shs_2x2x0120', 'rhs_2x3x0120'];
    const twRange = Array.isArray(constraints.tongueWeightRange) ? constraints.tongueWeightRange : [10, 15];
    const axCoarse = [56, 59, 62, 65, 68];
    const railRank = { shs_1_5x1_5x0120: 1, shs_2x2x0120: 2, rhs_2x3x0120: 3, rhs_2x4x0120: 4 };
    const crossRank = { shs_1x1x0083: 0, shs_1_5x1_5x0083: 1, shs_1_5x1_5x0120: 1, shs_2x2x0120: 2, rhs_2x3x0120: 3 };
    for (const r of rails) {
      for (const cr of crosses) {
        if ((crossRank[cr] ?? 0) > (railRank[r] ?? 0)) continue;
        for (const ax of axCoarse) {
          cands.push({
            railSection: r,
            crossSection: cr,
            axleOffsetPct: ax,
            targetTongueMinPct: twRange[0],
            targetTongueMaxPct: twRange[1],
            ...(constraints.minSafetyFactor !== undefined ? { minSafetyFactor: constraints.minSafetyFactor } : {}),
          });
        }
      }
    }
    return cands;
  }
  if (kind === 'workbench') {
    const curL = parseLengthMm(baseSpec.length, 1524);
    const curD = parseLengthMm(baseSpec.depth, 610);
    const curPlies = Math.max(1, Math.round(Number(baseSpec.topPlies ?? 2)));
    const curLowerShelf = baseSpec.lowerShelf !== false;
    const aprons = ['lumber_2x4', 'lumber_2x6'];
    const legs = ['lumber_4x4', 'lumber_2x4'];
    if ((constraints.maxSheets !== undefined && constraints.maxSheets <= 1) || objective === 'sheets') {
      const sheetH = parseLengthMm(baseSpec.sheetH, 1220);
      const margin = parseLengthMm(baseSpec.sheetMargin, 6);
      const kerf = parseLengthMm(baseSpec.kerf, 3.2);
      const sheetSpacing = Math.max(kerf, parseLengthMm(baseSpec.sheetGap, 0));
      const maxRip2 = Math.floor((sheetH - 2 * margin - sheetSpacing) / 2);
      const legSec = Catalog.sections[baseSpec.legSection || 'lumber_4x4'] || Catalog.sections.lumber_4x4;
      const legD = Math.min(legSec.b, legSec.h);
      const apronSec = Catalog.sections[baseSpec.apronSection || 'lumber_2x4'] || Catalog.sections.lumber_2x4;
      const apronT = Math.min(apronSec.b, apronSec.h);
      const shelfInset = 2 * 55 + legD - apronT;
      const maxRipAll = curLowerShelf
        ? Math.floor((sheetH - 2 * margin - curPlies * sheetSpacing + shelfInset) / (curPlies + 1))
        : Math.floor((sheetH - 2 * margin - (curPlies - 1) * sheetSpacing) / curPlies);
      let depths;
      if (lockedSet.has('depth')) {
        depths = [curD];
      } else {
        const depthSet = new Set();
        const fineFloor = Math.max(450, curD - 60);
        for (let d = curD; d >= fineFloor; d -= 5) depthSet.add(Math.round(d));
        const coarseFloor = Math.max(420, Math.min(curD - 60, maxRipAll - 10));
        for (let d = Math.floor(fineFloor / 10) * 10; d >= coarseFloor; d -= 10) {
          if (d <= curD && d >= 420) depthSet.add(Math.round(d));
        }
        for (const rip of [maxRip2, maxRip2 - 4, maxRipAll, maxRipAll - 2, maxRipAll - 4]) {
          if (rip >= 420 && rip <= curD) depthSet.add(Math.round(rip));
        }
        depths = [...depthSet].sort((a, b) => b - a);
        if (depths.length === 0) depths = [curD];
      }
      let lengths;
      if (lockedSet.has('length')) {
        lengths = [curL];
      } else {
        lengths = [];
        for (let l = curL; l >= Math.max(1100, curL - 180); l -= 40) lengths.push(Math.round(l));
      }
      const pliesList = (lockedSet.has('length') || lockedSet.has('depth')) && !lockedSet.has('topPlies')
        ? [...new Set([curPlies, 1])]
        : [curPlies];
      const shelfList = (lockedSet.has('length') || lockedSet.has('depth')) && !lockedSet.has('lowerShelf')
        ? [...new Set([curLowerShelf, false])]
        : [curLowerShelf];
      for (const d of depths) {
        for (const l of lengths) {
          for (const tp of pliesList) {
            for (const ls of shelfList) {
              for (const a of aprons) {
                const cand = {
                  length: l,
                  depth: d,
                  apronSection: a,
                  legSection: 'lumber_4x4',
                  ...(tp !== curPlies || pliesList.length > 1 ? { topPlies: tp } : {}),
                  ...(ls !== curLowerShelf || shelfList.length > 1 ? { lowerShelf: ls } : {}),
                  ...(constraints.minSafetyFactor !== undefined ? { minSafetyFactor: constraints.minSafetyFactor } : {}),
                };
                cands.push(cand);
              }
            }
          }
        }
      }
      // Keep sheet-aware candidates compact by checking largest lengths/depths first and preserving current plies/shelf
      cands.sort((a, b) => {
        const dA = Math.abs(a.length - curL) + Math.abs(a.depth - curD) * 2;
        const dB = Math.abs(b.length - curL) + Math.abs(b.depth - curD) * 2;
        if (dA !== dB) return dA - dB;
        const pA = ((a.topPlies ?? curPlies) === curPlies ? 0 : 1) + ((a.lowerShelf ?? curLowerShelf) === curLowerShelf ? 0 : 1);
        const pB = ((b.topPlies ?? curPlies) === curPlies ? 0 : 1) + ((b.lowerShelf ?? curLowerShelf) === curLowerShelf ? 0 : 1);
        return pA - pB;
      });
      return cands;
    }
    for (const l of legs) {
      for (const a of aprons) {
        cands.push({ legSection: l, apronSection: a, ...(constraints.minSafetyFactor !== undefined ? { minSafetyFactor: constraints.minSafetyFactor } : {}) });
      }
    }
    return cands;
  }
  if (kind === 'fountain') {
    let drafts = [3, 5, 6, 8, 10];
    if (constraints.minDraftDeg !== undefined) {
      const minD = Number(constraints.minDraftDeg);
      drafts = drafts.filter((d) => d >= minD);
      if (Number.isFinite(minD) && !drafts.some((d) => Math.abs(d - minD) < 1e-6)) {
        drafts.push(minD);
        drafts.sort((a, b) => a - b);
      }
    }
    const curR = parseLengthMm(baseSpec.basinRadius, 210);
    const curH = parseLengthMm(baseSpec.basinHeight, 175);
    const curW = parseLengthMm(baseSpec.wallThick, 28);
    const curPed = baseSpec.includePedestal !== false;
    const radii = (lockedSet.has('basinRadius') || constraints.maxWeightKg === undefined)
      ? [curR]
      : [...new Set([curR, 190, 170, 150, 130].map((v) => Math.round(v * 10) / 10))];
    const walls = (lockedSet.has('wallThick') || constraints.maxWeightKg === undefined)
      ? [curW]
      : [28, 24, 20];
    const hasLockedDim = constraints.maxWeightKg !== undefined && (lockedSet.has('basinRadius') || lockedSet.has('wallThick'));
    const minWall = Math.min(...walls);
    const minSafeH = Math.max(60, Math.ceil(minWall + 34));
    let heights = [curH];
    let pedestals = [curPed];
    if (constraints.maxWeightKg !== undefined && !lockedSet.has('basinHeight')) {
      const hRaw = hasLockedDim
        ? [curH, 150, 125, 105, 85, 70, minSafeH]
        : [curH, Math.round(curH * 0.78), Math.round(curH * 0.58), minSafeH];
      heights = [...new Set(hRaw.filter((h) => h >= minSafeH && h <= curH + 1).map((v) => Math.round(v * 10) / 10))];
      if (heights.length === 0) heights = [curH];
    }
    if (hasLockedDim) {
      pedestals = (!lockedSet.has('includePedestal') && curPed) ? [true, false] : [curPed];
    }
    for (const d of drafts) {
      for (const r of radii) {
        for (const w of walls) {
          for (const h of heights) {
            for (const ped of pedestals) {
              cands.push({
                draftDeg: d,
                basinRadius: r,
                wallThick: w,
                ...(h !== curH ? { basinHeight: h } : {}),
                ...(ped !== curPed ? { includePedestal: ped } : {}),
                ...(constraints.minDraftDeg !== undefined ? { minDraftDeg: Number(constraints.minDraftDeg) } : {}),
              });
            }
          }
        }
      }
    }
    return cands;
  }
  if (kind === 'planter') {
    const slats = lockedSet.has('slatSection')
      ? [baseSpec.slatSection || 'lumber_1x6']
      : ['lumber_1x4', 'lumber_1x6', 'lumber_2x4', 'lumber_2x6'];
    if (baseSpec.slatSection && !slats.includes(baseSpec.slatSection)) slats.unshift(baseSpec.slatSection);
    const caps = lockedSet.has('capSection')
      ? [baseSpec.capSection || 'lumber_2x4']
      : ['lumber_2x4', 'lumber_2x6'];
    if (baseSpec.capSection && !caps.includes(baseSpec.capSection)) caps.unshift(baseSpec.capSection);
    const curL = parseLengthMm(baseSpec.length, 1200);
    const lengths = (constraints.maxSticks !== undefined && !lockedSet.has('length'))
      ? [curL, curL - 80, curL - 160, curL - 240].filter((x) => x >= 700)
      : [curL];
    for (const l of lengths) {
      for (const sl of slats) {
        for (const c of caps) {
          cands.push({ length: l, slatSection: sl, capSection: c });
        }
      }
    }
    return cands;
  }
  if (kind === 'enclosure') {
    const varyShell = (
      constraints.maxMassG !== undefined ||
      constraints.maxFilamentG !== undefined ||
      objective === 'mass' ||
      objective === 'filament' ||
      objective === 'volume'
    );
    if (varyShell) {
      const curWall = parseLengthMm(baseSpec.wall, 2.4);
      const curFloor = parseLengthMm(baseSpec.floor, curWall);
      const curLidType = baseSpec.lidType || 'recessed';
      const walls = lockedSet.has('wall')
        ? [curWall]
        : [...new Set([curWall, 3.0, 2.6, 2.4, 2.2, 2.0, 1.8].map((v) => Number(v.toFixed(2))))];
      const lids = lockedSet.has('lidType')
        ? [curLidType]
        : [...new Set([curLidType, curLidType === 'recessed' ? 'flat' : 'recessed'])];
      const seen = new Set();
      const pushUnique = (cand) => {
        const sig = JSON.stringify(cand);
        if (!seen.has(sig)) {
          seen.add(sig);
          cands.push(cand);
        }
      };
      const varyFloor = !lockedSet.has('floor');
      const varyLidT = !lockedSet.has('lidThickness');
      if (lockedSet.has('wall') && (varyFloor || varyLidT)) {
        const shellThicks = [...new Set([curFloor, 2.6, 2.4, 2.0, 1.8].map((v) => Number(v.toFixed(2))))];
        for (const lt of lids) {
          for (const st of shellThicks) {
            pushUnique({
              ...(varyFloor ? { floor: st } : {}),
              ...(varyLidT ? { lidThickness: st } : {}),
              ...(!lockedSet.has('lidType') ? { lidType: lt } : {}),
            });
          }
        }
      } else {
        for (const w of walls) {
          for (const lt of lids) {
            const uniform = {
              ...(!lockedSet.has('wall') ? { wall: w } : {}),
              ...(varyFloor ? { floor: w } : {}),
              ...(varyLidT ? { lidThickness: w } : {}),
              ...(!lockedSet.has('lidType') ? { lidType: lt } : {}),
            };
            pushUnique(uniform);
            if (varyFloor || varyLidT) {
              pushUnique({
                ...(!lockedSet.has('wall') ? { wall: w } : {}),
                ...(!lockedSet.has('lidType') ? { lidType: lt } : {}),
              });
            }
          }
        }
      }
      return cands.length > 0 ? cands : [{}];
    }
    const walls = [2.0, 2.4, 2.6, 3.0, 3.6];
    const lids = ['recessed', 'flat'];
    for (const w of walls) {
      for (const lt of lids) {
        cands.push({ wall: w, lidType: lt });
      }
    }
    return cands;
  }
  if (kind === 'assembly' && _opIsPlainObject(baseSpec.sectionGroups)) {
    const groupEntries = Object.entries(baseSpec.sectionGroups);
    const sweepDims = [];
    for (const [gKey, secVal] of groupEntries) {
      if (lockedSet.has(gKey) || lockedSet.has(`sectionGroups.${gKey}`) || lockedSet.has('sectionGroups')) continue;
      const ladder = _opSectionLadderFor(secVal);
      if (ladder && ladder.length > 0) {
        sweepDims.push([gKey, ladder]);
      }
    }
    if (sweepDims.length > 0) {
      let acc = [{}];
      for (const [gKey, ladder] of sweepDims) {
        const next = [];
        for (const row of acc) {
          for (const secId of ladder) {
            next.push({ ...row, [gKey]: secId });
          }
        }
        acc = next;
      }
      return acc.map((sg) => ({ sectionGroups: sg }));
    }
  }
  if (objective === 'deflection' || objective === 'safetyFactor') {
    return [{}];
  }
  return [{}];
}

const _OP_SHS_LADDER = [
  'shs_1x1x0083', 'shs_1_25x1_25x0083', 'shs_1_5x1_5x0083', 'shs_1_5x1_5x0120',
  'shs_2x2x0120', 'shs_2x2x0188', 'shs_2x2x0250', 'shs_3x3x0188', 'shs_4x4x0250',
];
const _OP_RHS_LADDER = [
  'rhs_2x3x0120', 'rhs_2x4x0120', 'rhs_2x6x0188', 'rhs_3x5x0188',
];
const _OP_LUMBER_LADDER = [
  'lumber_1x2', 'lumber_1x3', 'lumber_1x4', 'lumber_1x6', 'lumber_1x8', 'lumber_1x10', 'lumber_1x12',
  'lumber_2x2', 'lumber_2x3', 'lumber_2x4', 'lumber_2x6', 'lumber_2x8', 'lumber_2x10', 'lumber_2x12',
  'lumber_4x4', 'lumber_4x6', 'lumber_6x6',
];

function _opSectionLadderFor(secId) {
  if (typeof secId !== 'string') return null;
  if (_OP_SHS_LADDER.includes(secId) || secId.startsWith('shs_')) {
    return _OP_SHS_LADDER.includes(secId) ? _OP_SHS_LADDER.slice() : [secId, ..._OP_SHS_LADDER];
  }
  if (_OP_RHS_LADDER.includes(secId) || secId.startsWith('rhs_')) {
    return _OP_RHS_LADDER.includes(secId) ? _OP_RHS_LADDER.slice() : [secId, ..._OP_RHS_LADDER];
  }
  if (_OP_LUMBER_LADDER.includes(secId) || secId.startsWith('lumber_')) {
    return _OP_LUMBER_LADDER.includes(secId) ? _OP_LUMBER_LADDER.slice() : [secId, ..._OP_LUMBER_LADDER];
  }
  return null;
}

function _opExpandDotPatch(patch) {
  if (!_opIsPlainObject(patch)) return patch;
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!k.includes('.')) {
      if (_opIsPlainObject(v) && _opIsPlainObject(out[k])) {
        out[k] = { ...out[k], ..._opExpandDotPatch(v) };
      } else {
        out[k] = _opIsPlainObject(v) ? _opExpandDotPatch(v) : v;
      }
      continue;
    }
    const parts = k.split('.').filter(Boolean);
    if (parts.length === 0) continue;
    let cur = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (!_opIsPlainObject(cur[seg])) cur[seg] = {};
      cur = cur[seg];
    }
    cur[parts[parts.length - 1]] = _opIsPlainObject(v) ? _opExpandDotPatch(v) : v;
  }
  return out;
}

function _opCartesian(search) {
  const keys = Object.keys(search || {});
  if (keys.length === 0) return [{}];
  let acc = [{}];
  for (const k of keys) {
    const vals = _opExpandRange(search[k]);
    const next = [];
    for (const row of acc) {
      for (const v of vals) {
        next.push({ ...row, [k]: v });
      }
    }
    acc = next;
  }
  return acc;
}

function _opScoreWasmTrailer(forge, baseSpec, candidates, constraints, objective, direction) {
  const groups = new Map();
  const secSet = new Set([baseSpec.railSection || 'rhs_2x3x0120', baseSpec.crossSection || 'shs_2x2x0120']);
  for (const patch of candidates) {
    const sp = patchSpec(baseSpec, patch);
    const L = parseLengthMm(sp.deckLength, 2438);
    const W = parseLengthMm(sp.deckWidth, 1524);
    const tongueL = parseLengthMm(sp.tongueLength, 1150);
    const axleOffsetPct = Number(sp.axleOffsetPct ?? 63);
    const axleX = (L * axleOffsetPct) / 100;
    const rawXs = [0, L * 0.25, L * 0.5, axleX, L * 0.75, L].sort((a, b) => a - b);
    const xs = [];
    for (const x of rawXs) {
      if (xs.length === 0 || Math.abs(x - xs[xs.length - 1]) > 40) xs.push(x);
    }
    const axleIdx = xs.reduce((best, x, i) => (Math.abs(x - axleX) < Math.abs(xs[best] - axleX) ? i : best), 0);
    const rId = sp.railSection || 'rhs_2x3x0120';
    const cId = sp.crossSection || 'shs_2x2x0120';
    const mId = sp.material || 'steel_a500b';
    secSet.add(rId);
    secSet.add(cId);
    const key = `${mId}|${xs.length}|${axleIdx}`;
    if (!groups.has(key)) groups.set(key, { mId, nx: xs.length, axleIdx, items: [] });
    groups.get(key).items.push({ patch, sp, L, W, tongueL, xs, actualAxleX: xs[axleIdx], rId, cId });
  }

  const allSecs = [...secSet].filter((id) => Catalog.sections[id]);
  const secIdxMap = new Map(allSecs.map((id, i) => [id, i]));
  const out = [];

  for (const grp of groups.values()) {
    const steel = Catalog.materials[grp.mId] || Catalog.materials.steel_a500b;
    const fm = new forge.FrameModel();
    const yFrame = 420;
    fm.addNode('HITCH', -1150, yFrame, 0);
    for (let i = 0; i < grp.nx; i++) {
      fm.addNode(`L${i}`, i * 500, yFrame, -762);
      fm.addNode(`R${i}`, i * 500, yFrame, 762);
    }
    fm.defSupport('HITCH', true, true, true, false, false, false);
    fm.defSupport(`L${grp.axleIdx}`, false, true, true, false, false, false);
    fm.defSupport(`R${grp.axleIdx}`, false, true, false, false, false, false);
    fm.addMaterial(grp.mId, grp.mId);
    for (const sid of allSecs) fm.addSection(sid, sid);
    const baseSec = allSecs[0];
    for (let i = 0; i < grp.nx - 1; i++) {
      fm.addMember(`rail_L_${i}`, `L${i}`, `L${i + 1}`, grp.mId, baseSec);
      fm.addMember(`rail_R_${i}`, `R${i}`, `R${i + 1}`, grp.mId, baseSec);
    }
    for (let i = 0; i < grp.nx; i++) {
      fm.addMember(`cross_${i}`, `L${i}`, `R${i}`, grp.mId, baseSec);
    }
    fm.addMember('tongue_L', 'HITCH', 'L0', grp.mId, baseSec);
    fm.addMember('tongue_R', 'HITCH', 'R0', grp.mId, baseSec);
    for (let i = 0; i < grp.nx - 1; i++) {
      fm.addMemberDistLoad(`rail_L_${i}`, 'FY', -1, -1, 0, null, 'Payload');
      fm.addMemberDistLoad(`rail_R_${i}`, 'FY', -1, -1, 0, null, 'Payload');
      fm.addMemberDistLoad(`rail_L_${i}`, 'FY', -1, -1, 0, null, 'Dead');
      fm.addMemberDistLoad(`rail_R_${i}`, 'FY', -1, -1, 0, null, 'Dead');
    }

    const variants = [];
    const meta = [];
    for (const it of grp.items) {
      const { sp, L, W, tongueL, xs, actualAxleX, rId, cId } = it;
      const hw = W * 0.5;
      const hitchX = -tongueL;
      const payloadKg = parseMassKg(sp.payload ?? sp.payloadKg, 1134);
      const dynFactor = Number(sp.dynFactor ?? 1.5);
      const rSi = secIdxMap.get(rId) ?? 0;
      const cSi = secIdxMap.get(cId) ?? 0;
      const rSec = Catalog.sections[rId] || Catalog.sections.rhs_2x3x0120;
      const wAvg = -(payloadKg * 9.81 * 0.5) / L;
      const wSelf = -rSec.a * steel.rho * 9.81;

      const nodes = { HITCH: [hitchX, yFrame, 0] };
      for (let i = 0; i < xs.length; i++) {
        nodes[`L${i}`] = [xs[i], yFrame, -hw];
        nodes[`R${i}`] = [xs[i], yFrame, hw];
      }
      const secIdx = [];
      for (let i = 0; i < xs.length - 1; i++) { secIdx.push(rSi, rSi); }
      for (let i = 0; i < xs.length; i++) {
        const isEnd = i === 0 || i === xs.length - 1;
        secIdx.push(isEnd ? rSi : cSi);
      }
      secIdx.push(rSi, rSi);
      const distW = [];
      for (let i = 0; i < xs.length - 1; i++) distW.push(wAvg, wAvg, wSelf, wSelf);

      variants.push({
        secIdx,
        nodes,
        distW,
        balance: { hitchX, axleX: actualAxleX, payloadKg, payloadX: L * 0.5, extraAxleKg: 48 },
      });
      meta.push({ patch: it.patch, sp, dynFactor });
    }

    // Group by dynFactor so each combo call uses exact factors
    const byDyn = new Map();
    for (let i = 0; i < variants.length; i++) {
      const df = meta[i].dynFactor;
      if (!byDyn.has(df)) byDyn.set(df, { vars: [], metas: [] });
      byDyn.get(df).vars.push(variants[i]);
      byDyn.get(df).metas.push(meta[i]);
    }
    for (const [df, bucket] of byDyn.entries()) {
      const swept = fm.sweep(bucket.vars, { combos: { Dead: 1.0, Payload: df }, useSentinelX2: true });
      for (let i = 0; i < swept.length; i++) {
        const sr = swept[i];
        const m = bucket.metas[i];
        const tMin = Number(m.sp.targetTongueMinPct ?? 10);
        const tMax = Number(m.sp.targetTongueMaxPct ?? 15);
        const minSF = Number(m.sp.minSafetyFactor ?? constraints.minSafetyFactor ?? 1.5);
        const reqSF = constraints.minSafetyFactor ?? minSF;
        const reqBSF = constraints.minBucklingSF;
        const twRange = Array.isArray(constraints.tongueWeightRange) ? constraints.tongueWeightRange : [tMin, tMax];
        let failCnt = 0;
        if (!sr.ok) failCnt += 2;
        if (sr.minSafetyFactor < reqSF) failCnt++;
        if (sr.minSafetyFactor < minSF) failCnt++;
        if (reqBSF !== undefined && sr.minBucklingSF < reqBSF) failCnt++;
        if (constraints.maxDeflectionMm !== undefined && sr.maxDisp > constraints.maxDeflectionMm) failCnt++;
        if (sr.tongueWeightPct < twRange[0] || sr.tongueWeightPct > twRange[1]) failCnt++;
        if (sr.tongueWeightPct < 10 || sr.tongueWeightPct > 15) failCnt++;
        if (constraints.maxWeightKg !== undefined && sr.totalMassKg > constraints.maxWeightKg) failCnt++;
        let score = sr.totalMassKg;
        if (objective === 'deflection') score = sr.maxDisp;
        else if (objective === 'safetyFactor') score = sr.minSafetyFactor;
        out.push({ patch: m.patch, spec: m.sp, failCnt, metAll: failCnt === 0, score, sr });
      }
    }
  }

  out.sort((a, b) => {
    if (a.metAll !== b.metAll) return a.metAll ? -1 : 1;
    if (a.failCnt !== b.failCnt) return a.failCnt - b.failCnt;
    return direction === 'max' ? b.score - a.score : a.score - b.score;
  });
  return out;
}

function _opScoreWasmWorkbench(forge, baseSpec, candidates, constraints, objective, direction) {
  const secSet = new Set([baseSpec.legSection || 'lumber_4x4', baseSpec.apronSection || 'lumber_2x4']);
  for (const patch of candidates) {
    const sp = patchSpec(baseSpec, patch);
    secSet.add(sp.legSection || 'lumber_4x4');
    secSet.add(sp.apronSection || 'lumber_2x4');
  }
  const allSecs = [...secSet].filter((id) => Catalog.sections[id]);
  const secIdxMap = new Map(allSecs.map((id, i) => [id, i]));
  const fm = new forge.FrameModel();
  const baseNodes = [
    ['BL0', -650, 0, -200], ['BR0', 650, 0, -200], ['FR0', 650, 0, 200], ['FL0', -650, 0, 200],
    ['BL1', -650, 200, -200], ['BR1', 650, 200, -200], ['FR1', 650, 200, 200], ['FL1', -650, 200, 200],
    ['BL2', -650, 780, -200], ['BR2', 650, 780, -200], ['FR2', 650, 780, 200], ['FL2', -650, 780, 200],
    ['MB2', 0, 780, -200], ['MF2', 0, 780, 200],
  ];
  for (const [id, x, y, z] of baseNodes) fm.addNode(id, x, y, z);
  fm.defSupport('BL0', true, true, true, false, false, false);
  fm.defSupport('BR0', true, true, true, false, false, false);
  fm.defSupport('FR0', true, true, true, false, false, false);
  fm.defSupport('FL0', true, true, true, false, false, false);
  fm.addMaterial('douglas_fir', 'douglas_fir');
  for (const sid of allSecs) fm.addSection(sid, sid);
  const s0 = allSecs[0];
  fm.addMember('L1a', 'BL0', 'BL1', 'douglas_fir', s0).addMember('L1b', 'BL1', 'BL2', 'douglas_fir', s0);
  fm.addMember('L2a', 'BR0', 'BR1', 'douglas_fir', s0).addMember('L2b', 'BR1', 'BR2', 'douglas_fir', s0);
  fm.addMember('L3a', 'FR0', 'FR1', 'douglas_fir', s0).addMember('L3b', 'FR1', 'FR2', 'douglas_fir', s0);
  fm.addMember('L4a', 'FL0', 'FL1', 'douglas_fir', s0).addMember('L4b', 'FL1', 'FL2', 'douglas_fir', s0);
  fm.addMember('SB', 'BL1', 'BR1', 'douglas_fir', s0).addMember('SF', 'FL1', 'FR1', 'douglas_fir', s0);
  fm.addMember('SL', 'BL1', 'FL1', 'douglas_fir', s0).addMember('SR', 'BR1', 'FR1', 'douglas_fir', s0);
  fm.addMember('AB1', 'BL2', 'MB2', 'douglas_fir', s0).addMember('AB2', 'MB2', 'BR2', 'douglas_fir', s0);
  fm.addMember('AF1', 'FL2', 'MF2', 'douglas_fir', s0).addMember('AF2', 'MF2', 'FR2', 'douglas_fir', s0);
  fm.addMember('AL', 'BL2', 'FL2', 'douglas_fir', s0).addMember('AR', 'BR2', 'FR2', 'douglas_fir', s0);
  fm.addMember('CM', 'MB2', 'MF2', 'douglas_fir', s0);
  fm.addMemberDistLoad('AB1', 'FY', -1, -1, 0, null, 'Live');
  fm.addMemberDistLoad('AB2', 'FY', -1, -1, 0, null, 'Live');
  fm.addMemberDistLoad('AF1', 'FY', -1, -1, 0, null, 'Live');
  fm.addMemberDistLoad('AF2', 'FY', -1, -1, 0, null, 'Live');

  const variants = [];
  const meta = [];
  for (const patch of candidates) {
    const sp = patchSpec(baseSpec, patch);
    const L = parseLengthMm(sp.length, 1524);
    const D = parseLengthMm(sp.depth, 610);
    const H = parseLengthMm(sp.height, 865);
    const loadN = parseForceN(sp.load ?? sp.loadN, 1800);
    const topPlies = Math.max(1, Math.round(Number(sp.topPlies ?? 2)));
    const plyT = parseLengthMm(sp.plyThickness, 19.05);
    const legSecId = sp.legSection || 'lumber_4x4';
    const apronSecId = sp.apronSection || 'lumber_2x4';
    const legSec = Catalog.sections[legSecId] || Catalog.sections.lumber_4x4;
    const apronSec = Catalog.sections[apronSecId] || Catalog.sections.lumber_2x4;
    const lowerShelf = sp.lowerShelf !== false;
    const shelfY = parseLengthMm(sp.shelfHeight, 200);
    const topT = topPlies * plyT;
    const legW = Math.max(legSec.b, legSec.h);
    const legD = Math.min(legSec.b, legSec.h);
    const apronH = Math.max(apronSec.b, apronSec.h);
    const apronT = Math.min(apronSec.b, apronSec.h);
    const fx = Math.max(legW + 40, L * 0.5 - 55 - legW * 0.5);
    const fz = Math.max(legD + 40, D * 0.5 - 55 - legD * 0.5);
    const legH = Math.max(200, H - topT);
    const upperY = legH - apronH * 0.5;
    const wTop = -(loadN * 0.45) / (fx * 2);

    const nodes = {
      BL0: [-fx, 0, -fz], BR0: [fx, 0, -fz], FR0: [fx, 0, fz], FL0: [-fx, 0, fz],
      BL1: [-fx, shelfY, -fz], BR1: [fx, shelfY, -fz], FR1: [fx, shelfY, fz], FL1: [-fx, shelfY, fz],
      BL2: [-fx, upperY, -fz], BR2: [fx, upperY, -fz], FR2: [fx, upperY, fz], FL2: [-fx, upperY, fz],
      MB2: [0, upperY, -fz], MF2: [0, upperY, fz],
    };
    const lSi = secIdxMap.get(legSecId) ?? 0;
    const aSi = secIdxMap.get(apronSecId) ?? 0;
    const secIdx = [
      lSi, lSi, lSi, lSi, lSi, lSi, lSi, lSi,
      aSi, aSi, aSi, aSi, aSi, aSi, aSi, aSi, aSi, aSi, aSi,
    ];
    variants.push({ nodes, secIdx, distW: [wTop, wTop, wTop, wTop] });
    meta.push({ patch, sp, L, D, fx, fz, legW, legD, apronT, topPlies, lowerShelf });
  }

  // Note: add point/rack loads via a base-free check if rackN is non-zero by using first candidate rackN
  const rackN = parseForceN(baseSpec.racking ?? baseSpec.rackingN, 450);
  const loadN0 = parseForceN(baseSpec.load ?? baseSpec.loadN, 1800);
  fm.addNodalLoad('MF2', 'FY', -loadN0 * 0.10, 'Live');
  fm.addNodalLoad('FL2', 'FX', rackN * 0.5, 'Rack');
  fm.addNodalLoad('BL2', 'FX', rackN * 0.5, 'Rack');

  const swept = fm.sweep(variants, { combos: { Live: 1.0, Rack: 1.0 }, useSentinelX2: true });
  const out = [];
  for (let i = 0; i < swept.length; i++) {
    const sr = swept[i];
    const m = meta[i];
    const sp = m.sp;
    let sheetsUsed = 1;
    let sheetWastePct = 0;
    if (constraints.maxSheets !== undefined || objective === 'sheets' || objective === 'waste') {
      const sheetW = parseLengthMm(sp.sheetW, 2440);
      const sheetH = parseLengthMm(sp.sheetH, 1220);
      const kerf = parseLengthMm(sp.kerf, 3.2);
      const sheetSpacing = Math.max(kerf, parseLengthMm(sp.sheetGap, 0));
      const margin = parseLengthMm(sp.sheetMargin, 6);
      const items = [{ label: m.topPlies === 1 ? 'Benchtop' : 'Benchtop Lam', width: m.L, height: m.D, qty: m.topPlies }];
      if (m.lowerShelf) {
        items.push({ label: 'Lower Shelf', width: m.fx * 2 + m.apronT, height: m.fz * 2 + m.apronT, qty: 1 });
      }
      try {
        const sn = forge.nestSheets(items, sheetW, sheetH, { kerf: sheetSpacing, margin });
        sheetsUsed = sn.sheetsUsed;
        sheetWastePct = sn.wastePct;
      } catch {
        sheetsUsed = Infinity;
        sheetWastePct = 100;
      }
    }
    const minSF = Number(sp.minSafetyFactor ?? constraints.minSafetyFactor ?? 2.0);
    const reqSF = constraints.minSafetyFactor ?? minSF;
    const reqBSF = constraints.minBucklingSF;
    const l360 = (m.fx * 2) / 360;
    const enforceL360 = sp.enforceL360 !== false;
    let failCnt = 0;
    if (!sr.ok) failCnt += 2;
    if (sr.minSafetyFactor < reqSF) failCnt++;
    if (sr.minSafetyFactor < minSF) failCnt++;
    if (reqBSF !== undefined && sr.minBucklingSF < reqBSF) failCnt++;
    if (constraints.maxDeflectionMm !== undefined && sr.maxDisp > constraints.maxDeflectionMm) failCnt++;
    if (enforceL360 && sr.maxDisp > l360) failCnt++;
    if (constraints.maxSheets !== undefined && (!Number.isFinite(sheetsUsed) || sheetsUsed <= 0 || sheetsUsed > constraints.maxSheets)) failCnt++;
    let score = sr.totalMassKg;
    if (objective === 'deflection') score = sr.maxDisp;
    else if (objective === 'safetyFactor') score = sr.minSafetyFactor;
    else if (objective === 'sheets') score = sheetsUsed;
    else if (objective === 'waste') score = sheetWastePct;
    out.push({ patch: m.patch, spec: sp, failCnt, metAll: failCnt === 0, score, sr });
  }
  out.sort((a, b) => {
    if (a.metAll !== b.metAll) return a.metAll ? -1 : 1;
    if (a.failCnt !== b.failCnt) return a.failCnt - b.failCnt;
    return direction === 'max' ? b.score - a.score : a.score - b.score;
  });
  return out;
}

function _opScoreWasmFrame(forge, baseSpec, candidates, constraints, objective, direction) {
  const defMatId = baseSpec.material || 'steel_a500b';
  const defSecId = baseSpec.section || 'rhs_2x3x0120';
  const members = Array.isArray(baseSpec.members) ? baseSpec.members : [];
  if (members.length === 0 || !baseSpec.nodes) return null;
  const matIds = new Set([defMatId]);
  const secIds = new Set([defSecId]);
  for (const m of members) {
    if (m.material) matIds.add(m.material);
    if (m.section) secIds.add(m.section);
  }
  for (const patch of candidates) {
    if (patch.section) secIds.add(patch.section);
  }
  const allSecs = [...secIds].filter((id) => Catalog.sections[id]);
  const secIdxMap = new Map(allSecs.map((id, i) => [id, i]));
  const fm = new forge.FrameModel();
  for (const [id, pt] of Object.entries(baseSpec.nodes)) {
    fm.addNode(id, parseLengthMm(pt[0], 0), parseLengthMm(pt[1], 0), parseLengthMm(pt[2], 0));
  }
  for (const [id, sup] of Object.entries(baseSpec.supports || {})) {
    const arr = Array.isArray(sup) ? sup.map(Boolean)
      : (sup === 'fixed' ? [true, true, true, true, true, true]
        : (sup === 'roller_y' ? [false, true, false, false, false, false]
          : (sup === 'roller_yz' ? [false, true, true, false, false, false]
            : [true, true, true, false, false, false])));
    fm.defSupport(id, arr[0], arr[1], arr[2], arr[3], arr[4], arr[5]);
  }
  for (const id of matIds) fm.addMaterial(id, id);
  for (const id of allSecs) fm.addSection(id, id);
  for (const m of members) {
    fm.addMember(m.name, m.ni, m.nj, m.material || defMatId, m.section || defSecId, m.rotationDeg || 0, m.releases || null, m.effectiveLengthK || 0);
  }
  const combo = baseSpec.combo && typeof baseSpec.combo === 'object' ? { ...baseSpec.combo } : { Default: 1.0 };
  for (const ld of (baseSpec.loads || [])) {
    const cname = ld.caseName || 'Default';
    if (!combo[cname] && baseSpec.combo === undefined && baseSpec.combos === undefined) combo[cname] = 1.0;
    const ldDir = String(ld.dir || '');
    const isMom = /^m[xyz]$/i.test(ldDir);
    if (ld.kind === 'nodal') fm.addNodalLoad(ld.target, ld.dir, isMom ? parseMomentNmm(ld.mag, 0) : parseForceN(ld.mag, 0), cname);
    else if (ld.kind === 'memberPoint') fm.addMemberPtLoad(ld.target, ld.dir, isMom ? parseMomentNmm(ld.mag, 0) : parseForceN(ld.mag, 0), parseLengthMm(ld.x, 0), cname);
    else if (ld.kind === 'memberDist') {
      const w1 = parseDistributedLoadNPerMm(ld.w1, 0);
      const w2 = ld.w2 !== undefined && ld.w2 !== null ? parseDistributedLoadNPerMm(ld.w2, w1) : w1;
      fm.addMemberDistLoad(ld.target, ld.dir, w1, w2, parseLengthMm(ld.x1, 0), ld.x2 !== undefined && ld.x2 !== null ? parseLengthMm(ld.x2, 0) : null, cname);
    }
  }
  const variants = candidates.map((patch) => {
    const sp = patchSpec(baseSpec, patch);
    const si = secIdxMap.get(sp.section || defSecId) ?? 0;
    return { secIdx: members.map((m) => (patch.section ? si : (secIdxMap.get(m.section || defSecId) ?? si))) };
  });
  const swept = fm.sweep(variants, { combos: baseSpec.combos || combo });
  const out = swept.map((sr, i) => {
    const sp = patchSpec(baseSpec, candidates[i]);
    const minSF = Number(sp.minSafetyFactor ?? constraints.minSafetyFactor ?? 1.5);
    const reqSF = constraints.minSafetyFactor ?? minSF;
    const reqBSF = constraints.minBucklingSF ?? minSF;
    let failCnt = 0;
    if (!sr.ok) failCnt += 2;
    if (sr.minSafetyFactor < reqSF) failCnt++;
    if (sr.minBucklingSF < reqBSF) failCnt++;
    if (constraints.maxDeflectionMm !== undefined && sr.maxDisp > constraints.maxDeflectionMm) failCnt++;
    if (constraints.maxWeightKg !== undefined && sr.totalMassKg > constraints.maxWeightKg) failCnt++;
    let score = sr.totalMassKg;
    if (objective === 'deflection') score = sr.maxDisp;
    else if (objective === 'safetyFactor') score = sr.minSafetyFactor;
    return { patch: candidates[i], spec: sp, failCnt, metAll: failCnt === 0, score, sr };
  });
  out.sort((a, b) => {
    if (a.metAll !== b.metAll) return a.metAll ? -1 : 1;
    if (a.failCnt !== b.failCnt) return a.failCnt - b.failCnt;
    return direction === 'max' ? b.score - a.score : a.score - b.score;
  });
  return out;
}

function _opConstraintSpecPatch(kind, constraints, lockedSet) {
  const out = {};
  const k = String(kind || '').toLowerCase();
  if (k === 'trailer' || k === 'workbench' || k === 'frame' || k === 'planter') {
    for (const key of ['minSafetyFactor', 'minBucklingSF', 'minJointSF']) {
      if (constraints[key] !== undefined && !lockedSet.has(key)) {
        out[key] = Number(constraints[key]);
      }
    }
  }
  if (k === 'frame' && constraints.maxDeflectionMm !== undefined && !lockedSet.has('maxDeflectionMm')) {
    out.maxDeflectionMm = parseLengthMm(constraints.maxDeflectionMm, NaN);
  }
  if (k === 'trailer' && Array.isArray(constraints.tongueWeightRange) && constraints.tongueWeightRange.length === 2) {
    if (!lockedSet.has('targetTongueMinPct')) out.targetTongueMinPct = Number(constraints.tongueWeightRange[0]);
    if (!lockedSet.has('targetTongueMaxPct')) out.targetTongueMaxPct = Number(constraints.tongueWeightRange[1]);
  }
  if (k === 'fountain' && constraints.minDraftDeg !== undefined && !lockedSet.has('minDraftDeg')) {
    out.minDraftDeg = Number(constraints.minDraftDeg);
  }
  return out;
}

function _opPatchPaths(patch, prefix = '') {
  return Object.keys(patch).sort().flatMap((key) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return _opIsPlainObject(patch[key]) ? _opPatchPaths(patch[key], path) : [path];
  });
}

export async function optimizeDesign(forge, target, goalSpec = {}, evalOpts = {}) {
  const t0 = performance.now();
  const { constraints, lockList, lockedSet } = _opValidateGoalSpec(goalSpec);
  const overrideTitle = (typeof goalSpec.title === 'string' && goalSpec.title.trim().length > 0) ? goalSpec.title.trim() : null;
  const objective = goalSpec.objective || 'mass';
  const direction = goalSpec.direction || (objective === 'safetyFactor' ? 'max' : 'min');
  const maxEval = Math.max(1, Math.min(600, Math.round(Number(goalSpec.maxEvaluations ?? 100))));

  let evalFn;
  let mode = 'spec';
  let baseSpec = null;
  let baseParams = {};
  let constraintSpecPatch = {};

  if (typeof target === 'function') {
    mode = 'fn';
    evalFn = async (params) => ({ report: await target(params), spec: null, params });
  } else if (target && typeof target === 'object' && typeof target.code === 'string') {
    mode = 'code';
    baseParams = { ...(target.baseParams || {}) };
    const compiled = await compileCodemodeScript(target.code, forge, baseParams);
    if (typeof compiled.build !== 'function') {
      throw new Error('optimizeDesign code target must export async function build(forge, params).');
    }
    const mergedDefaults = { ...(compiled.meta?.defaults || {}), ...baseParams };
    baseParams = mergedDefaults;
    evalFn = async (patch) => {
      const p = { ...baseParams, ...patch };
      return { report: await compiled.build(forge, p), spec: null, params: p };
    };
  } else if (target && typeof target === 'object' && target.kind) {
    mode = 'spec';
    baseSpec = overrideTitle ? { ...target, title: overrideTitle } : target;
    constraintSpecPatch = _opConstraintSpecPatch(baseSpec.kind, constraints, lockedSet);
    evalFn = async (patch, withConstraints = true) => {
      const expanded = _opExpandDotPatch(patch);
      const mergedPatch = withConstraints ? { ...constraintSpecPatch, ...expanded } : expanded;
      const sp = patchSpec(baseSpec, mergedPatch);
      return { report: buildDesign(forge, sp), spec: sp, params: mergedPatch };
    };
  } else {
    throw new Error('forge.optimize expects a declarative spec ({ kind, ... }), { code, baseParams }, or an async builder function.');
  }

  const startEval = await evalFn({}, false);
  const startReport = startEval.report;
  noteSourceChanges(startReport, evalOpts.previousReport);
  const startScore = _opExtractMetric(startReport, objective, evalOpts);
  const startChecks = _opCheckConstraints(startReport, constraints, evalOpts);
  const startMet = startChecks.every((c) => c.pass);

  const hasCustomSearch = Boolean(goalSpec.search && Object.keys(goalSpec.search).length > 0);
  let rawCandidates = hasCustomSearch
    ? _opCartesian(goalSpec.search).map(_opExpandDotPatch)
    : (mode === 'spec' ? _opDefaultCandidatesForSpec(baseSpec, constraints, objective, lockedSet) : [{}]);
  if (lockedSet.size > 0) {
    const stripLocked = (obj, prefix = '') => {
      const clean = {};
      for (const [k, v] of Object.entries(obj || {})) {
        const path = prefix ? `${prefix}.${k}` : k;
        if (lockedSet.has(k) || lockedSet.has(path)) continue;
        if (_opIsPlainObject(v)) {
          const inner = stripLocked(v, path);
          if (Object.keys(inner).length > 0) clean[k] = inner;
        } else {
          clean[k] = v;
        }
      }
      return clean;
    };
    const seenPatches = new Set();
    const filtered = [];
    for (const patch of rawCandidates) {
      const clean = stripLocked(patch);
      const sig = JSON.stringify(clean);
      if (!seenPatches.has(sig)) {
        seenPatches.add(sig);
        filtered.push(clean);
      }
    }
    rawCandidates = filtered.length > 0 ? filtered : [{}];
  }

  const specKind = mode === 'spec' ? String(baseSpec.kind || '').toLowerCase() : '';
  const canUseSweep = (
    goalSpec.useWasmSweep !== false &&
    mode === 'spec' &&
    typeof forge.FrameModel?.prototype?.sweep === 'function' &&
    (specKind === 'trailer' || specKind === 'workbench' || specKind === 'frame') &&
    !baseSpec.combos &&
    !baseSpec.joints &&
    constraints.zeroUndercuts === undefined &&
    constraints.zeroShallowDraft === undefined &&
    constraints.minDraftDeg === undefined &&
    constraints.fitsSinglePrintPlate === undefined &&
    constraints.maxPlates === undefined &&
    constraints.maxPrintTimeMin === undefined &&
    constraints.maxCutWastePct === undefined &&
    constraints.maxSheetWastePct === undefined &&
    !constraints.zeroWarnings &&
    !constraints.zeroThinWalls &&
    !constraints.dxfClearance &&
    (specKind !== 'workbench' || (constraints.maxSticks === undefined && !constraints.zeroInterference)) &&
    (specKind !== 'trailer' || (constraints.maxSticks === undefined && objective !== 'sticks' && objective !== 'waste')) &&
    (specKind !== 'frame' || (constraints.maxSticks === undefined && objective !== 'sticks' && objective !== 'waste' && !baseSpec.addSelfWeight && rawCandidates.every((p) => !Object.keys(p).some((k) => k !== 'section' && k !== 'minSafetyFactor' && k !== 'minBucklingSF' && k !== 'minJointSF' && k !== 'maxDeflectionMm'))))
  );

  // If candidate grid exceeds budget, stride-sample evenly instead of blind prefix truncation.
  // Reserve 1 evaluation slot for the already-run baseline (iterations starts at 1).
  const sweepMaxEval = canUseSweep && goalSpec.maxEvaluations === undefined
    ? Math.min(256, Math.max(120, rawCandidates.length + 1))
    : maxEval;
  // The empty patch is the baseline, which already consumed one slot.
  rawCandidates = rawCandidates.filter((patch) => Object.keys(patch).length);
  let candidates = rawCandidates;
  let truncatedFrom = null;
  const sampleCount = sweepMaxEval - 1;
  if (rawCandidates.length > sampleCount) {
    truncatedFrom = rawCandidates.length;
    candidates = [];
    const stride = sampleCount > 1 ? (rawCandidates.length - 1) / (sampleCount - 1) : 0;
    for (let i = 0; i < sampleCount; i++) {
      candidates.push(rawCandidates[Math.round(i * stride)]);
    }
  }
  const scored = [{
    patch: {},
    spec: startEval.spec,
    params: startEval.params,
    report: startReport,
    score: startScore,
    checks: startChecks,
    metAll: startMet,
  }];

  const cmp = (a, b) => {
    if (a.metAll !== b.metAll) return a.metAll ? -1 : 1;
    const aFail = a.checks.filter((c) => !c.pass).length;
    const bFail = b.checks.filter((c) => !c.pass).length;
    if (aFail !== bFail) return aFail - bFail;
    if (direction === 'max') return b.score - a.score;
    return a.score - b.score;
  };

  let iterations = 1;
  let fullBuilds = 1;
  let usedWasmSweep = false;
  let sweepEvaluated = 0;
  let sweepMs = 0;

  // A parse error can abort a batch before it returns any scores. Retry the
  // sampled patches individually so one invalid input cannot hide the others.
  let sweepFailure = null;
  function rankBatch(patches) {
    const scorer = specKind === 'trailer' ? _opScoreWasmTrailer
      : specKind === 'workbench' ? _opScoreWasmWorkbench : _opScoreWasmFrame;
    const t = performance.now();
    try {
      return scorer(forge, baseSpec, patches, constraints, objective, direction);
    } catch (err) {
      sweepFailure = serializeForgeError(err).error.slice(0, 240);
      return null;
    } finally {
      sweepMs = Number((sweepMs + performance.now() - t).toFixed(2));
    }
  }

  // Keep failed attempts out of the ranking, but give the next search a repairable example.
  const searchFailures = { count: 0, groups: [], omitted: 0 };
  async function evaluatePatch(patch) {
    try {
      const ev = await evalFn(patch);
      noteSourceChanges(ev.report, evalOpts.previousReport);
      const checks = _opCheckConstraints(ev.report, constraints, evalOpts);
      const score = _opExtractMetric(ev.report, objective, evalOpts);
      fullBuilds++;
      return { patch, ...ev, score, checks, metAll: checks.every((c) => c.pass) };
    } catch (err) {
      const diagnostic = serializeForgeError(err);
      const code = String(err?.code || diagnostic.code).slice(0, 80);
      const path = String(err?.path || err?.target || _opPatchPaths(patch).join(',')).slice(0, 160);
      searchFailures.count++;
      const group = searchFailures.groups.find((g) => g.code === code && g.path === path);
      if (group) group.count++;
      else if (searchFailures.groups.length >= 8) searchFailures.omitted++;
      else {
        const example = JSON.stringify(patch);
        searchFailures.groups.push({
          code, path, count: 1, message: diagnostic.error.slice(0, 240),
          ...(example.length <= 512 ? { patch: JSON.parse(example) } : { patchPreview: example.slice(0, 512) }),
        });
      }
      return null;
    }
  }

  if (canUseSweep && candidates.length > 0) {
    // Avoid workbench sweep mismatch if load is varied in search (since MF2 point load depends on loadN).
    const wbVaryLoad = specKind === 'workbench' && candidates.some((p) => p.load !== undefined || p.loadN !== undefined || p.racking !== undefined || p.rackingN !== undefined);
    if (!wbVaryLoad) {
      const ranked = rankBatch(candidates);
      if (Array.isArray(ranked) && ranked.length > 0) {
        usedWasmSweep = true;
        sweepEvaluated = ranked.length;
        iterations += ranked.length;
        // Build full 3D solids for top-ranked swept finalists (more if verifying joint SF post-sweep).
        const finalistCap = constraints.minJointSF !== undefined ? 8 : 3;
        const finalists = ranked.slice(0, Math.min(finalistCap, ranked.length));
        let foundFeasible = false;
        for (const fin of finalists) {
          const candidate = await evaluatePatch(fin.patch);
          if (!candidate) continue;
          scored.push(candidate);
          if (candidate.metAll) { foundFeasible = true; break; }
        }
        // If joint SF constraint rejected all top swept finalists, fall back to JS sweep.
        if (constraints.minJointSF !== undefined && !foundFeasible && !scored[0].metAll) {
          usedWasmSweep = false;
        }
        scored.sort(cmp);
        // Fine trailer axle refinement inside WASM sweep!
        if (usedWasmSweep && specKind === 'trailer' && scored.length > 0 && !goalSpec.search?.axleOffsetPct && iterations < sweepMaxEval) {
          const win = scored[0];
          const axCenter = Number(win.spec?.axleOffsetPct ?? 63);
          const finePatches = [axCenter - 1, axCenter - 0.5, axCenter + 0.5, axCenter + 1]
            .filter((v) => v >= 50 && v <= 72)
            .slice(0, sweepMaxEval - iterations)
            .map((ax) => ({ ...win.patch, axleOffsetPct: Number(ax.toFixed(2)) }));
          if (finePatches.length > 0) {
            const fineRanked = rankBatch(finePatches);
            if (fineRanked) sweepEvaluated += finePatches.length;
            iterations += finePatches.length;
            const finalists = fineRanked ? fineRanked.slice(0, 1).map((r) => r.patch) : finePatches;
            for (const patch of finalists) {
              const candidate = await evaluatePatch(patch);
              if (candidate) scored.push(candidate);
            }
            scored.sort(cmp);
          }
        }
      }
    }
  }

  if (!usedWasmSweep) {
    for (const patch of candidates) {
      if (iterations >= maxEval) break;
      iterations++;
      const candidate = await evaluatePatch(patch);
      if (candidate) scored.push(candidate);
    }
    scored.sort(cmp);

    // Local fine refinement for trailer axleOffsetPct around winning band
    if (mode === 'spec' && baseSpec.kind === 'trailer' && scored.length > 0 && !goalSpec.search?.axleOffsetPct && iterations < maxEval) {
      const win = scored[0];
      const axCenter = Number(win.spec?.axleOffsetPct ?? 63);
      const fineOffsets = [axCenter - 1, axCenter - 0.5, axCenter + 0.5, axCenter + 1].filter((v) => v >= 50 && v <= 72);
      for (const ax of fineOffsets) {
        if (iterations >= maxEval) break;
        const patch = { ...win.patch, axleOffsetPct: Number(ax.toFixed(2)) };
        iterations++;
        const candidate = await evaluatePatch(patch);
        if (candidate) scored.push(candidate);
      }
      scored.sort(cmp);
    }
  }

  let best = scored[0];
  if (mode === 'spec' && Object.keys(constraintSpecPatch).length > 0) {
    if (Object.keys(best.patch || {}).length === 0) {
      best = await evaluatePatch(constraintSpecPatch) ?? best;
    } else {
      best = { ...best, patch: { ...constraintSpecPatch, ...best.patch } };
    }
  }
  if (overrideTitle && best?.report && typeof best.report === 'object' && mode !== 'spec') {
    best.report.title = overrideTitle;
  }
  const changedParams = {};
  for (const [k, v] of Object.entries(best.patch || {})) {
    const fromVal = mode === 'spec' ? (startReport?.spec?.[k] ?? baseSpec?.[k]) : baseParams?.[k];
    const toVal = mode === 'spec' ? (best.report?.spec?.[k] ?? best.spec?.[k] ?? v) : (best.params?.[k] ?? v);
    if (JSON.stringify(fromVal) !== JSON.stringify(toVal)) {
      changedParams[k] = { from: fromVal, to: toVal };
    }
  }
  let bestParamsOut = best.params;
  if (mode === 'spec' && Object.keys(best.patch || {}).length === 0) {
    const winSpec = best.report?.spec || best.spec || baseSpec || {};
    const searchKeys = hasCustomSearch
      ? Object.keys(goalSpec.search)
      : [...new Set(rawCandidates.flatMap((c) => Object.keys(c || {})))];
    if (searchKeys.length > 0) {
      bestParamsOut = {};
      for (const sk of searchKeys) {
        if (winSpec[sk] !== undefined) bestParamsOut[sk] = winSpec[sk];
      }
    }
  }
  const metAll = Boolean(best.metAll) && (!Array.isArray(best.checks) || best.checks.every((c) => c.pass));
  const warnings = [];
  if (sweepFailure) warnings.push(`Batch scoring failed. Retried individually. ${sweepFailure}`);
  if (searchFailures.count) warnings.push(`${searchFailures.count} candidate evaluations threw errors. See searchFailures for examples.`);
  const dimChanges = Object.keys(changedParams).filter((k) => _opEnvelopeDimKeys.has(k) && !(goalSpec.search && Object.prototype.hasOwnProperty.call(goalSpec.search, k)));
  if (dimChanges.length > 0) {
    const desc = dimChanges.map((k) => `${k}: ${changedParams[k].from} -> ${changedParams[k].to}`).join(', ');
    warnings.push(`Optimizer adjusted envelope dimension(s) via default search grid (${desc}). Pass lock: ${JSON.stringify(dimChanges)} to keep them fixed.`);
  }
  const featureDrops = ['includePedestal', 'lowerShelf'].filter(
    (k) => changedParams[k] && changedParams[k].from === true && changedParams[k].to === false && !(goalSpec.search && Object.prototype.hasOwnProperty.call(goalSpec.search, k)),
  );
  if (featureDrops.length > 0) {
    const desc = featureDrops.map((k) => `${k}: true -> false`).join(', ');
    warnings.push(`Optimizer disabled feature(s) via default search grid (${desc}). Pass lock: ${JSON.stringify(featureDrops)} to keep them enabled.`);
  }
  const hasAsmSectionGroups = specKind === 'assembly' && _opIsPlainObject(baseSpec?.sectionGroups) && Object.keys(baseSpec.sectionGroups).length > 0;
  const hasAsmVars = specKind === 'assembly' && _opIsPlainObject(baseSpec?.vars) && Object.keys(baseSpec.vars).length > 0;
  const assemblyNoSweep = specKind === 'assembly'
    && iterations <= 1
    && Object.keys(changedParams).length === 0
    && (!metAll || (!hasCustomSearch && !hasAsmSectionGroups && !hasAsmVars));
  if (assemblyNoSweep) {
    warnings.push('kind: "assembly" has no default top-level sweep parameters and requires explicit search parameter paths (or manual section edits) to optimize.');
  }
  const elapsedMs = Number((performance.now() - t0).toFixed(1));
  const diffFromStart = diffReports(startReport, best.report);
  const seenTop = new Set();
  const topCandidates = [];
  for (const c of scored) {
    const sig = JSON.stringify(c.report?.spec || c.spec || c.params || c.patch);
    if (seenTop.has(sig)) continue;
    seenTop.add(sig);
    topCandidates.push({
      patch: c.patch,
      score: Number.isFinite(c.score) ? Number(c.score.toFixed(3)) : null,
      metAllConstraints: c.metAll,
      failedConstraints: c.checks.filter((ck) => !ck.pass).map((ck) => ck.name),
    });
    if (topCandidates.length >= 5) break;
  }

  const truncNote = truncatedFrom ? ` (stride-sampled from ${truncatedFrom} grid candidates)` : '';
  const sweepNote = usedWasmSweep ? ` [WASM sweep: ${sweepEvaluated} in ${sweepMs} ms, ${fullBuilds} full builds]` : '';
  const assemblyNote = assemblyNoSweep
    ? ' Note: kind: "assembly" has no default top-level sweep parameters and requires explicit search parameter paths (or manual section edits) to optimize.'
    : '';
  const explanation = (best.metAll
    ? `Found feasible design in ${iterations} evaluations (${elapsedMs} ms)${sweepNote}${truncNote} with ${objective}=${Number.isFinite(best.score) ? best.score.toFixed(2) : best.score} (${direction}).`
    : `No candidate satisfied all constraints within ${iterations} evaluations (${elapsedMs} ms)${sweepNote}${truncNote}. Closest candidate failed: ${best.checks.filter((c) => !c.pass).map((c) => `${c.name} (${c.actual} vs ${c.target})`).join(', ')}.`) + assemblyNote;

  const limit = sweepEvaluated ? sweepMaxEval : maxEval;
  const searchUsed = hasCustomSearch
    ? goalSpec.search
    : {
        domainDefault: mode === 'spec' ? baseSpec.kind : 'none',
        candidateCount: rawCandidates.length,
        ...(lockList.length > 0 ? { lockedParams: lockList } : {}),
      };

  return {
    ok: metAll,
    metAllConstraints: metAll,
    iterations,
    elapsedMs,
    searchBudget: {
      limit, exhausted: iterations >= limit,
      omittedCandidates: rawCandidates.length - Math.min(candidates.length, limit - 1),
    },
    ...(searchFailures.count ? { searchFailures } : {}),
    sweepStats: { usedWasmSweep, sweepEvaluated, fullBuilds, sweepMs },
    objective,
    direction,
    score: Number.isFinite(best.score) ? Number(best.score.toFixed(3)) : null,
    searchUsed,
    bestSpec: best.spec,
    bestParams: bestParamsOut,
    changedParams,
    warnings,
    bestReport: best.report,
    startReport,
    diffFromStart,
    constraintChecks: best.checks,
    topCandidates,
    explanation,
  };
}

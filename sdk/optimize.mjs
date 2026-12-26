// Goal-driven WASM constraint auto-solver for blood-forge v0.5.0.
// All private helpers use the `_op` prefix for pack_studio.mjs concatenation safety.
import { buildDesign, patchSpec } from './builders.mjs';
import { compileCodemodeScript, diffReports } from './codemode.mjs';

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

function _opExtractMetric(report, objective) {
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
  if (objective === 'volume') return Number(m.volumeCm3 ?? Infinity);
  if (Number.isFinite(m[objective])) return m[objective];
  return Number(m.volumeCm3 ?? 0);
}

function _opCheckConstraints(report, constraints = {}) {
  const checks = [];
  const add = (name, pass, actual, target) => checks.push({ name, pass: Boolean(pass), actual, target });

  if (constraints.ok !== false) {
    add('ok', Boolean(report?.ok), Boolean(report?.ok), true);
  }
  if (constraints.minSafetyFactor !== undefined) {
    const sf = report?.fea?.ok ? report.fea.summary.minSafetyFactor : (report?.metrics?.safetyFactor ?? 0);
    add('minSafetyFactor', sf >= constraints.minSafetyFactor, Number(Number(sf).toFixed(2)), `>= ${constraints.minSafetyFactor}`);
  }
  if (constraints.maxDeflectionMm !== undefined) {
    const d = report?.fea?.ok ? report.fea.summary.maxDisp : (report?.metrics?.maxDeflectionMm ?? Infinity);
    add('maxDeflectionMm', d <= constraints.maxDeflectionMm, Number(Number(d).toFixed(2)), `<= ${constraints.maxDeflectionMm}`);
  }
  if (Array.isArray(constraints.tongueWeightRange) && constraints.tongueWeightRange.length === 2) {
    const [lo, hi] = constraints.tongueWeightRange;
    const tw = report?.balance?.tongueWeightPct ?? report?.metrics?.tongueWeightPct ?? NaN;
    add('tongueWeightRange', Number.isFinite(tw) && tw >= lo && tw <= hi, Number.isFinite(tw) ? Number(tw.toFixed(2)) : null, `[${lo}, ${hi}]%`);
  }
  if (constraints.maxSheets !== undefined) {
    const sh = report?.sheetNest?.sheetsUsed ?? report?.metrics?.sheets4x8Needed ?? report?.metrics?.sheetsNeeded ?? Infinity;
    add('maxSheets', sh <= constraints.maxSheets, sh, `<= ${constraints.maxSheets}`);
  }
  if (constraints.maxSticks !== undefined) {
    const st = report?.cutList?.sticksUsed ?? report?.metrics?.sticksNeeded ?? report?.metrics?.boards8ftNeeded ?? Infinity;
    add('maxSticks', st <= constraints.maxSticks, st, `<= ${constraints.maxSticks}`);
  }
  if (constraints.maxWeightKg !== undefined) {
    const wt = report?.metrics?.curedWeightKg ?? report?.metrics?.frameMassKg ?? report?.fea?.summary?.totalMassKg ?? report?.metrics?.wetSoilWeightKg ?? Infinity;
    add('maxWeightKg', wt <= constraints.maxWeightKg, wt, `<= ${constraints.maxWeightKg}`);
  }
  if (constraints.maxMassG !== undefined) {
    const mg = report?.metrics?.estimatedMassG ?? Infinity;
    add('maxMassG', mg <= constraints.maxMassG, mg, `<= ${constraints.maxMassG}`);
  }
  if (constraints.zeroInterference) {
    const cnt = Array.isArray(report?.interferences) ? report.interferences.length : 0;
    add('zeroInterference', cnt === 0, cnt, 0);
  }
  if (constraints.zeroUndercuts) {
    const uc = Number(report?.dfm?.undercutTris ?? 0);
    add('zeroUndercuts', uc === 0, uc, 0);
  }
  if (constraints.fitsSinglePrintPlate) {
    const fits = Boolean(report?.metrics?.fitsSinglePrintPlate);
    add('fitsSinglePrintPlate', fits, fits, true);
  }
  return checks;
}

function _opDefaultCandidatesForSpec(baseSpec, constraints, objective) {
  const kind = String(baseSpec.kind || '').toLowerCase();
  const cands = [];
  if (kind === 'trailer') {
    const rails = ['shs_1_5x1_5x0120', 'shs_2x2x0120', 'rhs_2x3x0120', 'rhs_2x4x0120'];
    const crosses = ['shs_1_5x1_5x0120', 'shs_2x2x0120', 'rhs_2x3x0120'];
    const twRange = Array.isArray(constraints.tongueWeightRange) ? constraints.tongueWeightRange : [10, 15];
    const axCoarse = [56, 59, 61, 63, 64, 65, 67, 69];
    for (const r of rails) {
      for (const cr of crosses) {
        if (cr === 'rhs_2x3x0120' && r === 'shs_1_5x1_5x0120') continue;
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
    const curL = Number(baseSpec.length ?? 1524);
    const curD = Number(baseSpec.depth ?? 610);
    const aprons = ['lumber_2x4', 'lumber_2x6'];
    const legs = ['lumber_4x4', 'lumber_2x4'];
    if (constraints.maxSheets !== undefined && constraints.maxSheets <= 1) {
      const sheetW = Number(baseSpec.sheetW ?? 2440);
      const sheetH = Number(baseSpec.sheetH ?? 1220);
      const depths = [];
      // Generate depths descending from current down toward half-sheet width minus kerf/margin
      for (let d = curD; d >= Math.max(480, curD - 60); d -= 5) depths.push(Math.round(d));
      // Ensure exact single-sheet rip candidates around (sheetH - 2*margin - kerf) / 2 are included
      const maxRip = Math.floor((sheetH - 2 * Number(baseSpec.sheetMargin ?? 6) - Number(baseSpec.kerf ?? 3.2)) / 2);
      if (maxRip >= 480 && !depths.includes(maxRip)) depths.push(maxRip);
      if (maxRip - 4 >= 480 && !depths.includes(maxRip - 4)) depths.push(maxRip - 4);
      const lengths = [];
      for (let l = curL; l >= Math.max(1100, curL - 180); l -= 40) lengths.push(Math.round(l));
      for (const d of depths) {
        for (const l of lengths) {
          for (const a of aprons) {
            cands.push({ length: l, depth: d, apronSection: a, legSection: 'lumber_4x4', ...(constraints.minSafetyFactor !== undefined ? { minSafetyFactor: constraints.minSafetyFactor } : {}) });
          }
        }
      }
      // Keep sheet-aware candidates compact by checking largest lengths/depths first
      cands.sort((a, b) => (Math.abs(a.length - curL) + Math.abs(a.depth - curD) * 2) - (Math.abs(b.length - curL) + Math.abs(b.depth - curD) * 2));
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
    const drafts = [3, 4, 5, 6, 8, 10];
    const radii = constraints.maxWeightKg !== undefined ? [210, 190, 175, 160, 145] : [Number(baseSpec.basinRadius ?? 210)];
    const walls = constraints.maxWeightKg !== undefined ? [28, 24, 20] : [Number(baseSpec.wallThick ?? 28)];
    for (const d of drafts) {
      for (const r of radii) {
        for (const w of walls) {
          cands.push({ draftDeg: d, basinRadius: r, wallThick: w });
        }
      }
    }
    return cands;
  }
  if (kind === 'planter') {
    const slats = ['lumber_1x4', 'lumber_1x6'];
    const caps = ['lumber_2x4', 'lumber_2x6'];
    const curL = Number(baseSpec.length ?? 1200);
    const lengths = constraints.maxSticks !== undefined ? [curL, curL - 80, curL - 160, curL - 240].filter((x) => x >= 700) : [curL];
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
    const walls = [2.0, 2.4, 2.6, 3.0, 3.6];
    const lids = ['recessed', 'flat'];
    for (const w of walls) {
      for (const lt of lids) {
        cands.push({ wall: w, lidType: lt });
      }
    }
    return cands;
  }
  if (objective === 'deflection' || objective === 'safetyFactor') {
    return [{}];
  }
  return [{}];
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

export async function optimizeDesign(forge, target, goalSpec = {}) {
  const t0 = performance.now();
  const constraints = goalSpec.constraints || goalSpec.goals || {};
  const objective = goalSpec.objective || 'mass';
  const direction = goalSpec.direction || (objective === 'safetyFactor' ? 'max' : 'min');
  const maxEval = Math.max(1, Math.min(600, Math.round(Number(goalSpec.maxEvaluations ?? 80))));

  let evalFn;
  let mode = 'spec';
  let baseSpec = null;
  let baseParams = {};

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
    baseSpec = target;
    evalFn = async (patch) => {
      const sp = patchSpec(baseSpec, patch);
      return { report: buildDesign(forge, sp), spec: sp, params: patch };
    };
  } else {
    throw new Error('forge.optimize expects a declarative spec ({ kind, ... }), { code, baseParams }, or an async builder function.');
  }

  const startEval = await evalFn({});
  const startReport = startEval.report;
  const startScore = _opExtractMetric(startReport, objective);
  const startChecks = _opCheckConstraints(startReport, constraints);
  const startMet = startChecks.every((c) => c.pass);

  const hasCustomSearch = Boolean(goalSpec.search && Object.keys(goalSpec.search).length > 0);
  const rawCandidates = hasCustomSearch
    ? _opCartesian(goalSpec.search)
    : (mode === 'spec' ? _opDefaultCandidatesForSpec(baseSpec, constraints, objective) : [{}]);

  // If candidate grid exceeds budget, stride-sample evenly instead of blind prefix truncation.
  // Reserve 1 evaluation slot for the already-run baseline (iterations starts at 1).
  let candidates = rawCandidates;
  let truncatedFrom = null;
  const sampleCount = Math.max(1, maxEval - 1);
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

  let iterations = 1;
  for (const patch of candidates) {
    if (iterations >= maxEval) break;
    if (Object.keys(patch).length === 0) continue;
    try {
      const ev = await evalFn(patch);
      const checks = _opCheckConstraints(ev.report, constraints);
      const metAll = checks.every((c) => c.pass);
      const score = _opExtractMetric(ev.report, objective);
      scored.push({ patch, spec: ev.spec, params: ev.params, report: ev.report, score, checks, metAll });
      iterations++;
    } catch {
      iterations++;
    }
  }

  const cmp = (a, b) => {
    if (a.metAll !== b.metAll) return a.metAll ? -1 : 1;
    const aFail = a.checks.filter((c) => !c.pass).length;
    const bFail = b.checks.filter((c) => !c.pass).length;
    if (aFail !== bFail) return aFail - bFail;
    if (direction === 'max') return b.score - a.score;
    return a.score - b.score;
  };
  scored.sort(cmp);

  // Local fine refinement for trailer axleOffsetPct around winning band
  if (mode === 'spec' && baseSpec.kind === 'trailer' && scored.length > 0 && !goalSpec.search?.axleOffsetPct && iterations < maxEval) {
    const win = scored[0];
    const axCenter = Number(win.spec?.axleOffsetPct ?? 63);
    const fineOffsets = [axCenter - 1, axCenter - 0.5, axCenter + 0.5, axCenter + 1].filter((v) => v >= 50 && v <= 72);
    for (const ax of fineOffsets) {
      if (iterations >= maxEval) break;
      const patch = { ...win.patch, axleOffsetPct: Number(ax.toFixed(2)) };
      try {
        const ev = await evalFn(patch);
        const checks = _opCheckConstraints(ev.report, constraints);
        scored.push({
          patch,
          spec: ev.spec,
          params: ev.params,
          report: ev.report,
          score: _opExtractMetric(ev.report, objective),
          checks,
          metAll: checks.every((c) => c.pass),
        });
        iterations++;
      } catch {
        iterations++;
      }
    }
    scored.sort(cmp);
  }

  const best = scored[0];
  const elapsedMs = Number((performance.now() - t0).toFixed(1));
  const diffFromStart = diffReports(startReport, best.report);
  const topCandidates = scored.slice(0, 5).map((c) => ({
    patch: c.patch,
    score: Number.isFinite(c.score) ? Number(c.score.toFixed(3)) : null,
    metAllConstraints: c.metAll,
    failedConstraints: c.checks.filter((ck) => !ck.pass).map((ck) => ck.name),
  }));

  const truncNote = truncatedFrom ? ` (stride-sampled from ${truncatedFrom} grid candidates)` : '';
  const explanation = best.metAll
    ? `Found feasible design in ${iterations} evaluations (${elapsedMs} ms)${truncNote} with ${objective}=${Number.isFinite(best.score) ? best.score.toFixed(2) : best.score} (${direction}).`
    : `No candidate satisfied all constraints within ${iterations} evaluations (${elapsedMs} ms)${truncNote}. Closest candidate failed: ${best.checks.filter((c) => !c.pass).map((c) => `${c.name} (${c.actual} vs ${c.target})`).join(', ')}.`;

  return {
    ok: best.metAll,
    metAllConstraints: best.metAll,
    iterations,
    elapsedMs,
    objective,
    direction,
    score: Number.isFinite(best.score) ? Number(best.score.toFixed(3)) : null,
    searchUsed: hasCustomSearch ? goalSpec.search : { domainDefault: mode === 'spec' ? baseSpec.kind : 'none', candidateCount: rawCandidates.length },
    bestSpec: best.spec,
    bestParams: best.params,
    bestReport: best.report,
    startReport,
    diffFromStart,
    constraintChecks: best.checks,
    topCandidates,
    explanation,
  };
}

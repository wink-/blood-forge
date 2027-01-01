// Reusable BuildPlan & deterministic assembly video timeline spine (zero-dep, browser & Node safe).
import { renderCutListSVG } from './cut_list.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { formatInchesFrac } from './units.mjs';

function _bpEsc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function _bpRoundDims(dimsMm) {
  if (!dimsMm || typeof dimsMm !== 'object') return null;
  const out = {};
  for (const k of Object.keys(dimsMm).sort()) {
    const v = Number(dimsMm[k]);
    out[k] = Number.isFinite(v) ? Math.round(v * 100) : null;
  }
  return out;
}

function _bpNormFastener(f) {
  if (typeof f === 'string') return f;
  if (!f || typeof f !== 'object') return String(f ?? '');
  return {
    qty: Number(f.qty ?? 1),
    spec: String(f.spec || ''),
    joint: String(f.joint || ''),
  };
}

export const STEP_PHASES = Object.freeze([
  'buy_cots',
  'print_parts',
  'mill_cut',
  'prep',
  'machine_joinery',
  'dry_fit',
  'subassembly',
  'pre_finish',
  'carcase',
  'hardware',
  'mechanism',
  'calibrate',
  'finish',
  'final_assembly',
]);

export const PHASE_META = Object.freeze({
  buy_cots: { label: 'Buy & Verify', color: '#38bdf8', short: 'BUY' },
  print_parts: { label: 'Print Parts', color: '#38bdf8', short: 'PRT' },
  mill_cut: { label: 'Mill & Cut', color: '#f59e0b', short: 'CUT' },
  prep: { label: 'Prep & Deburr', color: '#fb923c', short: 'PRP' },
  machine_joinery: { label: 'Joinery & Prep', color: '#fb923c', short: 'PREP' },
  dry_fit: { label: 'Dry Fit', color: '#a78bfa', short: 'FIT' },
  subassembly: { label: 'Sub-Assembly', color: '#34d399', short: 'SUB' },
  pre_finish: { label: 'Pre-Finish', color: '#f472b6', short: 'SND' },
  carcase: { label: 'Carcase', color: '#10b981', short: 'BOX' },
  hardware: { label: 'Hardware', color: '#facc15', short: 'HDW' },
  mechanism: { label: 'Mechanism', color: '#f97316', short: 'MCH' },
  calibrate: { label: 'Calibrate & Test', color: '#22d3ee', short: 'CAL' },
  finish: { label: 'Finish & Cure', color: '#e879f9', short: 'FIN' },
  final_assembly: { label: 'Final Assembly', color: '#22d3ee', short: 'END' },
});

const _BP_COLOR_PALETTE = Object.freeze([
  ['ivory', [0.85, 0.80, 0.69]],
  ['white', [0.95, 0.95, 0.95]],
  ['black', [0.06, 0.06, 0.07]],
  ['silver', [0.62, 0.65, 0.70]],
  ['gray', [0.35, 0.37, 0.40]],
  ['orange', [0.89, 0.14, 0.01]],
  ['amber', [0.92, 0.44, 0.03]],
  ['teal', [0.02, 0.48, 0.41]],
  ['blue', [0.06, 0.24, 0.72]],
  ['red', [0.72, 0.05, 0.05]],
  ['green', [0.06, 0.48, 0.14]],
  ['yellow', [0.92, 0.76, 0.04]],
  ['brown', [0.28, 0.14, 0.06]],
]);

const _BP_FILAMENT_DENSITY_G_CM3 = Object.freeze({
  pla: 1.24,
  petg: 1.27,
  abs: 1.04,
  asa: 1.07,
  tpu: 1.21,
  nylon: 1.14,
  pa: 1.14,
  pa12: 1.01,
  pc: 1.20,
});

function _bpNearestColorName(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return 'default';
  const r = Number(rgb[0]);
  const g = Number(rgb[1]);
  const b = Number(rgb[2]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return 'default';
  let best = 'custom';
  let bestDist = Infinity;
  for (const [name, pr] of _BP_COLOR_PALETTE) {
    const dr = r - pr[0];
    const dg = g - pr[1];
    const db = b - pr[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  return best;
}

function _bpCanonicalFilament(mat) {
  const s = String(mat || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('pla')) return 'PLA';
  if (s.includes('petg')) return 'PETG';
  if (s.includes('abs')) return 'ABS';
  if (s.includes('asa')) return 'ASA';
  if (s.includes('tpu')) return 'TPU';
  if (s.includes('nylon') || /\bpa(?:6|12)?\b/.test(s)) return 'Nylon';
  if (s === 'pc' || s.includes('polycarb')) return 'PC';
  return null;
}

function _bpNormalizeTools(rawTools) {
  const out = { hand: [], power: [], bitsAndConsumables: [], all: [] };
  if (!rawTools) return out;
  const pushUnique = (arr, v) => {
    const s = String(v || '').trim();
    if (s && !arr.includes(s)) arr.push(s);
  };
  if (Array.isArray(rawTools)) {
    for (const t of rawTools) {
      pushUnique(out.hand, t);
      pushUnique(out.all, t);
    }
    return out;
  }
  if (typeof rawTools === 'object') {
    for (const t of (Array.isArray(rawTools.hand) ? rawTools.hand : [])) {
      pushUnique(out.hand, t);
      pushUnique(out.all, t);
    }
    for (const t of (Array.isArray(rawTools.power) ? rawTools.power : [])) {
      pushUnique(out.power, t);
      pushUnique(out.all, t);
    }
    for (const t of (Array.isArray(rawTools.bitsAndConsumables) ? rawTools.bitsAndConsumables : [])) {
      pushUnique(out.bitsAndConsumables, t);
      pushUnique(out.all, t);
    }
    for (const t of (Array.isArray(rawTools.all) ? rawTools.all : [])) {
      pushUnique(out.all, t);
    }
  }
  return out;
}

function _bpEvalInputCheck(entry, params) {
  const p = params && typeof params === 'object' ? params : {};
  if (entry && typeof entry === 'object' && typeof entry.param === 'string') {
    const actual = Number(p[entry.param]);
    const min = entry.min !== undefined && entry.min !== null ? Number(entry.min) : null;
    const max = entry.max !== undefined && entry.max !== null ? Number(entry.max) : null;
    const unit = entry.unit ? String(entry.unit) : '';
    const hasActual = Number.isFinite(actual);
    const ok = !hasActual ? null : ((min === null || actual >= min - 1e-6) && (max === null || actual <= max + 1e-6));
    const rangeStr = (min !== null && max !== null)
      ? `${min} <= ${entry.param} <= ${max}${unit ? ` ${unit}` : ''}`
      : (min !== null ? `${entry.param} >= ${min}${unit ? ` ${unit}` : ''}` : (max !== null ? `${entry.param} <= ${max}${unit ? ` ${unit}` : ''}` : entry.param));
    return {
      expr: String(entry.label || rangeStr),
      param: entry.param,
      ok,
      actual: hasActual ? actual : null,
      min,
      max,
      ...(unit ? { unit } : {}),
    };
  }
  const expr = String(entry ?? '').trim();
  if (!expr) return null;
  // Support compact forms: "1.25 inch <= crankRadiusIn <= 1.6 inch" or "knobLongIn = 1 inch"
  const mRange = expr.match(/^(-?\d+(?:\.\d+)?)\s*(?:in|inch|inches|mm|cm|m|deg)?\s*<=\s*([a-zA-Z0-9_.]+)\s*<=\s*(-?\d+(?:\.\d+)?)\s*(in|inch|inches|mm|cm|m|deg)?$/i);
  if (mRange) {
    const min = Number(mRange[1]);
    const param = mRange[2];
    const max = Number(mRange[3]);
    const rawVal = p[param];
    const actual = rawVal !== undefined && rawVal !== null && Number.isFinite(Number(rawVal)) ? Number(rawVal) : null;
    const ok = actual === null ? null : (actual >= min - 1e-6 && actual <= max + 1e-6);
    return { expr, param, ok, actual, min, max, ...(mRange[4] ? { unit: mRange[4] } : {}) };
  }
  const mEq = expr.match(/^([a-zA-Z0-9_.]+)\s*=\s*(-?\d+(?:\.\d+)?)\s*(in|inch|inches|mm|cm|m|deg)?$/i);
  if (mEq) {
    const param = mEq[1];
    const target = Number(mEq[2]);
    const rawVal = p[param];
    const actual = rawVal !== undefined && rawVal !== null && Number.isFinite(Number(rawVal)) ? Number(rawVal) : null;
    const ok = actual === null ? null : Math.abs(actual - target) <= 1e-4;
    return { expr, param, ok, actual, min: target, max: target, ...(mEq[3] ? { unit: mEq[3] } : {}) };
  }
  return { expr, param: null, ok: null, actual: null, min: null, max: null };
}

function _bpFormatPartLabel(name) {
  const s = String(name || 'Part').replace(/[._-]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Part';
}

/**
 * Computes a unified, hardware-store-ready Shopping List combining:
 *  - Purchased hardware (from report.hardwareBom — COTS components & bought:true parts)
 *  - Color-grouped filament rollups (from real 2.5D sliceSummary when available, else solid est.)
 *  - Non-modeled consumables (epoxy, lube, tape, test blocks, etc.)
 *  - Required tools
 */
export function computeShoppingList(report, opts = {}) {
  const r = report || {};
  const hwItems = Array.isArray(r.hardwareBom?.items) ? r.hardwareBom.items : [];
  const hardware = [];
  for (const item of hwItems) {
    if (!item || typeof item !== 'object') continue;
    const qty = Number(item.neededQty ?? 1);
    const label = String(item.title || item.presetId || item.id || item.key || 'Part');
    const designation = item.designation ? String(item.designation) : '';
    const qtySuffix = qty > 1 ? ` (${qty})` : '';
    const body = designation || item.buySummary || `${qty} ea`;
    const priceSuffix = (item.lineTotalUsd !== null && item.lineTotalUsd !== undefined && Number.isFinite(Number(item.lineTotalUsd)))
      ? ` (~$${Number(item.lineTotalUsd).toFixed(2)})`
      : '';
    const line = `${label}${qtySuffix}: ${body}${priceSuffix}`;
    hardware.push({
      key: item.key || label,
      label,
      qty,
      designation: designation || null,
      buySummary: item.buySummary || `${qty} ea`,
      vendor: item.vendor || null,
      sku: item.sku || null,
      url: item.url || null,
      estUsd: (item.lineTotalUsd !== null && item.lineTotalUsd !== undefined && Number.isFinite(Number(item.lineTotalUsd)))
        ? Number(item.lineTotalUsd)
        : null,
      line,
    });
  }

  // Build sliced per-part mass map when real 2.5D sliceSummary is available
  const sliceSummary = opts.sliceSummary || r.sliceSummary || null;
  const slicedByName = new Map();
  if (sliceSummary && Array.isArray(sliceSummary.parts)) {
    for (const sp of sliceSummary.parts) {
      if (sp && sp.name) slicedByName.set(String(sp.name), sp);
    }
  }

  const filamentGroups = new Map();
  const solidByName = new Map();
  for (const p of (Array.isArray(r.parts) ? r.parts : [])) {
    const s = p && (p.solid || p);
    if (s && s.name) solidByName.set(String(s.name), s);
  }

  const summaries = Array.isArray(r.partsSummary) ? r.partsSummary : [];
  for (const ps of summaries) {
    if (!ps || ps.role === 'keepout' || ps.role === 'cots' || ps.role === 'hardware') continue;
    if (ps.printable === false || ps.bought === true || ps.exportable === false) continue;
    const solid = solidByName.get(String(ps.name)) || null;
    const rawMat = ps.slicerMeta?.filamentType || solid?.slicerMeta?.filamentType || ps.material || solid?.material || '';
    const canonMat = _bpCanonicalFilament(rawMat) || (r.domain === '3d_print' ? 'PLA' : null);
    if (!canonMat) continue;
    const colorName = ps.colorName || solid?.meta?.colorName || solid?.colorName || _bpNearestColorName(solid?.color || ps.color);
    const key = `${canonMat}\0${colorName}`;
    if (!filamentGroups.has(key)) {
      filamentGroups.set(key, {
        material: canonMat,
        color: colorName,
        massG: 0,
        filamentM: 0,
        hasSliced: false,
        hasEst: false,
        parts: [],
      });
    }
    const grp = filamentGroups.get(key);
    const sp = slicedByName.get(String(ps.name));
    if (sp && Number.isFinite(Number(sp.massG?.total ?? sp.massG))) {
      grp.massG += Number(sp.massG?.total ?? sp.massG);
      if (Number.isFinite(Number(sp.filamentLengthM))) grp.filamentM += Number(sp.filamentLengthM);
      grp.hasSliced = true;
    } else if (Number.isFinite(Number(ps.volumeCm3))) {
      const rho = _BP_FILAMENT_DENSITY_G_CM3[canonMat.toLowerCase()] ?? 1.24;
      grp.massG += Number(ps.volumeCm3) * rho;
      grp.hasEst = true;
    }
    const niceName = _bpFormatPartLabel(ps.name);
    if (!grp.parts.includes(niceName)) grp.parts.push(niceName);
  }

  const filament = [];
  for (const grp of filamentGroups.values()) {
    const massG = Number(grp.massG.toFixed(1));
    const massOz = Number((grp.massG / 28.349523125).toFixed(1));
    const massSource = grp.hasSliced && !grp.hasEst ? 'sliced' : (grp.hasSliced ? 'mixed' : 'solid_est');
    const filamentM = grp.filamentM > 0 ? Number(grp.filamentM.toFixed(2)) : null;
    const line = `${grp.material} filament, ${grp.color}: About ${massOz.toFixed(1)} oz (${massG.toFixed(0)} g), for: ${grp.parts.join(', ')}`;
    filament.push({
      material: grp.material,
      color: grp.color,
      massG,
      massOz,
      ...(filamentM !== null ? { filamentM } : {}),
      massSource,
      parts: grp.parts,
      line,
    });
  }

  const rawConsumables = Array.isArray(opts.consumables)
    ? opts.consumables
    : (Array.isArray(r.consumables) ? r.consumables : (Array.isArray(r.buildPlan?.consumables) ? r.buildPlan.consumables : []));
  const consumables = [];
  for (const c of rawConsumables) {
    if (typeof c === 'string') {
      const name = c.trim();
      if (name) consumables.push({ name, qty: 1, note: '', line: name });
      continue;
    }
    if (!c || typeof c !== 'object') continue;
    const name = String(c.name || c.item || '').trim();
    if (!name) continue;
    const qty = c.qty !== undefined && c.qty !== null ? Number(c.qty) : (c.count !== undefined ? Number(c.count) : 1);
    const note = String(c.note || '').trim();
    const qtySuffix = Number.isFinite(qty) && qty > 1 ? ` (${qty})` : '';
    const line = note ? `${name}${qtySuffix}: ${note}` : `${name}${qtySuffix}`;
    consumables.push({
      name,
      qty: Number.isFinite(qty) ? qty : 1,
      note,
      ...(c.estUsd !== undefined && Number.isFinite(Number(c.estUsd)) ? { estUsd: Number(c.estUsd) } : {}),
      line,
    });
  }

  const rawTools = opts.tools !== undefined ? opts.tools : (r.tools !== undefined ? r.tools : r.buildPlan?.tools);
  const tools = _bpNormalizeTools(rawTools);

  const lines = [
    ...hardware.map((h) => h.line),
    ...filament.map((f) => f.line),
    ...consumables.map((c) => c.line),
  ];

  const totalUsdRaw = hardware.reduce((s, h) => s + (h.estUsd || 0), 0)
    + consumables.reduce((s, c) => s + (c.estUsd || 0), 0);

  return {
    hardware,
    filament,
    consumables,
    tools,
    lines,
    totalUsd: Number(totalUsdRaw.toFixed(2)),
    totalFilamentG: Number(filament.reduce((s, f) => s + f.massG, 0).toFixed(1)),
    totalFilamentOz: Number((filament.reduce((s, f) => s + f.massG, 0) / 28.349523125).toFixed(1)),
  };
}

/**
 * Normalizes a compact declarative buildPlan on an Assembly or spec into a full
 * createBuildPlan()-compatible BuildPlan object.
 */
export function normalizeAssemblyBuildPlan(report, rawPlan, opts = {}) {
  if (!rawPlan || typeof rawPlan !== 'object') return null;
  const r = report || {};
  const summaries = Array.isArray(r.partsSummary) ? r.partsSummary : [];

  // Auto-build partDirectory when not explicitly provided
  const partDirectory = {};
  if (rawPlan.partDirectory && typeof rawPlan.partDirectory === 'object' && Object.keys(rawPlan.partDirectory).length > 0) {
    for (const [k, v] of Object.entries(rawPlan.partDirectory)) {
      partDirectory[k] = { ...v };
    }
  } else {
    summaries.forEach((ps, idx) => {
      if (ps.role === 'keepout') return;
      const key = String(ps.name);
      const sz = Array.isArray(ps.size) ? ps.size : [0, 0, 0];
      partDirectory[key] = {
        key,
        name: _bpFormatPartLabel(ps.name),
        group: ps.bought ? 'Hardware (Bought)' : (ps.printable === false ? 'Reference / Non-Printable' : 'Printed / Fabricated Parts'),
        qty: 1,
        dimsMm: { w: sz[0], h: sz[1], l: sz[2] },
        dimsLabel: `${sz[0].toFixed(1)} × ${sz[1].toFixed(1)} × ${sz[2].toFixed(1)} mm`,
        material: String(ps.material || 'generic'),
        solidNames: [String(ps.name)],
        notes: ps.designation || '',
      };
    });
  }

  const allSolids = summaries.filter((ps) => ps.role !== 'keepout').map((ps) => String(ps.name));
  const rawSteps = Array.isArray(rawPlan.steps) ? rawPlan.steps : [];
  if (rawSteps.length === 0) return null;

  const built = new Set();
  const steps = rawSteps.map((s, idx) => {
    const rawPhase = s.phase || 'final_assembly';
    const phase = PHASE_SET.has(rawPhase) ? rawPhase : 'final_assembly';
    const activeSolids = Array.isArray(s.activeSolids)
      ? [...s.activeSolids]
      : (Array.isArray(s.add) ? [...s.add] : (Array.isArray(s.parts) ? [...s.parts] : []));
    const showSolids = Array.isArray(s.show) ? [...s.show] : [];
    for (const sn of showSolids) built.add(sn);
    for (const sn of activeSolids) built.add(sn);
    const builtSolids = Array.isArray(s.builtSolids) ? [...s.builtSolids] : [...built];
    const activePartKeys = Array.isArray(s.activePartKeys)
      ? s.activePartKeys.filter((k) => Boolean(partDirectory[k]))
      : activeSolids.filter((sn) => Boolean(partDirectory[sn]));
    const summaryText = String(s.summary || s.note || '');
    const instructions = Array.isArray(s.instructions)
      ? s.instructions.map(String)
      : (summaryText ? summaryText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []);
    return {
      id: s.id || `step_${idx + 1}`,
      title: String(s.title || `Step ${idx + 1}`),
      phase,
      summary: instructions[0] || summaryText,
      instructions,
      activePartKeys,
      activeSolids,
      builtSolids,
      ...(Array.isArray(s.hiddenSolids) ? { hiddenSolids: s.hiddenSolids } : {}),
      ...(s.approachVectors ? { approachVectors: s.approachVectors } : {}),
      ...(Array.isArray(s.trajectories) ? { trajectories: s.trajectories } : {}),
      ...(Array.isArray(s.spacerGuides) ? { spacerGuides: s.spacerGuides } : {}),
      ...(Array.isArray(s.toolsUsed) ? { toolsUsed: s.toolsUsed } : {}),
      ...(Array.isArray(s.fastenersUsed) ? { fastenersUsed: s.fastenersUsed } : {}),
      ...(s.toolAction ? { toolAction: { ...s.toolAction } } : {}),
      ...(s.tip ? { tip: String(s.tip) } : {}),
      ...(s.safety ? { safety: String(s.safety) } : {}),
      ...(s.fastenerLine ? { fastenerLine: String(s.fastenerLine) } : {}),
      ...(s.testActionId ? { testActionId: String(s.testActionId) } : {}),
      ...(s.flipUpsideDown ? { flipUpsideDown: true } : {}),
      ...(s.cutawayFront ? { cutawayFront: true } : {}),
      ...(Number.isFinite(s.showExplodePct) ? { showExplodePct: s.showExplodePct } : {}),
      ...(Number.isFinite(s.videoDurationSec) ? { videoDurationSec: s.videoDurationSec } : {}),
      ...(s.camera ? { camera: s.camera } : {}),
    };
  });

  const shop = opts.shoppingList || computeShoppingList(r, {
    consumables: rawPlan.consumables || rawPlan.buy || r.consumables,
    tools: rawPlan.tools || r.tools,
    sliceSummary: opts.sliceSummary || r.sliceSummary,
  });

  const unifiedShoppingItems = shop.lines.map((line, i) => ({
    id: `shop_${i + 1}`,
    qty: '1',
    item: line,
    partKeys: '',
    estUsd: 0,
  }));

  const rawInputs = Array.isArray(rawPlan.inputs)
    ? rawPlan.inputs
    : (Array.isArray(r.inputs) ? r.inputs : []);
  const inputChecks = rawInputs
    .map((inp) => _bpEvalInputCheck(inp, opts.params || r.params))
    .filter(Boolean);

  const dims = Array.isArray(r.envelopeMm) && r.envelopeMm.length === 3
    ? { width: r.envelopeMm[0], depth: r.envelopeMm[2], height: r.envelopeMm[1] }
    : { width: 100, depth: 100, height: 100 };

  const verOk = r.ok !== false && (!Array.isArray(r.interferences) || r.interferences.length === 0);
  const bp = createBuildPlan({
    project: {
      title: rawPlan.title || r.title || 'Blood Forge Build',
      about: rawPlan.about || '',
      dimsSummary: rawPlan.dimsSummary || `${dims.width.toFixed(1)} × ${dims.depth.toFixed(1)} × ${dims.height.toFixed(1)} mm`,
      overallDimsMm: dims,
      ...(rawPlan.project && typeof rawPlan.project === 'object' ? rawPlan.project : {}),
    },
    tools: shop.tools,
    shoppingList: unifiedShoppingItems,
    partDirectory,
    allSolids,
    steps,
    verification: {
      ok: verOk,
      severity: verOk ? 'pass' : 'warn',
      warnings: Array.isArray(r.warnings) ? r.warnings : [],
    },
  });
  bp.about = String(rawPlan.about || '');
  bp.inputChecks = inputChecks;
  bp.unifiedShopping = shop;
  bp.scenes = Array.isArray(rawPlan.scenes) ? rawPlan.scenes.map((sc) => ({ ...sc })) : [];
  bp.consumables = shop.consumables;
  return bp;
}

const PHASE_SET = new Set(STEP_PHASES);

function easeOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - (1 - u) * (1 - u) * (1 - u);
}

function easeInOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngleDeg(a, b, t) {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

/**
 * Validates and normalizes a BuildPlan specification.
 * Keeps steps, part keys (A..Z), joint-mapped fasteners, COTS sourcing,
 * tools, finishing schedules, and deterministic camera/approach data in sync.
 */
export function createBuildPlan(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new Error('createBuildPlan requires a specification object.');
  }
  const project = spec.project && typeof spec.project === 'object' ? { ...spec.project } : {};
  const partDirectoryRaw = spec.partDirectory && typeof spec.partDirectory === 'object' ? spec.partDirectory : {};
  const partDirectory = {};
  const solidToPartKey = {};

  for (const [key, entry] of Object.entries(partDirectoryRaw)) {
    const solidNames = Array.isArray(entry.solidNames) ? [...entry.solidNames] : [];
    partDirectory[key] = {
      key,
      name: String(entry.name || key),
      group: String(entry.group || 'Parts'),
      qty: Number(entry.qty ?? Math.max(1, solidNames.length)),
      dimsMm: entry.dimsMm ? { ...entry.dimsMm } : null,
      dimsLabel: entry.dimsLabel ? String(entry.dimsLabel) : '',
      material: String(entry.material || 'Solid Wood'),
      materialSpec: entry.materialSpec ? String(entry.materialSpec) : null,
      grainAxis: entry.grainAxis || 'none',
      jointFixity: entry.jointFixity || 'glued',
      solidNames,
      stockSourceId: entry.stockSourceId || null,
      cutLabels: Array.isArray(entry.cutLabels) ? [...entry.cutLabels] : [],
      stripsPerPart: Number.isFinite(entry.stripsPerPart) && entry.stripsPerPart > 1 ? Math.round(entry.stripsPerPart) : 1,
      physicalSpec: entry.physicalSpec ?? null,
      notes: entry.notes ? String(entry.notes) : '',
    };
    for (const sName of solidNames) {
      solidToPartKey[sName] = key;
    }
  }

  const rawSteps = Array.isArray(spec.steps) ? spec.steps : [];
  if (rawSteps.length === 0) {
    throw new Error('createBuildPlan requires at least one step.');
  }

  const cumulativeBuilt = new Set();
  const steps = rawSteps.map((s, idx) => {
    const phase = s.phase || 'final_assembly';
    if (!PHASE_SET.has(phase)) {
      throw new Error(`Step ${idx + 1} has invalid phase "${phase}". Valid: ${STEP_PHASES.join(', ')}`);
    }
    const activePartKeys = Array.isArray(s.activePartKeys) ? [...s.activePartKeys] : [];
    for (const pk of activePartKeys) {
      if (!partDirectory[pk]) {
        throw new Error(`Step ${idx + 1} references unknown activePartKey "${pk}".`);
      }
    }

    const activeSolids = Array.isArray(s.activeSolids)
      ? [...s.activeSolids]
      : activePartKeys.flatMap((pk) => partDirectory[pk].solidNames);

    const hiddenSolids = new Set(Array.isArray(s.hiddenSolids) ? s.hiddenSolids : []);
    let builtSolids;
    if (Array.isArray(s.builtSolids)) {
      builtSolids = [...new Set(s.builtSolids)].filter((name) => !hiddenSolids.has(name));
      cumulativeBuilt.clear();
      for (const name of builtSolids) cumulativeBuilt.add(name);
      for (const name of activeSolids) {
        if (!hiddenSolids.has(name)) cumulativeBuilt.add(name);
      }
    } else {
      for (const name of activeSolids) {
        if (!hiddenSolids.has(name)) cumulativeBuilt.add(name);
      }
      builtSolids = [...cumulativeBuilt].filter((name) => !hiddenSolids.has(name));
    }

    const cam = s.camera && typeof s.camera === 'object' ? s.camera : {};
    const approachVectors = {};
    if (s.approachVectors && typeof s.approachVectors === 'object') {
      for (const [k, v] of Object.entries(s.approachVectors)) {
        if (Array.isArray(v) && v.length === 3) {
          approachVectors[k] = [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
        }
      }
    }

    const fastenersUsed = Array.isArray(s.fastenersUsed)
      ? s.fastenersUsed.map((f) => (typeof f === 'string' ? f : { ...f }))
      : [];
    const sigParts = activePartKeys.map((pk) => {
      const p = partDirectory[pk];
      return {
        key: p.key,
        qty: p.qty,
        material: p.materialSpec || p.material,
        dims: _bpRoundDims(p.dimsMm),
        solids: [...p.solidNames].sort(),
        physicalSpec: p.physicalSpec ?? null,
      };
    });
    const signature = JSON.stringify({
      parts: sigParts,
      fasteners: fastenersUsed.map(_bpNormFastener),
      physicalSpec: s.physicalSpec ?? null,
    });
    const partSnapshot = activePartKeys.map((pk) => {
      const p = partDirectory[pk];
      return `[${p.key}] ${p.name}${p.dimsLabel ? ` (${p.dimsLabel})` : ''}`;
    }).join(', ');

    return {
      number: idx + 1,
      id: s.id || `step_${idx + 1}`,
      title: String(s.title || `Step ${idx + 1}`),
      phase,
      phaseLabel: PHASE_META[phase].label,
      phaseColor: PHASE_META[phase].color,
      summary: String(s.summary || ''),
      instructions: Array.isArray(s.instructions) ? s.instructions.map(String) : [],
      activePartKeys,
      activeSolids,
      builtSolids,
      hiddenSolids: [...hiddenSolids],
      approachVectors,
      trajectories: Array.isArray(s.trajectories) ? s.trajectories.map((tr) => ({ ...tr })) : [],
      spacerGuides: Array.isArray(s.spacerGuides) ? s.spacerGuides.map((sg) => ({ ...sg })) : [],
      toolsUsed: Array.isArray(s.toolsUsed) ? s.toolsUsed.map(String) : [],
      fastenersUsed,
      physicalSpec: s.physicalSpec ?? null,
      signature,
      partSnapshot,
      tip: s.tip ? String(s.tip) : null,
      safety: s.safety ? String(s.safety) : null,
      fastenerLine: s.fastenerLine ? String(s.fastenerLine) : null,
      testDoorSwing: Boolean(s.testDoorSwing),
      testActionId: s.testActionId || (s.testDoorSwing ? 'doors' : null),
      flipUpsideDown: Boolean(s.flipUpsideDown),
      cutawayFront: Boolean(s.cutawayFront),
      showExplodePct: Number.isFinite(s.showExplodePct) ? s.showExplodePct : 0,
      videoDurationSec: Number.isFinite(s.videoDurationSec) && s.videoDurationSec > 0 ? s.videoDurationSec : 2.8,
      camera: {
        yawDeg: Number.isFinite(cam.yawDeg) ? cam.yawDeg : 38,
        pitchDeg: Number.isFinite(cam.pitchDeg) ? cam.pitchDeg : 24,
        distScale: Number.isFinite(cam.distScale) ? cam.distScale : 1.0,
        focus: Array.isArray(cam.focus) && cam.focus.length === 3 ? cam.focus.map(Number) : [0, 0, 0],
      },
    };
  });

  // Back-reference which steps use each part key (for Click-to-Trace -> Jump to Step)
  for (const part of Object.values(partDirectory)) {
    part.steps = [];
  }
  for (const step of steps) {
    for (const pk of step.activePartKeys) {
      if (partDirectory[pk] && !partDirectory[pk].steps.includes(step.number)) {
        partDirectory[pk].steps.push(step.number);
      }
    }
  }

  const tools = spec.tools || { hand: [], power: [], bitsAndConsumables: [] };
  const shoppingList = Array.isArray(spec.shoppingList)
    ? spec.shoppingList.map((raw) => {
      const item = { ...raw };
      item.signature = JSON.stringify({
        id: String(item.id || ''),
        qty: String(item.qty || ''),
        stock: String(item.stockSpec || item.item || ''),
        partKeys: String(item.partKeys || ''),
        physicalSpec: item.physicalSpec ?? null,
      });
      return item;
    })
    : [];
  const fastenersByJoint = Array.isArray(spec.fastenersByJoint) ? spec.fastenersByJoint.map((f) => ({ ...f })) : [];
  const jigsAndSpacers = Array.isArray(spec.jigsAndSpacers) ? spec.jigsAndSpacers.map((j) => ({ ...j })) : [];
  const finishing = spec.finishing || { recommended: [], alternate: [], safetyWarnings: [] };
  const rawActionDemo = spec.actionDemoMeta && typeof spec.actionDemoMeta === 'object' ? spec.actionDemoMeta : null;
  const actionDemoMeta = rawActionDemo ? {
    title: String(rawActionDemo.title || 'Interactive Mechanism Check'),
    subtitle: String(rawActionDemo.subtitle || 'Review clearance throughout the motion.'),
    fastenerLine: String(rawActionDemo.fastenerLine || 'Review clearance throughout the motion'),
    sequence: Array.isArray(rawActionDemo.sequence)
      ? rawActionDemo.sequence.map((q) => ({
        actionId: String(q.actionId),
        startT: Number.isFinite(q.startT) ? q.startT : 0,
        endT: Number.isFinite(q.endT) ? q.endT : 1,
        peak: Number.isFinite(q.peak) ? q.peak : 1,
      }))
      : [],
  } : null;

  const rawVer = spec.verification && typeof spec.verification === 'object' ? spec.verification : {};
  const known = typeof rawVer.ok === 'boolean';
  const verOk = rawVer.ok === true && rawVer.severity !== 'fail' && rawVer.severity !== 'warn';
  const verSeverity = verOk ? 'pass' : rawVer.severity === 'fail' ? 'fail' : 'warn';
  const verWarnings = Array.isArray(rawVer.warnings) ? rawVer.warnings.map(String).filter(Boolean) : [];
  const verification = {
    ok: verOk,
    hasResult: known,
    severity: verSeverity,
    warnings: verWarnings,
    closingBadge: String((verOk && rawVer.closingBadge) || (
      verOk
        ? 'BLOOD FORGE VERIFIED BUILD PACKET'
        : (verSeverity === 'fail'
          ? 'VERIFICATION FAILED — DO NOT BUILD AS-IS'
          : known ? 'BUILD PACKET — REVIEW STRUCTURAL WARNINGS' : 'UNVERIFIED BUILD PACKET')
    )),
    closingLabel: String((verOk && rawVer.closingLabel) || (
      verOk
        ? 'Verified Spec'
        : (verSeverity === 'fail' ? 'Failed Spec' : known ? 'Review Warnings' : 'Unverified')
    )),
    closingColor: String((verOk && rawVer.closingColor) || (
      verOk
        ? '#22c55e'
        : (verSeverity === 'fail' ? '#ef4444' : '#f59e0b')
    )),
  };

  const plan = {
    project,
    tools: {
      hand: Array.isArray(tools.hand) ? [...tools.hand] : [],
      power: Array.isArray(tools.power) ? [...tools.power] : [],
      bitsAndConsumables: Array.isArray(tools.bitsAndConsumables) ? [...tools.bitsAndConsumables] : [],
    },
    shoppingList,
    fastenersByJoint,
    jigsAndSpacers,
    finishing,
    partDirectory,
    solidToPartKey,
    steps,
    allSolids: Array.isArray(spec.allSolids) ? [...spec.allSolids] : Object.keys(solidToPartKey),
    hasDoors: Boolean(spec.hasDoors),
    explodeSubtitle: spec.explodeSubtitle ? String(spec.explodeSubtitle) : `${Object.keys(partDirectory).length} part groups · Exploded assembly view`,
    closingNote: spec.closingNote ? String(spec.closingNote) : 'Interactive cuts, 1:1 templates & BOM ready in Studio v2',
    actionDemoMeta,
    verification,
    verificationBadge: verOk
      ? String(rawVer.badge || spec.verificationBadge || 'Verification passed')
      : verification.closingLabel,
    getPartBySolid(solidName) {
      const k = solidToPartKey[solidName];
      return k ? partDirectory[k] : null;
    },
    getPart(key) {
      return partDirectory[key] || null;
    },
  };
  return plan;
}

/**
 * Generates deterministic video storyboard chapters from a BuildPlan:
 *   1. hero_reveal (4.5s)
 *   2. explode_overview (4.0s)
 *   3. step chapters (step.videoDurationSec || 2.8s each)
 *   4. action_demo (5.5s)
 *   5. closing_verified (3.5s)
 */
export function buildTimeline(buildPlan, opts = {}) {
  const hMm = buildPlan.project?.overallDimsMm?.height || 400;
  const liftY = Math.max(42, Math.round(hMm * 0.12));
  const stepLiftY = Math.max(55, Math.round(hMm * 0.14));
  const defaultFocus = opts.focus || [0, hMm * 0.48, 0];
  const heroDur = Number.isFinite(opts.heroDurationSec) ? opts.heroDurationSec : 4.5;
  const explodeDur = Number.isFinite(opts.explodeDurationSec) ? opts.explodeDurationSec : 4.0;
  const actionDur = Number.isFinite(opts.actionDurationSec) ? opts.actionDurationSec : 5.5;
  const closingDur = Number.isFinite(opts.closingDurationSec) ? opts.closingDurationSec : 3.5;

  const chapters = [];
  let cursor = 0;

  const pushChapter = (ch) => {
    const startSec = cursor;
    const endSec = cursor + ch.durationSec;
    chapters.push({ ...ch, index: chapters.length, startSec, endSec });
    cursor = endSec;
  };

  const videoFocus = [defaultFocus[0], defaultFocus[1] - liftY, defaultFocus[2]];

  pushChapter({
    id: 'hero_reveal',
    kind: 'hero_reveal',
    title: buildPlan.project?.title || 'Project Overview',
    label: 'Hero Reveal',
    color: '#f59e0b',
    durationSec: heroDur,
    camera: { yawDeg: 32, pitchDeg: 22, distScale: 1.12, focus: videoFocus },
  });

  pushChapter({
    id: 'explode_overview',
    kind: 'explode_overview',
    title: 'Exploded Overview',
    label: 'Explode View',
    color: '#38bdf8',
    durationSec: explodeDur,
    camera: { yawDeg: 40, pitchDeg: 26, distScale: 1.44, focus: videoFocus },
  });

  for (const step of buildPlan.steps) {
    const sFocus = step.camera?.focus || defaultFocus;
    pushChapter({
      id: step.id,
      kind: 'step',
      stepNumber: step.number,
      step,
      title: `Step ${step.number}: ${step.title}`,
      label: `${step.number}. ${step.title}`,
      color: step.phaseColor,
      durationSec: step.videoDurationSec || 2.8,
      camera: {
        ...step.camera,
        distScale: (step.camera?.distScale || 1) * 1.18,
        focus: [sFocus[0], sFocus[1] - stepLiftY, sFocus[2]],
      },
    });
  }

  pushChapter({
    id: 'action_demo',
    kind: 'action_demo',
    title: buildPlan.actionDemoMeta?.title || 'Interactive Mechanism Check',
    label: 'Action Demo',
    color: '#22d3ee',
    durationSec: actionDur,
    camera: { yawDeg: 28, pitchDeg: 24, distScale: 1.24, focus: videoFocus },
  });

  const ver = buildPlan.verification || { ok: false, closingLabel: 'Unverified', closingColor: '#f59e0b' };
  pushChapter({
    id: 'closing_verified',
    kind: 'closing_verified',
    title: ver.ok
      ? (buildPlan.project?.title || 'Ready to Build')
      : `${buildPlan.project?.title || 'Build Plan'} — Review Warnings`,
    label: ver.closingLabel,
    color: ver.closingColor,
    durationSec: closingDur,
    camera: { yawDeg: 34, pitchDeg: 21, distScale: 1.14, focus: videoFocus },
  });

  return {
    totalSec: cursor,
    chapters,
    allSolids: [...buildPlan.allSolids],
    buildPlan,
  };
}

/**
 * Pure deterministic frame sampler for any timestamp tSec in [0, timeline.totalSec].
 */
export function sampleTimeline(timeline, rawTSec) {
  const totalSec = timeline.totalSec || 1;
  const tSec = Math.max(0, Math.min(totalSec, Number.isFinite(rawTSec) ? rawTSec : 0));
  const chapters = timeline.chapters;
  let chapter = chapters[chapters.length - 1];
  for (let i = 0; i < chapters.length; i++) {
    if (tSec <= chapters[i].endSec || i === chapters.length - 1) {
      chapter = chapters[i];
      break;
    }
  }
  const prevChapter = chapter.index > 0 ? chapters[chapter.index - 1] : chapter;
  const chapterT = Math.max(0, Math.min(1, (tSec - chapter.startSec) / Math.max(0.001, chapter.durationSec)));
  const camBlend = chapter.index === 0 ? 1 : easeInOutCubic(Math.min(1, chapterT / 0.34));

  const bp = timeline.buildPlan;
  const visibleSolids = new Set();
  const activeSolids = new Set();
  const ghostSolids = new Set();
  const partOffsets = new Map();
  const actionValues = {};

  let doorAngleDeg = 0;
  let topLiftMm = 0;
  let bowlDropMm = 0;
  let explodePct = 0;
  let trajectoryProgress = 0;
  let showSpacers = false;
  let flipUpsideDown = false;
  let cutawayFront = false;
  let hud;

  let camera = {
    yawDeg: lerpAngleDeg(prevChapter.camera.yawDeg, chapter.camera.yawDeg, camBlend),
    pitchDeg: lerp(prevChapter.camera.pitchDeg, chapter.camera.pitchDeg, camBlend),
    distScale: lerp(prevChapter.camera.distScale, chapter.camera.distScale, camBlend),
    focus: [
      lerp(prevChapter.camera.focus[0], chapter.camera.focus[0], camBlend),
      lerp(prevChapter.camera.focus[1], chapter.camera.focus[1], camBlend),
      lerp(prevChapter.camera.focus[2], chapter.camera.focus[2], camBlend),
    ],
  };

  const showAll = () => {
    for (const s of timeline.allSolids) visibleSolids.add(s);
  };

  if (chapter.kind === 'hero_reveal') {
    showAll();
    camera.yawDeg = chapter.camera.yawDeg + chapterT * 360;
    hud = {
      mode: 'hero',
      badge: `${bp.project?.skillLevel || 'PROJECT'} · ${bp.project?.estBuildHours || '~4–6 hrs'} · ${bp.project?.estCostUsd ? `$${bp.project.estCostUsd} est.` : ''}`.replace(/\s*·\s*$/, ''),
      title: bp.project?.title || 'Blood Forge Build',
      subtitle: `${bp.project?.dimsSummary || ''}  ·  ${bp.project?.speciesLabel || ''}`.trim(),
      stepNumber: 0,
      totalSteps: bp.steps.length,
      activePartChips: [],
      fastenerLine: bp.project?.fitToItemNote || '',
      tip: null,
      safety: null,
    };
  } else if (chapter.kind === 'explode_overview') {
    showAll();
    const tri = chapterT < 0.42
      ? easeOutCubic(chapterT / 0.42)
      : chapterT < 0.68
        ? 1
        : 1 - easeInOutCubic((chapterT - 0.68) / 0.32);
    explodePct = tri * 0.85;
    camera.yawDeg = lerp(chapter.camera.yawDeg - 8, chapter.camera.yawDeg + 14, chapterT);
    const totalParts = Object.keys(bp.partDirectory).length;
    hud = {
      mode: 'explode',
      badge: `PARTS & SUB-ASSEMBLIES · ${totalParts} PART TYPES`,
      title: 'Exploded Overview',
      subtitle: bp.explodeSubtitle || `${totalParts} part groups · Exploded assembly view`,
      stepNumber: 0,
      totalSteps: bp.steps.length,
      activePartChips: Object.values(bp.partDirectory).slice(0, 8).map((p) => `${p.key}: ${p.name}`),
      fastenerLine: `${bp.steps.length} guided shop steps · Zero guesswork dimensions`,
      tip: null,
      safety: null,
    };
  } else if (chapter.kind === 'step') {
    const st = chapter.step;
    const builtSet = new Set(st.builtSolids);
    const activeSet = new Set(st.activeSolids);
    for (const s of builtSet) visibleSolids.add(s);
    for (const s of activeSet) {
      visibleSolids.add(s);
      activeSolids.add(s);
    }
    const flyEase = easeOutCubic(Math.min(1, chapterT / 0.48));
    for (const sName of activeSet) {
      const vec = st.approachVectors[sName];
      if (vec) {
        const rem = 1 - flyEase;
        partOffsets.set(sName, [vec[0] * rem, vec[1] * rem, vec[2] * rem]);
      }
    }
    // Subtle orbit drift keeps every step visually alive
    camera.yawDeg += (chapterT - 0.5) * 6;
    trajectoryProgress = chapterT < 0.36 ? 0 : Math.min(1, (chapterT - 0.36) / 0.48);
    showSpacers = st.spacerGuides.length > 0 && chapterT > 0.2;
    flipUpsideDown = st.flipUpsideDown;
    cutawayFront = st.cutawayFront;
    explodePct = st.showExplodePct || 0;
    if (st.testActionId && chapterT > 0.48) {
      const actT = (chapterT - 0.48) / 0.52;
      actionValues[st.testActionId] = Math.sin(actT * Math.PI) * 0.78;
      if (st.testActionId === 'doors' && bp.hasDoors) {
        doorAngleDeg = actionValues.doors * 96;
      }
    }

    const chips = st.activePartKeys.map((pk) => {
      const info = bp.partDirectory[pk];
      return info ? `${info.key} ${info.name}${info.dimsLabel ? ` (${info.dimsLabel})` : ''}` : pk;
    });
    hud = {
      mode: 'step',
      badge: `STEP ${st.number} / ${bp.steps.length} · ${st.phaseLabel.toUpperCase()}`,
      title: st.title,
      subtitle: st.summary,
      stepNumber: st.number,
      totalSteps: bp.steps.length,
      activePartChips: chips,
      fastenerLine: st.fastenerLine || (st.fastenersUsed.length ? st.fastenersUsed.map((f) => (typeof f === 'string' ? f : `${f.qty}× ${f.spec}`)).join(' · ') : ''),
      tip: st.tip,
      safety: st.safety,
    };
  } else if (chapter.kind === 'action_demo') {
    showAll();
    camera.yawDeg = lerp(24, -22, easeInOutCubic(chapterT));
    const seq = bp.actionDemoMeta?.sequence || [];
    if (seq.length > 0) {
      for (const item of seq) {
        if (chapterT < item.startT || chapterT > item.endT) continue;
        const span = Math.max(0.001, item.endT - item.startT);
        const lt = (chapterT - item.startT) / span;
        const env = lt < 0.35
          ? easeOutCubic(lt / 0.35)
          : lt < 0.65
            ? 1
            : 1 - easeInOutCubic((lt - 0.65) / 0.35);
        actionValues[item.actionId] = Math.max(actionValues[item.actionId] || 0, env * (item.peak ?? 1));
      }
      if (actionValues.doors) doorAngleDeg = actionValues.doors * 102;
      if (actionValues.lift_top) {
        topLiftMm = actionValues.lift_top * 140;
        bowlDropMm = actionValues.lift_top * 95;
      }
    } else if (bp.hasDoors) {
      if (chapterT < 0.52) {
        const v = Math.sin(Math.min(1, chapterT / 0.52) * Math.PI);
        actionValues.doors = v;
        doorAngleDeg = v * 102;
      }
      if (chapterT > 0.36) {
        const lt = (chapterT - 0.36) / 0.64;
        const env = lt < 0.4 ? easeOutCubic(lt / 0.4) : lt < 0.68 ? 1 : 1 - easeInOutCubic((lt - 0.68) / 0.32);
        actionValues.lift_top = env;
        topLiftMm = env * 140;
        bowlDropMm = env * 95;
      }
    } else {
      const env = chapterT < 0.38 ? easeOutCubic(chapterT / 0.38) : chapterT < 0.68 ? 1 : 1 - easeInOutCubic((chapterT - 0.68) / 0.32);
      actionValues.lift_top = env;
      topLiftMm = env * 140;
      bowlDropMm = env * 95;
    }
    hud = {
      mode: 'action',
      badge: 'LIVE MECHANISM CHECK',
      title: bp.actionDemoMeta?.title || 'Interactive Mechanism Check',
      subtitle: bp.actionDemoMeta?.subtitle || 'Review clearance throughout the motion.',
      stepNumber: bp.steps.length,
      totalSteps: bp.steps.length,
      activePartChips: [],
      fastenerLine: bp.actionDemoMeta?.fastenerLine || 'Review clearance throughout the motion',
      tip: null,
      safety: null,
    };
  } else {
    showAll();
    camera.yawDeg = chapter.camera.yawDeg + chapterT * 24;
    const ver = bp.verification || {
      ok: false,
      severity: 'warn',
      warnings: [],
      closingBadge: 'UNVERIFIED BUILD PACKET',
    };
    hud = {
      mode: 'closing',
      status: ver.severity || (ver.ok ? 'pass' : 'warn'),
      badge: ver.closingBadge,
      title: ver.ok
        ? (bp.project?.title || 'Ready for the Shop')
        : `${bp.project?.title || 'Build Plan'} — Review Before Building`,
      subtitle: bp.verificationBadge,
      stepNumber: bp.steps.length,
      totalSteps: bp.steps.length,
      activePartChips: [
        `${bp.project?.dimsSummary || ''}`,
        `${bp.project?.speciesLabel || ''}`,
        `${bp.steps.length} Steps`,
      ].filter(Boolean),
      fastenerLine: ver.ok
        ? (bp.closingNote || 'Interactive cuts, 1:1 templates & BOM ready in Studio v2')
        : 'Resolve structural/geometry warnings in Customize before cutting stock',
      tip: null,
      safety: ver.ok ? null : (ver.warnings.join(' · ') || 'One or more verification checks did not pass.'),
      safetyLabel: ver.severity === 'fail' ? 'FAIL' : 'WARNING',
    };
  }

  return {
    tSec,
    totalSec,
    globalProgress: totalSec > 0 ? tSec / totalSec : 0,
    chapterIndex: chapter.index,
    chapter,
    chapterT,
    camera,
    visibleSolids,
    activeSolids,
    ghostSolids,
    partOffsets,
    actionValues,
    doorAngleDeg,
    topLiftMm,
    bowlDropMm,
    explodePct,
    trajectoryProgress,
    showSpacers,
    flipUpsideDown,
    cutawayFront,
    hud,
  };
}

/**
 * Generates a standalone, print-styled light-mode consolidated shop packet HTML document
 * (zero script tags so it is safe to embed inside single-file offline Studio bundles).
 */
export function renderPrintableShopPacketHtml(res, opts = {}) {
  const bp = res?.buildPlan;
  if (!bp) throw new Error('renderPrintableShopPacketHtml requires a build result with buildPlan.');
  const units = opts.units || res.params?.units || 'in_frac';
  const fracDenom = Number.isFinite(Number(opts.fractionDenom)) ? Math.round(Number(opts.fractionDenom)) : 32;
  const ver = bp.verification || { ok: false, hasResult: false, severity: 'warn', warnings: [] };
  const sev = ver.severity || (ver.ok ? 'pass' : 'warn');
  const title = bp.project?.title || 'Blood Forge Build Packet';
  const cm = res.cutsMeta || {};
  const totalShop = bp.shoppingList.reduce((acc, s) => acc + (s.estUsd || 0), 0);

  let cutSvg = res.cutListSvg || '';
  if (res.cutListsBySection && typeof res.cutListsBySection === 'object') {
    const rendered = renderCutListSVG(
      { cutListsBySection: res.cutListsBySection },
      {
        title: cm.lumberCardTitle || `${title} — Lumber Cut-List`,
        units,
        fractionDenom: fracDenom,
        theme: 'light',
      },
    );
    if (rendered) cutSvg = rendered;
  }

  let sheetSvg = res.sheetNestSvg || '';
  if (res.sheetNest && typeof res.sheetNest === 'object') {
    const rendered = renderSheetNestSVG(res.sheetNest, {
      title: cm.sheetCardTitle || `${title} — Sheet-Goods Nest`,
      units,
      fractionDenom: fracDenom,
      theme: 'light',
    });
    if (rendered) sheetSvg = rendered;
  }

  const fmtParamVal = (k, v) => {
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'number' && /In$/.test(k)) {
      if (units === 'mm') return `${(v * 25.4).toFixed(2)} mm`;
      if (units === 'both') return `${formatInchesFrac(v * 25.4, fracDenom)} (${(v * 25.4).toFixed(2)} mm)`;
      return formatInchesFrac(v * 25.4, fracDenom);
    }
    return String(v ?? '—');
  };
  const paramRows = Object.entries(res.params || {})
    .filter(([k]) => k !== 'units' && k !== 'doorsAutoDisabled')
    .map(([k, v]) => `<tr><td>${_bpEsc(k)}</td><td><b>${_bpEsc(fmtParamVal(k, v))}</b></td></tr>`)
    .join('');

  const groups = {};
  for (const p of Object.values(bp.partDirectory)) {
    if (!groups[p.group]) groups[p.group] = [];
    groups[p.group].push(p);
  }
  const partRows = Object.entries(groups).map(([grp, list]) => `
    <tr class="grp"><td colspan="6">${_bpEsc(grp)}</td></tr>
    ${list.map((p) => `<tr>
      <td><b>[${_bpEsc(p.key)}]</b></td>
      <td><b>${_bpEsc(p.name)}</b></td>
      <td>${_bpEsc(p.qty)}</td>
      <td class="mono">${_bpEsc(p.dimsLabel)}</td>
      <td>${_bpEsc(p.material)} · ${_bpEsc(String(p.grainAxis || 'none').toUpperCase())}</td>
      <td>${_bpEsc(p.notes)}</td>
    </tr>`).join('')}
  `).join('');

  const bannerCls = sev === 'fail' ? 'fail' : (ver.ok ? 'pass' : 'warn');
  const bannerTitle = sev === 'fail'
    ? 'VERIFICATION FAILED — DO NOT CUT OR BUILD AS-IS'
    : ver.hasResult === false ? 'UNVERIFIED — REVIEW BEFORE CUTTING'
    : (ver.ok ? 'VERIFIED — READY FOR SHOP' : 'WARNING — REVIEW STRUCTURAL NOTES BEFORE CUTTING');
  const warningsList = ver.warnings && ver.warnings.length
    ? `<ul>${ver.warnings.map((w) => `<li>${_bpEsc(w)}</li>`).join('')}</ul>`
    : '';
  const liveStatsHtml = Array.isArray(res.liveStats) && res.liveStats.length
    ? `<div class="metrics">${res.liveStats.map((s) => `<div class="metric"><span>${_bpEsc(s.label)}</span><b>${_bpEsc(s.value)}</b></div>`).join('')}</div>`
    : '';
  const previewHtml = opts.previewDataUrl
    ? `<figure class="preview"><img src="${_bpEsc(opts.previewDataUrl)}" alt="3D preview of ${_bpEsc(title)}" /><figcaption>Live 3D configuration snapshot</figcaption></figure>`
    : '';

  const domainStr = String(res.domain || bp.project?.domain || '');
  const isWoodDomain = /wood|planter|bench|furniture|cabinet/i.test(domainStr);
  const tipLabel = isWoodDomain ? 'Woodworker’s Tip:' : 'Tip:';
  const hasCutsOrSheets = Boolean(cutSvg || sheetSvg);
  const shopData = res.shoppingList || bp.unifiedShopping || null;

  const stepsHtml = bp.steps.map((st) => `
    <article class="step">
      <div class="step-hdr">
        <div>
          <span class="phase" style="background:${_bpEsc(st.phaseColor)}">STEP ${st.number} / ${bp.steps.length} · ${_bpEsc(st.phaseLabel.toUpperCase())}</span>
          <h3>${_bpEsc(st.title)}</h3>
        </div>
        <span class="chk-box">☐ Done</span>
      </div>
      <p class="step-sum">${_bpEsc(st.summary)}</p>
      ${st.partSnapshot ? `<div class="meta-line"><b>Parts:</b> ${_bpEsc(st.partSnapshot)}</div>` : ''}
      <ol>${st.instructions.map((ln) => `<li>${_bpEsc(ln)}</li>`).join('')}</ol>
      ${st.fastenersUsed.length ? `<div class="meta-line"><b>Fasteners:</b> ${st.fastenersUsed.map((f) => `${_bpEsc(f.qty)}× ${_bpEsc(f.spec)}${f.joint ? ` (${_bpEsc(f.joint)})` : ''}`).join(' · ')}</div>` : ''}
      ${st.toolsUsed.length ? `<div class="meta-line"><b>Tools:</b> ${st.toolsUsed.map(_bpEsc).join(' · ')}</div>` : ''}
      ${st.tip ? `<div class="note tip"><b>${tipLabel}</b> ${_bpEsc(st.tip)}</div>` : ''}
      ${st.safety ? `<div class="note saf"><b>Safety:</b> ${_bpEsc(st.safety)}</div>` : ''}
    </article>
  `).join('');

  const shoppingHtml = shopData && (shopData.hardware?.length || shopData.filament?.length || shopData.consumables?.length)
    ? `
        <div class="card">
          <h3>Shopping List${totalShop ? ` (Est. $${totalShop})` : ''}</h3>
          ${shopData.hardware?.length ? `<div class="meta-line"><b>Purchased Hardware</b></div><ul class="chk">${shopData.hardware.map((h) => `<li>☐ ${_bpEsc(h.line)}</li>`).join('')}</ul>` : ''}
          ${shopData.filament?.length ? `<div class="meta-line" style="margin-top:5px"><b>Filament (${shopData.totalFilamentOz} oz / ${shopData.totalFilamentG} g)</b></div><ul class="chk">${shopData.filament.map((f) => `<li>☐ ${_bpEsc(f.line)}</li>`).join('')}</ul>` : ''}
          ${shopData.consumables?.length ? `<div class="meta-line" style="margin-top:5px"><b>Consumables &amp; Extras</b></div><ul class="chk">${shopData.consumables.map((c) => `<li>☐ ${_bpEsc(c.line)}</li>`).join('')}</ul>` : ''}
        </div>`
    : `
        <div class="card">
          <h3>Shopping List${totalShop ? ` (Est. $${totalShop})` : ''}</h3>
          <ul class="chk">
            ${bp.shoppingList.map((s) => `<li>☐ <b>${_bpEsc(s.qty)}</b> — ${_bpEsc(s.item)}${s.partKeys || s.estUsd ? ` <span style="color:#475569">(${s.partKeys ? `Parts ${_bpEsc(s.partKeys)}` : ''}${s.partKeys && s.estUsd ? ' · ' : ''}${s.estUsd ? `~$${s.estUsd}` : ''})</span>` : ''}</li>`).join('')}
          </ul>
        </div>`;

  const generatedAt = opts.generatedAt || new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const tplSection = res.templateSvg ? `
    <section class="page-break tpl-page">
      <h2>1:1 True-Scale Printable Template</h2>
      <div class="ver-banner warn">
        <b>PRINT AT 100% SCALE (ACTUAL SIZE — NO “FIT TO PAGE”)</b>
        <p>Measure the printed 1" × 1" (25.4 mm) calibration square with a ruler before drilling or cutting.</p>
      </div>
      <div class="tpl-true-scale">${res.templateSvg}</div>
    </section>
  ` : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${_bpEsc(title)} — Consolidated Shop Packet</title>
  <style>
    @page { size: letter; margin: 0.5in; }
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 0; background: #ffffff; color: #0f172a;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      font-size: 10pt; line-height: 1.4;
    }
    .no-print {
      position: sticky; top: 0; z-index: 20; display: flex; justify-content: space-between; align-items: center;
      gap: 12px; padding: 10px 18px; background: #0f172a; color: #f8fafc; border-bottom: 2px solid #f59e0b;
    }
    .no-print button {
      border: 1px solid #475569; background: #1e293b; color: #f8fafc; padding: 7px 14px;
      border-radius: 6px; font-weight: 700; cursor: pointer; font-size: 12px;
    }
    .no-print button.pri { background: #f59e0b; color: #0f172a; border-color: #f59e0b; }
    main { max-width: 8.5in; margin: 0 auto; padding: 18px 20px 36px; }
    h1 { margin: 0 0 4px; font-size: 20pt; letter-spacing: -0.02em; }
    h2 { margin: 18px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #0f172a; font-size: 13pt; }
    h3 { margin: 3px 0 0; font-size: 11pt; }
    .sub { color: #475569; font-size: 9.5pt; margin-bottom: 10px; }
    .ver-banner {
      border: 2px solid #16a34a; background: #f0fdf4; color: #14532d;
      border-radius: 6px; padding: 9px 12px; margin: 10px 0 12px; break-inside: avoid;
    }
    .ver-banner.warn { border-color: #d97706; background: #fffbeb; color: #78350f; }
    .ver-banner.fail { border-color: #dc2626; background: #fef2f2; color: #7f1d1d; }
    .ver-banner ul { margin: 6px 0 0; padding-left: 18px; }
    .ver-banner p { margin: 4px 0 0; font-size: 9pt; }
    .cover-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 14px; align-items: start; margin-bottom: 10px; }
    .preview { margin: 0; border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; break-inside: avoid; }
    .preview img { width: 100%; height: auto; display: block; }
    .preview figcaption { font-size: 8pt; color: #475569; padding: 4px 8px; background: #f8fafc; }
    .metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 10px 0; }
    .metric { border: 1px solid #cbd5e1; border-radius: 5px; padding: 6px 8px; background: #f8fafc; break-inside: avoid; }
    .metric span { display: block; font-size: 7.5pt; text-transform: uppercase; color: #475569; }
    .metric b { font-size: 9pt; }
    table { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin-bottom: 10px; }
    th, td { text-align: left; padding: 4px 6px; border: 1px solid #cbd5e1; vertical-align: top; }
    th { background: #f1f5f9; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.03em; }
    tr.grp td { background: #e2e8f0; font-weight: 800; font-size: 7.8pt; text-transform: uppercase; }
    .mono { font-family: ui-monospace, SFMono-Regular, monospace; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; break-inside: avoid; }
    .card h3 { margin: 0 0 6px; font-size: 9.5pt; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
    ul.chk { list-style: none; padding: 0; margin: 0; font-size: 8.7pt; }
    ul.chk li { padding: 2px 0; }
    .svg-fit { border: 1px solid #cbd5e1; border-radius: 5px; padding: 6px; margin: 8px 0 12px; background: #fff; break-inside: avoid; }
    .svg-fit svg { width: 100%; max-width: 100%; height: auto; display: block; }
    .step { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-bottom: 9px; break-inside: avoid; }
    .step-hdr { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
    .phase { display: inline-block; padding: 2px 6px; border-radius: 4px; color: #0f172a; font: 700 7pt ui-monospace, monospace; }
    .chk-box { font-weight: 700; font-size: 8.5pt; white-space: nowrap; }
    .step-sum { margin: 4px 0 6px; color: #334155; font-size: 8.8pt; }
    .step ol { margin: 4px 0 6px; padding-left: 18px; font-size: 8.8pt; }
    .meta-line { font-size: 8.1pt; color: #334155; margin: 3px 0; }
    .note { margin-top: 5px; padding: 5px 8px; border-radius: 4px; font-size: 8.1pt; border: 1px solid; }
    .note.tip { background: #fffbeb; border-color: #fcd34d; color: #78350f; }
    .note.saf { background: #fef2f2; border-color: #fca5a5; color: #7f1d1d; }
    .page-break { page-break-before: always; break-before: page; }
    .tpl-true-scale { margin-top: 10px; overflow: visible; }
    .tpl-true-scale svg { width: auto; height: auto; max-width: none; display: block; border: 1px dashed #94a3b8; }
    @media print {
      .no-print { display: none !important; }
      main { max-width: none; padding: 0; }
      .tpl-page { margin: 0; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <div><b>${_bpEsc(title)}</b> — Consolidated Shop Packet (${bp.steps.length} steps · ${_bpEsc(generatedAt)})</div>
    <div style="display:flex;gap:8px">
      <button class="pri" type="button" onclick="window.print()">Print / Save as PDF</button>
      <button type="button" onclick="window.close()">Close</button>
    </div>
  </div>
  <main>
    <section>
      <h1>${_bpEsc(title)}</h1>
      <div class="sub">${_bpEsc(bp.project?.dimsSummary || '')} · ${_bpEsc(bp.project?.speciesLabel || '')} · Est. ${_bpEsc(bp.project?.estBuildHours || '')} · Est. $${totalShop} · Generated ${_bpEsc(generatedAt)}</div>
      <div class="ver-banner ${bannerCls}">
        <b>${_bpEsc(bannerTitle)}</b>
        <p>${_bpEsc(bp.verificationBadge)} · ${_bpEsc(res.headerMeta?.preflightBadge || '')}</p>
        ${warningsList}
      </div>
      <div class="cover-grid">
        <div>
          <table>
            <thead><tr><th colspan="2">Active Configuration & Actual Stock Thicknesses</th></tr></thead>
            <tbody>${paramRows}</tbody>
          </table>
        </div>
        ${previewHtml}
      </div>
      ${liveStatsHtml}
    </section>

    <section class="page-break">
      <h2>Pre-Flight BOM, Tools & Finishing</h2>
      <div class="two-col">
        ${shoppingHtml}
        <div class="card">
          <h3>Fasteners Mapped to Joints</h3>
          <table>
            <thead><tr><th>Qty</th><th>Fastener</th><th>Joint</th></tr></thead>
            <tbody>${bp.fastenersByJoint.map((f) => `<tr><td><b>${_bpEsc(f.qty)}×</b></td><td>${_bpEsc(f.spec)}</td><td>${_bpEsc(f.joint)}</td></tr>`).join('')}</tbody>
          </table>
        </div>
      </div>
      <div class="two-col">
        <div class="card">
          <h3>Tools & Consumables</h3>
          <div class="meta-line"><b>Hand Tools</b></div>
          <ul class="chk">${bp.tools.hand.map((t) => `<li>☐ ${_bpEsc(t)}</li>`).join('')}</ul>
          <div class="meta-line" style="margin-top:5px"><b>Power Tools</b></div>
          <ul class="chk">${bp.tools.power.map((t) => `<li>☐ ${_bpEsc(t)}</li>`).join('')}</ul>
          <div class="meta-line" style="margin-top:5px"><b>Bits & Consumables</b></div>
          <ul class="chk">${bp.tools.bitsAndConsumables.map((t) => `<li>☐ ${_bpEsc(t)}</li>`).join('')}</ul>
        </div>
        <div class="card">
          <h3>Shop Jigs & Spacer Blocks</h3>
          <ul class="chk">${bp.jigsAndSpacers.map((j) => `<li>☐ <b>${_bpEsc(j.name)}</b> — ${_bpEsc(j.usedIn)}: ${_bpEsc(j.purpose)}</li>`).join('')}</ul>
          <h3 style="margin-top:8px">Finishing Schedule</h3>
          <div class="meta-line"><b>Recommended</b></div>
          <ol style="margin:3px 0 5px;padding-left:16px;font-size:8.4pt">${(bp.finishing.recommended || []).map((l) => `<li>${_bpEsc(l)}</li>`).join('')}</ol>
          <div class="meta-line"><b>Alternate (Low-Odor)</b></div>
          <ol style="margin:3px 0 5px;padding-left:16px;font-size:8.4pt">${(bp.finishing.alternate || []).map((l) => `<li>${_bpEsc(l)}</li>`).join('')}</ol>
          ${(bp.finishing.safetyWarnings || []).map((w) => `<div class="note saf">${_bpEsc(w)}</div>`).join('')}
        </div>
      </div>
    </section>

    ${hasCutsOrSheets || Object.keys(bp.partDirectory).length > 0 ? `<section class="page-break">
      <h2>${hasCutsOrSheets ? 'Master Cutting List & Board Maps' : 'Master Parts Directory'}</h2>
      ${hasCutsOrSheets ? `<p class="sub">${_bpEsc(cm.subtitle || '1/8" kerf · 1" factory end trim · Exact reconciliation with cut diagrams')}</p>` : ''}
      <table>
        <thead><tr><th>Key</th><th>Part</th><th>Qty</th><th>${hasCutsOrSheets ? 'T × W × L' : 'Dimensions'}</th><th>${hasCutsOrSheets ? 'Stock · Grain' : 'Material'}</th><th>${hasCutsOrSheets ? 'Joinery / Note' : 'Designation / Note'}</th></tr></thead>
        <tbody>${partRows}</tbody>
      </table>
      ${cutSvg ? `<div class="svg-fit">${cutSvg}</div>` : ''}
      ${sheetSvg ? `<div class="svg-fit">${sheetSvg}</div>` : ''}
    </section>` : ''}

    <section class="page-break">
      <h2>Step-by-Step Build Guide (${bp.steps.length} Steps)</h2>
      ${stepsHtml}
    </section>

    ${tplSection}
  </main>
</body>
</html>`;
}

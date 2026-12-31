// Parametric component & preset corner-fuzz verifier for blood-forge.
// Zero-dependency ESM module (no `node:` imports, no `eval`/`Function`).
// All private helpers/constants use the `_cv` prefix for pack_studio.mjs,
// Worker, and Cloud Run single-file concatenation safety.

import { defaultComponentRegistry } from './component.mjs';

const _cvDefaultMaxCases = 30;
const _cvContinuations = new WeakMap();
const _cvDefaultTolMm = 0.15;
const _cvUnitEps = 1e-3;
const _cvNumericTypes = new Set(['length', 'angle', 'number', 'int']);
const _cvLinearDofKinds = new Set(['linear', 'prismatic']);

function _cvNowMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

function _cvRound2(n) {
  return n === 0 ? 0 : Math.round(n * 100) / 100;
}

function _cvIsPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);
}

function _cvCanonicalize(val) {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(_cvCanonicalize);
  const out = {};
  const keys = Object.keys(val).sort();
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (val[k] !== undefined) out[k] = _cvCanonicalize(val[k]);
  }
  return out;
}

function _cvCanonicalKey(obj) {
  return JSON.stringify(_cvCanonicalize(obj || {}));
}

function _cvCloneParams(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const out = {};
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    out[k] = obj[k];
  }
  return out;
}

function _cvIsStaticBound(val) {
  if (val === undefined || val === null || val === 'dynamic') return false;
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'string') return val.trim().length > 0;
  return false;
}

function _cvIsFiniteVec3(v) {
  return Array.isArray(v)
    && v.length === 3
    && typeof v[0] === 'number' && Number.isFinite(v[0])
    && typeof v[1] === 'number' && Number.isFinite(v[1])
    && typeof v[2] === 'number' && Number.isFinite(v[2]);
}

function _cvVecLen(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function _cvIsValidBbox(bb) {
  if (!bb || !_cvIsFiniteVec3(bb.min) || !_cvIsFiniteVec3(bb.max)) return false;
  if (bb.size !== undefined && !_cvIsFiniteVec3(bb.size)) return false;
  if (bb.center !== undefined && !_cvIsFiniteVec3(bb.center)) return false;
  return bb.max[0] >= bb.min[0] && bb.max[1] >= bb.min[1] && bb.max[2] >= bb.min[2];
}

function _cvAabbOverlaps(a, b, tol) {
  // Matches check_mesh_interference() in crates/blood_poly/src/collide.blood.
  const effTol = (!Number.isFinite(tol) || tol <= 1e-9) ? 0.15 : tol;
  return (
    a.max[0] > b.min[0] + effTol && b.max[0] > a.min[0] + effTol
    && a.max[1] > b.min[1] + effTol && b.max[1] > a.min[1] + effTol
    && a.max[2] > b.min[2] + effTol && b.max[2] > a.min[2] + effTol
  );
}

function _cvPairKey(a, b) {
  return `${String(a)}\0${String(b)}`;
}

function _cvSnapDofValue(val, paramSchema) {
  if (paramSchema && paramSchema.type === 'int') return Math.round(val);
  return Math.abs(val) < 1e-12 ? 0 : val;
}

function _cvSampleEnumOptions(options) {
  if (!Array.isArray(options) || options.length === 0) return [];
  const rawIdx = [0, Math.floor((options.length - 1) / 2), options.length - 1];
  const seenIdx = new Set();
  const out = [];
  for (let i = 0; i < rawIdx.length; i++) {
    const idx = rawIdx[i];
    if (seenIdx.has(idx)) continue;
    seenIdx.add(idx);
    out.push(options[idx]);
  }
  return out;
}

function _cvIsFlatDofSpec(obj) {
  if (!_cvIsPlainObj(obj)) return false;
  if (typeof obj.param === 'string' && obj.param.length > 0) return true;
  if (Number.isFinite(obj.min) && Number.isFinite(obj.max)) return true;
  return false;
}

function _cvNormalizeDofMap(rawDof) {
  if (!_cvIsPlainObj(rawDof)) return null;
  if (_cvIsFlatDofSpec(rawDof)) {
    const key = (typeof rawDof.param === 'string' && rawDof.param.length > 0) ? rawDof.param : 'dof';
    return { [key]: rawDof };
  }
  return rawDof;
}

function _cvCollectDofEntries(defaultInst, desc) {
  const merged = {};
  const descDof = desc ? _cvNormalizeDofMap(desc.dof) : null;
  const instDof = defaultInst ? _cvNormalizeDofMap(defaultInst.dof) : null;
  if (descDof) {
    for (const k of Object.keys(descDof)) {
      if (_cvIsPlainObj(descDof[k])) merged[k] = descDof[k];
    }
  }
  if (instDof) {
    for (const k of Object.keys(instDof)) {
      if (_cvIsPlainObj(instDof[k])) {
        merged[k] = merged[k] ? { ...merged[k], ...instDof[k] } : instDof[k];
      }
    }
  }
  return merged;
}

function _cvPickDofParamKey(dofKey, dofSpec, paramsSchema) {
  const candidates = [];
  if (typeof dofSpec.param === 'string' && dofSpec.param) candidates.push(dofSpec.param);
  if (dofKey && !candidates.includes(dofKey)) candidates.push(dofKey);
  if (paramsSchema) {
    for (let i = 0; i < candidates.length; i++) {
      const k = candidates[i];
      if (Object.prototype.hasOwnProperty.call(paramsSchema, k)) return k;
    }
    return null;
  }
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i] === 'extension') return candidates[i];
  }
  return null;
}

function _cvBuildCornerMatrix(target, desc, defaultInst, defaultParams, opts) {
  const isPreset = target.kind === 'preset';
  const paramsSchema = isPreset
    ? (desc && desc.componentSchema && _cvIsPlainObj(desc.componentSchema.params) ? desc.componentSchema.params : null)
    : (desc && _cvIsPlainObj(desc.params) ? desc.params : {});

  // Cover motion stops and at least one boundary per parameter before a
  // second boundary, midpoints and combinations. Never truncate this list.
  const buckets = [[], [], [], [], [], []];
  const seenKeys = new Set();

  function addCase(priority, caseName, params) {
    const key = _cvCanonicalKey(params);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    buckets[priority].push({ caseName, params: _cvCloneParams(params) });
    return true;
  }

  // Always reserve `default`.
  addCase(0, 'default', {});

  // DOF stroke sweep (0%, 50%, 100%) inferred from default instance's live `dof` + `desc.dof`.
  const dofMap = _cvCollectDofEntries(defaultInst, desc);
  const dofKeys = Object.keys(dofMap);
  for (let i = 0; i < dofKeys.length; i++) {
    const dofKey = dofKeys[i];
    const dofSpec = dofMap[dofKey];
    const paramKey = _cvPickDofParamKey(dofKey, dofSpec, paramsSchema);
    if (!paramKey) continue;
    const min = dofSpec.min;
    const max = dofSpec.max;
    if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) {
      continue;
    }
    const pSchema = paramsSchema ? paramsSchema[paramKey] : null;
    const stops = [
      { label: '0%', val: _cvSnapDofValue(min, pSchema) },
      { label: '50%', val: _cvSnapDofValue(min + (max - min) * 0.5, pSchema) },
      { label: '100%', val: _cvSnapDofValue(max, pSchema) },
    ];
    for (let s = 0; s < stops.length; s++) {
      addCase(s === 1 ? 4 : 1, `${paramKey}=${stops[s].label}`, { [paramKey]: stops[s].val });
    }
  }

  // Optional caller-provided overrides.
  if (Array.isArray(opts.overrides)) {
    for (let i = 0; i < opts.overrides.length; i++) {
      const ov = opts.overrides[i];
      if (!_cvIsPlainObj(ov)) continue;
      addCase(1, `override_${i}`, ov);
    }
  }

  if (!isPreset && paramsSchema) {
    const paramKeys = Object.keys(paramsSchema);
    const allMin = {};
    const allMax = {};
    let hasMin = 0;
    let hasMax = 0;

    const bothKeys = [];
    for (let i = 0; i < paramKeys.length; i++) {
      const key = paramKeys[i];
      const schema = paramsSchema[key];
      if (!_cvIsPlainObj(schema)) continue;
      const type = schema.type;

      if (_cvNumericTypes.has(type)) {
        const hasStaticMin = _cvIsStaticBound(schema.min);
        const hasStaticMax = _cvIsStaticBound(schema.max);
        if (hasStaticMin) {
          addCase(hasStaticMax ? 3 : 2, `${key}=min`, { [key]: schema.min });
          allMin[key] = schema.min;
          hasMin++;
        }
        if (hasStaticMax) {
          addCase(2, `${key}=max`, { [key]: schema.max });
          allMax[key] = schema.max;
          hasMax++;
        }
        if (hasStaticMin && hasStaticMax) {
          bothKeys.push(key);
        }
      } else if (type === 'enum' && Array.isArray(schema.options)) {
        const samples = _cvSampleEnumOptions(schema.options);
        for (let j = 0; j < samples.length; j++) {
          const val = samples[j];
          if (defaultParams && Object.prototype.hasOwnProperty.call(defaultParams, key) && defaultParams[key] === val) {
            continue;
          }
          addCase(j === 0 ? 2 : 3, `${key}=${String(val)}`, { [key]: val });
        }
      } else if (type === 'boolean') {
        if (defaultParams && typeof defaultParams[key] === 'boolean') {
          const toggled = !defaultParams[key];
          addCase(2, `${key}=${String(toggled)}`, { [key]: toggled });
        } else {
          addCase(2, `${key}=true`, { [key]: true });
          addCase(3, `${key}=false`, { [key]: false });
        }
      }
    }

    if (hasMin >= 2) addCase(5, 'all_static_min', allMin);
    if (hasMax >= 2) addCase(5, 'all_static_max', allMax);
    if (bothKeys.length >= 2) {
      const crossA = {};
      const crossB = {};
      for (let i = 0; i < bothKeys.length; i++) {
        const k = bothKeys[i];
        const s = paramsSchema[k];
        crossA[k] = (i % 2 === 0) ? s.min : s.max;
        crossB[k] = (i % 2 === 0) ? s.max : s.min;
      }
      addCase(5, 'cross_alt_a', crossA);
      addCase(5, 'cross_alt_b', crossB);
    }
  }

  return buckets.flat();
}

function _cvValidateSolid(solid, label, caseName, resolvedParams, overrides, kind) {
  const errs = [];
  if (!solid || typeof solid.validate !== 'function' || typeof solid.bbox !== 'function') {
    errs.push({
      caseName,
      kind,
      part: label,
      params: resolvedParams,
      overrides,
      message: `Expected Solid with validate() and bbox(), got ${solid === null ? 'null' : typeof solid}.`,
    });
    return { errs, bbox: null };
  }

  let v = null;
  let bb = null;
  try {
    v = solid.validate();
    bb = solid.bbox();
  } catch (err) {
    errs.push({
      caseName,
      kind,
      part: label,
      params: resolvedParams,
      overrides,
      message: `validate()/bbox() threw: ${String(err && err.message ? err.message : err)}`,
    });
    return { errs, bbox: null };
  }

  const issues = [];
  if (!v || !v.isManifold) issues.push('not manifold');
  if (!v || v.openEdges > 0) issues.push(`openEdges=${v ? v.openEdges : 'missing'}`);
  if (!v || v.nonManifoldEdges > 0) issues.push(`nonManifoldEdges=${v ? v.nonManifoldEdges : 'missing'}`);
  if (!v || !(v.volumeMm3 > 0) || !Number.isFinite(v.volumeMm3)) issues.push(`volumeMm3=${v ? v.volumeMm3 : 'missing'}`);
  if (!_cvIsValidBbox(bb)) issues.push('non-finite or inverted bbox');

  if (issues.length > 0) {
    errs.push({
      caseName,
      kind,
      part: label,
      params: resolvedParams,
      overrides,
      message: `Invalid geometry (${issues.join(', ')}).`,
    });
  }
  return { errs, bbox: _cvIsValidBbox(bb) ? bb : null };
}

function _cvEvaluateInstance(inst, caseName, resolvedParams, overrides, tolMm) {
  const errs = [];
  if (!inst || typeof inst !== 'object' || !Array.isArray(inst.parts)) {
    errs.push({
      caseName,
      kind: 'build_error',
      part: null,
      params: resolvedParams,
      overrides,
      message: 'Component build() did not return an instance with a parts array.',
    });
    return errs;
  }

  const parts = inst.parts;
  const partBboxes = new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const label = (p && p.name) ? String(p.name) : `part_${i}`;
    const res = _cvValidateSolid(p, label, caseName, resolvedParams, overrides, 'part_invalid');
    for (let k = 0; k < res.errs.length; k++) errs.push(res.errs[k]);
    partBboxes[i] = res.bbox;
  }

  const keepouts = Array.isArray(inst.keepouts) ? inst.keepouts : [];
  for (let i = 0; i < keepouts.length; i++) {
    const ko = keepouts[i];
    const label = (ko && ko.name) ? String(ko.name) : `keepout_${i}`;
    const res = _cvValidateSolid(ko, label, caseName, resolvedParams, overrides, 'keepout_invalid');
    for (let k = 0; k < res.errs.length; k++) errs.push(res.errs[k]);
  }

  // Bidirectional internal-pair exemption set.
  const exemptSet = new Set();
  const internalPairs = Array.isArray(inst.internalPairs) ? inst.internalPairs : [];
  for (let i = 0; i < internalPairs.length; i++) {
    const pair = internalPairs[i];
    if (Array.isArray(pair) && pair.length >= 2) {
      exemptSet.add(_cvPairKey(pair[0], pair[1]));
      exemptSet.add(_cvPairKey(pair[1], pair[0]));
    }
  }

  for (let i = 0; i < parts.length; i++) {
    const a = parts[i];
    const bbA = partBboxes[i];
    if (!a || !bbA || typeof a.intersects !== 'function') continue;
    for (let j = i + 1; j < parts.length; j++) {
      const b = parts[j];
      const bbB = partBboxes[j];
      if (!b || !bbB) continue;
      if (a.name && b.name && exemptSet.has(_cvPairKey(a.name, b.name))) continue;
      if (!_cvAabbOverlaps(bbA, bbB, tolMm)) continue;

      let hit = null;
      try {
        hit = a.intersects(b, tolMm);
      } catch (err) {
        errs.push({
          caseName,
          kind: 'internal_interference',
          part: `${a.name || i} vs ${b.name || j}`,
          params: resolvedParams,
          overrides,
          message: `intersects() threw: ${String(err && err.message ? err.message : err)}`,
        });
        continue;
      }

      if (hit && hit.collides) {
        const details = [];
        if (hit.contained) details.push('contained');
        if (Number.isFinite(hit.maxPenetration) && hit.maxPenetration > 0) {
          details.push(`penetration=${_cvRound2(hit.maxPenetration)}mm`);
        }
        if (Number.isFinite(hit.intersectingTris) && hit.intersectingTris > 0) {
          details.push(`tris=${hit.intersectingTris}`);
        }
        const suffix = details.length > 0 ? ` (${details.join(', ')})` : '';
        errs.push({
          caseName,
          kind: 'internal_interference',
          part: `${a.name || i} vs ${b.name || j}`,
          params: resolvedParams,
          overrides,
          message: `Unexempted internal solid interference beyond ${tolMm} mm tolerance${suffix}.`,
          ...(Number.isFinite(hit.maxPenetration) ? { maxPenetrationMm: _cvRound2(hit.maxPenetration) } : {}),
          ...(hit.contained ? { contained: true } : {}),
        });
      }
    }
  }

  // Port sanity checks.
  const ports = _cvIsPlainObj(inst.ports) ? inst.ports : {};
  const portNames = Object.keys(ports);
  for (let i = 0; i < portNames.length; i++) {
    const pName = portNames[i];
    const port = ports[pName];
    const issues = [];
    if (!port || typeof port !== 'object') {
      issues.push('port is not an object');
    } else {
      if (!_cvIsFiniteVec3(port.origin)) issues.push('non-finite origin');
      const vecNames = ['axis', 'normal', 'xAxis'];
      for (let vIdx = 0; vIdx < vecNames.length; vIdx++) {
        const vn = vecNames[vIdx];
        const vec = port[vn];
        if (!_cvIsFiniteVec3(vec)) {
          issues.push(`non-finite ${vn}`);
        } else {
          const len = _cvVecLen(vec);
          if (Math.abs(len - 1) >= _cvUnitEps) {
            issues.push(`${vn} length=${len.toFixed(4)} (expected 1)`);
          }
        }
      }
      if (port.dia !== null && port.dia !== undefined) {
        if (typeof port.dia !== 'number' || !Number.isFinite(port.dia) || !(port.dia > 0)) {
          issues.push(`invalid dia=${String(port.dia)}`);
        }
      }
    }
    if (issues.length > 0) {
      errs.push({
        caseName,
        kind: 'port_invalid',
        part: pName,
        params: resolvedParams,
        overrides,
        message: `Invalid port (${issues.join(', ')}).`,
      });
    }
  }

  // Linear/prismatic DOF endpoint separation checks.
  const dof = _cvIsPlainObj(inst.dof) ? inst.dof : {};
  const dofKeys = Object.keys(dof);
  for (let i = 0; i < dofKeys.length; i++) {
    const dofKey = dofKeys[i];
    const entry = dof[dofKey];
    if (!_cvIsPlainObj(entry) || !_cvLinearDofKinds.has(entry.kind)) continue;
    const fromName = entry.fromPort;
    const toName = entry.toPort;
    if (typeof fromName !== 'string' || typeof toName !== 'string') continue;
    const pA = Object.prototype.hasOwnProperty.call(ports, fromName) ? ports[fromName] : null;
    const pB = Object.prototype.hasOwnProperty.call(ports, toName) ? ports[toName] : null;
    if (!pA || !pB || !_cvIsFiniteVec3(pA.origin) || !_cvIsFiniteVec3(pB.origin)) continue;
    const dist = Math.hypot(
      pB.origin[0] - pA.origin[0],
      pB.origin[1] - pA.origin[1],
      pB.origin[2] - pA.origin[2],
    );
    if (!Number.isFinite(dist) || !(dist > 0)) {
      errs.push({
        caseName,
        kind: 'dof_invalid',
        part: dofKey,
        params: resolvedParams,
        overrides,
        message: `DOF "${dofKey}" endpoints "${fromName}" and "${toName}" have invalid separation (${String(dist)} mm).`,
      });
    }
  }

  return errs;
}

function _cvFormatParamsCompact(obj) {
  if (!_cvIsPlainObj(obj)) return '{}';
  const keys = Object.keys(obj);
  if (keys.length === 0) return '{}';
  const parts = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = obj[k];
    if (typeof v === 'number') {
      parts.push(`${k}=${Number.isInteger(v) ? v : _cvRound2(v)}`);
    } else {
      parts.push(`${k}=${JSON.stringify(v)}`);
    }
  }
  return `{ ${parts.join(', ')} }`;
}

function _cvHintForFailure(f) {
  if (f.kind === 'internal_interference') {
    return 'Adjust parametric clearances so parts separate at this corner, or add intentional mating pairs to internalPairs.';
  }
  if (f.kind === 'part_invalid') {
    return 'Ensure part solids stay closed, manifold, positive-volume, and finite across all parameter bounds.';
  }
  if (f.kind === 'keepout_invalid') {
    return 'Ensure keepout solids stay closed, manifold, positive-volume, and finite across all parameter bounds.';
  }
  if (f.kind === 'port_invalid') {
    return 'Ensure Port has a finite origin, unit-length axis/normal/xAxis vectors, and positive finite dia when set.';
  }
  if (f.kind === 'dof_invalid') {
    return 'Ensure DOF fromPort and toPort maintain finite positive distance across the full stroke range.';
  }
  return 'Fix parameter validation or geometry construction error thrown at this corner.';
}

/**
 * Verifies a parametric component or preset across a deterministic matrix of
 * default, DOF-sweep, boundary, enum, boolean, and combined extreme corners.
 */
export function verifyComponent(forge, compOrPreset, opts = {}) {
  const startMs = _cvNowMs();
  if (!forge || typeof forge !== 'object') {
    throw new Error('verifyComponent requires a forge instance.');
  }
  const safeOpts = _cvIsPlainObj(opts) ? opts : {};
  const registry = safeOpts.registry || forge.components || defaultComponentRegistry;
  const maxCases = (typeof safeOpts.maxCases === 'number' && Number.isFinite(safeOpts.maxCases) && safeOpts.maxCases >= 1)
    ? Math.floor(safeOpts.maxCases)
    : _cvDefaultMaxCases;
  const tolMm = (typeof safeOpts.tolMm === 'number' && Number.isFinite(safeOpts.tolMm) && safeOpts.tolMm >= 0)
    ? safeOpts.tolMm
    : (_cvContinuations.get(safeOpts.resume)?.tolMm ?? _cvDefaultTolMm);

  const target = typeof compOrPreset === 'string'
    ? registry.resolve(compOrPreset)
    : compOrPreset;
  if (!target || typeof target !== 'object' || typeof target.build !== 'function') {
    throw new Error('verifyComponent expects a ComponentDef, PresetDef, or registered component/preset ID.');
  }

  const isPreset = target.kind === 'preset';
  const presetId = isPreset ? (target.id || null) : null;
  const componentId = isPreset ? (target.component || null) : (target.id || null);
  const label = presetId || componentId || 'component';

  const prior = safeOpts.resume ? _cvContinuations.get(safeOpts.resume) : null;
  // Preset definitions can stay identical while their registered component changes.
  const dependency = () => {
    if (!isPreset) return null;
    const def = registry.get?.(componentId);
    const source = registry.sourcesFor?.(componentId)?.[0];
    return source?.sha256 ? JSON.stringify(source) : def;
  };
  if (safeOpts.resume && (!prior || prior.target !== target || prior.forge !== forge
      || prior.registry !== registry || prior.dependency !== dependency()
      || safeOpts.overrides !== undefined || (safeOpts.tolMm !== undefined && prior.tolMm !== tolMm))) {
    throw new Error('Resume with the same forge, component definition and previous partial result. Restart after changing verification settings.');
  }
  const failures = prior ? prior.failures.slice() : [];
  const warnings = prior ? prior.warnings.slice() : [];
  const testedCorners = prior ? prior.testedCorners.slice() : [];
  let casesRun = prior?.casesRun ?? 0;
  let passedCases = prior?.passedCases ?? 0;
  let failedCases = prior?.failedCases ?? 0;
  let skippedCases = prior?.skippedCases ?? 0;
  let allCases = prior?.allCases;
  if (!prior) {
    let desc = null;
    if (typeof target.describe === 'function') {
      try {
        desc = target.describe(registry);
      } catch (err) {
        warnings.push(`describe() threw: ${String(err && err.message ? err.message : err)}`);
      }
    }

    // Run default case first so we can inspect live DOF bounds and default resolved params.
    let defaultInst = null;
    let defaultParams = null;
    let defaultResolvedOk = true;
    if (typeof target.resolveParams === 'function') {
      try {
        defaultParams = _cvCloneParams(target.resolveParams({}, registry));
      } catch (err) {
        defaultResolvedOk = false;
        casesRun++;
        testedCorners.push('default');
        failedCases++;
        failures.push({
          caseName: 'default',
          kind: 'build_error',
          part: null,
          params: {},
          overrides: {},
          message: `Default resolveParams() failed: ${String(err && err.message ? err.message : err)}`,
        });
      }
    }

    if (defaultResolvedOk) {
      casesRun++;
      testedCorners.push('default');
      try {
        defaultInst = target.build(forge, {}, { registry });
        if (!defaultParams && defaultInst && _cvIsPlainObj(defaultInst.params)) {
          defaultParams = _cvCloneParams(defaultInst.params);
        }
        const defErrs = _cvEvaluateInstance(defaultInst, 'default', defaultParams || {}, {}, tolMm);
        if (defErrs.length === 0) {
          passedCases++;
        } else {
          failedCases++;
          for (let i = 0; i < defErrs.length; i++) failures.push(defErrs[i]);
        }
      } catch (err) {
        failedCases++;
        failures.push({
          caseName: 'default',
          kind: 'build_error',
          part: null,
          params: defaultParams || {},
          overrides: {},
          message: `Default build() failed: ${String(err && err.message ? err.message : err)}`,
        });
      }
    }

    allCases = _cvBuildCornerMatrix(target, desc, defaultInst, defaultParams, safeOpts);
  }
  const start = prior?.nextCase ?? 0;
  const end = Math.min(start + maxCases, allCases.length);
  for (let i = Math.max(1, start); i < end; i++) {
    const c = allCases[i];

    let resolvedParams = null;
    if (typeof target.resolveParams === 'function') {
      try {
        resolvedParams = _cvCloneParams(target.resolveParams(c.params, registry));
      } catch (err) {
        skippedCases++;
        warnings.push(`Skipped "${c.caseName}": ${String(err && err.message ? err.message : err)}`);
        continue;
      }
    }

    casesRun++;
    testedCorners.push(c.caseName);
    let inst = null;
    try {
      inst = target.build(forge, c.params, { registry });
      if (!resolvedParams && inst && _cvIsPlainObj(inst.params)) {
        resolvedParams = _cvCloneParams(inst.params);
      }
    } catch (err) {
      failedCases++;
      failures.push({
        caseName: c.caseName,
        kind: 'build_error',
        part: null,
        params: resolvedParams || _cvCloneParams(c.params),
        overrides: c.params,
        message: `build() threw: ${String(err && err.message ? err.message : err)}`,
      });
      continue;
    }

    const caseErrs = _cvEvaluateInstance(inst, c.caseName, resolvedParams || _cvCloneParams(c.params), c.params, tolMm);
    if (caseErrs.length === 0) {
      passedCases++;
    } else {
      failedCases++;
      for (let k = 0; k < caseErrs.length; k++) failures.push(caseErrs[k]);
    }
  }

  const elapsedMs = _cvRound2(_cvNowMs() - startMs + (prior?.elapsedMs || 0));
  const ok = failedCases === 0 && casesRun > 0;
  const generatedCases = allCases.length;
  const omittedCases = generatedCases - end;
  const complete = omittedCases === 0;
  const nextCase = complete ? null : end;
  const summary = `${ok ? (complete ? 'PASS' : 'PARTIAL PASS') : 'FAIL'} ${label}: ${passedCases}/${casesRun} passed, ${failedCases} failed, ${skippedCases} skipped, ${omittedCases} omitted by budget (${generatedCases} generated) in ${elapsedMs} ms.`;
  const result = {
    ok,
    verified: ok && complete,
    complete,
    generatedCases,
    omittedCases,
    nextCase,
    componentId,
    presetId,
    casesRun,
    passedCases,
    failedCases,
    skippedCases,
    elapsedMs,
    testedCorners,
    failures,
    warnings,
    summary,
  };
  if (!complete) {
    _cvContinuations.set(result, {
      target, forge, registry, dependency: dependency(), allCases, nextCase, tolMm,
      elapsedMs, casesRun, passedCases, failedCases, skippedCases,
      testedCorners: testedCorners.slice(), warnings: warnings.slice(), failures: failures.map((f) => ({ ...f, params: { ...f.params }, overrides: { ...f.overrides } })),
    });
  }
  return result;
}

/**
 * Formats verifyComponent() failures into a concise, agent-actionable report.
 */
export function formatVerifyFailures(result) {
  if (!result || typeof result !== 'object') {
    return 'Verification failed: missing verification result.';
  }
  if (result.ok) {
    return result.summary || `PASS ${result.presetId || result.componentId || 'component'}`;
  }
  const lines = [];
  const label = result.presetId || result.componentId || 'component';
  lines.push(result.summary || `FAIL ${label}: ${result.failedCases || 0} failing corners.`);
  const list = Array.isArray(result.failures) ? result.failures : [];
  const limit = Math.min(list.length, 20);
  for (let i = 0; i < limit; i++) {
    const f = list[i];
    const partSeg = f.part ? ` [${f.part}]` : '';
    lines.push(`- (${f.caseName}) ${f.kind}${partSeg}: ${f.message}`);
    const ov = f.overrides && Object.keys(f.overrides).length > 0 ? f.overrides : f.params;
    lines.push(`  params: ${_cvFormatParamsCompact(ov)}`);
    lines.push(`  fix: ${_cvHintForFailure(f)}`);
  }
  if (list.length > limit) {
    lines.push(`... and ${list.length - limit} more failure(s).`);
  }
  return lines.join('\n');
}

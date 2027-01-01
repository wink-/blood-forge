// Parametric component system, sourcing normalization, hardware BOM pack rollup,
// and component/preset registry for blood-forge.
// Zero-dependency ESM module; all private helpers/constants use the `_cm` prefix
// for pack_studio.mjs and Worker single-file concatenation safety.

import { parseLengthMm } from './units.mjs';
import { Frame3D, Port, mat4Mul, mat4Invert, mat4TransformPoint, mat4TransformDir } from './frame3d.mjs';

// Native ESM and the component library loader expose the same port constructors.
export { Frame3D, Port };

const _cmEps = 1e-9;
const _cmIdRe = /^[a-z0-9][a-z0-9_-]*$/;
const _cmSourcingKinds = new Set(['cots', 'fabricated', 'hybrid']);
const _cmPricePerModes = new Set(['each', 'pack']);
const _cmRoles = new Set(['part', 'cots', 'hardware', 'hybrid']);
const _cmParamTypes = new Set(['length', 'angle', 'number', 'int', 'enum', 'boolean', 'string']);
const _cmIdentityMat4 = Object.freeze([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function _cmZero(n) {
  return n === 0 ? 0 : n;
}

function _cmRound2(n) {
  return _cmZero(Math.round((Number(n) || 0) * 100) / 100);
}

function _cmIsPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);
}

function _cmClonePlain(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((item) => _cmClonePlain(item));
  if (ArrayBuffer.isView(v)) return Array.from(v);
  const out = {};
  for (const key of Object.keys(v)) {
    const val = v[key];
    if (typeof val === 'function') continue;
    out[key] = _cmClonePlain(val);
  }
  return out;
}

function _cmLen(v, label = 'length') {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) {
      throw new Error(`Invalid ${label}: expected finite number, got ${String(v)}.`);
    }
    return _cmZero(v);
  }
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) {
      throw new Error(`Invalid ${label}: expected non-empty length string.`);
    }
    // Normalize hyphenated mixed fractions like "2-1/2 in" or "-2-1/2\"" to "2 1/2 in" / "-2 1/2\""
    const normalized = trimmed.replace(/^([+-]?\d+)-(\d+\s*\/\s*\d+)/, '$1 $2');
    const out = parseLengthMm(normalized, NaN);
    if (!Number.isFinite(out)) {
      throw new Error(`Invalid ${label}: "${v}".`);
    }
    return _cmZero(out);
  }
  throw new Error(`Invalid ${label}: expected mm number or unit string, got ${String(v)}.`);
}

function _cmAngleDeg(v, label = 'angle') {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) {
      throw new Error(`Invalid ${label}: expected finite number, got ${String(v)}.`);
    }
    return _cmZero(v);
  }
  if (typeof v === 'string') {
    const s = v.trim();
    const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(deg|degrees|°|rad|radians)?$/i);
    if (!m) {
      throw new Error(`Invalid ${label}: "${v}". Supported: deg/°, rad.`);
    }
    const num = Number(m[1]);
    if (!Number.isFinite(num)) {
      throw new Error(`Invalid ${label}: "${v}".`);
    }
    const unit = (m[2] || 'deg').toLowerCase();
    return _cmZero((unit === 'rad' || unit === 'radians') ? (num * 180) / Math.PI : num);
  }
  throw new Error(`Invalid ${label}: expected angle in deg or unit string, got ${String(v)}.`);
}

function _cmOptStr(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function _cmOptNonNegNum(v, label) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
    throw new Error(`Invalid sourcing.${label}: expected finite number >= 0, got ${String(v)}.`);
  }
  return _cmZero(v);
}

function _cmCheckMat4(m, label = 'mat4') {
  if (!(Array.isArray(m) || ArrayBuffer.isView(m)) || m.length !== 16) {
    throw new Error(`Expected ${label} to be a 16-element row-major affine matrix.`);
  }
  for (let i = 0; i < 16; i++) {
    if (typeof m[i] !== 'number' || !Number.isFinite(m[i])) {
      throw new Error(`Invalid ${label}[${i}]: expected finite number.`);
    }
  }
}

function _cmCheckId(id, label = 'id') {
  if (typeof id !== 'string' || !_cmIdRe.test(id)) {
    throw new Error(`Invalid ${label} "${String(id)}": must match /^[a-z0-9][a-z0-9_-]*$/.`);
  }
  return id;
}

function _cmParseScalar(name, schema, val) {
  const t = schema.type;
  if (val === null || val === undefined) {
    if (schema.nullable) return null;
    throw new Error(`Missing required parameter "${name}".`);
  }
  if (t === 'length') return _cmLen(val, `param "${name}"`);
  if (t === 'angle') return _cmAngleDeg(val, `param "${name}"`);
  if (t === 'number') {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new Error(`Parameter "${name}" must be a finite number, got ${String(val)}.`);
    }
    return _cmZero(val);
  }
  if (t === 'int') {
    if (typeof val !== 'number' || !Number.isInteger(val)) {
      throw new Error(`Parameter "${name}" must be an integer, got ${String(val)}.`);
    }
    return _cmZero(val);
  }
  if (t === 'enum') {
    if (!schema.options.includes(val)) {
      throw new Error(`Parameter "${name}" must be one of [${schema.options.join(', ')}], got ${String(val)}.`);
    }
    return val;
  }
  if (t === 'boolean') {
    if (typeof val !== 'boolean') {
      throw new Error(`Parameter "${name}" must be a boolean, got ${String(val)}.`);
    }
    return val;
  }
  if (t === 'string') {
    if (typeof val !== 'string') {
      throw new Error(`Parameter "${name}" must be a string, got ${String(val)}.`);
    }
    return val;
  }
  throw new Error(`Unsupported parameter type "${t}" for "${name}".`);
}

function _cmParseBound(name, schema, rawBound, boundKind) {
  if (rawBound === undefined || rawBound === null) return null;
  if (schema.type === 'length') return _cmLen(rawBound, `param "${name}" ${boundKind}`);
  if (schema.type === 'angle') return _cmAngleDeg(rawBound, `param "${name}" ${boundKind}`);
  if (typeof rawBound !== 'number' || !Number.isFinite(rawBound)) {
    throw new Error(`Parameter "${name}" ${boundKind} bound must be finite, got ${String(rawBound)}.`);
  }
  return _cmZero(rawBound);
}

function _cmCheckBounds(name, schema, val, minVal, maxVal, resolved = null) {
  if (val === null) return;
  if (schema.type !== 'length' && schema.type !== 'angle' && schema.type !== 'number' && schema.type !== 'int') {
    return;
  }
  const formatDepNote = (formula, op) => {
    if (!formula) return '';
    const deps = Array.isArray(schema.dependsOn) && resolved
      ? schema.dependsOn
          .filter((d) => Object.prototype.hasOwnProperty.call(resolved, d) && resolved[d] !== null && resolved[d] !== undefined)
          .map((d) => `${d}=${resolved[d]}`)
      : [];
    return ` (constraint: ${name} ${op} ${formula}${deps.length ? `; current: ${deps.join(', ')}` : ''})`;
  };
  const tol = (schema.type === 'length' || schema.type === 'angle') ? _cmEps : 0;
  if (minVal !== null && val < minVal - tol) {
    throw new Error(`Parameter "${name}" (${val}) is below minimum (${minVal})${formatDepNote(schema.minFormula, '>=')}.`);
  }
  if (maxVal !== null && val > maxVal + tol) {
    throw new Error(`Parameter "${name}" (${val}) exceeds maximum (${maxVal})${formatDepNote(schema.maxFormula, '<=')}.`);
  }
}

function _cmValidateParamSpec(name, raw) {
  if (!_cmIsPlainObj(raw)) {
    throw new Error(`Parameter schema for "${name}" must be an object.`);
  }
  const type = raw.type;
  if (!_cmParamTypes.has(type)) {
    throw new Error(`Parameter "${name}" has invalid type "${String(type)}". Valid: ${Array.from(_cmParamTypes).join(', ')}.`);
  }
  if (type === 'enum') {
    if (!Array.isArray(raw.options) || raw.options.length === 0) {
      throw new Error(`Enum parameter "${name}" requires a non-empty options array.`);
    }
  }
  if (raw.min !== undefined && typeof raw.min !== 'function') {
    _cmParseBound(name, raw, raw.min, 'min');
  }
  if (raw.max !== undefined && typeof raw.max !== 'function') {
    _cmParseBound(name, raw, raw.max, 'max');
  }
  return {
    type,
    nullable: raw.nullable === true,
    hasDefault: Object.prototype.hasOwnProperty.call(raw, 'default'),
    default: raw.default,
    min: raw.min,
    max: raw.max,
    minFormula: _cmOptStr(raw.minFormula),
    maxFormula: _cmOptStr(raw.maxFormula),
    dependsOn: Array.isArray(raw.dependsOn) ? raw.dependsOn.map(String) : undefined,
    step: raw.step,
    options: type === 'enum' ? raw.options.slice() : undefined,
    label: _cmOptStr(raw.label),
    description: _cmOptStr(raw.description),
  };
}

function _cmSerializeParamSchema(schema) {
  const out = { type: schema.type };
  if (schema.nullable) out.nullable = true;
  if (schema.hasDefault) {
    out.default = typeof schema.default === 'function' ? 'dynamic' : _cmClonePlain(schema.default);
  }
  if (schema.min !== undefined) {
    out.min = typeof schema.min === 'function' ? 'dynamic' : _cmClonePlain(schema.min);
  }
  if (schema.max !== undefined) {
    out.max = typeof schema.max === 'function' ? 'dynamic' : _cmClonePlain(schema.max);
  }
  if (schema.minFormula) out.minFormula = schema.minFormula;
  if (schema.maxFormula) out.maxFormula = schema.maxFormula;
  if (schema.dependsOn && schema.dependsOn.length > 0) out.dependsOn = schema.dependsOn.slice();
  if (schema.step !== undefined) out.step = _cmClonePlain(schema.step);
  if (schema.options) out.options = schema.options.slice();
  if (schema.label) out.label = schema.label;
  if (schema.description) out.description = schema.description;
  return out;
}

function _cmNormalizePorts(rawPorts) {
  const out = {};
  if (!rawPorts) return out;
  if (!_cmIsPlainObj(rawPorts)) {
    throw new Error('Component build() must return ports as a plain object mapping port name -> Port.');
  }
  for (const name of Object.keys(rawPorts)) {
    const p = rawPorts[name];
    if (p instanceof Port) {
      out[name] = p;
    } else if (_cmIsPlainObj(p) && p.frame) {
      out[name] = new Port(p.name || name, p.frame, {
        kind: p.kind,
        dia: p.dia,
        thread: p.thread,
        clearLen: p.clearLen,
        meta: p.meta,
      });
    } else {
      throw new Error(`Invalid port "${name}": expected a Port instance.`);
    }
  }
  return out;
}

function _cmTransformJoint(joint, mat4) {
  if (!_cmIsPlainObj(joint)) return _cmClonePlain(joint);
  const out = _cmClonePlain(joint);
  if (Array.isArray(out.point) && out.point.length === 3) {
    out.point = mat4TransformPoint(mat4, out.point);
  }
  if (Array.isArray(out.axis) && out.axis.length === 3) {
    out.axis = mat4TransformDir(mat4, out.axis);
  }
  if (Array.isArray(out.normal) && out.normal.length === 3) {
    out.normal = mat4TransformDir(mat4, out.normal);
  }
  return out;
}

function _cmAlignMatrix(fromFrame, toFrame) {
  const src = fromFrame instanceof Frame3D ? fromFrame : Frame3D.fromOriginNormal(fromFrame.origin, fromFrame.normal || fromFrame.zAxis);
  const dst = toFrame instanceof Frame3D ? toFrame : Frame3D.fromOriginNormal(toFrame.origin, toFrame.normal || toFrame.zAxis);
  return mat4Mul(dst.toMatrix4(), mat4Invert(src.toMatrix4()));
}

function _cmBomMatches(item, id, presetId, title, sku) {
  if (!_cmIsPlainObj(item)) return false;
  if (item.id && (item.id === id || (presetId && item.id === presetId))) return true;
  if (presetId && item.presetId && item.presetId === presetId) return true;
  if (title && item.title && item.title === title) return true;
  if (sku && item.sourcing && item.sourcing.sku === sku) return true;
  return false;
}

function _cmMakeInstance(state) {
  const frozenParts = Object.freeze(state.parts.slice());
  const frozenKeepouts = Object.freeze(state.keepouts.slice());
  const frozenPorts = Object.freeze({ ...state.ports });
  const frozenFixed = Object.freeze(state.fixedParts.slice());
  const frozenMoving = Object.freeze(state.movingParts.slice());
  const frozenPairs = Object.freeze(state.internalPairs.map((pair) => Object.freeze([pair[0], pair[1]])));
  const frozenMat = Object.freeze(state.worldMatrix.slice());

  const inst = {
    id: state.id,
    componentId: state.componentId,
    presetId: state.presetId,
    title: state.title,
    role: state.role,
    params: state.params,
    parts: frozenParts,
    keepouts: frozenKeepouts,
    ports: frozenPorts,
    dof: state.dof,
    fea: state.fea,
    joints: state.joints,
    bom: state.bom,
    sourcing: state.sourcing,
    cutList: state.cutList,
    polyNest: state.polyNest,
    metrics: state.metrics,
    warnings: state.warnings,
    hints: state.hints,
    fixedParts: frozenFixed,
    movingParts: frozenMoving,
    internalPairs: frozenPairs,
    worldMatrix: frozenMat,

    transform(mat4) {
      _cmCheckMat4(mat4, 'transform mat4');
      const nextParts = frozenParts.map((s) => s.transform(mat4));
      const nextKeepouts = frozenKeepouts.map((k) => k.transform(mat4));
      const nextPorts = {};
      for (const name of Object.keys(frozenPorts)) {
        nextPorts[name] = frozenPorts[name].transform(mat4);
      }
      const nextJoints = state.joints.map((j) => _cmTransformJoint(j, mat4));
      return _cmMakeInstance({
        ...state,
        parts: nextParts,
        keepouts: nextKeepouts,
        ports: nextPorts,
        joints: nextJoints,
        worldMatrix: mat4Mul(mat4, frozenMat),
      });
    },

    getPort(name) {
      if (typeof name === 'string' && Object.prototype.hasOwnProperty.call(frozenPorts, name)) {
        return frozenPorts[name];
      }
      const avail = Object.keys(frozenPorts);
      throw new Error(
        `Unknown port "${String(name)}" on component "${state.id}". Available ports: ${avail.length ? avail.join(', ') : '(none)'}.`,
      );
    },

    alignPort(portName, targetPortOrFrame) {
      const srcPort = inst.getPort(portName);
      const dstFrame = targetPortOrFrame instanceof Port ? targetPortOrFrame.frame : targetPortOrFrame;
      return inst.transform(_cmAlignMatrix(srcPort.frame, dstFrame));
    },

    toAssembly(forge, asmTitle) {
      if (!forge || typeof forge.assembly !== 'function') {
        throw new Error('ComponentInstance.toAssembly requires a forge instance with .assembly().');
      }
      const asm = forge.assembly(asmTitle || state.title);
      for (const part of frozenParts) {
        asm.add(part);
      }
      for (const ko of frozenKeepouts) {
        asm.add(ko, { role: 'keepout', exportable: false, dfm: false, allowFloating: true });
      }
      if (typeof asm.exemptPair === 'function') {
        for (const pair of (state.internalPairs || [])) {
          if (Array.isArray(pair) && pair.length >= 2) {
            asm.exemptPair(pair[0], pair[1]);
          }
        }
        // Keepouts authored inside a component guard against external assembly parts, not the component's own solids.
        for (const ko of frozenKeepouts) {
          if (!ko || !ko.name) continue;
          for (const part of frozenParts) {
            if (!part || !part.name) continue;
            asm.exemptPair(ko.name, part.name);
          }
        }
      }
      if (state.bom.length > 0 && typeof asm.withBom === 'function') {
        asm.withBom(_cmClonePlain(state.bom));
      }
      if (typeof asm.addPort === 'function') {
        for (const p of Object.values(frozenPorts)) {
          asm.addPort(p);
        }
      } else {
        asm.ports = { ...frozenPorts };
      }
      if (typeof asm.withComponentMeta === 'function') {
        asm.withComponentMeta(inst.toJSON());
      }
      return asm;
    },

    toJSON() {
      const portJson = {};
      for (const name of Object.keys(frozenPorts)) {
        portJson[name] = frozenPorts[name].toJSON();
      }
      return {
        id: state.id,
        componentId: state.componentId,
        presetId: state.presetId,
        title: state.title,
        role: state.role,
        params: _cmClonePlain(state.params),
        partNames: frozenParts.map((p) => p.name || ''),
        keepoutNames: frozenKeepouts.map((k) => k.name || ''),
        ports: portJson,
        dof: _cmClonePlain(state.dof),
        bom: _cmClonePlain(state.bom),
        sourcing: state.sourcing ? _cmClonePlain(state.sourcing) : null,
        metrics: _cmClonePlain(state.metrics),
        warnings: state.warnings.slice(),
        hints: state.hints.slice(),
        fixedParts: frozenFixed.slice(),
        movingParts: frozenMoving.slice(),
        internalPairs: frozenPairs.map((pair) => [pair[0], pair[1]]),
      };
    },
  };
  return Object.freeze(inst);
}

/**
 * Normalizes and validates a sourcing descriptor for a COTS, fabricated, or hybrid component.
 * Returns `null` when `raw` is falsy.
 */
export function normalizeSourcing(raw) {
  if (!raw) return null;
  if (!_cmIsPlainObj(raw)) {
    throw new Error(`Invalid sourcing descriptor: expected an object, got ${typeof raw}.`);
  }
  const kindRaw = raw.kind !== undefined && raw.kind !== null ? String(raw.kind).trim().toLowerCase() : 'cots';
  if (!_cmSourcingKinds.has(kindRaw)) {
    throw new Error(`Invalid sourcing.kind "${String(raw.kind)}". Valid: ${Array.from(_cmSourcingKinds).join(', ')}.`);
  }
  const pricePerRaw = raw.pricePer !== undefined && raw.pricePer !== null
    ? String(raw.pricePer).trim().toLowerCase()
    : 'each';
  if (!_cmPricePerModes.has(pricePerRaw)) {
    throw new Error(`Invalid sourcing.pricePer "${String(raw.pricePer)}". Valid: ${Array.from(_cmPricePerModes).join(', ')}.`);
  }
  let packQty = 1;
  if (raw.packQty !== undefined && raw.packQty !== null) {
    if (typeof raw.packQty !== 'number' || !Number.isInteger(raw.packQty) || raw.packQty < 1) {
      throw new Error(`Invalid sourcing.packQty: expected integer >= 1, got ${String(raw.packQty)}.`);
    }
    packQty = raw.packQty;
  }
  const priceUsd = _cmOptNonNegNum(raw.priceUsd, 'priceUsd');
  const weightEachG = _cmOptNonNegNum(raw.weightEachG, 'weightEachG');
  const loadRatingN = _cmOptNonNegNum(raw.loadRatingN, 'loadRatingN');
  const loadRatingLb = _cmOptNonNegNum(raw.loadRatingLb, 'loadRatingLb');
  if (raw.altSources !== undefined && raw.altSources !== null && !Array.isArray(raw.altSources)) {
    throw new Error('Invalid sourcing.altSources: expected an array.');
  }
  const altSources = Array.isArray(raw.altSources)
    ? Object.freeze(raw.altSources.map((s) => Object.freeze(_cmClonePlain(s))))
    : Object.freeze([]);

  return Object.freeze({
    kind: kindRaw,
    designation: _cmOptStr(raw.designation),
    vendor: _cmOptStr(raw.vendor),
    brand: _cmOptStr(raw.brand),
    sku: _cmOptStr(raw.sku),
    asin: _cmOptStr(raw.asin),
    url: _cmOptStr(raw.url),
    packQty,
    priceUsd,
    pricePer: pricePerRaw,
    weightEachG,
    loadRatingN,
    loadRatingLb,
    includedHardware: _cmOptStr(raw.includedHardware),
    altSources,
    verifiedDate: _cmOptStr(raw.verifiedDate),
    notes: _cmOptStr(raw.notes),
  });
}

/**
 * Groups BOM entries by SKU / presetId / id / title and rolls up pack quantities and pricing.
 */
export function computeHardwareBomRollup(entries = []) {
  if (!Array.isArray(entries)) {
    throw new Error('computeHardwareBomRollup expects an array of BOM entries.');
  }
  const groups = new Map();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!_cmIsPlainObj(entry)) {
      throw new Error(`computeHardwareBomRollup entry[${i}] must be an object.`);
    }
    const sourcing = entry.sourcing ? normalizeSourcing(entry.sourcing) : null;
    const designation = _cmOptStr(entry.designation) || (sourcing ? sourcing.designation : null);
    const key = (sourcing && sourcing.sku) || entry.presetId || entry.id || designation || entry.title;
    if (!key) {
      throw new Error(`computeHardwareBomRollup entry[${i}] is missing sku, presetId, id, designation, and title.`);
    }
    const qty = entry.qty !== undefined && entry.qty !== null ? entry.qty : 1;
    if (typeof qty !== 'number' || !Number.isFinite(qty) || qty < 0) {
      throw new Error(`Invalid qty for BOM item "${key}": expected finite number >= 0, got ${String(qty)}.`);
    }
    if (!groups.has(key)) {
      groups.set(key, {
        key: String(key),
        id: _cmOptStr(entry.id),
        presetId: _cmOptStr(entry.presetId),
        title: _cmOptStr(entry.title) || designation || String(key),
        designation,
        neededQty: 0,
        sourcing,
        notes: [],
      });
    }
    const grp = groups.get(key);
    grp.neededQty += qty;
    if (!grp.sourcing && sourcing) grp.sourcing = sourcing;
    if (!grp.designation && designation) grp.designation = designation;
    if (!grp.presetId && entry.presetId) grp.presetId = _cmOptStr(entry.presetId);
    if (!grp.id && entry.id) grp.id = _cmOptStr(entry.id);
    const note = _cmOptStr(entry.note) || (sourcing && sourcing.notes);
    if (note && !grp.notes.includes(note)) grp.notes.push(note);
  }

  const items = [];
  let totalUsdSum = 0;
  for (const grp of groups.values()) {
    const s = grp.sourcing;
    const packQty = s ? s.packQty : 1;
    const pricePer = s ? s.pricePer : 'each';
    const unitPriceUsd = s && s.priceUsd !== null ? s.priceUsd : null;
    const packsToBuy = pricePer === 'pack' ? Math.ceil(grp.neededQty / packQty) : grp.neededQty;
    const billQty = pricePer === 'pack' ? packsToBuy : grp.neededQty;
    const lineTotalUsd = unitPriceUsd === null ? null : _cmRound2(billQty * unitPriceUsd);
    if (lineTotalUsd !== null) totalUsdSum += lineTotalUsd;
    const buySummary = pricePer === 'pack'
      ? `${packsToBuy} ${packsToBuy === 1 ? 'pack' : 'packs'} of ${packQty} (${packsToBuy * packQty} pcs total)`
      : `${grp.neededQty} ea`;

    items.push({
      key: grp.key,
      id: grp.id,
      presetId: grp.presetId,
      title: grp.title,
      ...(grp.designation ? { designation: grp.designation } : {}),
      neededQty: _cmZero(grp.neededQty),
      packQty,
      pricePer,
      packsToBuy,
      unitPriceUsd,
      lineTotalUsd,
      buySummary,
      vendor: s ? s.vendor : null,
      brand: s ? s.brand : null,
      sku: s ? s.sku : null,
      asin: s ? s.asin : null,
      url: s ? s.url : null,
      includedHardware: s ? s.includedHardware : null,
      note: grp.notes.length > 0 ? grp.notes.join(' | ') : null,
    });
  }

  return {
    items,
    totalUsd: _cmRound2(totalUsdSum),
    totalItems: items.length,
  };
}

/**
 * Defines a reusable parametric component with typed/bounded parameter resolution,
 * JSON manifest description, and immutable ComponentInstance construction.
 */
export function defineComponent(spec) {
  if (!_cmIsPlainObj(spec)) {
    throw new Error('defineComponent expects a specification object.');
  }
  const id = _cmCheckId(spec.id, 'component id');
  if (typeof spec.build !== 'function') {
    throw new Error(`Component "${id}" requires a build(forge, params, ctx) function.`);
  }
  const role = spec.role !== undefined && spec.role !== null ? String(spec.role).trim().toLowerCase() : 'part';
  if (!_cmRoles.has(role)) {
    throw new Error(`Component "${id}" has invalid role "${String(spec.role)}". Valid: ${Array.from(_cmRoles).join(', ')}.`);
  }
  const version = _cmOptStr(spec.version) || '1.0.0';
  const title = _cmOptStr(spec.title) || id;
  const description = typeof spec.description === 'string' ? spec.description : '';
  const domain = _cmOptStr(spec.domain) || 'generic';
  const tags = Array.isArray(spec.tags) ? spec.tags.map((t) => String(t)) : [];
  const sourcing = normalizeSourcing(spec.sourcing);
  const dofSpec = _cmIsPlainObj(spec.dof) ? _cmClonePlain(spec.dof) : {};
  let portsSchema = null;
  if (_cmIsPlainObj(spec.ports)) {
    const normalized = {};
    for (const pName of Object.keys(spec.ports)) {
      const rawP = spec.ports[pName];
      if (typeof rawP === 'string') {
        normalized[pName] = Object.freeze({ kind: rawP.trim() || 'generic' });
      } else if (_cmIsPlainObj(rawP)) {
        const entry = { kind: _cmOptStr(rawP.kind) || 'generic' };
        if (typeof rawP.description === 'string' && rawP.description.trim()) {
          entry.description = rawP.description.trim();
        }
        normalized[pName] = Object.freeze(entry);
      }
    }
    if (Object.keys(normalized).length > 0) portsSchema = Object.freeze(normalized);
  }

  const rawParamsSpec = spec.params === undefined ? {} : spec.params;
  if (!_cmIsPlainObj(rawParamsSpec)) {
    throw new Error(`Component "${id}" params schema must be an object.`);
  }
  const paramSchemas = {};
  const paramKeys = Object.keys(rawParamsSpec);
  for (const key of paramKeys) {
    paramSchemas[key] = _cmValidateParamSpec(key, rawParamsSpec[key]);
  }

  const def = {
    kind: 'component',
    id,
    version,
    title,
    description,
    domain,
    role,
    tags: Object.freeze(tags.slice()),
    ...(portsSchema ? { ports: portsSchema } : {}),
    sourcing,
    dof: dofSpec,

    resolveParams(raw = {}) {
      if (raw !== undefined && raw !== null && !_cmIsPlainObj(raw)) {
        throw new Error(`Component "${id}" resolveParams expects a plain object.`);
      }
      const input = raw || {};
      for (const key of Object.keys(input)) {
        if (!Object.prototype.hasOwnProperty.call(paramSchemas, key)) {
          throw new Error(
            `Unknown parameter "${key}" for component "${id}". Valid params: ${paramKeys.length ? paramKeys.join(', ') : '(none)'}.`,
          );
        }
      }

      const resolved = {};
      const pendingDefault = [];
      // Pass 1: parse provided values and static defaults; enforce static bounds.
      for (const key of paramKeys) {
        const schema = paramSchemas[key];
        const hasInput = Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined;
        if (hasInput) {
          resolved[key] = _cmParseScalar(key, schema, input[key]);
        } else if (schema.hasDefault && typeof schema.default !== 'function') {
          resolved[key] = _cmParseScalar(key, schema, schema.default);
        } else if (schema.hasDefault && typeof schema.default === 'function') {
          pendingDefault.push(key);
          resolved[key] = null;
        } else if (schema.nullable) {
          resolved[key] = null;
        } else {
          throw new Error(`Missing required parameter "${key}" for component "${id}".`);
        }
        if (!pendingDefault.includes(key)) {
          const minStatic = (schema.min !== undefined && typeof schema.min !== 'function')
            ? _cmParseBound(key, schema, schema.min, 'min')
            : null;
          const maxStatic = (schema.max !== undefined && typeof schema.max !== 'function')
            ? _cmParseBound(key, schema, schema.max, 'max')
            : null;
          _cmCheckBounds(key, schema, resolved[key], minStatic, maxStatic);
        }
      }

      // Pass 2: resolve dependent defaults and validate dependent min/max bounds.
      for (const key of pendingDefault) {
        const schema = paramSchemas[key];
        resolved[key] = _cmParseScalar(key, schema, schema.default(resolved));
      }
      for (const key of paramKeys) {
        const schema = paramSchemas[key];
        const minVal = schema.min !== undefined
          ? _cmParseBound(key, schema, typeof schema.min === 'function' ? schema.min(resolved) : schema.min, 'min')
          : null;
        const maxVal = schema.max !== undefined
          ? _cmParseBound(key, schema, typeof schema.max === 'function' ? schema.max(resolved) : schema.max, 'max')
          : null;
        _cmCheckBounds(key, schema, resolved[key], minVal, maxVal, resolved);
      }

      return Object.freeze(resolved);
    },

    describe() {
      const paramsJson = {};
      for (const key of paramKeys) {
        paramsJson[key] = _cmSerializeParamSchema(paramSchemas[key]);
      }
      return {
        id,
        kind: 'component',
        version,
        title,
        description,
        domain,
        role,
        tags: tags.slice(),
        params: paramsJson,
        ...(portsSchema ? { ports: _cmClonePlain(portsSchema) } : {}),
        dof: _cmClonePlain(dofSpec),
        sourcing: sourcing ? _cmClonePlain(sourcing) : null,
      };
    },

    build(forge, rawParams = {}, buildOpts = {}) {
      const opts = _cmIsPlainObj(buildOpts) ? buildOpts : {};
      const params = def.resolveParams(rawParams);
      const presetId = _cmOptStr(opts.presetId);
      const effSourcing = opts.sourcing !== undefined ? normalizeSourcing(opts.sourcing) : sourcing;
      const out = spec.build(forge, params, {
        componentId: id,
        presetId,
        sourcing: effSourcing,
      });
      if (!_cmIsPlainObj(out)) {
        throw new Error(`Component "${id}" build() must return an object.`);
      }
      const instId = _cmOptStr(out.id) || presetId || id;
      const instTitle = _cmOptStr(opts.title) || _cmOptStr(out.title) || title;
      const instRole = out.role ? String(out.role).trim().toLowerCase() : role;
      if (!_cmRoles.has(instRole)) {
        throw new Error(`Component "${id}" returned invalid role "${String(out.role)}".`);
      }
      const parts = Array.isArray(out.parts) ? out.parts.slice() : [];
      const keepouts = Array.isArray(out.keepouts)
        ? out.keepouts.map((k) => (k && k.role !== 'keepout' && typeof k.withMeta === 'function'
          ? k.withMeta({ role: 'keepout' })
          : k))
        : [];
      const ports = _cmNormalizePorts(out.ports);
      const bom = Array.isArray(out.bom) ? out.bom.map((b) => _cmClonePlain(b)) : [];
      const sku = effSourcing ? effSourcing.sku : null;
      if ((instRole === 'cots' || effSourcing) && !bom.some((b) => _cmBomMatches(b, id, presetId, instTitle, sku))) {
        bom.push({
          id: presetId || id,
          presetId,
          title: instTitle,
          qty: 1,
          role: instRole,
          sourcing: effSourcing ? _cmClonePlain(effSourcing) : null,
          ...(effSourcing && effSourcing.notes ? { note: effSourcing.notes } : {}),
        });
      }

      return _cmMakeInstance({
        id: instId,
        componentId: id,
        presetId,
        title: instTitle,
        role: instRole,
        params,
        parts,
        keepouts,
        ports,
        dof: _cmIsPlainObj(out.dof) ? _cmClonePlain(out.dof) : _cmClonePlain(dofSpec),
        fea: out.fea !== undefined ? out.fea : null,
        joints: Array.isArray(out.joints) ? out.joints.map((j) => _cmClonePlain(j)) : [],
        bom,
        sourcing: effSourcing,
        cutList: Array.isArray(out.cutList) ? out.cutList.map((c) => _cmClonePlain(c)) : [],
        polyNest: Array.isArray(out.polyNest) ? out.polyNest.map((n) => _cmClonePlain(n)) : [],
        metrics: _cmIsPlainObj(out.metrics) ? _cmClonePlain(out.metrics) : {},
        warnings: Array.isArray(out.warnings) ? out.warnings.map((w) => String(w)) : [],
        hints: Array.isArray(out.hints) ? out.hints.map((h) => String(h)) : [],
        fixedParts: Array.isArray(out.fixedParts) ? out.fixedParts.map((n) => String(n)) : [],
        movingParts: Array.isArray(out.movingParts) ? out.movingParts.map((n) => String(n)) : [],
        internalPairs: Array.isArray(out.internalPairs) ? out.internalPairs.map((pair) => [String(pair[0]), String(pair[1])]) : [],
        worldMatrix: _cmIdentityMat4,
      });
    },
  };
  return Object.freeze(def);
}

function _cmResolveComponentForPreset(componentRef, registry) {
  if (_cmIsPlainObj(componentRef) && typeof componentRef.build === 'function' && typeof componentRef.resolveParams === 'function') {
    return componentRef;
  }
  const reg = registry && typeof registry.get === 'function' ? registry : defaultComponentRegistry;
  if (typeof componentRef === 'string') {
    const found = reg.get(componentRef);
    if (found && found.kind === 'component') return found;
    if (found) {
      throw new Error(`Preset target "${componentRef}" is not a component definition.`);
    }
    const keys = typeof reg.ids === 'function' ? reg.ids() : [];
    throw new Error(`Component "${componentRef}" not found in registry. Registered: ${keys.length ? keys.join(', ') : '(none)'}.`);
  }
  throw new Error('Preset requires a component definition or registered component id.');
}

/**
 * Defines a named preset binding fixed parameter defaults and sourcing metadata
 * onto a parametric component definition or registered component ID.
 */
export function definePreset(presetSpec) {
  if (!_cmIsPlainObj(presetSpec)) {
    throw new Error('definePreset expects a specification object.');
  }
  const id = _cmCheckId(presetSpec.id, 'preset id');
  const compRef = presetSpec.component;
  const compId = typeof compRef === 'string'
    ? _cmCheckId(compRef, 'preset component')
    : (_cmIsPlainObj(compRef) && typeof compRef.build === 'function' ? _cmCheckId(compRef.id, 'preset component.id') : null);
  if (!compId) {
    throw new Error(`Preset "${id}" requires a component definition or valid component id string.`);
  }
  const baseParams = presetSpec.params === undefined ? {} : presetSpec.params;
  if (!_cmIsPlainObj(baseParams)) {
    throw new Error(`Preset "${id}" params must be a plain object.`);
  }
  const frozenBaseParams = Object.freeze(_cmClonePlain(baseParams));
  const title = _cmOptStr(presetSpec.title) || id;
  const sourcing = normalizeSourcing(presetSpec.sourcing);
  const tags = Array.isArray(presetSpec.tags) ? Object.freeze(presetSpec.tags.map((t) => String(t))) : Object.freeze([]);
  const notes = _cmOptStr(presetSpec.notes) || (sourcing ? sourcing.notes : null);

  const preset = {
    kind: 'preset',
    id,
    component: compId,
    title,
    params: frozenBaseParams,
    sourcing,
    tags,
    notes,

    resolveParams(overrides = {}, registry) {
      if (overrides !== undefined && overrides !== null && !_cmIsPlainObj(overrides)) {
        throw new Error(`Preset "${id}" resolveParams expects a plain object.`);
      }
      const compDef = _cmResolveComponentForPreset(compRef, registry);
      return compDef.resolveParams({ ...frozenBaseParams, ...(overrides || {}) });
    },

    describe(registry) {
      let compManifest = null;
      try {
        compManifest = _cmResolveComponentForPreset(compRef, registry).describe();
      } catch {
        compManifest = null;
      }
      return {
        id,
        kind: 'preset',
        component: compId,
        title,
        role: compManifest ? compManifest.role : (sourcing ? sourcing.kind : 'cots'),
        params: _cmClonePlain(frozenBaseParams),
        sourcing: sourcing ? _cmClonePlain(sourcing) : null,
        tags: tags.slice(),
        notes,
        ...(compManifest ? { componentSchema: compManifest } : {}),
      };
    },

    build(forge, overrides = {}, registryOrOpts = {}) {
      if (overrides !== undefined && overrides !== null && !_cmIsPlainObj(overrides)) {
        throw new Error(`Preset "${id}" build() overrides must be a plain object.`);
      }
      const isReg = registryOrOpts && typeof registryOrOpts.get === 'function' && typeof registryOrOpts.resolve === 'function';
      const opts = isReg ? { registry: registryOrOpts } : (_cmIsPlainObj(registryOrOpts) ? registryOrOpts : {});
      const compDef = _cmResolveComponentForPreset(compRef, opts.registry);
      const effSourcing = opts.sourcing !== undefined ? normalizeSourcing(opts.sourcing) : (sourcing || compDef.sourcing);
      return compDef.build(
        forge,
        { ...frozenBaseParams, ...(overrides || {}) },
        {
          presetId: id,
          title: _cmOptStr(opts.title) || title,
          sourcing: effSourcing,
        },
      );
    },
  };
  return Object.freeze(preset);
}

/**
 * Creates a registry mapping component and preset IDs to their definitions.
 */
export function createComponentRegistry() {
  const entries = new Map();
  const registry = {
    registerComponent(def) {
      if (!_cmIsPlainObj(def) || typeof def.build !== 'function' || typeof def.resolveParams !== 'function' || typeof def.describe !== 'function') {
        throw new Error('registerComponent expects a ComponentDef created by defineComponent().');
      }
      _cmCheckId(def.id, 'component id');
      entries.set(def.id, def);
      return def;
    },

    registerPreset(preset) {
      if (!_cmIsPlainObj(preset) || typeof preset.build !== 'function' || typeof preset.resolveParams !== 'function' || typeof preset.describe !== 'function' || !preset.component) {
        throw new Error('registerPreset expects a PresetDef created by definePreset().');
      }
      _cmCheckId(preset.id, 'preset id');
      entries.set(preset.id, preset);
      return preset;
    },

    get(id) {
      return typeof id === 'string' ? entries.get(id) : undefined;
    },

    has(id) {
      return typeof id === 'string' && entries.has(id);
    },

    ids() {
      return Array.from(entries.keys());
    },

    list() {
      return Array.from(entries.values()).map((entry) => entry.describe(registry));
    },

    resolve(ref) {
      if (_cmIsPlainObj(ref)) {
        if (typeof ref.getPort === 'function' && typeof ref.toAssembly === 'function' && Array.isArray(ref.parts)) {
          return ref;
        }
        if (typeof ref.build === 'function' && typeof ref.resolveParams === 'function') {
          return ref;
        }
      }
      if (typeof ref === 'string') {
        if (entries.has(ref)) return entries.get(ref);
        const avail = Array.from(entries.keys());
        throw new Error(
          `Unknown component or preset "${ref}". Registered IDs: ${avail.length ? avail.join(', ') : '(none)'}.`,
        );
      }
      throw new Error(`Cannot resolve component reference: ${String(ref)}.`);
    },
  };
  return registry;
}

export const defaultComponentRegistry = createComponentRegistry();

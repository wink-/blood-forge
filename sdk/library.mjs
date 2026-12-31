// Node-only local filesystem component & preset library for blood-forge.
// NOT for browser / Worker / Cloud Run bundles (uses node:fs, node:os, node:path, node:crypto).
//
// Layered layout (precedence: project > global > builtin):
//   - Components: <dir>/<id>.bf.mjs (+ <dir>/<id>.meta.json sidecar)
//   - Presets:    <dir>/catalog/<id>.part.json (+ <dir>/catalog/<id>.meta.json sidecar)
//                 Also discovers <dir>/*.part.json at layer root.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  defineComponent,
  definePreset,
  normalizeSourcing,
  defaultComponentRegistry,
} from './component.mjs';
import { Frame3D, Workplane, Port, pathFillet3D } from './frame3d.mjs';
import { parseLengthMm, units } from './units.mjs';
import { Catalog } from './stiff.mjs';
import { verifyComponent, formatVerifyFailures } from './component_verify.mjs';

const _libBuiltinDir = path.dirname(fileURLToPath(new URL('./components/index.mjs', import.meta.url)));
const _libBuiltinFileMap = Object.freeze({
  'gas-strut': path.join(_libBuiltinDir, 'gas_strut.mjs'),
  'hydraulic-cylinder': path.join(_libBuiltinDir, 'hydraulic_cylinder.mjs'),
  'clevis-bracket': path.join(_libBuiltinDir, 'clevis_bracket.mjs'),
  'caster-wheel': path.join(_libBuiltinDir, 'caster_wheel.mjs'),
  'nema-stepper': path.join(_libBuiltinDir, 'nema_stepper.mjs'),
  'mahiong-100n-10in-gas-strut': path.join(_libBuiltinDir, 'presets', 'mahiong_100n_10in_gas_strut.part.json'),
});

const _libIdRe = /^[a-z0-9][a-z0-9_-]*$/;
const _libScopeRank = Object.freeze({
  memory: 4,
  file: 4,
  project: 3,
  global: 2,
  builtin: 1,
});
const _libImportFromRe = /^[ \t]*import\s+(?:type\s+)?(?:[\w$*]+\s*(?:,\s*)?)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+)?\s+from\s+['"][^'"]+['"]\s*;?[ \t]*$/gm;
const _libImportBareRe = /^[ \t]*import\s+['"][^'"]+['"]\s*;?[ \t]*$/gm;
const _libCliFooterRe = /^[ \t]*if\s*\(\s*import\.meta\.url\b/gm;
const _libExportDefaultRe = /^[ \t]*export[ \t]+default[ \t]+/m;
const _libExportDeclRe = /^[ \t]*export[ \t]+(?=(?:async[ \t]+)?(?:const|let|var|function|class)\b)/gm;
const _libExportListRe = /^[ \t]*export[ \t]+\{[^}]*\}(?:\s+from\s+['"][^'"]+['"])?\s*;?[ \t]*$/gm;

function _libIsPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);
}

function _libSha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function _libSafeReadJson(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return _libIsPlainObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function _libIsFile(candidate) {
  try {
    return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function _libIsDir(candidate) {
  try {
    return fs.existsSync(candidate) && fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function _libIsInsideDir(filePath, dirPath) {
  const absFile = path.resolve(filePath);
  const absDir = path.resolve(dirPath);
  const rel = path.relative(absDir, absFile);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function _libStripBalancedIfBlock(src, startIdx) {
  // Advance past the `if (...)` condition respecting strings, template literals, and comments.
  let i = src.indexOf('(', startIdx);
  if (i === -1) return src;
  const len = src.length;
  let parenDepth = 0;
  while (i < len) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < len) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        i += 1;
        break;
      }
    }
    i += 1;
  }

  while (i < len && /\s/.test(src[i])) i += 1;
  if (i >= len) return src.slice(0, startIdx);

  if (src[i] !== '{') {
    const semi = src.indexOf(';', i);
    const nl = src.indexOf('\n', i);
    const endIdx = semi !== -1 ? semi + 1 : (nl !== -1 ? nl : len);
    return src.slice(0, startIdx) + src.slice(endIdx);
  }

  let braceDepth = 0;
  while (i < len) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < len) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth === 0) {
        i += 1;
        break;
      }
    }
    i += 1;
  }

  return src.slice(0, startIdx) + src.slice(i);
}

function _libStripCliFooters(src) {
  let out = src;
  for (let guard = 0; guard < 8; guard++) {
    _libCliFooterRe.lastIndex = 0;
    const match = _libCliFooterRe.exec(out);
    if (!match) break;
    const next = _libStripBalancedIfBlock(out, match.index);
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Safely loads a `.bf.mjs` parametric component source string by stripping ESM imports
 * and CLI footers, rewriting exports, and evaluating with real blood-forge SDK primitives.
 */
export function loadComponentSource(source, fileLabel = '<inline>') {
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error(`Component source "${fileLabel}" must be a non-empty string.`);
  }

  let body = source
    .replace(_libImportFromRe, '')
    .replace(_libImportBareRe, '');

  body = _libStripCliFooters(body);
  body = body
    .replace(_libExportDefaultRe, 'const __bf_component_export = ')
    .replace(_libExportDeclRe, '')
    .replace(_libExportListRe, '');

  const wrapped = `'use strict';\n${body}\nreturn typeof __bf_component_export !== 'undefined' ? __bf_component_export : (typeof component !== 'undefined' ? component : null);\n`;

  let def;
  try {
    const loader = new Function(
      'defineComponent',
      'definePreset',
      'normalizeSourcing',
      'Frame3D',
      'Workplane',
      'Port',
      'pathFillet3D',
      'parseLengthMm',
      'units',
      'Catalog',
      wrapped,
    );
    def = loader(
      defineComponent,
      definePreset,
      normalizeSourcing,
      Frame3D,
      Workplane,
      Port,
      pathFillet3D,
      parseLengthMm,
      units,
      Catalog,
    );
  } catch (err) {
    throw new Error(`Failed to evaluate component "${fileLabel}": ${err && err.message ? err.message : String(err)}`);
  }

  if (!def || typeof def !== 'object') {
    throw new Error(
      `Component "${fileLabel}" did not export a ComponentDef (expected "export default defineComponent(...)" or "export const component = defineComponent(...)").`,
    );
  }
  if (def.kind !== 'component') {
    throw new Error(`Component "${fileLabel}" exported kind "${String(def.kind)}", expected "component".`);
  }
  if (typeof def.id !== 'string' || !_libIdRe.test(def.id)) {
    throw new Error(`Component "${fileLabel}" has invalid id "${String(def.id)}".`);
  }
  if (typeof def.build !== 'function') {
    throw new Error(`Component "${fileLabel}" ("${def.id}") is missing build() function.`);
  }
  if (typeof def.resolveParams !== 'function') {
    throw new Error(`Component "${fileLabel}" ("${def.id}") is missing resolveParams() function.`);
  }
  if (typeof def.describe !== 'function') {
    throw new Error(`Component "${fileLabel}" ("${def.id}") is missing describe() function.`);
  }
  return def;
}

function _libSummarizeParams(manifest) {
  const out = {};
  const raw = manifest && _libIsPlainObj(manifest.params) ? manifest.params : {};
  for (const key of Object.keys(raw)) {
    const val = raw[key];
    if (_libIsPlainObj(val) && typeof val.type === 'string') {
      const item = { type: val.type };
      if (Object.prototype.hasOwnProperty.call(val, 'default')) item.default = val.default;
      if (Object.prototype.hasOwnProperty.call(val, 'min')) item.min = val.min;
      if (Object.prototype.hasOwnProperty.call(val, 'max')) item.max = val.max;
      if (Array.isArray(val.options)) item.options = val.options.slice();
      out[key] = item;
    } else {
      out[key] = val;
    }
  }
  return out;
}

function _libSummarizeSourcing(sourcing) {
  if (!_libIsPlainObj(sourcing)) return null;
  const out = {};
  for (const key of ['kind', 'vendor', 'brand', 'sku', 'asin', 'priceUsd', 'pricePer', 'packQty', 'loadRatingN', 'loadRatingLb']) {
    if (sourcing[key] !== undefined && sourcing[key] !== null) {
      out[key] = sourcing[key];
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function _libSummarizePorts(ports) {
  if (!_libIsPlainObj(ports)) return null;
  const out = {};
  for (const name of Object.keys(ports)) {
    const p = ports[name];
    if (!p || typeof p !== 'object') continue;
    const summary = { kind: p.kind || 'generic' };
    if (p.dia !== undefined && p.dia !== null) summary.dia = p.dia;
    if (p.thread !== undefined && p.thread !== null) summary.thread = p.thread;
    out[name] = summary;
  }
  return out;
}

function _libExtractLivePorts(forge, def, registry, rawParams = {}) {
  if (!forge) return { ports: null, portsSummary: null, metrics: null, params: null, buildError: null };
  const safeParams = _libIsPlainObj(rawParams) ? rawParams : {};
  try {
    const inst = def.build(forge, safeParams, { registry });
    const ports = {};
    const rawPorts = inst && _libIsPlainObj(inst.ports) ? inst.ports : {};
    for (const name of Object.keys(rawPorts)) {
      const p = rawPorts[name];
      ports[name] = typeof p.toJSON === 'function' ? p.toJSON() : p;
    }
    return {
      ports,
      portsSummary: _libSummarizePorts(rawPorts),
      metrics: inst && _libIsPlainObj(inst.metrics) ? inst.metrics : {},
      params: inst && _libIsPlainObj(inst.params) ? inst.params : {},
      buildError: null,
    };
  } catch (err) {
    return {
      ports: null,
      portsSummary: null,
      metrics: null,
      params: null,
      buildError: err && err.message ? err.message : String(err),
    };
  }
}

function _libBuildMeta({ id, manifest, sha256, verification, draft, portsSummary, verifiedAt }) {
  const isPreset = manifest.kind === 'preset';
  const compSchema = isPreset && _libIsPlainObj(manifest.componentSchema) ? manifest.componentSchema : null;
  const description = isPreset
    ? (manifest.notes || (compSchema && compSchema.description) || '')
    : (manifest.description || '');
  const domain = isPreset
    ? ((compSchema && compSchema.domain) || 'generic')
    : (manifest.domain || 'generic');

  return {
    id,
    kind: manifest.kind,
    ...(manifest.version ? { version: manifest.version } : {}),
    ...(isPreset && manifest.component ? { component: manifest.component } : {}),
    title: manifest.title || id,
    description,
    domain,
    role: manifest.role || (isPreset ? 'cots' : 'part'),
    tags: Array.isArray(manifest.tags) ? manifest.tags.slice() : [],
    paramsSummary: _libSummarizeParams(manifest),
    portsSummary: portsSummary || null,
    sourcingSummary: _libSummarizeSourcing(manifest.sourcing),
    verified: Boolean(verification?.verified),
    generatedCases: verification?.generatedCases ?? 0,
    omittedCases: verification?.omittedCases ?? 0,
    complete: verification?.complete ?? false,
    draft: Boolean(draft),
    sha256,
    testedCorners: verification && Array.isArray(verification.testedCorners) ? verification.testedCorners : [],
    casesRun: verification ? Number(verification.casesRun) || 0 : 0,
    passedCases: verification ? Number(verification.passedCases) || 0 : 0,
    failedCases: verification ? Number(verification.failedCases) || 0 : 0,
    ...(verification?.failures?.length ? {
      failureExamples: verification.failures.slice(0, 5).map(({ caseName, kind, params, overrides }) => ({ caseName, kind, params, overrides })),
    } : {}),
    skippedCases: verification ? Number(verification.skippedCases) || 0 : 0,
    elapsedMs: verification ? Number(verification.elapsedMs) || 0 : 0,
    verifiedAt: verifiedAt || new Date().toISOString(),
    summary: verification && typeof verification.summary === 'string' ? verification.summary : '',
  };
}

function _libWriteJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
}

function _libIsMetaFresh(meta, expectedId, expectedKind, sha256) {
  if (!_libIsPlainObj(meta)) return false;
  if (meta.sha256 !== sha256) return false;
  if (meta.id && meta.id !== expectedId) return false;
  if (meta.kind && meta.kind !== expectedKind) return false;
  return true;
}

function _libLevenshtein(a, b) {
  const s = String(a || '').toLowerCase();
  const t = String(b || '').toLowerCase();
  const dp = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (s[i - 1] === t[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[t.length];
}

function _libRecordFromManifest({ id, scope, file, metaFile, manifest, meta, sha256, verified, draft, tampered = false, tamperedReason = null, portsSummary }) {
  const isPreset = manifest.kind === 'preset';
  const compSchema = isPreset && _libIsPlainObj(manifest.componentSchema) ? manifest.componentSchema : null;
  const description = isPreset
    ? (manifest.notes || (compSchema && compSchema.description) || '')
    : (manifest.description || '');
  const domain = isPreset
    ? ((compSchema && compSchema.domain) || 'generic')
    : (manifest.domain || 'generic');
  const sourcingSummary = _libSummarizeSourcing(manifest.sourcing);
  const schemaPorts = manifest.ports || (compSchema && compSchema.ports) || null;
  const resolvedPortsSummary = (portsSummary && Object.keys(portsSummary).length > 0)
    ? portsSummary
    : (_libIsPlainObj(schemaPorts) && Object.keys(schemaPorts).length > 0 ? JSON.parse(JSON.stringify(schemaPorts)) : null);

  return {
    id,
    kind: manifest.kind,
    title: manifest.title || id,
    scope,
    role: manifest.role || (isPreset ? 'cots' : 'part'),
    domain,
    tags: Array.isArray(manifest.tags) ? manifest.tags.slice() : [],
    verified: Boolean(verified),
    draft: Boolean(draft),
    ...(tampered ? { tampered: true, tamperedReason } : {}),
    file: file || null,
    metaFile: metaFile || null,
    sha256: sha256 || null,
    ...(isPreset && manifest.component ? { component: manifest.component } : {}),
    paramsSummary: _libSummarizeParams(manifest),
    portsSummary: resolvedPortsSummary,
    sourcingSummary,
    _description: description,
    _meta: meta || null,
  };
}

function _libRecordFromMeta({ id, kind, scope, file, metaFile, meta, sha256 }) {
  return {
    id,
    kind,
    title: typeof meta.title === 'string' && meta.title ? meta.title : id,
    scope,
    role: typeof meta.role === 'string' && meta.role ? meta.role : (kind === 'preset' ? 'cots' : 'part'),
    domain: typeof meta.domain === 'string' && meta.domain ? meta.domain : 'generic',
    tags: Array.isArray(meta.tags) ? meta.tags.map((t) => String(t)) : [],
    verified: Boolean(meta.verified),
    draft: Boolean(meta.draft),
    file,
    metaFile,
    sha256,
    ...(kind === 'preset' && meta.component ? { component: meta.component } : {}),
    paramsSummary: _libIsPlainObj(meta.paramsSummary) ? meta.paramsSummary : {},
    portsSummary: _libIsPlainObj(meta.portsSummary) ? meta.portsSummary : null,
    sourcingSummary: _libIsPlainObj(meta.sourcingSummary) ? meta.sourcingSummary : null,
    _description: typeof meta.description === 'string' ? meta.description : '',
    _meta: meta,
  };
}

function _libToCompactRecord(rec) {
  const out = {
    id: rec.id,
    kind: rec.kind,
    title: rec.title,
    scope: rec.scope,
    role: rec.role,
    domain: rec.domain,
    tags: rec.tags.slice(),
    verified: rec.verified,
    draft: rec.draft,
    ...(rec.tampered ? { tampered: true, tamperedReason: rec.tamperedReason || null } : {}),
    file: rec.file,
  };
  if (rec.component) out.component = rec.component;
  out.paramsSummary = rec.paramsSummary;
  out.portsSummary = rec.portsSummary;
  out.sourcingSummary = rec.sourcingSummary;
  return out;
}

function _libPortTokens(portsSummary) {
  if (!_libIsPlainObj(portsSummary)) return '';
  const parts = [];
  for (const name of Object.keys(portsSummary)) {
    parts.push(name);
    const p = portsSummary[name];
    if (p && typeof p === 'object') {
      if (p.kind) parts.push(String(p.kind));
      if (p.thread) parts.push(String(p.thread));
    }
  }
  return parts.join(' ').toLowerCase();
}

function _libScoreRecord(rec, tokens, fullQuery) {
  const id = String(rec.id || '').toLowerCase();
  const title = String(rec.title || '').toLowerCase();
  const desc = String(rec._description || '').toLowerCase();
  const domain = String(rec.domain || '').toLowerCase();
  const component = String(rec.component || '').toLowerCase();
  const tags = (Array.isArray(rec.tags) ? rec.tags : []).map((t) => String(t).toLowerCase());
  const ports = _libPortTokens(rec.portsSummary);
  const src = rec.sourcingSummary || {};
  const vendor = String(src.vendor || '').toLowerCase();
  const brand = String(src.brand || '').toLowerCase();
  const sku = String(src.sku || '').toLowerCase();
  const asin = String(src.asin || '').toLowerCase();

  let score = 0;
  if (id === fullQuery) score += 100;
  if (sku && sku === fullQuery) score += 90;
  if (asin && asin === fullQuery) score += 90;

  for (const tok of tokens) {
    let matched = false;
    if (sku && sku === tok) { score += 80; matched = true; }
    else if (sku && sku.includes(tok)) { score += 45; matched = true; }
    if (asin && asin === tok) { score += 80; matched = true; }
    else if (asin && asin.includes(tok)) { score += 45; matched = true; }
    if (id.includes(tok)) { score += id.startsWith(tok) ? 45 : 30; matched = true; }
    if (title.includes(tok)) { score += 20; matched = true; }
    if (component && component.includes(tok)) { score += 18; matched = true; }
    if (tags.some((t) => t.includes(tok))) { score += 15; matched = true; }
    if (domain.includes(tok)) { score += 12; matched = true; }
    if (brand.includes(tok)) { score += 12; matched = true; }
    if (vendor.includes(tok)) { score += 12; matched = true; }
    if (ports && ports.includes(tok)) { score += 10; matched = true; }
    if (desc.includes(tok)) { score += 6; matched = true; }
    if (!matched) return -1;
  }
  return score;
}

function _libLoadFileEntry(file, expectedKind, scope, baseRegistry) {
  const source = fs.readFileSync(file, 'utf8');
  const sha256 = _libSha256(source);
  const dir = path.dirname(file);
  const baseName = expectedKind === 'preset'
    ? path.basename(file, '.part.json')
    : path.basename(file, '.bf.mjs');
  const metaFile = path.join(dir, `${baseName}.meta.json`);
  const meta = _libSafeReadJson(metaFile);

  let def;
  if (expectedKind === 'preset') {
    let obj;
    try {
      obj = JSON.parse(source);
    } catch (err) {
      throw new Error(`Invalid JSON in preset "${file}": ${err && err.message ? err.message : String(err)}`);
    }
    def = definePreset(obj);
  } else {
    def = loadComponentSource(source, file);
  }

  return {
    def,
    scope,
    file,
    metaFile,
    meta,
    source,
    sha256,
    manifest: def.describe(baseRegistry),
  };
}

function _libListDirFiles(dir, suffix) {
  if (!_libIsDir(dir)) return [];
  try {
    return fs.readdirSync(dir)
      .filter((name) => name.endsWith(suffix))
      .sort()
      .map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function _libLooksLikePath(str) {
  if (typeof str !== 'string') return false;
  return str.endsWith('.bf.mjs')
    || str.endsWith('.part.json')
    || str.includes('/')
    || str.includes('\\');
}

function _libResolveFileCandidate(idOrPath, baseCwd) {
  if (!_libLooksLikePath(idOrPath)) return null;
  const candidate = path.isAbsolute(idOrPath) ? idOrPath : path.resolve(baseCwd, idOrPath);
  return _libIsFile(candidate) ? candidate : null;
}

/**
 * Creates a layered local filesystem component & preset library backed by
 * `projectDir` -> `globalDir` -> `registry` precedence.
 */
export function createComponentLibrary({ projectDir, globalDir, cwd, registry } = {}) {
  const baseCwd = path.resolve(cwd || process.cwd());
  const resolvedProjectDir = path.resolve(projectDir || path.join(baseCwd, 'components'));
  const resolvedGlobalDir = path.resolve(globalDir || path.join(os.homedir(), '.blood-forge', 'components'));
  const baseRegistry = registry || defaultComponentRegistry;
  const memoryOverrides = new Map();

  let lib = null;

  function _resolveLookupRegistry() {
    return lib.asRegistry();
  }

  function _scanLayerFiles(dir, scope, records, warnings, lookupReg) {
    if (!_libIsDir(dir)) return;

    // 1. Components at <dir>/<id>.bf.mjs
    for (const file of _libListDirFiles(dir, '.bf.mjs')) {
      const baseName = path.basename(file, '.bf.mjs');
      const metaFile = path.join(dir, `${baseName}.meta.json`);
      try {
        const source = fs.readFileSync(file, 'utf8');
        const sha256 = _libSha256(source);
        const meta = _libSafeReadJson(metaFile);
        if (_libIsMetaFresh(meta, baseName, 'component', sha256)) {
          const rec = _libRecordFromMeta({
            id: meta.id || baseName,
            kind: 'component',
            scope,
            file,
            metaFile,
            meta,
            sha256,
          });
          records.set(rec.id, rec);
        } else {
          const def = loadComponentSource(source, file);
          const manifest = def.describe(lookupReg);
          const tampered = Boolean(meta && meta.sha256 && meta.sha256 !== sha256);
          const tamperedReason = tampered
            ? `File SHA-256 changed since verification (${meta.sha256.slice(0, 12)} -> ${sha256.slice(0, 12)}). Run \`blood-forge lib verify ${def.id}\`.`
            : null;
          const rec = _libRecordFromManifest({
            id: def.id,
            scope,
            file,
            metaFile,
            manifest,
            meta: null,
            sha256,
            verified: false,
            draft: false,
            tampered,
            tamperedReason,
            portsSummary: _libIsPlainObj(meta?.portsSummary) ? meta.portsSummary : null,
          });
          records.set(rec.id, rec);
        }
      } catch (err) {
        warnings.push(`Failed to scan component "${file}": ${err && err.message ? err.message : String(err)}`);
      }
    }

    // 2. Presets at <dir>/*.part.json (root drop-in) and <dir>/catalog/*.part.json (canonical, takes precedence within layer)
    const presetFiles = [
      ..._libListDirFiles(dir, '.part.json'),
      ..._libListDirFiles(path.join(dir, 'catalog'), '.part.json'),
    ];
    for (const file of presetFiles) {
      const fileDir = path.dirname(file);
      const baseName = path.basename(file, '.part.json');
      const metaFile = path.join(fileDir, `${baseName}.meta.json`);
      try {
        const source = fs.readFileSync(file, 'utf8');
        const sha256 = _libSha256(source);
        const meta = _libSafeReadJson(metaFile);
        if (_libIsMetaFresh(meta, baseName, 'preset', sha256)) {
          const rec = _libRecordFromMeta({
            id: meta.id || baseName,
            kind: 'preset',
            scope,
            file,
            metaFile,
            meta,
            sha256,
          });
          records.set(rec.id, rec);
        } else {
          const parsed = JSON.parse(source);
          const def = definePreset(parsed);
          const manifest = def.describe(lookupReg);
          const tampered = Boolean(meta && meta.sha256 && meta.sha256 !== sha256);
          const tamperedReason = tampered
            ? `File SHA-256 changed since verification (${meta.sha256.slice(0, 12)} -> ${sha256.slice(0, 12)}). Run \`blood-forge lib verify ${def.id}\`.`
            : null;
          const rec = _libRecordFromManifest({
            id: def.id,
            scope,
            file,
            metaFile,
            manifest,
            meta: null,
            sha256,
            verified: false,
            draft: false,
            tampered,
            tamperedReason,
            portsSummary: _libIsPlainObj(meta?.portsSummary) ? meta.portsSummary : null,
          });
          records.set(rec.id, rec);
        }
      } catch (err) {
        warnings.push(`Failed to scan preset "${file}": ${err && err.message ? err.message : String(err)}`);
      }
    }
  }

  function _scanInternal() {
    const records = new Map();
    const warnings = [];
    // Seed lookup with baseRegistry plus any memoryOverrides and scanned component entries
    // so presets without sidecars can inspect base component metadata (domain/role/description).
    const parsedDefCache = new Map();
    const metaLookup = {
      get(id) {
        if (memoryOverrides.has(id)) return memoryOverrides.get(id);
        if (parsedDefCache.has(id)) return parsedDefCache.get(id);
        const rec = records.get(id);
        if (rec && rec.kind === 'component' && rec.file) {
          try {
            const loaded = _libLoadFileEntry(rec.file, 'component', rec.scope, metaLookup);
            parsedDefCache.set(id, loaded.def);
            return loaded.def;
          } catch {
            return undefined;
          }
        }
        return typeof baseRegistry.get === 'function' ? baseRegistry.get(id) : undefined;
      },
      ids() {
        const set = new Set(typeof baseRegistry.ids === 'function' ? baseRegistry.ids() : []);
        for (const k of records.keys()) set.add(k);
        for (const k of memoryOverrides.keys()) set.add(k);
        return Array.from(set);
      },
    };

    // Layer order: builtin -> global -> project -> memoryOverrides (later layers override earlier).
    if (typeof baseRegistry.ids === 'function' && typeof baseRegistry.get === 'function') {
      for (const id of baseRegistry.ids()) {
        const entry = baseRegistry.get(id);
        if (!entry || typeof entry.describe !== 'function') continue;
        const manifest = entry.describe(metaLookup);
        const rec = _libRecordFromManifest({
          id: entry.id,
          scope: 'builtin',
          file: null,
          metaFile: null,
          manifest,
          meta: null,
          sha256: null,
          verified: true,
          draft: false,
          portsSummary: null,
        });
        records.set(rec.id, rec);
      }
    }

    _scanLayerFiles(resolvedGlobalDir, 'global', records, warnings, metaLookup);
    _scanLayerFiles(resolvedProjectDir, 'project', records, warnings, metaLookup);

    for (const [id, def] of memoryOverrides.entries()) {
      const manifest = def.describe(metaLookup);
      const rec = _libRecordFromManifest({
        id,
        scope: 'memory',
        file: null,
        metaFile: null,
        manifest,
        meta: null,
        sha256: null,
        verified: false,
        draft: false,
        portsSummary: null,
      });
      records.set(id, rec);
    }

    return { records, warnings };
  }

  function _filterRecords(records, { scope = 'all', kind = 'all', verifiedOnly = false } = {}) {
    const out = [];
    for (const rec of records.values()) {
      if (scope !== 'all' && rec.scope !== scope) continue;
      if (kind !== 'all' && rec.kind !== kind) continue;
      if (verifiedOnly && !rec.verified) continue;
      out.push(rec);
    }
    out.sort((a, b) => a.id.localeCompare(b.id));
    return out;
  }

  function _isLibraryFile(filePath) {
    if (!filePath) return false;
    return _libIsInsideDir(filePath, resolvedProjectDir) || _libIsInsideDir(filePath, resolvedGlobalDir);
  }

  function _resolveTargetScope(scope) {
    if (scope === 'project') return resolvedProjectDir;
    if (scope === 'global') return resolvedGlobalDir;
    throw new Error(`Invalid scope "${String(scope)}". Expected "project" or "global".`);
  }

  function _validateComponentDef(def) {
    if (!_libIsPlainObj(def) || typeof def.build !== 'function' || typeof def.resolveParams !== 'function' || typeof def.describe !== 'function') {
      throw new Error('registerComponent expects a ComponentDef created by defineComponent().');
    }
    if (typeof def.id !== 'string' || !_libIdRe.test(def.id)) {
      throw new Error(`Invalid component id "${String(def.id)}".`);
    }
  }

  function _validatePresetDef(preset) {
    if (!_libIsPlainObj(preset) || typeof preset.build !== 'function' || typeof preset.resolveParams !== 'function' || typeof preset.describe !== 'function' || !preset.component) {
      throw new Error('registerPreset expects a PresetDef created by definePreset().');
    }
    if (typeof preset.id !== 'string' || !_libIdRe.test(preset.id)) {
      throw new Error(`Invalid preset id "${String(preset.id)}".`);
    }
  }

  function _resolveInternal(idOrPath) {
    if (typeof idOrPath !== 'string' || !idOrPath.trim()) {
      throw new Error(`Expected component/preset ID or file path, got ${String(idOrPath)}.`);
    }

    const fileCandidate = _libResolveFileCandidate(idOrPath, baseCwd);
    if (fileCandidate) {
      const expectedKind = fileCandidate.endsWith('.part.json') ? 'preset' : 'component';
      const loaded = _libLoadFileEntry(fileCandidate, expectedKind, 'file', _resolveLookupRegistry());
      return {
        def: loaded.def,
        scope: 'file',
        file: loaded.file,
        metaFile: loaded.metaFile,
        meta: loaded.meta,
        source: loaded.source,
        sha256: loaded.sha256,
      };
    }

    if (memoryOverrides.has(idOrPath)) {
      return {
        def: memoryOverrides.get(idOrPath),
        scope: 'memory',
        file: null,
        metaFile: null,
        meta: null,
        source: null,
        sha256: null,
      };
    }

    const { records } = _scanInternal();
    const rec = records.get(idOrPath);
    if (!rec) {
      const avail = Array.from(records.keys()).sort();
      let sug = null;
      let bestD = 99;
      for (const cand of avail) {
        const d = _libLevenshtein(idOrPath, cand);
        if (d <= 3 && d < bestD) { bestD = d; sug = cand; }
      }
      throw new Error(
        `Unknown component or preset "${idOrPath}"${sug ? ` (did you mean "${sug}"?)` : ''}. Available IDs: ${avail.length ? avail.join(', ') : '(none)'}.`,
      );
    }

    if (rec.scope === 'builtin') {
      const def = baseRegistry.get(idOrPath);
      const builtinFile = _libBuiltinFileMap[idOrPath] || null;
      let builtinSource = null;
      let builtinSha256 = null;
      let resolvedFile = null;
      if (builtinFile && _libIsFile(builtinFile)) {
        try {
          builtinSource = fs.readFileSync(builtinFile, 'utf8');
          builtinSha256 = _libSha256(builtinSource);
          resolvedFile = builtinFile;
        } catch {
          builtinSource = null;
          builtinSha256 = null;
          resolvedFile = null;
        }
      }
      return {
        def,
        scope: 'builtin',
        file: resolvedFile,
        metaFile: null,
        meta: null,
        source: builtinSource,
        sha256: builtinSha256,
      };
    }

    const loaded = _libLoadFileEntry(rec.file, rec.kind, rec.scope, _resolveLookupRegistry());
    const freshMeta = loaded.sha256 && _libIsMetaFresh(loaded.meta, loaded.def.id, loaded.def.kind, loaded.sha256)
      ? loaded.meta
      : null;
    const tampered = Boolean(loaded.meta && loaded.meta.sha256 && loaded.meta.sha256 !== loaded.sha256);
    const verified = Boolean(freshMeta && freshMeta.verified);
    try {
      Object.defineProperty(loaded.def, '_libStatus', {
        value: {
          id: loaded.def.id,
          scope: rec.scope,
          verified,
          tampered,
          tamperedReason: tampered
            ? `File SHA-256 changed since verification (${loaded.meta.sha256.slice(0, 12)} -> ${loaded.sha256.slice(0, 12)}).`
            : null,
        },
        enumerable: false,
        configurable: true,
        writable: true,
      });
    } catch {
      // Frozen definitions cannot carry status annotation.
    }
    return {
      def: loaded.def,
      scope: rec.scope,
      file: loaded.file,
      metaFile: loaded.metaFile,
      meta: loaded.meta,
      source: loaded.source,
      sha256: loaded.sha256,
    };
  }

  let registryWrapper = null;

  function _asRegistry(pins) {
    if (!pins && registryWrapper) return registryWrapper;
    // One optional map per build lineage. Keep executable definitions private.
    const selected = new Map();
    function read(ref) {
      let entry = pins?.get(ref);
      if (!entry) {
        const { def, scope, sha256 } = _resolveInternal(ref);
        entry = { def, scope, sha256 };
        pins?.set(ref, entry);
      }
      selected.set(ref, entry);
      return entry.def;
    }
    const registry = {
      sourcesFor(ref) {
        const root = selected.get(ref);
        if (!root) return [];
        const entries = [root];
        if (root.def.kind === 'preset') {
          const base = selected.get(root.def.component);
          if (base) entries.push(base);
        }
        return entries.map(({ def, scope, sha256 }) => ({ id: def.id, kind: def.kind, scope, sha256 }));
      },

      registerComponent(def) {
        _validateComponentDef(def);
        memoryOverrides.set(def.id, def);
        return def;
      },

      registerPreset(preset) {
        _validatePresetDef(preset);
        memoryOverrides.set(preset.id, preset);
        return preset;
      },

      get(id) {
        if (typeof id !== 'string') return undefined;
        return registry.has(id) ? read(id) : undefined;
      },

      has(id) {
        if (typeof id !== 'string') return false;
        if (pins?.has(id) || memoryOverrides.has(id)) return true;
        return _scanInternal().records.has(id);
      },

      ids() {
        return Array.from(_scanInternal().records.keys()).sort();
      },

      list() {
        const { records } = _scanInternal();
        const ids = Array.from(records.keys()).sort();
        return ids.map((id) => {
          const rec = records.get(id);
          const def = rec.scope === 'builtin'
            ? baseRegistry.get(id)
            : (rec.scope === 'memory'
              ? memoryOverrides.get(id)
              : _libLoadFileEntry(rec.file, rec.kind, rec.scope, registry).def);
          return def.describe(registry);
        });
      },

      resolve(ref) {
        if (_libIsPlainObj(ref)) {
          if (typeof ref.getPort === 'function' && typeof ref.toAssembly === 'function' && Array.isArray(ref.parts)) {
            return ref;
          }
          if (typeof ref.build === 'function' && typeof ref.resolveParams === 'function') {
            return ref;
          }
        }
        if (typeof ref === 'string') {
          return read(ref);
        }
        throw new Error(`Cannot resolve component reference: ${String(ref)}.`);
      },
    };
    if (!pins) registryWrapper = registry;
    return registry;
  }

  lib = {
    paths: Object.freeze({
      projectDir: resolvedProjectDir,
      globalDir: resolvedGlobalDir,
    }),

    scan() {
      const { records, warnings } = _scanInternal();
      return {
        items: _filterRecords(records).map(_libToCompactRecord),
        warnings,
        paths: lib.paths,
      };
    },

    list(opts = {}) {
      const { records } = _scanInternal();
      return _filterRecords(records, opts).map(_libToCompactRecord);
    },

    search(query = '', opts = {}) {
      const { records } = _scanInternal();
      const filtered = _filterRecords(records, opts);
      const fullQuery = String(query || '').toLowerCase().trim();
      if (!fullQuery) {
        return filtered.map(_libToCompactRecord);
      }
      const tokens = fullQuery.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const rec of filtered) {
        const score = _libScoreRecord(rec, tokens, fullQuery);
        if (score >= 0) scored.push({ rec, score });
      }
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const rankDiff = (_libScopeRank[b.rec.scope] || 0) - (_libScopeRank[a.rec.scope] || 0);
        if (rankDiff !== 0) return rankDiff;
        return a.rec.id.localeCompare(b.rec.id);
      });
      return scored.map((entry) => _libToCompactRecord(entry.rec));
    },

    resolve(idOrPath) {
      return _resolveInternal(idOrPath);
    },

    inspect(idOrPath, forge = null, rawParams = {}, opts = {}) {
      const entry = _resolveInternal(idOrPath);
      const reg = _asRegistry();
      const manifest = entry.def.describe(reg);
      const freshMeta = entry.sha256 && _libIsMetaFresh(entry.meta, entry.def.id, entry.def.kind, entry.sha256)
        ? entry.meta
        : null;
      const verified = entry.scope === 'builtin' ? true : Boolean(freshMeta && freshMeta.verified);
      const draft = entry.scope === 'builtin' ? false : Boolean(freshMeta && freshMeta.draft);
      const tampered = entry.scope !== 'builtin' && Boolean(entry.meta && entry.meta.sha256 && entry.meta.sha256 !== entry.sha256);
      const tamperedReason = tampered
        ? `File SHA-256 changed since verification (${entry.meta.sha256.slice(0, 12)} -> ${entry.sha256.slice(0, 12)}). Run \`blood-forge lib verify ${entry.def.id}\`.`
        : null;
      const verificationNote = (!verified && !tampered)
        ? (draft
          ? `Saved as draft (unverified). Fix any verification failures and run \`blood-forge lib verify ${entry.def.id}\`.`
          : `No fresh verification sidecar found. Run \`blood-forge lib verify ${entry.def.id}\`.`)
        : null;
      const includeSource = opts?.includeSource !== false;
      const maskBuiltinPath = Boolean(opts?.maskBuiltinPath);
      const safeParams = _libIsPlainObj(rawParams) ? rawParams : {};
      const live = forge ? _libExtractLivePorts(forge, entry.def, reg, safeParams) : { ports: null, metrics: null, params: null, buildError: null };

      return {
        id: entry.def.id,
        kind: entry.def.kind,
        scope: entry.scope,
        file: (maskBuiltinPath && entry.scope === 'builtin') ? `builtin:${entry.def.id}` : entry.file,
        verified,
        draft,
        ...(tampered ? { tampered: true, tamperedReason } : {}),
        ...(verificationNote ? { verificationNote } : {}),
        sha256: entry.sha256,
        manifest,
        meta: freshMeta,
        ...(includeSource ? { source: entry.source } : {}),
        ports: live.ports,
        ...(forge ? { metrics: live.metrics, params: live.params } : {}),
        ...(live.buildError ? { buildError: live.buildError } : {}),
      };
    },

    verify(forge, idOrPathOrSource, opts = {}) {
      const reg = _asRegistry();
      let def = null;
      let resolvedEntry = null;

      if (_libIsPlainObj(idOrPathOrSource)
          && (idOrPathOrSource.kind === 'component' || idOrPathOrSource.kind === 'preset')
          && typeof idOrPathOrSource.build === 'function') {
        def = idOrPathOrSource;
      } else if (typeof idOrPathOrSource === 'string') {
        const fileCandidate = _libResolveFileCandidate(idOrPathOrSource, baseCwd);
        if (!fileCandidate && /\bdefineComponent\s*\(/.test(idOrPathOrSource)) {
          def = loadComponentSource(idOrPathOrSource, '<inline>');
        } else {
          resolvedEntry = _resolveInternal(idOrPathOrSource);
          def = resolvedEntry.def;
        }
      } else {
        throw new Error(`verify() expects a component/preset ID, file path, .bf.mjs source, ComponentDef, or PresetDef.`);
      }

      const ver = verifyComponent(forge, def, { ...opts, registry: reg });

      // A clean quick check cannot supersede a complete pass of the same source.
      if (ver.ok && !ver.complete && resolvedEntry?.meta?.verified && resolvedEntry.meta.sha256 === resolvedEntry.sha256) return ver;

      if (resolvedEntry && resolvedEntry.file && resolvedEntry.metaFile
          && (resolvedEntry.scope === 'project' || resolvedEntry.scope === 'global' || _isLibraryFile(resolvedEntry.file))) {
        const manifest = def.describe(reg);
        const live = ver.ok
          ? _libExtractLivePorts(forge, def, reg)
          : { portsSummary: resolvedEntry.meta && _libIsPlainObj(resolvedEntry.meta.portsSummary) ? resolvedEntry.meta.portsSummary : null };
        const draft = ver.ok ? false : Boolean(resolvedEntry.meta && resolvedEntry.meta.draft);
        const meta = _libBuildMeta({
          id: def.id,
          manifest,
          sha256: resolvedEntry.sha256,
          verification: ver,
          draft,
          portsSummary: live.portsSummary,
          verifiedAt: new Date().toISOString(),
        });
        _libWriteJson(resolvedEntry.metaFile, meta);
      }

      return ver;
    },

    saveComponent(forge, source, { scope = 'project', draft = false, overwrite = true, verifyOpts = {} } = {}) {
      const targetDir = _resolveTargetScope(scope);
      const def = loadComponentSource(source, '<saveComponent>');
      const sha256 = _libSha256(source);
      const reg = _asRegistry();
      const ver = verifyComponent(forge, def, { ...verifyOpts, registry: reg });

      if (!ver.ok && !draft) {
        return {
          ok: false,
          saved: false,
          verified: false,
          draft: false,
          id: def.id,
          scope,
          verification: ver,
          message: formatVerifyFailures(ver),
        };
      }

      const file = path.join(targetDir, `${def.id}.bf.mjs`);
      const metaFile = path.join(targetDir, `${def.id}.meta.json`);
      if (!overwrite && fs.existsSync(file)) {
        return {
          ok: false,
          saved: false,
          verified: ver.verified,
          draft: Boolean(draft),
          id: def.id,
          scope,
          file,
          metaFile,
          verification: ver,
          message: `Component "${def.id}" already exists at ${file} (overwrite=false).`,
        };
      }

      const manifest = def.describe(reg);
      const live = ver.ok ? _libExtractLivePorts(forge, def, reg) : { portsSummary: null };
      const meta = _libBuildMeta({
        id: def.id,
        manifest,
        sha256,
        verification: ver,
        draft: Boolean(draft),
        portsSummary: live.portsSummary,
        verifiedAt: new Date().toISOString(),
      });

      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(file, source, 'utf8');
      _libWriteJson(metaFile, meta);

      return {
        ok: true,
        saved: true,
        verified: ver.verified,
        draft: Boolean(draft),
        id: def.id,
        scope,
        file,
        metaFile,
        sha256,
        verification: ver,
        manifest,
      };
    },

    savePreset(forge, presetInput, { scope = 'project', draft = false, overwrite = true, verifyOpts = {} } = {}) {
      const targetRoot = _resolveTargetScope(scope);
      let presetObj = presetInput;
      if (typeof presetInput === 'string') {
        try {
          presetObj = JSON.parse(presetInput);
        } catch (err) {
          throw new Error(`Invalid preset JSON: ${err && err.message ? err.message : String(err)}`);
        }
      }
      const preset = definePreset(presetObj);
      const reg = _asRegistry();
      const baseComp = reg.get(preset.component);
      if (!baseComp || baseComp.kind !== 'component') {
        const avail = reg.ids();
        throw new Error(
          `Preset "${preset.id}" references unknown component "${preset.component}". Available IDs: ${avail.length ? avail.join(', ') : '(none)'}.`,
        );
      }

      const ver = verifyComponent(forge, preset, { ...verifyOpts, registry: reg });
      if (!ver.ok && !draft) {
        return {
          ok: false,
          saved: false,
          verified: false,
          id: preset.id,
          scope,
          verification: ver,
          message: formatVerifyFailures(ver),
        };
      }

      const catalogDir = path.join(targetRoot, 'catalog');
      const file = path.join(catalogDir, `${preset.id}.part.json`);
      const metaFile = path.join(catalogDir, `${preset.id}.meta.json`);
      if (!overwrite && fs.existsSync(file)) {
        return {
          ok: false,
          saved: false,
          verified: ver.verified,
          draft: Boolean(draft),
          id: preset.id,
          scope,
          file,
          metaFile,
          verification: ver,
          message: `Preset "${preset.id}" already exists at ${file} (overwrite=false).`,
        };
      }

      const serializedObj = (presetInput && typeof presetInput === 'object' && presetInput.kind === 'preset' && typeof presetInput.build === 'function')
        ? {
            id: preset.id,
            component: preset.component,
            title: preset.title,
            params: preset.params,
            ...(preset.sourcing ? { sourcing: preset.sourcing } : {}),
            ...(preset.tags && preset.tags.length > 0 ? { tags: Array.from(preset.tags) } : {}),
            ...(preset.notes ? { notes: preset.notes } : {}),
          }
        : presetObj;
      const serialized = `${JSON.stringify(serializedObj, null, 2)}\n`;
      const sha256 = _libSha256(serialized);
      const manifest = preset.describe(reg);
      const live = ver.ok ? _libExtractLivePorts(forge, preset, reg) : { portsSummary: null };
      const meta = _libBuildMeta({
        id: preset.id,
        manifest,
        sha256,
        verification: ver,
        draft: Boolean(draft),
        portsSummary: live.portsSummary,
        verifiedAt: new Date().toISOString(),
      });

      fs.mkdirSync(catalogDir, { recursive: true });
      fs.writeFileSync(file, serialized, 'utf8');
      _libWriteJson(metaFile, meta);

      return {
        ok: true,
        saved: true,
        verified: ver.verified,
        draft: Boolean(draft),
        id: preset.id,
        scope,
        file,
        metaFile,
        sha256,
        verification: ver,
        manifest,
      };
    },

    build(forge, idOrPath, rawParams = {}, opts = {}) {
      const resolved = _resolveInternal(idOrPath);
      const reg = _asRegistry(new Map([[idOrPath, resolved]]));
      const instance = reg.resolve(idOrPath).build(forge, rawParams, { registry: reg, title: opts.title });
      const asm = instance.toAssembly(forge, opts.title || instance.title);
      const thresholds = { checkInterference: true, ...(opts.thresholds || {}) };
      const interferenceChecked = Boolean(thresholds.checkInterference || thresholds.strictInterference);
      const rawReport = asm.verify(opts.domain || 'generic', thresholds);
      const component = { ...instance.toJSON(), sources: reg.sourcesFor(idOrPath) };
      const report = Object.isExtensible(rawReport)
        ? Object.assign(rawReport, { component, interferenceChecked })
        : { ...rawReport, component, interferenceChecked };
      if (resolved.scope !== 'builtin') {
        const freshMeta = resolved.sha256 && _libIsMetaFresh(resolved.meta, resolved.def.id, resolved.def.kind, resolved.sha256)
          ? resolved.meta
          : null;
        const isVerified = Boolean(freshMeta && freshMeta.verified);
        const isTampered = Boolean(resolved.meta && resolved.meta.sha256 && resolved.meta.sha256 !== resolved.sha256);
        if (!isVerified) {
          if (!Array.isArray(report.warnings)) report.warnings = [];
          report.warnings.push(
            `Component "${resolved.def.id}" is unverified${isTampered ? ' (modified since last verification)' : ''}. Run \`blood-forge lib verify ${resolved.def.id}\` to re-verify.`,
          );
        }
      }
      const manifest = resolved.def.describe(reg);
      return {
        instance,
        report,
        scope: resolved.scope,
        file: resolved.file,
        manifest,
      };
    },

    asRegistry({ pins } = {}) {
      return _asRegistry(pins);
    },
  };

  return lib;
}

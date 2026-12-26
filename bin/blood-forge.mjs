#!/usr/bin/env node
// Agent-friendly CLI for blood-forge.
// Usage:
//   blood-forge catalog
//   blood-forge types
//   blood-forge run <script.mjs> [--params '{"length":120}'] [--out-dir ./out] [--stl] [--3mf] [--svg] [--json]
//   blood-forge run --eval "async function build(forge) { ... }" [--out-dir ./out] [--stl] [--3mf] [--svg]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createForge, Catalog, export3MF, renderBlueprintSVG } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const cmd = args[0] || 'help';

function flagVal(name) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
}

if (cmd === 'catalog') {
  const sections = {};
  for (const [k, v] of Object.entries(Catalog.sections)) {
    if (k !== 'customRect') sections[k] = v;
  }
  console.log(JSON.stringify({
    units: { length: 'mm', force: 'N', stress: 'MPa', mass: 'kg', density: 'kg/mm^3', axes: 'right-handed Y-up (+Y vertical)' },
    materials: Catalog.materials,
    sections,
    customSectionHelper: 'Catalog.sections.customRect(b, h, wallThickness) // t=0 for solid',
  }, null, 2));
  process.exit(0);
}

if (cmd === 'types') {
  console.log(readFileSync(resolve(ROOT, 'sdk/index.d.ts'), 'utf8'));
  process.exit(0);
}

if (cmd === 'run') {
  const evalCode = flagVal('--eval');
  const scriptPath = evalCode ? null : args[1];
  if (!evalCode && (!scriptPath || scriptPath.startsWith('--'))) {
    console.error('Usage: blood-forge run <script.mjs> | --eval "<code>" [--params JSON] [--out-dir DIR] [--stl] [--3mf] [--svg]');
    process.exit(2);
  }
  const paramsRaw = flagVal('--params');
  const params = paramsRaw ? JSON.parse(paramsRaw) : {};
  const outDir = flagVal('--out-dir') || process.cwd();
  const wantStl = args.includes('--stl');
  const want3mf = args.includes('--3mf');
  const wantSvg = args.includes('--svg');

  const forge = await createForge();
  let res;
  if (evalCode) {
    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFn('forge', 'params', `${evalCode}\nreturn typeof build === 'function' ? await build(forge, params) : undefined;`);
    res = await fn(forge, params);
  } else {
    const mod = await import(pathToFileURL(resolve(scriptPath)).href);
    if (typeof mod.build !== 'function') {
      throw new Error(`Script "${scriptPath}" must export async function build(forge, params)`);
    }
    res = await mod.build(forge, params);
  }

  if (!res || typeof res !== 'object') {
    console.error('build() did not return a report object');
    process.exit(1);
  }

  const slug = (res.domain || 'model').replace(/[^a-z0-9_-]/gi, '_');
  const filesWritten = [];
  if (wantStl || want3mf || wantSvg) {
    mkdirSync(resolve(outDir), { recursive: true });
    if (wantStl) {
      const stl = typeof res.toSTL === 'function'
        ? res.toSTL()
        : (res.exportParts?.length ? (res.exportParts.length === 1 ? res.exportParts[0] : forge.Solid.merge(res.exportParts)).toBinarySTL() : null);
      if (stl && stl.byteLength > 0) {
        const p = resolve(outDir, `${slug}.stl`);
        writeFileSync(p, stl);
        filesWritten.push(p);
      }
    }
    if (want3mf) {
      const mf = typeof res.to3MF === 'function'
        ? res.to3MF()
        : (res.exportParts?.length ? export3MF(res.exportParts, res.title || slug) : null);
      if (mf) {
        const p = resolve(outDir, `${slug}.3mf`);
        writeFileSync(p, mf);
        filesWritten.push(p);
      }
    }
    if (wantSvg) {
      const svg = typeof res.toBlueprintSVG === 'function' ? res.toBlueprintSVG() : renderBlueprintSVG(res);
      const p = resolve(outDir, `${slug}.blueprint.svg`);
      writeFileSync(p, svg, 'utf8');
      filesWritten.push(p);
    }
  }

  const summary = typeof res.toJSON === 'function'
    ? res.toJSON()
    : {
        ok: res.ok,
        domain: res.domain,
        title: res.title,
        metrics: res.metrics,
        dfm: res.dfm,
        feaOk: res.fea ? res.fea.ok : null,
        feaDiagnostic: res.fea && !res.fea.ok ? res.fea.diagnostic : null,
        feaSummary: res.fea?.ok ? res.fea.summary : null,
        balance: res.balance || null,
        cutListSummary: res.cutList
          ? { stockLen: res.cutList.stockLen, kerf: res.cutList.kerf, sticksUsed: res.cutList.sticksUsed, wastePct: Number(res.cutList.wastePct.toFixed(2)) }
          : null,
        bom: res.bom || [],
        warnings: res.warnings || [],
        hints: res.hints || [],
      };
  if (filesWritten.length) summary.filesWritten = filesWritten;
  console.log(JSON.stringify(summary, null, 2));
  process.exit(res.ok ? 0 : 1);
}

console.log(`blood-forge CLI (zero-import Blood WASM CAD + 3D FEA)
Commands:
  blood-forge catalog
  blood-forge types
  blood-forge run <script.mjs> [--params JSON] [--out-dir DIR] [--stl] [--3mf] [--svg] [--json]
  blood-forge run --eval "async function build(forge, params) { ... }" [--out-dir DIR] [--stl] [--3mf] [--svg]
`);

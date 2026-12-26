#!/usr/bin/env node
// Agent-friendly CLI for blood-forge.
// Usage:
//   blood-forge catalog
//   blood-forge types
//   blood-forge docs
//   blood-forge skill
//   blood-forge diff <before.json> <after.json>
//   blood-forge run <script.mjs> | --eval "<code>" [--params JSON] [--out-dir DIR] [--out-name SLUG] [--stl] [--3mf] [--svg] [--dxf] [--print-bed] [--json] [--diff prev.json] [--color-by material|fea]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createForge, Catalog, export3MF, exportDXF, renderBlueprintSVG, compileCodemodeScript, diffReports } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const cmd = args[0] || 'help';

function flagVal(name) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
}

function makeHint(err) {
  const msg = String(err?.message || err || '');
  if (msg.includes("Cannot find package 'blood-forge'")) return 'Remove `import { createForge } from \'blood-forge\';` — `blood-forge run` injects `forge` directly into `export async function build(forge, params)`.';
  if (msg.includes('Unknown material')) return 'Run `node bin/blood-forge.mjs catalog` to list valid MaterialId keys.';
  if (msg.includes('Unknown section')) return 'Run `node bin/blood-forge.mjs catalog` to list valid SectionId keys or use Catalog.sections.customRect(b, h, t).';
  if (msg.includes('empty CrossSection')) return 'Check inward CrossSection.offset() delta — it exceeded half the narrowest wall thickness.';
  if (msg.includes('exceeds stockLen')) return 'Split the long member into shorter segments or pass a larger stockLen to optimizeCutList().';
  if (msg.includes('SyntaxError') || err?.name === 'SyntaxError') return 'Ensure your script is valid JS/ESM exporting `async function build(forge, params)`.';
  return 'Run `node bin/blood-forge.mjs docs` or `node bin/blood-forge.mjs types` for exact API conventions.';
}

function serializeReport(res) {
  if (typeof res.toJSON === 'function') return res.toJSON();
  return {
    ok: res.ok,
    domain: res.domain,
    title: res.title,
    metrics: res.metrics,
    partsSummary: res.partsSummary || null,
    detachedParts: res.detachedParts || [],
    interferences: res.interferences || [],
    dfm: res.dfm,
    feaOk: res.fea ? res.fea.ok : null,
    feaDiagnostic: res.fea && !res.fea.ok ? res.fea.diagnostic : null,
    feaSummary: res.fea?.ok ? res.fea.summary : null,
    feaHotspots: res.fea?.ok ? (res.fea.hotspots || []) : [],
    feaWarnings: res.fea?.warnings || [],
    balance: res.balance || null,
    cutListSummary: res.cutList
      ? { stockLen: res.cutList.stockLen, kerf: res.cutList.kerf, sticksUsed: res.cutList.sticksUsed, wastePct: Number(res.cutList.wastePct.toFixed(2)) }
      : null,
    sheetNestSummary: res.sheetNest
      ? { sheetW: res.sheetNest.sheetW, sheetH: res.sheetNest.sheetH, kerf: res.sheetNest.kerf, margin: res.sheetNest.margin, sheetsUsed: res.sheetNest.sheetsUsed, wastePct: Number(res.sheetNest.wastePct.toFixed(2)) }
      : null,
    sheetNestSheets: res.sheetNest?.sheets
      ? res.sheetNest.sheets.map((sh) => ({
          sheet: sh.sheet,
          wastePct: Number(sh.wastePct.toFixed(2)),
          placements: (sh.placements || []).map((p) => ({ label: p.label, x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)), width: p.width, height: p.height, rotated: p.rotated })),
        }))
      : null,
    bom: res.bom || [],
    warnings: res.warnings || [],
    hints: res.hints || [],
  };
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

if (cmd === 'docs') {
  console.log(readFileSync(resolve(ROOT, 'llms.txt'), 'utf8'));
  process.exit(0);
}

if (cmd === 'skill') {
  console.log(readFileSync(resolve(ROOT, 'SKILL.md'), 'utf8'));
  process.exit(0);
}

if (cmd === 'diff') {
  const beforePath = args[1];
  const afterPath = args[2];
  if (!beforePath || !afterPath) {
    console.log(JSON.stringify({ ok: false, error: { name: 'UsageError', message: 'Usage: blood-forge diff <before.json> <after.json>', hint: 'Pass two report JSON files emitted with --json or stdout redirection.' } }, null, 2));
    process.exit(2);
  }
  try {
    const before = JSON.parse(readFileSync(resolve(beforePath), 'utf8'));
    const after = JSON.parse(readFileSync(resolve(afterPath), 'utf8'));
    console.log(JSON.stringify(diffReports(before, after), null, 2));
    process.exit(0);
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: { name: err?.name || 'Error', message: String(err?.message || err), hint: 'Verify both paths exist and contain valid JSON reports.' } }, null, 2));
    process.exit(1);
  }
}

if (cmd === 'run') {
  try {
    const evalCode = flagVal('--eval');
    const scriptPath = evalCode ? null : args[1];
    if (!evalCode && (!scriptPath || scriptPath.startsWith('--'))) {
      console.log(JSON.stringify({
        ok: false,
        error: {
          name: 'UsageError',
          message: 'Usage: blood-forge run <script.mjs> | --eval "<code>" [--params JSON] [--out-dir DIR] [--out-name SLUG] [--stl] [--3mf] [--svg] [--dxf] [--print-bed] [--json] [--diff prev.json] [--color-by material|fea]',
          hint: 'Pass a script path or --eval snippet.',
        },
      }, null, 2));
      process.exit(2);
    }
    const paramsRaw = flagVal('--params');
    const params = paramsRaw ? JSON.parse(paramsRaw) : {};
    const outDir = flagVal('--out-dir') || process.cwd();
    const outNameOverride = flagVal('--out-name');
    const diffPath = flagVal('--diff');
    const colorBy = flagVal('--color-by');
    const wantStl = args.includes('--stl');
    const want3mf = args.includes('--3mf');
    const wantSvg = args.includes('--svg');
    const wantDxf = args.includes('--dxf');
    const wantPrintBed = args.includes('--print-bed');
    const wantJson = args.includes('--json');

    const forge = await createForge();
    let res;
    if (evalCode) {
      const compiled = await compileCodemodeScript(evalCode, forge, params);
      if (typeof compiled.build === 'function') {
        const mergedParams = { ...(compiled.meta?.defaults || {}), ...params };
        res = await compiled.build(forge, mergedParams);
      } else {
        res = compiled.directResult;
      }
    } else {
      const mod = await import(pathToFileURL(resolve(scriptPath)).href);
      if (typeof mod.build !== 'function') {
        throw new Error(`Script "${scriptPath}" must export async function build(forge, params)`);
      }
      const mergedParams = { ...(mod.meta?.defaults || {}), ...params };
      res = await mod.build(forge, mergedParams);
    }

    if (!res || typeof res !== 'object') {
      throw new Error('build() did not return a report object');
    }

    const slug = (outNameOverride || res.domain || 'model').replace(/[^a-z0-9_-]/gi, '_');
    const filesWritten = [];
    const summary = serializeReport(res);

    if (wantStl || want3mf || wantSvg || wantDxf || wantPrintBed || wantJson) {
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
        const svgOpts = (colorBy === 'material' || colorBy === 'fea') ? { colorBy } : {};
        const svg = typeof res.toBlueprintSVG === 'function' ? res.toBlueprintSVG(svgOpts) : renderBlueprintSVG(res, svgOpts);
        const p = resolve(outDir, `${slug}.blueprint.svg`);
        writeFileSync(p, svg, 'utf8');
        filesWritten.push(p);
      }
      if (wantDxf) {
        const dxf = typeof res.toDXF === 'function'
          ? res.toDXF()
          : (res.sheetNest ? exportDXF(res.sheetNest) : '');
        if (dxf && dxf.length > 0) {
          const p = resolve(outDir, `${slug}.dxf`);
          writeFileSync(p, dxf, 'utf8');
          filesWritten.push(p);
        }
      }
      if (wantPrintBed) {
        const bedParts = res.exportParts?.length ? res.exportParts : (res.parts?.map((p) => p.solid || p) || []);
        if (bedParts.length > 0) {
          const bed = forge.packForPrintBed(bedParts, { title: res.title || slug });
          const b3mf = bed.to3MF();
          if (b3mf && b3mf.byteLength > 0) {
            const p = resolve(outDir, `${slug}_bed.3mf`);
            writeFileSync(p, b3mf);
            filesWritten.push(p);
          }
          const bStl = bed.toSTL();
          if (bStl && bStl.byteLength > 0) {
            const p = resolve(outDir, `${slug}_bed.stl`);
            writeFileSync(p, bStl);
            filesWritten.push(p);
          }
          summary.printBed = {
            bedW: bed.bedW,
            bedD: bed.bedD,
            platesUsed: bed.platesUsed,
            fitsSinglePlate: bed.fitsSinglePlate,
            placements: bed.placements,
          };
        }
      }
      if (wantJson) {
        const p = resolve(outDir, `${slug}.report.json`);
        writeFileSync(p, JSON.stringify(summary, null, 2), 'utf8');
        filesWritten.push(p);
      }
    }

    if (diffPath) {
      const prev = JSON.parse(readFileSync(resolve(diffPath), 'utf8'));
      summary.diff = diffReports(prev, summary);
    }
    if (filesWritten.length) summary.filesWritten = filesWritten;
    console.log(JSON.stringify(summary, null, 2));
    process.exit(res.ok ? 0 : 1);
  } catch (err) {
    console.log(JSON.stringify({
      ok: false,
      error: {
        name: err?.name || 'Error',
        message: String(err?.message || err),
        hint: makeHint(err),
      },
    }, null, 2));
    process.exit(1);
  }
}

console.log(`blood-forge CLI (zero-import Blood WASM CAD + 3D FEA)
Commands:
  blood-forge catalog
  blood-forge types
  blood-forge docs
  blood-forge skill
  blood-forge diff <before.json> <after.json>
  blood-forge run <script.mjs> [--params JSON] [--out-dir DIR] [--out-name SLUG] [--stl] [--3mf] [--svg] [--dxf] [--print-bed] [--json] [--diff prev.json] [--color-by material|fea]
  blood-forge run --eval "<code>" [--params JSON] [--out-dir DIR] [--out-name SLUG] [--stl] [--3mf] [--svg] [--dxf] [--print-bed] [--json] [--diff prev.json] [--color-by material|fea]
`);

#!/usr/bin/env node
// Agent-friendly CLI for blood-forge.
// Usage:
//   blood-forge catalog | types | docs | skill | builders
//   blood-forge diff <before.json> <after.json>
//   blood-forge design --spec <file.json|JSON> [--goals <file.json|JSON>] [--optimize JSON] [--out-dir DIR] [--out-name SLUG] [--packet] [--stl] [--3mf] [--slicer all|bambu|prusa|orca|core] [--wall-loops N] [--svg] [--png] [--sheet-nest-svg] [--dxf] [--dxf-units mm|in] [--kerf MM] [--tool-radius MM] [--dogbone none|dogbone|tbone_x|tbone_y] [--print-bed] [--slice] [--layer-svg] [--layer-png] [--codemode] [--json] [--diff prev.json] [--color-by material|fea|overhang|mold_draft|part] [--view all|top|bottom|front|back|left|right|iso|iso_back] [--yaw DEG] [--pitch DEG] [--section-pct PCT] [--section-y MM] [--no-edges] [--detail fast|high] [--layer-pct PCT] [--layer-y MM] [--layer-index IDX] [--nozzle MM] [--layer-height MM] [--infill PCT] [--auto-orient]
//   blood-forge run <script.mjs> | --eval "<code>" [--params JSON] [--goals <file.json|JSON>] [--out-dir DIR] [--out-name SLUG] [--packet] [--stl] [--3mf] [--slicer all|bambu|prusa|orca|core] [--wall-loops N] [--svg] [--png] [--sheet-nest-svg] [--dxf] [--dxf-units mm|in] [--kerf MM] [--tool-radius MM] [--dogbone none|dogbone|tbone_x|tbone_y] [--print-bed] [--slice] [--layer-svg] [--layer-png] [--json] [--diff prev.json] [--color-by ...] [--view ...] [--yaw DEG] [--pitch DEG] [--section-pct PCT] [--section-y MM] [--no-edges] [--detail fast|high] [--layer-pct PCT] [--layer-y MM] [--layer-index IDX] [--nozzle MM] [--layer-height MM] [--infill PCT] [--auto-orient]
//   blood-forge lib <list|search|inspect|verify|save|import|build> [...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BUILDER_SCHEMAS,
  Catalog,
  VERSION,
  appendReportDiagnostic,
  buildReview,
  validateGoals,
  checkDxfClearance,
  compileCodemodeScript,
  createForge,
  diffReports,
  export3MF,
  exportGLB,
  buildSceneManifest,
  exportDXF,
  ForgeError,
  patchSpec,
  renderBlueprintSVG,
  renderCutListSVG,
  renderShopMarkdown,
  serializeForgeError,
  units,
} from '../sdk/index.mjs';
import { withArtifactBatch } from './artifact-batch.mjs';
import { preparePrintExport, writeSliceArtifacts } from './slice-artifacts.mjs';
import { noteSourceChanges } from '../sdk/codemode.mjs';
import { createComponentLibrary } from '../sdk/library.mjs';
import { formatVerifyFailures } from '../sdk/component_verify.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let PKG_VERSION = VERSION;
try {
  PKG_VERSION = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version || PKG_VERSION;
} catch {
  // Fallback to sdk/version.mjs if package.json is unreadable
}
const args = process.argv.slice(2);
const cmd = args[0] || 'help';

const CLI_BOOL_FLAGS = new Set([
  '--packet', '--build-packet-html', '--require-ready', '--stl', '--3mf', '--glb', '--scene-manifest', '--include-proxies', '--svg', '--png', '--show-ports', '--sheet-nest-svg', '--cut-list-svg', '--dxf', '--print-bed',
  '--slice', '--layer-svg', '--layer-png', '--codemode', '--json',
  '--no-edges', '--callouts', '--auto-orient', '--no-auto-orient', '--include-source', '--verified-only', '--global', '--draft', '--help', '-h',
]);
const CLI_VALUE_FLAGS = new Set([
  '--spec', '--patch', '--write-spec', '--goals', '--optimize', '--title', '--out-dir', '--out-name', '--slicer', '--wall-loops',
  '--infill', '--kerf', '--min-gap', '--tool-radius', '--dogbone', '--dxf-units', '--diff', '--color-by', '--theme',
  '--units', '--fraction-denom', '--pose', '--pose-a', '--pose-b',
  '--view', '--yaw', '--pitch', '--section-pct', '--section-y', '--explode', '--detail',
  '--layer-pct', '--layer-y', '--layer-index', '--nozzle', '--layer-height', '--print-speed',
  '--bed-w', '--bed-d', '--eval', '--params', '--project-dir', '--scope', '--kind', '--max-cases',
]);
const CLI_ENUMS = {
  '--color-by': ['material', 'fea', 'overhang', 'mold_draft', 'part'],
  '--theme': ['dark', 'light'],
  '--units': ['mm', 'in_frac', 'both'],
  '--fraction-denom': ['8', '16', '32', '64'],
  '--slicer': ['all', 'bambu', 'prusa', 'orca', 'core'],
  '--dogbone': ['none', 'dogbone', 'tbone_x', 'tbone_y'],
  '--dxf-units': ['mm', 'in'],
  '--detail': ['fast', 'high'],
  '--view': ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'],
  '--scope': ['all', 'project', 'global', 'builtin'],
  '--kind': ['all', 'component', 'preset'],
};
const CLI_ALIASES = {
  '--infill-pct': '--infill',
  '--wall-loop': '--wall-loops',
  '--layer-height-mm': '--layer-height',
  '--nozzle-width': '--nozzle',
  '--out': '--out-dir',
  '--name': '--out-name',
  '--color': '--color-by',
  '--sheet-gap': '--min-gap',
};

function cliLevenshtein(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

function suggestFlag(flag) {
  if (CLI_ALIASES[flag]) return CLI_ALIASES[flag];
  let best = null;
  let bestD = 99;
  for (const cand of [...CLI_BOOL_FLAGS, ...CLI_VALUE_FLAGS]) {
    if (cand === '-h') continue;
    const d = cliLevenshtein(flag, cand);
    if (d < bestD) { bestD = d; best = cand; }
  }
  return bestD <= 4 ? best : null;
}

function printUsage(subcmd = 'help') {
  const optimizeHelp = [
    '  Iterate:  --patch <file.json|JSON>  Apply partial patch (add*/update*/remove* for Cutouts, Parts, Components, Nodes, Members, Joints, Loads; routes assembly FEA ops to fea.*; also supports deep-merge overrides)',
    '            --write-spec <file.json>  Save patched/normalized spec JSON (skipped only when --optimize fails)',
    '            --goals <file.json|JSON>  Evaluate measurable acceptance goals and attach review (readyToShip, status, goalChecks, recommendedViews)',
    '  Optimize: --optimize <file.json|JSON>',
    '            Keys: goals|constraints, objective (mass|filament|waste|sheets|sticks|deflection|safetyFactor|volume),',
    '                  direction (min|max), search ({param:[...]|{min,max,step}}), lock (["param",...]), title, maxEvaluations',
    '            Goals: ok, minSafetyFactor, minBucklingSF, minJointSF, maxDeflectionMm, tongueWeightRange ([lo,hi]),',
    '                   maxSheets, maxSticks, maxWeightKg, maxMassG (solid est.), maxFilamentG (sliced),',
    '                   zeroInterference, zeroUndercuts, zeroShallowDraft, minDraftDeg, fitsSinglePrintPlate,',
    '                   zeroWarnings, zeroThinWalls, maxPrintTimeMin, maxCutWastePct, maxSheetWastePct, maxPlates, dxfClearance',
  ].join('\n');
  const commonFlags = [
    '  With --print-bed or a packed 3D print packet, slices and layers use the packed layout. Multi-plate exports add <slug>_bed_pN files.',
    '            --require-ready  Skip writes when the export review fails. Omit for diagnostic packets.',
    '  Output:  --title STR  --out-dir DIR  --out-name SLUG  --packet  --stl  --3mf  --glb  --scene-manifest  --include-proxies  --svg  --png  --show-ports  --sheet-nest-svg  --cut-list-svg  --theme dark|light (applies to blueprints, PNGs, cut-list & sheet-nest SVGs)  --units mm|in_frac|both  --fraction-denom 8|16|32|64  --dxf  --print-bed  --codemode  --json (write <slug>.report.json to --out-dir; stdout is always JSON)  --diff prev.json',
    '  Render:  --color-by material|fea|overhang|mold_draft|part  --view all|top|bottom|front|back|left|right|iso|iso_back  --pose NAME  --pose-a NAME  --pose-b NAME',
    '           --yaw DEG  --pitch DEG  --section-pct PCT  --section-y MM  --explode PCT  --callouts  --no-edges  --detail fast|high  --project-dir DIR',
    '  3MF/DXF: --slicer all|bambu|prusa|orca|core  --dxf-units mm|in (default mm; "in" writes $INSUNITS = 1)  --kerf MM (offsets CUT outward by kerf/2 per side)  --min-gap MM  --tool-radius MM  --dogbone none|dogbone|tbone_x|tbone_y',
    '  Slice:   --slice  --layer-svg  --layer-png  --wall-loops N  --infill PCT  --layer-pct PCT  --layer-y MM',
    '           --layer-index IDX  --nozzle MM  --layer-height MM  --print-speed MM_S  --bed-w MM  --bed-d MM  --auto-orient (auto-rotate 3d_print parts flat to bed before slicing; off by default for --slice)',
    '  Help:    --help | -h  --version | -v [--json]',
    '  Exit codes: 0 = ok:true (and review.readyToShip if --goals), 1 = build/goal checks failed or runtime error, 2 = usage / unknown flag error',
  ].join('\n');
  const libHelp = [
    'blood-forge lib <subcommand> [args] [flags]',
    '  list                                    [--scope all|project|global|builtin] [--kind all|component|preset] [--verified-only] [--project-dir DIR]',
    '  search <query>                          [--scope all|project|global|builtin] [--kind all|component|preset] [--verified-only] [--project-dir DIR]',
    '  inspect <id|file>                       [--include-source] [--project-dir DIR]',
    '  verify <id|file>                        [--project-dir DIR]',
    '  verify, save and import accept --max-cases N (default 30).',
    '  save <file.bf.mjs>                      [--global] [--draft] [--project-dir DIR]',
    '  import <file.part.json>                 [--global] [--draft] [--project-dir DIR]',
    '  build <id|file> [--params JSON] [--<paramName> <val> ...] [--goals <file.json|JSON>] [--out-dir DIR] [--out-name SLUG] [--packet] [--stl] [--3mf] [--glb] [--scene-manifest] [--svg] [--png] [--show-ports] [--dxf] [--units ...] [--fraction-denom ...] [--color-by ...] [--view ...] [--json] [--project-dir DIR]',
    '',
    '  Exit codes: 0 = ok/saved, 1 = verify fail / rejected save / runtime error, 2 = usage error',
  ].join('\n');
  if (subcmd === 'design') {
    console.log(`blood-forge design --spec <file.json|JSON> [--patch <file.json|JSON>] [--write-spec <file.json>] [--goals <file.json|JSON>] [--optimize <file.json|JSON>] [flags]\n\n${optimizeHelp}\n${commonFlags}`);
  } else if (subcmd === 'run') {
    console.log(`blood-forge run <script.mjs> | --eval "<code>" [--params JSON] [--goals <file.json|JSON>] [flags]\n\n${commonFlags}`);
  } else if (subcmd === 'lib') {
    console.log(libHelp);
  } else if (subcmd === 'diff') {
    console.log('blood-forge diff <before.json> <after.json>\n  Exit codes: 0 = success, 1 = read/parse error, 2 = usage error');
  } else if (subcmd === 'builders') {
    console.log('blood-forge builders [enclosure|workbench|trailer|planter|fountain|frame|assembly]\n  Print declarative builder JSON schemas (pass kind for compact single schema).');
  } else if (subcmd === 'catalog') {
    console.log('blood-forge catalog\n  Print materials, structural sections, weld grades, bolt grades, fasteners, and units/axes conventions.');
  } else if (subcmd === 'mcp') {
    console.log('blood-forge mcp\n  Start the zero-dependency stdio JSON-RPC 2.0 MCP server (same as blood-forge-mcp).\n  Example: npx -y blood-forge mcp');
  } else {
    console.log(`blood-forge CLI v${PKG_VERSION} (zero-import Blood WASM CAD + 3D CSG/Chamfer/Fillet/Shell + 2.5D Slicer + Quickhull + 2D Fab/Nest + 3D FEA + Render/DEFLATE/Slicer-3MF)
Commands:
  blood-forge mcp                                              Start stdio JSON-RPC 2.0 MCP server
  blood-forge catalog | builders [kind] (pass kind for compact single schema) | types | docs | skill
  blood-forge diff <before.json> <after.json>
  blood-forge lib <list|search|inspect|verify|save|import|build> [flags]
  blood-forge design --spec <file.json|JSON> [--goals <file.json|JSON>] [--optimize <file.json|JSON>] [flags]
  blood-forge run <script.mjs> | --eval "<code>" [--params JSON] [--goals <file.json|JSON>] [flags]

${optimizeHelp}
${commonFlags}`);
  }
}

function usageFail(message, hint = 'Run `blood-forge --help` for valid flags.') {
  console.log(JSON.stringify({ ok: false, error: { name: 'UsageError', message, hint } }, null, 2));
  process.exit(2);
}

function validateCliFlags(subcmd, argv) {
  const isLibBuild = subcmd === 'lib' && argv[1] === 'build';
  let start = 1;
  if (subcmd === 'run' && argv[1] && !argv[1].startsWith('-')) start = 2;
  else if (subcmd === 'lib') start = (argv[2] && !argv[2].startsWith('-')) ? 3 : 2;
  for (let i = start; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok.startsWith('-')) continue;
    if (CLI_BOOL_FLAGS.has(tok)) continue;
    if (CLI_VALUE_FLAGS.has(tok)) {
      if (i + 1 >= argv.length) {
        usageFail(`Flag "${tok}" requires a value.`, `Pass a value after ${tok}, or run \`npx -y blood-forge ${subcmd} --help\`.`);
      }
      const val = argv[i + 1];
      if (CLI_ENUMS[tok] && !CLI_ENUMS[tok].includes(val)) {
        usageFail(`Invalid value "${val}" for "${tok}". Valid: ${CLI_ENUMS[tok].join(', ')}.`);
      }
      i++;
      continue;
    }
    if (isLibBuild && tok.startsWith('--') && tok.length > 2) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--') && next !== '-h') {
        i++;
      }
      continue;
    }
    const sug = suggestFlag(tok);
    usageFail(
      `Unknown flag "${tok}"${sug ? `. Did you mean "${sug}"?` : '.'}`,
      sug ? `Replace "${tok}" with "${sug}". Run \`npx -y blood-forge ${subcmd} --help\` to list all flags.` : `Run \`npx -y blood-forge ${subcmd} --help\` to list all flags.`,
    );
  }
}

if (cmd === '--version' || cmd === '-v') {
  if (args.includes('--json')) {
    const forge = await createForge();
    console.log(JSON.stringify({ version: PKG_VERSION, versions: forge.versions }, null, 2));
  } else {
    console.log(PKG_VERSION);
  }
  process.exit(0);
}
if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
  printUsage('help');
  process.exit(0);
}
if (args.slice(1).includes('--help') || args.slice(1).includes('-h')) {
  if (['design', 'run', 'diff', 'builders', 'catalog', 'mcp', 'lib'].includes(cmd)) {
    printUsage(cmd);
    process.exit(0);
  }
}
if (cmd === 'lib' && args[1] === 'help') {
  printUsage('lib');
  process.exit(0);
}
if (cmd === 'mcp') {
  await import('./blood-forge-mcp.mjs');
}
if (cmd === 'design' || cmd === 'run' || cmd === 'lib') {
  validateCliFlags(cmd, args);
}

function flagVal(name) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
}

function makeHint(err, cmdName = '') {
  const msg = String(err?.message || err || '');
  if (err?.name === 'FileNotFound') return 'Verify the JSON file path exists, or pass inline JSON starting with `{`.';
  if (msg.includes("Cannot find package 'blood-forge'")) return 'Remove `import { createForge } from \'blood-forge\';` — `blood-forge run` injects `forge` directly into `export async function build(forge, params)`.';
  if (msg.includes('Unknown material')) return 'Run `npx -y blood-forge catalog` to list valid MaterialId keys.';
  if (msg.includes('Unknown section')) return 'Run `npx -y blood-forge catalog` to list valid SectionId keys or use Catalog.sections.customRect(b, h, t).';
  if (msg.includes('Unknown builder kind')) return 'Run `npx -y blood-forge builders` to list valid declarative builder schemas.';
  if (msg.includes('Unknown component or preset')) return 'Run `npx -y blood-forge lib list` or `lib search <query>` to list available component and preset IDs.';
  if (msg.includes('did not export a ComponentDef') || msg.includes('Invalid component id')) return 'Export a valid `defineComponent({ id, ... })` default export from your `.bf.mjs` file.';
  if (msg.includes('Unknown optimize') || msg.includes('Invalid optimize')) return 'Run `npx -y blood-forge design --help` to list valid optimize options and goal keys.';
  if (msg.includes('empty CrossSection')) return 'Check inward CrossSection.offset() delta — it exceeded half the narrowest wall thickness.';
  if (msg.includes('exceeds stockLen')) return 'Split the long member into shorter segments or pass a larger stockLen to optimizeCutList().';
  if (msg.includes('SyntaxError') || err?.name === 'SyntaxError') {
    return cmdName === 'run'
      ? 'Ensure your script is valid JS/ESM exporting `async function build(forge, params)`.'
      : 'Check JSON syntax in --spec, --patch, --goals, or --optimize (on Windows PowerShell 5.1, pass a file path like --spec spec.json).';
  }
  if (err?.name === 'RuntimeError' || msg.includes('unreachable') || msg.includes('RuntimeError')) return 'A Blood WASM kernel trapped on degenerate or extreme geometry. Check modifier parameters (chamfer/fillet/shell distance), valid watertight CrossSection/Solid inputs, and report a repro if valid geometry trapped.';
  return 'Run `npx -y blood-forge docs`, `builders`, or `types` for exact API conventions.';
}

function readJsonFileSafe(filePath) {
  const buf = readFileSync(filePath);
  let text;
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    text = buf.subarray(2).toString('utf16le');
  } else if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const swapped = Buffer.from(buf.subarray(2));
    for (let i = 0; i + 1 < swapped.length; i += 2) {
      const t = swapped[i];
      swapped[i] = swapped[i + 1];
      swapped[i + 1] = t;
    }
    text = swapped.toString('utf16le');
  } else {
    text = buf.toString('utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  }
  text = text
    .replace(/Ã—/g, '×')
    .replace(/Â°/g, '°')
    .replace(/Â·/g, '·')
    .replace(/â€”/g, '—')
    .replace(/â€“/g, '–')
    .replace(/â‰¥/g, '≥')
    .replace(/â‰¤/g, '≤');
  return JSON.parse(text);
}

function parseJsonArg(raw, label = 'argument') {
  const s = String(raw ?? '').trim();
  const abs = resolve(s);
  if (existsSync(abs)) return readJsonFileSafe(abs);
  if (!s.startsWith('{') && !s.startsWith('[')) {
    const err = new Error(`JSON file not found for ${label}: "${raw}" (check the path, or pass inline JSON starting with '{').`);
    err.name = 'FileNotFound';
    throw err;
  }
  try {
    return JSON.parse(s);
  } catch (err) {
    if (s.startsWith('{') && /^\{\s*[A-Za-z_][A-Za-z0-9_]*\s*:/.test(s)) {
      throw new ForgeError(
        'INPUT_INVALID_PARAM',
        `Invalid inline JSON for ${label}: ${err?.message || String(err)}`,
        {
          target: label,
          fix: 'Unquoted JSON keys detected (common in Windows PowerShell 5.1 / cmd.exe where quotes are stripped). Save the JSON to a file and pass `--spec file.json` / `--goals goals.json`, or use PowerShell 7 / Git Bash.',
        },
      );
    }
    throw err;
  }
}

function formatCliError(err, cmdName = '') {
  const s = serializeForgeError(err, { fallbackHint: makeHint(err, cmdName) });
  return {
    ...s,
    error: {
      name: err?.name || 'Error',
      code: s.code,
      message: s.error,
      hint: s.fix || makeHint(err, cmdName),
    },
  };
}

function syncWarnings(res, summary) {
  if (Array.isArray(res?.diagnostics) && res.diagnostics.length > 0) {
    summary.diagnostics = res.diagnostics.map((d) => ({ ...d }));
  }
  if (Array.isArray(res?.hints) && res.hints.length > 0) {
    summary.hints = Array.isArray(summary.hints) ? summary.hints : [];
    for (const h of res.hints) {
      if (!summary.hints.includes(h)) summary.hints.push(h);
    }
  }
  if (!Array.isArray(res?.warnings) || res.warnings.length === 0) return;
  summary.warnings = Array.isArray(summary.warnings) ? summary.warnings : [];
  for (const w of res.warnings) {
    if (!summary.warnings.includes(w)) summary.warnings.push(w);
  }
}

function stripSliceFns(s) {
  if (!s || typeof s !== 'object') return null;
  const { sliceLayer: _sl, toLayerSVG: _svg, toLayerPNG: _png, ...rest } = s;
  return rest;
}

function applyDxfClearancePrecheck(res, summary, dxfOpts) {
  if (!res?.sheetNest || !(Number(dxfOpts?.toolRadius) > 0)) return;
  const clr = checkDxfClearance(res.sheetNest, dxfOpts);
  res.dxfExportMeta = {
    kerf: dxfOpts.kerf ?? 0,
    toolRadius: dxfOpts.toolRadius ?? 0,
    dogbone: dxfOpts.dogbone || 'none',
    clearGapMm: clr.clearGapMm,
    minRecommendedGapMm: clr.minRecommendedGapMm,
    ok: clr.ok,
  };
  if (!clr.ok && clr.warning) {
    appendReportDiagnostic(res, 'DFM_DXF_CLEARANCE', {
      actual: clr.clearGapMm ?? undefined,
      expected: clr.toolDiameterMm ? `>= ${clr.toolDiameterMm} mm` : 'clear',
      message: clr.warning,
      fix: 'Increase sheetGap/kerf or reduce toolDiameterMm so nested parts have >= toolDiameter clearance.',
    });
    syncWarnings(res, summary);
  }
}

function serializeReport(res) {
  if (typeof res.toJSON === 'function') {
    const out = res.toJSON();
    if (res.review) out.review = res.review;
    return out;
  }
  return {
    ok: res.ok,
    domain: res.domain,
    title: res.title,
    ...(res.envelopeMm ? { envelopeMm: res.envelopeMm } : {}),
    metrics: res.metrics,
    partsSummary: res.partsSummary || null,
    detachedParts: res.detachedParts || [],
    interferences: res.interferences || [],
    dfm: res.dfm,
    feaOk: res.fea ? res.fea.ok : null,
    feaDiagnostic: res.fea && !res.fea.ok ? res.fea.diagnostic : null,
    feaSummary: res.fea?.ok ? res.fea.summary : null,
    feaHotspots: res.fea?.ok ? (res.fea.hotspots || []) : [],
    feaBuckling: res.feaBuckling ? { summary: res.feaBuckling.summary, hotspots: res.feaBuckling.hotspots } : (res.fea?.buckling ? { summary: res.fea.buckling.summary, hotspots: res.fea.buckling.hotspots } : null),
    feaJoints: res.feaJoints || res.fea?.joints || null,
    feaEnvelopes: res.feaEnvelopes ? { summary: res.feaEnvelopes.summary, governingStressCombo: res.feaEnvelopes.governingStressCombo, governingDispCombo: res.feaEnvelopes.governingDispCombo, governingBucklingCombo: res.feaEnvelopes.governingBucklingCombo, combos: res.feaEnvelopes.combos } : (res.fea?.envelopes ? { summary: res.fea.envelopes.summary, governingStressCombo: res.fea.envelopes.governingStressCombo, governingDispCombo: res.fea.envelopes.governingDispCombo, governingBucklingCombo: res.fea.envelopes.governingBucklingCombo, combos: res.fea.envelopes.combos } : null),
    feaWarnings: res.fea?.warnings || [],
    feaConfig: res.feaConfig || null,
    balance: res.balance || null,
    cutListSummary: res.cutList
      ? { stockLen: res.cutList.stockLen, kerf: res.cutList.kerf, sticksUsed: res.cutList.sticksUsed, wastePct: Number(res.cutList.wastePct.toFixed(2)) }
      : null,
    sheetNestSummary: res.sheetNest
      ? { sheetW: res.sheetNest.sheetW, sheetH: res.sheetNest.sheetH, kerf: res.sheetNest.kerf, margin: res.sheetNest.margin, sheetsUsed: res.sheetNest.sheetsUsed, wastePct: Number(res.sheetNest.wastePct.toFixed(2)), ...(res.sheetNest.packingMode ? { packingMode: res.sheetNest.packingMode } : {}) }
      : null,
    sheetNestSheets: res.sheetNest?.sheets
      ? res.sheetNest.sheets.map((sh) => ({
          sheet: sh.sheet,
          wastePct: Number(sh.wastePct.toFixed(2)),
          placements: (sh.placements || []).map((p) => ({ label: p.label, x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)), width: p.width, height: p.height, rotated: p.rotated, ...(p.rotDeg ? { rotDeg: p.rotDeg } : {}) })),
        }))
      : null,
    bom: res.bom || [],
    ...(res.poseSummary ? { poseSummary: res.poseSummary } : {}),
    diagnostics: res.diagnostics || [],
    warnings: res.warnings || [],
    hints: res.hints || [],
    ...(res.review ? { review: res.review } : {}),
  };
}

function parseLenFlag(name, { positive = false } = {}) {
  const raw = flagVal(name);
  if (raw === null) return null;
  const val = units.parseLengthMm(raw, NaN);
  if (!Number.isFinite(val)) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid length for ${name}: "${raw}". Pass a finite number (mm) or unit string like "0.2 mm" or "1/8 in".`, { target: name });
  }
  if (positive && !(val > 0)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `${name} must be > 0 (got ${val} mm from "${raw}").`, { target: name });
  }
  return val;
}

function parseNumFlag(name, { positive = false, min = -Infinity, max = Infinity, round = false } = {}) {
  const raw = flagVal(name);
  if (raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Invalid numeric value for ${name}: "${raw}".`, { target: name });
  }
  let val = Number(trimmed);
  if (!Number.isFinite(val)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Non-finite numeric value for ${name}: "${raw}".`, { target: name });
  }
  if (round) val = Math.round(val);
  if (positive && !(val > 0)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `${name} must be > 0 (got ${val}).`, { target: name });
  }
  if (val < min || val > max) {
    throw new ForgeError('INPUT_INVALID_PARAM', `${name} must be between ${min} and ${max} (got ${val}).`, { target: name });
  }
  return val;
}

function validatePoseFlags(res) {
  const avail = (res && res.poses && typeof res.poses === 'object') ? Object.keys(res.poses) : [];
  for (const fn of ['--pose', '--pose-a', '--pose-b']) {
    const pv = flagVal(fn);
    if (pv === null || pv === '' || pv === 'base' || pv === 'default') continue;
    if (!avail.includes(pv)) {
      throw new ForgeError(
        'INPUT_UNKNOWN_POSE',
        `Unknown pose "${pv}" passed to ${fn}. Available poses: ${avail.length ? avail.join(', ') : '(none)'}.`,
        { target: fn, validOptions: ['base', ...avail] },
      );
    }
  }
}

function parseUnitOpts() {
  const opts = {};
  const u = flagVal('--units');
  if (u && ['mm', 'in_frac', 'both'].includes(u)) opts.units = u;
  const fd = parseNumFlag('--fraction-denom', { positive: true, round: true });
  if (fd !== null) opts.fractionDenom = fd;
  return opts;
}

function parseRenderOpts() {
  const opts = parseUnitOpts();
  const colorBy = flagVal('--color-by');
  if (colorBy && ['material', 'fea', 'overhang', 'mold_draft', 'part'].includes(colorBy)) opts.colorBy = colorBy;
  const view = flagVal('--view');
  if (view) opts.view = view;
  const pose = flagVal('--pose');
  if (pose) opts.pose = pose;
  const yaw = parseNumFlag('--yaw');
  if (yaw !== null) opts.yawDeg = yaw;
  const pitch = parseNumFlag('--pitch');
  if (pitch !== null) opts.pitchDeg = pitch;
  const secPct = parseNumFlag('--section-pct');
  if (secPct !== null) opts.sectionPct = secPct;
  const secY = parseLenFlag('--section-y');
  if (secY !== null) opts.sectionY = secY;
  if (args.includes('--no-edges')) opts.edges = false;
  const exPct = parseNumFlag('--explode');
  if (exPct !== null) opts.explodePct = exPct;
  if (args.includes('--callouts')) opts.callouts = true;
  if (args.includes('--show-ports')) opts.showPorts = true;
  const detail = flagVal('--detail');
  if (detail === 'fast' || detail === 'high') opts.detail = detail;
  const theme = flagVal('--theme');
  if (theme === 'dark' || theme === 'light') opts.theme = theme;
  return opts;
}

function parseSliceOpts() {
  const opts = {};
  const lh = parseLenFlag('--layer-height', { positive: true });
  if (lh !== null) opts.layerHeightMm = lh;
  const nz = parseLenFlag('--nozzle', { positive: true });
  if (nz !== null) opts.nozzleWidthMm = nz;
  const wl = parseNumFlag('--wall-loops', { min: 0, round: true });
  if (wl !== null) opts.wallLoops = wl;
  const inf = parseNumFlag('--infill', { min: 0, max: 100 });
  if (inf !== null) opts.infillPct = inf;
  const ps = parseNumFlag('--print-speed', { positive: true });
  if (ps !== null) opts.printSpeedMmS = ps;
  const lp = parseNumFlag('--layer-pct', { min: 0, max: 100 });
  if (lp !== null) opts.layerPct = lp;
  const ly = parseLenFlag('--layer-y');
  if (ly !== null) opts.layerY = ly;
  const li = parseNumFlag('--layer-index', { min: 0, round: true });
  if (li !== null) opts.layerIndex = li;
  if (args.includes('--no-auto-orient')) opts.autoOrient = false;
  else if (args.includes('--auto-orient')) opts.autoOrient = true;
  return opts;
}

function parseBedOpts() {
  const opts = {};
  const bw = parseLenFlag('--bed-w', { positive: true });
  if (bw !== null) opts.bedW = bw;
  const bd = parseLenFlag('--bed-d', { positive: true });
  if (bd !== null) opts.bedD = bd;
  return opts;
}

function parseDxfOpts() {
  const opts = {};
  const kerf = parseLenFlag('--kerf', { positive: false });
  if (kerf !== null) {
    if (kerf < 0) throw new ForgeError('INPUT_INVALID_PARAM', `--kerf must be >= 0 (got ${kerf} mm).`, { target: '--kerf' });
    opts.kerf = kerf;
  }
  const tr = parseLenFlag('--tool-radius', { positive: false });
  if (tr !== null) {
    if (tr < 0) throw new ForgeError('INPUT_INVALID_PARAM', `--tool-radius must be >= 0 (got ${tr} mm).`, { target: '--tool-radius' });
    opts.toolRadius = tr;
  }
  const db = flagVal('--dogbone');
  if (db && ['none', 'dogbone', 'tbone_x', 'tbone_y'].includes(db)) opts.dogbone = db;
  const du = flagVal('--dxf-units');
  if (du === 'mm' || du === 'in') opts.dxfUnits = du;
  return opts;
}

function parseMfOpts() {
  const opts = {};
  const slicer = flagVal('--slicer');
  if (slicer && ['all', 'bambu', 'prusa', 'orca', 'core'].includes(slicer)) opts.slicer = slicer;
  const wl = parseNumFlag('--wall-loops', { min: 0, round: true });
  if (wl !== null) opts.defaultWallLoops = wl;
  const inf = parseNumFlag('--infill', { min: 0, max: 100 });
  if (inf !== null) opts.defaultInfillPct = inf;
  return opts;
}

function resolveBedParts(res) {
  const hasNonPrintable = Array.isArray(res.partsSummary) && res.partsSummary.some((p) => p?.printable === false);
  return (Array.isArray(res.printParts) && (res.printParts.length > 0 || hasNonPrintable))
    ? res.printParts
    : (res.exportParts?.length ? res.exportParts : (res.parts?.map((p) => p.solid || p) || []));
}

function writeRequestedArtifacts(forge, res, summary, opts) {
  const { outDir, slug, sourceScriptPath = null, renderOpts = {}, sliceOpts = {}, dxfOpts = {}, mfOpts = {}, bedOpts = {}, wantPacket, wantBuildPacketHtml, wantStl, want3mf, wantGlb, wantSceneManifest, includeProxies, wantSvg, wantPng, wantSheetNestSvg, wantCutListSvg, wantDxf, wantPrintBed, wantSlice, wantLayerSvg, wantLayerPng, wantCodemode, wantJson } = opts;
  const filesWritten = [];
  const artifactNotes = [];
  const needDir = wantPacket || wantBuildPacketHtml || wantStl || want3mf || wantGlb || wantSceneManifest || wantSvg || wantPng || wantSheetNestSvg || wantCutListSvg || wantDxf || wantPrintBed || wantSlice || wantLayerSvg || wantLayerPng || wantCodemode || wantJson;
  if (!needDir) return { filesWritten, artifactNotes };
  const bedParts = resolveBedParts(res);
  const prepared = preparePrintExport(forge, res, {
    parts: bedParts, packet: wantPacket, printBed: wantPrintBed, shop: wantPacket,
    sliceRequested: wantSlice || wantLayerSvg || wantLayerPng,
    sliceOpts, bedOpts, dxfOpts, previous: opts.prevReport, artifactNotes,
    goals: opts.goals,
  });
  const { bed, bedSummary, slice, review, printBedFailed } = prepared;
  if (bedSummary) summary.printBed = bedSummary;
  if (slice) summary.slice = slice;
  if (printBedFailed) summary.ok = false;
  res.review = summary.review = review;
  syncWarnings(res, summary);
  if (opts.prevReport) summary.diff = diffReports(opts.prevReport, summary);
  if (!review.readyToShip && (args.includes('--require-ready') || summary.optimization)) {
    summary.ok = false;
    artifactNotes.push('Artifacts skipped because the export review did not pass.');
    return { filesWritten, artifactNotes, printBedFailed };
  }

  withArtifactBatch(outDir, (stageFile) => {
    const doStl = wantPacket || wantStl;
    const do3mf = wantPacket || want3mf;
    const doGlb = Boolean(wantGlb);
    const doSceneManifest = Boolean(wantSceneManifest);
    const doSvg = wantPacket || wantSvg;
    const doPng = wantPacket || wantPng;
    const doDxf = wantPacket || wantDxf;
    const doJson = wantPacket || wantJson;
    const doCodemode = wantPacket || wantCodemode;
    const unitOpts = {};
    if (renderOpts.units !== undefined) unitOpts.units = renderOpts.units;
    if (renderOpts.fractionDenom !== undefined) unitOpts.fractionDenom = renderOpts.fractionDenom;

    if (doStl) {
      const stl = typeof res.toSTL === 'function'
        ? res.toSTL()
        : (res.exportParts?.length ? (res.exportParts.length === 1 ? res.exportParts[0] : forge.Solid.merge(res.exportParts)).toBinarySTL({ zUp: res.domain === '3d_print' }) : null);
      if (stl && stl.byteLength > 0) {
        const p = resolve(outDir, `${slug}.stl`);
        stageFile(p, stl);
        filesWritten.push(p);
      }
    }
    if (do3mf) {
      const mergedMfOpts = { ...mfOpts };
      if (Number.isFinite(bedOpts.bedW) && bedOpts.bedW > 0) mergedMfOpts.bedW = bedOpts.bedW;
      if (Number.isFinite(bedOpts.bedD) && bedOpts.bedD > 0) mergedMfOpts.bedD = bedOpts.bedD;
      const hasMf = Object.keys(mergedMfOpts).length > 0;
      const mfArg = hasMf ? { title: res.title || slug, ...mergedMfOpts } : (res.title || slug);
      const mf = typeof res.to3MF === 'function'
        ? res.to3MF(hasMf ? mergedMfOpts : undefined)
        : (res.exportParts?.length ? export3MF(res.exportParts, mfArg) : null);
      if (mf) {
        const p = resolve(outDir, `${slug}.3mf`);
        stageFile(p, mf);
        filesWritten.push(p);
      }
    }
    let glbBytesForManifest = null;
    if (doGlb) {
      const glbOpts = {
        title: res.title || slug,
        ...(includeProxies ? { includeProxies: true } : {}),
        ...(renderOpts.pose ? { pose: renderOpts.pose } : {}),
      };
      const glb = typeof res.toGLB === 'function' ? res.toGLB(glbOpts) : exportGLB(res, glbOpts);
      if (glb && glb.byteLength > 0) {
        glbBytesForManifest = glb;
        const p = resolve(outDir, `${slug}.glb`);
        stageFile(p, glb);
        filesWritten.push(p);
      }
    }
    if (doSvg) {
      const svgOpts = { ...renderOpts };
      delete svgOpts.view;
      const svg = typeof res.toBlueprintSVG === 'function' ? res.toBlueprintSVG(svgOpts) : renderBlueprintSVG(res, svgOpts);
      const p = resolve(outDir, `${slug}.blueprint.svg`);
      stageFile(p, svg, 'utf8');
      filesWritten.push(p);
    }
    if (doPng) {
      const png = forge.renderBlueprintPNG(res, renderOpts);
      const p = resolve(outDir, `${slug}.blueprint.png`);
      stageFile(p, png);
      filesWritten.push(p);
    }
    if (wantPacket) {
      if (res.fea?.ok) {
        const feaOpts = { ...renderOpts, view: 'all', colorBy: 'fea' };
        const feaPng = forge.renderBlueprintPNG(res, feaOpts);
        if (feaPng && feaPng.byteLength > 0) {
          const p = resolve(outDir, `${slug}-fea.blueprint.png`);
          stageFile(p, feaPng);
          filesWritten.push(p);
        }
      }
      if (res.domain === '3d_print') {
        const ovOpts = { ...renderOpts, view: 'all', colorBy: 'overhang' };
        const ovPng = forge.renderBlueprintPNG(res, ovOpts);
        if (ovPng && ovPng.byteLength > 0) {
          const p = resolve(outDir, `${slug}-overhang.blueprint.png`);
          stageFile(p, ovPng);
          filesWritten.push(p);
        }
      }
      const isoOpts = { ...renderOpts, view: 'iso', colorBy: 'material' };
      delete isoOpts.explodePct;
      delete isoOpts.explode;
      delete isoOpts.sectionPct;
      delete isoOpts.sectionY;
      delete isoOpts.yawDeg;
      delete isoOpts.pitchDeg;
      delete isoOpts.callouts;
      delete isoOpts.pose;
      const isoPng = forge.renderBlueprintPNG(res, isoOpts);
      if (isoPng && isoPng.byteLength > 0) {
        const p = resolve(outDir, `${slug}-iso.png`);
        stageFile(p, isoPng);
        filesWritten.push(p);
      }
      const exportableRealParts = Array.isArray(res.partsSummary) && res.partsSummary.length > 0
        ? res.partsSummary.filter((p) => p?.exportable !== false && p?.role !== 'keepout')
        : (Array.isArray(res.exportParts)
          ? res.exportParts.filter((s) => s?.role !== 'keepout')
          : (Array.isArray(res.parts) ? res.parts.filter((p) => p?.exportable !== false && (p?.role || p?.solid?.role) !== 'keepout') : []));
      if (exportableRealParts.length >= 3) {
        const expOpts = { ...renderOpts, view: 'iso', explodePct: 35, callouts: true, colorBy: 'material' };
        delete expOpts.sectionPct;
        delete expOpts.sectionY;
        delete expOpts.pose;
        delete expOpts.explode;
        const expPng = forge.renderBlueprintPNG(res, expOpts);
        if (expPng && expPng.byteLength > 0) {
          const p = resolve(outDir, `${slug}-exploded.png`);
          stageFile(p, expPng);
          filesWritten.push(p);
        }
      }
      if (res.poses && typeof res.poses === 'object' && Object.keys(res.poses).length > 0) {
        try {
          const pcOpts = {
            units: renderOpts.units,
            fractionDenom: renderOpts.fractionDenom,
            detail: renderOpts.detail,
            colorBy: renderOpts.colorBy || 'material',
            ...(renderOpts.theme ? { theme: renderOpts.theme } : {}),
          };
          const poseA = flagVal('--pose-a');
          const poseB = flagVal('--pose-b');
          if (poseA !== null) pcOpts.poseA = poseA;
          if (poseB !== null) pcOpts.poseB = poseB;
          const pcPng = forge.renderPoseComparePNG(res, pcOpts);
          if (pcPng && pcPng.byteLength > 0) {
            const p = resolve(outDir, `${slug}-poses-compare.png`);
            stageFile(p, pcPng);
            filesWritten.push(p);
          }
        } catch (err) {
          artifactNotes.push(`Pose compare PNG skipped: ${err?.message || String(err)}`);
        }
        for (const poseName of Object.keys(res.poses).slice(0, 4)) {
          try {
            const safePose = String(poseName).replace(/[^a-z0-9_-]/gi, '_') || 'pose';
            const poseOpts = { ...renderOpts, view: 'iso', pose: poseName, colorBy: renderOpts.colorBy || 'material' };
            delete poseOpts.explodePct;
            delete poseOpts.explode;
            const posePng = forge.renderBlueprintPNG(res, poseOpts);
            if (posePng && posePng.byteLength > 0) {
              const p = resolve(outDir, `${slug}-pose-${safePose}.png`);
              stageFile(p, posePng);
              filesWritten.push(p);
            }
          } catch (err) {
            artifactNotes.push(`Pose PNG skipped for "${poseName}": ${err?.message || String(err)}`);
          }
        }
      }
    }
    const svgTheme = flagVal('--theme');
    const svgThemeOpts = { ...unitOpts, ...(svgTheme ? { theme: svgTheme } : {}) };
    if (wantPacket || wantSheetNestSvg) {
      if (res.sheetNest) {
        const snSvg = typeof res.toSheetNestSVG === 'function' ? res.toSheetNestSVG(svgThemeOpts) : forge.renderSheetNestSVG(res.sheetNest, svgThemeOpts);
        if (snSvg) {
          const p = resolve(outDir, `${slug}.sheet-nest.svg`);
          stageFile(p, snSvg, 'utf8');
          filesWritten.push(p);
        }
      } else if (wantSheetNestSvg) {
        artifactNotes.push('Sheet-nest SVG skipped: this design has no 2D sheetNest (only 2D sheet/panel designs emit sheet-nest SVGs).');
      }
    }
    if (wantPacket || wantCutListSvg) {
      if (res.cutList?.sticks?.length > 0) {
        const clSvg = typeof res.toCutListSVG === 'function' ? res.toCutListSVG(svgThemeOpts) : renderCutListSVG(res, svgThemeOpts);
        if (clSvg) {
          const p = resolve(outDir, `${slug}.cut-list.svg`);
          stageFile(p, clSvg, 'utf8');
          filesWritten.push(p);
        }
      } else if (wantCutListSvg) {
        artifactNotes.push('Cut-list SVG skipped: this design has no 1D cutList (only lumber/tube designs emit cut-list SVGs).');
      }
    }
    if (doDxf) {
      const dxf = typeof res.toDXF === 'function' ? res.toDXF(dxfOpts) : (res.sheetNest ? exportDXF(res.sheetNest, dxfOpts, forge.poly) : '');
      if (dxf && dxf.length > 0) {
        const p = resolve(outDir, `${slug}.dxf`);
        stageFile(p, dxf, 'utf8');
        filesWritten.push(p);
        if (res.sheetNest && Number(dxfOpts.toolRadius) > 0) {
          const clr = checkDxfClearance(res.sheetNest, dxfOpts);
          if (!clr.ok && clr.warning) {
            artifactNotes.push(clr.warning);
          }
        }
      } else if (wantDxf) {
        artifactNotes.push('DXF skipped: this design has no 2D sheetNest or polyNest (only 2D sheet/panel designs emit cut DXFs).');
      }
    }
    if (doCodemode && typeof res.toCodemode === 'function') {
      let p = resolve(outDir, `${slug}.codemode.mjs`);
      if (sourceScriptPath && p === resolve(sourceScriptPath)) {
        p = resolve(outDir, `${slug}.generated.codemode.mjs`);
        artifactNotes.push(`Avoided overwriting input script "${sourceScriptPath}"; wrote generated codemode to "${p}".`);
      }
      stageFile(p, res.toCodemode(), 'utf8');
      filesWritten.push(p);
    } else if (doCodemode && sourceScriptPath && existsSync(sourceScriptPath)) {
      const p = resolve(outDir, `${slug}.codemode.mjs`);
      if (p === resolve(sourceScriptPath)) {
        artifactNotes.push(`Avoided overwriting input script "${sourceScriptPath}".`);
      } else {
        stageFile(p, readFileSync(sourceScriptPath, 'utf8'), 'utf8');
        filesWritten.push(p);
      }
    } else if (doCodemode && typeof opts.sourceCode === 'string' && opts.sourceCode.length > 0) {
      const p = resolve(outDir, `${slug}.codemode.mjs`);
      stageFile(p, opts.sourceCode, 'utf8');
      filesWritten.push(p);
    }

    if (bed) {
      const b3mf = bed.to3MF(Object.keys(mfOpts).length > 0 ? mfOpts : undefined);
      if (b3mf && b3mf.byteLength > 0) {
        const p = resolve(outDir, `${slug}_bed.3mf`);
        stageFile(p, b3mf);
        filesWritten.push(p);
      }
      const bStl = bed.toSTL();
      if (bStl && bStl.byteLength > 0) {
        const p = resolve(outDir, `${slug}_bed.stl`);
        stageFile(p, bStl);
        filesWritten.push(p);
      }
    }
    writeSliceArtifacts(prepared, stageFile, {
      outDir, slug, title: res.title, filesWritten,
      sliceJson: wantSlice, writeJson: opts.hasOutDir || wantPacket,
      layerSvg: wantLayerSvg, layerPng: wantLayerPng,
    });
    if (wantPacket) {
      const md = typeof res.toShopMarkdown === 'function' ? res.toShopMarkdown(unitOpts) : renderShopMarkdown(res, res.spec || null, unitOpts);
      const p = resolve(outDir, 'README_SHOP.md');
      stageFile(p, md, 'utf8');
      filesWritten.push(p);
    }
    if ((wantBuildPacketHtml || (wantPacket && res.buildPlan)) && typeof res.toBuildPacketHtml === 'function') {
      const html = res.toBuildPacketHtml({ units: unitOpts.units, fractionDenom: unitOpts.fractionDenom });
      const p = resolve(outDir, `${slug}-build-packet.html`);
      stageFile(p, html, 'utf8');
      filesWritten.push(p);
    }
    if (doJson && (wantPacket || opts.hasOutDir)) {
      const p = resolve(outDir, `${slug}.report.json`);
      stageFile(p, JSON.stringify(summary, null, 2), 'utf8');
      filesWritten.push(p);
    }
    if (doSceneManifest) {
      const hasFile = (suffix) => filesWritten.some((fp) => fp.endsWith(suffix));
      const manifestOpts = {
        title: res.title || slug,
        ...(glbBytesForManifest ? { glbBytes: glbBytesForManifest } : {}),
        glbPath: `${slug}.glb`,
        reportPath: `${slug}.report.json`,
        ...(includeProxies ? { includeProxies: true } : {}),
        ...(renderOpts.pose ? { pose: renderOpts.pose } : {}),
        ...(unitOpts.units ? { units: unitOpts.units } : {}),
        ...(unitOpts.fractionDenom !== undefined ? { fractionDenom: unitOpts.fractionDenom } : {}),
        artifacts: {
          cut_list_svg: hasFile(`${slug}.cut-list.svg`) ? `${slug}.cut-list.svg` : null,
          sheet_nest_svg: hasFile(`${slug}.sheet-nest.svg`) ? `${slug}.sheet-nest.svg` : null,
          shop_md: hasFile('README_SHOP.md') ? 'README_SHOP.md' : null,
          threemf: hasFile(`${slug}.3mf`) ? `${slug}.3mf` : null,
          dxf: hasFile(`${slug}.dxf`) ? `${slug}.dxf` : null,
        },
      };
      const manifest = typeof res.toSceneManifest === 'function'
        ? res.toSceneManifest(manifestOpts)
        : buildSceneManifest(res, manifestOpts);
      const p = resolve(outDir, `${slug}.scene-manifest.json`);
      stageFile(p, JSON.stringify(manifest, null, 2), 'utf8');
      filesWritten.push(p);
    }
  });
  return { filesWritten, artifactNotes, printBedFailed };
}

if (cmd === 'catalog') {
  const forge = await createForge();
  const sections = {};
  for (const [k, v] of Object.entries(Catalog.sections)) {
    if (k !== 'customRect') sections[k] = v;
  }
  console.log(JSON.stringify({
    version: PKG_VERSION,
    versions: forge.versions,
    units: { length: 'mm', force: 'N', stress: 'MPa', mass: 'kg', density: 'kg/mm^3', axes: 'right-handed Y-up (+Y vertical)' },
    materials: Catalog.materials,
    sections,
    welds: Catalog.welds,
    bolts: Catalog.bolts,
    fasteners: Catalog.fasteners,
    customSectionHelper: 'Catalog.sections.customRect(b, h, wallThickness) // t=0 for solid',
  }, null, 2));
  process.exit(0);
}

if (cmd === 'builders') {
  const kind = args[1];
  if (kind) {
    const entry = BUILDER_SCHEMAS.builders[kind];
    if (!entry) {
      console.log(JSON.stringify({ ok: false, error: { name: 'NotFound', message: `Unknown builder "${kind}". Valid: ${Object.keys(BUILDER_SCHEMAS.builders).join(', ')}` } }, null, 2));
      process.exit(1);
    }
    console.log(JSON.stringify({ kind, unitsNote: BUILDER_SCHEMAS.unitsNote, ...entry }, null, 2));
  } else {
    console.log(JSON.stringify(BUILDER_SCHEMAS, null, 2));
  }
  process.exit(0);
}
if (cmd === 'types') { console.log(readFileSync(resolve(ROOT, 'sdk/index.d.ts'), 'utf8')); process.exit(0); }
if (cmd === 'docs') { console.log(readFileSync(resolve(ROOT, 'llms.txt'), 'utf8')); process.exit(0); }
if (cmd === 'skill') { console.log(readFileSync(resolve(ROOT, 'SKILL.md'), 'utf8')); process.exit(0); }

if (cmd === 'diff') {
  const beforePath = args[1], afterPath = args[2];
  if (!beforePath || !afterPath) {
    console.log(JSON.stringify({ ok: false, error: { name: 'UsageError', message: 'Usage: blood-forge diff <before.json> <after.json>' } }, null, 2));
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(diffReports(readJsonFileSafe(resolve(beforePath)), readJsonFileSafe(resolve(afterPath))), null, 2));
    process.exit(0);
  } catch (err) {
    console.log(JSON.stringify(formatCliError(err, 'diff'), null, 2));
    process.exit(1);
  }
}

if (cmd === 'design') {
  try {
    const specRaw = flagVal('--spec');
    if (!specRaw) {
      console.log(JSON.stringify({ ok: false, error: { name: 'UsageError', message: 'Usage: blood-forge design --spec <file.json|JSON> [--patch <file.json|JSON>] [--write-spec <file.json>] [--goals <file.json|JSON>] [--optimize JSON] [--out-dir DIR] [--out-name SLUG] [--packet] [--stl] [--3mf] [--svg] [--png] [--sheet-nest-svg] [--cut-list-svg] [--dxf] [--print-bed] [--codemode] [--json] [--diff prev.json]', hint: 'Run `blood-forge builders` to inspect schemas.' } }, null, 2));
      process.exit(2);
    }
    let spec = parseJsonArg(specRaw, '--spec');
    let patchSummary = null;
    const patchRaw = flagVal('--patch');
    if (patchRaw) {
      const patchObj = parseJsonArg(patchRaw, '--patch');
      spec = patchSpec(spec, patchObj);
      patchSummary = spec.__patchSummary || null;
    }
    const titleFlag = flagVal('--title');
    if (titleFlag) spec.title = titleFlag;
    const minGapMm = parseLenFlag('--min-gap', { positive: true });
    if (minGapMm !== null) {
      const spKind = String(spec.kind || '').toLowerCase();
      if (spKind === 'workbench') {
        spec.sheetGap = minGapMm;
      } else if (spKind === 'assembly') {
        if (spec.sheetNest && typeof spec.sheetNest === 'object') spec.sheetNest.kerf = Math.max(Number(spec.sheetNest.kerf ?? 0), minGapMm);
        if (spec.polyNest && typeof spec.polyNest === 'object') spec.polyNest.kerf = Math.max(Number(spec.polyNest.kerf ?? 0), minGapMm);
      }
    }
    const goalsRaw = flagVal('--goals');
    let goalsObj = goalsRaw ? validateGoals(parseJsonArg(goalsRaw, '--goals')) : null;
    const diffPath = flagVal('--diff');
    const prevReport = diffPath ? parseJsonArg(diffPath, '--diff') : null;
    const dxfOpts = parseDxfOpts();
    const sliceOpts = parseSliceOpts();
    const bedOpts = parseBedOpts();
    const writeSpecPath = flagVal('--write-spec');
    const optRaw = flagVal('--optimize');
    const forge = await createForge();
    const projectDirFlag = flagVal('--project-dir');
    forge.components = createComponentLibrary(projectDirFlag ? { projectDir: resolve(projectDirFlag) } : {}).asRegistry();
    let res;
    let optMeta = null;
    if (optRaw) {
      const goal = parseJsonArg(optRaw, '--optimize');
      if (titleFlag && !goal.title) goal.title = titleFlag;
      const optGoals = goal.goals || goal.constraints;
      if (!goalsObj && optGoals && typeof optGoals === 'object' && !Array.isArray(optGoals) && Object.keys(optGoals).length > 0) {
        goalsObj = optGoals;
      }
      const opt = await forge.optimize(spec, goal, { sliceOpts, dxfOpts, bedOpts, previousReport: prevReport });
      res = opt.bestReport;
      optMeta = { ok: opt.ok, objective: opt.objective, direction: opt.direction, metAllConstraints: opt.metAllConstraints, iterations: opt.iterations, elapsedMs: opt.elapsedMs, sweepStats: opt.sweepStats, searchBudget: opt.searchBudget, searchFailures: opt.searchFailures, score: opt.score, searchUsed: opt.searchUsed, explanation: opt.explanation, constraintChecks: opt.constraintChecks, topCandidates: opt.topCandidates, bestParams: opt.bestParams, changedParams: opt.changedParams, warnings: opt.warnings, bestSpec: opt.bestSpec, diffFromStart: opt.diffFromStart };
    } else {
      res = forge.design(spec);
    }
    validatePoseFlags(res);
    const outDirFlag = flagVal('--out-dir');
    const slug = (flagVal('--out-name') || res.domain || spec.kind || 'design').replace(/[^a-z0-9_-]/gi, '_');
    noteSourceChanges(res, prevReport);
    const summary = serializeReport(res);
    if (patchSummary) summary.patchSummary = patchSummary;
    if (args.includes('--dxf') || args.includes('--packet')) {
      applyDxfClearancePrecheck(res, summary, dxfOpts);
    }
    if (optMeta) summary.optimization = optMeta;
    const anyArtifactRequested = ['--packet', '--stl', '--3mf', '--glb', '--scene-manifest', '--svg', '--png', '--sheet-nest-svg', '--cut-list-svg', '--dxf', '--print-bed', '--slice', '--layer-svg', '--layer-png', '--codemode', '--json'].some((f) => args.includes(f));
    let filesWritten = [];
    let artifactNotes = [];
    let printBedFailed = false;
    if (optMeta && !optMeta.metAllConstraints) {
      if (goalsObj) {
        const review = buildReview(res, goalsObj, prevReport, { dxfOpts, sliceOpts, bedOpts });
        res.review = review;
        summary.review = review;
        syncWarnings(res, summary);
      }
      if (res.sliceSummary) summary.slice = stripSliceFns(res.sliceSummary);
      if (prevReport) summary.diff = diffReports(prevReport, summary);
      summary.ok = false;
      optMeta.ok = false;
      summary.warnings = Array.isArray(summary.warnings) ? summary.warnings : [];
      summary.hints = Array.isArray(summary.hints) ? summary.hints : [];
      summary.warnings.push(`Optimization failed: ${optMeta.explanation}`);
      summary.hints.push('Inspect optimization.constraintChecks and widen search ranges or adjust lock/goals, then re-run.');
      if (anyArtifactRequested || writeSpecPath) {
        artifactNotes.push('Artifacts skipped: --optimize did not satisfy all constraints (metAllConstraints=false). Fix goals/search/lock and re-run to write deliverables.');
      }
    } else {
      if (anyArtifactRequested) {
        ({ filesWritten, artifactNotes, printBedFailed } = writeRequestedArtifacts(forge, res, summary, {
          prevReport,
          goals: goalsObj,
          outDir: outDirFlag || process.cwd(),
          hasOutDir: Boolean(outDirFlag),
          slug,
          renderOpts: parseRenderOpts(),
          sliceOpts,
          dxfOpts,
          mfOpts: parseMfOpts(),
          bedOpts,
          wantPacket: args.includes('--packet'),
          wantBuildPacketHtml: args.includes('--build-packet-html'),
          wantStl: args.includes('--stl'),
          want3mf: args.includes('--3mf'),
          wantGlb: args.includes('--glb'),
          wantSceneManifest: args.includes('--scene-manifest'),
          includeProxies: args.includes('--include-proxies'),
          wantSvg: args.includes('--svg'),
          wantPng: args.includes('--png'),
          wantSheetNestSvg: args.includes('--sheet-nest-svg'),
          wantCutListSvg: args.includes('--cut-list-svg'),
          wantDxf: args.includes('--dxf'),
          wantPrintBed: args.includes('--print-bed'),
          wantSlice: args.includes('--slice'),
          wantLayerSvg: args.includes('--layer-svg'),
          wantLayerPng: args.includes('--layer-png'),
          wantCodemode: args.includes('--codemode'),
          wantJson: args.includes('--json'),
        }));
      } else {
        if (goalsObj || args.includes('--require-ready')) {
          const review = buildReview(res, goalsObj, prevReport, { dxfOpts, sliceOpts, bedOpts });
          res.review = review;
          summary.review = review;
          syncWarnings(res, summary);
        }
        if (res.sliceSummary) summary.slice = stripSliceFns(res.sliceSummary);
        if (prevReport) summary.diff = diffReports(prevReport, summary);
      }
      if (writeSpecPath && res) {
        const absSpecPath = resolve(writeSpecPath);
        mkdirSync(dirname(absSpecPath), { recursive: true });
        writeFileSync(absSpecPath, JSON.stringify(res.spec || optMeta?.bestSpec || spec, null, 2), 'utf8');
        filesWritten.push(absSpecPath);
      }
    }
    if (filesWritten.length) summary.filesWritten = filesWritten;
    if (artifactNotes.length) summary.artifactNotes = artifactNotes;
    console.log(JSON.stringify(summary, null, 2));
    process.exit(!printBedFailed && res.ok && (!optMeta || optMeta.metAllConstraints) && (!res.review || res.review.readyToShip || (!goalsObj && !args.includes('--require-ready'))) ? 0 : 1);
  } catch (err) {
    console.log(JSON.stringify(formatCliError(err, 'design'), null, 2));
    process.exit(1);
  }
}

if (cmd === 'run') {
  try {
    const evalCode = flagVal('--eval');
    const scriptPath = evalCode ? null : args[1];
    if (!evalCode && (!scriptPath || scriptPath.startsWith('--'))) {
      console.log(JSON.stringify({ ok: false, error: { name: 'UsageError', message: 'Usage: blood-forge run <script.mjs> | --eval "<code>" [--params JSON] [--goals <file.json|JSON>] [--out-dir DIR] [--out-name SLUG] [--packet] [--stl] [--3mf] [--slicer all|bambu|prusa|orca|core] [--wall-loops N] [--svg] [--png] [--sheet-nest-svg] [--cut-list-svg] [--dxf] [--kerf MM] [--tool-radius MM] [--dogbone none|dogbone|tbone_x|tbone_y] [--print-bed] [--slice] [--layer-svg] [--layer-png] [--json] [--diff prev.json] [--color-by ...] [--view ...] [--yaw DEG] [--pitch DEG] [--section-pct PCT] [--section-y MM] [--explode PCT] [--callouts] [--no-edges] [--detail fast|high]' } }, null, 2));
      process.exit(2);
    }
    const paramsRaw = flagVal('--params');
    const params = paramsRaw ? JSON.parse(paramsRaw) : {};
    const goalsRaw = flagVal('--goals');
    const goalsObj = goalsRaw ? validateGoals(parseJsonArg(goalsRaw)) : null;
    const diffPath = flagVal('--diff');
    const prevReport = diffPath ? readJsonFileSafe(resolve(diffPath)) : null;
    const dxfOpts = parseDxfOpts();
    const sliceOpts = parseSliceOpts();
    const bedOpts = parseBedOpts();
    const forge = await createForge();
    const projectDirFlag = flagVal('--project-dir');
    forge.components = createComponentLibrary(projectDirFlag ? { projectDir: resolve(projectDirFlag) } : {}).asRegistry();
    let res;
    if (evalCode) {
      const compiled = await compileCodemodeScript(evalCode, forge, params);
      res = typeof compiled.build === 'function' ? await compiled.build(forge, { ...(compiled.meta?.defaults || {}), ...params }) : compiled.directResult;
    } else {
      const mod = await import(pathToFileURL(resolve(scriptPath)).href);
      if (typeof mod.build !== 'function') throw new Error(`Script "${scriptPath}" must export async function build(forge, params)`);
      res = await mod.build(forge, { ...(mod.meta?.defaults || {}), ...params });
    }
    if (!res || typeof res !== 'object') throw new Error('build() did not return a report object');
    validatePoseFlags(res);
    const titleFlag = flagVal('--title');
    if (titleFlag) {
      res.title = titleFlag;
      if (res.spec && typeof res.spec === 'object') res.spec.title = titleFlag;
    }
    const outDirFlag = flagVal('--out-dir');
    const slug = (flagVal('--out-name') || res.domain || 'model').replace(/[^a-z0-9_-]/gi, '_');
    noteSourceChanges(res, prevReport);
    const summary = serializeReport(res);
    if (args.includes('--dxf') || args.includes('--packet')) {
      applyDxfClearancePrecheck(res, summary, dxfOpts);
    }
    const anyArtifactRequested = ['--packet', '--stl', '--3mf', '--glb', '--scene-manifest', '--svg', '--png', '--sheet-nest-svg', '--cut-list-svg', '--dxf', '--print-bed', '--slice', '--layer-svg', '--layer-png', '--codemode', '--json'].some((f) => args.includes(f));
    let filesWritten = [];
    let artifactNotes = [];
    let printBedFailed = false;
    if (anyArtifactRequested) {
      ({ filesWritten, artifactNotes, printBedFailed } = writeRequestedArtifacts(forge, res, summary, {
        prevReport,
        goals: goalsObj,
        outDir: outDirFlag || process.cwd(),
        hasOutDir: Boolean(outDirFlag),
        slug,
        sourceScriptPath: scriptPath ? resolve(scriptPath) : null,
        sourceCode: evalCode || null,
        renderOpts: parseRenderOpts(),
        sliceOpts,
        dxfOpts,
        mfOpts: parseMfOpts(),
        bedOpts,
        wantPacket: args.includes('--packet'),
        wantBuildPacketHtml: args.includes('--build-packet-html'),
        wantStl: args.includes('--stl'),
        want3mf: args.includes('--3mf'),
        wantGlb: args.includes('--glb'),
        wantSceneManifest: args.includes('--scene-manifest'),
        includeProxies: args.includes('--include-proxies'),
        wantSvg: args.includes('--svg'),
        wantPng: args.includes('--png'),
        wantSheetNestSvg: args.includes('--sheet-nest-svg'),
        wantCutListSvg: args.includes('--cut-list-svg'),
        wantDxf: args.includes('--dxf'),
        wantPrintBed: args.includes('--print-bed'),
        wantSlice: args.includes('--slice'),
        wantLayerSvg: args.includes('--layer-svg'),
        wantLayerPng: args.includes('--layer-png'),
        wantCodemode: args.includes('--codemode'),
        wantJson: args.includes('--json'),
      }));
    } else {
      if (goalsObj || args.includes('--require-ready')) {
        const review = buildReview(res, goalsObj, prevReport, { dxfOpts, sliceOpts, bedOpts });
        res.review = review;
        summary.review = review;
        syncWarnings(res, summary);
      }
      if (res.sliceSummary) summary.slice = stripSliceFns(res.sliceSummary);
      if (prevReport) summary.diff = diffReports(prevReport, summary);
    }
    if (filesWritten.length) summary.filesWritten = filesWritten;
    if (artifactNotes.length) summary.artifactNotes = artifactNotes;
    console.log(JSON.stringify(summary, null, 2));
    process.exit(!printBedFailed && res.ok && (!res.review || res.review.readyToShip || (!goalsObj && !args.includes('--require-ready'))) ? 0 : 1);
  } catch (err) {
    console.log(JSON.stringify(formatCliError(err, 'run'), null, 2));
    process.exit(1);
  }
}

function coerceLibParamValue(raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

function parseLibBuildParamFlags(argv) {
  const out = {};
  const start = (argv[2] && !argv[2].startsWith('-')) ? 3 : 2;
  for (let i = start; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok.startsWith('-')) continue;
    if (CLI_BOOL_FLAGS.has(tok)) continue;
    if (CLI_VALUE_FLAGS.has(tok)) { i++; continue; }
    if (tok.startsWith('--') && tok.length > 2) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--') && next !== '-h') {
        out[key] = coerceLibParamValue(next);
        i++;
      } else {
        out[key] = true;
      }
    }
  }
  return out;
}

if (cmd === 'lib') {
  const sub = args[1];
  if (!sub || sub.startsWith('-')) {
    usageFail(
      'Usage: blood-forge lib <list|search|inspect|verify|save|import|build> ...',
      'Run `blood-forge lib --help` for subcommands and flags.',
    );
  }
  try {
    const projectDirFlag = flagVal('--project-dir');
    const lib = createComponentLibrary(projectDirFlag ? { projectDir: resolve(projectDirFlag) } : {});

    const maxCases = flagVal('--max-cases') == null ? undefined : Number(flagVal('--max-cases'));
    if (maxCases !== undefined && (!Number.isInteger(maxCases) || maxCases < 1)) throw new Error('--max-cases must be a positive integer.');
    if (sub === 'list') {
      const items = lib.list({
        scope: flagVal('--scope') || 'all',
        kind: flagVal('--kind') || 'all',
        verifiedOnly: args.includes('--verified-only'),
      });
      console.log(JSON.stringify({ ok: true, count: items.length, paths: lib.paths, items }, null, 2));
      process.exit(0);
    }

    if (sub === 'search') {
      const queryParts = [];
      for (let i = 2; i < args.length; i++) {
        const tok = args[i];
        if (CLI_BOOL_FLAGS.has(tok)) continue;
        if (CLI_VALUE_FLAGS.has(tok)) { i++; continue; }
        queryParts.push(tok);
      }
      if (queryParts.length === 0) {
        usageFail(
          'Usage: blood-forge lib search <query> [--scope all|project|global|builtin] [--kind all|component|preset] [--verified-only] [--project-dir DIR]',
          'Run `blood-forge lib --help` for details.',
        );
      }
      const query = queryParts.join(' ');
      const items = lib.search(query, {
        scope: flagVal('--scope') || 'all',
        kind: flagVal('--kind') || 'all',
        verifiedOnly: args.includes('--verified-only'),
      });
      console.log(JSON.stringify({ ok: true, query, count: items.length, paths: lib.paths, items }, null, 2));
      process.exit(0);
    }

    if (sub === 'inspect') {
      const target = args[2];
      if (!target || target.startsWith('-')) {
        usageFail(
          'Usage: blood-forge lib inspect <id|file> [--include-source] [--project-dir DIR]',
          'Run `blood-forge lib --help` for details.',
        );
      }
      const forge = await createForge();
      forge.components = lib.asRegistry();
      const info = lib.inspect(target, forge, {}, {
        includeSource: args.includes('--include-source'),
        maskBuiltinPath: true,
      });
      console.log(JSON.stringify({ ok: true, ...info }, null, 2));
      process.exit(0);
    }

    if (sub === 'verify') {
      const target = args[2];
      if (!target || target.startsWith('-')) {
        usageFail(
          'Usage: blood-forge lib verify <id|file> [--project-dir DIR]',
          'Run `blood-forge lib --help` for details.',
        );
      }
      const forge = await createForge();
      forge.components = lib.asRegistry();
      const ver = lib.verify(forge, target, { maxCases });
      const out = ver.ok ? ver : { ...ver, formatted: formatVerifyFailures(ver) };
      console.log(JSON.stringify(out, null, 2));
      process.exit(ver.ok ? 0 : 1);
    }

    if (sub === 'save') {
      const fileArg = args[2];
      if (!fileArg || fileArg.startsWith('-')) {
        usageFail(
          'Usage: blood-forge lib save <file.bf.mjs> [--global] [--draft] [--project-dir DIR]',
          'Run `blood-forge lib --help` for details.',
        );
      }
      const absFile = resolve(fileArg);
      if (!existsSync(absFile)) {
        const err = new Error(`Component file not found: "${fileArg}".`);
        err.name = 'FileNotFound';
        throw err;
      }
      const source = readFileSync(absFile, 'utf8');
      const forge = await createForge();
      forge.components = lib.asRegistry();
      const saved = lib.saveComponent(forge, source, {
        scope: args.includes('--global') ? 'global' : 'project',
        draft: args.includes('--draft'),
        verifyOpts: { maxCases },
      });
      console.log(JSON.stringify(saved, null, 2));
      process.exit(saved.ok && saved.saved ? 0 : 1);
    }

    if (sub === 'import') {
      const fileArg = args[2];
      if (!fileArg || fileArg.startsWith('-')) {
        usageFail(
          'Usage: blood-forge lib import <file.part.json> [--global] [--draft] [--project-dir DIR]',
          'Run `blood-forge lib --help` for details.',
        );
      }
      const absFile = resolve(fileArg);
      if (!existsSync(absFile)) {
        const err = new Error(`Preset file not found: "${fileArg}".`);
        err.name = 'FileNotFound';
        throw err;
      }
      const raw = readFileSync(absFile, 'utf8');
      const forge = await createForge();
      forge.components = lib.asRegistry();
      const saved = lib.savePreset(forge, raw, {
        scope: args.includes('--global') ? 'global' : 'project',
        draft: args.includes('--draft'),
        verifyOpts: { maxCases },
      });
      console.log(JSON.stringify(saved, null, 2));
      process.exit(saved.ok && saved.saved ? 0 : 1);
    }

    if (sub === 'build') {
      const target = args[2];
      if (!target || target.startsWith('-')) {
        usageFail(
          'Usage: blood-forge lib build <id|file> [--params JSON] [--<paramName> <val> ...] [flags]',
          'Run `blood-forge lib --help` for details.',
        );
      }
      const paramsRaw = flagVal('--params');
      let jsonParams = {};
      if (paramsRaw !== null) {
        const parsed = parseJsonArg(paramsRaw, '--params');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          usageFail('--params must be a JSON object.');
        }
        jsonParams = parsed;
      }
      const flagParams = parseLibBuildParamFlags(args);
      const mergedParams = { ...jsonParams, ...flagParams };
      const goalsRaw = flagVal('--goals');
      const goalsObj = goalsRaw ? validateGoals(parseJsonArg(goalsRaw, '--goals')) : null;
      const diffPath = flagVal('--diff');
      const prevReport = diffPath ? parseJsonArg(diffPath, '--diff') : null;
      const dxfOpts = parseDxfOpts();
      const sliceOpts = parseSliceOpts();
      const bedOpts = parseBedOpts();
      const titleFlag = flagVal('--title');
      const forge = await createForge();
      forge.components = lib.asRegistry();
      const built = lib.build(forge, target, mergedParams, titleFlag ? { title: titleFlag } : {});
      const res = built.report;
      validatePoseFlags(res);
      const outDirFlag = flagVal('--out-dir');
      const slug = (flagVal('--out-name') || built.instance.id || res.domain || 'component').replace(/[^a-z0-9_-]/gi, '_');
      noteSourceChanges(res, prevReport);
      const summary = serializeReport(res);
      summary.component = res.component || built.instance.toJSON();
      summary.componentMeta = {
        id: built.instance.id,
        kind: built.manifest.kind,
        scope: built.scope,
        file: built.file,
      };
      if (args.includes('--dxf') || args.includes('--packet')) {
        applyDxfClearancePrecheck(res, summary, dxfOpts);
      }
      const anyArtifactRequested = ['--packet', '--stl', '--3mf', '--glb', '--scene-manifest', '--svg', '--png', '--sheet-nest-svg', '--cut-list-svg', '--dxf', '--print-bed', '--slice', '--layer-svg', '--layer-png', '--codemode', '--json'].some((f) => args.includes(f));
      let filesWritten = [];
      let artifactNotes = [];
      let printBedFailed = false;
      if (anyArtifactRequested) {
        ({ filesWritten, artifactNotes, printBedFailed } = writeRequestedArtifacts(forge, res, summary, {
          prevReport,
          goals: goalsObj,
          outDir: outDirFlag || process.cwd(),
          hasOutDir: Boolean(outDirFlag),
          slug,
          renderOpts: parseRenderOpts(),
          sliceOpts,
          dxfOpts,
          mfOpts: parseMfOpts(),
          bedOpts,
          wantPacket: args.includes('--packet'),
          wantBuildPacketHtml: args.includes('--build-packet-html'),
          wantStl: args.includes('--stl'),
          want3mf: args.includes('--3mf'),
          wantGlb: args.includes('--glb'),
          wantSceneManifest: args.includes('--scene-manifest'),
          includeProxies: args.includes('--include-proxies'),
          wantSvg: args.includes('--svg'),
          wantPng: args.includes('--png'),
          wantSheetNestSvg: args.includes('--sheet-nest-svg'),
          wantCutListSvg: args.includes('--cut-list-svg'),
          wantDxf: args.includes('--dxf'),
          wantPrintBed: args.includes('--print-bed'),
          wantSlice: args.includes('--slice'),
          wantLayerSvg: args.includes('--layer-svg'),
          wantLayerPng: args.includes('--layer-png'),
          wantCodemode: args.includes('--codemode'),
          wantJson: args.includes('--json'),
        }));
      } else {
        if (goalsObj || args.includes('--require-ready')) {
          const review = buildReview(res, goalsObj, prevReport, { dxfOpts, sliceOpts, bedOpts });
          res.review = review;
          summary.review = review;
          syncWarnings(res, summary);
        }
        if (res.sliceSummary) summary.slice = stripSliceFns(res.sliceSummary);
        if (prevReport) summary.diff = diffReports(prevReport, summary);
      }
      if (filesWritten.length) summary.filesWritten = filesWritten;
      if (artifactNotes.length) summary.artifactNotes = artifactNotes;
      console.log(JSON.stringify(summary, null, 2));
      process.exit(!printBedFailed && res.ok && (!res.review || res.review.readyToShip || (!goalsObj && !args.includes('--require-ready'))) ? 0 : 1);
    }

    usageFail(
      `Unknown lib subcommand "${sub}". Valid: list, search, inspect, verify, save, import, build.`,
      'Run `blood-forge lib --help` for details.',
    );
  } catch (err) {
    console.log(JSON.stringify(formatCliError(err, 'lib'), null, 2));
    process.exit(1);
  }
}

if (cmd !== 'mcp') {
  if (cmd === '--diff') {
    usageFail(
      'Unknown top-level command "--diff".',
      'Use the subcommand: blood-forge diff <before.json> <after.json> (or pass --diff <prev.json> to design/run).',
    );
  }
  usageFail(
    `Unknown command "${cmd}".`,
    'Run `blood-forge --help` to list valid commands (catalog, builders, types, docs, skill, diff, lib, design, run, mcp).',
  );
}

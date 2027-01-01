// Zero-dependency packer for the self-contained Google Cloud Run blood-forge MCP server.
// Produces servers/cloudrun-mcp/dist/ with server.mjs, handler_bundle.mjs, zero-import *.wasm, package.json, and .gcloudignore.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../sdk/version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'servers/cloudrun-mcp/dist');

function read(rel) {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

const pkgVersion = JSON.parse(read('package.json')).version;
if (pkgVersion !== VERSION) {
  throw new Error(`Version mismatch: package.json (${pkgVersion}) !== sdk/version.mjs (${VERSION})`);
}

function stripModule(src) {
  return src
    .replace(/^import\s+[\s\S]*?;\s*$/gm, '')
    .replace(/^export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function|const|class)/gm, '');
}

function sanitizeCodemodeForBundle(src) {
  return stripModule(src)
    .replace(/\/\*\*(?:(?!\*\/)[\s\S])*?AsyncFunction(?:(?!\*\/)[\s\S])*?\*\//g, '// Codemode JSDoc stripped for stateless MCP bundle')
    .replace(/^const AsyncFunction\s*=.*;$/m, '// AsyncFunction stripped for stateless MCP bundle')
    .replace(
      /async function compileCodemodeScript\([\s\S]*?\n\}/,
      'async function compileCodemodeScript() {\n  throw new Error("Dynamic codemode evaluation is disabled on the stateless remote MCP server.");\n}',
    );
}

function sanitizeWasmLoaderForBundle(src) {
  return stripModule(src).replace(
    /async function loadDefaultWasmBytes\([\s\S]*?\n\}/,
    'async function loadDefaultWasmBytes(fileName) {\n  throw new Error(`Pass precompiled WebAssembly.Module for ${fileName}.`);\n}',
  );
}

function checkZeroImports(rel) {
  const buf = readFileSync(resolve(ROOT, rel));
  const mod = new WebAssembly.Module(buf);
  const imps = WebAssembly.Module.imports(mod);
  if (imps.length !== 0) {
    throw new Error(`${rel} has ${imps.length} imports (expected 0)`);
  }
  return buf.length;
}

mkdirSync(OUT_DIR, { recursive: true });
const polySize = checkZeroImports('dist/blood_poly.wasm');
const stiffSize = checkZeroImports('dist/blood_stiff.wasm');
const renderSize = checkZeroImports('dist/blood_render.wasm');
copyFileSync(resolve(ROOT, 'dist/blood_poly.wasm'), resolve(OUT_DIR, 'blood_poly.wasm'));
copyFileSync(resolve(ROOT, 'dist/blood_stiff.wasm'), resolve(OUT_DIR, 'blood_stiff.wasm'));
copyFileSync(resolve(ROOT, 'dist/blood_render.wasm'), resolve(OUT_DIR, 'blood_render.wasm'));
copyFileSync(resolve(ROOT, 'servers/cloudrun-mcp/server.mjs'), resolve(OUT_DIR, 'server.mjs'));
const studioV2Src = resolve(ROOT, 'docs/studio-v2/index.html');
const studioV1Src = resolve(ROOT, 'docs/index.html');
const startSrc = resolve(ROOT, 'docs/start.html');
if (existsSync(studioV2Src)) copyFileSync(studioV2Src, resolve(OUT_DIR, 'studio_v2.html'));
if (existsSync(studioV1Src)) copyFileSync(studioV1Src, resolve(OUT_DIR, 'studio_v1.html'));
if (existsSync(startSrc)) copyFileSync(startSrc, resolve(OUT_DIR, 'start.html'));
for (const docFile of ['install.md', 'llms.txt', 'SKILL.md', 'builders.json', 'types.d.ts']) {
  const src = resolve(ROOT, 'docs', docFile);
  if (existsSync(src)) copyFileSync(src, resolve(OUT_DIR, docFile));
}
const assetsSrcDir = resolve(ROOT, 'docs/assets');
if (existsSync(assetsSrcDir)) {
  const assetsOutDir = resolve(OUT_DIR, 'assets');
  mkdirSync(assetsOutDir, { recursive: true });
  for (const name of readdirSync(assetsSrcDir)) {
    if (/^[a-zA-Z0-9._-]+\.(png|svg)$/i.test(name)) {
      copyFileSync(resolve(assetsSrcDir, name), resolve(assetsOutDir, name));
    }
  }
}

const sdkCode = [
  stripModule(read('sdk/version.mjs')),
  stripModule(read('sdk/diagnostics.mjs')),
  sanitizeWasmLoaderForBundle(read('sdk/wasm_loader.mjs')),
  stripModule(read('sdk/render.mjs')),
  stripModule(read('sdk/slicer.mjs')),
  stripModule(read('sdk/units.mjs')),
  stripModule(read('sdk/export_3mf.mjs')),
  stripModule(read('sdk/export_glb.mjs')),
  stripModule(read('sdk/export_dxf.mjs')),
  stripModule(read('sdk/sheet_nest.mjs')),
  stripModule(read('sdk/cut_list.mjs')),
  stripModule(read('sdk/print_bed.mjs')),
  stripModule(read('sdk/blueprint.mjs')),
  stripModule(read('sdk/build_plan.mjs')),
  stripModule(read('sdk/packet.mjs')),
  sanitizeCodemodeForBundle(read('sdk/codemode.mjs')),
  stripModule(read('sdk/mechanisms.mjs')),
  stripModule(read('sdk/frame3d.mjs')),
  stripModule(read('sdk/component.mjs')),
  stripModule(read('sdk/components/gas_strut.mjs')),
  stripModule(read('sdk/components/hydraulic_cylinder.mjs')),
  stripModule(read('sdk/component_verify.mjs')),
  stripModule(read('sdk/components/clevis_bracket.mjs')),
  stripModule(read('sdk/components/caster_wheel.mjs')),
  stripModule(read('sdk/components/nema_stepper.mjs')),
  stripModule(read('sdk/components/standard_hardware.mjs')),
  stripModule(read('sdk/components/index.mjs')),
  stripModule(read('sdk/builders.mjs')),
  stripModule(read('sdk/optimize.mjs')),
  stripModule(read('sdk/assembly.mjs')),
  stripModule(read('sdk/poly.mjs')),
  stripModule(read('sdk/stiff.mjs')),
  stripModule(read('sdk/forge.mjs')),
].join('\n\n');

const handlerCode = stripModule(read('workers/mcp/handler.mjs'));
const docsObj = {
  llms: read('llms.txt'),
  skill: read('SKILL.md'),
  types: read('sdk/index.d.ts'),
};

const handlerBundle = `// Generated by scripts/pack_cloudrun_mcp.mjs — do not edit directly.

${sdkCode}

${handlerCode}

const __BF_DOCS__ = ${JSON.stringify(docsObj)};
const __BF_SDK__ = {
  createForge,
  Catalog,
  DIAGNOSTIC_CATALOG,
  ForgeError,
  createDiagnostic,
  serializeForgeError,
  Frame3D,
  Workplane,
  Port,
  pathFillet3D,
  defineComponent,
  definePreset,
  normalizeSourcing,
  computeHardwareBomRollup,
  createComponentRegistry,
  defaultComponentRegistry,
  verifyComponent,
  formatVerifyFailures,
  BUILDER_SCHEMAS,
  buildReview,
  checkDxfClearance,
  diffReports,
  export3MF,
  exportGLB,
  buildSceneManifest,
  patchSpec,
  renderBlueprintSVG,
  renderCutListSVG,
  renderShopMarkdown,
};

export function createHandler({
  polyWasm,
  stiffWasm,
  renderWasm,
  defaultIncludeBlueprintPng = true,
  defaultDetail = 'high',
  workerFreeTier = false,
}) {
  return createMcpWorkerHandler({
    sdk: __BF_SDK__,
    polyWasm,
    stiffWasm,
    renderWasm,
    docs: __BF_DOCS__,
    version: ${JSON.stringify(VERSION)},
    defaultIncludeBlueprintPng,
    defaultDetail,
    workerFreeTier,
  });
}

export default createHandler;
`;

if (/from\s+['"]node:|import\s*\(/.test(handlerBundle)) {
  throw new Error('Cloud Run handler_bundle.mjs contains forbidden node: or dynamic import() reference!');
}
if (/\bAsyncFunction\b|\bnew\s+Function\b|\beval\s*\(/.test(handlerBundle.replace(/\/\/.*$/gm, ''))) {
  throw new Error('Cloud Run handler_bundle.mjs contains forbidden dynamic code evaluation (eval / Function / AsyncFunction)!');
}
if (!handlerBundle.includes('function normalizeCodemodeScript(')) {
  throw new Error('Cloud Run handler_bundle.mjs is missing normalizeCodemodeScript!');
}

writeFileSync(resolve(OUT_DIR, 'handler_bundle.mjs'), handlerBundle, 'utf8');

const distPkg = {
  name: 'blood-forge-cloudrun-mcp',
  version: VERSION,
  type: 'module',
  private: true,
  scripts: {
    start: 'node server.mjs',
  },
};
writeFileSync(resolve(OUT_DIR, 'package.json'), `${JSON.stringify(distPkg, null, 2)}\n`, 'utf8');

const gcloudIgnore = `*
!package.json
!server.mjs
!handler_bundle.mjs
!*.wasm
!*.html
!*.md
!*.txt
!*.json
!*.ts
!assets/
!assets/**
.git/
.env*
node_modules/
`;
writeFileSync(resolve(OUT_DIR, '.gcloudignore'), gcloudIgnore, 'utf8');

console.log(
  `Packed blood-forge-cloudrun-mcp: ${(handlerBundle.length / 1024).toFixed(1)} KB handler + `
  + `${((polySize + stiffSize + renderSize) / 1024).toFixed(1)} KB raw WASM (0 imports, 0 node:/eval, no Dockerfile)`,
);

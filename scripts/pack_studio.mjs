// Single-file bundler for blood-forge All-in-WebGPU Studio.
// Embeds shaken zero-import base64 WASM kernels + SDK + 5 flagship recipes + WebGPU studio
// into docs/index.html (GitHub Pages) and the standalone artifact HTML file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILDER_SCHEMAS } from '../sdk/builders.mjs';
import { VERSION } from '../sdk/version.mjs';
import { checkWasmBudget } from './wasm_budget.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argArtIdx = process.argv.indexOf('--artifact');
const ARTIFACT_OUT = argArtIdx >= 0 ? process.argv[argArtIdx + 1] : '';

function read(rel) {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

const pkgVersion = JSON.parse(read('package.json')).version;
if (pkgVersion !== VERSION) {
  throw new Error(`Version mismatch: package.json (${pkgVersion}) !== sdk/version.mjs (${VERSION})`);
}

function loadWasmB64(rel) {
  const buf = readFileSync(resolve(ROOT, rel));
  const mod = new WebAssembly.Module(buf);
  const imps = WebAssembly.Module.imports(mod);
  if (imps.length !== 0) throw new Error(`${rel} has ${imps.length} imports (expected 0)`);
  return { raw: buf.length, gz: gzipSync(buf, { level: 9 }).length, b64: buf.toString('base64') };
}

function stripModule(src, isRecipe = false) {
  let out = src
    .replace(/^import\s+[\s\S]*?;\s*$/gm, '')
    .replace(/^export\s+\{[^}]*\};?\s*$/gm, '');
  if (isRecipe) {
    out = out
      .replace(/export\s+const\s+meta\b/, 'const meta')
      .replace(/export\s+async\s+function\s+build\b/, 'async function build')
      .replace(/if\s*\(import\.meta\.url[\s\S]*$/, '');
  } else {
    out = out.replace(/^export\s+(?=(?:async\s+)?function|const|class)/gm, '');
  }
  return out;
}

const polyWasm = loadWasmB64('dist/blood_poly.wasm');
const stiffWasm = loadWasmB64('dist/blood_stiff.wasm');
const renderWasm = loadWasmB64('dist/blood_render.wasm');
const totalGzKb = checkWasmBudget(polyWasm.gz + stiffWasm.gz + renderWasm.gz).toFixed(1);
const wasmInfo = `${totalGzKb} KB gz · 0 imports`;

const sdkCode = [
  stripModule(read('sdk/version.mjs')),
  stripModule(read('sdk/diagnostics.mjs')),
  stripModule(read('sdk/wasm_loader.mjs')),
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
  stripModule(read('sdk/codemode.mjs')),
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

const recipeFiles = [
  'examples/01_plastic_enclosure.mjs',
  'examples/02_cement_water_feature.mjs',
  'examples/03_cedar_planter.mjs',
  'examples/04_workshop_bench.mjs',
  'examples/05_trailer_frame.mjs',
];

const recipeBundles = recipeFiles.map((rel, i) => {
  const raw = read(rel);
  const stripped = stripModule(raw, true);
  const editable = raw.replace(/if\s*\(import\.meta\.url[\s\S]*$/, '').trim().replace(/\r\n/g, '\n');
  return `(() => {\n${stripped}\nreturn { meta, build, source: ${JSON.stringify(editable)} };\n})()`;
});

// web/webgpu_studio.js defines a column-major mat4Mul for WebGPU projection/view matrices,
// while sdk/frame3d.mjs defines a row-major mat4Mul for affine CAD transforms.
const studioCode = stripModule(read('web/webgpu_studio.js')).replace(/\bmat4Mul\b/g, '_wsMat4Mul');

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content="Zero-import Blood WASM + WebGPU physical-world CAD, 3D FEA, DFM, 2.5D slicer, and constraint auto-solver for AI agents." />
  <link rel="alternate" type="text/markdown" title="install.md (Agent Self-Install Guide)" href="./install.md" />
  <link rel="alternate" type="text/plain" title="llms.txt (Agent Reference)" href="./llms.txt" />
  <link rel="alternate" type="text/markdown" title="SKILL.md (Agent Skill)" href="./SKILL.md" />
  <link rel="alternate" type="application/json" title="Builder JSON Schemas" href="./builders.json" />
  <title>Blood Forge — Codemode Blood WASM + WebGPU Builder</title>
</head>
<body>
  <div id="app"></div>
  <script type="module">
const __BF_POLY_B64__ = ${JSON.stringify(polyWasm.b64)};
const __BF_STIFF_B64__ = ${JSON.stringify(stiffWasm.b64)};
const __BF_RENDER_B64__ = ${JSON.stringify(renderWasm.b64)};
const __BF_WASM_INFO__ = ${JSON.stringify(wasmInfo)};

${sdkCode}

${studioCode}

const __BF_RECIPES__ = [
${recipeBundles.join(',\n')}
];

(async () => {
  try {
    const forge = await createForge({
      polyWasm: __BF_POLY_B64__,
      stiffWasm: __BF_STIFF_B64__,
      renderWasm: __BF_RENDER_B64__,
    });
    await mountStudio({ forge, recipes: __BF_RECIPES__, wasmInfo: __BF_WASM_INFO__ });
  } catch (e) {
    document.getElementById('app').innerHTML = '<pre style="color:#f87171;padding:24px">' + String(e.stack || e) + '</pre>';
    console.error(e);
  }
})();
  </script>
</body>
</html>
`;

// Guard against literal </script> inside inline JS payload
const scriptCount = (html.match(/<\/script>/gi) || []).length;
if (scriptCount !== 1) throw new Error(`Expected exactly 1 </script>, found ${scriptCount}`);

mkdirSync(resolve(ROOT, 'docs/assets'), { recursive: true });
writeFileSync(resolve(ROOT, 'docs/index.html'), html, 'utf8');
writeFileSync(resolve(ROOT, 'docs/install.md'), read('install.md'), 'utf8');
writeFileSync(resolve(ROOT, 'docs/llms.txt'), read('llms.txt'), 'utf8');
writeFileSync(resolve(ROOT, 'docs/SKILL.md'), read('SKILL.md'), 'utf8');
writeFileSync(resolve(ROOT, 'docs/types.d.ts'), read('sdk/index.d.ts'), 'utf8');
writeFileSync(resolve(ROOT, 'docs/builders.json'), JSON.stringify(BUILDER_SCHEMAS, null, 2) + '\n', 'utf8');
if (ARTIFACT_OUT && existsSync(dirname(ARTIFACT_OUT))) {
  writeFileSync(ARTIFACT_OUT, html, 'utf8');
}
console.log(`Packed Blood Forge Studio: ${(html.length / 1024).toFixed(1)} KB total (WASM: ${polyWasm.raw}+${stiffWasm.raw}+${renderWasm.raw} B raw, ${totalGzKb} KB gzip9, 0 imports)`);
console.log('Published agent docs to docs/: install.md, llms.txt, SKILL.md, types.d.ts, builders.json');

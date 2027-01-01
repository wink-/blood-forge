// Single-file offline bundler for Blood Forge Studio v2 vertical slice.
// Embeds zero-import base64 WASM kernels + SDK + BuildPlan spine + Dog Feeding Station
// + Studio v2 interactive companion & MediaRecorder video engine into one offline HTML file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../sdk/version.mjs';
import { checkWasmBudget } from './wasm_budget.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outIdx = process.argv.indexOf('--out');
const artIdx = process.argv.indexOf('--artifact');
const OUT_PATH = outIdx >= 0 ? resolve(process.argv[outIdx + 1]) : resolve(ROOT, 'out/dog_feeding_station_studio_v2.html');
const ART_PATH = artIdx >= 0 ? resolve(process.argv[artIdx + 1]) : '';

function read(rel) {
  return readFileSync(resolve(ROOT, rel), 'utf8');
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
      .replace(/^export\s+(?=(?:async\s+)?function|const|class)/gm, '')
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
const wasmInfo = `${totalGzKb} KB gz · 0 imports · v${VERSION}`;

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

const dogRecipeCode = `(() => {\n${stripModule(read('examples/06_dog_feeding_station.mjs'), true)}\nreturn { meta, build, SPECIES_PRESETS };\n})()`;
const benchRecipeCode = `(() => {\n${stripModule(read('examples/07_workshop_workbench.mjs'), true)}\nreturn { meta, build };\n})()`;
const liftRecipeCode = `(() => {\n${stripModule(read('examples/08_rack_and_pinion_desk_lift.mjs'), true)}\nreturn { meta, build };\n})()`;
const recipeCode = `const __BF_SV2_RECIPES__ = [\n${dogRecipeCode},\n${benchRecipeCode},\n${liftRecipeCode},\n];`;
const studioV2Code = stripModule(read('web/studio_v2_companion.js'));

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Blood Forge Studio v2 — Interactive CAD & Build Companion</title>
</head>
<body>
  <div id="app"></div>
  <script type="module">
const __BF_POLY_B64__ = ${JSON.stringify(polyWasm.b64)};
const __BF_STIFF_B64__ = ${JSON.stringify(stiffWasm.b64)};
const __BF_RENDER_B64__ = ${JSON.stringify(renderWasm.b64)};
const __BF_WASM_INFO__ = ${JSON.stringify(wasmInfo)};

${sdkCode}

${recipeCode}

${studioV2Code}

(async () => {
  const escErr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (typeof WebAssembly === 'undefined') {
    document.getElementById('app').innerHTML =
      '<div style="min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;background:#0a0f17;color:#ecf2fa;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;box-sizing:border-box">' +
      '<div style="max-width:420px;width:100%;background:#111826;border:1px solid #263349;border-radius:14px;padding:24px;box-shadow:0 12px 32px rgba(0,0,0,0.45);text-align:center">' +
      '<div style="font-size:28px;margin-bottom:8px">🛠️</div>' +
      '<h1 style="margin:0 0 10px;font-size:19px;font-weight:800">Blood Forge Studio v2</h1>' +
      '<p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#93a3bc">' +
      'WebAssembly is disabled in this embedded preview, so the live CAD, FEA &amp; 3D builder cannot run here.' +
      '</p>' +
      '<a href="https://blood-forge-mcp.cloud.run/studio-v2" target="_blank" rel="noopener noreferrer" ' +
      'style="display:inline-block;width:100%;box-sizing:border-box;padding:12px 16px;border-radius:9px;background:#f59e0b;color:#0b0f17;font-weight:800;font-size:14px;text-decoration:none">' +
      'Open Live Studio v2 in Safari / Browser ↗</a>' +
      '<p style="margin:14px 0 0;font-size:11.5px;color:#64748b;word-break:break-all">https://blood-forge-mcp.cloud.run/studio-v2</p>' +
      '</div></div>';
    return;
  }
  try {
    const forge = await createForge({
      polyWasm: __BF_POLY_B64__,
      stiffWasm: __BF_STIFF_B64__,
      renderWasm: __BF_RENDER_B64__,
    });
    await mountStudioV2({
      forge,
      recipes: __BF_SV2_RECIPES__,
      wasmInfo: __BF_WASM_INFO__,
    });
  } catch (e) {
    const detail = (e && typeof e === 'object')
      ? ((e.name || 'Error') + ': ' + (e.message || String(e)) + (e.stack ? '\\n\\n' + e.stack : ''))
      : String(e);
    document.getElementById('app').innerHTML = '<pre style="color:#fb7185;background:#0a0f17;padding:24px;margin:0;min-height:100vh;min-height:100dvh;font-family:monospace;white-space:pre-wrap;word-break:break-word;box-sizing:border-box">' + escErr(detail) + '</pre>';
    console.error(e);
  }
})();
  </script>
</body>
</html>
`;

const scriptCount = (html.match(/<\/script>/gi) || []).length;
if (scriptCount !== 1) throw new Error(`Expected exactly 1 </script>, found ${scriptCount}`);
if (/from\s+['"]node:/.test(html)) throw new Error('Unexpected node: import leaked into offline Studio v2 bundle');

mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, html, 'utf8');
if (ART_PATH && existsSync(dirname(ART_PATH))) {
  writeFileSync(ART_PATH, html, 'utf8');
}
console.log(`Packed Studio v2 (3 projects: Dog Feeder + Workbench + Rack-and-Pinion Desk Lift): ${(html.length / 1024).toFixed(1)} KB total (WASM: ${totalGzKb} KB gz9, 0 imports, 0 node:)`);
if (ART_PATH) console.log(`Artifact written: ${ART_PATH}`);

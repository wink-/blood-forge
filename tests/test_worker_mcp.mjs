import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VERSION } from '../sdk/version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, 'workers/mcp/dist');

console.log('Testing blood-forge-mcp Cloudflare Worker bundle & handler...');

// 1. Bundle and validate worker.mjs static invariants (zero node:, zero eval/AsyncFunction, valid JS syntax).
execFileSync(process.execPath, [resolve(ROOT, 'scripts/bundle_worker_mcp.mjs')], { cwd: ROOT, stdio: 'pipe' });
const workerSrc = readFileSync(resolve(DIST, 'worker.mjs'), 'utf8');
execFileSync(process.execPath, ['--check', resolve(DIST, 'worker.mjs')], { cwd: ROOT, stdio: 'pipe' });
assert.ok(!/from\s+['"]node:|import\s*\(/.test(workerSrc), 'worker.mjs must not contain node: or dynamic import()');
assert.ok(!/\bAsyncFunction\b|\bnew\s+Function\b|\beval\s*\(/.test(workerSrc.replace(/\/\/.*$/gm, '')), 'worker.mjs must not contain dynamic eval/Function');
console.log(`  PASS  worker.mjs bundled & syntax-verified (${(workerSrc.length / 1024).toFixed(1)} KB, 0 node:/eval)`);

// 2. Load and execute the ACTUAL bundled worker.mjs (rewriting only the 3 top static .wasm ES module imports).
const tmpDir = mkdtempSync(join(tmpdir(), 'bf-worker-bundle-'));
try {
  let wasmImportsReplaced = 0;
  const patchedWorkerSrc = workerSrc.replace(
    /^import\s+(polyWasm|stiffWasm|renderWasm)\s+from\s+'\.\/(blood_(?:poly|stiff|render)\.wasm)';$/gm,
    (_, ident, file) => {
      wasmImportsReplaced += 1;
      const wasmPath = JSON.stringify(resolve(DIST, file));
      return `const ${ident} = new WebAssembly.Module(__bfReadFileSync(${wasmPath}));`;
    },
  );
  assert.equal(wasmImportsReplaced, 3, `Expected to rewrite 3 static .wasm imports in worker.mjs, got ${wasmImportsReplaced}`);
  const testEntryPath = join(tmpDir, 'worker.test.mjs');
  writeFileSync(
    testEntryPath,
    `import { readFileSync as __bfReadFileSync } from 'node:fs';\n${patchedWorkerSrc}`,
    'utf8',
  );
  const { default: handler } = await import(pathToFileURL(testEntryPath).href);
  assert.equal(typeof handler?.fetch, 'function', 'Bundled worker.mjs must default-export { fetch }');

const rpc = async (body, headers = {}) => {
  const res = await handler.fetch(new Request('https://blood-forge-mcp.example/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
};

// 3. HTTP routes, CORS, 405, 413, and invalid JSON.
const health = await handler.fetch(new Request('https://blood-forge-mcp.example/health'));
assert.equal(health.status, 200);
const hJson = await health.json();
assert.equal(hJson.ok, true);
assert.equal(hJson.version, VERSION);
assert.equal(hJson.endpoint, '/mcp');
assert.equal(hJson.defaultIncludeBlueprintPng, false);
assert.equal(hJson.defaultDetail, 'fast');
assert.equal(hJson.workerFreeTier, true);

const optRes = await handler.fetch(new Request('https://blood-forge-mcp.example/mcp', { method: 'OPTIONS' }));
assert.equal(optRes.status, 204);
assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');

const getMcp = await handler.fetch(new Request('https://blood-forge-mcp.example/mcp', { method: 'GET' }));
assert.equal(getMcp.status, 405);

const bigBody = JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping', pad: 'x'.repeat(530000) });
const bigRes = await rpc(bigBody);
assert.equal(bigRes.status, 413);

const badJson = await rpc('{not-json');
assert.equal(badJson.status, 400);
assert.equal(badJson.json?.error?.code, -32700);
console.log('  PASS  health, CORS OPTIONS, GET 405, >512 KB 413, malformed JSON -32700');

// 4. Protocol discovery: initialize, 2026-07-28 server/discover, notification 202, resources, prompts, tools/list.
const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
assert.equal(init.status, 200);
assert.equal(init.json.result.serverInfo.version, VERSION);
assert.equal(init.headers.get('MCP-Protocol-Version'), '2025-06-18');

const disc = await rpc({ jsonrpc: '2.0', id: 2, method: 'server/discover' });
assert.equal(disc.status, 200);
assert.equal(disc.json.result.protocolVersion, '2026-07-28');
assert.equal(disc.json.result.tools.length, 8);

const tList = await rpc({ jsonrpc: '2.0', id: 20, method: 'tools/list' }, { 'MCP-Protocol-Version': '2026-07-28' });
assert.equal(tList.status, 200);
assert.equal(tList.headers.get('MCP-Protocol-Version'), '2026-07-28');
assert.equal(tList.json.result.tools.length, 8);
const designTool = tList.json.result.tools.find((t) => t.name === 'design');
assert.equal(designTool.inputSchema.properties.includeBlueprintPng.default, false);
assert.equal(designTool.inputSchema.properties.detail.default, 'fast');
assert.ok(designTool.inputSchema.properties.layerHeightMm && designTool.inputSchema.properties.autoOrient);

const notif = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
assert.equal(notif.status, 202);

const resList = await rpc({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
assert.ok(resList.json.result.resources.some((r) => r.uri === 'blood-forge://builders.json'));
const resRead = await rpc({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'blood-forge://builders.json' } });
assert.ok(JSON.parse(resRead.json.result.contents[0].text).builders.planter);
const pGet = await rpc({ jsonrpc: '2.0', id: 5, method: 'prompts/get', params: { name: 'design-physical-object', arguments: { goal: 'strawberry planter' } } });
assert.ok(pGet.json.result.messages[0].content.text.includes('strawberry planter'));
console.log('  PASS  initialize, server/discover (2026-07-28), notification 202, resources, prompts');

// 5. Tool calls: catalog, design (with goals + PNG), patch_design, optimize_design, inspect_spec, diff_builds, export_inline.
const cat = await rpc({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'get_catalog', arguments: {} } });
const catObj = JSON.parse(cat.json.result.content[0].text);
assert.ok(catObj.fasteners?.m3 && catObj.sections?.shs_1x1x0083);

const planterSpec = {
  kind: 'planter',
  title: 'Worker Strawberry Planter',
  length: '34 in',
  width: '11 in',
  height: '12 in',
  postSection: 'cedar_picket',
  slatSection: 'cedar_picket',
  drainSection: 'cedar_picket',
  capSection: 'none',
  stockLen: '6 ft',
  legClearance: 0,
  slatGap: 2,
};
const des = await rpc({
  jsonrpc: '2.0',
  id: 11,
  method: 'tools/call',
  params: { name: 'design', arguments: { spec: planterSpec, goals: { minSafetyFactor: 2.0 }, includeBlueprintPng: true, detail: 'fast' } },
});
const desJson = JSON.parse(des.json.result.content[0].text);
assert.equal(desJson.ok, true);
assert.equal(desJson.review.readyToShip, true);
assert.equal(des.json.result.content[1].mimeType, 'image/png');
assert.ok(des.json.result.content[1].data.length > 1000);

const patched = await rpc({
  jsonrpc: '2.0',
  id: 12,
  method: 'tools/call',
  params: { name: 'patch_design', arguments: { spec: planterSpec, patch: { length: '40 in' }, goals: { minSafetyFactor: 2.0 }, includeBlueprintPng: false } },
});
const patchedJson = JSON.parse(patched.json.result.content[0].text);
assert.equal(patchedJson.ok, true);
assert.ok(patchedJson.diff);

const opt = await rpc({
  jsonrpc: '2.0',
  id: 13,
  method: 'tools/call',
  params: { name: 'optimize_design', arguments: { spec: planterSpec, goals: { minSafetyFactor: 2.0 }, search: { stockLen: ['6 ft', '8 ft'] }, objective: 'sticks' } },
});
const optJson = JSON.parse(opt.json.result.content[0].text);
assert.equal(optJson.metAllConstraints, true);

const inspView = await rpc({
  jsonrpc: '2.0',
  id: 14,
  method: 'tools/call',
  params: { name: 'inspect_spec', arguments: { spec: planterSpec, section: 'view', view: 'iso', explodePct: 40, callouts: true, detail: 'fast' } },
});
assert.equal(inspView.json.result.content[0].mimeType, 'image/png');

const inspCut = await rpc({
  jsonrpc: '2.0',
  id: 15,
  method: 'tools/call',
  params: { name: 'inspect_spec', arguments: { spec: planterSpec, section: 'cutlist', format: 'svg' } },
});
assert.ok(inspCut.json.result.content[0].text.includes('<svg'));

const exp = await rpc({
  jsonrpc: '2.0',
  id: 16,
  method: 'tools/call',
  params: { name: 'export_inline', arguments: { spec: planterSpec, cutListSvg: true, shopMarkdown: true, threeMf: true } },
});
const expJson = JSON.parse(exp.json.result.content[0].text);
assert.ok(expJson.artifacts.cutListSvg.includes('<svg'));
assert.ok(expJson.artifacts.shopMarkdown.includes('Engineering Metrics'));
assert.ok(expJson.artifacts.threeMfBase64.length > 500);

const diff = await rpc({
  jsonrpc: '2.0',
  id: 17,
  method: 'tools/call',
  params: { name: 'diff_builds', arguments: { beforeSpec: planterSpec, afterSpec: { ...planterSpec, length: '42 in' } } },
});
const diffObj = JSON.parse(diff.json.result.content[0].text);
assert.ok(diffObj.metricsDelta && diffObj.cutListDelta, `Expected metricsDelta and cutListDelta in diff_builds: ${JSON.stringify(diffObj)}`);
console.log('  PASS  get_catalog, design, patch_design, optimize_design, inspect_spec (explode+callouts & cutlist SVG), export_inline, diff_builds');

const cube = { kind: 'assembly', domain: '3d_print', parts: [{ name: 'cube', shape: 'box', sx: 60, sy: 60, sz: 60 }] };
for (const [i, goals] of [{ zeroUndercuts: true }, { maxFilamentG: 100 }].entries()) {
  const response = await rpc({
    jsonrpc: '2.0', id: 190 + i, method: 'tools/call',
    params: { name: 'export_inline', arguments: {
      spec: cube, goals, infillPct: 100, reportJson: true, shopMarkdown: true, sceneManifest: true,
    } },
  });
  const { review, artifacts } = JSON.parse(response.json.result.content[0].text);
  assert.equal(review.readyToShip, false);
  assert.deepEqual(artifacts.reportJson.review, review);
  assert.equal(artifacts.sceneManifest.ready_to_ship, false);
  assert.match(artifacts.shopMarkdown, /NEEDS CHANGES/);
  if (goals.maxFilamentG) assert.ok(artifacts.reportJson.slice.massG.total > 100);
}
console.log('  PASS  Remote export review parity');

// 6. Free-tier hardening: get_docs unknown-key rejection, optimize_design cap, patch_design beforeReport fast-path, and repeated-call reuse.
const badDoc = await rpc({ jsonrpc: '2.0', id: 201, method: 'tools/call', params: { name: 'get_docs', arguments: { doc: 'builders' } } });
assert.equal(badDoc.json.result.isError, true, 'get_docs must reject unknown argument keys');
assert.ok(badDoc.json.result.content[0].text.includes('Unknown argument(s) [doc]'));

const encSpec = {
  kind: 'enclosure',
  title: 'Worker Reuse Enclosure',
  length: 100,
  width: 72,
  height: 30,
  wall: 2.6,
  floor: 2.6,
  cornerR: 4,
  edgeChamfer: 1.0,
  mountingEars: true,
  lidType: 'flat',
  lidThickness: 3.4,
  bossScrew: 'M3',
  bossInsert: true,
  bossMode: 'lid',
  lidCounterbore: true,
};
const encDesDefault = await rpc({ jsonrpc: '2.0', id: 202, method: 'tools/call', params: { name: 'design', arguments: { spec: encSpec, goals: { zeroWarnings: true } } } });
assert.notEqual(encDesDefault.json.result.isError, true);
assert.equal(encDesDefault.json.result.content.length, 1, 'Free-tier Worker design must omit blueprint PNG by default');
const encReport = JSON.parse(encDesDefault.json.result.content[0].text);
assert.equal(encReport.ok, true);

const encDesPng = await rpc({
  jsonrpc: '2.0',
  id: 2021,
  method: 'tools/call',
  params: {
    name: 'design',
    arguments: { spec: encSpec, goals: { zeroWarnings: true, maxPrintTimeMin: 600 }, layerHeightMm: 0.28, infillPct: 20, includeBlueprintPng: true },
  },
});
assert.notEqual(encDesPng.json.result.isError, true);
const encReportSliced = JSON.parse(encDesPng.json.result.content[0].text);
assert.equal(encDesPng.json.result.content[1].mimeType, 'image/png');
assert.ok(encReportSliced.slice, 'Expected slice summary persisted when slice goals are evaluated');
assert.equal(encReportSliced.slice.layerHeightMm, 0.28);
assert.equal(encReportSliced.slice.infillPct, 20);

const encSlice = await rpc({ jsonrpc: '2.0', id: 2022, method: 'tools/call', params: { name: 'inspect_spec', arguments: { spec: encSpec, section: 'slice', format: 'json' } } });
assert.notEqual(encSlice.json.result.isError, true);
assert.equal(JSON.parse(encSlice.json.result.content[0].text).autoOriented, true, 'inspect_spec section=slice must default autoOrient: true');

const encFastPatch = await rpc({
  jsonrpc: '2.0',
  id: 203,
  method: 'tools/call',
  params: {
    name: 'patch_design',
    arguments: { spec: encSpec, beforeReport: encReportSliced, patch: { wall: 2.8 }, goals: { zeroWarnings: true, maxPrintTimeMin: 600 }, layerHeightMm: 0.28, infillPct: 20, includeBlueprintPng: false },
  },
});
assert.notEqual(encFastPatch.json.result.isError, true);
const encFastPatchJson = JSON.parse(encFastPatch.json.result.content[0].text);
assert.equal(encFastPatchJson.ok, true);
assert.ok(encFastPatchJson.diff?.metricsDelta, 'patch_design with beforeReport must return diff');
assert.ok(encFastPatchJson.diff?.sliceDelta, 'patch_design with sliced beforeReport must return sliceDelta');

for (const goals of [undefined, {}]) {
  const response = await rpc({
    jsonrpc: '2.0', id: 2031, method: 'tools/call', params: {
      name: 'patch_design', arguments: {
        spec: encSpec, patch: {}, beforeReport: encReportSliced, goals, includeBlueprintPng: false,
      },
    },
  });
  const { review, diff } = JSON.parse(response.json.result.content[0].text);
  assert.deepEqual(review.goals, goals ?? encReportSliced.review.goals);
  if (goals) {
    assert.deepEqual(review.originalBrief.goals, encReportSliced.review.goals);
    assert.deepEqual(diff.goalChanges.map(c => c.kind), ['removed', 'removed']);
  } else {
    assert.deepEqual(diff.thresholdChanged, []);
  }
}

const encOpt = await rpc({
  jsonrpc: '2.0',
  id: 204,
  method: 'tools/call',
  params: { name: 'optimize_design', arguments: { spec: encSpec, goals: { zeroWarnings: true }, search: { wall: [2.4, 2.6] }, maxEvaluations: 80 } },
});
assert.notEqual(encOpt.json.result.isError, true);
const encOptJson = JSON.parse(encOpt.json.result.content[0].text);
assert.ok(encOptJson.iterations <= 20, `Heavy CSG optimize must clamp to <= 20, got ${encOptJson.iterations}`);
assert.ok((encOptJson.warnings || []).some((w) => w.includes('capped optimization at 20')), 'Expected free-tier cap warning');

// 12 consecutive mixed enclosure calls confirming flat isolate memory reuse (zero OOM/error).
for (let i = 0; i < 12; i++) {
  const stepTool = i % 3 === 0 ? 'design' : (i % 3 === 1 ? 'inspect_spec' : 'export_inline');
  const stepArgs = stepTool === 'design'
    ? { spec: encSpec, includeBlueprintPng: i % 2 === 0 }
    : (stepTool === 'inspect_spec' ? { spec: encSpec, section: 'layer', layerY: 0.2 } : { spec: encSpec, shopMarkdown: true, threeMf: true });
  const r = await rpc({ jsonrpc: '2.0', id: 210 + i, method: 'tools/call', params: { name: stepTool, arguments: stepArgs } });
  assert.equal(r.status, 200, `Repeated call #${i + 1} (${stepTool}) failed with HTTP ${r.status}`);
  assert.notEqual(r.json.result.isError, true, `Repeated call #${i + 1} (${stepTool}) returned error: ${r.json.result.content?.[0]?.text}`);
}
console.log('  PASS  get_docs validation, optimize_design free-tier cap, patch_design beforeReport fast-path, 12x isolate-reuse loop');

console.log('\nALL Cloudflare Workers remote MCP tests PASSED');
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

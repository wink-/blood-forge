import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../sdk/version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, 'servers/cloudrun-mcp/dist');

function getFreePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close((err) => (err ? rej(err) : res(addr.port)));
    });
  });
}

async function waitForHealth(baseUrl, child, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Cloud Run MCP server exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return await res.json();
    } catch {
      // Wait for server socket
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for Cloud Run MCP server at ${baseUrl}/health`);
}

function buildHitchCarrier32Spec() {
  const nodes = {
    H0: [-400, 0, 0],
    H1: [-200, 0, 0],
    F0: [0, 0, -750],
    F1: [0, 0, -375],
    F2: [0, 0, 0],
    F3: [0, 0, 375],
    F4: [0, 0, 750],
    B0: [600, 0, -750],
    B1: [600, 0, -375],
    B2: [600, 0, 0],
    B3: [600, 0, 375],
    B4: [600, 0, 750],
    TF0: [0, 180, -750],
    TF4: [0, 180, 750],
    TB0: [600, 180, -750],
    TB2: [600, 180, 0],
    TB4: [600, 180, 750],
  };
  const pairs = [
    ['shank_root', 'H0', 'H1'],
    ['shank_neck', 'H1', 'F2'],
    ['gusset_in_L', 'H1', 'F1'],
    ['gusset_in_R', 'H1', 'F3'],
    ['gusset_out_L', 'H1', 'F0'],
    ['gusset_out_R', 'H1', 'F4'],
    ['front_0', 'F0', 'F1'],
    ['front_1', 'F1', 'F2'],
    ['front_2', 'F2', 'F3'],
    ['front_3', 'F3', 'F4'],
    ['back_0', 'B0', 'B1'],
    ['back_1', 'B1', 'B2'],
    ['back_2', 'B2', 'B3'],
    ['back_3', 'B3', 'B4'],
    ['cross_0', 'F0', 'B0'],
    ['cross_1', 'F1', 'B1'],
    ['cross_2', 'F2', 'B2'],
    ['cross_3', 'F3', 'B3'],
    ['cross_4', 'F4', 'B4'],
    ['diag_L', 'F1', 'B2'],
    ['diag_R', 'F3', 'B2'],
    ['post_F0', 'F0', 'TF0'],
    ['post_F4', 'F4', 'TF4'],
    ['post_B0', 'B0', 'TB0'],
    ['post_B2', 'B2', 'TB2'],
    ['post_B4', 'B4', 'TB4'],
    ['top_side_L', 'TF0', 'TB0'],
    ['top_side_R', 'TF4', 'TB4'],
    ['top_back_L', 'TB0', 'TB2'],
    ['top_back_R', 'TB2', 'TB4'],
    ['knee_L', 'TF0', 'F1'],
    ['knee_R', 'TF4', 'F3'],
  ];
  assert.equal(pairs.length, 32, 'Frame fixture must have exactly 32 members');
  return {
    kind: 'frame',
    title: '32-Member 3-Combo Hitch Cargo Carrier',
    material: 'steel_a36',
    section: 'rhs_2x3x0120',
    nodes,
    supports: { H0: 'fixed' },
    members: pairs.map(([name, ni, nj]) => ({ name, ni, nj })),
    loads: [
      { kind: 'nodal', target: 'F1', dir: 'FY', mag: -120, caseName: 'Cargo' },
      { kind: 'nodal', target: 'F2', dir: 'FY', mag: -120, caseName: 'Cargo' },
      { kind: 'nodal', target: 'F3', dir: 'FY', mag: -120, caseName: 'Cargo' },
      { kind: 'nodal', target: 'B1', dir: 'FY', mag: -120, caseName: 'Cargo' },
      { kind: 'nodal', target: 'B2', dir: 'FY', mag: -120, caseName: 'Cargo' },
      { kind: 'nodal', target: 'B3', dir: 'FY', mag: -120, caseName: 'Cargo' },
      { kind: 'nodal', target: 'B0', dir: 'FY', mag: -100, caseName: 'Bump' },
      { kind: 'nodal', target: 'B2', dir: 'FY', mag: -100, caseName: 'Bump' },
      { kind: 'nodal', target: 'B4', dir: 'FY', mag: -100, caseName: 'Bump' },
      { kind: 'nodal', target: 'TB0', dir: 'FZ', mag: 80, caseName: 'Lateral' },
      { kind: 'nodal', target: 'TB2', dir: 'FZ', mag: 80, caseName: 'Lateral' },
      { kind: 'nodal', target: 'TB4', dir: 'FZ', mag: 80, caseName: 'Lateral' },
    ],
    combos: [
      { name: 'Static', factors: { Cargo: 1.0 } },
      { name: 'Bump', factors: { Cargo: 1.5, Bump: 1.0 } },
      { name: 'Lateral', factors: { Cargo: 1.0, Lateral: 1.25 } },
    ],
    joints: [
      { label: 'shank_root_weld', type: 'weld', member: 'shank_root', end: 'i', legMm: 3, pattern: 'all_around' },
      { label: 'shank_neck_weld', type: 'weld', member: 'shank_neck', end: 'j', legMm: 3, pattern: 'all_around' },
    ],
    stockLen: '20 ft',
    minSafetyFactor: 1.5,
  };
}

function assertPngBase64(b64, label) {
  assert.ok(typeof b64 === 'string' && b64.length > 2000, `${label}: expected substantial base64 PNG`);
  const buf = Buffer.from(b64, 'base64');
  assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${label}: invalid PNG magic bytes`);
  return buf.byteLength;
}

console.log('Testing blood-forge-cloudrun-mcp bundle & live HTTP E2E...');

// 1. Pack Cloud Run dist/ and verify zero-dep, zero-Dockerfile, zero-import invariants.
execFileSync(process.execPath, [resolve(ROOT, 'scripts/pack_cloudrun_mcp.mjs')], { cwd: ROOT, stdio: 'pipe' });
for (const file of ['server.mjs', 'handler_bundle.mjs', 'package.json', '.gcloudignore', 'blood_poly.wasm', 'blood_stiff.wasm', 'blood_render.wasm']) {
  assert.ok(existsSync(resolve(DIST, file)), `Missing dist/${file}`);
}
assert.ok(!existsSync(resolve(DIST, 'Dockerfile')), 'Cloud Run dist/ must not contain a Dockerfile');
assert.ok(!existsSync(resolve(ROOT, 'servers/cloudrun-mcp/Dockerfile')), 'servers/cloudrun-mcp/ must not contain a Dockerfile');
const distPkg = JSON.parse(readFileSync(resolve(DIST, 'package.json'), 'utf8'));
assert.equal(distPkg.name, 'blood-forge-cloudrun-mcp');
assert.equal(distPkg.version, VERSION);
assert.equal(distPkg.type, 'module');
assert.equal(distPkg.scripts.start, 'node server.mjs');
assert.equal(distPkg.dependencies, undefined);
const handlerSrc = readFileSync(resolve(DIST, 'handler_bundle.mjs'), 'utf8');
assert.ok(!/from\s+['"]node:|import\s*\(/.test(handlerSrc), 'handler_bundle.mjs must not import node: or dynamic import()');
for (const w of ['blood_poly.wasm', 'blood_stiff.wasm', 'blood_render.wasm']) {
  const mod = new WebAssembly.Module(readFileSync(resolve(DIST, w)));
  assert.equal(WebAssembly.Module.imports(mod).length, 0, `${w} must have 0 imports`);
}
execFileSync(process.execPath, ['--check', resolve(DIST, 'server.mjs')], { cwd: ROOT, stdio: 'pipe' });
execFileSync(process.execPath, ['--check', resolve(DIST, 'handler_bundle.mjs')], { cwd: ROOT, stdio: 'pipe' });
console.log('  PASS  pack_cloudrun_mcp.mjs produced zero-dep dist/ (0 imports, 0 node:/eval, no Dockerfile)');

// 2. Spawn dist/server.mjs on an ephemeral port and test HTTP + both heavy blind-eval flows.
const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const serverLogs = [];
const child = spawn(process.execPath, [resolve(DIST, 'server.mjs')], {
  cwd: DIST,
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (chunk) => serverLogs.push(chunk.toString('utf8')));
child.stderr.on('data', (chunk) => serverLogs.push(chunk.toString('utf8')));

const rpc = async (body, headers = {}) => {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
};

try {
  // Health, CORS, 405, 413, malformed JSON
  const health = await waitForHealth(baseUrl, child);
  assert.equal(health.ok, true);
  assert.equal(health.version, VERSION);
  assert.equal(health.defaultIncludeBlueprintPng, true);
  assert.equal(health.defaultDetail, 'high');
  assert.equal(health.workerFreeTier, false);

  const rootRes = await fetch(`${baseUrl}/`);
  assert.equal(rootRes.status, 200);
  const optRes = await fetch(`${baseUrl}/mcp`, { method: 'OPTIONS' });
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');
  const delRes = await fetch(`${baseUrl}/mcp`, { method: 'DELETE' });
  assert.equal(delRes.status, 204);
  const getMcp = await fetch(`${baseUrl}/mcp`);
  assert.equal(getMcp.status, 405);

  const sv2Res = await fetch(`${baseUrl}/studio-v2`);
  assert.equal(sv2Res.status, 200);
  assert.ok((sv2Res.headers.get('content-type') || '').includes('text/html'), 'Expected text/html on /studio-v2');
  const sv2Html = await sv2Res.text();
  assert.ok(sv2Html.includes('<title>Blood Forge Studio v2 — Interactive CAD & Build Companion</title>'), 'Expected Studio v2 title');
  const sv1Res = await fetch(`${baseUrl}/studio`);
  assert.equal(sv1Res.status, 200);
  assert.ok((sv1Res.headers.get('content-type') || '').includes('text/html'), 'Expected text/html on /studio');
  const startRes = await fetch(`${baseUrl}/start`);
  assert.equal(startRes.status, 200);
  assert.ok((startRes.headers.get('content-type') || '').includes('text/html'), 'Expected text/html on /start');
  assert.ok((await startRes.text()).includes('Quick-Start &amp; Prompt Hub'), 'Expected start.html title');
  for (const docPath of ['/llms.txt', '/install.md', '/studio/llms.txt']) {
    const docRes = await fetch(`${baseUrl}${docPath}`);
    assert.equal(docRes.status, 200, `Expected 200 on ${docPath}`);
    assert.ok((await docRes.text()).length > 200, `Expected non-empty content on ${docPath}`);
  }
  const assetRes = await fetch(`${baseUrl}/assets/hero-bench.png`);
  assert.equal(assetRes.status, 200, 'Expected 200 on /assets/hero-bench.png');
  assert.equal(assetRes.headers.get('content-type'), 'image/png');
  const assetBytes = Buffer.from(await assetRes.arrayBuffer());
  assert.deepEqual([...assetBytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'Expected PNG magic bytes');
  const travRes = await fetch(`${baseUrl}/assets/%2e%2e%2fserver.mjs`);
  assert.equal(travRes.status, 404, 'Expected path traversal blocked on /assets/');
  const badHostStatus = await new Promise((resP, rejP) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.write('GET /health HTTP/1.1\r\nHost: bad host:!!\r\nConnection: close\r\n\r\n');
    });
    let raw = '';
    sock.on('data', (c) => { raw += c.toString('utf8'); });
    sock.on('end', () => resP(raw.split('\r\n')[0]));
    sock.on('error', rejP);
  });
  assert.ok(badHostStatus.includes('400'), `Expected HTTP 400 on malformed Host header, got: ${badHostStatus}`);

  const bigRes = await rpc(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping', pad: 'x'.repeat(530000) }));
  assert.equal(bigRes.status, 413);
  const badJson = await rpc('{broken');
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json?.error?.code, -32700);
  console.log('  PASS  /health, /, /start, /studio-v2, /studio, docs, /assets/, traversal 404, bad Host 400, OPTIONS, DELETE, GET 405, >512 KB 413, malformed JSON');

  // initialize + tools/list
  const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.status, 200);
  assert.equal(init.json.result.serverInfo.version, VERSION);

  const tList = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(tList.status, 200);
  const tools = tList.json.result.tools;
  assert.equal(tools.length, 8);
  const designTool = tools.find((t) => t.name === 'design');
  const patchTool = tools.find((t) => t.name === 'patch_design');
  const optTool = tools.find((t) => t.name === 'optimize_design');
  assert.equal(designTool.inputSchema.properties.includeBlueprintPng.default, true);
  assert.equal(designTool.inputSchema.properties.detail.default, 'high');
  assert.equal(optTool.inputSchema.properties.maxEvaluations.default, 80);
  for (const k of ['layerHeightMm', 'nozzleWidthMm', 'wallLoops', 'infillPct', 'printSpeedMmS', 'autoOrient']) {
    assert.ok(designTool.inputSchema.properties[k], `design missing ${k}`);
    assert.ok(patchTool.inputSchema.properties[k], `patch_design missing ${k}`);
    assert.ok(optTool.inputSchema.properties[k], `optimize_design missing ${k}`);
  }
  console.log('  PASS  initialize & tools/list schemas verified (high-res PNG default, maxEvaluations=80, slicer params)');

  // Flow 1: Pi Zero enclosure w/ bossMode: 'lid', edgeChamfer: 1.0, mountingEars: true
  const piZeroSpec = {
    kind: 'enclosure',
    title: 'Pi Zero W Field Enclosure',
    length: 76,
    width: 42,
    height: 22,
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
    cutouts: [
      { face: 'front', type: 'rect', x: -12, y: 8, w: 12, h: 6 },
      { face: 'front', type: 'rect', x: 10, y: 8, w: 10, h: 6 },
    ],
  };

  const piDes = await rpc({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'design',
      arguments: {
        spec: piZeroSpec,
        goals: { zeroInterference: true, maxPrintTimeMin: 600 },
        layerHeightMm: 0.28,
        infillPct: 20,
      },
    },
  });
  assert.equal(piDes.status, 200);
  assert.notEqual(piDes.json.result.isError, true, piDes.json.result.content?.[0]?.text);
  const piReport = JSON.parse(piDes.json.result.content[0].text);
  assert.equal(piReport.ok, true);
  assert.ok(piReport.slice, 'Expected slice summary persisted on design report when goals trigger slicing');
  assert.equal(piReport.slice.layerHeightMm, 0.28);
  assert.equal(piReport.slice.infillPct, 20);
  const piPngBytes = assertPngBase64(piDes.json.result.content[1]?.data, 'Pi Zero default high-res PNG');

  const piSlice = await rpc({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'inspect_spec', arguments: { spec: piZeroSpec, section: 'slice', format: 'json' } },
  });
  assert.equal(piSlice.status, 200);
  const piSliceJson = JSON.parse(piSlice.json.result.content[0].text);
  assert.equal(piSliceJson.autoOriented, true, 'inspect_spec section=slice must default autoOrient: true');

  const piPatch = await rpc({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: {
      name: 'patch_design',
      arguments: {
        spec: piZeroSpec,
        beforeReport: piReport,
        patch: { wall: 2.8 },
        goals: { zeroInterference: true, maxPrintTimeMin: 600 },
        layerHeightMm: 0.28,
        infillPct: 20,
        includeBlueprintPng: false,
      },
    },
  });
  assert.equal(piPatch.status, 200);
  assert.notEqual(piPatch.json.result.isError, true, piPatch.json.result.content?.[0]?.text);
  const piPatchJson = JSON.parse(piPatch.json.result.content[0].text);
  assert.equal(piPatchJson.ok, true);
  assert.ok(piPatchJson.diff?.sliceDelta, 'Expected diff.sliceDelta on patch_design');

  const piOpt = await rpc({
    jsonrpc: '2.0',
    id: 13,
    method: 'tools/call',
    params: {
      name: 'optimize_design',
      arguments: {
        spec: piZeroSpec,
        goals: { zeroInterference: true, maxPrintTimeMin: 600 },
        search: { wall: [2.4, 2.6, 2.8] },
        objective: 'mass',
        maxEvaluations: 40,
        layerHeightMm: 0.28,
        infillPct: 20,
      },
    },
  });
  assert.equal(piOpt.status, 200);
  assert.notEqual(piOpt.json.result.isError, true, piOpt.json.result.content?.[0]?.text);
  const piOptJson = JSON.parse(piOpt.json.result.content[0].text);
  assert.equal(
    piOptJson.metAllConstraints,
    true,
    `Pi Zero optimize failed constraints: checks=${JSON.stringify(piOptJson.constraintChecks)} warnings=${JSON.stringify(piOptJson.warnings)} reportWarnings=${JSON.stringify(piOptJson.report?.warnings)}`,
  );
  assert.ok(!(piOptJson.warnings || []).some((w) => w.includes('free-tier Worker')), 'Cloud Run must not apply free-tier Worker cap');
  assertPngBase64(piOpt.json.result.content[1]?.data, 'Pi Zero optimize default PNG');

  const piExp = await rpc({
    jsonrpc: '2.0',
    id: 14,
    method: 'tools/call',
    params: { name: 'export_inline', arguments: { spec: piZeroSpec, threeMf: true, shopMarkdown: true } },
  });
  assert.equal(piExp.status, 200);
  const piExpJson = JSON.parse(piExp.json.result.content[0].text);
  const mfBuf = Buffer.from(piExpJson.artifacts.threeMfBase64, 'base64');
  assert.deepEqual([...mfBuf.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04], '3MF must be a valid ZIP archive');
  assert.ok(piExpJson.artifacts.shopMarkdown.includes('Engineering Metrics'), 'README_SHOP.md missing Engineering Metrics');
  console.log(`  PASS  Flow 1: Pi Zero enclosure (PNG ${(piPngBytes / 1024).toFixed(1)} KB, sliceDelta, optimize, 3MF ${(mfBuf.byteLength / 1024).toFixed(1)} KB, README_SHOP.md)`);

  // Flow 2: 32-member 3-combo frame/hitch carrier
  const carrierSpec = buildHitchCarrier32Spec();
  const cDes = await rpc({
    jsonrpc: '2.0',
    id: 20,
    method: 'tools/call',
    params: {
      name: 'design',
      arguments: {
        spec: carrierSpec,
        goals: { minSafetyFactor: 1.5, minJointSF: 1.5 },
      },
    },
  });
  assert.equal(cDes.status, 200);
  assert.notEqual(cDes.json.result.isError, true, cDes.json.result.content?.[0]?.text);
  const cReport = JSON.parse(cDes.json.result.content[0].text);
  assert.equal(cReport.ok, true, `carrier ok=false: warnings=${JSON.stringify(cReport.warnings)} feaSummary=${JSON.stringify(cReport.feaSummary)} feaJoints=${JSON.stringify(cReport.feaJoints?.summary)} feaWarnings=${JSON.stringify(cReport.feaWarnings)}`);
  assert.equal(cReport.feaOk, true, `carrier feaOk=false: ${JSON.stringify(cReport.feaWarnings)}`);
  assert.equal(cReport.feaEnvelopes?.combos?.length, 3, 'Expected 3 FEA load combos');
  assertPngBase64(cDes.json.result.content[1]?.data, '32-member carrier default high-res PNG');

  const cFeaView = await rpc({
    jsonrpc: '2.0',
    id: 21,
    method: 'tools/call',
    params: { name: 'inspect_spec', arguments: { spec: carrierSpec, section: 'view', view: 'iso', colorBy: 'fea' } },
  });
  assert.equal(cFeaView.status, 200);
  assertPngBase64(cFeaView.json.result.content[0]?.data, '32-member carrier FEA PNG');

  const cExpView = await rpc({
    jsonrpc: '2.0',
    id: 22,
    method: 'tools/call',
    params: { name: 'inspect_spec', arguments: { spec: carrierSpec, section: 'view', view: 'iso', explodePct: 35, callouts: true } },
  });
  assert.equal(cExpView.status, 200);
  assertPngBase64(cExpView.json.result.content[0]?.data, '32-member carrier exploded PNG');

  const cOpt = await rpc({
    jsonrpc: '2.0',
    id: 23,
    method: 'tools/call',
    params: {
      name: 'optimize_design',
      arguments: {
        spec: carrierSpec,
        goals: { minSafetyFactor: 1.5, minJointSF: 1.5 },
        search: { section: ['shs_1_5x1_5x0120', 'shs_2x2x0120', 'rhs_2x3x0120', 'rhs_2x4x0120'] },
        objective: 'mass',
        maxEvaluations: 60,
        includeBlueprintPng: false,
      },
    },
  });
  assert.equal(cOpt.status, 200);
  assert.notEqual(cOpt.json.result.isError, true, cOpt.json.result.content?.[0]?.text);
  const cOptJson = JSON.parse(cOpt.json.result.content[0].text);
  assert.ok(!(cOptJson.warnings || []).some((w) => w.includes('free-tier Worker')), 'Cloud Run must not apply free-tier Worker cap');
  assert.equal(cOptJson.metAllConstraints, true, `Expected carrier optimization to meet constraints: ${JSON.stringify(cOptJson.constraintChecks)}`);
  assert.equal(cOpt.json.result.content.length, 1, 'includeBlueprintPng: false must omit PNG');

  const cCut = await rpc({
    jsonrpc: '2.0',
    id: 24,
    method: 'tools/call',
    params: { name: 'inspect_spec', arguments: { spec: carrierSpec, section: 'cutlist', format: 'svg' } },
  });
  assert.equal(cCut.status, 200);
  assert.ok(cCut.json.result.content[0].text.includes('<svg'), 'Expected cutlist SVG');
  console.log('  PASS  Flow 2: 32-member 3-combo frame/hitch carrier (FEA PNG, exploded PNG, optimize, cutlist SVG)');

  console.log('\nALL Cloud Run MCP server E2E tests PASSED');
} catch (err) {
  console.error('Server logs:\n' + serverLogs.join(''));
  throw err;
} finally {
  if (child.exitCode === null) {
    const exited = new Promise((res) => child.once('exit', res));
    child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3000);
    timer.unref();
    await exited;
    clearTimeout(timer);
  }
}

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DIAGNOSTIC_CATALOG,
  ForgeError,
  appendReportDiagnostic,
  buildReview,
  createDiagnostic,
  createForge,
  diffReports,
  patchSpec,
  pushDiagnostic,
  serializeForgeError,
} from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI_BIN = resolve(ROOT, 'bin/blood-forge.mjs');
const MCP_BIN = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const WORKER_DIST = resolve(ROOT, 'workers/mcp/dist');
const CLOUDRUN_DIST = resolve(ROOT, 'servers/cloudrun-mcp/dist');

const VALID_DOMAINS = new Set(['input', 'geometry', 'pose', 'fea', 'joint', 'dfm', 'balance', 'runtime']);
const VALID_SEVERITIES = new Set(['input_error', 'blocker', 'warning', 'info']);

function makeMdfPocketSpec(mat = 'mdf') {
  return {
    kind: 'frame',
    title: 'Pocket Joint Parity Frame',
    nodes: {
      A: [0, 0, 0],
      B: [0, 600, 0],
      C: [600, 600, 0],
      D: [600, 0, 0],
    },
    supports: { A: 'fixed', D: 'fixed' },
    material: mat,
    section: 'lumber_2x4',
    members: [
      { name: 'leg_L', ni: 'A', nj: 'B' },
      { name: 'rail', ni: 'B', nj: 'C' },
      { name: 'leg_R', ni: 'C', nj: 'D' },
    ],
    loads: [
      { kind: 'memberDist', target: 'rail', dir: 'FY', w1: -0.25, w2: -0.25, caseName: 'Live' },
    ],
    combo: { Live: 1.0 },
    joints: [
      { label: 'rail_L', type: 'pocket_screw', fastener: 'pocket_screw_coarse', member: 'rail', end: 'i', count: 2, stockThickMm: 38.1 },
    ],
  };
}

function runCliExpectFail(cliArgs) {
  try {
    execFileSync(process.execPath, [CLI_BIN, ...cliArgs], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.fail(`Expected CLI failure for args: ${cliArgs.join(' ')}`);
  } catch (err) {
    assert.equal(err.status, 1);
    return JSON.parse(err.stdout);
  }
}

async function runStdioMcpCall(requests) {
  const proc = spawn(process.execPath, [MCP_BIN], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = readline.createInterface({ input: proc.stdout });
  const responses = new Map();
  let resolveAll;
  const done = new Promise((r) => { resolveAll = r; });
  rl.on('line', (line) => {
    const t = line.trim();
    if (!t) return;
    const msg = JSON.parse(t);
    if (msg.id !== undefined) responses.set(msg.id, msg);
    if (responses.size >= requests.length) resolveAll();
  });
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  const waitInit = new Promise((r) => {
    const iv = setInterval(() => { if (responses.has(0)) { clearInterval(iv); r(); } }, 20);
  });
  await waitInit;
  requests.forEach((req, idx) => {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: idx + 1, ...req }) + '\n');
  });
  const totalWait = requests.length + 1;
  await new Promise((r, rej) => {
    const timer = setTimeout(() => rej(new Error('Timed out waiting for stdio MCP')), 15000);
    const iv = setInterval(() => {
      if (responses.size >= totalWait) { clearTimeout(iv); clearInterval(iv); r(); }
    }, 20);
  });
  proc.stdin.end();
  rl.close();
  await new Promise((r) => proc.once('exit', r));
  return requests.map((_, idx) => responses.get(idx + 1));
}

console.log('Testing standardized diagnostic catalog & ForgeError envelope...');

// 1. Catalog integrity & compact diagnostic helpers.
const entries = Object.entries(DIAGNOSTIC_CATALOG);
assert.ok(entries.length >= 40, `Expected comprehensive catalog, got ${entries.length}`);
for (const [key, entry] of entries) {
  assert.equal(entry.code, key, `Catalog key mismatch: ${key} !== ${entry.code}`);
  assert.ok(VALID_DOMAINS.has(entry.domain), `Invalid domain for ${key}: ${entry.domain}`);
  assert.ok(VALID_SEVERITIES.has(entry.defaultSeverity), `Invalid severity for ${key}: ${entry.defaultSeverity}`);
  assert.ok(typeof entry.defaultFix === 'string' && entry.defaultFix.length > 0, `Missing defaultFix for ${key}`);
}
const compact = createDiagnostic('FEA_LOW_SF', { message: 'low sf', target: 'beam', actual: 1.1, expected: '>= 2' });
assert.equal('validOptions' in compact, false, 'Empty optional fields must be omitted');
assert.equal('meta' in compact, false, 'Empty optional fields must be omitted');

// Info severity must NOT push into warnings[].
const testDiags = [];
const testWarns = [];
const testHints = [];
pushDiagnostic(testDiags, createDiagnostic('FEA_UNMAPPED_HOTSPOT', { severity: 'info', message: 'unmapped', fix: 'map it' }), testWarns, testHints);
pushDiagnostic(testDiags, createDiagnostic('FEA_UNMAPPED_HOTSPOT', { severity: 'info', message: 'unmapped', fix: 'map it' }), testWarns, testHints);
assert.equal(testDiags.length, 1, 'Duplicate info diagnostic must dedupe');
assert.equal(testWarns.length, 0, 'Info severity must NOT enter warnings[]');
assert.deepEqual(testHints, ['map it']);
console.log(`  PASS  catalog integrity (${entries.length} codes), compaction, info isolation, dedupe`);

const forge = await createForge();

// 2. Joint diagnostics (MDF dedupe, non-wood, weld wall, pin compression, blow-through, mismatch, exterior, torsion, type conflict, low SF).
{
  const rMdf = forge.design(makeMdfPocketSpec('mdf'));
  assert.equal(rMdf.ok, false);
  const mdfDiags = rMdf.diagnostics.filter((d) => d.code === 'JOINT_PROHIBITED_MDF');
  assert.equal(mdfDiags.length, 1, `Expected exactly 1 JOINT_PROHIBITED_MDF diagnostic, got ${mdfDiags.length}`);
  assert.equal(mdfDiags[0].severity, 'blocker');
  assert.equal(mdfDiags[0].target, 'rail_L');
  const mdfWarns = rMdf.warnings.filter((w) => /rail_L/.test(w) && /prohibited|mdf/i.test(w));
  assert.equal(mdfWarns.length, 1, `Expected no duplicate MDF warning per joint, got ${JSON.stringify(mdfWarns)}`);

  const revMdf = buildReview(rMdf, { minJointSF: 2.0 });
  assert.equal(revMdf.readyToShip, false);
  assert.ok(revMdf.blockerCodes?.includes('JOINT_PROHIBITED_MDF'));
  assert.ok((revMdf.diagnosticCounts?.blocker ?? 0) >= 1);
  assert.ok(/baltic_birch_ply|mdf/i.test(revMdf.nextAction), `Expected actionable MDF fix in nextAction, got: ${revMdf.nextAction}`);

  // Patch MDF -> Baltic birch and confirm diffReports resolves JOINT_PROHIBITED_MDF.
  const rBirch = forge.design(patchSpec(makeMdfPocketSpec('mdf'), { material: 'baltic_birch_ply' }));
  const diff = diffReports(rMdf.toJSON(), rBirch.toJSON());
  assert.ok(diff.diagnosticsResolved.some((d) => d.code === 'JOINT_PROHIBITED_MDF' && d.target === 'rail_L'));
  assert.ok(!diff.diagnosticsAdded.some((d) => d.code === 'JOINT_PROHIBITED_MDF'));

  // Non-wood prohibited pocket screw.
  const rSteel = forge.design({ ...makeMdfPocketSpec('steel_a500b'), section: 'shs_2x2x0120' });
  const nwDiags = rSteel.diagnostics.filter((d) => d.code === 'JOINT_PROHIBITED_NON_WOOD');
  assert.equal(nwDiags.length, 1, 'Expected 1 JOINT_PROHIBITED_NON_WOOD diagnostic');
  assert.equal(nwDiags[0].severity, 'blocker');
  assert.equal(rSteel.warnings.filter((w) => /rail_L/.test(w) && /prohibited/i.test(w)).length, 1, 'Expected no duplicate non-wood warning');

  // Direct checkJoints diagnostics coverage.
  const fm = new forge.FrameModel();
  fm.addNode('A', 0, 0, 0).addNode('B', 1000, 0, 0).defSupport('A', true, true, true, true, true, true);
  fm.addMaterial('st', 'steel_a500b').addSection('s1', 'shs_2x2x0120').addMember('m1', 'A', 'B', 'st', 's1');
  const sRes = fm.solve({ Default: 1.0 }, 2);
  const jc = fm.checkJoints(sRes, [
    { label: 'weld_big', type: 'weld', member: 'm1', end: 'i', legMm: 10, forces: [0, 100, 0, 0, 0, 0] },
    { label: 'pin_comp', type: 'bolt', diaMm: 10, count: 1, forces: [1500, 0, 0, 0, 0, 0] },
    { label: 'conflict', type: 'bolt', fastener: 'pocket_screw_coarse', stockThickMm: 19, embedMm: 30, forces: [0, 50, 0, 0, 0, 0] },
    { label: 'torsion1', type: 'wood_screw', woodSg: 0.42, count: 1, forces: [0, 0, 0, 2000, 0, 0] },
    { label: 'mismatch', type: 'pocket_screw', fastener: 'pocket_screw_fine', woodSg: 0.42, stockThickMm: 19, embedMm: 15, forces: [0, 10, 0, 0, 0, 0] },
  ]);
  const jCodes = new Set(jc.diagnostics.map((d) => d.code));
  for (const req of ['JOINT_WELD_EXCEEDS_WALL', 'JOINT_PIN_COMPRESSION', 'JOINT_TYPE_CONFLICT', 'JOINT_BLOW_THROUGH', 'JOINT_SINGLE_SCREW_TORSION', 'JOINT_FASTENER_MISMATCH']) {
    assert.ok(jCodes.has(req), `Missing expected joint diagnostic ${req}; got ${[...jCodes].join(', ')}`);
  }

  // Exterior pocket & JOINT_LOW_SF.
  const fmCedar = new forge.FrameModel();
  fmCedar.addNode('A', 0, 0, 0).addNode('B', 500, 0, 0).defSupport('A', true, true, true, true, true, true);
  fmCedar.addMaterial('ced', 'cedar_western_red').addSection('s1', 'lumber_2x4').addMember('m1', 'A', 'B', 'ced', 's1');
  fmCedar.addNodalLoad('B', 'FY', -400, 'Default');
  const asmLow = forge.assembly('Low Joint SF')
    .add(forge.Solid.box(50, 50, 50).withMeta({ name: 'blk', feaMember: 'm1' }))
    .withFrame(fmCedar, { Default: 1.0 }, 2)
    .withJoints([{ label: 'ext_p', type: 'pocket_screw', fastener: 'pocket_screw_coarse', member: 'm1', end: 'i', count: 1, stockThickMm: 19, embedMm: 15 }])
    .verify('wood', { minJointSF: 50 });
  const asmCodes = new Set(asmLow.diagnostics.map((d) => d.code));
  assert.ok(asmCodes.has('JOINT_EXTERIOR_POCKET'));
  assert.ok(asmCodes.has('JOINT_LOW_SF'));
}
console.log('  PASS  joint diagnostics, MDF dedupe, buildReview blockers/nextAction, diffReports delta');

// 3. Geometry, pose, FEA, unmapped hotspot (info excluded from warnings), balance, DFM, and unknown param diagnostics.
{
  const emptySolid = forge.Solid.box(10, 10, 10).subtract(forge.Solid.box(20, 20, 20));
  const rGeom = forge.assembly('Geom Diagnostics')
    .add(forge.Solid.box(20, 20, 20).restOnFloor().withMeta({ name: 'base' }))
    .add(forge.Solid.box(20, 20, 20).translate(80, 0, 0).restOnFloor().withMeta({ name: 'floater' }))
    .add(forge.Solid.box(20, 20, 20).translate(5, 0, 0).restOnFloor().withMeta({ name: 'overlapper' }))
    .add(emptySolid.withMeta({ name: 'empty_one' }))
    .verify('generic', { checkInterference: true });
  const gCodes = new Set(rGeom.diagnostics.map((d) => d.code));
  assert.ok(gCodes.has('GEOM_EMPTY_SOLID'));
  assert.ok(gCodes.has('GEOM_FLOATING_PART'));
  assert.ok(gCodes.has('GEOM_INTERFERENCE'));

  // Pose collision.
  const rPose = forge.assembly('Pose Collision')
    .add(forge.Solid.box(40, 40, 40).restOnFloor().withMeta({ name: 'fixed_blk' }))
    .add(forge.Solid.box(40, 40, 40).translate(60, 0, 0).restOnFloor().withMeta({ name: 'mover' }))
    .withPoses({ shut: { mover: { translate: [-50, 0, 0] } } })
    .verify('generic', { checkInterference: true });
  assert.ok(rPose.diagnostics.some((d) => d.code === 'POSE_COLLISION'));

  // FEA solve failed.
  const fmBad = new forge.FrameModel();
  fmBad.addNode('A', 0, 0, 0).addNode('B', 500, 0, 0);
  fmBad.addMaterial('st', 'steel_a500b').addSection('s1', 'shs_1x1x0083').addMember('m1', 'A', 'B', 'st', 's1');
  const rFeaBad = forge.assembly('No Supports').add(forge.Solid.box(10, 10, 10)).withFrame(fmBad).verify('steel_frame');
  assert.ok(rFeaBad.diagnostics.some((d) => d.code === 'FEA_SOLVE_FAILED' && d.severity === 'blocker'));

  // FEA low SF + unmapped hotspot (severity info NOT in warnings!).
  const fmLoad = new forge.FrameModel();
  fmLoad.addNode('A', 0, 0, 0).addNode('B', 1000, 0, 0).defSupport('A', true, true, true, true, true, true);
  fmLoad.addMaterial('st', 'steel_a500b').addSection('s1', 'shs_1x1x0083').addMember('ghost_beam', 'A', 'B', 'st', 's1');
  fmLoad.addNodalLoad('B', 'FY', -1000, 'Default');
  const rHot = forge.assembly('Unmapped Hotspot').add(forge.Solid.box(10, 10, 10).withMeta({ name: 'other_solid' })).withFrame(fmLoad, { Default: 1.0 }, 2).verify('steel_frame', { minSafetyFactor: 0.01 });
  const unmap = rHot.diagnostics.find((d) => d.code === 'FEA_UNMAPPED_HOTSPOT');
  assert.ok(unmap && unmap.severity === 'info', 'Expected FEA_UNMAPPED_HOTSPOT with severity=info');
  assert.equal(rHot.warnings.length, 0, `Info diagnostic leaked into warnings: ${JSON.stringify(rHot.warnings)}`);

  const rLowSf = forge.assembly('Low SF').add(forge.Solid.box(10, 10, 10)).withFrame(fmLoad, { Default: 1.0 }, 2).verify('steel_frame', { minSafetyFactor: 500 });
  assert.ok(rLowSf.diagnostics.some((d) => d.code === 'FEA_LOW_SF' && d.severity === 'blocker'));

  // Balance + Stability.
  const rBal = forge.assembly('Bad Balance')
    .add(forge.Solid.box(20, 20, 20).restOnFloor())
    .withTrailerBalance([{ massKg: 500, x: 100 }], 0, 1000)
    .withStability({ tippingForceN: 5000, heightY: 2000, minTippingSF: 2.0 })
    .verify('steel_frame');
  const bCodes = new Set(rBal.diagnostics.map((d) => d.code));
  assert.ok(bCodes.has('BALANCE_TONGUE_WEIGHT'));
  assert.ok(bCodes.has('BALANCE_LOW_TIPPING_SF'));

  // DFM overhang + DFM_DXF_CLEARANCE + INPUT_UNKNOWN_PARAM + clean review omits diagnosticCounts/blockerCodes.
  const tShape = forge.Solid.box(10, 60, 10).restOnFloor()
    .union(forge.Solid.box(80, 10, 80).translate(0, 60, 0))
    .withMeta({ name: 't_overhang' });
  const rOver = forge.assembly('Overhang')
    .add(tShape)
    .verify('3d_print');
  assert.ok(rOver.diagnostics.some((d) => d.code === 'DFM_OVERHANG'));

  const rDxf = { ok: true, warnings: [], hints: [], diagnostics: [] };
  appendReportDiagnostic(rDxf, 'DFM_DXF_CLEARANCE', { actual: 1, expected: '>= 6 mm', message: 'gap too small' });
  assert.ok(rDxf.diagnostics.some((d) => d.code === 'DFM_DXF_CLEARANCE'));

  const rClean = forge.design({ kind: 'enclosure', length: 90, width: 60, height: 30, bosses: false, lidType: 'none' });
  const cleanRev = buildReview(rClean);
  assert.equal(cleanRev.blockerCodes, undefined, 'Clean build should omit blockerCodes');
  assert.equal(cleanRev.diagnosticCounts, undefined, 'Clean build with 0 diagnostics should omit diagnosticCounts');

  const rUnk = forge.design({ kind: 'enclosure', length: 90, width: 60, height: 30, bosses: false, lidType: 'none', bogusField: 123 });
  assert.ok(rUnk.diagnostics.some((d) => d.code === 'INPUT_UNKNOWN_PARAM' && d.target === 'bogusField'));
}
console.log('  PASS  geometry, pose, FEA, info hotspot isolation, balance, DFM, unknown param, clean review');

// 4. Direct SDK ForgeError throws.
{
  const expectForgeErr = (fn, code, needValidOptions = false) => {
    let caught = null;
    try { fn(); } catch (e) { caught = e; }
    assert.ok(caught instanceof ForgeError, `Expected ForgeError(${code}), got ${caught}`);
    assert.equal(caught.code, code);
    assert.equal(caught.domain, DIAGNOSTIC_CATALOG[code].domain);
    assert.ok(caught.fix, `Expected fix on ${code}`);
    if (needValidOptions) assert.ok(Array.isArray(caught.validOptions) && caught.validOptions.length > 0, `Expected validOptions on ${code}`);
  };
  expectForgeErr(() => forge.design({ kind: 'bogus_kind' }), 'INPUT_UNKNOWN_BUILDER', true);
  expectForgeErr(() => forge.design(null), 'INPUT_INVALID_SPEC');
  expectForgeErr(() => new forge.FrameModel().addMaterial('m', 'unobtainium'), 'INPUT_UNKNOWN_MATERIAL', true);
  expectForgeErr(() => new forge.FrameModel().addSection('s', 'fake_sec'), 'INPUT_UNKNOWN_SECTION', true);
  expectForgeErr(() => forge.units.parseLengthMm('12 parsecs'), 'INPUT_UNIT_PARSE');
  expectForgeErr(() => forge.design({
    kind: 'assembly',
    parts: [{ name: 'b', shape: 'boolean', op: 'subtract', base: 'missing_part' }],
  }), 'INPUT_UNKNOWN_PART');
  const fm = new forge.FrameModel();
  fm.addNode('A', 0, 0, 0).addNode('B', 100, 0, 0).addMaterial('st', 'steel_a500b').addSection('s1', 'shs_1x1x0083').addMember('m1', 'A', 'B', 'st', 's1');
  expectForgeErr(() => fm.checkJoints(null, [{ label: 'j1', member: 'nope', forces: [0, 0, 0, 0, 0, 0] }]), 'INPUT_UNKNOWN_MEMBER', true);
  expectForgeErr(() => fm.checkJoints(null, [{ label: 'j1', fastener: 'magic_screw', forces: [0, 0, 0, 0, 0, 0] }]), 'INPUT_UNKNOWN_FASTENER', true);
  expectForgeErr(() => forge.Solid.pocketHole('pocket_screw_coarse', 19, { pilotDia: -1 }), 'INPUT_INVALID_PARAM');
  const rawWasmErr = serializeForgeError(new WebAssembly.RuntimeError('unreachable'));
  assert.equal(rawWasmErr.code, 'WASM_KERNEL_TRAP');
  assert.equal(rawWasmErr.ok, false);
}
console.log('  PASS  SDK ForgeError & serializeForgeError across all input/runtime error classes');

// 5. CLI JSON error contract (preserves legacy error.{name,message,hint} + top-level ForgeError fields).
{
  const cliErr = runCliExpectFail(['design', '--spec', JSON.stringify({ kind: 'bogus' })]);
  assert.equal(cliErr.ok, false);
  assert.equal(cliErr.code, 'INPUT_UNKNOWN_BUILDER');
  assert.equal(cliErr.domain, 'input');
  assert.equal(cliErr.severity, 'input_error');
  assert.ok(Array.isArray(cliErr.validOptions) && cliErr.validOptions.includes('enclosure'));
  assert.ok(cliErr.fix);
  assert.equal(cliErr.error?.code, 'INPUT_UNKNOWN_BUILDER');
  assert.ok(cliErr.error?.name && cliErr.error?.message && cliErr.error?.hint);
}
console.log('  PASS  CLI JSON ForgeError + legacy error envelope');

// 6. Stdio MCP error & diagnostics parity.
{
  const resps = await runStdioMcpCall([
    { method: 'tools/call', params: { name: 'design', arguments: { spec: { kind: 'bogus' } } } },
    { method: 'tools/call', params: { name: 'design', arguments: { spec: makeMdfPocketSpec('mdf'), goals: { minJointSF: 2 }, includeBlueprintPng: false } } },
  ]);
  assert.equal(resps[0].result.isError, true);
  const errPayload = JSON.parse(resps[0].result.content[0].text);
  assert.equal(errPayload.ok, false);
  assert.equal(errPayload.code, 'INPUT_UNKNOWN_BUILDER');
  assert.equal(errPayload.severity, 'input_error');
  assert.equal(errPayload.domain, 'input');
  assert.ok(Array.isArray(errPayload.validOptions) && errPayload.validOptions.length >= 7);
  assert.ok(errPayload.fix);

  const mdfPayload = JSON.parse(resps[1].result.content[0].text);
  assert.equal(mdfPayload.ok, false);
  assert.equal(mdfPayload.diagnostics.filter((d) => d.code === 'JOINT_PROHIBITED_MDF').length, 1);
  assert.ok(mdfPayload.review?.blockerCodes?.includes('JOINT_PROHIBITED_MDF'));
}
console.log('  PASS  Stdio MCP ForgeError and diagnostics parity');

// 7. Worker MCP & Cloud Run MCP bundle parity.
// Neither generated bundle is tracked. Exercise the current SDK even on standalone runs.
for (const script of ['bundle_worker_mcp.mjs', 'pack_cloudrun_mcp.mjs']) {
  execFileSync(process.execPath, [resolve(ROOT, 'scripts', script)], { cwd: ROOT });
}
const tmpDir = mkdtempSync(join(tmpdir(), 'bf-diag-parity-'));
try {
  // Worker MCP
  const workerSrc = readFileSync(resolve(WORKER_DIST, 'worker.mjs'), 'utf8');
  const patchedWorker = workerSrc.replace(
    /^import\s+(polyWasm|stiffWasm|renderWasm)\s+from\s+'\.\/(blood_(?:poly|stiff|render)\.wasm)';$/gm,
    (_, ident, file) => `const ${ident} = new WebAssembly.Module(__bfReadFileSync(${JSON.stringify(resolve(WORKER_DIST, file))}));`,
  );
  const workerEntry = join(tmpDir, 'worker.test.mjs');
  writeFileSync(workerEntry, `import { readFileSync as __bfReadFileSync } from 'node:fs';\n${patchedWorker}`, 'utf8');
  const { default: workerHandler } = await import(pathToFileURL(workerEntry).href);

  // Cloud Run MCP handler
  const crSrc = readFileSync(resolve(CLOUDRUN_DIST, 'handler_bundle.mjs'), 'utf8');
  const crEntry = join(tmpDir, 'cloudrun.test.mjs');
  writeFileSync(crEntry, crSrc, 'utf8');
  const { createHandler } = await import(pathToFileURL(crEntry).href);
  const crHandler = createHandler({
    polyWasm: new WebAssembly.Module(readFileSync(resolve(CLOUDRUN_DIST, 'blood_poly.wasm'))),
    stiffWasm: new WebAssembly.Module(readFileSync(resolve(CLOUDRUN_DIST, 'blood_stiff.wasm'))),
    renderWasm: new WebAssembly.Module(readFileSync(resolve(CLOUDRUN_DIST, 'blood_render.wasm'))),
    defaultIncludeBlueprintPng: false,
    defaultDetail: 'fast',
  });

  for (const [label, handler] of [['Worker MCP', workerHandler], ['Cloud Run MCP', crHandler]]) {
    const rpc = async (tool, args) => {
      const r = await handler.fetch(new Request('https://example.test/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
      }));
      return (await r.json()).result;
    };
    const bad = await rpc('design', { spec: { kind: 'bogus' } });
    assert.equal(bad.isError, true, `${label}: expected isError=true`);
    const badJson = JSON.parse(bad.content[0].text);
    assert.equal(badJson.code, 'INPUT_UNKNOWN_BUILDER', `${label}: expected INPUT_UNKNOWN_BUILDER`);
    assert.ok(Array.isArray(badJson.validOptions) && badJson.validOptions.length >= 7, `${label}: missing validOptions`);

    const mdf = await rpc('design', { spec: makeMdfPocketSpec('mdf'), goals: { minJointSF: 2 }, includeBlueprintPng: false });
    const mdfJson = JSON.parse(mdf.content[0].text);
    assert.equal(mdfJson.ok, false, `${label}: MDF must fail`);
    assert.equal(mdfJson.diagnostics.filter((d) => d.code === 'JOINT_PROHIBITED_MDF').length, 1, `${label}: expected 1 JOINT_PROHIBITED_MDF`);
    assert.ok(mdfJson.review?.blockerCodes?.includes('JOINT_PROHIBITED_MDF'), `${label}: missing blockerCodes`);
  }
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
console.log('  PASS  Worker MCP & Cloud Run MCP ForgeError and diagnostics parity');

console.log('\nALL diagnostic catalog & ForgeError tests PASSED');

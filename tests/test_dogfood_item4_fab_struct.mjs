// 5 end-to-end dogfood tests for Item #4 (Blood-Native Fabrication & Structural Extensions:
// `blood_poly.wasm` v103 + `blood_stiff.wasm` v101, `v0.9.0`):
//   1. MCP v0.9.0 structural buckling + weld/bolt joint failure -> patch_design repair loop + inspect_build('fea') + README_SHOP.md tables
//   2. Irregular CNC L/U/ring bracket suite with kerf + dogbone relief -> Blood DXF + SVG + polygon-aware packForPrintBed (0 3D collisions)
//   3. Multi-combo load envelopes (1.4D, 1.2D+1.6L, 1.2D+1.0L+1.0W, 0.9D+1.0W) on frame & trailer + diffReports feaDelta
//   4. forge.optimize WASM sweep >= 5x speedup benchmark (trailer & workbench) + CLI v0.9.0 DXF/kerf/dogbone + catalog welds/bolts + codemode round-trip
//   5. Endurance (50 polygon nests + 50 envelope solves + 20 sweeps), WASM heaps < 16 MB, determinism, degenerate resilience, 0 imports
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createForge, Catalog, diffReports } from '../sdk/index.mjs';
import { VERSION } from '../sdk/version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = resolve(ROOT, 'bin/blood-forge.mjs');
const MCP_PATH = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const forge = await createForge();
const { CrossSection, Solid, FrameModel } = forge;

assert.ok(forge.versions.poly >= 103, `Expected poly >= 103, got ${forge.versions.poly}`);
assert.equal(forge.versions.stiff, 101);

class McpClient {
  constructor() {
    this.proc = spawn(process.execPath, [MCP_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.seq = 1;
    this.pending = new Map();
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.id && this.pending.has(msg.id)) {
        const { rej, res } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  }
  req(method, params = {}) {
    const id = this.seq++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  close() {
    this.rl.close();
    this.proc.kill();
  }
}

function relErr(a, b) {
  return Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);
}

console.log('Running 5 Item #4 (blood_poly v103 + blood_stiff v101) dogfood tests...');

// Dogfood Test 1: MCP v0.9.0 buckling + weld joint failure -> patch_design repair loop + README_SHOP.md tables
{
  const mcp = new McpClient();
  const tmp1 = mkdtempSync(join(tmpdir(), 'bf-df4-1-'));
  try {
    const init = await mcp.req('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'df4', version: '1.0' } });
    assert.equal(init.serverInfo.version, VERSION);

    const catRes = await mcp.req('tools/call', { name: 'get_catalog', arguments: {} });
    const cat = JSON.parse(catRes.content[0].text);
    assert.ok(cat.welds?.er70s6 && cat.bolts?.a325, 'MCP get_catalog must expose welds & bolts');

    // Slender tall steel portal frame with heavy gravity + wind combos and tiny fillet weld
    const badFrame = {
      kind: 'frame',
      title: 'Slender Gantry',
      nodes: { A: [0, 0, 0], B: [0, 4000, 0], C: [3000, 4000, 0], D: [3000, 0, 0] },
      supports: { A: 'fixed', D: 'fixed' },
      material: 'steel_a500b',
      section: 'shs_1_5x1_5x0120',
      members: [
        { name: 'col_L', ni: 'A', nj: 'B', effectiveLengthK: 2.0 },
        { name: 'beam', ni: 'B', nj: 'C' },
        { name: 'col_R', ni: 'C', nj: 'D', effectiveLengthK: 2.0 },
      ],
      loads: [
        { kind: 'nodal', target: 'B', dir: 'FY', mag: -14000, caseName: 'Dead' },
        { kind: 'nodal', target: 'C', dir: 'FY', mag: -14000, caseName: 'Dead' },
        { kind: 'memberDist', target: 'beam', dir: 'FY', w1: -2, w2: -2, caseName: 'Live' },
        { kind: 'nodal', target: 'B', dir: 'FX', mag: 2200, caseName: 'Wind' },
      ],
      combos: [
        { name: '1.4D', factors: { Dead: 1.4, Live: 0, Wind: 0 } },
        { name: '1.2D+1.6L', factors: { Dead: 1.2, Live: 1.6, Wind: 0 } },
        { name: '1.2D+1.0L+1.0W', factors: { Dead: 1.2, Live: 1.0, Wind: 1.0 } },
      ],
      joints: [
        { label: 'base_L_weld', type: 'weld', member: 'col_L', end: 'i', legMm: 2.0, weldGrade: 'e6011', pattern: 'single' },
      ],
      minSafetyFactor: 1.5,
      minBucklingSF: 2.0,
      minJointSF: 1.5,
    };

    const dRes = await mcp.req('tools/call', { name: 'design', arguments: { spec: badFrame, buildId: 'gantry_bad', includeBlueprintPng: false } });
    const badJson = JSON.parse(dRes.content[0].text);
    assert.equal(badJson.ok, false, 'Slender gantry with 2mm single weld must fail');
    assert.ok(badJson.metrics.minBucklingSF < 2.0 || badJson.metrics.minJointSF < 1.5, `Expected buckling or joint failure: ${JSON.stringify(badJson.metrics)}`);

    const feaRes = await mcp.req('tools/call', { name: 'inspect_build', arguments: { buildId: 'gantry_bad', section: 'fea' } });
    const feaJson = JSON.parse(feaRes.content[0].text);
    assert.ok(feaJson.buckling?.summary && feaJson.joints?.summary && feaJson.envelopes?.combos?.length === 3, 'inspect_build(fea) must expose buckling, joints, envelopes');

    // Agent patches frame: upsize to rhs_2x4x0120, braced K=0.7, stronger ER70S-6 8mm all-around weld
    const pRes = await mcp.req('tools/call', {
      name: 'patch_design',
      arguments: {
        buildId: 'gantry_bad',
        newBuildId: 'gantry_ok',
        patch: {
          section: 'rhs_2x4x0120',
          members: [
            { name: 'col_L', ni: 'A', nj: 'B', section: 'rhs_2x4x0120', effectiveLengthK: 0.7 },
            { name: 'beam', ni: 'B', nj: 'C', section: 'rhs_2x4x0120' },
            { name: 'col_R', ni: 'C', nj: 'D', section: 'rhs_2x4x0120', effectiveLengthK: 0.7 },
          ],
          joints: [
            { label: 'base_L_weld', type: 'weld', member: 'col_L', end: 'i', legMm: 8.0, weldGrade: 'er70s6', pattern: 'all_around' },
          ],
        },
        includeBlueprintPng: false,
      },
    });
    const okJson = JSON.parse(pRes.content[0].text);
    assert.equal(okJson.ok, true, `Repaired gantry should pass, warnings=${JSON.stringify(okJson.warnings)}`);
    assert.ok(okJson.diff?.feaDelta?.deltaBucklingSF > 0, `Expected positive deltaBucklingSF: ${JSON.stringify(okJson.diff?.feaDelta)}`);
    assert.ok(okJson.diff?.feaDelta?.deltaJointSF > 0, `Expected positive deltaJointSF: ${JSON.stringify(okJson.diff?.feaDelta)}`);

    const expRes = await mcp.req('tools/call', { name: 'export_artifacts', arguments: { buildId: 'gantry_ok', outDir: tmp1, name: 'gantry', shopMarkdown: true, blueprintPng: false } });
    const expJson = JSON.parse(expRes.content[0].text);
    assert.ok(expJson.filesWritten.some((f) => f.endsWith('README_SHOP.md')));
    const md = readFileSync(join(tmp1, 'README_SHOP.md'), 'utf8');
    assert.ok(md.includes('Load Combination Envelopes'), 'README_SHOP.md must include Load Combination Envelopes table');
    assert.ok(md.includes('Joint Checks'), 'README_SHOP.md must include Joint Checks table');
    assert.ok(md.toLowerCase().includes('buckling'), 'README_SHOP.md must report Euler buckling SF');

    console.log(`  PASS  1. MCP v0.9.0 repair loop (bSF ${badJson.metrics.minBucklingSF}→${okJson.metrics.minBucklingSF}, jSF ${badJson.metrics.minJointSF}→${okJson.metrics.minJointSF}) + README_SHOP tables`);
  } finally {
    mcp.close();
    rmSync(tmp1, { recursive: true, force: true });
  }
}

// Dogfood Test 2: Irregular CNC L/U/ring bracket suite with kerf + dogbone -> Blood DXF + SVG + polygon bed
{
  const lPts = [[0, 0], [90, 0], [90, 24], [24, 24], [24, 90], [0, 90]];
  const uPts = [[0, 0], [80, 0], [80, 50], [60, 50], [60, 18], [20, 18], [20, 50], [0, 50]];
  const ring = CrossSection.circle(42, 32).subtract(CrossSection.circle(26, 32));
  const washer = CrossSection.circle(12, 24);
  const lCs = CrossSection.from(lPts);
  const uCs = CrossSection.from(uPts);

  const lComp = lCs.kerfCompensate(0.3, { toolRadius: 3.175, dogbone: 'dogbone' });
  const uComp = uCs.kerfCompensate(0.3, { toolRadius: 3.175, dogbone: 'tbone_x' });
  assert.ok(lComp.xy.length > lCs.xy.length, 'L-bracket should gain dogbone vertices');
  assert.ok(uComp.xy.length > uCs.xy.length, 'U-bracket should gain T-bone X vertices');

  const nest = forge.nestPolygons(
    [
      { label: 'L_A', crossSection: lComp },
      { label: 'L_B', crossSection: lComp },
      { label: 'U_1', crossSection: uComp },
      { label: 'Ring', crossSection: ring },
      { label: 'Washer', crossSection: washer },
    ],
    220, 180, { kerf: 3.0, margin: 5, rotationSteps: 4, allowHoles: true, title: 'CNC Bracket Sheet' },
  );
  assert.equal(nest.sheetsUsed, 1, `Expected all 5 CNC brackets on 1 sheet, got ${nest.sheetsUsed}`);
  const dxf = nest.toDXF({ kerf: 0.2, toolRadius: 2.0, dogbone: 'dogbone' });
  const svg = nest.toSVG();
  const cutSvg = nest.toCutSVG();
  assert.ok(dxf.includes('AC1009') && dxf.includes('POLYLINE') && dxf.includes('SHEET') && dxf.includes('CUT'));
  assert.ok(svg.includes('Blood Polygon Nest') && svg.includes('fill-rule="evenodd"'));
  assert.ok(cutSvg.includes('<svg'));

  // 3D polygon-aware packForPrintBed with 0 collisions via Solid.intersects
  const sL1 = lCs.extrude(10).withMeta({ name: 'L1' }).restOnFloor(0);
  const sL2 = lCs.extrude(10).withMeta({ name: 'L2' }).restOnFloor(0);
  const sU = uCs.extrude(10).withMeta({ name: 'U' }).restOnFloor(0);
  const sR = ring.extrude(10).withMeta({ name: 'Ring' }).restOnFloor(0);
  const sW = washer.extrude(10).withMeta({ name: 'Washer' }).restOnFloor(0);
  const bed = forge.packForPrintBed([sL1, sL2, sU, sR, sW], { bedW: 220, bedD: 180, spacing: 3, margin: 5, autoOrient: false, rotationSteps: 4 });
  assert.equal(bed.packingMode, 'polygon');
  assert.equal(bed.platesUsed, 1, `Expected 5 3D brackets on 1 plate, got ${bed.platesUsed}`);
  for (let i = 0; i < bed.parts.length; i++) {
    for (let j = i + 1; j < bed.parts.length; j++) {
      const hit = bed.parts[i].intersects(bed.parts[j], 0.1);
      assert.equal(hit.collides, false, `Collision between ${bed.parts[i].name} and ${bed.parts[j].name}`);
    }
  }
  const mf = bed.to3MF();
  const stl = bed.toSTL();
  assert.ok(mf.byteLength > 500 && stl.byteLength > 84);

  console.log(`  PASS  2. Irregular CNC L/U/ring/washer suite (1 sheet, eff gain=${nest.efficiencyGainPct.toFixed(1)}%, Blood AC1009 DXF + SVG, 1 plate 0 collisions)`);
}

// Dogfood Test 3: Multi-combo load envelopes (1.4D, 1.2D+1.6L, 1.2D+1.0L+1.0W, 0.9D+1.0W)
{
  const mkGantry = (windX) => ({
    kind: 'frame',
    title: 'Envelope Gantry',
    nodes: { A: [0, 0, 0], B: [0, 2600, 0], C: [3200, 2600, 0], D: [3200, 0, 0] },
    supports: { A: 'fixed', D: 'fixed' },
    material: 'steel_a500b',
    section: 'rhs_2x3x0120',
    members: [
      { name: 'col_L', ni: 'A', nj: 'B' },
      { name: 'beam', ni: 'B', nj: 'C' },
      { name: 'col_R', ni: 'C', nj: 'D' },
    ],
    loads: [
      { kind: 'memberDist', target: 'beam', dir: 'FY', w1: -3.0, w2: -3.0, caseName: 'D' },
      { kind: 'memberDist', target: 'beam', dir: 'FY', w1: -4.5, w2: -4.5, caseName: 'L' },
      { kind: 'nodal', target: 'B', dir: 'FX', mag: windX, caseName: 'W' },
    ],
    combos: [
      { name: '1.4D', factors: { D: 1.4, L: 0, W: 0 } },
      { name: '1.2D+1.6L', factors: { D: 1.2, L: 1.6, W: 0 } },
      { name: '1.2D+1.0L+1.0W', factors: { D: 1.2, L: 1.0, W: 1.0 } },
      { name: '0.9D+1.0W', factors: { D: 0.9, L: 0, W: 1.0 } },
    ],
  });

  const gravRep = forge.design(mkGantry(500));
  const windRep = forge.design(mkGantry(22000));
  assert.equal(gravRep.feaEnvelopes.governingStressCombo, '1.2D+1.6L', 'Low wind should be governed by 1.2D+1.6L');
  assert.equal(windRep.feaEnvelopes.governingStressCombo, '1.2D+1.0L+1.0W', 'High wind should switch governing combo to 1.2D+1.0L+1.0W');
  const d = diffReports(gravRep.toJSON(), windRep.toJSON());
  assert.ok(d.feaDelta && d.feaDelta.deltaSF < 0, 'High wind must reduce safety factor in diffReports');
  assert.ok(d.feaDelta.deltaBucklingSF !== undefined && d.feaDelta.deltaBucklingSF !== null, 'diffReports must track buckling SF delta');
  assert.ok(windRep.toShopMarkdown().includes('1.2D+1.0L+1.0W'));

  // Trailer with multi-combo envelopes
  const trEnv = forge.design({
    kind: 'trailer',
    combos: {
      Static: { Dead: 1.0, Payload: 1.0 },
      Bump: { Dead: 1.0, Payload: 2.0 },
    },
  });
  assert.equal(trEnv.feaEnvelopes.governingStressCombo, 'Bump');
  assert.ok(trEnv.feaJoints.joints.length >= 3);

  console.log(`  PASS  3. Multi-combo envelopes switch governing regime (1.2D+1.6L → 1.2D+1.0L+1.0W), trailer Bump governs, diffReports tracks deltas`);
}

// Dogfood Test 4: WASM sweep >= 5x speedup (trailer & workbench) + CLI v0.9.0 DXF/kerf/dogbone + codemode round-trip
{
  const trSpec = { kind: 'trailer', payload: '2500 lb', deckLength: '8 ft', deckWidth: '5 ft' };
  const trGoal = { constraints: { minSafetyFactor: 2.5, tongueWeightRange: [11, 13] }, objective: 'mass', direction: 'min', maxEvaluations: 120 };
  const wbSpec = { kind: 'workbench' };
  const wbGoal = { constraints: { maxSheets: 1, minSafetyFactor: 2.0 }, objective: 'waste', direction: 'min', maxEvaluations: 80 };

  // Warm V8 JIT
  await forge.optimize(trSpec, { ...trGoal, maxEvaluations: 10, useWasmSweep: true });
  await forge.optimize(trSpec, { ...trGoal, maxEvaluations: 10, useWasmSweep: false });
  await forge.optimize(wbSpec, { ...wbGoal, maxEvaluations: 10, useWasmSweep: true });
  await forge.optimize(wbSpec, { ...wbGoal, maxEvaluations: 10, useWasmSweep: false });

  const bestMs = async (spec, goal) => {
    const runs = [];
    for (let k = 0; k < 5; k++) runs.push(await forge.optimize(spec, goal));
    runs.sort((a, b) => a.elapsedMs - b.elapsedMs);
    return runs[0];
  };

  const trSw = await bestMs(trSpec, { ...trGoal, useWasmSweep: true });
  const trJs = await bestMs(trSpec, { ...trGoal, useWasmSweep: false });
  const wbSw = await bestMs(wbSpec, { ...wbGoal, useWasmSweep: true });
  const wbJs = await bestMs(wbSpec, { ...wbGoal, useWasmSweep: false });

  const trSpeedup = trJs.elapsedMs / Math.max(trSw.elapsedMs, 0.1);
  const wbSpeedup = wbJs.elapsedMs / Math.max(wbSw.elapsedMs, 0.1);
  assert.ok(trSw.ok && trJs.ok && trSw.sweepStats.usedWasmSweep && relErr(trSw.score, trJs.score) < 0.05);
  assert.ok(wbSw.ok && wbJs.ok && wbSw.sweepStats.usedWasmSweep && relErr(wbSw.score, wbJs.score) < 0.05);
  assert.ok(trSpeedup >= 5.0, `Trailer sweep speedup ${trSpeedup.toFixed(2)}x < 5x (sw=${trSw.elapsedMs}ms vs js=${trJs.elapsedMs}ms)`);
  assert.ok(wbSpeedup >= 5.0, `Workbench sweep speedup ${wbSpeedup.toFixed(2)}x < 5x (sw=${wbSw.elapsedMs}ms vs js=${wbJs.elapsedMs}ms)`);

  // CLI v0.9.0 catalog + DXF --kerf --tool-radius --dogbone
  const catOut = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'catalog'], { encoding: 'utf8' }));
  assert.ok(catOut.welds?.er70s6 && catOut.bolts?.a325, 'CLI catalog must include welds & bolts');

  const tmp4 = mkdtempSync(join(tmpdir(), 'bf-df4-4-'));
  try {
    const cliOut = JSON.parse(execFileSync(process.execPath, [
      CLI_PATH, 'design',
      '--spec', JSON.stringify({ kind: 'workbench' }),
      '--out-dir', tmp4, '--out-name', 'wb',
      '--dxf', '--kerf', '0.2', '--tool-radius', '3.175', '--dogbone', 'dogbone',
    ], { encoding: 'utf8' }));
    assert.equal(cliOut.ok, true);
    assert.ok(existsSync(join(tmp4, 'wb.dxf')));
    const wbDxf = readFileSync(join(tmp4, 'wb.dxf'), 'utf8');
    assert.ok(wbDxf.includes('AC1009') && wbDxf.includes('POLYLINE'));

    // Codemode round-trip check
    const wbRep = forge.design({ kind: 'workbench' });
    const compiled = await forge.compileCodemodeScript(wbRep.toCodemode(), forge);
    const rtRep = await compiled.build(forge, compiled.meta?.defaults || {});
    assert.equal(rtRep.ok, wbRep.ok);
    assert.ok(relErr(rtRep.metrics.safetyFactor, wbRep.metrics.safetyFactor) < 1e-3);
  } finally {
    rmSync(tmp4, { recursive: true, force: true });
  }

  console.log(`  PASS  4. WASM sweep speedup (trailer=${trSpeedup.toFixed(1)}x, bench=${wbSpeedup.toFixed(1)}x), CLI --kerf/--dogbone DXF, catalog welds/bolts, codemode round-trip`);
}

// Dogfood Test 5: Endurance (50 nests + 50 envelope solves + 20 sweeps), heaps < 16 MB, determinism, degenerate resilience, 0 imports
{
  const lCs = CrossSection.from([[0, 0], [60, 0], [60, 20], [20, 20], [20, 60], [0, 60]]);
  let refDxf = '';
  for (let i = 0; i < 50; i++) {
    const n = forge.nestPolygons([{ label: 'A', crossSection: lCs, qty: 2 }], 100, 100, { kerf: 1, margin: 2, rotationSteps: 4 });
    assert.equal(n.sheetsUsed, 1);
    if (i === 0) refDxf = n.toDXF();
    else if (i === 49) assert.equal(n.toDXF(), refDxf, 'nestPolygons DXF must be byte-for-byte deterministic');
  }

  const fm = new FrameModel();
  fm.addNode('A', 0, 0, 0).addNode('B', 2000, 0, 0);
  fm.defSupport('A', true, true, true, true, true, true);
  fm.addMaterial('S', 'steel_a500b').addSection('R', 'rhs_2x3x0120').addSection('C', 'shs_2x2x0120');
  fm.addMember('M1', 'A', 'B', 'S', 'R');
  fm.addNodalLoad('B', 'FY', -5000, 'D').addNodalLoad('B', 'FX', -8000, 'C');
  const combos = [{ name: 'D', factors: { D: 1.4, C: 0 } }, { name: 'DC', factors: { D: 1.2, C: 1.0 } }];
  let refEnv = null;
  for (let i = 0; i < 50; i++) {
    const ev = fm.solveEnvelopes(combos, 9);
    assert.equal(ev.ok, true);
    if (i === 0) refEnv = ev.summary;
    else if (i === 49) assert.deepEqual(ev.summary, refEnv, 'solveEnvelopes must be deterministic');
  }
  const vars = Array.from({ length: 10 }, (_, k) => ({ secIdx: [k % 2], loadScale: 1 + k * 0.1 }));
  for (let i = 0; i < 20; i++) {
    const sw = fm.sweep(vars, { combos });
    assert.equal(sw.length, 10);
    assert.ok(sw.every((r) => r.ok));
  }

  // Degenerate resilience
  const emptyCs = CrossSection.from([]);
  assert.equal(emptyCs.kerfCompensate(1.0, { toolRadius: 2.0, dogbone: 'dogbone' }).isEmpty(), true);
  assert.equal(forge.nestPolygons([], 100, 100).sheetsUsed, 0);
  assert.equal(Solid.merge([]).footprint2D().isEmpty(), true);
  assert.equal(new FrameModel().checkJoints(null, []).ok, true);

  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  const stiffHeapMb = forge.stiff.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `blood_poly heap ${polyHeapMb.toFixed(2)} MB >= 16 MB`);
  assert.ok(stiffHeapMb < 16, `blood_stiff heap ${stiffHeapMb.toFixed(2)} MB >= 16 MB`);
  for (const rel of ['dist/blood_poly.wasm', 'dist/blood_stiff.wasm', 'dist/blood_render.wasm']) {
    const mod = new WebAssembly.Module(readFileSync(resolve(ROOT, rel)));
    assert.equal(WebAssembly.Module.imports(mod).length, 0);
  }

  console.log(`  PASS  5. Endurance (50 nests + 50 env + 20 sweeps), deterministic, poly=${polyHeapMb.toFixed(2)} MB, stiff=${stiffHeapMb.toFixed(2)} MB, 0 imports`);
}

console.log('\nALL 5 ITEM #4 (BLOOD-NATIVE FAB & STRUCT EXTENSIONS) DOGFOOD TESTS PASSED!');

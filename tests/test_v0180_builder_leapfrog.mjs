// End-to-end verification suite for blood-forge v0.18.0:
//  Phase 1: Unified Build-It Shopping List (bought/designation rollup, color-grouped sliced filament,
//           consumables, tools, inputs bounds), declarative buildPlan (SDK, CLI, MCP), HTML packet.
//  Phase 2: Exact mechanical primitives (spurGear, gearRack, helicalSpring + undercut/coil-bind diags)
//           and 6 standard COTS hardware components (verifyComponent).
//  Phase 3: Sliding stability SF, mechanism friction-hold margin, coupled rack/gear poses, goals.
//  Phase 4: Flagship Rack-and-Pinion Desk Lift recipe (ballast on/off, 16T/18T, 7x7 bed, 13 steps).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  createForge,
  verifyComponent,
  buildTimeline,
  sampleTimeline,
  renderPrintableShopPacketHtml,
  hexBoltComponent,
  hexNutComponent,
  flatWasherComponent,
  shaftCollarComponent,
  guideRodComponent,
  rubberFootComponent,
} from '../sdk/index.mjs';
import { build as buildDeskLift, meta as deskLiftMeta } from '../examples/08_rack_and_pinion_desk_lift.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI_BIN = resolve(ROOT, 'bin/blood-forge.mjs');
const MCP_BIN = resolve(ROOT, 'bin/blood-forge-mcp.mjs');

async function runMcpSession(requests) {
  const proc = spawn(process.execPath, [MCP_BIN], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = readline.createInterface({ input: proc.stdout });
  const responses = new Map();
  rl.on('line', (line) => {
    const t = line.trim();
    if (!t) return;
    const msg = JSON.parse(t);
    if (msg.id !== undefined) responses.set(msg.id, msg);
  });
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  await new Promise((r, rej) => {
    const to = setTimeout(() => rej(new Error('MCP init timeout')), 15000);
    const iv = setInterval(() => { if (responses.has(0)) { clearInterval(iv); clearTimeout(to); r(); } }, 15);
  });
  for (let i = 0; i < requests.length; i++) {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...requests[i] }) + '\n');
  }
  await new Promise((r, rej) => {
    const to = setTimeout(() => rej(new Error('MCP requests timeout')), 30000);
    const iv = setInterval(() => {
      if (responses.size >= requests.length + 1) { clearInterval(iv); clearTimeout(to); r(); }
    }, 20);
  });
  proc.stdin.end();
  rl.close();
  await new Promise((r) => proc.once('exit', r));
  return requests.map((_, i) => responses.get(i + 1));
}

console.log('Testing blood-forge v0.18.0 (Build-It shopping list, mechanisms, sliding/hold physics, Desk Lift)...');
const forge = await createForge();
const tmp = mkdtempSync(join(tmpdir(), 'bf-v0180-'));

try {
  // ── 1. Phase 1: Declarative bought/designation, filament rollup, consumables, tools, inputs, buildPlan ──
  const spec1 = {
    kind: 'assembly',
    domain: '3d_print',
    title: 'Sensor Bracket Kit',
    parts: [
      { name: 'housing', shape: 'box', sx: 60, sy: 12, sz: 40, restOnFloor: 0, material: 'pla', color: '#ece6d8', colorName: 'ivory' },
      { name: 'cap', shape: 'box', sx: 60, sy: 6, sz: 40, placeOnTopOf: 'housing', gap: 0.5, material: 'pla', color: '#f26a1b', colorName: 'orange', allowFloating: true },
      { name: 'bolt_1', shape: 'cylinder', d: 6.35, h: 25.4, translate: [20, 0, 0], bought: true, buyGroup: 'Hex bolt', buyLabel: 'Hex bolt', designation: '1/4-20 x 1 in hex bolt', allowOverlap: true, allowFloating: true },
      { name: 'bolt_2', shape: 'cylinder', d: 6.35, h: 25.4, translate: [-20, 0, 0], bought: true, buyGroup: 'Hex bolt', buyLabel: 'Hex bolt', designation: '1/4-20 x 1 in hex bolt', allowOverlap: true, allowFloating: true },
    ],
    consumables: [
      { name: '5-minute epoxy', qty: 1, note: 'Bond insert sleeves' },
    ],
    tools: ['7/16 in wrench', 'Deburring tool'],
    inputs: ['10 mm <= housingWidth <= 100 mm'],
    buildPlan: {
      title: 'Sensor Bracket Kit',
      about: 'Two printed PLA parts and two 1/4-20 bolts.',
      steps: [
        { title: 'Print housing and cap', phase: 'print_parts', show: ['housing', 'cap'], activeSolids: ['housing'], note: 'Print flat with no supports.' },
        { title: 'Install mounting bolts', phase: 'hardware', add: ['bolt_1', 'bolt_2'], note: 'Insert both 1/4-20 hex bolts.' },
      ],
    },
  };
  const r1 = forge.design(spec1);
  assert.equal(r1.ok, true, 'Phase 1 design ok');
  assert.equal(r1.hardwareBom.items.length, 1, 'Identical bought bolts must roll up into 1 BOM line');
  assert.equal(r1.hardwareBom.items[0].neededQty, 2, 'Rolled up bolt qty must be 2');
  assert.equal(r1.hardwareBom.items[0].designation, '1/4-20 x 1 in hex bolt');
  assert.equal(r1.shoppingList.hardware.length, 1);
  assert.ok(r1.shoppingList.hardware[0].line.includes('(2)'), `Expected (2) in hardware line: ${r1.shoppingList.hardware[0].line}`);
  assert.equal(r1.shoppingList.filament.length, 2, 'Ivory & orange filament groups');
  assert.equal(r1.shoppingList.consumables.length, 1);
  assert.equal(r1.shoppingList.tools.all.length, 2);
  assert.equal(r1.buildPlan.steps.length, 2);
  const preSliceMass = r1.shoppingList.totalFilamentG;
  r1.slice({ layerHeightMm: 0.2, nozzleWidthMm: 0.4, infillPct: 20, wallLoops: 3 });
  assert.ok(r1.shoppingList.filament.every((f) => f.massSource === 'sliced'), 'Recomputed filament should use real slicer');
  assert.ok(r1.shoppingList.totalFilamentG < preSliceMass, 'Sliced 20% infill mass must be < 100% solid estimate');
  const md1 = r1.toShopMarkdown();
  assert.ok(md1.includes('## Shopping List (Buy)'), 'README_SHOP must include Shopping List (Buy)');
  assert.ok(md1.includes('## Tools Required'), 'README_SHOP must include Tools Required');
  assert.ok(md1.includes('## Step-by-Step Assembly Guide (2 Steps)'), 'README_SHOP must include Assembly Guide');
  const html1 = r1.toBuildPacketHtml();
  assert.ok(html1.includes('<!doctype html>') && html1.includes('1/4-20 x 1 in hex bolt') && !html1.includes('Woodworker’s Tip:'), 'Printable HTML packet must render 3d_print hardware list');

  // CLI --build-packet-html & --packet
  const specFile = join(tmp, 'sensor.json');
  const cliOut = join(tmp, 'cli-out');
  writeFileSync(specFile, JSON.stringify(spec1));
  const cliStdout = execFileSync(process.execPath, [CLI_BIN, 'design', '--spec', specFile, '--out-dir', cliOut, '--out-name', 'sensor', '--packet', '--build-packet-html'], { cwd: ROOT, encoding: 'utf8' });
  const cliRes = JSON.parse(cliStdout);
  assert.equal(cliRes.ok, true, 'CLI design ok');
  assert.ok(existsSync(join(cliOut, 'sensor-build-packet.html')), 'CLI must emit sensor-build-packet.html');

  // MCP inspect_build('shoppingList'|'buildPlan') & export_artifacts({ buildPacketHtml: true })
  const mcpOut = join(tmp, 'mcp-out');
  const mcpResp = await runMcpSession([
    { method: 'tools/call', params: { name: 'design', arguments: { spec: spec1, buildId: 'sb1', includeBlueprintPng: false } } },
    { method: 'tools/call', params: { name: 'inspect_build', arguments: { buildId: 'sb1', section: 'shoppingList' } } },
    { method: 'tools/call', params: { name: 'inspect_build', arguments: { buildId: 'sb1', section: 'buildPlan' } } },
    { method: 'tools/call', params: { name: 'export_artifacts', arguments: { buildId: 'sb1', outDir: mcpOut, name: 'sensor_mcp', buildPacketHtml: true } } },
  ]);
  const slPayload = JSON.parse(mcpResp[1].result.content[0].text);
  assert.equal(slPayload.shoppingList.hardware.length, 1);
  const bpPayload = JSON.parse(mcpResp[2].result.content[0].text);
  assert.equal(bpPayload.buildPlan.steps.length, 2);
  const expPayload = JSON.parse(mcpResp[3].result.content[0].text);
  assert.equal(expPayload.ok, true);
  assert.ok(existsSync(join(mcpOut, 'sensor_mcp-build-packet.html')), 'MCP must emit sensor_mcp-build-packet.html');
  console.log('  PASS  1. Phase 1 unified Shopping List, sliced filament rollup, buildPlan, CLI & MCP HTML packet');

  // ── 2. Phase 2: Involute spur gear, mating rack, helical spring & 6 standard COTS components ──
  const g16 = forge.Solid.spurGear({ name: 'pinion16', teeth: 16, dp: 12, width: 12.7, boreD: 6.8 });
  assert.equal(g16.validate().openEdges, 0, '16T gear watertight');
  assert.equal(g16.gearMeta.undercutRisk, true, '16T 20deg PA must flag undercutRisk');
  assert.ok(Math.abs(g16.gearMeta.pitchDiameterMm - (16 * 25.4) / 12) < 0.01, 'Exact 12 DP 16T pitch dia');

  const g18 = forge.Solid.spurGear({ name: 'pinion18', teeth: 18, dp: 12, width: 12.7, boreD: 6.8 });
  assert.equal(g18.validate().openEdges, 0, '18T gear watertight');
  assert.equal(g18.gearMeta.undercutRisk, false, '18T 20deg PA clears undercut limit');

  const rack = forge.Solid.gearRack({ name: 'rack', teeth: 16, dp: 12, width: 10.16, plainEndMm: 8 });
  assert.equal(rack.validate().openEdges, 0, 'gearRack watertight');
  assert.ok(Math.abs(rack.rackMeta.pitchMm - Math.PI * (25.4 / 12)) < 0.01, 'Exact rack pitch match');

  const sprOk = forge.Solid.helicalSpring({ name: 'spr_ok', od: 12.7, wireD: 1.15, freeLen: 19.05, activeCoils: 5, totalCoils: 7, compressedLen: 14.0 });
  assert.equal(sprOk.validate().openEdges, 0, 'helicalSpring watertight');
  assert.equal(sprOk.springMeta.coilBind, false);
  assert.ok(sprOk.springMeta.rateLbPerIn > 8 && sprOk.springMeta.rateLbPerIn < 25, `Reasonable rateLbPerIn: ${sprOk.springMeta.rateLbPerIn}`);

  const sprBind = forge.Solid.helicalSpring({ name: 'spr_bind', od: 12.7, wireD: 1.15, freeLen: 19.05, activeCoils: 5, totalCoils: 7, compressedLen: 8.0 });
  assert.equal(sprBind.springMeta.coilBind, true, 'Compressed below solid height must flag coilBind');
  const bindAsm = forge.assembly('BindCheck').add(sprBind, { allowFloating: true }).verify('mechanical');
  assert.equal(bindAsm.ok, false, 'Coil bind must fail report.ok');
  assert.ok(bindAsm.diagnostics.some((d) => d.code === 'DFM_SPRING_COIL_BIND'), 'Must emit DFM_SPRING_COIL_BIND');

  // Verify all 6 built-in standard hardware components
  const stdComps = [hexBoltComponent, hexNutComponent, flatWasherComponent, shaftCollarComponent, guideRodComponent, rubberFootComponent];
  for (const comp of stdComps) {
    const vRes = verifyComponent(forge, comp);
    assert.equal(vRes.ok, true, `Component ${comp.id} must pass verifyComponent: ${JSON.stringify(vRes.failures || [])}`);
  }
  console.log('  PASS  2. Phase 2 spurGear, gearRack, helicalSpring (rate + coil-bind) & 6/6 standard COTS components verified');

  // ── 3. Phase 3: Sliding SF, Mechanism Hold Margin, Coupled Poses & Goals ──
  const gPitchR = g18.gearMeta.pitchRadiusMm;
  const coupledSpec = {
    kind: 'assembly',
    domain: 'mechanical',
    title: 'Coupled Gear-Rack Test',
    parts: [
      { name: 'base', shape: 'box', sx: 140, sy: 10, sz: 60, restOnFloor: 0, material: 'steel_1018' },
      { name: 'pinion', shape: 'spurGear', teeth: 18, dp: 12, width: 12, boreD: 6.8, axis: 'z', centered: true, translate: [0, 50, 0], allowFloating: true, allowOverlap: true },
      { name: 'rack', shape: 'gearRack', teeth: 14, dp: 12, width: 10, rotate: [90, 0, 90], translate: [gPitchR + 0.15, 12, 0], allowFloating: true, allowOverlap: true },
    ],
    stability: {
      loads: [{ name: 'frame', massKg: 0.4, pos: [0, 30, 0] }],
      tippingForceN: 2.0,
      slidingForceN: 10.0,
      heightY: 50,
      footFrictionMu: 0.25,
      minTippingSF: 1.5,
      minSlidingSF: 1.5,
    },
    mechanismHold: {
      loadMassKg: 0.5,
      pitchRadiusMm: gPitchR,
      frictionTorqueNm: 0.05,
      slickFactor: 0.7,
      minHoldSF: 1.3,
    },
    poses: {
      driven: {
        sweepSteps: 4,
        transforms: {
          pinion: { pivot: [0, 50, 0], rotate: [0, 0, -90] },
          rack: { coupledTo: { part: 'pinion', kind: 'rack', pitchRadiusMm: gPitchR, rotAxis: 'z', moveAxis: 'y', sign: -1 } },
        },
      },
    },
  };
  const rc = forge.design(coupledSpec);
  const weighed = forge.design({
    ...coupledSpec,
    stability: { ...coupledSpec.stability, partMassKg: { base: '600 g', pinion: 0.02, rack: 0.01 } },
  });
  assert.equal(weighed.stability.totalMassKg, 1.03, 'Measured masses replace estimates and external loads add once');
  assert.throws(
    () => forge.design({ ...coupledSpec, stability: { ...coupledSpec.stability, partMassKg: { bogus_part: 0.5 } } }),
    { code: 'INPUT_UNKNOWN_PART' },
    'Unknown partMassKg key must fail closed',
  );
  for (const badMassMap of [{ base: -0.1 }, [0.5], null]) {
    assert.throws(
      () => forge.design({ ...coupledSpec, stability: { ...coupledSpec.stability, partMassKg: badMassMap } }),
      { code: 'INPUT_INVALID_PARAM' },
      `Invalid partMassKg ${JSON.stringify(badMassMap)} must fail closed`,
    );
  }
  assert.ok(rc.diagnostics.some((d) => d.code === 'BALANCE_LOW_SLIDING_SF'), 'High sliding force must trigger BALANCE_LOW_SLIDING_SF');
  assert.ok(rc.diagnostics.some((d) => d.code === 'POSE_LOW_HOLD_MARGIN'), 'Low hold torque must trigger POSE_LOW_HOLD_MARGIN');
  assert.ok(rc.diagnostics.some((d) => d.code === 'DFM_PINCH_HAZARD'), 'Gear+rack must emit DFM_PINCH_HAZARD');
  const expectedDy = gPitchR * (Math.PI / 2);
  const rackBaseY = rc.exportParts.find((p) => p.name === 'rack').bbox().min[1];
  const rackDrivenY = rc.poses.driven.parts.find((p) => p.name === 'rack').bbox().min[1];
  assert.ok(Math.abs((rackDrivenY - rackBaseY) - expectedDy) < 0.05, `Coupled rack dy=${(rackDrivenY - rackBaseY).toFixed(3)} != expected ${expectedDy.toFixed(3)}`);
  const goalReview = forge.buildReview(rc, { minSlidingSF: 1.5, minHoldSF: 1.3 });
  assert.equal(goalReview.readyToShip, false);
  assert.equal(goalReview.goalChecks.find((g) => g.name === 'minSlidingSF')?.outcome, 'fail');
  assert.equal(goalReview.goalChecks.find((g) => g.name === 'minHoldSF')?.outcome, 'fail');
  console.log('  PASS  3. Phase 3 sliding SF, mechanismHold margin, coupledTo exact kinematics & goals');

  // ── 4. Phase 4: Flagship Rack-and-Pinion Desk Lift Recipe ──
  const dl = await buildDeskLift(forge, deskLiftMeta.defaults);
  assert.equal(dl.ok, true, 'Desk lift default ok');
  assert.equal(dl.interferences.length, 0, 'Desk lift default 0 interferences');
  assert.equal(dl.detachedParts.length, 0, 'Desk lift default 0 detached parts');
  const liftParts = Object.fromEntries(dl.exportParts.map(part => [part.name, part]));
  // Inspect meshes independently so an allowOverlap exemption cannot hide missing cuts.
  for (const [host, hardware] of [
    ['frame', 'axle_bolt'], ['knob', 'knob_screw'], ['crank', 'knob_screw'],
    ['platform', 'rod_L'], ['platform', 'rod_R'], ['platform', 'rack_screw'],
    ['rack', 'rack_screw'], ['rack', 'rack_nut'], ['gear', 'rack'],
  ]) {
    const a = liftParts[host];
    const b = liftParts[hardware];
    assert.ok(a.bbox().min.every((min, i) => min < b.bbox().max[i] && a.bbox().max[i] > b.bbox().min[i]),
      `${hardware} must reach ${host}`);
    assert.equal(a.intersects(b, 0.001).collides, false, `${hardware} penetrates ${host}`);
  }
  assert.equal(dl.poses.lifted.sweepInterferenceCount, 0);
  for (const name of ['rack', 'platform', 'rod_L', 'collar_L', 'test_block']) {
    const raised = dl.poses.lifted.parts.find(part => part.name === name);
    assert.ok(Math.abs(raised.bbox().min[1] - liftParts[name].bbox().min[1] - 76.2) < 0.001, name);
  }
  assert.equal(dl.partReports.filter((p) => !p.isManifold).length, 0, 'All desk lift parts watertight');
  assert.equal(dl.buildPlan.steps.length, 13, 'Desk lift has 13 build steps');
  assert.equal(dl.shoppingList.hardware.length, 13, 'Desk lift has all 13 bought hardware groups');
  assert.equal(dl.shoppingList.filament.length, 3, 'Desk lift has ivory/orange/teal filament groups');
  assert.equal(dl.shoppingList.consumables.length, 4, 'Desk lift has 4 consumables');
  assert.ok(dl.shoppingList.filament.every((f) => f.massSource === 'sliced'), 'Desk lift filament uses real 2.5D slice');
  assert.equal(dl.stability.slidingOk, true, 'Ballasted desk lift passes sliding SF');
  assert.ok(dl.mechanismHold.holdSF >= 1.3, 'Desk lift passes hold SF');
  const spring = liftParts.spring.springMeta;
  const installedLength = liftParts.washer_outer.bbox().min[2] - liftParts.washer_inner.bbox().max[2];
  assert.ok(Math.abs(installedLength - spring.compressedLenMm) < 0.001);
  assert.ok(installedLength > spring.solidHeightMm);
  const preload = spring.rateNPerMm * (spring.freeLenMm - installedLength);
  assert.ok(Math.abs(dl.mechanismHold.holdTorqueNm - preload * 0.18 * 0.012) < 1e-5);
  assert.ok(dl.tryIt.notes.some(note => note.includes(`μ = ${dl.stability.footFrictionMu}`)));
  assert.ok(dl.diagnostics.some((d) => d.code === 'DFM_GEAR_UNDERCUT'), '16T pinion flags undercut warning');
  assert.ok(dl.actions.some((a) => a.kind === 'slider' && a.id === 'crank_lift'), 'Continuous Try-It slider present');
  assert.equal(dl.tryIt.scenes.length, 2, 'Two named Try-It scenes present');
  const tl = buildTimeline(dl.buildPlan, { focus: dl.camera.target });
  assert.ok(sampleTimeline(tl, tl.totalSec * 0.5).visibleSolids.size > 0, 'Timeline sampling clean');
  const dlMarkdown = dl.toShopMarkdown();
  assert.ok(dlMarkdown.includes('## Print Bed Layout'));
  assert.ok(dlMarkdown.includes('## Step-by-Step Assembly Guide (13 Steps)'));
  const dlHtml = renderPrintableShopPacketHtml(dl);
  assert.ok(dlHtml.includes('3/8 x 2 x 6 in steel flat bar'), 'HTML packet includes ballast designation');
  assert.ok(dlHtml.includes(`about ${Math.round(spring.rateLbPerIn)} lb/in`));
  const mfBytes = dl.to3MF({ slicer: 'bambu' });
  assert.ok(mfBytes && mfBytes.byteLength > 1000, 'Desk lift .3MF export valid');

  const dlNoBallast = await buildDeskLift(forge, { ...deskLiftMeta.defaults, includeBallast: false });
  assert.equal(dlNoBallast.ok, false, 'Unballasted desk lift must fail sliding stability');
  const barKg = liftParts.ballast.validate().volumeMm3 * 7.85e-6;
  assert.ok(Math.abs(dl.stability.totalMassKg - dlNoBallast.stability.totalMassKg - barKg) < 0.001);
  assert.ok(dlNoBallast.stability.totalMassKg < 0.55, 'Count sliced PLA, hardware and test block once');
  assert.ok(dlNoBallast.diagnostics.some((d) => d.code === 'BALANCE_LOW_SLIDING_SF'), 'Unballasted emits BALANCE_LOW_SLIDING_SF');

  const dl18 = await buildDeskLift(forge, { ...deskLiftMeta.defaults, gearTeeth: 18 });
  assert.equal(dl18.diagnostics.filter((d) => d.code === 'DFM_GEAR_UNDERCUT').length, 0, '18T pinion clears undercut warning');
  const largestLift = await buildDeskLift(forge, Object.fromEntries(deskLiftMeta.sliders.map(s => [s.key, s.max])));
  assert.equal(largestLift.ok, true, 'Maximum slider settings must fit the bed and meet the margins');
  assert.ok(largestLift.mechanismHold.loadMassKg > dl.mechanismHold.loadMassKg);
  console.log('  PASS  4. Phase 4 Rack-and-Pinion Desk Lift (0 clashes, 13 steps, 13 hw + 3 sliced filaments + 4 extras, ballast & 18T checks)');

  console.log('\nALL v0.18.0 builder leapfrog tests PASSED');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

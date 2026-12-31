// Comprehensive v0.3 dogfooding suite testing realistic multi-turn agent build + change-response loops,
// self-repair via pinpoint diagnostics, floating-part detection, diffReports, kernel/SDK guards, and CLI error recovery.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReview, createForge, diffReports } from '../sdk/index.mjs';
import { defineComponent, Frame3D, Port } from 'blood-forge/component';
import * as r2 from '../examples/02_cement_water_feature.mjs';
import * as r5 from '../examples/05_trailer_frame.mjs';

const forge = await createForge();
const { CrossSection, Solid, FrameModel, Catalog, optimizeCutList, analyzeTrailerBalance } = forge;
const close = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol, `${a} !≈ ${b} (tol=${tol})`);

// 1. Enclosure build + iterative change request (widen +20mm, 2nd USB-C cutout, mounting ears, lidGap=0)
function buildEnclosureV(opts) {
  const { L, W, H, t, secondUsb, ears, lidGap } = opts;
  const outer = CrossSection.roundedRect(L, W, 6, 5, true);
  const inner = outer.offset(-t, 'miter', 2.5, 5);
  const floor = outer.extrude(2.4).restOnFloor(0).withMeta({ name: 'floor', color: Catalog.materials.pla.color, material: 'PLA' });
  const frontCutouts = [{ type: 'roundedRect', x: 0, y: 12, w: 10, h: 4.5, r: 1.8 }];
  if (secondUsb) frontCutouts.push({ type: 'roundedRect', x: 22, y: 12, w: 10, h: 4.5, r: 1.8 });
  const frontWall = Solid.wallWithCutouts(L - 12, H, t, frontCutouts, { name: 'front_wall', color: Catalog.materials.pla.color, material: 'PLA' })
    .placeOnTopOf(floor).align({ maxZ: W * 0.5 });
  const backWall = Solid.wallWithCutouts(L - 12, H, t, [], { name: 'back_wall', color: Catalog.materials.pla.color, material: 'PLA' })
    .placeOnTopOf(floor).align({ minZ: -W * 0.5 });
  const leftWall = Solid.wallWithCutouts(W, H, t, [], { name: 'left_wall', color: Catalog.materials.pla.color, material: 'PLA' })
    .rotateY(90).placeOnTopOf(floor).align({ minX: -L * 0.5 });
  const rightWall = Solid.wallWithCutouts(W, H, t, [], { name: 'right_wall', color: Catalog.materials.pla.color, material: 'PLA' })
    .rotateY(90).placeOnTopOf(floor).align({ maxX: L * 0.5 });
  const lid = outer.extrude(2.8).placeOnTopOf(frontWall, lidGap).withMeta({ name: 'lid', color: Catalog.materials.petg.color, material: 'PETG' });
  const asm = forge.assembly('Dogfood Enclosure').addMany([floor, frontWall, backWall, leftWall, rightWall, lid]);
  if (ears) {
    const earShape = CrossSection.roundedRect(18, 16, 4, 4, true).subtract(CrossSection.circle(2.2, 16));
    asm.add(earShape.extrude(3).restOnFloor(0).align({ maxX: -L * 0.5 + 1, centerZ: 0 }).withMeta({ name: 'mount_ear_l', color: [0.16, 0.72, 0.58] }));
    asm.add(earShape.extrude(3).restOnFloor(0).align({ minX: L * 0.5 - 1, centerZ: 0 }).withMeta({ name: 'mount_ear_r', color: [0.16, 0.72, 0.58] }));
  }
  return asm.verify('3d_print', { allowFloatingParts: lidGap > 0 });
}
const encV1 = buildEnclosureV({ L: 100, W: 70, H: 30, t: 2.6, secondUsb: false, ears: false, lidGap: 0 });
const encV2 = buildEnclosureV({ L: 120, W: 70, H: 30, t: 2.6, secondUsb: true, ears: true, lidGap: 0 });
assert.equal(encV1.ok, true, `encV1 failed: ${encV1.warnings.join('; ')}`);
assert.equal(encV2.ok, true, `encV2 failed: ${encV2.warnings.join('; ')}`);
const encDiff = diffReports(encV1, encV2);
assert.deepEqual(encDiff.partsAdded.sort(), ['mount_ear_l', 'mount_ear_r']);
assert.ok(encDiff.partsMoved.some((p) => p.name === 'front_wall'));
assert.ok(encV2.toSTL().byteLength > encV1.toSTL().byteLength * 0.8);
assert.ok(encV2.to3MF().byteLength > 500);
assert.ok(encV2.toBlueprintSVG().includes('ISOMETRIC 3D'));
console.log('  PASS Loop 1: enclosure v1->v2 change request + diffReports + STL/3MF/SVG');

// 2. Trailer FEA self-repair (SINGULAR_DOF + combo typo warning) -> load upgrade -> hotspot upsize via setSection -> real balance check
const fmBad = new FrameModel()
  .addNode('H', -1150, 420, 0).defSupport('H', true, true, false, false, false, false) // missing DZ => SINGULAR_DOF
  .addNode('A', 1500, 420, 0).defSupport('A', false, true, false, false, false, false)
  .addMaterial('S', 'steel_a500b')
  .addSection('SEC', 'rhs_2x3x0120')
  .addMember('M0', 'H', 'A', 'S', 'SEC')
  .addMemberDistLoad('M0', 'FY', -5, -5, 0, null, 'Payload');
const badSolve = fmBad.solve({ TypoLoad: 1.5 });
assert.equal(badSolve.ok, false);
assert.equal(badSolve.diagnostic.kind, 'SINGULAR_DOF');
assert.ok(badSolve.warnings.some((w) => w.includes('TypoLoad')));
assert.ok(badSolve.warnings.some((w) => w.includes('apply 0 load')));

// Repair & test zero-load combo failure in assembly()
fmBad.defSupport('H', true, true, true, false, false, false);
fmBad.defSupport('A', false, true, true, false, false, false);
const zeroComboAsm = forge.assembly('ZeroComboCheck')
  .add(Solid.box(2650, 76, 51).align({ minX: -1150, centerY: 420, centerZ: 0 }))
  .withFrame(fmBad, { TypoLoad: 1.5 })
  .verify('steel_frame');
assert.equal(zeroComboAsm.ok, false);
assert.ok(zeroComboAsm.feaWarnings.some((w) => w.includes('apply 0 load')));

// Real trailer physics sweep (50% low, 63% safe, 70% high)
const tLow = await r5.build(forge, { axleOffsetPct: 50 });
const tDef = await r5.build(forge);
const tHigh = await r5.build(forge, { axleOffsetPct: 70 });
assert.ok(tLow.balance.tongueWeightPct < 5, `expected low tongue weight at 50%, got ${tLow.balance.tongueWeightPct}`);
assert.equal(tLow.balance.inSafeBand, false);
assert.equal(tDef.balance.inSafeBand, true, `expected default 63% in safe band, got ${tDef.balance.tongueWeightPct}`);
assert.ok(tHigh.balance.tongueWeightPct > 15, `expected high tongue weight at 70%, got ${tHigh.balance.tongueWeightPct}`);

// Upgrade trailer deck to 3000mm & 1600kg payload -> detect hotspot -> upsize via setSection
const fmT = new FrameModel()
  .addNode('H', -1150, 420, 0).defSupport('H', true, true, true, false, false, false)
  .addNode('FL', 0, 420, -762).addNode('FR', 0, 420, 762)
  .addNode('AL', 1950, 420, -762).defSupport('AL', false, true, true, false, false, false)
  .addNode('AR', 1950, 420, 762).defSupport('AR', false, true, false, false, false, false)
  .addNode('RL', 3000, 420, -762).addNode('RR', 3000, 420, 762)
  .addMaterial('A500B', 'steel_a500b')
  .addSection('RAIL', 'shs_1_5x1_5x0120')
  .addSection('CROSS', 'shs_1_5x1_5x0120')
  .addMember('TL', 'H', 'FL', 'A500B', 'RAIL')
  .addMember('TR', 'H', 'FR', 'A500B', 'RAIL')
  .addMember('L1', 'FL', 'AL', 'A500B', 'RAIL')
  .addMember('R1', 'FR', 'AR', 'A500B', 'RAIL')
  .addMember('L2', 'AL', 'RL', 'A500B', 'RAIL')
  .addMember('R2', 'AR', 'RR', 'A500B', 'RAIL')
  .addMember('CF', 'FL', 'FR', 'A500B', 'CROSS')
  .addMember('CA', 'AL', 'AR', 'A500B', 'CROSS')
  .addMember('CR', 'RL', 'RR', 'A500B', 'CROSS')
  .addMemberDistLoad('L1', 'FY', -2.62, -2.62, 0, null, 'Payload')
  .addMemberDistLoad('R1', 'FY', -2.62, -2.62, 0, null, 'Payload')
  .addMemberDistLoad('L2', 'FY', -2.62, -2.62, 0, null, 'Payload')
  .addMemberDistLoad('R2', 'FY', -2.62, -2.62, 0, null, 'Payload');
const beamGeom = [Solid.box(4150, 60, 1524).align({ minX: -1150, centerY: 420, centerZ: 0 })];
const trV1 = forge.assembly('Heavy Trailer v1').addMany(beamGeom).withFrame(fmT, { Payload: 1.5 }).withCutList([{ label: 'R', length: 3000 }, { label: 'C', length: 1524 }], 6096, 3.2).verify('steel_frame', { minSafetyFactor: 2.0 });
assert.equal(trV1.ok, false);
assert.ok(trV1.feaHotspots.length > 0);
assert.ok(trV1.warnings.some((w) => w.includes('hotspot:')));
fmT.setSection('RAIL', 'rhs_2x4x0120');
const trV2 = forge.assembly('Heavy Trailer v2').addMany(beamGeom).withFrame(fmT, { Payload: 1.5 }).withCutList([{ label: 'R', length: 3000 }, { label: 'R2', length: 1800 }, { label: 'C', length: 1524 }], 6096, 3.2).verify('steel_frame', { minSafetyFactor: 2.0 });
assert.equal(trV2.ok, true, `trV2 failed: ${trV2.warnings.join('; ')}`);
const trDiff = diffReports(trV1, trV2);
assert.equal(trDiff.okChanged, true);
assert.ok(trDiff.feaDelta.deltaSF > 0);
assert.equal(trDiff.metricsDelta.maxVmStressMpa.delta, trDiff.feaDelta.deltaMaxVm);
assert.equal(trDiff.metricsDelta.safetyFactor.delta, trDiff.feaDelta.deltaSF);
assert.equal(trDiff.metricsDelta.maxDeflectionMm.delta, trDiff.feaDelta.deltaMaxDisp);
assert.equal(trDiff.metricsDelta.cutWastePct.delta, trDiff.cutListDelta.deltaWastePct);
assert.equal(trDiff.feaDelta.deltaSF, Number((trDiff.feaDelta.afterSF - trDiff.feaDelta.beforeSF).toFixed(2)));
assert.equal(trDiff.feaDelta.deltaMaxVm, Number((trDiff.feaDelta.afterMaxVm - trDiff.feaDelta.beforeMaxVm).toFixed(2)));
assert.equal(trDiff.cutListDelta.deltaWastePct, Number((trDiff.cutListDelta.afterWastePct - trDiff.cutListDelta.beforeWastePct).toFixed(2)));
console.log(`  PASS Loop 2: trailer self-repair + real balance (${tLow.balance.tongueWeightPct.toFixed(1)}% -> ${tDef.balance.tongueWeightPct.toFixed(1)}% -> ${tHigh.balance.tongueWeightPct.toFixed(1)}%) + hotspot upsize + exact diff parity`);

// 3. Cast cement fountain + draft angle repair (1 deg -> 7 deg + wider basin)
const ftBad = await r2.build(forge, { draftDeg: 1 });
assert.ok(ftBad.warnings.some((w) => w.includes('Draft angle < 3')));
const ftGood = await r2.build(forge, { draftDeg: 7, basinRadius: 240 });
assert.equal(ftGood.ok, true);
assert.equal(ftGood.warnings.length, 0);
assert.ok(ftGood.metrics.concreteLiters > ftBad.metrics.concreteLiters);
console.log('  PASS Loop 3: cement fountain draft repair (1° -> 7°, wider basin)');

// 4. Workshop bench floating-shelf catch -> repair via placeOnTopOf -> lengthen to 2100mm
const leg = Solid.box(88.9, 820, 88.9, true, { name: 'leg' }).restOnFloor(0);
const apron = Solid.box(1400, 88.9, 38.1, true, { name: 'apron' }).align({ minX: leg.bbox().min[0], maxY: 288.9, centerZ: 0 });
const floatingShelf = Solid.box(1400, 19, 400, true, { name: 'lower_shelf' }).align({ minX: leg.bbox().max[0] + 20, minY: apron.bbox().max[1] + 15, centerZ: 0 });
const benchV1 = forge.assembly('Bench Floating Check').addMany([leg, apron, floatingShelf]).verify('wood');
assert.equal(benchV1.ok, false);
assert.equal(benchV1.detachedParts.length, 1);
assert.equal(benchV1.detachedParts[0].part, 'lower_shelf');
close(benchV1.detachedParts[0].gapMm, 15.0, 0.2);

const seatedShelf = Solid.box(2100, 19, 400, true, { name: 'lower_shelf' }).placeOnTopOf(apron, 0).align({ minX: leg.bbox().min[0], centerZ: 0 });
const benchV2 = forge.assembly('Bench Fixed').addMany([leg, apron, seatedShelf]).verify('wood');
assert.equal(benchV2.ok, true, `benchV2 failed: ${benchV2.warnings.join('; ')}`);
assert.equal(benchV2.detachedParts.length, 0);
const benchDiff = diffReports(benchV1, benchV2);
assert.equal(benchDiff.okChanged, true);
assert.ok(benchDiff.partsMoved.some((p) => p.name === 'lower_shelf'));
console.log('  PASS Loop 4: floating shelf detected (15 mm gap) -> fixed via placeOnTopOf + lengthened');

// 5. Kernel/SDK guards & CLI error recovery + docs/skill/diff commands
assert.equal(CrossSection.rect(10, 10, true).offset(-20).isEmpty(), true);
assert.equal(CrossSection.rect(10, 10, true).offset(-8).isEmpty(), true);
assert.throws(() => CrossSection.rect(10, 10, true).offset(-20).extrude(5), /empty CrossSection/);
assert.throws(() => Solid.beamBetween([0, 0, 0], [0, 0, 0], 50, 50, 3), /distinct endpoints/);
assert.throws(() => Solid.wallWithCutouts(100, 40, 3, [{ type: 'circle', x: 0, y: 20, r: -2 }]), /cutout\[0\]/);
assert.throws(() => new FrameModel().addNode('A', 0, 0, 0).addNode('A', 100, 0, 0), /Duplicate node/);
assert.throws(() => new FrameModel().addNode('A', 0, 0, 0).addNode('B', 100, 0, 0).addMaterial('S', 'steel_a500b').addSection('R', 'rhs_2x3x0120').addMember('M1', 'A', 'B', 'S', 'R').addMember('M1', 'A', 'B', 'S', 'R'), /Duplicate member/);
assert.throws(() => optimizeCutList([{ label: 'UltraLongBeam', length: 3000 }], 2438, 3.2), /UltraLongBeam.*3000/);
assert.throws(() => analyzeTrailerBalance([{ massKg: 100, x: 0 }], 500, 500), /distinct hitchX/);
assert.equal(forge.assembly('Empty').verify('generic').ok, false);

const tmp = mkdtempSync(join(tmpdir(), 'bf-dogfood-'));
try {
  // CLI docs & skill
  assert.ok(execFileSync('node', ['bin/blood-forge.mjs', 'docs'], { encoding: 'utf8' }).includes('blood-forge'));
  assert.ok(execFileSync('node', ['bin/blood-forge.mjs', 'skill'], { encoding: 'utf8' }).includes('name: blood-forge'));

  // CLI --eval supporting ESM import/export + --json output + --out-name
  const esmEval = `import { createForge } from 'blood-forge';
export const meta = { defaults: { w: 40 } };
export async function build(f, p) {
  return f.assembly('EvalBox').add(f.Solid.box(p.w, 20, 30).restOnFloor()).verify('3d_print');
}`;
  const out1 = JSON.parse(execFileSync('node', [
    'bin/blood-forge.mjs', 'run', '--eval', esmEval, '--out-dir', tmp, '--out-name', 'v1', '--json',
  ], { encoding: 'utf8' }));
  const out2 = JSON.parse(execFileSync('node', [
    'bin/blood-forge.mjs', 'run', '--eval', esmEval, '--params', '{"w":60}', '--out-dir', tmp, '--out-name', 'v2', '--json', '--diff', join(tmp, 'v1.report.json'),
  ], { encoding: 'utf8' }));
  assert.equal(out1.ok, true);
  assert.equal(out2.ok, true);
  assert.ok(existsSync(join(tmp, 'v1.report.json')));
  assert.ok(out2.diff.metricsDelta.volumeCm3.delta > 0);

  const cliDiff = JSON.parse(execFileSync('node', ['bin/blood-forge.mjs', 'diff', join(tmp, 'v1.report.json'), join(tmp, 'v2.report.json')], { encoding: 'utf8' }));
  assert.ok(cliDiff.metricsDelta.volumeCm3.delta > 0);

  // CLI syntax error emits parseable JSON { ok: false, error }
  const badCli = spawnSync('node', ['bin/blood-forge.mjs', 'run', '--eval', 'async function build(f) { return (((; }'], { encoding: 'utf8' });
  assert.equal(badCli.status, 1);
  const badJson = JSON.parse(badCli.stdout);
  assert.equal(badJson.ok, false);
  assert.equal(badJson.error.name, 'SyntaxError');
  assert.ok(badJson.error.hint.length > 5);
  console.log('  PASS Loop 5: kernel/SDK guards + CLI (docs, skill, ESM --eval, --json, --diff, JSON SyntaxError)');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// 6. The documented .bf.mjs template must run in native ESM, outside the MCP loader.
{
  const sdk = await import('blood-forge');
  assert.equal(defineComponent, sdk.defineComponent);
  assert.equal(Frame3D, sdk.Frame3D);
  assert.ok(new Port('seat', Frame3D.world(), { kind: 'face' }) instanceof sdk.Port);
  const move = (dy, sweepSteps) => ({ sweepSteps, transforms: { lid: { translate: [0, dy, 0] } } });
  const report = forge.design({
    kind: 'assembly',
    parts: [{ name: 'lid', shape: 'box', sx: 10, sy: 10, sz: 10, translate: [40, 200, 0] }],
    components: [{ use: 'gas-strut', as: 'lift', mount: {
      base_pivot: [0, 0, 0], rod_pivot: { part: 'lid', point: [0, 200, 0] },
    } }],
    poses: { open: move(35, 4), fine: move(35, 24), retract: move(-30, 0) },
  });
  for (const [pose, range] of Object.entries({ open: [200, 235], fine: [200, 235], retract: [170, 200] })) {
    const [link] = report.poseSummary[pose].linkages;
    assert.deepEqual([link.minObservedMm, link.maxObservedMm], range);
    assert.ok(link.inRange);
  }
  assert.match(report.toShopMarkdown({ units: 'mm' }), /lift: 200.*235/);
  const raw = forge.design({
    kind: 'assembly',
    parts: [
      { name: 'arm', shape: 'box', sx: 5, sy: 5, sz: 5, translate: [40, 0, 0] },
      { name: 'link', shape: 'beam', p0: [0, 0, 0], p1: [30, 0, 0], b: 3, h: 3 },
    ],
    poses: { extend: { transforms: {
      arm: { translate: [20, 0, 0] },
      link: { trackBetween: { a: [0, 0, 0], b: { part: 'arm', point: [40, 0, 0] }, minLen: 50 } },
    } } },
  });
  const pose = raw.poses.extend;
  assert.equal(pose.ok, false);
  assert.equal(pose.linkages[0].inRange, false);
  assert.equal(pose.strokeViolations[0].atT, 0);
  assert.equal(pose.strokeViolations[0].actualLen, 40);
  console.log('  PASS Loop 6: native component imports and complete stroke ranges');
}

// 7. Distinguish tension and light compression even when both return SF 999.
{
  const fm = new FrameModel().addMaterial('S', 'steel_a500b').addSection('tube', 'shs_2x2x0120');
  for (const [side, x] of [['L', 0], ['R', 900]]) {
    fm.addNode(side, x, 0, 0).addNode(side + 'top', x, 1000, 0)
      .defSupport(side, true, true, true, true, true, true)
      .addMember(side, side, side + 'top', 'S', 'tube')
      .addNodalLoad(side + 'top', 'FY', -1, side);
  }
  const combos = { pull: { L: -500 }, light: { R: 50 }, both: { L: 20, R: 90 } };
  const env = fm.solveEnvelopes(combos);
  assert.deepEqual(env.combos.map((c) => c.minBucklingSF), [999, 999, 999]);
  assert.deepEqual(env.combos.map((c) => c.governingBucklingMember), [null, 'R', 'R']);
  assert.equal(env.governingBucklingCombo, 'both');
  assert.equal(fm.solve({ R: 50 }).summary.governingBucklingMember, 'R');
  assert.equal(fm.solveEnvelopes({ pull: combos.pull }).governingBucklingCombo, null);
  const report = forge.assembly('Columns').add(Solid.box(900, 1000, 50)).withFrame(fm, combos).verify('steel_frame');
  assert.equal(report.fea.summary.governingStressCombo, 'pull');
  assert.equal(report.fea.summary.governingBucklingMember, 'R');
  assert.equal(report.feaBuckling.summary.compressedMembers, 2);
  close(report.feaBuckling.members[1].pCompN, 90);
  const md = report.toShopMarkdown();
  assert.match(md, /\x60pull\x60 .*N\/A \(no compression\)/);
  assert.match(md, /\x60light\x60 .*≥999 .*\x60R\x60/);
  assert.match(md, /\x60R\x60 .*90\.0 .*≥999/);
  console.log('  PASS Loop 7: capped compression, true tension and member envelopes');
}

// 8. A failed review must give the agent distinguishable actual and target values.
{
  const spec = {
    kind: 'frame', material: 'steel_a500b', maxDeflectionMm: 0.5,
    nodes: { A: [0, 0, 0], B: [1000, 0, 0] }, supports: { A: 'fixed' },
    members: [{ name: 'boom', ni: 'A', nj: 'B', section: 'shs_2x2x0120' }],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -100 }],
  };
  spec.loads[0].mag *= 0.5049246 / forge.design(spec).fea.summary.maxDisp;
  const report = forge.design(spec);
  const check = buildReview(report, { maxDeflectionMm: 0.5 }).goalChecks.find((c) => c.name === 'maxDeflectionMm');
  const diag = report.diagnostics.find((d) => d.code === 'FEA_DEFLECTION_LIMIT');
  assert.equal(check.pass, false);
  assert.equal(check.actual, report.fea.summary.maxDisp);
  assert.equal(diag.actual, check.actual);
  assert.ok(report.metrics.maxDeflectionMm > report.metrics.deflectionLimitMm);
  assert.match(diag.message, /0\.505 mm exceeds limit \(0\.500 mm/);
  assert.match(report.toShopMarkdown(), /Max Deflection:\*\* 0\.505 mm/);
  const exact = forge.evaluateGoals(report.toJSON(), { maxDeflectionMm: 0.504925 });
  const goal = exact.checks.find((c) => c.name === 'maxDeflectionMm');
  assert.equal(goal.target, '<= 0.504925');
  assert.equal(goal.pass, true);
  console.log('  PASS Loop 8: full precision deflection checks and readable diagnostics');
}

console.log('ALL 8/8 DOGFOOD AGENT LOOPS PASSED!');

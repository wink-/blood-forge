// Comprehensive regression tests for v0.15.1 P0 fail-closed guardrails and Wave 1-4 quick wins.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createForge, optimizeDesign, renderBlueprintPNG, renderPoseComparePNG, renderShopMarkdown } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = resolve(ROOT, 'bin/blood-forge.mjs');

function decodePngRgb(png) {
  const buf = Buffer.from(png);
  assert.equal(buf[0], 0x89, 'PNG signature byte 0');
  assert.equal(buf[1], 0x50, 'PNG signature byte 1');
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const idat = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = 1 + w * 3;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * stride];
    const rowIn = y * stride + 1;
    const rowOut = y * w * 3;
    for (let x = 0; x < w * 3; x++) {
      const a = x >= 3 ? rgb[rowOut + x - 3] : 0;
      const b = y > 0 ? rgb[rowOut - w * 3 + x] : 0;
      const c = (x >= 3 && y > 0) ? rgb[rowOut - w * 3 + x - 3] : 0;
      let v = raw[rowIn + x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        v = (v + pr) & 255;
      }
      rgb[rowOut + x] = v;
    }
  }
  return { w, h, rgb };
}

function makeSimpleCantilever() {
  const fm = new forge.FrameModel();
  fm.addNode('A', 0, 0, 0).addNode('B', 1000, 0, 0);
  fm.defSupport('A', true, true, true, true, true, true);
  fm.addMaterial('steel_a500b');
  fm.addSection('rhs_2x3x0120');
  fm.addMember('m1', 'A', 'B', 'steel_a500b', 'rhs_2x3x0120');
  fm.addNodalLoad('B', 'FY', -4000, 'Live');
  const res = fm.solve({ Live: 1.0 });
  assert.equal(res.ok, true);
  return { fm, res };
}

console.log('Testing v0.15.1 P0 fail-closed guardrails & Wave 1-4 fixes...');
const forge = await createForge();
let passed = 0;
const pass = (label) => {
  passed++;
  console.log(`  PASS ${passed}: ${label}`);
};

// 1. P0 #1: checkJoints unit-string parsing & fail-closed validation
{
  const { fm, res } = makeSimpleCantilever();
  const jOk = fm.checkJoints(res, [
    { label: 'weld_root', type: 'weld', member: 'm1', end: 'i', weldGrade: 'er70s6', legMm: '3/16 in', pattern: 'all_around' },
    { label: 'bolt_shear', type: 'bolt', member: 'm1', end: 'i', grade: 'grade_8', diaMm: '5/8 in', count: 2, shearPlanes: 1, plateThickMm: '1/4 in', spacingMm: '2 in' },
  ]);
  assert.equal(jOk.joints.length, 2);
  for (const j of jOk.joints) {
    assert.ok(Number.isFinite(j.demandMpa) && j.demandMpa > 0, `${j.label} demandMpa must be > 0, got ${j.demandMpa}`);
    assert.ok(Number.isFinite(j.utilization) && j.utilization > 0, `${j.label} utilization must be > 0, got ${j.utilization}`);
    assert.ok(Number.isFinite(j.safetyFactor) && j.safetyFactor > 0 && j.safetyFactor < 999, `${j.label} SF must be finite < 999, got ${j.safetyFactor}`);
  }
  const bolt = jOk.joints[1];
  assert.ok(Math.abs(bolt.diaMm - 15.88) < 0.05, `expected 5/8 in ~= 15.88 mm, got ${bolt.diaMm}`);
  assert.ok(Math.abs(jOk.joints[0].legMm - 4.7625) < 0.05, `expected 3/16 in ~= 4.76 mm, got ${jOk.joints[0].legMm}`);

  for (const badVal of ['invalid', Number.NaN, 0]) {
    assert.throws(
      () => fm.checkJoints(res, [{ label: 'bad_bolt', type: 'bolt', member: 'm1', end: 'i', grade: 'grade_8', diaMm: badVal, count: 2 }]),
      /diaMm|length|must be|parse/i,
      `bad bolt diaMm=${String(badVal)} must throw`,
    );
    assert.throws(
      () => fm.checkJoints(res, [{ label: 'bad_weld', type: 'weld', member: 'm1', end: 'i', weldGrade: 'er70s6', legMm: badVal }]),
      /legMm|length|must be|parse/i,
      `bad weld legMm=${String(badVal)} must throw`,
    );
  }
  pass('P0 #1: checkJoints parses imperial unit strings and rejects invalid/NaN/0');
}

{
  const { fm, res } = makeSimpleCantilever();
  const weld = { type: 'weld', member: 'm1', end: 'j', pattern: 'single', length: 50, weldGrade: 'e6011' };
  const check = (change) => fm.checkJoints(res, [{ ...weld, ...change }]).joints[0];
  assert.deepEqual(check({ type: ' WELD ', end: ' J ', pattern: ' SINGLE ', weldGrade: ' E6011 ' }), check({}));
  assert.equal(check({ weldGrade: 'ER4043' }).capacityMpa, check({ weldGrade: 'er4043' }).capacityMpa);
  for (const change of [
    { type: 'welld' }, { pattern: 'singel' }, { weldGrade: 'unlisted' }, { weldGrade: '' }, { end: 'jj' },
    { member: undefined }, { forces: null }, { forces: [] }, { forces: [0, 0, 0] },
    { forces: Array(7).fill(0) }, { forces: Array(6) }, { forces: [0, 0, 0, 0, 0, '0'] },
  ]) {
    assert.throws(() => check(change), { code: 'INPUT_INVALID_PARAM' }, JSON.stringify(change));
  }
  const cleared = check({ weldGrade: null, fExx: 400 });
  assert.equal(cleared.weldGrade, null);
  assert.equal(cleared.fExx, 400);
  assert.equal(cleared.capacityMpa, 240);
  assert.equal(check({ member: undefined, forces: Array(6).fill(0) }).safetyFactor, 999);
  pass('Weld checks normalize IDs and distinguish explicit zero loads from missing or malformed forces');
}

{
  const spec = {
    kind: 'frame', nodes: { A: [0, 0, 0], B: [800, 0, 0] }, supports: { A: 'fixed' },
    material: 'steel_a500b', section: 'rhs_2x4x0120', members: [{ name: 'arm', ni: 'A', nj: 'B' }],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -200, caseName: 'Load' }],
    combos: [{ name: 'nominal', factors: { Load: 1 } }], minJointSF: 1.5,
    joints: [{ label: 'root', type: 'weld', member: 'arm', legMm: 3, weldGrade: 'E6011', pattern: 'single ', length: 50 }],
  };
  const sf = forge.design(spec).fea.joints.summary.minJointSF;
  assert.ok(Math.abs(sf - 1.37116) < 1e-5);
  for (const target of [1.496, 1.4999, 1.5001]) {
    const report = forge.design({ ...spec, loads: [{ ...spec.loads[0], mag: -200 * sf / target }] });
    const review = forge.buildReview(report, { minJointSF: 1.5 });
    const goal = review.goalChecks.find((g) => g.name === 'minJointSF');
    assert.equal(goal.pass, target >= 1.5);
    assert.equal(review.readyToShip, goal.pass);
    assert.equal(goal.actual, target);
    assert.equal(report.metrics.minJointSF, target);
    assert.ok(report.toShopMarkdown().split('\n').some((row) => row.includes('weld_throat') && row.endsWith(`| ${target} |`)));
  }
  // When spec omits minJointSF and review sets the target via goals, shop tables still match goal actual.
  const { minJointSF: _omitGoal, ...specNoGoal } = spec;
  const reviewOnly = forge.design({ ...specNoGoal, loads: [{ ...specNoGoal.loads[0], mag: -200 * sf / 1.496 }] });
  reviewOnly.review = forge.buildReview(reviewOnly, { minJointSF: 1.5 });
  const reviewMd = reviewOnly.toShopMarkdown();
  assert.ok(reviewMd.includes('| `minJointSF` | FAIL | 1.496 | >= 1.5 |'));
  assert.ok(reviewMd.includes('| `minJointSF` | 1.496 |'));
  assert.ok(reviewMd.split('\n').some((row) => row.includes('weld_throat') && row.endsWith('| 1.496 |')));
  // patchSpec can clear weldGrade with null when switching to custom fExx, and diffReports tracks fExx.
  const patched400 = forge.design(forge.patchSpec(spec, { updateJoints: [{ label: 'root', weldGrade: null, fExx: 400 }] }));
  const patched500 = forge.design(forge.patchSpec(spec, { updateJoints: [{ label: 'root', weldGrade: null, fExx: 500 }] }));
  assert.equal(patched400.feaJoints.joints[0].weldGrade, null);
  assert.equal(patched400.feaJoints.joints[0].fExx, 400);
  assert.equal(patched400.feaJoints.joints[0].capacityMpa, 240);
  const fExxDiff = forge.diffReports(patched400, patched500);
  assert.ok(fExxDiff.feaConfigDelta?.jointsModified?.some((m) => m.label === 'root' && m.before.fExx === 400 && m.after.fExx === 500));
  pass('Near-limit weld safety factors agree across solver, review, metrics and shop packet');
}

{
  const weld = { type: 'weld', member: 'tongue_L', end: 'j', legMm: 3, length: 50, weldGrade: 'E6011', pattern: 'single' };
  const trailer = (joints) => forge.design({ kind: 'trailer', payload: 300, joints });
  const supplies = (report) => report.bom.filter((row) => /Wire|Electrodes|Weld filler/.test(row.item));
  assert.equal(supplies(trailer())[0].qty, '2 lb');
  assert.deepEqual(supplies(trailer([])), []);
  const mixed = trailer([weld, { ...weld, member: 'tongue_R', pattern: 'two_parallel' },
    { ...weld, member: 'cross_0', weldGrade: 'er4043', pattern: 'all_around' }]);
  assert.deepEqual(supplies(mixed), [
    { item: 'E6011 Stick Electrodes', qty: 'As required', note: 'Single, Two parallel fillet welds' },
    { item: 'ER4043 Aluminum MIG Wire', qty: 'As required', note: 'Full perimeter fillet welds' },
  ]);
  assert.doesNotMatch(mixed.toShopMarkdown(), /ER70S-6/);
  assert.match(supplies(trailer([{ ...weld, weldGrade: undefined, fExx: 400 }]))[0].item, /400 MPa/);
  const overridden = supplies(trailer([{ ...weld, weldGrade: 'e6011', fExx: 600 }]));
  assert.deepEqual(overridden, [
    { item: 'Weld filler (FEXX 600 MPa)', qty: 'As required', note: 'Single fillet welds' },
  ]);
  pass('Trailer purchase list groups checked weld patterns by consumable and preserves the default recipe');
}

// 2. P0 #2: nestPolygons shapes & maxSheets/maxSticks zero-output gate
{
  const sq = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const hole = [[30, 30], [70, 30], [70, 70], [30, 70]];
  const pn = forge.nestPolygons([
    { name: 'outer_hole', outer: sq, holes: [hole], qty: 1 },
    { name: 'poly_hole', polygon: sq, holes: [hole], count: 1 },
    { name: 'prof_only', profile: sq, qty: 1 },
    { name: 'rings_item', rings: [sq, hole], qty: 1 },
  ], '48 in', '24 in', { kerf: '1/8 in', margin: '1/4 in' });
  assert.equal(pn.sheetsUsed, 1);
  assert.equal(pn.placements.length, 4);

  assert.throws(
    () => forge.nestPolygons([{ badKey: 1 }], 500, 500),
    /no valid geometry|expected rings/i,
    'nestPolygons must throw on { badKey: 1 }',
  );

  const zeroSheetReport = { ok: true, sheetNest: { sheetsUsed: 0, sheets: [] }, metrics: { sheetsNeeded: 0 }, interferences: [], warnings: [] };
  const evSheet = forge.evaluateGoals(zeroSheetReport, { maxSheets: 1 });
  assert.equal(evSheet.metAllGoals, false, 'maxSheets: 1 must FAIL when sheetsUsed === 0');
  const revSheet = forge.buildReview(zeroSheetReport, { maxSheets: 1 });
  assert.equal(revSheet.readyToShip, false);
  assert.equal(revSheet.status, 'NEEDS_CHANGES');
  assert.match(evSheet.checks.find((c) => c.name === 'maxSheets')?.hint || '', /0 sheets/i);

  const zeroStickReport = { ok: true, cutList: { sticksUsed: 0, sticks: [] }, metrics: { sticksNeeded: 0 }, interferences: [], warnings: [] };
  const evStick = forge.evaluateGoals(zeroStickReport, { maxSticks: 1 });
  assert.equal(evStick.metAllGoals, false, 'maxSticks: 1 must FAIL when sticksUsed === 0');
  assert.match(evStick.checks.find((c) => c.name === 'maxSticks')?.hint || '', /0 sticks/i);
  pass('P0 #2: nestPolygons accepts outer/polygon/profile/rings + holes, rejects bad items, maxSheets/maxSticks fail on 0');
}

// 3. P0 #3: mid-travel sweep interference fails zeroInterference & readyToShip with 0 base + 0 endpoint collisions
{
  const sweepRep = forge.design({
    kind: 'assembly',
    title: 'Sweep Gate Test',
    poseSweepSteps: 12,
    parts: [
      { name: 'base_plate', shape: 'box', w: 260, h: 10, d: 180, translate: [0, 5, 40], material: 'steel_a500b' },
      { name: 'post', shape: 'box', w: 24, h: 120, d: 24, translate: [0, 70, 90], material: 'steel_a500b' },
      { name: 'hinge', shape: 'box', w: 24, h: 50, d: 24, translate: [0, 35, 0], material: 'steel_a500b' },
      { name: 'arm', shape: 'box', w: 130, h: 20, d: 20, translate: [65, 70, 0], material: 'al_6061_t6' },
    ],
    poses: {
      flipped_180: {
        sweepSteps: 12,
        transforms: {
          arm: { pivot: [0, 70, 0], rotate: [0, -180, 0] },
        },
      },
    },
  });
  assert.equal(sweepRep.ok, true, `grounded sweep assembly should have ok=true under default strictInterference=false (warnings: ${sweepRep.warnings.join('; ')})`);
  assert.equal(sweepRep.detachedParts.length, 0, 'all parts must be physically connected');
  assert.equal(sweepRep.interferences.length, 0, 'base pose must have 0 collisions');
  assert.equal(sweepRep.poseSummary.flipped_180.interferenceCount, 0, 'endpoint pose must have 0 collisions');
  assert.ok(sweepRep.poseSummary.flipped_180.sweepInterferenceCount >= 1, 'mid-travel sweep must detect collision');
  assert.ok((sweepRep.metrics.sweepInterferences ?? 0) >= 1, 'metrics.sweepInterferences must be >= 1');

  const evSweep = forge.evaluateGoals(sweepRep, { zeroInterference: true });
  assert.equal(evSweep.metAllGoals, false, 'zeroInterference must FAIL on sweep interference');
  const revSweep = forge.buildReview(sweepRep, { zeroInterference: true });
  assert.equal(revSweep.readyToShip, false, 'review.readyToShip must be false on sweep interference');
  assert.equal(revSweep.status, 'NEEDS_CHANGES');
  pass('P0 #3: mid-travel sweep interference fails zeroInterference & review.readyToShip');
}

// 4. P0 #4: cutList qty expansion, unit strings, strict validation, section grouping & Batch Stop-Block Cut Summary
{
  const cl = forge.optimizeCutList([
    { label: 'Rail', length: '35.625 in', qty: 4 },
  ], '96 in', '1/8 in');
  assert.equal(cl.sticks.flatMap((s) => s.cuts).length, 4);
  const expectedMm = 35.625 * 25.4;
  for (const c of cl.sticks.flatMap((s) => s.cuts)) {
    assert.ok(Math.abs(c.length - expectedMm) < 0.05, `expected ${expectedMm}, got ${c.length}`);
    assert.equal(c.label, 'Rail', 'expanded cuts must preserve base label for batch summary');
  }
  assert.throws(() => forge.optimizeCutList([{ label: 'BadZero', length: 100, qty: 0 }], 500), /qty|integer/i);
  assert.throws(() => forge.optimizeCutList([{ label: 'BadFrac', length: 100, qty: 1.5 }], 500), /qty|integer/i);

  const asmCut = forge.design({
    kind: 'assembly',
    title: 'Multi-Section Cut List',
    parts: [
      { name: 'block', shape: 'box', w: 50, h: 50, d: 50, restOnFloor: true, material: 'steel_a500b' },
    ],
    cutList: {
      stockLen: '96 in',
      kerf: '1/8 in',
      items: [
        { label: 'Heavy Post', length: '35.625 in', qty: 4, section: 'shs_2x2x0250' },
        { label: 'Light Brace', length: '24 in', count: 2, section: 'shs_1x1x0083' },
      ],
    },
  });
  assert.ok(asmCut.cutListsBySection?.shs_2x2x0250, 'cutListsBySection must contain shs_2x2x0250');
  assert.ok(asmCut.cutListsBySection?.shs_1x1x0083, 'cutListsBySection must contain shs_1x1x0083');
  const heavyCuts = asmCut.cutListsBySection.shs_2x2x0250.sticks.flatMap((s) => s.cuts);
  const lightCuts = asmCut.cutListsBySection.shs_1x1x0083.sticks.flatMap((s) => s.cuts);
  assert.equal(heavyCuts.length, 4);
  assert.equal(lightCuts.length, 2);
  for (const st of asmCut.cutList.sticks) {
    const secs = new Set(st.cuts.map((c) => c.section).filter(Boolean));
    assert.ok(secs.size <= 1, `stick ${st.stick} mixed sections: ${[...secs].join(', ')}`);
  }
  const md = asmCut.toShopMarkdown({ units: 'in_frac', fractionDenom: 16 });
  assert.match(md, /Batch Stop-Block Cut Summary/, 'README_SHOP.md must include Batch Stop-Block Cut Summary');
  assert.match(md, /×4|x4/, 'batch summary must group ×4 cuts');
  assert.ok(!md.includes('node-to-node centerlines'), 'assembly cut-list must omit centerline footnote');
  pass('P0 #4: cutList qty/unit strings/validation/section grouping/Batch Stop-Block Cut Summary');
}

// 5. Wave 1: Inline FEA section { b, h, t } in declarative assembly
{
  const inlineFeaAsm = forge.design({
    kind: 'assembly',
    title: 'Inline FEA Section Test',
    parts: [
      { name: 'beam_part', shape: 'box', w: 1000, h: 101.6, d: 50.8, translate: [500, 50.8, 0], material: 'steel_a500b', feaMember: 'b1' },
    ],
    fea: {
      nodes: { A: [0, 0, 0], B: [1000, 0, 0] },
      supports: { A: 'fixed' },
      material: 'steel_a500b',
      section: { b: '2 in', h: '4 in', t: '0.12 in' },
      members: [{ name: 'b1', ni: 'A', nj: 'B' }],
      loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -2000 }],
    },
  });
  assert.equal(inlineFeaAsm.fea.ok, true, 'inline {b,h,t} FEA section must solve cleanly');
  assert.notEqual(inlineFeaAsm.fea.diagnostic?.kind, 'SINGULAR_DOF');
  assert.ok(Number.isFinite(inlineFeaAsm.fea.summary.minSafetyFactor) && inlineFeaAsm.fea.summary.minSafetyFactor > 0);
  const hsSec = inlineFeaAsm.feaHotspots[0]?.section;
  assert.ok(typeof hsSec === 'string' && !hsSec.includes('[object Object]'), `unexpected hotspot section: ${String(hsSec)}`);
  const md = inlineFeaAsm.toShopMarkdown();
  assert.ok(!md.includes('[object Object]'), 'README_SHOP.md must not contain [object Object]');
  pass('Wave 1: inline { b, h, t } FEA section solves cleanly with readable section name');
}

// 6. Wave 1: 1-arg FrameModel shorthand & ZeroSec DEGENERATE_SECTION preserved
{
  const { res } = makeSimpleCantilever();
  assert.equal(res.ok, true);
  const fmZero = new forge.FrameModel();
  fmZero.addNode('A', 0, 0, 0).addNode('B', 1000, 0, 0);
  fmZero.defSupport('A', true, true, true, true, true, true);
  fmZero.addMaterial('steel_a500b');
  fmZero.addSection('ZeroSec', { a: 0, iy: 0, iz: 0, j: 0 });
  fmZero.addMember('m1', 'A', 'B', 'steel_a500b', 'ZeroSec');
  fmZero.addNodalLoad('B', 'FY', -1000);
  const zeroRes = fmZero.solve();
  assert.equal(zeroRes.ok, false);
  assert.equal(zeroRes.diagnostic?.kind, 'DEGENERATE_SECTION');
  pass('Wave 1: 1-arg FrameModel.addMaterial/addSection shorthand works & ZeroSec stays DEGENERATE_SECTION');
}

// 7. Wave 1: New catalog entries & slicer density lookup for display names and asa
{
  for (const mk of ['asa', 'abs', 'pressure_treated', 'steel_4140']) {
    assert.ok(forge.Catalog.materials[mk], `Catalog.materials.${mk} missing`);
  }
  assert.ok(forge.Catalog.sections.solid_2x2, 'Catalog.sections.solid_2x2 missing');

  const cubeAl = forge.Solid.box(20, 20, 20, false, { name: 'al_cube', material: '6061-T6 Aluminum' });
  const cubeAsa = forge.Solid.box(20, 20, 20, false, { name: 'asa_cube', material: 'asa' });
  const cubePla = forge.Solid.box(20, 20, 20, false, { name: 'pla_cube', material: 'pla' });
  const sOpts = { infillPct: 100, wallLoops: 2, topLayers: 3, bottomLayers: 3, layerHeightMm: 0.2 };
  const sAl = cubeAl.slice(sOpts);
  const sAsa = cubeAsa.slice(sOpts);
  const sPla = cubePla.slice(sOpts);
  const rAl = sAl.massG.total / sPla.massG.total;
  const rAsa = sAsa.massG.total / sPla.massG.total;
  assert.ok(Math.abs(rAl - 2.70 / 1.24) < 0.08, `6061-T6 Aluminum density ratio expected ~${(2.70 / 1.24).toFixed(2)}, got ${rAl.toFixed(3)}`);
  assert.ok(Math.abs(rAsa - 1.07 / 1.24) < 0.08, `ASA density ratio expected ~${(1.07 / 1.24).toFixed(2)}, got ${rAsa.toFixed(3)}`);
  pass('Wave 1: new catalog entries present & slicer uses 2.70 g/cm³ (Al) and 1.07 g/cm³ (ASA)');
}

// 8. Wave 2: Smooth 32-seg cylinder keepout renders dashed cyan silhouette lines in SVG and PNG
{
  const keepoutAsm = forge.design({
    kind: 'assembly',
    title: 'Cylinder Keepout Silhouettes',
    parts: [
      { name: 'base', shape: 'box', w: 120, h: 10, d: 120, restOnFloor: true, material: 'steel_a500b' },
      { name: 'keepout_cyl', shape: 'cylinder', r: 30, height: 100, segs: 32, translate: [0, 12, 0], role: 'keepout', allowFloating: true },
    ],
  });
  const svg = keepoutAsm.toBlueprintSVG({ view: 'all' });
  const dashedCyan = svg.match(/stroke="#38bdf8"[^>]*stroke-dasharray="5,3"/g) || [];
  assert.ok(dashedCyan.length >= 20, `expected dashed cyan keep-out lines in SVG, got ${dashedCyan.length}`);

  // Front view panel (bottom-left or top-left) PNG pixel check for vertical cyan silhouette band
  const png = keepoutAsm.toBlueprintPNG({ view: 'front', width: 640, height: 480, detail: 'fast' });
  const { w, h, rgb } = decodePngRgb(png);
  let cyanMidPixels = 0;
  const y0 = Math.floor(h * 0.30);
  const y1 = Math.floor(h * 0.70);
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      // Cyan #38bdf8 (56, 189, 248) blended against dark/light blueprint background
      if (b > 170 && g > 130 && b - r > 80) cyanMidPixels++;
    }
  }
  assert.ok(cyanMidPixels >= 20, `expected cyan silhouette pixels in middle vertical band of PNG, got ${cyanMidPixels}`);
  pass(`Wave 2: cylinder keepout renders dashed cyan silhouettes (${dashedCyan.length} SVG lines, ${cyanMidPixels} PNG pixels)`);
}

// 9. Wave 2: renderPoseComparePNG skips mid_fold_45deg for folded_90deg + CLI --pose-a/--pose-b override
{
  const posedSpec = {
    kind: 'assembly',
    title: 'Pose Default Test',
    parts: [
      { name: 'base_plate', shape: 'box', w: 120, h: 12, d: 80, restOnFloor: true, material: 'steel_a500b' },
      { name: 'flap', shape: 'box', w: 100, h: 10, d: 80, translate: [0, 17, 0], material: 'al_6061_t6' },
    ],
    poses: {
      mid_fold_45deg: { flap: { pivot: [-50, 12, 0], rotate: [0, 0, 45] } },
      folded_90deg: { flap: { pivot: [-50, 12, 0], rotate: [0, 0, 90] } },
    },
  };
  const posedRep = forge.design(posedSpec);
  const defPng = renderPoseComparePNG(posedRep, { detail: 'fast', colorBy: 'material' });
  const exp90Png = renderPoseComparePNG(posedRep, { poseA: 'base', poseB: 'folded_90deg', detail: 'fast', colorBy: 'material' });
  const exp45Png = renderPoseComparePNG(posedRep, { poseA: 'base', poseB: 'mid_fold_45deg', detail: 'fast', colorBy: 'material' });
  assert.ok(Buffer.from(defPng).equals(Buffer.from(exp90Png)), 'default poseB must match folded_90deg');
  assert.ok(!Buffer.from(defPng).equals(Buffer.from(exp45Png)), 'default poseB must NOT match mid_fold_45deg');

  const tmp = mkdtempSync(join(tmpdir(), 'bf-v0151-'));
  try {
    const specPath = join(tmp, 'posed.json');
    writeFileSync(specPath, JSON.stringify(posedSpec));
    const cli = spawnSync(process.execPath, [
      CLI, 'design', '--spec', specPath, '--out-dir', tmp, '--out-name', 'p_cli',
      '--packet', '--detail', 'fast', '--pose-a', 'base', '--pose-b', 'mid_fold_45deg',
    ], { encoding: 'utf8' });
    assert.equal(cli.status, 0, `CLI failed: ${cli.stderr || cli.stdout}`);
    const outPngPath = join(tmp, 'p_cli-poses-compare.png');
    assert.ok(existsSync(outPngPath), 'CLI must write p_cli-poses-compare.png');
    const cliPng = readFileSync(outPngPath);
    assert.ok(Buffer.from(cliPng).equals(Buffer.from(exp45Png)), 'CLI --pose-a/--pose-b must override default pose compare');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  pass('Wave 2: renderPoseComparePNG skips mid_fold_45deg & CLI --pose-a/--pose-b overrides');
}

// 10. Wave 3: AssemblyBuilder.withPolyNest & asm.add metadata forwarding
{
  const s = forge.Solid.box(60, 12, 40, false, { name: 'plate' });
  const asm = forge.assembly('PolyNest Codemode Test');
  asm.add(s, { material: 'baltic_birch_ply', color: [0.8, 0.6, 0.4], roughness: 0.55, metalness: 0.05 });
  const ring = [[0, 0], [120, 0], [120, 80], [0, 80]];
  asm.withPolyNest([{ name: 'panel', outer: ring, qty: 2 }], '24 in', '12 in', { kerf: '1/8 in', margin: '1/4 in' });
  const rep = asm.verify('wood');
  assert.equal(rep.parts[0].solid.material, 'baltic_birch_ply');
  assert.deepEqual(rep.parts[0].solid.color, [0.8, 0.6, 0.4]);
  assert.equal(rep.sheetNest.sheetsUsed, 1);
  assert.ok(rep.toSheetNestSVG().includes('<svg'), 'toSheetNestSVG must return SVG');
  assert.ok(rep.toDXF().includes('POLYLINE'), 'toDXF must return DXF');
  assert.ok(rep.toCutSVG().includes('<svg'), 'toCutSVG must return SVG');
  pass('Wave 3: AssemblyBuilder.withPolyNest & asm.add metadata preservation');
}

// 11. Wave 3: trackBetween bare part names, unit-string limits/offsets, and unknown part error
{
  const linkRep = forge.design({
    kind: 'assembly',
    title: 'TrackBetween Bare Names',
    parts: [
      { name: 'post_a', shape: 'box', w: 20, h: 120, d: 20, translate: [0, 60, 0], material: 'steel_a500b' },
      { name: 'post_b', shape: 'box', w: 20, h: 120, d: 20, translate: [200, 60, 0], material: 'steel_a500b', allowFloating: true },
      { name: 'strut', shape: 'box', w: 200, h: 16, d: 16, translate: [100, 60, 0], material: 'al_6061_t6', allowOverlap: true },
    ],
    poses: {
      shifted: {
        strut: {
          trackBetween: {
            a: 'post_a',
            b: 'post_b',
            mode: 'stretch',
            minLen: '6 in',
            maxLen: '10 in',
            offsetA: '0.25 in',
            offsetB: '0.25 in',
          },
        },
        post_b: { translate: [30, 0, 0] },
      },
    },
  });
  const link = linkRep.poseSummary.shifted.linkages?.[0];
  assert.ok(link, 'linkage entry expected');
  assert.ok(Math.abs(link.minLenMm - 152.4) < 0.2, `expected minLen 6 in = 152.4 mm, got ${link.minLenMm}`);
  assert.ok(Math.abs(link.maxLenMm - 254.0) < 0.2, `expected maxLen 10 in = 254.0 mm, got ${link.maxLenMm}`);

  assert.throws(
    () => forge.design({
      kind: 'assembly',
      title: 'Bad TrackBetween',
      parts: [{ name: 'p1', shape: 'box', w: 20, h: 20, d: 20, restOnFloor: true }],
      poses: { bad: { p1: { trackBetween: { a: 'no_such_part', b: [50, 0, 0] } } } },
    }),
    /does not match any assembly part|no_such_part/i,
  );
  pass('Wave 3: trackBetween resolves bare part names + unit strings & throws on unknown part');
}

// 12. Wave 3: translate/rotate object rejection & revolve profile alias + missing rings/profile error
{
  assert.throws(
    () => forge.design({
      kind: 'assembly',
      title: 'Bad Translate',
      parts: [{ name: 'b1', shape: 'box', w: 20, h: 20, d: 20, translate: { x: 1, y: 2, z: 3 } }],
    }),
    /translate must be a \[x, y, z\] array/i,
  );
  assert.throws(
    () => forge.design({
      kind: 'assembly',
      title: 'Bad Rotate',
      parts: [{ name: 'b1', shape: 'box', w: 20, h: 20, d: 20, rotate: { x: 0, y: 90, z: 0 } }],
    }),
    /rotate must be a \[rx, ry, rz\] degree array/i,
  );
  const revRep = forge.design({
    kind: 'assembly',
    title: 'Revolve Profile Alias',
    parts: [{
      name: 'vase',
      shape: 'revolve',
      profile: [[0, 0], [30, 0], [20, 60], [0, 60]],
      segs: 24,
      material: 'concrete_4000',
    }],
  });
  assert.equal(revRep.ok, true);
  assert.equal(revRep.partReports[0].isManifold, true);
  assert.throws(
    () => forge.design({
      kind: 'assembly',
      title: 'Missing Revolve Profile',
      parts: [{ name: 'bad_rev', shape: 'revolve', segs: 24 }],
    }),
    /requires "rings" \(or "profile"\)/i,
  );
  pass('Wave 3: translate/rotate reject objects; revolve accepts profile alias & rejects missing rings/profile');
}

// 13. Wave 3: frame wood_frame + isCenterline; planter 0 unmapped hints; trailer 31" tires + fenders + frontPayload box
{
  const wf = forge.design({
    kind: 'frame',
    title: 'Wood Frame Check',
    material: 'douglas_fir',
    section: 'lumber_2x4',
    nodes: { A: [0, 0, 0], B: [1200, 0, 0], C: [0, 800, 0], D: [1200, 800, 0] },
    supports: { A: 'pinned', B: 'pinned' },
    members: [
      { name: 'col_l', ni: 'A', nj: 'C' },
      { name: 'col_r', ni: 'B', nj: 'D' },
      { name: 'top_b', ni: 'C', nj: 'D' },
    ],
    loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: -500 }, { kind: 'nodal', target: 'D', dir: 'FY', mag: -500 }],
    stockLen: '96 in',
  });
  assert.equal(wf.domain, 'wood_frame', 'douglas_fir frame must infer wood_frame domain');
  assert.equal(wf.cutList.isCenterline, true, 'frame cutList must set isCenterline = true');

  const pl = forge.design({ kind: 'planter', title: 'Planter Hints Check' });
  const unmappedHints = [...(pl.hints || []), ...(pl.warnings || [])].filter((s) => /unmapped|not mapped|\bDB\b|\bDF\b/i.test(s));
  assert.equal(unmappedHints.length, 0, `expected 0 unmapped FEA member hints on planter, got: ${unmappedHints.join(' | ')}`);

  const tr = forge.design({
    kind: 'trailer',
    title: 'Overland Trailer Check',
    tireDiameter: '31 in',
    tireWidth: '10.5 in',
    fenders: true,
    frontPayload: '300 lb',
    axleOffsetPct: 55,
  });
  assert.equal(tr.ok, true, `trailer build failed: ${(tr.warnings || []).join('; ')}`);
  assert.equal(tr.balance.inSafeBand, true, `expected tongue weight in 10-15% band, got ${tr.balance.tongueWeightPct}`);
  assert.equal(tr.interferences.length, 0, 'trailer must have 0 interferences');
  assert.equal(tr.detachedParts.length, 0, 'trailer must have 0 detached parts');
  assert.ok(tr.partsSummary.some((p) => p.name === 'fender_top_L'), 'fender_top_L must exist');
  assert.ok(tr.partsSummary.some((p) => p.name === 'fender_top_R'), 'fender_top_R must exist');
  const payloadSummary = tr.partsSummary.find((p) => p.name === 'front_payload_box');
  assert.ok(payloadSummary, 'front_payload_box must exist');
  assert.equal(payloadSummary.exportable, false, 'front_payload_box must be exportable: false');
  const tireL = tr.partsSummary.find((p) => /tire_left/i.test(p.name));
  assert.ok(tireL, 'tire_left must exist');
  const tireDiaActual = Math.max(tireL.size[0], tireL.size[1]);
  assert.ok(Math.abs(tireDiaActual - 787.4) < 3, `expected ~787 mm tire diameter, got ${tireDiaActual}`);
  assert.ok(Math.abs(tireL.size[2] - 266.7) < 3, `expected ~266.7 mm tire width, got ${tireL.size[2]}`);
  pass('Wave 3: frame wood_frame/isCenterline, planter 0 unmapped hints, trailer 31" tires/fenders/front_payload_box');
}

// 14. Wave 4: packet.mjs buckling N/A labels, no assembly centerline footnote, per-section stock lengths, cutListsBySection synthesis
{
  const synthMd = renderShopMarkdown({
    ok: true,
    domain: 'steel_frame',
    title: 'Packet Formatting Test',
    partsSummary: [],
    detachedParts: [],
    interferences: [],
    metrics: {},
    bom: [],
    fea: { ok: true, summary: { maxDisp: 1.2, maxVmStress: 50, minSafetyFactor: 4.5, minBucklingSF: 999, governingBucklingMember: null, totalMassKg: 10 } },
    feaHotspots: [{ name: 'm1', section: { name: 'Custom RHS 2x4' }, material: 'A500B', peakVmStress: 50, safetyFactor: 4.5, peakUtilization: 0.22 }],
    feaEnvelopes: {
      ok: true,
      governingStressCombo: 'TensionOnly',
      combos: [
        { name: 'TensionOnly', maxDisp: 1.2, maxVmStress: 50, minSafetyFactor: 4.5, minBucklingSF: 999, governingStressMember: 'm1', governingBucklingMember: null },
      ],
    },
    cutList: null,
    cutListsBySection: {
      shs_2x2x0250: {
        stockLen: 2438.4,
        kerf: 3.2,
        sticksUsed: 1,
        wastePct: 10,
        sticks: [{ stick: 1, section: 'shs_2x2x0250', stockLen: 2438.4, cuts: [{ label: 'Leg', length: 900 }], used: 900, kerfLoss: 0, rem: 1538.4 }],
      },
      shs_1x1x0083: {
        stockLen: 6096.0,
        kerf: 3.2,
        sticksUsed: 1,
        wastePct: 5,
        sticks: [{ stick: 1, section: 'shs_1x1x0083', stockLen: 6096.0, cuts: [{ label: 'Brace', length: 1200 }], used: 1200, kerfLoss: 0, rem: 4896.0 }],
      },
    },
    warnings: [],
    hints: [],
  }, null, { units: 'in_frac', fractionDenom: 16 });
  assert.match(synthMd, /N\/A \(no compression\)/, 'combo table must render N/A (no compression)');
  assert.match(synthMd, /N\/A \(no members in axial compression; sentinel 999\)/, 'summary must preserve sentinel 999 line');
  assert.match(synthMd, /Custom RHS 2x4/, 'object hotspot section must render its .name');
  assert.ok(!synthMd.includes('[object Object]'));
  assert.match(synthMd, /shs_2x2x0250: 96"/, 'distinct stock lengths must list shs_2x2x0250 stock length');
  assert.match(synthMd, /shs_1x1x0083: 240"/, 'distinct stock lengths must list shs_1x1x0083 stock length');
  assert.ok(!synthMd.includes('node-to-node centerlines'), 'centerline footnote must be omitted when isCenterline !== true');
  pass('Wave 4: packet.mjs compression labels, hotspot object name, cutListsBySection synthesis & distinct stock lengths');
}

// 15. Wave 4: blueprint.mjs preserves >= and <= when normalizing ≥ and ≤
{
  const bpBase = {
    ok: true,
    domain: 'generic',
    title: 'Norm Test',
    parts: [{ solid: forge.Solid.box(40, 40, 40, false, { name: 'cube' }) }],
  };
  const pngUnicode = renderBlueprintPNG(bpBase, { view: 'iso', width: 640, height: 400, detail: 'fast', title: 'Draft ≥ 6° ≤ 12°' });
  const pngAscii = renderBlueprintPNG(bpBase, { view: 'iso', width: 640, height: 400, detail: 'fast', title: 'Draft >= 6DEG <= 12DEG' });
  const pngDropped = renderBlueprintPNG(bpBase, { view: 'iso', width: 640, height: 400, detail: 'fast', title: 'Draft   6DEG   12DEG' });
  assert.ok(Buffer.from(pngUnicode).equals(Buffer.from(pngAscii)), '≥/≤/° must render identically to >=/<=/DEG');
  assert.ok(!Buffer.from(pngUnicode).equals(Buffer.from(pngDropped)), '≥/≤ must not be dropped to spaces');
  pass('Wave 4: blueprint.mjs normalizes ≥ to >= and ≤ to <= without dropping chars');
}

// 16. Wave 4: optimizeDesign on assembly with no sweep params emits a clear warning
{
  const optRes = await optimizeDesign(forge, {
    kind: 'assembly',
    title: 'No-Sweep Assembly',
    parts: [{ name: 'b', shape: 'box', w: 40, h: 40, d: 40, restOnFloor: true, material: 'pla' }],
  }, { constraints: { maxMassG: 10 }, objective: 'mass' });
  assert.equal(optRes.ok, false);
  assert.ok(
    optRes.warnings.some((w) => /no default top-level sweep parameters|explicit search/i.test(w)),
    `expected assembly no-sweep warning, got: ${JSON.stringify(optRes.warnings)}`,
  );
  pass('Wave 4: optimizeDesign on assembly without sweep params emits warning');
}

console.log(`\nALL ${passed}/${passed} v0.15.1 P0 GUARDRAIL & WAVE 1-4 TESTS PASSED.`);

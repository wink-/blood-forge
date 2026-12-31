// A valid preview can be incomplete. Approval needs the evidence for this brief.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReview, createForge, validateGoals } from '../sdk/index.mjs';
import { buildTimeline, createBuildPlan, renderPrintableShopPacketHtml, sampleTimeline } from '../sdk/build_plan.mjs';

const forge = await createForge();
const box = (name, x, size = 20) => ({ name, shape: 'box', sx: size, sy: size, sz: size, translate: [x, 0, 0] });
const pair = { kind: 'assembly', parts: [box('left', 0), box('right', 15)], checkInterference: false };
const cube = { kind: 'assembly', domain: '3d_print', parts: [box('cube', 0, 60)] };
const clearance = { zeroInterference: true };
const check = (review, name) => review.goalChecks.find(c => c.name === name);

for (const [key, value] of [
  ['tongueWeightRange', [5]], ['tongueWeightRange', [15, 10]], ['tongueWeightRange', [NaN, 10]],
  ['minSafetyFactor', Infinity], ['maxPlates', null], ['zeroInterference', 'false'], ['ok', 1],
  ['dxfClearance', { toolRadius: 0 }], ['maxFilamentG', 'fifty'], ['bedW', -10],
]) {
  const goals = { [key]: value };
  const error = new RegExp('goals\\.' + key);
  assert.throws(() => validateGoals(goals), error);
  await assert.rejects(forge.optimize(pair, { goals, maxEvaluations: 1 }), error);
}
assert.deepEqual(validateGoals({ constraints: { maxFilamentG: '0.1 kg', bedW: '10 in' } }),
  { maxFilamentG: 100, bedW: 254 });

const preview = forge.design(pair);
assert.equal(preview.ok, true);
assert.equal(preview.interferenceChecked, false);
assert.equal(buildReview(preview).readyToShip, true);
const reviewed = buildReview(preview, clearance);
assert.equal(reviewed.readyToShip, false);
assert.equal(check(reviewed, 'zeroInterference').actual, 1);
assert.deepEqual(preview.interferences, []);
assert.equal((await forge.optimize(pair, { goals: clearance, maxEvaluations: 1 })).metAllConstraints, false);
assert.equal(check(buildReview(preview.toJSON(), clearance), 'zeroInterference').outcome, 'missing');
const touching = { ...pair, parts: [box('left', 0), box('right', 20)] };
for (const checkInterference of [true, false]) {
  assert.equal(buildReview(forge.design({ ...touching, checkInterference }), clearance).readyToShip, true);
}
const exempt = forge.assembly('Press fit')
  .add(forge.Solid.box(20, 20, 20).withMeta({ name: 'a' }))
  .add(forge.Solid.box(20, 20, 20).translate(15, 0, 0).withMeta({ name: 'b' }), { allowOverlap: true })
  .verify();
assert.equal(buildReview(exempt, clearance).readyToShip, true);

const print = forge.design(cube);
assert.equal(check(buildReview(print, clearance), 'zeroInterference').outcome, 'inapplicable');
const draft = { zeroUndercuts: true, zeroShallowDraft: true, minDraftDeg: 0 };
const missing = buildReview(print, { ...draft, minJointSF: 0, dxfClearance: true });
assert.equal(missing.readyToShip, false);
for (const goal of [...Object.keys(draft), 'minJointSF', 'dxfClearance']) {
  const c = check(missing, goal);
  assert.equal(c.outcome, 'missing');
  assert.equal(c.actual, null);
  assert.ok(c.hint);
}
const both = forge.design({ ...cube, checkDraft: true });
assert.equal(both.dfm.mode, 'overhang');
assert.equal(both.dfm.draft.draftPartCount, 1);
assert.equal(check(buildReview(both, draft), 'zeroUndercuts').actual, both.dfm.draft.undercutTris);
assert.equal(buildReview(forge.design({ kind: 'fountain' }), { zeroUndercuts: true }).readyToShip, true);

const mass = { maxFilamentG: 100 };
const light = buildReview(print, mass);
const dense = buildReview(print, mass, null, { sliceOpts: { infillPct: 100 } });
assert.equal(light.readyToShip, true);
assert.equal(dense.readyToShip, false);
assert.deepEqual(buildReview(print, mass), light);
const blocked = forge.design(cube);
blocked.diagnostics.push({ severity: 'blocker', code: 'TEST', fix: 'Repair fixture' });
assert.equal(buildReview(blocked).readyToShip, false);
assert.equal(blocked.toSceneManifest().ready_to_ship, false);
assert.match(blocked.toShopMarkdown(), /NEEDS CHANGES/);
assert.equal((await forge.optimize(async () => blocked, { maxEvaluations: 1 })).ok, false);

for (const verification of [undefined, { ok: false }, { ok: false, badge: 'Verified Watertight' },
  { ok: true, severity: 'fail' }, { ok: 'false' }, { ok: true }]) {
  const buildPlan = createBuildPlan({ steps: [{ title: 'Assemble' }], verification });
  const html = renderPrintableShopPacketHtml({ buildPlan });
  const timeline = buildTimeline(buildPlan);
  const closing = sampleTimeline(timeline, timeline.totalSec - 0.1).hud;
  const passed = verification?.ok === true && !verification.severity;
  assert.equal(html.includes('READY FOR SHOP'), passed);
  assert.equal(closing.badge === 'BLOOD FORGE VERIFIED BUILD PACKET', passed);
  assert.doesNotMatch(html, /Verified Watertight/);
  if (!verification) assert.match(html, /UNVERIFIED/);
}
console.log('  PASS  Goal evidence, on-demand checks, optimization, labels and SDK exports');

const temp = mkdtempSync(join(tmpdir(), 'bf-verification-'));
try {
  const cli = fileURLToPath(new URL('../bin/blood-forge.mjs', import.meta.url));
  function run(name, spec, goals, ...options) {
    const res = spawnSync(process.execPath, [cli, 'design', '--spec', JSON.stringify(spec),
      '--goals', JSON.stringify(goals), '--out-dir', temp, '--out-name', name, ...options], { encoding: 'utf8' });
    assert.equal(res.status, 1, res.stderr || res.stdout);
    return JSON.parse(res.stdout);
  }
  assert.equal(run('overlap', pair, clearance).review.readyToShip, false);
  assert.match(JSON.stringify(run('bad', cube, { tongueWeightRange: [5] })), /goals\.tongueWeightRange/);
  run('strict', cube, mass, '--require-ready', '--json', '--infill', '100');
  assert.equal(existsSync(join(temp, 'strict.report.json')), false);
  const exported = run('dense', cube, mass, '--packet', '--slice', '--infill', '100', '--scene-manifest');
  const read = file => readFileSync(join(temp, file), 'utf8');
  const json = JSON.parse(read('dense.report.json'));
  assert.deepEqual(exported.review, json.review);
  assert.equal(json.review.readyToShip, false);
  assert.equal(check(json.review, 'maxFilamentG').actual, JSON.parse(read('dense.slice.json')).massG.total);
  assert.equal(JSON.parse(read('dense.scene-manifest.json')).ready_to_ship, false);
  assert.match(read('README_SHOP.md'), /Ready to Ship:\*\* NO/);
  // A late failure must leave an existing file byte-for-byte intact.
  writeFileSync(join(temp, 'retry.stl'), 'previous model');
  mkdirSync(join(temp, 'retry.report.json'));
  const retry = run('retry', cube, mass, '--stl', '--json', '--slice');
  assert.match(JSON.stringify(retry), /non-file artifact destination/);
  assert.equal(read('retry.stl'), 'previous model');
  assert.equal(existsSync(join(temp, 'retry.slice.json')), false);
  console.log('  PASS  CLI diagnostic packet, strict delivery, rollback and manifest parity');
} finally {
  rmSync(temp, { recursive: true, force: true });
}

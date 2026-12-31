import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  buildReview, createComponentRegistry, createForge, defineComponent, definePreset, diffReports, renderShopMarkdown, verifyComponent,
} from '../sdk/index.mjs';

const forge = await createForge();
const box = (name, x) => ({ name, shape: 'box', sx: 20, sy: 20, sz: 20, translate: [x, 0, 0] });
const pair = (x) => ({ kind: 'assembly', domain: '3d_print', parts: [box('left', 0), box('right', x)], checkInterference: true });
const overlap = forge.design(pair(15));
const first = buildReview(overlap, { zeroInterference: true, maxMassG: '1 g' });
assert.equal(first.status, 'NEEDS_CHANGES');
const relaxed = buildReview(overlap, { zeroInterference: false, maxMassG: '1 kg', ok: true }, first);
assert.equal(relaxed.status, 'READY');
assert.equal(relaxed.briefRevision, 2);
assert.deepEqual(relaxed.goalChanges, [
  { name: 'zeroInterference', kind: 'disabled', before: true, after: false },
  { name: 'maxMassG', kind: 'changed', before: 1, after: 1000, unit: 'g' },
  { name: 'ok', kind: 'added', before: null, after: true },
]);
assert.deepEqual(relaxed.goalsFlipped.passed, []);
assert.equal(relaxed.originalBrief.status, 'NEEDS_CHANGES');
assert.deepEqual(relaxed.originalBrief.failedGoals, first.failedGoals);
const same = buildReview(overlap, { ...relaxed.goals, maxMassG: '1000 g' }, relaxed);
assert.equal(same.briefRevision, 2);
assert.equal(same.goalChanges, undefined);
const dropped = buildReview(overlap, {}, same);
assert.ok(dropped.goalChanges.every(c => c.kind === 'removed'));
assert.equal(dropped.briefRevision, 3);
assert.deepEqual(dropped.originalBrief.goals, first.goals);
assert.match(renderShopMarkdown({ ...overlap, review: dropped }), /Original brief.*NEEDS_CHANGES/);
const diff = (a, b) => diffReports({ review: a }, { review: b });
assert.deepEqual(diff(first, relaxed).goalChanges, relaxed.goalChanges);
assert.deepEqual(diff(first, relaxed).goalsFlipped.passed, []);
assert.deepEqual(diff(relaxed, relaxed).thresholdChanged, []);
assert.deepEqual(diff(first, dropped).thresholdChanged.sort(), ['maxMassG', 'zeroInterference']);
const strict = buildReview(overlap, { zeroInterference: true });
const waived = buildReview(overlap, { zeroInterference: false }, strict);
const repaired = buildReview(forge.design(pair(20)), waived.goals, waived);
assert.equal(repaired.originalBrief.status, 'READY', 're-evaluate the original brief on new geometry');
const excepted = pair(15);
excepted.parts[1].allowOverlap = true;
const exception = buildReview(forge.design(excepted), strict.goals, strict);
assert.equal(exception.status, 'READY');
assert.equal(exception.originalBrief.status, 'UNVERIFIED');
assert.deepEqual(exception.originalBrief.failedGoals, ['zeroInterference']);
assert.deepEqual(exception.goalChanges[0].after, ['right']);
assert.deepEqual(exception.goalsFlipped.passed, []);
assert.deepEqual(diff(strict, exception).goalsFlipped.passed, []);
console.log('  PASS  Changed briefs, canonical units, exemptions, packet and original verdict');

const params = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [
  'd' + i, { type: 'length', default: 20, min: 15, max: 25 },
]));
let builds = 0;
const component = defineComponent({
  id: 'coverage', version: '1.0.0', title: 'Coverage', params,
  build({ Solid }, p) {
    builds++;
    if (p.d17 === 25) throw new Error('Synthetic fault at d17 max');
    return { parts: [Solid.box(p.d0, p.d1, p.d17).withMeta({ name: 'part' })], ports: {} };
  },
});
const quick = verifyComponent(forge, component, { maxCases: 4 });
assert.equal(quick.ok, true);
assert.equal(quick.complete, false);
assert.equal(quick.verified, false);
assert.equal(quick.nextCase, 4);
assert.equal(quick.omittedCases, 37);
const limited = verifyComponent(forge, component, { resume: quick, maxCases: 26 });
assert.equal(limited.casesRun, 30);
assert.equal(limited.skippedCases, 0);
assert.equal(limited.omittedCases, 11);
assert.equal(limited.ok, false);
assert.equal(limited.failures[0].params.d17, 25);
assert.deepEqual(limited.failures[0].overrides, { d17: 25 });
const resumed = verifyComponent(forge, component, { resume: limited });
assert.equal(resumed.complete, true);
assert.equal(resumed.nextCase, null);
assert.equal(resumed.generatedCases, 41);
assert.equal(builds, 41, 'resume must not repeat corners');
assert.equal(resumed.failedCases, 3);
const full = verifyComponent(forge, component, { maxCases: 100 });
assert.deepEqual(resumed.testedCorners, full.testedCorners);
assert.deepEqual(resumed.failures, full.failures);
assert.throws(() => verifyComponent(forge, component, { resume: quick, tolMm: 42 }), /resume/i);
assert.throws(() => verifyComponent(forge, component, { resume: { ...quick } }), /resume/i);
const registry = createComponentRegistry();
registry.registerComponent(component);
const preset = definePreset({ id: 'fixture-preset', component: component.id });
const pending = verifyComponent(forge, preset, { registry, maxCases: 1, overrides: [{ d0: 22 }] });
assert.equal(pending.complete, false);
registry.registerComponent({ ...component });
assert.throws(() => verifyComponent(forge, preset, { registry, resume: pending }), /resume/i);
const skipped = verifyComponent(forge, component, { maxCases: 2, overrides: [{ d0: -1 }] });
assert.equal(skipped.skippedCases, 1);
assert.equal(skipped.casesRun + skipped.skippedCases + skipped.omittedCases, skipped.generatedCases);
console.log('  PASS  Endpoint coverage, partial results, continuation, skips and failing inputs');

const build = async ({ size = 10 }) => {
  if (size < 10) throw new Error('Support cannot fit this size');
  return forge.assembly('Support').add(forge.Solid.box(size, 5, size)).verify('3d_print');
};
const search = { objective: 'volume', direction: 'max', search: { size: [7, 9, 11] }, maxEvaluations: 4 };
const winner = await forge.optimize(build, search);
assert.equal(winner.iterations, 4);
assert.equal(winner.ok, true);
assert.equal(winner.bestParams.size, 11);
assert.deepEqual(winner.searchFailures, { count: 2, omitted: 0, groups: [{
  code: 'RUNTIME_ERROR', path: 'size', count: 2, message: 'Support cannot fit this size', patch: { size: 7 },
}] });
const baseline = await forge.optimize(build, { ...search, maxEvaluations: 1 });
assert.equal(baseline.iterations, 1);
assert.deepEqual(baseline.searchBudget, { limit: 1, exhausted: true, omittedCandidates: 3 });
assert.equal(baseline.searchFailures, undefined);
const partial = await forge.optimize(build, { ...search, goals: { maxMassG: 0.01 } });
assert.equal(partial.ok, false);
assert.equal(partial.bestParams.size, 11);
assert.equal(partial.searchFailures.count, 2);
assert.equal(partial.topCandidates.length, 2);
const trailer = { kind: 'trailer' };
const grid = { deckLength: ['bad length', 'worse length', 2400] };
const batch = await forge.optimize(trailer, { search: grid, maxEvaluations: 4 });
assert.equal(batch.iterations, 4);
assert.equal(batch.searchFailures.count, 2);
assert.equal(batch.searchFailures.groups[0].code, 'INPUT_UNIT_PARSE');
assert.equal(batch.searchFailures.groups[0].path, 'deckLength');
assert.ok(batch.topCandidates.some(c => c.patch.deckLength === 2400));
const one = await forge.optimize(trailer, { search: grid, maxEvaluations: 1 });
assert.equal(one.iterations, 1);
assert.equal(one.searchBudget.omittedCandidates, 3);
const fine = await forge.optimize(trailer, { search: { deckLength: [2400] }, maxEvaluations: 3 });
assert.equal(fine.sweepStats.usedWasmSweep, true);
assert.equal(fine.iterations, 3, 'refinement must also fit within the budget');
const bounded = await forge.optimize(async ({ size }) => {
  if (!size) return build({});
  throw Object.assign(new Error('x'.repeat(300)), { code: 'FIT', path: 'vars.' + size.slice(0, 3) });
}, { search: { size: Array.from({ length: 10 }, (_, i) => i + 'x'.repeat(600)) } });
assert.equal(bounded.searchFailures.groups.length, 8);
assert.equal(bounded.searchFailures.omitted, 2);
const example = bounded.searchFailures.groups[0];
assert.equal(example.code, 'FIT');
assert.equal(example.path, 'vars.0xx');
assert.equal(example.message.length, 240);
assert.equal(example.patchPreview.length, 512);
console.log('  PASS  Candidate failures are grouped and bounded without losing partial or feasible winners');

const tmp = mkdtempSync(join(tmpdir(), 'bf-quick-'));
try {
  const source = join(tmp, 'quick.bf.mjs');
  const project = join(tmp, 'components');
  writeFileSync(source, `import { defineComponent } from 'blood-forge';
export default defineComponent({
  id: 'quick', version: '1.0.0', title: 'Quick',
  params: { width: { type: 'length', default: 20, min: 10, max: 40 } },
  build({ Solid }, p) { return { parts: [Solid.box(p.width, 5, 10).withMeta({ name: 'bar' })], ports: {} }; },
});`);
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [
    'bin/blood-forge.mjs', 'lib', ...args, '--project-dir', project,
  ], { encoding: 'utf8' }));
  const saved = cli('save', source, '--max-cases', '1');
  assert.equal(saved.saved, true);
  assert.equal(saved.verified, false);
  const metadata = () => JSON.parse(readFileSync(join(project, 'quick.meta.json'), 'utf8'));
  assert.equal(metadata().omittedCases, 2);
  assert.equal(cli('verify', 'quick').verified, true);
  assert.equal(cli('verify', 'quick', '--max-cases', '1').verified, false);
  assert.equal(metadata().verified, true, 'retain a full pass after a smaller spot check');
  const broken = readFileSync(source, 'utf8').replace('return { parts:', "if (p.width === 40) throw new Error('Too wide'); return { parts:");
  writeFileSync(source, broken);
  const draft = cli('save', source, '--draft');
  assert.equal(draft.verified, false);
  assert.deepEqual(metadata().failureExamples[0].overrides, { width: 40 });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log('  PASS  CLI quick saves and verification metadata');

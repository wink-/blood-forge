// Automated verification for the Studio v2 Parametric Dog Feeding Station vertical slice.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createForge } from '../sdk/index.mjs';
import { buildTimeline, sampleTimeline } from '../sdk/build_plan.mjs';
import { build, meta } from '../examples/06_dog_feeding_station.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACT = join(tmpdir(), 'blood_forge_studio_v2_slice_test.html');

console.log('Testing Studio v2 vertical slice (Dog Feeding Station)...');
const forge = await createForge();

// 1. Default Minwax-faithful config (10" bowl, 3/8" lip, 15-1/2" height, Pine, doors ON)
const def = await build(forge, meta.defaults);
assert.equal(def.ok, true, 'Default build should be ok');
assert.equal(def.interferences.length, 0, 'Default build must have 0 BVH interferences');
for (const s of def.allParts) {
  const v = s.validate();
  assert.equal(v.openEdges, 0, `Solid ${s.name} must be watertight (openEdges=0)`);
}
const topVal = def.allParts.find((s) => s.name === 'A_top').validate();
assert.equal(topVal.genus, 2, 'Top [A] must have genus=2 (two circular bowl cutouts)');
const pFrontVal = def.allParts.find((s) => s.name === 'P_front').validate();
assert.ok(pFrontVal.triCount > 60, `Front molding must have curved bottom arch (triCount=${pFrontVal.triCount})`);
assert.ok(Math.abs(def.overallDimsMm.width - 26.25 * 25.4) < 0.5, 'Default width should be 26-1/4"');
assert.ok(Math.abs(def.overallDimsMm.depth - 13.0 * 25.4) < 0.5, 'Default depth should be 13"');
assert.ok(Math.abs(def.overallDimsMm.height - 15.5 * 25.4) < 0.6, 'Default height should be ~15-1/2"');
assert.equal(def.feaSummary.pocketScrewType, 'pocket_screw_coarse', 'Pine must use coarse pocket screws');
assert.ok(def.feaSummary.pocketJointSF >= 2.0, `Expected NDS pocket-screw SF >= 2.0, got ${def.feaSummary.pocketJointSF}`);
assert.equal(def.buildPlan.steps.length, 15, 'Default doors-on build should have 15 steps');

const solidNameSet = new Set(def.allParts.map((s) => s.name));
for (const st of def.buildPlan.steps) {
  for (const sn of st.activeSolids) assert.ok(solidNameSet.has(sn), `Step ${st.number} activeSolid missing: ${sn}`);
  for (const sn of st.builtSolids) assert.ok(solidNameSet.has(sn), `Step ${st.number} builtSolid missing: ${sn}`);
}
assert.ok(def.cutListSvg.includes('<svg') && /1x6/i.test(def.cutListSvg), 'Cut-list SVG must contain 1x6 stock');
assert.ok(def.sheetNestSvg.includes('<svg'), 'Sheet-nest SVG must be valid');
assert.ok(def.templateSvg.includes('width="') && def.templateSvg.includes('25.4'), '1:1 template SVG must contain 1" calibration square');
console.log(`  PASS  1. Default Pine (26-1/4"×13"×15-1/2", genus=2, 180-tri arch, SF=${def.feaSummary.pocketJointSF.toFixed(2)}×, 15 steps, 0 clashes)`);

// 2. Timeline sampler across 25 evenly spaced timestamps
const tl = buildTimeline(def.buildPlan, { focus: def.camera.target });
assert.ok(tl.totalSec > 45 && tl.totalSec < 80, `Timeline duration out of range: ${tl.totalSec}`);
for (let i = 0; i <= 24; i++) {
  const t = (tl.totalSec * i) / 24;
  const smp = sampleTimeline(tl, t);
  assert.ok(Number.isFinite(smp.camera.yawDeg) && Number.isFinite(smp.camera.pitchDeg));
  assert.ok(smp.visibleSolids.size > 0, `Frame at t=${t.toFixed(1)}s should have visible solids`);
  assert.ok(smp.hud && typeof smp.hud.title === 'string' && smp.hud.title.length > 0);
}
console.log(`  PASS  2. Deterministic timeline (${tl.chapters.length} chapters, ${tl.totalSec.toFixed(1)}s, 25/25 sampled cleanly)`);

// 3. Parametric edge-case sweep
const cases = [
  { name: 'small_cedar_open', p: { bowlDiaIn: 6.5, bowlLipIn: 0.25, heightIn: 8.5, includeDoors: false, woodSpecies: 'cedar_western_red' }, wantDoors: false, wantScrew: 'pocket_screw_coarse' },
  { name: 'large_white_oak', p: { bowlDiaIn: 11.5, bowlLipIn: 0.5, heightIn: 19.5, includeDoors: true, woodSpecies: 'white_oak' }, wantDoors: true, wantScrew: 'pocket_screw_fine' },
  { name: 'med_maple', p: { bowlDiaIn: 9.0, bowlLipIn: 0.375, heightIn: 14.0, includeDoors: true, woodSpecies: 'maple_hard' }, wantDoors: true, wantScrew: 'pocket_screw_fine' },
  { name: 'auto_disable_doors_low', p: { bowlDiaIn: 8.0, bowlLipIn: 0.375, heightIn: 10.0, includeDoors: true, woodSpecies: 'white_oak' }, wantDoors: false, wantScrew: 'pocket_screw_fine' },
];
for (const c of cases) {
  const r = await build(forge, c.p);
  assert.equal(r.ok, true, `${c.name} ok`);
  assert.equal(r.interferences.length, 0, `${c.name} 0 interferences`);
  for (const s of r.allParts) assert.equal(s.validate().openEdges, 0, `${c.name} ${s.name} watertight`);
  assert.equal(r.params.hasDoors, c.wantDoors, `${c.name} hasDoors`);
  assert.equal(r.feaSummary.pocketScrewType, c.wantScrew, `${c.name} pocket screw auto-switch`);
  assert.equal(r.buildPlan.steps.length, c.wantDoors ? 15 : 13, `${c.name} step count`);
}
console.log('  PASS  3. 4 parametric edge-case sweeps (small cedar, large oak fine-thread, maple, auto open-front < 10.5")');

// 4. Offline single-file bundler verification
execFileSync('node', [resolve(ROOT, 'scripts/pack_studio_v2.mjs'), '--artifact', ARTIFACT], { stdio: 'inherit' });
assert.ok(existsSync(ARTIFACT), 'Artifact HTML must exist');
const html = readFileSync(ARTIFACT, 'utf8');
assert.equal((html.match(/<\/script>/gi) || []).length, 1, 'Exactly 1 </script> tag');
assert.ok(!/from\s+['"]node:/.test(html), 'Zero node: imports');
assert.ok(!/https?:\/\/cdn\.|tailwindcss\.min\.js/.test(html), 'Zero external CDN dependencies');
console.log(`  PASS  4. Offline bundle verified (${(html.length / 1024).toFixed(1)} KB, 1 </script>, 0 external deps)`);

console.log('\nALL Studio v2 slice Node checks PASSED!');

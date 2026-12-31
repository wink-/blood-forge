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
import { build as buildWorkbench, meta as workbenchMeta } from '../examples/07_workshop_workbench.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACT = join(tmpdir(), 'blood_forge_studio_v2_slice_test.html');

console.log('Testing Studio v2 multi-project vertical slice (Dog Feeder + Heavy Workshop Workbench)...');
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

// 4. Heavy Workshop Workbench default (60×24×34, 400 lbf, 2×4, vise ON, dog holes ON)
const wbDef = await buildWorkbench(forge, workbenchMeta.defaults);
assert.equal(wbDef.ok, true, 'Workbench default should be ok');
assert.equal(wbDef.interferences.length, 0, 'Workbench default must have 0 BVH interferences');
for (const s of wbDef.allParts) {
  assert.equal(s.validate().openEdges, 0, `Workbench solid ${s.name} must be watertight`);
}
assert.equal(wbDef.params.effectiveApronStock, '2x4', 'Default 60×24 bench should stay 2x4');
assert.equal(wbDef.params.autoUpgraded2x6, false, 'Default 60×24 bench should not auto-upgrade');
assert.equal(wbDef.buildPlan.steps.length, 13, 'Workbench with vise should have 13 steps');
const wbSolidNames = new Set(wbDef.allParts.map((s) => s.name));
for (const st of wbDef.buildPlan.steps) {
  for (const sn of st.activeSolids) assert.ok(wbSolidNames.has(sn), `Workbench step ${st.number} activeSolid missing: ${sn}`);
  for (const sn of st.builtSolids) assert.ok(wbSolidNames.has(sn), `Workbench step ${st.number} builtSolid missing: ${sn}`);
}
assert.ok(wbDef.cutListSvg.includes('<svg'), 'Workbench cut-list SVG must be valid');
assert.ok(wbDef.sheetNestSvg.includes('<svg'), 'Workbench sheet-nest SVG must be valid');
assert.ok(wbDef.templateSvg.includes('<svg') && wbDef.templateSvg.includes('25.4'), 'Workbench 1:1 drill template SVG must include calibration square');
assert.ok(wbDef.feaPartMap && Object.keys(wbDef.feaPartMap).length >= 8, 'Workbench feaPartMap must map frame members');
console.log(`  PASS  4. Workbench default 60×24×34 (2×4, defl=${wbDef.feaSummary.maxDeflectionMm.toFixed(2)}/${wbDef.feaSummary.l360LimitMm.toFixed(2)} mm, SF=${wbDef.feaSummary.minSafetyFactor.toFixed(2)}×, boltSF=${wbDef.feaSummary.jointSF.toFixed(2)}×, 13 steps, 0 clashes)`);

// 5. Workbench edge-case sweeps: auto-upgrade 84"/800 lbf, compact 48"/bare, max 96"/1000 lbf (10 ft stock)
const wb84 = await buildWorkbench(forge, { ...workbenchMeta.defaults, lengthIn: 84, loadLbf: 800 });
assert.equal(wb84.interferences.length, 0, 'wb84 must have 0 interferences');
for (const s of wb84.allParts) assert.equal(s.validate().openEdges, 0, `wb84 ${s.name} watertight`);
assert.equal(wb84.params.effectiveApronStock, '2x6', 'wb84/800 lbf must auto-upgrade to 2x6');
assert.equal(wb84.params.autoUpgraded2x6, true, 'wb84 must flag autoUpgraded2x6');
assert.ok(wb84.feaSummary.maxDeflectionMm <= wb84.feaSummary.l360LimitMm, 'wb84 must pass L/360 deflection');
assert.ok(wb84.feaSummary.minSafetyFactor >= 2.0, 'wb84 must pass frame SF >= 2.0');
assert.ok(wb84.feaSummary.jointSF < 1.5, `wb84 2-bolt joint should honestly flag SF < 1.5, got ${wb84.feaSummary.jointSF}`);

const wb48 = await buildWorkbench(forge, { ...workbenchMeta.defaults, lengthIn: 48, includeVise: false, includeDogHoles: false });
assert.equal(wb48.ok, true, 'wb48 compact bare should be ok');
assert.equal(wb48.interferences.length, 0, 'wb48 must have 0 interferences');
assert.equal(wb48.buildPlan.steps.length, 12, 'wb48 without vise should have 12 steps');

const wb96 = await buildWorkbench(forge, { ...workbenchMeta.defaults, lengthIn: 96, loadLbf: 1000 });
assert.equal(wb96.interferences.length, 0, 'wb96 must have 0 interferences');
for (const s of wb96.allParts) assert.equal(s.validate().openEdges, 0, `wb96 ${s.name} watertight`);
assert.equal(wb96.params.effectiveApronStock, '2x6', 'wb96/1000 lbf must auto-upgrade to 2x6');
assert.equal(wb96.params.autoUpgraded2x6, true, 'wb96 must flag autoUpgraded2x6');
assert.ok(wb96.cutList.stockLen === 3048 && /10 ft/i.test(wb96.cutListSvg), 'wb96 must auto-select 10 ft lumber stock');
console.log(`  PASS  5. Workbench sweeps (84"/800 lbf → 2×6 & honest boltSF=${wb84.feaSummary.jointSF.toFixed(2)}×, 48" bare 12 steps, 96"/1000 lbf → 2×6 + 10 ft stock)`);

// 6. Workbench deterministic timeline sampler (25 timestamps)
const wbTl = buildTimeline(wbDef.buildPlan, { focus: wbDef.camera.target });
assert.ok(wbTl.totalSec > 40 && wbTl.totalSec < 90, `Workbench timeline out of range: ${wbTl.totalSec}`);
for (let i = 0; i <= 24; i++) {
  const t = (wbTl.totalSec * i) / 24;
  const smp = sampleTimeline(wbTl, t);
  assert.ok(Number.isFinite(smp.camera.yawDeg) && Number.isFinite(smp.camera.pitchDeg));
  assert.ok(smp.visibleSolids.size > 0, `Workbench frame at t=${t.toFixed(1)}s should have visible solids`);
  assert.ok(smp.hud && typeof smp.hud.title === 'string' && smp.hud.title.length > 0);
}
console.log(`  PASS  6. Workbench timeline (${wbTl.chapters.length} chapters, ${wbTl.totalSec.toFixed(1)}s, 25/25 sampled cleanly)`);

// 7. Offline single-file bundler verification
execFileSync('node', [resolve(ROOT, 'scripts/pack_studio_v2.mjs'), '--artifact', ARTIFACT], { stdio: 'inherit' });
assert.ok(existsSync(ARTIFACT), 'Artifact HTML must exist');
const html = readFileSync(ARTIFACT, 'utf8');
assert.equal((html.match(/<\/script>/gi) || []).length, 1, 'Exactly 1 </script> tag');
assert.ok(!/from\s+['"]node:/.test(html), 'Zero node: imports');
assert.ok(!/https?:\/\/cdn\.|tailwindcss\.min\.js/.test(html), 'Zero external CDN dependencies');
assert.ok(html.includes('dog_feeding_station') && html.includes('workshop_workbench'), 'Bundle must include both recipes');
console.log(`  PASS  7. Offline multi-project bundle verified (${(html.length / 1024).toFixed(1)} KB, 1 </script>, 0 external deps)`);

console.log('\nALL Studio v2 multi-project slice Node checks PASSED!');

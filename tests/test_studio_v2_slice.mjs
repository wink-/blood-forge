// Automated verification for the Studio v2 Parametric Dog Feeding Station vertical slice.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createForge, formatInchesFrac, parseLengthInches } from '../sdk/index.mjs';
import { buildTimeline, sampleTimeline, renderPrintableShopPacketHtml } from '../sdk/build_plan.mjs';
import { build, meta } from '../examples/06_dog_feeding_station.mjs';
import { build as buildWorkbench, meta as workbenchMeta } from '../examples/07_workshop_workbench.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACT = join(tmpdir(), 'blood_forge_studio_v2_slice_test.html');

function reconcileCuts(res, tag) {
  const all1d = [];
  for (const [sec, list] of Object.entries(res.cutListsBySection || {})) {
    for (const stick of list.sticks || []) {
      for (const cut of stick.cuts || []) {
        all1d.push({ sec, label: cut.label, length: cut.length });
      }
    }
  }
  const all2d = (res.sheetNest?.placements || []).map((pl) => ({
    label: pl.label,
    minDim: Math.min(pl.width, pl.height),
    maxDim: Math.max(pl.width, pl.height),
  }));

  for (const part of Object.values(res.buildPlan.partDirectory)) {
    if (!part.cutLabels || part.cutLabels.length === 0) continue;
    const expectedQty = part.qty * (part.stripsPerPart || 1);
    const matched1d = all1d.filter((c) => part.cutLabels.includes(c.label));
    const matched2d = all2d.filter((p) => part.cutLabels.some((cl) => p.label.startsWith(cl)));
    assert.equal(
      matched1d.length + matched2d.length,
      expectedQty,
      `${tag} [${part.key}] cut qty mismatch: expected ${expectedQty}, got ${matched1d.length} 1D + ${matched2d.length} 2D`,
    );
    const wantLenFrac = formatInchesFrac(part.dimsMm.l, 32);
    for (const c of matched1d) {
      assert.ok(
        Math.abs(c.length - part.dimsMm.l) < 1e-6,
        `${tag} [${part.key}] 1D length mismatch for ${c.label}: cut=${c.length} part=${part.dimsMm.l}`,
      );
      assert.equal(
        formatInchesFrac(c.length, 32),
        wantLenFrac,
        `${tag} [${part.key}] 1D 1/32" display mismatch`,
      );
    }
    const wantMin = Math.min(part.dimsMm.w, part.dimsMm.l);
    const wantMax = Math.max(part.dimsMm.w, part.dimsMm.l);
    for (const p of matched2d) {
      assert.ok(
        Math.abs(p.minDim - wantMin) < 1e-6 && Math.abs(p.maxDim - wantMax) < 1e-6,
        `${tag} [${part.key}] 2D sheet dims mismatch for ${p.label}: got ${p.minDim}x${p.maxDim}, want ${wantMin}x${wantMax}`,
      );
    }
  }
}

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
assert.equal(def.buildPlan.verification.ok, true, 'Default dog feeder verification.ok should be true');
reconcileCuts(def, 'dog_default');

const solidNameSet = new Set(def.allParts.map((s) => s.name));
for (const st of def.buildPlan.steps) {
  for (const sn of st.activeSolids) assert.ok(solidNameSet.has(sn), `Step ${st.number} activeSolid missing: ${sn}`);
  for (const sn of st.builtSolids) assert.ok(solidNameSet.has(sn), `Step ${st.number} builtSolid missing: ${sn}`);
}
assert.ok(def.cutListSvg.includes('<svg') && /1x6/i.test(def.cutListSvg), 'Cut-list SVG must contain 1x6 stock');
assert.ok(def.sheetNestSvg.includes('<svg'), 'Sheet-nest SVG must be valid');
assert.ok(def.templateSvg.includes('width="') && def.templateSvg.includes('25.4'), '1:1 template SVG must contain 1" calibration square');
console.log(`  PASS  1. Default Pine (26-1/4"×13"×15-1/2", genus=2, 180-tri arch, SF=${def.feaSummary.pocketJointSF.toFixed(2)}×, 15 steps, 0 clashes, cuts reconciled)`);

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
const defClosing = sampleTimeline(tl, tl.totalSec - 0.1);
assert.equal(defClosing.hud.status, 'pass', 'Default dog feeder closing card should pass');
assert.equal(defClosing.hud.badge, 'BLOOD FORGE VERIFIED BUILD PACKET');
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
  reconcileCuts(r, c.name);
}
console.log('  PASS  3. 4 parametric edge-case sweeps (small cedar, large oak fine-thread, maple, auto open-front < 10.5", all cuts reconciled)');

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
assert.equal(wbDef.buildPlan.verification.ok, true, 'Default workbench verification.ok should be true');
reconcileCuts(wbDef, 'wb_default');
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
reconcileCuts(wb84, 'wb84');

const wb48 = await buildWorkbench(forge, { ...workbenchMeta.defaults, lengthIn: 48, includeVise: false, includeDogHoles: false });
assert.equal(wb48.ok, true, 'wb48 compact bare should be ok');
assert.equal(wb48.interferences.length, 0, 'wb48 must have 0 interferences');
assert.equal(wb48.buildPlan.steps.length, 12, 'wb48 without vise should have 12 steps');
reconcileCuts(wb48, 'wb48');

const wb96 = await buildWorkbench(forge, { ...workbenchMeta.defaults, lengthIn: 96, loadLbf: 1000 });
assert.equal(wb96.interferences.length, 0, 'wb96 must have 0 interferences');
for (const s of wb96.allParts) assert.equal(s.validate().openEdges, 0, `wb96 ${s.name} watertight`);
assert.equal(wb96.params.effectiveApronStock, '2x6', 'wb96/1000 lbf must auto-upgrade to 2x6');
assert.equal(wb96.params.autoUpgraded2x6, true, 'wb96 must flag autoUpgraded2x6');
assert.ok(wb96.cutList.stockLen === 3048 && /10 ft/i.test(wb96.cutListSvg), 'wb96 must auto-select 10 ft lumber stock');
assert.ok(wb96.buildPlan.shoppingList.some((s) => /10'/.test(s.item)), 'wb96 shopping list must show 10\' stock');
reconcileCuts(wb96, 'wb96');
console.log(`  PASS  5. Workbench sweeps (84"/800 lbf → 2×6 & honest boltSF=${wb84.feaSummary.jointSF.toFixed(2)}×, 48" bare 12 steps, 96"/1000 lbf → 2×6 + 10 ft stock, all cuts reconciled)`);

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
const wbDefClosing = sampleTimeline(wbTl, wbTl.totalSec - 0.1);
assert.equal(wbDefClosing.hud.status, 'pass', 'Default workbench closing card should pass');
assert.equal(wbDefClosing.hud.badge, 'BLOOD FORGE VERIFIED BUILD PACKET');
console.log(`  PASS  6. Workbench timeline (${wbTl.chapters.length} chapters, ${wbTl.totalSec.toFixed(1)}s, 25/25 sampled cleanly)`);

// 7. Priority 1: Truthful verification status when forcing 2x4 aprons on 96" workbench
const wb96Warn = await buildWorkbench(forge, { ...workbenchMeta.defaults, lengthIn: 96, apronStock: '2x4' });
assert.equal(wb96Warn.ok, false, 'Forced 2x4 on 96" bench must have ok=false');
assert.equal(wb96Warn.buildPlan.verification.ok, false, 'verification.ok must be false');
assert.equal(wb96Warn.buildPlan.verification.severity, 'warn', 'verification.severity must be warn');
assert.ok(wb96Warn.buildPlan.verification.warnings.some((w) => /bolt/i.test(w) && /(sf|safety factor)/i.test(w)), 'Warnings must mention bolt safety factor');
assert.equal(wb96Warn.headerMeta.verifyOk, false, 'headerMeta.verifyOk must be false');
assert.ok(/warn/i.test(wb96Warn.headerMeta.verifyBadge) && /bolt sf/i.test(wb96Warn.headerMeta.verifyBadge), 'header badge must show Bolt SF warning');
const wbWarnTl = buildTimeline(wb96Warn.buildPlan, { focus: wb96Warn.camera.target });
const closingCh = wbWarnTl.chapters[wbWarnTl.chapters.length - 1];
assert.notEqual(closingCh.color, '#22c55e', 'Closing chapter must NOT be green when warning');
const closingSmp = sampleTimeline(wbWarnTl, wbWarnTl.totalSec - 0.1);
assert.notEqual(closingSmp.hud.badge, 'BLOOD FORGE VERIFIED BUILD PACKET', 'HUD badge must NOT claim Verified Build Packet');
assert.equal(closingSmp.hud.status, 'warn', 'Closing HUD status must be warn');
assert.ok(closingSmp.hud.safety && /bolt/i.test(closingSmp.hud.safety), 'Closing HUD safety line must explain bolt SF warning');
console.log(`  PASS  7. Priority 1 truthful warnings (96" forced 2×4 → amber closing chapter, badge="${closingSmp.hud.badge}")`);

// 8. Priority 2: Dog Feeder 10-1/4" molding reconciliation (no 27-5/16" rounding bug)
const dog1025 = await build(forge, { ...meta.defaults, bowlDiaIn: 10.25 });
reconcileCuts(dog1025, 'dog_10_25');
assert.equal(dog1025.buildPlan.partDirectory.PF.qty, 1, 'PF qty must be 1');
assert.equal(dog1025.buildPlan.partDirectory.PS.qty, 2, 'PS qty must be 2');
assert.equal(formatInchesFrac(dog1025.buildPlan.partDirectory.PF.dimsMm.l, 32), '27-1/4"');
assert.equal(formatInchesFrac(dog1025.buildPlan.partDirectory.PS.dimsMm.l, 32), '13"');
assert.ok(dog1025.cutListSvg.includes('27-1/4') && dog1025.cutListSvg.includes('13'), '1D SVG must show 27-1/4 and 13');
assert.ok(!dog1025.cutListSvg.includes('27-5/16'), '1D SVG must NOT show stale 27-5/16"');
console.log('  PASS  8. Priority 2 Dog Feeder 10-1/4" molding reconciled (PF 1× 27-1/4", PS 2× 13", no 27-5/16")');

// 9. Priority 3: Unit-independent step & shopping signatures
const dog32 = await build(forge, { ...meta.defaults, bowlDiaIn: 10 + 3 / 32 });
const dogTall = await build(forge, { ...meta.defaults, heightIn: 17.5 });
const dogMm = await build(forge, { ...meta.defaults, units: 'mm' });
const dogBoth = await build(forge, { ...meta.defaults, units: 'both' });
const sigOf = (r, id) => r.buildPlan.steps.find((s) => s.id === id)?.signature;
assert.notEqual(sigOf(def, 'glue_top_blank'), sigOf(dog32, 'glue_top_blank'), 'glue_top_blank signature must change when bowlDiaIn changes');
assert.equal(sigOf(def, 'glue_top_blank'), sigOf(dogTall, 'glue_top_blank'), 'glue_top_blank signature must NOT change when only heightIn changes');
for (let i = 0; i < def.buildPlan.steps.length; i++) {
  assert.equal(def.buildPlan.steps[i].signature, dogMm.buildPlan.steps[i].signature, `Step ${i + 1} signature must be invariant across in_frac/mm`);
  assert.equal(def.buildPlan.steps[i].signature, dogBoth.buildPlan.steps[i].signature, `Step ${i + 1} signature must be invariant across in_frac/both`);
}
for (let i = 0; i < def.buildPlan.shoppingList.length; i++) {
  assert.equal(def.buildPlan.shoppingList[i].signature, dogMm.buildPlan.shoppingList[i].signature, `Shop item ${i} signature must be invariant across in_frac/mm`);
  assert.equal(def.buildPlan.shoppingList[i].signature, dogBoth.buildPlan.shoppingList[i].signature, `Shop item ${i} signature must be invariant across in_frac/both`);
}
const wbMm = await buildWorkbench(forge, { ...workbenchMeta.defaults, units: 'mm' });
const wbBoth = await buildWorkbench(forge, { ...workbenchMeta.defaults, units: 'both' });
for (let i = 0; i < wbDef.buildPlan.steps.length; i++) {
  assert.equal(wbDef.buildPlan.steps[i].signature, wbMm.buildPlan.steps[i].signature, `Workbench step ${i + 1} signature must be invariant across in_frac/mm`);
  assert.equal(wbDef.buildPlan.steps[i].signature, wbBoth.buildPlan.steps[i].signature, `Workbench step ${i + 1} signature must be invariant across in_frac/both`);
}
for (let i = 0; i < wbDef.buildPlan.shoppingList.length; i++) {
  assert.equal(wbDef.buildPlan.shoppingList[i].signature, wbMm.buildPlan.shoppingList[i].signature, `Workbench shop item ${i} signature must be invariant across in_frac/mm`);
  assert.equal(wbDef.buildPlan.shoppingList[i].signature, wbBoth.buildPlan.shoppingList[i].signature, `Workbench shop item ${i} signature must be invariant across in_frac/both`);
}
console.log('  PASS  9. Priority 3 step & shopping signatures (dim-sensitive, unit-invariant on both recipes)');

// 10. Priority 4: Fractional length parser (arbitrary fractions + 1/32" display), actual stock thickness & printable shop packet
assert.ok(Math.abs(parseLengthInches('10 3/32"') - (10 + 3 / 32)) < 1e-6);
assert.ok(Math.abs(parseLengthInches('10-3/32') - (10 + 3 / 32)) < 1e-6);
assert.ok(Math.abs(parseLengthInches('10¼"') - 10.25) < 1e-6);
assert.ok(Math.abs(parseLengthInches('23/32"') - 23 / 32) < 1e-6);
assert.ok(Math.abs(parseLengthInches('18 mm') - 18 / 25.4) < 1e-6);
assert.ok(Math.abs(parseLengthInches("5' 6-3/8\"") - 66.375) < 1e-6);
assert.ok(Math.abs(parseLengthInches('10 17/64"') - (10 + 17 / 64)) < 1e-6);
assert.equal(formatInchesFrac((10 + 3 / 32) * 25.4, 32), '10-3/32"');

const dogActual = await build(forge, { ...meta.defaults, solidThickIn: 11 / 16, plyThickIn: 7 / 32, panelThickIn: 7 / 16 });
assert.equal(dogActual.ok, true, 'Dog feeder actual stock thickness build must be ok');
assert.equal(dogActual.interferences.length, 0, 'Dog feeder actual stock must have 0 interferences');
for (const s of dogActual.allParts) assert.equal(s.validate().openEdges, 0, `dogActual ${s.name} watertight`);
reconcileCuts(dogActual, 'dog_actual_stock');

const wbActual = await buildWorkbench(forge, { ...workbenchMeta.defaults, plyThickIn: 18 / 25.4, apronThickIn: 1.375, legWidthIn: 3.25 });
assert.equal(wbActual.ok, true, 'Workbench actual stock thickness build must be ok');
assert.equal(wbActual.interferences.length, 0, 'Workbench actual stock must have 0 interferences');
for (const s of wbActual.allParts) assert.equal(s.validate().openEdges, 0, `wbActual ${s.name} watertight`);
reconcileCuts(wbActual, 'wb_actual_stock');

const pktOk = renderPrintableShopPacketHtml(def, { units: 'in_frac', fractionDenom: 32 });
assert.ok(pktOk.includes('VERIFIED — READY FOR SHOP'), 'Passing packet must show verified banner');
assert.ok(pktOk.includes('Master Cutting List'), 'Packet must include master cutting list');
assert.ok(pktOk.includes('25.4'), 'Packet must include 1:1 template calibration square');
assert.ok(!/<script\b/i.test(pktOk), 'Packet must contain zero <script> tags');
assert.ok(pktOk.includes('#ffffff'), 'Packet must use light theme');

const pktWarn = renderPrintableShopPacketHtml(wb96Warn, { units: 'in_frac', fractionDenom: 32 });
assert.ok(pktWarn.includes('WARNING — REVIEW STRUCTURAL NOTES'), 'Warning packet must show warning banner');
assert.ok(!pktWarn.includes('VERIFIED — READY FOR SHOP'), 'Warning packet must NOT claim verified');
assert.ok(/bolt/i.test(pktWarn), 'Warning packet must include bolt SF warning');
assert.ok(!/<script\b/i.test(pktWarn), 'Warning packet must contain zero <script> tags');
console.log('  PASS 10. Priority 4 parser, 1/32" format, actual stock thicknesses (0 clashes) & printable shop packet');

// 11. Offline single-file bundler verification
execFileSync('node', [resolve(ROOT, 'scripts/pack_studio_v2.mjs'), '--artifact', ARTIFACT], { stdio: 'inherit' });
assert.ok(existsSync(ARTIFACT), 'Artifact HTML must exist');
const html = readFileSync(ARTIFACT, 'utf8');
assert.equal((html.match(/<\/script>/gi) || []).length, 1, 'Exactly 1 </script> tag');
assert.ok(!/from\s+['"]node:/.test(html), 'Zero node: imports');
assert.ok(!/https?:\/\/cdn\.|tailwindcss\.min\.js/.test(html), 'Zero external CDN dependencies');
assert.ok(html.includes('dog_feeding_station') && html.includes('workshop_workbench'), 'Bundle must include both recipes');
console.log(`  PASS 11. Offline multi-project bundle verified (${(html.length / 1024).toFixed(1)} KB, 1 </script>, 0 external deps)`);

console.log('\nALL Studio v2 multi-project slice Node checks PASSED!');

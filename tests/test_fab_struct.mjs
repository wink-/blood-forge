// Core Item #4 verification: Blood-Native Fabrication & Structural Extensions
// (`blood_poly.wasm` v103 + `blood_stiff.wasm` v101, `v0.9.0`).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { checkWasmBudget } from '../scripts/wasm_budget.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createForge, Catalog } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forge = await createForge();
const { CrossSection, Solid, FrameModel } = forge;

function ringAreaSigned(cs, rIdx) {
  const nv = Math.floor(cs.xy.length / 2);
  const s = cs.offsets[rIdx];
  const e = rIdx + 1 < cs.offsets.length ? cs.offsets[rIdx + 1] : nv;
  let a = 0;
  for (let i = s, j = e - 1; i < e; j = i++) {
    a += cs.xy[j * 2] * cs.xy[i * 2 + 1] - cs.xy[i * 2] * cs.xy[j * 2 + 1];
  }
  return 0.5 * a;
}

function csNetArea(cs) {
  let tot = 0;
  for (let r = 0; r < cs.offsets.length; r++) tot += ringAreaSigned(cs, r);
  return Math.abs(tot);
}

function csVertCount(cs) {
  return Math.floor(cs.xy.length / 2);
}

function relErr(a, b) {
  const denom = Math.max(Math.abs(b), 1e-12);
  return Math.abs(a - b) / denom;
}

console.log('Testing Item #4: Blood-Native Fabrication & Structural Extensions (v0.9.0)...');

// 1. Kernel versions, imports, exports, and combined gzip9 budget
{
  assert.ok(forge.versions.poly >= 103, `Expected poly >= v103, got ${forge.versions.poly}`);
  assert.equal(forge.versions.stiff, 101, `Expected stiff v101, got ${forge.versions.stiff}`);
  assert.ok(forge.versions.render >= 101, `Expected render >= v101, got ${forge.versions.render}`);

  const specs = [
    ['dist/blood_poly.wasm', 25],
    ['dist/blood_stiff.wasm', 13],
    ['dist/blood_render.wasm', 15],
  ];
  let totalGz = 0;
  for (const [rel, expExports] of specs) {
    const buf = readFileSync(resolve(ROOT, rel));
    const mod = new WebAssembly.Module(buf);
    assert.equal(WebAssembly.Module.imports(mod).length, 0, `${rel} must have 0 imports`);
    assert.ok(WebAssembly.Module.exports(mod).length >= expExports, `${rel} expected >= ${expExports} exports`);
    totalGz += gzipSync(buf, { level: 9 }).length;
  }
  const gzKb = checkWasmBudget(totalGz);
  const warnings = [];
  const warn = msg => warnings.push(msg);
  checkWasmBudget(256 * 1024, warn);
  assert.equal(warnings.length, 0);
  checkWasmBudget(256 * 1024 + 1, warn);
  checkWasmBudget(500 * 1024 - 1, warn);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /256 KB soft target/);
  assert.throws(() => checkWasmBudget(500 * 1024, warn), /below 500 KB/);
  assert.throws(() => checkWasmBudget(500 * 1024 + 1, warn), /below 500 KB/);
  console.log(`  PASS  1. Kernels poly=v${forge.versions.poly}(>=25), stiff=v101(13), render=v${forge.versions.render}(>=15), 0 imports, ${gzKb.toFixed(1)} KB gz9`);
}

// 2. Kerf compensation, dogbone/T-bone reliefs, circle false-positive skip & Blood-native DXF AC1009
{
  const outer = CrossSection.rect(100, 60, false);
  const hole = CrossSection.rect(30, 20, false).translate(35, 20);
  const plate = outer.subtract(hole);

  const kerf = 2.0; // +1 mm outer expansion, -1 mm hole shrinkage
  const comp = plate.kerfCompensate(kerf);
  assert.equal(comp.offsets.length, 2, 'Expected outer + hole rings after kerf compensation');
  const expectedArea = (102 * 62) - (28 * 18);
  assert.ok(relErr(csNetArea(comp), expectedArea) < 1e-4, `Expected area ${expectedArea}, got ${csNetArea(comp)}`);

  const lPart = CrossSection.from([[0, 0], [80, 0], [80, 30], [30, 30], [30, 80], [0, 80]]);
  const lOrigV = csVertCount(lPart);
  const lDb = lPart.addDogbones(3.0, 'dogbone');
  const lTx = lPart.addDogbones(3.0, 'tbone_x');
  const lTy = lPart.addDogbones(3.0, 'tbone_y');
  assert.ok(csVertCount(lDb) > lOrigV, 'Dogbone relief must add corner relief vertices on L-notch');
  assert.ok(csVertCount(lTx) > lOrigV, 'T-bone X relief must add relief vertices on L-notch');
  assert.ok(csVertCount(lTy) > lOrigV, 'T-bone Y relief must add relief vertices on L-notch');
  // Relief cuts slightly into solid material at the concave corner
  assert.ok(csNetArea(lDb) < csNetArea(lPart), 'Dogbone relief should remove material around internal notch');

  // Smooth 32-seg circle must NOT receive false dogbone vertices
  const circ = CrossSection.circle(25, 32);
  const circDb = circ.addDogbones(3.0, 'dogbone');
  assert.equal(csVertCount(circDb), csVertCount(circ), 'Smooth circle should skip false dogbones');

  // Blood-native R12 AC1009 DXF emission
  const dxf = plate.toDXF({ kerf: 0.4, toolRadius: 3.175, dogbone: 'dogbone' });
  assert.ok(dxf.includes('AC1009'), 'DXF must contain AC1009 version header');
  assert.ok(dxf.includes('$INSUNITS\n70\n4'), 'DXF must specify mm ($INSUNITS = 4)');
  assert.ok(dxf.includes('POLYLINE'), 'DXF must contain R12 POLYLINE entities');
  assert.ok(dxf.includes('VERTEX') && dxf.includes('SEQEND'), 'DXF must contain R12 VERTEX/SEQEND records');
  assert.ok(dxf.includes('\n70\n1\n'), 'DXF polylines must be closed (flag 70 = 1)');
  assert.ok(dxf.includes('\n8\nCUT\n') || dxf.includes('\n8\nHOLES\n'), 'DXF must use CUT/HOLES layers');
  assert.ok(dxf.includes('0\nEOF\n'), 'DXF must end with EOF');

  console.log(`  PASS  2. Kerf (+1/-1 mm, err=${(relErr(csNetArea(comp), expectedArea) * 100).toFixed(4)}%), dogbone/T-bone reliefs, circle skip (${csVertCount(circ)}v), AC1009 DXF`);
}

// 3. Solid.footprint2D + nestPolygons beating MaxRects AABB + hole nesting + polygon packForPrintBed
{
  const box = Solid.box(40, 20, 30, false);
  const boxFp = box.footprint2D(48);
  assert.ok(!boxFp.isEmpty());
  assert.ok(relErr(csNetArea(boxFp), 40 * 30) < 0.05, `Box footprint area ${csNetArea(boxFp)} vs 1200`);

  // Interlocking 2D L-brackets: 2x 80x80 L-brackets (leg width 24) fit on 120x120 in polygon mode, need 2 sheets in rect mode
  const lPts = [[0, 0], [80, 0], [80, 24], [24, 24], [24, 80], [0, 80]];
  const lCs = CrossSection.from(lPts);
  const pn = forge.nestPolygons([{ label: 'L', crossSection: lCs, qty: 2 }], 120, 120, { kerf: 2, margin: 4, rotationSteps: 4 });
  const rn = forge.nestSheets([{ label: 'L', width: 80, height: 80, qty: 2 }], 120, 120, { kerf: 2, margin: 4 });
  assert.equal(pn.packingMode, 'polygon');
  assert.equal(pn.sheetsUsed, 1, `Expected interlocking L-brackets on 1 sheet, got ${pn.sheetsUsed}`);
  assert.equal(rn.sheetsUsed, 2, `Expected MaxRects AABB to need 2 sheets, got ${rn.sheetsUsed}`);
  assert.ok(pn.efficiencyGainPct > 0, `Expected positive efficiency gain vs AABB, got ${pn.efficiencyGainPct}`);

  // Hole nesting: small washer fits inside large ring hole on 120x120 sheet
  const bigRing = CrossSection.circle(50, 32).subtract(CrossSection.circle(32, 32));
  const smallWasher = CrossSection.circle(16, 24);
  const hn = forge.nestPolygons(
    [{ label: 'Ring', crossSection: bigRing }, { label: 'Washer', crossSection: smallWasher }],
    120, 120, { kerf: 2, margin: 4, rotationSteps: 1, allowHoles: true },
  );
  assert.equal(hn.sheetsUsed, 1, 'Small washer should nest inside ring hole on 1 sheet');
  const ringP = hn.placements.find((p) => p.label === 'Ring');
  const washP = hn.placements.find((p) => p.label === 'Washer');
  const rCx = ringP.x + ringP.width * 0.5, rCy = ringP.y + ringP.height * 0.5;
  const wCx = washP.x + washP.width * 0.5, wCy = washP.y + washP.height * 0.5;
  assert.ok(Math.hypot(wCx - rCx, wCy - rCy) < 16, 'Washer should be placed inside the ring hole');

  // 3D polygon-aware packForPrintBed fits 2 interlocking L-brackets on 1 plate vs 2 in rect mode
  const lSolidA = lCs.extrude(12).withMeta({ name: 'L_A' }).restOnFloor(0);
  const lSolidB = lCs.extrude(12).withMeta({ name: 'L_B' }).restOnFloor(0);
  const lFp = lSolidA.footprint2D(64);
  assert.ok(csNetArea(lFp) < 0.72 * 80 * 80, `Expected concave L footprint (<72% bbox), got ${csNetArea(lFp)}`);
  const bedPoly = forge.packForPrintBed([lSolidA, lSolidB], { bedW: 120, bedD: 120, spacing: 2, margin: 4, autoOrient: false, rotationSteps: 4 });
  const bedRect = forge.packForPrintBed([lSolidA, lSolidB], { bedW: 120, bedD: 120, spacing: 2, margin: 4, autoOrient: false, packingMode: 'rect' });
  assert.equal(bedPoly.packingMode, 'polygon');
  assert.equal(bedPoly.platesUsed, 1, `Polygon packForPrintBed should fit 2 L-brackets on 1 plate, got ${bedPoly.platesUsed}`);
  assert.equal(bedRect.platesUsed, 2, `Rect packForPrintBed should need 2 plates, got ${bedRect.platesUsed}`);
  assert.equal(bedPoly.parts[0].intersects(bedPoly.parts[1], 0.1).collides, false, 'Packed 3D L-brackets must not collide');
  assert.ok(bedPoly.toNestSVG().includes('<svg') && bedPoly.toDXF().includes('AC1009'));

  console.log(`  PASS  3. footprint2D + nestPolygons (L=1 vs AABB=2 sheets, gain=${pn.efficiencyGainPct.toFixed(1)}%), hole nest, 3D bed (1 vs 2 plates, 0 collisions)`);
}

// 4. Euler buckling analytical parity (K=2.0, 0.5, 0.7, 1.0, explicit override, tension immunity)
{
  const mat = { name: 'Steel', e: 200000, g: 77000, rho: 7.85e-6, fy: 350 };
  const sec = Catalog.sections.customRect(40, 80, 3); // Imin = min(Iy, Iz)
  const Imin = Math.min(sec.iy, sec.iz);
  const L = 2000;
  const P = 10000;

  const cases = [
    { name: 'cantilever', supI: [true, true, true, true, true, true], supJ: [false, false, false, false, false, false], K: 2.0 },
    { name: 'fixed_fixed', supI: [true, true, true, true, true, true], supJ: [true, false, true, true, true, true], K: 0.5 },
    { name: 'fixed_pinned', supI: [true, true, true, true, true, true], supJ: [true, false, true, false, false, false], K: 0.7 },
    { name: 'pinned_pinned', supI: [true, true, true, false, true, false], supJ: [true, false, true, false, false, false], K: 1.0 },
  ];
  for (const c of cases) {
    const fm = new FrameModel();
    fm.addNode('A', 0, 0, 0).addNode('B', 0, L, 0);
    fm.defSupport('A', ...c.supI);
    fm.defSupport('B', ...c.supJ);
    fm.addMaterial('S', mat).addSection('R', sec);
    fm.addMember('COL', 'A', 'B', 'S', 'R');
    fm.addNodalLoad('B', 'FY', -P, 'D');
    const res = fm.solve({ D: 1.0 });
    assert.equal(res.ok, true);
    const bm = res.buckling.members[0];
    const expPcr = (Math.PI * Math.PI * mat.e * Imin) / ((c.K * L) ** 2);
    assert.equal(bm.kEff, c.K, `${c.name}: expected K=${c.K}, got ${bm.kEff}`);
    assert.ok(relErr(bm.pCrN, expPcr) < 1e-6, `${c.name}: Pcr ${bm.pCrN} vs ${expPcr}`);
    assert.ok(relErr(bm.bucklingSF, Math.min(999, expPcr / P)) < 1e-5, `${c.name}: SF ${bm.bucklingSF}`);
  }

  // Explicit override + tension immunity
  const fmT = new FrameModel();
  fmT.addNode('A', 0, 0, 0).addNode('B', 0, L, 0);
  fmT.defSupport('A', true, true, true, true, true, true);
  fmT.addMaterial('S', mat).addSection('R', sec);
  fmT.addMember('TIE', 'A', 'B', 'S', 'R').setMemberK('TIE', 0.85);
  fmT.addNodalLoad('B', 'FY', P, 'T'); // tension!
  const resT = fmT.solve({ T: 1.0 });
  assert.equal(resT.buckling.members[0].kEff, 0.85);
  assert.equal(resT.buckling.members[0].bucklingSF, 999);
  assert.equal(resT.summary.minBucklingSF, 999);

  console.log('  PASS  4. Euler buckling parity (K=2.0/0.5/0.7/1.0, err < 1e-6, override K=0.85, tension SF=999)');
}

// 5. Weld throat & bolt shear/tension/combined/bearing checks
{
  const fm = new FrameModel();
  const leg = 6.0;
  const fExx = Catalog.welds.er70s6.fExx; // 482.6 MPa
  const throat = 0.7071067811865476 * leg;
  const capW = 0.60 * fExx;
  const b = 50, h = 100;
  const areaAll = 2 * (b + h) * throat;
  const P = 12000;
  const wRes = fm.checkJoints(null, [
    { label: 'w_all', type: 'weld', forces: [P, 0, 0, 0, 0, 0], legMm: leg, weldGrade: 'er70s6', pattern: 'all_around', b, h },
    { label: 'w_par', type: 'weld', forces: [P, 0, 0, 0, 0, 0], legMm: leg, weldGrade: 'er70s6', pattern: 'two_parallel', b, h, length: h },
    { label: 'w_sgl', type: 'weld', forces: [P, 0, 0, 0, 0, 0], legMm: leg, weldGrade: 'er70s6', pattern: 'single', b, h, length: h },
  ]);
  assert.equal(wRes.ok, true);
  assert.ok(relErr(wRes.joints[0].demandMpa, P / areaAll) < 1e-6);
  assert.ok(relErr(wRes.joints[0].capacityMpa, capW) < 1e-6);
  assert.ok(relErr(wRes.joints[1].demandMpa, P / (2 * h * throat)) < 1e-6);
  assert.ok(relErr(wRes.joints[2].demandMpa, P / (h * throat)) < 1e-6);

  // Bolts: compression (P > 0) must NOT tension bolts; thin plate triggers bearing mode
  const bRes = fm.checkJoints(null, [
    { label: 'b_comp', type: 'bolt', forces: [50000, 10000, 0, 0, 0, 0], diaMm: 16, count: 2, shearPlanes: 1, grade: 'a325' },
    { label: 'b_tens', type: 'bolt', forces: [-50000, 10000, 0, 0, 0, 0], diaMm: 16, count: 2, shearPlanes: 1, grade: 'a325' },
    { label: 'b_bear', type: 'bolt', forces: [0, 30000, 0, 0, 0, 0], diaMm: 12, count: 1, shearPlanes: 1, grade: 'a325', plateThickMm: 2.0, plateFu: 400 },
  ]);
  assert.equal(bRes.joints[0].mode, 'bolt_shear', 'Compression must not create bolt tension');
  assert.equal(bRes.joints[1].mode, 'bolt_combined', 'Tension + shear must use combined interaction');
  assert.ok(bRes.joints[1].utilization > bRes.joints[0].utilization);
  assert.equal(bRes.joints[2].mode, 'bolt_bearing', 'Thin plate should be governed by bolt bearing');

  console.log('  PASS  5. Weld throat (all/2-par/single) & bolt (comp immunity, combined, bearing) parity < 1e-6');
}

// 6. Multi-combo solveEnvelopes parity + FrameModel.sweep parity + forge.optimize >= 5x speedup
{
  const fm = new FrameModel();
  fm.addNode('A', 0, 0, 0).addNode('B', 0, 2000, 0).addNode('C', 3000, 2000, 0).addNode('D', 3000, 0, 0);
  fm.defSupport('A', true, true, true, true, true, true);
  fm.defSupport('D', true, true, true, false, false, false);
  fm.addMaterial('S', 'steel_a500b');
  fm.addSection('C1', 'shs_2x2x0120').addSection('B1', 'rhs_2x3x0120');
  fm.addMember('CL', 'A', 'B', 'S', 'C1');
  fm.addMember('BM', 'B', 'C', 'S', 'B1');
  fm.addMember('CR', 'C', 'D', 'S', 'C1');
  fm.addMemberDistLoad('BM', 'FY', -1.0, -1.0, 0, null, 'D');
  fm.addMemberDistLoad('BM', 'FY', -3.0, -3.0, 0, null, 'L');
  fm.addNodalLoad('B', 'FX', 18000, 'W');

  const combos = [
    { name: '1.4D', factors: { D: 1.4, L: 0, W: 0 } },
    { name: '1.2D+1.6L', factors: { D: 1.2, L: 1.6, W: 0 } },
    { name: '1.2D+1.0L+1.0W', factors: { D: 1.2, L: 1.0, W: 1.0 } },
    { name: '0.9D+1.0W', factors: { D: 0.9, L: 0, W: 1.0 } },
  ];
  const env = fm.solveEnvelopes(combos, 11);
  assert.equal(env.ok, true);
  for (let i = 0; i < combos.length; i++) {
    const ind = fm.solve(combos[i].factors, 11);
    assert.ok(relErr(env.combos[i].maxDisp, ind.summary.maxDisp) < 1e-8);
    assert.ok(relErr(env.combos[i].maxVmStress, ind.summary.maxVmStress) < 1e-8);
    assert.ok(relErr(env.combos[i].minSafetyFactor, ind.summary.minSafetyFactor) < 1e-8);
    assert.ok(relErr(env.combos[i].minBucklingSF, ind.summary.minBucklingSF) < 1e-8);
  }

  // forge.optimize WASM sweep >= 5x speedup vs useWasmSweep: false (warm V8 JIT)
  const trSpec = { kind: 'trailer', payload: '2500 lb', deckLength: '8 ft', deckWidth: '5 ft' };
  const goal = { constraints: { minSafetyFactor: 2.5, tongueWeightRange: [11, 13] }, objective: 'mass', direction: 'min' };
  await forge.optimize(trSpec, { ...goal, maxEvaluations: 10, useWasmSweep: true });
  await forge.optimize(trSpec, { ...goal, maxEvaluations: 10, useWasmSweep: false });
  const optSw = await forge.optimize(trSpec, { ...goal, maxEvaluations: 120, useWasmSweep: true });
  const optJs = await forge.optimize(trSpec, { ...goal, maxEvaluations: 120, useWasmSweep: false });
  assert.equal(optSw.ok, true, `WASM sweep optimize failed: ${optSw.explanation}`);
  assert.equal(optJs.ok, true, `JS optimize failed: ${optJs.explanation}`);
  assert.equal(optSw.sweepStats.usedWasmSweep, true);
  assert.equal(optJs.sweepStats.usedWasmSweep, false);
  const speedup = optJs.elapsedMs / Math.max(optSw.elapsedMs, 0.1);
  assert.ok(relErr(optSw.score, optJs.score) < 0.05, `Winner mass parity mismatch: sweep=${optSw.score} vs js=${optJs.score}`);
  assert.ok(speedup >= 5.0, `Expected >= 5x WASM sweep speedup, got ${speedup.toFixed(2)}x (sweep=${optSw.elapsedMs}ms vs js=${optJs.elapsedMs}ms)`);

  console.log(`  PASS  6. solveEnvelopes (4 combos, err < 1e-8) + trailer optimize WASM sweep ${speedup.toFixed(1)}x faster (${optSw.elapsedMs} vs ${optJs.elapsedMs} ms, mass=${optSw.score} kg)`);
}

console.log('\nALL 6 ITEM #4 (BLOOD-NATIVE FAB & STRUCT EXTENSIONS) CHECKS PASSED!');

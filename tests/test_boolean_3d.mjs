// Comprehensive verification of Item #2: zero-import 3D Solid Boolean CSG in blood_poly.wasm (v0.7.0).
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createForge } from '../sdk/index.mjs';

const forge = await createForge();
const { Solid, CrossSection } = forge;

assert.ok(forge.versions.poly >= 101, `Expected blood_poly version >= 101, got ${forge.versions.poly}`);
console.log('Testing zero-import blood_poly.wasm 3D Solid Boolean CSG (v0.7.0)...');

function assertManifold(solid, label, { components = null, genus = null, euler = null, expectedVol = null, volTolPct = 0.2 } = {}) {
  const r = solid.validate();
  assert.equal(r.isManifold, true, `${label}: expected manifold, got open=${r.openEdges} nonm=${r.nonManifoldEdges} vol=${r.volumeMm3}`);
  assert.equal(r.openEdges, 0, `${label}: openEdges=${r.openEdges}`);
  assert.equal(r.nonManifoldEdges, 0, `${label}: nonManifoldEdges=${r.nonManifoldEdges}`);
  assert.ok(r.volumeMm3 > 0, `${label}: non-positive volume ${r.volumeMm3}`);
  if (components !== null) assert.equal(r.components, components, `${label}: components=${r.components} != ${components}`);
  if (genus !== null) assert.equal(r.genus, genus, `${label}: genus=${r.genus} != ${genus}`);
  if (euler !== null) assert.equal(r.euler, euler, `${label}: euler=${r.euler} != ${euler}`);
  if (expectedVol !== null) {
    const errPct = Math.abs(r.volumeMm3 - expectedVol) / Math.max(1e-6, expectedVol) * 100;
    assert.ok(errPct <= volTolPct, `${label}: volume ${r.volumeMm3.toFixed(3)} vs expected ${expectedVol.toFixed(3)} (err ${errPct.toFixed(3)}% > ${volTolPct}%)`);
  }
  return r;
}

// 1. Box-Box matrix: overlapping, flush, coplanar step, identical, concentric cavity, disjoint
{
  const a = Solid.box(10, 10, 10, false);
  const b = Solid.box(10, 10, 10, false).translate(5, 5, 0);
  assertManifold(a.union(b), 'box_overlap_union', { components: 1, genus: 0, euler: 2, expectedVol: 1750, volTolPct: 0.05 });
  assertManifold(a.subtract(b), 'box_overlap_sub', { components: 1, genus: 0, euler: 2, expectedVol: 750, volTolPct: 0.05 });
  assertManifold(a.intersect(b), 'box_overlap_int', { components: 1, genus: 0, euler: 2, expectedVol: 250, volTolPct: 0.05 });

  // String aliases
  assertManifold(a.boolean('difference', b), 'box_alias_diff', { expectedVol: 750, volTolPct: 0.05 });
  assertManifold(a.boolean('intersection', b), 'box_alias_int', { expectedVol: 250, volTolPct: 0.05 });

  // Flush touching
  const flushB = Solid.box(10, 10, 10, false).translate(10, 0, 0);
  assertManifold(a.union(flushB), 'box_flush_union', { components: 1, genus: 0, euler: 2, expectedVol: 2000, volTolPct: 0.05 });
  assertManifold(a.subtract(flushB), 'box_flush_sub', { components: 1, expectedVol: 1000, volTolPct: 0.05 });
  assert.equal(a.intersect(flushB).isEmpty(), true, 'flush box intersection must be empty');

  // Coplanar same-normal step
  const base = Solid.box(20, 10, 10, false);
  const step = Solid.box(10, 10, 10, false).translate(0, 10, 0);
  assertManifold(base.union(step), 'coplanar_step_union', { components: 1, expectedVol: 3000, volTolPct: 0.05 });

  // Identical boxes
  assertManifold(a.union(a), 'box_identical_union', { components: 1, expectedVol: 1000, volTolPct: 0.05 });
  assert.equal(a.subtract(a).isEmpty(), true, 'A - A must be empty');
  assertManifold(a.intersect(a), 'box_identical_int', { components: 1, expectedVol: 1000, volTolPct: 0.05 });

  // Concentric cavity
  const outer = Solid.box(24, 24, 24, true);
  const inner = Solid.box(10, 10, 10, true);
  assertManifold(outer.union(inner), 'cavity_union', { components: 1, expectedVol: 24 ** 3, volTolPct: 0.05 });
  assertManifold(outer.subtract(inner), 'cavity_sub', { components: 2, expectedVol: 24 ** 3 - 10 ** 3, volTolPct: 0.05 });
  assertManifold(outer.intersect(inner), 'cavity_int', { components: 1, expectedVol: 10 ** 3, volTolPct: 0.05 });

  // Disjoint
  const far = Solid.box(10, 10, 10, false).translate(40, 0, 0);
  assertManifold(a.union(far), 'disjoint_union', { components: 2, expectedVol: 2000, volTolPct: 0.05 });
  assertManifold(a.subtract(far), 'disjoint_sub', { components: 1, expectedVol: 1000, volTolPct: 0.05 });
  assert.equal(a.intersect(far).isEmpty(), true, 'disjoint intersection must be empty');
  console.log('  PASS  1. Box-Box matrix (overlap, flush, coplanar, identical, cavity, disjoint)');
}

// 2. Curved primitives: cylinder-through-box (genus 1), cross-pipe, sphere-box, chained booleans
{
  const plate = Solid.box(30, 30, 10, true);
  const peg = Solid.cylinder(24, 6, 6, 32, true).rotateX(90);
  const vPlate = plate.validate().volumeMm3;
  const vPegIn = Solid.cylinder(10, 6, 6, 32, true).validate().volumeMm3;
  assertManifold(plate.subtract(peg), 'cyl_through_box', { components: 1, genus: 1, euler: 0, expectedVol: vPlate - vPegIn, volTolPct: 0.1 });

  // Perpendicular cross-pipe union & subtract
  const cylA = Solid.cylinder(40, 7, 7, 24, true);
  const cylB = Solid.cylinder(40, 7, 7, 24, true).rotateZ(90);
  const crossU = assertManifold(cylA.union(cylB), 'cross_pipe_union', { components: 1, genus: 0, euler: 2 });
  const crossI = assertManifold(cylA.intersect(cylB), 'cross_pipe_int', { components: 1 });
  const vA = cylA.validate().volumeMm3;
  const vB = cylB.validate().volumeMm3;
  assert.ok(Math.abs(crossU.volumeMm3 - (vA + vB - crossI.volumeMm3)) < 1.0, 'Inclusion-exclusion identity on cross-pipe');

  // Sphere minus Box & Box minus Sphere
  const sph = Solid.sphere(12, 24, 14);
  const cutBox = Solid.box(30, 30, 30, true).translate(15, 0, 0);
  const vSph = sph.validate().volumeMm3;
  assertManifold(sph.subtract(cutBox), 'sphere_minus_halfbox', { components: 1, expectedVol: vSph * 0.5, volTolPct: 0.5 });
  const cBox = Solid.box(20, 20, 20, true);
  const cInt = assertManifold(cBox.intersect(sph), 'box_int_sphere', { components: 1 });
  assertManifold(cBox.subtract(sph), 'box_minus_sphere', { components: 1, expectedVol: 8000 - cInt.volumeMm3, volTolPct: 0.2 });

  // Chained booleans: base - hole1 - hole2 + flush boss
  const base = Solid.box(50, 8, 30, true).restOnFloor(0);
  const h1 = Solid.cylinder(16, 4, 4, 24, true).translate(-14, 4, 0);
  const h2 = Solid.cylinder(16, 4, 4, 24, true).translate(14, 4, 0);
  const boss = CrossSection.circle(7, 24).subtract(CrossSection.circle(3, 18)).extrude(14).translate(0, 8, 0);
  const chained = Solid.subtractAll(base, [h1, h2]).union(boss);
  const rChain = assertManifold(chained, 'chained_plate', { components: 1, genus: 2 });
  const expChain = base.validate().volumeMm3
    - Solid.cylinder(8, 4, 4, 24, true).validate().volumeMm3 * 2
    + boss.validate().volumeMm3;
  assert.ok(Math.abs(rChain.volumeMm3 - expChain) / expChain < 0.002, `chained vol ${rChain.volumeMm3} vs ${expChain}`);
  console.log('  PASS  2. Curved primitives (cyl-through-box, cross-pipe, sphere-box, chained genus=2)');
}

// 3. Rounded enclosure with 4-face cutouts + single-manifold boolean-unioned printParts + square regression
{
  const spec = {
    kind: 'enclosure',
    title: 'Rounded CSG Case',
    length: 100,
    width: 70,
    height: 34,
    cornerR: 8,
    bossScrew: 'M3',
    mountingEars: true,
    cutouts: [
      { face: 'front', type: 'roundedRect', x: -16, y: 10, w: 12, h: 6, r: 1.5 },
      { face: 'back', type: 'circle', x: 10, y: 12, r: 4.5 },
      { face: 'left', type: 'slot', x: 0, y: 14, len: 20, width: 3.5 },
      { face: 'right', type: 'rect', x: 0, y: 10, w: 10, h: 8 },
      { face: 'top', type: 'circle', x: 0, y: 0, r: 12 },
    ],
  };
  const t0 = performance.now();
  const rep = forge.design(spec);
  const elapsedMs = performance.now() - t0;
  assert.equal(rep.ok, true, `Rounded enclosure failed: ${rep.warnings.join('; ')}`);
  assert.equal(rep.interferences.length, 0, `Unexpected interferences: ${JSON.stringify(rep.interferences)}`);
  assert.equal(rep.metrics.cornerRApplied, 8);
  assert.equal(rep.metrics.printPartsBooleanUnioned, true);
  assert.equal(rep.printParts.length, 2);

  const bodySumVol = rep.parts
    .filter((p) => ['enclosure_floor', 'enclosure_walls', 'mount_ear_l', 'mount_ear_r'].includes(p.solid.name) || p.solid.name.startsWith('boss_'))
    .reduce((acc, p) => acc + p.solid.validate().volumeMm3, 0);
  const rBody = assertManifold(rep.printParts[0], 'enclosure_body_rounded', { components: 1, expectedVol: bodySumVol, volTolPct: 0.5 });

  const lidSumVol = rep.parts
    .filter((p) => p.solid.name === 'enclosure_lid' || p.solid.name === 'lid_seal_lip')
    .reduce((acc, p) => acc + p.solid.validate().volumeMm3, 0);
  assertManifold(rep.printParts[1], 'enclosure_lid_rounded', { components: 1, expectedVol: lidSumVol, volTolPct: 0.5 });

  // Performance budget check
  assert.ok(elapsedMs < 250, `Rounded enclosure CSG build took ${elapsedMs.toFixed(1)} ms (budget < 250 ms)`);

  // Square cornerR: 0 fast path regression
  const sqRep = forge.design({ ...spec, title: 'Square Fast Case', cornerR: 0 });
  assert.equal(sqRep.ok, true);
  assert.equal(sqRep.metrics.cornerRApplied, 0);
  assert.ok(sqRep.parts.some((p) => p.solid.name === 'front_wall'), 'cornerR=0 should keep 4-wall path');
  assertManifold(sqRep.printParts[0], 'enclosure_body_square', { components: 1 });
  console.log(`  PASS  3. Rounded enclosure w/ 4-face cutouts (genus=${rBody.genus}, ${elapsedMs.toFixed(1)} ms) + single-manifold printParts + cornerR=0`);
}

// 4. Declarative assembly builder boolean ops (toolOnly + subtract + shape:'boolean')
{
  const asmRep = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    title: 'Boolean Mounting Block',
    strictInterference: true,
    parts: [
      { name: 'hole_l', shape: 'cylinder', h: 30, r: 4, segs: 20, centered: true, translate: [-18, 6, 0], toolOnly: true },
      { name: 'hole_r', shape: 'cylinder', h: 30, r: 4, segs: 20, centered: true, translate: [18, 6, 0], toolOnly: true },
      { name: 'pocket', shape: 'box', sx: 20, sy: 6, sz: 20, centered: true, translate: [0, 12, 0], toolOnly: true },
      { name: 'gusset', shape: 'box', sx: 14, sy: 10, sz: 14, centered: true, translate: [0, 5, 0], toolOnly: true },
      { name: 'block_raw', shape: 'box', sx: 60, sy: 12, sz: 30, restOnFloor: 0, subtract: ['hole_l', 'hole_r', 'pocket'], toolOnly: true },
      { name: 'bracket', shape: 'boolean', op: 'union', base: 'block_raw', tools: ['gusset'], material: 'petg' },
    ],
  });
  assert.equal(asmRep.ok, true, `Boolean assembly failed: ${asmRep.warnings.join('; ')}`);
  assert.equal(asmRep.parts.length, 1);
  assertManifold(asmRep.parts[0].solid, 'declarative_boolean_bracket', { components: 1, genus: 2, euler: -2 });
  console.log('  PASS  4. Declarative assembly builder (toolOnly + subtract + shape:"boolean")');
}

// 5. Fountain with moldMode: 'boolean'
{
  const ftRep = forge.design({
    kind: 'fountain',
    title: 'Boolean Mold Fountain',
    basinRadius: 190,
    basinHeight: 160,
    wallThick: 26,
    draftDeg: 6,
    includeMold: true,
    moldMode: 'boolean',
    moldGap: 60,
  });
  assert.equal(ftRep.ok, true, `Boolean fountain failed: ${ftRep.warnings.join('; ')}`);
  assert.equal(ftRep.metrics.moldMode, 'boolean');
  const mL = ftRep.parts.find((p) => p.solid.name === 'mold_half_left')?.solid;
  const mR = ftRep.parts.find((p) => p.solid.name === 'mold_half_right')?.solid;
  assert.ok(mL && mR, 'Both boolean mold halves must exist');
  const rL = assertManifold(mL, 'mold_half_left', { components: 1 });
  const rR = assertManifold(mR, 'mold_half_right', { components: 1 });
  assert.ok(Math.abs(rL.volumeMm3 - rR.volumeMm3) / rL.volumeMm3 < 0.01, 'Left and right boolean mold halves should match in volume');
  console.log(`  PASS  5. Fountain moldMode:"boolean" (half vol=${(rL.volumeMm3 / 1e6).toFixed(2)} L, components=1 each)`);
}

console.log('\nALL 3D BOOLEAN CSG (blood_poly.wasm v101 / v0.7.0) CHECKS PASSED!');

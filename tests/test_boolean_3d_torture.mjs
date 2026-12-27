// 5-part torture test suite for Item #2: zero-import 3D Solid Boolean CSG in blood_poly.wasm (v101 / v0.7.0).
//   1. Shallow-angle (0.2°, 1.0°) & mismatched cylinder segments (32 vs 33)
//   2. Micro-offset continuum across weld_eps / plane_eps (zero dead-zone proof)
//   3. Topology-changing splits, multi-component operands, overlapping tori, mirrored solids & pinch contacts
//   4. High-density 64-seg curved-on-curved (<250 ms) & scale extremes (0.5 mm, 5000 mm, 100000 mm offset)
//   5. Builder-level CSG edge cases (rounded enclosures + fountain moldMode:"boolean" w/ 0 chordal interference)
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createForge } from '../sdk/index.mjs';

const forge = await createForge();
const { Solid, CrossSection } = forge;

assert.ok(forge.versions.poly >= 101, `Expected blood_poly version >= 101, got ${forge.versions.poly}`);
console.log('Running Item #2 (blood_poly.wasm v101) 5-part 3D Boolean CSG torture suite...');

function assertManifold(solid, label, { components = null, genus = null, expectedVol = null, volTolPct = 0.5 } = {}) {
  assert.equal(solid.isEmpty(), false, `${label}: unexpectedly empty`);
  const r = solid.validate();
  assert.equal(r.isManifold, true, `${label}: expected manifold, got open=${r.openEdges} nonm=${r.nonManifoldEdges} tris=${r.triCount} vol=${r.volumeMm3}`);
  assert.equal(r.openEdges, 0, `${label}: openEdges=${r.openEdges}`);
  assert.equal(r.nonManifoldEdges, 0, `${label}: nonManifoldEdges=${r.nonManifoldEdges}`);
  assert.ok(r.volumeMm3 > 0, `${label}: non-positive volume ${r.volumeMm3}`);
  if (components !== null) assert.equal(r.components, components, `${label}: components=${r.components} != ${components}`);
  if (genus !== null) assert.equal(r.genus, genus, `${label}: genus=${r.genus} != ${genus}`);
  if (expectedVol !== null) {
    const errPct = Math.abs(r.volumeMm3 - expectedVol) / Math.max(1e-9, expectedVol) * 100;
    assert.ok(errPct <= volTolPct, `${label}: volume ${r.volumeMm3} vs expected ${expectedVol} (err ${errPct.toFixed(3)}% > ${volTolPct}%)`);
  }
  return r;
}

// ---------------------------------------------------------------------------
// 1. Shallow-angle (0.2°, 1.0°) & mismatched cylinder segments (32 vs 33)
// ---------------------------------------------------------------------------
{
  const c1 = Solid.cylinder(30, 10, 10, 32, true);
  const c2 = Solid.cylinder(30, 10, 10, 32, true).rotateY(1.0);
  assertManifold(c1.union(c2), 'coaxial_rot1_union', { components: 1 });
  assertManifold(c1.subtract(c2), 'coaxial_rot1_sub', { components: 32 });
  assertManifold(c1.intersect(c2), 'coaxial_rot1_int', { components: 1 });

  const c33 = Solid.cylinder(30, 10, 10, 33, true);
  assertManifold(c1.union(c33), 'coaxial_32_33_union', { components: 1 });
  assertManifold(c1.subtract(c33), 'coaxial_32_33_sub', { components: 31 });
  assertManifold(c1.intersect(c33), 'coaxial_32_33_int', { components: 1 });

  const box = Solid.box(40, 30, 40, true);
  const cone1 = Solid.cylinder(30, 12, 12 - 30 * Math.tan(Math.PI / 180), 32, true).translate(8, 0, 0);
  assertManifold(box.subtract(cone1), 'box_sub_1deg_cone', { components: 1, genus: 1 });

  const boxTilt1 = Solid.box(20, 30, 20, true).rotateZ(1.0).translate(10, 0, 0);
  const boxTilt02 = Solid.box(20, 30, 20, true).rotateZ(0.2).translate(10, 0, 0);
  assertManifold(box.union(boxTilt1), 'box_union_tilt1', { components: 1 });
  assertManifold(box.subtract(boxTilt1), 'box_sub_tilt1', { components: 1 });
  assertManifold(box.union(boxTilt02), 'box_union_tilt02', { components: 1 });
  assertManifold(box.subtract(boxTilt02), 'box_sub_tilt02', { components: 1 });
  console.log('  PASS  1. Shallow angles (0.2°, 1.0°) & mismatched cylinder segments (32 vs 33)');
}

// ---------------------------------------------------------------------------
// 2. Micro-offset continuum across weld_eps / plane_eps (zero dead-zone proof)
// ---------------------------------------------------------------------------
{
  const a = Solid.box(20, 20, 20, true);
  const ds = [-1e-4, -2e-5, -5e-6, -1e-6, -1e-7, -1.5e-8, -5e-9, -5e-10, -1e-11, 0, 1e-11, 5e-10, 5e-9, 1.5e-8, 1e-7, 1e-6, 5e-6, 2e-5, 1e-4];
  for (const d of ds) {
    const b = Solid.box(20, 20, 20, true).translate(20 + d, 0, 0);
    assertManifold(a.union(b), `micro_gap_${d}_union`);
    assertManifold(a.subtract(b), `micro_gap_${d}_sub`);
    const inter = a.intersect(b);
    if (d >= -1e-11) {
      assert.equal(inter.isEmpty(), true, `micro_gap_${d}_int: expected empty at d >= -1e-11`);
    } else {
      assertManifold(inter, `micro_gap_${d}_int`);
    }
  }

  const dys = [1e-11, 2e-10, 2e-9, 5e-9, 1.5e-8, 1e-7, 1e-6, 3e-6, 1e-5, 1e-4];
  for (const dy of dys) {
    const b = Solid.box(10, 20, 10, true).translate(5, dy, 0);
    assertManifold(a.union(b), `micro_step_${dy}_union`);
    assertManifold(a.subtract(b), `micro_step_${dy}_sub`);
  }
  console.log(`  PASS  2. Micro-offset continuum (${ds.length} gap offsets × 3 ops + ${dys.length} step offsets × 2 ops, zero dead-zone)`);
}

// ---------------------------------------------------------------------------
// 3. Topology-changing splits, multi-comp, overlapping tori, mirrored & pinch
// ---------------------------------------------------------------------------
{
  const bar = Solid.box(60, 10, 10, true);
  const slice = Solid.box(10, 20, 20, true);
  assertManifold(bar.subtract(slice), 'bar_split_2_islands', { components: 2, expectedVol: 5000, volTolPct: 0.1 });

  const twoA = Solid.box(10, 10, 10, true).translate(-15, 0, 0).union(Solid.box(10, 10, 10, true).translate(15, 0, 0));
  const twoB = Solid.box(10, 10, 10, true).translate(-12, 0, 0).union(Solid.box(10, 10, 10, true).translate(12, 0, 0));
  assertManifold(twoA.union(twoB), 'two_comp_union', { components: 2, expectedVol: 2600, volTolPct: 0.1 });
  assertManifold(twoA.subtract(twoB), 'two_comp_sub', { components: 2, expectedVol: 600, volTolPct: 0.1 });
  assertManifold(twoA.intersect(twoB), 'two_comp_int', { components: 2, expectedVol: 1400, volTolPct: 0.1 });
  assertManifold(twoA.union(Solid.box(40, 4, 4, true)), 'two_comp_bridged', { components: 1 });

  // Interlocking orthogonal overlapping tori
  const torusA = CrossSection.circle(4, 16).translate(14, 0).revolve(28, 360);
  const torusOrtho = CrossSection.circle(4, 16).translate(14, 0).revolve(28, 360).rotateX(90).translate(2, 0, 0);
  const vTA = torusA.validate().volumeMm3;
  const toU = assertManifold(torusA.union(torusOrtho), 'ortho_torus_union', { components: 1 });
  const toS = assertManifold(torusA.subtract(torusOrtho), 'ortho_torus_sub', { components: 1 });
  const toI = assertManifold(torusA.intersect(torusOrtho), 'ortho_torus_int');
  assert.ok(Math.abs((toU.volumeMm3 - vTA) - (vTA - toI.volumeMm3)) / vTA < 0.005, 'Ortho torus inclusion-exclusion');
  assert.ok(Math.abs((toS.volumeMm3 + toI.volumeMm3) - vTA) / vTA < 0.005, 'Ortho torus partition identity');

  // Coplanar figure-8 overlapping tori
  const torusFig8 = CrossSection.circle(4, 16).translate(14, 0).revolve(28, 360).translate(24, 0, 0);
  assertManifold(torusA.union(torusFig8), 'fig8_torus_union', { components: 1, genus: 2 });
  assertManifold(torusA.subtract(torusFig8), 'fig8_torus_sub', { components: 1, genus: 1 });
  assertManifold(torusA.intersect(torusFig8), 'fig8_torus_int', { components: 1, genus: 0 });

  // Mirrored negative-scale solid
  const L1 = Solid.box(20, 10, 10, true).union(Solid.box(10, 20, 10, true).translate(-5, 5, 0));
  const L2 = L1.scale(-1, 1, 1).translate(8, 0, 0);
  assertManifold(L1.union(L2), 'mirrored_union', { components: 1 });
  assertManifold(L1.subtract(L2), 'mirrored_sub', { components: 1 });

  // Edge-kissing & vertex-kissing pinch contacts
  const b0 = Solid.box(10, 10, 10, true);
  const bEdge = Solid.box(10, 10, 10, true).translate(10, 10, 0);
  const bVert = Solid.box(10, 10, 10, true).translate(10, 10, 10);
  const eu = b0.union(bEdge).validate();
  assert.equal(eu.openEdges, 0, `edge_kissing_union openEdges=${eu.openEdges}`);
  assert.ok(Math.abs(eu.volumeMm3 - 2000) < 0.1, `edge_kissing_union vol=${eu.volumeMm3}`);
  assertManifold(b0.subtract(bEdge), 'edge_kissing_sub', { components: 1, expectedVol: 1000, volTolPct: 0.05 });
  assert.equal(b0.intersect(bEdge).isEmpty(), true, 'edge_kissing_int must be empty');

  const vu = b0.union(bVert).validate();
  assert.equal(vu.openEdges, 0, `vert_kissing_union openEdges=${vu.openEdges}`);
  assert.ok(Math.abs(vu.volumeMm3 - 2000) < 0.1, `vert_kissing_union vol=${vu.volumeMm3}`);
  assertManifold(b0.subtract(bVert), 'vert_kissing_sub', { components: 1, expectedVol: 1000, volTolPct: 0.05 });
  assert.equal(b0.intersect(bVert).isEmpty(), true, 'vert_kissing_int must be empty');
  console.log(`  PASS  3. Topology splits, 2-comp ops, ortho+fig8 tori (union=${toU.volumeMm3.toFixed(0)} mm³), mirrored & pinch contacts`);
}

// ---------------------------------------------------------------------------
// 4. High-density curved-on-curved (<250 ms) & scale extremes
// ---------------------------------------------------------------------------
{
  const hiSph = Solid.sphere(20, 64, 32);
  const hiCyl = Solid.cylinder(50, 10, 10, 64, true).rotateX(90);
  const t0 = performance.now();
  const sSub = assertManifold(hiSph.subtract(hiCyl), 'hi_sph64_sub_cyl64', { components: 1, genus: 1 });
  const msSub = performance.now() - t0;
  assert.ok(msSub < 250, `hi_sph64_sub_cyl64 took ${msSub.toFixed(1)} ms (budget < 250 ms)`);

  const t1 = performance.now();
  assertManifold(hiSph.intersect(hiCyl), 'hi_sph64_int_cyl64', { components: 1, genus: 0 });
  const msInt = performance.now() - t1;
  assert.ok(msInt < 250, `hi_sph64_int_cyl64 took ${msInt.toFixed(1)} ms (budget < 250 ms)`);

  // Tiny 0.5 mm, huge 5000 mm, far-from-origin (100000, -50000, 75000) mm
  const polyArea = (r, segs) => segs * 0.5 * r * r * Math.sin((2 * Math.PI) / segs);
  const tinyVol = 0.5 ** 3 - polyArea(0.15, 20) * 0.5;
  assertManifold(Solid.box(0.5, 0.5, 0.5, true).subtract(Solid.cylinder(1.0, 0.15, 0.15, 20, true).rotateX(90)), 'tiny_0_5mm', { components: 1, genus: 1, expectedVol: tinyVol, volTolPct: 0.5 });

  const hugeVol = 5000 ** 3 - polyArea(1200, 24) * 5000;
  assertManifold(Solid.box(5000, 5000, 5000, true).subtract(Solid.cylinder(7000, 1200, 1200, 24, true).rotateX(90)), 'huge_5000mm', { components: 1, genus: 1, expectedVol: hugeVol, volTolPct: 0.5 });

  const farVol = 20 ** 3 - polyArea(6, 20) * 20;
  assertManifold(
    Solid.box(20, 20, 20, true).translate(100000, -50000, 75000)
      .subtract(Solid.cylinder(40, 6, 6, 20, true).rotateX(90).translate(100000, -50000, 75000)),
    'far_origin_100000mm',
    { components: 1, genus: 1, expectedVol: farVol, volTolPct: 0.5 },
  );
  console.log(`  PASS  4. 64-seg sphere-cyl (sub=${msSub.toFixed(1)} ms, int=${msInt.toFixed(1)} ms, tris=${sSub.triCount}) + scale extremes (0.5, 5000, 100000 mm)`);
}

// ---------------------------------------------------------------------------
// 5. Builder-level CSG edge cases (enclosure & fountain moldMode:"boolean")
// ---------------------------------------------------------------------------
{
  const encCases = [
    ['corner_arc_cutout', { kind: 'enclosure', length: 100, width: 70, height: 34, cornerR: 12, cutouts: [{ face: 'front', type: 'circle', x: 38, y: 14, r: 5 }] }],
    ['floor_flush_cutout', { kind: 'enclosure', length: 100, width: 70, height: 34, cornerR: 8, cutouts: [{ face: 'front', type: 'rect', x: 0, y: 5, w: 16, h: 10 }] }],
    ['thin_wall_1mm', { kind: 'enclosure', length: 80, width: 60, height: 28, wall: 1.0, cornerR: 8, cutouts: [{ face: 'front', type: 'circle', x: 0, y: 12, r: 4 }] }],
    ['thick_wall_8mm', { kind: 'enclosure', length: 100, width: 70, height: 36, wall: 8.0, cornerR: 10, cutouts: [{ face: 'front', type: 'rect', x: 0, y: 14, w: 14, h: 8 }] }],
    ['max_clamped_R25_ears', { kind: 'enclosure', length: 70, width: 50, height: 30, cornerR: 25, mountingEars: true, cutouts: [{ face: 'front', type: 'circle', x: 0, y: 12, r: 4 }] }],
  ];
  for (const [label, spec] of encCases) {
    const r = forge.design(spec);
    assert.equal(r.ok, true, `${label}: failed (${r.warnings.join('; ')})`);
    assert.equal(r.metrics.printPartsWatertight, true, `${label}: printPartsWatertight`);
    for (const pp of r.printParts) {
      assertManifold(pp, `enc_${label}_${pp.name}`, { components: 1 });
    }
  }

  for (const [label, spec, expectOk, checkZeroHit] of [
    ['fnt_bool_draft0', { kind: 'fountain', moldMode: 'boolean', draftDeg: 0, moldGap: 60 }, false, false],
    ['fnt_bool_no_ped', { kind: 'fountain', moldMode: 'boolean', includePedestal: false, draftDeg: 6, moldGap: 60 }, true, false],
    ['fnt_bool_gap0', { kind: 'fountain', moldMode: 'boolean', draftDeg: 6, moldGap: 0 }, true, true],
  ]) {
    const t0 = performance.now();
    const r = forge.design(spec);
    const ms = performance.now() - t0;
    assert.equal(r.ok, expectOk, `${label}: ok=${r.ok} != ${expectOk}`);
    assert.ok(ms < 300, `${label}: took ${ms.toFixed(1)} ms (budget < 300 ms)`);
    const mL = r.parts.find((p) => p.solid.name === 'mold_half_left').solid;
    const mR = r.parts.find((p) => p.solid.name === 'mold_half_right').solid;
    assertManifold(mL, `${label}_L`, { components: 1 });
    assertManifold(mR, `${label}_R`, { components: 1 });
    if (checkZeroHit) {
      const basin = r.parts.find((p) => p.solid.name === 'cast_concrete_basin').solid;
      const hitL = basin.intersects(mL, 0.15);
      const hitR = basin.intersects(mR, 0.15);
      assert.equal(hitL.collides, false, `${label}: basin intersects mold_half_left (${JSON.stringify(hitL)})`);
      assert.equal(hitR.collides, false, `${label}: basin intersects mold_half_right (${JSON.stringify(hitR)})`);
    }
  }

  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `Expected blood_poly WASM heap < 16 MB after full torture suite, got ${polyHeapMb.toFixed(2)} MB`);
  console.log(`  PASS  5. Builder edge cases (5 rounded enclosures + 3 boolean fountains incl. moldGap=0 zero-hit, poly heap=${polyHeapMb.toFixed(2)} MB < 16 MB)`);
}

console.log('\nALL 5 ITEM #2 3D BOOLEAN CSG TORTURE TESTS PASSED!');

// 5-part torture test suite for Item #3: Blood-native 2.5D Mesh Slicer + Quickhull 3D Auto-Orientation
// in zero-import `blood_poly.wasm` v102 (`v0.8.0`).
//   1. Quickhull 3D adversarial stress (coplanar 6x6 grid + 10 noise levels, 64x32 sphere, 96-seg cyl,
//      500-pt Fibonacci sphere, 2000:1 pancake/needle, 800:1 tilted needle, scale extremes, leading/mixed NaN, degenerate clouds)
//   2. autoOrient small-tilt dead-zone (0.1°-2.0°), Rodrigues near-0°/180° singularity & 24-orientation SO(3) sweep
//   3. Morse-theory upright torus saddles (y=10.0, 30.0), micro-offset step continuum & equal/unequal kissing lobes
//   4. 3-level Russian-doll nested hatch, concave 3-tooth comb (8 angles), thin-wall threshold continuum,
//      convex-to-convex 0.30 mm curved hole bridge & 600-seg cylinder + 0.25 mm fin across 5 angles
//   5. BVH support self-shielding, 4000-layer cap conservation, 36-hole Swiss-cheese buffer growth,
//      48-seg boolean sphere-minus-cyl conservation, Y-bucket parity, heap <16 MB & 0-import invariants
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { createForge } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forge = await createForge();
const { Solid, CrossSection } = forge;

assert.ok(forge.versions.poly >= 102, `Expected blood_poly version >= 102, got ${forge.versions.poly}`);
console.log('Running Item #3 (blood_poly.wasm v102) 5-part Slicer + Quickhull 3D torture suite...');

function checkHullValid(solid, label, { expectVol = null, tolPct = 1.0, maxOutOverride = null } = {}) {
  const hull = solid.convexHull();
  const r = hull.validate();
  assert.equal(r.isManifold, true, `${label}: hull not manifold (open=${r.openEdges}, nonm=${r.nonManifoldEdges}, vol=${r.volumeMm3})`);
  assert.equal(r.openEdges, 0, `${label}: openEdges=${r.openEdges}`);
  assert.equal(r.nonManifoldEdges, 0, `${label}: nonManifoldEdges=${r.nonManifoldEdges}`);
  assert.ok(r.volumeMm3 > 0, `${label}: non-positive hull volume ${r.volumeMm3}`);
  if (expectVol !== null) {
    const errPct = Math.abs(r.volumeMm3 - expectVol) / Math.max(1e-12, expectVol) * 100;
    assert.ok(errPct <= tolPct, `${label}: vol ${r.volumeMm3} vs ${expectVol} (err ${errPct.toFixed(3)}% > ${tolPct}%)`);
  }
  const hv = hull.verts;
  const ht = hull.tris;
  const faces = [];
  for (let t = 0; t < ht.length; t += 3) {
    const a = ht[t] * 3, b = ht[t + 1] * 3, c = ht[t + 2] * 3;
    const nx = (hv[b + 1] - hv[a + 1]) * (hv[c + 2] - hv[a + 2]) - (hv[b + 2] - hv[a + 2]) * (hv[c + 1] - hv[a + 1]);
    const ny = (hv[b + 2] - hv[a + 2]) * (hv[c] - hv[a]) - (hv[b] - hv[a]) * (hv[c + 2] - hv[a + 2]);
    const nz = (hv[b] - hv[a]) * (hv[c + 1] - hv[a + 1]) - (hv[b + 1] - hv[a + 1]) * (hv[c] - hv[a]);
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-12) continue;
    faces.push([nx / nl, ny / nl, nz / nl, (nx * hv[a] + ny * hv[a + 1] + nz * hv[a + 2]) / nl]);
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < solid.verts.length; i += 3) {
    const x = solid.verts[i], y = solid.verts[i + 1], z = solid.verts[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const eps = maxOutOverride !== null ? maxOutOverride : Math.max(1e-3, diag * 1e-4);
  let maxOut = -Infinity;
  for (let i = 0; i < solid.verts.length; i += 3) {
    const x = solid.verts[i], y = solid.verts[i + 1], z = solid.verts[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    let worst = -Infinity;
    for (let f = 0; f < faces.length; f++) {
      const fc = faces[f];
      const d = fc[0] * x + fc[1] * y + fc[2] * z - fc[3];
      if (d > worst) worst = d;
    }
    if (worst > maxOut) maxOut = worst;
  }
  assert.ok(maxOut <= eps, `${label}: vertex protrudes by ${maxOut.toExponential(3)} > ${eps.toExponential(3)}`);
  return { hull, report: r, maxOut };
}

function assertRotationMatrix(M, label) {
  let orthoErr = 0;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += M[k * 3 + r] * M[k * 3 + c];
      orthoErr = Math.max(orthoErr, Math.abs(s - (r === c ? 1 : 0)));
    }
  }
  const det = M[0] * (M[4] * M[8] - M[5] * M[7])
    - M[1] * (M[3] * M[8] - M[5] * M[6])
    + M[2] * (M[3] * M[7] - M[4] * M[6]);
  assert.ok(orthoErr < 1e-6, `${label}: ||R^T R - I|| = ${orthoErr}`);
  assert.ok(Math.abs(det - 1) < 1e-6, `${label}: det(R) = ${det}`);
}

function makeTray(w = 60, d = 40, h = 22, wall = 4) {
  const floor = Solid.box(w, wall, d, false).centerXZ();
  const ring = CrossSection.rect(w, d, true).subtract(CrossSection.rect(w - 2 * wall, d - 2 * wall, true));
  const walls = ring.extrude(h - wall).translate(0, wall, 0);
  return floor.union(walls, { name: 'open_tray', material: 'pla' });
}

// ---------------------------------------------------------------------------
// 1. Quickhull 3D adversarial stress
// ---------------------------------------------------------------------------
{
  const basePts = [];
  for (let i = 0; i <= 5; i++) {
    for (let j = 0; j <= 5; j++) {
      for (let k = 0; k <= 5; k++) {
        if (i === 0 || i === 5 || j === 0 || j === 5 || k === 0 || k === 5) {
          basePts.push(i * 10, j * 10, k * 10);
        }
      }
    }
  }
  const noiseAmps = [0, 1e-9, 1e-8, 1e-7, 1e-6, 5e-6, 1e-5, 1e-4, 1e-3, 1e-2];
  for (const amp of noiseAmps) {
    const pts = basePts.slice();
    for (let i = 0; i < pts.length; i += 3) {
      pts[i] += Math.sin(i * 1.7 + 0.3) * amp;
      pts[i + 1] += Math.cos(i * 2.3 + 0.7) * amp;
      pts[i + 2] += Math.sin(i * 3.1 + 1.1) * amp;
    }
    checkHullValid(new Solid(Float64Array.from(pts), Uint32Array.from([0, 1, 2]), { name: `grid_${amp}` }), `grid_${amp}`, { expectVol: 125000, tolPct: 1.0 });
  }

  const sph64 = checkHullValid(Solid.sphere(20, 64, 32), 'sphere_64x32', { maxOutOverride: 1e-9 });
  assert.equal(sph64.report.triCount, 3968);
  checkHullValid(Solid.cylinder(40, 20, 20, 96, true), 'cyl_96');

  const fibPts = [];
  const phi = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < 500; i++) {
    const y = 1 - (i / 499) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = phi * i;
    fibPts.push(Math.cos(th) * r * 25, y * 25, Math.sin(th) * r * 25);
  }
  const fib = checkHullValid(new Solid(Float64Array.from(fibPts), Uint32Array.from([0, 1, 2])), 'fib_sphere_500', { maxOutOverride: 1e-9 });
  assert.equal(fib.report.triCount, 996);

  checkHullValid(Solid.box(1000, 0.5, 1000, true), 'pancake_2000_1', { expectVol: 500000, tolPct: 0.1 });
  checkHullValid(Solid.box(0.5, 1000, 0.5, true), 'needle_2000_1', { expectVol: 250, tolPct: 0.1 });
  checkHullValid(Solid.box(0.5, 400, 0.5, true).rotateX(37).rotateY(23).rotateZ(51), 'tilted_needle_800_1', { expectVol: 100, tolPct: 0.1 });
  checkHullValid(Solid.box(0.05, 0.05, 0.05, true), 'micro_0.05mm', { expectVol: 0.000125, tolPct: 0.1 });
  checkHullValid(Solid.box(100000, 100000, 100000, true), 'macro_100m', { expectVol: 1e15, tolPct: 0.1 });
  checkHullValid(Solid.box(10, 10, 10, true).translate(1e6, -1e6, 1e6), 'far_offset_1e6', { expectVol: 1000, tolPct: 0.1 });

  // Leading-NaN on 10,000 mm cube + mixed NaN/Inf
  const b10k = Solid.box(10000, 10000, 10000, true);
  checkHullValid(new Solid(Float64Array.from([NaN, NaN, NaN, ...b10k.verts]), b10k.tris), 'lead_nan_10k', { expectVol: 1e12, tolPct: 0.01 });
  const b20 = Solid.box(20, 20, 20, true);
  checkHullValid(new Solid(Float64Array.from([...b20.verts, NaN, 0, 0, Infinity, -Infinity, 5]), b20.tris), 'mixed_nan_inf', { expectVol: 8000, tolPct: 0.01 });

  // Degenerate collinear line & oblique 3D plane -> empty
  const linePts = [];
  for (let i = 0; i < 60; i++) linePts.push(i * 2, i * 3 + 1, -i * 5 + 2);
  assert.equal(new Solid(Float64Array.from(linePts), Uint32Array.from([0, 1, 2])).convexHull().isEmpty(), true);
  const plPts = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) plPts.push(i * 3, j * 4, (i * 3 + 2 * j * 4 - 7) / 3);
  assert.equal(new Solid(Float64Array.from(plPts), Uint32Array.from([0, 1, 2])).convexHull().isEmpty(), true);

  console.log(`  PASS  1. Quickhull stress (10 noise levels, sph64=${sph64.report.triCount} tris, fib500=${fib.report.triCount} tris, 2000:1, scales, NaN/Inf & degenerate clouds)`);
}

// ---------------------------------------------------------------------------
// 2. autoOrient small-tilt dead-zone, Rodrigues singularity & 24-orientation SO(3) sweep
// ---------------------------------------------------------------------------
{
  const tray = makeTray();
  const baseVol = tray.validate().volumeMm3;

  // Small-tilt sweep (0.1° - 2.0°)
  const smallTilts = [0.1, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 2.0];
  for (const deg of smallTilts) {
    const o = tray.rotateX(deg).restOnFloor(0).autoOrient();
    assertRotationMatrix(o.matrix, `small_tilt_${deg}`);
    assert.ok(o.overhangAreaMm2 < 1.0, `small_tilt_${deg}: overhang=${o.overhangAreaMm2}`);
    assert.ok(o.bedContactAreaMm2 >= 2390, `small_tilt_${deg}: bed=${o.bedContactAreaMm2}`);
  }

  // Near-0° / near-180° Rodrigues singularity sweep
  const near180 = [0, 0.0001, 0.01, 179.9, 179.99, 179.999, 179.9999, 180];
  for (const deg of near180) {
    const o = tray.rotateX(deg).restOnFloor(0).autoOrient();
    assertRotationMatrix(o.matrix, `near180_${deg}`);
    assert.ok(o.overhangAreaMm2 < 1.0, `near180_${deg}: overhang=${o.overhangAreaMm2}`);
  }

  // 24-orientation golden-spiral SO(3) sweep (including i=21: 7.7°, 95.7°, 7.2°)
  for (let i = 0; i < 24; i++) {
    const rx = (i * 137.508) % 360;
    const ry = (i * 73.13) % 360;
    const rz = (i * 51.77) % 360;
    const o = tray.rotateX(rx).rotateY(ry).rotateZ(rz).restOnFloor(0).autoOrient();
    assertRotationMatrix(o.matrix, `so3_${i}`);
    assert.ok(o.overhangAreaMm2 < 1.0, `so3_${i} (${rx.toFixed(1)},${ry.toFixed(1)},${rz.toFixed(1)}): overhang=${o.overhangAreaMm2}`);
    const v = o.solid.validate();
    assert.equal(v.isManifold, true, `so3_${i}: oriented solid not manifold`);
    const volErrPct = Math.abs(v.volumeMm3 - baseVol) / baseVol * 100;
    assert.ok(volErrPct < 0.01, `so3_${i}: vol drift ${volErrPct.toFixed(4)}%`);
    assert.ok(Math.abs(o.solid.bbox().min[1]) < 1e-6, `so3_${i}: minY=${o.solid.bbox().min[1]}`);
  }

  console.log(`  PASS  2. autoOrient (${smallTilts.length} small tilts, ${near180.length} near-0/180° Rodrigues, 24/24 golden-spiral SO(3) incl. i=21, all <1 mm² overhang)`);
}

// ---------------------------------------------------------------------------
// 3. Morse-theory upright torus saddles, micro-offset step continuum & kissing lobes
// ---------------------------------------------------------------------------
{
  const upTorus = CrossSection.circle(5, 24).translate(15, 0).revolve(36, 360).rotateX(90).restOnFloor(0);
  const torusYs = [0.5, 5.0, 9.9999, 10.0, 10.0001, 20.0, 29.9999, 30.0, 30.0001, 35.0, 39.5];
  for (const y of torusYs) {
    const ld = upTorus.sliceLayer({ layerY: y, infillPct: 20 });
    if (y === 10.0 || y === 30.0) {
      assert.equal(ld.outerRingCount, 2, `upTorus saddle y=${y}: expected outer=2, got ${ld.outerRingCount}`);
      assert.equal(ld.holeRingCount, 0, `upTorus saddle y=${y}: expected hole=0, got ${ld.holeRingCount}`);
      assert.ok(Math.abs(ld.areaMm2 - 237.0) <= 1.0, `upTorus saddle y=${y}: area=${ld.areaMm2} vs ~237`);
    } else if (y > 10.0 && y < 30.0) {
      assert.equal(ld.outerRingCount, 2, `upTorus mid y=${y}: outer=${ld.outerRingCount}`);
      assert.equal(ld.holeRingCount, 0);
    } else {
      assert.equal(ld.outerRingCount, 1, `upTorus cap y=${y}: outer=${ld.outerRingCount}`);
      assert.equal(ld.holeRingCount, 0);
    }
  }

  // Micro-offset step continuum around y=10.0
  const stepped = Solid.box(40, 10, 40, false).centerXZ().union(Solid.box(20, 10, 20, false).centerXZ().translate(0, 10, 0));
  const microDs = [-1e-4, -1e-6, -1e-8, -1e-10, -1e-12, 0, 1e-12, 1e-10, 1e-8, 1e-6, 1e-4];
  for (const d of microDs) {
    const ld = stepped.sliceLayer({ layerY: 10.0 + d });
    const exp = d <= 0 ? 1600 : 400;
    assert.ok(Math.abs(ld.areaMm2 - exp) <= 1.0, `micro_step d=${d}: area=${ld.areaMm2} != ${exp}`);
    assert.equal(ld.outerRingCount, 1, `micro_step d=${d}: outer=${ld.outerRingCount}`);
  }

  // Equal-area bow-tie (20x20 + 20x20 = 800) & unequal-area kissing squares (40x40 + 10x10 = 1700, both orders!)
  const b20a = Solid.box(20, 10, 20, false);
  const b20b = Solid.box(20, 10, 20, false).translate(-20, 0, -20);
  const lEq = Solid.merge([b20a, b20b]).sliceLayer({ layerY: 5.0, infillPct: 20 });
  assert.equal(lEq.outerRingCount, 2);
  assert.equal(lEq.holeRingCount, 0);
  assert.ok(Math.abs(lEq.areaMm2 - 800) < 0.5 && lEq.infillLengthMm > 0);

  const b40 = Solid.box(40, 10, 40, false);
  const b10 = Solid.box(10, 10, 10, false).translate(-10, 0, -10);
  for (const [label, pair] of [['small_first', [b10, b40]], ['large_first', [b40, b10]]]) {
    const ld = Solid.merge(pair).sliceLayer({ layerY: 5.0, infillPct: 20 });
    assert.equal(ld.outerRingCount, 2, `kissing ${label}: outer=${ld.outerRingCount}`);
    assert.equal(ld.holeRingCount, 0, `kissing ${label}: hole=${ld.holeRingCount}`);
    assert.ok(Math.abs(ld.areaMm2 - 1700) < 0.5, `kissing ${label}: area=${ld.areaMm2}`);
    assert.ok(ld.infillLengthMm > 0, `kissing ${label}: infill=${ld.infillLengthMm}`);
  }

  console.log(`  PASS  3. Morse saddles (torus y=10/30 outer=2 hole=0 ~237mm²), ${microDs.length} micro-offsets, equal & unequal kissing lobes (both orders)`);
}

// ---------------------------------------------------------------------------
// 4. 3-level Russian doll, concave comb 8-angle hatch, thin-wall continuum & hole bridge
// ---------------------------------------------------------------------------
{
  const r1 = CrossSection.rect(80, 80, true).subtract(CrossSection.rect(64, 64, true));
  const r2 = CrossSection.rect(48, 48, true).subtract(CrossSection.rect(32, 32, true));
  const r3 = CrossSection.rect(16, 16, true).subtract(CrossSection.rect(6, 6, true));
  const doll = r1.union(r2).union(r3).extrude(10);
  const lDoll = doll.sliceLayer({ layerY: 5.0, infillPct: 30, infillPattern: 'grid', wallLoops: 1, nozzleWidthMm: 0.4 });
  assert.equal(lDoll.outerRingCount, 3);
  assert.equal(lDoll.holeRingCount, 3);
  assert.ok(Math.abs(lDoll.areaMm2 - 3804) < 1.0);
  let leaks = 0, ring1Hits = 0, ring2Hits = 0, ring3Hits = 0;
  for (const s of lDoll.segments) {
    if (s.kind !== 0) continue;
    const d = Math.max(Math.abs(0.5 * (s.x0 + s.x1)), Math.abs(0.5 * (s.z0 + s.z1)));
    if ((d > 24.5 && d < 31.5) || (d > 8.5 && d < 15.5) || d < 2.5) leaks++;
    else if (d >= 32 && d <= 40) ring1Hits++;
    else if (d >= 16 && d <= 24) ring2Hits++;
    else if (d >= 3 && d <= 8) ring3Hits++;
  }
  assert.equal(leaks, 0, `Russian doll hatch leaked (${leaks})`);
  assert.ok(ring1Hits > 0 && ring2Hits > 0 && ring3Hits > 0);

  // Concave 3-tooth comb across 8 angles
  // Solid teeth at x in [10..20], [30..40], [50..60]; notches at x in [0..10], [20..30], [40..50], z in [-20..-6] (extrude maps y2d -> -z).
  const comb = CrossSection.from([
    [0, 0], [60, 0], [60, 20], [50, 20], [50, 6], [40, 6], [40, 20],
    [30, 20], [30, 6], [20, 6], [20, 20], [10, 20], [10, 6], [0, 6],
  ]).extrude(10);
  const skinLens = [];
  for (const ang of [0, 15, 30, 45, 60, 90, 135, -45]) {
    const ld = comb.sliceLayer({ layerY: 5.0, isSolidSkin: true, wallLoops: 1, hatchAngleDeg: ang, nozzleWidthMm: 0.4 });
    let notchLeaks = 0;
    for (const s of ld.segments) {
      if (s.kind !== 1) continue;
      const mx = 0.5 * (s.x0 + s.x1), mz = 0.5 * (s.z0 + s.z1);
      if (mz < -6.6 && mz > -19.4) {
        if ((mx > 0.6 && mx < 9.4) || (mx > 20.6 && mx < 29.4) || (mx > 40.6 && mx < 49.4)) notchLeaks++;
      }
    }
    assert.equal(notchLeaks, 0, `Concave comb angle=${ang}° leaked ${notchLeaks} segments into notches`);
    skinLens.push(ld.skinLengthMm);
  }
  const minSkin = Math.min(...skinLens), maxSkin = Math.max(...skinLens);
  const spreadPct = (maxSkin - minSkin) / Math.max(1e-6, minSkin) * 100;
  assert.ok(spreadPct < 2.0, `Comb skin length spread across 8 angles ${spreadPct.toFixed(2)}% >= 2%`);

  // Thin-wall threshold continuum @ nozzle 0.40 mm
  for (const w of [0.20, 0.35, 0.38, 0.395]) {
    const sl = Solid.box(w, 6, 20, false).slice({ nozzleWidthMm: 0.40, layerHeightMm: 0.5 });
    assert.ok(sl.thinWallLayerCount > 0, `width=${w} must flag under 0.40mm nozzle`);
  }
  for (const w of [0.405, 0.42, 0.50, 0.80]) {
    const sl = Solid.box(w, 6, 20, false).slice({ nozzleWidthMm: 0.40, layerHeightMm: 0.5 });
    assert.equal(sl.thinWallLayerCount, 0, `width=${w} must pass under 0.40mm nozzle`);
  }

  // Convex-to-convex 0.30 mm bridge between two 32-seg R=6 holes
  const twoHoles = CrossSection.rect(40, 40, true)
    .subtract(CrossSection.circle(6, 32).translate(-6.15, 0))
    .subtract(CrossSection.circle(6, 32).translate(6.15, 0))
    .extrude(8);
  const brBad = twoHoles.slice({ nozzleWidthMm: 0.40, layerHeightMm: 0.8 });
  assert.ok(brBad.thinWallLayerCount > 0, '0.30mm curved hole bridge must be flagged @ 0.40mm');
  assert.ok(brBad.minWallThicknessMm >= 0.25 && brBad.minWallThicknessMm <= 0.35, `Expected ~0.30mm bridge, got ${brBad.minWallThicknessMm}`);
  assert.equal(twoHoles.slice({ nozzleWidthMm: 0.25, layerHeightMm: 0.8 }).thinWallLayerCount, 0);

  // 600-seg cylinder + 0.25 mm fin across 5 angular offsets (0/5 missed)
  for (const ang of [0, 17, 37, 61, 113]) {
    const c = Solid.cylinder(6, 20, 20, 600, false).centerXZ()
      .union(Solid.box(4, 6, 0.25, false).translate(19, 0, -0.125).rotateY(ang));
    const sl = c.slice({ nozzleWidthMm: 0.40, layerHeightMm: 1.0 });
    assert.ok(sl.thinWallLayerCount > 0, `600-seg cyl + 0.25mm fin missed at ang=${ang}°`);
    assert.ok(sl.minWallThicknessMm < 0.35, `600-seg cyl minWall=${sl.minWallThicknessMm}`);
  }

  console.log(`  PASS  4. 3-level doll (0 leaks, ${ring1Hits}/${ring2Hits}/${ring3Hits} hits), comb 8-angle (0 leaks, spread=${spreadPct.toFixed(2)}%), 0.30mm bridge=${brBad.minWallThicknessMm}mm, 600-seg fin 5/5 caught`);
}

// ---------------------------------------------------------------------------
// 5. BVH support self-shielding, 4000-layer cap, Swiss-cheese, 48-seg bool & Y-bucket parity
// ---------------------------------------------------------------------------
{
  const post = Solid.box(10, 24, 20, false).translate(-20, 0, -10);
  const shelf1 = Solid.box(20, 2, 20, false).translate(-10, 10, -10);
  const shelf2 = Solid.box(20, 2, 20, false).translate(-10, 22, -10);
  const sSingle = post.union(shelf2).slice({ layerHeightMm: 0.4, supportDensityPct: 20 });
  const sTwo = post.union(shelf1).union(shelf2).slice({ layerHeightMm: 0.4, supportDensityPct: 20 });
  assert.ok(sTwo.volumeMm3.support < sSingle.volumeMm3.support, `Two-story BVH shielding expected ${sTwo.volumeMm3.support} < ${sSingle.volumeMm3.support}`);
  assert.ok(Math.abs(sSingle.volumeMm3.support - 1880) <= 1.0, `singleSupVol=${sSingle.volumeMm3.support}`);
  assert.ok(Math.abs(sTwo.volumeMm3.support - 1840) <= 1.0, `twoStorySupVol=${sTwo.volumeMm3.support}`);

  // 1000 mm tall column -> 4000-layer cap conservation
  const sTall = Solid.box(10, 1000, 10, false, { material: 'pla' }).slice({ layerHeightMm: 0.2, infillPct: 100 });
  assert.equal(sTall.layerCount, 4000);
  assert.ok(Math.abs(sTall.volumeMm3.part - 100000) / 100000 < 0.001);
  assert.ok(Math.abs(sTall.massG.total - 124) / 124 < 0.001);

  // 36-hole Swiss-cheese solid skin (dynamic buffer expansion + speed)
  let cs = CrossSection.rect(200, 200, true);
  for (let gx = -75; gx <= 75; gx += 30) {
    for (let gz = -75; gz <= 75; gz += 30) {
      cs = cs.subtract(CrossSection.circle(8, 16).translate(gx, gz));
    }
  }
  const swiss = cs.extrude(6);
  const t0 = performance.now();
  const lSwiss = swiss.sliceLayer({ layerY: 3.0, isSolidSkin: true, wallLoops: 3, nozzleWidthMm: 0.4 });
  const msSwiss = performance.now() - t0;
  assert.equal(lSwiss.outerRingCount, 1);
  assert.equal(lSwiss.holeRingCount, 36);
  assert.ok(lSwiss.segments.length > 2000, `Expected >2000 segs, got ${lSwiss.segments.length}`);
  assert.ok(msSwiss < 150, `Swiss-cheese layer took ${msSwiss.toFixed(1)} ms >= 150 ms`);
  const swissPng = lSwiss.toPNG({ width: 640, height: 480, title: 'Swiss Cheese 36' });
  assert.equal(swissPng[0], 0x89);

  // 48-seg boolean sphere-minus-cyl full slice conservation
  const bead = Solid.sphere(20, 48, 24).subtract(Solid.cylinder(50, 8, 8, 48, true));
  const beadVol = bead.validate().volumeMm3;
  const t1 = performance.now();
  const sBead = bead.slice({ layerHeightMm: 0.2, infillPct: 100 });
  const msBead = performance.now() - t1;
  const beadErrPct = Math.abs(sBead.volumeMm3.part - beadVol) / beadVol * 100;
  assert.ok(beadErrPct < 0.5, `bead vol err ${beadErrPct.toFixed(3)}% >= 0.5%`);
  assert.ok(msBead < 200, `48-seg bead slice took ${msBead.toFixed(1)} ms >= 200 ms`);

  // Layer-by-layer Y-bucket parity on 4-boss rounded enclosure with cutout
  const enc = forge.design({
    kind: 'enclosure', length: 90, width: 60, height: 28, wall: 2.6, cornerR: 8,
    bosses: [{ x: -30, z: -18 }, { x: 30, z: -18 }, { x: -30, z: 18 }, { x: 30, z: 18 }],
    cutouts: [{ face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 6, r: 1.5 }],
  });
  const body = enc.printParts.find((p) => p.name === 'enclosure_body');
  const lh = 0.5;
  const full = body.slice({ layerHeightMm: lh });
  let sumVol = 0;
  for (let k = 0; k < full.layerCount; k++) {
    sumVol += body.sliceLayer({ layerIndex: k, layerHeightMm: lh }).areaMm2 * lh;
  }
  const yBucketDiff = Math.abs(full.volumeMm3.part - sumVol);
  assert.ok(yBucketDiff < 0.5, `Y-bucket parity diff ${yBucketDiff.toFixed(3)} mm³ >= 0.5 mm³`);

  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `blood_poly heap ${polyHeapMb.toFixed(2)} MB >= 16 MB`);
  const polyMod = new WebAssembly.Module(readFileSync(resolve(ROOT, 'dist/blood_poly.wasm')));
  assert.equal(WebAssembly.Module.imports(polyMod).length, 0);
  assert.ok(WebAssembly.Module.exports(polyMod).length >= 21);

  console.log(`  PASS  5. BVH shield (${sTwo.volumeMm3.support}<${sSingle.volumeMm3.support}mm³), 4000-layer cap (${sTall.massG.total}g), Swiss36 (${lSwiss.segments.length} segs, ${msSwiss.toFixed(1)}ms), bead48 (err=${beadErrPct.toFixed(2)}%, ${msBead.toFixed(1)}ms), Y-bucket diff=${yBucketDiff.toFixed(2)}mm³, heap=${polyHeapMb.toFixed(2)}MB`);
}

console.log('\nALL 5 ITEM #3 (2.5D SLICER + QUICKHULL 3D) TORTURE TESTS PASSED!');

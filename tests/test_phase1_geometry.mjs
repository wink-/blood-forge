// Phase 1 geometry kernel & SDK accuracy gates (`blood_poly.wasm` v105):
// 3D parallel-transport sweep, multi-station loft, Frame3D/Workplane, Port,
// pathFillet3D, transforms/mirror/patterns, and real-world integration showcase.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  createForge,
  Frame3D,
  Workplane,
  Port,
  pathFillet3D,
} from '../sdk/index.mjs';
import {
  mat4Mul,
  mat4TransformPoint,
  mat4Translation,
  mat4RotationAxisAngle,
} from '../sdk/frame3d.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SHOWCASE_PNG_PATH =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e17797b2-b6c9-4a94-8f77-d6aea7a730d0/phase1_geometry_showcase.png';

function ringSignedArea(xy, start, end) {
  let s = 0;
  const n = end - start;
  for (let i = 0; i < n; i++) {
    const a = (start + i) * 2;
    const b = (start + ((i + 1) % n)) * 2;
    s += xy[a] * xy[b + 1] - xy[b] * xy[a + 1];
  }
  return s * 0.5;
}

function csRingAreas(cs) {
  const nv = Math.floor(cs.xy.length / 2);
  const out = [];
  for (let r = 0; r < cs.offsets.length; r++) {
    const s = cs.offsets[r];
    const e = r + 1 < cs.offsets.length ? cs.offsets[r + 1] : nv;
    out.push(ringSignedArea(cs.xy, s, e));
  }
  return out;
}

function csTotalSignedArea(cs) {
  return csRingAreas(cs).reduce((a, b) => a + b, 0);
}

function polylineLength(pts, closed = false) {
  let len = 0;
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    len += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return len;
}

function assertWatertight(solid, label) {
  const rep = solid.validate();
  assert.equal(rep.isManifold, true, `${label} not manifold: ${JSON.stringify(rep)}`);
  assert.equal(rep.openEdges, 0, `${label} openEdges=${rep.openEdges}`);
  assert.equal(rep.nonManifoldEdges, 0, `${label} nonManifoldEdges=${rep.nonManifoldEdges}`);
  assert.ok(rep.volumeMm3 > 0, `${label} volume must be > 0, got ${rep.volumeMm3}`);
  return rep;
}

function vecDiff(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

const forge = await createForge();
const { CrossSection, Solid } = forge;

console.log('Testing Phase 1 Geometry (blood_poly.wasm v105: sweep, loft, Frame3D, Port, patterns)...');

// 1. Kernel version, exports, 0 imports, and combined gzip-9 budget
{
  assert.equal(forge.versions.poly, 105, `Expected poly v105, got ${forge.versions.poly}`);
  assert.equal(forge.versions.stiff, 101, `Expected stiff v101, got ${forge.versions.stiff}`);
  assert.equal(forge.versions.render, 102, `Expected render v102, got ${forge.versions.render}`);

  const specs = [
    ['dist/blood_poly.wasm', 29],
    ['dist/blood_stiff.wasm', 13],
    ['dist/blood_render.wasm', 16],
  ];
  let totalExports = 0;
  let totalGz = 0;
  for (const [rel, expectedExports] of specs) {
    const buf = readFileSync(resolve(ROOT, rel));
    const mod = new WebAssembly.Module(buf);
    const imports = WebAssembly.Module.imports(mod);
    const exports = WebAssembly.Module.exports(mod);
    assert.equal(imports.length, 0, `${rel} must have 0 imports`);
    assert.equal(exports.length, expectedExports, `${rel} expected ${expectedExports} exports, got ${exports.length}`);
    totalExports += exports.length;
    totalGz += gzipSync(buf, { level: 9 }).length;
  }
  assert.equal(totalExports, 58, `Expected 58 total exports, got ${totalExports}`);
  const gzKb = totalGz / 1024;
  assert.ok(gzKb < 215, `Combined gzip-9 ${gzKb.toFixed(1)} KB >= 215 KB budget`);
  assert.equal(forge.Frame3D, Frame3D);
  assert.equal(forge.Workplane, Workplane);
  assert.equal(Workplane, Frame3D);
  assert.equal(forge.Port, Port);
  assert.equal(forge.pathFillet3D, pathFillet3D);
  console.log(`  PASS  1. Kernels poly=v105(29), stiff=v101(13), render=v102(16), 58 total exports, 0 imports, ${gzKb.toFixed(1)} KB gz9`);
}

// 2. Bent hydraulic hard-line (hollow tube swept along 3D S-bend with bendRadius)
{
  const rOut = 8;
  const rIn = 5.5;
  const tubeProfile = CrossSection.circle(rOut, 28).subtract(CrossSection.circle(rIn, 28));
  const rawPath = [
    [0, 0, 0],
    [0, 50, 0],
    [55, 50, 0],
    [55, 95, 45],
    [105, 95, 45],
  ];
  const bendRadius = 18;
  const bendSegs = 10;
  const filleted = pathFillet3D(rawPath, bendRadius, bendSegs);
  assert.ok(filleted.length > rawPath.length, 'pathFillet3D should insert circular arc points');

  const line = tubeProfile.sweep(rawPath, { bendRadius, bendSegs });
  const rep = assertWatertight(line, 'hydraulic S-bend');
  assert.ok(rep.genus >= 0, `hydraulic S-bend genus=${rep.genus}`);
  assert.equal(rep.genus, 1, `hollow pipe should have genus=1, got ${rep.genus}`);

  const profileArea = csTotalSignedArea(tubeProfile);
  const pathLen = polylineLength(filleted, false);
  const expectedVol = profileArea * pathLen;
  const relErr = Math.abs(rep.volumeMm3 - expectedVol) / expectedVol;
  assert.ok(relErr < 0.03, `S-bend vol=${rep.volumeMm3.toFixed(1)} vs expected=${expectedVol.toFixed(1)} (relErr=${(relErr * 100).toFixed(2)}%)`);
  console.log(`  PASS  2. Hydraulic S-bend hollow tube (genus=${rep.genus}, vol=${rep.volumeMm3.toFixed(1)} mm³, err=${(relErr * 100).toFixed(2)}%)`);
}

// 3. 90° mitered rectangular tube bend + closed-loop torus frame
{
  const rectTube = CrossSection.rect(20, 16, true).subtract(CrossSection.rect(14, 10, true));
  const bend90 = Solid.sweep(rectTube, [
    [0, 0, 0],
    [80, 0, 0],
    [80, 0, -80],
  ]);
  const repBend = assertWatertight(bend90, '90° mitered rectangular tube');
  assert.equal(repBend.genus, 1, `hollow 90° bend genus=${repBend.genus}`);
  const expectedBendVol = csTotalSignedArea(rectTube) * 160;
  const bendErr = Math.abs(repBend.volumeMm3 - expectedBendVol) / expectedBendVol;
  assert.ok(bendErr < 0.02, `90° bend vol=${repBend.volumeMm3.toFixed(1)} vs expected=${expectedBendVol.toFixed(1)}`);

  // Closed-loop circular torus frame
  const R = 60;
  const r = 9;
  const segs = 64;
  const torusPath = [];
  for (let i = 0; i < segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    torusPath.push([R * Math.cos(a), 0, R * Math.sin(a)]);
  }
  const torusProfile = CrossSection.circle(r, 28);
  const torus = torusProfile.sweep(torusPath, { closed: true });
  const repTorus = assertWatertight(torus, 'closed-loop torus');
  assert.equal(repTorus.genus, 1, `closed torus must have genus=1, got ${repTorus.genus}`);
  const analyticTorusVol = 2 * Math.PI * Math.PI * R * r * r;
  const torusErr = Math.abs(repTorus.volumeMm3 - analyticTorusVol) / analyticTorusVol;
  assert.ok(torusErr < 0.025, `torus vol=${repTorus.volumeMm3.toFixed(1)} vs analytic=${analyticTorusVol.toFixed(1)} (err=${(torusErr * 100).toFixed(2)}%)`);

  // Square closed loop checks twist-free Bishop closure
  const sqLoop = CrossSection.rect(8, 8, true).sweep(torusPath, { closed: true });
  const repSq = assertWatertight(sqLoop, 'closed square torus');
  assert.equal(repSq.genus, 1, `closed square loop genus=${repSq.genus}`);
  const expectedSqVol = 64 * 2 * Math.PI * R;
  const sqErr = Math.abs(repSq.volumeMm3 - expectedSqVol) / expectedSqVol;
  assert.ok(sqErr < 0.03, `square torus vol=${repSq.volumeMm3.toFixed(1)} vs expected=${expectedSqVol.toFixed(1)}`);

  console.log(`  PASS  3. 90° mitered rect tube (err=${(bendErr * 100).toFixed(2)}%) + closed torus (genus=1, err=${(torusErr * 100).toFixed(2)}%) + square loop`);
}

// 4. Helical coil sweep (smooth 3D helix path + twistDeg)
{
  const R = 24;
  const pitch = 20;
  const turns = 2;
  const ptsPerTurn = 48;
  const helixPts = [];
  const totalPts = turns * ptsPerTurn + 1;
  for (let i = 0; i < totalPts; i++) {
    const t = i / ptsPerTurn;
    const theta = 2 * Math.PI * t;
    helixPts.push([R * Math.cos(theta), pitch * t, R * Math.sin(theta)]);
  }
  const barProfile = CrossSection.roundedRect(7, 4.5, 1.0, 4, true);
  const coil = barProfile.sweep(helixPts, { twistDeg: 360 });
  const repCoil = assertWatertight(coil, 'helical coil sweep');
  assert.equal(repCoil.genus, 0, `solid coil should have genus=0, got ${repCoil.genus}`);
  const approxCoilVol = csTotalSignedArea(barProfile) * polylineLength(helixPts, false);
  const coilErr = Math.abs(repCoil.volumeMm3 - approxCoilVol) / approxCoilVol;
  assert.ok(coilErr < 0.08, `coil vol=${repCoil.volumeMm3.toFixed(1)} vs approx=${approxCoilVol.toFixed(1)}`);
  console.log(`  PASS  4. Helical coil sweep (2 turns + 360° twist, vol=${repCoil.volumeMm3.toFixed(1)} mm³, err=${(coilErr * 100).toFixed(2)}%)`);
}

// 5. Round-to-square hollow dust-collector reducer + square-to-45°-rotated-square loft
{
  const hRed = 100;
  const roundWall = CrossSection.circle(46, 48).subtract(CrossSection.circle(42, 48));
  const sqWall = CrossSection.rect(76, 76, true).subtract(CrossSection.rect(68, 68, true));
  const reducer = Solid.loft([
    { section: roundWall, y: 0 },
    { section: sqWall, y: hRed },
  ], { samplesPerRing: 64 });
  const repRed = assertWatertight(reducer, 'round-to-square hollow reducer');
  assert.equal(repRed.genus, 1, `hollow reducer must have genus=1, got ${repRed.genus}`);
  const a0 = csTotalSignedArea(roundWall);
  const a1 = csTotalSignedArea(sqWall);
  const frustumVol = (hRed / 3) * (a0 + Math.sqrt(a0 * a1) + a1);
  const redErr = Math.abs(repRed.volumeMm3 - frustumVol) / frustumVol;
  assert.ok(redErr < 0.08, `reducer vol=${repRed.volumeMm3.toFixed(1)} vs frustum=${frustumVol.toFixed(1)} (err=${(redErr * 100).toFixed(2)}%)`);
  // Zero bowtie: mid-height bounding span must stay close to full section width
  const bbRed = reducer.bbox();
  assert.ok(Math.abs(bbRed.size[1] - hRed) < 1e-4, `reducer height=${bbRed.size[1]}`);
  assert.ok(bbRed.size[0] >= 90 && bbRed.size[2] >= 90, `reducer footprint=${JSON.stringify(bbRed.size)}`);

  const side = 40;
  const hTwist = 60;
  const sq = CrossSection.rect(side, side, true);
  // Regression gate for collinear cap simplification & fan expansion at high samplesPerRing
  for (const s of [48, 64, 96, 128]) {
    const hiLoft = Solid.loft([
      { section: sq, y: 0 },
      { section: sq, y: hTwist, rotateDeg: 45 },
    ], { samplesPerRing: s });
    const rHi = assertWatertight(hiLoft, `square-to-45deg-square loft s=${s}`);
    assert.equal(rHi.genus, 0, `s=${s} solid twist loft genus=${rHi.genus}`);
    assert.ok(rHi.volumeMm3 > 95000 && rHi.volumeMm3 < 101000, `s=${s} vol=${rHi.volumeMm3.toFixed(2)}`);
  }
  // Unpinched shorter-diagonal stitching at samplesPerRing=0 gives true convex square antiprism volume
  const expected45 = (side * side * hTwist / 3) * (2 + Math.SQRT2); // 109,254.83 mm³
  for (const [deg, expVol] of [[44, 109247.94], [45, expected45], [46, 109247.94]]) {
    const twistLoft = Solid.loft([
      { section: sq, y: 0 },
      { section: sq, y: hTwist, rotateDeg: deg },
    ], { samplesPerRing: 0 });
    const repTwist = assertWatertight(twistLoft, `square-to-${deg}deg-square loft s=0`);
    assert.equal(repTwist.genus, 0, `deg=${deg} solid twist loft genus=${repTwist.genus}`);
    assert.ok(
      Math.abs(repTwist.volumeMm3 - expVol) / expVol < 0.001,
      `${deg}° square loft s=0 vol=${repTwist.volumeMm3.toFixed(2)} expected≈${expVol.toFixed(2)}`,
    );
  }
  const repTwist = Solid.loft([
    { section: sq, y: 0 },
    { section: sq, y: hTwist, rotateDeg: 45 },
  ]).validate();
  console.log(`  PASS  5. Hollow round->square reducer (genus=1, err=${(redErr * 100).toFixed(2)}%) + 45° square loft (s=48..128 watertight, s=0 antiprism=${repTwist.volumeMm3.toFixed(2)} mm³)`);
}

// 6. Frame3D / Workplane: fromOriginNormal, fromFace (all directions), extrude +/-h, drill, transformTo
{
  const fNorm = Frame3D.fromOriginNormal([10, 20, 30], [1, 2, 2]);
  assert.ok(vecDiff(fNorm.zAxis, [1 / 3, 2 / 3, 2 / 3]) < 1e-9, 'fromOriginNormal zAxis normalized');
  assert.ok(Math.abs(fNorm.xAxis[0] * fNorm.yAxis[0] + fNorm.xAxis[1] * fNorm.yAxis[1] + fNorm.xAxis[2] * fNorm.yAxis[2]) < 1e-9);

  const bx = Solid.box(60, 40, 20, true).translate(10, 20, 30);
  const faceSpecs = [
    ['top', [10, 40, 30], [0, 1, 0]],
    ['bottom', [10, 0, 30], [0, -1, 0]],
    ['front', [10, 20, 40], [0, 0, 1]],
    ['back', [10, 20, 20], [0, 0, -1]],
    ['right', [40, 20, 30], [1, 0, 0]],
    ['left', [-20, 20, 30], [-1, 0, 0]],
    ['+y', [10, 40, 30], [0, 1, 0]],
    ['-y', [10, 0, 30], [0, -1, 0]],
    ['+z', [10, 20, 40], [0, 0, 1]],
    ['-z', [10, 20, 20], [0, 0, -1]],
    ['+x', [40, 20, 30], [1, 0, 0]],
    ['-x', [-20, 20, 30], [-1, 0, 0]],
  ];
  for (const [name, expOrigin, expNormal] of faceSpecs) {
    const ff = Frame3D.fromFace(bx, name);
    assert.ok(vecDiff(ff.origin, expOrigin) < 1e-5, `fromFace(${name}) origin=${ff.origin} expected=${expOrigin}`);
    assert.ok(vecDiff(ff.zAxis, expNormal) < 1e-9, `fromFace(${name}) zAxis=${ff.zAxis} expected=${expNormal}`);
    const ffViaSolid = bx.faceFrame(name);
    assert.ok(vecDiff(ffViaSolid.origin, expOrigin) < 1e-5);
  }
  const ffCustom = Frame3D.fromFace(bx, [0, 1, 0]);
  assert.ok(vecDiff(ffCustom.zAxis, [0, 1, 0]) < 1e-9);

  // Local extrude +h and -h on a tilted frame
  const tilted = Frame3D.fromOriginNormal([5, 10, -8], [0, Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]);
  const plateCs = CrossSection.rect(80, 60, true);
  const platePos = tilted.extrude(plateCs, 12);
  const plateNeg = tilted.extrude(plateCs, -12);
  const rPos = assertWatertight(platePos, 'tilted extrude +12');
  const rNeg = assertWatertight(plateNeg, 'tilted extrude -12');
  assert.ok(Math.abs(rPos.volumeMm3 - 80 * 60 * 12) < 1e-2, `extrude +12 vol=${rPos.volumeMm3}`);
  assert.ok(Math.abs(rNeg.volumeMm3 - 80 * 60 * 12) < 1e-2, `extrude -12 vol=${rNeg.volumeMm3}`);

  const projZ = (solid) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < solid.verts.length; i += 3) {
      const z = tilted.pointToLocal([solid.verts[i], solid.verts[i + 1], solid.verts[i + 2]])[2];
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
    return [lo, hi];
  };
  const [loPos, hiPos] = projZ(platePos);
  const [loNeg, hiNeg] = projZ(plateNeg);
  assert.ok(Math.abs(loPos - 0) < 1e-5 && Math.abs(hiPos - 12) < 1e-5, `+h range=[${loPos}, ${hiPos}]`);
  assert.ok(Math.abs(loNeg + 12) < 1e-5 && Math.abs(hiNeg - 0) < 1e-5, `-h range=[${loNeg}, ${hiNeg}]`);

  // Drill through + blind + counterbore holes on the tilted plate
  const topSurface = tilted.offset(0, 0, 12);
  let drilled = topSurface.offset(-20, 0, 0).drill(platePos, 4, 'through', { segs: 32 });
  drilled = topSurface.offset(0, 0, 0).drill(drilled, 5, 6, { segs: 32 });
  drilled = topSurface.offset(20, 0, 0).drill(drilled, 3, 'through', {
    segs: 32,
    counterbore: { radius: 6, depth: 4, segs: 32 },
  });
  const rDrilled = assertWatertight(drilled, 'drilled tilted plate');
  assert.equal(rDrilled.genus, 2, `2 through-holes + 1 blind hole => genus=2, got ${rDrilled.genus}`);
  const expectedCut =
    Math.PI * 4 * 4 * 12 +
    Math.PI * 5 * 5 * 6 +
    Math.PI * 3 * 3 * (12 - 4) +
    Math.PI * 6 * 6 * 4;
  const actualCut = rPos.volumeMm3 - rDrilled.volumeMm3;
  assert.ok(
    Math.abs(actualCut - expectedCut) / expectedCut < 0.02,
    `drill cut vol=${actualCut.toFixed(1)} vs expected=${expectedCut.toFixed(1)}`,
  );

  // transformTo round-trip alignment error < 1e-6
  const fA = Frame3D.fromOriginNormal([15, -7, 22], [1, 1, 0]).rotateLocalZ(33);
  const fB = Frame3D.fromOriginNormal([-40, 18, 5], [0, 3, -4]).rotateLocalY(-21);
  const mAB = fA.transformTo(fB);
  const mBA = fB.transformTo(fA);
  const prod = mat4Mul(mBA, mAB);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const exp = r === c ? 1 : 0;
      assert.ok(Math.abs(prod[r * 4 + c] - exp) < 1e-6, `transformTo identity[${r},${c}]=${prod[r * 4 + c]}`);
    }
  }
  const pWorld = fA.pointToWorld([12.5, -3.25, 8.75]);
  const pMapped = mat4TransformPoint(mAB, pWorld);
  const pExp = fB.pointToWorld([12.5, -3.25, 8.75]);
  assert.ok(vecDiff(pMapped, pExp) < 1e-6, `transformTo point error=${vecDiff(pMapped, pExp)}`);
  const pBack = mat4TransformPoint(mBA, pMapped);
  assert.ok(vecDiff(pBack, pWorld) < 1e-6, `transformTo round-trip error=${vecDiff(pBack, pWorld)}`);

  console.log(`  PASS  6. Frame3D/Workplane (all faces, ±extrude, drilled genus=2 cut=${actualCut.toFixed(1)} mm³, transformTo < 1e-6)`);
}

// 7. Port creation, transforms, flip, and toJSON round-trip
{
  const f = Frame3D.fromOriginNormal([10, 20, 30], [0, 0, 1]);
  const p0 = f.port('inlet', { kind: 'pipe', dia: '1/2 in', thread: '1/2-NPT', clearLen: '25 mm', meta: { fluid: 'oil' } });
  assert.ok(p0 instanceof Port);
  assert.ok(Object.isFrozen(p0));
  assert.equal(p0.name, 'inlet');
  assert.equal(p0.kind, 'pipe');
  assert.ok(Math.abs(p0.dia - 12.7) < 1e-6);
  assert.equal(p0.thread, '1/2-NPT');
  assert.equal(p0.clearLen, 25);
  assert.equal(p0.meta.fluid, 'oil');
  assert.ok(vecDiff(p0.origin, [10, 20, 30]) < 1e-9);
  assert.ok(vecDiff(p0.axis, [0, 0, 1]) < 1e-9);

  const pTr = p0.translate(5, -10, 2);
  assert.ok(vecDiff(pTr.origin, [15, 10, 32]) < 1e-9);
  assert.ok(vecDiff(p0.origin, [10, 20, 30]) < 1e-9, 'Port must be immutable');

  const pRotX = p0.rotateX(90);
  const pRotY = p0.rotateY(90);
  const pRotZ = p0.rotateZ(90);
  assert.ok(vecDiff(pRotX.axis, [0, -1, 0]) < 1e-6, `rotateX axis=${pRotX.axis}`);
  assert.ok(vecDiff(pRotY.axis, [1, 0, 0]) < 1e-6, `rotateY axis=${pRotY.axis}`);
  assert.ok(vecDiff(pRotZ.xAxis, [0, 1, 0]) < 1e-6, `rotateZ xAxis=${pRotZ.xAxis}`);

  const mat = mat4Mul(mat4Translation(100, 0, -50), mat4RotationAxisAngle([0, 1, 0], 90));
  const pMat = p0.transform(mat);
  assert.ok(vecDiff(pMat.origin, [130, 20, -60]) < 1e-6, `transform origin=${pMat.origin}`);
  assert.ok(vecDiff(pMat.axis, [1, 0, 0]) < 1e-6, `transform axis=${pMat.axis}`);

  const pFlip = p0.flipped();
  assert.ok(vecDiff(pFlip.xAxis, p0.xAxis) < 1e-9);
  assert.ok(vecDiff(pFlip.normal, p0.normal.map((c) => -c)) < 1e-9);
  assert.ok(vecDiff(pFlip.axis, p0.axis.map((c) => -c)) < 1e-9);

  const json = pMat.toJSON();
  const cloned = JSON.parse(JSON.stringify(json));
  const pRound = new Port(cloned.name, cloned.frame, {
    kind: cloned.kind,
    dia: cloned.dia,
    thread: cloned.thread,
    clearLen: cloned.clearLen,
    meta: cloned.meta,
  });
  assert.deepEqual(pRound.toJSON(), cloned);
  assert.ok(vecDiff(pRound.origin, pMat.origin) < 1e-9);
  assert.ok(vecDiff(pRound.axis, pMat.axis) < 1e-9);
  console.log('  PASS  7. Port (frame.port, transform, translate, rotateX/Y/Z, flipped, toJSON round-trip)');
}

// 8. Solid.mirror, linearPattern, circularPattern + CrossSection patterns & winding
{
  const asym = CrossSection.from([[5, 0], [35, 0], [35, 10], [15, 10], [15, 28], [5, 28]]).extrude(14);
  const asymVol = assertWatertight(asym, 'asymmetric L').volumeMm3;
  for (const plane of ['x', 'y', 'z']) {
    const mir = asym.mirror(plane);
    const rMir = assertWatertight(mir, `mirror(${plane})`);
    assert.ok(Math.abs(rMir.volumeMm3 - asymVol) / asymVol < 1e-6, `mirror(${plane}) vol mismatch`);
  }
  const mirX = asym.mirror('x');
  assert.ok(Math.abs(mirX.bbox().max[0] + asym.bbox().min[0]) < 1e-6);
  assert.ok(Math.abs(mirX.bbox().min[0] + asym.bbox().max[0]) < 1e-6);

  // Solid.linearPattern: union & asArray
  const stud = Solid.box(10, 10, 10, true);
  const linUnion = stud.linearPattern(4, [20, 0, 0]);
  const rLin = assertWatertight(linUnion, 'linearPattern union');
  assert.equal(rLin.components, 4);
  assert.ok(Math.abs(rLin.volumeMm3 - 4000) < 1e-2);
  const linArr = stud.linearPattern(4, [20, 0, 0], { asArray: true });
  assert.equal(Array.isArray(linArr), true);
  assert.equal(linArr.length, 4);
  assert.ok(Math.abs(linArr[3].bbox().center[0] - 60) < 1e-6);

  // Solid.circularPattern: 6-bolt flange subtraction + rotate: false check
  const flangeRaw = Solid.cylinder(10, 50, 50, 48, false);
  const centerBore = Solid.cylinder(14, 16, 16, 36, false).translate(0, -2, 0);
  const boltTool = Solid.cylinder(14, 4.5, 4.5, 24, false).translate(0, -2, 0);
  const boltRing = boltTool.circularPattern(6, { radius: 36 });
  const flange = flangeRaw.subtract(centerBore).subtract(boltRing);
  const rFlange = assertWatertight(flange, '6-bolt flange');
  assert.equal(rFlange.genus, 7, `1 bore + 6 bolts => genus=7, got ${rFlange.genus}`);
  const expFlangeVol = flangeRaw.validate().volumeMm3
    - Solid.cylinder(10, 16, 16, 36, false).validate().volumeMm3
    - 6 * Solid.cylinder(10, 4.5, 4.5, 24, false).validate().volumeMm3;
  assert.ok(Math.abs(rFlange.volumeMm3 - expFlangeVol) / expFlangeVol < 1e-4);

  const lug = Solid.box(12, 6, 4, true);
  const lugNoRot = lug.circularPattern(4, { radius: 30, rotate: false, asArray: true });
  for (const inst of lugNoRot) {
    const sz = inst.bbox().size;
    assert.ok(Math.abs(sz[0] - 12) < 1e-5 && Math.abs(sz[2] - 4) < 1e-5, `rotate:false changed orientation: ${sz}`);
  }
  assert.ok(vecDiff(lugNoRot[1].bbox().center, [0, 0, -30]) < 1e-5);

  // CrossSection linearPattern, circularPattern, mirror (verify CCW outer / CW hole winding)
  const csRing = CrossSection.rect(12, 8, true).translate(10, 4).subtract(CrossSection.circle(2, 16).translate(10, 4));
  const origAreas = csRingAreas(csRing);
  assert.ok(origAreas[0] > 0 && origAreas[1] < 0, `base ring winding=${origAreas}`);
  const origArea = csTotalSignedArea(csRing);

  const csLin = csRing.linearPattern(3, 20, 0);
  const linAreas = csRingAreas(csLin);
  assert.ok(Math.abs(csTotalSignedArea(csLin) - 3 * origArea) < 1e-3);
  assert.equal(linAreas.filter((a) => a > 0).length, 3);
  assert.equal(linAreas.filter((a) => a < 0).length, 3);

  const csCirc = CrossSection.circle(4, 20).circularPattern(6, 25);
  assert.equal(csCirc.offsets.length, 6);
  for (const a of csRingAreas(csCirc)) assert.ok(a > 0, `csCirc ring must be CCW (>0), got ${a}`);
  assert.ok(Math.abs(csTotalSignedArea(csCirc) - 6 * csTotalSignedArea(CrossSection.circle(4, 20))) < 1e-3);

  for (const axis of ['x', 'y']) {
    const cm = csRing.mirror(axis);
    const mAreas = csRingAreas(cm);
    assert.equal(mAreas.length, 2);
    assert.ok(mAreas.some((a) => a > 0) && mAreas.some((a) => a < 0), `CrossSection.mirror(${axis}) winding=${mAreas}`);
    assert.ok(Math.abs(csTotalSignedArea(cm) - origArea) < 1e-3, `CrossSection.mirror(${axis}) area mismatch`);
  }

  console.log(`  PASS  8. Mirror (x/y/z), linearPattern, 6-bolt circularPattern (genus=7), rotate:false, CS winding`);
}

// 9. Real-world integration showcase: assembly, exports (.3mf, .glb + manifest, 2× SSAA blueprint PNG)
{
  // (a) Bent hydraulic hard-line (hollow tube with bendRadius)
  const lineProfile = CrossSection.circle(8, 28).subtract(CrossSection.circle(5.5, 28));
  const hydraulicLine = lineProfile
    .sweep([
      [0, 0, 0],
      [0, 56, 0],
      [48, 56, -24],
      [48, 108, -24],
    ], { bendRadius: 18, bendSegs: 10 })
    .restOnFloor()
    .centerXZ()
    .translate(-125, 0, -5);

  // (b) Tilted 6-bolt mounting flange (Frame3D + circularPattern + Frame3D.fromFace + drill)
  const flangeDisc = Solid.cylinder(12, 46, 46, 48, false);
  const boltCutters = Solid.cylinder(16, 4.2, 4.2, 24, false).translate(0, -2, 0).circularPattern(6, { radius: 34 });
  const flatFlange = flangeDisc.subtract(boltCutters);
  const tiltFrame = Frame3D.fromOriginNormal([0, 0, 0], [0, Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]);
  const rawTilted = flatFlange.transform(Frame3D.XZ(0).transformTo(tiltFrame));
  const faceTop = Frame3D.fromFace(rawTilted, tiltFrame.zAxis);
  const tiltedFlange = faceTop
    .drill(rawTilted, 14, 'through', { segs: 36, counterbore: { radius: 18, depth: 3.5, segs: 36 } })
    .restOnFloor()
    .centerXZ()
    .translate(-10, 0, -24);

  // (c) Hollow round-to-square dust-collector reducer (Solid.loft)
  const reducer = Solid.loft([
    { section: CrossSection.circle(44, 48).subtract(CrossSection.circle(39, 48)), y: 0 },
    { section: CrossSection.rect(72, 72, true).subtract(CrossSection.rect(62, 62, true)), y: 104 },
  ], { samplesPerRing: 64 })
    .restOnFloor()
    .centerXZ()
    .translate(115, 0, -5);

  // (d) Mirrored bracket gusset pair (Solid.mirror)
  const gussetProf = CrossSection.from([[0, 0], [42, 0], [42, 10], [12, 10], [10, 44], [0, 44]]);
  const gussetRight = gussetProf.extrude(18).restOnFloor().translate(22, 0, 62);
  const gussetLeft = gussetRight.mirror('x');

  const asm = forge.assembly('Phase 1 Geometry Showcase', { domain: 'generic' });
  asm.add(hydraulicLine, { name: 'hydraulic_line', material: 'steel_a500b', color: [0.24, 0.54, 0.86], roughness: 0.35, metalness: 0.65 });
  asm.add(tiltedFlange, { name: 'tilted_flange', material: 'al_6061_t6', color: [0.88, 0.60, 0.18], roughness: 0.32, metalness: 0.72 });
  asm.add(reducer, { name: 'duct_reducer', material: 'steel_a36', color: [0.82, 0.36, 0.24], roughness: 0.45, metalness: 0.45 });
  asm.add(gussetRight, { name: 'gusset_right', material: 'al_6061_t6', color: [0.20, 0.72, 0.56], roughness: 0.38, metalness: 0.60 });
  asm.add(gussetLeft, { name: 'gusset_left', material: 'al_6061_t6', color: [0.20, 0.72, 0.56], roughness: 0.38, metalness: 0.60 });

  const report = asm.verify('generic', { allowFloatingParts: true });
  assert.equal(report.ok, true, `Showcase report.ok must be true: ${JSON.stringify(report.warnings)}`);
  assert.equal(report.metrics.watertight, true, `Showcase not watertight: ${JSON.stringify(report.warnings)}`);
  assert.equal(report.interferences.length, 0, `Showcase has interferences: ${JSON.stringify(report.interferences)}`);
  assert.equal(report.partReports.length, 5);
  for (const p of report.partReports) {
    assert.equal(p.isManifold, true, `Part ${p.name} not manifold`);
    assert.equal(p.openEdges, 0, `Part ${p.name} openEdges=${p.openEdges}`);
    assert.equal(p.nonManifoldEdges, 0, `Part ${p.name} nonManifoldEdges=${p.nonManifoldEdges}`);
  }

  // .3mf export
  const mfBytes = report.to3MF();
  assert.ok(mfBytes instanceof Uint8Array && mfBytes.length > 500, `3MF too small: ${mfBytes?.length}`);
  assert.equal(mfBytes[0], 0x50); // 'P'
  assert.equal(mfBytes[1], 0x4b); // 'K'
  assert.equal(mfBytes[2], 0x03);
  assert.equal(mfBytes[3], 0x04);

  // .glb + scene.manifest.json export
  const glbBytes = report.toGLB();
  assert.ok(glbBytes instanceof Uint8Array && glbBytes.length > 500, `GLB too small: ${glbBytes?.length}`);
  assert.equal(new DataView(glbBytes.buffer, glbBytes.byteOffset, 4).getUint32(0, true), 0x46546c67);
  const manifest = report.toSceneManifest({ glbBytes });
  assert.equal(manifest.nodes?.length ?? manifest.parts?.length, 5, 'manifest must record 5 parts');

  // 2× SSAA Blood-native blueprint PNG
  const pngBytes = report.toBlueprintPNG({
    view: 'all',
    title: 'Phase 1 Geometry Showcase: Sweep / Loft / Frame3D / Patterns',
  });
  assert.ok(pngBytes instanceof Uint8Array && pngBytes.length > 10000, `Blueprint PNG too small: ${pngBytes?.length}`);
  assert.deepEqual(Array.from(pngBytes.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const width = dv.getUint32(16, false);
  const height = dv.getUint32(20, false);
  assert.ok(width >= 600 && height >= 400, `Unexpected blueprint PNG size ${width}x${height}`);
  // Confirm non-blank varied payload (not a degenerate uniform image)
  const uniq = new Set(pngBytes.subarray(Math.floor(pngBytes.length * 0.2), Math.floor(pngBytes.length * 0.8)));
  assert.ok(uniq.size > 100, `Blueprint PNG payload lacks entropy (${uniq.size} unique bytes)`);

  mkdirSync(dirname(SHOWCASE_PNG_PATH), { recursive: true });
  writeFileSync(SHOWCASE_PNG_PATH, pngBytes);
  console.log(`  PASS  9. Integration showcase (5 watertight parts, 0 interferences, .3mf=${mfBytes.length} B, .glb=${glbBytes.length} B, PNG=${width}x${height} ${pngBytes.length} B)`);
}

console.log('ALL 9 PHASE 1 GEOMETRY TESTS PASSED.');

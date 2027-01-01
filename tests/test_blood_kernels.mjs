// Behavior at the JS / zero-import WASM boundary. Also exercise the narrow
// direct helpers used by the SDK to avoid testing the same wrapper twice.
import assert from 'node:assert/strict';
import {
  createForge, buildInvoluteGearProfile, buildGearRackProfile, exportGLB, buildSceneManifest,
} from '../sdk/index.mjs';

const gearOpts = { teeth: 18, dp: 12, boreD: 6, keyway: { width: 2, depth: 1 } };
const rackOpts = { length: 520, moduleMm: 2, plainStartMm: 3, plainEndMm: 4 };
const triangle = { verts: [0, 0, 0, 20, 0, 0, 0, 10, 0], tris: [0, 1, 2] };
// These standalone exports also work synchronously before the first forge on
// Node releases with process.getBuiltinModule.
const standalone = process.getBuiltinModule && [
  buildInvoluteGearProfile(gearOpts), buildGearRackProfile(rackOpts), exportGLB(triangle),
];
const forge = await createForge();
const { Solid } = forge;
const box = (name, size) => Solid.box(size, size, size, true, { name });

{
  // Dense hit set forces a second, exactly sized output buffer. All the frames
  // share the same solids and must still have independent flags and exclusions.
  const entries = Array.from({ length: 10 }, (_, i) => ({ solid: box('box' + i, 30 - i * 2) }));
  const frames = [
    { entries: [] },
    { entries: entries.map((e, i) => ({ ...e, moved: i === 0 })), sleevePairs: new Set(['box9\0box0']) },
    { entries },
  ];
  const exempt = new Set(['box2\0box0']);
  const [empty, sweep, endpoint] = forge.poly.interferenceBatch(frames, exempt, 0.15);
  assert.deepEqual(empty, []);
  assert.equal(sweep.length, 7);
  assert.equal(endpoint.length, 44);
  const oracle = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (i === 0 && j === 2) continue;
      const a = entries[i].solid, b = entries[j].solid;
      const { collides, ...hit } = a.intersects(b, 0.15);
      assert.ok(collides);
      oracle.push({ partA: a.name, partB: b.name, ...hit });
    }
  }
  assert.deepEqual(endpoint, oracle);
  assert.deepEqual(sweep, oracle.filter(h => h.partA === 'box0' && h.partB !== 'box9'));
  const a = box('base', 10), b = box('other', 10).translate(9.9, 0, 0);
  const pair = [{ entries: [{ solid: a }, { solid: b }] }];
  assert.equal(forge.poly.interferenceBatch(pair, null, 0.15)[0].length, 0);
  assert.equal(forge.poly.interferenceBatch(pair, null, 0.01)[0].length, 1);
  for (let i = 0; i < b.verts.length; i += 3) b.verts[i] += 20;
  assert.equal(forge.poly.interferenceBatch(pair, null, 0.01)[0].length, 0);
  const filtered = [{ entries: entries.map((e, i) => ({ ...e, role: 'keepout', allowOverlap: i > 1 })) }];
  assert.deepEqual(forge.poly.interferenceBatch(filtered), [[]]);
  console.log('  PASS  batched vs scalar collisions, retries, filters, motion and mesh mutation');
}

{
  const specs = ['wood_screw', 'lag_bolt', 'pocket_screw'].map(type => ({
    label: type, type, forces: [-300, 180, 60, 100, 200, 120], count: 2, diaMm: 4.83,
    embedMm: 35, stockThickMm: 25.4, spacingMm: 40, woodSg: 0.36,
  }));
  const { joints, summary } = new forge.FrameModel().checkJoints({}, specs);
  assert.deepEqual(joints.map(j => [j.withdrawalCapN, j.bearingCapN]), [[624.9, 610.3], [996, 427.9], [343.7, 396.7]]);
  assert.ok(joints.every(j => j.mode === 'wood_combined' && j.effectiveEmbedMm === 25.4));
  assert.equal(summary.governingJoint, 'pocket_screw');
  assert.ok(Math.abs(summary.minJointSF - 0.860378013334064) < 1e-12);
  console.log('  PASS  mixed joint rows, stock clamping and governing mode');
}

{
  const stand = forge.assembly('Stand').add(Solid.box(60, 10, 40, true, { name: 'foot' }))
    .add(box('ignore', 200), { role: 'keepout' })
    .withMechanismHold({ loadMassKg: 1, pitchRadiusMm: 20, springForceN: 40, frictionMu: 0.5, frictionRadiusMm: 15 })
    .withStability({ partMassKg: { foot: 1 }, loads: [{ massKg: 1, pos: [20, 100, 0] }],
      tippingForceN: 2, heightY: 95, directions: [[0, 0], [-1, 0], [2, 0]],
      footFrictionMu: 0.5, crankTorqueNm: 1, crankRadiusMm: 100 });
  const { stability, mechanismHold } = stand.verify('mechanical');
  assert.deepEqual(stability.cgMm, [10, 50, 0]);
  assert.deepEqual(stability.governingDirection, [1, 0]);
  assert.equal(stability.minTippingSF, 1.96);
  assert.equal(stability.minSlidingSF, 0.98);
  assert.equal(stability.slidingOk, false);
  assert.equal(mechanismHold.holdTorqueNm, 0.3);
  assert.equal(mechanismHold.holdSF, 1.53);
  assert.equal(mechanismHold.holdSfSlick, 1.07);
  const measuredMass = material => forge.assembly('Plate')
    .add(Solid.box(140, 10, 60, false, { name: 'plate', material }))
    .withStability({}).verify('mechanical').stability.totalMassKg;
  assert.equal(measuredMass('steel_a36'), 0.659);
  assert.equal(measuredMass('ASTM A36 Steel'), measuredMass('steel_a36'));
  assert.equal(measuredMass('unlisted'), measuredMass('pla'));
  console.log('  PASS  support, CG, material density, tipping, crank sliding and holding torque');
}

{
  const gear = forge.buildInvoluteGearProfile(gearOpts);
  const rack = forge.buildGearRackProfile(rackOpts);
  if (standalone) assert.deepEqual(standalone.slice(0, 2), [gear, rack]);
  assert.deepEqual(gear.rings[1].slice(-2), [[-1, 4], [1, 4]]);
  assert.equal(gear.gearMeta.pitchDiameterMm, 38.1);
  assert.equal(rack.rackMeta.teeth, 82);
  assert.deepEqual(forge.CrossSection.gearRack(rackOpts).xy, Float64Array.from(rack.rings.flat(2)));
  assert.deepEqual(forge.CrossSection.involuteGear(gearOpts).xy, Float64Array.from(gear.rings.flat(2)));
  assert.throws(() => buildInvoluteGearProfile({ ...gearOpts, boreD: 35 }), /radial wall/);
  const spring = Solid.helicalSpring({ od: 11, wireD: 1, freeLen: 20, totalCoils: 7, activeCoils: 5,
    shearModulusGpa: 80, compressedLen: 8 });
  assert.equal(spring.validate().isManifold, true);
  assert.equal(spring.springMeta.rateNPerMm, 2);
  assert.equal(spring.springMeta.forceAtCompressedN, 24);
  assert.equal(spring.springMeta.coilBind, true);
  assert.equal(Solid.helicalSpring().springMeta.forceAtCompressedN, null);
  console.log('  PASS  keyed gear, length-derived rack, helix and spring load');
}

{
  const bad = { verts: [...triangle.verts, 999, 999, 999, NaN, 0, 0],
    tris: [0, 1, 2, 0, 3, 3, 1, 4, 3, 0, 1, 99, 0, 1, NaN, 0, 1] };
  const glb = forge.exportGLB(bad);
  assert.deepEqual(glb, forge.exportGLB(triangle));
  if (standalone) assert.deepEqual(standalone[2], glb);
  assert.deepEqual(buildSceneManifest(bad, { glbBytes: glb }), buildSceneManifest(triangle));
  assert.throws(() => forge.exportGLB({ ...triangle, tris: [1, 1, 2] }), /non-degenerate/);
  const cube = box('cube', 10);
  assert.equal(forge.render.glbMesh(cube, 0).geometry.vertexCount, 36);
  assert.equal(forge.render.glbMesh(cube, 35).geometry.vertexCount, 24);
  const many = { verts: triangle.verts, tris: new Uint32Array(65538) };
  for (let i = 0; i < many.tris.length; i++) many.tris[i] = i % 3;
  const large = forge.render.glbMesh(many, 0).geometry;
  assert.ok(large.indices instanceof Uint32Array);
  assert.equal(large.indices.at(-1), 65537);
  assert.equal(large.indexComponentType, 5125);
  console.log('  PASS  GLB filtering, manifest parity, split normals and 32-bit indices');
}

{
  const view = [0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 0, 0];
  const oblique = [0, 1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0];
  const folded = { verts: [-5, 0, 0, 5, 0, 0, 0, 5, 0.1, 5, 0, 0, -5, 0, 0, 0, -5, 0.1],
    tris: [0, 1, 2, 3, 4, 5] };
  const panels = forge.render.blueprintEdges(folded, [view, oblique], true);
  assert.deepEqual(panels.map(p => [p.lines.length / 4, p.fill.length / 6]), [[4, 2], [5, 1]]);
  const [fallback] = forge.render.blueprintEdges({ ...folded, tris: [] }, [view], false);
  assert.equal(fallback.lines.length / 4, 12);
  const part = { verts: [-3, -3, 0, 3, -3, 0, 0, 3, 0], tris: [0, 1, 2] };
  const screen = { verts: [-1, -1, 2, 1, -1, 2, 0, 1, 2], tris: [0, 1, 2] };
  const anchors = forge.render.blueprintAnchors([part, screen], [0, 0, 1], 1);
  assert.equal(anchors.size, 1);
  assert.ok(Math.abs(anchors.get(part)[1]) > 1);
  console.log('  PASS  welded wire, panel silhouettes and occlusion by unlabeled parts');
}

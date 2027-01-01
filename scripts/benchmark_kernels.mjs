// Run the same harness against either checkout. Pass the other root as argv[2].
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { checkWasmBudget } from './wasm_budget.mjs';

const root = resolve(process.argv[2] || '.');
const load = path => import(pathToFileURL(resolve(root, path)));
const { createForge } = await load('sdk/index.mjs');
const { build } = await load('examples/08_rack_and_pinion_desk_lift.mjs');
const forge = await createForge();
const kernels = ['poly', 'stiff', 'render'].map(name => {
  const bytes = readFileSync(resolve(root, 'dist/blood_' + name + '.wasm'));
  const mod = new WebAssembly.Module(bytes);
  if (WebAssembly.Module.imports(mod).length) throw new Error(name + ' has imports');
  return { name, bytes: bytes.length, gzip9: gzipSync(bytes, { level: 9 }).length };
});
const gzip9 = kernels.reduce((sum, k) => sum + k.gzip9, 0);
checkWasmBudget(gzip9);

const samples = 11;
const warmups = 4;
const timings = {};
async function bench(label, fn, reps = 1) {
  const times = [];
  for (let s = -warmups; s < samples; s++) {
    const start = performance.now();
    for (let i = 0; i < reps; i++) await fn();
    if (s >= 0) times.push((performance.now() - start) / reps);
  }
  times.sort((a, b) => a - b);
  timings[label] = { medianMs: times[Math.floor(samples / 2)], minMs: times[0], maxMs: times.at(-1), reps };
}

const lift = await build(forge);
const pose = 'lifted';
if (!lift.ok || !(lift.poses[pose]?.sweepSteps >= 2)) throw new Error('Invalid desk lift benchmark fixture');
await bench('liftSweep', () => lift.measurePoseInterferences(pose));
await bench('liftBuild', () => build(forge));

const frame = new forge.FrameModel()
  .addMaterial('cedar', 'cedar_western_red').addSection('lumber_2x4')
  .addNode('A', 0, 0, 0).addNode('B', 0, 1000, 0)
  .defSupport('A', true, true, true, true, true, true)
  .addMember('post', 'A', 'B', 'cedar', 'lumber_2x4')
  .addNodalLoad('B', 'FX', -120);
const solution = frame.solve();
const joints = Array.from({ length: 96 }, (_, i) => ({
  label: 'joint' + i, type: ['wood_screw', 'lag_bolt', 'pocket_screw'][i % 3],
  member: 'post', end: i % 2 ? 'i' : 'j', diaMm: 4.83, embedMm: 35, count: 2 + i % 4,
}));
await bench('wood96', () => frame.checkJoints(solution, joints), 20);

// Retain the original unlisted steel_1018 label to time the fallback lookup,
// and exercise a real catalog material on the same plate.
const stand = (base, material) => forge.assembly('Stand').add(base.withMeta({ name: 'plate', material }))
  .withStability({ loads: [{ massKg: 1, pos: [60, 40, 20] }], footFrictionMu: 0.5,
    tippingForceN: 2, heightY: 50, slidingForceN: 10 })
  .withMechanismHold({ loadMassKg: 0.3, pitchRadiusMm: 15, springForceN: 36,
    frictionMu: 0.4, frictionRadiusMm: 12 });
const plate = forge.Solid.box(140, 10, 60, false);
const assembly = stand(plate, 'steel_1018');
const steel = stand(plate, 'steel_a36');
const round = stand(forge.Solid.cylinder(10, 42, 42, 320), 'steel_1018');
if (!(steel.verify('mechanical').stability.totalMassKg > assembly.verify('mechanical').stability.totalMassKg)) {
  throw new Error('Expected distinct catalog and fallback masses');
}
await bench('standVerify', () => assembly.verify('mechanical'), 250);
await bench('steelStandVerify', () => steel.verify('mechanical'), 250);
await bench('roundStandVerify', () => round.verify('mechanical'), 30);
await bench('gearRackSpring', () => {
  forge.Solid.spurGear({ teeth: 18, dp: 12, width: 12.7, boreD: 6.8 });
  forge.Solid.gearRack({ teeth: 16, dp: 12, width: 10.16, plainEndMm: 8 });
  forge.Solid.helicalSpring({ compressedLen: 14 });
}, 20);
await bench('liftGLB', () => forge.exportGLB(lift), 8);
const scene = forge.assembly('Clearance');
for (let i = 0; i < 12; i++) {
  scene.add(forge.Solid.cylinder(28, 10, 9, 32).translate(i % 4 * 28, 0, Math.floor(i / 4) * 28)
    .withMeta({ name: 'post' + i }), { allowFloating: true });
}
scene.add(forge.Solid.sphere(36, 36, 18).translate(36, 28, 28)
  .withMeta({ name: 'clearance', role: 'keepout' }), { role: 'keepout' });
const report = scene.verify();
await bench('blueprint', () => forge.renderBlueprintPNG(report, {
  view: 'iso', width: 640, height: 480, detail: 'fast', callouts: true,
}));
console.log(JSON.stringify({ node: process.version, platform: process.platform,
  versions: forge.versions, samples, warmups, kernels, gzip9, timings }, null, 2));

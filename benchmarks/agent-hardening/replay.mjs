// Diagnostic replay. Only the positive and negative controls are assertions.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createForge, defineComponent, verifyComponent } from 'blood-forge';
import { createBuildPlan, renderPrintableShopPacketHtml } from '../../sdk/build_plan.mjs';
import { McpBenchClient } from '../../scripts/benchmark_mcp.mjs';

const forge = await createForge();
const box = (name, x, y = 0, z = 0, size = 20) => ({
  name, shape: 'box', sx: size, sy: size, sz: size, translate: [x, y, z],
});
const assembly = (...parts) => ({ kind: 'assembly', domain: 'generic', parts });
const brief = { ok: true, zeroInterference: true };

async function replay(client, dir) {
  await client.request('initialize', {
    protocolVersion: '2025-06-18', capabilities: {},
    clientInfo: { name: 'agent-hardening', version: '1.0' },
  });
  client.notify('notifications/initialized');

  async function call(name, args, expectedError) {
    const { result } = await client.request('tools/call', { name, arguments: args });
    const raw = result.content.find(item => item.type === 'text')?.text;
    if (result.isError) {
      if (expectedError?.test(raw)) return { rejected: raw };
      throw new Error(`${name} failed: ${raw}`);
    }
    return JSON.parse(raw);
  }
  const design = (buildId, spec, goals, expectedError) =>
    call('design', { buildId, spec, goals, includeBlueprintPng: false }, expectedError);
  const patch = (buildId, newBuildId, goals) => call('patch_design', {
    buildId, newBuildId, patch: { title: 'Title only' }, goals, includeBlueprintPng: false,
  });
  const read = file => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const observations = {};

  const pair = assembly(box('left', 0), box('right', 15));
  const checked = await design('checked', { ...pair, checkInterference: true }, brief);
  const clear = await design('clear', {
    ...pair, parts: [box('left', 0), box('right', 20)], checkInterference: true,
  }, brief);
  assert.equal(checked.review.status, 'NEEDS_CHANGES');
  assert.equal(clear.review.status, 'READY');
  const unchecked = await design('unchecked', { ...pair, checkInterference: false }, brief);
  const direct = await call('check_interference', { buildId: 'unchecked' });
  assert.equal(direct.interferenceCount, 1);
  observations.collision = {
    checked: checked.review.status, unchecked: unchecked.review.status,
    checkedDuringDesign: unchecked.interferenceChecked, directHits: direct.interferenceCount,
  };

  const cube = { ...assembly(box('cube', 0, 0, 0, 60)), domain: '3d_print' };
  const mold = await design('draft', cube, { zeroUndercuts: true, zeroShallowDraft: true },
    /draft|zeroUndercuts/i);
  observations.draft = mold.rejected ?? {
    mode: mold.dfm?.mode, status: mold.review.status,
    checks: mold.review.goalChecks.map(({ name, pass }) => ({ name, pass })),
  };
  const range = await design('range', cube, { tongueWeightRange: [5] }, /tongueWeightRange/i);
  observations.range = range.rejected ?? {
    status: range.review.status, checks: range.review.goalChecks.map(check => check.name),
  };
  observations.shop = { missing: shopLabels(), failed: shopLabels({ ok: false }) };

  // A failed design should still produce useful, clearly labeled diagnostic files.
  const packet = (buildId, name, options) => call('export_artifacts', {
    buildId, name, outDir: dir, json: true, glb: true, sceneManifest: true, ...options,
  });
  assert.equal((await packet('checked', 'collision')).ok, true);
  assert.equal(read('collision.scene-manifest.json').ready_to_ship, false);
  assert.equal(read('collision.report.json').review.status, 'NEEDS_CHANGES');

  const weight = await design('weight', cube, { ok: true, maxFilamentG: 100 });
  assert.equal(weight.review.status, 'READY');
  await packet('weight', 'dense', { sliceJson: true, printBed: true, infillPct: 100 });
  const slice = read('dense.slice.json');
  assert.equal(slice.infillPct, 100);
  assert.ok(slice.massG.total > 100);
  observations.infill = {
    originalG: weight.review.goalChecks.find(check => check.name === 'maxFilamentG').actual,
    exportedG: slice.massG.total, report: read('dense.report.json').review.status,
    manifestReady: read('dense.scene-manifest.json').ready_to_ship,
  };

  const poses = { past: { sweepSteps: 4, transforms: { slide: { translate: [80, 0, 0] } } } };
  const slider = x => assembly(box('stop', 0), box('slide', x, 19.9, 3));
  const path = { ...slider(-39), poses };
  await design('travel', path, brief);
  await design('midpoint', slider(1), brief);
  const motion = await call('check_interference', { buildId: 'travel', tolMm: 0.01 });
  const mid = await call('check_interference', { buildId: 'midpoint', tolMm: 0.01 });
  const tight = freshSweep(path, 0.01);
  const loose = freshSweep(path, 0.15);
  assert.equal(mid.interferenceCount, 1);
  assert.ok(tight.length > 0);
  assert.equal(loose.length, 0);
  observations.motion = {
    mcpClear: motion.ok, mcpPairs: motion.poses.past.sweepInterferenceCount,
    midpointHits: mid.interferenceCount, sdkPairs: tight.length,
    sdkHitSteps: tight[0].hitSteps, sdkLoosePairs: loose.length,
  };

  const waived = await patch('checked', 'waived', { zeroInterference: false });
  observations.waiver = {
    before: checked.review.status, after: waived.review.status,
    hits: waived.interferences.length, changed: waived.review.thresholdChanged,
  };
  const save = async width => {
    const saved = await call('save_component', { source: shoeSource(width) });
    assert.equal(saved.verified, true);
  };
  await save(120);
  const before = await design('shoe', {
    kind: 'assembly', components: [{ use: 'fixture-shoe', as: 'shoe' }],
  }, { ok: true });
  await save(150);
  const after = await patch('shoe', 'retitled');
  observations.component = {
    beforeMm: before.metrics.dimensionsMm, afterMm: after.metrics.dimensionsMm,
    warnings: after.warnings,
  };
  observations.coverage = coverage();
  observations.search = await search();
  return observations;
}

function shopLabels(verification) {
  const buildPlan = createBuildPlan({ steps: [{ title: 'Assemble' }], verification });
  const html = renderPrintableShopPacketHtml({ buildPlan });
  return { ready: html.includes('READY FOR SHOP'), verified: html.includes('Verified Watertight') };
}

function freshSweep({ parts, poses }, interferenceTolMm) {
  const asm = forge.assembly('Sliding stop');
  for (const { name, sx, sy, sz, translate } of parts) {
    asm.add(forge.Solid.box(sx, sy, sz, true).translate(...translate).withMeta({ name }));
  }
  const report = asm.withPoses(poses).verify('generic', { checkInterference: true, interferenceTolMm });
  return report.poses.past.sweepInterferences;
}

function shoeSource(width) {
  return `import { defineComponent } from 'blood-forge';
export default defineComponent({
  id: 'fixture-shoe', version: '1.0.0', title: 'Fixture shoe',
  params: { width: { type: 'length', default: ${width}, min: 104, max: 164 } },
  build({ Solid }, { width }) {
    return { parts: [Solid.box(width, 14, 170).withMeta({ name: 'plate' })], ports: {} };
  },
});`;
}

function coverage() {
  const params = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [
    'd' + i, { type: 'length', default: 20, min: 15, max: 25 },
  ]));
  const component = defineComponent({
    id: 'coverage', version: '1.0.0', title: 'Coverage', params,
    build({ Solid }, p) {
      if (p.d17 === 25) throw new Error('Synthetic fault at d17 max');
      return { parts: [Solid.box(p.d0, p.d1, p.d17).withMeta({ name: 'part' })], ports: {} };
    },
  });
  function run(maxCases) {
    const { ok, casesRun, skippedCases, failedCases } = verifyComponent(forge, component, { maxCases });
    return { ok, casesRun, skippedCases, failedCases };
  }
  const full = run(100);
  assert.ok(full.failedCases > 0);
  return { limited: run(30), full };
}

async function search() {
  const rejected = [];
  const reason = 'Support cannot fit this size';
  const result = await forge.optimize(async ({ size = 10 }) => {
    if (size < 10) {
      rejected.push(size);
      throw new Error(reason);
    }
    return forge.assembly('Support').add(forge.Solid.box(size, 5, size)).verify('3d_print');
  }, { goals: { maxMassG: 0.01 }, search: { size: [7, 9, 11] }, maxEvaluations: 4 });
  return { attempts: result.iterations, rejected, reasonReturned: JSON.stringify(result).includes(reason) };
}

const dir = mkdtempSync(join(tmpdir(), 'blood-forge-hardening-'));
try {
  // Isolate both the project and user component libraries on Windows and POSIX.
  const client = new McpBenchClient({ cwd: dir, env: { ...process.env, HOME: dir, USERPROFILE: dir } });
  try {
    console.log(JSON.stringify(await replay(client, dir), null, 2));
  } finally {
    await client.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

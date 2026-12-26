// End-to-end verification of all 5 flagship physical-world recipes on shaken Blood WASM kernels.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createForge } from '../sdk/index.mjs';
import * as r1 from '../examples/01_plastic_enclosure.mjs';
import * as r2 from '../examples/02_cement_water_feature.mjs';
import * as r3 from '../examples/03_cedar_planter.mjs';
import * as r4 from '../examples/04_workshop_bench.mjs';
import * as r5 from '../examples/05_trailer_frame.mjs';

const forge = await createForge();
const recipes = [r1, r2, r3, r4, r5];
const tmp = mkdtempSync(join(tmpdir(), 'bf-verify-'));

try {
  for (const mod of recipes) {
    const t0 = performance.now();
    const res = await mod.build(forge);
    const ms = (performance.now() - t0).toFixed(1);
    console.log(`\n=== ${mod.meta.title} (${ms} ms) ===`);
    console.log('  ok:', res.ok, 'warnings:', res.warnings);
    console.log('  metrics:', JSON.stringify(res.metrics));

    // Check every solid is strictly watertight manifold & non-empty
    assert.ok(res.parts.length > 0, `${mod.meta.id}: no parts`);
    for (const p of res.parts) {
      const rep = p.solid.validate();
      assert.ok(rep.isManifold, `${mod.meta.id}/${p.solid.name}: NOT watertight (open=${rep.openEdges}, nm=${rep.nonManifoldEdges})`);
      assert.ok(rep.volumeMm3 > 0, `${mod.meta.id}/${p.solid.name}: non-positive volume ${rep.volumeMm3}`);
    }

    // Validate binary STL on first export part
    const stlPart = res.exportParts[0];
    const stl = stlPart.toBinarySTL();
    const triCount = stlPart.tris.length / 3;
    assert.equal(stl.byteLength, 84 + triCount * 50, `${mod.meta.id}: invalid STL length`);
    assert.equal(new DataView(stl.buffer, stl.byteOffset, stl.byteLength).getUint32(80, true), triCount);

    // Validate 3MF ZIP + XML structure via Python zipfile & ElementTree
    const mfBytes = forge.export3MF(res.exportParts, mod.meta.title);
    const mfPath = join(tmp, `${mod.meta.id}.3mf`);
    writeFileSync(mfPath, mfBytes);
    execFileSync('python3', ['-c', `
import zipfile, xml.etree.ElementTree as ET, sys
with zipfile.ZipFile(sys.argv[1]) as z:
    names = z.namelist()
    assert '[Content_Types].xml' in names and '_rels/.rels' in names and '3D/3dmodel.model' in names
    for n in names:
        ET.fromstring(z.read(n))
`, mfPath]);

    assert.ok(res.ok, `${mod.meta.id}: reported ok=false (${res.warnings.join('; ')})`);
  }

  // Domain-specific invariants
  const trailer = await r5.build(forge);
  assert.ok(trailer.balance.inSafeBand, `trailer tongue weight ${trailer.balance.tongueWeightPct}% outside 10-15%`);
  assert.ok(trailer.fea.summary.minSafetyFactor >= 1.5, `trailer SF=${trailer.fea.summary.minSafetyFactor} < 1.5`);

  const bench = await r4.build(forge);
  assert.ok(bench.fea.summary.minSafetyFactor >= 1.5, `bench SF=${bench.fea.summary.minSafetyFactor} < 1.5`);

  const planter = await r3.build(forge);
  assert.ok(planter.cutList.sticksUsed >= 1);

  console.log('\nALL 5/5 FLAGSHIP RECIPES VERIFIED (watertight + STL + 3MF + FEA + balance + cut-list)');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

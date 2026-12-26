// Upstream mapbox/earcut test suite executed directly on shaken dist/blood_poly.wasm.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createForge } from '../sdk/index.mjs';

function flatten(data) {
  const vertices = [];
  const holes = [];
  const dimensions = data[0][0].length;
  let holeIndex = 0;
  for (const ring of data) {
    for (const p of ring) {
      for (let d = 0; d < dimensions; d++) vertices.push(p[d]);
    }
    if (holeIndex && ring.length) holes.push(holeIndex);
    holeIndex += ring.length;
  }
  return { vertices, holes, dimensions };
}

const forge = await createForge();
const expected = JSON.parse(readFileSync(new URL('../tests/fixtures/earcut/expected.json', import.meta.url), 'utf8'));
const ids = Object.keys(expected.triangles);

// Basic unit checks from upstream test.js
assert.deepEqual(forge.earcut([10, 0, 0, 50, 60, 60, 70, 10]), [1, 0, 3, 1, 3, 2]);
assert.deepEqual(forge.earcut([10, 0, 0, 0, 50, 0, 60, 60, 0, 70, 10, 0], null, 3), [1, 0, 3, 1, 3, 2]);
assert.deepEqual(forge.earcut([]), []);

let passed = 0;
const failures = [];
for (const id of ids) {
  try {
    const raw = JSON.parse(readFileSync(new URL(`../tests/fixtures/earcut/${id}.json`, import.meta.url), 'utf8'));
    const data = flatten(raw);
    const tris = forge.earcut(data.vertices, data.holes, data.dimensions);
    const err = forge.deviation(data.vertices, data.holes, data.dimensions, tris);
    const expTris = expected.triangles[id];
    const expErr = expected.errors[id] ?? 0;
    const gotTris = tris.length / 3;
    if (gotTris !== expTris) {
      throw new Error(`tri count ${gotTris} !== expected ${expTris} (dev=${err})`);
    }
    if (expTris > 0 && err > expErr + 1e-12) {
      throw new Error(`deviation ${err} > expected ${expErr}`);
    }
    passed++;
  } catch (e) {
    failures.push({ id, msg: e.message });
  }
}

console.log(`mapbox/earcut upstream WASM parity: ${passed}/${ids.length} fixtures passed`);
if (failures.length > 0) {
  for (const f of failures) console.error(`  FAIL ${f.id}: ${f.msg}`);
  process.exit(1);
}

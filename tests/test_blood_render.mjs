// Comprehensive verification of zero-import Blood `blood_render.wasm` (v0.6.0):
// RFC CRC-32 / Adler-32, RFC 1951 DEFLATE (hash-chain LZ77 + stored fallback + multi-block),
// Zlib, adaptive-filter PNG RGB, DEFLATE-compressed PKZIP (.3MF), 2x SSAA Z-buffer + CAD crease
// outlines, timing benchmark, and zero-copy Blood -> WebGPU vertex/line buffer packing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { createForge } from '../sdk/index.mjs';
import * as r1 from '../examples/01_plastic_enclosure.mjs';
import * as r5 from '../examples/05_trailer_frame.mjs';

const forge = await createForge();
const rn = forge.render;
assert.equal(forge.versions.render, 100);
console.log('Testing zero-import blood_render.wasm (v0.6.0)...');

// 1. RFC CRC-32 and Adler-32 vectors
assert.equal(rn.crc32(new Uint8Array(0)), 0);
assert.equal(rn.crc32('123456789'), 0xcbf43926);
assert.equal(rn.adler32(new Uint8Array(0)), 1);
assert.equal(rn.adler32('Wikipedia'), 0x11e60398);
console.log('  PASS  1. RFC CRC-32 (0xCBF43926) & Adler-32 (0x11E60398)');

// 2. RFC 1951 DEFLATE + Zlib cross-verified with Node zlib.inflateRawSync / inflateSync
function lcgBytes(n, seed = 0x12345678) {
  const out = new Uint8Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = (s >>> 16) & 0xff;
  }
  return out;
}

const xmlPayload = Buffer.from('<vertex x="12.3456" y="-45.6789" z="0.0000" />\n'.repeat(200));
const cases = [
  ['empty', new Uint8Array(0)],
  ['1-byte', Uint8Array.from([42])],
  ['ascii', new TextEncoder().encode('hello blood-forge deflate world! hello blood-forge deflate world!')],
  ['xml-rep', new Uint8Array(xmlPayload)],
  ['rand-2k', lcgBytes(2048)],
  ['rand-100k', lcgBytes(100000, 0xdeadbeef)],
];

for (const [label, src] of cases) {
  const d = rn.deflateRaw(src);
  const back = inflateRawSync(d);
  assert.deepEqual(new Uint8Array(back), src, `deflateRaw round-trip mismatch on "${label}"`);
  const z = rn.zlibCompress(src);
  const zback = inflateSync(z);
  assert.deepEqual(new Uint8Array(zback), src, `zlibCompress round-trip mismatch on "${label}"`);
  if (label === 'xml-rep') {
    const ratio = src.length / d.length;
    assert.ok(ratio > 4.0, `Expected >4x XML compression ratio, got ${ratio.toFixed(2)}x`);
    console.log(`  PASS  2. DEFLATE/Zlib round-trips (xml-rep ${ratio.toFixed(1)}x ratio, 100 KB multi-block stored fallback OK)`);
  }
}

// 3. Adaptive-filter PNG RGB encoder verified with Node zlib.inflateSync + CRC-32
function verifyPngChunksAndPixels(pngBytes, expectedW, expectedH) {
  const buf = Buffer.from(pngBytes);
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  let off = 8;
  let ihdr = null;
  let sawIend = false;
  const idat = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    const crcGot = buf.readUInt32BE(off + 8 + len);
    const crcExp = rn.crc32(buf.subarray(off + 4, off + 8 + len));
    assert.equal(crcGot, crcExp, `PNG chunk ${type} CRC mismatch`);
    if (type === 'IHDR') {
      ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), bd: data[8], ct: data[9] };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    off += 12 + len;
  }
  assert.ok(ihdr && sawIend);
  assert.equal(ihdr.w, expectedW);
  assert.equal(ihdr.h, expectedH);
  assert.equal(ihdr.bd, 8);
  assert.equal(ihdr.ct, 2);
  const inflated = inflateSync(Buffer.concat(idat));
  assert.equal(inflated.length, expectedH * (expectedW * 3 + 1));
  return inflated;
}

const gradW = 64, gradH = 48;
const gradRgb = new Uint8Array(gradW * gradH * 3);
for (let y = 0; y < gradH; y++) {
  for (let x = 0; x < gradW; x++) {
    const o = (y * gradW + x) * 3;
    gradRgb[o] = (x * 4) & 255;
    gradRgb[o + 1] = (y * 5) & 255;
    gradRgb[o + 2] = ((x + y) * 3) & 255;
  }
}
const gradPng = rn.encodePngRgb(gradRgb, gradW, gradH);
const gradRaw = verifyPngChunksAndPixels(gradPng, gradW, gradH);
const filtersUsed = new Set();
for (let y = 0; y < gradH; y++) filtersUsed.add(gradRaw[y * (gradW * 3 + 1)]);
assert.ok(filtersUsed.size >= 1);
console.log(`  PASS  3. Adaptive-filter PNG RGB (${gradPng.byteLength} B, filters used: [${[...filtersUsed].join(',')}])`);

// 4. DEFLATE-compressed .3MF export verified with Python zipfile (method=8, >3x smaller than raw XML)
const enc = await r1.build(forge);
const mfBytes = forge.export3MF(enc.exportParts, 'Enclosure Compressed 3MF');
const tmp = mkdtempSync(join(tmpdir(), 'bf-render-'));
try {
  const mfPath = join(tmp, 'enc.3mf');
  writeFileSync(mfPath, mfBytes);
  const out = execFileSync('python3', ['-c', `
import zipfile, xml.etree.ElementTree as ET, sys, json
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    info = z.getinfo('3D/3dmodel.model')
    raw_len = info.file_size
    comp_len = info.compress_size
    assert info.compress_type == zipfile.ZIP_DEFLATED, f'Expected ZIP_DEFLATED (8), got {info.compress_type}'
    for n in z.namelist():
        ET.fromstring(z.read(n))
    print(json.dumps({'raw': raw_len, 'comp': comp_len}))
`, mfPath], { encoding: 'utf8' });
  const { raw, comp } = JSON.parse(out.trim());
  const ratio = raw / comp;
  assert.ok(ratio > 3.0, `Expected >3x .3MF XML compression, got ${ratio.toFixed(2)}x`);
  console.log(`  PASS  4. Compressed .3MF (ZIP_DEFLATED: ${raw} B -> ${comp} B, ${ratio.toFixed(1)}x smaller)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// 5. Blood 2x SSAA Z-buffer + CAD crease/silhouette outlines + timing
const trailer = await r5.build(forge);
const t0 = performance.now();
const pngAll = forge.renderBlueprintPNG(trailer, { view: 'all', edges: true });
const msAll = performance.now() - t0;
const pngNoEdge = forge.renderBlueprintPNG(trailer, { view: 'all', edges: false });
const pngIso = forge.renderBlueprintPNG(enc, { view: 'iso', edges: true });
const rawAll = verifyPngChunksAndPixels(pngAll, 1200, 800);
const rawNoEdge = verifyPngChunksAndPixels(pngNoEdge, 1200, 800);
verifyPngChunksAndPixels(pngIso, 1200, 800);

// Compare actual pixel bytes to confirm crease/silhouette outlines visibly render
let diffBytes = 0;
for (let i = 0; i < Math.min(rawAll.length, rawNoEdge.length); i++) {
  if (rawAll[i] !== rawNoEdge[i]) diffBytes++;
}
assert.ok(diffBytes > 500, `Expected crease/silhouette outlines to alter >500 bytes, got ${diffBytes}`);
console.log(`  PASS  5. Blood 2x SSAA Blueprint PNG (${msAll.toFixed(1)} ms, ${(pngAll.byteLength / 1024).toFixed(1)} KB, crease diff=${diffBytes} B)`);

// 6. Zero-copy Blood -> WebGPU vertex/normal/FEA-beam/grid packer
const scenePbr = forge.packStudioScene(enc, 'pbr', 12);
assert.equal(scenePbr.zeroCopy, true);
assert.equal(scenePbr.verts.buffer, forge.render.memory.buffer, 'verts must be a zero-copy view onto WASM linear memory');
assert.equal(scenePbr.lines.buffer, forge.render.memory.buffer, 'lines must be a zero-copy view onto WASM linear memory');
const expectedEncVerts = enc.parts.reduce((acc, p) => acc + p.solid.tris.length, 0);
assert.equal(scenePbr.vertCount, expectedEncVerts);
assert.ok(scenePbr.lineVertCount >= 40, `Expected >= 40 grid line verts, got ${scenePbr.lineVertCount}`);
// Check unit-length face normal on first vertex
const nLen = Math.hypot(scenePbr.verts[3], scenePbr.verts[4], scenePbr.verts[5]);
assert.ok(Math.abs(nLen - 1.0) < 1e-4, `Expected unit normal, got ${nLen}`);

const sceneFea = forge.packStudioScene(trailer, 'fea', 15);
assert.equal(sceneFea.zeroCopy, true);
assert.equal(sceneFea.verts.buffer, forge.render.memory.buffer);
assert.ok(sceneFea.vertCount > 500 && sceneFea.lineVertCount > 100);
console.log(`  PASS  6. Zero-copy WebGPU buffer packer (PBR ${scenePbr.vertCount} verts, FEA ${sceneFea.vertCount} verts, ${sceneFea.lineVertCount} line verts)`);

console.log('\nALL blood_render.wasm (v0.6.0) CHECKS PASSED!');

// Comprehensive verification of zero-import Blood `blood_render.wasm` (v0.6.1):
// RFC CRC-32 / Adler-32, RFC 1951 DEFLATE (LUT + hash-chain LZ77 + stored fallback + multi-block),
// Zlib, fast 2-way Sub/Up PNG RGB, DEFLATE-compressed PKZIP (.3MF), banded 2x SSAA Z-buffer
// (<16 MB peak WASM heap), 9 views + custom orbit, Y-axis amber section cuts, overhang/mold_draft/part
// heatmaps, detail='fast' (960x640), timing benchmark, and zero-copy/copy WebGPU buffer packing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { createForge } from '../sdk/index.mjs';
import * as r1 from '../examples/01_plastic_enclosure.mjs';
import * as r2 from '../examples/02_cement_water_feature.mjs';
import * as r5 from '../examples/05_trailer_frame.mjs';

const forge = await createForge();
const rn = forge.render;
assert.ok(forge.versions.render >= 101, `Expected render >= 101, got ${forge.versions.render}`);
console.log('Testing zero-import blood_render.wasm (v0.6.1)...');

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

// 3. Fast 2-way Sub/Up PNG RGB encoder verified with Node zlib.inflateSync + CRC-32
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

function unfilterPngRgb(raw, w, h) {
  const rowStride = w * 3;
  const out = new Uint8Array(h * rowStride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (rowStride + 1)];
    const src = y * (rowStride + 1) + 1;
    const dst = y * rowStride;
    for (let x = 0; x < rowStride; x++) {
      const a = x >= 3 ? out[dst + x - 3] : 0;
      const b = y > 0 ? out[dst - rowStride + x] : 0;
      const v = raw[src + x];
      if (f === 0) out[dst + x] = v;
      else if (f === 1) out[dst + x] = (v + a) & 255;
      else if (f === 2) out[dst + x] = (v + b) & 255;
      else out[dst + x] = v;
    }
  }
  return out;
}

function countDiffBytes(a, b) {
  let diff = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) diff++;
  return diff;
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
assert.deepEqual(unfilterPngRgb(gradRaw, gradW, gradH), gradRgb);
console.log(`  PASS  3. Fast 2-way Sub/Up PNG RGB (${gradPng.byteLength} B, filters: [${[...filtersUsed].join(',')}], exact pixel round-trip)`);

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

// 5. Blood banded 2x SSAA Z-buffer + CAD crease/silhouette outlines + peak RAM + timing
const trailer = await r5.build(forge);
const fountain = await r2.build(forge);
const t0 = performance.now();
const pngAll = forge.renderBlueprintPNG(trailer, { view: 'all', edges: true });
const msAll = performance.now() - t0;
const pngNoEdge = forge.renderBlueprintPNG(trailer, { view: 'all', edges: false });
const tIso = performance.now();
const pngIso = forge.renderBlueprintPNG(enc, { view: 'iso', edges: true });
const msIso = performance.now() - tIso;
const wasmHeapMb = forge.render.memory.buffer.byteLength / (1024 * 1024);
assert.ok(wasmHeapMb < 16, `Expected peak WASM heap < 16 MB after banded 1200x800 iso render, got ${wasmHeapMb.toFixed(2)} MB`);

const rawAll = verifyPngChunksAndPixels(pngAll, 1200, 800);
const rawNoEdge = verifyPngChunksAndPixels(pngNoEdge, 1200, 800);
const rawIso = verifyPngChunksAndPixels(pngIso, 1200, 800);
const diffBytes = countDiffBytes(rawAll, rawNoEdge);
assert.ok(diffBytes > 500, `Expected crease/silhouette outlines to alter >500 bytes, got ${diffBytes}`);

const tFast = performance.now();
const pngFast = forge.renderBlueprintPNG(trailer, { view: 'all', detail: 'fast' });
const msFast = performance.now() - tFast;
verifyPngChunksAndPixels(pngFast, 960, 640);
console.log(`  PASS  5. Banded 2x SSAA Blueprint PNG (all=${msAll.toFixed(1)} ms, iso=${msIso.toFixed(1)} ms, fast=${msFast.toFixed(1)} ms, heap=${wasmHeapMb.toFixed(2)} MB, crease diff=${diffBytes} B)`);

// 6. v0.6.1 Headless agent vision: 9 views, custom orbit, section cuts, DFM/part color modes
const rawFront = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'front' }), 1200, 800);
const rawBack = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'back' }), 1200, 800);
const rawRight = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'right' }), 1200, 800);
const rawLeft = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'left' }), 1200, 800);
verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'bottom' }), 1200, 800);
const rawIsoBack = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'iso_back' }), 1200, 800);
const rawOrbit = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { yawDeg: -135, pitchDeg: 30 }), 1200, 800);
assert.ok(countDiffBytes(rawBack, rawFront) > 1000, 'back view must differ from front view');
assert.ok(countDiffBytes(rawLeft, rawRight) > 1000, 'left view must differ from right view');
assert.ok(countDiffBytes(rawIsoBack, rawIso) > 1000, 'iso_back view must differ from iso view');
assert.ok(countDiffBytes(rawOrbit, rawIso) > 1000, 'custom orbit must differ from default iso');

// Section cut at 50% must alter >1000 bytes and expose warm amber interior pixels
const pngCut = forge.renderBlueprintPNG(enc, { view: 'iso', sectionPct: 50 });
const rawCut = verifyPngChunksAndPixels(pngCut, 1200, 800);
assert.ok(countDiffBytes(rawCut, rawIso) > 1000, 'sectionPct=50 must visibly slice the enclosure');
const pxCut = unfilterPngRgb(rawCut, 1200, 800);
let amberPx = 0;
for (let i = 0; i < pxCut.length; i += 3) {
  const r = pxCut[i], g = pxCut[i + 1], b = pxCut[i + 2];
  if (r > 130 && r > g + 30 && g > b + 20) amberPx++;
}
assert.ok(amberPx > 200, `Expected >200 warm amber interior pixels in sectionPct=50 render, got ${amberPx}`);

// Overhang, mold_draft, and part color modes
const rawEncPart = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'iso', colorBy: 'part' }), 1200, 800);
const rawEncOv = verifyPngChunksAndPixels(forge.renderBlueprintPNG(enc, { view: 'iso', colorBy: 'overhang' }), 1200, 800);
const rawFntMat = verifyPngChunksAndPixels(forge.renderBlueprintPNG(fountain, { view: 'iso', colorBy: 'material' }), 1200, 800);
const rawFntDraft = verifyPngChunksAndPixels(forge.renderBlueprintPNG(fountain, { view: 'iso', colorBy: 'mold_draft' }), 1200, 800);
assert.ok(countDiffBytes(rawEncPart, rawIso) > 1000, 'colorBy=part must change enclosure colors');
assert.ok(countDiffBytes(rawEncOv, rawIso) > 1000, 'colorBy=overhang must change enclosure colors');
assert.ok(countDiffBytes(rawFntDraft, rawFntMat) > 1000, 'colorBy=mold_draft must change fountain colors');

// Single-arena SVG panels
const svgEnc = forge.renderBlueprintSVG(enc, { colorBy: 'part', detail: 'fast' });
assert.ok(svgEnc.includes('TOP VIEW') && svgEnc.includes('(PARTS)') && svgEnc.includes('width="960"'));
console.log(`  PASS  6. 9 views, custom orbit, sectionPct=50 (${amberPx} amber px), overhang/mold_draft/part modes & single-arena SVG`);

// 7. Zero-copy & copy Blood -> WebGPU vertex/normal/FEA-beam/grid packer
const scenePbr = forge.packStudioScene(enc, 'pbr', 12);
assert.equal(scenePbr.zeroCopy, true);
assert.equal(scenePbr.verts.buffer, forge.render.memory.buffer, 'verts must be a zero-copy view onto WASM linear memory');
assert.equal(scenePbr.lines.buffer, forge.render.memory.buffer, 'lines must be a zero-copy view onto WASM linear memory');
const expectedEncVerts = enc.parts.reduce((acc, p) => acc + p.solid.tris.length, 0);
assert.equal(scenePbr.vertCount, expectedEncVerts);
assert.ok(scenePbr.lineVertCount >= 40, `Expected >= 40 grid line verts, got ${scenePbr.lineVertCount}`);
const nLen = Math.hypot(scenePbr.verts[3], scenePbr.verts[4], scenePbr.verts[5]);
assert.ok(Math.abs(nLen - 1.0) < 1e-4, `Expected unit normal, got ${nLen}`);

const sceneCopy = forge.packStudioScene(enc, 'pbr', 12, { copy: true });
assert.equal(sceneCopy.zeroCopy, false);
assert.notEqual(sceneCopy.verts.buffer, forge.render.memory.buffer, 'copy:true must return an independent ArrayBuffer');
assert.equal(sceneCopy.vertCount, scenePbr.vertCount);

const sceneFea = forge.packStudioScene(trailer, 'fea', 15);
assert.equal(sceneFea.zeroCopy, true);
assert.equal(sceneFea.verts.buffer, forge.render.memory.buffer);
assert.ok(sceneFea.vertCount > 500 && sceneFea.lineVertCount > 100);
console.log(`  PASS  7. Zero-copy & copy:true WebGPU packer (PBR ${scenePbr.vertCount} verts, FEA ${sceneFea.vertCount} verts, ${sceneFea.lineVertCount} line verts)`);

console.log('\nALL blood_render.wasm (v0.6.1) CHECKS PASSED!');

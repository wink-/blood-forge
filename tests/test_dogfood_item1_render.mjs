// 5 end-to-end dogfood tests for Item #1 (`blood_render.wasm` v0.6.1):
//   1. Headless multi-view & rear/side cutout inspection loop via stdio MCP
//   2. Headless DFM heatmap audit & repair loop (mold_draft + cross-domain lazy DFM)
//   3. 360° orbit sweep, underside view, extreme canvas sizes & clipping edge cases
//   4. 30-iteration long-session memory ceiling (<16 MB), edges latency & copy:true safety
//   5. Multi-domain compressed .3MF integrity (incl. >200 KB XML) + full CLI vision flags
// Zero Pillow dependency (uses pure Node + Python stdlib zipfile/ET).
// Optional `--save-dir <dir>` writes key dogfood PNGs for manual visual inspection.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../sdk/version.mjs';
import { inflateSync } from 'node:zlib';
import { createForge } from '../sdk/index.mjs';
import * as r1 from '../examples/01_plastic_enclosure.mjs';
import * as r2 from '../examples/02_cement_water_feature.mjs';
import * as r3 from '../examples/03_cedar_planter.mjs';
import * as r4 from '../examples/04_workshop_bench.mjs';
import * as r5 from '../examples/05_trailer_frame.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MCP_BIN = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const CLI_BIN = resolve(ROOT, 'bin/blood-forge.mjs');

const saveDirIdx = process.argv.indexOf('--save-dir');
const SAVE_DIR = saveDirIdx >= 0 && process.argv[saveDirIdx + 1] ? resolve(process.argv[saveDirIdx + 1]) : null;
if (SAVE_DIR) mkdirSync(SAVE_DIR, { recursive: true });

function savePng(name, bytes) {
  if (SAVE_DIR) writeFileSync(resolve(SAVE_DIR, name), bytes);
}

const forge = await createForge();
const rn = forge.render;

function decodeAndVerifyPng(pngBytes, expectedW, expectedH) {
  const buf = Buffer.from(pngBytes);
  assert.ok(buf.length > 48, 'PNG must be non-empty');
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
  let off = 8;
  let ihdr = null;
  let sawIend = false;
  const idat = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    assert.ok(off + 12 + len <= buf.length, `Truncated PNG chunk ${type}`);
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
  assert.ok(ihdr && sawIend, 'PNG missing IHDR or IEND');
  if (expectedW !== null) assert.equal(ihdr.w, expectedW, `Expected width ${expectedW}, got ${ihdr.w}`);
  if (expectedH !== null) assert.equal(ihdr.h, expectedH, `Expected height ${expectedH}, got ${ihdr.h}`);
  assert.equal(ihdr.bd, 8);
  assert.equal(ihdr.ct, 2);

  const raw = inflateSync(Buffer.concat(idat));
  const rowStride = ihdr.w * 3;
  assert.equal(raw.length, ihdr.h * (rowStride + 1), 'Inflated scanline length mismatch');

  const rgb = new Uint8Array(ihdr.h * rowStride);
  for (let y = 0; y < ihdr.h; y++) {
    const f = raw[y * (rowStride + 1)];
    const src = y * (rowStride + 1) + 1;
    const dst = y * rowStride;
    for (let x = 0; x < rowStride; x++) {
      const a = x >= 3 ? rgb[dst + x - 3] : 0;
      const b = y > 0 ? rgb[dst - rowStride + x] : 0;
      const v = raw[src + x];
      if (f === 0) rgb[dst + x] = v;
      else if (f === 1) rgb[dst + x] = (v + a) & 255;
      else if (f === 2) rgb[dst + x] = (v + b) & 255;
      else if (f === 3) rgb[dst + x] = (v + ((a + b) >> 1)) & 255;
      else {
        const c = (y > 0 && x >= 3) ? rgb[dst - rowStride + x - 3] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        rgb[dst + x] = (v + pr) & 255;
      }
    }
  }
  return { w: ihdr.w, h: ihdr.h, raw, rgb };
}

function countDiffBytes(a, b) {
  let diff = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) diff++;
  return diff;
}

function countUniqueColors(rgb, cap = 25) {
  const s = new Set();
  const step = Math.max(3, Math.floor(rgb.length / 30000) * 3);
  for (let i = 0; i < rgb.length; i += step) {
    s.add((rgb[i] << 16) | (rgb[i + 1] << 8) | rgb[i + 2]);
    if (s.size >= cap) break;
  }
  return s.size;
}

function countAmberPx(rgb) {
  let n = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    if (r > 130 && r > g + 30 && g > b + 20) n++;
  }
  return n;
}

function countColorClass(rgb) {
  let green = 0, magenta = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    if (g > 110 && g > r + 40 && g > b + 15) green++;
    else if (r > 120 && b > 100 && r > g + 40 && b > g + 40) magenta++;
  }
  return { green, magenta };
}

class McpClient {
  constructor() {
    this.proc = spawn(process.execPath, [MCP_BIN], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
    this.proc.stderr.on('data', (c) => { this.stderr += c.toString('utf8'); });
    this.rl = readline.createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.rl.on('line', (line) => {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(`RPC error ${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
      }
    });
  }
  req(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  async close() {
    this.proc.stdin.end();
    await new Promise((res) => this.proc.once('exit', res));
    this.rl.close();
  }
}

console.log('Running 5 Item #1 (blood_render.wasm v0.6.1) dogfood tests...');

// ---------------------------------------------------------------------------
// Dogfood Test 1: Headless multi-view & rear/side cutout inspection via MCP
// ---------------------------------------------------------------------------
{
  const mcp = new McpClient();
  try {
    const init = await mcp.req('initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.serverInfo.version, VERSION);

    const encSpec = {
      kind: 'enclosure',
      title: 'Dogfood 4-Face Case',
      length: 115,
      width: 78,
      height: 38,
      mountingEars: true,
      bossScrew: 'M3',
      cutouts: [
        { face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 5, r: 1.5 },
        { face: 'back', type: 'rect', x: -18, y: 14, w: 16, h: 14 },
        { face: 'back', type: 'circle', x: 22, y: 16, r: 6 },
        { face: 'left', type: 'slot', x: -10, y: 18, len: 18, width: 3.5 },
        { face: 'left', type: 'slot', x: 14, y: 18, len: 18, width: 3.5 },
        { face: 'right', type: 'rect', x: 0, y: 15, w: 14, h: 10 },
      ],
    };
    const dRes = await mcp.req('tools/call', {
      name: 'design',
      arguments: { spec: encSpec, buildId: 'df1_enc', detail: 'fast' },
    });
    const dJson = JSON.parse(dRes.content[0].text);
    assert.equal(dJson.ok, true, `Expected ok=true, got warnings=${JSON.stringify(dJson.warnings)}`);
    assert.equal(dJson.interferences.length, 0, 'Expected 0 interferences on 4-face enclosure');
    decodeAndVerifyPng(Buffer.from(dRes.content[1].data, 'base64'), 960, 640);

    const vBack = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df1_enc', section: 'view', view: 'back', colorBy: 'part', detail: 'fast' },
    });
    const backBytes = Buffer.from(vBack.content[0].data, 'base64');
    const backDec = decodeAndVerifyPng(backBytes, 960, 640);
    savePng('df1_back_parts.png', backBytes);

    const vFront = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df1_enc', section: 'view', view: 'front', colorBy: 'part', detail: 'fast' },
    });
    const frontDec = decodeAndVerifyPng(Buffer.from(vFront.content[0].data, 'base64'), 960, 640);
    assert.ok(countDiffBytes(backDec.rgb, frontDec.rgb) > 2000, 'back cutout face must differ from front cutout face');

    const vLeft = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df1_enc', section: 'view', view: 'left', detail: 'fast' },
    });
    const leftBytes = Buffer.from(vLeft.content[0].data, 'base64');
    const leftDec = decodeAndVerifyPng(leftBytes, 960, 640);
    savePng('df1_left.png', leftBytes);

    const vRight = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df1_enc', section: 'view', view: 'right', detail: 'fast' },
    });
    const rightDec = decodeAndVerifyPng(Buffer.from(vRight.content[0].data, 'base64'), 960, 640);
    assert.ok(countDiffBytes(leftDec.rgb, rightDec.rgb) > 2000, 'left vent-slot face must differ from right switch face');

    const vIsoBackCut = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df1_enc', section: 'view', view: 'iso_back', sectionPct: 55 },
    });
    const isoCutBytes = Buffer.from(vIsoBackCut.content[0].data, 'base64');
    const isoCutDec = decodeAndVerifyPng(isoCutBytes, 1200, 800);
    const amber = countAmberPx(isoCutDec.rgb);
    assert.ok(amber > 200, `Expected >200 warm amber interior pixels on iso_back cut 55%, got ${amber}`);
    savePng('df1_iso_back_cut55.png', isoCutBytes);
    console.log(`  PASS  1. MCP 4-face cutout inspection loop (back!=front, left!=right, iso_back cut amber=${amber} px)`);
  } finally {
    await mcp.close();
  }
}

// ---------------------------------------------------------------------------
// Dogfood Test 2: Headless DFM heatmap audit & repair + cross-domain lazy DFM
// ---------------------------------------------------------------------------
{
  const badFnt = forge.design({ kind: 'fountain', basinRadius: 200, draftDeg: 1 });
  const goodFnt = forge.design(forge.patchSpec(badFnt.spec, { draftDeg: 8 }));
  const badPng = forge.renderBlueprintPNG(badFnt, { view: 'iso', colorBy: 'mold_draft' });
  const goodPng = forge.renderBlueprintPNG(goodFnt, { view: 'iso', colorBy: 'mold_draft' });
  savePng('df2_fountain_bad_draft.png', badPng);
  savePng('df2_fountain_good_draft.png', goodPng);

  const badDec = decodeAndVerifyPng(badPng, 1200, 800);
  const goodDec = decodeAndVerifyPng(goodPng, 1200, 800);
  const draftDiff = countDiffBytes(badDec.rgb, goodDec.rgb);
  assert.ok(draftDiff > 2000, `Expected draft repair 1°->8° to alter >2000 bytes, got ${draftDiff}`);
  const badCls = countColorClass(badDec.rgb);
  const goodCls = countColorClass(goodDec.rgb);
  assert.ok(
    goodCls.green > badCls.green || goodCls.magenta < badCls.magenta,
    `Expected draftDeg=8 to improve safe-green or undercut-magenta pixels: 1°=${JSON.stringify(badCls)} 8°=${JSON.stringify(goodCls)}`,
  );

  // Cross-domain lazy DFM: wood build with overhang, 3d_print build with mold_draft
  const planter = await r3.build(forge);
  const plMat = decodeAndVerifyPng(forge.renderBlueprintPNG(planter, { view: 'iso', colorBy: 'material' }), 1200, 800);
  const plOv = decodeAndVerifyPng(forge.renderBlueprintPNG(planter, { view: 'iso', colorBy: 'overhang' }), 1200, 800);
  const plDiff = countDiffBytes(plMat.rgb, plOv.rgb);
  assert.ok(plDiff > 1000, `Lazy overhang DFM on wood planter must differ from material (>1000 B), got ${plDiff}`);
  assert.ok(countUniqueColors(plOv.rgb) >= 20, 'Lazy overhang DFM must render non-uniform shaded risk coloring');

  const enc = await r1.build(forge);
  const encMat = decodeAndVerifyPng(forge.renderBlueprintPNG(enc, { view: 'iso', colorBy: 'material' }), 1200, 800);
  const encDr = decodeAndVerifyPng(forge.renderBlueprintPNG(enc, { view: 'iso', colorBy: 'mold_draft' }), 1200, 800);
  const encDiff = countDiffBytes(encMat.rgb, encDr.rgb);
  assert.ok(encDiff > 1000, `Lazy mold_draft DFM on 3d_print enclosure must differ from material (>1000 B), got ${encDiff}`);
  console.log(`  PASS  2. DFM audit & repair (draft 1°->8° diff=${draftDiff} B, green ${badCls.green}->${goodCls.green}, mag ${badCls.magenta}->${goodCls.magenta}; lazy wood/3dp OK)`);
}

// ---------------------------------------------------------------------------
// Dogfood Test 3: 360° orbit sweep, underside, extreme sizes & clipping edges
// ---------------------------------------------------------------------------
{
  const trailer = await r5.build(forge);
  const yaws = [0, 45, 90, 135, 180, -135, -90, -45];
  let prev = null;
  for (const yaw of yaws) {
    const dec = decodeAndVerifyPng(forge.renderBlueprintPNG(trailer, { yawDeg: yaw, pitchDeg: 25, detail: 'fast' }), 960, 640);
    assert.ok(countUniqueColors(dec.rgb) >= 15, `Orbit yaw=${yaw} should render shaded pixels`);
    if (prev) {
      assert.ok(countDiffBytes(prev.rgb, dec.rgb) > 500, `Adjacent orbit yaw=${yaw} must differ from previous`);
    }
    prev = dec;
  }
  const polePng = forge.renderBlueprintPNG(trailer, { yawDeg: 35, pitchDeg: 89, detail: 'fast' });
  decodeAndVerifyPng(polePng, 960, 640);
  const underPng = forge.renderBlueprintPNG(trailer, { yawDeg: 40, pitchDeg: -35, detail: 'fast' });
  const underDec = decodeAndVerifyPng(underPng, 960, 640);
  assert.ok(countUniqueColors(underDec.rgb) >= 15);
  savePng('df3_trailer_underside.png', underPng);

  // Extreme canvas sizes (320x240, 600x1000 > 30 bands, 1600x480)
  const decodedExtreme = new Map();
  for (const [cw, ch, saveName] of [[320, 240, null], [600, 1000, 'df3_portrait_600x1000.png'], [1600, 480, null]]) {
    const b = forge.renderBlueprintPNG(trailer, { view: 'iso', width: cw, height: ch });
    const d = decodeAndVerifyPng(b, cw, ch);
    assert.ok(countUniqueColors(d.rgb) >= 15, `Extreme canvas ${cw}x${ch} must render shaded pixels`);
    decodedExtreme.set(`${cw}x${ch}`, d);
    if (saveName) savePng(saveName, b);
  }

  // Pixel-level regression check for uniform footer font scaling & divider safety
  const measureFooterValueCols = (dec, numCols) => {
    const footerH = 74;
    const y0 = dec.h - footerH + 30;
    const y1 = dec.h - 8 - 4;
    const colW = (dec.w - 24) / numCols;
    const stats = [];
    for (let i = 0; i < numCols; i++) {
      const cx = Math.round(14 + i * colW);
      const x0 = i === 0 ? 9 : cx - 1;
      const x1 = i === numCols - 1 ? dec.w - 10 : Math.round(14 + (i + 1) * colW) - 3;
      let count = 0;
      let minY = Infinity;
      let maxY = -1;
      for (let y = y0; y <= y1; y++) {
        const rowOff = y * dec.w * 3;
        for (let x = x0; x <= x1; x++) {
          const idx = rowOff + x * 3;
          if (dec.rgb[idx] === 226 && dec.rgb[idx + 1] === 232 && dec.rgb[idx + 2] === 240) {
            count++;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      stats.push({ col: i, count, minY, maxY, span: count ? maxY - minY + 1 : 0 });
    }
    return stats;
  };

  const portraitCols = measureFooterValueCols(decodedExtreme.get('600x1000'), 5);
  const expectedPortraitMinY = 1000 - 74 + 38;
  for (const s of portraitCols) {
    assert.ok(s.count > 0, `600x1000 trailer footer col ${s.col} must have value pixels`);
    assert.ok(s.span <= 8, `600x1000 trailer footer col ${s.col} value height span must be <= 8 px (uniform scale=1), got ${s.span}`);
    assert.equal(s.minY, expectedPortraitMinY, `600x1000 trailer footer col ${s.col} minY must equal ${expectedPortraitMinY}, got ${s.minY}`);
  }

  // Ultra-narrow 320x240 trailer footer labels/values must not overwrite column dividers
  const tinyDec = decodedExtreme.get('320x240');
  const tinyColW = (320 - 24) / 5;
  for (let i = 1; i < 5; i++) {
    const dx = Math.round(14 + i * tinyColW) - 2;
    for (let y = 240 - 74 + 8; y < 240 - 14; y++) {
      const idx = (y * 320 + dx) * 3;
      assert.deepEqual(
        [tinyDec.rgb[idx], tinyDec.rgb[idx + 1], tinyDec.rgb[idx + 2]],
        [35, 47, 66],
        `320x240 trailer footer divider ${i} overwritten at (${dx}, ${y})`,
      );
    }
  }

  // Wide 1200x800 enclosure PNG (short values) must render uniformly at scale=2 (14 px glyph height)
  const enc = await r1.build(forge);
  const encWideDec = decodeAndVerifyPng(forge.renderBlueprintPNG(enc, { view: 'iso', width: 1200, height: 800 }), 1200, 800);
  const encWideCols = measureFooterValueCols(encWideDec, 3);
  const expectedWideMinY = 800 - 74 + 34;
  for (const s of encWideCols) {
    assert.ok(s.count > 0, `1200x800 enclosure footer col ${s.col} must have value pixels`);
    assert.equal(s.span, 14, `1200x800 enclosure footer col ${s.col} value height span must be 14 px (uniform scale=2), got ${s.span}`);
    assert.equal(s.minY, expectedWideMinY, `1200x800 enclosure footer col ${s.col} minY must equal ${expectedWideMinY}, got ${s.minY}`);
  }

  // Clipping edge cases (1%, 99%, 100% empty clipped, 0% unclipped)
  for (const opts of [
    { view: 'iso', sectionPct: 1, detail: 'fast' },
    { view: 'iso', sectionPct: 99, detail: 'fast' },
    { view: 'iso', sectionY: -500, detail: 'fast' },
    { view: 'iso', sectionY: 9999, detail: 'fast' },
  ]) {
    const d = decodeAndVerifyPng(forge.renderBlueprintPNG(trailer, opts), 960, 640);
    assert.equal(d.w, 960);
    assert.equal(d.h, 640);
  }
  console.log(`  PASS  3. 360° orbit (8 yaws + pole + underside), extreme sizes (320x240, 600x1000, 1600x480), uniform footer (600x1000 spans=[${portraitCols.map((s) => s.span).join(',')}] @ y=${expectedPortraitMinY}, 1200x800 spans=[${encWideCols.map((s) => s.span).join(',')}] @ y=${expectedWideMinY}) & clip edge cases`);
}

// ---------------------------------------------------------------------------
// Dogfood Test 4: 30-iteration memory ceiling, latency & copy:true safety
// ---------------------------------------------------------------------------
{
  const enc = await r1.build(forge);
  const fnt = await r2.build(forge);
  const pln = await r3.build(forge);
  const bch = await r4.build(forge);
  const trl = await r5.build(forge);
  const all = [
    [enc, 'pbr'],
    [fnt, 'mold_draft'],
    [pln, 'pbr'],
    [bch, 'fea'],
    [trl, 'fea'],
  ];

  const copySnap = forge.packStudioScene(enc, 'pbr', 12, { copy: true });
  assert.equal(copySnap.zeroCopy, false);
  const copyRef = new Float32Array(copySnap.verts);

  for (let i = 0; i < 30; i++) {
    const [res, mode] = all[i % all.length];
    const zc = forge.packStudioScene(res, mode, 12);
    assert.equal(zc.zeroCopy, true);
    const cp = forge.packStudioScene(res, mode, 12, { copy: true });
    assert.equal(cp.zeroCopy, false);
    const png = forge.renderBlueprintPNG(res, { view: 'iso', detail: 'high' });
    assert.ok(png.byteLength > 2000);
    const svg = forge.renderBlueprintSVG(res, { detail: 'fast' });
    assert.ok(svg.includes('<svg'));
    const mf = forge.export3MF(res.exportParts, res.title);
    assert.ok(mf.byteLength > 200);
  }

  const heapMb = forge.render.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(heapMb < 16, `Expected WASM heap < 16 MB after 30 iterations, got ${heapMb.toFixed(2)} MB`);
  assert.ok(copySnap.verts.byteLength === copyRef.byteLength && copySnap.verts.byteLength > 0, 'copy:true buffer must stay valid');
  const freshEnc = forge.packStudioScene(enc, 'pbr', 12, { copy: true });
  assert.deepEqual(Array.from(copySnap.verts), Array.from(freshEnc.verts), 'copy:true snapshot must remain bit-identical');

  // Interleaved 5-run median latency comparison (immune to single GC/scheduler spikes)
  const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  forge.renderBlueprintPNG(trl, { view: 'all', edges: true });
  forge.renderBlueprintPNG(trl, { view: 'all', edges: false });
  const edgeTimes = [], noEdgeTimes = [];
  for (let k = 0; k < 5; k++) {
    let t = performance.now();
    forge.renderBlueprintPNG(trl, { view: 'all', edges: true });
    edgeTimes.push(performance.now() - t);
    t = performance.now();
    forge.renderBlueprintPNG(trl, { view: 'all', edges: false });
    noEdgeTimes.push(performance.now() - t);
  }
  const msEdge = median(edgeTimes);
  const msNo = median(noEdgeTimes);
  assert.ok(msNo < msEdge, `Expected median edges:false (${msNo.toFixed(1)} ms) < edges:true (${msEdge.toFixed(1)} ms)`);
  console.log(`  PASS  4. 30-iter endurance (heap=${heapMb.toFixed(2)} MB < 16 MB, copy:true intact, noEdge=${msNo.toFixed(1)} ms < edge=${msEdge.toFixed(1)} ms median)`);
}

// ---------------------------------------------------------------------------
// Dogfood Test 5: Multi-domain compressed .3MF (>200 KB XML) + full CLI flags
// ---------------------------------------------------------------------------
{
  const enc = await r1.build(forge);
  const fnt = await r2.build(forge);
  const pln = await r3.build(forge);
  const bch = await r4.build(forge);
  const trl = await r5.build(forge);

  // High-poly 96-segment revolved fountain profile (>200 KB raw XML across many 32 KB LZ77 windows)
  const prof = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    prof.push([12 + 185 * t, 20 + 60 * Math.pow(t, 1.4)]);
  }
  for (let i = 10; i >= 0; i--) {
    const t = i / 10;
    prof.push([12 + 185 * t, 4 + 54 * Math.pow(t, 1.4)]);
  }
  const hiFountain = forge.CrossSection.from(prof).revolve(96, 360).withMeta({ name: 'hi_fountain_96' });
  const bed = forge.packForPrintBed(enc.exportParts, { title: 'Dogfood Bed' });

  const tmp = mkdtempSync(join(tmpdir(), 'bf-df1-'));
  try {
    const archives = [
      ['enclosure.3mf', forge.export3MF(enc.exportParts, 'Enclosure')],
      ['fountain.3mf', forge.export3MF(fnt.exportParts, 'Fountain')],
      ['planter.3mf', forge.export3MF(pln.exportParts, 'Planter')],
      ['bench.3mf', forge.export3MF(bch.exportParts, 'Bench')],
      ['trailer.3mf', forge.export3MF(trl.exportParts, 'Trailer')],
      ['hi_fountain_96.3mf', forge.export3MF([hiFountain], 'High-Poly Fountain')],
      ['enclosure_bed.3mf', bed.to3MF()],
    ];
    const paths = [];
    for (const [name, bytes] of archives) {
      const p = join(tmp, name);
      writeFileSync(p, bytes);
      paths.push(p);
    }

    const pyCheck = execFileSync('python3', ['-c', `
import zipfile, xml.etree.ElementTree as ET, sys, json, math, os
ns = {'m': 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'}
stats = []
for p in sys.argv[1:]:
    with zipfile.ZipFile(p) as z:
        assert z.testzip() is None, f'Bad CRC in {p}'
        info = z.getinfo('3D/3dmodel.model')
        assert info.compress_type == zipfile.ZIP_DEFLATED, f'Expected ZIP_DEFLATED in {p}, got {info.compress_type}'
        raw = info.file_size
        comp = info.compress_size
        ratio = raw / max(1, comp)
        assert ratio > 3.5, f'Low ratio {ratio:.2f}x in {p}'
        xml_bytes = z.read('3D/3dmodel.model')
        root = ET.fromstring(xml_bytes)
        for name in z.namelist():
            if name != '3D/3dmodel.model':
                ET.fromstring(z.read(name))
        meshes = root.findall('.//m:mesh', ns)
        assert len(meshes) >= 1, f'No meshes in {p}'
        for mesh in meshes:
            verts = mesh.findall('./m:vertices/m:vertex', ns)
            tris = mesh.findall('./m:triangles/m:triangle', ns)
            nv = len(verts)
            assert nv >= 4 and len(tris) >= 4
            for v in verts:
                for k in ('x', 'y', 'z'):
                    assert math.isfinite(float(v.attrib[k])), f'Non-finite coord in {p}'
            for t in tris:
                for k in ('v1', 'v2', 'v3'):
                    idx = int(t.attrib[k])
                    assert 0 <= idx < nv, f'Tri index {idx} out of [0,{nv}) in {p}'
        stats.append({'name': os.path.basename(p), 'raw': raw, 'comp': comp, 'ratio': round(ratio, 1)})
print(json.dumps(stats))
`, ...paths], { encoding: 'utf8' });
    const stats = JSON.parse(pyCheck.trim());
    const hiStat = stats.find((s) => s.name === 'hi_fountain_96.3mf');
    assert.ok(hiStat.raw > 200000, `Expected high-poly fountain XML > 200 KB, got ${hiStat.raw} B`);

    // Full CLI vision flags + --packet
    const specPath = join(tmp, 'cli_enc.json');
    const pktDir = join(tmp, 'cli_pkt');
    writeFileSync(specPath, JSON.stringify({
      kind: 'enclosure',
      title: 'CLI Dogfood Case',
      length: 100,
      width: 70,
      height: 34,
      cutouts: [{ face: 'back', type: 'circle', x: 0, y: 14, r: 5 }],
    }));
    execFileSync('node', [
      CLI_BIN, 'design', '--spec', specPath,
      '--view', 'iso_back', '--yaw', '-145', '--pitch', '28', '--section-pct', '50',
      '--color-by', 'overhang', '--detail', 'fast',
      '--out-dir', pktDir, '--out-name', 'cli_df', '--packet',
    ], { encoding: 'utf8' });

    for (const f of ['README_SHOP.md', 'cli_df.blueprint.png', 'cli_df.blueprint.svg', 'cli_df.3mf', 'cli_df.stl', 'cli_df.codemode.mjs', 'cli_df.report.json']) {
      assert.ok(existsSync(join(pktDir, f)), `Missing CLI packet file ${f}`);
    }
    decodeAndVerifyPng(readFileSync(join(pktDir, 'cli_df.blueprint.png')), 960, 640);
    const cliSvg = readFileSync(join(pktDir, 'cli_df.blueprint.svg'), 'utf8');
    assert.ok(cliSvg.includes('width="960"') && cliSvg.includes('height="640"'));
    execFileSync('python3', ['-c', `
import zipfile, sys
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    assert z.getinfo('3D/3dmodel.model').compress_type == zipfile.ZIP_DEFLATED
`, join(pktDir, 'cli_df.3mf')]);

    console.log(`  PASS  5. 7 compressed .3MF archives verified (hi_fountain_96: ${hiStat.raw} B -> ${hiStat.comp} B, ${hiStat.ratio}x) + CLI --packet vision flags`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

console.log('\nALL 5 ITEM #1 (blood_render.wasm v0.6.1) DOGFOOD TESTS PASSED!');

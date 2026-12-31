// 5 end-to-end dogfood tests for Item #3 (2.5D Mesh Slicer + Quickhull 3D Auto-Orientation in `blood_poly.wasm` v102 / v0.8.0):
//   1. MCP v0.8.0 thin-wall repair loop (magenta highlight -> patch -> clean), auto-oriented multi-part enclosure preview & shop packet
//   2. Multi-axis Quickhull 3D & multi-part packForPrintBed torture (NEMA-17, T-bracket, tray, cone, thin plate, sphere, torus, mold, scales)
//   3. Nested islands (bosses + island-in-hole), curved/diagonal/dense (>256 edge) thin walls, patterns & exact boundary planes
//   4. CLI end-to-end (design & run), auto-populated README_SHOP.md for 3d_print packets, clean --json CWD & codemode ejection round-trip
//   5. 35-iteration endurance, dual-kernel WASM heap ceilings (<16 MB), bit-exact determinism, empty/degenerate resilience & WASM invariants
// Zero Pillow dependency (uses pure Node PNG CRC/inflate decoder + Python stdlib zipfile/ET for .3MF).
// Optional `--save-dir <dir>` writes key dogfood PNGs for manual visual inspection.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../sdk/version.mjs';
import { inflateSync } from 'node:zlib';
import { createForge } from '../sdk/index.mjs';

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
const { Solid, CrossSection } = forge;
const rn = forge.render;

assert.ok(forge.versions.poly >= 102, `Expected blood_poly version >= 102, got ${forge.versions.poly}`);
assert.ok(forge.versions.render >= 101, `Expected blood_render version >= 101, got ${forge.versions.render}`);

function decodeAndVerifyPng(pngBytes, expectedW = null, expectedH = null) {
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

function countUniqueColors(rgb, cap = 30) {
  const s = new Set();
  const step = Math.max(3, Math.floor(rgb.length / 30000) * 3);
  for (let i = 0; i < rgb.length; i += step) {
    s.add((rgb[i] << 16) | (rgb[i + 1] << 8) | rgb[i + 2]);
    if (s.size >= cap) break;
  }
  return s.size;
}

// Count magenta thin-wall pixels inside the slice viewport, excluding the legend box (bottom of panel) & header/footer HUD.
function countViewportMagentaPx(decoded) {
  const { w, h, rgb } = decoded;
  const headerH = 38;
  const footerH = 66;
  const vy = headerH + 6;
  const vh = h - headerH - footerH - 12;
  const legendTopY = vy + vh - 32;
  let n = 0;
  for (let y = vy + 4; y < legendTopY; y++) {
    for (let x = 14; x < w - 14; x++) {
      const i = (y * w + x) * 3;
      const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      if (r > 200 && g < 130 && b > 130) n++;
    }
  }
  return n;
}

function assertHullValid(solid, label, { minVol = 0, expectVol = null, tolPct = 2.0 } = {}) {
  const hull = solid.convexHull();
  const r = hull.validate();
  assert.equal(r.isManifold, true, `${label}: hull not manifold (open=${r.openEdges}, nonm=${r.nonManifoldEdges}, vol=${r.volumeMm3})`);
  assert.equal(r.openEdges, 0, `${label}: openEdges=${r.openEdges}`);
  assert.equal(r.nonManifoldEdges, 0, `${label}: nonManifoldEdges=${r.nonManifoldEdges}`);
  assert.ok(r.volumeMm3 > minVol, `${label}: hull vol ${r.volumeMm3} <= ${minVol}`);
  if (expectVol !== null) {
    const err = Math.abs(r.volumeMm3 - expectVol) / Math.max(1e-6, expectVol) * 100;
    assert.ok(err <= tolPct, `${label}: hull vol ${r.volumeMm3.toFixed(2)} vs ${expectVol.toFixed(2)} (err ${err.toFixed(2)}% > ${tolPct}%)`);
  }
  const hv = hull.verts;
  const ht = hull.tris;
  const bb = solid.bbox();
  const diag = Math.hypot(bb.size[0], bb.size[1], bb.size[2]);
  const eps = Math.max(1e-3, diag * 1e-4);
  const faces = [];
  for (let t = 0; t < ht.length; t += 3) {
    const a = ht[t] * 3, b = ht[t + 1] * 3, c = ht[t + 2] * 3;
    const e1x = hv[b] - hv[a], e1y = hv[b + 1] - hv[a + 1], e1z = hv[b + 2] - hv[a + 2];
    const e2x = hv[c] - hv[a], e2y = hv[c + 1] - hv[a + 1], e2z = hv[c + 2] - hv[a + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-12) continue;
    const ux = nx / nl, uy = ny / nl, uz = nz / nl;
    faces.push([ux, uy, uz, ux * hv[a] + uy * hv[a + 1] + uz * hv[a + 2]]);
  }
  let maxOut = -Infinity;
  for (let i = 0; i < solid.verts.length; i += 3) {
    const x = solid.verts[i], y = solid.verts[i + 1], z = solid.verts[i + 2];
    let worst = -Infinity;
    for (let f = 0; f < faces.length; f++) {
      const fc = faces[f];
      const d = fc[0] * x + fc[1] * y + fc[2] * z - fc[3];
      if (d > worst) worst = d;
    }
    if (worst > maxOut) maxOut = worst;
  }
  assert.ok(maxOut <= eps, `${label}: vertex protrudes outside hull by ${maxOut.toFixed(4)} mm (eps=${eps.toFixed(4)})`);
  return { hull, report: r, maxOut };
}

function verify3mfPython(path, { expectedMeshes = null } = {}) {
  const out = execFileSync('python3', ['-c', `
import zipfile, xml.etree.ElementTree as ET, sys, json, math
ns = {'m': 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'}
p = sys.argv[1]
with zipfile.ZipFile(p) as z:
    assert z.testzip() is None, f'Bad CRC in {p}'
    info = z.getinfo('3D/3dmodel.model')
    assert info.compress_type == zipfile.ZIP_DEFLATED, f'Expected ZIP_DEFLATED, got {info.compress_type}'
    root = ET.fromstring(z.read('3D/3dmodel.model'))
    for name in z.namelist():
        if name != '3D/3dmodel.model':
            ET.fromstring(z.read(name))
    meshes = root.findall('.//m:mesh', ns)
    assert len(meshes) >= 1, f'No meshes in {p}'
    total_tris = 0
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
        total_tris += len(tris)
    print(json.dumps({'meshes': len(meshes), 'totalTris': total_tris, 'raw': info.file_size, 'comp': info.compress_size}))
`, path], { encoding: 'utf8' });
  const stats = JSON.parse(out.trim());
  if (expectedMeshes !== null) {
    assert.equal(stats.meshes, expectedMeshes, `${path}: expected ${expectedMeshes} meshes, got ${stats.meshes}`);
  }
  return stats;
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

function makeTray(w = 60, d = 40, h = 22, wall = 4) {
  const floor = Solid.box(w, wall, d, false).centerXZ();
  const ring = CrossSection.rect(w, d, true).subtract(CrossSection.rect(w - 2 * wall, d - 2 * wall, true));
  const walls = ring.extrude(h - wall).translate(0, wall, 0);
  return floor.union(walls, { name: 'open_tray', material: 'pla' });
}

function makeNema17Manifold() {
  let block = Solid.box(50, 20, 50, true).restOnFloor(0);
  const pilot = Solid.cylinder(6, 11, 11, 32, false).translate(0, 16, 0);
  const bore = Solid.cylinder(30, 7, 7, 28, false).translate(0, -5, 0);
  const cutters = [pilot, bore];
  for (const sx of [-15.5, 15.5]) {
    for (const sz of [-15.5, 15.5]) {
      cutters.push(Solid.cylinder(30, 1.7, 1.7, 16, false).translate(sx, -5, sz));
      cutters.push(Solid.cylinder(8, 3.2, 3.2, 16, false).translate(sx, 14, sz));
    }
  }
  const wireCh = Solid.cylinder(60, 4, 4, 20, true).rotateZ(90).translate(0, 8, 0);
  cutters.push(wireCh);
  block = Solid.subtractAll(block, cutters);
  const flange = Solid.box(8, 35, 42, true).align({ minX: 25, minY: 0, centerZ: 0 });
  const flangeHole = Solid.cylinder(20, 4, 4, 20, true).rotateZ(90).translate(29, 26, 0);
  return block.union(flange).subtract(flangeHole).withMeta({ name: 'nema17_manifold', material: 'pla' });
}

console.log('Running 5 Item #3 (blood_poly.wasm v102 2.5D Slicer + Quickhull 3D) dogfood tests...');

// ---------------------------------------------------------------------------
// Dogfood Test 1: MCP v0.8.0 thin-wall repair loop, auto-oriented multi-part preview & shop packet
// ---------------------------------------------------------------------------
{
  const mcp = new McpClient();
  const tmp1 = mkdtempSync(join(tmpdir(), 'bf-df3-1-'));
  try {
    const init = await mcp.req('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'dogfood-item3', version: '1.0' },
    });
    assert.equal(init.serverInfo.version, VERSION, `Expected MCP ${VERSION}, got ${init.serverInfo.version}`);

    const promptRes = await mcp.req('prompts/get', {
      name: 'design-physical-object',
      arguments: { goal: '3D-printed electronics enclosure with verified slicing' },
    });
    const promptTxt = promptRes.messages?.[0]?.content?.text || '';
    assert.ok(promptTxt.includes(`v${VERSION}`), `Prompt text must reference v${VERSION}: ${promptTxt}`);
    assert.ok(promptTxt.includes('slice'), `Prompt text must mention slice inspection: ${promptTxt}`);

    // 1A: Thin-wall detection -> magenta viewport highlight -> patch repair -> 0 magenta
    const thinSpec = {
      kind: 'assembly',
      domain: '3d_print',
      title: 'Divider Housing',
      parts: [
        { name: 'base_block', shape: 'box', sx: 36, sy: 6, sz: 24, centered: true, restOnFloor: true, material: 'pla' },
        { name: 'thin_rib', shape: 'box', sx: 0.30, sy: 12, sz: 18, centered: true, placeOnTopOf: 'base_block', material: 'pla' },
      ],
    };
    await mcp.req('tools/call', { name: 'design', arguments: { spec: thinSpec, buildId: 'df3_rib_v1', includeBlueprintPng: false } });
    const slBadRes = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df3_rib_v1', section: 'slice', nozzleWidthMm: 0.4, layerHeightMm: 0.5 },
    });
    assert.equal(slBadRes.content.length, 2, 'slice inspect must return JSON + Blood-native PNG');
    const slBad = JSON.parse(slBadRes.content[0].text);
    assert.equal(slBad.ok, false, '0.30 mm rib under 0.4 mm nozzle must fail slice ok');
    assert.ok(slBad.thinWallLayerCount > 0, 'Expected thinWallLayerCount > 0');
    assert.ok(slBad.minWallThicknessMm >= 0.25 && slBad.minWallThicknessMm <= 0.35, `Expected minWall ~0.30 mm, got ${slBad.minWallThicknessMm}`);
    const badPngBytes = Buffer.from(slBadRes.content[1].data, 'base64');
    const badDec = decodeAndVerifyPng(badPngBytes);
    const badMagenta = countViewportMagentaPx(badDec);
    assert.ok(badMagenta > 0, `Expected magenta thin-wall pixels in viewport, got ${badMagenta}`);
    savePng('df3_1a_thin_rib_bad.png', badPngBytes);

    // Repair rib thickness from 0.30 mm to 1.80 mm via patch_design
    await mcp.req('tools/call', {
      name: 'patch_design',
      arguments: {
        buildId: 'df3_rib_v1',
        newBuildId: 'df3_rib_v2',
        includeBlueprintPng: false,
        patch: {
          removeParts: ['thin_rib'],
          addParts: [
            { name: 'thin_rib', shape: 'box', sx: 1.8, sy: 12, sz: 18, centered: true, placeOnTopOf: 'base_block', material: 'pla' },
          ],
        },
      },
    });
    const slGoodRes = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df3_rib_v2', section: 'slice', nozzleWidthMm: 0.4, layerHeightMm: 0.5, layerY: 12.0 },
    });
    const slGood = JSON.parse(slGoodRes.content[0].text);
    assert.equal(slGood.ok, true, '1.8 mm repaired rib must pass slice ok');
    assert.equal(slGood.thinWallLayerCount, 0, `Expected 0 thinWallLayerCount after repair, got ${slGood.thinWallLayerCount}`);
    const goodPngBytes = Buffer.from(slGoodRes.content[1].data, 'base64');
    const goodDec = decodeAndVerifyPng(goodPngBytes);
    const goodMagenta = countViewportMagentaPx(goodDec);
    assert.equal(goodMagenta, 0, `Expected 0 magenta pixels after repair, got ${goodMagenta}`);
    savePng('df3_1a_thin_rib_fixed.png', goodPngBytes);

    // 1B: Multi-part rounded enclosure auto-orient, non-overlapping side-by-side layout & shop packet
    const encSpec = {
      kind: 'enclosure',
      title: 'Dogfood Sensor Enclosure',
      length: 95,
      width: 65,
      height: 30,
      wall: 2.6,
      cornerR: 8,
      bosses: [{ x: -32, z: -20 }, { x: 32, z: -20 }, { x: -32, z: 20 }, { x: 32, z: 20 }],
      bossScrew: 'M3',
      mountingEars: true,
      cutouts: [
        { face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 6, r: 1.5 },
        { face: 'back', type: 'circle', x: 14, y: 14, r: 4 },
      ],
    };
    await mcp.req('tools/call', { name: 'design', arguments: { spec: encSpec, buildId: 'df3_enc', includeBlueprintPng: false } });
    const encNoO = JSON.parse((await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df3_enc', section: 'slice', autoOrient: false, format: 'json', layerHeightMm: 0.2 },
    })).content[0].text);
    const encAuto = JSON.parse((await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df3_enc', section: 'slice', autoOrient: true, format: 'json', layerHeightMm: 0.2 },
    })).content[0].text);
    const lidNoO = encNoO.parts.find((p) => p.name === 'enclosure_lid_assembly');
    const lidAuto = encAuto.parts.find((p) => p.name === 'enclosure_lid_assembly');
    assert.ok(lidNoO && lidAuto, 'Expected enclosure_lid_assembly in slice parts');
    assert.ok(lidNoO.massG.support > 3.0, `Expected lid upright support > 3g, got ${lidNoO.massG.support}g`);
    assert.ok(lidAuto.oriented && Math.abs(lidAuto.oriented.tiltDeg - 180) < 5, `Expected ~180° flip on lid, got ${JSON.stringify(lidAuto.oriented)}`);
    assert.ok(lidAuto.oriented.supportSavedPct > 99, `Expected >99% lid support saved, got ${lidAuto.oriented.supportSavedPct}%`);

    const lyPngRes = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df3_enc', section: 'layer', autoOrient: true, layerY: 1.5, format: 'png' },
    });
    assert.equal(lyPngRes.content.length, 2);
    const lyStats = JSON.parse(lyPngRes.content[0].text);
    const spanX = lyStats.bbox.maxX - lyStats.bbox.minX;
    assert.ok(spanX > 180, `Expected side-by-side non-overlapping autoOrient spanX > 180 mm, got ${spanX.toFixed(1)} mm`);
    assert.equal(lyStats.outerRingCount, 2, `Expected 2 separate outer rings at y=1.5 mm, got ${lyStats.outerRingCount}`);
    const lyPngBytes = Buffer.from(lyPngRes.content[1].data, 'base64');
    const lyDec = decodeAndVerifyPng(lyPngBytes);
    assert.ok(countUniqueColors(lyDec.rgb) >= 5, 'Layer PNG should have distinct colors');
    savePng('df3_1b_enc_autoorient_bed.png', lyPngBytes);

    const lySvgRes = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df3_enc', section: 'layer', autoOrient: true, layerY: 1.5, format: 'svg' },
    });
    const lySvg = lySvgRes.content[0].text;
    assert.ok(lySvg.startsWith('<?xml') && lySvg.includes('<svg') && lySvg.includes('</svg>'));

    const pktDir = join(tmp1, 'mcp_pkt');
    const expRes = await mcp.req('tools/call', {
      name: 'export_artifacts',
      arguments: { buildId: 'df3_enc', outDir: pktDir, name: 'df3_enc', packet: true, sliceJson: true, layerSvg: true, layerPng: true, autoOrient: true },
    });
    const expJson = JSON.parse(expRes.content[0].text);
    assert.equal(expJson.ok, true);
    const shopMd = readFileSync(join(pktDir, 'README_SHOP.md'), 'utf8');
    assert.ok(shopMd.includes('## 3D Print Slice Estimate (2.5D)'), 'README_SHOP.md missing 2.5D slice section');
    assert.ok(shopMd.includes('Filament Mass:') && shopMd.includes('Print Time:') && shopMd.includes('Support Mass:'));
    assert.ok(existsSync(join(pktDir, 'df3_enc.slice.json')));
    assert.ok(existsSync(join(pktDir, 'df3_enc.layer.svg')));
    decodeAndVerifyPng(readFileSync(join(pktDir, 'df3_enc.layer.png')));
    const bedStats = verify3mfPython(join(pktDir, 'df3_enc_bed.3mf'), { expectedMeshes: 2 });

    console.log(`  PASS  1. MCP v0.8.0 thin-wall repair (${badMagenta}→${goodMagenta} magenta px), lid flip=${lidAuto.oriented.tiltDeg}° (${lidNoO.massG.support.toFixed(2)}g→${lidAuto.massG.support.toFixed(2)}g), spanX=${spanX.toFixed(1)}mm, packet+bed.3mf(${bedStats.meshes} meshes)`);
  } finally {
    await mcp.close();
    rmSync(tmp1, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Dogfood Test 2: Multi-axis Quickhull 3D & multi-part packForPrintBed torture
// ---------------------------------------------------------------------------
{
  const nemaTilted = makeNema17Manifold().rotateX(53).rotateY(29).rotateZ(41).translate(-120, -40, 85);
  const tBracket = Solid.box(50, 8, 24, false).centerXZ().translate(0, 24, 0)
    .union(Solid.box(10, 24, 24, false).centerXZ(), { name: 't_bracket', material: 'pla' })
    .rotateX(33).rotateY(47).rotateZ(-28).translate(-250, -100, 180);
  const trayTilted = makeTray().rotateX(162).rotateZ(19);
  const coneInv = Solid.cylinder(30, 18, 2, 32, false, { name: 'cone_inv', material: 'pla' }).rotateX(180).rotateZ(15);
  const thinPlate = Solid.box(60, 1.2, 40, true, { name: 'thin_plate', material: 'pla' }).rotateX(35).rotateZ(21);

  const orientTargets = [
    { solid: nemaTilted, label: 'nema17_tilted', zeroOv: false },
    { solid: tBracket, label: 't_bracket_tilted', zeroOv: true },
    { solid: trayTilted, label: 'tray_tilted', zeroOv: true },
    { solid: coneInv, label: 'cone_inv_tilted', zeroOv: true },
    { solid: thinPlate, label: 'thin_plate_tilted', zeroOv: true },
  ];
  const tilts = [];
  for (const t of orientTargets) {
    assertHullValid(t.solid, t.label, { minVol: t.solid.validate().volumeMm3 * 0.99 });
    const srcVal = t.solid.validate();
    const o = t.solid.autoOrient();
    const dstVal = o.solid.validate();
    assert.equal(dstVal.isManifold, true, `${t.label}: oriented solid not manifold`);
    const volErrPct = Math.abs(dstVal.volumeMm3 - srcVal.volumeMm3) / srcVal.volumeMm3 * 100;
    assert.ok(volErrPct < 0.01, `${t.label}: volume drift ${volErrPct.toFixed(4)}% >= 0.01%`);
    assert.ok(Math.abs(o.solid.bbox().min[1]) < 1e-6, `${t.label}: oriented minY=${o.solid.bbox().min[1]}`);
    if (t.zeroOv) {
      assert.ok(o.overhangAreaMm2 < 1.0, `${t.label}: expected <1 mm² overhang after autoOrient, got ${o.overhangAreaMm2}`);
    } else {
      assert.ok(o.supportSavedPct > 30, `${t.label}: expected >30% support reduction on tilted NEMA-17, got ${o.supportSavedPct}%`);
    }
    tilts.push(`${t.label}=${o.tiltDeg}°`);
  }

  // Additional Quickhull manifoldness & vertex containment coverage
  const sph48 = Solid.sphere(20, 48, 24, { name: 'sph48' });
  assertHullValid(sph48, 'sph48', { expectVol: sph48.validate().volumeMm3, tolPct: 1.5 });
  const torus = CrossSection.circle(5, 24).translate(18, 0).revolve(32, 360).withMeta({ name: 'torus_24x32' });
  assertHullValid(torus, 'torus_24x32', { minVol: torus.validate().volumeMm3 * 1.4 });
  const fnt = forge.design({ kind: 'fountain', moldMode: 'boolean', basinOuterD: 300, height: 140, draftDeg: 8 });
  const moldHalf = fnt.parts.map((p) => p.solid).find((s) => /mold.*left|left.*mold/i.test(s.name));
  assert.ok(moldHalf, `Expected boolean fountain mold half, found: ${fnt.parts.map((p) => p.solid.name).join(', ')}`);
  assertHullValid(moldHalf, 'fountain_mold_left', { minVol: moldHalf.validate().volumeMm3 * 0.99 });
  assertHullValid(Solid.box(2, 2, 2, true), 'tiny_2mm', { expectVol: 8, tolPct: 0.1 });
  assertHullValid(Solid.box(300, 120, 200, false), 'big_300mm', { expectVol: 7200000, tolPct: 0.1 });
  assertHullValid(Solid.box(30, 20, 25, true).translate(50000, -30000, 40000), 'offset_50000', { expectVol: 15000, tolPct: 0.1 });

  // Multi-part packForPrintBed (single large plate + multi-plate small bed)
  const bedInputs = [tBracket, trayTilted, coneInv, thinPlate];
  const bedLarge = forge.packForPrintBed(bedInputs, { bedW: 250, bedD: 210 });
  assert.equal(bedLarge.fitsSinglePlate, true, '4 tilted parts should fit on 250x210 plate');
  assert.equal(bedLarge.placements.length, 4);
  for (let i = 0; i < bedLarge.parts.length; i++) {
    assert.ok(Math.abs(bedLarge.parts[i].bbox().min[1]) < 1e-6, `bedLarge part ${i} minY != 0`);
    assert.ok(bedLarge.placements[i].orientation?.candidatesEvaluated >= 6);
    for (let j = i + 1; j < bedLarge.parts.length; j++) {
      assert.equal(bedLarge.parts[i].intersects(bedLarge.parts[j]).collides, false, `bedLarge parts ${i} & ${j} collide`);
    }
  }
  const tmp2 = mkdtempSync(join(tmpdir(), 'bf-df3-2-'));
  let bedLarge3mf;
  try {
    const p3 = join(tmp2, 'bed_large.3mf');
    writeFileSync(p3, bedLarge.to3MF());
    bedLarge3mf = verify3mfPython(p3, { expectedMeshes: 4 });
  } finally {
    rmSync(tmp2, { recursive: true, force: true });
  }

  const bedSmall = forge.packForPrintBed(bedInputs, { bedW: 110, bedD: 110 });
  assert.ok(bedSmall.platesUsed >= 2, `Expected >=2 plates on 110x110 bed, got ${bedSmall.platesUsed}`);
  for (let pIdx = 0; pIdx < bedSmall.platesUsed; pIdx++) {
    const onPlate = bedSmall.placements
      .map((pl, idx) => ({ pl, solid: bedSmall.parts[idx] }))
      .filter((x) => x.pl.plate === pIdx);
    for (let i = 0; i < onPlate.length; i++) {
      assert.ok(Math.abs(onPlate[i].solid.bbox().min[1]) < 1e-6, `bedSmall plate ${pIdx} part ${i} minY != 0`);
      for (let j = i + 1; j < onPlate.length; j++) {
        assert.equal(onPlate[i].solid.intersects(onPlate[j].solid).collides, false, `bedSmall plate ${pIdx} parts collide`);
      }
    }
  }
  const plate0Slice = bedSmall.slice({ plateIdx: 0, layerHeightMm: 0.3, infillPct: 15 });
  assert.ok(plate0Slice.massG.total > 0 && plate0Slice.timeMin.total > 0);
  const plate0Png = plate0Slice.toLayerPNG({ layerPct: 30, width: 640, height: 480, title: 'Plate 0 Slice' });
  decodeAndVerifyPng(plate0Png, 640, 480);
  savePng('df3_2_plate0_slice.png', plate0Png);

  console.log(`  PASS  2. Quickhull+autoOrient (${tilts.join(', ')}), sph48/torus/mold/scales, bedLarge(4 meshes, ${bedLarge3mf.comp}B), bedSmall(${bedSmall.platesUsed} plates, 0 collisions)`);
}

// ---------------------------------------------------------------------------
// Dogfood Test 3: Nested islands, curved/diagonal/dense (>256 edge) thin walls, patterns & exact boundary planes
// ---------------------------------------------------------------------------
{
  // Rounded enclosure with 4 corner M3 bosses + front cutout at y=12
  const encBoss = forge.design({
    kind: 'enclosure', length: 90, width: 60, height: 28, wall: 2.8, cornerR: 8,
    bosses: [{ x: -30, z: -18 }, { x: 30, z: -18 }, { x: -30, z: 18 }, { x: 30, z: 18 }],
    bossScrew: 'M3', mountingEars: true,
    cutouts: [{ face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 6, r: 1.5 }],
  });
  const body = encBoss.printParts.find((p) => p.name === 'enclosure_body');
  const lBoss6 = body.sliceLayer({ layerY: 6.0, infillPct: 25, infillPattern: 'grid', wallLoops: 2, nozzleWidthMm: 0.4 });
  assert.equal(lBoss6.outerRingCount, 5);
  assert.equal(lBoss6.holeRingCount, 5);
  assert.ok(lBoss6.minWallThicknessMm >= 2.4 && lBoss6.minWallThicknessMm <= 2.6, `Expected boss/wall min ~2.5 mm, got ${lBoss6.minWallThicknessMm}`);
  assert.equal(lBoss6.thinWallHits, 0);
  const lBoss12 = body.sliceLayer({ layerY: 12.0, infillPct: 25, infillPattern: 'grid', wallLoops: 2, nozzleWidthMm: 0.4 });
  assert.equal(lBoss12.outerRingCount, 5);
  assert.equal(lBoss12.holeRingCount, 4, 'Front cutout at y=12 opens the perimeter ring');

  // Concentric island-in-hole (60x60 outer, 40x40 cavity, R=8 boss, R=3 bore)
  const islandSolid = CrossSection.rect(60, 60, true)
    .subtract(CrossSection.rect(40, 40, true))
    .union(CrossSection.circle(8, 24).subtract(CrossSection.circle(3, 24)))
    .extrude(12)
    .withMeta({ name: 'island_ring', material: 'pla' });
  const lIsl = islandSolid.sliceLayer({ layerY: 6.0, infillPct: 30, infillPattern: 'grid', wallLoops: 2 });
  assert.equal(lIsl.outerRingCount, 2);
  assert.equal(lIsl.holeRingCount, 2);
  let cavityLeaks = 0;
  let islandHits = 0;
  for (const s of lIsl.segments) {
    if (s.kind !== 0) continue;
    const mx = 0.5 * (s.x0 + s.x1), mz = 0.5 * (s.z0 + s.z1);
    const rad = Math.hypot(mx, mz);
    if (rad > 8.2 && Math.abs(mx) < 19.5 && Math.abs(mz) < 19.5) cavityLeaks++;
    if (rad < 2.8) cavityLeaks++;
    if (rad > 3.2 && rad < 7.8) islandHits++;
  }
  assert.equal(cavityLeaks, 0, `Infill leaked into cavity or inner bore (${cavityLeaks})`);
  assert.ok(islandHits >= 6, `Expected >=6 infill segments inside island annulus, got ${islandHits}`);
  savePng('df3_3_island_in_hole.png', lIsl.toPNG({ width: 720, height: 540, title: 'Island In Hole' }));

  // Curved (64-seg), diagonal (45°), and dense (280-seg > 256 edge step!) thin walls
  const thinCyl = CrossSection.circle(20, 64).subtract(CrossSection.circle(19.70, 64)).extrude(10).withMeta({ name: 'thin_cyl', material: 'pla' });
  const sThinCylBad = thinCyl.slice({ nozzleWidthMm: 0.4, layerHeightMm: 0.5 });
  assert.ok(sThinCylBad.thinWallLayerCount > 0 && Math.abs(sThinCylBad.minWallThicknessMm - 0.30) < 0.05);
  assert.equal(thinCyl.slice({ nozzleWidthMm: 0.25, layerHeightMm: 0.5 }).thinWallLayerCount, 0);

  const diagThin = Solid.box(0.30, 10, 20, true, { name: 'diag_thin', material: 'pla' }).rotateY(45).restOnFloor(0);
  const sDiag = diagThin.slice({ nozzleWidthMm: 0.4, layerHeightMm: 0.5 });
  assert.ok(sDiag.thinWallLayerCount > 0 && Math.abs(sDiag.minWallThicknessMm - 0.30) < 0.05);

  const denseFin = Solid.cylinder(12, 20, 20, 280, false).centerXZ()
    .union(Solid.box(5, 12, 0.25, false).translate(19, 0, -0.125), { name: 'dense_fin', material: 'pla' });
  const sDense = denseFin.slice({ nozzleWidthMm: 0.4, layerHeightMm: 0.6 });
  assert.equal(sDense.thinWallLayerCount, 20, `Expected all 20 layers caught on 280-seg cyl + 0.25mm fin, got ${sDense.thinWallLayerCount}`);
  assert.ok(Math.abs(sDense.minWallThicknessMm - 0.25) < 0.05);

  // Negative-Y cube, infill=0 / rectilinear vs grid / wallLoops=0
  const negCube = Solid.box(30, 20, 30, true, { name: 'neg_cube', material: 'pla' }).translate(100, -50, -80);
  const sNeg = negCube.slice({ layerHeightMm: 0.2, infillPct: 100 });
  const expNegMass = (30 * 20 * 30 / 1000) * 1.24;
  assert.ok(Math.abs(sNeg.massG.total - expNegMass) / expNegMass * 100 < 0.5, `negCube mass ${sNeg.massG.total} vs ${expNegMass}`);
  assert.equal(negCube.sliceLayer({ layerPct: 50, infillPct: 0, wallLoops: 2, isSolidSkin: false }).infillLengthMm, 0);
  const lRect = negCube.sliceLayer({ layerPct: 50, infillPct: 25, infillPattern: 'rectilinear', isSolidSkin: false });
  const lGrid = negCube.sliceLayer({ layerPct: 50, infillPct: 25, infillPattern: 'grid', isSolidSkin: false });
  const patDiffPct = Math.abs(lRect.infillLengthMm - lGrid.infillLengthMm) / Math.max(1e-6, lRect.infillLengthMm) * 100;
  assert.ok(patDiffPct < 10, `Rectilinear (${lRect.infillLengthMm}) vs grid (${lGrid.infillLengthMm}) length diff ${patDiffPct.toFixed(1)}% >= 10%`);
  assert.notEqual(Buffer.compare(Buffer.from(lRect.toPNG({ width: 480, height: 360 })), Buffer.from(lGrid.toPNG({ width: 480, height: 360 }))), 0);
  const lZeroW = negCube.sliceLayer({ layerPct: 50, infillPct: 20, wallLoops: 0, isSolidSkin: false });
  assert.equal(lZeroW.wallLoopCount, 0);
  assert.ok(lZeroW.infillLengthMm > negCube.sliceLayer({ layerPct: 50, infillPct: 20, wallLoops: 2, isSolidSkin: false }).infillLengthMm);

  // Exact boundary planes on stepped block
  const stepped = Solid.box(40, 10, 40, false).centerXZ()
    .union(Solid.box(20, 10, 20, false).centerXZ().translate(0, 10, 0), { name: 'stepped', material: 'pla' });
  const expectedAreas = [
    [-1, 0], [0, 0], [0.001, 1600], [9.9, 1600], [10.0, 1600], [10.1, 400], [20.0, 400], [21.0, 0],
  ];
  for (const [y, expA] of expectedAreas) {
    const ld = stepped.sliceLayer({ layerY: y, infillPct: 20 });
    assert.ok(Math.abs(ld.areaMm2 - expA) <= 1.0, `stepped y=${y}: area=${ld.areaMm2} != ${expA}`);
    decodeAndVerifyPng(ld.toPNG({ width: 480, height: 360 }), 480, 360);
    const svg = ld.toSVG({ width: 480, height: 360 });
    assert.ok(svg.startsWith('<?xml') && svg.includes('</svg>'));
  }

  console.log(`  PASS  3. Nested rings (bosses + island 0 leaks/${islandHits} hits), 64/45°/280-seg thin walls, negY=${sNeg.massG.total}g, rect/grid diff=${patDiffPct.toFixed(1)}%, 8 boundary planes`);
}

// ---------------------------------------------------------------------------
// Dogfood Test 4: CLI end-to-end (design & run), auto-populated README_SHOP.md, clean CWD & codemode round-trip
// ---------------------------------------------------------------------------
{
  const tmp4 = mkdtempSync(join(tmpdir(), 'bf-df3-4-'));
  try {
    const encPath = join(tmp4, 'enc.json');
    const encSpec = {
      kind: 'enclosure', title: 'CLI Dogfood Case',
      length: 85, width: 58, height: 26, wall: 2.6, cornerR: 6,
      cutouts: [{ face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 6, r: 1.5 }],
    };
    writeFileSync(encPath, JSON.stringify(encSpec), 'utf8');

    const dir1 = join(tmp4, 'full');
    const fullOut = JSON.parse(execFileSync(process.execPath, [
      CLI_BIN, 'design', '--spec', encPath,
      '--out-dir', dir1, '--out-name', 'enc_full',
      '--packet', '--slice', '--auto-orient', '--layer-svg', '--layer-png',
      '--layer-pct', '35', '--nozzle', '0.4', '--layer-height', '0.25', '--infill', '20',
    ], { cwd: ROOT, encoding: 'utf8' }));
    assert.ok(fullOut.slice && fullOut.slice.massG.total > 0);
    const packed = forge.design(encSpec).toPrintBed();
    const sliceOpts = { autoOrient: true, layerHeightMm: 0.25, nozzleWidthMm: 0.4, infillPct: 20, layerPct: 35 };
    const expected = packed.slice({ ...sliceOpts, autoOrient: false });
    assert.equal(fullOut.slice.source, 'printBed');
    assert.equal(fullOut.slice.autoOriented, false, 'Do not reorient packed solids');
    assert.equal(fullOut.slice.layerCount, expected.layerCount);
    assert.equal(fullOut.slice.heightMm, expected.heightMm);
    assert.equal(readFileSync(join(dir1, 'enc_full.layer.svg'), 'utf8'),
      expected.toLayerSVG({ title: encSpec.title, ...sliceOpts }));
    for (const f of ['enc_full.slice.json', 'enc_full.layer.svg', 'enc_full.layer.png', 'README_SHOP.md', 'enc_full.codemode.mjs', 'enc_full_bed.3mf', 'enc_full_bed.stl']) {
      assert.ok(existsSync(join(dir1, f)), `Missing CLI full packet file ${f}`);
    }
    assert.ok(readFileSync(join(dir1, 'README_SHOP.md'), 'utf8').includes('## 3D Print Slice Estimate (2.5D)'));
    decodeAndVerifyPng(readFileSync(join(dir1, 'enc_full.layer.png')));
    verify3mfPython(join(dir1, 'enc_full_bed.3mf'), { expectedMeshes: 2 });

    // Packet WITHOUT --slice still auto-populates 2.5D slice section for 3d_print domain
    const dir2 = join(tmp4, 'pkt_only');
    execFileSync(process.execPath, [
      CLI_BIN, 'design', '--spec', encPath,
      '--out-dir', dir2, '--out-name', 'enc_pkt', '--packet',
    ], { cwd: ROOT, encoding: 'utf8' });
    const pktMd = readFileSync(join(dir2, 'README_SHOP.md'), 'utf8');
    assert.ok(pktMd.includes('## 3D Print Slice Estimate (2.5D)'), '3d_print --packet without --slice must auto-populate README_SHOP.md');
    assert.ok(pktMd.includes(`**Layers:** ${packed.slice().layerCount} @`));
    assert.ok(pktMd.includes('Packed print bed'));
    assert.equal(existsSync(join(dir2, 'enc_pkt.slice.json')), false, 'Auto-populated shop summary should not emit extra files');

    // Pure stdout --slice --json with no --out-dir leaves CWD completely clean
    const cleanCwd = join(tmp4, 'clean_cwd');
    mkdirSync(cleanCwd);
    const pureOut = JSON.parse(execFileSync(process.execPath, [
      CLI_BIN, 'design', '--spec', encPath, '--slice', '--json',
    ], { cwd: cleanCwd, encoding: 'utf8' }));
    assert.ok(pureOut.slice && pureOut.slice.massG.total > 0);
    assert.deepEqual(readdirSync(cleanCwd), [], 'CLI --slice --json without --out-dir must write 0 files');

    // Ejected codemode script round-trip matches declarative mass within 0.15 g
    const dir3 = join(tmp4, 'cm_run');
    const cmOut = JSON.parse(execFileSync(process.execPath, [
      CLI_BIN, 'run', join(dir1, 'enc_full.codemode.mjs'),
      '--out-dir', dir3, '--out-name', 'enc_cm',
      '--slice', '--auto-orient', '--layer-png', '--layer-index', '5',
      '--layer-height', '0.25', '--infill', '20', '--nozzle', '0.4',
    ], { cwd: ROOT, encoding: 'utf8' }));
    const massDiff = Math.abs(cmOut.slice.massG.total - fullOut.slice.massG.total);
    assert.ok(massDiff <= 0.15, `Codemode slice mass ${cmOut.slice.massG.total}g vs declarative ${fullOut.slice.massG.total}g (diff ${massDiff.toFixed(3)}g)`);
    decodeAndVerifyPng(readFileSync(join(dir3, 'enc_cm.layer.png')));

    console.log(`  PASS  4. CLI full packet, auto-populated README_SHOP.md, clean CWD --json, codemode round-trip (mass diff=${massDiff.toFixed(2)}g)`);
  } finally {
    rmSync(tmp4, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Dogfood Test 5: 35-iter endurance, dual-kernel heap ceiling, bit-exact determinism, degenerate resilience & WASM invariants
// ---------------------------------------------------------------------------
{
  const enc = forge.design({ kind: 'enclosure', length: 82, width: 54, height: 24, wall: 2.6, cornerR: 6 });
  const encBody = enc.printParts.find((p) => p.name === 'enclosure_body');
  const pool = [
    encBody,
    makeTray(50, 34, 18, 3).rotateX(160),
    Solid.box(20, 12, 20, true).union(Solid.box(5, 12, 0.25, true).translate(11.5, 0, 0)).restOnFloor(0),
    CrossSection.circle(16, 48).subtract(CrossSection.circle(13, 48)).extrude(14),
    CrossSection.circle(5, 16).translate(14, 0).revolve(20, 360),
    Solid.sphere(14, 24, 14),
  ];

  for (let i = 0; i < 35; i++) {
    const s = pool[i % pool.length];
    const h = s.convexHull();
    assert.equal(h.validate().isManifold, true, `iter ${i} hull non-manifold`);
    const o = s.autoOrient();
    assert.ok(o.candidatesEvaluated >= 6);
    const sl = o.solid.slice({ layerHeightMm: 0.4, infillPct: 15, nozzleWidthMm: 0.4 });
    assert.ok(sl.layerCount > 0 && sl.massG.total > 0);
    const ld = sl.sliceLayer({ layerPct: 50 });
    if (i % 5 === 0) {
      const png = ld.toPNG({ width: 480, height: 360 });
      assert.equal(png[0], 0x89);
    }
  }

  // Bit-exact determinism across two consecutive passes
  const detSolid = pool[1];
  const h1 = detSolid.convexHull(), h2 = detSolid.convexHull();
  assert.deepEqual(Array.from(h1.verts), Array.from(h2.verts));
  assert.deepEqual(Array.from(h1.tris), Array.from(h2.tris));
  const o1 = detSolid.autoOrient(), o2 = detSolid.autoOrient();
  assert.deepEqual(o1.matrix, o2.matrix);
  assert.equal(o1.tiltDeg, o2.tiltDeg);
  const s1 = o1.solid.slice({ layerHeightMm: 0.3, infillPct: 20 });
  const s2 = o2.solid.slice({ layerHeightMm: 0.3, infillPct: 20 });
  assert.deepEqual(s1.massG, s2.massG);
  assert.deepEqual(s1.timeMin, s2.timeMin);
  const l1 = s1.sliceLayer({ layerPct: 45, infillPattern: 'grid' });
  const l2 = s2.sliceLayer({ layerPct: 45, infillPattern: 'grid' });
  assert.deepEqual(l1.segments, l2.segments);
  assert.equal(l1.toSVG({ title: 'Det' }), l2.toSVG({ title: 'Det' }));
  assert.equal(Buffer.compare(Buffer.from(l1.toPNG({ width: 480, height: 360, title: 'Det' })), Buffer.from(l2.toPNG({ width: 480, height: 360, title: 'Det' }))), 0);

  // Dual-kernel WASM heap ceilings
  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  const renderHeapMb = forge.render.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `blood_poly heap ${polyHeapMb.toFixed(2)} MB >= 16 MB`);
  assert.ok(renderHeapMb < 16, `blood_render heap ${renderHeapMb.toFixed(2)} MB >= 16 MB`);

  // Empty & degenerate resilience
  const box = Solid.box(20, 10, 20, false);
  const empty = box.subtract(box);
  assert.equal(empty.convexHull().isEmpty(), true);
  const oEmpty = empty.autoOrient();
  assert.equal(oEmpty.tiltDeg, 0);
  assert.equal(oEmpty.candidatesEvaluated, 0);
  assert.equal(empty.slice().ok, false);
  const ldEmpty = empty.sliceLayer();
  assert.equal(ldEmpty.areaMm2, 0);
  assert.ok(ldEmpty.toSVG().includes('</svg>'));
  decodeAndVerifyPng(ldEmpty.toPNG({ width: 480, height: 360 }), 480, 360);

  // Flat coplanar solid (all y = 0)
  const flatSolid = new Solid(
    Float64Array.from([0, 0, 0, 20, 0, 0, 20, 0, 20, 0, 0, 20]),
    Uint32Array.from([0, 1, 2, 0, 2, 3]),
    { name: 'flat_2d' },
  );
  assert.equal(flatSolid.convexHull().isEmpty(), true);
  assert.equal(flatSolid.slice().ok, false);

  // Minimal 4-vertex tetrahedron
  const tet = new Solid(
    Float64Array.from([0, 0, 0, 20, 0, 0, 0, 0, 20, 0, 20, 0]),
    Uint32Array.from([0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0]),
    { name: 'tet', material: 'pla' },
  );
  const tetHull = tet.convexHull();
  assert.equal(tetHull.validate().triCount, 4);
  assert.equal(tetHull.validate().isManifold, true);
  assert.ok(tet.autoOrient().candidatesEvaluated >= 4);
  assert.ok(tet.slice({ layerHeightMm: 0.5 }).massG.total > 0);

  // Zero-import WASM invariants across all 3 kernels
  for (const [file, minExp] of [['dist/blood_poly.wasm', 21], ['dist/blood_stiff.wasm', 9], ['dist/blood_render.wasm', 15]]) {
    const mod = new WebAssembly.Module(readFileSync(resolve(ROOT, file)));
    assert.equal(WebAssembly.Module.imports(mod).length, 0, `${file} must have 0 imports`);
    assert.ok(WebAssembly.Module.exports(mod).length >= minExp, `${file} export count ${WebAssembly.Module.exports(mod).length} < ${minExp}`);
  }

  console.log(`  PASS  5. 35-iter endurance, bit-exact determinism, heaps (poly=${polyHeapMb.toFixed(2)} MB, render=${renderHeapMb.toFixed(2)} MB < 16 MB), empty/flat/tet & 0-import invariants`);
}

console.log('\nALL 5 ITEM #3 (2.5D SLICER + QUICKHULL 3D) DOGFOOD TESTS PASSED!');

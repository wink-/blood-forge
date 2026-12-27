// 5 end-to-end dogfood tests for Item #2 (3D Solid Boolean CSG in `blood_poly.wasm` v101 / v0.7.0):
//   1. Rounded enclosure 15-size matrix + overlapping/notch/rotated cutouts + MCP design->patch->inspect->packet
//   2. Complex 12-op NEMA-17 manifold + 90°/45° hollow steel tube saddle copes + 2x2 flush grid + section cuts
//   3. Declarative boolean assembly + empty-boolean diagnostic/recovery loop + toCodemode() MCP/CLI round-trip
//   4. Fountain moldMode:"boolean" constraint optimization, draft repair & CLI --packet
//   5. 40-op endurance, blood_poly.wasm heap ceiling, bit-exact determinism & empty/invalid operand resilience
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
import { compileCodemodeScript, createForge } from '../sdk/index.mjs';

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

assert.ok(forge.versions.poly >= 101, `Expected blood_poly version >= 101, got ${forge.versions.poly}`);

function assertManifold(solid, label, { components = null, genus = null, euler = null, expectedVol = null, volTolPct = 0.5 } = {}) {
  const r = solid.validate();
  assert.equal(r.isManifold, true, `${label}: expected manifold, got open=${r.openEdges} nonm=${r.nonManifoldEdges} tri=${r.triCount} vol=${r.volumeMm3}`);
  assert.equal(r.openEdges, 0, `${label}: openEdges=${r.openEdges}`);
  assert.equal(r.nonManifoldEdges, 0, `${label}: nonManifoldEdges=${r.nonManifoldEdges}`);
  assert.ok(r.volumeMm3 > 0, `${label}: non-positive volume ${r.volumeMm3}`);
  if (components !== null) assert.equal(r.components, components, `${label}: components=${r.components} != ${components}`);
  if (genus !== null) assert.equal(r.genus, genus, `${label}: genus=${r.genus} != ${genus}`);
  if (euler !== null) assert.equal(r.euler, euler, `${label}: euler=${r.euler} != ${euler}`);
  if (expectedVol !== null) {
    const errPct = Math.abs(r.volumeMm3 - expectedVol) / Math.max(1e-6, expectedVol) * 100;
    assert.ok(errPct <= volTolPct, `${label}: volume ${r.volumeMm3.toFixed(3)} vs expected ${expectedVol.toFixed(3)} (err ${errPct.toFixed(3)}% > ${volTolPct}%)`);
  }
  return r;
}

function assertValidBinaryStl(bytes, label) {
  const buf = Buffer.from(bytes);
  assert.ok(buf.length >= 84, `${label}: STL too small (${buf.length} B)`);
  const triCount = buf.readUInt32LE(80);
  assert.ok(triCount >= 4, `${label}: STL expected >=4 tris, got ${triCount}`);
  assert.equal(buf.length, 84 + triCount * 50, `${label}: STL byte length mismatch`);
  return triCount;
}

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

function countUniqueColors(rgb, cap = 30) {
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

console.log('Running 5 Item #2 (blood_poly.wasm v101 3D Boolean CSG) dogfood tests...');

// ---------------------------------------------------------------------------
// Dogfood Test 1: Rounded enclosure 15-size matrix + extreme cutouts + MCP loop
// ---------------------------------------------------------------------------
{
  const sizes = [
    [80, 60, 20], [90, 60, 8], [100, 70, 8], [110, 76, 6], [120, 80, 12],
    [95, 65, 10], [70, 50, 10], [140, 90, 15], [85, 55, 7], [105, 72, 9],
    [60, 45, 5], [130, 85, 14], [100, 60, 11], [115, 78, 6], [75, 55, 12],
  ];
  for (const [L, W, R] of sizes) {
    const rep = forge.design({
      kind: 'enclosure',
      length: L,
      width: W,
      height: 32,
      cornerR: R,
      mountingEars: true,
      cutouts: [
        { face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 6, r: 1.5 },
        { face: 'back', type: 'circle', x: 10, y: 14, r: 4 },
      ],
    });
    assert.equal(rep.ok, true, `Enclosure ${L}x${W} R=${R} failed: ${rep.warnings.join('; ')}`);
    assert.equal(rep.metrics.printPartsWatertight, true, `Enclosure ${L}x${W} R=${R} printPartsWatertight`);
    for (const pp of rep.printParts) {
      assertManifold(pp, `enc_${L}x${W}_R${R}_${pp.name}`, { components: 1 });
    }
  }

  // Extreme cutout & lid combinations: overlapping figure-8, top-edge notch, 45° rotated slot, large cornerR, custom bosses, flat & none lids
  const extremeCases = [
    {
      label: 'overlapping_notch_rot45',
      spec: {
        kind: 'enclosure', length: 100, width: 70, height: 34, cornerR: 8, mountingEars: true,
        cutouts: [
          { face: 'front', type: 'circle', x: -4, y: 14, r: 6 },
          { face: 'front', type: 'circle', x: 4, y: 14, r: 6 },
          { face: 'back', type: 'rect', x: 0, y: 28, w: 20, h: 12 },
          { face: 'left', type: 'roundedRect', x: 0, y: 8, w: 14, h: 8, r: 2 },
          { face: 'right', type: 'slot', x: 0, y: 16, len: 18, width: 4, rotDeg: 45 },
        ],
      },
      expectedPrints: 2,
    },
    {
      label: 'large_R_custom_bosses_flat',
      spec: {
        kind: 'enclosure', length: 80, width: 60, height: 30, cornerR: 20, lidType: 'flat', mountingEars: true,
        bosses: [{ x: -18, z: -12, h: 12 }, { x: 18, z: 12, h: 12 }],
        cutouts: [
          { face: 'front', type: 'circle', x: 0, y: 12, r: 5 },
          { face: 'left', type: 'slot', x: 0, y: 12, len: 12, width: 3 },
        ],
      },
      expectedPrints: 2,
    },
    {
      label: 'lid_none_no_bosses',
      spec: {
        kind: 'enclosure', length: 90, width: 60, height: 28, cornerR: 8, lidType: 'none', bosses: false,
        cutouts: [{ face: 'front', type: 'rect', x: 0, y: 10, w: 16, h: 8 }],
      },
      expectedPrints: 1,
    },
  ];
  for (const ec of extremeCases) {
    const rep = forge.design(ec.spec);
    assert.equal(rep.ok, true, `${ec.label}: expected ok=true, warnings=${rep.warnings.join('; ')}`);
    assert.equal(rep.metrics.printPartsWatertight, true, `${ec.label}: printPartsWatertight`);
    assert.equal(rep.printParts.length, ec.expectedPrints, `${ec.label}: printParts count`);
    for (const pp of rep.printParts) {
      assertManifold(pp, `${ec.label}_${pp.name}`, { components: 1 });
    }
  }

  // Full MCP design -> patch -> inspect(view, iso_back, sectionPct:45) -> export_artifacts(packet:true)
  const tmp = mkdtempSync(join(tmpdir(), 'bf-df2-1-'));
  const mcp = new McpClient();
  try {
    const init = await mcp.req('initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.serverInfo.version, VERSION);

    const dRes = await mcp.req('tools/call', {
      name: 'design',
      arguments: {
        buildId: 'df2_enc',
        detail: 'fast',
        spec: {
          kind: 'enclosure',
          title: 'Item2 Dogfood Case',
          length: 105,
          width: 72,
          height: 36,
          cornerR: 8,
          mountingEars: true,
          cutouts: [
            { face: 'front', type: 'roundedRect', x: 0, y: 12, w: 14, h: 6, r: 1.5 },
            { face: 'back', type: 'circle', x: 14, y: 15, r: 5 },
          ],
        },
      },
    });
    const dJson = JSON.parse(dRes.content[0].text);
    assert.equal(dJson.ok, true);
    assert.equal(dJson.metrics.cornerRApplied, 8);
    assert.equal(dJson.metrics.printPartsWatertight, true);
    decodeAndVerifyPng(Buffer.from(dRes.content[1].data, 'base64'), 960, 640);

    const pRes = await mcp.req('tools/call', {
      name: 'patch_design',
      arguments: {
        buildId: 'df2_enc',
        newBuildId: 'df2_enc_v2',
        detail: 'fast',
        patch: {
          cornerR: 10,
          addCutouts: [
            { face: 'left', type: 'slot', x: 0, y: 16, len: 18, width: 3.5 },
            { face: 'right', type: 'rect', x: 0, y: 14, w: 12, h: 9 },
          ],
        },
      },
    });
    const pJson = JSON.parse(pRes.content[0].text);
    assert.equal(pJson.ok, true);
    assert.equal(pJson.metrics.cornerRApplied, 10);
    assert.equal(pJson.metrics.printPartsWatertight, true);
    assert.equal(pJson.diff.metricsDelta.cornerRApplied.before, 8);
    assert.equal(pJson.diff.metricsDelta.cornerRApplied.after, 10);

    const vRes = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df2_enc_v2', section: 'view', view: 'iso_back', sectionPct: 45 },
    });
    const vBytes = Buffer.from(vRes.content[0].data, 'base64');
    const vDec = decodeAndVerifyPng(vBytes, 1200, 800);
    const amber = countAmberPx(vDec.rgb);
    assert.ok(amber > 200, `Expected >200 warm amber interior pixels on rounded enclosure iso_back cut 45%, got ${amber}`);
    savePng('df2_1_rounded_enc_cut.png', vBytes);

    const expRes = await mcp.req('tools/call', {
      name: 'export_artifacts',
      arguments: { buildId: 'df2_enc_v2', outDir: tmp, name: 'df2_case', packet: true, detail: 'fast' },
    });
    const expJson = JSON.parse(expRes.content[0].text);
    assert.equal(expJson.ok, true);
    const bed3mf = join(tmp, 'df2_case_bed.3mf');
    const bedStl = join(tmp, 'df2_case_bed.stl');
    assert.ok(existsSync(bed3mf) && existsSync(bedStl), 'Missing packet bed 3MF/STL');
    const mfStats = verify3mfPython(bed3mf, { expectedMeshes: 2 });
    const stlTris = assertValidBinaryStl(readFileSync(bedStl), 'df2_case_bed.stl');
    console.log(`  PASS  1. 15 rounded sizes + 3 extreme cutout cases + MCP loop (bed.3mf meshes=${mfStats.meshes}, tris=${mfStats.totalTris}, bed.stl tris=${stlTris}, amber=${amber} px)`);
  } finally {
    await mcp.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Dogfood Test 2: 12-op NEMA-17 manifold + 90°/45° tube copes + 2x2 flush grid
// ---------------------------------------------------------------------------
{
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
  const nema = block.union(flange).subtract(flangeHole).withMeta({ name: 'nema17_manifold', color: [0.36, 0.56, 0.78], metalness: 0.7, roughness: 0.28, material: 'al_6061_t6' });

  // Independent analytical volume via polygon area * height + 1D Simpson rule for perpendicular cylinder intersection
  const polyArea = (r, segs) => segs * 0.5 * r * r * Math.sin((2 * Math.PI) / segs);
  const vBlock = 50 * 20 * 50;
  const vPilot = polyArea(11, 32) * 4;
  const vBore = polyArea(7, 28) * 16;
  const vM3 = 4 * (polyArea(1.7, 16) * 14 + polyArea(3.2, 16) * 6);
  const vWireFull = polyArea(4, 20) * 50;
  // Exact integral for perpendicular cylinder overlap of radii r1=7, r2=4 (Simpson n=100)
  let simpson = 0;
  const r1 = 7, r2 = 4, N = 100, h = (2 * r2) / N;
  for (let i = 0; i <= N; i++) {
    const z = -r2 + i * h;
    const f = Math.sqrt(Math.max(0, r1 * r1 - z * z)) * Math.sqrt(Math.max(0, r2 * r2 - z * z));
    simpson += (i === 0 || i === N ? 1 : (i % 2 === 1 ? 4 : 2)) * f;
  }
  const vCylOverlap = 4 * (h / 3) * simpson;
  const vFlangeNet = 8 * 35 * 42 - polyArea(4, 20) * 8;
  const expNemaVol = vBlock - vPilot - vBore - vM3 - (vWireFull - vCylOverlap) + vFlangeNet;
  const rNema = assertManifold(nema, 'nema17_manifold', { components: 1, genus: 7, euler: -12, expectedVol: expNemaVol, volTolPct: 0.5 });

  assertValidBinaryStl(nema.toBinarySTL(), 'nema17_manifold.stl');
  const tmp2 = mkdtempSync(join(tmpdir(), 'bf-df2-2-'));
  try {
    const p3mf = join(tmp2, 'nema17.3mf');
    writeFileSync(p3mf, forge.export3MF([nema], 'NEMA-17 Manifold'));
    verify3mfPython(p3mf, { expectedMeshes: 1 });
  } finally {
    rmSync(tmp2, { recursive: true, force: true });
  }

  // 90° hollow steel tube T-joint cope & union
  const main90 = Solid.beamBetween([-100, 0, 0], [100, 0, 0], 50, 50, 3.2, 0, 0, { name: 'main90', material: 'steel_a500b' });
  const main90Outer = Solid.beamBetween([-100, 0, 0], [100, 0, 0], 50, 50, 0);
  const branch90 = Solid.beamBetween([0, 0, 0], [0, 0, 120], 40, 40, 3.2);
  const coped90 = branch90.subtract(main90Outer);
  const welded90 = main90.union(coped90);
  assertManifold(coped90, 'tube_cope_90', { components: 1, genus: 1 });
  assertManifold(welded90, 'tube_weld_90', { components: 1, genus: 1 });

  // 45° oblique hollow steel tube saddle cope & union
  const main45 = Solid.beamBetween([-120, 0, 0], [120, 0, 0], 50, 75, 3.2, 0, 0, { name: 'main45', color: [0.46, 0.52, 0.58], metalness: 0.85, roughness: 0.34, material: 'steel_a500b' });
  const main45Outer = Solid.beamBetween([-120, 0, 0], [120, 0, 0], 50, 75, 0);
  const brace45 = Solid.beamBetween([0, 0, 0], [120, 120, 0], 40, 40, 3.2);
  const coped45 = brace45.subtract(main45Outer);
  const welded45 = main45.union(coped45).withMeta({ name: 'saddle_cope_45', color: [0.46, 0.52, 0.58], metalness: 0.85, roughness: 0.34, material: 'steel_a500b' });
  assertManifold(coped45, 'tube_cope_45', { components: 1, genus: 1 });
  assertManifold(welded45, 'tube_weld_45', { components: 1, genus: 1 });

  // 2x2 flush coplanar box grid via Solid.unionAll
  const grid = Solid.unionAll([
    Solid.box(10, 10, 10, false),
    Solid.box(10, 10, 10, false).translate(10, 0, 0),
    Solid.box(10, 10, 10, false).translate(0, 0, 10),
    Solid.box(10, 10, 10, false).translate(10, 0, 10),
  ]);
  assertManifold(grid, 'flush_2x2_grid', { components: 1, genus: 0, euler: 2, expectedVol: 4000, volTolPct: 0.05 });

  // 45° oblique cross-pipe union + hollow bore subtract
  const pMain = Solid.cylinder(60, 15, 15, 32, true);
  const pBranch = Solid.cylinder(50, 10, 10, 24, true).rotateZ(45).translate(12, 0, 0);
  const pHollow = pMain.union(pBranch).subtract(Solid.cylinder(70, 11, 11, 24, true));
  assertManifold(pHollow, 'oblique_cross_pipe_hollow', { components: 1, genus: 1 });

  // Render section-cut PNG of NEMA-17 manifold + oblique steel cope PNG
  const nemaRep = forge.assembly('NEMA-17 Manifold').add(nema).verify('3d_print');
  const nemaPng = forge.renderBlueprintPNG(nemaRep, { view: 'iso', sectionPct: 45 });
  const nemaDec = decodeAndVerifyPng(nemaPng, 1200, 800);
  assert.ok(countUniqueColors(nemaDec.rgb) > 20, 'NEMA-17 cut PNG must have >20 colors');
  const nemaAmber = countAmberPx(nemaDec.rgb);
  assert.ok(nemaAmber > 200, `Expected >200 warm amber cut pixels on NEMA-17 section 45%, got ${nemaAmber}`);
  savePng('df2_2_nema17_cut.png', nemaPng);

  const tubeRep = forge.assembly('45deg Saddle Cope').add(welded45).verify('steel_frame');
  const tubePng = forge.renderBlueprintPNG(tubeRep, { view: 'iso', detail: 'high' });
  const tubeDec = decodeAndVerifyPng(tubePng, 1200, 800);
  assert.ok(countUniqueColors(tubeDec.rgb) > 20, 'Tube cope PNG must have >20 colors');
  savePng('df2_2_tube_cope.png', tubePng);

  console.log(`  PASS  2. NEMA-17 12-op (genus=${rNema.genus}, vol=${rNema.volumeCm3.toFixed(2)} cm3, amber=${nemaAmber} px) + 90°/45° tube copes + 2x2 grid + oblique pipe`);
}

// ---------------------------------------------------------------------------
// Dogfood Test 3: Declarative boolean assembly + empty-boolean recovery + codemode round-trip
// ---------------------------------------------------------------------------
{
  const mcp = new McpClient();
  try {
    await mcp.req('initialize', { protocolVersion: '2024-11-05' });
    const badRes = await mcp.req('tools/call', {
      name: 'design',
      arguments: {
        buildId: 'df2_asm_bad',
        detail: 'fast',
        spec: {
          kind: 'assembly',
          domain: '3d_print',
          title: 'Boolean Recovery Case',
          strictInterference: true,
          parts: [
            { name: 'a', shape: 'box', sx: 10, sy: 10, sz: 10, centered: true, toolOnly: true },
            { name: 'b', shape: 'box', sx: 10, sy: 10, sz: 10, centered: true, translate: [50, 0, 0], toolOnly: true },
            { name: 'bad_int', shape: 'boolean', op: 'intersect', base: 'a', tools: ['b'] },
          ],
        },
      },
    });
    const badJson = JSON.parse(badRes.content[0].text);
    assert.equal(badJson.ok, false, 'Empty boolean intersection must report ok=false');
    assert.ok(badJson.warnings.some((w) => w.includes('is empty (0 triangles)')), `Expected empty-part warning, got ${JSON.stringify(badJson.warnings)}`);
    assert.ok(badJson.hints.length > 0 && badJson.hints.some((h) => /overlap|alignment/i.test(h)), `Expected overlap/alignment hint, got ${JSON.stringify(badJson.hints)}`);

    // Verify inspect_build view and to3MF do not crash on empty boolean build
    const badView = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df2_asm_bad', section: 'view', view: 'iso', detail: 'fast' },
    });
    decodeAndVerifyPng(Buffer.from(badView.content[0].data, 'base64'), 960, 640);
    const badTmp = mkdtempSync(join(tmpdir(), 'bf-df2-3-empty-'));
    try {
      const eOut = await mcp.req('tools/call', {
        name: 'export_artifacts',
        arguments: { buildId: 'df2_asm_bad', outDir: badTmp, name: 'empty_asm', threeMf: true },
      });
      const eJson = JSON.parse(eOut.content[0].text);
      assert.equal(eJson.ok, true);
    } finally {
      rmSync(badTmp, { recursive: true, force: true });
    }

    // Recover via patch_design removing bad_int and adding rich CSG bracket using subtract, unionWith, intersectWith, shape:'boolean', toolOnly
    const goodRes = await mcp.req('tools/call', {
      name: 'patch_design',
      arguments: {
        buildId: 'df2_asm_bad',
        newBuildId: 'df2_asm_good',
        detail: 'high',
        patch: {
          removeParts: ['bad_int', 'a', 'b'],
          addParts: [
            { name: 'hole_l', shape: 'cylinder', h: 30, r: 4, segs: 20, centered: true, translate: [-18, 6, 0], toolOnly: true },
            { name: 'hole_r', shape: 'cylinder', h: 30, r: 4, segs: 20, centered: true, translate: [18, 6, 0], toolOnly: true },
            { name: 'pocket', shape: 'box', sx: 20, sy: 6, sz: 20, centered: true, translate: [0, 12, 0], toolOnly: true },
            { name: 'gusset_src', shape: 'box', sx: 14, sy: 10, sz: 14, centered: true, translate: [0, 5, 0], toolOnly: true },
            { name: 'gusset_env', shape: 'box', sx: 20, sy: 20, sz: 20, centered: true, translate: [0, 5, 0], toolOnly: true },
            { name: 'gusset', shape: 'box', sx: 14, sy: 10, sz: 14, centered: true, translate: [0, 5, 0], intersectWith: ['gusset_env'], toolOnly: true },
            { name: 'base_raw', shape: 'box', sx: 60, sy: 12, sz: 30, restOnFloor: 0, subtract: ['hole_l', 'hole_r', 'pocket'], unionWith: ['gusset'], toolOnly: true },
            { name: 'cap_pad', shape: 'box', sx: 14, sy: 4, sz: 14, centered: true, translate: [0, 11, 0], toolOnly: true },
            { name: 'bracket', shape: 'boolean', op: 'union', base: 'base_raw', tools: ['cap_pad'], material: 'petg' },
          ],
        },
      },
    });
    const goodJson = JSON.parse(goodRes.content[0].text);
    assert.equal(goodJson.ok, true, `Recovered boolean assembly failed: ${JSON.stringify(goodJson.warnings)}`);
    assert.equal(goodJson.diff.okChanged, true);
    assert.equal(goodJson.interferences.length, 0);
    assert.equal(goodJson.metrics.watertight, true);
    assert.equal(goodJson.metrics.openEdges, 0);
    savePng('df2_3_assembly_bool.png', Buffer.from(goodRes.content[1].data, 'base64'));

    // Verify exact genus=2 via SDK on the recovered bracket
    const cmRes = await mcp.req('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'df2_asm_good', section: 'codemode' },
    });
    const cmSrc = cmRes.content[0].text;
    const compiled = await compileCodemodeScript(cmSrc, forge, {});
    const rtRep = await compiled.build(forge, compiled.meta?.defaults || {});
    assert.equal(rtRep.ok, true);
    assertManifold(rtRep.parts[0].solid, 'recovered_bracket', { components: 1, genus: 2, euler: -2 });
    assert.ok(Math.abs(rtRep.metrics.volumeCm3 - goodJson.metrics.volumeCm3) < 0.02, 'compileCodemodeScript volume mismatch');

    // Run ejected codemode script via CLI `--eval`
    const cliOut = execFileSync('node', [CLI_BIN, 'run', '--eval', cmSrc], { cwd: ROOT, encoding: 'utf8' });
    const cliJson = JSON.parse(cliOut);
    assert.equal(cliJson.ok, true);
    assert.ok(Math.abs(cliJson.metrics.volumeCm3 - goodJson.metrics.volumeCm3) < 0.02, 'CLI --eval volume mismatch');
    console.log(`  PASS  3. Empty-boolean warning/hint -> MCP patch recovery (genus=2, vol=${goodJson.metrics.volumeCm3} cm3) -> codemode SDK & CLI round-trip`);
  } finally {
    await mcp.close();
  }
}

// ---------------------------------------------------------------------------
// Dogfood Test 4: Fountain moldMode:"boolean" optimize, draft repair & CLI --packet
// ---------------------------------------------------------------------------
{
  const badSpec = {
    kind: 'fountain',
    title: 'Boolean Mold Draft Audit',
    basinRadius: 210,
    basinHeight: 175,
    wallThick: 28,
    draftDeg: 1,
    includeMold: true,
    moldMode: 'boolean',
    moldGap: 60,
  };
  const badRep = forge.design(badSpec);
  assert.equal(badRep.ok, false, 'draftDeg=1 boolean fountain must fail ok');
  assert.equal(badRep.metrics.moldMode, 'boolean');
  assertManifold(badRep.parts.find((p) => p.solid.name === 'mold_half_left').solid, 'bad_fnt_mold_L', { components: 1 });
  assertManifold(badRep.parts.find((p) => p.solid.name === 'mold_half_right').solid, 'bad_fnt_mold_R', { components: 1 });

  const opt = await forge.optimize(badSpec, { constraints: { maxWeightKg: 26 }, objective: 'mass' });
  assert.equal(opt.metAllConstraints, true, `Fountain optimize failed: ${opt.explanation}`);
  assert.equal(opt.bestReport.ok, true);
  assert.equal(opt.bestReport.metrics.moldMode, 'boolean');
  assert.ok(opt.bestReport.metrics.curedWeightKg <= 26, `Expected <=26 kg, got ${opt.bestReport.metrics.curedWeightKg}`);
  assert.ok(opt.bestReport.metrics.appliedDraftDeg >= 3, `Expected draft >=3°, got ${opt.bestReport.metrics.appliedDraftDeg}`);
  const winL = assertManifold(opt.bestReport.parts.find((p) => p.solid.name === 'mold_half_left').solid, 'opt_fnt_mold_L', { components: 1 });
  const winR = assertManifold(opt.bestReport.parts.find((p) => p.solid.name === 'mold_half_right').solid, 'opt_fnt_mold_R', { components: 1 });
  assert.ok(Math.abs(winL.volumeMm3 - winR.volumeMm3) / winL.volumeMm3 < 0.01, 'Winning boolean mold halves volume mismatch');

  const tmp4 = mkdtempSync(join(tmpdir(), 'bf-df2-4-'));
  try {
    const specFile = join(tmp4, 'fnt_bool.json');
    const pktDir = join(tmp4, 'pkt');
    writeFileSync(specFile, JSON.stringify(opt.bestSpec, null, 2));
    const cliOut = execFileSync('node', [
      CLI_BIN, 'design', '--spec', specFile,
      '--color-by', 'mold_draft', '--view', 'iso', '--detail', 'fast',
      '--out-dir', pktDir, '--out-name', 'fnt_bool', '--packet',
    ], { cwd: ROOT, encoding: 'utf8' });
    const cliJson = JSON.parse(cliOut);
    assert.equal(cliJson.ok, true);
    for (const f of ['README_SHOP.md', 'fnt_bool.blueprint.png', 'fnt_bool.blueprint.svg', 'fnt_bool.3mf', 'fnt_bool.stl', 'fnt_bool.codemode.mjs', 'fnt_bool.report.json']) {
      assert.ok(existsSync(join(pktDir, f)), `Missing fountain packet file ${f}`);
    }
    const shopMd = readFileSync(join(pktDir, 'README_SHOP.md'), 'utf8');
    assert.ok(shopMd.includes('3D boolean cavity'), 'README_SHOP.md missing "3D boolean cavity"');
    assert.ok(shopMd.includes('Watertight Manifold: YES') || shopMd.includes('**Watertight Manifold:** YES'), 'README_SHOP.md missing Watertight Manifold: YES');
    verify3mfPython(join(pktDir, 'fnt_bool.3mf'));
    const fntPng = readFileSync(join(pktDir, 'fnt_bool.blueprint.png'));
    decodeAndVerifyPng(fntPng, 960, 640);
    savePng('df2_4_fountain_bool_draft.png', fntPng);
    console.log(`  PASS  4. Fountain moldMode:"boolean" optimize (1°->${opt.bestReport.metrics.appliedDraftDeg}°, ${opt.bestReport.metrics.curedWeightKg} kg <= 26 kg, half vol=${(winL.volumeMm3 / 1e6).toFixed(2)} L) + CLI --packet`);
  } finally {
    rmSync(tmp4, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Dogfood Test 5: 40-op endurance, blood_poly heap ceiling, determinism & empty/invalid resilience
// ---------------------------------------------------------------------------
{
  const a = Solid.box(10, 10, 10, true);
  const empty = a.subtract(a);
  assert.equal(empty.isEmpty(), true);
  assert.equal(empty.union(a).validate().volumeMm3, 1000);
  assert.equal(a.union(empty).validate().volumeMm3, 1000);
  assert.equal(empty.subtract(a).isEmpty(), true);
  assert.equal(a.subtract(empty).validate().volumeMm3, 1000);
  assert.equal(empty.intersect(a).isEmpty(), true);
  assert.equal(a.intersect(empty).isEmpty(), true);
  assert.equal(Solid.unionAll([empty, a, empty]).validate().volumeMm3, 1000);
  assert.equal(Solid.subtractAll(a, [empty]).validate().volumeMm3, 1000);
  assert.equal(Solid.subtractAll(empty, [a]).isEmpty(), true);
  assert.throws(() => a.boolean('xor', a), /Unknown Solid boolean op/);

  // Bit-exact baseline snapshots before 40-op endurance
  const detEncSpec = {
    kind: 'enclosure', length: 95, width: 65, height: 32, cornerR: 9, mountingEars: true,
    cutouts: [{ face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 6, r: 1.5 }],
  };
  const refEnc = forge.design(detEncSpec).printParts[0];
  const refSph = Solid.sphere(12, 24, 14).subtract(Solid.box(24, 24, 24, true).translate(12, 0, 0));

  for (let i = 0; i < 40; i++) {
    const mode = i % 5;
    let res;
    if (mode === 0) {
      res = forge.design({
        kind: 'enclosure', length: 80 + (i % 5) * 10, width: 60 + (i % 4) * 5, height: 30, cornerR: 6 + (i % 4) * 2,
        cutouts: [{ face: 'front', type: 'circle', x: 0, y: 12, r: 4 }],
      }).printParts[0];
    } else if (mode === 1) {
      res = Solid.box(30, 30, 30, true).subtract(Solid.cylinder(40, 5 + (i % 4), 5 + (i % 4), 24, true).rotateX(90).translate((i % 3) - 1, 0, 0));
    } else if (mode === 2) {
      res = Solid.sphere(10 + (i % 3), 20, 12).subtract(Solid.box(20, 20, 20, true).translate(8, 0, 0));
    } else if (mode === 3) {
      res = Solid.cylinder(36, 7, 7, 20, true).union(Solid.cylinder(36, 7, 7, 20, true).rotateZ(45 + (i % 3) * 15));
    } else {
      res = Solid.box(12, 12, 12, false).union(Solid.box(12, 12, 12, false).translate(12, 0, 0));
    }
    assertManifold(res, `endurance_iter_${i}`);
  }

  const afterEnc = forge.design(detEncSpec).printParts[0];
  const afterSph = Solid.sphere(12, 24, 14).subtract(Solid.box(24, 24, 24, true).translate(12, 0, 0));
  assert.deepEqual(Array.from(afterEnc.verts), Array.from(refEnc.verts), 'Rounded enclosure verts must be bit-exact deterministic');
  assert.deepEqual(Array.from(afterEnc.tris), Array.from(refEnc.tris), 'Rounded enclosure tris must be bit-exact deterministic');
  assert.deepEqual(Array.from(afterSph.verts), Array.from(refSph.verts), 'Sphere-box verts must be bit-exact deterministic');
  assert.deepEqual(Array.from(afterSph.tris), Array.from(refSph.tris), 'Sphere-box tris must be bit-exact deterministic');

  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `Expected blood_poly WASM heap < 16 MB after 40 CSG ops, got ${polyHeapMb.toFixed(2)} MB`);

  const wasmBytes = readFileSync(resolve(ROOT, 'dist/blood_poly.wasm'));
  const imports = WebAssembly.Module.imports(new WebAssembly.Module(wasmBytes));
  assert.equal(imports.length, 0, `Expected 0 WASM imports in blood_poly.wasm, got ${imports.length}`);
  console.log(`  PASS  5. 40-op endurance (poly heap=${polyHeapMb.toFixed(2)} MB < 16 MB, bit-exact determinism, empty/invalid OK, 0 imports)`);
}

console.log('\nALL 5 ITEM #2 (blood_poly.wasm v101 3D Boolean CSG) DOGFOOD TESTS PASSED!');

// 5 end-to-end dogfood tests for Item #5: Parametric 3D Modifiers & Slicer-Native `.3MF`
// (`blood_poly.wasm` v104 + `blood_render.wasm` v102, `v0.10.0`).
// Zero Pillow — PNGs are decoded in pure JS via zlib.inflateSync; `.3MF` XML is verified via Python zipfile + ElementTree.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createForge, export3MF } from '../sdk/index.mjs';
import { VERSION } from '../sdk/version.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function runPy(code, args = []) {
  return execFileSync('python3', ['-c', code, ...args], { encoding: 'utf8' }).trim();
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function decodePng(pngBytes, rn) {
  const buf = Buffer.from(pngBytes);
  assert.ok(buf.length > 48, 'PNG must be non-empty');
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
  let off = 8, ihdr = null, sawIend = false;
  const idat = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    assert.ok(off + 12 + len <= buf.length, `Truncated PNG chunk ${type}`);
    const crcGot = buf.readUInt32BE(off + 8 + len);
    const crcExp = rn.crc32(buf.subarray(off + 4, off + 8 + len));
    assert.equal(crcGot, crcExp, `PNG chunk ${type} CRC mismatch`);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), bd: data[8], ct: data[9] };
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') { sawIend = true; break; }
    off += 12 + len;
  }
  assert.ok(ihdr && sawIend, 'PNG missing IHDR or IEND');
  assert.equal(ihdr.bd, 8);
  assert.equal(ihdr.ct, 2);
  const raw = inflateSync(Buffer.concat(idat));
  const rowStride = ihdr.w * 3;
  assert.equal(raw.length, ihdr.h * (rowStride + 1));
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
  return { w: ihdr.w, h: ihdr.h, rgb };
}

function countAmberPixels(rgb) {
  let count = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    if (r >= 200 && g >= 110 && g <= 215 && b <= 95 && r - b >= 120) count++;
  }
  return count;
}

class McpClient {
  constructor() {
    this.proc = spawn(process.execPath, [resolve(ROOT, 'bin/blood-forge-mcp.mjs')], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.nextId = 1;
    this.buf = '';
    this.pending = new Map();
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk.toString('utf8');
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      }
    });
  }
  req(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolveP, rejectP) => {
      this.pending.set(id, { resolve: resolveP, reject: rejectP });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  close() { this.proc.kill(); }
}

const VALIDATE_3MF_PY = `
import sys, zipfile, xml.etree.ElementTree as ET, json, re
z = zipfile.ZipFile(sys.argv[1])
names = sorted(z.namelist())
expected = sorted(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/model_settings.config', 'Metadata/Slic3r_PE_model.config', 'Metadata/slice_info.config'])
assert names == expected, f"Expected {expected}, got {names}"
raw_sum = sum(i.file_size for i in z.infolist())
comp_sum = sum(i.compress_size for i in z.infolist())
for n in names:
    ET.fromstring(z.read(n))
ns = {'c':'http://schemas.microsoft.com/3dmanufacturing/core/2015/02','m':'http://schemas.microsoft.com/3dmanufacturing/material/2015/02'}
mdl = ET.fromstring(z.read('3D/3dmodel.model'))
ms = ET.fromstring(z.read('Metadata/model_settings.config'))
pr = ET.fromstring(z.read('Metadata/Slic3r_PE_model.config'))
si = ET.fromstring(z.read('Metadata/slice_info.config'))
objs = mdl.findall('.//c:object', ns)
cols = mdl.findall('.//m:colorgroup/m:color', ns)
bases = mdl.findall('.//c:basematerials/c:base', ns)
plates = ms.findall('plate')
fils = si.findall('.//filament')
meta = {m.attrib['name']: (m.text or '') for m in mdl.findall('c:metadata', ns)}
print(json.dumps({
  'objects': len(objs),
  'colors': len(cols),
  'bases': len(bases),
  'plates': len(plates),
  'prusaObjects': len(pr.findall('object')),
  'filaments': sorted(list(set(f.attrib.get('type','') for f in fils))),
  'extruders': sorted(list(set(m.attrib['value'] for m in ms.findall(".//object/metadata[@key='extruder']")))),
  'wallLoops': [m.attrib['value'] for m in ms.findall(".//object/metadata[@key='wall_loops']")],
  'objNames': [o.attrib.get('name','') for o in objs],
  'title': meta.get('Title',''),
  'paintedTris': len(mdl.findall('.//c:triangle[@p1]', ns)),
  'totalTris': len(mdl.findall('.//c:triangle', ns)),
  'ratio': round(raw_sum / max(1, comp_sum), 2),
}))
`;

const forge = await createForge();
const { Solid, CrossSection } = forge;
const rn = forge.render;

assert.ok(forge.versions.poly >= 104, `Expected poly >= 104, got ${forge.versions.poly}`);
assert.equal(forge.versions.render, 103);
console.log(`Running 5 Item #5 (blood_poly v${forge.versions.poly} + blood_render v103) dogfood tests...`);

// Dogfood Test 1: MCP v0.10.0 repair loop + sectionPct=50 amber wall PNG + packet/bed .3MF export
{
  const mcp = new McpClient();
  const tmp1 = mkdtempSync(join(tmpdir(), 'bf-df5-1-'));
  try {
    const init = await mcp.req('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'df5', version: '1.0' } });
    assert.equal(init.serverInfo.version, VERSION);

    // Thin-walled shelled PLA housing (0.7mm triggers print warning / fragile shell) + PETG lid
    const badSpec = {
      kind: 'assembly',
      title: 'Dual Material Shelled Housing',
      domain: '3d_print',
      parts: [
        { name: 'housing', shape: 'box', sx: 50, sy: 24, sz: 40, centered: true, chamfer: 1.5, shell: { thickness: 0.7, openFaces: ['top'] }, restOnFloor: true, extruder: 1, plate: 1, wallLoops: 4, infillPct: 25, material: 'pla' },
        { name: 'lid', shape: 'box', sx: 50, sy: 5, sz: 40, centered: true, fillet: { radius: 1.0, segments: 3, edgeFilter: 'top' }, placeOnTopOf: 'housing', extruder: 2, plate: 2, wallLoops: 3, infillPct: 30, material: 'petg_black' },
      ],
    };
    const dBad = await mcp.req('tools/call', { name: 'design', arguments: { spec: badSpec, buildId: 'bad', includeBlueprintPng: false } });
    const badJson = JSON.parse(dBad.content[0].text);
    const badSlice = await mcp.req('tools/call', { name: 'inspect_build', arguments: { buildId: 'bad', section: 'slice', layerHeightMm: 0.25, nozzleWidthMm: 0.8 } });
    const badSliceJson = JSON.parse(badSlice.content[0].text);
    assert.ok(badSliceJson.thinWallLayerCount > 0 || badSliceJson.thinWallLayers?.length > 0 || (badJson.warnings && badJson.warnings.length > 0) || badSliceJson.warnings?.length > 0, `Expected thin-wall signal for 0.7mm shell, got slice=${JSON.stringify(badSliceJson.warnings)}`);

    // Cross-section blueprint at 50% height must decode cleanly and show amber cut walls
    const secRes = await mcp.req('tools/call', { name: 'inspect_build', arguments: { buildId: 'bad', section: 'view', sectionPct: 50, view: 'iso' } });
    const pngItem = secRes.content.find((c) => c.type === 'image');
    assert.ok(pngItem && pngItem.data, 'Expected PNG image from inspect_build blueprint sectionPct=50');
    const dec = decodePng(Buffer.from(pngItem.data, 'base64'), rn);
    const amberPx = countAmberPixels(dec.rgb);
    assert.ok(amberPx > 200, `Expected amber cut-wall pixels > 200 at sectionPct=50, got ${amberPx}`);

    // Patch shell thickness 0.7 -> 2.4mm
    const pRes = await mcp.req('tools/call', {
      name: 'patch_design',
      arguments: {
        buildId: 'bad',
        newBuildId: 'good',
        patch: {
          parts: [
            { name: 'housing', shape: 'box', sx: 50, sy: 24, sz: 40, centered: true, chamfer: 1.5, shell: { thickness: 2.4, openFaces: ['top'] }, restOnFloor: true, extruder: 1, plate: 1, wallLoops: 4, infillPct: 25, material: 'pla' },
            { name: 'lid', shape: 'box', sx: 50, sy: 5, sz: 40, centered: true, fillet: { radius: 1.0, segments: 3, edgeFilter: 'top' }, placeOnTopOf: 'housing', extruder: 2, plate: 2, wallLoops: 3, infillPct: 30, material: 'petg_black' },
          ],
        },
        includeBlueprintPng: false,
      },
    });
    const goodJson = JSON.parse(pRes.content[0].text);
    assert.equal(goodJson.ok, true, `Patched design should pass ok: ${JSON.stringify(goodJson.warnings)}`);

    const diffRes = await mcp.req('tools/call', { name: 'diff_builds', arguments: { beforeId: 'bad', afterId: 'good' } });
    const diffJson = JSON.parse(diffRes.content[0].text);
    assert.ok(diffJson.partsMoved?.length >= 1, 'Expected volume delta in partsMoved after thickening shell');
    assert.ok(diffJson.partsMoved.some((pm) => pm.name === 'housing' && pm.volumeDeltaCm3 > 5), `Expected housing volume increase, got ${JSON.stringify(diffJson.partsMoved)}`);

    const expRes = await mcp.req('tools/call', {
      name: 'export_artifacts',
      arguments: { buildId: 'good', outDir: tmp1, name: 'sensor_housing', packet: true, printBed: true, bedW: 160, bedD: 140, slicer: 'all', wallLoops: 4 },
    });
    const expJson = JSON.parse(expRes.content[0].text);
    assert.equal(expJson.ok, true);
    const mfPath = join(tmp1, 'sensor_housing.3mf');
    const bedMfPath = join(tmp1, 'sensor_housing_bed.3mf');
    assert.ok(existsSync(mfPath), 'Missing sensor_housing.3mf');
    assert.ok(existsSync(bedMfPath), 'Missing sensor_housing_bed.3mf');
    const info = JSON.parse(runPy(VALIDATE_3MF_PY, [mfPath]));
    const bedInfo = JSON.parse(runPy(VALIDATE_3MF_PY, [bedMfPath]));
    assert.equal(info.objects, 2);
    assert.equal(info.plates, 2);
    assert.deepEqual(info.extruders, ['1', '2']);
    assert.ok(info.filaments.includes('PLA') && info.filaments.includes('PETG'), `Expected PLA+PETG, got ${info.filaments}`);
    assert.equal(bedInfo.objects, 2);
    console.log(`  PASS  1. MCP v0.10.0 repair loop (amber=${amberPx} px, housing +vol, .3mf=${info.ratio}×, bed plates=${bedInfo.plates})`);
  } finally {
    mcp.close();
    rmSync(tmp1, { recursive: true, force: true });
  }
}

// Dogfood Test 2: Enclosure edgeChamfer & edgeFillet + slice() + dual-extruder PLA/PETG .3MF
{
  const tmp2 = mkdtempSync(join(tmpdir(), 'bf-df5-2-'));
  try {
    for (const [label, extra] of [
      ['edgeChamfer', { edgeChamfer: 1.0 }],
      ['edgeFillet', { edgeFillet: 1.0 }],
    ]) {
      const enc = forge.design({
        kind: 'enclosure',
        title: `Case ${label}`,
        length: 78, width: 54, height: 28, wall: 2.6, cornerR: 5,
        lidMaterial: 'petg_black',
        ...extra,
      });
      assert.ok(enc.ok, `${label} enclosure failed: ${enc.warnings.join('; ')}`);
      assert.equal(enc.metrics.printPartsWatertight, true, `${label} printParts must be watertight`);
      assert.ok(enc.printParts.length >= 2);
      for (const pp of enc.printParts) {
        const vr = pp.validate();
        assert.equal(vr.isManifold, true, `${label} ${pp.name} not manifold`);
        assert.equal(vr.openEdges, 0);
        assert.equal(vr.nonManifoldEdges, 0);
      }
      const sl = enc.slice({ layerHeightMm: 0.2 });
      assert.ok(sl.layerCount > 20, `${label} expected >20 layers, got ${sl.layerCount}`);
      assert.ok(sl.massG.total > 5, `${label} expected mass >5g, got ${sl.massG.total}`);

      const mfBytes = enc.to3MF({ slicer: 'all' });
      const mfPath = join(tmp2, `${label}.3mf`);
      writeFileSync(mfPath, mfBytes);
      const info = JSON.parse(runPy(VALIDATE_3MF_PY, [mfPath]));
      assert.deepEqual(info.extruders, ['1', '2'], `${label} expected dual extruders`);
      assert.ok(info.filaments.includes('PLA') && info.filaments.includes('PETG'), `${label} filaments: ${info.filaments}`);
    }
    console.log('  PASS  2. Enclosure edgeChamfer & edgeFillet (watertight, sliced, dual-extruder PLA/PETG .3MF)');
  } finally {
    rmSync(tmp2, { recursive: true, force: true });
  }
}

// Dogfood Test 3: Forced multi-plate (>=2 plates) print-bed .3MF + Z-up bounds + bed.to3MF(0)
{
  const tmp3 = mkdtempSync(join(tmpdir(), 'bf-df5-3-'));
  try {
    const parts = [0, 1, 2, 3].map((i) =>
      Solid.box(82, 18, 68, true).chamfer(2).shell(2, { openFaces: ['top'] }).withMeta({
        name: `Bin_${i + 1}`,
        material: i % 2 === 0 ? 'pla' : 'petg',
        color: i % 2 === 0 ? [0.2, 0.55, 0.85] : [0.85, 0.35, 0.15],
      }),
    );
    const bed = forge.packForPrintBed(parts, { bedW: 150, bedD: 150 });
    assert.ok(bed.platesUsed >= 2, `Expected >=2 plates on 150x150 bed, got ${bed.platesUsed}`);

    const multiBytes = bed.to3MF({ slicer: 'all' });
    const multiPath = join(tmp3, 'multi.3mf');
    writeFileSync(multiPath, multiBytes);
    const boundsRes = JSON.parse(runPy(`
import sys, zipfile, xml.etree.ElementTree as ET, json
z = zipfile.ZipFile(sys.argv[1])
ns = {'c':'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'}
mdl = ET.fromstring(z.read('3D/3dmodel.model'))
ms = ET.fromstring(z.read('Metadata/model_settings.config'))
plates = ms.findall('plate')
assert len(plates) >= 2, f"Expected >=2 plates, got {len(plates)}"
item_xf = {}
for it in mdl.findall('.//c:build/c:item', ns):
    xf = it.attrib.get('transform', '1 0 0 0 1 0 0 0 1 0 0 0')
    item_xf[it.attrib['objectid']] = [float(x) for x in xf.split()]
assigned = set()
min_z = 1e9
max_x = -1e9
max_y = -1e9
min_x = 1e9
min_y = 1e9
for pl in plates:
    for mi in pl.findall('model_instance'):
        oid = mi.find("metadata[@key='object_id']").attrib['value']
        assigned.add(oid)
objs = {o.attrib['id']: o for o in mdl.findall('.//c:object', ns)}
assert assigned == set(objs.keys()), f"Assigned {assigned} != objects {set(objs.keys())}"
for oid, o in objs.items():
    m = item_xf[oid]
    for v in o.findall('.//c:vertex', ns):
        x, y, z0 = float(v.attrib['x']), float(v.attrib['y']), float(v.attrib['z'])
        tx = m[0]*x + m[3]*y + m[6]*z0 + m[9]
        ty = m[1]*x + m[4]*y + m[7]*z0 + m[10]
        tz = m[2]*x + m[5]*y + m[8]*z0 + m[11]
        min_x = min(min_x, tx); max_x = max(max_x, tx)
        min_y = min(min_y, ty); max_y = max(max_y, ty)
        min_z = min(min_z, tz)
assert min_x >= -0.05 and max_x <= 150.05, f"X out of [0,150]: [{min_x},{max_x}]"
assert min_y >= -0.05 and max_y <= 150.05, f"Y out of [0,150]: [{min_y},{max_y}]"
assert min_z >= -1e-3, f"Z below bed: {min_z}"
print(json.dumps({'plates': len(plates), 'parts': len(objs), 'minZ': round(min_z, 4), 'xy': [round(min_x,2), round(max_x,2), round(min_y,2), round(max_y,2)]}))
`, [multiPath]));

    // Backward-compatible single-plate bed.to3MF(0)
    const p0Bytes = bed.to3MF(0);
    const p0Path = join(tmp3, 'plate0.3mf');
    writeFileSync(p0Path, p0Bytes);
    const p0Count = bed.placements.filter((p) => p.plate === 0).length;
    const p0Info = JSON.parse(runPy(VALIDATE_3MF_PY, [p0Path]));
    assert.equal(p0Info.objects, p0Count, `bed.to3MF(0) expected ${p0Count} parts, got ${p0Info.objects}`);
    console.log(`  PASS  3. Multi-plate bed.3MF (${boundsRes.plates} plates, Z>=${boundsRes.minZ}, XY=${JSON.stringify(boundsRes.xy)}) + bed.to3MF(0) (${p0Count} parts)`);
  } finally {
    rmSync(tmp3, { recursive: true, force: true });
  }
}

// Dogfood Test 4: CLI v0.10.0 XML-hostile names + sparse triColors (>4x DEFLATE)
{
  const tmp4 = mkdtempSync(join(tmpdir(), 'bf-df5-4-'));
  try {
    const helpOut = execFileSync(process.execPath, [resolve(ROOT, 'bin/blood-forge.mjs'), '--help'], { encoding: 'utf8' });
    assert.ok(helpOut.includes(`v${VERSION}`), `CLI --help must mention v${VERSION}`);

    const hostileTitle = `Amp & <Bracket> "v2" 'test'`;
    const hostileName = `Flange <A&B> "1" 'x'`;
    const specPath = join(tmp4, 'hostile.json');
    writeFileSync(specPath, JSON.stringify({
      kind: 'assembly',
      title: hostileTitle,
      domain: '3d_print',
      parts: [
        { name: hostileName, shape: 'box', sx: 36, sy: 16, sz: 28, centered: true, chamfer: 1.5, restOnFloor: true, material: 'pla' },
      ],
    }));
    const outDir = join(tmp4, 'out');
    execFileSync(process.execPath, [
      resolve(ROOT, 'bin/blood-forge.mjs'), 'design',
      '--spec', specPath,
      '--out-dir', outDir, '--out-name', 'hostile',
      '--packet', '--3mf', '--print-bed', '--slicer', 'all', '--wall-loops', '4', '--infill', '30',
    ], { encoding: 'utf8' });
    const mfPath = join(outDir, 'hostile.3mf');
    const bedMfPath = join(outDir, 'hostile_bed.3mf');
    assert.ok(existsSync(mfPath) && existsSync(bedMfPath));
    const hInfo = JSON.parse(runPy(VALIDATE_3MF_PY, [mfPath]));
    assert.equal(hInfo.title, hostileTitle, `XML title round-trip mismatch: ${hInfo.title}`);
    assert.equal(hInfo.objNames[0], hostileName, `XML part name round-trip mismatch: ${hInfo.objNames[0]}`);
    assert.ok(hInfo.wallLoops.includes('4'), `Expected CLI --wall-loops 4, got ${hInfo.wallLoops}`);
    const hbInfo = JSON.parse(runPy(VALIDATE_3MF_PY, [bedMfPath]));
    assert.equal(hbInfo.objNames[0], hostileName, `Bed 3MF XML name round-trip mismatch: ${hbInfo.objNames[0]}`);

    // Sparse triColors on sphere/cylinder (>4x DEFLATE)
    const cyl = Solid.cylinder(30, 18, 18, 48, true).chamfer(1.2).withMeta({ name: 'Painted_Drum', color: [0.2, 0.4, 0.8] });
    const tCnt = cyl.tris.length / 3;
    const tc = new Int32Array(tCnt).fill(-1);
    let paintCount = 0;
    for (let i = 0; i < tCnt; i += 17) { tc[i] = 1; paintCount++; }
    const pBytes = export3MF([
      { solid: cyl, triColors: tc, wallLoops: 3 },
      { solid: Solid.box(10, 10, 10, true).translate(40, 0, 0).withMeta({ name: 'Accent', color: [0.9, 0.2, 0.1] }) },
    ], { title: 'Painted Test', slicer: 'all' });
    const pPath = join(tmp4, 'painted.3mf');
    writeFileSync(pPath, pBytes);
    const pInfo = JSON.parse(runPy(VALIDATE_3MF_PY, [pPath]));
    assert.equal(pInfo.paintedTris, paintCount, `Expected ${paintCount} painted tris, got ${pInfo.paintedTris}`);
    assert.ok(pInfo.ratio > 4.0, `Expected DEFLATE ratio > 4.0, got ${pInfo.ratio}`);
    console.log(`  PASS  4. CLI v0.10.0 XML-hostile round-trip + sparse triColors (${paintCount}/${pInfo.totalTris} tris, ${pInfo.ratio}× DEFLATE)`);
  } finally {
    rmSync(tmp4, { recursive: true, force: true });
  }
}

// Dogfood Test 5: Endurance (40 modifiers + 30 .3MF packs), determinism, heaps <16 MB, degenerate resilience, 0 imports
{
  const baseBox = Solid.box(28, 18, 22, true);
  const hCh1 = sha256(Buffer.from(baseBox.chamfer(2).verts.buffer));
  const hCh2 = sha256(Buffer.from(baseBox.chamfer(2).verts.buffer));
  assert.equal(hCh1, hCh2, 'Chamfer not deterministic');
  const hFl1 = sha256(Buffer.from(baseBox.fillet(2, { segments: 4 }).verts.buffer));
  const hFl2 = sha256(Buffer.from(baseBox.fillet(2, { segments: 4 }).verts.buffer));
  assert.equal(hFl1, hFl2, 'Fillet not deterministic');
  const hSh1 = sha256(Buffer.from(baseBox.shell(2, { openFaces: ['top'] }).verts.buffer));
  const hSh2 = sha256(Buffer.from(baseBox.shell(2, { openFaces: ['top'] }).verts.buffer));
  assert.equal(hSh1, hSh2, 'Shell not deterministic');
  const hMf1 = sha256(export3MF([baseBox], { title: 'Det' }));
  const hMf2 = sha256(export3MF([baseBox], { title: 'Det' }));
  assert.equal(hMf1, hMf2, 'export3MF not bit-exact deterministic');

  // Degenerate inputs must not crash or corrupt state
  const zeroCh = baseBox.chamfer(0);
  assert.equal(zeroCh.modifierInfo.appliedDistance, 0);
  assert.ok(zeroCh.validate().isManifold);
  const zeroSh = baseBox.shell(0);
  assert.equal(zeroSh.modifierInfo.appliedThickness, 0);
  const emptyS = new Solid(new Float64Array(0), new Uint32Array(0));
  assert.ok(emptyS.chamfer(2).isEmpty());
  assert.ok(emptyS.shell(2).isEmpty());
  const overCh = Solid.box(10, 10, 10, true).chamfer(50);
  assert.equal(overCh.modifierInfo.clamped, true);
  assert.ok(overCh.validate().isManifold && overCh.validate().volumeMm3 > 0);
  const overSh = Solid.box(20, 20, 20, true).shell(25);
  assert.equal(overSh.modifierInfo.clamped, true);
  assert.ok(overSh.validate().isManifold && overSh.validate().volumeMm3 > 0);

  // 40 modifier ops + 30 3MF packs
  for (let i = 0; i < 40; i++) {
    let s;
    if (i % 3 === 0) s = baseBox.chamfer(0.5 + (i % 4) * 0.4);
    else if (i % 3 === 1) s = baseBox.fillet(0.6 + (i % 3) * 0.4, { segments: 3 });
    else s = baseBox.shell(1.0 + (i % 3) * 0.5, { openFaces: ['top'] });
    assert.ok(s.validate().isManifold, `Endurance op ${i} failed manifold`);
    if (i < 30) {
      const b = export3MF([s], { title: `Pack_${i}`, slicer: 'all' });
      assert.ok(b.length > 500 && b[0] === 0x50 && b[1] === 0x4b);
    }
  }

  // Verify subsequent call matches original hash & heaps < 16 MB + 0 imports
  assert.equal(sha256(Buffer.from(baseBox.chamfer(2).verts.buffer)), hCh1, 'State corrupted after endurance');
  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  const renderHeapMb = forge.render.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `poly heap ${polyHeapMb.toFixed(2)} MB >= 16 MB`);
  assert.ok(renderHeapMb < 16, `render heap ${renderHeapMb.toFixed(2)} MB >= 16 MB`);
  for (const rel of ['dist/blood_poly.wasm', 'dist/blood_stiff.wasm', 'dist/blood_render.wasm']) {
    const mod = new WebAssembly.Module(readFileSync(resolve(ROOT, rel)));
    assert.equal(WebAssembly.Module.imports(mod).length, 0, `${rel} must have 0 imports`);
  }
  console.log(`  PASS  5. Endurance (40 mods + 30 .3MF, SHA-256 det, poly=${polyHeapMb.toFixed(2)} MB, render=${renderHeapMb.toFixed(2)} MB, 0 imports)`);
}

console.log('\nALL 5 ITEM #5 DOGFOOD TESTS PASSED!');

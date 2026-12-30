// Core test suite for Item #5: Parametric 3D Mesh Modifiers & Slicer-Native `.3MF`
// (`blood_poly.wasm` v104 + `blood_render.wasm` v102, `v0.10.0`).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createForge, export3MF, specToCodemode } from '../sdk/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function runPy(code, args = []) {
  return execFileSync('python3', ['-c', code, ...args], { encoding: 'utf8' }).trim();
}

const forge = await createForge();
const { CrossSection, Solid } = forge;

console.log('Testing Item #5: Parametric 3D Modifiers & Slicer-Native .3MF (v0.10.0)...');

// 1. Kernel versions, imports, exports, and combined gzip9 budget
{
  assert.ok(forge.versions.poly >= 104, `Expected poly >= v104, got ${forge.versions.poly}`);
  assert.equal(forge.versions.stiff, 101, `Expected stiff v101, got ${forge.versions.stiff}`);
  assert.equal(forge.versions.render, 102, `Expected render v102, got ${forge.versions.render}`);

  const specs = [
    ['dist/blood_poly.wasm', 27],
    ['dist/blood_stiff.wasm', 13],
    ['dist/blood_render.wasm', 16],
  ];
  let totalGz = 0;
  for (const [rel, expExports] of specs) {
    const buf = readFileSync(resolve(ROOT, rel));
    const mod = new WebAssembly.Module(buf);
    assert.equal(WebAssembly.Module.imports(mod).length, 0, `${rel} must have 0 imports`);
    assert.ok(WebAssembly.Module.exports(mod).length >= expExports, `${rel} expected >= ${expExports} exports`);
    totalGz += gzipSync(buf, { level: 9 }).length;
  }
  const gzKb = totalGz / 1024;
  assert.ok(totalGz < 220160, `Combined gzip9 ${totalGz} B >= 220,160 B (215 KB) budget`);
  console.log(`  PASS  1. Kernels poly=v${forge.versions.poly}(>=27), stiff=v101(13), render=v102(16), 0 imports, ${gzKb.toFixed(1)} KB gz9`);
}

// 2. Chamfer exact cube volume, 32-seg cylinder rim, and all edgeFilter modes
{
  const cube = Solid.box(20, 20, 20, true);
  const ch = cube.chamfer(2);
  const vCh = ch.validate();
  assert.ok(vCh.isManifold, `Cube chamfer not watertight: ${JSON.stringify(vCh)}`);
  assert.equal(vCh.openEdges, 0);
  assert.equal(vCh.nonManifoldEdges, 0);
  const expected = 20 ** 3 - 2 * 4 * (20 + 20 + 20) + (16 / 3) * 8; // 7562.6666667
  assert.ok(Math.abs(vCh.volumeMm3 - expected) / expected < 1e-6, `Cube chamfer vol=${vCh.volumeMm3}, expected=${expected}`);
  assert.equal(ch.modifierInfo.edgesModified, 12);
  assert.equal(ch.modifierInfo.clamped, false);

  const cyl = Solid.cylinder(20, 10, 10, 32, true);
  const cylCh = cyl.chamfer(1.5);
  const vCyl = cylCh.validate();
  assert.ok(vCyl.isManifold, 'Cylinder chamfer not watertight');
  assert.equal(cylCh.modifierInfo.edgesModified, 64, `Expected 64 rim edges, got ${cylCh.modifierInfo.edgesModified}`);
  assert.equal(cylCh.modifierInfo.clamped, false);
  assert.ok(vCyl.volumeMm3 < cyl.validate().volumeMm3 && vCyl.volumeMm3 > 0);

  // edgeFilter modes on box
  const chTop = cube.chamfer(2, { edgeFilter: 'top' });
  assert.equal(chTop.modifierInfo.edgesModified, 4);
  assert.ok(chTop.validate().isManifold);
  const chBot = cube.chamfer(2, { edgeFilter: 'bottom' });
  assert.equal(chBot.modifierInfo.edgesModified, 4);
  assert.ok(chBot.validate().isManifold);
  const chVert = cube.chamfer(2, { edgeFilter: 'vertical' });
  assert.equal(chVert.modifierInfo.edgesModified, 4);
  assert.ok(chVert.validate().isManifold);
  const chConvex = cube.chamfer(2, { edgeFilter: 'convex' });
  assert.equal(chConvex.modifierInfo.edgesModified, 12);

  // L-bracket concave filter
  const lProf = CrossSection.from([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]);
  const lBracket = lProf.extrude(20);
  const lConcave = lBracket.chamfer(2, { edgeFilter: 'concave' });
  assert.equal(lConcave.modifierInfo.edgesModified, 1, `Expected 1 concave edge, got ${lConcave.modifierInfo.edgesModified}`);
  assert.ok(lConcave.validate().isManifold, 'Concave chamfer not watertight');
  // Adding material to concave corner increases volume by 0.5 * d^2 * H = 40
  const lVolDiff = lConcave.validate().volumeMm3 - lBracket.validate().volumeMm3;
  assert.ok(Math.abs(lVolDiff - 40) < 1e-4, `Concave chamfer delta=${lVolDiff}, expected 40`);

  console.log(`  PASS  2. Chamfer cube (${vCh.volumeMm3.toFixed(4)} mm³), 32-seg cyl (64 edges), all 5 edgeFilters`);
}

// 3. Fillet segments=1,2,4,8 monotonic convergence + genus-1 hole plate
{
  const cube = Solid.box(20, 20, 20, true);
  const vols = [];
  for (const segs of [1, 2, 4, 8]) {
    const f = cube.fillet(2, { segments: segs });
    const v = f.validate();
    assert.ok(v.isManifold, `Fillet segs=${segs} not watertight`);
    assert.equal(f.modifierInfo.segments, segs);
    vols.push(v.volumeMm3);
  }
  // Larger segments approximate the circular arc from inside (more volume retained than flat bevel)
  for (let i = 1; i < vols.length; i++) {
    assert.ok(vols[i] > vols[i - 1], `Expected monotonic volume increase across segments: ${vols}`);
  }

  // Genus-1 hole plate
  const plate2d = CrossSection.rect(40, 30, true).subtract(CrossSection.circle(6, 24));
  const plate = plate2d.extrude(8);
  const pFil = plate.fillet(1.0, { segments: 3 });
  const pv = pFil.validate();
  assert.ok(pv.isManifold, 'Genus-1 plate fillet not watertight');
  assert.equal(pv.genus, 1, `Expected genus=1, got ${pv.genus}`);

  console.log(`  PASS  3. Fillet monotonic convergence (${vols.map((x) => x.toFixed(1)).join(' < ')}) + genus-1 plate`);
}

// 4. Shell: closed, open-top, open-pipe, outward, chained chamfer->shell
{
  const box = Solid.box(40, 30, 20, true);
  const vBox = box.validate().volumeMm3; // 24000

  const shOpenTop = box.shell(2, { openFaces: ['top'] });
  const vOpenTop = shOpenTop.validate();
  assert.ok(vOpenTop.isManifold, 'Open-top shell not watertight');
  const expOpenTop = 24000 - (40 - 4) * (30 - 2) * (20 - 4); // 24000 - 16128 = 7872
  assert.ok(Math.abs(vOpenTop.volumeMm3 - expOpenTop) < 1e-3, `Open-top vol=${vOpenTop.volumeMm3}, expected ${expOpenTop}`);

  const shClosed = box.shell(2);
  const vClosed = shClosed.validate();
  assert.ok(vClosed.isManifold, 'Closed shell not watertight');
  assert.equal(vClosed.components, 2, `Closed shell expected 2 components, got ${vClosed.components}`);
  const expClosed = 24000 - 36 * 26 * 16; // 24000 - 14976 = 9024
  assert.ok(Math.abs(vClosed.volumeMm3 - expClosed) < 1e-3, `Closed vol=${vClosed.volumeMm3}, expected ${expClosed}`);

  const shPipe = box.shell(2, { openFaces: ['top', 'bottom'] });
  const vPipe = shPipe.validate();
  assert.ok(vPipe.isManifold, 'Pipe shell not watertight');
  assert.equal(vPipe.genus, 1, `Pipe shell expected genus=1, got ${vPipe.genus}`);
  const expPipe = 24000 - 36 * 30 * 16; // 24000 - 17280 = 6720
  assert.ok(Math.abs(vPipe.volumeMm3 - expPipe) < 1e-3, `Pipe vol=${vPipe.volumeMm3}, expected ${expPipe}`);

  const shOut = box.shell(2, { outward: true, openFaces: ['top'] });
  const vOut = shOut.validate();
  assert.ok(vOut.isManifold, 'Outward shell not watertight');
  const expOut = 44 * 32 * 24 - 24000; // 33792 - 24000 = 9792
  assert.ok(Math.abs(vOut.volumeMm3 - expOut) < 1e-3, `Outward vol=${vOut.volumeMm3}, expected ${expOut}`);

  const chained = box.chamfer(2).shell(1.5, { openFaces: ['top'] });
  const vChain = chained.validate();
  assert.ok(vChain.isManifold, 'Chained chamfer->shell not watertight');
  assert.ok(vChain.volumeMm3 > 0 && vChain.volumeMm3 < vBox);

  console.log(`  PASS  4. Shell open-top (${vOpenTop.volumeMm3.toFixed(1)}), closed (${vClosed.volumeMm3.toFixed(1)}), pipe (${vPipe.volumeMm3.toFixed(1)}), outward (${vOut.volumeMm3.toFixed(1)}), chained`);
}

// 5. Blood-native slicer `.3MF`: 6 XML entries, colorgroup, basematerials, metadatagroup, triColors, multi-plate, DEFLATE > 3.5x
{
  const tmp = mkdtempSync(join(tmpdir(), 'bf-3mf-core-'));
  try {
    const p1 = Solid.box(40, 20, 30, true).restOnFloor().withMeta({ name: 'Housing_Base', material: 'PLA_Matte', color: [0.18, 0.45, 0.78] });
    const tc = new Int32Array(p1.tris.length / 3).fill(-1);
    tc[0] = 1;
    tc[1] = 1;
    const p2 = Solid.cylinder(24, 12, 12, 32, true).restOnFloor().withMeta({ name: 'Cap_Seal', material: 'PETG_Black', color: [0.12, 0.14, 0.16] });
    const bytes = export3MF([
      { solid: p1, extruder: 1, plate: 1, wallLoops: 4, infillPct: 25, support: false, triColors: tc },
      { solid: p2, extruder: 2, plate: 2, wallLoops: 3, infillPct: 40, support: true },
    ], {
      title: 'Dual Extruder Test',
      designer: 'blood-forge',
      description: 'Core 3MF test',
      slicer: 'all',
      plates: [
        { id: 1, name: 'Main Plate', bedW: 256, bedD: 256 },
        { id: 2, name: 'PETG Plate', bedW: 256, bedD: 256 },
      ],
      metadata: { Project: 'Item5' },
    });
    const outPath = join(tmp, 'test.3mf');
    writeFileSync(outPath, bytes);
    const out = runPy(`
import sys, zipfile, xml.etree.ElementTree as ET, json, re
z = zipfile.ZipFile(sys.argv[1])
names = sorted(z.namelist())
expected = sorted(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/model_settings.config', 'Metadata/Slic3r_PE_model.config', 'Metadata/slice_info.config'])
assert names == expected, f"names mismatch: {names}"
raw_sum = sum(i.file_size for i in z.infolist())
comp_sum = sum(i.compress_size for i in z.infolist())
ratio = raw_sum / max(1, comp_sum)
assert ratio > 3.5, f"DEFLATE ratio {ratio:.2f} <= 3.5"
for n in names:
    ET.fromstring(z.read(n))
mdl = ET.fromstring(z.read('3D/3dmodel.model'))
ns = {'c':'http://schemas.microsoft.com/3dmanufacturing/core/2015/02','m':'http://schemas.microsoft.com/3dmanufacturing/material/2015/02','p':'http://schemas.microsoft.com/3dmanufacturing/production/2015/06'}
cols = mdl.findall('.//m:colorgroup/m:color', ns)
assert len(cols) == 2, f"Expected 2 colors, got {len(cols)}"
for c in cols:
    assert re.fullmatch(r'#[0-9A-F]{8}', c.attrib['color']), c.attrib['color']
bases = mdl.findall('.//c:basematerials/c:base', ns)
assert len(bases) == 2
objs = mdl.findall('.//c:object', ns)
assert len(objs) == 2
painted = mdl.findall('.//c:triangle[@p1]', ns)
assert len(painted) == 2, f"Expected 2 painted tris, got {len(painted)}"
metas = {m.attrib['name']: m.text for m in objs[0].findall('.//c:metadatagroup/c:metadata', ns)}
assert metas['blood_forge:extruder'] == '1'
assert metas['blood_forge:wall_loops'] == '4'
ms = ET.fromstring(z.read('Metadata/model_settings.config'))
assert len(ms.findall('plate')) == 2
pr = ET.fromstring(z.read('Metadata/Slic3r_PE_model.config'))
assert len(pr.findall('object')) == 2
si = ET.fromstring(z.read('Metadata/slice_info.config'))
assert len(si.findall('plate')) == 2
print(json.dumps({'ratio': round(ratio, 2), 'bytes': len(open(sys.argv[1],'rb').read())}))
`, [outPath]);
    const info = JSON.parse(out);
    console.log(`  PASS  5. Blood-native .3MF (6 XMLs, colorgroup, basematerials, triColors, 2 plates, ${info.ratio}× DEFLATE, ${info.bytes} B)`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// 6. Declarative assembly (chamfer/fillet/shell + slicerMeta) + enclosure (edgeChamfer/edgeFillet) + codemode round-trip
{
  const encSpec = {
    kind: 'enclosure',
    title: 'Chamfered Sensor Case',
    length: 70, width: 50, height: 26, wall: 2.5,
    edgeChamfer: 1.0,
    lidMaterial: 'petg_black',
  };
  const enc = forge.design(encSpec);
  assert.ok(enc.ok, `Enclosure failed: ${enc.warnings.join('; ')}`);
  assert.equal(enc.metrics.edgeChamferMm, 1);
  assert.ok(enc.printParts && enc.printParts.length >= 2);
  assert.equal(enc.printParts[0].slicerMeta?.extruder, 1);
  assert.equal(enc.printParts[1].slicerMeta?.extruder, 2);

  const encFil = forge.design({ ...encSpec, edgeChamfer: 0, edgeFillet: 1.0 });
  assert.ok(encFil.ok, `Filleted enclosure failed: ${encFil.warnings.join('; ')}`);
  assert.equal(encFil.metrics.edgeFilletMm, 1);

  const asmSpec = {
    kind: 'assembly',
    title: 'Modifier Assembly',
    domain: '3d_print',
    parts: [
      { name: 'tray', shape: 'box', sx: 40, sy: 18, sz: 30, centered: true, chamfer: 1.5, shell: { thickness: 2, openFaces: ['top'] }, restOnFloor: true, extruder: 1, plate: 1, wallLoops: 4, infillPct: 30, material: 'pla' },
      { name: 'cap', shape: 'box', sx: 40, sy: 6, sz: 30, centered: true, fillet: { radius: 1.2, segments: 3, edgeFilter: 'top' }, placeOnTopOf: 'tray', extruder: 2, plate: 2, material: 'petg' },
    ],
  };
  const asm = forge.design(asmSpec);
  assert.ok(asm.ok, `Assembly failed: ${asm.warnings.join('; ')}`);
  const asm3mf = asm.to3MF({ slicer: 'all' });
  assert.ok(asm3mf.length > 500 && asm3mf[0] === 0x50 && asm3mf[1] === 0x4b);

  const code = specToCodemode(encSpec);
  assert.ok(code.includes('edgeChamfer'), 'specToCodemode must preserve edgeChamfer');
  console.log('  PASS  6. Declarative enclosure/assembly modifiers, dual-extruder slicerMeta & codemode round-trip');
}

console.log('\nALL 6 ITEM #5 CORE TESTS PASSED!');

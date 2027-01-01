// 5-part torture test suite for Item #5: Parametric 3D Mesh Modifiers & Slicer-Native `.3MF`
// (`blood_poly.wasm` v104 + `blood_render.wasm` v102, `v0.10.0`).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { checkWasmBudget } from '../scripts/wasm_budget.mjs';
import { createForge, export3MF } from '../sdk/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function runPy(code, args = []) {
  return execFileSync('python3', ['-c', code, ...args], { encoding: 'utf8' }).trim();
}

function assertCleanManifold(solid, label, { expectClamped = null, minVol = 1e-6, genus = null, components = null } = {}) {
  const v = solid.verts;
  for (let i = 0; i < v.length; i++) {
    assert.ok(Number.isFinite(v[i]), `${label}: non-finite vertex coord at ${i}: ${v[i]}`);
  }
  const r = solid.validate();
  assert.equal(r.isManifold, true, `${label}: not manifold (open=${r.openEdges}, nonm=${r.nonManifoldEdges}, vol=${r.volumeMm3})`);
  assert.equal(r.openEdges, 0, `${label}: openEdges=${r.openEdges}`);
  assert.equal(r.nonManifoldEdges, 0, `${label}: nonManifoldEdges=${r.nonManifoldEdges}`);
  assert.ok(r.volumeMm3 > minVol, `${label}: volume=${r.volumeMm3} <= ${minVol}`);
  if (expectClamped !== null) {
    assert.equal(solid.modifierInfo?.clamped, expectClamped, `${label}: expected clamped=${expectClamped}, got ${solid.modifierInfo?.clamped}`);
  }
  if (genus !== null) assert.equal(r.genus, genus, `${label}: genus=${r.genus} != ${genus}`);
  if (components !== null) assert.equal(r.components, components, `${label}: components=${r.components} != ${components}`);
  return r;
}

function makePrism(sides, radius, height) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides;
    pts.push([radius * Math.cos(a), radius * Math.sin(a)]);
  }
  return CrossSection.from(pts).extrude(height);
}

const forge = await createForge();
const { Solid, CrossSection } = forge;
assert.ok(forge.versions.poly >= 104, `Expected poly >= 104, got ${forge.versions.poly}`);
assert.equal(forge.versions.render, 103);

console.log(`Running Item #5 (blood_poly v${forge.versions.poly} + blood_render v103) 5-part torture suite...`);

// Part 1: Topological Chamfer/Fillet Matrix
{
  const hex = makePrism(6, 15, 20);
  const oct = makePrism(8, 15, 20);
  const pyramid = Solid.cylinder(20, 14, 0, 4, true); // 4-valent apex
  const cyl32 = Solid.cylinder(24, 12, 12, 32, true);
  const cyl48 = Solid.cylinder(24, 12, 12, 48, true);
  const frustum = Solid.cylinder(24, 14, 8, 32, true);
  const lBracket = CrossSection.from([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]).extrude(20);
  const uChannel = CrossSection.from([[0, 0], [40, 0], [40, 24], [30, 24], [30, 10], [10, 10], [10, 24], [0, 24]]).extrude(20);
  const twoHole = CrossSection.rect(60, 30, true)
    .subtract(CrossSection.circle(6, 20).translate(-15, 0))
    .subtract(CrossSection.circle(6, 20).translate(15, 0))
    .extrude(8);
  const boolSub = Solid.box(30, 20, 30, true).subtract(Solid.cylinder(30, 6, 6, 24, true));

  const cases = [
    ['hex_chamfer', hex.chamfer(1.5)],
    ['hex_fillet', hex.fillet(1.5, { segments: 3 })],
    ['oct_chamfer', oct.chamfer(1.5)],
    ['oct_fillet', oct.fillet(1.5, { segments: 3 })],
    ['pyramid_chamfer', pyramid.chamfer(1.2)],
    ['pyramid_fillet', pyramid.fillet(1.0, { segments: 3 })],
    ['pyramid_single_edge_fan', pyramid.chamfer(1.0, { edgeFilter: 'bottom' })],
    ['cyl32_chamfer', cyl32.chamfer(1.5)],
    ['cyl48_fillet', cyl48.fillet(1.2, { segments: 3 })],
    ['frustum_chamfer', frustum.chamfer(1.2)],
    ['frustum_fillet', frustum.fillet(1.0, { segments: 3 })],
    ['l_all', lBracket.chamfer(1.5)],
    ['l_convex', lBracket.chamfer(1.5, { edgeFilter: 'convex' })],
    ['l_concave', lBracket.fillet(1.5, { edgeFilter: 'concave', segments: 3 })],
    ['u_all', uChannel.chamfer(1.2)],
    ['u_concave', uChannel.fillet(1.5, { edgeFilter: 'concave', segments: 3 })],
    ['two_hole_fillet', twoHole.fillet(0.8, { segments: 2 })],
    ['bool_sub_chamfer', boolSub.chamfer(1.0)],
    ['chain_ch_ch', Solid.box(30, 24, 20, true).chamfer(2.0).chamfer(0.5)],
    ['chain_fl_ch', Solid.box(30, 24, 20, true).fillet(2.0, { segments: 2 }).chamfer(0.4)],
    ['clamp_box_50', Solid.box(10, 10, 10, true).chamfer(50)],
    ['clamp_cyl_20', Solid.cylinder(10, 10, 10, 32, true).fillet(20, { segments: 3 })],
    ['clamp_thin_plate', Solid.box(100, 4, 60, true).chamfer(10)],
  ];

  // Explicitly test Case 1 v_use_fan (single beveled edge meeting a 4-valent pyramid apex!)
  const pyrSingleApex = pyramid.chamfer(1.0, { edgeFilter: 'vertical' });
  assertCleanManifold(pyrSingleApex, 'pyramid_vertical_fan');

  const rotPyr35 = pyramid.rotateX(35);
  const apexDeg = (35 * Math.PI) / 180;
  const expApex = [0, 10 * Math.cos(apexDeg), 10 * Math.sin(apexDeg)];
  for (const [lbl, s] of [
    ['rot_pyr35_single_chamfer', rotPyr35.chamfer(1.0, { edgeFilter: 'vertical' })],
    ['rot_pyr35_single_fillet', rotPyr35.fillet(1.0, { edgeFilter: 'vertical', segments: 3 })],
  ]) {
    assertCleanManifold(s, lbl);
    assert.equal(s.modifierInfo.edgesModified, 1, `${lbl}: expected 1 edge modified`);
    let minApexDist = Infinity;
    for (let i = 0; i < s.verts.length; i += 3) {
      const d = Math.hypot(s.verts[i] - expApex[0], s.verts[i + 1] - expApex[1], s.verts[i + 2] - expApex[2]);
      if (d < minApexDist) minApexDist = d;
    }
    assert.ok(minApexDist < 1e-6, `${lbl}: rotated apex skewed by ${minApexDist} mm (expected pinned < 1e-6)`);
  }

  for (const [label, s] of cases) {
    const isClamp = label.startsWith('clamp_');
    const opts = isClamp ? { expectClamped: true } : (label === 'two_hole_fillet' ? { genus: 2 } : {});
    assertCleanManifold(s, label, opts);
  }
  console.log(`  PASS  1. Topological chamfer/fillet matrix (${cases.length + 1} shapes incl. 4-valent pyramid apex, genus=2, boolean-sub, chained, clamped)`);
}

// Part 2: Exact Analytical Oracles
{
  const L = 30, W = 20, H = 16;
  const b = Solid.box(L, W, H, true);
  let maxRelErr = 0;
  for (const d of [0.5, 1, 2, 4, 6]) {
    const ch = b.chamfer(d);
    const r = assertCleanManifold(ch, `oracle_box_d${d}`, { expectClamped: false });
    const exact = L * W * H - 2 * d * d * (L + W + H) + (16 / 3) * d * d * d;
    const rel = Math.abs(r.volumeMm3 - exact) / exact;
    if (rel > maxRelErr) maxRelErr = rel;
    assert.ok(rel < 1e-7, `box chamfer d=${d}: got ${r.volumeMm3}, exact ${exact}, rel=${rel}`);
  }

  // Steiner volume of cube side=20 rounded with radius r=2: inner box a=16
  const cube = Solid.box(20, 20, 20, true);
  const a = 16, rad = 2;
  const steiner = a ** 3 + 6 * a ** 2 * rad + 3 * Math.PI * a * rad ** 2 + (4 / 3) * Math.PI * rad ** 3; // 7804.696111
  const fVols = [];
  for (const segs of [1, 2, 4, 8, 12]) {
    const f = cube.fillet(rad, { segments: segs });
    const r = assertCleanManifold(f, `steiner_s${segs}`, { expectClamped: false });
    fVols.push(r.volumeMm3);
  }
  for (let i = 1; i < fVols.length; i++) {
    assert.ok(fVols[i] > fVols[i - 1], `Steiner non-monotonic: ${fVols}`);
  }
  const steinerRel = Math.abs(fVols[fVols.length - 1] - steiner) / steiner;
  assert.ok(steinerRel < 0.002, `Steiner segs=12 relErr=${(steinerRel * 100).toFixed(4)}% >= 0.2% (got ${fVols[fVols.length - 1]}, exact ${steiner})`);

  // Concave L-bracket fillet r=3, H=20: monotonic chordal convergence across segments=[4, 8, 12, 16]
  const lB = CrossSection.from([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]).extrude(20);
  const lBaseVol = lB.validate().volumeMm3;
  const exactAdd = (1 - Math.PI / 4) * 9 * 20;
  const chordAdd = (n) => exactAdd + 0.5 * 9 * n * (Math.PI / (2 * n) - Math.sin(Math.PI / (2 * n))) * 20;
  const adds = [];
  for (const n of [4, 8, 12, 16]) {
    const lFil = lB.fillet(3, { edgeFilter: 'concave', segments: n });
    const rLB = assertCleanManifold(lFil, `l_concave_oracle_s${n}`);
    adds.push(rLB.volumeMm3 - lBaseVol);
  }
  assert.ok(adds[0] > adds[1] && adds[1] > adds[2] && adds[2] > adds[3] && adds[3] > exactAdd,
    `Concave fillet not monotonically converging above exactAdd=${exactAdd.toFixed(4)}: ${adds.map((x) => x.toFixed(4)).join(', ')}`);
  const lRel8 = Math.abs(adds[1] - exactAdd) / exactAdd;
  const lChordRel8 = Math.abs(adds[1] - chordAdd(8)) / chordAdd(8);
  assert.ok(lRel8 < 0.025, `Concave fillet s8 vs exactAdd rel=${(lRel8 * 100).toFixed(3)}% >= 2.5%`);
  assert.ok(lChordRel8 < 0.001, `Concave fillet s8 vs 8-chord rel=${(lChordRel8 * 100).toFixed(4)}% >= 0.1%`);
  const lRel16 = Math.abs(adds[3] - exactAdd) / exactAdd;
  const lChordRel16 = Math.abs(adds[3] - chordAdd(16)) / chordAdd(16);
  assert.ok(lRel16 < 0.0065, `Concave fillet s16 vs exactAdd rel=${(lRel16 * 100).toFixed(3)}% >= 0.65%`);
  assert.ok(lChordRel16 < 0.0005, `Concave fillet s16 vs 16-chord rel=${(lChordRel16 * 100).toFixed(4)}% >= 0.05%`);

  console.log(`  PASS  2. Analytical oracles (box rel=${maxRelErr.toExponential(1)}, Steiner s12 err=${(steinerRel * 100).toFixed(3)}%, concave s8=${(lRel8 * 100).toFixed(2)}%/s16=${(lRel16 * 100).toFixed(2)}%)`);
}

// Part 3: Full Shell Matrix & Perpendicular Wall-Thickness Probe
{
  const box = Solid.box(40, 30, 20, true);
  const faces = ['top', 'bottom', 'front', 'back', 'right', 'left'];
  for (const f of faces) {
    assertCleanManifold(box.shell(2, { openFaces: [f] }), `shell_open_${f}`);
  }
  assertCleanManifold(box.shell(2, { openFaces: ['top', 'bottom'] }), 'shell_tube_tb', { genus: 1 });
  assertCleanManifold(box.shell(2, { openFaces: ['left', 'right'] }), 'shell_tube_lr', { genus: 1 });
  assertCleanManifold(box.shell(2, { openFaces: ['front', 'back'] }), 'shell_tube_fb', { genus: 1 });
  assertCleanManifold(box.shell(2, { openFaces: ['top', 'front'] }), 'shell_adj2');
  assertCleanManifold(box.shell(2, { openFaces: ['top', 'front', 'right'] }), 'shell_adj3');
  assertCleanManifold(box.shell(2), 'shell_closed', { components: 2 });
  assertCleanManifold(box.shell(2, { outward: true, openFaces: ['top'] }), 'shell_outward_flag');
  assertCleanManifold(box.shell(-2, { openFaces: ['top'] }), 'shell_outward_neg');

  // Custom tilted normal on 35°-rotated box
  const rotBox = box.rotateZ(35);
  const tiltDeg = (35 * Math.PI) / 180;
  const rotSh = rotBox.shell(2, { openDirs: [[-Math.sin(tiltDeg), Math.cos(tiltDeg), 0]] });
  assertCleanManifold(rotSh, 'shell_rotated_custom_dir');
  assert.equal(rotSh.modifierInfo.openFacesRemoved, 1);

  const cyl = Solid.cylinder(24, 14, 14, 32, true);
  assertCleanManifold(cyl.shell(2), 'shell_cyl_closed', { components: 2 });
  assertCleanManifold(cyl.shell(2, { openFaces: ['top'] }), 'shell_cyl_cup');
  assertCleanManifold(cyl.shell(2, { openFaces: ['top', 'bottom'] }), 'shell_cyl_pipe', { genus: 1 });
  assertCleanManifold(Solid.cylinder(24, 16, 10, 32, true).shell(1.5, { openFaces: ['top'] }), 'shell_frustum_cup');
  assertCleanManifold(makePrism(6, 16, 20).shell(2, { openFaces: ['top'] }), 'shell_hex_cup');
  assertCleanManifold(CrossSection.from([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]).extrude(20).shell(2, { openFaces: ['top'] }), 'shell_l_tray');
  assertCleanManifold(box.chamfer(2).shell(1.5, { openFaces: ['top'] }), 'shell_chamfer_cup');
  assertCleanManifold(box.fillet(2, { segments: 3 }).shell(1.5, { openFaces: ['top'] }), 'shell_fillet_cup');
  const rev = CrossSection.from([[0, 0], [14, 0], [18, 10], [12, 22], [0, 22]]).revolve(24, 360);
  assertCleanManifold(rev.shell(1.5), 'shell_revolve_closed', { components: 2 });

  // Perpendicular wall-thickness probe on shelled box: inner minX/maxX/minZ/maxZ/minY must sit exactly t=2.5mm inside outer faces
  const tProbe = 2.5;
  const pBox = Solid.box(40, 30, 20, true).shell(tProbe, { openFaces: ['top'] });
  const pv = pBox.verts;
  let maxInnerX = -Infinity, minInnerX = Infinity, minInnerY = Infinity;
  for (let i = 0; i < pv.length; i += 3) {
    const x = pv[i], y = pv[i + 1];
    if (Math.abs(x) < 19.99) {
      if (x > maxInnerX) maxInnerX = x;
      if (x < minInnerX) minInnerX = x;
    }
    if (y > -14.99 && y < 14.99 && y < minInnerY) minInnerY = y;
  }
  assert.ok(Math.abs((20 - maxInnerX) - tProbe) < 1e-6, `Right wall thick=${20 - maxInnerX}`);
  assert.ok(Math.abs((minInnerX + 20) - tProbe) < 1e-6, `Left wall thick=${minInnerX + 20}`);
  assert.ok(Math.abs((minInnerY + 15) - tProbe) < 1e-6, `Floor thick=${minInnerY + 15}`);

  // Over-thick clamping
  assertCleanManifold(Solid.box(20, 20, 20, true).shell(25), 'shell_clamp_closed', { expectClamped: true });
  assertCleanManifold(Solid.box(20, 20, 20, true).shell(15, { openFaces: ['top'] }), 'shell_clamp_open', { expectClamped: true });
  console.log('  PASS  3. Full shell matrix (22 shapes, custom tilted normal, wall probe <1e-6 mm, over-thick clamping)');
}

// Part 4: Adversarial `.3MF` Conformance
{
  const tmp4 = mkdtempSync(join(tmpdir(), 'bf-t5-4-'));
  try {
    // 16-color / 16-extruder palette, 5 plates, 25 parts, arbitrary transforms, XML injection + UTF-8
    const parts25 = [];
    for (let i = 0; i < 25; i++) {
      const eIdx = i % 16;
      const col = [(eIdx * 37 % 255) / 255, (eIdx * 89 % 255) / 255, (eIdx * 151 % 255) / 255];
      const ext = eIdx + 1;
      const plate = Math.floor(i / 5) + 1;
      const solid = Solid.box(16, 12, 16, true).restOnFloor();
      const nm = i === 0 ? `<script>&"'` : (i === 1 ? `Boîte_Ω_45°` : `Part_${i + 1}`);
      parts25.push({
        solid,
        name: nm,
        color: col,
        material: `MAT_${ext}`,
        extruder: ext,
        plate,
        wallLoops: (i % 4) + 2,
        infillPct: 15 + (i % 5) * 10,
        support: i % 2 === 0,
        transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, (i % 5) * 28 + 10, 20, 0],
      });
    }
    const t0 = performance.now();
    const bytes25 = export3MF(parts25, {
      title: `Torture <Suite> & "UTF8" Ω`,
      designer: `Agent & Co`,
      description: `25 parts / 5 plates / 16 extruders`,
      slicer: 'all',
      plates: [1, 2, 3, 4, 5].map((id) => ({ id, name: `Plate ${id} & <test>`, bedW: 256, bedD: 256 })),
    });
    const packMs = performance.now() - t0;
    const p25 = join(tmp4, 'adv25.3mf');
    writeFileSync(p25, bytes25);

    // 8-color triColors on high-poly 48x24 sphere (buffer retry!)
    const sph = Solid.sphere(30, 48, 24).withMeta({ name: 'HiPolySphere', color: [0.5, 0.5, 0.5] });
    const sTris = sph.tris.length / 3;
    const tc8 = new Int32Array(sTris);
    for (let i = 0; i < sTris; i++) tc8[i] = i % 8;
    const sphParts = [{ solid: sph, triColors: tc8 }];
    for (let c = 1; c < 8; c++) {
      sphParts.push({ solid: Solid.box(4, 4, 4, true).translate(40 + c * 6, 0, 0), name: `Sw_${c}`, color: [c / 7, 1 - c / 7, 0.3] });
    }
    const pSph = join(tmp4, 'sph8.3mf');
    writeFileSync(pSph, export3MF(sphParts, { title: 'Sphere 8c', slicer: 'all' }));

    // Empty parts list
    const pEmpty = join(tmp4, 'empty.3mf');
    writeFileSync(pEmpty, export3MF([], { title: 'Empty', slicer: 'all' }));

    // Slicer preset matrix
    const pBambu = join(tmp4, 'bambu.3mf');
    const pPrusa = join(tmp4, 'prusa.3mf');
    const pCore = join(tmp4, 'core.3mf');
    const b1 = Solid.box(10, 10, 10, true);
    writeFileSync(pBambu, export3MF([b1], { slicer: 'bambu' }));
    writeFileSync(pPrusa, export3MF([b1], { slicer: 'prusa' }));
    writeFileSync(pCore, export3MF([b1], { slicer: 'core' }));

    const pyRes = JSON.parse(runPy(`
import sys, zipfile, xml.etree.ElementTree as ET, json, re
ns = {'c':'http://schemas.microsoft.com/3dmanufacturing/core/2015/02','m':'http://schemas.microsoft.com/3dmanufacturing/material/2015/02','p':'http://schemas.microsoft.com/3dmanufacturing/production/2015/06'}
uuid_re = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
col_re = re.compile(r'^#[0-9A-F]{8}$')

def check_archive(path, exp_count, exp_objs, exp_plates=None):
    z = zipfile.ZipFile(path)
    names = z.namelist()
    assert len(names) == exp_count, f"{path}: expected {exp_count} entries, got {names}"
    for n in names:
        ET.fromstring(z.read(n))
    mdl = ET.fromstring(z.read('3D/3dmodel.model'))
    cols = mdl.findall('.//m:colorgroup/m:color', ns)
    for c in cols:
        assert col_re.fullmatch(c.attrib['color']), c.attrib['color']
    objs = mdl.findall('.//c:object', ns)
    assert len(objs) == exp_objs
    oids = set()
    uuids = set()
    for o in objs:
        oid = o.attrib['id']
        assert oid not in oids, f"dup oid {oid}"
        oids.add(oid)
        u = o.attrib['{http://schemas.microsoft.com/3dmanufacturing/production/2015/06}UUID']
        assert uuid_re.fullmatch(u), f"bad uuid {u}"
        assert u not in uuids, f"dup uuid {u}"
        uuids.add(u)
        if 'pid' in o.attrib:
            assert o.attrib['pid'] == '1'
            assert 0 <= int(o.attrib['pindex']) < len(cols)
        t_cnt = len(o.findall('.//c:triangle', ns))
        for tr in o.findall('.//c:triangle[@p1]', ns):
            assert tr.attrib['pid'] == '1'
            assert 0 <= int(tr.attrib['p1']) < len(cols)
    items = mdl.findall('.//c:build/c:item', ns)
    assert set(it.attrib['objectid'] for it in items) == oids
    for it in items:
        u = it.attrib['{http://schemas.microsoft.com/3dmanufacturing/production/2015/06}UUID']
        assert uuid_re.fullmatch(u) and u not in uuids
        uuids.add(u)
    if 'Metadata/Slic3r_PE_model.config' in names:
        pr = ET.fromstring(z.read('Metadata/Slic3r_PE_model.config'))
        probs = pr.findall('object')
        assert set(p.attrib['id'] for p in probs) == oids
        for p, o in zip(probs, objs):
            vol = p.find('volume')
            t_cnt = len(o.findall('.//c:triangle', ns))
            assert vol.attrib['firstid'] == '0'
            assert int(vol.attrib['lastid']) == (t_cnt - 1 if t_cnt > 0 else 0)
    if exp_plates is not None and 'Metadata/model_settings.config' in names:
        ms = ET.fromstring(z.read('Metadata/model_settings.config'))
        pls = ms.findall('plate')
        assert len(pls) == exp_plates
        mapped = set()
        for pl in pls:
            for mi in pl.findall('model_instance'):
                mapped.add(mi.find("metadata[@key='object_id']").attrib['value'])
        assert mapped == oids
    raw = sum(i.file_size for i in z.infolist())
    comp = sum(i.compress_size for i in z.infolist())
    return mdl, round(raw / max(1, comp), 2), len(cols)

mdl25, r25, c25 = check_archive(sys.argv[1], 6, 25, 5)
assert c25 == 16
assert r25 > 3.5, f"r25={r25}"
names25 = [o.attrib['name'] for o in mdl25.findall('.//c:object', ns)]
assert names25[0] == '<script>&"\\'', f"bad escape: {names25[0]}"
assert names25[1] == 'Boîte_Ω_45°', f"bad utf8: {names25[1]}"

mdlS, rS, cS = check_archive(sys.argv[2], 6, 8, 1)
assert cS == 8 and rS > 3.5
painted_s = len(mdlS.findall('.//c:triangle[@p1]', ns))
assert painted_s > 100

check_archive(sys.argv[3], 6, 0, 1)
check_archive(sys.argv[4], 5, 1, 1)
check_archive(sys.argv[5], 4, 1)
check_archive(sys.argv[6], 3, 1)
print(json.dumps({'r25': r25, 'rS': rS, 'paintedS': painted_s}))
`, [p25, pSph, pEmpty, pBambu, pPrusa, pCore]));

    assert.ok(packMs < 100, `25-part 5-plate 3MF took ${packMs.toFixed(1)} ms >= 100 ms`);
    console.log(`  PASS  4. Adversarial .3MF (25p/5pl/16c=${pyRes.r25}× in ${packMs.toFixed(1)} ms, 8c sphere ${pyRes.paintedS} painted tris/${pyRes.rS}×, XML/UTF-8, presets 6/5/4/3)`);
  } finally {
    rmSync(tmp4, { recursive: true, force: true });
  }
}

// Part 5: Scale Extremes, Timing Budgets & 100-Op Endurance
{
  for (const sc of [0.5, 100, 10000]) {
    const bx = Solid.box(sc, sc * 0.8, sc * 0.6, true);
    assertCleanManifold(bx.chamfer(sc * 0.08), `scale_${sc}_chamfer`);
    assertCleanManifold(bx.shell(sc * 0.06, { openFaces: ['top'] }), `scale_${sc}_shell`);
  }

  const cyl48 = Solid.cylinder(24, 12, 12, 48, true);
  const t0 = performance.now();
  const c48f = cyl48.fillet(1.2, { segments: 3 });
  const c48Ms = performance.now() - t0;
  assertCleanManifold(c48f, 'timing_cyl48_fillet');
  assert.ok(c48Ms < 50, `48-seg cylinder fillet took ${c48Ms.toFixed(1)} ms >= 50 ms`);

  const base = Solid.box(30, 20, 24, true);
  for (let i = 0; i < 100; i++) {
    let s;
    if (i % 4 === 0) s = base.chamfer(0.5 + (i % 5) * 0.3);
    else if (i % 4 === 1) s = base.fillet(0.5 + (i % 4) * 0.3, { segments: 3 });
    else if (i % 4 === 2) s = base.shell(1.0 + (i % 4) * 0.4, { openFaces: ['top'] });
    else s = base.chamfer(1.0).shell(1.5, { openFaces: ['top'] });
    assertCleanManifold(s, `endurance_${i}`);
    if (i % 5 === 0) {
      const b = export3MF([s], { title: `End_${i}` });
      assert.ok(b.length > 500 && b[0] === 0x50 && b[1] === 0x4b);
    }
  }

  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  const renderHeapMb = forge.render.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `poly heap ${polyHeapMb.toFixed(2)} MB >= 16 MB`);
  assert.ok(renderHeapMb < 16, `render heap ${renderHeapMb.toFixed(2)} MB >= 16 MB`);
  let totalGz = 0;
  for (const rel of ['dist/blood_poly.wasm', 'dist/blood_stiff.wasm', 'dist/blood_render.wasm']) {
    const buf = readFileSync(resolve(ROOT, rel));
    const mod = new WebAssembly.Module(buf);
    assert.equal(WebAssembly.Module.imports(mod).length, 0, `${rel} must have 0 imports`);
    totalGz += gzipSync(buf, { level: 9 }).length;
  }
  checkWasmBudget(totalGz);
  console.log(`  PASS  5. Scales (0.5/100/10k mm), cyl48=${c48Ms.toFixed(1)} ms (<50 ms), 100-op endurance, poly=${polyHeapMb.toFixed(2)} MB, render=${renderHeapMb.toFixed(2)} MB, gz9=${(totalGz / 1024).toFixed(1)} KB`);
}

console.log('\nALL 5 ITEM #5 TORTURE TESTS PASSED!');

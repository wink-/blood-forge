/**
 * v0.16.0 feature & real-world regression suite (16 end-to-end checks).
 *
 * Run with:
 *   npm run test:v0160
 *   node tests/test_v0160_features.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createForge, VERSION } from '../sdk/index.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(HERE, '..');
const CLI = join(ROOT, 'bin', 'blood-forge.mjs');

function makeTempDir(prefix = 'blood-forge-v0160-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function parseDxfExtents(dxf) {
  const lines = dxf.split(/\r?\n/);
  const out = {};
  for (let i = 0; i < lines.length - 1; i++) {
    const k = lines[i].trim();
    if (k === '$INSUNITS' || k === '$MEASUREMENT') {
      out[k] = Number(lines[i + 2]?.trim());
    }
    if (k === '$EXTMIN' || k === '$EXTMAX') {
      out[k] = [Number(lines[i + 2]?.trim()), Number(lines[i + 4]?.trim())];
    }
  }
  return out;
}

import { inflateSync } from 'node:zlib';

function decodePngRgb(pngBytes) {
  const buf = Buffer.from(pngBytes);
  let off = 8;
  let width = 0, height = 0;
  const idat = [];
  while (off < buf.length) {
    const len = ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
    const type = Buffer.from(buf.subarray(off + 4, off + 8)).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 3;
  const stride = width * bpp;
  const rgb = new Uint8Array(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
  };
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const rStart = y * (stride + 1) + 1;
    const dStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rStart + x];
      const left = x >= bpp ? rgb[dStart + x - bpp] : 0;
      const up = y > 0 ? rgb[dStart - stride + x] : 0;
      const ul = (y > 0 && x >= bpp) ? rgb[dStart - stride + x - bpp] : 0;
      let out = val;
      if (ft === 1) out = (val + left) & 0xff;
      else if (ft === 2) out = (val + up) & 0xff;
      else if (ft === 3) out = (val + ((left + up) >> 1)) & 0xff;
      else if (ft === 4) out = (val + paeth(left, up, ul)) & 0xff;
      rgb[dStart + x] = out;
    }
  }
  return { width, height, rgb };
}

function pngColorCentroid(pngBytes, pred) {
  const { width, height, rgb } = decodePngRgb(pngBytes);
  let sx = 0, sy = 0, n = 0;
  // Restrict inside frame away from header/footer HUD
  const y0 = Math.floor(height * 0.08);
  const y1 = Math.floor(height * 0.90);
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      if (pred(rgb[i], rgb[i + 1], rgb[i + 2])) {
        sx += x; sy += y; n += 1;
      }
    }
  }
  return n > 0 ? { x: sx / n, y: sy / n, count: n } : null;
}

function ringVertCount(cs) {
  return Math.floor(cs.xy.length / 2);
}

async function run() {
  const forge = await createForge();
  const { CrossSection, Solid } = forge;
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, VERSION, 'package.json and sdk/version.mjs must be in lockstep');
  let passed = 0;
  const pass = (label) => {
    passed += 1;
    console.log(`  PASS  ${label}`);
  };

  console.log(`Running blood-forge v${VERSION} feature & regression tests...`);

  // -------------------------------------------------------------------------
  // 1. P09: 6-cutout wallWithCutouts manifold & genus === 6
  // -------------------------------------------------------------------------
  {
    const cuts6 = [
      { type: 'rect', x: -100, y: 22, w: 18, h: 12 },
      { type: 'roundedRect', x: -60, y: 22, w: 22, h: 14, r: 3 },
      { type: 'circle', x: -20, y: 22, r: 7 },
      { type: 'slot', x: 20, y: 22, len: 24, width: 10 },
      { type: 'teardrop', x: 60, y: 22, r: 6 },
      { type: 'rect', x: 100, y: 22, w: 18, h: 12 },
    ];
    const wall = Solid.wallWithCutouts(254, 44.45, 4, cuts6, { name: 'front_panel' });
    const vr = wall.validate();
    assert.equal(vr.openEdges, 0, `Expected 0 openEdges on 6-cutout wall, got ${vr.openEdges}`);
    assert.equal(vr.isManifold, true, 'Expected 6-cutout wall to be manifold');
    assert.equal(vr.genus, 6, `Expected genus === 6, got ${vr.genus}`);
    pass('1. P09 6-cutout wallWithCutouts watertight manifold (openEdges=0, genus=6)');
  }

  // -------------------------------------------------------------------------
  // 2. P06: exact 45° chamfer overhang epsilon parity + CLI -overhang.blueprint.png
  // -------------------------------------------------------------------------
  {
    // Wide flat base + neck + head with exact 45° bottom chamfer faces (worstAngleDeg ≈ 45°).
    const cBase = Solid.box(50, 8, 50, true).restOnFloor(0);
    const cStem = Solid.box(20, 12, 20, true).restOnFloor(8);
    const cHead = Solid.box(40, 16, 40, true).chamfer(10, { edgeFilter: 'bottom' }).restOnFloor(20);
    const c45 = Solid.unionAll([cBase, cStem, cHead], { name: 'chamfer45', material: 'pla' });
    const ov = c45.analyzeOverhangs(45);
    assert.equal(ov.flaggedTris, 0, `Expected 0 flaggedTris at exact 45° overhang, got ${ov.flaggedTris} (worst=${ov.worstAngleDeg})`);
    const sl = c45.slice({ overhangDeg: 45, layerHeightMm: 0.4 });
    assert.equal(sl.volumeMm3.support, 0, `Expected 0 support volume at exact 45°, got ${sl.volumeMm3.support}`);
    const ao = c45.autoOrient({ maxOverhangDeg: 45 });
    assert.equal(ao.tiltDeg, 0, `Expected autoOrient to remain upright (tiltDeg=0), got ${ao.tiltDeg}`);

    const tmp = makeTempDir();
    try {
      const specPath = join(tmp, 'enc.json');
      writeFileSync(specPath, JSON.stringify({
        kind: 'enclosure',
        title: 'Overhang Packet Test',
        length: 80, width: 55, height: 28,
        bosses: 'corners',
      }));
      execFileSync(process.execPath, [
        CLI, 'design', '--spec', specPath,
        '--packet', '--out-dir', tmp, '--out-name', 'enc_ov',
      ], { encoding: 'utf8', stdio: 'pipe' });
      const ovPngPath = join(tmp, 'enc_ov-overhang.blueprint.png');
      assert.ok(existsSync(ovPngPath), `Expected 3d_print --packet to emit ${ovPngPath}`);
      const buf = readFileSync(ovPngPath);
      assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'Overhang blueprint must be a valid PNG');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    pass('2. P06 exact 45° overhang epsilon parity (DFM/slicer/autoOrient) + 3D-print packet -overhang.blueprint.png');
  }

  // -------------------------------------------------------------------------
  // 3. P15: selective dogbone (hex=0, 90° pocket 4 then 0), pre-extrude dogbone, polyNest.fromParts
  // -------------------------------------------------------------------------
  {
    const outer = CrossSection.rect(120, 120, true);
    const hexPts = Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 3;
      return [22 * Math.cos(a), 22 * Math.sin(a)];
    });
    const hexPlate = outer.subtract(CrossSection.from(hexPts));
    const hexDb = hexPlate.applyDogbones(3.175, 'dogbone');
    assert.equal(ringVertCount(hexDb), ringVertCount(hexPlate),
      `120° hex hole must not receive dogbone reliefs (${ringVertCount(hexPlate)} -> ${ringVertCount(hexDb)})`);

    const rectPlate = outer.subtract(CrossSection.rect(40, 30, true));
    const rectDb1 = rectPlate.applyDogbones(3.175, 'dogbone');
    const v0 = ringVertCount(rectPlate);
    const v1 = ringVertCount(rectDb1);
    assert.ok(v1 > v0, `90° pocket must gain dogbone relief vertices (${v0} -> ${v1})`);
    const rectDb2 = rectDb1.applyDogbones(3.175, 'dogbone');
    assert.equal(ringVertCount(rectDb2), v1,
      `Double applyDogbones must relieve 0 additional corners (${v1} -> ${ringVertCount(rectDb2)})`);

    const rectDxf1 = forge.exportDXF(rectPlate, { toolRadius: 3.175, dogbone: 'dogbone' });
    const rectDxf2 = forge.exportDXF(rectDb1, { toolRadius: 3.175, dogbone: 'dogbone' });
    assert.ok(!rectDxf1.includes('0 concave corners relieved'), 'First DXF dogbone pass should relieve corners');
    assert.ok(rectDxf2.includes('0 concave corners relieved'), 'Second DXF dogbone pass should report 0 concave corners relieved');

    const dbAsm = forge.design({
      kind: 'assembly',
      domain: 'wood',
      title: 'Dogbone Pocket Plate',
      parts: [
        {
          name: 'pocket_panel',
          shape: 'extrude',
          rings: [
            [[0, 0], [200, 0], [200, 140], [0, 140]],
            [[40, 40], [40, 100], [160, 100], [160, 40]],
          ],
          height: 18,
          dogbone: { mode: 'dogbone', toolRadius: 3.175 },
          material: 'baltic_birch_ply',
          restOnFloor: 0,
        },
      ],
      polyNest: {
        fromParts: ['pocket_panel'],
        sheetW: 600,
        sheetH: 400,
        kerf: 3.175,
        margin: 8,
      },
    });
    assert.equal(dbAsm.ok, true, `Dogbone assembly failed: ${dbAsm.warnings.join('; ')}`);
    const panelSolid = dbAsm.parts[0].solid;
    assert.ok(panelSolid.validate().isManifold, 'Pre-extrude dogbone solid must be manifold');
    assert.ok(panelSolid.validate().vertCount > 16, 'Pre-extrude dogbone geometry must be visible in 3D mesh');
    assert.equal(dbAsm.sheetNest.packingMode, 'polygon', 'polyNest.fromParts must produce polygon nest');
    assert.equal(dbAsm.sheetNest.placements[0].contours.offsets.length, 2,
      `polyNest.fromParts must preserve cutout hole ring, got ${dbAsm.sheetNest.placements[0].contours.offsets.length}`);
    const dbSvg = dbAsm.toSheetNestSVG();
    assert.ok(dbSvg.includes('Part spacing: 3.175 mm'), 'Polygon nest SVG must show Part spacing label');
    const dbDxf = dbAsm.toDXF();
    assert.ok(dbDxf.includes('LWPOLYLINE') || dbDxf.includes('POLYLINE'), 'DXF must contain pocket contours');
    pass('3. P15 selective dogbone (hex=0, 90°=4→0), pre-extrude 3D/SVG/DXF, polyNest.fromParts preserving holes');
  }

  // -------------------------------------------------------------------------
  // 4. P05: Solid.extractProfile2D() recovers boolean holes + inch DXF ($INSUNITS=1)
  // -------------------------------------------------------------------------
  {
    const plate = Solid.box(254, 12, 127, true, { name: 'slotted_plate' }).restOnFloor(0);
    const slot = Solid.box(50.8, 30, 25.4, true).restOnFloor(-5);
    const slotted = plate.subtract(slot);
    const prof = slotted.extractProfile2D();
    assert.equal(prof.offsets.length, 2, `Expected 2 rings (outer + boolean hole), got ${prof.offsets.length}`);
    const bb = prof.bbox();
    assert.ok(Math.abs(bb.size[0] - 254) < 1.5 && Math.abs(bb.size[1] - 127) < 1.5,
      `Unexpected extracted profile size: ${JSON.stringify(bb.size)}`);

    const dxfIn = forge.exportDXF(prof, { dxfUnits: 'in' });
    const meta = parseDxfExtents(dxfIn);
    assert.equal(meta.$INSUNITS, 1, `Expected $INSUNITS=1 for inches DXF, got ${meta.$INSUNITS}`);
    assert.equal(meta.$MEASUREMENT, 0, `Expected $MEASUREMENT=0 for inches DXF, got ${meta.$MEASUREMENT}`);
    const spanX = meta.$EXTMAX[0] - meta.$EXTMIN[0];
    const spanY = meta.$EXTMAX[1] - meta.$EXTMIN[1];
    assert.ok(Math.abs(spanX - 10) < 0.1, `Expected 254 mm -> 10 in spanX, got ${spanX}`);
    assert.ok(Math.abs(spanY - 5) < 0.1, `Expected 127 mm -> 5 in spanY, got ${spanY}`);
    pass('4. P05 Solid.extractProfile2D() boolean hole recovery + exportDXF dxfUnits="in" ($INSUNITS=1, ÷25.4)');
  }

  // -------------------------------------------------------------------------
  // 5. P12: frame continuousGroups & mergeCollinearCuts + dual-axis buckling + full table
  // -------------------------------------------------------------------------
  {
    const frameCont = forge.design({
      kind: 'frame',
      title: 'Continuous Beam + Dual-Axis Buckling Frame',
      material: 'steel_a500b',
      section: 'rhs_2x4x0120',
      nodes: {
        A: [0, 0, 0], B: [0, 2000, 0],
        C: [1500, 2000, 0], D: [3000, 2000, 0],
        E: [3000, 0, 0], F: [1500, 0, 0],
        G: [4500, 2000, 0], H: [4500, 0, 0],
      },
      supports: { A: 'fixed', E: 'fixed', F: 'pinned', H: 'fixed' },
      members: [
        { name: 'col_L', ni: 'A', nj: 'B', effectiveLengthK: { ky: 1.0, kz: 2.0 } },
        { name: 'col_M', ni: 'F', nj: 'C', effectiveLengthKy: 1.2, effectiveLengthKz: 1.8 },
        { name: 'col_R', ni: 'E', nj: 'D', effectiveLengthK: 1.0 },
        { name: 'col_Far', ni: 'H', nj: 'G', effectiveLengthK: 1.0 },
        { name: 'top_1', ni: 'B', nj: 'C' },
        { name: 'top_2', ni: 'C', nj: 'D' },
        { name: 'top_3', ni: 'D', nj: 'G' },
      ],
      continuousGroups: [['top_1', 'top_2']],
      mergeCollinearCuts: true,
      loads: [
        { kind: 'nodal', target: 'B', dir: 'FY', mag: -15000 },
        { kind: 'nodal', target: 'C', dir: 'FY', mag: -15000 },
        { kind: 'nodal', target: 'D', dir: 'FY', mag: -15000 },
        { kind: 'nodal', target: 'G', dir: 'FY', mag: -12000 },
      ],
      stockLen: 6096,
    });
    assert.equal(frameCont.ok, true, `Frame failed: ${frameCont.warnings.join('; ')}`);
    const allCuts = frameCont.cutList.sticks.flatMap((st) => st.cuts);
    // continuousGroups merges top_1 + top_2 into 3000 mm, while degree-3 junction D keeps top_3 (1500 mm) separate!
    assert.ok(allCuts.some((c) => Math.abs(c.length - 3000) < 1 && Array.isArray(c.mergedMembers) && c.mergedMembers.includes('top_1')),
      `Expected merged 3000 mm beam for continuousGroups [top_1, top_2], got ${JSON.stringify(allCuts.map((c) => ({ l: c.label, len: c.length, m: c.mergedMembers })))}`);
    assert.ok(allCuts.some((c) => Math.abs(c.length - 1500) < 1 && c.label.includes('top_3')),
      'Expected degree-3 split junction top_3 (1500 mm) to stay unmerged');

    // Dual-axis buckling parity check via FrameModel directly
    const fm = new forge.FrameModel();
    fm.addMaterial('steel_a500b').addSection('rhs_2x4x0120');
    fm.addNode('N0', 0, 0, 0).addNode('N1', 0, 2000, 0).defSupport('N0', true, true, true, true, true, true);
    fm.addMember('C1', 'N0', 'N1', 'steel_a500b', 'rhs_2x4x0120', 0, null, { ky: 1.0, kz: 2.0 });
    fm.addNodalLoad('N1', 'FY', -10000);
    const s1 = fm.solve();
    const b1 = s1.buckling.members[0];
    const mat = forge.Catalog.materials.steel_a500b;
    const sec = forge.Catalog.sections.rhs_2x4x0120;
    const pCrY = (Math.PI ** 2 * mat.e * sec.iy) / (1.0 * 2000) ** 2;
    const pCrZ = (Math.PI ** 2 * mat.e * sec.iz) / (2.0 * 2000) ** 2;
    const pCrExpected = Math.min(pCrY, pCrZ);
    assert.ok(Math.abs(b1.pCrN - pCrExpected) / pCrExpected < 1e-6,
      `Expected dual-axis pCrN=${pCrExpected.toFixed(1)}, got ${b1.pCrN.toFixed(1)}`);
    fm.setMemberEffectiveK('C1', { ky: 2.5, kz: 0.7 });
    const b2 = fm.solve().buckling.members[0];
    assert.equal(b2.ky, 2.5);
    assert.equal(b2.kz, 0.7);
    assert.ok(b2.pCrN < b1.pCrN, 'Higher ky=2.5 should reduce weak-axis P_cr');

    const md = frameCont.toShopMarkdown();
    assert.ok(md.includes('### Euler Buckling Check (All Compressed Members)'),
      'Expected full Euler Buckling Check table in README_SHOP.md');
    assert.ok(md.includes('col_L') && md.includes('col_M'),
      'Expected compressed columns listed in Euler buckling table');
    pass('5. P12 frame continuousGroups/mergeCollinearCuts (deg-3 unmerged), dual-axis buckling parity, full Euler table');
  }

  // -------------------------------------------------------------------------
  // 6. P11: scoped AWS D1.1 minConnectedWallMm (connectedMember, matingWallMm, collinear exclusion)
  // -------------------------------------------------------------------------
  {
    const fm = new forge.FrameModel();
    fm.addMaterial('steel_a500b');
    fm.addSection('rhs_2x4x0120'); // wall t = 3.048 mm
    fm.addSection('shs_1x1x0083'); // thin perpendicular fence post t = 2.108 mm
    fm.addNode('A', 0, 0, 0).addNode('J', 1000, 0, 0).addNode('B', 2000, 0, 0).addNode('P', 1000, 800, 0);
    fm.defSupport('A', true, true, true, true, true, true);
    fm.defSupport('B', true, true, true, true, true, true);
    fm.addMember('rail_1', 'A', 'J', 'steel_a500b', 'rhs_2x4x0120');
    fm.addMember('rail_2', 'J', 'B', 'steel_a500b', 'rhs_2x4x0120');
    fm.addMember('fence_post', 'J', 'P', 'steel_a500b', 'shs_1x1x0083');
    fm.addNodalLoad('J', 'FY', -12000);
    const s = fm.solve();
    const jr = fm.checkJoints(s, [
      { label: 'rail_splice_auto', type: 'weld', member: 'rail_1', end: 'j', weldGrade: 'er70s6', legMm: 4.5, pattern: 'all_around' },
      { label: 'rail_to_post_scoped', type: 'weld', member: 'rail_1', end: 'j', weldGrade: 'er70s6', legMm: 4.5, pattern: 'all_around', connectedMember: 'fence_post' },
      { label: 'explicit_mating', type: 'weld', member: 'rail_1', end: 'j', weldGrade: 'er70s6', legMm: 4.5, pattern: 'all_around', matingWallMm: 2.0 },
    ]);
    const jAuto = jr.joints.find((j) => j.label === 'rail_splice_auto');
    const jScoped = jr.joints.find((j) => j.label === 'rail_to_post_scoped');
    const jMat = jr.joints.find((j) => j.label === 'explicit_mating');
    assert.equal(jAuto.minConnectedWallMm, undefined,
      `Collinear through-member must exclude thin perpendicular fence post (got minConnectedWallMm=${jAuto.minConnectedWallMm})`);
    assert.ok(Math.abs(jAuto.memberWallMm - 3.05) < 0.05 && jAuto.wallWarning.includes('3.05 mm'),
      `Expected rail wall 3.05 mm warning for through-member auto joint, got ${JSON.stringify(jAuto)}`);
    assert.ok(Math.abs(jScoped.minConnectedWallMm - 2.11) < 0.05,
      `connectedMember="fence_post" must use post wall ~2.11 mm (got ${jScoped.minConnectedWallMm})`);
    assert.ok(Math.abs(jMat.minConnectedWallMm - 2.0) < 0.01,
      `matingWallMm=2.0 must override minConnectedWallMm (got ${jMat.minConnectedWallMm})`);
    pass('6. P11 scoped AWS D1.1 minConnectedWallMm (through-member exclusion, connectedMember, matingWallMm)');
  }

  // -------------------------------------------------------------------------
  // 7. P11: assembly sectionGroups auto-sweep + unit-string goal thresholds
  // -------------------------------------------------------------------------
  {
    const baseSpec = {
      kind: 'assembly',
      title: 'Cantilever Rack Frame',
      domain: 'steel_frame',
      sectionGroups: { legs: 'shs_1x1x0083' },
      parts: [
        { name: 'leg_fl', shape: 'beam', p0: [0, 0, 0], p1: [0, 1200, 0], sectionGroup: 'legs', material: 'steel_a500b', feaMember: 'L1' },
        { name: 'leg_fr', shape: 'beam', p0: [800, 0, 0], p1: [800, 1200, 0], sectionGroup: 'legs', material: 'steel_a500b', feaMember: 'L2' },
        { name: 'top_bar', shape: 'beam', p0: [0, 1200, 0], p1: [800, 1200, 0], sectionGroup: 'legs', material: 'steel_a500b', feaMember: 'B1' },
      ],
      fea: {
        nodes: { A: [0, 0, 0], B: [0, 1200, 0], C: [800, 1200, 0], D: [800, 0, 0] },
        supports: { A: 'fixed', D: 'fixed' },
        members: [
          { name: 'L1', ni: 'A', nj: 'B', sectionGroup: 'legs', material: 'steel_a500b' },
          { name: 'L2', ni: 'D', nj: 'C', sectionGroup: 'legs', material: 'steel_a500b' },
          { name: 'B1', ni: 'B', nj: 'C', sectionGroup: 'legs', material: 'steel_a500b' },
        ],
        loads: [{ kind: 'nodal', target: 'B', dir: 'FX', mag: 2500 }],
      },
    };
    const rStart = forge.design(baseSpec);
    assert.ok(rStart.fea.summary.minSafetyFactor < 1.5,
      `Expected starting section to fail SF >= 1.5, got ${rStart.fea.summary.minSafetyFactor}`);
    const opt = await forge.optimize(baseSpec, {
      goals: { minSafetyFactor: 1.5, maxWeightKg: '55 lb' },
      objective: 'mass',
      direction: 'min',
    });
    assert.equal(opt.metAllConstraints, true, `Expected sectionGroups auto-sweep to succeed: ${opt.explanation}`);
    assert.ok(opt.bestReport.fea.summary.minSafetyFactor >= 1.5, 'Optimized SF must be >= 1.5');
    assert.ok(opt.bestReport.fea.summary.totalMassKg <= 55 * 0.45359237 + 0.01, 'Optimized mass must be <= 55 lb');

    // Unit-string goal thresholds validation (maxDeflectionMm, maxWeightKg, maxMassG, maxFilamentG)
    const gNorm = forge.validateGoals({
      maxDeflectionMm: '0.04 in',
      maxWeightKg: '55 lb',
      maxMassG: '140 g',
      maxFilamentG: '140 g',
    });
    assert.ok(Math.abs(gNorm.maxDeflectionMm - 1.016) < 1e-3, `Expected 0.04 in -> 1.016 mm, got ${gNorm.maxDeflectionMm}`);
    assert.ok(Math.abs(gNorm.maxWeightKg - 24.9476) < 1e-2, `Expected 55 lb -> 24.95 kg, got ${gNorm.maxWeightKg}`);
    assert.equal(gNorm.maxMassG, 140);
    assert.equal(gNorm.maxFilamentG, 140);
    pass('7. P11 assembly sectionGroups auto-sweep (SF >= 1.5, <= 55 lb) + unit-string goals');
  }

  // -------------------------------------------------------------------------
  // 8. P02: multi-stage tRange/stage/parent poses + applyToBase / baseTrackBetween + cycle/missing errors
  // -------------------------------------------------------------------------
  {
    const mkLinkSpec = (baseTrack = false) => ({
      kind: 'assembly',
      title: 'Two-Stage Staged Mechanism',
      parts: [
        { name: 'base', shape: 'box', w: 120, h: 16, d: 60, restOnFloor: 0, translate: [0, 0, 0], material: 'al_6061_t6' },
        { name: 'arm_a', shape: 'box', w: 80, h: 12, d: 18, restOnFloor: 16, translate: [30, 0, 0], material: 'steel_a36' },
        { name: 'flap_b', shape: 'box', w: 50, h: 10, d: 16, restOnFloor: 28, translate: [65, 0, 0], material: 'steel_a36' },
        { name: 'strut', shape: 'cylinder', r: 4, height: 100, translate: [0, 20, 28], material: 'steel_4140' },
      ],
      poseSweepSteps: 8,
      poses: {
        staged_open: {
          stages: 2,
          arm_a: { stage: 0, pivot: [-10, 22, 0], rotate: [0, 0, 60] },
          flap_b: { tRange: [0.5, 1.0], parent: 'arm_a', pivot: [40, 33, 0], rotate: [0, 0, 30] },
          strut: {
            trackBetween: {
              a: { part: 'base', point: [-45, 22, 38] },
              b: { part: 'arm_a', point: [50, 22, 38] },
              mode: 'telescope',
              ...(baseTrack ? { applyToBase: true } : {}),
            },
          },
        },
      },
    });
    const rStaged = forge.design(mkLinkSpec(true));
    assert.equal(rStaged.poseSummary.staged_open.sweepInterferenceCount, 0,
      `Expected 0 mid-travel sweep collisions, got ${JSON.stringify(rStaged.poseSummary.staged_open.sweepInterferences)}`);
    assert.equal(rStaged.poseSummary.staged_open.linkages.length, 1, 'Expected 1 resolved trackBetween linkage');

    // Also verify explicit baseTrackBetween via codemode assembly.withPoses
    const asmBt = forge.assembly('BaseTrackBetween Check');
    asmBt.add(Solid.box(100, 12, 40, true).restOnFloor(0).withMeta({ name: 'base', material: 'al_6061_t6' }));
    asmBt.add(Solid.box(60, 10, 16, true).restOnFloor(12).translate(20, 0, 0).withMeta({ name: 'arm', material: 'steel_a36' }));
    asmBt.add(Solid.cylinder(80, 3, 3, 12, false).withMeta({ name: 'link', material: 'steel_4140' }));
    asmBt.withPoses({
      open: {
        arm: { pivot: [-10, 17, 0], rotate: [0, 0, 45] },
        link: { trackBetween: { a: { part: 'base', point: [-40, 18, 30] }, b: { part: 'arm', point: [30, 18, 30] }, mode: 'telescope' } },
      },
    }, {
      sweepSteps: 4,
      baseTrackBetween: {
        link: { a: { part: 'base', point: [-40, 18, 30] }, b: { part: 'arm', point: [30, 18, 30] }, mode: 'telescope' },
      },
    });
    const rBt = asmBt.verify('generic');
    assert.equal(rBt.interferences.length, 0, `Expected 0 base interferences with baseTrackBetween, got ${JSON.stringify(rBt.interferences)}`);

    // Missing parent and cycle must throw loudly
    assert.throws(() => forge.design({
      kind: 'assembly',
      parts: [{ name: 'a', shape: 'box', w: 10, h: 10, d: 10, restOnFloor: 0 }],
      poses: { bad: { a: { parent: 'ghost', rotate: [0, 10, 0] } } },
    }), /parent|ghost/i, 'Missing pose parent must throw');

    assert.throws(() => forge.design({
      kind: 'assembly',
      parts: [
        { name: 'a', shape: 'box', w: 10, h: 10, d: 10, restOnFloor: 0 },
        { name: 'b', shape: 'box', w: 10, h: 10, d: 10, restOnFloor: 0, translate: [20, 0, 0] },
      ],
      poses: { cyc: { a: { parent: 'b', rotate: [0, 10, 0] }, b: { parent: 'a', rotate: [0, 10, 0] } } },
    }), /cycle/i, 'Cyclic pose parent graph must throw');
    pass('8. P02 multi-stage tRange/stage/parent poses + applyToBase/baseTrackBetween + cycle/missing errors');
  }

  // -------------------------------------------------------------------------
  // 9. P04: NDS wood lag_bolt / wood_screw check with auto-inferred woodSg
  // -------------------------------------------------------------------------
  {
    const fm = new forge.FrameModel();
    fm.addMaterial('cedar', 'cedar_western_red');
    fm.addMaterial('fir', 'douglas_fir');
    fm.addSection('lumber_2x4');
    fm.addNode('A', 0, 0, 0).addNode('B', 0, 1000, 0).addNode('C', 1000, 1000, 0).addNode('D', 2000, 1000, 0);
    fm.defSupport('A', true, true, true, true, true, true);
    fm.addMember('post_cedar', 'A', 'B', 'cedar', 'lumber_2x4');
    fm.addMember('beam_fir', 'B', 'C', 'fir', 'lumber_2x4');
    fm.addMember('tail_fir', 'C', 'D', 'fir', 'lumber_2x4');
    fm.addNodalLoad('D', 'FY', -1200);
    const s = fm.solve();
    const jr = fm.checkJoints(s, [
      { label: 'lag_cedar', type: 'lag_bolt', member: 'post_cedar', end: 'j', diaMm: '3/8 in', embedMm: '3 in', count: 2 },
      { label: 'screw_fir_mixed', type: 'wood_screw', member: 'beam_fir', end: 'i', diaMm: 4.83, embedMm: '2 in', count: 4 },
      { label: 'screw_fir_only', type: 'wood_screw', member: 'tail_fir', end: 'j', diaMm: 4.83, embedMm: '2 in', count: 4 },
    ]);
    const jCedar = jr.joints.find((j) => j.label === 'lag_cedar');
    const jFirMixed = jr.joints.find((j) => j.label === 'screw_fir_mixed');
    const jFirOnly = jr.joints.find((j) => j.label === 'screw_fir_only');
    assert.equal(jCedar.woodSg, 0.36, `Expected cedar woodSg=0.36, got ${jCedar.woodSg}`);
    assert.equal(jFirMixed.woodSg, 0.36, `Expected mixed fir->cedar joint to govern on weaker cedar woodSg=0.36, got ${jFirMixed.woodSg}`);
    assert.equal(jFirOnly.woodSg, 0.5, `Expected isolated douglas_fir woodSg=0.50, got ${jFirOnly.woodSg}`);
    for (const j of [jCedar, jFirMixed, jFirOnly]) {
      assert.ok(Number.isFinite(j.withdrawalCapN) && j.withdrawalCapN > 0, `${j.label} withdrawalCapN must be > 0`);
      assert.ok(Number.isFinite(j.bearingCapN) && j.bearingCapN > 0, `${j.label} bearingCapN must be > 0`);
      assert.ok(Number.isFinite(j.safetyFactor) && j.safetyFactor > 0, `${j.label} safetyFactor must be finite > 0`);
    }
    pass('9. P04 NDS wood lag_bolt / wood_screw checks (auto woodSg cedar=0.36, mixed fir->cedar=0.36, isolated fir=0.50)');
  }

  // -------------------------------------------------------------------------
  // 10. P13: trailer combined Bump_Brake_Sway default combo + declarative assembly.trailerBalance
  // -------------------------------------------------------------------------
  {
    const tr = forge.design({
      kind: 'trailer',
      deckLength: '8 ft',
      deckWidth: '5 ft',
      payload: '2000 lb',
      brakeG: 0.6,
      swayG: 0.3,
    });
    const comboNames = (tr.feaEnvelopes?.combos || []).map((c) => c.name);
    assert.ok(comboNames.includes('Bump_Brake_Sway'),
      `Expected Bump_Brake_Sway in default trailer combos, got ${JSON.stringify(comboNames)}`);

    const asmBal = forge.design({
      kind: 'assembly',
      title: 'Declarative Trailer Balance',
      parts: [{ name: 'deck', shape: 'box', w: 2400, h: 100, d: 1500, restOnFloor: 0, material: 'steel_a500b' }],
      trailerBalance: {
        hitchX: 0,
        axleX: 2000,
        components: [
          { name: 'chassis', massKg: 250, x: 1900 },
          { name: 'cargo', massKg: 500, x: 1700 },
        ],
      },
    });
    assert.ok(asmBal.balance && Number.isFinite(asmBal.balance.tongueWeightPct),
      'Expected declarative assembly.trailerBalance to populate report.balance');
    assert.ok(asmBal.balance.tongueWeightPct > 5 && asmBal.balance.tongueWeightPct < 20,
      `Unexpected tongueWeightPct=${asmBal.balance.tongueWeightPct}`);
    pass('10. P13 trailer Bump_Brake_Sway default combo + declarative assembly.trailerBalance');
  }

  // -------------------------------------------------------------------------
  // 11. P16: withStability + declarative assembly.stability + minTippingSF goal + Markdown
  // -------------------------------------------------------------------------
  {
    const asmStab = forge.assembly('Tall Cabinet');
    asmStab.add(Solid.box(400, 1800, 400, true).restOnFloor(0).withMeta({ name: 'cabinet', material: 'steel_a36' }));
    asmStab.withStability({ tippingForceN: 200, heightY: 1800, minTippingSF: 2.0 });
    const rStab = asmStab.verify('generic');
    assert.ok(rStab.stability, 'Expected report.stability');
    assert.equal(rStab.metrics.minTippingSF, rStab.stability.minTippingSF);
    assert.ok(rStab.toShopMarkdown().includes('## Tipping & Stability Check'),
      'Expected ## Tipping & Stability Check section in README_SHOP.md');

    const decStab = forge.design({
      kind: 'assembly',
      title: 'Tipping Spec Check',
      parts: [{ name: 'stand', shape: 'box', w: 600, h: 1200, d: 600, restOnFloor: 0, material: 'steel_a36' }],
      stability: {
        tippingForce: '50 lbf',
        height: '4 ft',
        loads: [{ name: 'top_box', massKg: '40 lb', pos: [0, 1200, 0] }],
        minTippingSF: 1.5,
      },
    });
    assert.ok(decStab.stability && decStab.stability.totalMassKg > 0, 'Expected declarative stability report');
    const gPass = forge.evaluateGoals(decStab, { minTippingSF: 1.5 });
    const gFail = forge.evaluateGoals(decStab, { minTippingSF: 999 });
    assert.equal(gPass.metAllGoals, true, `Expected minTippingSF=1.5 to pass (actual=${decStab.stability.minTippingSF})`);
    assert.equal(gFail.metAllGoals, false, 'Expected minTippingSF=999 to fail');
    pass('11. P16 withStability & declarative assembly.stability + minTippingSF goal + Tipping & Stability Check MD');
  }

  // -------------------------------------------------------------------------
  // 12. P17: planter postMaterial + endTrimBySection + consistent in_frac length metrics
  // -------------------------------------------------------------------------
  {
    const pl = forge.design({
      kind: 'planter',
      length: '4 ft',
      width: '20 in',
      height: '22 in',
      postMaterial: 'pressure_treated',
      endTrimBySection: { lumber_2x4: '1 in', cedar_picket: 0 },
    });
    assert.equal(pl.ok, true, `Planter failed: ${pl.warnings.join('; ')}`);
    assert.equal(pl.metrics.postMaterial, 'pressure_treated', `Expected postMaterial=pressure_treated, got ${pl.metrics.postMaterial}`);
    const postPart = pl.parts.find((p) => p.solid.name === 'post_1');
    assert.ok(postPart.solid.material.toLowerCase().includes('pressure'),
      `Expected pressure-treated post material, got "${postPart.solid.material}"`);
    assert.equal(pl.cutListsBySection?.lumber_2x4?.endTrim, 25.4,
      `Expected lumber_2x4 endTrim=25.4 mm, got ${pl.cutListsBySection?.lumber_2x4?.endTrim}`);
    assert.equal(pl.cutListsBySection?.cedar_picket?.endTrim || 0, 0,
      'Expected cedar_picket endTrim=0');
    const plMd = pl.toShopMarkdown({ units: 'in_frac', fractionDenom: 16 });
    for (const key of ['stockLen', 'interiorDepth', 'soilDepth', 'floorTopY', 'legClearance', 'topOpeningWidth', 'drainSideVoid', 'slatRipHeight']) {
      assert.ok(new RegExp(`\\| \`${key}\` \\| [0-9\\-/]+\\" \\|`).test(plMd),
        `Expected formatted in_frac row for "${key}" in README_SHOP.md`);
      assert.ok(!plMd.includes(`\`${key}Mm\``), `Expected "${key}Mm" suffix stripped under in_frac`);
    }
    pass('12. P17 planter postMaterial + endTrimBySection + consistent in_frac length metrics');
  }

  // -------------------------------------------------------------------------
  // 13. P18: fountain elevated birdbath pedestal + per-part pullAxis (0 false undercuts)
  // -------------------------------------------------------------------------
  {
    const fnt = forge.design({
      kind: 'fountain',
      basinRadius: '10 in',
      basinHeight: '5 in',
      wallThick: '1 in',
      draftDeg: 6,
      pedestalHeight: '24 in',
      pedestalBottomRadius: '7 in',
      pedestalTopRadius: '4.5 in',
      includeMold: true,
      moldMode: 'boolean',
    });
    assert.equal(fnt.metrics.pedestalMode, 'elevated');
    const expectedTotal = Math.round(24 * 25.4 + 5 * 25.4);
    assert.ok(Math.abs(fnt.metrics.totalHeightMm - expectedTotal) < 2,
      `Expected totalHeightMm ≈ ${expectedTotal}, got ${fnt.metrics.totalHeightMm}`);
    assert.equal(fnt.dfm.undercutTris, 0,
      `Expected fnt.dfm.undercutTris === 0, got ${fnt.dfm.undercutTris}`);
    const moldParts = fnt.parts.filter((p) => p.solid.name.includes('mold'));
    assert.ok(moldParts.length >= 2, 'Expected split mold halves');
    for (const mp of moldParts) {
      assert.ok(Array.isArray(mp.solid.pullAxis) && Math.abs(mp.solid.pullAxis[0]) === 1,
        `Expected lateral ±X pullAxis on boolean mold ${mp.solid.name}, got ${JSON.stringify(mp.solid.pullAxis)}`);
    }
    // Also verify per-part mold_draft pullAxis is respected inside assembly.verify('cast_cement')
    const sideDraft = CrossSection.from([[0, 0], [30, 0], [24, 40], [0, 40]]).revolve(24, 360)
      .rotateZ(-90).restOnFloor(0).withMeta({ name: 'side_cast', material: 'concrete_4000', pullAxis: [1, 0, 0] });
    const rSideCast = forge.assembly('Per-Part PullAxis').add(sideDraft).verify('cast_cement', { minDraftDeg: 3 });
    const scRep = rSideCast.partReports.find((p) => p.name === 'side_cast');
    assert.deepEqual(scRep.dfm?.pullAxis, [1, 0, 0], 'Expected partReports[0].dfm.pullAxis === [1,0,0]');
    assert.equal(scRep.dfm?.undercutTris, 0, `Expected 0 false undercuts along custom pullAxis [1,0,0], got ${scRep.dfm?.undercutTris}`);
    pass('13. P18 fountain elevated birdbath pedestal + per-part mold pullAxis (0 false undercuts)');
  }

  // -------------------------------------------------------------------------
  // 14. P19: multi-order / transposed nestSheets + grain lock + deterministic indices
  // -------------------------------------------------------------------------
  {
    const items = [
      { label: 'A', w: 500, h: 400, qty: 2 },
      { label: 'B', w: 420, h: 300, qty: 2 },
      { label: 'C', w: 380, h: 220, qty: 2 },
      { label: 'D', w: 200, h: 180, qty: 2 },
    ];
    const n1 = forge.nestSheets(items, 1220, 610, { kerf: 3.175, margin: 6 });
    const n2 = forge.nestSheets(items, 1220, 610, { kerf: 3.175, margin: 6 });
    assert.equal(n1.sheetsUsed, n2.sheetsUsed, 'nestSheets must be deterministic');
    assert.deepEqual(
      n1.placements.map((p) => p.index),
      n1.placements.map((_, i) => i),
      'nestSheets placements must be deterministically ordered by index',
    );
    assert.deepEqual(n1.placements.map((p) => [p.x, p.y, p.sheet, p.rotated]),
      n2.placements.map((p) => [p.x, p.y, p.sheet, p.rotated]),
      'Repeated nestSheets runs must match identically');

    // Grain lock: allowRotate: false must NEVER rotate locked items
    const grainItems = [
      { label: 'locked_long', w: 700, h: 200, qty: 1, allowRotate: false },
      { label: 'free_a', w: 400, h: 300, qty: 2, allowRotate: true },
    ];
    const ng = forge.nestSheets(grainItems, 1220, 610, { kerf: 3.175, margin: 6 });
    const lockedP = ng.placements.find((p) => p.label === 'locked_long');
    assert.equal(lockedP.rotated, false, 'Per-item allowRotate:false grain lock must prevent rotation');
    pass('14. P19 multi-order/transposed nestSheets (deterministic indices, grain lock preserved)');
  }

  // -------------------------------------------------------------------------
  // 15. P20: sloped frame.deck (slopeDeg / pitch: '3:12', 0 deck interferences, deckSlopeDeg)
  // -------------------------------------------------------------------------
  {
    const mkLeanTo = (deckOpts) => forge.design({
      kind: 'frame',
      title: 'Sloped Roof Lean-To',
      material: 'douglas_fir',
      section: 'lumber_2x6',
      nodes: {
        BL_B: [0, 0, 0], BR_B: [2400, 0, 0],
        FL_B: [0, 0, 1800], FR_B: [2400, 0, 1800],
        BL_T: [0, 2400, 0], BR_T: [2400, 2400, 0],
        FL_T: [0, 2400 + 1800 * 0.25, 1800], FR_T: [2400, 2400 + 1800 * 0.25, 1800],
      },
      supports: { BL_B: 'fixed', BR_B: 'fixed', FL_B: 'fixed', FR_B: 'fixed' },
      members: [
        { name: 'p_bl', ni: 'BL_B', nj: 'BL_T' },
        { name: 'p_br', ni: 'BR_B', nj: 'BR_T' },
        { name: 'p_fl', ni: 'FL_B', nj: 'FL_T' },
        { name: 'p_fr', ni: 'FR_B', nj: 'FR_T' },
        { name: 'rafter_l', ni: 'BL_T', nj: 'FL_T' },
        { name: 'rafter_r', ni: 'BR_T', nj: 'FR_T' },
        { name: 'hdr_b', ni: 'BL_T', nj: 'BR_T' },
        { name: 'hdr_f', ni: 'FL_T', nj: 'FR_T' },
      ],
      loads: [{ kind: 'nodal', target: 'FL_T', dir: 'FY', mag: -1500 }],
      deck: { thickness: 19, material: 'baltic_birch_ply', ...deckOpts },
    });
    const rPitch = mkLeanTo({ pitch: '3:12' });
    const rDeg = mkLeanTo({ slopeDeg: 14.0362, slopeAxis: 'z' });
    const expectedDeg = (Math.atan(3 / 12) * 180) / Math.PI;
    assert.ok(Math.abs(rPitch.metrics.deckSlopeDeg - expectedDeg) < 0.15,
      `Expected deckSlopeDeg ≈ ${expectedDeg.toFixed(2)}, got ${rPitch.metrics.deckSlopeDeg}`);
    assert.ok(Math.abs(rDeg.metrics.deckSlopeDeg - expectedDeg) < 0.15,
      `Expected slopeDeg deckSlopeDeg ≈ ${expectedDeg.toFixed(2)}, got ${rDeg.metrics.deckSlopeDeg}`);
    assert.equal(rPitch.interferences.filter((it) => it.partA.includes('deck') || it.partB.includes('deck')).length, 0,
      'Expected 0 deck interferences on sloped pitch 3:12 roof');
    pass('15. P20 sloped frame.deck (pitch 3:12 & slopeDeg, 0 deck interferences, metrics.deckSlopeDeg)');
  }

  // -------------------------------------------------------------------------
  // 16. Axis-aware explode (explodeDir + footrest_ring +Y), cutListsBySection fallback,
  //     Part spacing: label, printOrient in slicer.mjs & overhang DFM (+ printOrientedSummary)
  // -------------------------------------------------------------------------
  {
    const exAsm = forge.assembly('Axis-Aware Explode Check');
    exAsm.add(Solid.cylinder(400, 12, 12, 12, false).translate(-120, 0, 0).withMeta({ name: 'leg_l', material: 'steel_a36', color: [0.2, 0.2, 0.2] }));
    exAsm.add(Solid.cylinder(400, 12, 12, 12, false).translate(120, 0, 0).withMeta({ name: 'leg_r', material: 'steel_a36', color: [0.2, 0.2, 0.2] }));
    // Flat horizontal footrest ring below assembly centroid -> must lift +Y (smaller SVG y in front view!)
    exAsm.add(Solid.box(220, 12, 220, true).restOnFloor(90).withMeta({ name: 'footrest_ring', material: 'steel_a36', color: [0.95, 0.08, 0.08] }));
    // Explicit explodeDir: [+1, 0, 0] -> must shift right (+X, larger SVG x in front view!)
    exAsm.add(Solid.box(40, 40, 40, true).restOnFloor(250).translate(60, 0, 0).withMeta({ name: 'side_pod', material: 'pla', color: [0.08, 0.9, 0.08], explodeDir: [1, 0, 0] }));
    const rEx = exAsm.verify('generic');
    const png0 = rEx.toBlueprintPNG({ view: 'front', explodePct: 0, detail: 'fast', width: 480, height: 320 });
    const png1 = rEx.toBlueprintPNG({ view: 'front', explodePct: 100, detail: 'fast', width: 480, height: 320 });
    const ringPred = (r, g, b) => r > 120 && r > g * 2.5 && r > b * 2.5;
    const podPred = (r, g, b) => g > 120 && g > r * 2.5 && g > b * 2.5;
    const ring0 = pngColorCentroid(png0, ringPred);
    const ring1 = pngColorCentroid(png1, ringPred);
    const pod0 = pngColorCentroid(png0, podPred);
    const pod1 = pngColorCentroid(png1, podPred);
    assert.ok(ring0 && ring1, 'Could not locate footrest_ring pixels in blueprint PNG');
    assert.ok(ring1.y < ring0.y, `Expected footrest_ring to lift +Y (PNG y ${ring1.y.toFixed(1)} < ${ring0.y.toFixed(1)})`);
    assert.ok(pod0 && pod1, 'Could not locate side_pod pixels in blueprint PNG');
    assert.ok(pod1.x > pod0.x + 15, `Expected side_pod explodeDir=[1,0,0] to shift +X (PNG x ${pod1.x.toFixed(1)} > ${pod0.x.toFixed(1)})`);

    // toCutListSVG() cutListsBySection fallback (when report.cutList is absent)
    const fallbackCutSvg = forge.renderCutListSVG({
      title: 'Fallback By Section',
      cutList: null,
      cutListsBySection: {
        lumber_2x4: forge.optimizeCutList([{ label: 'Rail', len: 1200, qty: 2 }], 2438, 3.2),
      },
    });
    assert.ok(fallbackCutSvg.includes('<svg') && fallbackCutSvg.includes('Rail'),
      'renderCutListSVG must fall back to cutListsBySection when cutList is null');

    // Also confirm report.toCutListSVG() method works when report.cutList is null via planter cutListsBySection
    const plReport = forge.design({ kind: 'planter', length: '3 ft', width: '18 in', height: '18 in' });
    assert.ok(plReport.toCutListSVG().includes('<svg'), 'planter toCutListSVG must emit valid SVG');

    // Part spacing: label on polygon nest
    const polyNest = forge.nestPolygons([
      { label: 'L1', rings: [[0, 0], [80, 0], [80, 20], [20, 20], [20, 80], [0, 80]] },
    ], 300, 200, { kerf: 3.175 });
    assert.ok(polyNest.toSVG().includes('Part spacing: 3.175 mm'), 'Polygon nest SVG must display Part spacing: label');

    // printOrient honored in slicer.mjs & assembly overhang DFM + printOrientedSummary advisory
    // Tall thin cantilever shelf oriented upright has severe 90° overhang under shelf; rotating X=-90 lays it flat!
    const lBracket = Solid.box(40, 60, 8, true).restOnFloor(0)
      .union(Solid.box(40, 8, 50, true).translate(0, 56, 21))
      .withMeta({ name: 'overhang_bracket', material: 'pla' });

    const rUnoriented = forge.assembly('Unoriented Print').add(lBracket).verify('3d_print');
    assert.ok(rUnoriented.dfm?.printOrientedSummary && rUnoriented.dfm.printOrientedSummary.flaggedPartsChecked >= 1,
      `Expected advisory dfm.printOrientedSummary on flagged unoriented 3D-print part, got ${JSON.stringify(rUnoriented.dfm)}`);

    const lOriented = lBracket.withMeta({ name: 'overhang_bracket_flat', material: 'pla', printOrient: [0, 0, 90] });
    const lOrientedSlicer = lBracket.withSlicerMeta({ printOrient: [0, 0, 90] });
    const rOriented = forge.assembly('Oriented Print').add(lOriented).verify('3d_print');
    const mrOriented = rOriented.partReports.find((p) => p.name === 'overhang_bracket_flat');
    assert.equal(mrOriented.dfm?.flaggedTris, 0,
      `Expected printOrient:[0,0,90] to drop overhang flaggedTris to 0, got ${mrOriented.dfm?.flaggedTris}`);

    const slRaw = lBracket.slice({ overhangDeg: 45 });
    const slRot = lOrientedSlicer.slice({ overhangDeg: 45 });
    assert.ok(slRot.volumeMm3.support < slRaw.volumeMm3.support,
      `Expected slicerMeta.printOrient:[0,0,90] to reduce slicer support (${slRaw.volumeMm3.support} -> ${slRot.volumeMm3.support})`);
    pass('16. Axis-aware explode (explodeDir + footrest_ring +Y), cutListsBySection fallback, Part spacing:, printOrient & printOrientedSummary');
  }

  console.log(`\nALL ${passed}/16 v0.16.0 FEATURE TESTS PASSED!`);
}

run().catch((err) => {
  console.error('\nFAILED test_v0160_features.mjs:', err);
  process.exit(1);
});

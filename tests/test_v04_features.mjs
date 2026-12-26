import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createForge } from '../sdk/index.mjs';
import { build as buildBench } from '../examples/04_workshop_bench.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forge = await createForge();
let passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

function assertValidRgbPng(bytes, expectedW, expectedH) {
  const buf = Buffer.from(bytes);
  assert.ok(buf.length > 32, 'PNG non-empty');
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature');
  let off = 8;
  let ihdr = null;
  const idat = [];
  let sawIend = false;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    assert.ok(off + 12 + len <= buf.length, `Truncated PNG chunk ${type}`);
    if (type === 'IHDR') {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
      };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    off += 12 + len;
  }
  assert.ok(ihdr && sawIend, 'PNG missing IHDR or IEND');
  assert.equal(ihdr.width, expectedW);
  assert.equal(ihdr.height, expectedH);
  assert.equal(ihdr.bitDepth, 8);
  assert.equal(ihdr.colorType, 2);
  const inflated = inflateSync(Buffer.concat(idat));
  const rowStride = expectedW * 3 + 1;
  assert.equal(inflated.length, expectedH * rowStride);
  const colors = new Set();
  for (let y = 0; y < expectedH && colors.size <= 20; y++) {
    const rowOff = y * rowStride + 1;
    for (let x = 0; x < expectedW; x++) {
      const o = rowOff + x * 3;
      colors.add((inflated[o] << 16) | (inflated[o + 1] << 8) | inflated[o + 2]);
      if (colors.size > 20) break;
    }
  }
  assert.ok(colors.size > 20, `Expected varied shaded RGB colors, got ${colors.size}`);
}

function assertValidXml(xml, label) {
  execFileSync('python3', ['-c', 'import sys, xml.etree.ElementTree as ET; ET.fromstring(sys.stdin.read())'], {
    input: xml,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.ok(xml.length > 20, `${label} XML non-empty`);
}

function assertNestInvariants(nest, label) {
  const { sheetW, sheetH, kerf, margin, sheets } = nest;
  for (const sh of sheets) {
    const ps = sh.placements;
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i];
      assert.ok(a.x >= margin - 1e-6, `${label}: part ${a.label} x=${a.x} < margin=${margin}`);
      assert.ok(a.y >= margin - 1e-6, `${label}: part ${a.label} y=${a.y} < margin=${margin}`);
      assert.ok(a.x + a.width <= sheetW - margin + 1e-6, `${label}: part ${a.label} exceeds sheetW`);
      assert.ok(a.y + a.height <= sheetH - margin + 1e-6, `${label}: part ${a.label} exceeds sheetH`);
      for (let j = i + 1; j < ps.length; j++) {
        const b = ps[j];
        const sepX = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
        const sepY = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
        const minSep = Math.max(sepX, sepY);
        assert.ok(
          minSep >= kerf - 1e-5,
          `${label}: overlap/kerf violation between "${a.label}" and "${b.label}" (sep=${minSep}, kerf=${kerf})`,
        );
      }
    }
  }
}

console.log('Testing blood-forge v0.4.0 features...');

test('MaxRects 2D nesting invariants, kerf, margin, and grain lock', () => {
  const empty = forge.nestSheets([], 2440, 1220);
  assert.equal(empty.sheetsUsed, 0);
  assert.equal(empty.placements.length, 0);

  const nest = forge.nestSheets([
    { label: 'Side Panel', width: 900, height: 500, qty: 2, allowRotate: false },
    { label: 'Drawer Front', width: 600, height: 220, qty: 4, allowRotate: true },
    { label: 'Shelf', width: 1100, height: 420, qty: 2, allowRotate: false },
  ], 2440, 1220, { kerf: 3.2, margin: 6 });

  assert.ok(nest.sheetsUsed >= 1);
  assert.equal(nest.placements.length, 8);
  assertNestInvariants(nest, 'furniture');

  // Verify grain-locked items were not rotated.
  for (const p of nest.placements) {
    if (p.label.startsWith('Side Panel')) {
      assert.equal(p.rotated, false);
      assert.equal(p.width, 900);
      assert.equal(p.height, 500);
    }
    if (p.label.startsWith('Shelf')) {
      assert.equal(p.rotated, false);
      assert.equal(p.width, 1100);
      assert.equal(p.height, 420);
    }
  }

  // Oversize part should throw cleanly.
  assert.throws(() => forge.nestSheets([{ label: 'Huge', width: 2500, height: 100 }], 2440, 1220), /does not fit/);

  // Multi-sheet overflow check.
  const multi = forge.nestSheets([
    { label: 'Big', width: 1500, height: 900, qty: 3 },
  ], 2440, 1220, { kerf: 3.2, margin: 6 });
  assert.equal(multi.sheetsUsed, 3);
  assertNestInvariants(multi, 'multi');

  // Validate SVG output.
  const svg = nest.toSVG({ title: 'Test Furniture Nest' });
  assertValidXml(svg, 'SheetNest SVG');
  assert.ok(svg.includes('2440') && svg.includes('1220'));
});

const bench = await buildBench(forge);
assert.ok(bench.sheetNest, 'bench.sheetNest present');
assert.ok(bench.sheetNest.sheetsUsed >= 2, `Expected >=2 sheets because 2×610 + 3.2 + 2×6 = 1235.2 > 1220 mm (got ${bench.sheetNest.sheetsUsed})`);
assert.equal(bench.metrics.sheets4x8Needed, bench.sheetNest.sheetsUsed);
assertNestInvariants(bench.sheetNest, 'workshop_bench');
assertValidXml(bench.toSheetNestSVG(), 'bench SheetNest SVG');
const benchDxf = bench.toDXF();
assert.ok(benchDxf.includes('AC1009') && benchDxf.includes('SHEET') && benchDxf.includes('CUT'));
assert.ok(bench.bom.some((b) => b.item.includes('Baltic Birch') && b.qty.startsWith(`${bench.sheetNest.sheetsUsed} `)));
passed++;
console.log(`  PASS  Workshop Bench real 4x8 sheet nesting (${bench.sheetNest.sheetsUsed} sheets, ${bench.sheetNest.wastePct.toFixed(1)}% waste)`);

test('3D BVH + strict-interior Moller 1997 interference detection', () => {
  const { Solid } = forge;
  const a = Solid.box(40, 40, 40, true, { name: 'box_a' });
  const separated = Solid.box(40, 40, 40, true, { name: 'box_sep' }).translate(60, 0, 0);
  const flush = Solid.box(40, 40, 40, true, { name: 'box_flush' }).translate(40, 0, 0);
  const overlapping = Solid.box(40, 40, 40, true, { name: 'box_ov' }).translate(25, 0, 0);
  const diagonal = Solid.box(60, 12, 12, true, { name: 'diag' }).rotateZ(35).rotateY(20);
  const inner = Solid.box(10, 10, 10, true, { name: 'inner' });

  assert.equal(a.intersects(separated).collides, false);
  assert.equal(a.intersects(flush).collides, false, 'flush touching boxes must not trigger false positive');

  const ovRes = a.intersects(overlapping);
  assert.equal(ovRes.collides, true);
  assert.ok(ovRes.intersectingTris > 0 || ovRes.contained);

  const diagRes = a.intersects(diagonal);
  assert.equal(diagRes.collides, true);
  assert.ok(diagRes.intersectingTris > 0);

  const contRes = a.intersects(inner);
  assert.equal(contRes.collides, true);
  assert.equal(contRes.contained, true);

  // Reverse argument order for containment symmetry.
  const contRev = inner.intersects(a);
  assert.equal(contRev.collides, true);
  assert.equal(contRev.contained, true);

  // Assembly integration: strictInterference fails on overlap, passes with allowOverlap.
  const failAsm = forge.assembly('Overlap Fail')
    .add(a)
    .add(overlapping)
    .verify('generic', { strictInterference: true });
  assert.equal(failAsm.ok, false);
  assert.equal(failAsm.interferences.length, 1);
  assert.equal(failAsm.interferences[0].partA, 'box_a');
  assert.equal(failAsm.interferences[0].partB, 'box_ov');

  const allowAsm = forge.assembly('Overlap Allowed')
    .add(a)
    .add(overlapping, { allowOverlap: true })
    .verify('generic', { strictInterference: true });
  assert.equal(allowAsm.ok, true);
  assert.equal(allowAsm.interferences.length, 0);
});

test('1:1 DXF (AC1009) and hairline laser SVG export for CrossSection with hole', () => {
  const plate = forge.CrossSection.roundedRect(120, 80, 10, 6, true)
    .subtract(forge.CrossSection.circle(15, 24));
  const dxf = plate.toDXF({ label: 'Mount Plate' });
  assert.ok(dxf.includes('AC1009'));
  assert.ok(dxf.includes('POLYLINE'));
  assert.ok(dxf.includes('CUT'));
  assert.ok(dxf.includes('HOLES'));
  assert.ok(dxf.includes('LABELS'));
  assert.ok(dxf.includes('Mount Plate'));

  const svg = plate.toSVG({ label: 'Mount Plate' });
  assertValidXml(svg, 'CrossSection Cut SVG');
  assert.ok(svg.includes('mm"'), 'SVG dimensions in physical mm');
  assert.ok(svg.includes('stroke-width="0.1"'), 'SVG hairline stroke');
});

test('packForPrintBed auto-flips high-overhang lid, rests on Y=0, exports 3MF/STL & multi-plate', () => {
  const { CrossSection, Solid } = forge;
  // Build an open-top tray then flip it upside-down so its flat ceiling becomes a huge overhang.
  const baseOuter = CrossSection.rect(80, 60, true);
  const cavity = CrossSection.rect(72, 52, true);
  const shell = baseOuter.subtract(cavity).extrude(22).translate(0, 4, 0);
  const floor = baseOuter.extrude(4);
  const upsideDownTray = Solid.merge([floor, shell], { name: 'upside_down_lid' }).rotateX(180).restOnFloor(10);

  const uprightBlock = Solid.box(70, 30, 50, true, { name: 'block' }).restOnFloor(0);
  const bed = forge.packForPrintBed([upsideDownTray, uprightBlock], { bedW: 250, bedD: 210, spacing: 8, margin: 5 });

  assert.equal(bed.fitsSinglePlate, true);
  assert.equal(bed.platesUsed, 1);
  const lidPlacement = bed.placements.find((p) => p.name === 'upside_down_lid');
  assert.ok(lidPlacement, 'lid placement found');
  assert.equal(lidPlacement.flipped, true, 'upside-down tray should auto-flip to minimize overhangs');
  for (const part of bed.parts) {
    assert.ok(Math.abs(part.bbox().min[1]) < 1e-4, `Part "${part.name}" should rest on Y=0 (got ${part.bbox().min[1]})`);
  }

  const mf = bed.to3MF(0);
  assert.equal(mf[0], 0x50);
  assert.equal(mf[1], 0x4b);
  const stl = bed.toSTL(0);
  const triCount = new DataView(stl.buffer, stl.byteOffset, stl.byteLength).getUint32(80, true);
  assert.equal(stl.byteLength, 84 + triCount * 50);

  // Multi-plate overflow test.
  const bigA = Solid.box(160, 20, 140, true, { name: 'bigA' });
  const bigB = Solid.box(160, 20, 140, true, { name: 'bigB' });
  const multiBed = forge.packForPrintBed([bigA, bigB], { bedW: 200, bedD: 180, spacing: 8, margin: 5 });
  assert.equal(multiBed.platesUsed, 2);
  assert.equal(multiBed.fitsSinglePlate, false);
  const b0 = multiBed.parts[0].bbox();
  const b1 = multiBed.parts[1].bbox();
  assert.ok(Math.abs(b1.min[0] - b0.min[0]) >= 200, 'Second plate should shift along +X');
});

test('renderBlueprintPNG returns valid 1200x800 RGB PNG with non-trivial pixels', () => {
  const png = forge.renderBlueprintPNG(bench, { width: 1200, height: 800 });
  assert.ok(png instanceof Uint8Array && png.byteLength > 2000);
  assertValidRgbPng(png, 1200, 800);
});

test('CLI --dxf (bench) and --print-bed (plastic enclosure) emit valid artifacts', () => {
  const tmp = mkdtempSync(resolve(tmpdir(), 'bf-cli-v04-'));
  try {
    const benchOut = execFileSync('node', [
      resolve(ROOT, 'bin/blood-forge.mjs'),
      'run', resolve(ROOT, 'examples/04_workshop_bench.mjs'),
      '--out-dir', tmp, '--out-name', 'bench', '--dxf',
    ], { encoding: 'utf8' });
    const benchRep = JSON.parse(benchOut);
    assert.equal(benchRep.ok, true);
    assert.ok(benchRep.filesWritten.some((f) => f.endsWith('bench.dxf')));
    const dxf = readFileSync(resolve(tmp, 'bench.dxf'), 'utf8');
    assert.ok(dxf.includes('AC1009'));

    const encOut = execFileSync('node', [
      resolve(ROOT, 'bin/blood-forge.mjs'),
      'run', resolve(ROOT, 'examples/01_plastic_enclosure.mjs'),
      '--out-dir', tmp, '--out-name', 'enclosure', '--print-bed',
    ], { encoding: 'utf8' });
    const encRep = JSON.parse(encOut);
    assert.equal(encRep.ok, true);
    assert.ok(encRep.filesWritten.some((f) => f.endsWith('enclosure_bed.3mf')));
    assert.ok(encRep.filesWritten.some((f) => f.endsWith('enclosure_bed.stl')));
    assert.ok(encRep.printBed && encRep.printBed.platesUsed >= 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

console.log(`\nALL ${passed} v0.4.0 feature checks PASSED`);

// Comprehensive verification for blood-forge v0.2 Agent-Native DX:
// placement helpers, Solid.wallWithCutouts, pinpoint FEA diagnostics, assembly verifier,
// 4-view SVG blueprint rendering, and CLI commands (catalog, types, run).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createForge, renderBlueprintSVG } from '../sdk/index.mjs';
import * as r1 from '../examples/01_plastic_enclosure.mjs';
import * as r5 from '../examples/05_trailer_frame.mjs';

const forge = await createForge();
const { Solid, FrameModel } = forge;
const close = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} !≈ ${b} (tol=${tol})`);

// 1. Placement helpers
const base = Solid.box(100, 10, 60, true).restOnFloor(0).centerXZ(5, -3);
const bb = base.bbox();
close(bb.min[1], 0);
close(bb.max[1], 10);
close(bb.center[0], 5);
close(bb.center[2], -3);

const lid = Solid.box(80, 6, 40, true).placeOnTopOf(base, 2).align({ minX: bb.min[0] + 4, maxZ: bb.max[2] });
const lb = lid.bbox();
close(lb.min[1], 12);
close(lb.min[0], bb.min[0] + 4);
close(lb.max[2], bb.max[2]);
console.log('  PASS placement helpers (restOnFloor, centerXZ, placeOnTopOf, align)');

// 2. Vertical wall with 4 through-cutouts (1 roundedRect USB-C + 3 vent slots => genus = 4!)
const wall = Solid.wallWithCutouts(110, 40, 3, [
  { type: 'roundedRect', x: 0, y: 12, w: 12, h: 5, r: 2 },
  { type: 'slot', x: -30, y: 24, len: 14, width: 3.2 },
  { type: 'slot', x: 0, y: 24, len: 14, width: 3.2 },
  { type: 'slot', x: 30, y: 24, len: 14, width: 3.2 },
], { name: 'usb_vent_wall', color: [0.22, 0.60, 0.88] });
const wRep = wall.validate();
assert.equal(wRep.isManifold, true, `wall not manifold: open=${wRep.openEdges}, nm=${wRep.nonManifoldEdges}`);
assert.equal(wRep.openEdges, 0);
assert.equal(wRep.genus, 4, `expected genus 4 (4 through-holes), got ${wRep.genus}`);
close(wRep.bbox.min[1], 0, 1e-3);
close(wRep.bbox.max[1], 40, 1e-3);
close(wRep.bbox.min[2], -1.5, 1e-3);
close(wRep.bbox.max[2], 1.5, 1e-3);
console.log('  PASS Solid.wallWithCutouts (watertight, genus=4, upright XY on Y=0)');

// 3. Pinpoint FEA diagnostics: singular DOF, degenerate section, no supports, bad catalog key
const fmBad = new FrameModel()
  .addNode('N0', 0, 0, 0).defSupport('N0', false, false, false, false, false, true)
  .addNode('N1', 0, 1000, 0)
  .addNode('N2', 1200, 1000, 0)
  .addNode('N3', 1200, 0, 0).defSupport('N3', false, false, false, false, false, true)
  .addMaterial('Steel', 'steel_a500b')
  .addSection('RHS', 'rhs_2x3x0120')
  .addMember('C1', 'N0', 'N1', 'Steel', 'RHS')
  .addMember('B1', 'N1', 'N2', 'Steel', 'RHS')
  .addMember('C2', 'N3', 'N2', 'Steel', 'RHS')
  .addNodalLoad('N1', 'FX', 1000);
const badRes = fmBad.solve();
assert.equal(badRes.ok, false);
assert.equal(badRes.status, 'UNSTABLE');
assert.equal(badRes.diagnostic.kind, 'SINGULAR_DOF');
assert.ok(['N0', 'N1', 'N2', 'N3'].includes(badRes.diagnostic.node));
assert.ok(['DX', 'DY', 'DZ', 'RX', 'RY', 'RZ'].includes(badRes.diagnostic.dof));
assert.ok(badRes.diagnostic.hint.includes('defSupport'));

const fmDeg = new FrameModel()
  .addNode('A', 0, 0, 0).defSupport('A', true, true, true, true, true, true)
  .addNode('B', 500, 0, 0)
  .addMaterial('Steel', 'steel_a500b')
  .addSection('ZeroSec', { a: 0, iy: 0, iz: 0, j: 0, sy: 0, sz: 0, ct: 0 })
  .addMember('M', 'A', 'B', 'Steel', 'ZeroSec');
const degRes = fmDeg.solve();
assert.equal(degRes.ok, false);
assert.equal(degRes.diagnostic.kind, 'DEGENERATE_SECTION');
assert.equal(degRes.diagnostic.section, 'ZeroSec');

const fmNoSup = new FrameModel()
  .addNode('A', 0, 0, 0).addNode('B', 500, 0, 0)
  .addMaterial('Steel', 'steel_a500b').addSection('RHS', 'rhs_2x3x0120')
  .addMember('M', 'A', 'B', 'Steel', 'RHS');
assert.equal(fmNoSup.solve().diagnostic.kind, 'NO_SUPPORTS');

assert.throws(() => new FrameModel().addMaterial('X', 'titanium'), /steel_a500b/);
assert.throws(() => new FrameModel().addSection('X', 'i_beam_fake'), /rhs_2x3x0120/);
console.log(`  PASS pinpoint FEA diagnostics (${badRes.diagnostic.node}.${badRes.diagnostic.dof}, DEGENERATE_SECTION, NO_SUPPORTS, valid catalog keys)`);

// 4. 1-call fluent forge.assembly().verify() + blueprint SVG XML check
const fmOk = new FrameModel()
  .addNode('A', 0, 0, 0).defSupport('A', true, true, true, true, true, true)
  .addNode('B', 1000, 0, 0)
  .addMaterial('Steel', 'steel_a500b')
  .addSection('RHS', 'rhs_2x3x0120')
  .addMember('M1', 'A', 'B', 'Steel', 'RHS')
  .addMemberDistLoad('M1', 'FY', -0.5, -0.5, 0, null, 'Live');
const asm = forge.assembly('Agent Wall + Beam Demo')
  .add(wall)
  .add(Solid.box(1000, 76.2, 50.8, true, { name: 'M1', color: [0.36, 0.40, 0.46] }).align({ minX: 0, minY: 0, centerZ: 0 }))
  .withFrame(fmOk, { Live: 1.5 })
  .withCutList([{ label: 'M1 Beam', length: 1000 }], 6096, 3.2)
  .verify('steel_frame');
assert.equal(asm.ok, true, `asm failed: ${asm.warnings.join('; ')}`);
assert.ok(asm.toSTL().byteLength > 84);
assert.ok(asm.to3MF().byteLength > 200);
const svg = asm.toBlueprintSVG();
for (const label of ['TOP VIEW', 'FRONT VIEW', 'RIGHT VIEW', 'ISOMETRIC 3D']) {
  assert.ok(svg.includes(label), `SVG missing "${label}"`);
}
const tmp = mkdtempSync(join(tmpdir(), 'bf-dx-'));
try {
  const svgPath = join(tmp, 'test.svg');
  writeFileSync(svgPath, svg, 'utf8');
  execFileSync('python3', ['-c', 'import xml.etree.ElementTree as ET, sys; ET.parse(sys.argv[1])', svgPath]);
  console.log('  PASS forge.assembly().verify() + valid 4-view SVG blueprint XML');

  // 5. CLI end-to-end tests
  const catOut = JSON.parse(execFileSync('node', ['bin/blood-forge.mjs', 'catalog'], { encoding: 'utf8' }));
  assert.ok(catOut.materials.steel_a500b && catOut.sections.lumber_2x4);
  const dtsOut = execFileSync('node', ['bin/blood-forge.mjs', 'types'], { encoding: 'utf8' });
  assert.ok(dtsOut.includes('wallWithCutouts') && dtsOut.includes('FrameDiagnostic'));
  const runOut = JSON.parse(execFileSync('node', [
    'bin/blood-forge.mjs', 'run', 'examples/05_trailer_frame.mjs',
    '--out-dir', tmp, '--stl', '--3mf', '--svg',
  ], { encoding: 'utf8' }));
  assert.equal(runOut.ok, true);
  assert.equal(runOut.filesWritten.length, 3);
  for (const f of runOut.filesWritten) assert.ok(existsSync(f), `Missing CLI artifact: ${f}`);
  execFileSync('python3', ['-c', 'import xml.etree.ElementTree as ET, sys; ET.parse(sys.argv[1])', join(tmp, 'trailer_frame.blueprint.svg')]);
  console.log('  PASS blood-forge CLI (catalog, types, run --stl --3mf --svg)');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// Save showcase blueprint SVGs into docs/assets/ for README + visual inspection
const trailerRes = await r5.build(forge);
writeFileSync('docs/assets/blueprint-trailer.svg', renderBlueprintSVG(trailerRes, { title: '5×8 ft Welded Utility Trailer — FEA Blueprint' }), 'utf8');
const encRes = await r1.build(forge);
writeFileSync('docs/assets/blueprint-enclosure.svg', renderBlueprintSVG(encRes, { title: '3D-Printed Electronics Enclosure — Blueprint' }), 'utf8');

console.log('ALL AGENT DX v0.2 TESTS PASSED!');

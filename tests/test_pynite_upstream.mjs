// Upstream JWock82/Pynite textbook verification suite executed directly on shaken dist/blood_stiff.wasm.
import assert from 'node:assert/strict';
import { createForge } from '../sdk/index.mjs';

const forge = await createForge();
const { FrameModel } = forge;
const close = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} !≈ ${b} (tol=${tol})`);
const rel = (a, b, r = 0.005) => assert.ok(Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * r), `${a} !≈ ${b} (rel=${r})`);

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

check('1. Pynite 3-support continuous beam max moment = 18000', () => {
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 120, 0, 0).addNode('N3', 240, 0, 0);
  m.addMaterial('M', { e: 29000, g: 7700, rho: 0.001, fy: 50 });
  m.addSection('S', { a: 20, iy: 100, iz: 150, j: 250, sy: 20, sz: 30, ct: 5 });
  m.addMember('M1', 'N1', 'N2', 'M', 'S').addMember('M2', 'N2', 'N3', 'M', 'S');
  m.defSupport('N1', true, true, true, true, true, false);
  m.defSupport('N2', false, true, false, false, false, false);
  m.defSupport('N3', false, true, false, false, false, false);
  m.addMemberDistLoad('M1', 'Fy', -10, -10, 0, 120, 'D');
  m.addMemberDistLoad('M2', 'Fy', -10, -10, 0, 120, 'D');
  const res = m.solve({ D: 1.0 }, 11);
  assert.ok(res.ok);
  rel(res.members[0].stations[10].mz, 18000.0, 1e-6);
});

check('2. Pynite 2-support overhanging beam analytic moments', () => {
  const m = new FrameModel();
  m.addNode('0', 0, 0, 0).addNode('1', 10, 0, 0).addNode('2', 13, 0, 0);
  m.addMaterial('M', { e: 1, g: 1, rho: 1, fy: 1 });
  m.addSection('S', { a: 1, iy: 1, iz: 1, j: 1, sy: 1, sz: 1, ct: 1 });
  m.addMember('M0', '0', '1', 'M', 'S').addMember('M1', '1', '2', 'M', 'S');
  m.defSupport('0', true, true, true, true, true, false);
  m.defSupport('1', false, true, false, false, false, false);
  m.addMemberDistLoad('M0', 'Fy', -10, -10, 0, 10);
  m.addMemberDistLoad('M1', 'Fy', -10, -10, 0, 3);
  const res = m.solve({ Default: 1.0 }, 51);
  assert.ok(res.ok);
  rel(res.members[0].stations[50].mz, 45.0, 1e-6);
  const minMz = Math.min(...res.members[0].stations.map((s) => s.mz));
  close(minMz, (-10 * 13 ** 2 * 7 ** 2) / (8 * 10 ** 2), 0.05);
});

check('3. Pynite torsion fixed-fixed beam reactions and torque', () => {
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 168, 0, 0);
  m.addMaterial('S', { e: 29000, g: 11400, rho: 0.000284, fy: 50 });
  m.addSection('Sec', { a: 20, iy: 100, iz: 150, j: 250, sy: 20, sz: 30, ct: 5 });
  m.addMember('M1', 'N1', 'N2', 'S', 'Sec');
  m.defSupport('N1', false, true, true, true, true, true);
  m.defSupport('N2', true, true, true, true, true, true);
  m.addMemberPtLoad('M1', 'Mx', 5, 36).addMemberPtLoad('M1', 'Mx', 10, 132);
  const res = m.solve();
  assert.ok(res.ok);
  close(res.nodes.N1.rxn.MX, -6.0714, 0.01);
  close(res.nodes.N2.rxn.MX, -8.9286, 0.01);
});

check('4. Pynite end releases Rzi/Rzj static condensation (-wL^2/8)', () => {
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 120, 0, 0);
  m.addMaterial('S', { e: 29000, g: 11200, rho: 0.000284, fy: 50 });
  m.addSection('Sec', { a: 10, iy: 100, iz: 150, j: 250, sy: 20, sz: 30, ct: 5 });
  m.addMember('M1', 'N1', 'N2', 'S', 'Sec', 0, [false, false, false, false, false, true, false, false, false, false, false, true]);
  m.defSupport('N1', true, true, true, true, true, true);
  m.defSupport('N2', true, true, true, true, true, true);
  m.addMemberDistLoad('M1', 'Fy', -0.5, -0.5, 0, 120);
  const res = m.solve({}, 11);
  const res2 = m.solve({ Default: 1.0 }, 11);
  assert.ok(!res.ok || res2.ok);
  close(res2.members[0].stations[5].mz, -0.5 * 120 ** 2 / 8, 1e-3);
});

check('5. Pynite 2D frame Logan Problem 5.30', () => {
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 0, 360, 0).addNode('N3', 180, 480, 0)
    .addNode('N4', 420, 480, 0).addNode('N5', 600, 360, 0).addNode('N6', 600, 0, 0);
  m.defSupport('N1', true, true, true, true, true, true).defSupport('N6', true, true, true, true, true, true);
  m.addMaterial('S', { e: 30000, g: 250, rho: 0.000284, fy: 50 });
  m.addSection('F', { a: 12, iy: 250, iz: 200, j: 250, sy: 20, sz: 20, ct: 5 });
  m.addMember('M1', 'N1', 'N2', 'S', 'F').addMember('M2', 'N2', 'N3', 'S', 'F')
    .addMember('M3', 'N3', 'N4', 'S', 'F').addMember('M4', 'N4', 'N5', 'S', 'F').addMember('M5', 'N5', 'N6', 'S', 'F');
  m.addNodalLoad('N3', 'FY', -30).addNodalLoad('N4', 'FY', -30);
  const res = m.solve();
  assert.ok(res.ok);
  rel(res.nodes.N1.rxn.FX, 11.6877, 0.005);
  rel(res.nodes.N1.rxn.FY, 30.0, 0.005);
  rel(res.nodes.N1.rxn.MZ, -1810.0745, 0.005);
  rel(res.nodes.N6.rxn.FX, -11.6877, 0.005);
  rel(res.nodes.N6.rxn.FY, 30.0, 0.005);
  rel(res.nodes.N6.rxn.MZ, 1810.0745, 0.005);
});

check('6. Pynite sloped beam global FY loads and reactions', () => {
  const L = Math.hypot(10, 10);
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 10, 10, 0);
  m.defSupport('N1', true, true, true, true, true, true).defSupport('N2', true, true, true, true, true, true);
  m.addMaterial('S', { e: 29000 * 144, g: 11200 * 144, rho: 0.49, fy: 50 * 144 });
  m.addSection('Sec', { a: 12 / 144, iy: 200 / 12 ** 4, iz: 200 / 12 ** 4, j: 400 / 12 ** 4, sy: 1, sz: 1, ct: 1 });
  m.addMember('M1', 'N1', 'N2', 'S', 'Sec', 0, [false, false, false, false, true, true, false, false, false, false, true, true]);
  m.addMemberPtLoad('M1', 'FY', -5, L / 3, 'D').addMemberPtLoad('M1', 'FY', -5, (2 * L) / 3, 'D');
  const res = m.solve({ D: 1.4 });
  assert.ok(res.ok);
  rel(res.nodes.N1.rxn.FY, 7.0, 0.005);
  rel(res.nodes.N2.rxn.FY, 7.0, 0.005);
});

check('7. Pynite member rotation 45deg beam & 90deg column', () => {
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 10, 0, 0);
  m.defSupport('N1', true, true, true, true, false, false).defSupport('N2', false, true, true, false, false, false);
  m.addMaterial('S', { e: 29000 / 144, g: 11200 / 144, rho: 0.49, fy: 60 });
  m.addSection('W', { a: 7.65 / 144, iy: 17.3 / 12 ** 4, iz: 204 / 12 ** 4, j: 0.3 / 12 ** 4, sy: 1, sz: 1, ct: 1 });
  m.addMember('M1', 'N1', 'N2', 'S', 'W', 45);
  m.addMemberDistLoad('M1', 'FY', -2, -2, 0, 10);
  const res = m.solve({ Default: 1.0 }, 11);
  rel(res.members[0].stations[5].mz, -17.67767, 0.005);
  rel(res.members[0].stations[5].my, 17.67767, 0.005);

  const mc = new FrameModel();
  mc.addNode('N1', 0, 0, 0).addNode('N2', 0, 10, 0);
  mc.defSupport('N1', true, true, true, false, true, false).defSupport('N2', true, true, true, false, false, false);
  mc.addMaterial('S', { e: 29000, g: 11200, rho: 0.0002836, fy: 50 });
  mc.addSection('W', { a: 26.5, iy: 362, iz: 999, j: 6.14, sy: 1, sz: 1, ct: 1 });
  mc.addMember('M2', 'N1', 'N2', 'S', 'W', 90);
  mc.addMemberPtLoad('M2', 'FZ', -1, 5);
  const rc = mc.solve({ Default: 1.0 }, 11);
  close(rc.members[0].stations[5].mz, -2.5, 1e-6);
  close(rc.members[0].stations[5].my, 0.0, 1e-6);
});

check('8. Pynite internal shear/moment/deflection & 1.2D+1.6L combo', () => {
  const E = 29000 * 144, Iz = 200 / 12 ** 4;
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 10, 0, 0);
  m.defSupport('N1', true, true, true, true, false, false).defSupport('N2', true, true, true, true, false, false);
  m.addMaterial('S', { e: E, g: 11200 * 144, rho: 0.49, fy: 50 * 144 });
  m.addSection('Sec', { a: 12 / 144, iy: Iz, iz: Iz, j: 400 / 12 ** 4, sy: 1, sz: 1, ct: 1 });
  m.addMember('M1', 'N1', 'N2', 'S', 'Sec');
  m.addMemberDistLoad('M1', 'FY', -0.5, -0.5, 0, 10, 'D').addMemberDistLoad('M1', 'FY', -0.75, -0.75, 0, 10, 'L');
  m.addMemberDistLoad('M1', 'FZ', -0.5, -0.5, 0, 10, 'D').addMemberDistLoad('M1', 'FZ', -0.75, -0.75, 0, 10, 'L');
  const rd = m.solve({ D: 1.0 }, 11);
  close(rd.members[0].stations[0].vy, 2.5, 1e-4);
  close(rd.members[0].stations[5].mz, -6.25, 1e-4);
  close(rd.members[0].stations[5].disp[1], 5 * (-0.5) * 10 ** 4 / (384 * E * Iz), 1e-7);
  const rs = m.solve({ D: 1.2, L: 1.6 }, 11);
  close(rs.members[0].stations[0].vy, 9.0, 1e-4);
  close(rs.members[0].stations[5].mz, -22.5, 1e-4);
});

check('9. Pynite unstable mechanism detection', () => {
  const m = new FrameModel();
  m.addNode('N1', 0, 0, 0).addNode('N2', 0, 144, 0).addNode('N3', 180, 144, 0).addNode('N4', 180, 0, 0);
  m.defSupport('N1', false, false, false, false, false, true).defSupport('N4', false, false, false, false, false, true);
  m.addMaterial('S', { e: 29000, g: 11400, rho: 0.000284, fy: 50 });
  m.addSection('Sec', { a: 10, iy: 100, iz: 150, j: 250, sy: 10, sz: 10, ct: 5 });
  m.addMember('M1', 'N1', 'N2', 'S', 'Sec').addMember('M2', 'N4', 'N3', 'S', 'Sec').addMember('M3', 'N2', 'N3', 'S', 'Sec');
  m.addNodalLoad('N2', 'FX', 50);
  const res = m.solve();
  assert.equal(res.ok, false);
  assert.equal(res.status, 'UNSTABLE');
});

check('10. Pynite T Matrix McGuire Ex 5.4 3D space truss', () => {
  const m = new FrameModel();
  m.addNode('a', 2, 4, 8).addNode('b', 0, 0, 0).addNode('c', 8, 0, 0).addNode('d', 8, 6, 0).addNode('e', 0, 6, 0);
  for (const n of ['b', 'c', 'd', 'e']) m.defSupport(n, true, true, true, true, true, true);
  const E = 200e6;
  m.addMaterial('S', { e: E, g: 0.4 * E, rho: 78.5, fy: 250000 });
  m.addSection('S1', { a: 0.02, iy: 100, iz: 100, j: 100, sy: 1, sz: 1, ct: 1 });
  m.addSection('S2', { a: 0.03, iy: 100, iz: 100, j: 100, sy: 1, sz: 1, ct: 1 });
  m.addSection('S3', { a: 0.04, iy: 100, iz: 100, j: 100, sy: 1, sz: 1, ct: 1 });
  const pin = [false, false, false, false, true, true, false, false, false, false, true, true];
  m.addMember('ab', 'a', 'b', 'S', 'S1', 0, pin);
  m.addMember('ac', 'a', 'c', 'S', 'S2', 0, pin);
  m.addMember('ad', 'a', 'd', 'S', 'S3', 0, pin);
  m.addMember('ae', 'a', 'e', 'S', 'S2', 0, pin);
  m.addNodalLoad('a', 'FX', 200).addNodalLoad('a', 'FY', 600).addNodalLoad('a', 'FZ', -800);
  const res = m.solve();
  assert.ok(res.ok);
  close(res.nodes.a.disp.DX, 0.000177867, 1e-6);
  close(res.nodes.a.disp.DY, 0.002721959, 1e-6);
  close(res.nodes.a.disp.DZ, -0.000486521, 1e-6);
  close(res.nodes.b.rxn.FX, -76.3908, 0.05);
  close(res.nodes.c.rxn.FX, 170.8275, 0.05);
  close(res.nodes.d.rxn.FX, -470.8275, 0.05);
  close(res.nodes.e.rxn.FX, 176.3908, 0.05);
});

console.log(`JWock82/Pynite upstream WASM parity: ${passed}/10 textbook tests passed`);

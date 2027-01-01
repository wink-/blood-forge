// 5-part torture suite for Item #4 (Blood-Native Fabrication & Structural Extensions:
// `blood_poly.wasm` v103 + `blood_stiff.wasm` v101, `v0.9.0`):
//   1. Polygon nesting geometry torture (L/U/T/C/right-tri/ring/star/concave bays, grain-lock vs 4/8-angle,
//      kerfs 0/0.2/3.2/6.0 mm, scales 10..4000 mm, multi-sheet overflow >=3, allowHoles true/false)
//      verified by an independent pure-JS exact geometric verifier (bounds, zero intersections,
//      exact min segment-segment distance >= kerf, even-odd containment accounting for holes).
//   2. Kerf + dogbone/T-bone X/Y (45°/90°/120°, 32-seg circle skip, tiny-hole collapse, outer notches + inner holes)
//      + 3D footprint2D projection (rotated boxes, L-bracket, hollow ring, NEMA-style plate).
//   3. Euler buckling analytical torture (< 1e-6 parity, K=0.5/0.7/1.0/2.0, asymmetric RHS rotated 0/45/90°,
//      tension/zero immunity SF=999, razor-edge 0.99*Pcr vs 1.01*Pcr).
//   4. Weld throat & bolt joint analytical torture (< 1e-6 parity across all patterns & 6-DOF, n=1..16 bolts,
//      threads in/out, compression immunity, combined interaction, bearing governing).
//   5. 10-combo LU envelope (< 1e-9 parity + SINGULAR_DOF diagnostic) & 200-variant batch sweep
//      (< 1e-9 parity, < 150 ms, heaps < 16 MB, 0 imports).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createForge, Catalog } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forge = await createForge();
const { CrossSection, Solid, FrameModel } = forge;

assert.ok(forge.versions.poly >= 103, `Expected poly >= 103, got ${forge.versions.poly}`);
assert.equal(forge.versions.stiff, 102);
console.log('Running Item #4 (blood_poly v106 + blood_stiff v102) 5-part torture suite...');

function relErr(a, b) {
  return Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);
}

function csRings(cs) {
  const nv = Math.floor(cs.xy.length / 2);
  const rings = [];
  for (let r = 0; r < cs.offsets.length; r++) {
    const s = cs.offsets[r];
    const e = r + 1 < cs.offsets.length ? cs.offsets[r + 1] : nv;
    if (e - s < 3) continue;
    const pts = [];
    for (let i = s; i < e; i++) pts.push([cs.xy[i * 2], cs.xy[i * 2 + 1]]);
    rings.push(pts);
  }
  return rings;
}

function csArea(cs) {
  let sum = 0;
  for (const ring of csRings(cs)) {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    }
    sum += 0.5 * a;
  }
  return Math.abs(sum);
}

function csVertCount(cs) {
  return Math.floor(cs.xy.length / 2);
}

// --- Independent pure-JS exact 2D geometry verifier ---
function ptSegDistSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const len2 = abx * abx + aby * aby;
  if (len2 <= 1e-24) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / len2));
  const dx = px - (ax + t * abx), dy = py - (ay + t * aby);
  return dx * dx + dy * dy;
}

function orient(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segsProperCross(a, b, c, d) {
  const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
  const o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
  const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
  const o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
  return ((o1 > 1e-9 && o2 < -1e-9) || (o1 < -1e-9 && o2 > 1e-9))
      && ((o3 > 1e-9 && o4 < -1e-9) || (o3 < -1e-9 && o4 > 1e-9));
}

function segSegDist(a, b, c, d) {
  if (segsProperCross(a, b, c, d)) return 0;
  return Math.sqrt(Math.min(
    ptSegDistSq(a[0], a[1], c[0], c[1], d[0], d[1]),
    ptSegDistSq(b[0], b[1], c[0], c[1], d[0], d[1]),
    ptSegDistSq(c[0], c[1], a[0], a[1], b[0], b[1]),
    ptSegDistSq(d[0], d[1], a[0], a[1], b[0], b[1]),
  ));
}

function pointMinDistToRings(px, py, rings) {
  let best2 = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const d2 = ptSegDistSq(px, py, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
      if (d2 < best2) best2 = d2;
    }
  }
  return Math.sqrt(best2);
}

// Strict even-odd point-in-polygon over all rings (accounts for holes!)
function pointStrictlyInsideRings(px, py, rings, boundaryTol = 1e-5) {
  if (pointMinDistToRings(px, py, rings) <= boundaryTol) return false;
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersects = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
      if (intersects) inside = !inside;
    }
  }
  return inside;
}

function verifyNestExact(nest, label) {
  const { sheetW, sheetH, margin, kerf } = nest;
  const boundTol = Math.max(1e-3, Math.max(sheetW, sheetH) * 1e-6);
  const kerfTol = Math.max(1e-3, kerf * 1e-3 + Math.max(sheetW, sheetH) * 1e-6);
  const minAllowed = kerf > 0 ? kerf - kerfTol : -1e-6;

  for (const sh of nest.sheets) {
    const pls = sh.placements;
    const ringsList = pls.map((p) => csRings(p.contours));
    // Bounds check
    for (let i = 0; i < pls.length; i++) {
      for (const ring of ringsList[i]) {
        for (const [x, y] of ring) {
          assert.ok(x >= margin - boundTol && x <= sheetW - margin + boundTol, `${label} sheet ${sh.sheet} ${pls[i].label}: x=${x} out of [${margin}, ${sheetW - margin}]`);
          assert.ok(y >= margin - boundTol && y <= sheetH - margin + boundTol, `${label} sheet ${sh.sheet} ${pls[i].label}: y=${y} out of [${margin}, ${sheetH - margin}]`);
        }
      }
    }
    // Pairwise non-overlap & kerf distance check
    for (let i = 0; i < pls.length; i++) {
      for (let j = i + 1; j < pls.length; j++) {
        const ra = ringsList[i], rb = ringsList[j];
        let minD = Infinity;
        for (const ringA of ra) {
          for (let a0 = 0, a1 = ringA.length - 1; a0 < ringA.length; a1 = a0++) {
            const p0 = ringA[a1], p1 = ringA[a0];
            for (const ringB of rb) {
              for (let b0 = 0, b1 = ringB.length - 1; b0 < ringB.length; b1 = b0++) {
                const q0 = ringB[b1], q1 = ringB[b0];
                assert.equal(segsProperCross(p0, p1, q0, q1), false, `${label}: crossing edges ${pls[i].label} x ${pls[j].label}`);
                const d = segSegDist(p0, p1, q0, q1);
                if (d < minD) minD = d;
              }
            }
          }
        }
        assert.ok(minD >= minAllowed, `${label}: kerf violation ${pls[i].label} x ${pls[j].label}: dist=${minD.toFixed(5)} < ${kerf} (tol=${kerfTol.toFixed(5)})`);
        // Even-odd vertex and edge-midpoint containment checks (both directions)
        const bTol = Math.max(1e-4, Math.max(sheetW, sheetH) * 1e-6);
        for (const ringA of ra) {
          for (let k = 0, kp = ringA.length - 1; k < ringA.length; kp = k++) {
            assert.equal(pointStrictlyInsideRings(ringA[k][0], ringA[k][1], rb, bTol), false, `${label}: vertex of ${pls[i].label} strictly inside ${pls[j].label}`);
            assert.equal(pointStrictlyInsideRings(0.5 * (ringA[k][0] + ringA[kp][0]), 0.5 * (ringA[k][1] + ringA[kp][1]), rb, bTol), false, `${label}: midpoint of ${pls[i].label} strictly inside ${pls[j].label}`);
          }
        }
        for (const ringB of rb) {
          for (let k = 0, kp = ringB.length - 1; k < ringB.length; kp = k++) {
            assert.equal(pointStrictlyInsideRings(ringB[k][0], ringB[k][1], ra, bTol), false, `${label}: vertex of ${pls[j].label} strictly inside ${pls[i].label}`);
            assert.equal(pointStrictlyInsideRings(0.5 * (ringB[k][0] + ringB[kp][0]), 0.5 * (ringB[k][1] + ringB[kp][1]), ra, bTol), false, `${label}: midpoint of ${pls[j].label} strictly inside ${pls[i].label}`);
          }
        }
      }
    }
  }
}

// ============================================================================
// PART 1: Polygon nesting geometry torture + independent pure-JS verifier
// ============================================================================
{
  const makeStar = (ro, ri, spikes = 5) => {
    const pts = [];
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? ro : ri;
      const a = (i * Math.PI) / spikes;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    return CrossSection.from(pts);
  };

  const L = CrossSection.from([[0, 0], [80, 0], [80, 22], [22, 22], [22, 80], [0, 80]]);
  const U = CrossSection.from([[0, 0], [90, 0], [90, 56], [70, 56], [70, 18], [20, 18], [20, 56], [0, 56]]);
  const T = CrossSection.from([[0, 40], [80, 40], [80, 62], [52, 62], [52, 0], [28, 0], [28, 62], [0, 62]]);
  const C = CrossSection.from([[0, 0], [70, 0], [70, 16], [18, 16], [18, 54], [70, 54], [70, 70], [0, 70]]);
  const tri = CrossSection.from([[0, 0], [80, 0], [0, 80]]);
  const ring = CrossSection.circle(55, 28).subtract(CrossSection.circle(34, 28));
  const star = makeStar(38, 16, 5);
  const filler = CrossSection.rect(24, 18, false);
  const miniDisc = CrossSection.circle(13, 20);

  let casesChecked = 0;
  // 1a. Grain-lock (1 angle) vs 4-angle vs 8-angle across diverse concave shapes
  for (const rotSteps of [1, 4, 8]) {
    const n = forge.nestPolygons([
      { label: 'L', crossSection: L, qty: 2 },
      { label: 'U', crossSection: U },
      { label: 'T', crossSection: T },
      { label: 'C', crossSection: C },
      { label: 'Tri', crossSection: tri, qty: 2 },
      { label: 'Star', crossSection: star },
      { label: 'Ring', crossSection: ring },
      { label: 'Filler', crossSection: filler, qty: 2 },
      { label: 'Disc', crossSection: miniDisc },
    ], 360, 260, { kerf: 2.5, margin: 5, rotationSteps: rotSteps, allowHoles: true });
    verifyNestExact(n, `mixed_rot${rotSteps}`);
    casesChecked++;
  }

  // 1b. Kerf sweep: 0, 0.2, 3.2, 6.0 mm
  for (const kerf of [0, 0.2, 3.2, 6.0]) {
    const n = forge.nestPolygons([
      { label: 'L', crossSection: L, qty: 2 },
      { label: 'Tri', crossSection: tri, qty: 2 },
      { label: 'Ring', crossSection: ring },
      { label: 'Disc', crossSection: miniDisc },
      { label: 'Filler', crossSection: filler },
    ], 240, 200, { kerf, margin: 6, rotationSteps: 4, allowHoles: true });
    verifyNestExact(n, `kerf_${kerf}`);
    casesChecked++;
  }

  // 1c. Extreme scales: 10 mm miniature & 4000 mm architectural sheet
  const miniN = forge.nestPolygons([
    { label: 'mL', crossSection: CrossSection.from([[0, 0], [4, 0], [4, 1.2], [1.2, 1.2], [1.2, 4], [0, 4]]), qty: 2 },
    { label: 'mT', crossSection: CrossSection.from([[0, 0], [4, 0], [0, 4]]), qty: 2 },
  ], 10, 10, { kerf: 0.2, margin: 0.4, rotationSteps: 4 });
  verifyNestExact(miniN, 'scale_10mm');
  assert.equal(miniN.sheetsUsed, 1);
  casesChecked++;

  const bigL = CrossSection.from([[0, 0], [1600, 0], [1600, 450], [450, 450], [450, 1600], [0, 1600]]);
  const bigN = forge.nestPolygons([{ label: 'bL', crossSection: bigL, qty: 4 }], 4000, 2400, { kerf: 6, margin: 20, rotationSteps: 4 });
  verifyNestExact(bigN, 'scale_4000mm');
  casesChecked++;

  // 1d. Multi-sheet overflow >= 3 sheets
  const ovN = forge.nestPolygons([
    { label: 'BigU', crossSection: U, qty: 8 },
  ], 140, 120, { kerf: 3, margin: 5, rotationSteps: 4 });
  verifyNestExact(ovN, 'overflow_3plus');
  assert.ok(ovN.sheetsUsed >= 3, `Expected >= 3 sheets overflow, got ${ovN.sheetsUsed}`);
  casesChecked++;

  // 1e. allowHoles true vs false
  const hTrue = forge.nestPolygons([
    { label: 'Ring', crossSection: ring },
    { label: 'Disc', crossSection: miniDisc },
  ], 122, 122, { kerf: 2, margin: 4, rotationSteps: 1, allowHoles: true });
  const hFalse = forge.nestPolygons([
    { label: 'Ring', crossSection: ring },
    { label: 'Disc', crossSection: miniDisc },
  ], 122, 122, { kerf: 2, margin: 4, rotationSteps: 1, allowHoles: false });
  verifyNestExact(hTrue, 'allowHoles_true');
  verifyNestExact(hFalse, 'allowHoles_false');
  assert.equal(hTrue.sheetsUsed, 1, 'Disc must fit inside ring hole when allowHoles=true');
  assert.equal(hFalse.sheetsUsed, 2, 'Disc must spill to sheet 2 when allowHoles=false');
  casesChecked += 2;

  console.log(`  PASS  1. Polygon nesting torture (${casesChecked} verified matrices, overflow=${ovN.sheetsUsed} sheets, allowHoles 1 vs 2, 0 overlaps/kerf violations)`);
}

// ============================================================================
// PART 2: Kerf + dogbone/T-bone + 3D footprint2D projection torture
// ============================================================================
{
  // Concave notches at 45°, 90° receive reliefs; obtuse 120° notch is skipped (v0.16.0 selective dogbone)
  const notch45 = CrossSection.from([[0, 0], [80, 0], [80, 60], [50, 60], [50, 30], [20, 60], [0, 60]]);
  const notch90 = CrossSection.from([[0, 0], [80, 0], [80, 30], [30, 30], [30, 80], [0, 80]]);
  const notch120 = CrossSection.from([[0, 0], [90, 0], [90, 60], [60, 60], [45, 51.34], [30, 60], [0, 60]]);
  for (const [name, cs, expectRelief] of [['45deg', notch45, true], ['90deg', notch90, true], ['120deg', notch120, false]]) {
    const v0 = csVertCount(cs);
    for (const mode of ['dogbone', 'tbone_x', 'tbone_y']) {
      const r = cs.addDogbones(2.5, mode);
      assert.ok(!r.isEmpty(), `${name} ${mode}: result must not be empty`);
      if (expectRelief) {
        assert.ok(csVertCount(r) > v0, `${name} ${mode}: expected relief vertices > ${v0}, got ${csVertCount(r)}`);
      } else {
        assert.equal(csVertCount(r), v0, `${name} ${mode}: expected obtuse corner skipped (vertices === ${v0}), got ${csVertCount(r)}`);
      }
    }
  }

  // Inner cutout hole receives dogbone/T-bone reliefs too
  const plateWithHole = CrossSection.rect(100, 100, false).subtract(CrossSection.rect(40, 40, false).translate(30, 30));
  const phV0 = csVertCount(plateWithHole);
  for (const mode of ['dogbone', 'tbone_x', 'tbone_y']) {
    const pr = plateWithHole.kerfCompensate(0.4, { toolRadius: 3.0, dogbone: mode });
    assert.equal(pr.offsets.length, 2, `hole ${mode}: expected outer + hole rings`);
    assert.ok(csVertCount(pr) > phV0, `hole ${mode}: expected relief vertices > ${phV0}`);
  }

  // Smooth 32-segment circle: 0 false dogbones
  const circ = CrossSection.circle(30, 32);
  assert.equal(csVertCount(circ.addDogbones(3.0, 'dogbone')), csVertCount(circ), '32-seg circle must add 0 dogbones');

  // Tiny-hole collapse under large kerf survives cleanly without losing outer ring
  const tinyHole = CrossSection.rect(80, 80, false).subtract(CrossSection.rect(4, 4, false).translate(38, 38));
  const collapsed = tinyHole.kerfCompensate(10.0); // shrinks hole by 5mm -> collapses
  assert.equal(collapsed.isEmpty(), false);
  assert.equal(collapsed.offsets.length, 1, 'Tiny hole should collapse cleanly leaving outer ring intact');
  assert.ok(relErr(csArea(collapsed), 90 * 90) < 1e-4, `Expected collapsed area 8100, got ${csArea(collapsed)}`);

  // 3D footprint2D projection vertex containment torture
  const lSolid = notch90.extrude(14);
  const ringSolid = CrossSection.circle(40, 32).subtract(CrossSection.circle(22, 32)).extrude(10);
  const nemaSolid = Solid.wallWithCutouts(80, 80, 6, [
    { type: 'circle', x: 0, y: 40, r: 12, segs: 24 },
    { type: 'circle', x: -20, y: 20, r: 3, segs: 16 },
    { type: 'circle', x: 20, y: 60, r: 3, segs: 16 },
  ]).rotateX(90);

  const projCases = [
    ['box_rot30', Solid.box(60, 20, 30).rotateY(30), 64],
    ['box_rot45', Solid.box(50, 25, 25).rotateY(45), 64],
    ['l_bracket', lSolid, 64],
    ['hollow_ring', ringSolid, 64],
    ['nema_plate', nemaSolid, 64],
  ];
  for (const [label, s, gridRes] of projCases) {
    const fp = s.footprint2D(gridRes);
    assert.ok(!fp.isEmpty(), `${label}: footprint empty`);
    const bb = s.bbox();
    const cellDiag = 1.5 * Math.max(bb.size[0], bb.size[2]) / gridRes;
    const rings = csRings(fp);
    for (let i = 0; i < s.verts.length; i += 3) {
      const vx = s.verts[i], vz = s.verts[i + 2];
      const inside = pointStrictlyInsideRings(vx, vz, rings, 1e-5);
      if (!inside) {
        const d = pointMinDistToRings(vx, vz, rings);
        assert.ok(d <= cellDiag, `${label}: vertex (${vx.toFixed(2)}, ${vz.toFixed(2)}) outside footprint by ${d.toFixed(3)} > cellDiag ${cellDiag.toFixed(3)}`);
      }
    }
    if (label === 'l_bracket') {
      assert.ok(csArea(fp) < 0.75 * bb.size[0] * bb.size[2], `L-bracket footprint area ${csArea(fp)} must be < 75% bbox`);
    }
  }

  console.log('  PASS  2. Kerf/dogbone/T-bone (45/90/120°, inner holes, 0 circle false-pos, tiny-hole collapse) & 5 3D footprint2D projections');
}

// ============================================================================
// PART 3: Euler buckling analytical torture
// ============================================================================
{
  const mat = { name: 'Steel', e: 205000, g: 79000, rho: 7.85e-6, fy: 350 };
  const sec = Catalog.sections.customRect(35, 90, 3); // strongly asymmetric Iy != Iz
  const Imin = Math.min(sec.iy, sec.iz);
  const L = 2400;
  const kCases = [
    ['fixed_fixed', [true, true, true, true, true, true], [true, false, true, true, true, true], 0.5],
    ['fixed_pinned', [true, true, true, true, true, true], [true, false, true, false, false, false], 0.7],
    ['pinned_pinned', [true, true, true, false, true, false], [true, false, true, false, false, false], 1.0],
    ['cantilever', [true, true, true, true, true, true], [false, false, false, false, false, false], 2.0],
  ];

  for (const [kName, supI, supJ, expK] of kCases) {
    const expPcr = (Math.PI * Math.PI * mat.e * Imin) / ((expK * L) ** 2);
    for (const rotDeg of [0, 45, 90]) {
      const fm = new FrameModel();
      fm.addNode('A', 0, 0, 0).addNode('B', 0, L, 0);
      fm.defSupport('A', ...supI).defSupport('B', ...supJ);
      fm.addMaterial('S', mat).addSection('R', sec);
      fm.addMember('C', 'A', 'B', 'S', 'R', rotDeg);
      fm.addNodalLoad('B', 'FY', -15000, 'D');
      const r = fm.solve({ D: 1.0 });
      assert.equal(r.ok, true);
      const bm = r.buckling.members[0];
      assert.equal(bm.kEff, expK, `${kName} rot=${rotDeg}: K=${bm.kEff} vs ${expK}`);
      assert.ok(relErr(bm.pCrN, expPcr) < 1e-6, `${kName} rot=${rotDeg}: Pcr ${bm.pCrN} vs ${expPcr}`);
    }
  }

  // Tension and zero-axial immunity
  const fmImm = new FrameModel();
  fmImm.addNode('A', 0, 0, 0).addNode('B', 0, L, 0);
  fmImm.defSupport('A', true, true, true, true, true, true);
  fmImm.addMaterial('S', mat).addSection('R', sec);
  fmImm.addMember('C', 'A', 'B', 'S', 'R');
  fmImm.addNodalLoad('B', 'FY', 5000, 'T');
  assert.equal(fmImm.solve({ T: 1.0 }).buckling.members[0].bucklingSF, 999);
  assert.equal(fmImm.solve({ T: 0.0 }).buckling.members[0].bucklingSF, 999);

  // Razor-edge 0.99*Pcr vs 1.01*Pcr
  const pcrPin = (Math.PI * Math.PI * mat.e * Imin) / (L * L);
  const mkPin = (loadN) => {
    const fm = new FrameModel();
    fm.addNode('A', 0, 0, 0).addNode('B', 0, L, 0);
    fm.defSupport('A', true, true, true, false, true, false);
    fm.defSupport('B', true, false, true, false, false, false);
    fm.addMaterial('S', mat).addSection('R', sec);
    fm.addMember('C', 'A', 'B', 'S', 'R');
    fm.addNodalLoad('B', 'FY', -loadN, 'P');
    return fm.solve({ P: 1.0 });
  };
  const rUnder = mkPin(0.99 * pcrPin);
  const rOver = mkPin(1.01 * pcrPin);
  assert.ok(rUnder.buckling.summary.minBucklingSF > 1.005, `0.99*Pcr SF=${rUnder.buckling.summary.minBucklingSF}`);
  assert.ok(rOver.buckling.summary.minBucklingSF < 0.995, `1.01*Pcr SF=${rOver.buckling.summary.minBucklingSF}`);

  console.log('  PASS  3. Euler buckling torture (K=0.5/0.7/1.0/2.0 × 0/45/90°, err < 1e-6, immunity SF=999, razor 0.99/1.01*Pcr)');
}

// ============================================================================
// PART 4: Weld throat & bolt joint analytical torture
// ============================================================================
{
  const fm = new FrameModel();
  const leg = 5.0;
  const te = Math.SQRT1_2 * leg;
  const fExx = Catalog.welds.er70s6.fExx;
  const fNw = 0.60 * fExx;
  const b = 50, h = 100, wlen = 90;

  // Verify exact closed-form weld stress for all 3 patterns across pure axial, shear, bending, torsion, and 6-DOF
  const weldTests = [
    { name: 'all_6dof', pat: 'all_around', f: [12000, 4000, 3000, 800000, 1200000, 1500000] },
    { name: 'all_axial', pat: 'all_around', f: [15000, 0, 0, 0, 0, 0] },
    { name: 'all_shear', pat: 'all_around', f: [0, 9000, 6000, 0, 0, 0] },
    { name: 'all_bend', pat: 'all_around', f: [0, 0, 0, 0, 1000000, 2000000] },
    { name: 'all_tors', pat: 'all_around', f: [0, 0, 0, 900000, 0, 0] },
    { name: 'par_6dof', pat: 'two_parallel', f: [8000, 3500, 2000, 400000, 900000, 1100000] },
    { name: 'sgl_6dof', pat: 'single', f: [5000, 2500, 1500, 250000, 300000, 400000] },
  ];
  const calcWeld = (pat, [P, Vy, Vz, T, My, Mz]) => {
    let aw, swz, swy, tauTy = 0, tauTz = 0;
    if (pat === 'all_around') {
      aw = 2 * (b + h) * te;
      swz = te * (b * h + (h * h) / 3);
      swy = te * (b * h + (b * b) / 3);
      const jw = te * ((b + h) ** 3) / 6;
      tauTy = Math.abs(T) * (b * 0.5) / jw;
      tauTz = Math.abs(T) * (h * 0.5) / jw;
    } else if (pat === 'two_parallel') {
      aw = 2 * wlen * te;
      swz = te * wlen * h;
      swy = te * wlen * wlen / 3;
      const jw = te * ((wlen ** 3) / 6 + wlen * h * h * 0.5);
      tauTy = Math.abs(T) * (wlen * 0.5) / jw;
      tauTz = Math.abs(T) * (h * 0.5) / jw;
    } else {
      aw = wlen * te;
      swz = te * wlen * wlen / 6;
      swy = te * wlen * wlen / 6;
      const jw = te * (wlen ** 3) / 12;
      tauTy = Math.abs(T) * (wlen * 0.5) / jw;
    }
    const fx = Math.abs(P) / aw + Math.abs(Mz) / swz + Math.abs(My) / swy;
    const ty = Math.abs(Vy) / aw + tauTy;
    const tz = Math.abs(Vz) / aw + tauTz;
    return Math.hypot(fx, ty, tz);
  };
  const wRes = fm.checkJoints(null, weldTests.map((t) => ({
    label: t.name, type: 'weld', forces: t.f, legMm: leg, weldGrade: 'er70s6', pattern: t.pat, b, h, length: wlen,
  })));
  for (let i = 0; i < weldTests.length; i++) {
    const expDem = calcWeld(weldTests[i].pat, weldTests[i].f);
    assert.ok(relErr(wRes.joints[i].demandMpa, expDem) < 1e-6, `${weldTests[i].name}: ${wRes.joints[i].demandMpa} vs ${expDem}`);
    assert.ok(relErr(wRes.joints[i].capacityMpa, fNw) < 1e-6);
  }

  // Bolts: n=1,2,4,8,16, threads in/out, compression immunity, combined interaction, thin-plate bearing
  for (const n of [1, 2, 4, 8, 16]) {
    for (const thIn of [true, false]) {
      const dia = 16, fUb = 827, V = 40000;
      const ab = 0.25 * Math.PI * dia * dia;
      const expFnV = (thIn ? 0.45 : 0.563) * fUb;
      const expFv = (V / n) / ab;
      const br = fm.checkJoints(null, [{
        label: `b_${n}_${thIn}`, type: 'bolt', forces: [80000, V, 0, 0, 0, 0],
        diaMm: dia, count: n, shearPlanes: 1, fUb, threadsInShear: thIn,
      }]);
      const j = br.joints[0];
      assert.equal(j.mode, 'bolt_shear', `n=${n} thIn=${thIn}: compression must not create tension`);
      assert.ok(relErr(j.demandMpa, expFv) < 1e-6);
      assert.ok(relErr(j.capacityMpa, expFnV) < 1e-6);
      assert.ok(relErr(j.utilization, expFv / expFnV) < 1e-6);
    }
  }
  // Combined shear + tension & bearing
  const cRes = fm.checkJoints(null, [
    { label: 'comb', type: 'bolt', forces: [-40000, 30000, 0, 0, 0, 0], diaMm: 16, count: 4, shearPlanes: 1, grade: 'a325' },
    { label: 'bear', type: 'bolt', forces: [0, 35000, 0, 0, 0, 0], diaMm: 12, count: 2, shearPlanes: 1, grade: 'a325', plateThickMm: 2.0, plateFu: 400 },
  ]);
  const ab16 = 0.25 * Math.PI * 16 * 16;
  const uv = (30000 / 4 / ab16) / (0.45 * 827);
  const ut = (40000 / 4 / ab16) / (0.75 * 827);
  assert.equal(cRes.joints[0].mode, 'bolt_combined');
  assert.ok(relErr(cRes.joints[0].utilization, Math.hypot(uv, ut)) < 1e-6);
  assert.equal(cRes.joints[1].mode, 'bolt_bearing');
  assert.ok(relErr(cRes.joints[1].utilization, (35000 / 2) / (2.4 * 12 * 2.0 * 400)) < 1e-6);

  console.log('  PASS  4. Weld throat (7 6-DOF cases) & bolts (n=1..16 × threads, comp immunity, combined, bearing) parity < 1e-6');
}

// ============================================================================
// PART 5: 10-combo LU envelope & 200-variant batch sweep torture
// ============================================================================
{
  const fm = new FrameModel();
  fm.addNode('A', 0, 0, 0).addNode('B', 0, 2600, 0).addNode('C', 2800, 2600, 0).addNode('D', 2800, 0, 0)
    .addNode('E', 5600, 2600, 0).addNode('F', 5600, 0, 0);
  fm.defSupport('A', true, true, true, true, true, true)
    .defSupport('D', true, true, true, true, true, true)
    .defSupport('F', true, true, true, false, true, false);
  fm.addMaterial('S', 'steel_a500b');
  fm.addSection('S0', 'shs_2x2x0120').addSection('S1', 'rhs_2x3x0120').addSection('S2', 'rhs_2x4x0120');
  fm.addMember('CL', 'A', 'B', 'S', 'S0').addMember('CM', 'D', 'C', 'S', 'S1').addMember('CR', 'F', 'E', 'S', 'S0');
  fm.addMember('B1', 'B', 'C', 'S', 'S1').addMember('B2', 'C', 'E', 'S', 'S1');
  fm.addMemberDistLoad('B1', 'FY', -2.0, -2.0, 0, null, 'D');
  fm.addMemberDistLoad('B2', 'FY', -2.0, -2.0, 0, null, 'D');
  fm.addMemberDistLoad('B1', 'FY', -4.0, -4.0, 0, null, 'L');
  fm.addMemberDistLoad('B2', 'FY', -3.0, -3.0, 0, null, 'L');
  fm.addNodalLoad('B', 'FX', 12000, 'W').addNodalLoad('E', 'FX', 8000, 'W');

  const combos10 = Array.from({ length: 10 }, (_, k) => ({
    name: `C${k + 1}`,
    factors: { D: 0.9 + k * 0.08, L: k % 2 === 0 ? 1.6 - k * 0.1 : k * 0.15, W: (k - 4) * 0.35 },
  }));
  const env = fm.solveEnvelopes(combos10, 11);
  assert.equal(env.ok, true);
  for (let c = 0; c < combos10.length; c++) {
    const ref = fm.solve(combos10[c].factors, 11);
    assert.ok(relErr(env.combos[c].maxDisp, ref.summary.maxDisp) < 1e-9, `C${c + 1} disp`);
    assert.ok(relErr(env.combos[c].maxVmStress, ref.summary.maxVmStress) < 1e-9, `C${c + 1} vm`);
    assert.ok(relErr(env.combos[c].minSafetyFactor, ref.summary.minSafetyFactor) < 1e-9, `C${c + 1} sf`);
    assert.ok(relErr(env.combos[c].minBucklingSF, ref.summary.minBucklingSF) < 1e-9, `C${c + 1} bsf`);
  }

  // Singular model diagnostic parity
  const fmSing = new FrameModel();
  fmSing.addNode('A', 0, 0, 0).addNode('B', 2000, 0, 0);
  fmSing.defSupport('A', true, true, true, false, false, false);
  fmSing.addMaterial('S', 'steel_a500b').addSection('S0', 'shs_2x2x0120');
  fmSing.addMember('M', 'A', 'B', 'S', 'S0');
  const sEnv = fmSing.solveEnvelopes([{ name: 'D', factors: { Default: 1 } }], 11);
  assert.equal(sEnv.ok, false);
  assert.equal(sEnv.diagnostic?.kind, 'SINGULAR_DOF');

  // 200-variant batch sweep varying secIdx, nodes (useSentinelX2), distW, loadScale, and balance
  const variants = [];
  for (let v = 0; v < 200; v++) {
    const sCol = v % 3;
    const sBm = (v >> 1) % 3;
    const hVar = 2400 + (v % 5) * 150;
    const wVar = -(2.0 + (v % 4) * 0.6);
    const lScale = 0.8 + (v % 6) * 0.1;
    variants.push({
      secIdx: [sCol, sCol, sCol, sBm, sBm],
      nodes: { B: [0, hVar, 0], C: [2800, hVar, 0], E: [5600, hVar, 0] },
      distW: [wVar, wVar, -3.5, -3.0],
      loadScale: lScale,
      balance: { hitchX: -1000, axleX: 3500 + (v % 5) * 100, payloadKg: 1000, payloadX: 2800, extraAxleKg: 50 },
    });
  }
  // Warm once
  fm.sweep(variants.slice(0, 10), { combos: { D: 1.2, L: 1.6, W: 0.5 }, useSentinelX2: true });
  const t0 = performance.now();
  const sw200 = fm.sweep(variants, { combos: { D: 1.2, L: 1.6, W: 0.5 }, useSentinelX2: true });
  const swMs = performance.now() - t0;
  assert.equal(sw200.length, 200);
  assert.ok(swMs < 150, `200-variant sweep took ${swMs.toFixed(1)} ms >= 150 ms`);

  // Exact < 1e-9 parity check on 8 sampled variants against individual FrameModel.solve() + analyzeTrailerBalance()
  const secNames = ['S0', 'S1', 'S2'];
  for (const vi of [0, 17, 43, 88, 121, 155, 179, 199]) {
    const v = variants[vi];
    const sr = sw200[vi];
    assert.equal(sr.ok, true);
    const fRef = new FrameModel();
    const hVar = v.nodes.B[1];
    fRef.addNode('A', 0, 0, 0).addNode('B', 0, hVar, 0).addNode('C', 2800, hVar, 0).addNode('D', 2800, 0, 0)
      .addNode('E', 5600, hVar, 0).addNode('F', 5600, 0, 0);
    fRef.defSupport('A', true, true, true, true, true, true)
      .defSupport('D', true, true, true, true, true, true)
      .defSupport('F', true, true, true, false, true, false);
    fRef.addMaterial('S', 'steel_a500b');
    fRef.addSection('S0', 'shs_2x2x0120').addSection('S1', 'rhs_2x3x0120').addSection('S2', 'rhs_2x4x0120');
    fRef.addMember('CL', 'A', 'B', 'S', secNames[v.secIdx[0]])
      .addMember('CM', 'D', 'C', 'S', secNames[v.secIdx[1]])
      .addMember('CR', 'F', 'E', 'S', secNames[v.secIdx[2]])
      .addMember('B1', 'B', 'C', 'S', secNames[v.secIdx[3]])
      .addMember('B2', 'C', 'E', 'S', secNames[v.secIdx[4]]);
    fRef.addMemberDistLoad('B1', 'FY', v.distW[0], v.distW[0], 0, null, 'D');
    fRef.addMemberDistLoad('B2', 'FY', v.distW[1], v.distW[1], 0, null, 'D');
    fRef.addMemberDistLoad('B1', 'FY', v.distW[2], v.distW[2], 0, null, 'L');
    fRef.addMemberDistLoad('B2', 'FY', v.distW[3], v.distW[3], 0, null, 'L');
    fRef.addNodalLoad('B', 'FX', 12000, 'W').addNodalLoad('E', 'FX', 8000, 'W');
    const rRef = fRef.solve({ D: 1.2 * v.loadScale, L: 1.6 * v.loadScale, W: 0.5 * v.loadScale }, 11);
    assert.ok(relErr(sr.maxDisp, rRef.summary.maxDisp) < 1e-9, `v${vi} disp`);
    assert.ok(relErr(sr.maxVmStress, rRef.summary.maxVmStress) < 1e-9, `v${vi} vm`);
    assert.ok(relErr(sr.minSafetyFactor, rRef.summary.minSafetyFactor) < 1e-9, `v${vi} sf`);
    assert.ok(relErr(sr.minBucklingSF, rRef.summary.minBucklingSF) < 1e-9, `v${vi} bsf`);
    assert.ok(relErr(sr.totalMassKg, rRef.summary.totalMassKg) < 1e-9, `v${vi} mass`);

    // Balance parity
    const secIds = ['shs_2x2x0120', 'rhs_2x3x0120', 'rhs_2x4x0120'];
    const rho = Catalog.materials.steel_a500b.rho;
    const comps = [
      { name: 'payload', massKg: v.balance.payloadKg, x: v.balance.payloadX },
      { name: 'axle', massKg: v.balance.extraAxleKg, x: v.balance.axleX },
      { name: 'CL', massKg: Catalog.sections[secIds[v.secIdx[0]]].a * hVar * rho, x: 0 },
      { name: 'CM', massKg: Catalog.sections[secIds[v.secIdx[1]]].a * hVar * rho, x: 2800 },
      { name: 'CR', massKg: Catalog.sections[secIds[v.secIdx[2]]].a * hVar * rho, x: 5600 },
      { name: 'B1', massKg: Catalog.sections[secIds[v.secIdx[3]]].a * 2800 * rho, x: 1400 },
      { name: 'B2', massKg: Catalog.sections[secIds[v.secIdx[4]]].a * 2800 * rho, x: 4200 },
    ];
    const bRef = forge.analyzeTrailerBalance(comps, v.balance.hitchX, v.balance.axleX);
    assert.ok(relErr(sr.tongueWeightPct, bRef.tongueWeightPct) < 1e-9, `v${vi} tonguePct`);
  }

  const polyHeapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  const stiffHeapMb = forge.stiff.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(polyHeapMb < 16, `poly heap ${polyHeapMb.toFixed(2)} MB >= 16 MB`);
  assert.ok(stiffHeapMb < 16, `stiff heap ${stiffHeapMb.toFixed(2)} MB >= 16 MB`);
  for (const rel of ['dist/blood_poly.wasm', 'dist/blood_stiff.wasm', 'dist/blood_render.wasm']) {
    assert.equal(WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(resolve(ROOT, rel)))).length, 0);
  }

  console.log(`  PASS  5. 10-combo LU env + 200-variant sweep (${swMs.toFixed(1)} ms < 150 ms, err < 1e-9, poly=${polyHeapMb.toFixed(2)} MB, stiff=${stiffHeapMb.toFixed(2)} MB, 0 imports)`);
}

console.log('\nALL 5 ITEM #4 (BLOOD-NATIVE FAB & STRUCT EXTENSIONS) TORTURE TESTS PASSED!');

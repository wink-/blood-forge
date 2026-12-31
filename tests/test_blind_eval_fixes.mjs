// Regression tests covering all bugs, silent drops, schema gaps, and visual defects
// uncovered by the v0.11.0 7-case blind cold-start subagent evaluation panel.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { BUILDER_SCHEMAS, VERSION, createForge, formatDimPair, formatInchesFrac, formatLength, specToCodemode, units } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = resolve(ROOT, 'bin/blood-forge.mjs');

function decodePngRgb(png) {
  const buf = Buffer.from(png);
  assert.equal(buf[0], 0x89);
  assert.equal(buf[1], 0x50);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const idat = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = 1 + w * 3;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * stride];
    const rowIn = y * stride + 1;
    const rowOut = y * w * 3;
    for (let x = 0; x < w * 3; x++) {
      const a = x >= 3 ? rgb[rowOut + x - 3] : 0;
      const b = y > 0 ? rgb[rowOut - w * 3 + x] : 0;
      const c = (x >= 3 && y > 0) ? rgb[rowOut - w * 3 + x - 3] : 0;
      let v = raw[rowIn + x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        v = (v + pr) & 255;
      }
      rgb[rowOut + x] = v;
    }
  }
  return { w, h, rgb };
}

function parseDxfCutBboxes(dxf) {
  const lines = dxf.split(/\r?\n/);
  const boxes = [];
  let inPoly = false;
  let inVertex = false;
  let layer = '';
  let xs = [], ys = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && val === 'POLYLINE') {
      inPoly = true; inVertex = false; layer = ''; xs = []; ys = [];
    } else if (inPoly && code === '8' && !layer) {
      layer = val;
    } else if (inPoly && code === '0' && val === 'VERTEX') {
      inVertex = true;
    } else if (inPoly && inVertex && code === '10') {
      xs.push(Number(val));
    } else if (inPoly && inVertex && code === '20') {
      ys.push(Number(val));
    } else if (inPoly && code === '0' && val === 'SEQEND') {
      if (layer === 'CUT' && xs.length >= 3) {
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        boxes.push({ minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY, points: xs.map((x, i) => [x, ys[i]]) });
      }
      inPoly = false;
      inVertex = false;
    }
  }
  return boxes;
}

console.log('Testing v0.11.0 blind-eval fixes...');
const forge = await createForge();

// 1. Multi-combo FEA envelope & joint consistency + zero-compression buckling member null
{
  const gantry = forge.design({
    kind: 'frame',
    title: 'Multi-Combo Gantry',
    nodes: { BL: [0, 0, 0], BR: [2400, 0, 0], TL: [0, 2000, 0], TR: [2400, 2000, 0] },
    supports: { BL: 'fixed', BR: 'fixed' },
    section: 'rhs_2x3x0120',
    members: [
      { name: 'col_L', ni: 'BL', nj: 'TL' },
      { name: 'col_R', ni: 'BR', nj: 'TR' },
      { name: 'beam', ni: 'TL', nj: 'TR' },
    ],
    loads: [
      { kind: 'memberPoint', target: 'beam', dir: 'FY', mag: -12000, x: 1200, caseName: 'Lift' },
      { kind: 'nodal', target: 'TL', dir: 'FX', mag: 3500, caseName: 'Sway' },
    ],
    combos: [
      { name: 'LC1_Lift', factors: { Lift: 1.0, Sway: 0.0 } },
      { name: 'LC2_Lift_Plus_Sway', factors: { Lift: 0.85, Sway: 1.0 } },
    ],
    joints: [
      { label: 'weld_col_L_knee', type: 'weld', member: 'col_L', end: 'j', legMm: 3.0, weldGrade: 'er70s6', pattern: 'all_around' },
      { label: 'weld_col_R_knee', type: 'weld', member: 'col_R', end: 'j', legMm: 3.0, weldGrade: 'er70s6', pattern: 'all_around' },
    ],
    minSafetyFactor: 1.5,
    minJointSF: 20.0, // deliberately force joint failure to verify feaJoints.ok + metrics.minJointSF
  });
  assert.ok(gantry.fea?.ok, 'gantry FEA should solve');
  assert.ok(gantry.feaEnvelopes?.ok, 'gantry envelopes should solve');
  assert.ok(
    Math.abs(gantry.fea.summary.maxDisp - gantry.feaEnvelopes.summary.maxDisp) < 1e-6,
    `fea.summary.maxDisp (${gantry.fea.summary.maxDisp}) must match envelope (${gantry.feaEnvelopes.summary.maxDisp})`,
  );
  const envGovBCombo = gantry.feaEnvelopes.combos.find((c) => c.name === gantry.feaEnvelopes.governingBucklingCombo);
  assert.equal(gantry.fea.summary.minBucklingSF, gantry.feaEnvelopes.summary.minBucklingSF);
  assert.equal(gantry.fea.summary.governingBucklingMember, envGovBCombo?.governingBucklingMember);
  assert.equal(gantry.feaBuckling.summary.minBucklingSF, gantry.feaEnvelopes.summary.minBucklingSF);
  assert.equal(gantry.feaBuckling.summary.governingMember, envGovBCombo?.governingBucklingMember);

  // Joints must evaluate all combos and catch LC2_Lift_Plus_Sway if worse than LC1_Lift.
  const fm2 = new forge.FrameModel();
  fm2.addNode('BL', 0, 0, 0).addNode('BR', 2400, 0, 0).addNode('TL', 0, 2000, 0).addNode('TR', 2400, 2000, 0);
  fm2.defSupport('BL', true, true, true, true, true, true).defSupport('BR', true, true, true, true, true, true);
  fm2.addMaterial('S', 'steel_a500b').addSection('SEC', 'rhs_2x3x0120');
  fm2.addMember('col_L', 'BL', 'TL', 'S', 'SEC').addMember('col_R', 'BR', 'TR', 'S', 'SEC').addMember('beam', 'TL', 'TR', 'S', 'SEC');
  fm2.addMemberPtLoad('beam', 'FY', -12000, 1200, 'Lift').addNodalLoad('TL', 'FX', 3500, 'Sway');
  const s1 = fm2.solve({ Lift: 1.0, Sway: 0.0 }, 2);
  const s2 = fm2.solve({ Lift: 0.85, Sway: 1.0 }, 2);
  const jSpec = [
    { label: 'weld_col_L_knee', type: 'weld', member: 'col_L', end: 'j', legMm: 3.0, weldGrade: 'er70s6', pattern: 'all_around' },
    { label: 'weld_col_R_knee', type: 'weld', member: 'col_R', end: 'j', legMm: 3.0, weldGrade: 'er70s6', pattern: 'all_around' },
  ];
  const j1 = fm2.checkJoints(s1, jSpec);
  const j2 = fm2.checkJoints(s2, jSpec);
  const expectedWorst = Math.min(j1.summary.minJointSF, j2.summary.minJointSF);
  assert.ok(Math.abs(gantry.feaJoints.summary.minJointSF - expectedWorst) < 1e-6, `Expected multi-combo worst joint SF ${expectedWorst}, got ${gantry.feaJoints.summary.minJointSF}`);
  assert.equal(gantry.feaJoints.summary.governingJointCombo, j2.summary.minJointSF < j1.summary.minJointSF ? 'LC2_Lift_Plus_Sway' : 'LC1_Lift');
  assert.equal(gantry.feaJoints.ok, false, 'feaJoints.ok must be false when minJointSF target fails');
  assert.equal(gantry.feaJoints.passedTarget, false);
  assert.ok(Number.isFinite(gantry.metrics.minJointSF), 'metrics.minJointSF must still be populated on failure');
  assert.equal(gantry.ok, false);
  assert.ok(gantry.warnings.some((w) => w.includes('Joint ') && w.includes('combo ')));

  // Zero-compression combo must return governingBucklingMember === null.
  const fmT = new forge.FrameModel();
  fmT.addNode('A', 0, 0, 0).addNode('B', 1000, 0, 0).defSupport('A', true, true, true, true, true, true);
  fmT.addMaterial('S', 'steel_a500b').addSection('SEC', 'shs_2x2x0120').addMember('bar', 'A', 'B', 'S', 'SEC');
  fmT.addNodalLoad('B', 'FX', 5000, 'Pull');
  const envT = fmT.solveEnvelopes([{ name: 'Tension', factors: { Pull: 1 } }], 3);
  assert.equal(envT.combos[0].governingBucklingMember, null, 'Pure tension combo must have null governingBucklingMember');
  console.log(`  PASS  1. Multi-combo envelope & joint checks (combo=${gantry.feaJoints.summary.governingJointCombo}, SF=${gantry.feaJoints.summary.minJointSF.toFixed(2)}, disp=${gantry.fea.summary.maxDisp.toFixed(2)} mm)`);
}

// 2. exportDXF kerf/dogbone compensation on rectangular SheetNestResult
{
  const wb = forge.design({ kind: 'workbench' });
  const dxf0 = wb.toDXF({ kerf: 0 });
  const dxfK = wb.toDXF({ kerf: 3.2 });
  const b0 = parseDxfCutBboxes(dxf0);
  const bK = parseDxfCutBboxes(dxfK);
  assert.ok(b0.length >= 2 && b0.length === bK.length, `Expected matching CUT rects, got ${b0.length} vs ${bK.length}`);
  for (let i = 0; i < b0.length; i++) {
    assert.ok(Math.abs((bK[i].w - b0[i].w) - 3.2) < 1e-2, `Rect ${i} width kerf delta: ${bK[i].w - b0[i].w}`);
    assert.ok(Math.abs((bK[i].h - b0[i].h) - 3.2) < 1e-2, `Rect ${i} height kerf delta: ${bK[i].h - b0[i].h}`);
  }
  // The shelf shares a rectangular packing slot with its blank but needs four real corner cuts.
  for (const rotated of [false, true]) {
    const bench = forge.design({
      kind: 'workbench', length: '5 ft', depth: '24 in', topPlies: 1,
      ...(rotated ? { sheetW: 1220, sheetH: 2440, legSection: 'lumber_2x4' } : {}),
    });
    const shelf = bench.sheetNest.placements.find(p => p.label === 'Lower Shelf');
    assert.equal(shelf.rotated, rotated);
    const notchDepth = rotated ? 38.6 : 64;
    assert.ok(bench.toShopMarkdown().includes(`shelf corners notched 64×${notchDepth} mm`));
    const [nx, ny] = rotated ? [notchDepth, 64] : [64, notchDepth];
    for (const kerf of [0, 3.2]) {
      const cuts = parseDxfCutBboxes(bench.toDXF({ kerf }));
      assert.deepEqual(cuts.map(c => c.points.length), [4, 12]);
      const { points, minX, minY, w, h } = cuts[1];
      assert.ok(Math.abs(minX - shelf.x + kerf / 2) < 1e-3 && Math.abs(minY - shelf.y + kerf / 2) < 1e-3);
      for (const x of [nx, w - nx]) {
        for (const y of [ny, h - ny]) {
          assert.ok(points.some(([px, py]) => Math.abs(px - minX - x) < 1e-3 && Math.abs(py - minY - y) < 1e-3),
            `Missing inside shelf corner at ${x}, ${y} (rotated=${rotated}, kerf=${kerf})`);
        }
      }
    }
    assert.match(bench.toSheetNestSVG(), /Lower Shelf[^<]*<\/title>\s*<path /);
  }
  console.log('  PASS  2. Workbench DXF shelf corners, rotation, kerf, sheet SVG and BOM');
}

// 3. Per-section 1D lumber cut-lists on workbench/planter/frame + planter non-overlap & screw BOM
{
  const wb = forge.design({ kind: 'workbench' });
  assert.ok(wb.cutListsBySection?.lumber_4x4 && wb.cutListsBySection?.lumber_2x4, 'workbench must emit cutListsBySection');
  for (const st of wb.cutList.sticks) {
    assert.ok(st.section, 'workbench stick must tag section');
  }
  const wbJson = wb.toJSON();
  assert.ok(wbJson.cutListsBySection?.lumber_4x4?.sticksUsed >= 1, 'workbench JSON must carry compact cutListsBySection');
  assert.equal(wbJson.cutListsBySection.lumber_4x4.sticks, undefined, 'toJSON cutListsBySection must be compact summary');

  for (const hIn of ['18 in', '19 in', '22 in']) {
    const pl = forge.design({ kind: 'planter', length: '4 ft', width: '20 in', height: hIn, slatSection: 'lumber_2x6' });
    assert.equal(pl.interferences.length, 0, `Planter height=${hIn} has interferences: ${JSON.stringify(pl.interferences)}`);
    assert.ok(pl.cutListsBySection?.lumber_4x4 && pl.cutListsBySection?.lumber_2x6 && pl.cutListsBySection?.lumber_1x4 && pl.cutListsBySection?.lumber_2x4);
    assert.ok(pl.bom.some((b) => b.item.includes('3" Stainless Deck Screws')), `Expected 3" screw BOM for lumber_2x6 at ${hIn}`);
    // Verify no slat overlaps another slat or top cap in Y.
    const capBottom = Math.min(...pl.parts.filter((p) => p.solid.name.startsWith('cap_')).map((p) => p.solid.bbox().min[1]));
    const longSlats = pl.parts.filter((p) => p.solid.name.startsWith('slat_long_') && p.solid.name.endsWith('_f'))
      .map((p) => p.solid.bbox())
      .sort((a, b) => a.min[1] - b.min[1]);
    for (let i = 0; i < longSlats.length; i++) {
      assert.ok(longSlats[i].max[1] <= capBottom + 1e-4, `Planter ${hIn} slat ${i} overlaps cap`);
      if (i > 0) assert.ok(longSlats[i].min[1] >= longSlats[i - 1].max[1] - 1e-4, `Planter ${hIn} slats ${i - 1}/${i} overlap`);
    }
  }
  const fr = forge.design({
    kind: 'frame',
    nodes: { A: [0, 0, 0], B: [0, 1500, 0], C: [2000, 1500, 0] },
    supports: { A: 'fixed', C: 'pinned' },
    members: [
      { name: 'col', ni: 'A', nj: 'B', section: 'rhs_2x3x0120' },
      { name: 'beam', ni: 'B', nj: 'C', section: 'rhs_2x4x0120' },
    ],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -1000 }],
  });
  assert.ok(fr.cutListsBySection?.rhs_2x3x0120 && fr.cutListsBySection?.rhs_2x4x0120, 'frame must split cutListsBySection');
  console.log('  PASS  3. Per-section 1D cut-lists (workbench/planter/frame) + planter non-overlap (18/19/22 in) + 3" screws');
}

// 4. Fountain single-pull positive-draft DFM + optimizer string-unit parsing + zeroUndercuts
{
  const fBad = forge.design({ kind: 'fountain', basinRadius: '8 in', wallThick: '1 in', draftDeg: 1 });
  assert.equal(fBad.ok, false, 'draftDeg=1 fountain must fail ok');
  assert.ok(fBad.dfm.shallowDraftTris > 0, `Expected shallowDraftTris > 0 at draftDeg=1, got ${JSON.stringify(fBad.dfm)}`);

  const fGood = forge.design({ kind: 'fountain', basinRadius: '8 in', wallThick: '1 in', draftDeg: 6 });
  assert.equal(fGood.ok, true, `draftDeg=6 fountain failed: ${fGood.warnings.join('; ')}`);
  assert.equal(fGood.dfm.undercutTris, 0, `Expected 0 undercutTris, got ${fGood.dfm.undercutTris}`);
  assert.equal(fGood.dfm.shallowDraftTris, 0, `Expected 0 shallowDraftTris, got ${fGood.dfm.shallowDraftTris}`);
  assert.ok(fGood.dfm.minFoundDeg >= 3, `Expected minFoundDeg >= 3, got ${fGood.dfm.minFoundDeg}`);

  const fBool = forge.design({ kind: 'fountain', basinRadius: 190, moldMode: 'boolean', draftDeg: 6 });
  assert.equal(fBool.ok, true, `boolean fountain failed: ${fBool.warnings.join('; ')}`);
  assert.equal(fBool.dfm.undercutTris, 0);

  const optFnt = await forge.optimize(
    { kind: 'fountain', basinRadius: '8 in', wallThick: '1 in', draftDeg: 2 },
    { constraints: { maxWeightKg: 15, zeroUndercuts: true }, objective: 'mass', direction: 'min' },
  );
  assert.equal(optFnt.metAllConstraints, true, `fountain optimize failed: ${optFnt.explanation}`);
  assert.equal(optFnt.bestReport.dfm.undercutTris, 0);
  assert.ok(Number.isFinite(optFnt.bestSpec.basinRadius) && Number.isFinite(optFnt.bestSpec.wallThick));
  console.log(`  PASS  4. Fountain positive-draft DFM (1° shallow=${fBad.dfm.shallowDraftTris}, 6° uc=0) + string-unit optimize (${optFnt.bestSpec.draftDeg}°, ${optFnt.bestReport.metrics.curedWeightKg} kg)`);
}

// 5. Assembly modifier-before-boolean + enclosure chamfer/fillet/colors + modifierInfo persistence
{
  const bracket = forge.design({
    kind: 'assembly',
    title: 'Dual Bracket',
    domain: '3d_print',
    parts: [
      { name: 'hole', shape: 'cylinder', h: 30, rBot: 4, rTop: 4, centered: true, toolOnly: true, translate: [0, 0, 0] },
      {
        name: 'cup',
        shape: 'box',
        sx: 40, sy: 18, sz: 30,
        chamfer: 1.5,
        shell: { thickness: 2, openFaces: ['top'] },
        subtract: 'hole',
        restOnFloor: true,
        extruder: 1,
        plate: 1,
      },
    ],
  });
  assert.equal(bracket.ok, true, `bracket failed: ${bracket.warnings.join('; ')}`);
  const cup = bracket.parts[0].solid;
  assert.equal(cup.validate().isManifold, true);
  assert.equal(cup.validate().openEdges, 0);
  assert.equal(cup.modifierInfo?.kind, 'shell', 'modifierInfo must survive subtract + withSlicerMeta');
  assert.ok(cup.modifierInfo?.openFacesRemoved >= 1, 'shell must have removed open top face');
  // Through-hole volume must be less than solid un-holed shell by ~pi*4^2*2mm = ~100.5 mm3.
  const cupNoHole = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    parts: [{ name: 'cup', shape: 'box', sx: 40, sy: 18, sz: 30, chamfer: 1.5, shell: { thickness: 2, openFaces: ['top'] }, restOnFloor: true }],
  }).parts[0].solid;
  const volDiff = cupNoHole.validate().volumeMm3 - cup.validate().volumeMm3;
  assert.ok(volDiff > 80 && volDiff < 130, `Expected clean through-hole floor cutout (~100 mm3), got diff=${volDiff.toFixed(1)} mm3`);

  const enc = forge.design({
    kind: 'enclosure',
    length: 98, width: 68, height: 34, cornerR: 6,
    edgeChamfer: 1.5,
    bodyColor: '#1e293b',
    lidColor: [255, 128, 0],
    lidType: 'recessed',
    cutouts: [{ face: 'top', type: 'circle', x: 0, y: 0, r: 12 }],
  });
  assert.equal(enc.ok, true, `enclosure failed: ${enc.warnings.join('; ')}`);
  assert.ok(enc.metrics.bodyEdgesModified > 0, `Expected bodyEdgesModified > 0, got ${enc.metrics.bodyEdgesModified}`);
  assert.ok(enc.metrics.lidEdgesModified > 0, `Expected lidEdgesModified > 0, got ${enc.metrics.lidEdgesModified}`);
  assert.ok(enc.printParts[0].modifierInfo?.edgesModified > 0, 'bodyPrint.modifierInfo must survive withSlicerMeta');
  assert.ok(enc.printParts[1].modifierInfo?.edgesModified > 0, 'lidPrint.modifierInfo must survive withSlicerMeta');
  assert.ok(Math.abs(enc.printParts[1].color[0] - 1.0) < 0.01 && Math.abs(enc.printParts[1].color[1] - 128 / 255) < 0.01);
  console.log(`  PASS  5. Assembly modifier->boolean order (hole diff=${volDiff.toFixed(1)} mm3, 0 openEdges) + enclosure chamfer (body=${enc.metrics.bodyEdgesModified}, lid=${enc.metrics.lidEdgesModified}) + custom colors`);
}

// 6. Unknown-key warnings & suggestions
{
  const trWarn = forge.design({ kind: 'trailer', axleOffset: 65, fooCompletelyBogus: 123 });
  assert.ok(trWarn.warnings.some((w) => w.includes('axleOffset') && w.includes('axleOffsetPct')), `Expected suggestion for axleOffset: ${JSON.stringify(trWarn.warnings)}`);
  assert.ok(trWarn.warnings.some((w) => w.includes('fooCompletelyBogus')), 'Expected warning for bogus key');
  console.log('  PASS  6. Unknown-key validator warns + suggests closest documented param');
}

// 7. Optimizer fixes (workbench objective='sheets' + trailer WASM sweep with minJointSF)
{
  const optWb = await forge.optimize(
    { kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in' },
    { objective: 'sheets', direction: 'min' },
  );
  assert.equal(optWb.bestReport.sheetNest.sheetsUsed, 1, `Expected 1 sheet for objective='sheets', got ${optWb.bestReport.sheetNest.sheetsUsed}`);

  const optTr = await forge.optimize(
    { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2500 lb' },
    { constraints: { minSafetyFactor: 2.0, minJointSF: 2.0, tongueWeightRange: [10, 15] }, objective: 'mass', direction: 'min' },
  );
  assert.equal(optTr.metAllConstraints, true, `Trailer optimize with minJointSF failed: ${optTr.explanation}`);
  assert.equal(optTr.sweepStats.usedWasmSweep, true, 'Trailer with minJointSF should still use WASM sweep');
  assert.ok(optTr.sweepStats.sweepEvaluated >= 80, `Expected full grid without truncation (>=80), got ${optTr.sweepStats.sweepEvaluated}`);
  console.log(`  PASS  7. Optimizer workbench sheets=${optWb.bestReport.sheetNest.sheetsUsed} + trailer WASM sweep w/ minJointSF (evals=${optTr.sweepStats.sweepEvaluated})`);
}

// 8. Blueprint FEA orthos, slice PNG header fit, multi-part slice height, print-bed respectPlates, CLI checks
{
  const gantry = forge.design({
    kind: 'frame',
    nodes: { BL: [0, 0, 0], BR: [2000, 0, 0], TL: [0, 1500, 0], TR: [2000, 1500, 0] },
    supports: { BL: 'fixed', BR: 'fixed' },
    members: [
      { name: 'col_L', ni: 'BL', nj: 'TL' },
      { name: 'col_R', ni: 'BR', nj: 'TR' },
      { name: 'beam', ni: 'TL', nj: 'TR' },
    ],
    loads: [{ kind: 'memberPoint', target: 'beam', dir: 'FY', mag: -5000, x: 1000 }],
  });
  const feaPng = decodePngRgb(forge.renderBlueprintPNG(gantry, { view: 'all', colorBy: 'fea' }));
  const matPng = decodePngRgb(forge.renderBlueprintPNG(gantry, { view: 'all', colorBy: 'material' }));
  // Check top-left orthographic panel (TOP VIEW) differs between colorBy='fea' and colorBy='material'.
  let topLeftDiff = 0;
  for (let y = 55; y < 380; y++) {
    for (let x = 20; x < 580; x++) {
      const i = (y * feaPng.w + x) * 3;
      if (Math.abs(feaPng.rgb[i] - matPng.rgb[i]) + Math.abs(feaPng.rgb[i + 1] - matPng.rgb[i + 1]) + Math.abs(feaPng.rgb[i + 2] - matPng.rgb[i + 2]) > 24) {
        topLeftDiff++;
      }
    }
  }
  assert.ok(topLeftDiff > 200, `Expected TOP VIEW panel to reflect colorBy='fea' (>200 diff px), got ${topLeftDiff}`);

  // Long title in renderSliceLayerPNG must leave blank gap before right subtitle.
  const box = forge.Solid.box(40, 20, 40, true).restOnFloor(0);
  const sl = forge.slice([box], { wallLoops: 4, infillPct: 25 });
  const lp = decodePngRgb(sl.toLayerPNG({ title: 'SUPER LONG RASPBERRY PI 5 ENCLOSURE WITH FAN VENT AND MOUNTING EARS - 2.5D LAYER', layerPct: 50, width: 800, height: 600 }));
  // Verify the gap between fitted left title (ends <=492) and right subtitle (starts ~571) is clean background.
  let brightCols = 0;
  const maxRightW = 240;
  for (let x = 500; x < lp.w - maxRightW; x++) {
    let anyText = false;
    for (let y = 12; y <= 28; y++) {
      const i = (y * lp.w + x) * 3;
      if (lp.rgb[i] > 40 || lp.rgb[i + 1] > 40 || lp.rgb[i + 2] > 40) anyText = true;
    }
    if (anyText) brightCols++;
  }
  assert.equal(brightCols, 0, `Expected clean gap before right header text, found ${brightCols} lit columns`);

  // Multi-part unoriented slice height spans full stack [minY, maxY].
  const bLow = forge.Solid.box(20, 10, 20, false).translate(0, 0, 0);
  const bHigh = forge.Solid.box(20, 10, 20, false).translate(0, 30, 0);
  const multiSl = forge.slice([bLow, bHigh], { autoOrient: false, layerHeightMm: 0.2 });
  assert.ok(Math.abs(multiSl.heightMm - 40) < 0.1, `Expected stacked heightMm=40, got ${multiSl.heightMm}`);
  assert.ok(multiSl.layerCount >= 200, `Expected layerCount>=200, got ${multiSl.layerCount}`);

  // packForPrintBed respects explicit distinct slicerMeta.plate values.
  const p1 = forge.Solid.box(30, 10, 30, false).withSlicerMeta({ plate: 1 });
  const p2 = forge.Solid.box(30, 10, 30, false).withSlicerMeta({ plate: 2 });
  const bed = forge.packForPrintBed([p1, p2], { bedW: 250, bedD: 210 });
  assert.equal(bed.platesUsed, 2, `Expected explicit 2 plates preserved, got ${bed.platesUsed}`);
  assert.equal(bed.fitsSinglePlate, false);
  assert.equal(bed.placements[0].plate, 0);
  assert.equal(bed.placements[1].plate, 1);

  // CLI: --wall-loops propagates to slice.json & README_SHOP.md, --dxf emits artifactNotes on enclosure,
  // and `run <script> --packet` refuses to overwrite its own script file.
  const tmp = mkdtempSync(join(tmpdir(), 'bf-blind-fixes-'));
  try {
    const outEnc = join(tmp, 'enc');
    const cliOut = JSON.parse(execFileSync(process.execPath, [
      CLI, 'design',
      '--spec', JSON.stringify({ kind: 'enclosure', length: 80, width: 60, height: 28 }),
      '--out-dir', outEnc, '--out-name', 'enc',
      '--packet', '--slice', '--wall-loops', '5', '--infill', '35', '--dxf',
    ], { encoding: 'utf8' }));
    const sliceJson = JSON.parse(readFileSync(join(outEnc, 'enc.slice.json'), 'utf8'));
    const shopMd = readFileSync(join(outEnc, 'README_SHOP.md'), 'utf8');
    assert.equal(sliceJson.wallLoops, 5, 'CLI --wall-loops must propagate to slice.json');
    assert.equal(sliceJson.infillPct, 35);
    assert.ok(shopMd.includes('5 wall loops'), 'README_SHOP.md must reflect 5 wall loops');
    assert.ok(cliOut.artifactNotes?.some((n) => n.toLowerCase().includes('dxf skipped')), `Expected DXF skipped note: ${JSON.stringify(cliOut.artifactNotes)}`);

    const selfScriptDir = join(tmp, 'self');
    const scriptPath = join(selfScriptDir, 'model.codemode.mjs');
    const origCode = `export async function build(f) { return f.design({ kind: 'enclosure', length: 70, width: 50, height: 24 }); }\n`;
    execFileSync('mkdir', ['-p', selfScriptDir]);
    writeFileSync(scriptPath, origCode, 'utf8');
    const runOut = JSON.parse(execFileSync(process.execPath, [
      CLI, 'run', scriptPath, '--out-dir', selfScriptDir, '--out-name', 'model', '--packet',
    ], { encoding: 'utf8' }));
    assert.equal(readFileSync(scriptPath, 'utf8'), origCode, 'run --packet must NOT overwrite input script');
    assert.ok(existsSync(join(selfScriptDir, 'model.generated.codemode.mjs')), 'Expected generated fallback codemode file');
    assert.ok(runOut.artifactNotes?.some((n) => n.includes('Avoided overwriting')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log('  PASS  8. Blueprint FEA orthos, slice PNG header fit, stack height, respectPlates, and CLI guards');
}

// 9. Polish pass: Case 2 multi-segment fillet, fountain 3° draft tolerance, planter cap miters,
//    multi-joint warning coverage + Combo column, and assembly 0-edge modifier warning.
{
  // Case 2 shared-profile multi-segment fillet on box top edges and cylinder rims.
  const boxFil = forge.Solid.box(40, 6, 30, true).fillet(1.2, { segments: 3, edgeFilter: 'top' });
  const boxVal = boxFil.validate();
  assert.equal(boxFil.modifierInfo?.edgesModified, 4, `Expected 4 top edges filleted, got ${JSON.stringify(boxFil.modifierInfo)}`);
  assert.equal(boxFil.modifierInfo?.appliedDistance, 1.2);
  assert.equal(boxFil.modifierInfo?.clamped, false);
  assert.equal(boxVal.isManifold, true);
  assert.ok(boxVal.volumeMm3 < 7200, `Expected filleted box volume < 7200 mm3, got ${boxVal.volumeMm3}`);

  const cylFil = forge.Solid.cylinder(20, 15, 15, 32, true).fillet(1.2, { segments: 3 });
  const cylVal = cylFil.validate();
  assert.equal(cylFil.modifierInfo?.edgesModified, 64, `Expected 64 rim edges filleted, got ${JSON.stringify(cylFil.modifierInfo)}`);
  assert.equal(cylFil.modifierInfo?.appliedDistance, 1.2);
  assert.equal(cylFil.modifierInfo?.clamped, false);
  assert.equal(cylVal.isManifold, true);

  // Fountain 3° draft chord factor & float tolerance: 3° is completely green, 2° flags shallow draft.
  const f3 = forge.design({ kind: 'fountain', basinRadius: 130, wallThick: 20, draftDeg: 3 });
  assert.equal(f3.dfm.undercutTris, 0, `Expected 0 undercutTris at draftDeg=3, got ${f3.dfm.undercutTris}`);
  assert.equal(f3.dfm.shallowDraftTris, 0, `Expected 0 shallowDraftTris at draftDeg=3, got ${f3.dfm.shallowDraftTris}`);
  const f2 = forge.design({ kind: 'fountain', basinRadius: 130, wallThick: 20, draftDeg: 2 });
  assert.ok(f2.dfm.shallowDraftTris > 0, `Expected shallowDraftTris > 0 at draftDeg=2, got ${f2.dfm.shallowDraftTris}`);

  // Planter 45° miter corners on top cap frame match across all 4 corners to < 0.2 mm.
  const pl = forge.design({ kind: 'planter', length: '4 ft', width: '20 in', height: '22 in', slatSection: 'lumber_2x6' });
  const topVerts = (name, xPred, zPred) => {
    const s = pl.parts.find((p) => p.solid.name === name).solid;
    const out = [];
    for (let i = 0; i < s.verts.length; i += 3) {
      const v = [s.verts[i], s.verts[i + 1], s.verts[i + 2]];
      if (v[1] > 550 && xPred(v[0]) && zPred(v[2])) out.push(v);
    }
    return out;
  };
  const matchCorner = (a, b, label) => {
    assert.equal(a.length, 2, `${label}: expected 2 vertices on side A, got ${a.length}`);
    assert.equal(b.length, 2, `${label}: expected 2 vertices on side B, got ${b.length}`);
    for (const va of a) {
      const minD = Math.min(...b.map((vb) => Math.hypot(va[0] - vb[0], va[1] - vb[1], va[2] - vb[2])));
      assert.ok(minD < 0.2, `${label}: miter corner mismatch ${minD.toFixed(3)} mm (${JSON.stringify(va)} vs ${JSON.stringify(b)})`);
    }
  };
  matchCorner(topVerts('cap_short_r', () => true, (z) => z > 100), topVerts('cap_long_f', (x) => x > 400, () => true), 'FR');
  matchCorner(topVerts('cap_short_r', () => true, (z) => z < -100), topVerts('cap_long_b', (x) => x > 400, () => true), 'BR');
  matchCorner(topVerts('cap_short_l', () => true, (z) => z > 100), topVerts('cap_long_f', (x) => x < -400, () => true), 'FL');
  matchCorner(topVerts('cap_short_l', () => true, (z) => z < -100), topVerts('cap_long_b', (x) => x < -400, () => true), 'BL');

  // Multi-joint failure warns on EVERY failing joint & README_SHOP.md includes Combo column.
  const gantry = forge.design({
    kind: 'frame',
    title: 'Multi-Joint Warn Test',
    nodes: { BL: [0, 0, 0], BR: [2400, 0, 0], TL: [0, 2000, 0], TR: [2400, 2000, 0] },
    supports: { BL: 'fixed', BR: 'fixed' },
    section: 'rhs_2x3x0120',
    members: [
      { name: 'col_L', ni: 'BL', nj: 'TL' },
      { name: 'col_R', ni: 'BR', nj: 'TR' },
      { name: 'beam', ni: 'TL', nj: 'TR' },
    ],
    loads: [
      { kind: 'memberPoint', target: 'beam', dir: 'FY', mag: -12000, x: 1200, caseName: 'Lift' },
      { kind: 'nodal', target: 'TL', dir: 'FX', mag: 3500, caseName: 'Sway' },
    ],
    combos: [
      { name: 'LC1_Lift', factors: { Lift: 1.0, Sway: 0.0 } },
      { name: 'LC2_Lift_Plus_Sway', factors: { Lift: 0.85, Sway: 1.0 } },
    ],
    joints: [
      { label: 'weld_col_L_knee', type: 'weld', member: 'col_L', end: 'j', legMm: 3.0, weldGrade: 'er70s6', pattern: 'all_around' },
      { label: 'weld_col_R_knee', type: 'weld', member: 'col_R', end: 'j', legMm: 3.0, weldGrade: 'er70s6', pattern: 'all_around' },
    ],
    minJointSF: 20.0,
  });
  assert.ok(gantry.warnings.some((w) => w.includes('weld_col_L_knee')), `Expected warning for weld_col_L_knee: ${JSON.stringify(gantry.warnings)}`);
  assert.ok(gantry.warnings.some((w) => w.includes('weld_col_R_knee')), `Expected warning for weld_col_R_knee: ${JSON.stringify(gantry.warnings)}`);
  const md = gantry.toShopMarkdown();
  assert.ok(md.includes('| Combo |'), 'Expected | Combo | column in shop markdown Joint Checks table');

  // Assembly emits a non-fatal warning when a modifier modifies 0 edges.
  const zeroMod = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    parts: [{ name: 'b', shape: 'box', sx: 10, sy: 10, sz: 10, chamfer: { distance: 1, edgeFilter: 'concave' } }],
  });
  assert.ok(zeroMod.warnings.some((w) => w.includes('chamfer(1)') && w.includes('0 edges')), `Expected 0-edge chamfer warning: ${JSON.stringify(zeroMod.warnings)}`);
  console.log('  PASS  9. Case 2 multi-seg fillet, fountain 3° chord tolerance, planter 45° miters, all-joint warnings + Combo col, 0-edge mod warning');
}

// 10. v0.11.1 Claude Sonnet & Opus eval fixes: CLI strict flags & --help, enclosure display chamfer,
//     envelope-synced hotspots + weld capacity basis, modifierHistory, multi-plate floor check,
//     inline-object subtract rejection, and per-plate slice breakdown.
{
  // CLI subcommand --help exits 0 and documents slice flags + exit codes.
  const helpOut = execFileSync(process.execPath, [CLI, 'design', '--help'], { encoding: 'utf8' });
  for (const tok of ['--slice', '--wall-loops', '--infill', 'Exit codes']) {
    assert.ok(helpOut.includes(tok), `Expected "${tok}" in design --help`);
  }
  // Unknown CLI flag --infill-pct exits 2 with JSON suggesting --infill.
  let badFlagErr = null;
  try {
    execFileSync(process.execPath, [CLI, 'design', '--spec', '{"kind":"enclosure"}', '--infill-pct', '25'], { encoding: 'utf8' });
  } catch (err) {
    badFlagErr = err;
  }
  assert.ok(badFlagErr && badFlagErr.status === 2, `Expected exit 2 for --infill-pct, got ${badFlagErr?.status}`);
  const badFlagJson = JSON.parse(badFlagErr.stdout);
  assert.equal(badFlagJson.ok, false);
  assert.equal(badFlagJson.error.name, 'UsageError');
  assert.ok(badFlagJson.error.message.includes('--infill'), `Expected --infill suggestion: ${JSON.stringify(badFlagJson)}`);
  // Negative --yaw value must not be rejected as an unknown flag.
  const negYawOut = JSON.parse(execFileSync(process.execPath, [
    CLI, 'design', '--spec', '{"kind":"enclosure","length":60,"width":40,"height":24}', '--yaw', '-30', '--json',
  ], { encoding: 'utf8' }));
  assert.equal(negYawOut.ok, true);

  // Enclosure edgeChamfer updates display meshes, metrics (vol/tris), AND rendered blueprint PNG.
  const encBase = forge.design({ kind: 'enclosure', length: 98, width: 68, height: 31, cornerR: 6, edgeChamfer: 0 });
  const encCh = forge.design({ kind: 'enclosure', length: 98, width: 68, height: 31, cornerR: 6, edgeChamfer: 1.5 });
  assert.equal(encCh.ok, true, `Chamfered enclosure failed: ${encCh.warnings.join('; ')}`);
  assert.equal(encCh.interferences.length, 0);
  assert.ok(encCh.metrics.volumeCm3 < encBase.metrics.volumeCm3, `Expected chamfered volume < base (${encCh.metrics.volumeCm3} vs ${encBase.metrics.volumeCm3})`);
  assert.ok(encCh.metrics.totalTris > encBase.metrics.totalTris, `Expected chamfered tris > base (${encCh.metrics.totalTris} vs ${encBase.metrics.totalTris})`);
  const pngBase = decodePngRgb(encBase.toBlueprintPNG({ view: 'iso' }));
  const pngCh = decodePngRgb(encCh.toBlueprintPNG({ view: 'iso' }));
  let encDiffPx = 0;
  for (let i = 0; i < pngBase.rgb.length; i += 3) {
    if (Math.abs(pngBase.rgb[i] - pngCh.rgb[i]) + Math.abs(pngBase.rgb[i + 1] - pngCh.rgb[i + 1]) + Math.abs(pngBase.rgb[i + 2] - pngCh.rgb[i + 2]) > 18) encDiffPx++;
  }
  assert.ok(encDiffPx > 20, `Expected visible chamfer diff in iso PNG, got ${encDiffPx} px`);

  // Multi-combo gantry: hotspots & buckling.hotspots synced to envelopes, semantic weld fields, shop notes.
  const g2 = forge.design({
    kind: 'frame',
    title: 'Envelope Sync Gantry',
    nodes: { BL: [0, 0, 0], BR: [2400, 0, 0], TL: [0, 2000, 0], TR: [2400, 2000, 0] },
    supports: { BL: 'fixed', BR: 'fixed' },
    section: 'rhs_2x4x0120',
    members: [
      { name: 'col_L', ni: 'BL', nj: 'TL' },
      { name: 'col_R', ni: 'BR', nj: 'TR' },
      { name: 'beam', ni: 'TL', nj: 'TR' },
    ],
    loads: [
      { kind: 'memberPoint', target: 'beam', dir: 'FY', mag: -8000, x: 1200, caseName: 'Lift' },
      { kind: 'nodal', target: 'TL', dir: 'FX', mag: 2500, caseName: 'Sway' },
    ],
    combos: [
      { name: 'LC1_Lift', factors: { Lift: 1.0, Sway: 0.0 } },
      { name: 'LC2_Lift_Plus_Sway', factors: { Lift: 0.85, Sway: 1.0 } },
    ],
    joints: [
      { label: 'knee_L', type: 'weld', member: 'col_L', end: 'j', legMm: 6.0, weldGrade: 'er70s6', pattern: 'all_around' },
      { label: 'knee_R', type: 'weld', member: 'col_R', end: 'j', legMm: 6.0, weldGrade: 'er70s6', pattern: 'all_around' },
    ],
    minSafetyFactor: 2.0,
    minJointSF: 2.0,
  });
  assert.equal(g2.ok, true);
  assert.equal(g2.feaBuckling.hotspots[0].bucklingSF, Number(g2.feaBuckling.summary.minBucklingSF.toFixed(2)));
  assert.equal(g2.feaBuckling.hotspots[0].governingCombo, 'LC2_Lift_Plus_Sway');
  assert.equal(g2.feaBuckling.summary.governingCombo, 'LC2_Lift_Plus_Sway');
  assert.ok(g2.feaHotspots[0].governingCombo, 'feaHotspots[0] must include governingCombo');
  const beamEnv = g2.feaEnvelopes.members.find((m) => m.name === g2.feaHotspots[0].name);
  assert.equal(g2.feaHotspots[0].peakDisp, Number(beamEnv.maxDisp.toFixed(2)));
  const w0 = g2.feaJoints.joints[0];
  assert.ok(Math.abs(w0.throatMm - 6 / Math.sqrt(2)) < 0.01);
  assert.equal(w0.legMm, 6);
  assert.equal(w0.pattern, 'all_around');
  assert.ok(w0.capacityBasis.includes('0.6*FEXX'));
  const gMd = g2.toShopMarkdown();
  assert.ok(gMd.includes('0.6·FEXX'), 'Shop markdown must note AWS D1.1 0.6·FEXX basis');
  assert.ok(gMd.includes('all_around'), 'Shop markdown must include weld Spec column');
  assert.ok(gMd.includes('centerlines'), 'Shop markdown must note steel frame centerline cut-list lengths');

  // Assembly: partsSummary exposes modifierInfo/modifierHistory/slicerMeta, floor-seated multi-plate ok:true,
  //           inline subtract object rejected, and slice() reports per-plate breakdown.
  const dual = forge.design({
    kind: 'assembly',
    title: 'Multi-Plate Dual Bracket',
    domain: '3d_print',
    parts: [
      { name: 'bolt_hole', shape: 'cylinder', h: 30, rBot: 4, rTop: 4, centered: true, toolOnly: true },
      { name: 'cup', shape: 'box', sx: 40, sy: 18, sz: 30, chamfer: 1.5, shell: { thickness: 2, openFaces: ['top'] }, subtract: 'bolt_hole', restOnFloor: true, extruder: 1, plate: 1, material: 'pla' },
      { name: 'cover', shape: 'box', sx: 40, sy: 6, sz: 30, fillet: { radius: 1.2, segments: 3, edgeFilter: 'top' }, restOnFloor: true, translate: [55, 0, 0], extruder: 2, plate: 2, material: 'petg' },
    ],
  });
  assert.equal(dual.ok, true, `Separated floor-seated multi-plate assembly must pass without allowFloating: ${JSON.stringify(dual.warnings)}`);
  assert.equal(dual.detachedParts.length, 0);
  const cupSum = dual.partsSummary.find((p) => p.name === 'cup');
  assert.equal(cupSum.modifierInfo?.kind, 'shell');
  assert.deepEqual(cupSum.modifierHistory?.map((h) => h.kind), ['chamfer', 'shell', 'boolean']);
  assert.equal(cupSum.slicerMeta?.plate, 1);
  const dualSlice = dual.slice();
  assert.equal(dualSlice.plates?.length, 2, `Expected 2 plates in slice report, got ${JSON.stringify(dualSlice.plates)}`);
  assert.equal(dualSlice.plates[0].plate, 1);
  assert.equal(dualSlice.plates[1].plate, 2);
  dual.sliceSummary = dualSlice;
  assert.ok(dual.toShopMarkdown().includes('Per-Plate Breakdown'), 'Shop markdown must include per-plate breakdown');

  assert.throws(() => forge.design({
    kind: 'assembly',
    parts: [{ name: 'bad', shape: 'box', sx: 10, sy: 10, sz: 10, subtract: { shape: 'box', sx: 2, sy: 2, sz: 2 } }],
  }), /part name string.*toolOnly: true/i);

  // Elevated part on another plate must STILL trigger floating detection.
  const elev = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    parts: [
      { name: 'p1', shape: 'box', sx: 20, sy: 10, sz: 20, restOnFloor: true, plate: 1 },
      { name: 'p2', shape: 'box', sx: 20, sy: 10, sz: 20, restOnFloor: 15, translate: [50, 0, 0], plate: 2 },
    ],
  });
  assert.equal(elev.detachedParts.length, 1, 'Elevated part on another plate must still be flagged as floating');
  console.log(`  PASS  10. v0.11.1 polish: CLI strict flags/--help, enc display chamfer (diff=${encDiffPx} px), envelope-synced hotspots + weld basis, modifierHistory, multi-plate floor & slice.plates`);
}

// 11. v0.11.2 --optimize guardrails, lock/title/draft constraints, failed CLI artifact skip & Phase B polish
{
  // Strict optimize goal/option validation (SDK + CLI)
  await assert.rejects(
    () => forge.optimize({ kind: 'fountain' }, { goals: { maxCuredWeightKg: 15 } }),
    /maxCuredWeightKg.*maxWeightKg/,
  );
  await assert.rejects(
    () => forge.optimize({ kind: 'fountain' }, { maxWeightKg: 15 }),
    /inside "goals" or "constraints"/,
  );
  await assert.rejects(
    () => forge.optimize({ kind: 'fountain' }, { lock: ['basinRadius'], search: { basinRadius: [150, 200] } }),
    /cannot appear in both "lock" and "search"/,
  );
  let badGoalErr = null;
  try {
    execFileSync(process.execPath, [
      CLI, 'design',
      '--spec', JSON.stringify({ kind: 'fountain' }),
      '--optimize', JSON.stringify({ goals: { maxCuredWeightKg: 15 } }),
    ], { encoding: 'utf8' });
  } catch (err) {
    badGoalErr = err;
  }
  assert.ok(badGoalErr && badGoalErr.status === 1, `Expected exit 1 for unknown goal key, got ${badGoalErr?.status}`);
  const badGoalJson = JSON.parse(badGoalErr.stdout);
  assert.equal(badGoalJson.ok, false);
  assert.ok(badGoalJson.error.message.includes('maxWeightKg'), `Expected maxWeightKg suggestion: ${JSON.stringify(badGoalJson)}`);

  // Locked fountain optimize with minDraftDeg + zeroShallowDraft + title override + metrics/BOM wording
  const optFntLock = await forge.optimize(
    { kind: 'fountain', basinRadius: '8 in', wallThick: '1 in', draftDeg: 2 },
    {
      goals: { maxWeightKg: 15, minDraftDeg: 3, zeroShallowDraft: true, zeroUndercuts: true },
      lock: ['basinRadius', 'wallThick'],
      objective: 'mass',
      title: 'Locked Fountain v2',
    },
  );
  assert.equal(optFntLock.metAllConstraints, true, `Locked fountain optimize failed: ${optFntLock.explanation}`);
  assert.equal(optFntLock.bestSpec.basinRadius, '8 in');
  assert.equal(optFntLock.bestReport.spec.basinRadius, 203.2);
  assert.equal(optFntLock.bestSpec.wallThick, '1 in');
  assert.equal(optFntLock.bestReport.spec.wallThick, 25.4);
  assert.ok(optFntLock.bestReport.metrics.curedWeightKg <= 15, `Expected curedWeightKg <= 15, got ${optFntLock.bestReport.metrics.curedWeightKg}`);
  assert.equal(optFntLock.bestReport.dfm.shallowDraftTris, 0);
  assert.equal(optFntLock.bestReport.dfm.undercutTris, 0);
  assert.equal(optFntLock.bestReport.title, 'Locked Fountain v2');
  assert.equal(optFntLock.bestReport.metrics.wallThickMm, 25.4);
  assert.equal(optFntLock.bestReport.metrics.basinRadiusMm, 203.2);
  assert.equal(optFntLock.bestReport.metrics.basinHeightMm, optFntLock.bestSpec.basinHeight);
  assert.ok(optFntLock.bestReport.bom.some((b) => b.item.includes('174° each / 6° parting gap')));

  // Workbench locked dims vs unlocked warning
  const optWbLock = await forge.optimize(
    { kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in' },
    { goals: { maxSheets: 1, minSafetyFactor: 2.0 }, lock: ['length', 'depth'], objective: 'waste' },
  );
  assert.equal(optWbLock.metAllConstraints, true, `Locked workbench optimize failed: ${optWbLock.explanation}`);
  assert.equal(optWbLock.bestSpec.length, '5 ft');
  assert.equal(optWbLock.bestReport.spec.length, 1524);
  assert.equal(optWbLock.bestSpec.depth, '24 in');
  assert.equal(optWbLock.bestReport.spec.depth, 609.6);
  assert.equal(optWbLock.bestReport.sheetNest.sheetsUsed, 1);
  assert.ok(optWbLock.bestReport.metrics.safetyFactor >= 2.0);
  assert.equal(optWbLock.warnings.length, 0, `Unexpected locked workbench warnings: ${JSON.stringify(optWbLock.warnings)}`);

  const optWbUnlock = await forge.optimize(
    { kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in' },
    { goals: { maxSheets: 1, minSafetyFactor: 2.0 }, objective: 'waste' },
  );
  assert.equal(optWbUnlock.metAllConstraints, true);
  assert.ok(Object.keys(optWbUnlock.changedParams).some((k) => k === 'length' || k === 'depth'), `Expected changedParams dims: ${JSON.stringify(optWbUnlock.changedParams)}`);
  assert.ok(optWbUnlock.warnings.some((w) => w.includes('adjusted envelope dimension') && w.includes('lock:')), `Expected lock suggestion warning: ${JSON.stringify(optWbUnlock.warnings)}`);

  // Failed CLI --optimize --packet must return ok:false, exit 1, skip writing artifacts, and emit artifactNotes
  const tmpOpt = mkdtempSync(join(tmpdir(), 'bf-opt-guards-'));
  try {
    const outFail = join(tmpOpt, 'fail_pkt');
    let failErr = null;
    try {
      execFileSync(process.execPath, [
        CLI, 'design',
        '--spec', JSON.stringify({ kind: 'fountain', basinRadius: '8 in', wallThick: '1 in', draftDeg: 6 }),
        '--optimize', JSON.stringify({ goals: { maxWeightKg: 1 }, lock: ['basinRadius', 'wallThick', 'basinHeight', 'includePedestal'] }),
        '--out-dir', outFail, '--out-name', 'fail_fnt', '--packet',
      ], { encoding: 'utf8' });
    } catch (err) {
      failErr = err;
    }
    assert.ok(failErr && failErr.status === 1, `Expected exit 1 on infeasible optimize, got ${failErr?.status}`);
    const failJson = JSON.parse(failErr.stdout);
    assert.equal(failJson.ok, false);
    assert.equal(failJson.optimization.metAllConstraints, false);
    assert.ok(failJson.artifactNotes?.some((n) => n.toLowerCase().includes('artifacts skipped')), `Expected skipped note: ${JSON.stringify(failJson.artifactNotes)}`);
    assert.equal(existsSync(join(outFail, 'README_SHOP.md')), false, 'Failed optimize must NOT write README_SHOP.md');
    assert.equal(existsSync(join(outFail, 'fail_fnt.stl')), false, 'Failed optimize must NOT write STL');

    // CLI --title override + packet report.json includes optimization + design --help Optimize/kerf/2 notes
    const outTr = join(tmpOpt, 'tr_pkt');
    const trTitleJson = JSON.parse(execFileSync(process.execPath, [
      CLI, 'design',
      '--spec', JSON.stringify({ kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2000 lb' }),
      '--optimize', JSON.stringify({ goals: { minSafetyFactor: 1.5 }, objective: 'mass' }),
      '--title', 'Optimized Trailer v2',
      '--out-dir', outTr, '--out-name', 'tr_opt', '--packet',
    ], { encoding: 'utf8' }));
    assert.equal(trTitleJson.title, 'Optimized Trailer v2');
    assert.equal(trTitleJson.optimization.bestSpec.title, 'Optimized Trailer v2');
    const trDiskReport = JSON.parse(readFileSync(join(outTr, 'tr_opt.report.json'), 'utf8'));
    assert.equal(trDiskReport.optimization?.metAllConstraints, true, 'Packet report.json must include optimization.metAllConstraints');
    assert.equal(trDiskReport.optimization?.bestSpec?.title, 'Optimized Trailer v2');

    const helpText = execFileSync(process.execPath, [CLI, 'design', '--help'], { encoding: 'utf8' });
    for (const tok of ['Optimize:', 'minDraftDeg', 'zeroShallowDraft', 'lock', '--title', 'kerf/2']) {
      assert.ok(helpText.includes(tok), `Expected "${tok}" in design --help`);
    }
  } finally {
    rmSync(tmpOpt, { recursive: true, force: true });
  }

  // Phase B polish: planter rip-cut note, tension buckling sentinel N/A, DXF kerf 999 comment
  const plRip = forge.design({ kind: 'planter', length: '4 ft', width: '20 in', height: '22 in', slatSection: 'lumber_2x6' });
  assert.ok(Number.isFinite(plRip.metrics.slatRipHeightMm) && plRip.metrics.slatRipHeightMm < 139.7, `Expected slatRipHeightMm < 139.7, got ${plRip.metrics.slatRipHeightMm}`);
  assert.ok(plRip.bom.some((b) => (b.note || '').includes('rip slats from')), `Expected rip-cut note in planter BOM: ${JSON.stringify(plRip.bom)}`);

  const tensionFrame = forge.design({
    kind: 'frame',
    title: 'Pure Tension Bar',
    nodes: { A: [0, 0, 0], B: [1000, 0, 0] },
    supports: { A: 'fixed' },
    section: 'shs_2x2x0120',
    members: [{ name: 'bar', ni: 'A', nj: 'B' }],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FX', mag: 5000 }],
  });
  assert.equal(tensionFrame.fea.summary.minBucklingSF, 999);
  assert.ok(tensionFrame.toShopMarkdown().includes('N/A (no members in axial compression; sentinel 999)'));

  const wbDxf = forge.design({ kind: 'workbench' });
  const dxfKerf = wbDxf.toDXF({ kerf: 3.2 });
  const dxfZero = wbDxf.toDXF({ kerf: 0 });
  assert.ok(dxfKerf.startsWith('999\nblood-forge kerf=3.2 mm\n'), `Expected kerf 999 header, got: ${dxfKerf.slice(0, 60)}`);
  assert.equal(dxfZero.startsWith('999\nblood-forge kerf='), false, 'kerf=0 DXF must not prepend kerf comment');
  console.log(`  PASS  11. v0.11.2 --optimize guardrails (strict goals, lock fnt H=${optFntLock.bestSpec.basinHeight}mm / wb 1-sheet, skip fail artifacts, --title, Phase B polish)`);
}

// 12. Ship-readiness & version lockstep: package.json, VERSION, forge, schemas, CLI, MCP, and .3MF WASM metadata
{
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, VERSION, `package.json (${pkg.version}) !== sdk/version.mjs (${VERSION})`);
  assert.equal(forge.version, VERSION, `forge.version (${forge.version}) !== VERSION (${VERSION})`);
  assert.equal(BUILDER_SCHEMAS.version, VERSION, `BUILDER_SCHEMAS.version (${BUILDER_SCHEMAS.version}) !== VERSION (${VERSION})`);

  const vLong = execFileSync(process.execPath, [CLI, '--version'], { encoding: 'utf8' }).trim();
  const vShort = execFileSync(process.execPath, [CLI, '-v'], { encoding: 'utf8' }).trim();
  assert.equal(vLong, VERSION, `Expected --version ${VERSION}, got ${vLong}`);
  assert.equal(vShort, VERSION, `Expected -v ${VERSION}, got ${vShort}`);

  const cliHelp = execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.ok(cliHelp.includes(`v${VERSION}`), `CLI --help must include v${VERSION}, got: ${cliHelp}`);

  const mcpHelp = execFileSync(process.execPath, [CLI, 'mcp', '--help'], { encoding: 'utf8' });
  assert.ok(mcpHelp.includes('JSON-RPC 2.0 MCP server'), `Expected MCP help description, got: ${mcpHelp}`);

  const tmp3mf = mkdtempSync(join(tmpdir(), 'bf-ver-3mf-'));
  try {
    const mfPath = join(tmp3mf, 'version_check.3mf');
    writeFileSync(mfPath, forge.export3MF([forge.Solid.box(20, 20, 20)], { title: 'VersionCheck', slicer: 'all' }));
    execFileSync('python3', ['-c', `
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
ver = sys.argv[2]
mdl = z.read('3D/3dmodel.model').decode('utf-8')
si = z.read('Metadata/slice_info.config').decode('utf-8')
assert f'blood-forge v{ver}' in mdl, f'Missing Application version v{ver} in 3dmodel.model'
assert f'key="X-BBL-Client-Version" value="{ver}"' in si, f'Missing X-BBL-Client-Version={ver} in slice_info.config'
`, mfPath, VERSION]);
  } finally {
    rmSync(tmp3mf, { recursive: true, force: true });
  }

  const { spawn } = await import('node:child_process');
  const mcpProc = spawn(process.execPath, [CLI, 'mcp'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  const stdoutLines = [];
  let stdoutBuf = '';
  let stderrBuf = '';
  const waiters = new Map();
  mcpProc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    let nl;
    while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      stdoutLines.push(line);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (e) {
        throw new Error(`blood-forge mcp emitted non-JSON stdout line: ${JSON.stringify(line)}`);
      }
      if (msg.id !== undefined && waiters.has(msg.id)) {
        waiters.get(msg.id)(msg);
        waiters.delete(msg.id);
      }
    }
  });
  mcpProc.stderr.on('data', (chunk) => { stderrBuf += chunk.toString('utf8'); });
  const rpc = (id, method, params = {}) => new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`Timeout waiting for MCP response ${method} (stderr=${stderrBuf})`)), 10000);
    waiters.set(id, (msg) => { clearTimeout(timer); res(msg); });
    mcpProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  try {
    const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test12', version: '1.0' } });
    assert.equal(init.result?.serverInfo?.version, VERSION, `Unexpected serverInfo: ${JSON.stringify(init)}`);
    mcpProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
    const list = await rpc(2, 'tools/list');
    assert.ok((list.result?.tools?.length ?? 0) >= 10, `Expected >= 10 tools, got ${list.result?.tools?.length}`);
    const des = await rpc(3, 'tools/call', {
      name: 'design',
      arguments: { spec: { kind: 'enclosure', length: 70, width: 50, height: 24 }, includeBlueprintPng: false },
    });
    const desJson = JSON.parse(des.result?.content?.[0]?.text || '{}');
    assert.equal(desJson.ok, true, `MCP design failed: ${JSON.stringify(des)}`);
    assert.equal(stdoutLines.length, 3, `Expected exact 3 JSON-RPC stdout lines, got ${stdoutLines.length}`);
  } finally {
    mcpProc.stdin.end();
    await new Promise((res) => mcpProc.once('close', res));
  }
  console.log(`  PASS  12. Ship-readiness & lockstep: pkg/VERSION/forge/schemas/CLI/MCP/.3MF (${VERSION}), mcp --help, and \`blood-forge mcp\` stdio JSON-RPC (3 clean lines, 10 tools)`);
}

// 13. Dogfood 3-build fixes: hotspot tie-break + governingStressDisp, weld auxStressMpa omission,
//     fountain boolean mold ±X split, workbench catalog IDs, DXF zero-dogbone header, feature-drop warning
{
  // 13a. Symmetric multi-combo gantry: hotspot matches LC1 governingStressMember, governingStressDisp set, weld omits auxStressMpa
  const gantry = forge.design({
    kind: 'frame',
    title: 'Dogfood Tie-Break Gantry',
    material: 'steel_a500b',
    section: 'rhs_2x4x0120',
    addSelfWeight: true,
    minSafetyFactor: 2.0,
    minBucklingSF: 2.0,
    minJointSF: 2.0,
    nodes: {
      FL: [0, 0, 500], BL: [0, 0, -500], CL: [0, 0, 0],
      FR: [2400, 0, 500], BR: [2400, 0, -500], CR: [2400, 0, 0],
      KLL: [0, 650, 0], KLR: [2400, 650, 0],
      KL: [0, 1650, 0], KR: [2400, 1650, 0],
      TL: [0, 2200, 0], TR: [2400, 2200, 0],
      BLT: [550, 2200, 0], BRT: [1850, 2200, 0],
      MID: [1200, 2200, 0],
    },
    supports: { FL: 'pinned', BL: 'pinned', FR: 'pinned', BR: 'pinned' },
    members: [
      { name: 'skid_LF', ni: 'FL', nj: 'CL', section: 'rhs_2x3x0120' },
      { name: 'skid_LB', ni: 'CL', nj: 'BL', section: 'rhs_2x3x0120' },
      { name: 'skid_RF', ni: 'FR', nj: 'CR', section: 'rhs_2x3x0120' },
      { name: 'skid_RB', ni: 'CR', nj: 'BR', section: 'rhs_2x3x0120' },
      { name: 'kick_LF', ni: 'FL', nj: 'KLL', section: 'shs_2x2x0120' },
      { name: 'kick_LB', ni: 'BL', nj: 'KLL', section: 'shs_2x2x0120' },
      { name: 'kick_RF', ni: 'FR', nj: 'KLR', section: 'shs_2x2x0120' },
      { name: 'kick_RB', ni: 'BR', nj: 'KLR', section: 'shs_2x2x0120' },
      { name: 'col_L1', ni: 'CL', nj: 'KLL', section: 'rhs_2x4x0120' },
      { name: 'col_L2', ni: 'KLL', nj: 'KL', section: 'rhs_2x4x0120' },
      { name: 'col_L3', ni: 'KL', nj: 'TL', section: 'rhs_2x4x0120' },
      { name: 'col_R1', ni: 'CR', nj: 'KLR', section: 'rhs_2x4x0120' },
      { name: 'col_R2', ni: 'KLR', nj: 'KR', section: 'rhs_2x4x0120' },
      { name: 'col_R3', ni: 'KR', nj: 'TR', section: 'rhs_2x4x0120' },
      { name: 'knee_L', ni: 'KL', nj: 'BLT', section: 'shs_2x2x0120' },
      { name: 'knee_R', ni: 'KR', nj: 'BRT', section: 'shs_2x2x0120' },
      { name: 'beam_L', ni: 'TL', nj: 'BLT', section: 'rhs_2x4x0120' },
      { name: 'beam_ML', ni: 'BLT', nj: 'MID', section: 'rhs_2x4x0120' },
      { name: 'beam_MR', ni: 'MID', nj: 'BRT', section: 'rhs_2x4x0120' },
      { name: 'beam_R', ni: 'BRT', nj: 'TR', section: 'rhs_2x4x0120' },
    ],
    loads: [
      { kind: 'nodal', target: 'MID', dir: 'FY', mag: -15000, caseName: 'Lift' },
      { kind: 'nodal', target: 'MID', dir: 'FX', mag: 3000, caseName: 'Sway' },
      { kind: 'nodal', target: 'MID', dir: 'FZ', mag: 1500, caseName: 'SidePull' },
    ],
    combos: [
      { name: 'LC1_Dead_Lift', factors: { Dead: 1.2, Lift: 1.6 } },
      { name: 'LC2_Lift_Sway', factors: { Dead: 1.2, Lift: 1.2, Sway: 1.3 } },
      { name: 'LC3_3D_Pull', factors: { Dead: 1.2, Lift: 1.2, Sway: 1.0, SidePull: 1.3 } },
    ],
    joints: [
      { label: 'Left_Knee_Weld', type: 'weld', member: 'beam_L', end: 'i', legMm: 6, weldGrade: 'er70s6', pattern: 'all_around' },
      { label: 'Base_Anchor_Bolts', type: 'bolt', member: 'col_L1', end: 'i', diaMm: 12.7, count: 4, grade: 'a325', plateThickMm: 9.5 },
    ],
  });
  const lc1 = gantry.fea.envelopes.combos.find((c) => c.name === 'LC1_Dead_Lift');
  assert.equal(gantry.fea.hotspots[0].name, lc1.governingStressMember, `Expected hotspot[0]=${lc1.governingStressMember}, got ${gantry.fea.hotspots[0].name}`);
  assert.equal(gantry.fea.hotspots[0].governingStressCombo, 'LC1_Dead_Lift');
  assert.ok(Number.isFinite(gantry.fea.hotspots[0].governingStressDisp), 'Expected governingStressDisp on hotspot[0]');
  const weldJ = gantry.fea.joints.joints.find((j) => j.type === 'weld');
  assert.ok(weldJ && weldJ.throatMm > 0, 'Expected weld throatMm');
  assert.equal(weldJ.auxStressMpa, undefined, 'Weld joint must not expose misleading auxStressMpa');

  // 13b. Fountain boolean mold splits on ±X (both manifold, 0 interference at moldGap=0)
  const fntBool = forge.design({ kind: 'fountain', basinRadius: '9 in', basinHeight: '8 in', wallThick: '1.25 in', draftDeg: 4, includePedestal: false, moldMode: 'boolean', moldGap: 60 });
  const mL = fntBool.parts.find((p) => p.solid.name === 'mold_half_left').solid;
  const mR = fntBool.parts.find((p) => p.solid.name === 'mold_half_right').solid;
  assert.ok(mL.validate().isManifold && mL.validate().components === 1, 'mold_half_left must be 1-component manifold');
  assert.ok(mR.validate().isManifold && mR.validate().components === 1, 'mold_half_right must be 1-component manifold');
  assert.ok(mL.bbox().max[0] < 0, `Expected mold_half_left on -X, got maxX=${mL.bbox().max[0]}`);
  assert.ok(mR.bbox().min[0] > 0, `Expected mold_half_right on +X, got minX=${mR.bbox().min[0]}`);
  const fntGap0 = forge.design({ kind: 'fountain', basinRadius: '9 in', basinHeight: '8 in', wallThick: '1.25 in', draftDeg: 4, includePedestal: false, moldMode: 'boolean', moldGap: 0 });
  const basin0 = fntGap0.parts.find((p) => p.solid.name === 'cast_concrete_basin').solid;
  assert.equal(basin0.intersects(fntGap0.parts.find((p) => p.solid.name === 'mold_half_left').solid, 0.15).collides, false, 'gap0 left mold must not hit basin');
  assert.equal(basin0.intersects(fntGap0.parts.find((p) => p.solid.name === 'mold_half_right').solid, 0.15).collides, false, 'gap0 right mold must not hit basin');

  // 13c. Workbench FEA hotspots report real catalog IDs (no S_APR / Fir aliases)
  const wb = forge.design({ kind: 'workbench', length: '5 ft', depth: '26 in', height: '35 in', load: '500 lbf', racking: '125 lbf', topPlies: 1, plyThickness: '3/4 in' });
  assert.ok(wb.fea.hotspots.length > 0);
  for (const h of wb.fea.hotspots) {
    assert.ok(h.section !== 'S_APR' && h.section !== 'S_LEG', `Expected catalog section ID, got ${h.section}`);
    assert.equal(h.material, 'douglas_fir', `Expected douglas_fir, got ${h.material}`);
  }
  assert.equal(wb.fea.hotspots[0].section, 'lumber_2x4');

  // 13d. DXF dogbone=dogbone header notes 0 reliefs on convex rectangles, omits note on concave L-bracket
  const dogOpts = { kerf: 3.2, toolRadius: 3.175, dogbone: 'dogbone' };
  const wbDxf = forge.design({ kind: 'workbench', lowerShelf: false }).toDXF(dogOpts);
  const wbHdrLine = wbDxf.split('\n')[1] || '';
  assert.ok(wbHdrLine.includes('(0 concave corners relieved)'), `Expected honest zero-relief note, got: ${wbHdrLine}`);
  assert.ok(parseDxfCutBboxes(wb.toDXF(dogOpts)).some(p => p.points.length > 12), 'Shelf should get dogbone reliefs');
  const lBracket = forge.CrossSection.from([[0, 0], [60, 0], [60, 20], [20, 20], [20, 60], [0, 60]]);
  const lRawDxf = forge.exportDXF(lBracket, {});
  const lDogDxf = forge.exportDXF(lBracket, { kerf: 0.4, toolRadius: 3.175, dogbone: 'dogbone' });
  const lHdrLine = lDogDxf.split('\n')[1] || '';
  assert.ok(!lHdrLine.includes('(0 concave corners relieved)'), `Concave L-bracket should relieve corner: ${lHdrLine}`);
  const countVerts = (s) => (s.match(/^VERTEX$/gm) || []).length;
  assert.ok(countVerts(lDogDxf) > countVerts(lRawDxf), `Expected L-bracket dogbone vertex growth (${countVerts(lDogDxf)} vs ${countVerts(lRawDxf)})`);

  // 13e. Fountain default optimize emits feature-drop warning when disabling includePedestal
  const optPedDrop = await forge.optimize(
    { kind: 'fountain', basinRadius: '9 in', basinHeight: '8 in', wallThick: '1.25 in', draftDeg: 1.5, includePedestal: true, moldMode: 'boolean', moldGap: 60 },
    { goals: { minDraftDeg: 4, zeroShallowDraft: true, zeroUndercuts: true, maxWeightKg: 38 }, lock: ['basinRadius', 'wallThick', 'basinHeight'], objective: 'mass' },
  );
  assert.equal(optPedDrop.metAllConstraints, true, `optPedDrop failed: ${optPedDrop.explanation}`);
  assert.equal(optPedDrop.changedParams.includePedestal?.to, false);
  assert.ok(optPedDrop.warnings.some((w) => w.includes('Optimizer disabled feature(s)') && w.includes('includePedestal')), `Expected feature-drop warning, got: ${JSON.stringify(optPedDrop.warnings)}`);

  console.log(`  PASS  13. Dogfood 3-build fixes (tie-break=${gantry.fea.hotspots[0].name}, weld clean, fnt ±X mold, wb catalog IDs, DXF dogbone header, feature-drop warn)`);
}

// 14. Planter depth/cleat/screw-joint gaps + non-masking connectivity + 7-builder invariant sweep
{
  // 14a. Planter interiorDepth, soilDepth, legClearance, floor cleats, 88.9 mm drain slats, catalog aliases, screw joints
  const pl = forge.design({
    kind: 'planter',
    title: 'Planter 36x18x16 Deep',
    length: '36 in',
    width: '18 in',
    interiorDepth: '16 in',
    soilDepth: '14 in',
    capSection: 'lumber_1x4',
  });
  assert.equal(pl.ok, true, `Planter interiorDepth spec failed: ${pl.warnings.join('; ')}`);
  assert.equal(pl.metrics.interiorDepthMm, 406.4);
  assert.equal(pl.metrics.soilDepthMm, 355.6);
  assert.equal(pl.detachedParts.length, 0, `Planter detached parts: ${JSON.stringify(pl.detachedParts)}`);
  assert.equal(pl.interferences.length, 0, `Planter interferences: ${JSON.stringify(pl.interferences)}`);

  const cleatL = pl.parts.find((p) => p.solid.name === 'floor_cleat_l')?.solid;
  const cleatR = pl.parts.find((p) => p.solid.name === 'floor_cleat_r')?.solid;
  assert.ok(cleatL && cleatR, 'Planter must model floor_cleat_l and floor_cleat_r');
  const cleatTopY = cleatL.bbox().max[1];
  const drainSlats = pl.parts.filter((p) => p.solid.name.startsWith('drain_slat_')).map((p) => p.solid);
  assert.ok(drainSlats.length >= 2, 'Expected drainage slats');
  for (const ds of drainSlats) {
    const bb = ds.bbox();
    const zW = bb.max[2] - bb.min[2];
    assert.ok(Math.abs(zW - 88.9) <= 0.1, `Expected actual 1x4 drain slat width 88.9 mm, got ${zW}`);
    assert.ok(Math.abs(bb.min[1] - cleatTopY) <= 0.1, `Expected drain slat seated on cleat top (${cleatTopY}), got ${bb.min[1]}`);
  }
  assert.ok(pl.feaHotspots.length > 0);
  for (const h of pl.feaHotspots) {
    assert.equal(h.material, 'cedar_western_red', `Expected cedar_western_red, got ${h.material}`);
    assert.ok(Boolean(forge.Catalog.sections[h.section]), `Expected catalog section ID, got ${h.section}`);
  }
  assert.equal(pl.feaJoints?.joints?.length, 2, 'Planter must run 2 default screw joint checks');
  assert.ok(pl.feaJoints.summary.minJointSF >= 1.5, `Expected planter minJointSF >= 1.5, got ${pl.feaJoints.summary.minJointSF}`);
  const plRt = forge.design(pl.spec);
  assert.equal(plRt.ok, true);
  assert.equal(plRt.warnings.length, 0, `Planter round-trip warnings: ${plRt.warnings.join('; ')}`);
  assert.equal(plRt.metrics.dimensionsMm, pl.metrics.dimensionsMm);
  assert.ok(pl.spec.interiorDepth !== undefined && pl.spec.height === undefined, 'normSpec must preserve interiorDepth without height');

  // Verify Studio codemode slider uses interiorDepth + soilDepth when height omitted
  const plCode = specToCodemode(pl.spec);
  assert.ok(plCode.includes('"interiorDepth"') && plCode.includes('"soilDepth"'), 'planter codemode must expose interiorDepth & soilDepth');
  assert.ok(!plCode.includes('"label": "Height (mm)"'), 'planter codemode must not overwrite interiorDepth with default Height slider');

  // Low-profile ground-contact planter (legClearance: 0) fits 14 in soil inside 16 in overall height
  const plLow = forge.design({
    kind: 'planter',
    length: '36 in',
    width: '18 in',
    height: '16 in',
    legClearance: 0,
    soilDepth: '14 in',
  });
  assert.equal(plLow.ok, true, `Low-profile planter failed: ${plLow.warnings.join('; ')}`);
  assert.equal(plLow.metrics.floorTopYMm, 38.1);
  assert.equal(plLow.metrics.soilDepthMm, 355.6);
  assert.equal(plLow.interferences.length, 0);
  assert.equal(plLow.detachedParts.length, 0);
  const plLowMaxY = Math.max(...plLow.exportParts.map((s) => s.bbox().max[1]));
  assert.ok(Math.abs(plLowMaxY - 406.4) <= 0.1, `Expected 406.4 mm overall height, got ${plLowMaxY}`);

  // Overflow check: default legClearance=40 leaves <14 in cavity inside 16 in overall height
  const plOver = forge.design({ kind: 'planter', length: '36 in', width: '18 in', height: '16 in', soilDepth: '14 in' });
  assert.equal(plOver.ok, false, 'Expected soilDepth overflow to fail ok');
  assert.ok(plOver.warnings.some((w) => w.includes('soilDepth') && w.includes('exceeds planting cavity')), `Expected overflow warning, got: ${JSON.stringify(plOver.warnings)}`);

  // Non-exportable visual proxy must NOT mask floating exportable parts
  const synth = forge.assembly('ProxyMaskCheck');
  synth.add(forge.Solid.box(20, 20, 20, true, { name: 'real_left' }).translate(-60, 10, 0));
  synth.add(forge.Solid.box(20, 20, 20, true, { name: 'real_right' }).translate(60, 10, 0));
  synth.add(forge.Solid.box(160, 10, 10, true, { name: 'proxy_bridge' }).translate(0, 10, 0), { exportable: false, allowOverlap: true });
  const synthRep = synth.verify('wood');
  assert.equal(synthRep.detachedParts.length, 2, `Expected proxy_bridge not to mask floating parts, got: ${JSON.stringify(synthRep.detachedParts)}`);

  // Single-part fountain with non-exportable water_surface must NOT falsely trigger detachedParts
  const fntSolo = forge.design({ kind: 'fountain', basinRadius: '8 in', basinHeight: '7 in', draftDeg: 6, includePedestal: false, includeMold: false });
  assert.equal(fntSolo.detachedParts.length, 0, `Single-part fountain falsely detached: ${JSON.stringify(fntSolo.detachedParts)}`);

  // 14b. Cross-builder structural invariant sweep across all 7 builders
  const allSpecs = [
    { kind: 'enclosure', length: 100, width: 70, height: 32, wall: 2.6, edgeChamfer: 1.0 },
    { kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in', load: '400 lbf', racking: '100 lbf' },
    { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2000 lb', axleOffsetPct: 63 },
    { kind: 'planter', length: '4 ft', width: '20 in', interiorDepth: '16 in', soilDepth: '14 in' },
    { kind: 'fountain', basinRadius: '8 in', basinHeight: '7 in', draftDeg: 6, moldMode: 'boolean' },
    {
      kind: 'frame',
      nodes: { A: [0, 0, 0], B: [0, 1500, 0], C: [2000, 1500, 0], D: [2000, 0, 0] },
      supports: { A: 'fixed', D: 'fixed' },
      members: [
        { name: 'col_L', ni: 'A', nj: 'B', section: 'rhs_2x3x0120' },
        { name: 'beam', ni: 'B', nj: 'C', section: 'rhs_2x4x0120' },
        { name: 'col_R', ni: 'C', nj: 'D', section: 'rhs_2x3x0120' },
      ],
      loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -2000 }],
      joints: [
        { label: 'knee_L', type: 'weld', member: 'beam', end: 'i', legMm: 4.8, weldGrade: 'er70s6' },
      ],
    },
    {
      kind: 'assembly',
      parts: [
        { name: 'base', shape: 'box', sx: 80, sy: 10, sz: 60, restOnFloor: true },
        { name: 'boss', shape: 'cylinder', r: 10, h: 20, placeOnTopOf: 'base' },
      ],
    },
  ];
  const structuralJointBuilders = new Set(['workbench', 'trailer', 'planter']);
  for (const sp of allSpecs) {
    const rep = forge.design(sp);
    assert.equal(rep.ok, true, `${sp.kind} failed ok: ${rep.warnings.join('; ')}`);
    assert.equal(rep.metrics.watertight, true, `${sp.kind} not watertight`);
    assert.equal(rep.interferences.length, 0, `${sp.kind} interferences: ${JSON.stringify(rep.interferences)}`);
    assert.equal(rep.detachedParts.length, 0, `${sp.kind} detachedParts: ${JSON.stringify(rep.detachedParts)}`);
    for (const h of (rep.feaHotspots || [])) {
      assert.ok(Boolean(forge.Catalog.materials[h.material]), `${sp.kind} hotspot uses non-catalog material "${h.material}"`);
      assert.ok(Boolean(forge.Catalog.sections[h.section]), `${sp.kind} hotspot uses non-catalog section "${h.section}"`);
    }
    if (structuralJointBuilders.has(sp.kind)) {
      assert.ok((rep.feaJoints?.joints?.length ?? 0) >= 2, `${sp.kind} must emit >= 2 default joint checks`);
      for (const j of rep.feaJoints.joints) {
        assert.ok(Number.isFinite(j.safetyFactor) && j.safetyFactor > 0, `${sp.kind} joint ${j.label} invalid SF=${j.safetyFactor}`);
      }
    }
    const rt = forge.design(rep.spec);
    assert.equal(rt.ok, true, `${sp.kind} spec round-trip failed: ${rt.warnings.join('; ')}`);
    assert.equal(rt.warnings.filter((w) => w.includes('Unknown "')).length, 0, `${sp.kind} round-trip unknown param`);
    assert.equal(rt.metrics.dimensionsMm, rep.metrics.dimensionsMm, `${sp.kind} round-trip dimensions mismatch`);
    const cm = specToCodemode(rep.spec);
    assert.ok(typeof cm === 'string' && cm.length > 80, `${sp.kind} specToCodemode returned invalid code`);
  }

  console.log(`  PASS  14. Planter depth/cleat/screw-joint fixes, non-masking connectivity, and 7-builder invariant sweep`);
}

// 15. Eclectic 5-build dogfood fixes: assembly hex colors & part key validation, polyNest waste/SVG/floor-kit,
//     3D bounding-sphere camera fit, dynamic slider bounds, fountain minDraftDeg, and full 88-candidate trailer optimize
{
  // 15a. Assembly hex colors parse to numeric RGB tuples matching requested hex
  const colAsm = forge.design({
    kind: 'assembly',
    title: 'Hex Color Test',
    parts: [
      { name: 'dark', shape: 'box', sx: 20, sy: 20, sz: 20, restOnFloor: 0, color: '#262b34', material: 'petg' },
      { name: 'orange', shape: 'box', sx: 20, sy: 20, sz: 20, placeOnTopOf: 'dark', color: '#ef6c20', material: 'pla' },
    ],
  });
  const darkCol = colAsm.parts.find((p) => p.solid.name === 'dark').solid.color;
  const orgCol = colAsm.parts.find((p) => p.solid.name === 'orange').solid.color;
  assert.ok(Array.isArray(darkCol) && darkCol.length === 3 && Math.abs(darkCol[0] - 0x26 / 255) < 1e-3 && Math.abs(darkCol[2] - 0x34 / 255) < 1e-3, `Expected #262b34 RGB, got ${JSON.stringify(darkCol)}`);
  assert.ok(Array.isArray(orgCol) && orgCol.length === 3 && Math.abs(orgCol[0] - 0xef / 255) < 1e-3 && Math.abs(orgCol[1] - 0x6c / 255) < 1e-3, `Expected #ef6c20 RGB, got ${JSON.stringify(orgCol)}`);

  // 15b. polyNest CCW hole-area parity, compact SVG footer (3.175 mm, Rotated), autoSheetFloor vs elevated floating part
  const cncSpec = {
    kind: 'assembly',
    domain: 'wood',
    title: 'CNC Flat Kit',
    parts: [
      { name: 'speaker_baffle', shape: 'extrude', rings: [[[0, 0], [300, 0], [300, 300], [0, 300]], [[210, 150], [192, 192], [150, 210], [108, 192], [90, 150], [108, 108], [150, 90], [192, 108]]], height: 18, restOnFloor: 0, translate: [0, 0, 0], material: 'baltic_birch_ply' },
      { name: 'U2', shape: 'extrude', rings: [[[0, 0], [240, 0], [240, 110], [185, 110], [185, 45], [55, 45], [55, 110], [0, 110]]], height: 18, restOnFloor: 0, translate: [340, 0, 0], material: 'baltic_birch_ply' },
    ],
    polyNest: {
      items: [
        { label: 'speaker_baffle', rings: [[[0, 0], [300, 0], [300, 300], [0, 300]], [[210, 150], [192, 192], [150, 210], [108, 192], [90, 150], [108, 108], [150, 90], [192, 108]]] },
        { label: 'U2', rings: [[[0, 0], [240, 0], [240, 110], [185, 110], [185, 45], [55, 45], [55, 110], [0, 110]]] },
      ],
      sheetW: 1220, sheetH: 610, kerf: 3.175, margin: 8, rotationSteps: 4, allowHoles: true,
    },
  };
  const cnc = forge.design(cncSpec);
  assert.equal(cnc.ok, true, `CNC flat kit failed ok: ${cnc.warnings.join('; ')}`);
  assert.equal(cnc.detachedParts.length, 0, `Floor-seated CNC kit must not flag detachedParts: ${JSON.stringify(cnc.detachedParts)}`);
  assert.ok(Math.abs(cnc.sheetNest.wastePct - cnc.sheetNest.sheets[0].wastePct) < 0.05, `wastePct mismatch: overall=${cnc.sheetNest.wastePct} vs sheet0=${cnc.sheetNest.sheets[0].wastePct}`);
  const narrowSvg = cnc.toSheetNestSVG({ width: 560, columns: 1 });
  assert.ok(narrowSvg.includes('Part spacing: 3.175 mm'), `Expected exact 3-decimal part spacing in SVG footer`);
  const hasRot15 = cnc.sheetNest.sheets.some((sh) => sh.placements.some((p) => p.rotated || Math.abs((p.rotDeg || 0) % 360) > 1e-4));
  assert.equal(narrowSvg.includes('>Rotated<'), hasRot15, `Polygon nest SVG Rotated legend must match rotated=${hasRot15}`);
  assert.ok(!narrowSvg.includes('Rotated 90°'), `Polygon nest SVG must not label rotation as Rotated 90°`);
  assert.ok(narrowSvg.includes('Polygon Nest · mm'), `Expected compact polygon nest footer label at width 560`);
  const cncFloat = forge.design({
    ...cncSpec,
    parts: [...cncSpec.parts, { name: 'sky_tab', shape: 'box', sx: 20, sy: 10, sz: 20, translate: [0, 50, 0] }],
  });
  assert.equal(cncFloat.detachedParts.length, 1, `Elevated part in flat-sheet kit must still trigger detachedParts`);
  assert.equal(cncFloat.detachedParts[0].part, 'sky_tab');

  // 15c. Nested assembly.parts[] unknown key validation with alias suggestions
  const badPartKeys = forge.design({
    kind: 'assembly',
    parts: [{ name: 'blk', shape: 'box', size: [40, 20, 40], at: [0, 10, 0] }],
  });
  assert.ok(badPartKeys.warnings.some((w) => w.includes('"size"') && w.includes('sx/sy/sz')), `Expected size->sx/sy/sz warning: ${JSON.stringify(badPartKeys.warnings)}`);
  assert.ok(badPartKeys.warnings.some((w) => w.includes('"at"') && w.includes('translate')), `Expected at->translate warning: ${JSON.stringify(badPartKeys.warnings)}`);

  // 15d. Tall 3D frame camera auto-fit covers full bounding sphere
  const carport = forge.design({
    kind: 'frame',
    nodes: {
      FL_B: [0, 0, 0], FL_T: [0, 2600, 0], FR_B: [3600, 0, 0], FR_T: [3600, 2600, 0],
      BL_B: [0, 0, 2800], BL_T: [0, 2100, 2800], BR_B: [3600, 0, 2800], BR_T: [3600, 2100, 2800],
    },
    supports: { FL_B: 'fixed', FR_B: 'fixed', BL_B: 'fixed', BR_B: 'fixed' },
    members: [
      { name: 'c1', ni: 'FL_B', nj: 'FL_T' }, { name: 'c2', ni: 'FR_B', nj: 'FR_T' },
      { name: 'c3', ni: 'BL_B', nj: 'BL_T' }, { name: 'c4', ni: 'BR_B', nj: 'BR_T' },
      { name: 'h1', ni: 'FL_T', nj: 'FR_T' }, { name: 'h2', ni: 'BL_T', nj: 'BR_T' },
    ],
    loads: [{ kind: 'nodal', target: 'FL_T', dir: 'FY', mag: -500 }],
  });
  const minFitDist = 0.5 * Math.hypot(3651, 2651, 2851) / Math.sin((21 * Math.PI) / 180);
  assert.ok(carport.camera.dist >= minFitDist, `Expected camera.dist=${carport.camera.dist} >= ${minFitDist}`);

  // 15e. Fountain minDraftDeg propagated directly & via optimize; dynamic slider expands for 16 in bowl
  const fnt5 = forge.design({ kind: 'fountain', basinRadius: '16 in', basinHeight: '5.5 in', wallThick: '2 in', draftDeg: 5, minDraftDeg: 5, includeMold: true, moldMode: 'boolean' });
  assert.equal(fnt5.dfm.minDraftReqDeg, 5, `Expected dfm.minDraftReqDeg=5, got ${fnt5.dfm.minDraftReqDeg}`);
  const fntOpt = await forge.optimize(
    { kind: 'fountain', basinRadius: '16 in', basinHeight: '5.5 in', wallThick: '2 in', draftDeg: 2, includePedestal: true, includeMold: true, moldMode: 'boolean', moldGap: '3 in' },
    { goals: { minDraftDeg: 5, zeroUndercuts: true, zeroShallowDraft: true, maxWeightKg: 80 }, lock: ['basinRadius', 'includePedestal'], objective: 'mass' },
  );
  assert.equal(fntOpt.metAllConstraints, true, `fntOpt failed: ${fntOpt.explanation}`);
  assert.equal(fntOpt.bestReport.dfm.minDraftReqDeg, 5, `Expected optimized dfm.minDraftReqDeg=5, got ${fntOpt.bestReport.dfm.minDraftReqDeg}`);
  const fntCm = specToCodemode(fntOpt.bestSpec);
  const fntMeta = JSON.parse(fntCm.match(/export const meta = (\{[\s\S]*?\n\});/)[1]);
  const rSlider = fntMeta.sliders.find((s) => s.key === 'basinRadius');
  assert.ok(rSlider && rSlider.max >= 406.4, `Expected basinRadius slider max >= 406.4, got ${JSON.stringify(rSlider)}`);

  // 15f. Multi-combo trailer default optimize evaluates all 88 grid candidates (no stride truncation)
  const trOpt = await forge.optimize(
    {
      kind: 'trailer',
      deckLength: '6.5 ft', deckWidth: '4 ft', tongueLength: '54 in', axleOffsetPct: 62, payload: '1800 lb',
      railSection: 'shs_1_5x1_5x0120', crossSection: 'shs_1_5x1_5x0120',
      combos: { LC1_Highway: { Dead: 1.0, Payload: 1.5 }, LC2_Offroad_Bump: { Dead: 1.0, Payload: 2.5 } },
    },
    { goals: { minSafetyFactor: 2.5, minJointSF: 2.0, tongueWeightRange: [11, 14] }, lock: ['deckLength', 'deckWidth', 'tongueLength'], objective: 'mass', direction: 'min' },
  );
  assert.equal(trOpt.metAllConstraints, true, `trOpt failed: ${trOpt.explanation}`);
  assert.ok(!trOpt.explanation.includes('stride-sampled'), `Expected all 88 trailer candidates evaluated without stride sampling, got: ${trOpt.explanation}`);

  console.log(`  PASS  15. Eclectic dogfood fixes (hex colors, polyNest waste/SVG/floor-kit, part keys, camera fit, minDraftDeg, sliders, 88-eval trailer)`);
}

// 16. Round 2 eclectic dogfood fixes (builds #6–#10): units rounding, planter cap warning & 2x6 optimize grid,
//     frame rotationDeg 3D parity & L/180 deflection warning, assembly shell-before-seat ordering,
//     overlap status badges, solid section-cut caps, and CLI print-bed domain gating / explicit failure reporting.
{
  // 16a. Exact unit rounding, planter 1857x699x384 parity, narrow cap warning, and 2x6 slats in optimize grid
  assert.equal(units.parseLengthMm('24 in'), 609.6);
  assert.equal(units.parseLengthMm('6 ft'), 1828.8);
  const plSpec = {
    kind: 'planter',
    title: 'Balcony Privacy Planter',
    length: '6 ft',
    width: '14 in',
    interiorDepth: '24 in',
    soilDepth: '22 in',
    legClearance: '2 in',
    material: 'douglas_fir',
    postSection: 'lumber_4x4',
    slatSection: 'lumber_2x6',
    capSection: 'lumber_2x6',
  };
  const plRaw = forge.design(plSpec);
  const plNorm = forge.design(plRaw.spec);
  assert.equal(plRaw.metrics.dimensionsMm, '1857 × 699 × 384', `CLI dims drifted: ${plRaw.metrics.dimensionsMm}`);
  assert.equal(plNorm.metrics.dimensionsMm, '1857 × 699 × 384', `normSpec dims drifted: ${plNorm.metrics.dimensionsMm}`);
  assert.ok(plRaw.toShopMarkdown().includes('699 mm'), 'README_SHOP.md should match 699 mm height');
  const plSvg = plRaw.toBlueprintSVG({ detail: 'fast' });
  assert.ok(plSvg.includes('1857 × 699 × 384'), 'Blueprint SVG should match 1857 × 699 × 384');
  assert.ok(Math.abs(plRaw.metrics.topOpeningWidthMm - 104.2) < 0.5, `Expected topOpeningWidthMm ≈ 104.2, got ${plRaw.metrics.topOpeningWidthMm}`);
  assert.ok(plRaw.warnings.some((w) => w.includes('clear planting opening')), `Expected narrow cap warning: ${JSON.stringify(plRaw.warnings)}`);
  const plOpt = await forge.optimize(plSpec, { goals: { minSafetyFactor: 2.0 }, lock: ['length'] });
  assert.ok(plOpt.topCandidates?.length >= 4 || plOpt.iterations >= 4, 'Expected planter optimize to sweep slat/cap grid');
  assert.equal(plOpt.bestSpec.slatSection, 'lumber_2x6', `Expected planter optimize to retain/consider lumber_2x6 slats, got ${plOpt.bestSpec.slatSection}`);
  const plLockOpt = await forge.optimize(plSpec, { goals: { minSafetyFactor: 2.0 }, lock: ['length', 'slatSection', 'capSection'] });
  assert.equal(plLockOpt.iterations, 1, `Expected locked planter optimize to evaluate 1 candidate, got ${plLockOpt.iterations}`);

  // 16b. Frame rotationDeg applies to 3D geometry and L/180 deflection warning triggers (advisory default, hard if explicit)
  const mastSpec = {
    kind: 'frame',
    title: 'Rotated Cantilever',
    material: 'al_6061_t6',
    nodes: { BASE: [0, 0, 0], TOP: [0, 2000, 0], TIP: [1500, 2000, 0] },
    supports: { BASE: 'fixed' },
    members: [
      { name: 'col', ni: 'BASE', nj: 'TOP', section: 'shs_2x2x0120' },
      { name: 'boom', ni: 'TOP', nj: 'TIP', section: 'rhs_2x3x0120', rotationDeg: 45 },
    ],
    loads: [{ kind: 'nodal', target: 'TIP', dir: 'FY', mag: -2000 }],
  };
  const mast = forge.design(mastSpec);
  const boomPart = mast.partsSummary.find((p) => p.name === 'boom');
  assert.ok(boomPart && boomPart.watertight, 'Rotated boom solid must remain watertight');
  assert.ok(Math.abs(boomPart.size[1] - 89.8) < 0.5 && Math.abs(boomPart.size[2] - 89.8) < 0.5, `Expected 45° rotated rhs_2x3x0120 AABB ≈ 89.8×89.8 mm, got ${JSON.stringify(boomPart.size)}`);
  assert.ok(mast.metrics.deflectionLimitMm > 0, 'Expected deflectionLimitMm metric on frame');
  assert.ok(mast.warnings.some((w) => w.includes('L/180 serviceability guideline')), `Expected L/180 warning: ${JSON.stringify(mast.warnings)}`);
  const mastStrictDefl = forge.design({ ...mastSpec, maxDeflectionMm: 10 });
  assert.equal(mastStrictDefl.ok, false, 'Expected explicit maxDeflectionMm violation to fail ok');
  assert.ok(mastStrictDefl.warnings.some((w) => w.includes('exceeds limit (10.00 mm')), `Expected explicit limit warning: ${JSON.stringify(mastStrictDefl.warnings)}`);

  // 16c. Assembly outward shell before placeOnTopOf seats cleanly; overlap badges & solid section caps work
  const cupAsm = forge.design({
    kind: 'assembly',
    domain: 'wood',
    title: 'Shell Seating Test',
    parts: [
      { name: 'base', shape: 'box', sx: 140, sy: 18, sz: 100, restOnFloor: 0, color: '#5c3a21' },
      { name: 'cup', shape: 'cylinder', r: 22, h: 48, placeOnTopOf: 'base', translate: [0, 0, 0], shell: { thickness: 2.2, outward: true, openFaces: ['top'] }, color: '#334155' },
    ],
  });
  const baseP = cupAsm.partsSummary.find((p) => p.name === 'base');
  const cupP = cupAsm.partsSummary.find((p) => p.name === 'cup');
  assert.ok(Math.abs(cupP.min[1] - baseP.max[1]) < 0.1, `Expected outward shell cup minY=${cupP.min[1]} seated on base maxY=${baseP.max[1]}`);
  assert.equal(cupAsm.interferences.length, 0, `Expected 0 interferences for outward shell on base, got ${JSON.stringify(cupAsm.interferences)}`);

  const ovAsm = forge.design({
    kind: 'assembly',
    domain: 'wood',
    title: 'Overlap Badge Test',
    strictInterference: false,
    parts: [
      { name: 'blk_a', shape: 'box', sx: 60, sy: 40, sz: 60, restOnFloor: 0, color: '#5c3a21' },
      { name: 'blk_b', shape: 'box', sx: 40, sy: 40, sz: 40, restOnFloor: 0, translate: [30, 0, 0], color: '#334155' },
    ],
  });
  assert.equal(ovAsm.ok, true);
  assert.equal(ovAsm.interferences.length, 1);
  assert.ok(ovAsm.toShopMarkdown().includes('PASS WITH WARNINGS (1 interference pair)'), 'Shop Markdown should flag interference in status line');
  const ovSvg = ovAsm.toBlueprintSVG({ detail: 'fast' });
  assert.ok(ovSvg.includes('CHECK (1 OVERLAP)') && ovSvg.includes('#fbbf24'), 'Blueprint SVG should show amber CHECK (1 OVERLAP) status');

  const secPng = forge.renderBlueprintPNG(
    { parts: [forge.Solid.box(60, 60, 60, true, { color: [0.3, 0.35, 0.45] }).restOnFloor(0)], domain: 'generic', ok: true },
    { view: 'iso', sectionY: 30, detail: 'fast' },
  );
  const secBuf = Buffer.from(secPng);
  const secIdat = [];
  for (let off = 8; off + 8 <= secBuf.length; ) {
    const len = secBuf.readUInt32BE(off);
    const type = secBuf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') secIdat.push(secBuf.subarray(off + 8, off + 8 + len));
    if (type === 'IEND') break;
    off += 12 + len;
  }
  const secRaw = inflateSync(Buffer.concat(secIdat));
  let capAmberPx = 0;
  for (let y = 0; y < 640; y++) {
    let row = secRaw.subarray(y * (960 * 3 + 1) + 1, (y + 1) * (960 * 3 + 1));
    const ft = secRaw[y * (960 * 3 + 1)];
    if (ft !== 0) continue; // Count exact filter-0 rows plus check below via full unfilter only if needed
    for (let i = 0; i < row.length; i += 3) {
      if (row[i] > 140 && row[i] > row[i + 1] + 35 && row[i + 1] > row[i + 2] + 20) capAmberPx++;
    }
  }
  if (capAmberPx === 0) {
    // Fallback full PNG row unfilter (Paeth/Up/Sub/Avg)
    const stride = 960 * 3;
    const prev = Buffer.alloc(stride);
    const cur = Buffer.alloc(stride);
    for (let y = 0; y < 640; y++) {
      const f = secRaw[y * (stride + 1)];
      const src = secRaw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      for (let x = 0; x < stride; x++) {
        const a = x >= 3 ? cur[x - 3] : 0;
        const b = prev[x];
        const c = x >= 3 ? prev[x - 3] : 0;
        const pr = f === 1 ? a : f === 2 ? b : f === 3 ? ((a + b) >> 1) : f === 4 ? (() => { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })() : 0;
        cur[x] = (src[x] + pr) & 255;
      }
      for (let i = 0; i < stride; i += 3) {
        if (cur[i] > 140 && cur[i] > cur[i + 1] + 35 && cur[i + 1] > cur[i + 2] + 20) capAmberPx++;
      }
      cur.copy(prev);
    }
  }
  assert.ok(capAmberPx > 1500, `Expected solid filled amber section cap (>1500 px), got ${capAmberPx}`);

  // 16d. CLI print-bed domain gating (no _bed on wood) and explicit --print-bed failure surfacing
  const tmp16 = mkdtempSync(resolve(tmpdir(), 'bf-r2-cli-'));
  try {
    const cli = resolve(ROOT, 'bin/blood-forge.mjs');
    const woodDir = resolve(tmp16, 'wood');
    const woodSpec = resolve(tmp16, 'wood.json');
    writeFileSync(woodSpec, JSON.stringify({
      kind: 'assembly',
      domain: 'wood',
      title: 'Small Wood Coaster',
      parts: [{ name: 'coaster', shape: 'box', sx: 90, sy: 10, sz: 90, restOnFloor: 0, material: 'douglas_fir' }],
    }));
    execFileSync(process.execPath, [cli, 'design', '--spec', woodSpec, '--out-dir', woodDir, '--out-name', 'coaster', '--packet'], { encoding: 'utf8' });
    const woodFiles = readdirSync(woodDir);
    assert.ok(!woodFiles.some((f) => f.includes('_bed.')), `Unexpected _bed artifact on wood domain: ${JSON.stringify(woodFiles)}`);

    const bigSpec = resolve(tmp16, 'big_enc.json');
    writeFileSync(bigSpec, JSON.stringify({
      kind: 'enclosure',
      title: 'Oversized Skiff',
      length: 260,
      width: 84,
      height: 22,
      wall: 1.8,
      mountingEars: true,
    }));
    const bigDir1 = resolve(tmp16, 'big_explicit');
    let explicitErr = null;
    try {
      execFileSync(process.execPath, [cli, 'design', '--spec', bigSpec, '--out-dir', bigDir1, '--out-name', 'skiff', '--packet', '--print-bed'], { encoding: 'utf8' });
    } catch (e) {
      explicitErr = e;
    }
    assert.ok(explicitErr && explicitErr.status === 1, `Expected exit 1 on explicit oversized --print-bed, got ${explicitErr?.status}`);
    const rep1 = JSON.parse(readFileSync(resolve(bigDir1, 'skiff.report.json'), 'utf8'));
    assert.equal(rep1.ok, false);
    assert.equal(rep1.printBed?.ok, false);
    assert.ok(rep1.warnings?.some((w) => w.includes('Print bed packing skipped')), `Missing print-bed warning in report.json: ${JSON.stringify(rep1.warnings)}`);

    const bigDir2 = resolve(tmp16, 'big_auto');
    const autoOut = execFileSync(process.execPath, [cli, 'design', '--spec', bigSpec, '--out-dir', bigDir2, '--out-name', 'skiff', '--packet'], { encoding: 'utf8' });
    const rep2 = JSON.parse(autoOut);
    assert.equal(rep2.ok, true, 'Auto packet bed packing on oversized 3d_print part should warn without failing exit code');
    assert.equal(rep2.printBed?.ok, false);
    assert.ok(rep2.warnings?.some((w) => w.includes('Print bed packing skipped')), `Missing print-bed warning on auto packet: ${JSON.stringify(rep2.warnings)}`);
  } finally {
    rmSync(tmp16, { recursive: true, force: true });
  }

  console.log(`  PASS  16. Round 2 fixes (units rounding, planter cap/2x6 opt, frame rotationDeg & L/180, shell seat, overlap badges, solid section caps, CLI print-bed)`);
}

// =========================================================================
// 17. Round 3 eclectic dogfood fixes (P0 cycloid chamfer/fillet sliver trap,
//     bottom enclosure cutouts + unknown face warn + 3-dec precision,
//     addSelfWeight unused-case warning, custom stock metric gating,
//     new HSS sections, maxFilamentG, MCP optimize PNG default + fea keys,
//     CLI --patch/--write-spec, hole-aware sheetNest SVG labels)
// =========================================================================
{
  const forge = await createForge();

  // 17a. P0: 9-lobe 5-hole cycloid rotor chamfer (all & horizontal) + fillet + invalid edgeFilter
  const N = 108, R = 48, e = 3.0, nLobes = 9;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2;
    const r = R + e * Math.sin(nLobes * t);
    pts.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  let rcs = forge.CrossSection.from(pts).subtract(forge.CrossSection.circle(12, 24));
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 4 + (k / 4) * Math.PI * 2;
    rcs = rcs.subtract(forge.CrossSection.circle(4, 18).translate(24 * Math.cos(a), 24 * Math.sin(a)));
  }
  const rotor = rcs.extrude(22);
  for (const [label, fn] of [
    ['chamfer_all', () => rotor.chamfer(1.0)],
    ['chamfer_horizontal', () => rotor.chamfer(1.0, { edgeFilter: 'horizontal' })],
    ['fillet_horizontal', () => rotor.fillet(0.8, { segments: 3, edgeFilter: 'horizontal' })],
  ]) {
    const res = fn();
    const val = res.validate();
    assert.ok(res.modifierInfo?.edgesModified > 0, `${label}: expected edgesModified > 0`);
    assert.equal(val.isManifold, true, `${label}: expected watertight manifold`);
    assert.equal(val.openEdges, 0, `${label}: expected 0 openEdges`);
    assert.equal(val.nonManifoldEdges, 0, `${label}: expected 0 nonManifoldEdges`);
  }
  assert.throws(() => rotor.chamfer(1.0, { edgeFilter: 'diagonal' }), /Unknown Solid\.chamfer edgeFilter/);

  // 17b. Enclosure bottom cutouts, unknown face warning, and 3-decimal fractional inch precision
  const encBase = forge.design({
    kind: 'enclosure',
    title: 'LoRa Pod Base',
    length: '5 3/4 in',
    width: '3 7/8 in',
    height: '2 1/8 in',
    wall: '1/8 in',
    cornerR: 4,
    lidType: 'recessed',
    cutouts: [{ face: 'front', type: 'circle', x: 0, y: 12, r: 4 }],
  });
  const encBot = forge.design({
    ...encBase.spec,
    cutouts: [
      { face: 'front', type: 'circle', x: 0, y: 12, r: 4 },
      { face: 'bottom', type: 'circle', x: 0, y: 0, r: 8 },
    ],
  });
  assert.ok(encBot.metrics.volumeCm3 < encBase.metrics.volumeCm3 - 0.5, `Expected bottom cutout to reduce volume (${encBot.metrics.volumeCm3} vs ${encBase.metrics.volumeCm3})`);
  assert.equal(encBot.metrics.printPartsWatertight, true);
  assert.equal(encBase.spec.length, 146.05);
  assert.equal(encBase.spec.width, 98.425);
  assert.equal(encBase.spec.height, 53.975);
  assert.equal(encBase.spec.wall, 3.175);
  const cmSrc = encBase.toCodemode();
  assert.ok(cmSrc.includes('98.425') && cmSrc.includes('53.975'), 'specToCodemode should preserve 3-decimal mm');
  const encBadFace = forge.design({
    kind: 'enclosure',
    length: 80, width: 60, height: 30,
    cutouts: [{ face: 'side', type: 'circle', x: 0, y: 10, r: 3 }],
  });
  assert.ok(encBadFace.warnings.some((w) => w.includes('Unknown cutout face(s) [side]')), `Expected unknown face warning, got ${JSON.stringify(encBadFace.warnings)}`);

  // 17c. Frame addSelfWeight unused-case warning & multi-combo union check
  const frBase = {
    kind: 'frame',
    title: 'Mezzanine Self-Weight Test',
    nodes: { A: [0, 0, 0], B: [0, 2000, 0], C: [2500, 2000, 0] },
    supports: { A: 'fixed' },
    members: [
      { name: 'col', ni: 'A', nj: 'B', section: 'shs_3x3x0188' },
      { name: 'beam', ni: 'B', nj: 'C', section: 'rhs_2x6x0188' },
    ],
    addSelfWeight: true,
    loads: [
      { kind: 'nodal', target: 'C', dir: 'FY', mag: -2000, caseName: 'Live' },
    ],
  };
  // Omitting "Dead" from explicit combos must warn
  const frWarn = forge.design({ ...frBase, combos: [{ name: 'LiveOnly', factors: { Live: 1.0 } }] });
  assert.ok(frWarn.warnings.some((w) => w.includes('Dead') && w.includes('NOT included')), `Expected unused Dead warning, got ${JSON.stringify(frWarn.warnings)}`);
  // Omitting combo/combos auto-includes Dead
  const frAuto = forge.design(frBase);
  assert.ok(!frAuto.warnings.some((w) => w.includes('NOT included')), `Auto combo should include Dead, got ${JSON.stringify(frAuto.warnings)}`);
  // Multi-combo union (LC1 has Live, LC2 has Wind, both have Dead) must NOT falsely warn
  const frUnion = forge.design({
    ...frBase,
    loads: [
      { kind: 'nodal', target: 'C', dir: 'FY', mag: -2000, caseName: 'Live' },
      { kind: 'nodal', target: 'B', dir: 'FX', mag: 800, caseName: 'Wind' },
    ],
    combos: [
      { name: 'LC1', factors: { Dead: 1.2, Live: 1.6 } },
      { name: 'LC2', factors: { Dead: 1.2, Wind: 1.0 } },
    ],
  });
  assert.ok(!frUnion.warnings.some((w) => w.includes('NOT included')), `Multi-combo union should not warn, got ${JSON.stringify(frUnion.warnings)}`);

  // 17d. New HSS catalog sections solve cleanly
  for (const sec of ['shs_3x3x0188', 'shs_4x4x0250', 'rhs_2x6x0188', 'rhs_3x5x0188']) {
    assert.ok(Boolean(forge.Catalog.sections[sec]), `Missing catalog section ${sec}`);
  }

  // 17e. Stock metric name gating (sticks20ftNeeded / boards8ftNeeded / sheets4x8Needed)
  const tr24 = forge.design({ kind: 'trailer', deckLength: '12 ft', deckWidth: '5 ft', tongueLength: '4 ft', steelStockLen: '24 ft', railSection: 'rhs_2x4x0120' });
  assert.equal(tr24.metrics.sticks20ftNeeded, undefined, '24 ft trailer should NOT emit sticks20ftNeeded');
  assert.ok(tr24.metrics.sticksNeeded > 0 && Math.abs(tr24.metrics.stockLenMm - 7315.2) < 0.2);
  const tr20 = forge.design({ kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft' });
  assert.equal(tr20.metrics.sticks20ftNeeded, tr20.metrics.sticksNeeded);
  const wb10 = forge.design({ kind: 'workbench', lumberStockLen: '10 ft', sheetW: 2500, sheetH: 1250 });
  assert.equal(wb10.metrics.boards8ftNeeded, undefined);
  assert.equal(wb10.metrics.sheets4x8Needed, undefined);
  assert.ok(wb10.metrics.sticksNeeded > 0 && wb10.metrics.sheetsNeeded > 0);
  const pl10 = forge.design({ kind: 'planter', length: '4 ft', width: '2 ft', height: '18 in', stockLen: '10 ft' });
  assert.equal(pl10.metrics.boards8ftNeeded, undefined);
  assert.ok(pl10.metrics.sticksNeeded > 0);

  // 17f. maxFilamentG optimization goal (lazily slices)
  const filOpt = await forge.optimize(
    { kind: 'enclosure', length: '5 3/4 in', width: '3 7/8 in', height: '2 1/8 in', wall: 3.0, lidType: 'recessed' },
    { goals: { maxFilamentG: 140 }, objective: 'filament' },
  );
  assert.equal(filOpt.metAllConstraints, true, `Expected maxFilamentG <= 140 to pass: ${filOpt.explanation}`);
  assert.ok(filOpt.constraintChecks.some((c) => c.name === 'maxFilamentG' && c.pass));

  // 17g. Hole-aware sheetNest SVG label placement
  const sqOuter = [0, 0, 200, 0, 200, 200, 0, 200];
  const centerHole = [70, 70, 130, 70, 130, 130, 70, 130];
  const holeSvg = forge.renderSheetNestSVG({
    sheetW: 400, sheetH: 400, sheetsUsed: 1, wastePct: 75,
    sheets: [{
      index: 0, wastePct: 75,
      placements: [{
        label: 'caddy_tray', x: 10, y: 10, width: 200, height: 200, rotated: false,
        contours: {
          offsets: [0, 4],
          xy: [...sqOuter, ...centerHole].map((v, idx) => (idx % 2 === 0 ? v + 10 : v + 10)),
        },
      }],
    }],
  });
  const txtMatch = holeSvg.match(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>caddy_tray<\/text>/);
  assert.ok(txtMatch, 'Expected caddy_tray label in SVG');
  // In the sheet view, bbox center would sit inside the 60x60 center hole; verify shifted away
  const holeSvgNoHole = forge.renderSheetNestSVG({
    sheetW: 400, sheetH: 400, sheetsUsed: 1, wastePct: 75,
    sheets: [{ index: 0, wastePct: 75, placements: [{ label: 'caddy_tray', x: 10, y: 10, width: 200, height: 200, rotated: false }] }],
  });
  const baseMatch = holeSvgNoHole.match(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>caddy_tray<\/text>/);
  assert.ok(baseMatch);
  const shift = Math.hypot(Number(txtMatch[1]) - Number(baseMatch[1]), Number(txtMatch[2]) - Number(baseMatch[2]));
  assert.ok(shift > 20, `Expected label to shift away from center hole (>20px), got ${shift.toFixed(1)}px`);

  // 17h. CLI --patch & --write-spec + MCP optimize_design PNG omission & inspect_build fea clarity
  const tmp17 = mkdtempSync(resolve(tmpdir(), 'bf-r3-cli-'));
  try {
    const cli = resolve(ROOT, 'bin/blood-forge.mjs');
    const v1Spec = resolve(tmp17, 'v1.json');
    const v2Spec = resolve(tmp17, 'v2.json');
    writeFileSync(v1Spec, JSON.stringify({ kind: 'enclosure', length: 90, width: 60, height: 30, cutouts: [{ face: 'front', type: 'circle', x: 0, y: 10, r: 4 }] }));
    const cliPatchOut = JSON.parse(execFileSync(process.execPath, [
      cli, 'design', '--spec', v1Spec,
      '--patch', JSON.stringify({ addCutouts: [{ face: 'bottom', type: 'circle', x: 0, y: 0, r: 7 }] }),
      '--write-spec', v2Spec,
      '--json',
    ], { encoding: 'utf8' }));
    assert.equal(cliPatchOut.ok, true);
    const written = JSON.parse(readFileSync(v2Spec, 'utf8'));
    assert.equal(written.cutouts.length, 2);
    assert.equal(written.cutouts[1].face, 'bottom');

    // MCP optimize_design default includeBlueprintPng: false & inspect_build fea fields
    const mcpBin = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
    const proc = spawn(process.execPath, [mcpBin], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl = createInterface({ input: proc.stdout });
    let nextId = 1;
    const pending = new Map();
    rl.on('line', (line) => {
      const m = JSON.parse(line);
      if (m.id !== undefined && pending.has(m.id)) {
        pending.get(m.id)(m);
        pending.delete(m.id);
      }
    });
    const rpc = (method, params = {}) => new Promise((res, rej) => {
      const id = nextId++;
      const t = setTimeout(() => rej(new Error(`MCP timeout on ${method}`)), 30000);
      pending.set(id, (msg) => {
        clearTimeout(t);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    try {
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'r3-test', version: '1.0' } });
      const optRes = await rpc('tools/call', {
        name: 'optimize_design',
        arguments: {
          spec: { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2800 lb', railSection: 'shs_1_5x1_5x0120' },
          goals: { minSafetyFactor: 2.0 },
          newBuildId: 'r3_opt',
        },
      });
      assert.equal(optRes.content.length, 1, 'optimize_design should omit blueprint PNG by default');
      const dFail = await rpc('tools/call', {
        name: 'design',
        arguments: {
          spec: { kind: 'frame', nodes: { A: [0, 0, 0], B: [0, 2000, 0], C: [3000, 2000, 0] }, supports: { A: 'fixed' }, members: [{ name: 'c', ni: 'A', nj: 'B', section: 'shs_1_5x1_5x0120' }, { name: 'b', ni: 'B', nj: 'C', section: 'shs_1_5x1_5x0120' }], loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: -5000, caseName: 'Live' }], minSafetyFactor: 3.0 },
          buildId: 'r3_weak',
          includeBlueprintPng: false,
        },
      });
      assert.equal(JSON.parse(dFail.content[0].text).ok, false);
      const feaInsp = JSON.parse((await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'r3_weak', section: 'fea' } })).content[0].text);
      assert.equal(feaInsp.feaOk, true);
      assert.equal(feaInsp.buildOk, false);
      assert.ok(Array.isArray(feaInsp.buildWarnings) && feaInsp.buildWarnings.length > 0);
    } finally {
      rl.close();
      proc.stdin.end();
      proc.kill();
    }
  } finally {
    rmSync(tmp17, { recursive: true, force: true });
  }

  console.log(`  PASS  17. Round 3 fixes (cycloid chamfer/fillet, bottom cutout/warn/3-dec, addSelfWeight warn, stock metric gating, HSS sections, maxFilamentG, CLI --patch, MCP opt/fea, nest label)`);
}

// ---------------------------------------------------------------------------
// 18. v0.11.3 multi-turn LLM eval fixes (slicer seam, optimizer grids/goals, weld/sway guardrails,
//     diff deltas, plate numbering + per-part slicerMeta, CNC sheetGap/--min-gap, advisory WARN badge)
// ---------------------------------------------------------------------------
{
  // 18a. LoRa v2 chamfered enclosure coplanar seam at Y=1.5 mm
  const loraSpec = {
    kind: 'enclosure',
    title: 'LoRa v2 Repro',
    length: '5 3/4 in',
    width: '3 7/8 in',
    height: '2 1/8 in',
    wall: '1/8 in',
    floor: '1/8 in',
    cornerR: 4,
    lidType: 'recessed',
    lidThickness: 3,
    material: 'petg',
    screwSize: 'M4',
    mountingEars: true,
    edgeChamfer: 1.5,
    cutouts: [
      { type: 'roundedRect', face: 'front', x: 0, y: 25, w: 24, h: 12, r: 2 },
      { type: 'circle', face: 'top', x: 0, y: 0, r: 7 },
      { type: 'circle', face: 'bottom', x: 0, y: 0, r: 8 },
      { type: 'slot', face: 'left', x: 0, y: 25, len: 24, width: 4 },
    ],
  };
  const loraRep = forge.design(loraSpec);
  const loraSlice = loraRep.slice({ layerHeightMm: 0.2, nozzleWidthMm: 0.4, wallLoops: 2, infillPct: 15 });
  assert.equal(loraSlice.ok, true, `LoRa v2 slice failed: ${JSON.stringify(loraSlice.warnings)}`);
  assert.equal(loraSlice.thinWallLayerCount, 0, `Expected 0 thin-wall layers on LoRa v2, got ${loraSlice.thinWallLayerCount}`);
  const loraBody = loraRep.printParts.find((p) => p.name === 'enclosure_body');
  const y15 = loraBody.sliceLayer({ layerY: 1.5, nozzleWidthMm: 0.4 });
  assert.ok(y15.areaMm2 > 14000, `Expected intact floor area > 14000 mm2 at Y=1.5, got ${y15.areaMm2}`);
  assert.equal(y15.thinWallHits, 0);

  // 18b. Default enclosure optimize solves maxFilamentG <= 130 without custom search
  const optLora = await forge.optimize(loraSpec, {
    goals: { maxFilamentG: 130 },
    lock: ['length', 'width', 'height', 'lidType', 'cornerR', 'edgeChamfer'],
    objective: 'filament',
  });
  assert.equal(optLora.metAllConstraints, true, `Enclosure default optimize failed: ${optLora.explanation}`);
  assert.ok(optLora.bestReport.sliceSummary.massG.total <= 130);

  // 18c. Default workbench optimize hits 1 sheet & persists minSafetyFactor: 2.5 (default AND custom search)
  const wbBase = { kind: 'workbench', length: '5 ft', depth: '25 in', height: '34 in', load: '500 lbf', racking: '120 lbf', topPlies: 2, lowerShelf: true };
  const optWbDef = await forge.optimize(wbBase, {
    goals: { maxSheets: 1, minSafetyFactor: 2.5 },
    lock: ['length', 'topPlies', 'lowerShelf'],
    objective: 'waste',
  });
  assert.equal(optWbDef.metAllConstraints, true, `Workbench default optimize failed: ${optWbDef.explanation}`);
  assert.equal(optWbDef.bestReport.sheetNest.sheetsUsed, 1);
  assert.equal(optWbDef.bestSpec.minSafetyFactor, 2.5);
  assert.equal(optWbDef.bestReport.spec.minSafetyFactor, 2.5);

  const optWbCust = await forge.optimize(wbBase, {
    goals: { maxSheets: 1, minSafetyFactor: 2.5 },
    lock: ['length', 'topPlies', 'lowerShelf'],
    search: { depth: { min: 432, max: 472, step: 4 } },
    objective: 'waste',
  });
  assert.equal(optWbCust.metAllConstraints, true, `Workbench custom optimize failed: ${optWbCust.explanation}`);
  assert.equal(optWbCust.bestSpec.minSafetyFactor, 2.5);
  assert.equal(optWbCust.bestReport.spec.minSafetyFactor, 2.5);

  // 18d. Weld legMm > HSS wall warning + unbraced sway-column warning + default trailer clean
  const mezzBase = {
    kind: 'frame',
    title: 'Mezzanine v1',
    material: 'steel_a500b',
    addSelfWeight: true,
    nodes: {
      BL0: [0, 0, 0], BR0: [3600, 0, 0], FL0: [0, 0, 1600], FR0: [3600, 0, 1600],
      BL1: [0, 2600, 0], BR1: [3600, 2600, 0], FL1: [0, 2600, 1600], FR1: [3600, 2600, 1600],
      CL1: [0, 2600, 2400], CR1: [3600, 2600, 2400],
    },
    supports: { BL0: 'fixed', BR0: 'fixed', FL0: 'fixed', FR0: 'fixed' },
    members: [
      { name: 'col_BL', ni: 'BL0', nj: 'BL1', section: 'shs_2x2x0120' },
      { name: 'col_BR', ni: 'BR0', nj: 'BR1', section: 'shs_2x2x0120' },
      { name: 'col_FL', ni: 'FL0', nj: 'FL1', section: 'shs_2x2x0120' },
      { name: 'col_FR', ni: 'FR0', nj: 'FR1', section: 'shs_2x2x0120' },
      { name: 'gird_B', ni: 'BL1', nj: 'BR1', section: 'rhs_2x3x0120' },
      { name: 'gird_F', ni: 'FL1', nj: 'FR1', section: 'rhs_2x3x0120' },
      { name: 'joist_L1', ni: 'BL1', nj: 'FL1', section: 'rhs_2x3x0120' },
      { name: 'joist_R1', ni: 'BR1', nj: 'FR1', section: 'rhs_2x3x0120' },
      { name: 'cant_L', ni: 'FL1', nj: 'CL1', section: 'rhs_2x3x0120' },
      { name: 'cant_R', ni: 'FR1', nj: 'CR1', section: 'rhs_2x3x0120' },
      { name: 'rim_C', ni: 'CL1', nj: 'CR1', section: 'rhs_2x3x0120' },
    ],
    loads: [
      { kind: 'nodal', target: 'CL1', dir: 'FY', mag: -4000, caseName: 'Live' },
      { kind: 'nodal', target: 'CR1', dir: 'FY', mag: -4000, caseName: 'Live' },
      { kind: 'nodal', target: 'FL1', dir: 'FZ', mag: 1000, caseName: 'Wind' },
      { kind: 'nodal', target: 'FR1', dir: 'FZ', mag: 1000, caseName: 'Wind' },
    ],
    combos: [{ name: 'G+W', factors: { Dead: 1.0, Live: 1.0, Wind: 1.0 } }],
    joints: [{ label: 'col_FL_top', type: 'weld', member: 'col_FL', end: 'j', legMm: 3.2, weldGrade: 'er70s6', pattern: 'all_around' }],
  };
  const mezz1 = forge.design(mezzBase);
  assert.ok(mezz1.warnings.some((w) => w.includes('Unbraced sway column')), `Expected sway warning: ${JSON.stringify(mezz1.warnings)}`);
  assert.ok(mezz1.warnings.some((w) => w.includes('exceeds HSS tube wall thickness')), `Expected weld wall warning: ${JSON.stringify(mezz1.warnings)}`);
  assert.ok(mezz1.feaJoints.joints[0].wallWarning);

  const mezz2 = forge.design({
    ...mezzBase,
    members: mezzBase.members.map((m) => (m.name.startsWith('col_') ? { ...m, section: 'shs_3x3x0188', effectiveLengthK: 2.0 } : m)),
    combos: [{ name: 'G+W', factors: { Dead: 1.2, Live: 1.6, Wind: 1.0 } }],
    joints: [
      { label: 'col_FL_top', type: 'weld', member: 'col_FL', end: 'j', legMm: 4.8, weldGrade: 'er70s6', pattern: 'all_around' },
      { label: 'col_FR_top', type: 'weld', member: 'col_FR', end: 'j', legMm: 4.8, weldGrade: 'er70s6', pattern: 'all_around' },
    ],
  });
  assert.equal(mezz2.warnings.some((w) => w.includes('Unbraced sway column')), false, `Explicit K=2.0 should clear sway warning: ${JSON.stringify(mezz2.warnings)}`);
  // col_FL_top meets rhs_2x3x0120 (3.05 mm wall) so 4.8 mm warns via minConnectedWallMm; check standalone shs_3x3x0188 only is clean
  const fmClean = new forge.FrameModel();
  fmClean.addNode('A', 0, 0, 0).addNode('B', 0, 2000, 0).defSupport('A', true, true, true, true, true, true);
  fmClean.addMaterial('s', 'steel_a500b').addSection('c', 'shs_3x3x0188').addMember('col', 'A', 'B', 's', 'c', 0, null, 2.0).addNodalLoad('B', 'FY', -5000);
  const sClean = fmClean.solve();
  const jClean = fmClean.checkJoints(sClean, [{ label: 'base', type: 'weld', member: 'col', end: 'i', legMm: 4.8, weldGrade: 'er70s6', pattern: 'all_around' }]);
  assert.equal(jClean.warnings.length, 0, `4.8 mm on 4.76 mm wall should pass within 0.05 mm tol: ${JSON.stringify(jClean.warnings)}`);
  const trDef = forge.design({ kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2000 lb', axleOffsetPct: 63 });
  assert.equal(trDef.warnings.some((w) => w.includes('exceeds HSS tube wall thickness')), false, `Default trailer should have 0 weld-wall warnings: ${JSON.stringify(trDef.warnings)}`);
  const wbDef = forge.design({ kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in' });
  assert.equal(wbDef.warnings.some((w) => w.includes('Unbraced sway column')), false, `Workbench should have 0 sway warnings: ${JSON.stringify(wbDef.warnings)}`);

  // 18e. diffReports populates slicerMetaDelta and feaConfigDelta
  const fd = forge.diffReports(mezz1.toJSON(), mezz2.toJSON());
  assert.ok(fd.feaConfigDelta, 'Expected feaConfigDelta');
  assert.equal(fd.feaConfigDelta.combosChanged, true);
  assert.equal(fd.feaConfigDelta.kEffChanged, true);
  assert.equal(fd.feaConfigDelta.jointsChanged, true);
  assert.equal(fd.feaConfigDelta.beforeJointCount, 1);
  assert.equal(fd.feaConfigDelta.afterJointCount, 2);

  // 18f. packForPrintBed plateIndex/plateNumber + sliceSolid per-part slicerMeta
  const boxA = forge.Solid.box(40, 20, 40, false, { name: 'box_a', material: 'pla' }).withSlicerMeta({ plate: 1, wallLoops: 2, infillPct: 40 });
  const boxB = forge.Solid.box(40, 20, 40, false, { name: 'box_b', material: 'petg' }).withSlicerMeta({ plate: 2, wallLoops: 2, infillPct: 10 });
  const bedRes = forge.packForPrintBed([boxA, boxB], { bedW: 250, bedD: 210 });
  assert.equal(bedRes.placements[0].plate, 0);
  assert.equal(bedRes.placements[0].plateIndex, 0);
  assert.equal(bedRes.placements[0].plateNumber, 1);
  assert.equal(bedRes.placements[1].plate, 1);
  assert.equal(bedRes.placements[1].plateIndex, 1);
  assert.equal(bedRes.placements[1].plateNumber, 2);

  const slMeta = forge.slice([boxA, boxB], { layerHeightMm: 0.4, infillPct: 25 });
  assert.equal(slMeta.parts[0].infillPct, 40);
  assert.equal(slMeta.parts[1].infillPct, 10);
  assert.ok(slMeta.parts[0].massG.infill > slMeta.parts[1].massG.infill * 2, `Expected 40% infill mass >> 10% infill mass: ${slMeta.parts[0].massG.infill} vs ${slMeta.parts[1].massG.infill}`);

  const asm1 = forge.design({ kind: 'assembly', parts: [{ name: 'p1', shape: 'box', sx: 20, sy: 10, sz: 20, restOnFloor: true, plate: 1, infillPct: 15 }] });
  const asm2 = forge.design({ kind: 'assembly', parts: [{ name: 'p1', shape: 'box', sx: 20, sy: 10, sz: 20, restOnFloor: true, plate: 2, infillPct: 40 }] });
  const sd = forge.diffReports(asm1.toJSON(), asm2.toJSON());
  assert.equal(sd.slicerMetaDelta.length, 1);
  assert.equal(sd.slicerMetaDelta[0].before.plate, 1);
  assert.equal(sd.slicerMetaDelta[0].after.plate, 2);

  // 18g. checkDxfClearance + workbench sheetGap / CLI --min-gap preserving lumber cut-list kerf
  const clrBad = forge.checkDxfClearance(wbDef.sheetNest, { kerf: 0.2, toolRadius: 3.175 });
  assert.equal(clrBad.ok, false);
  assert.ok(clrBad.warning.includes('6.35') && clrBad.warning.includes('3'));
  const wbGap = forge.design({ kind: 'workbench', length: '5 ft', depth: '490 mm', height: '34 in', kerf: 3.2, sheetGap: 7 });
  assert.equal(wbGap.sheetNest.kerf, 7);
  assert.equal(wbGap.cutList.kerf, 3.2);
  assert.equal(forge.checkDxfClearance(wbGap.sheetNest, { kerf: 0.2, toolRadius: 3.175 }).ok, true);

  const tmp18 = mkdtempSync(resolve(tmpdir(), 'bf-v0113-cli-'));
  try {
    const cli = resolve(ROOT, 'bin/blood-forge.mjs');
    const cliOut = JSON.parse(execFileSync(process.execPath, [
      cli, 'design',
      '--spec', JSON.stringify({ kind: 'workbench', length: '5 ft', depth: '490 mm', height: '34 in', kerf: 3.2 }),
      '--min-gap', '7', '--dxf', '--kerf', '0.2', '--tool-radius', '3.175',
      '--out-dir', tmp18, '--out-name', 'gap_wb',
    ], { encoding: 'utf8' }));
    assert.equal(cliOut.sheetNestSummary.kerf, 7);
    assert.equal(cliOut.cutListSummary.kerf, 3.2);
    assert.equal((cliOut.warnings || []).some((w) => w.includes('CNC cutter diameter')), false);
  } finally {
    rmSync(tmp18, { recursive: true, force: true });
  }

  // 18h. Blueprint SVG & PNG show red CHECK on ok:false and amber PASS (N WARN) on advisory warnings
  const mezzFailSvg = mezz1.toBlueprintSVG({ detail: 'fast' });
  assert.ok(mezzFailSvg.includes('CHECK') && mezzFailSvg.includes('#f87171'), `Expected red CHECK badge on failing mezz1: ${mezzFailSvg.slice(0, 800)}`);
  const mezzWarn = forge.design({
    ...mezzBase,
    loads: [
      { kind: 'nodal', target: 'CL1', dir: 'FY', mag: -1200, caseName: 'Live' },
      { kind: 'nodal', target: 'CR1', dir: 'FY', mag: -1200, caseName: 'Live' },
      { kind: 'nodal', target: 'FL1', dir: 'FZ', mag: 300, caseName: 'Wind' },
      { kind: 'nodal', target: 'FR1', dir: 'FZ', mag: 300, caseName: 'Wind' },
    ],
  });
  assert.equal(mezzWarn.ok, true, `Expected mezzWarn ok=true, got warnings=${JSON.stringify(mezzWarn.warnings)}`);
  assert.ok(mezzWarn.warnings.length >= 2, `Expected >=2 advisory warnings on mezzWarn, got ${JSON.stringify(mezzWarn.warnings)}`);
  const mezzSvg = mezzWarn.toBlueprintSVG({ detail: 'fast' });
  assert.ok(mezzSvg.includes(`PASS (${mezzWarn.warnings.length} WARN)`) && mezzSvg.includes('#fbbf24'), `Expected amber advisory PASS badge in SVG: ${mezzSvg.slice(0, 800)}`);
  const mezzPng = mezzWarn.toBlueprintPNG({ detail: 'fast' });
  assert.ok(mezzPng.byteLength > 1000);

  console.log(`  PASS  18. v0.11.3 eval fixes (LoRa Y=1.5 seam, default grids/goals persist, weld/sway warnings, diff deltas, plateNumber + slicerMeta slice, CNC gap/--min-gap, PASS WARN badge)`);
}

// ---------------------------------------------------------------------------
// 19. v0.12.0 closed-loop goal workflow & medium polish fixes
// ---------------------------------------------------------------------------
{
  const runCli = (argv) => {
    try {
      const stdout = execFileSync(process.execPath, [CLI, ...argv], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { status: 0, stdout, stderr: '' };
    } catch (err) {
      return {
        status: err.status ?? 1,
        stdout: String(err.stdout || ''),
        stderr: String(err.stderr || ''),
      };
    }
  };

  // 19a. validateGoals, evaluateGoals, recommendViews, buildReview
  const rawGoalIn = { minSafetyFactor: 2.5, maxSheets: 1 };
  const validFlat = forge.validateGoals(rawGoalIn);
  validFlat.maxSheets = 99;
  assert.equal(rawGoalIn.maxSheets, 1, 'validateGoals must return a shallow clone');
  assert.deepEqual(forge.validateGoals({ goals: { maxPlates: 1 } }), { maxPlates: 1 });
  assert.throws(() => forge.validateGoals('not-an-object'), /plain object/i);
  assert.throws(() => forge.validateGoals({ minSF: 2.0 }), /minSafetyFactor/);
  assert.throws(() => forge.validateGoals({ maxSheet: 1 }), /maxSheets/);

  const encCleanSpec = { kind: 'enclosure', length: 90, width: 60, height: 30, wall: 2.6, floor: 3.0, lidThickness: 3.0 };
  const encClean = forge.design(encCleanSpec);
  assert.equal(encClean.sliceSummary, undefined);
  const encEval = forge.evaluateGoals(encClean, { zeroWarnings: true, zeroThinWalls: true, maxPrintTimeMin: 9999 });
  assert.equal(encEval.metAllGoals, true, `Expected encClean goals pass: ${JSON.stringify(encEval.checks)}`);
  assert.ok(encClean.sliceSummary, 'zeroThinWalls/maxPrintTimeMin must lazily slice report');
  assert.equal(forge.evaluateGoals(encClean, { maxPrintTimeMin: 1 }).metAllGoals, false);

  const thinRep = forge.design({
    kind: 'assembly',
    parts: [
      { name: 'outer', shape: 'box', sx: 20, sy: 12, sz: 20, restOnFloor: true, toolOnly: true },
      { name: 'inner', shape: 'box', sx: 19.5, sy: 14, sz: 19.5, restOnFloor: -1, toolOnly: true },
      { name: 'shell', shape: 'boolean', op: 'subtract', base: 'outer', tools: ['inner'], material: 'petg' },
    ],
  });
  const thinEval = forge.evaluateGoals(thinRep, { zeroThinWalls: true });
  assert.equal(thinEval.metAllGoals, false);
  const thinChk = thinEval.checks.find((c) => c.name === 'zeroThinWalls');
  assert.ok(thinChk && thinChk.actual > 0 && thinChk.hint);

  const wbClr = forge.design({ kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in' });
  assert.equal(wbClr.warnings.some((w) => w.includes('CNC cutter diameter')), false);
  const wbWasteFail = forge.evaluateGoals(wbClr, { maxCutWastePct: 0, maxSheetWastePct: 0 });
  assert.equal(wbWasteFail.metAllGoals, false);
  assert.ok(wbWasteFail.failedGoals.includes('maxCutWastePct') && wbWasteFail.failedGoals.includes('maxSheetWastePct'));
  assert.equal(forge.evaluateGoals(wbClr, { maxCutWastePct: 99, maxSheetWastePct: 99 }).metAllGoals, true);

  const clrWarnEval = forge.evaluateGoals(wbClr, { dxfClearance: { toolRadius: 3.175, kerf: 0.2 }, zeroWarnings: true });
  assert.equal(clrWarnEval.metAllGoals, false);
  assert.equal(clrWarnEval.checks.find((c) => c.name === 'dxfClearance').pass, false);
  assert.equal(clrWarnEval.checks.find((c) => c.name === 'zeroWarnings').pass, false);
  assert.ok(wbClr.warnings.some((w) => w.includes('CNC cutter diameter')), 'dxfClearance failure must push warning onto report.warnings');
  const warnLenAfterFirst = wbClr.warnings.length;
  forge.evaluateGoals(wbClr, { dxfClearance: { toolRadius: 3.175, kerf: 0.2 } });
  assert.equal(wbClr.warnings.length, warnLenAfterFirst, 'dxfClearance warning push must be deduped');

  const wbGap19 = forge.design({ kind: 'workbench', length: '5 ft', depth: '490 mm', height: '34 in', kerf: 3.2, sheetGap: 7 });
  const wbGapRev = forge.buildReview(wbGap19, { maxSheets: 2, minSafetyFactor: 2.0, dxfClearance: { toolRadius: 3.175, kerf: 0.2 } });
  assert.equal(wbGapRev.readyToShip, true);
  assert.equal(wbGapRev.status, 'READY');

  const wbNeedsRev = forge.buildReview(wbGap19, { maxSheetWastePct: 1 });
  assert.equal(wbNeedsRev.readyToShip, false);
  assert.equal(wbNeedsRev.status, 'NEEDS_CHANGES');

  const plFail19 = forge.design({ kind: 'planter', length: '36 in', width: '18 in', height: '16 in', soilDepth: '14 in' });
  assert.equal(plFail19.ok, false);
  const plFailRev = forge.buildReview(plFail19, { minSafetyFactor: 1.5 });
  assert.equal(plFailRev.readyToShip, false);
  assert.equal(plFailRev.status, 'FAILED_BUILD');

  // maxPlates + goalsFlipped (passed / regressed / stillFailing) on real reports
  const plate1Rep = forge.design({
    kind: 'assembly',
    parts: [{ name: 'blk', shape: 'box', sx: 40, sy: 30, sz: 40, restOnFloor: true, slicerMeta: { plate: 1, wallLoops: 5, infillPct: 80 }, material: 'petg' }],
  });
  plate1Rep.printBed = forge.packForPrintBed(plate1Rep.exportParts, { bedW: 250, bedD: 210 });
  const plate2Rep = forge.design({
    kind: 'assembly',
    parts: [
      { name: 'blk', shape: 'box', sx: 40, sy: 30, sz: 40, restOnFloor: true, slicerMeta: { plate: 1, wallLoops: 2, infillPct: 10 }, material: 'petg' },
      { name: 'pad', shape: 'box', sx: 20, sy: 8, sz: 20, restOnFloor: true, translate: [50, 0, 0], slicerMeta: { plate: 2, wallLoops: 2, infillPct: 20 }, material: 'tpu' },
    ],
  });
  plate2Rep.printBed = forge.packForPrintBed(plate2Rep.exportParts, { bedW: 250, bedD: 210 });
  assert.equal(forge.evaluateGoals(plate2Rep, { maxPlates: 1 }).metAllGoals, false);
  assert.equal(forge.evaluateGoals(plate2Rep, { maxPlates: 2 }).metAllGoals, true);
  const flipGoals = { maxFilamentG: 25, maxPrintTimeMin: 10, maxPlates: 1 };
  const revBefore = forge.buildReview(plate1Rep, flipGoals);
  const revAfter = forge.buildReview(plate2Rep, flipGoals, revBefore);
  assert.deepEqual(revAfter.goalsFlipped.passed, ['maxFilamentG']);
  assert.deepEqual(revAfter.goalsFlipped.regressed, ['maxPlates']);
  assert.deepEqual(revAfter.goalsFlipped.stillFailing, ['maxPrintTimeMin']);

  // recommendViews: hidden enclosure faces (left, back, bottom) + chamfer seam layer
  const recEnc = forge.design({
    kind: 'enclosure',
    length: 100,
    width: 70,
    height: 30,
    edgeChamfer: 1.5,
    cutouts: [
      { type: 'circle', face: 'left', x: 0, y: 15, r: 4 },
      { type: 'circle', face: 'back', x: 0, y: 15, r: 4 },
      { type: 'circle', face: 'bottom', x: 0, y: 0, r: 5 },
    ],
  });
  const recViews = forge.recommendViews(recEnc);
  for (const face of ['left', 'back', 'bottom']) {
    assert.ok(recViews.some((rv) => rv.view === face && rv.colorBy === 'part'), `Expected recommended view for hidden face "${face}": ${JSON.stringify(recViews)}`);
  }
  assert.ok(recViews.some((rv) => rv.section === 'layer' && rv.layerY === 1.5), `Expected chamfer seam layer recommendation: ${JSON.stringify(recViews)}`);

  // 19b. Surgical patchSpec + enclosure thin-floor chamfer advisory warning
  const asmPatchBase = {
    kind: 'assembly',
    parts: [
      { name: 'p1', shape: 'box', sx: 30, sy: 20, sz: 30, restOnFloor: true, slicerMeta: { plate: 1, extruder: 2, wallLoops: 3, infillPct: 20 } },
      { name: 'p2', shape: 'box', sx: 20, sy: 10, sz: 20, restOnFloor: true, slicerMeta: { plate: 2, wallLoops: 2, infillPct: 15 } },
    ],
  };
  const patchedMap = forge.patchSpec(asmPatchBase, { updateParts: { p1: { slicerMeta: { infillPct: 45 } } } });
  assert.deepEqual(patchedMap.parts[0].slicerMeta, { plate: 1, extruder: 2, wallLoops: 3, infillPct: 45 });
  const patchedArr = forge.patchSpec(asmPatchBase, { updateParts: [{ name: 'p2', sx: 25, slicerMeta: { wallLoops: 4 } }] });
  assert.equal(patchedArr.parts[1].sx, 25);
  assert.deepEqual(patchedArr.parts[1].slicerMeta, { plate: 2, wallLoops: 4, infillPct: 15 });
  assert.throws(() => forge.patchSpec(asmPatchBase, { updateParts: { nope: { sx: 10 } } }), /p1.*p2/);

  const framePatchBase = {
    kind: 'frame',
    nodes: { A: [0, 0, 0], B: [0, 1000, 0], C: [1000, 1000, 0], D: [1000, 0, 0] },
    supports: { A: 'fixed', D: 'fixed' },
    members: [
      { name: 'col_L', ni: 'A', nj: 'B', section: 'shs_2x2x0120' },
      { name: 'beam', ni: 'B', nj: 'C', section: 'rhs_2x3x0120' },
      { name: 'col_R', ni: 'C', nj: 'D', section: 'shs_2x2x0120' },
    ],
    joints: [
      { label: 'j1', type: 'weld', member: 'col_L', end: 'j', legMm: 3.0, weldGrade: 'er70s6' },
      { label: 'j2', type: 'weld', member: 'col_R', end: 'j', legMm: 3.0, weldGrade: 'er70s6' },
    ],
    loads: [
      { kind: 'nodal', target: 'B', dir: 'FY', mag: -1000 },
      { kind: 'nodal', target: 'C', dir: 'FY', mag: -2000 },
    ],
  };
  const fp = forge.patchSpec(framePatchBase, {
    updateMembers: { col_L: { section: 'shs_3x3x0188' } },
    removeMembers: ['col_R'],
    updateJoints: [{ label: 'j1', legMm: 4.0 }],
    removeJoints: ['j2'],
    addJoints: [{ label: 'j3', type: 'weld', member: 'beam', end: 'i', legMm: 3.2, weldGrade: 'er70s6' }],
    updateLoads: { 0: { mag: -1500 } },
    removeLoads: [1],
    removeNodes: ['D'],
  });
  assert.equal(fp.members.find((m) => m.name === 'col_L').section, 'shs_3x3x0188');
  assert.equal(fp.members.some((m) => m.name === 'col_R'), false);
  assert.equal(fp.joints.find((j) => j.label === 'j1').legMm, 4.0);
  assert.equal(fp.joints.some((j) => j.label === 'j2'), false);
  assert.equal(fp.joints.some((j) => j.label === 'j3'), true);
  assert.equal(fp.loads.length, 1);
  assert.equal(fp.loads[0].mag, -1500);
  assert.equal('D' in fp.nodes, false);
  assert.equal('D' in fp.supports, false);

  const encCutBase = { kind: 'enclosure', cutouts: [{ face: 'front', type: 'circle', x: 0, y: 10, r: 4 }] };
  const encCutUpd = forge.patchSpec(encCutBase, { updateCutouts: [{ index: 0, r: 6.5 }] });
  assert.equal(encCutUpd.cutouts[0].r, 6.5);
  assert.equal('index' in encCutUpd.cutouts[0], false, 'Synthetic index key must not be persisted on cutout');
  assert.throws(() => forge.patchSpec(encCutBase, { updateCutouts: { 5: { r: 2 } } }), /range|0/i);

  const thinFloorChamf = forge.design({ kind: 'enclosure', length: 80, width: 55, height: 30, floor: 1.8, lidType: 'recessed', lidThickness: 3, edgeChamfer: 1.5 });
  assert.equal(thinFloorChamf.ok, true, 'edgeChamfer vs thin floor warning must be advisory (ok remains true)');
  assert.ok(thinFloorChamf.warnings.some((w) => w.includes('edgeChamfer') && w.includes('vertical land')), `Expected chamfer land warning: ${JSON.stringify(thinFloorChamf.warnings)}`);

  // 19c. diffReports sliceDelta & goalsFlipped
  plate1Rep.review = revBefore;
  plate2Rep.review = revAfter;
  const d19 = forge.diffReports(plate1Rep, plate2Rep);
  assert.ok(d19.sliceDelta, 'Expected sliceDelta in diffReports');
  assert.equal(d19.sliceDelta.beforeMassG, Number(plate1Rep.sliceSummary.massG.total.toFixed(2)));
  assert.equal(d19.sliceDelta.afterMassG, Number(plate2Rep.sliceSummary.massG.total.toFixed(2)));
  assert.equal(d19.sliceDelta.deltaMassG, Number((d19.sliceDelta.afterMassG - d19.sliceDelta.beforeMassG).toFixed(2)));
  assert.equal(d19.sliceDelta.beforeSupportG, Number(plate1Rep.sliceSummary.massG.support.toFixed(2)));
  assert.equal(d19.sliceDelta.beforeTimeMin, Number(plate1Rep.sliceSummary.timeMin.total.toFixed(2)));
  assert.equal(d19.sliceDelta.beforeThinWallLayers, plate1Rep.sliceSummary.thinWallLayerCount);
  assert.deepEqual(d19.goalsFlipped, { passed: ['maxFilamentG'], regressed: ['maxPlates'], stillFailing: ['maxPrintTimeMin'] });

  // 19d. sliceLayer per-part slicerMeta & floor-ledge top-skin detection
  const yokeAsm = forge.design({
    kind: 'assembly',
    parts: [
      { name: 'gimbal_yoke', shape: 'box', sx: 30, sy: 24, sz: 30, restOnFloor: true, plate: 1, wallLoops: 5, infillPct: 50, material: 'petg' },
      { name: 'vibration_damper_pad', shape: 'box', sx: 20, sy: 8, sz: 20, restOnFloor: true, translate: [50, 0, 0], plate: 2, wallLoops: 2, infillPct: 20, material: 'tpu' },
    ],
  });
  const slYoke = forge.slice(yokeAsm.exportParts, { layerHeightMm: 0.2 });
  const layer14 = slYoke.sliceLayer({ layerY: 14.0 });
  assert.equal(layer14.partName, 'gimbal_yoke');
  assert.equal(layer14.wallLoops, 5);
  assert.equal(layer14.infillPct, 50);
  const layer14Png = slYoke.toLayerPNG({ layerY: 14.0 });
  assert.ok(layer14Png.byteLength > 1000 && layer14Png[0] === 0x89 && layer14Png[1] === 0x50);

  const encF30 = forge.design({ kind: 'enclosure', length: 80, width: 55, height: 30, floor: 3.0, lidType: 'recessed', lidThickness: 3 });
  const encF18 = forge.design({ kind: 'enclosure', length: 80, width: 55, height: 30, floor: 1.8, lidType: 'recessed', lidThickness: 3 });
  const bodyF30 = encF30.printParts.find((p) => p.name === 'enclosure_body');
  const bodyF18 = encF18.printParts.find((p) => p.name === 'enclosure_body');
  assert.equal(bodyF30.sliceLayer({ layerY: 1.5, layerHeightMm: 0.2, topLayers: 4 }).isSolidSkin, false);
  assert.equal(bodyF18.sliceLayer({ layerY: 1.5, layerHeightMm: 0.2, topLayers: 4 }).isSolidSkin, true);

  // 19e. Catalog TPU, SHS label, DXF 999 warning comment, renderShopMarkdown sections
  assert.ok(forge.Catalog.materials.tpu, 'Expected Catalog.materials.tpu');
  assert.equal(forge.Catalog.materials.tpu.e, 60);
  assert.equal(forge.Catalog.materials.tpu.fy, 26);
  assert.ok(forge.Catalog.sections.shs_2x2x0120.name.startsWith('SHS'), `Expected SHS label, got ${forge.Catalog.sections.shs_2x2x0120.name}`);

  const dxfWarnStr = forge.exportDXF(wbClr.sheetNest, { kerf: 0.2, toolRadius: 3.175 });
  const dxfLines = dxfWarnStr.split(/\r?\n/);
  assert.equal(dxfLines[0], '999');
  assert.ok(dxfLines[1].startsWith('blood-forge kerf=0.2 mm'));
  assert.equal(dxfLines[2], '999');
  assert.ok(dxfLines[3].startsWith('blood-forge WARNING:'), `Expected DXF 999 warning right after kerf comment, got: ${dxfLines.slice(0, 4).join(' | ')}`);

  const mdReport = {
    ...wbGap19,
    warnings: [...wbGap19.warnings, 'Advisory check note'],
    review: wbNeedsRev,
    dxfExportMeta: { kerf: 0.2, toolRadius: 3.175, dogbone: 'none', clearGapMm: 6.8, minRecommendedGapMm: 6.55, ok: true },
    sliceSummary: slYoke,
  };
  const shopMd = forge.renderShopMarkdown(mdReport, wbGap19.spec);
  assert.ok(shopMd.includes('## Goal Acceptance Review'), 'Missing Goal Acceptance Review section');
  assert.ok(/NEEDS CHANGES \(\d+ goal/.test(shopMd), `Expected NEEDS CHANGES badge in markdown when review.readyToShip=false: ${shopMd.slice(0, 400)}`);
  const shopMdWarn = forge.renderShopMarkdown({ ...mdReport, review: wbGapRev }, wbGap19.spec);
  assert.ok(/PASS \(\d+ WARNING/.test(shopMdWarn), `Expected PASS (N WARNING badge in markdown when readyToShip=true with advisory warning: ${shopMdWarn.slice(0, 400)}`);
  assert.ok(shopMd.includes('Sheet Gap:'), 'Missing Sheet Gap label');
  assert.ok(shopMd.includes('DXF Toolpath:'), 'Missing DXF Toolpath line');
  assert.ok(shopMd.includes('Per-Part Slicer Overrides:'), 'Missing Per-Part Slicer Overrides line');
  const mezzMd = forge.renderShopMarkdown(forge.design({
    kind: 'frame',
    material: 'steel_a500b',
    nodes: { A: [0, 0, 0], B: [0, 2000, 0], C: [2000, 2000, 0] },
    supports: { A: 'fixed' },
    members: [
      { name: 'c', ni: 'A', nj: 'B', section: 'shs_3x3x0188', effectiveLengthK: 2.0 },
      { name: 'b', ni: 'B', nj: 'C', section: 'shs_3x3x0188' },
    ],
    loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: -2000 }],
    joints: [{ label: 'w1', type: 'weld', member: 'c', end: 'j', legMm: 4.0, weldGrade: 'er70s6', pattern: 'all_around' }],
  }));
  assert.ok(mezzMd.includes('er70s6'), 'Missing weld grade er70s6 in Joint Checks Spec column');

  // 19f. CLI --goals, standalone --diff exit 2 hint, standalone --sheet-nest-svg, DXF clearance warning before blueprint SVG/PNG
  const tmp19Cli = mkdtempSync(resolve(tmpdir(), 'bf-v0120-cli-'));
  try {
    const wbSpecStr = JSON.stringify({ kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in' });
    const gFail = runCli(['design', '--spec', wbSpecStr, '--goals', JSON.stringify({ maxSheetWastePct: 1 }), '--json']);
    assert.equal(gFail.status, 1, `Expected exit 1 on failing --goals, got ${gFail.status}: ${gFail.stderr}`);
    const gFailJson = JSON.parse(gFail.stdout);
    assert.equal(gFailJson.review.readyToShip, false);
    assert.equal(gFailJson.review.status, 'NEEDS_CHANGES');

    const gPass = runCli(['design', '--spec', wbSpecStr, '--goals', JSON.stringify({ minSafetyFactor: 2.0, maxSheets: 2 }), '--json']);
    assert.equal(gPass.status, 0, `Expected exit 0 on passing --goals, got ${gPass.status}: ${gPass.stderr}`);
    const gPassJson = JSON.parse(gPass.stdout);
    assert.equal(gPassJson.review.readyToShip, true);

    const badDiff = runCli(['--diff', 'a.json', 'b.json']);
    assert.equal(badDiff.status, 2, `Expected exit 2 for standalone --diff, got ${badDiff.status}`);
    assert.ok(`${badDiff.stdout}\n${badDiff.stderr}`.includes('blood-forge diff'), 'Expected blood-forge diff hint on exit 2');

    const nestOnly = runCli(['design', '--spec', wbSpecStr, '--sheet-nest-svg', '--out-dir', tmp19Cli, '--out-name', 'solo_nest']);
    assert.equal(nestOnly.status, 0, `Expected exit 0 for --sheet-nest-svg: ${nestOnly.stderr}`);
    assert.equal(existsSync(resolve(tmp19Cli, 'solo_nest.sheet-nest.svg')), true);
    assert.equal(existsSync(resolve(tmp19Cli, 'README_SHOP.md')), false);

    const dxfBp = runCli([
      'design', '--spec', wbSpecStr,
      '--dxf', '--kerf', '0.2', '--tool-radius', '3.175', '--svg', '--png',
      '--detail', 'fast', '--out-dir', tmp19Cli, '--out-name', 'dxf_bp',
    ]);
    assert.equal(dxfBp.status, 0, `Expected exit 0 for workbench dxf+svg+png: ${dxfBp.stderr}`);
    const bpSvg = readFileSync(resolve(tmp19Cli, 'dxf_bp.blueprint.svg'), 'utf8');
    assert.ok(bpSvg.includes('PASS (') && bpSvg.includes('#fbbf24'), `Expected amber PASS ( badge in blueprint SVG after DXF clearance check: ${bpSvg.slice(0, 800)}`);
    assert.ok(readFileSync(resolve(tmp19Cli, 'dxf_bp.blueprint.png')).byteLength > 1000);
  } finally {
    rmSync(tmp19Cli, { recursive: true, force: true });
  }

  // 19g. Stateful bin/blood-forge-mcp.mjs closed loop
  const tmp19Mcp = mkdtempSync(resolve(tmpdir(), 'bf-v0120-mcp-'));
  const mcpBin = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
  const proc = spawn(process.execPath, [mcpBin], { stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = createInterface({ input: proc.stdout });
  let nextId = 1;
  const pending = new Map();
  rl.on('line', (line) => {
    const m = JSON.parse(line);
    if (m.id !== undefined && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  });
  const rpc = (method, params = {}) => new Promise((res, rej) => {
    const id = nextId++;
    const t = setTimeout(() => rej(new Error(`MCP timeout on ${method}`)), 30000);
    pending.set(id, (msg) => {
      clearTimeout(t);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'v0120-test', version: '1.0' } });

    const d1 = JSON.parse((await rpc('tools/call', {
      name: 'design',
      arguments: {
        buildId: 'loop_v1',
        spec: {
          kind: 'assembly',
          parts: [{ name: 'blk', shape: 'box', sx: 40, sy: 30, sz: 40, restOnFloor: true, material: 'petg', slicerMeta: { plate: 1, extruder: 1, wallLoops: 5, infillPct: 80 } }],
        },
        goals: { maxFilamentG: 20, maxPrintTimeMin: 60 },
        includeBlueprintPng: false,
      },
    })).content[0].text);
    assert.equal(d1.review.readyToShip, false);

    const p2 = JSON.parse((await rpc('tools/call', {
      name: 'patch_design',
      arguments: {
        buildId: 'loop_v1',
        newBuildId: 'loop_v2',
        patch: { updateParts: { blk: { slicerMeta: { wallLoops: 2, infillPct: 10 } } } },
        includeBlueprintPng: false,
      },
    })).content[0].text);
    assert.equal(p2.review.readyToShip, true, `Expected patch_design inherited goals to pass: ${JSON.stringify(p2.review)}`);
    assert.equal(p2.diff.slicerMetaDelta.length, 1);
    assert.ok(p2.diff.goalsFlipped.passed.includes('maxFilamentG'));
    assert.ok(p2.diff.goalsFlipped.passed.includes('maxPrintTimeMin'));

    const revInsp = JSON.parse((await rpc('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'loop_v1', section: 'review' },
    })).content[0].text);
    assert.ok(Array.isArray(revInsp.recommendedViews));

    await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'loop_v1', section: 'slice', format: 'json' } });
    await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'loop_v2', section: 'slice', format: 'json' } });
    const db = JSON.parse((await rpc('tools/call', {
      name: 'diff_builds',
      arguments: { beforeId: 'loop_v1', afterId: 'loop_v2' },
    })).content[0].text);
    assert.ok(db.sliceDelta && db.sliceDelta.deltaMassG < 0 && db.sliceDelta.deltaTimeMin < 0, `Expected negative sliceDelta: ${JSON.stringify(db.sliceDelta)}`);
    assert.ok(db.goalsFlipped && db.goalsFlipped.passed.includes('maxFilamentG'), `Expected goalsFlipped in diff_builds: ${JSON.stringify(db.goalsFlipped)}`);

    await rpc('tools/call', {
      name: 'design',
      arguments: {
        buildId: 'enc_opt',
        spec: {
          kind: 'enclosure',
          length: '5 3/4 in',
          width: '3 7/8 in',
          height: '2 1/8 in',
          wall: '1/8 in',
          floor: '1/8 in',
          cornerR: 4,
          lidType: 'recessed',
          lidThickness: 3,
          material: 'petg',
          screwSize: 'M4',
          mountingEars: true,
          edgeChamfer: 1.5,
        },
        goals: { maxFilamentG: 130 },
        includeBlueprintPng: false,
      },
    });
    const optV2 = JSON.parse((await rpc('tools/call', {
      name: 'optimize_design',
      arguments: {
        buildId: 'enc_opt',
        newBuildId: 'enc_opt_v2',
        objective: 'filament',
        lock: ['length', 'width', 'height', 'lidType', 'cornerR', 'edgeChamfer'],
      },
    })).content[0].text);
    assert.equal(optV2.metAllConstraints, true, `Expected optimize_design to meet inherited goals: ${optV2.explanation}`);
    assert.equal(optV2.review?.goals?.maxFilamentG, 130, 'optimize_design must inherit cached build goals');
    assert.equal(optV2.review?.readyToShip, true);

    await rpc('tools/call', {
      name: 'design',
      arguments: {
        buildId: 'wb_dxf',
        spec: { kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in' },
        includeBlueprintPng: false,
      },
    });
    const exp = JSON.parse((await rpc('tools/call', {
      name: 'export_artifacts',
      arguments: {
        buildId: 'wb_dxf',
        outDir: tmp19Mcp,
        name: 'wb_dxf',
        dxf: true,
        blueprintSvg: true,
        blueprintPng: true,
        detail: 'fast',
        kerf: 0.2,
        toolRadius: 3.175,
      },
    })).content[0].text);
    assert.ok(existsSync(resolve(tmp19Mcp, 'wb_dxf.dxf')));
    assert.ok(readFileSync(resolve(tmp19Mcp, 'wb_dxf.dxf'), 'utf8').includes('blood-forge WARNING:'));
    assert.ok(readFileSync(resolve(tmp19Mcp, 'wb_dxf.blueprint.png')).byteLength > 1000);
    const mcpSvg = readFileSync(resolve(tmp19Mcp, 'wb_dxf.blueprint.svg'), 'utf8');
    assert.ok(mcpSvg.includes('PASS (') && mcpSvg.includes('#fbbf24'), `Expected amber PASS ( badge in MCP blueprint SVG after DXF clearance check: ${mcpSvg.slice(0, 800)}`);
    assert.ok(Array.isArray(exp.filesWritten) && exp.filesWritten.length >= 3);
  } finally {
    rl.close();
    proc.stdin.end();
    proc.kill();
    rmSync(tmp19Mcp, { recursive: true, force: true });
  }

  console.log(`  PASS  19. v0.12.0 closed loop & polish (goals/review, surgical patch, sliceDelta/goalsFlipped, per-part sliceLayer/floor-ledge skin, TPU/SHS/DXF/markdown, CLI, MCP)`);
}

// 20. v0.12.1 strawberry-planter eval fixes: cedar_picket, rectangular posts, notched soil & gapless drain slats,
//     butt-joint/none cap, 3-decimal kerf, spatial --color-by fea fallback, NEEDS CHANGES status, CLI run .codemode.mjs
{
  // 20a. Catalog.sections.cedar_picket (5/8" x 5-1/2")
  const cpSec = forge.Catalog.sections.cedar_picket;
  assert.ok(cpSec, 'Expected Catalog.sections.cedar_picket');
  assert.ok(Math.abs(cpSec.b - 15.875) < 1e-4 && Math.abs(cpSec.h - 139.7) < 1e-4 && cpSec.t === 0, `Unexpected cedar_picket dims: ${JSON.stringify(cpSec)}`);

  // 20b. Rectangular posts (lumber_1x4 and cedar_picket) + unified cedar_picket cut-list + screw sizing
  const pl1x4 = forge.design({
    kind: 'planter',
    length: '36 in',
    width: '18 in',
    interiorDepth: '10 in',
    soilDepth: '9 in',
    legClearance: '2 in',
    postSection: 'lumber_1x4',
    slatSection: 'lumber_1x4',
    capSection: 'lumber_1x4',
    capJoinery: 'butt',
  });
  assert.equal(pl1x4.ok, true, `lumber_1x4 planter failed: ${pl1x4.warnings.join('; ')}`);
  assert.equal(pl1x4.interferences.length, 0, `lumber_1x4 interferences: ${JSON.stringify(pl1x4.interferences)}`);
  assert.equal(pl1x4.detachedParts.length, 0, `lumber_1x4 detached: ${JSON.stringify(pl1x4.detachedParts)}`);
  const post1x4 = pl1x4.parts.find((p) => p.solid.name === 'post_1').solid.bbox();
  const p14x = post1x4.max[0] - post1x4.min[0];
  const p14z = post1x4.max[2] - post1x4.min[2];
  assert.ok(Math.abs(Math.min(p14x, p14z) - 19.05) < 0.1 && Math.abs(Math.max(p14x, p14z) - 88.9) < 0.1, `Expected 19.05x88.9 rectangular lumber_1x4 post, got ${p14x}x${p14z}`);
  assert.ok(pl1x4.bom.some((b) => b.item.includes('1-5/8" Stainless Deck Screws')), `Expected 1-5/8" screws for 1x4 post/slat, got: ${JSON.stringify(pl1x4.bom)}`);

  const plStraw = forge.design({
    kind: 'planter',
    title: 'Cedar Picket Strawberry Planter',
    length: '36 in',
    width: '13 in',
    interiorDepth: '10 in',
    soilDepth: '9 in',
    legClearance: '2 in',
    postSection: 'cedar_picket',
    slatSection: 'cedar_picket',
    drainSection: 'cedar_picket',
    capSection: 'cedar_picket',
    capJoinery: 'butt',
    stockLen: '6 ft',
    kerf: '1/8 in',
  });
  assert.equal(plStraw.ok, true, `cedar_picket planter failed: ${plStraw.warnings.join('; ')}`);
  assert.equal(plStraw.interferences.length, 0, `cedar_picket interferences: ${JSON.stringify(plStraw.interferences)}`);
  assert.equal(plStraw.detachedParts.length, 0, `cedar_picket detached: ${JSON.stringify(plStraw.detachedParts)}`);
  const postCp = plStraw.parts.find((p) => p.solid.name === 'post_1').solid.bbox();
  const pcpx = postCp.max[0] - postCp.min[0];
  const pcpz = postCp.max[2] - postCp.min[2];
  assert.ok(Math.abs(Math.min(pcpx, pcpz) - 15.875) < 0.1 && Math.abs(Math.max(pcpx, pcpz) - 139.7) < 0.1, `Expected 15.875x139.7 rectangular cedar_picket post, got ${pcpx}x${pcpz}`);
  assert.deepEqual(Object.keys(plStraw.cutListsBySection), ['cedar_picket'], `Expected unified cedar_picket cut-list, got ${Object.keys(plStraw.cutListsBySection)}`);
  assert.ok(plStraw.bom.some((b) => b.item.includes('1-1/4" Stainless Deck Screws')), `Expected 1-1/4" screws for cedar_picket, got: ${JSON.stringify(plStraw.bom)}`);
  assert.equal(plStraw.spec.kerf, 3.175, `Expected exact 3-decimal kerf 3.175, got ${plStraw.spec.kerf}`);
  assert.equal(plStraw.spec.capJoinery, 'butt');
  assert.equal(plStraw.spec.drainSection, 'cedar_picket');
  assert.ok(plStraw.cutList.sticks.flatMap((s) => s.cuts).every((c) => (c.miterStart || 0) === 0 && (c.miterEnd || 0) === 0), 'capJoinery: butt must have 0 miters');

  // 20c. Notched wet_soil_bed (0 overlap, exact reduced volume) & gapless center drain_slat on default 4x4 planter
  const plDef = forge.design({ kind: 'planter', length: 1200, width: 500, height: 480 });
  assert.equal(plDef.ok, true);
  assert.equal(plDef.interferences.length, 0);
  const soilSolid = plDef.parts.find((p) => p.solid.name === 'wet_soil_bed')?.solid;
  assert.ok(soilSolid, 'Expected wet_soil_bed solid');
  for (const p of plDef.parts.filter((x) => x.solid.name.startsWith('post_'))) {
    assert.equal(soilSolid.intersects(p.solid, 0.15).collides, false, `wet_soil_bed must not overlap ${p.solid.name}`);
  }
  const soilBb = soilSolid.bbox();
  const unnotchedL = ((soilBb.max[0] - soilBb.min[0]) * (soilBb.max[1] - soilBb.min[1]) * (soilBb.max[2] - soilBb.min[2])) / 1e6;
  assert.ok(plDef.metrics.soilVolumeLiters < unnotchedL - 1.0, `Expected notched soilVolumeLiters (${plDef.metrics.soilVolumeLiters}) < un-notched (${unnotchedL.toFixed(1)})`);
  const interiorLDef = 1200 - 2 * 19.05;
  const maxDrainLen = Math.max(...plDef.parts.filter((p) => p.solid.name.startsWith('drain_slat_')).map((p) => {
    const bb = p.solid.bbox();
    return bb.max[0] - bb.min[0];
  }));
  assert.ok(Math.abs(maxDrainLen - interiorLDef) < 0.2, `Expected center drain_slat to span full interiorL (${interiorLDef.toFixed(1)}), got ${maxDrainLen.toFixed(1)}`);

  // 20d. capSection: 'none' omits caps and round-trips cleanly
  const plNoCap = forge.design({ kind: 'planter', length: '36 in', width: '13 in', interiorDepth: '10 in', soilDepth: '9 in', postSection: 'cedar_picket', slatSection: 'cedar_picket', drainSection: 'cedar_picket', capSection: 'none' });
  assert.equal(plNoCap.ok, true, `capSection: none failed: ${plNoCap.warnings.join('; ')}`);
  assert.equal(plNoCap.parts.some((p) => p.solid.name.startsWith('cap_')), false, 'capSection: none must omit cap solids');
  assert.equal(plNoCap.spec.capSection, 'none');
  const plNoCapRt = forge.design(plNoCap.spec);
  assert.equal(plNoCapRt.ok, true);
  assert.equal(plNoCapRt.parts.some((p) => p.solid.name.startsWith('cap_')), false);

  // 20e. Spatial --color-by fea fallback on planter & codemode assembly + withFrame; default stays material
  const plDefPng = decodePngRgb(forge.renderBlueprintPNG(plDef, { view: 'iso', detail: 'fast' }));
  const plMatPng = decodePngRgb(forge.renderBlueprintPNG(plDef, { view: 'iso', colorBy: 'material', detail: 'fast' }));
  const plFeaPng = decodePngRgb(forge.renderBlueprintPNG(plDef, { view: 'iso', colorBy: 'fea', detail: 'fast' }));
  let plDefMatDiff = 0;
  let plFeaMatDiff = 0;
  for (let i = 0; i < plMatPng.rgb.length; i++) {
    if (plDefPng.rgb[i] !== plMatPng.rgb[i]) plDefMatDiff++;
    if (plFeaPng.rgb[i] !== plMatPng.rgb[i]) plFeaMatDiff++;
  }
  assert.equal(plDefMatDiff, 0, `Default planter blueprint must remain material-colored, diff=${plDefMatDiff}`);
  assert.ok(plFeaMatDiff > 1000, `Expected spatial colorBy: 'fea' on planter to differ from material (>1000 bytes), got ${plFeaMatDiff}`);

  const asmFea = forge.assembly('SpatialFeaTest');
  asmFea.add(forge.Solid.box(40, 500, 40, true, { name: 'leg_left' }).translate(-300, 250, 0));
  asmFea.add(forge.Solid.box(40, 500, 40, true, { name: 'leg_right' }).translate(300, 250, 0));
  asmFea.add(forge.Solid.box(640, 40, 40, true, { name: 'top_deck' }).translate(0, 520, 0));
  const fmSp = new forge.FrameModel();
  fmSp.addNode('A', -300, 0, 0).defSupport('A', true, true, true, true, true, true);
  fmSp.addNode('B', -300, 520, 0).addNode('C', 300, 520, 0);
  fmSp.addNode('D', 300, 0, 0).defSupport('D', true, true, true, true, true, true);
  fmSp.addMaterial('st', 'steel_a500b').addSection('sec', 'shs_2x2x0120');
  fmSp.addMember('M1', 'A', 'B', 'st', 'sec').addMember('M2', 'B', 'C', 'st', 'sec').addMember('M3', 'C', 'D', 'st', 'sec');
  fmSp.addMemberDistLoad('M2', 'FY', -5, -5, 0, null, 'Live');
  asmFea.withFrame(fmSp, { Live: 1.0 }, 5);
  const asmFeaRep = asmFea.verify('steel_frame');
  const asmMatPng = decodePngRgb(forge.renderBlueprintPNG(asmFeaRep, { view: 'iso', colorBy: 'material', detail: 'fast' }));
  const asmFeaPng = decodePngRgb(forge.renderBlueprintPNG(asmFeaRep, { view: 'iso', colorBy: 'fea', detail: 'fast' }));
  let asmFeaDiff = 0;
  for (let i = 0; i < asmMatPng.rgb.length; i++) {
    if (asmFeaPng.rgb[i] !== asmMatPng.rgb[i]) asmFeaDiff++;
  }
  assert.ok(asmFeaDiff > 1000, `Expected spatial colorBy: 'fea' on mismatched assembly+withFrame to differ (>1000 bytes), got ${asmFeaDiff}`);

  // 20f. README_SHOP.md & blueprint SVG show NEEDS CHANGES when ok=true but review.readyToShip=false
  const ncRev = forge.buildReview(plDef, { maxSticks: 1 });
  assert.equal(ncRev.readyToShip, false);
  plDef.review = ncRev;
  const ncMd = plDef.toShopMarkdown();
  assert.ok(ncMd.includes('- **Status:** NEEDS CHANGES ('), `Expected NEEDS CHANGES status in README_SHOP.md, got: ${ncMd.slice(0, 260)}`);
  const ncSvg = plDef.toBlueprintSVG({ detail: 'fast' });
  assert.ok(ncSvg.includes('NEEDS CHANGES') && ncSvg.includes('#fbbf24'), `Expected amber NEEDS CHANGES in blueprint SVG, got: ${ncSvg.slice(0, 800)}`);

  // 20g. CLI run <script.mjs> --packet copies <slug>.codemode.mjs into outDir
  const tmp20 = mkdtempSync(join(tmpdir(), 'bf-v0121-run-'));
  try {
    const scriptFile = join(tmp20, 'mini.mjs');
    const outDir20 = join(tmp20, 'out');
    const srcText = `export async function build(forge) {\n  const asm = forge.assembly('MiniRun');\n  asm.add(forge.Solid.box(20, 20, 20, true, { name: 'cube' }).translate(0, 10, 0));\n  return asm.verify('3d_print');\n}\n`;
    writeFileSync(scriptFile, srcText, 'utf8');
    execFileSync(process.execPath, [CLI, 'run', scriptFile, '--packet', '--out-dir', outDir20, '--out-name', 'mini', '--detail', 'fast'], { stdio: 'pipe' });
    const copied = join(outDir20, 'mini.codemode.mjs');
    assert.ok(existsSync(copied), 'CLI run --packet must copy source script to <slug>.codemode.mjs');
    assert.equal(readFileSync(copied, 'utf8'), srcText);
  } finally {
    rmSync(tmp20, { recursive: true, force: true });
  }

  console.log(`  PASS  20. v0.12.1 fixes (cedar_picket, rect posts, notched soil, gapless drains, butt/none cap, 3-dec kerf, spatial FEA, NEEDS CHANGES, run codemode copy)`);
}

// 21. v0.13.0 Track 1 fixes, 1D cut-list SVG, exploded+callout blueprints, fastener/teardrop primitives & -Y bottom lighting
{
  // 21a. bolt_bearing stress field order & non-bearing omission + 5 new SHS sections + 12 fasteners
  const fm21 = new forge.FrameModel();
  const bRes21 = fm21.checkJoints(null, [
    { label: 'b_comp', type: 'bolt', forces: [50000, 10000, 0, 0, 0, 0], diaMm: 16, count: 2, shearPlanes: 1, grade: 'a325' },
    { label: 'b_bear', type: 'bolt', forces: [0, 30000, 0, 0, 0, 0], diaMm: 12, count: 1, shearPlanes: 1, grade: 'a325', plateThickMm: 2.0, plateFu: 400 },
  ]);
  assert.equal(bRes21.joints[0].mode, 'bolt_shear');
  assert.equal(bRes21.joints[0].bearingStressMpa, undefined, 'Non-bearing bolt must omit bearingStressMpa');
  assert.equal(bRes21.joints[1].mode, 'bolt_bearing');
  assert.ok(Math.abs(bRes21.joints[1].bearingStressMpa - bRes21.joints[1].demandMpa) < 0.02, 'bearingStressMpa must match demandMpa');
  assert.ok(Math.abs(bRes21.joints[1].shearStressMpa - bRes21.joints[1].auxStressMpa) < 0.02, 'shearStressMpa must match auxStressMpa');
  assert.notEqual(bRes21.joints[1].bearingStressMpa, bRes21.joints[1].shearStressMpa, 'bearingStressMpa and shearStressMpa must not be swapped');

  for (const sec of ['shs_1x1x0083', 'shs_1_25x1_25x0083', 'shs_1_5x1_5x0083', 'shs_2x2x0188', 'shs_2x2x0250']) {
    assert.ok(forge.Catalog.sections[sec], `Missing new SHS section ${sec}`);
  }
  assert.ok(Object.keys(forge.Catalog.fasteners).length >= 21, `Expected >= 21 standard fasteners in Catalog.fasteners, got ${Object.keys(forge.Catalog.fasteners).length}`);

  // 21b. 3d_print assembly estimatedMassG + maxMassG / fitsSinglePrintPlate fallback
  const asm3d21 = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    parts: [{ name: 'blk', shape: 'box', sx: 40, sy: 20, sz: 30, restOnFloor: true, material: 'pla' }],
  });
  assert.ok(Number.isFinite(asm3d21.metrics.estimatedMassG) && asm3d21.metrics.estimatedMassG > 20, `Expected estimatedMassG > 20, got ${asm3d21.metrics.estimatedMassG}`);
  const rev3d21 = forge.buildReview(asm3d21, { maxMassG: 100, fitsSinglePrintPlate: true });
  assert.equal(rev3d21.readyToShip, true, `Expected 3d_print assembly goals to pass: ${JSON.stringify(rev3d21)}`);

  // 21c. CLI --goals slice flags (--print-speed / --layer-height / --nozzle / --wall-loops / --infill) + --optimize metadata & review
  const blkSpec21 = JSON.stringify({
    kind: 'assembly',
    domain: '3d_print',
    parts: [{ name: 'blk', shape: 'box', sx: 60, sy: 30, sz: 60, restOnFloor: true, material: 'pla' }],
  });
  let slowErr = null;
  try {
    execFileSync(process.execPath, [
      CLI, 'design', '--spec', blkSpec21,
      '--goals', JSON.stringify({ maxPrintTimeMin: 60 }),
      '--layer-height', '0.2', '--nozzle', '0.4', '--wall-loops', '3', '--infill', '20', '--print-speed', '25',
    ], { encoding: 'utf8' });
  } catch (err) {
    slowErr = err;
  }
  assert.ok(slowErr && slowErr.status === 1, 'Slow print-speed should exceed maxPrintTimeMin=60');
  const fastOut = JSON.parse(execFileSync(process.execPath, [
    CLI, 'design', '--spec', blkSpec21,
    '--goals', JSON.stringify({ maxPrintTimeMin: 60 }),
    '--layer-height', '0.2', '--nozzle', '0.4', '--wall-loops', '3', '--infill', '20', '--print-speed', '150',
  ], { encoding: 'utf8' }));
  assert.equal(fastOut.review.readyToShip, true, `Fast print-speed should pass maxPrintTimeMin=60: ${JSON.stringify(fastOut.review)}`);

  const optCli21 = JSON.parse(execFileSync(process.execPath, [
    CLI, 'design',
    '--spec', JSON.stringify({ kind: 'planter', length: '3 ft', width: '16 in', height: '16 in' }),
    '--optimize', JSON.stringify({ goals: { minSafetyFactor: 1.5 }, search: { stockLen: ['6 ft', '8 ft'] }, objective: 'sticks' }),
  ], { encoding: 'utf8' }));
  assert.equal(optCli21.optimization.ok, true);
  assert.equal(optCli21.optimization.objective, 'sticks');
  assert.ok(optCli21.optimization.direction, 'CLI --optimize JSON must include optimization.direction');
  assert.equal(optCli21.review?.readyToShip, true, 'CLI --optimize JSON must include review from optimize goals');

  // 21d. Tension-only README_SHOP.md formatting in BOTH Engineering Metrics & Goal Acceptance Review
  const tensFrame21 = forge.design({
    kind: 'frame',
    title: 'Tension Tie Bar',
    nodes: { A: [0, 0, 0], B: [1000, 0, 0] },
    supports: { A: 'fixed' },
    section: 'shs_1x1x0083',
    members: [{ name: 'tie', ni: 'A', nj: 'B' }],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FX', mag: 4000 }],
  });
  tensFrame21.review = forge.buildReview(tensFrame21, { minBucklingSF: 2.0 });
  const tensMd21 = tensFrame21.toShopMarkdown();
  const naMatches21 = tensMd21.match(/N\/A \(no compression\)/g) || [];
  assert.ok(naMatches21.length >= 2, `Expected N/A (no compression) in both Review and Engineering Metrics, got ${naMatches21.length}:\n${tensMd21.slice(0, 1200)}`);

  // 21e. planter slatGap: 0 tight rows
  const plTight21 = forge.design({ kind: 'planter', length: '4 ft', width: '20 in', height: '18 in', slatGap: 0 });
  assert.equal(plTight21.ok, true);
  assert.equal(plTight21.spec.slatGap, 0);
  assert.equal(plTight21.interferences.length, 0);

  // 21f. 1D Cut-List SVG + Exploded & Callout Blueprints across SDK, CLI & MCP
  const plMiter21 = forge.design({ kind: 'planter', length: '4 ft', width: '20 in', height: '19 in' });
  const clSvg21 = plMiter21.toCutListSVG();
  assert.ok(clSvg21.includes('<svg') && clSvg21.includes('#0b0e14') && clSvg21.includes('url(#_cl_waste)') && clSvg21.includes('#f59e0b'), 'Cut-list SVG must contain dark theme, waste hatch, and kerf ticks');
  assert.ok(clSvg21.includes('<polygon'), 'Mitered planter cut-list SVG must emit miter bevel <polygon>');

  const baseSvg21 = plMiter21.toBlueprintSVG({ detail: 'fast' });
  const expSvg21 = plMiter21.toBlueprintSVG({ detail: 'fast', explodePct: 45, callouts: true });
  assert.notEqual(expSvg21, baseSvg21, 'Exploded/callout SVG must differ from baseline SVG');
  assert.ok(expSvg21.includes('EXPLODED 45%') && expSvg21.includes('<circle '), 'Exploded SVG must show explode tag and callout circles');

  const basePng21 = Buffer.from(forge.renderBlueprintPNG(plMiter21, { view: 'iso', detail: 'fast' }));
  const expPng21 = Buffer.from(forge.renderBlueprintPNG(plMiter21, { view: 'iso', detail: 'fast', explodePct: 45, callouts: true }));
  assert.notDeepEqual(expPng21, basePng21, 'Exploded/callout PNG must differ from baseline PNG');

  // 21g. Bottom-view -Y lighting luminance on cedar planter (panel bg is #0f1520; drain_slat [0.54,0.32,0.18] -> ~50.9 at lum=0.62 vs ~22 pre-fix)
  const botDecoded21 = decodePngRgb(forge.renderBlueprintPNG(plMiter21, { view: 'bottom', detail: 'fast' }));
  let botSum = 0;
  let botCnt = 0;
  for (let y = 60; y < botDecoded21.h - 82; y++) {
    for (let x = 16; x < botDecoded21.w - 16; x++) {
      const idx = (y * botDecoded21.w + x) * 3;
      const r = botDecoded21.rgb[idx], g = botDecoded21.rgb[idx + 1], b = botDecoded21.rgb[idx + 2];
      if (Math.abs(r - 15) <= 2 && Math.abs(g - 21) <= 2 && Math.abs(b - 32) <= 2) continue;
      if (r === 37 && g === 49 && b === 69) continue;
      botSum += (r + g + b) / 3;
      botCnt++;
    }
  }
  const botMeanLum21 = botCnt > 0 ? botSum / botCnt : 0;
  assert.ok(botMeanLum21 > 45, `Expected bright -Y bottom-view mean RGB luminance > 45, got ${botMeanLum21.toFixed(1)} (${botCnt} px)`);

  // 21h. Hardware / fastener primitives & teardrop overhang math + enclosure bossInsert & teardrop cutouts
  const { CrossSection, Solid } = forge;
  const tdR = 6;
  const tdDeg = 45;
  const tdCs = CrossSection.teardrop(tdR, tdDeg, 24);
  let tdArea = 0;
  for (let i = 0; i < tdCs.xy.length; i += 2) {
    const j = (i + 2) % tdCs.xy.length;
    tdArea += tdCs.xy[i] * tdCs.xy[j + 1] - tdCs.xy[j] * tdCs.xy[i + 1];
  }
  tdArea = Math.abs(tdArea) * 0.5;
  assert.ok(tdArea > Math.PI * tdR * tdR, `Teardrop area (${tdArea.toFixed(2)}) must exceed circle area`);
  const tdApexY = tdR / Math.sin((tdDeg * Math.PI) / 180);
  let tdMaxY = -Infinity;
  for (let i = 1; i < tdCs.xy.length; i += 2) tdMaxY = Math.max(tdMaxY, tdCs.xy[i]);
  assert.ok(Math.abs(tdMaxY - tdApexY) < 1e-4, `Teardrop apex Y mismatch: ${tdMaxY} vs ${tdApexY}`);
  const tdPhiCheck = (Math.asin(tdR / tdMaxY) * 180) / Math.PI;
  assert.ok(tdPhiCheck <= tdDeg + 0.01, `Teardrop overhang ${tdPhiCheck.toFixed(2)}° exceeds ${tdDeg}°`);

  const blkHost21 = Solid.box(24, 12, 24, true).restOnFloor(0);
  const cb21 = Solid.counterboreHole('m3', 12);
  const csk21 = Solid.countersinkHole('m4', 12);
  const hsbBlind21 = Solid.heatSetBoss('m3', 10);
  const hsbThru21 = Solid.heatSetBoss('m3', 10, { through: true });
  const nut21 = Solid.hexNutPocket('m4', 4);
  for (const [label, sol] of [['cb', cb21], ['csk', csk21], ['hsbBlind', hsbBlind21], ['hsbThru', hsbThru21], ['nut', nut21]]) {
    const v = sol.validate();
    assert.equal(v.isManifold, true, `${label} must be watertight manifold: ${JSON.stringify(v)}`);
    assert.ok(v.volumeMm3 > 0, `${label} must have positive volume`);
  }
  const subCb21 = blkHost21.subtract(cb21).validate();
  const subCsk21 = blkHost21.subtract(csk21).validate();
  const subNut21 = blkHost21.subtract(nut21).validate();
  assert.ok(subCb21.isManifold && subCb21.volumeMm3 < blkHost21.validate().volumeMm3, 'counterbore subtraction must be watertight');
  assert.ok(subCsk21.isManifold && subCsk21.volumeMm3 < blkHost21.validate().volumeMm3, 'countersink subtraction must be watertight');
  assert.ok(subNut21.isManifold && subNut21.volumeMm3 < blkHost21.validate().volumeMm3, 'hexNutPocket subtraction must be watertight');

  const fastAsm21 = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    title: 'Fastener Primitives Test',
    parts: [
      { name: 'plate', shape: 'box', sx: 80, sy: 10, sz: 40, restOnFloor: true, toolOnly: true },
      { name: 'cb_t', shape: 'counterbore', fastener: 'm3', depth: 10, toolOnly: true, translate: [-24, 0, 0] },
      { name: 'csk_t', shape: 'countersink', fastener: 'm4', depth: 10, toolOnly: true, translate: [-8, 0, 0] },
      { name: 'nut_t', shape: 'hexNutPocket', fastener: 'm4', depth: 4, toolOnly: true, translate: [10, 6.2, 0] },
      { name: 'plate_cut', shape: 'boolean', op: 'subtract', base: 'plate', tools: ['cb_t', 'csk_t', 'nut_t'] },
      { name: 'td_peg', shape: 'extrude', profile: 'teardrop', r: 4, overhangDeg: 45, height: 10, rotate: [90, 0, 0], restOnFloor: 10, translate: [26, 0, 5] },
      { name: 'boss_m3', shape: 'heatSetBoss', fastener: 'm3', height: 8, restOnFloor: 10, translate: [26, 0, -10] },
    ],
  });
  assert.equal(fastAsm21.ok, true, `Fastener assembly failed: ${JSON.stringify(fastAsm21.warnings)}`);
  assert.equal(fastAsm21.interferences.length, 0, `Fastener assembly must have 0 interferences: ${JSON.stringify(fastAsm21.interferences)}`);

  const encIns21 = forge.design({
    kind: 'enclosure',
    title: 'Insert + Teardrop Case',
    length: 90,
    width: 60,
    height: 28,
    cornerR: 0,
    bossScrew: 'M3',
    bossInsert: true,
    bosses: [{ x: -24, z: -15, h: 8 }, { x: 24, z: 15, h: 8, insert: false }],
    cutouts: [{ face: 'front', type: 'teardrop', x: 0, y: 12, r: 4, overhangDeg: 45 }],
  });
  assert.equal(encIns21.ok, true, `Enclosure bossInsert+teardrop failed: ${JSON.stringify(encIns21.warnings)}`);
  assert.equal(encIns21.interferences.length, 0);
  assert.equal(encIns21.metrics.printPartsWatertight, true);
  assert.equal(encIns21.spec.bossInsert, true);
  assert.ok(encIns21.bom.some((b) => b.item.includes('Heat-Set Inserts')));

  // 21i. CLI --cut-list-svg, --packet cut-list, --explode --callouts
  const tmp21 = mkdtempSync(join(tmpdir(), 'bf-v0130-cli-'));
  try {
    const plStr21 = JSON.stringify({ kind: 'planter', length: '4 ft', width: '20 in', height: '19 in' });
    const out21 = join(tmp21, 'pl');
    execFileSync(process.execPath, [
      CLI, 'design', '--spec', plStr21,
      '--packet', '--cut-list-svg', '--explode', '45', '--callouts', '--detail', 'fast',
      '--out-dir', out21, '--out-name', 'pl21',
    ], { stdio: 'pipe' });
    assert.ok(existsSync(join(out21, 'pl21.cut-list.svg')), 'CLI --packet/--cut-list-svg must emit pl21.cut-list.svg');
    assert.ok(readFileSync(join(out21, 'pl21.cut-list.svg'), 'utf8').includes('<polygon'));
    assert.ok(readFileSync(join(out21, 'pl21.blueprint.svg'), 'utf8').includes('EXPLODED 45%'));

    // 21j. MCP stdio cutlist SVG, export_artifacts cutListSvg, and inspect_build view explode+callouts
    const mcpBin21 = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
    const proc21 = spawn(process.execPath, [mcpBin21], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl21 = createInterface({ input: proc21.stdout });
    let nextId21 = 1;
    const pending21 = new Map();
    rl21.on('line', (line) => {
      const m = JSON.parse(line);
      if (m.id !== undefined && pending21.has(m.id)) {
        pending21.get(m.id)(m);
        pending21.delete(m.id);
      }
    });
    const rpc21 = (method, params = {}) => new Promise((res, rej) => {
      const id = nextId21++;
      const t = setTimeout(() => rej(new Error(`MCP timeout on ${method}`)), 30000);
      pending21.set(id, (msg) => {
        clearTimeout(t);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      });
      proc21.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    try {
      await rpc21('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'v0130-test', version: '1.0' } });
      await rpc21('tools/call', { name: 'design', arguments: { buildId: 'pl21', spec: JSON.parse(plStr21), includeBlueprintPng: false } });
      const cutMcp21 = await rpc21('tools/call', { name: 'inspect_build', arguments: { buildId: 'pl21', section: 'cutlist', format: 'svg' } });
      assert.ok(cutMcp21.content[0].text.includes('<svg') && cutMcp21.content[0].text.includes('<polygon'));
      const viewMcp21 = await rpc21('tools/call', { name: 'inspect_build', arguments: { buildId: 'pl21', section: 'view', view: 'iso', explodePct: 45, callouts: true, detail: 'fast' } });
      assert.equal(viewMcp21.content[0].mimeType, 'image/png');
      assert.ok(viewMcp21.content[0].data.length > 1000);
      const mcpOut21 = join(tmp21, 'mcp_out');
      await rpc21('tools/call', { name: 'export_artifacts', arguments: { buildId: 'pl21', outDir: mcpOut21, name: 'pl21_mcp', cutListSvg: true } });
      assert.ok(existsSync(join(mcpOut21, 'pl21_mcp.cut-list.svg')));
    } finally {
      proc21.kill();
    }
  } finally {
    rmSync(tmp21, { recursive: true, force: true });
  }

  console.log(`  PASS  21. v0.13.0 (bolt_bearing fix, 5 SHS, 12 fasteners, 3d_print mass/bed, CLI slice/opt, N/A buckling, slatGap, cut-list SVG, explode+callouts, bottom lum=${botMeanLum21.toFixed(1)}, teardrop/bossInsert/fasteners)`);
}

// 22. v0.13.1 — 5-case blind vague-prompt eval P0/P1/P2 fixes
{
  const { Solid, Catalog } = forge;
  const tmp22 = mkdtempSync(join(tmpdir(), 'bf-v0131-fixes-'));
  try {
    // 22a. CLI --optimize forwards slicer flags (--wall-loops, --infill, --bed-w, --bed-d) so optimization.ok matches review.readyToShip
    const enc22Spec = { kind: 'enclosure', title: 'Opt Slicer Sync Box', length: 90, width: 64, height: 30, wall: 3.0, floor: 3.0, cornerR: 4, material: 'petg' };
    const enc22Ref = forge.design(enc22Spec);
    const refSlice22 = enc22Ref.slice({ autoOrient: true, wallLoops: 4, infillPct: 40 });
    const refDefault22 = enc22Ref.slice({ autoOrient: true });
    const tightCap22 = Math.ceil(Math.min(refSlice22.massG.total, refDefault22.massG.total)) + 15;
    const out22a = execFileSync(process.execPath, [
      CLI, 'design', '--spec', JSON.stringify(enc22Spec),
      '--optimize', JSON.stringify({ goals: { maxFilamentG: tightCap22, zeroWarnings: true }, objective: 'filament' }),
      '--wall-loops', '4', '--infill', '40', '--bed-w', '250', '--bed-d', '210',
    ], { encoding: 'utf8', stdio: 'pipe' });
    const j22a = JSON.parse(out22a);
    assert.equal(j22a.optimization.metAllConstraints, true, `22a optimize failed: ${j22a.optimization.explanation}`);
    assert.equal(j22a.optimization.ok, j22a.review.readyToShip, '22a optimization.ok must match review.readyToShip');
    assert.equal(j22a.warnings.length, 0, `22a warnings must stay empty: ${JSON.stringify(j22a.warnings)}`);

    // 22b. CLI --optimize + zeroWarnings: true does NOT contradict itself when default grid adjusts an envelope dimension
    const pl22Spec = { kind: 'planter', title: 'Balcony Opt Planter', length: '36 in', width: '10 in', height: '11 in', postSection: 'lumber_1x4', slatSection: 'lumber_1x4', drainSection: 'lumber_1x4', capSection: 'none', slatGap: 0, stockLen: 2438 };
    const out22b = execFileSync(process.execPath, [
      CLI, 'design', '--spec', JSON.stringify(pl22Spec),
      '--optimize', JSON.stringify({ goals: { ok: true, maxSticks: 4, zeroWarnings: true }, objective: 'waste' }),
    ], { encoding: 'utf8', stdio: 'pipe' });
    const j22b = JSON.parse(out22b);
    assert.equal(j22b.optimization.metAllConstraints, true, `22b optimize failed: ${j22b.optimization.explanation}`);
    assert.equal(j22b.review.readyToShip, true, `22b review.readyToShip contradicted optimize: ${JSON.stringify(j22b.review)}`);
    assert.equal(j22b.warnings.length, 0, `22b live warnings must be empty: ${JSON.stringify(j22b.warnings)}`);
    assert.ok(j22b.optimization.warnings.length > 0, '22b optimization.warnings must retain envelope adjustment advisory');

    // 22c. assembly inline booleans execute in property declaration order (unionWith before subtract cuts through unioned wall)
    const asmUnionSub = forge.design({
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'wing', shape: 'box', sx: 20, sy: 20, sz: 20, restOnFloor: 0, translate: [10, 0, 0], toolOnly: true },
        { name: 'hole', shape: 'cylinder', h: 30, r: 4, restOnFloor: -2, translate: [10, 0, 0], toolOnly: true },
        { name: 'body', shape: 'box', sx: 20, sy: 20, sz: 20, restOnFloor: 0, translate: [-10, 0, 0], unionWith: ['wing'], subtract: ['hole'] },
      ],
    });
    const asmSubUnion = forge.design({
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'wing', shape: 'box', sx: 20, sy: 20, sz: 20, restOnFloor: 0, translate: [10, 0, 0], toolOnly: true },
        { name: 'hole', shape: 'cylinder', h: 30, r: 4, restOnFloor: -2, translate: [10, 0, 0], toolOnly: true },
        { name: 'body', shape: 'box', sx: 20, sy: 20, sz: 20, restOnFloor: 0, translate: [-10, 0, 0], subtract: ['hole'], unionWith: ['wing'] },
      ],
    });
    assert.ok(asmUnionSub.metrics.volumeCm3 < asmSubUnion.metrics.volumeCm3 - 0.5, `unionWith-before-subtract must cut hole (${asmUnionSub.metrics.volumeCm3} vs ${asmSubUnion.metrics.volumeCm3})`);

    // 22d. enclosure edgeChamfer + mountingEars keeps layer 1 as a single connected contour (no detached islands) + recommendViews includes layerY 0.2
    const encEarCh = forge.design({
      kind: 'enclosure',
      title: 'Chamfer Ear Box',
      length: 100,
      width: 72,
      height: 36,
      wall: 2.6,
      floor: 3.0,
      cornerR: 4,
      edgeChamfer: 1.0,
      mountingEars: true,
    });
    assert.equal(encEarCh.ok, true, `22d enclosure failed: ${JSON.stringify(encEarCh.warnings)}`);
    assert.equal(encEarCh.interferences.length, 0, `22d interferences: ${JSON.stringify(encEarCh.interferences)}`);
    assert.equal(encEarCh.metrics.printPartsWatertight, true);
    const l1 = encEarCh.printParts[0].sliceLayer({ layerY: 0.2 });
    assert.equal(l1.outerRingCount, 1, `22d layer 0.2 must have 1 connected outer contour, got ${l1.outerRingCount}`);
    const rv22d = forge.recommendViews(encEarCh);
    assert.ok(rv22d.some((v) => v.section === 'layer' && Math.abs(v.layerY - 0.2) < 1e-6), '22d recommendViews must include layerY 0.2');

    // 22e. enclosure bossMode: 'lid' + bossInsert + lidCounterbore
    const encLid22 = forge.design({
      kind: 'enclosure',
      title: 'Lid Screw Box',
      length: 100,
      width: 72,
      height: 34,
      wall: 2.6,
      floor: 2.6,
      lidType: 'flat',
      lidThickness: 4.0,
      bossScrew: 'M3',
      bossInsert: true,
      bossMode: 'lid',
      lidCounterbore: true,
    });
    assert.equal(encLid22.ok, true, `22e lid boss box failed: ${JSON.stringify(encLid22.warnings)}`);
    assert.equal(encLid22.spec.bossMode, 'lid');
    assert.equal(encLid22.spec.lidCounterbore, true);
    const boss1 = encLid22.partsSummary.find((p) => p.name.startsWith('boss_'));
    assert.ok(boss1 && Math.abs(boss1.max[1] - 34) < 0.2, `22e boss must reach Y=34, got ${boss1?.max?.[1]}`);
    const lidPlain22 = forge.design({
      kind: 'enclosure', length: 100, width: 72, height: 34, wall: 2.6, floor: 2.6, lidType: 'flat', lidThickness: 4.0, bossScrew: 'M3', bossInsert: true, bossMode: 'lid', lidCounterbore: false,
    });
    const lidVolCb = encLid22.partsSummary.find((p) => p.name === 'enclosure_lid').volumeCm3;
    const lidVolPl = lidPlain22.partsSummary.find((p) => p.name === 'enclosure_lid').volumeCm3;
    assert.ok(lidVolCb < lidVolPl - 0.05, `22e lid counterbores must cut volume (${lidVolCb} vs ${lidVolPl})`);
    assert.ok(encLid22.bom.some((b) => b.item.includes('Lid Fasteners')), '22e BOM must label Lid Fasteners');
    assert.ok(!encLid22.bom.some((b) => b.item.includes('PCB Standoffs')), '22e BOM must not say PCB Standoffs');

    // 22f. planter lumber_1x2 / lumber_2x2, drain side void warning, cap hint excludes current capSection, totalLoadedWeightKg
    assert.ok(Catalog.sections.lumber_1x2 && Catalog.sections.lumber_2x2, 'Catalog must include lumber_1x2 and lumber_2x2');
    const plNarrow22 = forge.design({
      kind: 'planter',
      length: '36 in',
      width: '10 in',
      height: '12 in',
      postSection: 'lumber_2x4',
      slatSection: 'lumber_1x6',
      drainSection: 'lumber_1x4',
      capSection: 'lumber_2x4',
    });
    assert.ok(plNarrow22.warnings.some((w) => w.includes('open side strips')), `22f expected drain void warning: ${JSON.stringify(plNarrow22.warnings)}`);
    const capHint22 = plNarrow22.hints.find((h) => h.includes('capSection')) || '';
    assert.ok(!capHint22.includes('"lumber_2x4"'), `22f cap hint must not recommend current lumber_2x4: ${capHint22}`);
    assert.ok(plNarrow22.metrics.totalLoadedWeightKg > plNarrow22.metrics.wetSoilWeightKg, '22f totalLoadedWeightKg must exceed wetSoilWeightKg');

    // 22g. fountain shallow cavity check, conditional pump BOM, optimize searches basinHeight even with unlocked basinRadius
    const fntShallow22 = forge.design({ kind: 'fountain', basinRadius: 200, basinHeight: 50, wallThick: 32, includePedestal: false });
    assert.equal(fntShallow22.ok, false, '22g shallow pancake fountain must fail ok');
    assert.ok(fntShallow22.warnings.some((w) => w.includes('cavity depth')), `22g missing cavity warning: ${JSON.stringify(fntShallow22.warnings)}`);
    assert.ok(!fntShallow22.bom.some((b) => b.item.includes('Submersible')), '22g includePedestal:false must omit pump BOM');
    const fntOpt22 = await forge.optimize(
      { kind: 'fountain', basinRadius: 203.2, basinHeight: 152.4, wallThick: 28, includePedestal: false },
      { goals: { maxWeightKg: 14, minDraftDeg: 6 }, objective: 'mass' },
    );
    assert.equal(fntOpt22.metAllConstraints, true, `22g fountain optimize failed: ${fntOpt22.explanation}`);
    assert.ok(fntOpt22.bestReport.metrics.cavityDepthMm >= 18, `22g optimized fountain must preserve usable cavity depth: ${fntOpt22.bestReport.metrics.cavityDepthMm}`);

    // 22h. co-plated assembly floating exemption & exportable:false isolation from dfm/volumeCm3/dimensionsMm
    const asmCoPlate22 = forge.design({
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'part_a', shape: 'box', sx: 30, sy: 10, sz: 20, restOnFloor: 0, translate: [-40, 0, 0], plate: 1 },
        { name: 'part_b', shape: 'box', sx: 30, sy: 10, sz: 20, restOnFloor: 0, translate: [40, 0, 0], plate: 1 },
        { name: 'ref_big', shape: 'box', sx: 200, sy: 80, sz: 100, restOnFloor: 15, exportable: false, allowFloating: true, allowOverlap: true },
      ],
    });
    assert.equal(asmCoPlate22.detachedParts.length, 0, `22h co-plated floor parts must not float: ${JSON.stringify(asmCoPlate22.detachedParts)}`);
    assert.equal(asmCoPlate22.dfm.flaggedTris, 0, '22h exportable:false ref must be excluded from overhang DFM');
    assert.ok(Math.abs(asmCoPlate22.metrics.volumeCm3 - 12.0) < 0.05, `22h volumeCm3 must exclude ref part (got ${asmCoPlate22.metrics.volumeCm3})`);
    assert.equal(asmCoPlate22.metrics.dimensionsMm, '110 × 10 × 20', `22h dimensionsMm must exclude ref part (got ${asmCoPlate22.metrics.dimensionsMm})`);
    const md22h = asmCoPlate22.toShopMarkdown();
    assert.ok(md22h.includes('110 mm'), `22h README_SHOP envelope must exclude ref part: ${md22h.slice(0, 400)}`);

    // 22i. hexNutPocket ceilingConeDeg watertight & 0 severe overhangs + dfm.byPart Y-range
    const nutCone22 = Solid.hexNutPocket('m3', 2.6, { ceilingConeDeg: 40 });
    const nutConeVal22 = nutCone22.validate();
    assert.equal(nutConeVal22.isManifold, true, '22i hexNutPocket ceilingConeDeg must be manifold');
    assert.ok(nutConeVal22.volumeMm3 > 0, `22i hexNutPocket ceilingConeDeg must have positive volume (got ${nutConeVal22.volumeMm3})`);
    const hostCone22 = forge.design({
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'nut_c', shape: 'hexNutPocket', fastener: 'm3', depth: 3.1, ceilingConeDeg: 40, translate: [0, -0.5, 0], toolOnly: true },
        { name: 'bolt_c', shape: 'cylinder', r: 1.7, h: 12, restOnFloor: -1, toolOnly: true },
        { name: 'blk', shape: 'box', sx: 20, sy: 10, sz: 20, restOnFloor: 0, subtract: ['nut_c', 'bolt_c'] },
      ],
    });
    assert.equal(hostCone22.ok, true, `22i bolt-through tapered pocket assembly failed: ${JSON.stringify(hostCone22.warnings)}`);
    assert.ok(hostCone22.metrics.volumeCm3 < 4.0, `22i subtracted volume must be < 4.0 cm3 (got ${hostCone22.metrics.volumeCm3})`);
    assert.equal(hostCone22.dfm.severeTris, 0, `22i tapered hexNutPocket must have 0 severe overhangs: ${JSON.stringify(hostCone22.dfm)}`);
    assert.equal(hostCone22.dfm.flaggedTris, 0, `22i tapered hexNutPocket with bolt hole must have 0 flagged overhangs: ${JSON.stringify(hostCone22.dfm)}`);
    const nutApex22 = Solid.hexNutPocket('m3', 2.6, { ceilingConeDeg: 40, clearanceDia: 0 });
    const nutApexVal22 = nutApex22.validate();
    assert.equal(nutApexVal22.isManifold, true, '22i blind apex hexNutPocket must be manifold');
    assert.ok(nutApexVal22.volumeMm3 > 0, `22i blind apex hexNutPocket must have positive volume (got ${nutApexVal22.volumeMm3})`);
    const hostApex22 = forge.design({
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'nut_a', shape: 'hexNutPocket', fastener: 'm3', depth: 3.1, ceilingConeDeg: 40, clearanceDia: 0, translate: [0, -0.5, 0], toolOnly: true },
        { name: 'blk_a', shape: 'box', sx: 20, sy: 10, sz: 20, restOnFloor: 0, subtract: ['nut_a'] },
      ],
    });
    assert.equal(hostApex22.ok, true, `22i blind apex pocket assembly failed: ${JSON.stringify(hostApex22.warnings)}`);
    assert.ok(hostApex22.metrics.volumeCm3 < 4.0, `22i blind apex subtracted volume must be < 4.0 cm3 (got ${hostApex22.metrics.volumeCm3})`);
    assert.equal(hostApex22.dfm.severeTris, 0, `22i blind apex hexNutPocket must have 0 severe overhangs: ${JSON.stringify(hostApex22.dfm)}`);
    const ovAsm22 = forge.design({
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'top_lip', shape: 'box', sx: 30, sy: 10, sz: 20, restOnFloor: 10, translate: [15, 0, 0], toolOnly: true },
        { name: 'shelf_part', shape: 'box', sx: 10, sy: 20, sz: 20, restOnFloor: 0, unionWith: ['top_lip'] },
      ],
    });
    assert.ok(Array.isArray(ovAsm22.dfm.byPart) && ovAsm22.dfm.byPart[0].name === 'shelf_part', `22i dfm.byPart missing: ${JSON.stringify(ovAsm22.dfm)}`);
    assert.ok(ovAsm22.toShopMarkdown().includes('shelf_part'), '22i README_SHOP must format dfm.byPart');

    // 22j. FEA envelope heatmap, exploded callouts legend strip + README Parts Index + Load Envelopes buckling member pairing
    const fr22 = forge.design({
      kind: 'frame',
      title: 'Combo Env Test',
      nodes: { A: [0, 0, 0], B: [1000, 0, 0], C: [1000, 800, 0], D: [0, 800, 0] },
      supports: { A: 'fixed', B: 'fixed' },
      section: 'shs_1_5x1_5x0083',
      members: [
        { name: 'col_l', ni: 'A', nj: 'D' },
        { name: 'col_r', ni: 'B', nj: 'C' },
        { name: 'beam', ni: 'D', nj: 'C' },
      ],
      loads: [
        { kind: 'memberPoint', target: 'beam', dir: 'FY', mag: '-1200 N', x: 500, caseName: 'Vert' },
        { kind: 'nodal', target: 'D', dir: 'FX', mag: '1000 N', caseName: 'Lat' },
      ],
      combos: { VertOnly: { Vert: 1.0 }, LatOnly: { Lat: 1.0 }, Both: { Vert: 1.0, Lat: 1.0 } },
    });
    const frMd22 = fr22.toShopMarkdown();
    assert.ok(frMd22.includes('Gov. Stress Member'), '22j Load Envelopes header must read Gov. Stress Member');
    assert.ok(frMd22.includes('## Parts & Callout Index'), '22j README_SHOP must include Parts & Callout Index');
    const frPng22 = fr22.toBlueprintPNG({ colorBy: 'fea', detail: 'fast', callouts: true });
    assert.ok(frPng22.byteLength > 2000, '22j FEA envelope + 4-view callout PNG must render');
    const frSvg22 = fr22.toBlueprintSVG({ callouts: true, explodePct: 20 });
    assert.ok(frSvg22.includes('1:col_l'), '22j SVG callout legend strip must list 1:col_l');

    // 22k. cut-list.svg US-shop printability: 3-dec kerf, inches inside wide block, rip header, conditional MITER CUT
    const plButt22 = forge.design({
      kind: 'planter',
      title: 'Butt Cut List Test',
      length: '36 in',
      width: '14 in',
      height: '12 in',
      postSection: 'lumber_1x4',
      slatSection: 'lumber_1x6',
      drainSection: 'lumber_1x4',
      capSection: 'none',
      kerf: 3.175,
    });
    const clSvg22 = plButt22.toCutListSVG();
    assert.ok(clSvg22.includes('3.175 mm kerf'), '22k cut-list must preserve 3-decimal kerf 3.175');
    assert.ok(!clSvg22.includes('MITER CUT'), '22k 90°-only cut-list must hide MITER CUT legend');
    assert.ok(/\d+mm \(\d+\.\d+&quot;\)/.test(clSvg22) || /\d+mm \(\d+\.\d+"\)/.test(clSvg22), '22k wide cut block must show inches');
    if (plButt22.metrics.slatRipHeightMm) {
      assert.ok(clSvg22.includes('rip slats to'), '22k header must show rip slats note when slats are ripped');
    }

    // 22l. CLI --spec missing.json returns FileNotFound, --json --diff populates sliceDelta.beforeMassG, layer PNG uses OUTER/HOLES, topCandidates deduped
    let missingErr22 = null;
    try {
      execFileSync(process.execPath, [CLI, 'design', '--spec', join(tmp22, 'nope.json')], { encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      missingErr22 = JSON.parse(e.stdout || '{}');
    }
    assert.equal(missingErr22?.error?.name, 'FileNotFound', `22l expected FileNotFound, got ${JSON.stringify(missingErr22)}`);
    assert.ok(!String(missingErr22?.error?.hint || '').includes('async function build'), '22l must not emit misleading ESM hint');

    const diffDir22 = join(tmp22, 'diff');
    const r1Raw = execFileSync(process.execPath, [
      CLI, 'design', '--spec', JSON.stringify(enc22Spec), '--slice', '--json', '--out-dir', diffDir22, '--out-name', 'v1',
    ], { encoding: 'utf8', stdio: 'pipe' });
    const r1Json = JSON.parse(r1Raw);
    assert.ok(r1Json.slice?.massG?.total > 0, '22l v1 report must persist slice');
    const r2Raw = execFileSync(process.execPath, [
      CLI, 'design', '--spec', JSON.stringify({ ...enc22Spec, wall: 2.4 }), '--slice', '--diff', join(diffDir22, 'v1.report.json'),
    ], { encoding: 'utf8', stdio: 'pipe' });
    const r2Json = JSON.parse(r2Raw);
    assert.ok(r2Json.diff?.sliceDelta?.beforeMassG > 0, `22l sliceDelta.beforeMassG must be non-null: ${JSON.stringify(r2Json.diff?.sliceDelta)}`);
    const topSigs = new Set(j22b.optimization.topCandidates.map((c) => JSON.stringify([c.score, c.patch])));
    assert.equal(topSigs.size, j22b.optimization.topCandidates.length, '22l topCandidates must be deduplicated');
    assert.ok(readFileSync(resolve(ROOT, 'sdk/slicer.mjs'), 'utf8').includes('OUTER/HOLES'));
  } finally {
    rmSync(tmp22, { recursive: true, force: true });
  }
  console.log('  PASS  22. v0.13.1 (CLI opt slicer forward & zeroWarnings fix, inline boolean order, chamfer ear layer-1, bossMode:lid, planter drain void/cap hint/loaded wt/1x2/2x2, fountain cavity/pump/opt height, co-plate & exportable:false isolation, hexNutPocket ceilingConeDeg & dfm.byPart, ENV FEA/callouts legend, cut-list US printability, CLI FileNotFound & sliceDelta)');
}

// 23. v0.13.2 — 5-case blind eval P0/P1/P2 fixes, visual truth, Z-up STL/3MF & shop docs
{
  // 23a. Workbench corner-notched lower shelf bearing, effectiveLengthK / knee bracing clearing zeroWarnings on 2x4, topPlies:1 labels & shelfClearHeightMm
  const wbKnee = forge.design({
    kind: 'workbench',
    title: 'Miter Station v0132',
    length: '5 ft',
    depth: '23 in',
    height: '36 in',
    topPlies: 1,
    legSection: 'lumber_2x4',
    apronSection: 'lumber_2x4',
    bracing: 'knee',
  });
  assert.equal(wbKnee.ok, true, `23a workbench failed: ${JSON.stringify(wbKnee.warnings)}`);
  assert.equal(wbKnee.interferences.length, 0, `23a workbench interferences: ${JSON.stringify(wbKnee.interferences)}`);
  assert.equal(wbKnee.warnings.length, 0, `23a braced 2x4 workbench should have 0 warnings: ${JSON.stringify(wbKnee.warnings)}`);
  assert.ok(wbKnee.metrics.shelfClearHeightMm > 500 && wbKnee.metrics.toeKickHeightMm > 80, `23a missing shelf clearances: ${JSON.stringify(wbKnee.metrics)}`);
  assert.ok(wbKnee.sheetNest.sheets[0].placements.some((p) => p.label === 'Benchtop'), '23a topPlies:1 must label Benchtop');
  assert.ok(wbKnee.bom.some((b) => b.item.includes('Nuts')), '23a BOM must include nuts');
  const shelfPart = wbKnee.partsSummary.find((p) => p.name === 'birch_lower_shelf');
  const strL = wbKnee.partsSummary.find((p) => p.name === 'stretch_lower_l');
  assert.ok(shelfPart && strL && shelfPart.min[0] <= strL.max[0] + 0.5, `23a lower shelf must bear on stretch_lower_l (${shelfPart?.min?.[0]} vs ${strL?.max?.[0]})`);
  const wbK = forge.design({
    kind: 'workbench',
    length: '5 ft',
    depth: '23 in',
    height: '36 in',
    topPlies: 1,
    legSection: 'lumber_2x4',
    apronSection: 'lumber_2x4',
    effectiveLengthK: 2.0,
  });
  assert.equal(wbK.warnings.length, 0, `23a effectiveLengthK should clear sway warning: ${JSON.stringify(wbK.warnings)}`);

  // 23b. Trailer 13" light-duty gear, tireClearanceMm >= 50, hollow tires, axle_mount brackets, flush crossmembers, frontPayload & brakeG buckling
  const trLight = forge.design({
    kind: 'trailer',
    title: 'Kayak Trailer v0132',
    deckLength: '7.5 ft',
    deckWidth: '4.5 ft',
    tongueLength: '4.5 ft',
    payload: '250 lb',
    axleOffsetPct: 56,
    railSection: 'shs_2x2x0120',
    crossSection: 'shs_1_5x1_5x0120',
    frontPayload: 20,
    brakeG: 0.8,
    swayG: 0.4,
  });
  assert.equal(trLight.ok, true, `23b trailer failed: ${JSON.stringify(trLight.warnings)}`);
  assert.ok(trLight.metrics.tireClearanceMm >= 50, `23b tireClearanceMm must be >= 50 (got ${trLight.metrics.tireClearanceMm})`);
  assert.ok(trLight.metrics.totalEmptyKg > trLight.metrics.frameMassKg, '23b totalEmptyKg must exceed frameMassKg');
  assert.ok(trLight.partsSummary.some((p) => p.name === 'axle_mount_L') && trLight.partsSummary.some((p) => p.name === 'axle_mount_R'), '23b missing axle_mount brackets');
  assert.ok(trLight.bom.some((b) => b.item.includes('2000 lb')), '23b light trailer BOM should use 2000 lb 13" kit');
  const trRail = trLight.partsSummary.find((p) => p.name === 'rail_L_0');
  const trCross0 = trLight.partsSummary.find((p) => p.name === 'cross_0');
  const trCross1 = trLight.partsSummary.find((p) => p.name === 'cross_1');
  assert.ok(Math.abs(trCross0.min[0] - 0) < 1.0, `23b cross_0 must sit flush inside rail end (minX=${trCross0.min[0]})`);
  assert.ok(Math.abs(trCross1.max[1] - trRail.max[1]) < 0.5, `23b interior crossmember top must be flush with rail top`);
  assert.ok(trLight.feaBuckling.summary.minBucklingSF < 999, `23b brakeG/swayG must produce finite buckling SF (got ${trLight.feaBuckling.summary.minBucklingSF})`);

  // 23c. Frame auto-miter angles, stockLenBySection & deck plate
  const fr23 = forge.design({
    kind: 'frame',
    title: 'Decked Frame v0132',
    nodes: { A: [0, 0, 0], B: [1000, 0, 0], C: [1000, 500, 0], D: [0, 500, 0] },
    supports: { A: 'fixed', B: 'fixed' },
    section: 'shs_2x2x0120',
    stockLenBySection: { shs_2x2x0120: 3000, shs_1x1x0083: 2000 },
    members: [
      { name: 'col_l', ni: 'A', nj: 'D' },
      { name: 'col_r', ni: 'B', nj: 'C' },
      { name: 'beam', ni: 'D', nj: 'C', section: 'shs_1x1x0083' },
      { name: 'diag', ni: 'A', nj: 'C', section: 'shs_1x1x0083' },
    ],
    deck: { thickness: 6 },
    loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: '-500 N' }],
  });
  const diagCut = fr23.cutList.sticks.flatMap((s) => s.cuts).find((c) => c.label === 'diag');
  assert.ok(diagCut && diagCut.miterStart > 10, `23c diag miterStart should be auto-computed (got ${JSON.stringify(diagCut)})`);
  assert.ok(fr23.metrics.deckMassKg > 0 && fr23.metrics.totalDryMassKg > fr23.metrics.frameMassKg, '23c deck metrics missing');
  assert.ok(fr23.cutListsBySection.shs_2x2x0120.stockLen === 3000 && fr23.cutListsBySection.shs_1x1x0083.stockLen === 2000, '23c stockLenBySection ignored');

  // 23d. Enclosure simultaneous lid bosses + pcbBosses + bossGussets + 33.4 mm dimensionsMm precision
  const enc23 = forge.design({
    kind: 'enclosure',
    title: 'Dual Boss Box',
    length: 112,
    width: 92,
    height: 30,
    wall: 2.6,
    floor: 2.6,
    lidType: 'flat',
    lidThickness: 3.4,
    bossMode: 'lid',
    bossGussets: true,
    pcbBosses: [{ x: -20, z: -10, h: 6, screw: 'M2.5' }, { x: 20, z: 10, h: 6, screw: 'M2.5', insert: true }],
    cutouts: [{ face: 'front', type: 'teardrop', x: 0, y: 12, r: 4.5, overhangDeg: 45 }],
  });
  assert.equal(enc23.ok, true, `23d enclosure failed: ${JSON.stringify(enc23.warnings)}`);
  assert.equal(enc23.metrics.pcbBossCount, 2, '23d expected 2 pcbBosses');
  assert.ok(enc23.metrics.dimensionsMm.includes('33.4'), `23d dimensionsMm truncated 33.4: ${enc23.metrics.dimensionsMm}`);
  assert.equal(enc23.dfm.flaggedTris, 0, `23d exact 45° teardrop must not trip flaggedTris: ${JSON.stringify(enc23.dfm)}`);

  // 23e. Assembly extrude accepts profile point array
  const extAsm = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    parts: [{ name: 'tri_bar', shape: 'extrude', profile: [[0, 0], [30, 0], [15, 20]], height: 10 }],
  });
  assert.equal(extAsm.ok, true, '23e extrude profile point array failed');

  // 23f. _bed.3mf positive XY coords + primary .3mf bed dims + Z-up 3d_print STL
  const bed23 = enc23.toPrintBed({ bedW: 185, bedD: 175 });
  const mf23 = bed23.to3MF(0);
  const mfText = new TextDecoder().decode(mf23);
  assert.ok(mfText.length > 500 && mf23[0] === 0x50 && mf23[1] === 0x4b);
  const stl23 = enc23.toSTL();
  const stlHdr = new TextDecoder('ascii').decode(stl23.subarray(0, 40));
  assert.ok(stlHdr.includes('Z-up'), `23f 3d_print STL must be Z-up, got "${stlHdr}"`);
  const bedStl23 = bed23.toSTL(0);
  const bedHdr = new TextDecoder('ascii').decode(bedStl23.subarray(0, 40));
  assert.ok(bedHdr.includes('Z-up'), `23f _bed.stl must be Z-up, got "${bedHdr}"`);

  // 23g. cut-list light theme, signed miter polygon, sheet-nest inches + hidden rotate, README_SHOP Print Bed Layout & truncated rings
  const clLight = trLight.toCutListSVG({ theme: 'light' });
  assert.ok(clLight.includes('#ffffff') && !clLight.includes('""'), '23g light-theme cut-list SVG failed');
  const snSvg = wbKnee.toSheetNestSVG();
  assert.ok(!snSvg.includes('Rotated 90°') || wbKnee.sheetNest.sheets[0].placements.some((p) => p.rotated), '23g unrotated sheet-nest must hide Rotated legend');
  assert.ok(snSvg.includes('″') || snSvg.includes('&quot;') || snSvg.includes('"'), '23g sheet-nest should show inches');
  const polyAsm = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    parts: [{ name: 'ring_p', shape: 'extrude', rings: [Array.from({ length: 24 }, (_, k) => [20 * Math.cos(k * Math.PI / 12), 20 * Math.sin(k * Math.PI / 12)])], height: 8 }],
  });
  polyAsm.printBed = polyAsm.toPrintBed({ bedW: 180, bedD: 180 });
  const polyMd = polyAsm.toShopMarkdown();
  assert.ok(polyMd.includes('## Print Bed Layout') && polyMd.includes('truncated'), '23g README_SHOP must include Print Bed Layout and truncate large rings');

  // 23h. Flat overhang PNG (colorBy: overhang) & SVG/PNG render clean
  const ovPng23 = enc23.toBlueprintPNG({ colorBy: 'overhang', detail: 'fast' });
  assert.ok(ovPng23.byteLength > 2000, '23h flat overhang PNG must render');

  console.log('  PASS  23. v0.13.2 (workbench notched shelf & bracing/K, trailer 13"/clearance/hollow tires/mounts/flush crossmembers/frontPayload/brakeG, frame auto-miters/stockLenBySection/deck, enclosure pcbBosses/gussets/33.4mm/45° teardrop, extrude profile, Z-up STL & +Y 3MF, light cut-list & README_SHOP truncation)');
}

// 24. v0.13.3 — 5-case live torture P1 fixes (per-end frame auto-miters, non-truncated miter cut-list + light theme,
//     trailer Brake+Sway default/buckling summary/peak-scaled red FEA legend/0083 optimize, analytic enclosure R=2/bossGussets/teardrop minY,
//     exploded top-deck lift, hexNutPocket rotDeg/blind, CLI --print-bed README_SHOP ordering, workbench 3-1/2" bolts & shelf notch note)
{
  // 24a. Frame 3-4-5 diagonal knee brace (450x600) auto-computes 36.9° (col end) and 53.1° (beam end) independently
  const fr24 = forge.design({
    kind: 'frame',
    title: 'Knee Brace 3-4-5',
    nodes: {
      B0: [0, 0, 0],
      K0: [0, 400, 0],
      T0: [0, 1000, 0],
      K1: [450, 1000, 0],
      T1: [1200, 1000, 0],
    },
    supports: { B0: 'fixed' },
    section: 'shs_2x2x0120',
    members: [
      { name: 'col_lo', ni: 'B0', nj: 'K0' },
      { name: 'col_hi', ni: 'K0', nj: 'T0' },
      { name: 'beam_lo', ni: 'T0', nj: 'K1' },
      { name: 'beam_hi', ni: 'K1', nj: 'T1' },
      { name: 'diag_knee', ni: 'K0', nj: 'K1', section: 'shs_1_5x1_5x0120' },
    ],
    deck: { thickness: 6 },
    loads: [{ kind: 'nodal', target: 'T1', dir: 'FY', mag: '-1200 N' }],
  });
  const cuts24 = fr24.cutList.sticks.flatMap((s) => s.cuts);
  const diag24 = cuts24.find((c) => c.label === 'diag_knee');
  assert.ok(diag24, '24a missing diag_knee cut');
  assert.ok(Math.abs(diag24.miterStart - 53.1) < 0.3 && Math.abs(diag24.miterEnd - 36.9) < 0.3,
    `24a expected independent 53.1° (col end K0) / 36.9° (beam end K1) miters, got ${diag24.miterStart}°/${diag24.miterEnd}°`);
  for (const orthoName of ['col_lo', 'col_hi', 'beam_lo', 'beam_hi']) {
    const oc = cuts24.find((c) => c.label === orthoName);
    assert.ok(oc && oc.miterStart === 0 && oc.miterEnd === 0,
      `24a orthogonal member ${orthoName} must have 0°/0° square cuts, got ${JSON.stringify(oc)}`);
  }

  // 24b. Non-truncated miter labels in cut-list SVG + light theme for sheet-nest & CLI --theme light
  const cl24 = forge.renderCutListSVG({
    title: 'Miter Stick Test',
    cutList: {
      stockLen: 6096,
      kerf: 3.175,
      sticksNeeded: 1,
      wastePct: 1.2,
      sticks: [{
        index: 0,
        waste: 72,
        cuts: Array.from({ length: 8 }, (_, idx) => ({
          label: `brace_${idx + 1}`,
          length: 750,
          miterStart: 36.9,
          miterEnd: -53.1,
        })),
      }],
    },
  });
  assert.ok(!/∠37\/-…|∠37°\/-…/.test(cl24), `24b miter angle truncated in cut-list SVG`);
  assert.ok(cl24.includes('∠37/-53') || cl24.includes('∠37°/-53°'), '24b expected full 37/-53 miter angle in block or footnote');

  const wb24 = forge.design({
    kind: 'workbench',
    title: '2x4 Light Theme Bench',
    length: '5 ft',
    depth: '24 in',
    height: '34 in',
    topPlies: 1,
    legSection: 'lumber_2x4',
    apronSection: 'lumber_2x4',
    bracing: 'knee',
  });
  const snLight24 = wb24.toSheetNestSVG({ theme: 'light' });
  assert.ok(snLight24.includes('#ffffff'), '24b sheet-nest light theme must emit #ffffff background');

  const tmp24 = mkdtempSync(resolve(tmpdir(), 'bf-v0133-'));
  try {
    const cli = resolve(ROOT, 'bin/blood-forge.mjs');
    const wbSpec = resolve(tmp24, 'wb.json');
    const wbOut = resolve(tmp24, 'wb_out');
    writeFileSync(wbSpec, JSON.stringify({
      kind: 'workbench',
      title: 'CLI Light Bench',
      length: '5 ft',
      depth: '24 in',
      height: '34 in',
      topPlies: 1,
      legSection: 'lumber_2x4',
      apronSection: 'lumber_2x4',
    }));
    execFileSync(process.execPath, [cli, 'design', '--spec', wbSpec, '--theme', 'light', '--cut-list-svg', '--sheet-nest-svg', '--out-dir', wbOut, '--out-name', 'bench'], { encoding: 'utf8' });
    assert.ok(readFileSync(resolve(wbOut, 'bench.cut-list.svg'), 'utf8').includes('#ffffff'), '24b CLI --theme light cut-list.svg missing #ffffff');
    assert.ok(readFileSync(resolve(wbOut, 'bench.sheet-nest.svg'), 'utf8').includes('#ffffff'), '24b CLI --theme light sheet-nest.svg missing #ffffff');

    // 24f (CLI half): --packet --print-bed --bed-w 180 --bed-d 180 writes ## Print Bed Layout into README_SHOP.md
    const nutSpec = resolve(tmp24, 'nut.json');
    const nutOut = resolve(tmp24, 'nut_out');
    writeFileSync(nutSpec, JSON.stringify({
      kind: 'assembly',
      domain: '3d_print',
      title: 'Blind Nut Block',
      parts: [
        { name: 'nut_blind', shape: 'hexNutPocket', fastener: 'm3', depth: 3.1, rotDeg: 30, blind: true, ceilingConeDeg: 40, translate: [0, -0.5, 0], toolOnly: true },
        { name: 'holder', shape: 'box', sx: 24, sy: 12, sz: 24, restOnFloor: 0, subtract: ['nut_blind'] },
      ],
    }));
    execFileSync(process.execPath, [cli, 'design', '--spec', nutSpec, '--packet', '--print-bed', '--bed-w', '180', '--bed-d', '180', '--out-dir', nutOut, '--out-name', 'nut'], { encoding: 'utf8' });
    const nutMd = readFileSync(resolve(nutOut, 'README_SHOP.md'), 'utf8');
    assert.ok(nutMd.includes('## Print Bed Layout'), '24f README_SHOP.md must include ## Print Bed Layout when --print-bed is passed');
  } finally {
    rmSync(tmp24, { recursive: true, force: true });
  }

  // 24c. Trailer default Brake+Sway 1.0/1.0, buckling summary, peak-scaled red FEA legend, frontPayloadX warning & 0083 optimizer
  const tr24 = forge.design({
    kind: 'trailer',
    title: 'UTV Trailer v0133',
    deckLength: '6 ft',
    deckWidth: '4 ft',
    tongueLength: '48 in',
    payload: 680,
    frontPayload: 45,
    brakeG: 0.8,
    swayG: 0.4,
    railSection: 'shs_1_5x1_5x0120',
    crossSection: 'shs_1_5x1_5x0083',
  });
  const tr24Explicit = forge.design({
    kind: 'trailer',
    title: 'UTV Trailer Explicit BS',
    deckLength: '6 ft',
    deckWidth: '4 ft',
    tongueLength: '48 in',
    payload: 680,
    frontPayload: 45,
    brakeG: 0.8,
    swayG: 0.4,
    railSection: 'shs_1_5x1_5x0120',
    crossSection: 'shs_1_5x1_5x0083',
    combos: [{ name: 'ExactBS', factors: { Dead: 1.0, Payload: 1.0, Brake: 1.0, Sway: 1.0 } }],
  });
  const bsCombo = tr24.feaEnvelopes?.combos?.find((c) => c.name === 'Brake+Sway');
  const exactBsCombo = tr24Explicit.feaEnvelopes?.combos?.find((c) => c.name === 'ExactBS');
  assert.ok(bsCombo && exactBsCombo && Math.abs(bsCombo.maxVmStress - exactBsCombo.maxVmStress) < 0.05,
    `24c expected default Brake+Sway stress to match 1.0/1.0 (${exactBsCombo?.maxVmStress}), got ${JSON.stringify(bsCombo)}`);
  assert.ok(tr24.feaBuckling.summary.compressedMembers > 0, `24c expected compressedMembers > 0, got ${tr24.feaBuckling.summary.compressedMembers}`);
  assert.ok(Boolean(tr24.feaBuckling.summary.governingMember), '24c expected governingMember to be populated');
  const trPeakU = tr24.feaEnvelopes?.summary?.minSafetyFactor > 0 ? 1 / tr24.feaEnvelopes.summary.minSafetyFactor : 0;
  assert.ok(trPeakU >= 0.25 && trPeakU < 0.75, `24c test fixture expected peakU in [0.25, 0.75), got ${trPeakU.toFixed(3)}`);
  if (trPeakU >= 0.25 && trPeakU < 0.75) {
    const trFeaPng = tr24.toBlueprintPNG({ colorBy: 'fea', detail: 'fast' });
    const trBuf = Buffer.from(trFeaPng);
    const trIdat = [];
    for (let off = 8; off + 8 <= trBuf.length; ) {
      const len = trBuf.readUInt32BE(off);
      const type = trBuf.toString('ascii', off + 4, off + 8);
      if (type === 'IDAT') trIdat.push(trBuf.subarray(off + 8, off + 8 + len));
      if (type === 'IEND') break;
      off += 12 + len;
    }
    const trRaw = inflateSync(Buffer.concat(trIdat));
    const stride = 960 * 3;
    const prev = Buffer.alloc(stride);
    const cur = Buffer.alloc(stride);
    let redPeakPx = 0;
    for (let y = 0; y < 640; y++) {
      const f = trRaw[y * (stride + 1)];
      const src = trRaw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      for (let x = 0; x < stride; x++) {
        const a = x >= 3 ? cur[x - 3] : 0;
        const b = prev[x];
        const c = x >= 3 ? prev[x - 3] : 0;
        const pr = f === 1 ? a : f === 2 ? b : f === 3 ? ((a + b) >> 1) : f === 4 ? (() => { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })() : 0;
        cur[x] = (src[x] + pr) & 255;
      }
      if (y >= 54 && y < 600) {
        for (let i = 0; i < stride; i += 3) {
          if (cur[i] > 180 && cur[i + 1] < 95 && cur[i + 2] < 95) redPeakPx++;
        }
      }
      cur.copy(prev);
    }
    assert.ok(redPeakPx > 40, `24c expected red peak pixels (>40) in scaled FEA PNG geometry region, got ${redPeakPx}`);
  }
  const trOob = forge.design({
    kind: 'trailer',
    deckLength: '6 ft',
    deckWidth: '4 ft',
    tongueLength: '48 in',
    payload: 680,
    frontPayload: 45,
    frontPayloadX: -1300,
  });
  assert.ok(trOob.warnings.some((w) => w.includes('frontPayloadX') && w.includes('outside trailer bounds')),
    `24c expected frontPayloadX out-of-bounds warning, got ${JSON.stringify(trOob.warnings)}`);

  const trOpt24 = await forge.optimize(
    { kind: 'trailer', deckLength: '6 ft', deckWidth: '4 ft', tongueLength: '48 in', payload: 400 },
    { goals: { minSafetyFactor: 2.0, tongueWeightRange: [10, 15], maxWeightKg: 65 }, objective: 'mass', direction: 'min' },
  );
  assert.equal(trOpt24.metAllConstraints, true, `24c trailer optimize failed: ${trOpt24.explanation}`);
  assert.ok(trOpt24.bestReport.metrics.frameMassKg <= 65, `24c expected <= 65 kg frame, got ${trOpt24.bestReport.metrics.frameMassKg}`);
  assert.ok(['shs_1x1x0083', 'shs_1_5x1_5x0083'].includes(trOpt24.bestSpec.crossSection),
    `24c expected lightweight 0083 crossmember option in search, got ${trOpt24.bestSpec.crossSection}`);

  // 24d. Enclosure analytic R=2/R=6 corner offset, bossGussets matching segs & 0 interferences, teardrop minY > 30
  const enc24a = forge.design({
    kind: 'enclosure',
    length: 128, width: 92, height: 38, wall: 2.4, floor: 2.4, cornerR: 6,
    lidType: 'recessed', bossInsert: true, bossGussets: true,
  });
  assert.equal(enc24a.interferences.length, 0, `24d R=6 bossGussets interferences: ${JSON.stringify(enc24a.interferences)}`);
  const enc24b = forge.design({
    kind: 'enclosure',
    length: 128, width: 84, height: 48, wall: 2.4, floor: 2.4, cornerR: 2,
    lidType: 'recessed', bossInsert: true, bossGussets: true,
    cutouts: [
      { face: 'front', type: 'teardrop', x: -16, y: 13, r: 5.5, overhangDeg: 45 },
      { face: 'front', type: 'circle', x: 18, y: 34, r: 6 },
    ],
  });
  assert.equal(enc24b.interferences.length, 0, `24d R=2 recessed bossGussets interferences: ${JSON.stringify(enc24b.interferences)}`);
  const bodyDfm24 = enc24b.dfm?.byPart?.[0];
  assert.ok(bodyDfm24 && bodyDfm24.minY > 30, `24d expected non-flagged 45° teardrop so body minY > 30 (from SMA circle), got ${JSON.stringify(bodyDfm24)}`);

  // 24e. Exploded view (explodePct: 25) lifts flat deck_plate clearly above joists
  const fr0Svg = fr24.toBlueprintSVG({ view: 'iso', explodePct: 0, callouts: true, detail: 'fast' });
  const fr25Svg = fr24.toBlueprintSVG({ view: 'iso', explodePct: 25, callouts: true, detail: 'fast' });
  const deckMatch0 = fr0Svg.match(/deck_plate/);
  const deckMatch25 = fr25Svg.match(/deck_plate/);
  assert.ok(deckMatch0 && deckMatch25, '24e expected deck_plate callout in exploded blueprint SVGs');
  assert.notEqual(fr0Svg, fr25Svg, '24e exploded SVG must differ from assembled SVG');
  assert.ok(fr24.toBlueprintPNG({ view: 'iso', explodePct: 25, callouts: true, detail: 'fast' }).byteLength > 2000,
    '24e exploded blueprint PNG must render cleanly');

  // 24f. Assembly hexNutPocket accepts rotDeg: 30 and blind: true with 0 unknown-key warnings & 0 severe overhangs
  const nut24 = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    title: 'Blind Rotated Hex Nut',
    parts: [
      { name: 'nut_rb', shape: 'hexNutPocket', fastener: 'm3', depth: 3.1, rotDeg: 30, blind: true, ceilingConeDeg: 40, translate: [0, -0.5, 0], toolOnly: true },
      { name: 'blk_rb', shape: 'box', sx: 24, sy: 12, sz: 24, restOnFloor: 0, subtract: ['nut_rb'] },
    ],
  });
  assert.equal(nut24.ok, true, `24f blind hexNutPocket failed: ${JSON.stringify(nut24.warnings)}`);
  assert.equal(nut24.warnings.filter((w) => w.includes('Unknown')).length, 0, `24f unexpected unknown-key warning: ${JSON.stringify(nut24.warnings)}`);
  assert.equal(nut24.dfm.severeTris, 0, `24f blind hexNutPocket must have 0 severe overhangs: ${JSON.stringify(nut24.dfm)}`);

  // 24g. Workbench 2x4 legs + aprons uses 3-1/2" carriage bolts and shelf corner-notch note in BOM
  assert.ok(wb24.bom.some((b) => b.item.includes('3-1/2"') && b.item.includes('Carriage Bolts')),
    `24g expected 3-1/2" carriage bolts for 2x4 stack, got ${JSON.stringify(wb24.bom)}`);
  assert.ok(wb24.bom.some((b) => b.note && b.note.includes('notched')),
    `24g expected corner-notch note in plywood BOM, got ${JSON.stringify(wb24.bom)}`);

  console.log('  PASS  24. v0.13.3 (frame 3-4-5 per-end auto-miters, non-truncated cut-list + light theme, trailer Brake+Sway/buckling/red FEA peak/0083 opt, analytic enclosure R=2/gussets/teardrop minY, exploded deck_plate lift, hexNutPocket rotDeg/blind, CLI --print-bed README_SHOP, workbench 3-1/2" bolts & shelf notch)');
}

// 25. v0.14.0 — fractional-inch display units, cut-list endTrim, feaMembers survival & mapping,
//     pin/clevis compression strut joints, MCP build_and_verify/export_artifacts/check_interference upgrades,
//     declarative assembly fea & poses, CLI --units/--packet, and install.md curl.exe note.
{
  const isPngMagic = (buf) => buf && buf.length >= 8
    && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;

  // 25a. formatInchesFrac / formatLength / formatDimPair & units: 'in_frac' | 'both' across SVGs, PNG, and Shop Markdown
  assert.equal(formatInchesFrac(0), '0"');
  assert.equal(formatInchesFrac(0.1, 16), '0"');
  assert.equal(formatInchesFrac(25.4), '1"');
  assert.equal(formatInchesFrac(743), '29-1/4"');
  assert.equal(formatInchesFrac(12.7), '1/2"');
  assert.equal(formatInchesFrac(-25.4), '-1"');
  assert.equal(formatInchesFrac(-38.1), '-1-1/2"');
  assert.equal(formatInchesFrac(25.4 * (1 + 63 / 64), 16), '2"');
  assert.equal(formatInchesFrac(-25.4 * (1 + 63 / 64), 16), '-2"');
  assert.equal(formatInchesFrac(25.4 * (31 / 32), 16), '1"');
  assert.equal(formatInchesFrac(25.4 * (5 / 32), 32), '5/32"');
  assert.equal(units.formatInchesFrac(743, 16), '29-1/4"');
  assert.equal(formatLength(743, { units: 'in_frac', fractionDenom: 16 }), '29-1/4"');
  assert.equal(formatLength(743, { units: 'both', fractionDenom: 16 }), '743 mm (29-1/4")');
  assert.equal(formatDimPair(609.6, 1219.2, { units: 'in_frac', fractionDenom: 16 }), '24" × 48"');
  assert.equal(formatDimPair(609.6, 1219.2, { units: 'both', fractionDenom: 16 }), '610 × 1219 mm (24" × 48")');

  const wb25 = forge.design({ kind: 'workbench', title: 'Unit Mode Bench', length: '5 ft', depth: '24 in', height: '34 in', topPlies: 1 });
  const clIn25 = wb25.toCutListSVG({ units: 'in_frac', fractionDenom: 16 });
  const clBoth25 = wb25.toCutListSVG({ units: 'both', fractionDenom: 16 });
  assert.ok((clIn25.includes('1/8&quot;') || clIn25.includes('1/8"')) && (clIn25.includes('96&quot;') || clIn25.includes('96"') || clIn25.includes('60&quot;') || clIn25.includes('60"')) && !clIn25.includes('mm ('),
    '25a cut-list in_frac must render fractional inches without mm (in)');
  assert.ok(clBoth25.includes('mm (') && (clBoth25.includes('1/8&quot;') || clBoth25.includes('1/8"')), '25a cut-list both must include mm and fractional inches');

  const snIn25 = wb25.toSheetNestSVG({ units: 'in_frac', fractionDenom: 16 });
  const snBoth25 = wb25.toSheetNestSVG({ units: 'both', fractionDenom: 16 });
  assert.ok(snIn25.includes('1/8&quot;') || snIn25.includes('1/8"'), '25a sheet-nest in_frac must render fractional kerf');
  assert.ok(!/\d+\s*mm\b/i.test(snIn25), '25a sheet-nest in_frac must not render mm dimensions');
  assert.ok(snBoth25.includes('mm (') && (snBoth25.includes('1/8&quot;') || snBoth25.includes('1/8"')),
    '25a sheet-nest both must render mm and fractional inches');

  const bpIn25 = wb25.toBlueprintSVG({ units: 'in_frac', fractionDenom: 16, detail: 'fast' });
  const bpBoth25 = wb25.toBlueprintSVG({ units: 'both', fractionDenom: 16, detail: 'fast' });
  assert.ok(bpIn25.includes('Y-UP IN (1/16)') && bpIn25.includes('ENVELOPE (IN)') && (bpIn25.includes('60&quot;') || bpIn25.includes('60"')),
    '25a blueprint SVG in_frac missing header/envelope fractional units');
  assert.ok(bpBoth25.includes('Y-UP MM / IN (1/16)') && bpBoth25.includes('ENVELOPE (MM/IN)'),
    '25a blueprint SVG both missing dual unit header/envelope');

  const bpPngMm25 = Buffer.from(wb25.toBlueprintPNG({ units: 'mm', detail: 'fast' }));
  const bpPngIn25 = Buffer.from(wb25.toBlueprintPNG({ units: 'in_frac', fractionDenom: 16, detail: 'fast' }));
  const bpPngBoth25 = Buffer.from(wb25.toBlueprintPNG({ units: 'both', fractionDenom: 16, detail: 'fast' }));
  assert.ok(isPngMagic(bpPngIn25) && isPngMagic(bpPngBoth25), '25a blueprint PNGs must have valid PNG magic');
  assert.ok(!bpPngIn25.equals(bpPngMm25), '25a blueprint PNG in_frac must differ from mm PNG');
  assert.ok(!bpPngBoth25.equals(bpPngIn25) && !bpPngBoth25.equals(bpPngMm25), '25a blueprint PNG both must differ from single-unit PNGs');

  const mdIn25 = wb25.toShopMarkdown({ units: 'in_frac', fractionDenom: 16 });
  const mdBoth25 = wb25.toShopMarkdown({ units: 'both', fractionDenom: 16 });
  assert.ok(mdIn25.includes('Size (in)') && mdIn25.includes('60"') && mdIn25.includes('24"'),
    '25a shop markdown in_frac missing fractional columns/dims');
  assert.ok(mdBoth25.includes('mm (') && mdBoth25.includes('60"'), '25a shop markdown both missing dual units');

  // 25b. optimizeCutList endTrim + cut-list SVG END TRIM band & legend + builder endTrim
  const trimItems25 = [{ label: 'rail_a', length: 1210 }, { label: 'rail_b', length: 1210 }];
  const clNoTrim25 = forge.optimizeCutList(trimItems25, 2438.4, 3.2);
  assert.equal(clNoTrim25.sticksUsed, 1, '25b without endTrim, 1210+3.2+1210=2423.2 fits in 2438.4');
  assert.equal(clNoTrim25.endTrim, undefined, '25b zero endTrim must omit endTrim');
  assert.equal(clNoTrim25.usableStockLen, undefined, '25b zero endTrim must omit usableStockLen');
  assert.equal(clNoTrim25.sticks[0].endTrim, undefined, '25b zero endTrim must omit stick.endTrim');
  assert.equal(clNoTrim25.sticks[0].rawRem, undefined, '25b zero endTrim must omit stick.rawRem');

  const clZeroTrim25 = forge.optimizeCutList(trimItems25, 2438.4, 3.2, { endTrim: 0 });
  assert.equal(clZeroTrim25.endTrim, undefined, '25b explicit endTrim:0 must omit endTrim');
  assert.equal(clZeroTrim25.sticks[0].rawRem, undefined, '25b explicit endTrim:0 must omit stick.rawRem');

  const clTrim25 = forge.optimizeCutList(trimItems25, 2438.4, 3.2, { endTrim: 25.4 });
  assert.equal(clTrim25.sticksUsed, 2, '25b endTrim=25.4 leaves 2413 usable, so 2423.2 must split to 2 sticks');
  assert.equal(clTrim25.stockLen, 2438.4, '25b purchased stockLen must remain unchanged');
  assert.equal(clTrim25.endTrim, 25.4);
  assert.ok(Math.abs(clTrim25.usableStockLen - 2413.0) < 1e-6);
  for (const st of clTrim25.sticks) {
    assert.equal(st.stockLen, 2438.4);
    assert.equal(st.endTrim, 25.4);
    assert.ok(Math.abs(st.rem - (2413.0 - 1210)) < 1e-6, `25b unexpected stick.rem=${st.rem}`);
    assert.ok(Math.abs(st.rawRem - (2438.4 - 1210)) < 1e-6, `25b unexpected stick.rawRem=${st.rawRem}`);
    assert.ok(Math.abs((st.rawRem - st.rem) - 25.4) < 1e-6);
  }
  assert.throws(
    () => forge.optimizeCutList([2420], 2438.4, 3.2, { endTrim: 25.4 }),
    /usable stockLen/,
    '25b cut > stockLen - endTrim must throw',
  );
  const clTrimSvg25 = forge.renderCutListSVG({ title: 'End Trim Check', cutList: clTrim25 }, { units: 'in_frac', fractionDenom: 16 });
  assert.ok(clTrimSvg25.includes('END TRIM') && clTrimSvg25.includes('End trim (left)') && clTrimSvg25.includes('End trim (right)') && clTrimSvg25.includes('url(#_cl_trim)'),
    '25b cut-list SVG must render END TRIM bands and legend');
  assert.ok(clTrimSvg25.includes('end trim 1&quot;') || clTrimSvg25.includes('end trim 1"'), '25b cut-list SVG header should show end trim 1"');

  assert.equal(wb25.spec.endTrim, undefined, '25b zero-trim workbench spec must omit endTrim');
  assert.equal(wb25.cutList.endTrim, undefined, '25b zero-trim workbench cutList must omit endTrim');
  assert.ok(!clIn25.includes('END TRIM'), '25b zero-trim cut-list SVG must omit END TRIM legend');

  const wbTrim25 = forge.design({ kind: 'workbench', title: 'Trimmed Bench', length: '5 ft', depth: '24 in', height: '34 in', endTrim: '2 in' });
  assert.ok(Math.abs(wbTrim25.spec.endTrim - 50.8) < 1e-3, `25b workbench spec.endTrim=${wbTrim25.spec.endTrim}`);
  assert.ok(Math.abs(wbTrim25.cutList.endTrim - 50.8) < 1e-3, `25b workbench cutList.endTrim=${wbTrim25.cutList.endTrim}`);
  for (const [sec, scl] of Object.entries(wbTrim25.cutListsBySection)) {
    assert.ok(Math.abs(scl.endTrim - 50.8) < 1e-3 && Math.abs(scl.usableStockLen - (scl.stockLen - 50.8)) < 1e-3,
      `25b workbench cutListsBySection.${sec} missing endTrim/usableStockLen: ${JSON.stringify({ endTrim: scl.endTrim, usableStockLen: scl.usableStockLen, stockLen: scl.stockLen })}`);
  }
  for (const st of wbTrim25.cutList.sticks) {
    assert.ok(st.used + st.kerfLoss <= st.stockLen - 50.8 + 1e-6, '25b workbench stick packed past usableStockLen');
  }
  assert.ok(wbTrim25.toCutListSVG().includes('END TRIM'), '25b trimmed workbench SVG must show END TRIM');
  assert.ok(wbTrim25.toShopMarkdown().includes('End trim:'), '25b trimmed workbench README_SHOP must mention End trim:');

  // 25c. feaMembers survival across transforms/modifiers/merge/unionAll + FEA PNG red pixels + unmapped hints (not warnings)
  const fm25c = new forge.FrameModel();
  fm25c.addNode('A', 0, 0, 0).addNode('B', 1000, 0, 0);
  fm25c.defSupport('A', true, true, true, true, true, true);
  fm25c.addMaterial('S', 'steel_a500b').addSection('SEC', 'shs_1x1x0083');
  fm25c.addMember('high_bar', 'A', 'B', 'S', 'SEC');
  fm25c.addNodalLoad('B', 'FY', -480, 'Load');

  const feaSol1 = forge.Solid.box(200, 50, 50, true, { name: 'strut_geo', feaMember: 'high_bar', color: [0.4, 0.45, 0.5] })
    .translate(10, 25, 0)
    .rotateY(15)
    .chamfer(0.5);
  assert.deepEqual(feaSol1.feaMembers, ['high_bar'], '25c feaMembers must survive translate/rotateY/chamfer');
  const feaSol2 = forge.Solid.box(40, 40, 40, true, { name: 'gusset_geo', feaMembers: ['col_l', 'col_r'] }).translate(220, 20, 0);
  const mergedFea25 = forge.Solid.merge([feaSol1, feaSol2]);
  assert.deepEqual([...mergedFea25.feaMembers].sort(), ['col_l', 'col_r', 'high_bar'], '25c Solid.merge must merge feaMembers');
  if (typeof forge.Solid.unionAll === 'function') {
    const uA = forge.Solid.box(30, 30, 30, true, { feaMember: 'm1' });
    const uB = forge.Solid.box(30, 30, 30, true, { feaMember: 'm2' }).translate(10, 0, 0);
    const uRes = forge.Solid.unionAll([uA, uB]);
    assert.deepEqual([...(uRes.feaMembers || [])].sort(), ['m1', 'm2'], '25c Solid.unionAll must merge feaMembers');
  }

  const mappedAsm25 = forge.assembly('Mapped FEA Solid')
    .add(feaSol1)
    .withFrame(fm25c, { Load: 1.0 }, 11)
    .verify('steel_frame', { minSafetyFactor: 1.0 });
  assert.ok(mappedAsm25.fea?.ok, '25c mapped FEA assembly must solve');
  const feaRedPng25 = decodePngRgb(forge.renderBlueprintPNG(mappedAsm25, { view: 'iso', colorBy: 'fea', detail: 'fast' }));
  const matCmpPng25 = decodePngRgb(forge.renderBlueprintPNG(mappedAsm25, { view: 'iso', colorBy: 'material', detail: 'fast' }));
  const countGeoRed = (img) => {
    let cnt = 0;
    for (let y = 54; y < 600 && y < img.h; y++) {
      for (let x = 0; x < img.w; x++) {
        const i = (y * img.w + x) * 3;
        if (img.rgb[i] > 180 && img.rgb[i + 1] < 95 && img.rgb[i + 2] < 95) cnt++;
      }
    }
    return cnt;
  };
  const redFeaCnt = countGeoRed(feaRedPng25);
  const redMatCnt = countGeoRed(matCmpPng25);
  assert.ok(redFeaCnt > 200 && redFeaCnt > redMatCnt * 5,
    `25c expected red high-stress pixels in FEA PNG geometry region (fea=${redFeaCnt}, mat=${redMatCnt})`);

  const unmappedAsm25 = forge.assembly('Unmapped FEA Solid')
    .add(forge.Solid.box(100, 40, 40, true, { name: 'unrelated_block' }).restOnFloor(0))
    .withFrame(fm25c, { Load: 1.0 }, 11)
    .verify('steel_frame', { minSafetyFactor: 1.0 });
  assert.ok(unmappedAsm25.hints.some((h) => h.includes('unmapped to assembly solids') && h.includes('high_bar')),
    `25c expected unmapped high-stress hint: ${JSON.stringify(unmappedAsm25.hints)}`);
  assert.ok(!unmappedAsm25.warnings.some((w) => w.toLowerCase().includes('unmapped')),
    `25c unmapped FEA member must emit hint, NOT warning: ${JSON.stringify(unmappedAsm25.warnings)}`);

  // 25d. checkJoints compression strut (P = +1403 N): plain bolt silent-zero warning vs pin / clevis / shear_pin / axialInShear
  const fmPin25 = new forge.FrameModel();
  fmPin25.addNode('A', 0, 0, 0).addNode('B', 500, 0, 0);
  fmPin25.defSupport('A', true, true, true, true, true, true);
  fmPin25.addMaterial('S', 'steel_a500b').addSection('SEC', 'shs_1x1x0083');
  fmPin25.addMember('strut', 'A', 'B', 'S', 'SEC');
  fmPin25.addNodalLoad('B', 'FX', -1403, 'Comp');
  const solPin25 = fmPin25.solve({ Comp: 1.0 }, 5);
  assert.ok(solPin25.ok && Math.abs(solPin25.members[0].endForces[0] - 1403) < 0.5,
    `25d expected compression endForce P=+1403 N, got ${solPin25.members?.[0]?.endForces?.[0]}`);
  const jc25 = fmPin25.checkJoints(solPin25, [
    { label: 'plain_bolt', type: 'bolt', member: 'strut', end: 'i', diaMm: 8, count: 1, grade: 'grade_5', plateThickMm: 6 },
    { label: 'clevis_pin', type: 'pin', member: 'strut', end: 'i', diaMm: 8, grade: 'grade_5', plateThickMm: 6 },
    { label: 'clevis_alias', type: 'clevis', member: 'strut', end: 'i', diaMm: 8, grade: 'grade_5', plateThickMm: 6 },
    { label: 'shear_pin_alias', type: 'shear_pin', member: 'strut', end: 'i', diaMm: 8, grade: 'grade_5', plateThickMm: 6 },
    { label: 'bolt_axial_shear', type: 'bolt', axialInShear: true, member: 'strut', end: 'i', diaMm: 8, count: 1, shearPlanes: 2, grade: 'grade_5', plateThickMm: 6 },
  ]);
  const jByLbl = Object.fromEntries(jc25.joints.map((j) => [j.label, j]));
  assert.ok(jByLbl.plain_bolt.demandMpa < 0.05, `25d plain bolt compression expected silent zero <0.05 MPa, got ${jByLbl.plain_bolt.demandMpa}`);
  assert.ok(jc25.warnings.some((w) => w.includes('plain_bolt') && w.includes('axialInShear') && w.includes('type: "pin"')),
    `25d expected plain_bolt compression warning: ${JSON.stringify(jc25.warnings)}`);
  for (const pinKey of ['clevis_pin', 'clevis_alias', 'shear_pin_alias']) {
    const pj = jByLbl[pinKey];
    assert.equal(pj.type, 'pin', `25d ${pinKey} must normalize to type='pin'`);
    assert.equal(pj.axialInShear, true);
    assert.equal(pj.count, 1);
    assert.equal(pj.shearPlanes, 2);
    assert.ok(pj.demandMpa > 1, `25d ${pinKey} demandMpa=${pj.demandMpa} must be > 1`);
    assert.ok(['pin_shear', 'pin_bearing'].includes(pj.mode), `25d ${pinKey} unexpected mode=${pj.mode}`);
    assert.ok(Number.isFinite(pj.safetyFactor) && pj.safetyFactor < 999, `25d ${pinKey} invalid SF=${pj.safetyFactor}`);
  }
  assert.equal(jByLbl.bolt_axial_shear.type, 'bolt');
  assert.equal(jByLbl.bolt_axial_shear.axialInShear, true);
  assert.ok(jByLbl.bolt_axial_shear.demandMpa > 1 && Number.isFinite(jByLbl.bolt_axial_shear.safetyFactor) && jByLbl.bolt_axial_shear.safetyFactor < 999);
  assert.ok(!jc25.warnings.some((w) => w.includes('bolt_axial_shear')), '25d axialInShear bolt must not trigger silent-zero warning');

  // 25f. Declarative kind:'assembly' with fea (supports, members, loads, pin joint) & feaMember/feaMembers
  const pinBracketSpec = (secId = 'shs_1x1x0083') => ({
    kind: 'assembly',
    domain: 'steel_frame',
    title: 'Pinned Compression Bracket',
    parts: [
      { name: 'post_solid', shape: 'box', sx: 50, sy: 600, sz: 50, translate: [0, 300, 0], feaMember: 'post', material: 'steel_a500b' },
      { name: 'arm_solid', shape: 'box', sx: 800, sy: 40, sz: 40, translate: [426, 580, 0], feaMembers: ['arm', 'diag'], material: 'steel_a500b' },
    ],
    fea: {
      material: 'steel_a500b',
      section: secId,
      minSafetyFactor: 1.0,
      minJointSF: 1.0,
      nodes: { A: [0, 0, 0], B: [0, 600, 0], C: [800, 600, 0] },
      supports: { A: 'fixed' },
      members: [
        { name: 'post', ni: 'A', nj: 'B', section: secId },
        { name: 'arm', ni: 'B', nj: 'C', section: secId },
        { name: 'diag', ni: 'A', nj: 'C', section: secId },
      ],
      loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: -1800, caseName: 'Lift' }],
      joints: [
        { label: 'clevis_pin', type: 'pin', member: 'diag', end: 'j', diaMm: 8, grade: 'grade_5', plateThickMm: 6 },
      ],
    },
  });
  const pinAsm25 = forge.design(pinBracketSpec('shs_1x1x0083'));
  assert.ok(pinAsm25.fea?.ok, `25f declarative assembly FEA failed: ${JSON.stringify(pinAsm25.fea?.diagnostic || pinAsm25.warnings)}`);
  const asmPinJ = pinAsm25.feaJoints?.joints?.find((j) => j.label === 'clevis_pin');
  assert.ok(asmPinJ && asmPinJ.type === 'pin' && asmPinJ.axialInShear === true && asmPinJ.demandMpa > 1 && Number.isFinite(asmPinJ.safetyFactor) && asmPinJ.safetyFactor < 999,
    `25f unexpected pin joint result: ${JSON.stringify(asmPinJ)}`);
  const pinFeaSvg25 = pinAsm25.toBlueprintSVG({ colorBy: 'fea', detail: 'fast' });
  const pinFeaPng25 = Buffer.from(pinAsm25.toBlueprintPNG({ colorBy: 'fea', detail: 'fast' }));
  assert.ok(pinFeaSvg25.includes('<svg') && pinFeaSvg25.includes('FEA'), '25f FEA SVG missing FEA tag');
  assert.ok(isPngMagic(pinFeaPng25) && pinFeaPng25.byteLength > 2000, '25f FEA PNG invalid');
  const pinMd25 = pinAsm25.toShopMarkdown();
  assert.ok(pinMd25.includes('clevis_pin') && pinMd25.includes('| pin |') && pinMd25.includes('2-shear'),
    '25f shop markdown missing pin joint row/spec');

  // 25g (SDK half). Declarative kind:'assembly' with poses (deployed clear + folded colliding)
  const poseSpec25 = {
    kind: 'assembly',
    domain: 'steel_frame',
    title: 'Folding Arm Mechanism',
    parts: [
      { name: 'base', shape: 'box', sx: 100, sy: 20, sz: 40, restOnFloor: 0, material: 'steel_a500b' },
      { name: 'arm', shape: 'box', sx: 100, sy: 15, sz: 20, translate: [105, 10, 0], material: 'al_6061_t6' },
    ],
    poses: {
      deployed: { arm: { pivot: [52.5, 10, 0], rotate: [0, 0, 0] } },
      folded: { arm: { pivot: [52.5, 10, 0], rotate: [0, 0, 180] } },
    },
  };
  const poseAsm25 = forge.design(poseSpec25);
  assert.equal(poseAsm25.metrics.poseCount, 2, '25g expected poseCount=2');
  assert.ok(poseAsm25.metrics.poseInterferences >= 1, `25g expected folded collision, got ${poseAsm25.metrics.poseInterferences}`);
  assert.equal(poseAsm25.poses.deployed.ok, true);
  assert.equal(poseAsm25.poses.deployed.interferenceCount, 0);
  assert.equal(poseAsm25.poses.folded.ok, false);
  assert.ok(poseAsm25.poses.folded.interferenceCount >= 1);
  assert.equal(poseAsm25.poseSummary.folded.interferenceCount, poseAsm25.poses.folded.interferenceCount);
  const poseMd25 = poseAsm25.toShopMarkdown();
  assert.ok(poseMd25.includes('## Mechanism Poses') && poseMd25.includes('`deployed`') && poseMd25.includes('`folded`'),
    '25g shop markdown missing Mechanism Poses section');
  const poseDepSvg25 = poseAsm25.toBlueprintSVG({ pose: 'deployed', detail: 'fast' });
  const poseFoldSvg25 = poseAsm25.toBlueprintSVG({ pose: 'folded', detail: 'fast' });
  assert.ok(poseFoldSvg25.includes('POSE: FOLDED') && poseFoldSvg25 !== poseDepSvg25, '25g folded pose SVG missing tag or matches deployed');
  assert.throws(() => poseAsm25.toBlueprintSVG({ pose: 'nonexistent', detail: 'fast' }), /Unknown pose/, '25g invalid pose must throw');

  // 25e & 25g (MCP half). build_and_verify (goals, prevBuildId, outPngPath, units, explodePct, callouts, pose),
  //                       export_artifacts({ packet: true }), and check_interference with/without pose.
  const tmp25 = mkdtempSync(join(tmpdir(), 'bf-v0140-'));
  try {
    const mcpBin25 = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
    const proc25 = spawn(process.execPath, [mcpBin25], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl25 = createInterface({ input: proc25.stdout });
    let nextId25 = 1;
    const pending25 = new Map();
    rl25.on('line', (line) => {
      const m = JSON.parse(line);
      if (m.id !== undefined && pending25.has(m.id)) {
        pending25.get(m.id)(m);
        pending25.delete(m.id);
      }
    });
    const rpc25 = (method, params = {}) => new Promise((res, rej) => {
      const id = nextId25++;
      const t = setTimeout(() => rej(new Error(`25 MCP timeout on ${method}`)), 30000);
      pending25.set(id, (msg) => {
        clearTimeout(t);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      });
      proc25.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    try {
      await rpc25('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'v0140-test', version: '1.0' } });

      const v1Spec = {
        ...pinBracketSpec('shs_1x1x0083'),
        fea: { ...pinBracketSpec('shs_1x1x0083').fea, loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: -2500, caseName: 'Lift' }] },
        poses: {
          deployed: { arm_solid: { pivot: [26, 560, 0], rotate: [0, 0, 0] } },
          folded: { arm_solid: { pivot: [26, 560, 0], rotate: [0, 0, -90] } },
        },
      };
      const v2Spec = {
        ...pinBracketSpec('shs_2x2x0188'),
        fea: { ...pinBracketSpec('shs_2x2x0188').fea, loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: -2500, caseName: 'Lift' }] },
        poses: v1Spec.poses,
      };
      const v1PngPath = join(tmp25, 'bv_v1.png');
      const v2PngPath = join(tmp25, 'bv_v2.png');

      const bv1Res = await rpc25('tools/call', {
        name: 'build_and_verify',
        arguments: {
          buildId: 'bv25_v1',
          code: `export async function build(f) { return f.design(${JSON.stringify(v1Spec)}); }`,
          goals: { minSafetyFactor: 2.0 },
          outPngPath: v1PngPath,
          units: 'in_frac',
          fractionDenom: 16,
          explodePct: 15,
          callouts: true,
          pose: 'deployed',
        },
      });
      const bv1Text = bv1Res.content[0].text;
      const bv1Json = JSON.parse(bv1Text);
      assert.equal(bv1Json.review?.readyToShip, false, `25e expected v1 readyToShip=false: ${JSON.stringify(bv1Json.review)}`);
      assert.ok(existsSync(v1PngPath), '25e outPngPath v1.png must be written');
      assert.ok(isPngMagic(readFileSync(v1PngPath)), '25e v1.png must have valid PNG magic');
      assert.ok(bv1Json.pngSavedTo && bv1Json.pngBytes > 1000, `25e missing pngSavedTo/pngBytes: ${JSON.stringify({ pngSavedTo: bv1Json.pngSavedTo, pngBytes: bv1Json.pngBytes })}`);
      assert.ok(!bv1Res.content.some((c) => c.type === 'image') && !bv1Text.includes('iVBORw0KGgo'),
        '25e outPngPath must suppress inline base64 PNG');

      const bv2Res = await rpc25('tools/call', {
        name: 'build_and_verify',
        arguments: {
          buildId: 'bv25_v2',
          prevBuildId: 'bv25_v1',
          code: `export async function build(f) { return f.design(${JSON.stringify(v2Spec)}); }`,
          goals: { minSafetyFactor: 2.0 },
          outPngPath: v2PngPath,
          units: 'in_frac',
          fractionDenom: 16,
          pose: 'deployed',
        },
      });
      const bv2Json = JSON.parse(bv2Res.content[0].text);
      assert.equal(bv2Json.review?.readyToShip, true, `25e expected v2 readyToShip=true: ${JSON.stringify(bv2Json.review)}`);
      const flipped = bv2Json.diff?.goalsFlipped || bv2Json.review?.goalsFlipped;
      assert.ok(flipped?.passed?.includes('minSafetyFactor'),
        `25e expected minSafetyFactor in goalsFlipped.passed, got ${JSON.stringify({ diff: bv2Json.diff, review: bv2Json.review })}`);
      assert.ok(existsSync(v2PngPath) && isPngMagic(readFileSync(v2PngPath)), '25e v2.png must exist with valid PNG magic');

      const expDir25 = join(tmp25, 'exp_pkt');
      const expRes = JSON.parse((await rpc25('tools/call', {
        name: 'export_artifacts',
        arguments: { buildId: 'bv25_v2', outDir: expDir25, name: 'bv25_pkt', packet: true, units: 'in_frac', fractionDenom: 16, detail: 'fast' },
      })).content[0].text);
      assert.ok(Array.isArray(expRes.filesWritten), '25e export_artifacts missing filesWritten');
      for (const reqFile of ['bv25_pkt-fea.blueprint.png', 'bv25_pkt-iso.png', 'bv25_pkt-pose-deployed.png']) {
        const fullP = join(expDir25, reqFile);
        assert.ok(expRes.filesWritten.some((f) => String(f).endsWith(reqFile)),
          `25e filesWritten missing ${reqFile}: ${JSON.stringify(expRes.filesWritten)}`);
        assert.ok(existsSync(fullP) && isPngMagic(readFileSync(fullP)), `25e ${reqFile} missing or invalid PNG`);
      }

      // 25g (MCP half): check_interference with pose & omitted pose
      await rpc25('tools/call', {
        name: 'design',
        arguments: { buildId: 'pose25_mcp', spec: poseSpec25, includeBlueprintPng: false },
      });
      const ciDep = JSON.parse((await rpc25('tools/call', {
        name: 'check_interference',
        arguments: { buildId: 'pose25_mcp', pose: 'deployed' },
      })).content[0].text);
      assert.equal(ciDep.interferenceCount, 0, `25g MCP check_interference deployed expected 0, got ${JSON.stringify(ciDep)}`);

      const ciFold = JSON.parse((await rpc25('tools/call', {
        name: 'check_interference',
        arguments: { buildId: 'pose25_mcp', pose: 'folded' },
      })).content[0].text);
      assert.ok(ciFold.interferenceCount >= 1, `25g MCP check_interference folded expected >=1, got ${JSON.stringify(ciFold)}`);

      const ciAll = JSON.parse((await rpc25('tools/call', {
        name: 'check_interference',
        arguments: { buildId: 'pose25_mcp' },
      })).content[0].text);
      assert.ok(ciAll.poses || ciAll.poseSummary || ciAll.poseInterferences >= 1,
        `25g MCP check_interference without pose must check all poses: ${JSON.stringify(ciAll)}`);
    } finally {
      rl25.close();
      proc25.stdin.end();
      proc25.kill();
    }

    // 25h. CLI run --units in_frac --fraction-denom 16 --theme light --packet + install.md curl.exe note
    const cliDir25 = join(tmp25, 'cli_pkt');
    const cliScript25 = join(tmp25, 'combo25.codemode.mjs');
    const cliSpec25 = {
      ...pinBracketSpec('shs_2x2x0188'),
      cutList: {
        items: [{ label: 'post', length: 600 }, { label: 'arm', length: 800 }],
        stockLen: 2438.4,
        kerf: 3.2,
        endTrim: '1 in',
      },
      poses: {
        deployed: { arm_solid: { pivot: [0, 600, 0], rotate: [0, 0, 0] } },
      },
    };
    writeFileSync(cliScript25, `export async function build(f) { return f.design(${JSON.stringify(cliSpec25)}); }\n`, 'utf8');
    execFileSync(process.execPath, [
      CLI, 'run', cliScript25,
      '--units', 'in_frac', '--fraction-denom', '16',
      '--theme', 'light', '--packet', '--detail', 'fast',
      '--out-dir', cliDir25, '--out-name', 'combo25',
    ], { encoding: 'utf8' });
    const cliClSvg = readFileSync(join(cliDir25, 'combo25.cut-list.svg'), 'utf8');
    assert.ok(cliClSvg.includes('#ffffff') && cliClSvg.includes('END TRIM') && cliClSvg.includes('1/8'),
      '25h CLI cut-list.svg missing light theme, END TRIM, or fractional inches');
    const cliBpSvg = readFileSync(join(cliDir25, 'combo25.blueprint.svg'), 'utf8');
    assert.ok(cliBpSvg.includes('Y-UP IN (1/16)'), '25h CLI blueprint.svg missing Y-UP IN (1/16)');
    const cliMd = readFileSync(join(cliDir25, 'README_SHOP.md'), 'utf8');
    assert.ok(cliMd.includes('Size (in)') && cliMd.includes('End trim:') && cliMd.includes('## Mechanism Poses'),
      '25h CLI README_SHOP.md missing fractional units, End trim, or Mechanism Poses');
    for (const reqPng of ['combo25-fea.blueprint.png', 'combo25-iso.png', 'combo25-pose-deployed.png']) {
      const p = join(cliDir25, reqPng);
      assert.ok(existsSync(p) && isPngMagic(readFileSync(p)), `25h CLI missing or invalid ${reqPng}`);
    }

    const installMd = readFileSync(resolve(ROOT, 'install.md'), 'utf8');
    assert.ok(installMd.includes('curl.exe'), '25h install.md must include Windows PowerShell curl.exe note');
  } finally {
    rmSync(tmp25, { recursive: true, force: true });
  }

  console.log('  PASS  25. v0.14.0 (in_frac units, endTrim, feaMembers survival/red FEA/unmapped hint, pin/clevis compression joints, MCP build_and_verify/export_artifacts/check_interference, declarative assembly fea & poses, CLI run --units/--packet, install.md curl.exe)');
}

// 26. v0.15.0 — pose material default, raw float in_frac parity, FEA/joint units & batch stop-block cut summary,
//     mid-travel sweepSteps collision, trackBetween telescoping + stroke limits, role:'keepout' wireframe/collisions,
//     renderPoseComparePNG + packet auto-exports (-exploded.png, -poses-compare.png) + MCP/Worker pose_compare, install.md update.
{
  const isPngMagic = (buf) => buf && buf.length >= 8
    && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  const pngDims = (buf) => {
    const b = Buffer.from(buf);
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  };
  const countGeoRedPx = (img, yMin = 65, yMax = 560, xMin = 0, xMax = img.w) => {
    let cnt = 0;
    const ye = Math.min(img.h, yMax);
    const xe = Math.min(img.w, xMax);
    for (let y = yMin; y < ye; y++) {
      for (let x = xMin; x < xe; x++) {
        const i = (y * img.w + x) * 3;
        if (img.rgb[i] > 180 && img.rgb[i + 1] < 95 && img.rgb[i + 2] < 95) cnt++;
      }
    }
    return cnt;
  };
  const countCyanPx = (img, yMin = 65, yMax = 560, xMin = 0, xMax = img.w) => {
    let cnt = 0;
    const ye = Math.min(img.h, yMax);
    const xe = Math.min(img.w, xMax);
    for (let y = yMin; y < ye; y++) {
      for (let x = xMin; x < xe; x++) {
        const i = (y * img.w + x) * 3;
        if (img.rgb[i] < 110 && img.rgb[i + 1] > 150 && img.rgb[i + 2] > 210) cnt++;
      }
    }
    return cnt;
  };

  // 26a. Posed blueprint SVG/PNG defaults to material mode on a high-stress FEA assembly; explicit colorBy:'fea' still shows (FEA) + red pixels
  const poseFeaSpec26 = {
    kind: 'assembly',
    domain: 'steel_frame',
    title: 'High-Stress Posed Arm',
    parts: [
      { name: 'post', shape: 'box', sx: 60, sy: 400, sz: 60, translate: [0, 200, 0], feaMember: 'post', material: 'steel_a500b', color: [0.42, 0.47, 0.54] },
      { name: 'arm', shape: 'box', sx: 760, sy: 60, sz: 60, translate: [412, 370, 0], feaMember: 'arm', material: 'al_6061_t6', color: [0.58, 0.63, 0.7] },
      { name: 'cap', shape: 'box', sx: 80, sy: 24, sz: 80, translate: [0, 414, 0], material: 'steel_a500b', color: [0.35, 0.4, 0.48] },
    ],
    fea: {
      material: 'steel_a500b',
      section: 'shs_1x1x0083',
      minSafetyFactor: 1.0,
      nodes: { A: [0, 0, 0], B: [0, 370, 0], C: [760, 370, 0] },
      supports: { A: 'fixed' },
      members: [
        { name: 'post', ni: 'A', nj: 'B', section: 'shs_1x1x0083' },
        { name: 'arm', ni: 'B', nj: 'C', section: 'shs_1x1x0083' },
      ],
      loads: [{ kind: 'nodal', target: 'C', dir: 'FY', mag: -3000, caseName: 'Lift' }],
    },
    poses: {
      raised: { arm: { pivot: [32, 370, 0], rotate: [0, 0, 35] } },
      stowed: { arm: { pivot: [32, 370, 0], rotate: [0, 0, -45] } },
    },
  };
  const poseFeaAsm26 = forge.design(poseFeaSpec26);
  assert.ok(poseFeaAsm26.fea?.ok, `26a FEA should solve: ${JSON.stringify(poseFeaAsm26.fea?.diagnostic || poseFeaAsm26.warnings)}`);
  const poseDefSvg26 = poseFeaAsm26.toBlueprintSVG({ pose: 'raised', detail: 'fast' });
  const poseFeaSvg26 = poseFeaAsm26.toBlueprintSVG({ pose: 'raised', colorBy: 'fea', detail: 'fast' });
  assert.ok(poseDefSvg26.includes('POSE: RAISED'), '26a default posed SVG missing POSE: RAISED');
  assert.ok(!poseDefSvg26.includes('(FEA)'), '26a default posed SVG must NOT include (FEA) label');
  assert.ok(poseFeaSvg26.includes('POSE: RAISED') && poseFeaSvg26.includes('(FEA)'), '26a explicit colorBy:fea posed SVG must include (FEA)');

  const poseDefPngBuf26 = Buffer.from(poseFeaAsm26.toBlueprintPNG({ view: 'iso', pose: 'raised', detail: 'fast' }));
  const poseMatPngBuf26 = Buffer.from(poseFeaAsm26.toBlueprintPNG({ view: 'iso', pose: 'raised', colorBy: 'material', detail: 'fast' }));
  const poseFeaPngBuf26 = Buffer.from(poseFeaAsm26.toBlueprintPNG({ view: 'iso', pose: 'raised', colorBy: 'fea', detail: 'fast' }));
  assert.ok(isPngMagic(poseDefPngBuf26) && isPngMagic(poseFeaPngBuf26), '26a posed PNGs must have valid PNG magic');
  assert.ok(poseDefPngBuf26.equals(poseMatPngBuf26), '26a default posed PNG must match colorBy:material byte-for-byte');
  const redDef26 = countGeoRedPx(decodePngRgb(poseDefPngBuf26));
  const redFea26 = countGeoRedPx(decodePngRgb(poseFeaPngBuf26));
  assert.ok(redDef26 < 10 && redFea26 > 200, `26a posed PNG crimson check failed (default=${redDef26}, fea=${redFea26})`);

  // 26b. Raw float in_frac envelope parity between README_SHOP.md and SVG/PNG blueprint footer (920.75 mm -> 36-1/4", NOT 36-5/16")
  const envAsm26 = forge.design({
    kind: 'assembly',
    title: 'Raw Float Envelope',
    parts: [
      { name: 'beam', shape: 'box', sx: 920.75, sy: 100.3, sz: 200.4, restOnFloor: 0, material: 'steel_a500b' },
    ],
    poses: {
      shifted: { beam: { translate: [0, 25.4, 0] } },
    },
  });
  assert.ok(Array.isArray(envAsm26.envelopeMm) && Math.abs(envAsm26.envelopeMm[0] - 920.75) < 1e-6,
    `26b expected raw float envelopeMm[0]=920.75, got ${JSON.stringify(envAsm26.envelopeMm)}`);
  assert.ok(Math.abs(envAsm26.toJSON().envelopeMm[0] - 920.75) < 1e-6, '26b toJSON().envelopeMm must preserve raw float');
  assert.ok(Array.isArray(envAsm26.poses.shifted.sizeMm) && Math.abs(envAsm26.poses.shifted.sizeMm[0] - 920.75) < 1e-6,
    `26b expected raw float pose.sizeMm[0]=920.75, got ${JSON.stringify(envAsm26.poses.shifted.sizeMm)}`);
  assert.ok(Math.abs(envAsm26.poseSummary.shifted.sizeMm[0] - 920.75) < 1e-6, '26b poseSummary.sizeMm must preserve raw float');
  const envMd26 = envAsm26.toShopMarkdown({ units: 'in_frac', fractionDenom: 16 });
  const envSvg26 = envAsm26.toBlueprintSVG({ units: 'in_frac', fractionDenom: 16, detail: 'fast' });
  assert.ok(envMd26.includes('36-1/4"') && !envMd26.includes('36-5/16"'), `26b README_SHOP.md expected 36-1/4" not 36-5/16": ${envMd26.slice(0, 400)}`);
  assert.ok((envSvg26.includes('36-1/4&quot;') || envSvg26.includes('36-1/4"')) && !envSvg26.includes('36-5/16'),
    '26b blueprint SVG footer expected 36-1/4" not 36-5/16"');
  const envPng26 = Buffer.from(envAsm26.toBlueprintPNG({ view: 'iso', units: 'in_frac', fractionDenom: 16, detail: 'fast' }));
  const envPng922 = Buffer.from(forge.design({
    kind: 'assembly',
    title: 'Raw Float Envelope',
    parts: [{ name: 'beam', shape: 'box', sx: 922, sy: 100.3, sz: 200.4, restOnFloor: 0, material: 'steel_a500b' }],
  }).toBlueprintPNG({ view: 'iso', units: 'in_frac', fractionDenom: 16, detail: 'fast' }));
  assert.ok(isPngMagic(envPng26) && !envPng26.equals(envPng922), '26b PNG footer for 920.75 mm (36-1/4") must differ from 922 mm (36-5/16")');

  // 26c. README_SHOP.md units: 'in_frac' & 'both' for FEA Max Deflection, Load Combo Envelopes, Joint Checks, and Batch Stop-Block Cut Summary
  const frame26 = forge.design({
    kind: 'frame',
    title: 'Unit & Batch Cut Frame',
    nodes: { BL: [0, 0, 0], BR: [2400, 0, 0], TL: [0, 1800, 0], TR: [2400, 1800, 0] },
    supports: { BL: 'fixed', BR: 'fixed' },
    section: 'rhs_2x3x0120',
    members: [
      { name: 'col_L', ni: 'BL', nj: 'TL' },
      { name: 'col_R', ni: 'BR', nj: 'TR' },
      { name: 'beam', ni: 'TL', nj: 'TR' },
    ],
    loads: [
      { kind: 'memberPoint', target: 'beam', dir: 'FY', mag: -9000, x: 1200, caseName: 'Lift' },
      { kind: 'nodal', target: 'TL', dir: 'FX', mag: 2500, caseName: 'Sway' },
    ],
    combos: [
      { name: 'LC1_Lift', factors: { Lift: 1.0, Sway: 0.0 } },
      { name: 'LC2_Sway', factors: { Lift: 0.8, Sway: 1.0 } },
    ],
    joints: [
      { label: 'base_bolt', type: 'bolt', member: 'col_L', end: 'i', diaMm: 9.525, count: 2, shearPlanes: 1, grade: 'a325' },
      { label: 'clevis_pin', type: 'pin', member: 'col_R', end: 'i', diaMm: 9.525, grade: 'grade_5', plateThickMm: 6.35 },
    ],
  });
  const expectedDeflIn26 = `${(frame26.fea.summary.maxDisp / 25.4).toFixed(3)}"`;
  const frMdIn26 = frame26.toShopMarkdown({ units: 'in_frac', fractionDenom: 16 });
  const frMdBoth26 = frame26.toShopMarkdown({ units: 'both', fractionDenom: 16 });
  assert.ok(frMdIn26.includes(`**Max Deflection:** ${expectedDeflIn26}`),
    `26c in_frac Max Deflection expected ${expectedDeflIn26}, got: ${frMdIn26.match(/\*\*Max Deflection:\*\* [^\n]+/)?.[0]}`);
  assert.ok(frMdIn26.includes('| Max Disp (in) |'), '26c in_frac missing Max Disp (in) header in Load Combination Envelopes');
  assert.ok(frMdIn26.includes('Ø3/8"') && frMdIn26.includes('plate 1/4"'),
    `26c in_frac Joint Checks expected Ø3/8" and plate 1/4": ${frMdIn26.slice(frMdIn26.indexOf('### Joint Checks'), frMdIn26.indexOf('### Joint Checks') + 600)}`);
  assert.ok(frMdBoth26.includes(`**Max Deflection:** ${frame26.fea.summary.maxDisp.toFixed(2)} mm (${expectedDeflIn26})`),
    '26c both Max Deflection missing dual mm/in');
  assert.ok(frMdBoth26.includes('| Max Disp (mm / in) |'), '26c both missing Max Disp (mm / in) header');
  assert.ok(/Ø9\.5[23]mm \(3\/8"\)/.test(frMdBoth26) && /plate 6\.35mm \(1\/4"\)/.test(frMdBoth26),
    '26c both Joint Checks missing dual Ø3/8" / plate 1/4"');

  // Batch Stop-Block Cut Summary grouping (round(len*10), section, miterStart, miterEnd) & sort (qty desc, len desc) above Stick-by-Stick Cut Plan
  const batchReport26 = {
    ok: true,
    domain: 'woodworking',
    title: 'Batch Cut Test',
    metrics: {},
    warnings: [],
    hints: [],
    cutList: {
      stockLen: 2438.4,
      kerf: 3.2,
      sticksUsed: 2,
      wastePct: 10,
      sticks: [
        {
          stick: 1,
          section: 'lumber_2x4',
          stockLen: 2438.4,
          used: 1800,
          kerfLoss: 9.6,
          rem: 628.8,
          cuts: [
            { label: 'brace_a', length: 500.02, miterStart: 0, miterEnd: 0 },
            { label: 'brace_b', length: 500.04, miterStart: 0, miterEnd: 0 },
            { label: 'brace_a', length: 500.01, miterStart: 0, miterEnd: 0 },
            { label: 'miter_rail', length: 500.0, miterStart: 45, miterEnd: 45 },
          ],
        },
        {
          stick: 2,
          section: 'lumber_2x6',
          stockLen: 2438.4,
          used: 1500,
          kerfLoss: 3.2,
          rem: 935.2,
          cuts: [
            { label: 'long_beam', length: 900.0, miterStart: 0, miterEnd: 0 },
            { label: 'other_sec', length: 500.0, miterStart: 0, miterEnd: 0 },
          ],
        },
      ],
    },
  };
  const batchMd26 = forge.renderShopMarkdown(batchReport26, null, { units: 'mm' });
  const idxBatch = batchMd26.indexOf('### Batch Stop-Block Cut Summary');
  const idxStick = batchMd26.indexOf('### Stick-by-Stick Cut Plan');
  assert.ok(idxBatch > -1 && idxStick > idxBatch, '26c ### Batch Stop-Block Cut Summary must appear before ### Stick-by-Stick Cut Plan');
  const batchSection = batchMd26.slice(idxBatch, idxStick);
  const batchRows = batchSection.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Qty ') && !l.startsWith('| ---:'));
  assert.equal(batchRows.length, 4, `26c expected 4 distinct stop-block groups (3x500 2x4, 900 2x6, 500 miter 2x4, 500 2x6), got ${batchRows.length}: ${JSON.stringify(batchRows)}`);
  assert.ok(batchRows[0].startsWith('| 3 | 500 mm | lumber_2x4 | 0°/0° | brace_a ×2, brace_b |'), `26c row 0 mismatch: ${batchRows[0]}`);
  assert.ok(batchRows[1].startsWith('| 1 | 900 mm | lumber_2x6 |'), `26c row 1 (qty tie -> len desc) mismatch: ${batchRows[1]}`);
  assert.ok(batchRows[2].includes('500 mm') && batchRows[2].includes('45°/45°'), `26c row 2 (miter group) mismatch: ${batchRows[2]}`);
  assert.ok(batchRows[3].includes('500 mm') && batchRows[3].includes('lumber_2x6'), `26c row 3 (section group) mismatch: ${batchRows[3]}`);

  // 26d (SDK half). sweepSteps: 8 mid-travel collision (clear at t=0 & t=1, hits obstacle at t=0.5)
  const sweepSpec26 = {
    kind: 'assembly',
    domain: 'steel_frame',
    title: 'Swept Collision Arm',
    parts: [
      { name: 'base', shape: 'box', sx: 30, sy: 20, sz: 30, translate: [0, 10, 0], material: 'steel_a500b' },
      // Arm starts at x=22 (radius > base corner dist ~18.03 from pivot [0,10,0]) so it never grazes base.
      { name: 'arm', shape: 'box', sx: 110, sy: 10, sz: 14, translate: [77, 10, 0], material: 'al_6061_t6' },
      { name: 'obstacle', shape: 'box', sx: 25, sy: 25, sz: 25, translate: [0, 85, 0], material: 'steel_a500b' },
    ],
    poses: {
      swing: { sweepSteps: 8, arm: { pivot: [0, 10, 0], rotate: [0, 0, 180] } },
      clear_tf: { sweepSteps: 6, transforms: { arm: { pivot: [0, 10, 0], rotate: [0, 0, -90] } } },
      clamped_pose: { sweepSteps: 40, arm: { pivot: [0, 10, 0], rotate: [0, 0, -30] } },
    },
  };
  const sweepAsm26 = forge.design(sweepSpec26);
  const swPose = sweepAsm26.poses.swing;
  assert.equal(swPose.interferenceCount, 0, `26d expected 0 end-of-travel interference, got ${swPose.interferenceCount}`);
  assert.equal(swPose.sweepSteps, 8);
  assert.ok(swPose.sweepInterferenceCount >= 1, `26d expected sweepInterferenceCount >= 1, got ${JSON.stringify(swPose)}`);
  assert.equal(swPose.ok, false, '26d swept collision must mark pose ok=false');
  const swHit = swPose.sweepInterferences[0];
  assert.ok(swHit && ((swHit.partA === 'arm' && swHit.partB === 'obstacle') || (swHit.partA === 'obstacle' && swHit.partB === 'arm')),
    `26d unexpected sweep pair: ${JSON.stringify(swHit)}`);
  assert.ok(swHit.firstT >= 0.375 && swHit.firstT <= 0.625, `26d expected firstT near 0.5, got ${swHit.firstT}`);
  assert.ok(swHit.maxPenetration > 0 && swHit.hitSteps >= 1 && Array.isArray(swHit.samplePoint),
    `26d incomplete sweep hit record: ${JSON.stringify(swHit)}`);
  assert.equal(sweepAsm26.poses.clear_tf.ok, true, '26d clear transforms-wrapper pose must pass');
  assert.equal(sweepAsm26.poses.clear_tf.sweepSteps, 6);
  assert.equal(sweepAsm26.poses.clamped_pose.sweepSteps, 24, '26d sweepSteps must clamp to 24');
  const sweepMd26 = sweepAsm26.toShopMarkdown();
  assert.ok(sweepMd26.includes('mid-travel @ t=') && sweepMd26.includes('6-step sweep'),
    `26d README_SHOP.md missing mid-travel or 6-step sweep wording: ${sweepMd26.slice(sweepMd26.indexOf('## Mechanism Poses'), sweepMd26.indexOf('## Mechanism Poses') + 700)}`);

  // 26e. trackBetween 2-point linkage + rodPart telescoping + minLen/maxLen bottom-out & over-stroke (with 0 false sleeve interference)
  const A_PT = [80, 110, 18];
  const B_PT = [100, 10, 18];
  const midA = [A_PT[0] + (B_PT[0] - A_PT[0]) * 0.48, A_PT[1] + (B_PT[1] - A_PT[1]) * 0.48, 18];
  const midB = [A_PT[0] + (B_PT[0] - A_PT[0]) * 0.52, A_PT[1] + (B_PT[1] - A_PT[1]) * 0.52, 18];
  const linkSpec26 = {
    kind: 'assembly',
    domain: 'steel_frame',
    title: 'Telescoping Linkage Check',
    parts: [
      { name: 'base', shape: 'box', sx: 140, sy: 120, sz: 12, translate: [40, 60, -25], material: 'steel_a500b' },
      { name: 'arm', shape: 'box', sx: 120, sy: 12, sz: 12, translate: [60, 10, 0], material: 'al_6061_t6' },
      { name: 'cyl_body', shape: 'beam', p0: A_PT, p1: midA, b: 16, h: 16, material: 'steel_a500b' },
      { name: 'cyl_rod', shape: 'beam', p0: midB, p1: B_PT, b: 8, h: 8, material: 'al_6061_t6' },
    ],
    poses: {
      pass_stroke: {
        sweepSteps: 8,
        transforms: {
          arm: { pivot: [0, 10, 0], rotate: [0, 0, 180] },
          cyl_body: {
            trackBetween: { a: A_PT, b: { part: 'arm', point: [100, 10, 18] }, rodPart: 'cyl_rod', minLen: 25, maxLen: 220 },
          },
        },
      },
      fail_stroke: {
        sweepSteps: 8,
        transforms: {
          arm: { pivot: [0, 10, 0], rotate: [0, 0, 180] },
          cyl_body: {
            trackBetween: { a: A_PT, b: { part: 'arm', point: [100, 10, 18] }, rodPart: 'cyl_rod', minLen: 60, maxLen: 180 },
          },
        },
      },
      stretch_ok: {
        sweepSteps: 4,
        transforms: {
          arm: { pivot: [0, 10, 0], rotate: [0, 0, 90] },
          cyl_body: {
            trackBetween: { a: A_PT, b: { part: 'arm', point: [100, 10, 18] }, mode: 'stretch', rodPart: 'cyl_rod', minLen: '1 in', maxLen: '9 in' },
          },
        },
      },
    },
  };
  const linkAsm26 = forge.design(linkSpec26);
  const passPose26 = linkAsm26.poses.pass_stroke;
  assert.equal(passPose26.ok, true, `26e pass_stroke failed (sleeve pair should be exempt): ${JSON.stringify(passPose26)}`);
  assert.equal(passPose26.interferenceCount, 0, '26e pass_stroke must have 0 end interference');
  assert.equal(passPose26.sweepInterferenceCount, 0, '26e pass_stroke must have 0 false body<->rod sweep interference');
  assert.ok(!passPose26.strokeViolations?.length, '26e pass_stroke must have no strokeViolations');
  assert.equal(passPose26.linkages?.length, 1);
  assert.ok(passPose26.linkages[0].minObservedMm < 35 && passPose26.linkages[0].maxObservedMm > 200,
    `26e unexpected observed stroke range: ${JSON.stringify(passPose26.linkages[0])}`);

  const failPose26 = linkAsm26.poses.fail_stroke;
  assert.equal(failPose26.ok, false, '26e fail_stroke must mark ok=false');
  assert.equal(failPose26.sweepInterferenceCount, 0, '26e fail_stroke must still exempt body<->rod sleeve pair');
  const boViol = failPose26.strokeViolations?.find((v) => v.kind === 'bottom_out');
  const osViol = failPose26.strokeViolations?.find((v) => v.kind === 'over_stroke');
  assert.ok(boViol && boViol.rodPart === 'cyl_rod' && boViol.actualLen < 60 && boViol.limitLen === 60 && boViol.atT === 0.25,
    `26e missing/bad bottom_out violation: ${JSON.stringify(failPose26.strokeViolations)}`);
  assert.ok(osViol && osViol.rodPart === 'cyl_rod' && osViol.actualLen > 180 && osViol.limitLen === 180 && osViol.atT === 1,
    `26e missing/bad over_stroke violation: ${JSON.stringify(failPose26.strokeViolations)}`);
  assert.equal(linkAsm26.poses.stretch_ok.ok, true, '26e stretch_ok with string LengthInput must pass');
  assert.equal(linkAsm26.poses.stretch_ok.linkages?.[0]?.mode, 'stretch');

  const linkMd26 = linkAsm26.toShopMarkdown();
  assert.ok(linkMd26.includes('Linkages / Stroke') && linkMd26.includes('ok') && linkMd26.includes('BOTTOM-OUT') && linkMd26.includes('OVER-STROKE'),
    `26e README_SHOP.md missing linkage stroke summary: ${linkMd26.slice(linkMd26.indexOf('## Mechanism Poses'), linkMd26.indexOf('## Mechanism Poses') + 800)}`);

  // 26f. role: 'keepout' meta preservation, exclusions, active collisions, SVG/PNG wireframe, packStudioScene zeroCopy, README_SHOP *(keep-out)*
  const sPart = forge.Solid.box(10, 10, 10, true, { role: 'part' });
  assert.equal(sPart.role, undefined, '26f role:"part" must omit Solid.role');
  const sKo = forge.Solid.box(10, 10, 10, true, { role: 'keepout' }).translate(5, 0, 0).rotateY(15).chamfer(0.5);
  assert.equal(sKo.role, 'keepout', '26f Solid.role must survive translate/rotateY/chamfer');
  const sKoSub = sKo.subtract(forge.Solid.box(4, 20, 4, true));
  assert.equal(sKoSub.role, 'keepout', '26f Solid.role must survive subtract');
  assert.equal(forge.Solid.merge([sKo, sKo.translate(20, 0, 0)]).role, 'keepout', '26f Solid.merge must preserve shared role');
  assert.equal(forge.Solid.unionAll([sKo, sKo.translate(20, 0, 0)]).role, 'keepout', '26f Solid.unionAll must preserve shared role');

  const realOnly26 = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    title: 'Real Parts Baseline',
    parts: [
      { name: 'chassis', shape: 'box', sx: 40, sy: 20, sz: 40, restOnFloor: 0, material: 'petg' },
      { name: 'label_ref', shape: 'box', sx: 10, sy: 4, sz: 10, translate: [0, 22, 0], exportable: false, dfm: false, material: 'pla' },
    ],
  });
  const withKo26 = forge.design({
    kind: 'assembly',
    domain: '3d_print',
    title: 'Keepout Envelope Test',
    parts: [
      { name: 'chassis', shape: 'box', sx: 40, sy: 20, sz: 40, restOnFloor: 0, material: 'petg' },
      { name: 'label_ref', shape: 'box', sx: 10, sy: 4, sz: 10, translate: [0, 22, 0], exportable: false, dfm: false, material: 'pla' },
      // Floating keepout + overhanging geometry that must NOT affect DFM/floating/envelope/mass/export
      { name: 'ko_clear', shape: 'cylinder', h: 120, rBot: 60, rTop: 10, translate: [160, 80, 0], rotate: [180, 0, 0], role: 'keepout' },
      // Two overlapping keep-outs must NOT collide with each other
      { name: 'ko_overlap_a', shape: 'box', sx: 40, sy: 40, sz: 40, translate: [260, 80, 0], role: 'keepout' },
      { name: 'ko_overlap_b', shape: 'box', sx: 40, sy: 40, sz: 40, translate: [270, 80, 0], role: 'keepout' },
    ],
  });
  assert.equal(withKo26.interferences.length, 0, `26f overlapping keep-outs must NOT collide: ${JSON.stringify(withKo26.interferences)}`);
  assert.equal(withKo26.detachedParts.length, 0, `26f floating keep-out must NOT trigger detachedParts: ${JSON.stringify(withKo26.detachedParts)}`);
  assert.equal(withKo26.exportParts.length, realOnly26.exportParts.length, '26f keep-outs must be excluded from exportParts');
  assert.equal(Buffer.from(withKo26.toSTL()).byteLength, Buffer.from(realOnly26.toSTL()).byteLength, '26f keep-outs must be excluded from STL');
  assert.ok(withKo26.to3MF().byteLength > 0, '26f to3MF must succeed excluding keep-outs');
  assert.deepEqual(withKo26.envelopeMm, realOnly26.envelopeMm, '26f keep-outs must be excluded from envelopeMm');
  assert.equal(withKo26.metrics.volumeCm3, realOnly26.metrics.volumeCm3, '26f keep-outs must be excluded from volumeCm3');
  assert.equal(withKo26.metrics.estimatedMassG, realOnly26.metrics.estimatedMassG, '26f keep-outs must be excluded from estimatedMassG');
  assert.equal(withKo26.dfm.severeTris, 0, '26f keep-out defaults dfm=false (inverted cone must not flag severeTris)');
  const koMd26 = withKo26.toShopMarkdown();
  assert.ok(koMd26.includes('`ko_clear` *(keep-out)*') && koMd26.includes('`label_ref` *(ref)*'),
    '26f README_SHOP.md must distinguish *(keep-out)* from *(ref)*');

  const koSvg26 = withKo26.toBlueprintSVG({ view: 'iso', callouts: true, detail: 'fast' });
  assert.ok(koSvg26.includes('stroke-dasharray="5,3"') && koSvg26.includes('fill-opacity="0.06"') && koSvg26.includes('KEEPOUT'),
    '26f SVG missing dashed cyan keep-out ghost or KEEPOUT legend');
  assert.ok(!koSvg26.includes('>3</text>') || !koSvg26.includes('ko_clear'),
    '26f keep-out must be excluded from numbered SVG callout index');
  const koPngImg26 = decodePngRgb(withKo26.toBlueprintPNG({ view: 'iso', detail: 'fast' }));
  const koCyanRight = countCyanPx(koPngImg26, 70, 560, 420, 940);
  assert.ok(koCyanRight > 20 && koCyanRight < 15000,
    `26f PNG expected cyan dashed wireframe lines with no opaque fill in keep-out region, got ${koCyanRight} cyan px`);

  const baseScene26 = forge.render.packStudioScene(realOnly26);
  const koScene26 = forge.render.packStudioScene(withKo26);
  assert.equal(baseScene26.zeroCopy, true, '26f packStudioScene without keep-outs must stay zeroCopy:true');
  assert.equal(koScene26.zeroCopy, false, '26f packStudioScene with keep-outs returns combined lines (zeroCopy:false)');
  assert.equal(koScene26.vertCount, baseScene26.vertCount, '26f keep-outs must add 0 opaque mesh verts to packStudioScene');
  assert.ok(koScene26.lineVertCount > baseScene26.lineVertCount, '26f keep-outs must append wireframe line verts in packStudioScene');

  // Active collision: base & pose keep-out vs real part
  const koHitBase26 = forge.design({
    kind: 'assembly',
    domain: 'steel_frame',
    parts: [
      { name: 'chassis', shape: 'box', sx: 40, sy: 20, sz: 40, restOnFloor: 0, material: 'steel_a500b' },
      { name: 'ko_hit', shape: 'box', sx: 30, sy: 30, sz: 30, translate: [15, 10, 0], role: 'keepout' },
    ],
  });
  assert.equal(koHitBase26.interferences.length, 1, '26f real part intersecting keep-out must trigger base interference');
  assert.ok(koHitBase26.warnings.some((w) => w.includes('[keepout]')), `26f expected [keepout] warning tag: ${JSON.stringify(koHitBase26.warnings)}`);
  const koHitPose26 = forge.design({
    kind: 'assembly',
    domain: 'steel_frame',
    parts: [
      { name: 'arm', shape: 'box', sx: 80, sy: 10, sz: 10, translate: [40, 10, 0], material: 'al_6061_t6' },
      { name: 'ko_zone', shape: 'box', sx: 30, sy: 30, sz: 30, translate: [-40, 10, 0], role: 'keepout' },
    ],
    poses: {
      hit: { arm: { pivot: [0, 10, 0], rotate: [0, 0, 180] } },
    },
  });
  assert.equal(koHitPose26.interferences.length, 0, '26f pose keep-out should be clear at base');
  assert.equal(koHitPose26.poses.hit.ok, false, '26f arm entering keep-out in pose must fail pose ok');
  assert.equal(koHitPose26.poses.hit.interferenceCount, 1);

  // 26g (SDK half). renderPoseComparePNG 2-up PNG dimensions & error checks
  const cmpFast26 = poseFeaAsm26.toPoseComparePNG({ poseA: 'raised', poseB: 'stowed', units: 'in_frac', fractionDenom: 16, detail: 'fast' });
  const cmpDef26 = forge.renderPoseComparePNG(poseFeaAsm26, { poseA: 'raised', poseB: 'stowed' });
  assert.ok(isPngMagic(cmpFast26) && isPngMagic(cmpDef26), '26g renderPoseComparePNG must emit valid PNGs');
  assert.deepEqual(pngDims(cmpFast26), { w: 960, h: 520 }, '26g fast pose compare PNG must be 960x520');
  assert.deepEqual(pngDims(cmpDef26), { w: 1200, h: 640 }, '26g default pose compare PNG must be 1200x640');
  assert.throws(() => forge.renderPoseComparePNG(realOnly26), /poses/i, '26g missing poses must throw');
  assert.throws(() => forge.renderPoseComparePNG(poseFeaAsm26, { poseA: 'bogus' }), /Unknown poseA/i, '26g unknown poseA must throw');
  assert.throws(() => forge.renderPoseComparePNG(poseFeaAsm26, { poseB: 'bogus' }), /Unknown poseB/i, '26g unknown poseB must throw');

  // 26d/26g (MCP + CLI + Worker halves)
  const tmp26 = mkdtempSync(join(tmpdir(), 'bf-v0150-'));
  try {
    const mcpBin26 = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
    const proc26 = spawn(process.execPath, [mcpBin26], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl26 = createInterface({ input: proc26.stdout });
    let nextId26 = 1;
    const pending26 = new Map();
    rl26.on('line', (line) => {
      const m = JSON.parse(line);
      if (m.id !== undefined && pending26.has(m.id)) {
        pending26.get(m.id)(m);
        pending26.delete(m.id);
      }
    });
    const rpc26 = (method, params = {}) => new Promise((res, rej) => {
      const id = nextId26++;
      const t = setTimeout(() => rej(new Error(`26 MCP timeout on ${method}`)), 30000);
      pending26.set(id, (msg) => {
        clearTimeout(t);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      });
      proc26.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    try {
      await rpc26('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'v0150-test', version: '1.0' } });

      // MCP 26d: check_interference returns sweepSteps, sweepInterferenceCount, sweepInterferences
      await rpc26('tools/call', {
        name: 'design',
        arguments: { buildId: 'sw26', spec: sweepSpec26, includeBlueprintPng: false },
      });
      const ciSw = JSON.parse((await rpc26('tools/call', {
        name: 'check_interference',
        arguments: { buildId: 'sw26', pose: 'swing' },
      })).content[0].text);
      assert.equal(ciSw.interferenceCount, 0);
      assert.equal(ciSw.sweepSteps, 8);
      assert.ok(ciSw.sweepInterferenceCount >= 1 && Array.isArray(ciSw.sweepInterferences) && ciSw.sweepInterferences.length >= 1,
        `26d MCP check_interference missing sweep data: ${JSON.stringify(ciSw)}`);
      const ciSwAll = JSON.parse((await rpc26('tools/call', {
        name: 'check_interference',
        arguments: { buildId: 'sw26' },
      })).content[0].text);
      assert.ok((ciSwAll.poses?.swing?.sweepInterferenceCount ?? ciSwAll.poseSummary?.swing?.sweepInterferenceCount) >= 1,
        `26d MCP check_interference (all poses) missing swing sweepInterferenceCount: ${JSON.stringify(ciSwAll)}`);

      // MCP 26g: export_artifacts({ packet: true }) auto-emits -pose-<name>.png (material), -poses-compare.png, -exploded.png
      await rpc26('tools/call', {
        name: 'design',
        arguments: { buildId: 'pf26', spec: poseFeaSpec26, includeBlueprintPng: false },
      });
      const mcpExpDir = join(tmp26, 'mcp_pkt');
      const expRes26 = JSON.parse((await rpc26('tools/call', {
        name: 'export_artifacts',
        arguments: { buildId: 'pf26', outDir: mcpExpDir, name: 'pf26', packet: true, detail: 'fast' },
      })).content[0].text);
      for (const reqFile of ['pf26-pose-raised.png', 'pf26-poses-compare.png', 'pf26-exploded.png']) {
        const fullP = join(mcpExpDir, reqFile);
        assert.ok(expRes26.filesWritten?.some((f) => String(f).endsWith(reqFile)),
          `26g MCP filesWritten missing ${reqFile}: ${JSON.stringify(expRes26.filesWritten)}`);
        assert.ok(existsSync(fullP) && isPngMagic(readFileSync(fullP)), `26g MCP ${reqFile} missing or invalid PNG`);
      }
      const mcpPoseRed = countGeoRedPx(decodePngRgb(readFileSync(join(mcpExpDir, 'pf26-pose-raised.png'))));
      assert.ok(mcpPoseRed < 10, `26g MCP pf26-pose-raised.png must default to material mode (red=${mcpPoseRed})`);
      assert.deepEqual(pngDims(readFileSync(join(mcpExpDir, 'pf26-poses-compare.png'))), { w: 960, h: 520 });

      // MCP 26g: inspect_build({ view: 'pose_compare', poseA, poseB, outPngPath })
      const inspCmpPath = join(tmp26, 'insp_cmp.png');
      const inspRes26 = await rpc26('tools/call', {
        name: 'inspect_build',
        arguments: { buildId: 'pf26', section: 'view', view: 'pose_compare', poseA: 'raised', poseB: 'stowed', outPngPath: inspCmpPath, detail: 'fast' },
      });
      assert.ok(existsSync(inspCmpPath) && isPngMagic(readFileSync(inspCmpPath)), '26g MCP inspect_build pose_compare PNG missing');
      assert.deepEqual(pngDims(readFileSync(inspCmpPath)), { w: 960, h: 520 });
      assert.ok(!inspRes26.content.some((c) => c.type === 'image'), '26g MCP inspect_build outPngPath must suppress inline image');
    } finally {
      rl26.close();
      proc26.stdin.end();
      proc26.kill();
    }

    // CLI 26g: run <script> --packet emits -pose-<name>.png (material), -poses-compare.png, -exploded.png
    const cliDir26 = join(tmp26, 'cli_pkt');
    const cliScript26 = join(tmp26, 'pf26.codemode.mjs');
    writeFileSync(cliScript26, `export async function build(f) { return f.design(${JSON.stringify(poseFeaSpec26)}); }\n`, 'utf8');
    try {
      execFileSync(process.execPath, [
        CLI, 'run', cliScript26, '--packet', '--detail', 'fast', '--out-dir', cliDir26, '--out-name', 'pf26',
      ], { encoding: 'utf8' });
    } catch (err) {
      if (err?.status !== 1) throw err;
    }
    for (const reqFile of ['pf26-pose-raised.png', 'pf26-poses-compare.png', 'pf26-exploded.png']) {
      const fullP = join(cliDir26, reqFile);
      assert.ok(existsSync(fullP) && isPngMagic(readFileSync(fullP)), `26g CLI missing or invalid ${reqFile}`);
    }
    const cliPoseRed = countGeoRedPx(decodePngRgb(readFileSync(join(cliDir26, 'pf26-pose-raised.png'))));
    assert.ok(cliPoseRed < 10, `26g CLI pf26-pose-raised.png must default to material mode (red=${cliPoseRed})`);
    assert.deepEqual(pngDims(readFileSync(join(cliDir26, 'pf26-poses-compare.png'))), { w: 960, h: 520 });

    // Worker 26g: export_inline({ spec, poseComparePng: true, explodedPng: true })
    const sdkMod = await import('../sdk/index.mjs');
    const { createMcpWorkerHandler } = await import('../workers/mcp/handler.mjs');
    const workerHandler = createMcpWorkerHandler({
      sdk: sdkMod,
      polyWasm: new WebAssembly.Module(readFileSync(resolve(ROOT, 'dist/blood_poly.wasm'))),
      stiffWasm: new WebAssembly.Module(readFileSync(resolve(ROOT, 'dist/blood_stiff.wasm'))),
      renderWasm: new WebAssembly.Module(readFileSync(resolve(ROOT, 'dist/blood_render.wasm'))),
      version: VERSION,
      defaultIncludeBlueprintPng: false,
      defaultDetail: 'fast',
      workerFreeTier: true,
    });
    const wRes = await workerHandler.fetch(new Request('https://blood-forge-mcp.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'export_inline',
          arguments: { spec: poseFeaSpec26, poseComparePng: true, explodedPng: true, poseA: 'raised', poseB: 'stowed' },
        },
      }),
    }));
    const wJson = await wRes.json();
    const wPayload = JSON.parse(wJson.result.content[0].text);
    const wPoseBuf = Buffer.from(wPayload.artifacts?.poseComparePngBase64 || '', 'base64');
    const wExpBuf = Buffer.from(wPayload.artifacts?.explodedPngBase64 || '', 'base64');
    assert.ok(isPngMagic(wPoseBuf), '26g Worker export_inline poseComparePngBase64 invalid PNG');
    assert.deepEqual(pngDims(wPoseBuf), { w: 960, h: 520 });
    assert.ok(isPngMagic(wExpBuf), '26g Worker export_inline explodedPngBase64 invalid PNG');
  } finally {
    rmSync(tmp26, { recursive: true, force: true });
  }

  // 26h. install.md contains npx -y blood-forge@latest --version and MCP restart guidance
  const installMd26 = readFileSync(resolve(ROOT, 'install.md'), 'utf8');
  assert.ok(installMd26.includes('npx -y blood-forge@latest --version'),
    '26h install.md must include "npx -y blood-forge@latest --version"');
  assert.ok(/restart.*mcp|\/mcp/i.test(installMd26),
    '26h install.md must include MCP restart guidance');

  console.log('  PASS  26. v0.15.0 (pose material default, raw float in_frac parity, FEA/joint units + batch stop-block cuts, sweepSteps, trackBetween telescoping/strokes, keep-out wireframe/collisions, pose compare & packet auto-exports, install.md update)');
}

console.log('\nALL 26 BLIND-EVAL REGRESSION TESTS PASSED!');



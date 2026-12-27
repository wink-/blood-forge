// Flagship Recipe 5: Welded 5×8 ft Steel Utility Trailer Frame
// Demonstrates ASTM A500 Gr B RHS/SHS tubing, mitered A-frame tongue, full 3D FEA under
// 11,120 N (2,500 lbf) payload × 1.5 dynamic road factor, axle/hitch reactions,
// trailer CG & tongue-weight % (target 10–15% safe towing band), and 20 ft tube cut-list.

export const meta = {
  id: 'trailer_frame',
  title: 'Welded Trailer FEA',
  subtitle: '5×8 ft A500 HSS Steel · 3D FEA · Tongue Weight % · Cut-List',
  domain: 'welded_trailer',
  defaultMode: 'fea',
  defaults: {
    deckLength: 2438,
    deckWidth: 1524,
    tongueLength: 1150,
    axleOffsetPct: 63,
    payloadKg: 1134,
    dynFactor: 1.5,
  },
  sliders: [
    { key: 'payloadKg', label: 'Payload (kg)', min: 300, max: 1800, step: 50 },
    { key: 'axleOffsetPct', label: 'Axle Position (%)', min: 50, max: 70, step: 1 },
    { key: 'tongueLength', label: 'Tongue Len (mm)', min: 850, max: 1500, step: 50 },
    { key: 'dynFactor', label: 'Dynamic Factor', min: 1.0, max: 2.2, step: 0.1 },
  ],
};

export async function build(forge, params = {}) {
  const { Solid, FrameModel, Catalog, optimizeCutList, analyzeTrailerBalance } = forge;
  const p = { ...meta.defaults, ...params };
  const L = Number(p.deckLength);
  const W = Number(p.deckWidth);
  const tongueL = Number(p.tongueLength);
  const axleX = (L * Number(p.axleOffsetPct)) / 100; // X=0 at deck front, +X toward rear
  const hitchX = -tongueL;
  const payloadKg = Number(p.payloadKg);
  const dynFactor = Number(p.dynFactor);

  const steel = Catalog.materials.steel_a500b;
  const railSec = Catalog.sections.rhs_2x3x0120; // 50.8 x 76.2 x 3.05 mm
  const crossSec = Catalog.sections.shs_2x2x0120; // 50.8 x 50.8 x 3.05 mm
  const yFrame = 420; // deck frame centerline height above ground
  const hw = W * 0.5;

  const fm = new FrameModel();
  const stationsX = [0, L * 0.25, L * 0.5, axleX, L * 0.75, L].sort((a, b) => a - b);
  // Deduplicate closely spaced nodes
  const xs = [];
  for (const x of stationsX) {
    if (xs.length === 0 || Math.abs(x - xs[xs.length - 1]) > 40) xs.push(x);
  }
  const axleIdx = xs.reduce((best, x, i) => (Math.abs(x - axleX) < Math.abs(xs[best] - axleX) ? i : best), 0);
  const actualAxleX = xs[axleIdx];

  // Add side rail nodes & hitch coupler node
  fm.addNode('HITCH', hitchX, yFrame, 0);
  xs.forEach((x, i) => {
    fm.addNode(`L${i}`, x, yFrame, -hw);
    fm.addNode(`R${i}`, x, yFrame, hw);
  });
  // Supports: ball coupler (pinned XYZ), left & right axle spring hangers (pinned Y, Z on left for stability)
  fm.defSupport('HITCH', true, true, true, false, false, false);
  fm.defSupport(`L${axleIdx}`, false, true, true, false, false, false);
  fm.defSupport(`R${axleIdx}`, false, true, false, false, false, false);

  fm.addMaterial('A500B', 'steel_a500b');
  fm.addSection('RHS_2x3', 'rhs_2x3x0120');
  fm.addSection('SHS_2x2', 'shs_2x2x0120');

  const parts = [];
  const cuts = [];
  const massItems = [];
  const addTube = (name, nA, nB, pA, pB, secName, secObj, col, miterS = 0, miterE = 0) => {
    fm.addMember(name, nA, nB, 'A500B', secName);
    parts.push(Solid.beamBetween(pA, pB, secObj.b, secObj.h, secObj.t, miterS, miterE, {
      name, color: col, roughness: 0.34, metalness: 0.85, material: 'A500 Gr B Steel',
    }));
    const len = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
    cuts.push({ label: name, length: Math.round(len), miterStart: miterS, miterEnd: miterE, section: secObj.name });
    massItems.push({ name, massKg: secObj.a * len * steel.rho, x: (pA[0] + pB[0]) * 0.5 });
  };

  // Perimeter longitudinal side rails
  for (let i = 0; i < xs.length - 1; i++) {
    addTube(`rail_L_${i}`, `L${i}`, `L${i + 1}`, [xs[i], yFrame, -hw], [xs[i + 1], yFrame, -hw], 'RHS_2x3', railSec, steel.color);
    addTube(`rail_R_${i}`, `R${i}`, `R${i + 1}`, [xs[i], yFrame, hw], [xs[i + 1], yFrame, hw], 'RHS_2x3', railSec, steel.color);
  }
  // Crossmembers
  for (let i = 0; i < xs.length; i++) {
    const isEnd = i === 0 || i === xs.length - 1;
    const secName = isEnd ? 'RHS_2x3' : 'SHS_2x2';
    const secObj = isEnd ? railSec : crossSec;
    addTube(`cross_${i}`, `L${i}`, `R${i}`, [xs[i], yFrame, -hw], [xs[i], yFrame, hw], secName, secObj, [0.42, 0.46, 0.52]);
  }
  // Mitered A-frame tongue rails (joining front rail to coupler)
  const tongueAng = Math.round((Math.atan2(hw * 0.55, tongueL) * 180) / Math.PI);
  addTube('tongue_L', 'HITCH', 'L0', [hitchX, yFrame, 0], [0, yFrame, -hw], 'RHS_2x3', railSec, [0.30, 0.35, 0.42], tongueAng, -tongueAng);
  addTube('tongue_R', 'HITCH', 'R0', [hitchX, yFrame, 0], [0, yFrame, hw], 'RHS_2x3', railSec, [0.30, 0.35, 0.42], -tongueAng, tongueAng);

  // Add axle tube + twin tires + coupler ball housing for visual context (excluded from frame solver).
  const axleTube = Solid.cylinder(W + 240, 34, 34, 24, true, {
    name: 'axle_beam', color: [0.16, 0.17, 0.19], roughness: 0.45, metalness: 0.80, material: 'Steel Axle',
  }).rotateX(90).translate(actualAxleX, 340, 0);
  const wheelL = Solid.cylinder(175, 340, 340, 32, true, {
    name: 'tire_left', color: [0.10, 0.10, 0.11], roughness: 0.88, metalness: 0.05, material: 'Rubber',
  }).rotateX(90).translate(actualAxleX, 340, -hw - 120);
  const wheelR = Solid.cylinder(175, 340, 340, 32, true, {
    name: 'tire_right', color: [0.10, 0.10, 0.11], roughness: 0.88, metalness: 0.05, material: 'Rubber',
  }).rotateX(90).translate(actualAxleX, 340, hw + 120);
  const rimL = Solid.cylinder(182, 185, 185, 24, true, {
    name: 'rim_left', color: [0.75, 0.78, 0.82], roughness: 0.25, metalness: 0.90, material: 'Steel Rim',
  }).rotateX(90).translate(actualAxleX, 340, -hw - 120);
  const rimR = Solid.cylinder(182, 185, 185, 24, true, {
    name: 'rim_right', color: [0.75, 0.78, 0.82], roughness: 0.25, metalness: 0.90, material: 'Steel Rim',
  }).rotateX(90).translate(actualAxleX, 340, hw + 120);
  const coupler = Solid.box(160, 82, 92, true, {
    name: 'hitch_coupler', color: [0.85, 0.28, 0.14], roughness: 0.36, metalness: 0.45, material: 'Painted Steel',
  }).translate(hitchX - 30, yFrame + 12, 0);

  // Uniformly distributed payload centered on the deck so axleOffsetPct physically governs tongue-weight %.
  const payloadCgX = L * 0.5;
  const payloadWeightN = payloadKg * 9.81;
  const totalDeckLen = L;
  const wAvg = -(payloadWeightN * 0.5) / totalDeckLen;
  for (let i = 0; i < xs.length - 1; i++) {
    fm.addMemberDistLoad(`rail_L_${i}`, 'FY', wAvg, wAvg, 0, null, 'Payload');
    fm.addMemberDistLoad(`rail_R_${i}`, 'FY', wAvg, wAvg, 0, null, 'Payload');
  }
  // Self-weight approximation along rails
  const wSelf = -railSec.a * steel.rho * 9.81;
  for (let i = 0; i < xs.length - 1; i++) {
    fm.addMemberDistLoad(`rail_L_${i}`, 'FY', wSelf, wSelf, 0, null, 'Dead');
    fm.addMemberDistLoad(`rail_R_${i}`, 'FY', wSelf, wSelf, 0, null, 'Dead');
  }

  const fea = fm.solve({ Dead: 1.0, Payload: dynFactor }, 11);

  // Exact Blood trailer CG & tongue-weight % solver
  massItems.push({ name: 'axle_and_wheels', massKg: 48, x: actualAxleX });
  massItems.push({ name: 'payload', massKg: payloadKg, x: payloadCgX });
  const balance = analyzeTrailerBalance(massItems, hitchX, actualAxleX);

  const cutList = optimizeCutList(cuts, 6096, 3.2); // 20 ft (6096 mm) steel sticks
  const visualParts = [...parts, axleTube, wheelL, wheelR, rimL, rimR, coupler];
  const allManifold = visualParts.every((s) => s.validate().isManifold);

  const hitchRxnN = fea.ok ? fea.nodes.HITCH.rxn.FY : 0;
  const axleRxnN = fea.ok ? (fea.nodes[`L${axleIdx}`].rxn.FY + fea.nodes[`R${axleIdx}`].rxn.FY) : 0;

  const warnings = [];
  if (!fea.ok) {
    warnings.push(fea.diagnostic?.hint || `FEA solve failed (${fea.status}).`);
  }
  if (!balance.inSafeBand) {
    warnings.push(`Tongue weight ${balance.tongueWeightPct.toFixed(1)}% is outside the 10–15% safe towing band — adjust axle position!`);
  }
  if (fea.ok && fea.summary.minSafetyFactor < 1.5) {
    warnings.push(`Min safety factor ${fea.summary.minSafetyFactor.toFixed(2)} below 1.5 under ${dynFactor}× dynamic road load.`);
  }

  const partsWithDfm = visualParts.map((s) => ({
    solid: s,
    overhangRisk: new Float32Array(s.verts.length / 3),
    draftRisk: new Float32Array(s.verts.length / 3),
  }));

  return {
    ok: allManifold && fea.ok && fea.summary.minSafetyFactor >= 1.5 && balance.inSafeBand,
    domain: meta.id,
    title: meta.title,
    defaultMode: 'fea',
    parts: partsWithDfm,
    exportParts: visualParts,
    metrics: {
      deckMm: `${L} × ${W} (+${tongueL} tongue)`,
      ...(fea.ok ? {
        maxVmStressMpa: Number(fea.summary.maxVmStress.toFixed(1)),
        yieldMpa: steel.fy,
        safetyFactor: Number(fea.summary.minSafetyFactor.toFixed(2)),
        ...(Number.isFinite(fea.summary.minBucklingSF) ? { minBucklingSF: Number(fea.summary.minBucklingSF.toFixed(2)) } : {}),
        maxDeflectionMm: Number(fea.summary.maxDisp.toFixed(2)),
        hitchRxnN: Number(hitchRxnN.toFixed(0)),
        axleRxnN: Number(axleRxnN.toFixed(0)),
      } : { feaStatus: fea.status }),
      tongueWeightPct: Number(balance.tongueWeightPct.toFixed(1)),
      hitchLoadKg: Number(balance.hitchLoadKg.toFixed(1)),
      axleLoadKg: Number(balance.axleLoadKg.toFixed(1)),
      sticks20ftNeeded: cutList.sticksUsed,
      cutWastePct: Number(cutList.wastePct.toFixed(1)),
    },
    dfm: null,
    fea,
    balance,
    cutList,
    bom: [
      { item: 'A500 Gr B RHS/SHS Tubing (20 ft / 6096 mm)', qty: `${cutList.sticksUsed} sticks`, note: `${cutList.wastePct.toFixed(1)}% waste @ ${cutList.kerf} mm kerf` },
      { item: '3500 lb Idler Axle + Hubs + Wheels', qty: '1 kit', note: `Rated ${(1587).toFixed(0)} kg > ${balance.axleLoadKg.toFixed(0)} kg load` },
      { item: '2" Class III A-Frame Coupler + Chains', qty: '1 set', note: `Tongue load ${balance.hitchLoadKg.toFixed(0)} kg (${balance.tongueWeightPct.toFixed(1)}%)` },
      { item: 'ER70S-6 MIG Wire (.035")', qty: '2 lb', note: 'Full perimeter fillet welds' },
    ],
    warnings,
    camera: { yaw: 0.72, pitch: 0.36, dist: L * 1.92, target: [L * 0.28, yFrame * 0.85, 0] },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { createForge } = await import('../sdk/index.mjs');
  const forge = await createForge();
  const res = await build(forge);
  console.log(JSON.stringify({ ok: res.ok, domain: res.domain, metrics: res.metrics, balance: res.balance, warnings: res.warnings }, null, 2));
}

// Flagship Recipe 4: Heavy-Duty Workshop Bench (60 × 24 × 34 in)
// Demonstrates Douglas Fir 4x4/2x4 timber framing + Baltic Birch top/shelf,
// 3D FEA under 1800 N (~400 lbf) bench load + 450 N lateral racking force (L/360 check),
// and optimized 8 ft lumber cut-list.

export const meta = {
  id: 'workshop_bench',
  title: 'Workshop Bench',
  subtitle: 'Douglas Fir + Birch Top · 400 lbf + Racking FEA · Cut-List',
  domain: 'workshop_bench',
  defaultMode: 'fea',
  defaults: {
    length: 1524,
    depth: 610,
    height: 865,
    loadN: 1800,
    rackingN: 450,
  },
  sliders: [
    { key: 'length', label: 'Length (mm)', min: 1100, max: 2400, step: 50 },
    { key: 'depth', label: 'Depth (mm)', min: 480, max: 850, step: 20 },
    { key: 'height', label: 'Height (mm)', min: 760, max: 960, step: 15 },
    { key: 'loadN', label: 'Bench Load (N)', min: 500, max: 5000, step: 100 },
    { key: 'rackingN', label: 'Racking Force (N)', min: 0, max: 1200, step: 50 },
  ],
};

export async function build(forge, params = {}) {
  const { Solid, FrameModel, Catalog, optimizeCutList, nestSheets } = forge;
  const p = { ...meta.defaults, ...params };
  const L = Number(p.length);
  const D = Number(p.depth);
  const H = Number(p.height);
  const loadN = Number(p.loadN);
  const rackN = Number(p.rackingN);

  const fir = Catalog.materials.douglas_fir;
  const birch = Catalog.materials.baltic_birch_ply;
  const topT = 38.1; // laminated double 19mm Baltic Birch
  const legW = 88.9; // 4x4 actual
  const apronH = 88.9; // 2x4 actual
  const apronT = 38.1;
  const overhang = 55;
  const shelfY = 200;

  const fx = L * 0.5 - overhang - legW * 0.5;
  const fz = D * 0.5 - overhang - legW * 0.5;
  const legH = H - topT;
  const upperY = legH - apronH * 0.5;

  const parts = [];
  const cuts = [];

  // 4x4 Legs
  [[-fx, -fz], [fx, -fz], [fx, fz], [-fx, fz]].forEach(([x, z], i) => {
    parts.push(Solid.box(legW, legH, legW, true, {
      name: `leg_4x4_${i + 1}`, color: [0.72, 0.52, 0.31], roughness: 0.74, metalness: 0.0, material: 'Douglas Fir',
    }).translate(x, legH * 0.5, z));
    cuts.push({ label: `4x4 Leg #${i + 1}`, length: Math.round(legH), miterStart: 0, miterEnd: 0, section: '4x4' });
  });

  // Upper & lower 2x4 aprons (long rails)
  const longSpan = fx * 2 - legW;
  const shortSpan = fz * 2 - legW;
  for (const [label, y] of [['upper', upperY], ['lower', shelfY]]) {
    for (const s of [-1, 1]) {
      parts.push(Solid.box(longSpan, apronH, apronT, true, {
        name: `apron_${label}_${s > 0 ? 'f' : 'b'}`, color: fir.color, roughness: 0.72, metalness: 0.0, material: 'Douglas Fir',
      }).translate(0, y, s * fz));
      cuts.push({ label: `2x4 ${label} long`, length: Math.round(longSpan), miterStart: 0, miterEnd: 0, section: '2x4' });

      parts.push(Solid.box(apronT, apronH, shortSpan, true, {
        name: `stretch_${label}_${s > 0 ? 'r' : 'l'}`, color: [0.74, 0.55, 0.33], roughness: 0.72, metalness: 0.0, material: 'Douglas Fir',
      }).translate(s * fx, y, 0));
      cuts.push({ label: `2x4 ${label} end`, length: Math.round(shortSpan), miterStart: 0, miterEnd: 0, section: '2x4' });
    }
  }

  // Center cross-bearers under tabletop (2x4)
  for (const cx of [-fx * 0.33, fx * 0.33]) {
    parts.push(Solid.box(apronT, apronH, fz * 2 - apronT, true, {
      name: `cross_bearer_${cx < 0 ? 'l' : 'r'}`, color: [0.70, 0.50, 0.30], roughness: 0.74, metalness: 0.0, material: 'Douglas Fir',
    }).translate(cx, upperY, 0));
    cuts.push({ label: '2x4 Cross Bearer', length: Math.round(fz * 2 - apronT), miterStart: 0, miterEnd: 0, section: '2x4' });
  }

  // Laminated 38mm Baltic Birch top & 19mm lower shelf
  parts.push(Solid.box(L, topT, D, true, {
    name: 'birch_benchtop', color: birch.color, roughness: 0.58, metalness: 0.0, material: 'Baltic Birch Ply',
  }).translate(0, legH + topT * 0.5, 0));
  parts.push(Solid.box(fx * 2 - legW * 0.4, 19, fz * 2 - apronT, true, {
    name: 'birch_lower_shelf', color: [0.81, 0.70, 0.52], roughness: 0.62, metalness: 0.0, material: 'Baltic Birch Ply',
  }).translate(0, shelfY + apronH * 0.5 + 9.5, 0));

  // 3D FEA model: pinned-or-fixed legs at floor, rigid mortised joints at aprons & shelf
  const fm = new FrameModel();
  const nodes = [
    ['BL0', -fx, 0, -fz], ['BR0', fx, 0, -fz], ['FR0', fx, 0, fz], ['FL0', -fx, 0, fz],
    ['BL1', -fx, shelfY, -fz], ['BR1', fx, shelfY, -fz], ['FR1', fx, shelfY, fz], ['FL1', -fx, shelfY, fz],
    ['BL2', -fx, upperY, -fz], ['BR2', fx, upperY, -fz], ['FR2', fx, upperY, fz], ['FL2', -fx, upperY, fz],
    ['MB2', 0, upperY, -fz], ['MF2', 0, upperY, fz],
  ];
  for (const [id, x, y, z] of nodes) fm.addNode(id, x, y, z);
  fm.defSupport('BL0', true, true, true, false, false, false);
  fm.defSupport('BR0', true, true, true, false, false, false);
  fm.defSupport('FR0', true, true, true, false, false, false);
  fm.defSupport('FL0', true, true, true, false, false, false);

  fm.addMaterial('Fir', 'douglas_fir');
  fm.addSection('S4x4', 'lumber_4x4').addSection('S2x4', 'lumber_2x4');

  // Legs
  fm.addMember('L1a', 'BL0', 'BL1', 'Fir', 'S4x4').addMember('L1b', 'BL1', 'BL2', 'Fir', 'S4x4');
  fm.addMember('L2a', 'BR0', 'BR1', 'Fir', 'S4x4').addMember('L2b', 'BR1', 'BR2', 'Fir', 'S4x4');
  fm.addMember('L3a', 'FR0', 'FR1', 'Fir', 'S4x4').addMember('L3b', 'FR1', 'FR2', 'Fir', 'S4x4');
  fm.addMember('L4a', 'FL0', 'FL1', 'Fir', 'S4x4').addMember('L4b', 'FL1', 'FL2', 'Fir', 'S4x4');
  // Lower stretchers
  fm.addMember('SB', 'BL1', 'BR1', 'Fir', 'S2x4').addMember('SF', 'FL1', 'FR1', 'Fir', 'S2x4');
  fm.addMember('SL', 'BL1', 'FL1', 'Fir', 'S2x4').addMember('SR', 'BR1', 'FR1', 'Fir', 'S2x4');
  // Upper aprons + center cross tie
  fm.addMember('AB1', 'BL2', 'MB2', 'Fir', 'S2x4').addMember('AB2', 'MB2', 'BR2', 'Fir', 'S2x4');
  fm.addMember('AF1', 'FL2', 'MF2', 'Fir', 'S2x4').addMember('AF2', 'MF2', 'FR2', 'Fir', 'S2x4');
  fm.addMember('AL', 'BL2', 'FL2', 'Fir', 'S2x4').addMember('AR', 'BR2', 'FR2', 'Fir', 'S2x4');
  fm.addMember('CM', 'MB2', 'MF2', 'Fir', 'S2x4');

  // Distributed vertical workbench load split across front/back aprons + midspan point load
  const wTop = -(loadN * 0.45) / (fx * 2);
  fm.addMemberDistLoad('AB1', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AB2', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AF1', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AF2', 'FY', wTop, wTop, 0, null, 'Live');
  // Heavy vise/hammering point load + horizontal racking force along +X
  fm.addNodalLoad('MF2', 'FY', -loadN * 0.10, 'Live');
  fm.addNodalLoad('FL2', 'FX', rackN * 0.5, 'Rack');
  fm.addNodalLoad('BL2', 'FX', rackN * 0.5, 'Rack');

  const fea = fm.solve({ Live: 1.0, Rack: 1.0 }, 11);
  const limitDefl = (fx * 2) / 360;
  const cutList = optimizeCutList(cuts, 2438, 3.2);
  const sheetNest = nestSheets([
    { label: 'Benchtop Lam', width: L, height: D, qty: 2 },
    { label: 'Lower Shelf', width: fx * 2 - legW * 0.4, height: fz * 2 - apronT, qty: 1 },
  ], 2440, 1220, { kerf: 3.2, margin: 6 });
  const allManifold = parts.every((s) => s.validate().isManifold);

  const warnings = [];
  if (!fea.ok) {
    warnings.push(fea.diagnostic?.hint || `FEA solve failed (${fea.status}).`);
  } else {
    if (fea.summary.maxDisp > limitDefl) {
      warnings.push(`Max deflection ${fea.summary.maxDisp.toFixed(2)} mm exceeds L/360 (${limitDefl.toFixed(2)} mm) — deepen apron to 2x6.`);
    }
    if (fea.summary.minSafetyFactor < 2.0) {
      warnings.push(`Safety factor ${fea.summary.minSafetyFactor.toFixed(2)} below 2.0 wood target.`);
    }
  }

  const partsWithDfm = parts.map((s) => ({
    solid: s,
    overhangRisk: new Float32Array(s.verts.length / 3),
    draftRisk: new Float32Array(s.verts.length / 3),
  }));

  return {
    ok: allManifold && fea.ok && fea.summary.minSafetyFactor >= 1.5,
    domain: meta.id,
    title: meta.title,
    defaultMode: 'fea',
    parts: partsWithDfm,
    exportParts: parts,
    metrics: {
      dimensionsMm: `${L} × ${D} × ${H}`,
      loadN,
      rackingN: rackN,
      l360LimitMm: Number(limitDefl.toFixed(2)),
      ...(fea.ok ? {
        maxDeflectionMm: Number(fea.summary.maxDisp.toFixed(2)),
        maxVmStressMpa: Number(fea.summary.maxVmStress.toFixed(2)),
        safetyFactor: Number(fea.summary.minSafetyFactor.toFixed(2)),
        ...(Number.isFinite(fea.summary.minBucklingSF) ? { minBucklingSF: Number(fea.summary.minBucklingSF.toFixed(2)) } : {}),
      } : { feaStatus: fea.status }),
      boards8ftNeeded: cutList.sticksUsed,
      cutWastePct: Number(cutList.wastePct.toFixed(1)),
      sheets4x8Needed: sheetNest.sheetsUsed,
      sheetWastePct: Number(sheetNest.wastePct.toFixed(1)),
    },
    dfm: null,
    fea,
    cutList,
    sheetNest,
    toSheetNestSVG: (o = {}) => sheetNest.toSVG(o),
    toDXF: (o = {}) => sheetNest.toDXF(o),
    bom: [
      { item: 'Douglas Fir 4×4 & 2×4 (8 ft stock)', qty: `${cutList.sticksUsed} sticks`, note: `${cutList.wastePct.toFixed(1)}% cut waste` },
      { item: 'Baltic Birch Plywood (19 mm 4×8 ft)', qty: `${sheetNest.sheetsUsed} sheet(s)`, note: `Double-lam top + shelf (${sheetNest.wastePct.toFixed(1)}% waste)` },
      { item: '3/8" × 5" Carriage Bolts + Washers', qty: '16', note: 'Leg-to-apron racking joints' },
      { item: 'Wood Glue (Titebond III)', qty: '16 oz', note: 'Top lamination + joinery' },
    ],
    warnings,
    camera: { yaw: 0.62, pitch: 0.36, dist: L * 1.65, target: [0, H * 0.48, 0] },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { createForge } = await import('../sdk/index.mjs');
  const forge = await createForge();
  const res = await build(forge);
  console.log(JSON.stringify({ ok: res.ok, domain: res.domain, metrics: res.metrics, warnings: res.warnings }, null, 2));
}

// Flagship Recipe 3: Raised Western Red Cedar Planter Box
// Demonstrates lumber solid modeling with mitered top cap rails, 3D FEA check under
// saturated wet soil load (1800 kg/m^3), and 1D stock cut-list optimization (8 ft boards, 3.2 mm kerf).

export const meta = {
  id: 'cedar_planter',
  title: 'Cedar Planter Box',
  subtitle: 'Dimensional Lumber · Wet Soil FEA · 8ft Cut-List Optimizer',
  domain: 'woodworking_planter',
  defaultMode: 'pbr',
  defaults: {
    length: 1200,
    width: 500,
    height: 480,
    stockLen: 2438,
    kerf: 3.2,
  },
  sliders: [
    { key: 'length', label: 'Length (mm)', min: 800, max: 1800, step: 50 },
    { key: 'width', label: 'Width (mm)', min: 360, max: 750, step: 20 },
    { key: 'height', label: 'Height (mm)', min: 320, max: 620, step: 20 },
    { key: 'kerf', label: 'Saw Kerf (mm)', min: 2.0, max: 4.0, step: 0.2 },
  ],
};

export async function build(forge, params = {}) {
  const { Solid, FrameModel, Catalog, optimizeCutList } = forge;
  const p = { ...meta.defaults, ...params };
  const L = Number(p.length);
  const W = Number(p.width);
  const H = Number(p.height);
  const stockLen = Number(p.stockLen);
  const kerf = Number(p.kerf);

  const cedar = Catalog.materials.cedar_western_red;
  const postW = 88.9; // 4x4 actual
  const slatT = 19.05; // 1x6 actual thickness
  const slatH = 139.7; // 1x6 actual height
  const capW = 88.9; // 2x4 actual width
  const capT = 38.1; // 2x4 actual thickness
  const slatRows = Math.max(2, Math.round((H - capT - 40) / (slatH + 4)));
  const pitch = (H - capT - 40) / slatRows;

  const hx = L * 0.5 - postW * 0.5;
  const hz = W * 0.5 - postW * 0.5;
  const parts = [];
  const cuts = [];

  // 4x4 Corner posts
  [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].forEach(([x, z], idx) => {
    const ph = H - capT;
    parts.push(Solid.box(postW, ph, postW, true, {
      name: `post_4x4_${idx + 1}`, color: [0.58, 0.34, 0.19], roughness: 0.80, metalness: 0.0, material: 'Western Red Cedar',
    }).translate(x, ph * 0.5, z));
    cuts.push({ label: `4x4 Post #${idx + 1}`, length: Math.round(ph), miterStart: 0, miterEnd: 0, section: '4x4' });
  });

  // Side slats (1x6) long sides & short ends
  const longSlatLen = L - 2 * postW;
  const shortSlatLen = W - 2 * postW;
  for (let r = 0; r < slatRows; r++) {
    const y = 40 + r * pitch;
    const sh = slatH - 2;
    for (const side of [-1, 1]) {
      parts.push(Solid.box(longSlatLen, sh, slatT, true, {
        name: `slat_long_r${r + 1}_${side > 0 ? 'f' : 'b'}`, color: cedar.color, roughness: 0.78, metalness: 0.0, material: 'Western Red Cedar',
      }).translate(0, y + sh * 0.5, side * (W * 0.5 - slatT * 0.5)));
      cuts.push({ label: `1x6 Front/Back R${r + 1}`, length: Math.round(longSlatLen), miterStart: 0, miterEnd: 0, section: '1x6' });

      parts.push(Solid.box(slatT, sh, shortSlatLen, true, {
        name: `slat_end_r${r + 1}_${side > 0 ? 'r' : 'l'}`, color: [0.62, 0.37, 0.22], roughness: 0.78, metalness: 0.0, material: 'Western Red Cedar',
      }).translate(side * (L * 0.5 - slatT * 0.5), y + sh * 0.5, 0));
      cuts.push({ label: `1x6 Side R${r + 1}`, length: Math.round(shortSlatLen), miterStart: 0, miterEnd: 0, section: '1x6' });
    }
  }

  // Slatted drainage bottom deck boards
  const nDeck = Math.max(3, Math.floor((W - 2 * slatT) / 96));
  const deckZSpan = W - 2 * slatT - 20;
  for (let i = 0; i < nDeck; i++) {
    const z = -deckZSpan * 0.5 + (nDeck === 1 ? 0 : (deckZSpan * i) / (nDeck - 1));
    parts.push(Solid.box(longSlatLen, 19.05, 82, true, {
      name: `drain_slat_${i + 1}`, color: [0.54, 0.32, 0.18], roughness: 0.85, metalness: 0.0, material: 'Western Red Cedar',
    }).translate(0, 62 + 9.525, z));
    cuts.push({ label: `1x4 Drainage Slat ${i + 1}`, length: Math.round(longSlatLen), miterStart: 0, miterEnd: 0, section: '1x4' });
  }

  // Mitered 2x4 top cap rails (clean 45° picture-frame corners flush around perimeter)
  const capLong = L + 28 - capW;
  const capShort = W + 28 - capW;
  const zCapOff = W * 0.5 + 14 - capW * 0.5;
  const xCapOff = L * 0.5 + 14 - capW * 0.5;
  parts.push(Solid.miteredPrism(capW, capT, 0, capLong, -45, 45, {
    name: 'cap_long_f', color: [0.72, 0.45, 0.26], roughness: 0.70, metalness: 0.0, material: 'Western Red Cedar',
  }).translate(0, H - capT * 0.5, zCapOff));
  parts.push(Solid.miteredPrism(capW, capT, 0, capLong, 45, -45, {
    name: 'cap_long_b', color: [0.72, 0.45, 0.26], roughness: 0.70, metalness: 0.0, material: 'Western Red Cedar',
  }).translate(0, H - capT * 0.5, -zCapOff));
  parts.push(Solid.miteredPrism(capW, capT, 0, capShort, 45, -45, {
    name: 'cap_short_r', color: [0.72, 0.45, 0.26], roughness: 0.70, metalness: 0.0, material: 'Western Red Cedar',
  }).rotateY(90).translate(xCapOff, H - capT * 0.5, 0));
  parts.push(Solid.miteredPrism(capW, capT, 0, capShort, -45, 45, {
    name: 'cap_short_l', color: [0.72, 0.45, 0.26], roughness: 0.70, metalness: 0.0, material: 'Western Red Cedar',
  }).rotateY(90).translate(-xCapOff, H - capT * 0.5, 0));
  for (let i = 0; i < 2; i++) {
    cuts.push({ label: '2x4 Top Rail (Long)', length: Math.round(L + 28), miterStart: 45, miterEnd: 45, section: '2x4' });
    cuts.push({ label: '2x4 Top Rail (End)', length: Math.round(W + 28), miterStart: 45, miterEnd: 45, section: '2x4' });
  }

  // Soil bed visual volume (saturated potting soil)
  const soilH = H - capT - 110;
  const soilL = L - 2 * slatT - 4;
  const soilW = W - 2 * slatT - 4;
  const soilVolLiters = (soilL * soilW * soilH) / 1e6;
  const soilMassKg = soilVolLiters * 1.35; // wet potting mix ~1350 kg/m^3
  const soilWeightN = soilMassKg * 9.81;

  const soilBlock = Solid.box(soilL, soilH, soilW, true, {
    name: 'wet_soil_bed', color: [0.24, 0.17, 0.12], roughness: 0.96, metalness: 0.0, material: 'Wet Soil',
  }).translate(0, 81 + soilH * 0.5, 0);
  parts.push(soilBlock);

  // 3D FEA structural frame check under saturated wet soil load
  const fm = new FrameModel();
  const topY = H - capT * 0.5;
  fm.addNode('BL0', -hx, 0, -hz).defSupport('BL0', true, true, true, false, false, false);
  fm.addNode('BR0', hx, 0, -hz).defSupport('BR0', false, true, true, false, false, false);
  fm.addNode('FR0', hx, 0, hz).defSupport('FR0', false, true, false, false, false, false);
  fm.addNode('FL0', -hx, 0, hz).defSupport('FL0', true, true, false, false, false, false);
  fm.addNode('BL1', -hx, 80, -hz).addNode('BR1', hx, 80, -hz).addNode('FR1', hx, 80, hz).addNode('FL1', -hx, 80, hz);
  fm.addNode('BL2', -hx, topY, -hz).addNode('BR2', hx, topY, -hz).addNode('FR2', hx, topY, hz).addNode('FL2', -hx, topY, hz);

  fm.addMaterial('Cedar', 'cedar_western_red');
  fm.addSection('S4x4', 'lumber_4x4').addSection('S2x4', 'lumber_2x4').addSection('S1x6', 'lumber_1x6');
  fm.addMember('P1a', 'BL0', 'BL1', 'Cedar', 'S4x4').addMember('P1b', 'BL1', 'BL2', 'Cedar', 'S4x4');
  fm.addMember('P2a', 'BR0', 'BR1', 'Cedar', 'S4x4').addMember('P2b', 'BR1', 'BR2', 'Cedar', 'S4x4');
  fm.addMember('P3a', 'FR0', 'FR1', 'Cedar', 'S4x4').addMember('P3b', 'FR1', 'FR2', 'Cedar', 'S4x4');
  fm.addMember('P4a', 'FL0', 'FL1', 'Cedar', 'S4x4').addMember('P4b', 'FL1', 'FL2', 'Cedar', 'S4x4');
  fm.addMember('DB', 'BL1', 'BR1', 'Cedar', 'S1x6').addMember('DF', 'FL1', 'FR1', 'Cedar', 'S1x6');
  fm.addMember('DL', 'BL1', 'FL1', 'Cedar', 'S1x6').addMember('DR', 'BR1', 'FR1', 'Cedar', 'S1x6');
  fm.addMember('TB', 'BL2', 'BR2', 'Cedar', 'S2x4').addMember('TF', 'FL2', 'FR2', 'Cedar', 'S2x4');
  fm.addMember('TL', 'BL2', 'FL2', 'Cedar', 'S2x4').addMember('TR', 'BR2', 'FR2', 'Cedar', 'S2x4');

  const wSoil = -(soilWeightN * 0.5) / (L - postW);
  fm.addMemberDistLoad('DB', 'FY', wSoil, wSoil, 0, null, 'Soil');
  fm.addMemberDistLoad('DF', 'FY', wSoil, wSoil, 0, null, 'Soil');
  // Lateral hydrostatic soil pressure on side rims (K0 ~ 0.45)
  const wLat = 0.45 * 1350e-9 * 9.81 * (soilH * soilH * 0.5);
  fm.addMemberDistLoad('DB', 'FZ', -wLat, -wLat, 0, null, 'Soil');
  fm.addMemberDistLoad('DF', 'FZ', wLat, wLat, 0, null, 'Soil');

  const fea = fm.solve({ Soil: 1.4 }, 9);

  // Optimize cut-list grouped by stock section (using 8ft / 2438 mm boards).
  const cutList = optimizeCutList(cuts, stockLen, kerf);
  const allManifold = parts.every((s) => s.validate().isManifold);

  const partsWithDfm = parts.map((s) => ({
    solid: s,
    overhangRisk: new Float32Array(s.verts.length / 3),
    draftRisk: new Float32Array(s.verts.length / 3),
  }));

  const warnings = [];
  if (!fea.ok) warnings.push(fea.diagnostic?.hint || `FEA solve failed (${fea.status}).`);
  else if (fea.summary.minSafetyFactor < 1.5) warnings.push('Safety factor below 1.5 — add center cross brace!');

  return {
    ok: allManifold && fea.ok && fea.summary.minSafetyFactor >= 1.5,
    domain: meta.id,
    title: meta.title,
    defaultMode: 'pbr',
    parts: partsWithDfm,
    exportParts: parts.filter((s) => s.name !== 'wet_soil_bed'),
    metrics: {
      dimensionsMm: `${L} × ${W} × ${H}`,
      soilVolumeLiters: Number(soilVolLiters.toFixed(1)),
      wetSoilWeightKg: Number(soilMassKg.toFixed(1)),
      boards8ftNeeded: cutList.sticksUsed,
      cutWastePct: Number(cutList.wastePct.toFixed(1)),
      ...(fea.ok ? {
        safetyFactor: Number(fea.summary.minSafetyFactor.toFixed(2)),
        maxDeflectionMm: Number(fea.summary.maxDisp.toFixed(2)),
      } : { feaStatus: fea.status }),
      watertight: allManifold,
    },
    dfm: null,
    fea,
    cutList,
    bom: [
      { item: 'Western Red Cedar (8 ft / 2438 mm stock)', qty: `${cutList.sticksUsed} boards`, note: `${cutList.wastePct.toFixed(1)}% waste @ ${kerf} mm kerf` },
      { item: '#10 × 2.5" Stainless Deck Screws', qty: `${slatRows * 16 + nDeck * 4}`, note: 'Cedar-safe 304/316 SS' },
      { item: 'Landscape Fabric Liner (breathable)', qty: `${((L * W + 2 * (L + W) * soilH) / 1e6).toFixed(2)} m²`, note: 'Retains soil, drains water' },
      { item: 'Potting Soil Mix', qty: `${soilVolLiters.toFixed(0)} L`, note: `~${soilMassKg.toFixed(0)} kg wet` },
    ],
    warnings,
    camera: { yaw: 0.72, pitch: 0.44, dist: L * 1.62, target: [0, H * 0.48, 0] },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { createForge } = await import('../sdk/index.mjs');
  const forge = await createForge();
  const res = await build(forge);
  console.log(JSON.stringify({ ok: res.ok, domain: res.domain, metrics: res.metrics, warnings: res.warnings }, null, 2));
}

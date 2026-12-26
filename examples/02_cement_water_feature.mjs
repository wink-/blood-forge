// Flagship Recipe 2: Cast-Cement Garden Water Feature + Automated 2-Part Split Casting Mold
// Demonstrates watertight revolved lathe geometry (pole deduplication), negative 2-part mold
// generation with draft taper, concrete volume/weight calculation, and mold draft/undercut DFM.

export const meta = {
  id: 'cement_water_feature',
  title: 'Cement Fountain + Mold',
  subtitle: 'Revolved Garden Basin · 2-Part Split Negative Mold · Draft DFM',
  domain: 'cast_cement',
  defaultMode: 'mold_draft',
  defaults: {
    basinRadius: 210,
    basinHeight: 175,
    wallThick: 28,
    draftDeg: 6,
    moldGap: 70,
    showMold: 1,
  },
  sliders: [
    { key: 'basinRadius', label: 'Basin Radius (mm)', min: 140, max: 280, step: 5 },
    { key: 'basinHeight', label: 'Basin Height (mm)', min: 120, max: 240, step: 5 },
    { key: 'wallThick', label: 'Cast Wall (mm)', min: 18, max: 42, step: 2 },
    { key: 'draftDeg', label: 'Draft Angle (°)', min: 2, max: 14, step: 1 },
    { key: 'moldGap', label: 'Explode Mold (mm)', min: 0, max: 150, step: 5 },
  ],
};

export async function build(forge, params = {}) {
  const { CrossSection, Solid, Catalog } = forge;
  const p = { ...meta.defaults, ...params };
  const R = Number(p.basinRadius);
  const H = Number(p.basinHeight);
  const tw = Number(p.wallThick);
  const draftRad = (Number(p.draftDeg) * Math.PI) / 180;
  const gap = Number(p.moldGap);
  const showMold = Number(p.showMold) !== 0;

  const concrete = Catalog.materials.concrete_4000;
  const moldMat = Catalog.materials.silicone_mold;

  // Draft-tapered cast basin outer & inner profile revolved 360° around +Y.
  const flare = Math.tan(draftRad) * H;
  const rFoot = Math.max(60, R - flare - 26);
  const basinProfile = [
    [0, 0],
    [rFoot, 0],
    [rFoot + 10, 18],
    [R - 10, H - 24],
    [R, H - 10],
    [R, H],
    [R - tw, H],
    [R - tw - 6, H - 12],
    [rFoot - tw * 0.4, tw + 18],
    [0, tw + 12],
  ];
  const basin = CrossSection.from(basinProfile).revolve(48, 360).withMeta({
    name: 'cast_concrete_basin', color: concrete.color, roughness: 0.90, metalness: 0.0, material: 'Concrete 4000psi',
  });

  // Central pedestal + upper spillway bowl
  const pedProfile = [
    [0, tw + 10],
    [46, tw + 10],
    [34, H * 0.82],
    [28, H * 1.16],
    [R * 0.48, H * 1.32],
    [R * 0.50, H * 1.46],
    [R * 0.50 - 16, H * 1.46],
    [R * 0.36, H * 1.30],
    [12, H * 1.24],
    [12, tw + 10],
  ];
  const pedestal = CrossSection.from(pedProfile).revolve(40, 360).withMeta({
    name: 'fountain_pedestal_tier', color: [0.64, 0.63, 0.59], roughness: 0.86, metalness: 0.0, material: 'Concrete 4000psi',
  });

  // Translucent-styled water surface disk inside basin
  const water = Solid.cylinder(4, R - tw - 14, R - tw - 14, 40, false, {
    name: 'water_surface', color: [0.16, 0.58, 0.72], roughness: 0.08, metalness: 0.15, material: 'Water',
  }).translate(0, H - 22, 0);

  const parts = [basin, pedestal, water];

  // Automated 2-part negative casting mold halves split cleanly around X axis (178° each so parting gap is crisp).
  let moldHalfVolLiters = 0;
  let moldDraftDfm = null;
  if (showMold) {
    const moldWall = 18;
    const moldProf = [
      [rFoot, 0],
      [rFoot + moldWall + 22, 0],
      [R + moldWall + 24, H],
      [R, H],
      [R, H - 10],
      [R - 10, H - 24],
      [rFoot + 10, 18],
    ];
    const moldLeft = CrossSection.from(moldProf).revolve(28, 174)
      .rotateY(3)
      .translate(0, 0, -gap)
      .withMeta({
        name: 'mold_half_left', color: moldMat.color, roughness: 0.45, metalness: 0.04, material: 'Mold Shell',
      });
    const moldRight = CrossSection.from(moldProf).revolve(28, 174)
      .rotateY(183)
      .translate(0, 0, gap)
      .withMeta({
        name: 'mold_half_right', color: [0.95, 0.56, 0.24], roughness: 0.45, metalness: 0.04, material: 'Mold Shell',
      });

    // Alignment pin flange blocks on parting faces
    const pinL = Solid.box(24, 30, 14, true, {
      name: 'mold_key_tab_l', color: [0.78, 0.32, 0.14], roughness: 0.45, metalness: 0.05, material: 'Mold Shell',
    }).translate(R + 18, H * 0.55, -gap - 6);
    const pinR = Solid.box(24, 30, 14, true, {
      name: 'mold_key_tab_r', color: [0.78, 0.32, 0.14], roughness: 0.45, metalness: 0.05, material: 'Mold Shell',
    }).translate(R + 18, H * 0.55, gap + 6);

    moldHalfVolLiters = moldLeft.validate().volumeLiters;
    moldDraftDfm = basin.analyzeMoldDraft([0, 1, 0], 3.0);
    parts.push(moldLeft, moldRight, pinL, pinR);
  }

  const basinRep = basin.validate();
  const pedRep = pedestal.validate();
  const allManifold = parts.every((s) => s.validate().isManifold);
  const concreteLiters = basinRep.volumeLiters + pedRep.volumeLiters;
  const concreteKg = concreteLiters * 2.35; // 4000 psi concrete ~2350 kg/m^3
  const bags60lb = Math.ceil(concreteKg / 27.2); // 60 lb (27.2 kg) premix yields ~12.7 L

  if (!moldDraftDfm) moldDraftDfm = basin.analyzeMoldDraft([0, 1, 0], 3.0);

  const partsWithDfm = parts.map((s) => {
    const draft = s.analyzeMoldDraft([0, 1, 0], 3.0);
    const ov = s.analyzeOverhangs(45, 0.5);
    return { solid: s, overhangRisk: ov.vertRisk, draftRisk: draft.vertRisk };
  });

  const warnings = [];
  if (!allManifold) warnings.push('Mold or fountain solid failed manifold watertightness.');
  if (Number(p.draftDeg) < 3) warnings.push('Draft angle < 3° increases risk of concrete demolding tear-out.');

  return {
    ok: allManifold,
    domain: meta.id,
    title: meta.title,
    defaultMode: 'pbr',
    parts: partsWithDfm,
    exportParts: [basin, pedestal, ...(showMold ? parts.slice(3, 5) : [])],
    metrics: {
      basinDiameterMm: R * 2,
      totalHeightMm: Number((H * 1.46).toFixed(0)),
      concreteLiters: Number(concreteLiters.toFixed(2)),
      curedWeightKg: Number(concreteKg.toFixed(1)),
      moldHalfLiters: Number(moldHalfVolLiters.toFixed(2)),
      premix60lbBags: bags60lb,
      watertight: allManifold,
      totalTris: parts.reduce((a, s) => a + s.tris.length / 3, 0),
    },
    dfm: {
      pullAxis: '+Y (Vertical lift)',
      minDraftReqDeg: 3.0,
      appliedDraftDeg: Number(p.draftDeg),
      minFoundDeg: Number(moldDraftDfm.minFoundDeg.toFixed(1)),
      undercutTris: moldDraftDfm.undercutTris,
      shallowDraftTris: moldDraftDfm.flaggedTris - moldDraftDfm.undercutTris,
    },
    fea: null,
    cutList: null,
    bom: [
      { item: '4000 psi Concrete Mix (60 lb bags)', qty: `${bags60lb}`, note: `${concreteLiters.toFixed(1)} L / ${concreteKg.toFixed(1)} kg cured` },
      { item: 'Mold Shell (2 halves, 174° split)', qty: '1 set', note: `${Number(p.draftDeg)}° release draft` },
      { item: 'Submersible Fountain Pump (180 GPH)', qty: '1', note: 'Ø24 mm center conduit' },
      { item: 'Silicone Mold Release Spray', qty: '1 can', note: 'Apply 2 light coats before pour' },
    ],
    warnings,
    camera: { yaw: 0.55, pitch: 0.36, dist: R * 3.8, target: [0, H * 0.62, 0] },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { createForge } = await import('../sdk/index.mjs');
  const forge = await createForge();
  const res = await build(forge);
  console.log(JSON.stringify({ ok: res.ok, domain: res.domain, metrics: res.metrics, dfm: res.dfm, warnings: res.warnings }, null, 2));
}

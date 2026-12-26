// Flagship Recipe 1: 3D-Printed Electronics Enclosure (PLA/PETG)
// Demonstrates 2D CrossSection offsetting/booleans, hollow shell extrusion, M3 bosses,
// recessed lip lid, overhang DFM check, and strictly watertight STL/3MF output.

export const meta = {
  id: 'plastic_enclosure',
  title: 'Plastic Enclosure',
  subtitle: '3D-Printed Electronics Housing · Overhang DFM · .STL/.3MF',
  domain: '3d_print',
  defaultMode: 'overhang',
  defaults: {
    length: 110,
    width: 76,
    height: 36,
    wall: 2.6,
    cornerR: 7,
    lidGap: 18,
  },
  sliders: [
    { key: 'length', label: 'Length (mm)', min: 70, max: 180, step: 2 },
    { key: 'width', label: 'Width (mm)', min: 50, max: 130, step: 2 },
    { key: 'height', label: 'Height (mm)', min: 22, max: 70, step: 2 },
    { key: 'wall', label: 'Wall (mm)', min: 1.6, max: 5.0, step: 0.2 },
    { key: 'lidGap', label: 'Explode Lid (mm)', min: 0, max: 45, step: 1 },
  ],
};

export async function build(forge, params = {}) {
  const { CrossSection, Solid, Catalog } = forge;
  const p = { ...meta.defaults, ...params };
  const L = Number(p.length);
  const W = Number(p.width);
  const H = Number(p.height);
  const t = Number(p.wall);
  const R = Math.min(Number(p.cornerR), Math.min(L, W) * 0.28);
  const gap = Number(p.lidGap);
  const floorT = Math.max(2.4, t);
  const pla = Catalog.materials.pla;
  const petg = Catalog.materials.petg;

  const outerCS = CrossSection.roundedRect(L, W, R, 6, true);
  const innerCS = outerCS.offset(-t, 'miter', 2.5, 6);
  const wallCS = outerCS.subtract(innerCS);

  const floor = outerCS.extrude(floorT).withMeta({
    name: 'enclosure_floor', color: pla.color, roughness: 0.34, metalness: 0.04, material: 'PLA',
  });
  const walls = wallCS.extrude(H - floorT).translate(0, floorT, 0).withMeta({
    name: 'enclosure_walls', color: pla.color, roughness: 0.34, metalness: 0.04, material: 'PLA',
  });

  // 4 internal M3 screw standoffs (hollow bosses via annulus CrossSection)
  const bossOuter = CrossSection.circle(4.2, 20);
  const bossInner = CrossSection.circle(1.45, 16);
  const bossCS = bossOuter.subtract(bossInner);
  const bx = L * 0.5 - t - 7.5;
  const bz = W * 0.5 - t - 7.5;
  const bosses = [
    [-bx, -bz], [bx, -bz], [bx, bz], [-bx, bz],
  ].map(([x, z], i) => bossCS.extrude(H - floorT - 3.5).translate(x, floorT, z).withMeta({
    name: `m3_boss_${i + 1}`, color: [0.18, 0.52, 0.78], roughness: 0.32, metalness: 0.05, material: 'PLA',
  }));

  // Small perimeter chamfered rim flange for lid seal (demonstrates gentle overhang)
  const rimOuter = outerCS.offset(1.2, 'round', 2.0, 4);
  const rimCS = rimOuter.subtract(innerCS);
  const rim = rimCS.extrude(2.2).translate(0, H - 2.2, 0).withMeta({
    name: 'enclosure_rim_flange', color: [0.15, 0.48, 0.75], roughness: 0.30, metalness: 0.05, material: 'PLA',
  });

  // USB-C port collar detail on +Z front wall
  const usbCollar = CrossSection.roundedRect(14, 7.2, 2.6, 5, true)
    .subtract(CrossSection.roundedRect(9.2, 3.4, 1.4, 4, true))
    .extrude(3.6)
    .rotateX(90)
    .translate(0, floorT + 7.5, W * 0.5 - 0.1)
    .withMeta({
      name: 'usbc_bezel', color: [0.16, 0.20, 0.25], roughness: 0.4, metalness: 0.1, material: 'PETG',
    });

  // Lid with recessed inner registration lip (translated up by lidGap)
  const lidTop = outerCS.extrude(3.2).translate(0, H + gap, 0).withMeta({
    name: 'enclosure_lid', color: petg.color, roughness: 0.32, metalness: 0.04, material: 'PETG',
  });
  const lipOuter = innerCS.offset(-0.35, 'miter', 2.0, 4);
  const lipInner = lipOuter.offset(-1.8, 'miter', 2.0, 4);
  const lidLip = lipOuter.subtract(lipInner).extrude(2.8).translate(0, H + gap - 2.8, 0).withMeta({
    name: 'lid_seal_lip', color: [0.12, 0.58, 0.48], roughness: 0.36, metalness: 0.04, material: 'PETG',
  });

  const parts = [floor, walls, rim, ...bosses, usbCollar, lidTop, lidLip];
  const reports = parts.map((s) => ({ name: s.name, ...s.validate() }));
  const allManifold = reports.every((r) => r.isManifold);
  const totalVolCm3 = reports.reduce((acc, r) => acc + r.volumeCm3, 0);
  const massG = totalVolCm3 * 1.24; // PLA density 1.24 g/cm^3

  // Overhang DFM computed on the printable base parts (excluding exploded lid underside).
  const baseMerged = Solid.merge([floor, walls, rim, ...bosses], { name: 'base_body' });
  const overhangDfm = baseMerged.analyzeOverhangs(45, 0.5);
  const partsWithDfm = parts.map((s) => {
    const dfm = s.analyzeOverhangs(45, 0.5);
    const mold = s.analyzeMoldDraft([0, 1, 0], 3.0);
    return { solid: s, overhangRisk: dfm.vertRisk, draftRisk: mold.vertRisk };
  });

  const warnings = [];
  if (!allManifold) warnings.push('One or more solids are not watertight manifold.');
  if (overhangDfm.severeTris > 0) {
    warnings.push(`${overhangDfm.severeTris} triangles exceed 55° overhang (check rim flange / print orientation).`);
  }

  return {
    ok: allManifold,
    domain: meta.id,
    title: meta.title,
    defaultMode: 'pbr',
    parts: partsWithDfm,
    exportParts: parts,
    metrics: {
      dimensionsMm: `${L} × ${W} × ${(H + 3.2).toFixed(1)}`,
      wallMm: t,
      partCount: parts.length,
      totalTris: reports.reduce((a, r) => a + r.triCount, 0),
      volumeCm3: Number(totalVolCm3.toFixed(2)),
      estimatedMassG: Number(massG.toFixed(1)),
      filamentMeters175: Number(((totalVolCm3 * 1000) / (Math.PI * 0.875 * 0.875) / 1000).toFixed(2)),
      watertight: allManifold,
      openEdges: reports.reduce((a, r) => a + r.openEdges, 0),
    },
    dfm: {
      overhangMaxAllowedDeg: 45,
      flaggedTris: overhangDfm.flaggedTris,
      severeTris: overhangDfm.severeTris,
      worstOverhangDeg: Number(overhangDfm.worstAngleDeg.toFixed(1)),
      flaggedAreaMm2: Number(overhangDfm.flaggedAreaMm2.toFixed(1)),
    },
    fea: null,
    cutList: null,
    bom: [
      { item: 'PLA Filament (1.75mm)', qty: `${massG.toFixed(0)} g`, note: `${((totalVolCm3 * 1000) / (Math.PI * 0.875 * 0.875) / 1000).toFixed(1)} m spool` },
      { item: 'PETG Lid & Bezel', qty: '1 set', note: 'Snap-fit gasket seal' },
      { item: 'M3 × 10 mm Self-Tapping Screws', qty: '4', note: 'Boss ID 2.9 mm' },
      { item: 'Silicone Rubber Feet (Ø10)', qty: '4', note: 'Optional base corners' },
    ],
    warnings,
    camera: { yaw: 0.65, pitch: 0.48, dist: Math.max(L, W) * 1.9, target: [0, (H + gap * 0.4) * 0.5, 0] },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { createForge } = await import('../sdk/index.mjs');
  const forge = await createForge();
  const res = await build(forge);
  console.log(JSON.stringify({ ok: res.ok, domain: res.domain, metrics: res.metrics, dfm: res.dfm, warnings: res.warnings }, null, 2));
}

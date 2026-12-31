// Studio v2 Flagship Recipe #2: Heavy Workshop Workbench (48"-96" parametric)
// Upgrades examples/04_workshop_bench.mjs into a complete interactive shop companion:
//   - Half-lap notched 4x4 Douglas Fir legs (exact 2D-extruded polygon, wood-on-wood bearing)
//   - Auto 2x4 -> 2x6 apron upgrade when L/360 deflection or SF < 2.0 triggers in blood_stiff.wasm
//   - Visible 3/8" carriage bolts & washers/nuts + NDS lag_bolt joint verification
//   - Corner-notched 3/4" Baltic Birch lower shelf + double-laminated 1-1/2" birch benchtop
//   - Maple edge-banding, optional 3/4" bench dog holes, and optional sliding front vise
//   - Live 3D FEA stress mapping (feaPartMap), 1D lumber cut-list, 2D 4'x8' nest,
//     1:1 printable carriage-bolt & dog-hole drill template SVG, and 13/12-step BuildPlan.

import { createBuildPlan } from '../sdk/build_plan.mjs';
import { formatInchesFrac } from '../sdk/units.mjs';
import { renderCutListSVG } from '../sdk/cut_list.mjs';
import { renderSheetNestSVG } from '../sdk/sheet_nest.mjs';

const IN = 25.4;
const LBF_TO_N = 4.4482216;
const GAP = 0.25;
const H_2X4 = 88.9;     // 2x4 actual width (3-1/2")
const H_2X6 = 139.7;    // 2x6 actual width (5-1/2")
const EDGE_T = 19.05;   // 3/4" Hard Maple edge-banding
const OVERHANG = 63.5;  // 2-1/2" clamping overhang on all 4 sides
const SHELF_Y = 200;    // Lower stretcher centerline height (mm)

export const meta = {
  id: 'workshop_workbench',
  icon: '🔨',
  title: 'Heavy Workshop Workbench',
  shortTitle: 'Workbench',
  subtitle: 'Half-Lap 4×4 Douglas Fir · Baltic Birch Top · L/360 FEA & Sliding Vise',
  customizeIntro: 'Type exact fractions down to 1/32" (e.g. 72 3/32", 23/32", 18 mm) or drag sliders to re-solve the Blood WASM half-lap frame, auto-size 2×4 → 2×6 aprons, FEA stress colors, cut-lists & 1:1 drill template live.',
  domain: 'workshop_workbench',
  defaultMode: 'pbr',
  defaults: {
    lengthIn: 60,
    depthIn: 24,
    heightIn: 34,
    plyThickIn: 0.75,
    apronThickIn: 1.5,
    legWidthIn: 3.5,
    loadLbf: 400,
    rackingLbf: 100,
    apronStock: 'auto',
    includeVise: true,
    includeDogHoles: true,
    units: 'in_frac',
  },
  sliders: [
    { key: 'lengthIn', label: 'Length (in)', min: 48, max: 96, step: 6 },
    { key: 'depthIn', label: 'Depth (in)', min: 20, max: 36, step: 2 },
    { key: 'heightIn', label: 'Height (in)', min: 30, max: 38, step: 1 },
    { key: 'loadLbf', label: 'Bench Load (lbf)', min: 200, max: 1000, step: 50 },
    { key: 'rackingLbf', label: 'Racking Force (lbf)', min: 50, max: 300, step: 25 },
  ],
  controls: [
    { key: 'lengthIn', type: 'length', label: 'Bench Length', min: 48, max: 96, step: 6, suffix: '"' },
    { key: 'depthIn', type: 'length', label: 'Bench Depth', min: 20, max: 36, step: 2, suffix: '"' },
    { key: 'heightIn', type: 'length', label: 'Work Height', min: 30, max: 38, step: 1, suffix: '"' },
    { key: 'loadLbf', type: 'number_range', label: 'Vertical Load', min: 200, max: 1000, step: 50, suffix: ' lbf' },
    { key: 'rackingLbf', type: 'number_range', label: 'Racking Force', min: 50, max: 300, step: 25, suffix: ' lbf' },
    {
      key: 'plyThickIn',
      type: 'length',
      group: 'stock',
      label: 'Actual 3/4" Ply Thickness',
      min: 0.5,
      max: 1.0,
      step: 0.03125,
      suffix: '"',
      presets: ['11/16"', '23/32"', '18 mm', '3/4"'],
    },
    {
      key: 'apronThickIn',
      type: 'length',
      group: 'stock',
      label: 'Actual 2× Apron Thickness',
      min: 1.125,
      max: 2.0,
      step: 0.0625,
      suffix: '"',
      presets: ['1-3/8"', '1-7/16"', '1-1/2"'],
    },
    {
      key: 'legWidthIn',
      type: 'length',
      group: 'stock',
      label: 'Actual 4×4 Post Width',
      min: 3.0,
      max: 4.0,
      step: 0.0625,
      suffix: '"',
      presets: ['3-1/4"', '3-3/8"', '3-1/2"'],
    },
    {
      key: 'apronStock',
      type: 'select',
      label: 'Upper Apron Stock',
      noteKey: 'apronStock',
      options: [
        { value: 'auto', label: 'Auto (2×4 → 2×6 on L/360)' },
        { value: '2x4', label: '2×4 Douglas Fir' },
        { value: '2x6', label: '2×6 Douglas Fir' },
      ],
    },
    { key: 'includeVise', type: 'checkbox', label: 'Front Woodworking Vise', noteKey: 'includeVise' },
    { key: 'includeDogHoles', type: 'checkbox', label: '3/4" Bench Dog Holes' },
    {
      key: 'units',
      type: 'select',
      label: 'Display Units',
      options: [
        { value: 'in_frac', label: 'Fractional Inches (tape measure)' },
        { value: 'mm', label: 'Millimeters (mm)' },
        { value: 'both', label: 'Both (in + mm)' },
      ],
    },
  ],
};

function fmtMm(mm, units = 'in_frac') {
  if (units === 'mm') return `${mm.toFixed(1)} mm`;
  if (units === 'both') return `${formatInchesFrac(mm, 32)} (${mm.toFixed(1)} mm)`;
  return formatInchesFrac(mm, 32);
}

function fmtDims3(tMm, wMm, lMm, units = 'in_frac') {
  return `${fmtMm(tMm, units)} × ${fmtMm(wMm, units)} × ${fmtMm(lMm, units)}`;
}

/**
 * Builds a watertight 4x4 leg with two clean half-lap notches on the +Z face (rotateY(180) for back legs).
 * 2D polygon coords (u, w) map via extrude(legW, true) + rotateZ(90) -> world (x=±legW/2, y=u, z=-w).
 */
function buildNotchedLeg(CrossSection, legH, apronH, lowerH, legW, apronT, metaObj, isBack) {
  const u0 = SHELF_Y - lowerH * 0.5 - GAP;
  const u1 = SHELF_Y + lowerH * 0.5 + GAP;
  const u2 = legH - apronH - GAP;
  const half = legW * 0.5;
  const wNotch = -half + apronT + GAP; // -w = half - apronT - GAP -> notch on +Z face
  const poly = [
    [0, -half],
    [u0, -half],
    [u0, wNotch],
    [u1, wNotch],
    [u1, -half],
    [u2, -half],
    [u2, wNotch],
    [legH, wNotch],
    [legH, half],
    [0, half],
  ];
  let s = CrossSection.from(poly).extrude(legW, true).rotateZ(90);
  if (isBack) s = s.rotateY(180);
  return s.withMeta(metaObj);
}

function buildDrillTemplateSvg({ legW, apronH, is2x6, includeDogHoles, units }) {
  const padMm = 18;
  const blockH = apronH + 14;
  const dogCardW = 84;
  const gapMm = 18;
  const wMm = padMm * 2 + legW + (includeDogHoles ? gapMm + dogCardW : 0);
  const hMm = padMm * 2 + Math.max(blockH, 108) + 28;
  const bx = padMm;
  const by = padMm + 16;
  const bOff = apronH * 0.24;
  const bMidY = by + 7 + apronH * 0.5;
  const b1Y = bMidY - bOff;
  const b2Y = bMidY + bOff;
  const bCx = bx + legW * 0.5;
  const dx = bx + legW + gapMm;
  const dCx = dx + dogCardW * 0.5;
  const dCy = by + 34;
  const calX = includeDogHoles ? dx + 12 : bx + 8;
  const calY = by + (includeDogHoles ? 70 : blockH - 34);
  const strokeMain = '#0f172a';
  const strokeCut = '#dc2626';
  const strokeDim = '#0284c7';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wMm.toFixed(1)}mm" height="${hMm.toFixed(1)}mm" viewBox="0 0 ${wMm.toFixed(1)} ${hMm.toFixed(1)}" style="background:#fff;font-family:ui-monospace,SFMono-Regular,monospace">
  <rect x="0" y="0" width="${wMm.toFixed(1)}" height="${hMm.toFixed(1)}" fill="#ffffff"/>
  <text x="${padMm}" y="${padMm - 3}" font-size="4.6" font-weight="700" fill="${strokeMain}">1:1 PRINT TEMPLATE — ${is2x6 ? '2×6' : '2×4'} HALF-LAP CARRIAGE BOLTS${includeDogHoles ? ' &amp; 3/4" DOG HOLE' : ''}</text>
  <text x="${padMm}" y="${padMm + 4}" font-size="3.1" fill="#475569">Print at 100% scale (Actual Size). Verify 1" calibration square before drilling!</text>

  <!-- Half-lap joint face outline (actual leg width) -->
  <rect x="${bx.toFixed(1)}" y="${(by + 7).toFixed(1)}" width="${legW.toFixed(1)}" height="${apronH.toFixed(1)}" fill="#f8fafc" stroke="${strokeDim}" stroke-width="0.6" stroke-dasharray="3,2"/>
  <text x="${bCx.toFixed(1)}" y="${(by + 4).toFixed(1)}" text-anchor="middle" font-size="3.1" font-weight="700" fill="${strokeDim}">${fmtMm(legW, units)} × ${fmtMm(apronH, units)} HALF-LAP</text>

  <!-- Two 3/8" carriage bolt holes (Ø 9.53 mm / 3/8" bit) -->
  <line x1="${bCx.toFixed(1)}" y1="${(by + 7).toFixed(1)}" x2="${bCx.toFixed(1)}" y2="${(by + 7 + apronH).toFixed(1)}" stroke="#94a3b8" stroke-width="0.35" stroke-dasharray="2,2"/>
  <line x1="${(bx + 8).toFixed(1)}" y1="${b1Y.toFixed(1)}" x2="${(bx + legW - 8).toFixed(1)}" y2="${b1Y.toFixed(1)}" stroke="#94a3b8" stroke-width="0.35" stroke-dasharray="2,2"/>
  <line x1="${(bx + 8).toFixed(1)}" y1="${b2Y.toFixed(1)}" x2="${(bx + legW - 8).toFixed(1)}" y2="${b2Y.toFixed(1)}" stroke="#94a3b8" stroke-width="0.35" stroke-dasharray="2,2"/>
  <circle cx="${bCx.toFixed(1)}" cy="${b1Y.toFixed(1)}" r="4.76" fill="none" stroke="${strokeCut}" stroke-width="0.7"/>
  <circle cx="${bCx.toFixed(1)}" cy="${b2Y.toFixed(1)}" r="4.76" fill="none" stroke="${strokeCut}" stroke-width="0.7"/>
  <circle cx="${bCx.toFixed(1)}" cy="${b1Y.toFixed(1)}" r="0.7" fill="${strokeCut}"/>
  <circle cx="${bCx.toFixed(1)}" cy="${b2Y.toFixed(1)}" r="0.7" fill="${strokeCut}"/>
  <text x="${(bCx + 8).toFixed(1)}" y="${(b1Y + 1).toFixed(1)}" font-size="2.9" font-weight="700" fill="${strokeCut}">Ø 3/8" (${fmtMm(bOff * 2, units)} apart)</text>
  <text x="${(bCx + 8).toFixed(1)}" y="${(b2Y + 1).toFixed(1)}" font-size="2.9" font-weight="700" fill="${strokeCut}">Ø 3/8" bolt</text>

  ${includeDogHoles ? `
  <!-- 3/4" Bench Dog Hole template -->
  <rect x="${dx.toFixed(1)}" y="${(by + 7).toFixed(1)}" width="${dogCardW.toFixed(1)}" height="54" fill="#f8fafc" stroke="${strokeDim}" stroke-width="0.5" stroke-dasharray="3,2"/>
  <line x1="${(dCx - 16).toFixed(1)}" y1="${dCy.toFixed(1)}" x2="${(dCx + 16).toFixed(1)}" y2="${dCy.toFixed(1)}" stroke="#94a3b8" stroke-width="0.35" stroke-dasharray="2,2"/>
  <line x1="${dCx.toFixed(1)}" y1="${(dCy - 16).toFixed(1)}" x2="${dCx.toFixed(1)}" y2="${(dCy + 16).toFixed(1)}" stroke="#94a3b8" stroke-width="0.35" stroke-dasharray="2,2"/>
  <circle cx="${dCx.toFixed(1)}" cy="${dCy.toFixed(1)}" r="9.525" fill="none" stroke="${strokeCut}" stroke-width="0.8"/>
  <circle cx="${dCx.toFixed(1)}" cy="${dCy.toFixed(1)}" r="0.8" fill="${strokeCut}"/>
  <text x="${dCx.toFixed(1)}" y="${(dCy + 15.5).toFixed(1)}" text-anchor="middle" font-size="3.1" font-weight="700" fill="${strokeCut}">Ø 3/4" (19.05 mm) DOG HOLE</text>
  <text x="${dCx.toFixed(1)}" y="${(dCy + 20.5).toFixed(1)}" text-anchor="middle" font-size="2.6" fill="#475569">6" (152.4 mm) o.c. · Forstner bit</text>
  ` : ''}

  <!-- 1" x 1" (25.4 x 25.4 mm) Calibration Square -->
  <rect x="${calX.toFixed(1)}" y="${calY.toFixed(1)}" width="25.4" height="25.4" fill="none" stroke="${strokeMain}" stroke-width="0.7"/>
  <text x="${(calX + 12.7).toFixed(1)}" y="${(calY + 12).toFixed(1)}" text-anchor="middle" font-size="3.2" font-weight="700" fill="${strokeMain}">1" × 1"</text>
  <text x="${(calX + 12.7).toFixed(1)}" y="${(calY + 16).toFixed(1)}" text-anchor="middle" font-size="2.6" fill="#475569">25.4 mm</text>
  <text x="${(calX + 12.7).toFixed(1)}" y="${(calY + 30).toFixed(1)}" text-anchor="middle" font-size="2.7" font-weight="700" fill="${strokeMain}">CHECK SCALE</text>
</svg>`;
}

function solveBenchFea(FrameModel, { fx, fz, legH, apronH, legW, apronT, loadN, rackN, use2x6 }) {
  const upperY = legH - apronH * 0.5;
  const fm = new FrameModel();
  const nodes = [
    ['BL0', -fx, 0, -fz], ['BR0', fx, 0, -fz], ['FR0', fx, 0, fz], ['FL0', -fx, 0, fz],
    ['BL1', -fx, SHELF_Y, -fz], ['BR1', fx, SHELF_Y, -fz], ['FR1', fx, SHELF_Y, fz], ['FL1', -fx, SHELF_Y, fz],
    ['BL2', -fx, upperY, -fz], ['BR2', fx, upperY, -fz], ['FR2', fx, upperY, fz], ['FL2', -fx, upperY, fz],
    ['MB2', 0, upperY, -fz], ['MF2', 0, upperY, fz],
  ];
  for (const [id, x, y, z] of nodes) fm.addNode(id, x, y, z);
  fm.defSupport('BL0', true, true, true, false, false, false);
  fm.defSupport('BR0', true, true, true, false, false, false);
  fm.defSupport('FR0', true, true, true, false, false, false);
  fm.defSupport('FL0', true, true, true, false, false, false);

  fm.addMaterial('Fir', 'douglas_fir');
  fm.addSection('S4x4', { b: legW, h: legW, t: 0 })
    .addSection('S2x4', { b: apronT, h: H_2X4, t: 0 })
    .addSection('SUpper', { b: apronT, h: use2x6 ? H_2X6 : H_2X4, t: 0 });

  // Legs
  fm.addMember('L1a', 'BL0', 'BL1', 'Fir', 'S4x4').addMember('L1b', 'BL1', 'BL2', 'Fir', 'S4x4');
  fm.addMember('L2a', 'BR0', 'BR1', 'Fir', 'S4x4').addMember('L2b', 'BR1', 'BR2', 'Fir', 'S4x4');
  fm.addMember('L3a', 'FR0', 'FR1', 'Fir', 'S4x4').addMember('L3b', 'FR1', 'FR2', 'Fir', 'S4x4');
  fm.addMember('L4a', 'FL0', 'FL1', 'Fir', 'S4x4').addMember('L4b', 'FL1', 'FL2', 'Fir', 'S4x4');
  // Lower stretchers
  fm.addMember('SB', 'BL1', 'BR1', 'Fir', 'S2x4').addMember('SF', 'FL1', 'FR1', 'Fir', 'S2x4');
  fm.addMember('SL', 'BL1', 'FL1', 'Fir', 'S2x4').addMember('SR', 'BR1', 'FR1', 'Fir', 'S2x4');
  // Upper aprons + center cross tie
  fm.addMember('AB1', 'BL2', 'MB2', 'Fir', 'SUpper').addMember('AB2', 'MB2', 'BR2', 'Fir', 'SUpper');
  fm.addMember('AF1', 'FL2', 'MF2', 'Fir', 'SUpper').addMember('AF2', 'MF2', 'FR2', 'Fir', 'SUpper');
  fm.addMember('AL', 'BL2', 'FL2', 'Fir', 'SUpper').addMember('AR', 'BR2', 'FR2', 'Fir', 'SUpper');
  fm.addMember('CM', 'MB2', 'MF2', 'Fir', 'SUpper');

  const wTop = -(loadN * 0.45) / (fx * 2);
  fm.addMemberDistLoad('AB1', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AB2', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AF1', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AF2', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addNodalLoad('MF2', 'FY', -loadN * 0.10, 'Live');
  fm.addNodalLoad('FL2', 'FX', rackN * 0.5, 'Rack');
  fm.addNodalLoad('BL2', 'FX', rackN * 0.5, 'Rack');

  const fea = fm.solve({ Live: 1.0, Rack: 1.0 }, 11);
  const jointEmbed = Math.max(40, legW - 3.9);
  const jointRes = fea.ok
    ? fm.checkJoints(fea, [
      {
        label: 'AF1 -> L4b (3/8" carriage)',
        member: 'AF1',
        end: 'i',
        connectedMember: 'L4b',
        type: 'lag_bolt',
        fastener: 'sae_3_8',
        count: 2,
        embedMm: jointEmbed,
        spacingMm: apronH * 0.48,
        woodMat: 'douglas_fir',
      },
      {
        label: 'AB1 -> L1b (3/8" carriage)',
        member: 'AB1',
        end: 'i',
        connectedMember: 'L1b',
        type: 'lag_bolt',
        fastener: 'sae_3_8',
        count: 2,
        embedMm: jointEmbed,
        spacingMm: apronH * 0.48,
        woodMat: 'douglas_fir',
      },
    ])
    : { summary: { minJointSF: 0 }, diagnostics: [], joints: [] };
  return { fea, jointRes };
}

export async function build(forge, rawParams = {}) {
  const { Solid, CrossSection, FrameModel, optimizeCutList, nestSheets } = forge;
  const p = { ...meta.defaults, ...rawParams };
  const lengthIn = Math.max(48, Math.min(96, Number(p.lengthIn) || 60));
  const depthIn = Math.max(20, Math.min(36, Number(p.depthIn) || 24));
  const heightIn = Math.max(30, Math.min(38, Number(p.heightIn) || 34));
  const plyThickIn = Math.max(0.5, Math.min(1.0, Number(p.plyThickIn) || 0.75));
  const apronThickIn = Math.max(1.125, Math.min(2.0, Number(p.apronThickIn) || 1.5));
  const legWidthIn = Math.max(3.0, Math.min(4.0, Number(p.legWidthIn) || 3.5));
  const PLY_T = plyThickIn * IN;
  const APRON_T = apronThickIn * IN;
  const LEG_W = legWidthIn * IN;
  const loadLbf = Math.max(200, Math.min(1000, Number(p.loadLbf) || 400));
  const rackingLbf = Math.max(50, Math.min(300, Number(p.rackingLbf) || 100));
  const apronStockReq = p.apronStock === '2x4' || p.apronStock === '2x6' ? p.apronStock : 'auto';
  const hasVise = Boolean(p.includeVise);
  const includeDogHoles = Boolean(p.includeDogHoles);
  const units = p.units || 'in_frac';

  const L = lengthIn * IN;
  const D = depthIn * IN;
  const H = heightIn * IN;
  const loadN = loadLbf * LBF_TO_N;
  const rackN = rackingLbf * LBF_TO_N;

  const topTNom = PLY_T * 2;
  const topT = topTNom + 2 * GAP;
  const legH = H - topTNom;
  const fx = L * 0.5 - OVERHANG - LEG_W * 0.5;
  const fz = D * 0.5 - OVERHANG - LEG_W * 0.5;
  const frameW = 2 * fx + LEG_W;
  const frameD = 2 * fz + LEG_W;
  const limitDefl = (fx * 2) / 360;

  // ── 1. REAL 3D FEA FIRST (drives Auto 2x4 -> 2x6 apron sizing!) ──
  let use2x6 = apronStockReq === '2x6';
  let autoUpgraded2x6 = false;
  let { fea, jointRes } = solveBenchFea(FrameModel, {
    fx, fz, legH, apronH: use2x6 ? H_2X6 : H_2X4, legW: LEG_W, apronT: APRON_T, loadN, rackN, use2x6,
  });
  if (
    apronStockReq === 'auto'
    && (!fea.ok || (fea.summary?.maxDisp ?? 999) > limitDefl || (fea.summary?.minSafetyFactor ?? 0) < 2.0 || (jointRes.summary?.minJointSF ?? 0) < 1.5)
  ) {
    use2x6 = true;
    autoUpgraded2x6 = true;
    ({ fea, jointRes } = solveBenchFea(FrameModel, {
      fx, fz, legH, apronH: H_2X6, legW: LEG_W, apronT: APRON_T, loadN, rackN, use2x6: true,
    }));
  }
  const apronH = use2x6 ? H_2X6 : H_2X4;
  const apronSecLabel = use2x6 ? '2x6' : '2x4';
  const upperY = legH - apronH * 0.5;

  // ── 2. MATERIALS & ASSEMBLY ──
  const firLegMat = { color: [0.71, 0.51, 0.30], roughness: 0.75, metalness: 0.0, material: 'Douglas Fir 4×4' };
  const firApronMat = { color: [0.77, 0.58, 0.36], roughness: 0.72, metalness: 0.0, material: `Douglas Fir ${apronSecLabel}` };
  const birchMat = { color: [0.85, 0.74, 0.55], roughness: 0.58, metalness: 0.0, material: 'Baltic Birch Ply' };
  const birchSubMat = { color: [0.79, 0.67, 0.48], roughness: 0.62, metalness: 0.0, material: 'Baltic Birch Ply' };
  const mapleMat = { color: [0.82, 0.71, 0.54], roughness: 0.54, metalness: 0.0, material: 'Hard Maple' };
  const steelMat = { color: [0.72, 0.75, 0.79], roughness: 0.34, metalness: 0.88, material: 'Zinc-Plated Steel' };
  const viseIronMat = { color: [0.18, 0.30, 0.46], roughness: 0.48, metalness: 0.75, material: 'Cast Iron' };

  const asm = forge.assembly({ title: 'Heavy Workshop Workbench', domain: 'workshop_workbench' });
  const parts = [];
  const grainAxes = {};
  const addPart = (solid, grainAxis = 'x') => {
    asm.add(solid);
    parts.push(solid);
    grainAxes[solid.name] = grainAxis;
  };

  // ── 3. HALF-LAP NOTCHED 4×4 LEGS (A) ──
  const legSpecs = [
    ['LEG_FL', -fx, fz, false],
    ['LEG_FR', fx, fz, false],
    ['LEG_BL', -fx, -fz, true],
    ['LEG_BR', fx, -fz, true],
  ];
  for (const [name, x, z, isBack] of legSpecs) {
    addPart(buildNotchedLeg(CrossSection, legH, apronH, H_2X4, LEG_W, APRON_T, { name, ...firLegMat }, isBack).translate(x, 0, z), 'y');
  }

  // ── 4. UPPER LONG APRONS (B) & LOWER LONG STRETCHERS (D) ──
  const apronZOff = fz + LEG_W * 0.5 - APRON_T * 0.5;
  addPart(Solid.box(frameW, apronH, APRON_T, true, { name: 'APRON_UF', ...firApronMat }).translate(0, upperY, apronZOff), 'x');
  addPart(Solid.box(frameW, apronH, APRON_T, true, { name: 'APRON_UB', ...firApronMat }).translate(0, upperY, -apronZOff), 'x');
  addPart(Solid.box(frameW, H_2X4, APRON_T, true, { name: 'APRON_LF', ...firApronMat }).translate(0, SHELF_Y, apronZOff), 'x');
  addPart(Solid.box(frameW, H_2X4, APRON_T, true, { name: 'APRON_LB', ...firApronMat }).translate(0, SHELF_Y, -apronZOff), 'x');

  // ── 5. END STRETCHERS (C upper, E lower) ──
  const shortSpan = frameD - 2 * LEG_W - 2 * GAP;
  addPart(Solid.box(APRON_T, apronH, shortSpan, true, { name: 'STRETCH_UL', ...firApronMat }).translate(-fx, upperY, 0), 'z');
  addPart(Solid.box(APRON_T, apronH, shortSpan, true, { name: 'STRETCH_UR', ...firApronMat }).translate(fx, upperY, 0), 'z');
  addPart(Solid.box(APRON_T, H_2X4, shortSpan, true, { name: 'STRETCH_LL', ...firApronMat }).translate(-fx, SHELF_Y, 0), 'z');
  addPart(Solid.box(APRON_T, H_2X4, shortSpan, true, { name: 'STRETCH_LR', ...firApronMat }).translate(fx, SHELF_Y, 0), 'z');

  // ── 6. UPPER CROSS-BEARERS (F) ──
  const bearerLen = frameD - 2 * APRON_T - 2 * GAP;
  const bearerXs = lengthIn >= 72 ? [-fx * 0.44, 0, fx * 0.44] : [-fx * 0.34, fx * 0.34];
  const bearerNames = [];
  bearerXs.forEach((bx, idx) => {
    const name = `BEARER_${idx + 1}`;
    bearerNames.push(name);
    addPart(Solid.box(APRON_T, apronH, bearerLen, true, { name, ...firApronMat }).translate(bx, upperY, 0), 'z');
  });

  // ── 7. 16× VISIBLE 3/8" CARRIAGE BOLTS + WASHERS/NUTS (CB) ──
  const boltNames = [];
  let boltIdx = 1;
  const outerApronZ = fz + LEG_W * 0.5;
  const innerLegZ = fz - LEG_W * 0.5;
  const bands = [
    { y: upperY, off: apronH * 0.24 },
    { y: SHELF_Y, off: H_2X4 * 0.24 },
  ];
  for (const [, lx, , isBack] of legSpecs) {
    const sgn = isBack ? -1 : 1;
    for (const band of bands) {
      for (const dy of [-band.off, band.off]) {
        const bName = `BOLT_${boltIdx++}`;
        boltNames.push(bName);
        const head = Solid.cylinder(5.5, 10.5, 10.5, 16, true).rotateX(90)
          .translate(lx, band.y + dy, sgn * (outerApronZ + 3.1));
        const nut = Solid.cylinder(8.0, 9.2, 9.2, 6, true).rotateX(90)
          .translate(lx, band.y + dy, sgn * (innerLegZ - 4.35));
        addPart(Solid.merge([head, nut]).withMeta({ name: bName, ...steelMat, role: 'cots' }), 'none');
      }
    }
  }

  // ── 8. CORNER-NOTCHED BALTIC BIRCH LOWER SHELF (G) ──
  const shelfClear = (1 / 8) * IN;
  const shelfW = frameW - shelfClear;
  const shelfD = frameD - shelfClear;
  const notchS = LEG_W + shelfClear;
  const shelfCS = CrossSection.rect(shelfW, shelfD, true)
    .subtract(CrossSection.rect(notchS, notchS, true).translate(-fx, -fz))
    .subtract(CrossSection.rect(notchS, notchS, true).translate(fx, -fz))
    .subtract(CrossSection.rect(notchS, notchS, true).translate(-fx, fz))
    .subtract(CrossSection.rect(notchS, notchS, true).translate(fx, fz));
  const shelfBotY = SHELF_Y + H_2X4 * 0.5 + GAP;
  addPart(shelfCS.extrude(PLY_T).translate(0, shelfBotY, 0).withMeta({ name: 'SHELF_LOW', ...birchSubMat }), 'x');

  // ── 9. DOUBLE-LAMINATED BALTIC BIRCH BENCHTOP (H) + DOG HOLES ──
  const coreL = L - 2 * EDGE_T - 2 * GAP;
  const coreD = D - 2 * EDGE_T - 2 * GAP;
  const dogHoleXs = [];
  const dogZ = fz + LEG_W * 0.5 + 22.0; // Centered cleanly in front overhang (12.5mm clear of apron & edge band)
  if (includeDogHoles) {
    const maxDogX = coreL * 0.5 - 90;
    const countHalf = Math.floor(maxDogX / 152.4);
    for (let i = -countHalf; i <= countHalf; i++) {
      dogHoleXs.push(i * 152.4);
    }
  }
  let topCS = CrossSection.rect(coreL, coreD, true);
  for (const dx of dogHoleXs) {
    // 2D y = -world z
    topCS = topCS.subtract(CrossSection.circle(9.525, 20).translate(dx, -dogZ));
  }
  const topLowerY = legH + GAP;
  const topUpperY = topLowerY + PLY_T + GAP;
  addPart(topCS.extrude(PLY_T).translate(0, topLowerY, 0).withMeta({ name: 'TOP_LOWER', ...birchSubMat }), 'x');
  addPart(topCS.extrude(PLY_T).translate(0, topUpperY, 0).withMeta({ name: 'TOP_UPPER', ...birchMat }), 'x');

  // ── 10. HARDWOOD MAPLE EDGE-BANDING (IF, IE) ──
  const topTGeom = PLY_T * 2 + GAP;
  const edgeMidY = legH + GAP + topTGeom * 0.5;
  addPart(Solid.box(L, topTGeom, EDGE_T, true, { name: 'EDGE_F', ...mapleMat }).translate(0, edgeMidY, D * 0.5 - EDGE_T * 0.5), 'x');
  addPart(Solid.box(L, topTGeom, EDGE_T, true, { name: 'EDGE_B', ...mapleMat }).translate(0, edgeMidY, -D * 0.5 + EDGE_T * 0.5), 'x');
  const sideEdgeLen = D - 2 * EDGE_T - 2 * GAP;
  addPart(Solid.box(EDGE_T, topTGeom, sideEdgeLen, true, { name: 'EDGE_L', ...mapleMat }).translate(-L * 0.5 + EDGE_T * 0.5, edgeMidY, 0), 'z');
  addPart(Solid.box(EDGE_T, topTGeom, sideEdgeLen, true, { name: 'EDGE_R', ...mapleMat }).translate(L * 0.5 - EDGE_T * 0.5, edgeMidY, 0), 'z');

  // ── 11. OPTIONAL SLIDING FRONT WOODWORKING VISE (VS) ──
  const viseSolids = [];
  const viseX = -fx * 0.42;
  const viseW = Math.min(200, Math.max(150, frameW * 0.16));
  const viseH = Math.min(82, apronH - 8);
  const viseY = upperY;
  const viseBaseZ = outerApronZ + 0.6;
  const rodSpan = viseW * 0.34;
  if (hasVise) {
    // Fixed cast-iron mount plate flush against front apron (+Z), clear of overhang above
    addPart(Solid.box(viseW, viseH, 12, true, { name: 'VISE_MOUNT', ...viseIronMat, role: 'cots' }).translate(viseX, viseY, viseBaseZ + 6), 'none');
    // Sliding rods + central acme screw spanning cleanly between mount plate and maple jaw cheek (0.25 mm clearance)
    const jawZ = viseBaseZ + 12 + 34; // 34 mm closed throat gap
    const rodLen = 33.5;
    const rodCenterZ = viseBaseZ + 12 + 0.25 + rodLen * 0.5;
    addPart(Solid.cylinder(rodLen, 7.5, 7.5, 16, true).rotateX(90).translate(viseX - rodSpan, viseY, rodCenterZ).withMeta({ name: 'VISE_ROD_L', ...steelMat, role: 'cots' }), 'none');
    addPart(Solid.cylinder(rodLen, 7.5, 7.5, 16, true).rotateX(90).translate(viseX + rodSpan, viseY, rodCenterZ).withMeta({ name: 'VISE_ROD_R', ...steelMat, role: 'cots' }), 'none');
    addPart(Solid.cylinder(rodLen, 10.5, 10.5, 16, true).rotateX(90).translate(viseX, viseY, rodCenterZ).withMeta({ name: 'VISE_SCREW', ...steelMat, role: 'cots' }), 'none');
    // Maple wood liner cheek on inner side of moving jaw
    addPart(Solid.box(viseW + 24, viseH + 6, 18, true, { name: 'VISE_CHEEK', ...mapleMat, role: 'cots' }).translate(viseX, viseY, jawZ + 9), 'x');
    // Moving cast-iron jaw
    const jawFrontZ = jawZ + 18 + 16.5;
    addPart(Solid.box(viseW, viseH, 16, true, { name: 'VISE_JAW', ...viseIronMat, role: 'cots' }).translate(viseX, viseY, jawZ + 18 + 8.5), 'none');
    // Sliding T-handle bar + collar hub seated 0.25 mm proud of jaw face
    const hub = Solid.cylinder(15, 14, 14, 16, true).rotateX(90).translate(viseX, viseY, jawFrontZ + 0.25 + 7.5);
    const bar = Solid.cylinder(150, 6.2, 6.2, 16, true).rotateZ(90).translate(viseX, viseY, jawFrontZ + 0.25 + 15);
    addPart(Solid.merge([hub, bar]).withMeta({ name: 'VISE_HANDLE', ...steelMat, role: 'cots' }), 'none');
    viseSolids.push('VISE_MOUNT', 'VISE_ROD_L', 'VISE_ROD_R', 'VISE_SCREW', 'VISE_CHEEK', 'VISE_JAW', 'VISE_HANDLE');
  }

  // ── 12. EXACT NOMINAL SHOP CUT LENGTHS & MASTER PART DIRECTORY ──
  // 3D solids use GAP=0.25mm for zero-touch BVH checks; cut lists use exact shop dimensions with zero rounding.
  const legHCut = legH;
  const frameWCut = frameW;
  const shortSpanCut = frameD - 2 * LEG_W;
  const bearerLenCut = frameD - 2 * APRON_T;
  const coreLCut = L - 2 * EDGE_T;
  const coreDCut = D - 2 * EDGE_T;
  const sideEdgeCutLen = D - 2 * EDGE_T;
  const legWDisp = fmtMm(LEG_W, units);
  const apronTDisp = fmtMm(APRON_T, units);
  const plyTDisp = fmtMm(PLY_T, units);
  const topTDisp = fmtMm(topTNom, units);
  const apronHDisp = fmtMm(apronH, units);

  const partDirectory = {
    A: {
      key: 'A', name: 'Half-Lap Notched Legs', group: 'Base Frame', qty: 4,
      dimsMm: { t: LEG_W, w: LEG_W, l: legHCut }, dimsLabel: fmtDims3(LEG_W, LEG_W, legHCut, units),
      material: 'Douglas Fir 4×4', grainAxis: 'y', jointFixity: 'bolted',
      solidNames: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR'], stockSourceId: 'stk_4x4', cutLabels: ['[A] 4×4 Notched Legs'],
      physicalSpec: {
        apronT: Math.round(APRON_T * 100),
        upperNotchH: Math.round(apronH * 100),
        lowerNotchH: Math.round(H_2X4 * 100),
      },
      notes: `Cut two ${apronTDisp} deep half-lap notches on the outer face: ${apronHDisp} upper + 3-1/2" lower.`,
    },
    B: {
      key: 'B', name: `Upper Long Aprons (${apronSecLabel})`, group: 'Base Frame', qty: 2,
      dimsMm: { t: APRON_T, w: apronH, l: frameWCut }, dimsLabel: fmtDims3(APRON_T, apronH, frameWCut, units),
      material: `Douglas Fir ${apronSecLabel}`, grainAxis: 'x', jointFixity: 'bolted',
      solidNames: ['APRON_UF', 'APRON_UB'], stockSourceId: use2x6 ? 'stk_2x6' : 'stk_2x4', cutLabels: ['[B] Upper Long Aprons'],
      notes: autoUpgraded2x6 ? 'Auto-upgraded to 2×6 to satisfy L/360 stiffness target!' : 'Rests directly on lower shelf of upper half-lap notch.',
    },
    C: {
      key: 'C', name: `Upper End Stretchers (${apronSecLabel})`, group: 'Base Frame', qty: 2,
      dimsMm: { t: APRON_T, w: apronH, l: shortSpanCut }, dimsLabel: fmtDims3(APRON_T, apronH, shortSpanCut, units),
      material: `Douglas Fir ${apronSecLabel}`, grainAxis: 'z', jointFixity: 'glued',
      solidNames: ['STRETCH_UL', 'STRETCH_UR'], stockSourceId: use2x6 ? 'stk_2x6' : 'stk_2x4', cutLabels: ['[C] Upper End Stretchers'],
      notes: 'Flush inside end legs; pocket-screwed or lag-bolted into 4×4 leg faces.',
    },
    D: {
      key: 'D', name: 'Lower Long Stretchers (2×4)', group: 'Base Frame', qty: 2,
      dimsMm: { t: APRON_T, w: H_2X4, l: frameWCut }, dimsLabel: fmtDims3(APRON_T, H_2X4, frameWCut, units),
      material: 'Douglas Fir 2×4', grainAxis: 'x', jointFixity: 'bolted',
      solidNames: ['APRON_LF', 'APRON_LB'], stockSourceId: 'stk_2x4', cutLabels: ['[D] Lower Long Stretchers'],
      notes: 'Locks bottom frame against racking & carries lower birch shelf [G].',
    },
    E: {
      key: 'E', name: 'Lower End Stretchers (2×4)', group: 'Base Frame', qty: 2,
      dimsMm: { t: APRON_T, w: H_2X4, l: shortSpanCut }, dimsLabel: fmtDims3(APRON_T, H_2X4, shortSpanCut, units),
      material: 'Douglas Fir 2×4', grainAxis: 'z', jointFixity: 'glued',
      solidNames: ['STRETCH_LL', 'STRETCH_LR'], stockSourceId: 'stk_2x4', cutLabels: ['[E] Lower End Stretchers'],
      notes: 'Supports edges of lower Baltic Birch shelf [G].',
    },
    F: {
      key: 'F', name: `Upper Cross-Bearers (${apronSecLabel})`, group: 'Base Frame', qty: bearerXs.length,
      dimsMm: { t: APRON_T, w: apronH, l: bearerLenCut }, dimsLabel: fmtDims3(APRON_T, apronH, bearerLenCut, units),
      material: `Douglas Fir ${apronSecLabel}`, grainAxis: 'z', jointFixity: 'fastened',
      solidNames: bearerNames, stockSourceId: use2x6 ? 'stk_2x6' : 'stk_2x4', cutLabels: ['[F] Upper Cross-Bearers'],
      notes: 'Eliminates hammering bounce under center of laminated benchtop.',
    },
    G: {
      key: 'G', name: 'Corner-Notched Lower Shelf', group: 'Top & Shelf', qty: 1,
      dimsMm: { t: PLY_T, w: shelfD, l: shelfW }, dimsLabel: fmtDims3(PLY_T, shelfD, shelfW, units),
      material: `${plyTDisp} Baltic Birch`, materialSpec: 'baltic_birch_ply', grainAxis: 'x', jointFixity: 'fastened',
      solidNames: ['SHELF_LOW'], stockSourceId: 'stk_ply', cutLabels: ['[G] Lower Shelf (notched)'],
      notes: `Notch all 4 corners ${fmtMm(notchS, units)} × ${fmtMm(notchS, units)} to wrap cleanly around legs [A].`,
    },
    H: {
      key: 'H', name: 'Laminated Benchtop Core (×2)', group: 'Top & Shelf', qty: 2,
      dimsMm: { t: PLY_T, w: coreDCut, l: coreLCut }, dimsLabel: fmtDims3(PLY_T, coreDCut, coreLCut, units),
      material: `${plyTDisp} Baltic Birch (×2)`, materialSpec: 'baltic_birch_ply_x2', grainAxis: 'x', jointFixity: 'glued',
      solidNames: ['TOP_LOWER', 'TOP_UPPER'], stockSourceId: 'stk_ply', cutLabels: ['[H] Benchtop Core Ply (×2)'],
      physicalSpec: { dogHoleCount: dogHoleXs.length, includeDogHoles },
      notes: `2× ${plyTDisp} laminated = ${topTDisp} total slab${includeDogHoles ? ` · ${dogHoleXs.length}× Ø 3/4" bench dog holes at 6" o.c.` : ''}.`,
    },
    IF: {
      key: 'IF', name: 'Maple Edge-Banding — Front & Back (1×2)', group: 'Top & Shelf', qty: 2,
      dimsMm: { t: EDGE_T, w: topTNom, l: L }, dimsLabel: fmtDims3(EDGE_T, topTNom, L, units),
      material: 'Hard Maple', grainAxis: 'x', jointFixity: 'glued',
      solidNames: ['EDGE_F', 'EDGE_B'], stockSourceId: 'stk_maple', cutLabels: ['[IF] Front/Back Maple Band'],
      notes: `Covers full ${fmtMm(L, units)} front & back plywood edges (${topTDisp} tall) for flush clamping.`,
    },
    IE: {
      key: 'IE', name: 'Maple Edge-Banding — Left & Right Ends (1×2)', group: 'Top & Shelf', qty: 2,
      dimsMm: { t: EDGE_T, w: topTNom, l: sideEdgeCutLen }, dimsLabel: fmtDims3(EDGE_T, topTNom, sideEdgeCutLen, units),
      material: 'Hard Maple', grainAxis: 'z', jointFixity: 'glued',
      solidNames: ['EDGE_L', 'EDGE_R'], stockSourceId: 'stk_maple', cutLabels: ['[IE] End Maple Band'],
      notes: 'Fits snugly between front & back maple bands [IF] to seal end grain.',
    },
    CB: {
      key: 'CB', name: '3/8" × 5" Carriage Bolts & Nuts', group: 'Hardware', qty: 16,
      dimsMm: { t: 9.5, w: 20, l: 127 }, dimsLabel: '16× 3/8"-16 UNC',
      material: 'Zinc-Plated Steel', grainAxis: 'none', jointFixity: 'bolted',
      solidNames: boltNames, stockSourceId: 'cots_hw', cutLabels: [],
      notes: '2 bolts per half-lap joint. Use 1:1 printable template for exact spacing.',
    },
  };
  if (hasVise) {
    partDirectory.VS = {
      key: 'VS', name: 'Front Woodworking Vise', group: 'Hardware', qty: 1,
      dimsMm: { t: 110, w: viseH, l: viseW }, dimsLabel: `${fmtMm(viseW, units)} jaw · 5" travel`,
      material: 'Cast Iron + Maple', grainAxis: 'none', jointFixity: 'bolted',
      solidNames: viseSolids, stockSourceId: 'cots_vise', cutLabels: [],
      notes: 'Mounted flush on front apron [B] with replaceable maple jaw cheek.',
    };
  }

  // ── 13. 1D LUMBER CUT-LIST & 2D 4'×8' BALTIC BIRCH SHEET NEST (derived 1:1 from partDirectory!) ──
  const lumberItems = [
    { label: '[A] 4×4 Notched Legs', length: partDirectory.A.dimsMm.l, section: '4x4', qty: partDirectory.A.qty },
    { label: '[B] Upper Long Aprons', length: partDirectory.B.dimsMm.l, section: apronSecLabel, qty: partDirectory.B.qty },
    { label: '[C] Upper End Stretchers', length: partDirectory.C.dimsMm.l, section: apronSecLabel, qty: partDirectory.C.qty },
    { label: '[F] Upper Cross-Bearers', length: partDirectory.F.dimsMm.l, section: apronSecLabel, qty: partDirectory.F.qty },
    { label: '[D] Lower Long Stretchers', length: partDirectory.D.dimsMm.l, section: '2x4', qty: partDirectory.D.qty },
    { label: '[E] Lower End Stretchers', length: partDirectory.E.dimsMm.l, section: '2x4', qty: partDirectory.E.qty },
    { label: '[IF] Front/Back Maple Band', length: partDirectory.IF.dimsMm.l, section: '1x2', qty: partDirectory.IF.qty },
    { label: '[IE] End Maple Band', length: partDirectory.IE.dimsMm.l, section: '1x2', qty: partDirectory.IE.qty },
  ];
  const cutsBySecRaw = {};
  const expandedCuts = [];
  for (const c of lumberItems) {
    if (!cutsBySecRaw[c.section]) cutsBySecRaw[c.section] = [];
    for (let i = 0; i < c.qty; i++) {
      const item = { label: c.label, length: c.length, section: c.section, miterStart: 0, miterEnd: 0 };
      cutsBySecRaw[c.section].push(item);
      expandedCuts.push(item);
    }
  }
  const stockLenForSec = (items) => {
    const maxLen = Math.max(...items.map((x) => x.length));
    return maxLen > 2400 ? 3048 : 2438.4; // Auto 10 ft stock when cut + 1" trim exceeds 8 ft
  };
  const cutListsBySection = {};
  for (const [sec, items] of Object.entries(cutsBySecRaw)) {
    cutListsBySection[sec] = optimizeCutList(items, stockLenForSec(items), 3.175, { endTrim: 25.4 });
  }
  const has10ftStock = expandedCuts.some((x) => x.length > 2400);
  const cutList = optimizeCutList(expandedCuts, has10ftStock ? 3048 : 2438.4, 3.175, { endTrim: 25.4 });
  const cutListSvg = renderCutListSVG({ cutListsBySection }, {
    title: `Heavy Workshop Workbench — ${has10ftStock ? '8–10 ft' : '8 ft'} Lumber Cut-List (1" end trim)`,
    units,
    fractionDenom: 32,
    theme: 'dark',
  });

  const sheetParts = [
    { name: '[H] Benchtop Core Ply (×2)', width: partDirectory.H.dimsMm.l, height: partDirectory.H.dimsMm.w, qty: partDirectory.H.qty },
    { name: '[G] Lower Shelf (notched)', width: partDirectory.G.dimsMm.l, height: partDirectory.G.dimsMm.w, qty: partDirectory.G.qty },
  ];
  const sheetNest = nestSheets(sheetParts, 2438.4, 1219.2, { kerf: 3.175 });
  const sheetNestSvg = renderSheetNestSVG(sheetNest, {
    title: `${plyTDisp} Baltic Birch Full-Sheet Nest (4' × 8')`,
    units,
    fractionDenom: 32,
    theme: 'dark',
  });

  const templateSvg = buildDrillTemplateSvg({ legW: LEG_W, apronH, is2x6: use2x6, includeDogHoles, units });

  // ── 14. DYNAMIC TRAJECTORIES & BUILD PLAN (13 / 12 steps) ──
  const boltTraj = [
    { from: [-fx, upperY + apronH * 0.24, outerApronZ + 70], to: [-fx, upperY + apronH * 0.24, outerApronZ + 2], color: '#38bdf8', label: '3/8" bolt' },
    { from: [-fx, upperY - apronH * 0.24, outerApronZ + 70], to: [-fx, upperY - apronH * 0.24, outerApronZ + 2], color: '#38bdf8' },
    { from: [fx, upperY + apronH * 0.24, outerApronZ + 70], to: [fx, upperY + apronH * 0.24, outerApronZ + 2], color: '#38bdf8' },
    { from: [fx, upperY - apronH * 0.24, outerApronZ + 70], to: [fx, upperY - apronH * 0.24, outerApronZ + 2], color: '#38bdf8' },
  ];
  const lowerBoltTraj = [
    { from: [-fx, SHELF_Y + H_2X4 * 0.24, outerApronZ + 70], to: [-fx, SHELF_Y + H_2X4 * 0.24, outerApronZ + 2], color: '#38bdf8' },
    { from: [fx, SHELF_Y - H_2X4 * 0.24, outerApronZ + 70], to: [fx, SHELF_Y - H_2X4 * 0.24, outerApronZ + 2], color: '#38bdf8' },
  ];
  const bearerTraj = bearerXs.map((bx) => ({
    from: [bx, upperY + 95, 0], to: [bx, upperY + apronH * 0.5, 0], color: '#f59e0b',
  }));

  const steps = [
    {
      id: 'mill_cut_legs',
      phase: 'mill_cut',
      title: 'Select Straight 4×4 Stock & Cut Legs [A]',
      summary: `Crosscut 4 straight, dry 4×4 Douglas Fir legs (${legWDisp} sq) to exactly ${fmtMm(legHCut, units)} so all feet sit dead flat.`,
      instructions: [
        'Pick clear, kiln-dried 4×4 timbers with minimal twist or checks; joint/plane flat if warped.',
        `Gang-cut all 4 legs [A] to ${fmtMm(legHCut, units)} with a stop block so they match to 1/32".`,
        'Label front-left (FL), front-right (FR), back-left (BL), and back-right (BR) faces clearly.',
      ],
      activePartKeys: ['A'],
      activeSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR'],
      approachVectors: { LEG_FL: [-60, 120, 60], LEG_FR: [60, 120, 60], LEG_BL: [-60, 120, -60], LEG_BR: [60, 120, -60] },
      toolsUsed: ['Miter saw', 'Stop block', 'Carpenter pencil'],
      fastenersUsed: [],
      tip: 'Cut 1/2" off each factory end first — hardware-store ends are rarely square.',
      videoDurationSec: 2.6,
      camera: { yawDeg: 38, pitchDeg: 22, distScale: 1.05, focus: [0, legH * 0.45, 0] },
    },
    {
      id: 'cut_half_lap_notches',
      phase: 'machine_joinery',
      title: 'Cut Half-Lap Notches in All 4 Legs [A]',
      summary: `Dado ${apronTDisp} deep half-lap pockets at top (${apronHDisp}) and lower stretcher (3-1/2") so aprons bear on solid wood.`,
      instructions: [
        `Set table saw dado stack (or circular saw kerfs + chisel) to ${apronTDisp} depth — test fit an apron offcut first!`,
        `Cut the upper half-lap notch ${apronHDisp} tall at the top outer face of each leg.`,
        `Cut the lower notch 3-1/2" tall centered at ${fmtMm(SHELF_Y, units)} from the floor.`,
      ],
      activePartKeys: ['A'],
      activeSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR'],
      physicalSpec: { apronT: Math.round(APRON_T * 100), upperNotchH: Math.round(apronH * 100) },
      spacerGuides: [
        { pos: [-fx, upperY, fz + LEG_W * 0.5 - APRON_T * 0.5], size: [LEG_W + 4, apronH, APRON_T], label: 'Upper notch' },
        { pos: [fx, SHELF_Y, fz + LEG_W * 0.5 - APRON_T * 0.5], size: [LEG_W + 4, H_2X4, APRON_T], label: 'Lower notch' },
      ],
      toolsUsed: ['Table saw w/ dado stack', 'OR Circular saw + sharp chisel', 'Block plane'],
      fastenersUsed: [],
      tip: 'A snug half-lap transfers vertical hammering loads directly into wood-on-wood shoulders instead of bolt shear.',
      videoDurationSec: 3.0,
      camera: { yawDeg: 28, pitchDeg: 20, distScale: 0.96, focus: [-fx * 0.5, legH * 0.62, fz * 0.6] },
    },
    {
      id: 'assemble_end_frames',
      phase: 'subassembly',
      title: 'Build Left & Right End Frames [C, E]',
      summary: `Join front and back legs with upper [C] (${apronSecLabel}) and lower [E] (2×4) end stretchers.`,
      instructions: [
        `Cut upper end stretchers [C] and lower end stretchers [E] to ${fmtMm(shortSpanCut, units)}.`,
        'Glue and clamp squarely between paired FL/BL and FR/BR legs; reinforce from inside with 2-1/2" structural screws.',
        'Check both end frames stand dead plumb on a flat floor before adding long aprons.',
      ],
      activePartKeys: ['C', 'E'],
      activeSolids: ['STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR'],
      approachVectors: { STRETCH_UL: [-120, 0, 0], STRETCH_LL: [-120, 0, 0], STRETCH_UR: [120, 0, 0], STRETCH_LR: [120, 0, 0] },
      toolsUsed: ['Parallel clamps', 'Framing square', 'Driver w/ T25 bit'],
      fastenersUsed: [{ qty: 16, spec: '2-1/2" structural screws (hidden inside)', joint: '[C, E] → [A]' }],
      videoDurationSec: 2.8,
      camera: { yawDeg: 58, pitchDeg: 20, distScale: 1.02, focus: [0, legH * 0.45, 0] },
    },
    {
      id: 'bolt_upper_aprons',
      phase: 'carcase',
      title: `Bolt Upper Long Aprons [B] (${apronSecLabel})`,
      summary: 'Seat upper long aprons into top half-lap notches and clamp rigid with 3/8" × 5" carriage bolts.',
      instructions: [
        `Crosscut both upper aprons [B] to full frame width ${fmtMm(frameWCut, units)}.`,
        'Use the 1:1 Drill Template under Cuts & Templates to drill two 3/8" through-holes per corner joint.',
        'Seat carriage bolt heads flush outside, snug washers + nuts inside (re-tighten after 1 week of shop acclimation).',
      ],
      activePartKeys: ['B', 'CB'],
      activeSolids: ['APRON_UF', 'APRON_UB', ...boltNames],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', ...boltNames],
      physicalSpec: { apronSecLabel, apronH: Math.round(apronH * 100), legW: Math.round(LEG_W * 100) },
      approachVectors: { APRON_UF: [0, 80, 140], APRON_UB: [0, 80, -140] },
      trajectories: boltTraj,
      fastenerLine: '8× upper 3/8" × 5" carriage bolts · Double-shear racking joint',
      toolsUsed: ['Drill w/ 3/8" auger bit', '9/16" socket / wrench', 'Mallet'],
      fastenersUsed: [{ qty: 8, spec: '3/8" × 5" carriage bolts + washers/nuts', joint: '[B] → [A] (upper)' }],
      tip: autoUpgraded2x6
        ? 'FEA auto-upgraded your upper aprons from 2×4 to 2×6 to keep deflection below L/360 and bolt SF healthy!'
        : 'Stagger bolt height cleanly inside the half-lap so horizontal shear resists racking like a truss.',
      videoDurationSec: 3.4,
      camera: { yawDeg: 24, pitchDeg: 20, distScale: 0.98, focus: [0, upperY, fz * 0.4] },
    },
    {
      id: 'bolt_lower_stretchers',
      phase: 'carcase',
      title: 'Bolt Lower Stretchers [D] & Square Frame',
      summary: 'Lock base geometry with 2×4 lower stretchers and verify matching diagonals before tightening bolts.',
      instructions: [
        `Seat lower stretchers [D] (${fmtMm(frameWCut, units)}) into the lower half-lap notches.`,
        'Drive remaining 8 carriage bolts snug, measure corner-to-corner diagonals, and adjust until equal within 1/16".',
      ],
      activePartKeys: ['D'],
      activeSolids: ['APRON_LF', 'APRON_LB'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', 'APRON_LF', 'APRON_LB', ...boltNames],
      approachVectors: { APRON_LF: [0, -50, 140], APRON_LB: [0, -50, -140] },
      trajectories: lowerBoltTraj,
      spacerGuides: [
        { pos: [0, SHELF_Y, 0], size: [frameW - LEG_W * 2 - 40, 20, 20], label: 'Check square diagonals' },
      ],
      fastenerLine: '8× lower 3/8" × 5" carriage bolts · Full 16-bolt base locked',
      toolsUsed: ['Tape measure (diagonal check)', '9/16" socket wrench'],
      fastenersUsed: [{ qty: 8, spec: '3/8" × 5" carriage bolts + washers/nuts', joint: '[D] → [A] (lower)' }],
      videoDurationSec: 2.8,
      camera: { yawDeg: 34, pitchDeg: 18, distScale: 1.04, focus: [0, SHELF_Y + 80, 0] },
    },
    {
      id: 'fit_cross_bearers',
      phase: 'carcase',
      title: `Install ${bearerXs.length} Upper Cross-Bearers [F]`,
      summary: `Add ${bearerXs.length} ${apronSecLabel} internal ribs flush with the top edge to kill hammering bounce.`,
      instructions: [
        `Crosscut ${bearerXs.length} cross-bearers [F] to ${fmtMm(bearerLenCut, units)}.`,
        'Space evenly between front & back upper aprons, keep dead flush with top of legs, and drive two 3" screws through aprons at each end.',
      ],
      activePartKeys: ['F'],
      activeSolids: bearerNames,
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', 'APRON_LF', 'APRON_LB', ...boltNames, ...bearerNames],
      approachVectors: Object.fromEntries(bearerNames.map((n) => [n, [0, 130, 0]])),
      trajectories: bearerTraj,
      toolsUsed: ['Miter saw', 'Bar clamps', 'Driver w/ 3" screws'],
      fastenersUsed: [{ qty: bearerXs.length * 4, spec: '#10 × 3" structural screws', joint: '[B] → [F]' }],
      tip: 'Bearers must NOT sit proud of the aprons — check with a straightedge before setting the birch top.',
      videoDurationSec: 2.8,
      camera: { yawDeg: 38, pitchDeg: 34, distScale: 1.0, focus: [0, upperY, 0] },
    },
    {
      id: 'notch_lower_shelf',
      phase: 'subassembly',
      title: `Notch & Drop ${plyTDisp} Birch Lower Shelf [G]`,
      summary: `Cut four ${fmtMm(notchS, units)} corner notches in the plywood shelf so it drops flush around all four legs.`,
      instructions: [
        `Cut lower shelf [G] to ${fmtMm(shelfW, units)} × ${fmtMm(shelfD, units)} from your 4'×8' Baltic Birch sheet nest.`,
        `Mark and cut ${fmtMm(notchS, units)} × ${fmtMm(notchS, units)} corner notches with a jigsaw, test-drop onto lower stretchers [D, E], and tack with 1-1/2" screws.`,
      ],
      activePartKeys: ['G'],
      activeSolids: ['SHELF_LOW'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', 'APRON_LF', 'APRON_LB', ...boltNames, ...bearerNames, 'SHELF_LOW'],
      approachVectors: { SHELF_LOW: [0, 150, 0] },
      toolsUsed: ['Track / circular saw', 'Jigsaw', 'Driver'],
      fastenersUsed: [{ qty: 12, spec: '#8 × 1-1/2" pan screws', joint: '[G] → [D, E]' }],
      videoDurationSec: 2.8,
      camera: { yawDeg: 32, pitchDeg: 28, distScale: 1.02, focus: [0, SHELF_Y + 60, 0] },
    },
    {
      id: 'laminate_benchtop',
      phase: 'subassembly',
      title: `Laminate Double ${topTDisp} Birch Benchtop [H]`,
      summary: `Face-glue two ${fmtMm(coreLCut, units)} × ${fmtMm(coreDCut, units)} ${plyTDisp} Baltic Birch sheets into a dead-flat mass slab.`,
      instructions: [
        'Roll an even film of Titebond III across the bottom sheet using a short-nap roller.',
        'Lower the second sheet aligned flush; weigh down evenly across the center with tool boxes/sandbags and clamp edges overnight.',
      ],
      activePartKeys: ['H'],
      activeSolids: ['TOP_LOWER', 'TOP_UPPER'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', 'APRON_LF', 'APRON_LB', ...boltNames, ...bearerNames, 'SHELF_LOW', 'TOP_LOWER', 'TOP_UPPER'],
      approachVectors: { TOP_LOWER: [0, 120, 0], TOP_UPPER: [0, 210, 0] },
      toolsUsed: ['Paint roller (glue)', 'Heavy ballast / clamps', 'Track saw (trim)'],
      fastenersUsed: [],
      tip: 'Use a couple of 1-1/4" temporary drywall screws from the UNDERSIDE near edges to stop sheets skating under clamp pressure.',
      videoDurationSec: 3.0,
      camera: { yawDeg: 34, pitchDeg: 32, distScale: 1.05, focus: [0, legH, 0] },
    },
    {
      id: 'maple_edge_banding',
      phase: 'subassembly',
      title: 'Glue & Flush-Trim Maple Edge-Banding [IF, IE]',
      summary: `Wrap all 4 raw plywood edges in solid 3/4" Hard Maple (${topTDisp} tall) for dent resistance and a crisp clamping lip.`,
      instructions: [
        `Glue and clamp end maple bands [IE] (${fmtMm(sideEdgeCutLen, units)}), then front/back bands [IF] (${fmtMm(L, units)}).`,
        'Flush-trim top/bottom edges with a router flush-trim bit and ease top corners lightly with a 1/8" chamfer.',
      ],
      activePartKeys: ['IF', 'IE'],
      activeSolids: ['EDGE_F', 'EDGE_B', 'EDGE_L', 'EDGE_R'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', 'APRON_LF', 'APRON_LB', ...boltNames, ...bearerNames, 'SHELF_LOW', 'TOP_LOWER', 'TOP_UPPER', 'EDGE_F', 'EDGE_B', 'EDGE_L', 'EDGE_R'],
      approachVectors: { EDGE_F: [0, 0, 120], EDGE_B: [0, 0, -120], EDGE_L: [-120, 0, 0], EDGE_R: [120, 0, 0] },
      toolsUsed: ['Bar clamps (6+)', 'Flush-trim router bit', 'Sandpaper'],
      fastenersUsed: [],
      videoDurationSec: 2.8,
      camera: { yawDeg: 28, pitchDeg: 28, distScale: 1.04, focus: [0, legH, 0] },
    },
    {
      id: 'bore_dog_holes',
      phase: 'machine_joinery',
      title: includeDogHoles ? `Bore ${dogHoleXs.length}× Ø 3/4" Bench Dog Holes` : 'Flatten & Check Benchtop Overhang',
      summary: includeDogHoles
        ? `Drill straight 3/4" dog holes 6" o.c. in the front overhang clear of apron [B] & vise.`
        : 'Optional dog holes disabled — double-check flatness across your 2-1/2" clamping overhang.',
      instructions: includeDogHoles
        ? [
          'Use the 1:1 Drill Template under Cuts & Templates and mark hole centers every 6" along the front overhang.',
          'Put scrap plywood under the exit side and drill dead plumb with a 3/4" Forstner bit (drill guide recommended!).',
          'Lightly chamfer each hole rim so bench dogs slide cleanly without splintering top veneer.',
        ]
        : [
          'Check benchtop diagonal flatness with winding sticks or a 4 ft straightedge.',
          'Lightly break sharp bottom corners along the 2-1/2" overhang for comfortable clamping.',
        ],
      activePartKeys: ['H'],
      activeSolids: ['TOP_UPPER'],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', 'APRON_LF', 'APRON_LB', ...boltNames, ...bearerNames, 'SHELF_LOW', 'TOP_LOWER', 'TOP_UPPER', 'EDGE_F', 'EDGE_B', 'EDGE_L', 'EDGE_R'],
      physicalSpec: { includeDogHoles, dogHoleCount: dogHoleXs.length },
      toolsUsed: includeDogHoles ? ['3/4" Forstner bit', 'Plumb drill guide', 'Chamfer bit'] : ['4 ft straightedge', 'Sanding block'],
      fastenersUsed: [],
      tip: includeDogHoles ? 'Never push hard through the exit ply — pause 1/8" early or back tightly with scrap.' : 'Toggle 3/4" Bench Dog Holes in Customize anytime.',
      videoDurationSec: 2.8,
      camera: { yawDeg: 22, pitchDeg: 46, distScale: 0.96, focus: [0, legH + topT, dogZ] },
    },
    {
      id: 'secure_benchtop',
      phase: 'final_assembly',
      title: 'Fasten Benchtop From Underneath',
      summary: 'Drive heavy washer-head screws upward through cross-bearers [F] with slotted holes for wood movement.',
      instructions: [
        'Center the laminated top cleanly (equal 2-1/2" clamping overhang on all 4 sides).',
        'Pre-drill oversized slots up through cross-bearers [F] and drive 1/4" × 2-1/2" lag screws with flat washers — snug, never over-torqued.',
      ],
      activePartKeys: ['H', 'F'],
      activeSolids: ['TOP_LOWER', ...bearerNames],
      builtSolids: ['LEG_FL', 'LEG_FR', 'LEG_BL', 'LEG_BR', 'STRETCH_UL', 'STRETCH_UR', 'STRETCH_LL', 'STRETCH_LR', 'APRON_UF', 'APRON_UB', 'APRON_LF', 'APRON_LB', ...boltNames, ...bearerNames, 'SHELF_LOW', 'TOP_LOWER', 'TOP_UPPER', 'EDGE_F', 'EDGE_B', 'EDGE_L', 'EDGE_R'],
      toolsUsed: ['Drill / driver', 'Flat washers', 'Square'],
      fastenersUsed: [{ qty: bearerXs.length * 2, spec: '1/4" × 2-1/2" washer-head lag screws', joint: '[F] → [H] (underside)' }],
      videoDurationSec: 2.6,
      camera: { yawDeg: 146, pitchDeg: 16, distScale: 1.0, focus: [0, upperY, 0] },
    },
  ];

  if (hasVise) {
    steps.push({
      id: 'mount_front_vise',
      phase: 'hardware',
      title: 'Mount & Test Front Woodworking Vise [VS]',
      summary: 'Bolt the cast-iron front vise flush against apron [B] and attach a replaceable maple jaw cheek.',
      instructions: [
        'Shim vise baseplate flush to the front upper apron with mounting bolts (clear of the left 4×4 leg).',
        'Attach the solid maple jaw cheek flush to the top edge of the benchtop so boards register squarely.',
        'Lubricate acme screw lightly with paste wax and cycle full 5" opening travel to confirm zero binding.',
      ],
      activePartKeys: ['VS'],
      activeSolids: viseSolids,
      builtSolids: [...parts.map((s) => s.name)],
      approachVectors: Object.fromEntries(viseSolids.map((n) => [n, [0, 0, 120]])),
      testActionId: 'vise',
      toolsUsed: ['Drill w/ 5/16" bit', 'Socket wrench', 'Paste wax'],
      fastenersUsed: [{ qty: 4, spec: '5/16" × 2-1/2" lag bolts', joint: '[VS] → [B]' }],
      tip: 'Line the inner maple cheek with cork or suede leather for rock-solid grip without denting softwood.',
      videoDurationSec: 3.4,
      camera: { yawDeg: 18, pitchDeg: 20, distScale: 0.94, focus: [viseX, viseY + 40, viseBaseZ + 60] },
    });
  }

  steps.push({
    id: 'finish_oil_poly',
    phase: 'finish',
    title: 'Sand & Seal (Danish Oil + Wipe-On Poly)',
    summary: 'Apply a hard-wearing, non-slippery shop finish that sheds glue drips and oil stains.',
    instructions: [
      'Sand top and maple edges 120 → 180 grit; vacuum dust completely.',
      'Wipe 1 coat Danish oil into top and frame (keeps wood warm and repairable; let cure 24 hrs).',
      'Optional: add 2 thin coats satin wipe-on poly to the shelf and lower frame so dust brushes off easily.',
    ],
    activePartKeys: ['H', 'IF', 'IE'],
    activeSolids: ['TOP_UPPER', 'EDGE_F', 'EDGE_B', 'EDGE_L', 'EDGE_R'],
    builtSolids: [...parts.map((s) => s.name)],
    toolsUsed: ['Orbital sander (120/180)', 'Lint-free rags', 'Respirator & nitrile gloves'],
    fastenersUsed: [],
    safety: 'DANGER: Oil-soaked rags can spontaneously combust. Spread flat on concrete outdoors to dry OR submerge in a sealed metal can with water!',
    videoDurationSec: 2.8,
    camera: { yawDeg: 34, pitchDeg: 24, distScale: 1.08, focus: [0, H * 0.48, 0] },
  });

  // Shopping list & BOM dynamically tied to per-section cut-list stock lengths (8' vs 10')
  const stkFt = (sec) => ((cutListsBySection[sec]?.stockLen || 2438.4) > 2500 ? "10'" : "8'");
  const stkMult = (sec) => (stkFt(sec) === "10'" ? 1.25 : 1);
  const n4x4 = cutListsBySection['4x4']?.sticksUsed || 2;
  const n2xUpper = cutListsBySection[apronSecLabel]?.sticksUsed || 2;
  const n2x4Low = apronSecLabel === '2x4' ? 0 : (cutListsBySection['2x4']?.sticksUsed || 1);
  const n1x2 = cutListsBySection['1x2']?.sticksUsed || 2;
  const nPly = sheetNest.sheetsUsed || 2;
  const customStockNote = (Math.abs(plyThickIn - 0.75) > 0.005 || Math.abs(apronThickIn - 1.5) > 0.005 || Math.abs(legWidthIn - 3.5) > 0.005)
    ? ` · Stock ${plyTDisp} ply / ${apronTDisp} apron / ${legWDisp} post`
    : '';
  const shoppingList = [
    { id: 'stk_4x4', partKeys: 'A', item: `4×4 × ${stkFt('4x4')} Douglas Fir #2 (actual ${legWDisp})`, stockSpec: `4x4x${stkFt('4x4')}`, physicalSpec: { legW: Math.round(LEG_W * 100) }, qty: `${n4x4} post(s)`, estUsd: Math.round(n4x4 * 16 * stkMult('4x4')) },
    { id: 'stk_upper', partKeys: apronSecLabel === '2x4' ? 'B, C, D, E, F' : 'B, C, F', item: `${apronSecLabel} × ${stkFt(apronSecLabel)} Douglas Fir #2 (actual ${apronTDisp})`, stockSpec: `${apronSecLabel}x${stkFt(apronSecLabel)}`, physicalSpec: { apronT: Math.round(APRON_T * 100) }, qty: `${n2xUpper} board(s)`, estUsd: Math.round(n2xUpper * (use2x6 ? 9 : 6) * stkMult(apronSecLabel)) },
    ...(n2x4Low > 0 ? [{ id: 'stk_2x4', partKeys: 'D, E', item: `2×4 × ${stkFt('2x4')} Douglas Fir #2 (actual ${apronTDisp})`, stockSpec: `2x4x${stkFt('2x4')}`, physicalSpec: { apronT: Math.round(APRON_T * 100) }, qty: `${n2x4Low} board(s)`, estUsd: Math.round(n2x4Low * 6 * stkMult('2x4')) }] : []),
    { id: 'stk_maple', partKeys: 'IF, IE', item: `1×2 × ${stkFt('1x2')} Hard Maple (S4S)`, stockSpec: `1x2x${stkFt('1x2')}`, qty: `${n1x2} board(s)`, estUsd: Math.round(n1x2 * 11 * stkMult('1x2')) },
    { id: 'stk_ply', partKeys: 'G, H', item: `${plyTDisp} Baltic Birch Ply (4'×8' sheet)`, stockSpec: 'baltic_birch_4x8', physicalSpec: { plyT: Math.round(PLY_T * 100) }, qty: `${nPly} sheet(s)`, estUsd: nPly * 78 },
    { id: 'cots_hw', partKeys: 'CB', item: '3/8" × 5" Carriage Bolts + Washers/Nuts', stockSpec: 'carriage_bolts_16', qty: '16 sets', estUsd: 26 },
    ...(hasVise ? [{ id: 'cots_vise', partKeys: 'VS', item: '7" Cast-Iron Front Woodworking Vise', stockSpec: 'front_vise_7in', qty: '1 unit', estUsd: 68 }] : []),
  ];
  const estTotalUsd = shoppingList.reduce((acc, i) => acc + (i.estUsd || 0), 0);

  const report = asm.verify();
  const dimsSummary = `${fmtMm(L, units)} W × ${fmtMm(D, units)} D × ${fmtMm(H, units)} H`;
  const maxDispMm = fea.summary?.maxDisp ?? 0;
  const maxVmMpa = fea.summary?.maxVmStress ?? 0;
  const minSF = fea.summary?.minSafetyFactor ?? 0;
  const jointSF = Number.isFinite(jointRes.summary?.minJointSF) ? jointRes.summary.minJointSF : 0;
  const deflOk = maxDispMm <= limitDefl;
  const frameSfOk = minSF >= 2.0;
  const boltSfOk = jointSF >= 1.5;
  const sfOk = frameSfOk && boltSfOk;
  const geomOk = report.ok && report.interferences.length === 0;
  const allOk = geomOk && fea.ok && deflOk && sfOk;
  const verificationWarnings = [];
  if (!report.ok) verificationWarnings.push('One or more generated solids are not watertight.');
  if (report.interferences.length > 0) verificationWarnings.push(`${report.interferences.length} 3D interference pair(s) detected.`);
  if (!fea.ok) verificationWarnings.push('Structural FEA solver did not converge.');
  if (!deflOk) verificationWarnings.push(`Mid-span deflection ${maxDispMm.toFixed(2)} mm exceeds L/360 limit (${limitDefl.toFixed(2)} mm).`);
  if (!frameSfOk) verificationWarnings.push(`Modeled frame safety factor is ${minSF.toFixed(1)}× (target ≥ 2.0×).`);
  if (!boltSfOk) verificationWarnings.push(`Modeled 3/8" bolt joint safety factor is ${jointSF.toFixed(1)}× (target ≥ 1.5×) — upgrade Upper Apron Stock to Auto / 2×6 or reduce load.`);
  const severity = (!geomOk || !fea.ok) ? 'fail' : (allOk ? 'pass' : 'warn');
  const boltTag = `Bolt SF ${jointSF.toFixed(1)}×${boltSfOk ? '' : ' WARN'}`;
  const verificationBadge = `Watertight: ${report.ok ? 'YES' : 'NO'} · ${report.interferences.length} Clashes · L/360 ${deflOk ? 'PASS' : 'WARN'} · SF ${minSF.toFixed(1)}× · ${boltTag}`;

  const feaPartMap = {
    LEG_FL: ['L4a', 'L4b'],
    LEG_FR: ['L3a', 'L3b'],
    LEG_BL: ['L1a', 'L1b'],
    LEG_BR: ['L2a', 'L2b'],
    APRON_UF: ['AF1', 'AF2'],
    APRON_UB: ['AB1', 'AB2'],
    APRON_LF: ['SF'],
    APRON_LB: ['SB'],
    STRETCH_UL: ['AL'],
    STRETCH_UR: ['AR'],
    STRETCH_LL: ['SL'],
    STRETCH_LR: ['SR'],
    ...Object.fromEntries(bearerNames.map((n) => [n, ['CM']])),
  };

  const actions = [
    ...(hasVise ? [{
      id: 'vise',
      label: 'Open Vise',
      enabled: true,
      transforms: [
        { kind: 'translate', delta: [0, 0, 125], solids: ['VISE_CHEEK', 'VISE_JAW', 'VISE_HANDLE'] },
        { kind: 'translate', delta: [0, 0, 62], solids: ['VISE_ROD_L', 'VISE_ROD_R', 'VISE_SCREW'] },
      ],
    }] : []),
    {
      id: 'lift_top',
      label: 'Lift Top',
      enabled: true,
      transforms: [
        { kind: 'translate', delta: [0, 220, 0], solids: ['TOP_LOWER', 'TOP_UPPER', 'EDGE_F', 'EDGE_B', 'EDGE_L', 'EDGE_R'] },
      ],
    },
  ];

  const buildPlan = createBuildPlan({
    project: {
      id: meta.id,
      title: meta.title,
      subtitle: meta.subtitle,
      skillLevel: 'INTERMEDIATE',
      estBuildHours: hasVise ? '6–9 hrs' : '5–7 hrs',
      estCostUsd: estTotalUsd,
      overallDimsMm: { width: L, depth: D, height: H },
      dimsSummary,
      speciesLabel: `Douglas Fir ${apronSecLabel} + Baltic Birch`,
      fitToItemNote: `${loadLbf} lbf load + ${rackingLbf} lbf racking · L/360 = ${limitDefl.toFixed(2)} mm${customStockNote}${autoUpgraded2x6 ? ' · Auto-upgraded 2×4→2×6' : ''}`,
    },
    tools: {
      hand: ['Framing square & tape measure', '9/16" socket wrench', 'Chisel & block plane', 'Bar / parallel clamps (6+)'],
      power: ['Table saw (w/ dado stack) OR circular saw', 'Miter saw', 'Track saw / circular saw', 'Jigsaw', 'Cordless drill & router', 'Orbital sander'],
      bitsAndConsumables: ['3/8" auger/brad-point bit', ...(includeDogHoles ? ['3/4" Forstner bit + drill guide'] : []), 'Titebond III wood glue (32 oz)', '120 & 180-grit sandpaper', 'Safety glasses, hearing protection & respirator'],
    },
    shoppingList,
    fastenersByJoint: [
      { qty: 16, spec: '3/8" × 5" carriage bolts + washers/nuts', joint: 'Long aprons [B, D] → 4×4 Legs [A]', note: '2 per half-lap joint (use 1:1 template)' },
      { qty: 16, spec: '#10 × 2-1/2" structural screws', joint: 'End stretchers [C, E] → Legs [A]', note: 'Inside hidden face' },
      { qty: bearerXs.length * 4, spec: '#10 × 3" structural screws', joint: 'Aprons [B] → Cross-bearers [F]', note: 'Flush to top edge' },
      { qty: bearerXs.length * 2, spec: '1/4" × 2-1/2" lag screws + flat washers', joint: 'Bearers [F] → Benchtop [H]', note: 'Oversized slots for seasonal movement' },
      { qty: 12, spec: '#8 × 1-1/2" pan screws', joint: 'Lower shelf [G] → Stretchers [D, E]' },
      ...(hasVise ? [{ qty: 4, spec: '5/16" × 2-1/2" lag bolts', joint: 'Front vise [VS] → Apron [B]' }] : []),
    ],
    jigsAndSpacers: [
      { name: '1:1 Carriage-Bolt & Dog-Hole Drill Template', usedIn: `Steps 4 & ${includeDogHoles ? 10 : 5}`, purpose: 'Exact 3/8" bolt centers + 3/4" dog hole guide with 1" check square.' },
      { name: 'Miter Saw Stop Block', usedIn: 'Steps 1 & 6', purpose: 'Guarantees identical leg heights and cross-bearer lengths.' },
    ],
    finishing: {
      recommended: [
        'Sand top and maple edges 120 → 180 grit; blow/vacuum dust clean.',
        'Apply 1 flood coat Danish Oil; wipe excess dry after 15 minutes and cure 24 hrs.',
        'Optional: 2 thin coats satin wipe-on polyurethane on shelf and frame for easy sweeping.',
      ],
      alternate: [
        'Raw boiled linseed oil + beeswax paste for traditional hand-plane hold (zero slick sheen).',
        'Water-based matte Polycrylic (low odor, fast indoor dry).',
      ],
      safetyWarnings: [
        'SPONTANEOUS COMBUSTION: Spread oil-soaked rags flat on concrete to dry OR seal inside a water-filled metal container!',
        'Wear safety glasses, hearing protection, and a dust mask when routing plywood or drilling Forstner holes.',
      ],
    },
    partDirectory,
    allSolids: parts.map((s) => s.name),
    hasDoors: false,
    explodeSubtitle: `4×4 Half-Lap Legs · ${apronSecLabel} Aprons · 16 Carriage Bolts · Birch Top${hasVise ? ' · Front Vise' : ''}`,
    closingNote: 'Interactive cuts, 4\'×8\' sheet nest, 1:1 bolt template & FEA heatmap ready in Studio v2',
    actionDemoMeta: {
      title: hasVise ? 'Open Vise & Lift Laminated Top' : 'Lift Laminated Benchtop Demo',
      subtitle: hasVise
        ? 'Cast-iron vise cycles 5" cleanly clear of front leg; laminated top lifts to expose cross-bearers.'
        : `Double ${topTDisp} Baltic Birch slab lifts cleanly off Douglas Fir cross-bearers.`,
      fastenerLine: `${loadLbf} lbf · Max defl ${maxDispMm.toFixed(2)} mm vs L/360 ${limitDefl.toFixed(2)} mm · SF ${minSF.toFixed(1)}× · ${boltTag}`,
      sequence: hasVise
        ? [
          { actionId: 'vise', startT: 0, endT: 0.56, peak: 1 },
          { actionId: 'lift_top', startT: 0.36, endT: 1.0, peak: 1 },
        ]
        : [{ actionId: 'lift_top', startT: 0, endT: 1.0, peak: 1 }],
    },
    verification: {
      ok: allOk,
      severity,
      warnings: verificationWarnings,
      badge: verificationBadge,
    },
    verificationBadge,
    steps,
  });

  const totalLumber = n4x4 + n2xUpper + n2x4Low + n1x2;

  return {
    ...report,
    ok: allOk,
    warnings: [...(report.warnings || []), ...verificationWarnings],
    params: {
      lengthIn,
      depthIn,
      heightIn,
      plyThickIn,
      apronThickIn,
      legWidthIn,
      loadLbf,
      rackingLbf,
      apronStock: apronStockReq,
      effectiveApronStock: apronSecLabel,
      autoUpgraded2x6,
      includeVise: hasVise,
      includeDogHoles,
      units,
    },
    overallDimsMm: { width: L, depth: D, height: H },
    grainAxes,
    buildPlan,
    cutList,
    cutListsBySection,
    cutListSvg,
    sheetNest,
    sheetNestSvg,
    templateSvg,
    fea,
    feaPartMap,
    feaLegend: {
      maxVmMpa,
      maxDispMm,
      l360LimitMm: limitDefl,
      minSF,
      jointSF,
      jointLabel: '3/8" Carriage Bolts',
      statusOk: deflOk && sfOk,
    },
    headerMeta: {
      subLabel: `${apronSecLabel} Fir + Birch`,
      verifyBadge: `${allOk ? '✓' : '⚠'} ${report.interferences.length} Clashes · SF ${minSF.toFixed(1)}× · ${boltTag} · ${deflOk ? 'L/360 OK' : 'DEFL WARN'}`,
      verifyOk: allOk,
      preflightBadge: `${loadLbf} lbf · Defl ${maxDispMm.toFixed(2)} / ${limitDefl.toFixed(2)} mm · Lag SF ${jointSF.toFixed(1)}×${boltSfOk ? '' : ' WARN'}`,
    },
    controlNotes: {
      apronStock: autoUpgraded2x6
        ? `Auto-upgraded to 2×6 (2×4 exceeded L/360, Frame SF < 2.0, or Bolt SF < 1.5 at ${fmtMm(L, units)} / ${loadLbf} lbf).`
        : (!boltSfOk
          ? `WARNING: Forced ${apronSecLabel} gives ${jointSF.toFixed(1)}× bolt SF (< 1.5× target). Switch to Auto or 2×6!`
          : `Using ${apronSecLabel} Douglas Fir upper aprons.`),
      includeVise: hasVise ? '7" cast-iron vise w/ 5" travel & maple cheek.' : 'Clean unobstructed front apron.',
    },
    liveStats: [
      { label: 'Overall', value: dimsSummary },
      { label: 'Upper Apron', value: `${apronSecLabel} Fir${autoUpgraded2x6 ? ' (auto-upgraded)' : ''}` },
      { label: 'Actual Stock', value: `${plyTDisp} ply · ${apronTDisp} apron · ${legWDisp} post` },
      { label: 'Deflection', value: `${maxDispMm.toFixed(2)} mm / ${limitDefl.toFixed(2)} mm (L/360)` },
      { label: 'Stress / SF', value: `${maxVmMpa.toFixed(2)} MPa · Frame ${minSF.toFixed(1)}× · Bolt ${jointSF.toFixed(1)}×` },
      { label: 'Stock', value: `${totalLumber} boards (${has10ftStock ? '8–10 ft' : '8 ft'}) + ${nPly} sheet(s) · ~$${estTotalUsd}` },
      { label: 'Clashes / Solid', value: `${report.interferences.length} · Watertight: ${report.ok ? 'YES' : 'NO'}` },
    ],
    cutsMeta: {
      title: 'Cutting List, 4\'×8\' Nest & 1:1 Bolt Template',
      subtitle: 'Click any part row to highlight it in 3D · 1/8" kerf · 1" factory end trim · Exact 1/32" cut reconciliation',
      lumberCardTitle: `1D Lumber Cut-List Map (${has10ftStock ? '8–10 ft' : '8 ft'} Douglas Fir & Maple)`,
      sheetCardTitle: `2D Baltic Birch Full-Sheet Nest (${plyTDisp}, 4' × 8')`,
      templateCardTitle: `1:1 Printable ${apronSecLabel} Carriage-Bolt${includeDogHoles ? ' & 3/4" Dog-Hole' : ''} Drill Template`,
      templateFilename: 'workbench-drill-template-1to1.svg',
    },
    actions,
    feaSummary: {
      ok: fea.ok,
      maxDeflectionMm: maxDispMm,
      l360LimitMm: limitDefl,
      maxVmStressMpa: maxVmMpa,
      minSafetyFactor: minSF,
      jointSF,
      effectiveApronStock: apronSecLabel,
      autoUpgraded2x6,
    },
    bom: shoppingList.map((s) => ({ item: s.item, qty: s.qty, note: `Parts ${s.partKeys}${s.estUsd ? ` · ~$${s.estUsd}` : ''}` })),
    exportParts: parts.filter((s) => s.role !== 'cots'),
    allParts: parts,
    camera: {
      yawDeg: 34,
      pitchDeg: 22,
      dist: Math.max(L, D, H) * 1.68,
      target: [0, H * 0.48, 0],
    },
  };
}

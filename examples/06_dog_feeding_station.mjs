// Studio v2 Flagship Vertical Slice: Parametric Dog Feeding Station
// Direct apples-to-apples upgrade over the 9-page Minwax Advanced PDF:
//   - Live parametric sliders (bowl diameter, rim lip, height, doors, wood species, units)
//   - Exact watertight Blood WASM geometry + 0 BVH interferences + NDS pocket-screw check
//   - Real 1D lumber cut-list SVG + 2D 1/4" plywood sheet-nest SVG + 1:1 bowl cutout template SVG
//   - Complete 15-step Minwax-craft BuildPlan (adapts automatically when height < 10.5" or doors off)
//   - Click-to-Trace part keys (A..P), dashed fastener trajectories, spacer guides & video timeline

import { createBuildPlan } from '../sdk/build_plan.mjs';
import { formatInchesFrac, formatLength } from '../sdk/units.mjs';
import { renderCutListSVG } from '../sdk/cut_list.mjs';
import { renderSheetNestSVG } from '../sdk/sheet_nest.mjs';

const IN = 25.4;
const GAP = 0.2;           // 0.2 mm physical clearance in 3D solids so BVH sees zero touching/overlap

export const SPECIES_PRESETS = Object.freeze({
  spf_pine: {
    id: 'spf_pine',
    label: 'Pine (Softwood)',
    shortLabel: 'Pine',
    kind: 'softwood',
    screwKey: 'pocket_screw_coarse',
    screwLabel: '#8 Coarse-Thread Pocket Screws',
    screwLengthNote: '1-1/4" coarse thread (softwood / ply)',
    catalogKey: 'spf_pine',
    frameColor: [0.76, 0.58, 0.36],
    panelColor: [0.70, 0.51, 0.30],
    moldingColor: [0.68, 0.49, 0.29],
    topColor: [0.79, 0.61, 0.39],
    plyColor: [0.66, 0.52, 0.35],
    boardCostPerLf: 2.35,
    finishNote: 'Apply oil-based Pre-Stain Wood Conditioner on Pine to prevent blotching.',
  },
  white_oak: {
    id: 'white_oak',
    label: 'White Oak (Hardwood)',
    shortLabel: 'White Oak',
    kind: 'hardwood',
    screwKey: 'pocket_screw_fine',
    screwLabel: '#7 Fine-Thread Pocket Screws',
    screwLengthNote: '1-1/4" fine thread (hardwood)',
    catalogKey: 'white_oak',
    frameColor: [0.58, 0.43, 0.27],
    panelColor: [0.52, 0.38, 0.23],
    moldingColor: [0.50, 0.36, 0.22],
    topColor: [0.61, 0.45, 0.28],
    plyColor: [0.55, 0.43, 0.30],
    boardCostPerLf: 5.40,
    finishNote: 'Oak has open pores — wipe stain with the grain and avoid trapping dried glue.',
  },
  maple_hard: {
    id: 'maple_hard',
    label: 'Hard Maple (Hardwood)',
    shortLabel: 'Hard Maple',
    kind: 'hardwood',
    screwKey: 'pocket_screw_fine',
    screwLabel: '#7 Fine-Thread Pocket Screws',
    screwLengthNote: '1-1/4" fine thread (hardwood)',
    catalogKey: 'maple_hard',
    frameColor: [0.80, 0.69, 0.52],
    panelColor: [0.74, 0.63, 0.46],
    moldingColor: [0.72, 0.60, 0.44],
    topColor: [0.83, 0.72, 0.55],
    plyColor: [0.72, 0.62, 0.47],
    boardCostPerLf: 4.95,
    finishNote: 'Maple is dense — use sharp blades to avoid burn marks and pre-condition before dark stain.',
  },
  cedar_western_red: {
    id: 'cedar_western_red',
    label: 'Western Red Cedar (Softwood)',
    shortLabel: 'Cedar',
    kind: 'softwood',
    screwKey: 'pocket_screw_coarse',
    screwLabel: '#8 Coarse-Thread Pocket Screws',
    screwLengthNote: '1-1/4" coated/stainless coarse thread (softwood)',
    catalogKey: 'cedar_western_red',
    frameColor: [0.58, 0.33, 0.20],
    panelColor: [0.52, 0.29, 0.17],
    moldingColor: [0.49, 0.27, 0.16],
    topColor: [0.62, 0.36, 0.22],
    plyColor: [0.56, 0.41, 0.28],
    boardCostPerLf: 3.60,
    finishNote: 'Cedar is naturally water-resistant; seal with spar urethane for slobber & water spills.',
  },
});

export const meta = {
  id: 'dog_feeding_station',
  icon: '🐕',
  title: 'Dog Feeding Station',
  shortTitle: 'Dog Feeder',
  subtitle: 'Frame-and-Panel Cabinet · Pocket-Hole Joinery · Removable Top & Storage',
  customizeIntro: 'Type exact fractions down to 1/32" (e.g. 10 3/32", 23/32", 18 mm) or drag sliders to re-solve the Blood WASM geometry, NDS pocket-screw check, cut-lists & 1:1 bowl template live.',
  domain: 'furniture',
  defaultMode: 'pbr',
  defaults: {
    bowlDiaIn: 10,
    bowlLipIn: 0.375,
    heightIn: 15.5,
    solidThickIn: 0.75,
    plyThickIn: 0.25,
    panelThickIn: 0.5,
    includeDoors: true,
    woodSpecies: 'spf_pine',
    units: 'in_frac',
  },
  sliders: [
    { key: 'bowlDiaIn', label: 'Bowl Outer Rim (in)', min: 6, max: 12, step: 0.25 },
    { key: 'bowlLipIn', label: 'Bowl Rim Lip Width (in)', min: 0.25, max: 0.625, step: 0.0625 },
    { key: 'heightIn', label: 'Station Height (in)', min: 8, max: 20, step: 0.5 },
  ],
  controls: [
    { key: 'bowlDiaIn', type: 'length', label: 'Bowl Outer Rim', min: 6, max: 12, step: 0.25, suffix: '"' },
    { key: 'bowlLipIn', type: 'length', label: 'Bowl Rim Lip Width', min: 0.25, max: 0.625, step: 0.0625, suffix: '"' },
    { key: 'heightIn', type: 'length', label: 'Station Height', min: 8, max: 20, step: 0.5, suffix: '"' },
    {
      key: 'solidThickIn',
      type: 'length',
      group: 'stock',
      label: 'Actual 1× Lumber Thickness',
      min: 0.5,
      max: 1.0,
      step: 0.0625,
      suffix: '"',
      presets: ['11/16"', '3/4"', '13/16"', '19 mm'],
    },
    {
      key: 'plyThickIn',
      type: 'length',
      group: 'stock',
      label: 'Actual 1/4" Ply Thickness',
      min: 0.125,
      max: 0.5,
      step: 0.03125,
      suffix: '"',
      presets: ['3/16"', '7/32"', '1/4"', '6 mm'],
    },
    {
      key: 'panelThickIn',
      type: 'length',
      group: 'stock',
      label: 'Actual Raised Panel Thickness',
      min: 0.375,
      max: 0.75,
      step: 0.0625,
      suffix: '"',
      presets: ['7/16"', '1/2"', '12 mm'],
    },
    { key: 'includeDoors', type: 'checkbox', label: 'Hinged Storage Doors', noteKey: 'includeDoors' },
    {
      key: 'woodSpecies',
      type: 'select',
      label: 'Wood Species',
      options: Object.values(SPECIES_PRESETS).map((sp) => ({ value: sp.id, label: sp.label })),
    },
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
 * Builds a clean raised-panel solid (watertight, chamfered bevel on front face).
 * Oriented in local coords: X = thickness (centered), Y = height, Z = width.
 */
function buildRaisedPanel(Solid, hMm, wMm, thickMm, metaObj, axis = 'x') {
  const bevel = Math.min(4.0, thickMm * 0.32, Math.min(hMm, wMm) * 0.14);
  let s = Solid.box(hMm, thickMm, wMm, true);
  if (bevel >= 1.2) {
    try {
      const ch = s.chamfer(bevel, { edgeFilter: 'top' });
      if (ch && ch.validate().openEdges === 0) s = ch;
    } catch {
      // Fallback to flat panel on ultra-tiny dimensions
    }
  }
  if (axis === 'x_pos') {
    // Front face points +X (right side frame)
    s = s.rotateZ(-90);
  } else if (axis === 'x_neg') {
    // Front face points -X (left side frame)
    s = s.rotateZ(90);
  } else {
    // Front face points +Z (door panel)
    s = s.rotateX(90).rotateZ(90);
  }
  return s.withMeta(metaObj);
}

/**
 * Builds a mitered arched base molding piece from XZ miter polygon minus bottom arch cutout.
 */
function buildArchedMolding(CrossSection, side, caseW, caseD, moldH, thick, archRise, metaObj) {
  const halfW = caseW * 0.5;
  const halfD = caseD * 0.5;
  const xIn = halfW + GAP;
  const xOut = xIn + thick;
  const zIn = halfD + GAP;
  const zOut = zIn + thick;
  const miterGap = 0.15;

  let base;
  let len;
  let archCut;

  if (side === 'front') {
    // Outer edge along +Z (CrossSection 2D y maps to -Z in 3D XZ plane)
    const pts = [
      [-xOut + miterGap, -zOut],
      [xOut - miterGap, -zOut],
      [xIn - miterGap, -zIn],
      [-xIn + miterGap, -zIn],
    ];
    base = CrossSection.from(pts).extrude(moldH);
    len = xOut * 2;
    const inset = Math.min(2.0 * IN, len * 0.22);
    const span = len - 2 * inset;
    if (span > 20 && archRise > 2) {
      const archPts = [[-span * 0.5, -2]];
      const segs = 20;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const px = -span * 0.5 + span * u;
        const py = archRise * Math.sin(u * Math.PI);
        archPts.push([px, py]);
      }
      archPts.push([span * 0.5, -2]);
      archCut = CrossSection.from(archPts).extrude(thick + 6)
        .rotateX(90)
        .translate(0, 0, zIn - 3);
    }
  } else if (side === 'left') {
    const pts = [
      [-xOut, halfD],
      [-xIn, halfD],
      [-xIn, -zIn + miterGap],
      [-xOut, -zOut + miterGap],
    ];
    base = CrossSection.from(pts).extrude(moldH);
    len = zOut + halfD;
    const inset = Math.min(1.6 * IN, len * 0.22);
    const span = len - 2 * inset;
    const zMid = (zOut - halfD) * 0.5;
    if (span > 20 && archRise > 2) {
      const archPts = [[-span * 0.5, -2]];
      const segs = 16;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const px = -span * 0.5 + span * u;
        const py = archRise * Math.sin(u * Math.PI);
        archPts.push([px, py]);
      }
      archPts.push([span * 0.5, -2]);
      archCut = CrossSection.from(archPts).extrude(thick + 6)
        .rotateX(90)
        .rotateY(90)
        .translate(-xOut - 3, 0, zMid);
    }
  } else {
    const pts = [
      [xIn, halfD],
      [xOut, halfD],
      [xOut, -zOut + miterGap],
      [xIn, -zIn + miterGap],
    ];
    base = CrossSection.from(pts).extrude(moldH);
    len = zOut + halfD;
    const inset = Math.min(1.6 * IN, len * 0.22);
    const span = len - 2 * inset;
    const zMid = (zOut - halfD) * 0.5;
    if (span > 20 && archRise > 2) {
      const archPts = [[-span * 0.5, -2]];
      const segs = 16;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const px = -span * 0.5 + span * u;
        const py = archRise * Math.sin(u * Math.PI);
        archPts.push([px, py]);
      }
      archPts.push([span * 0.5, -2]);
      archCut = CrossSection.from(archPts).extrude(thick + 6)
        .rotateX(90)
        .rotateY(90)
        .translate(xIn - 3, 0, zMid);
    }
  }

  let out = base;
  if (archCut) {
    try {
      const sub = base.subtract(archCut);
      if (sub && sub.validate().openEdges === 0) out = sub;
    } catch {
      out = base;
    }
  }
  return out.withMeta(metaObj);
}

/**
 * Generates a true 1:1 physical-mm SVG template for the bowl cutout + 1" calibration square
 * and the 3/8" cove door-pull profile.
 */
function buildTemplateSvg({ bowlDiaMm, cutoutDiaMm, units, hasDoors }) {
  const outerR = bowlDiaMm * 0.5;
  const cutR = cutoutDiaMm * 0.5;
  const pad = 22;
  const pageW = Math.ceil(Math.max(bowlDiaMm + pad * 2, 220));
  const pageH = Math.ceil(bowlDiaMm + pad * 2 + 54);
  const cx = pageW * 0.5;
  const cy = pad + outerR;

  const calX = pad;
  const calY = pageH - 42;
  const calSz = 25.4; // EXACT 1 inch = 25.4 mm

  const pullX = pageW - pad - 60;
  const pullY = pageH - 36;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${pageW}mm" height="${pageH}mm" viewBox="0 0 ${pageW} ${pageH}" font-family="ui-sans-serif, system-ui, sans-serif">
  <rect x="0" y="0" width="${pageW}" height="${pageH}" fill="#ffffff" />
  <rect x="4" y="4" width="${pageW - 8}" height="${pageH - 8}" fill="none" stroke="#cbd5e1" stroke-width="0.6" stroke-dasharray="3 2" />
  <text x="${cx}" y="12" text-anchor="middle" font-size="5" font-weight="700" fill="#0f172a">1:1 PRINTABLE BOWL CUTOUT TEMPLATE — PRINT AT 100% SCALE (NO FIT-TO-PAGE)</text>

  <!-- Outer bowl rim reference -->
  <circle cx="${cx}" cy="${cy}" r="${outerR.toFixed(2)}" fill="none" stroke="#64748b" stroke-width="0.6" stroke-dasharray="4 2.5" />
  <!-- Actual jigsaw cut line -->
  <circle cx="${cx}" cy="${cy}" r="${cutR.toFixed(2)}" fill="#fef3c7" fill-opacity="0.28" stroke="#0f172a" stroke-width="0.9" />

  <!-- Center crosshairs -->
  <line x1="${cx - outerR - 8}" y1="${cy}" x2="${cx + outerR + 8}" y2="${cy}" stroke="#0284c7" stroke-width="0.4" stroke-dasharray="6 2 1.2 2" />
  <line x1="${cx}" y1="${cy - outerR - 8}" x2="${cx}" y2="${cy + outerR + 8}" stroke="#0284c7" stroke-width="0.4" stroke-dasharray="6 2 1.2 2" />
  <circle cx="${cx}" cy="${cy}" r="1.8" fill="#0284c7" />

  <!-- Dimension callouts -->
  <text x="${cx}" y="${cy - 8}" text-anchor="middle" font-size="5.5" font-weight="700" fill="#0f172a">CUT LINE: Ø ${fmtMm(cutoutDiaMm, units)}</text>
  <text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="4.4" fill="#475569">Dashed outer ring = bowl rim Ø ${fmtMm(bowlDiaMm, units)}</text>
  <text x="${cx}" y="${cy + 19}" text-anchor="middle" font-size="3.9" fill="#0284c7">Verify cutout = Rim Dia − 2 × Lip Width on your actual bowl</text>

  <!-- 1" x 1" Calibration verification square -->
  <rect x="${calX}" y="${calY}" width="${calSz}" height="${calSz}" fill="#e0f2fe" fill-opacity="0.5" stroke="#0284c7" stroke-width="0.8" />
  <text x="${calX + calSz * 0.5}" y="${calY + calSz * 0.5 - 1}" text-anchor="middle" font-size="3.5" font-weight="700" fill="#0369a1">1" × 1"</text>
  <text x="${calX + calSz * 0.5}" y="${calY + calSz * 0.5 + 4}" text-anchor="middle" font-size="2.9" fill="#0369a1">25.4 mm</text>
  <text x="${calX + calSz + 5}" y="${calY + 9}" font-size="3.8" font-weight="700" fill="#0f172a">CALIBRATION CHECK</text>
  <text x="${calX + calSz + 5}" y="${calY + 14.5}" font-size="3.2" fill="#475569">Measure square before cutting.</text>
  <text x="${calX + calSz + 5}" y="${calY + 19.5}" font-size="3.2" fill="#475569">Must read exactly 1" × 1" (25.4 mm).</text>

  ${hasDoors ? `<!-- 3/8" cove door-pull profile -->
  <g transform="translate(${pullX}, ${pullY})">
    <path d="M 0 0 L 50.8 0 L 50.8 18 L 0 18 Z" fill="#f1f5f9" stroke="#334155" stroke-width="0.55" />
    <path d="M 0 0 L 50.8 0 A 9.5 7.9 0 0 1 41.3 7.9 L 0 7.9 Z" fill="#f59e0b" fill-opacity="0.28" stroke="#b45309" stroke-width="0.6" />
    <text x="25.4" y="23.5" text-anchor="middle" font-size="3.2" font-weight="700" fill="#0f172a">COVE PULL: 2" × 5/16" (3/8" bit)</text>
  </g>` : ''}
</svg>`;
}

export async function build(forge, rawParams = {}) {
  const { Solid, CrossSection, FrameModel, Catalog, optimizeCutList, nestSheets } = forge;
  const p = { ...meta.defaults, ...rawParams };

  const bowlDiaIn = Math.max(6, Math.min(12, Number(p.bowlDiaIn) || 10));
  const bowlLipIn = Math.max(0.25, Math.min(0.625, Number(p.bowlLipIn) || 0.375));
  const heightIn = Math.max(8, Math.min(20, Number(p.heightIn) || 15.5));
  const solidThickIn = Math.max(0.5, Math.min(1.0, Number(p.solidThickIn) || 0.75));
  const plyThickIn = Math.max(0.125, Math.min(0.5, Number(p.plyThickIn) || 0.25));
  const panelThickIn = Math.max(0.375, Math.min(0.75, Number(p.panelThickIn) || 0.5));
  const T = solidThickIn * IN;
  const PLY = plyThickIn * IN;
  const PAN_T = Math.min(T - 2.0, panelThickIn * IN);
  const actualPanelIn = PAN_T / IN;
  const speciesKey = SPECIES_PRESETS[p.woodSpecies] ? p.woodSpecies : 'spf_pine';
  const sp = SPECIES_PRESETS[speciesKey];
  const units = ['in_frac', 'mm', 'both'].includes(p.units) ? p.units : 'in_frac';
  const wantDoors = Boolean(p.includeDoors);
  const hasDoors = wantDoors && heightIn >= 10.5;
  const doorsAutoDisabled = wantDoors && !hasDoors;

  // Derived parametric dimensions (matches Minwax Advanced PDF exactly at default params)
  const cutoutDiaIn = Math.max(4.5, bowlDiaIn - 2 * bowlLipIn);
  const topL_in = Math.max(2 * cutoutDiaIn + 7.75, 18);
  const topD_in = Math.max(cutoutDiaIn + 3.75, 10);
  const bowlGap_in = (topL_in - 2 * cutoutDiaIn) / 3;
  const caseW_in = topL_in - 1.0;
  const caseD_in = topD_in - 1.0;
  const caseH_in = heightIn - solidThickIn;

  const bowlDia = bowlDiaIn * IN;
  const bowlLip = bowlLipIn * IN;
  const cutoutDia = cutoutDiaIn * IN;
  const cutoutR = cutoutDia * 0.5;
  const topL = topL_in * IN;
  const topD = topD_in * IN;
  const bowlCenterX = (cutoutDiaIn * 0.5 + bowlGap_in * 0.5) * IN;
  const caseW = caseW_in * IN;
  const caseD = caseD_in * IN;
  const caseH = caseH_in * IN;
  const halfW = caseW * 0.5;
  const halfD = caseD * 0.5;

  const frameWoodMat = { material: sp.shortLabel, roughness: 0.72, metalness: 0.0 };
  const panelWoodMat = { material: `${sp.shortLabel} (Panel)`, roughness: 0.70, metalness: 0.0 };
  const plyLabel = `${fmtMm(PLY, units)} Plywood`;
  const plyMat = { material: plyLabel, roughness: 0.80, metalness: 0.0 };
  const brassMat = { material: 'Brass Hardware', color: [0.78, 0.59, 0.24], roughness: 0.28, metalness: 0.88 };
  const steelMat = { material: 'Stainless Steel', color: [0.78, 0.81, 0.84], roughness: 0.22, metalness: 0.92 };

  const asm = forge.assembly({ title: 'Dog Feeding Station', domain: 'furniture' });
  const parts = [];
  const grainAxes = {};
  const addPart = (solid, grainAxis = 'y', group = 'Carcase') => {
    solid.grainAxis = grainAxis;
    solid.group = group;
    grainAxes[solid.name] = grainAxis;
    asm.add(solid);
    parts.push(solid);
    return solid;
  };

  // ── 1. FRONT FRAME (F stiles, G bottom rail, H top rail) ──
  const frontZ = halfD - T * 0.5;
  const fStileW = 2.0 * IN;
  const gRailH = 2.0 * IN;
  const hRailH = 1.25 * IN;
  const frontRailLen = caseW - 2 * fStileW - 2 * GAP;

  addPart(Solid.box(fStileW, caseH, T, true, {
    name: 'F_L', color: sp.frameColor, ...frameWoodMat,
  }).translate(-halfW + fStileW * 0.5, caseH * 0.5, frontZ), 'y', 'Carcase');

  addPart(Solid.box(fStileW, caseH, T, true, {
    name: 'F_R', color: sp.frameColor, ...frameWoodMat,
  }).translate(halfW - fStileW * 0.5, caseH * 0.5, frontZ), 'y', 'Carcase');

  addPart(Solid.box(frontRailLen, gRailH, T, true, {
    name: 'G_front_bot', color: sp.frameColor, ...frameWoodMat,
  }).translate(0, gRailH * 0.5, frontZ), 'x', 'Carcase');

  addPart(Solid.box(frontRailLen, hRailH, T, true, {
    name: 'H_front_top', color: sp.frameColor, ...frameWoodMat,
  }).translate(0, caseH - hRailH * 0.5, frontZ), 'x', 'Carcase');

  // ── 2. SIDE FRAMES (B front stile, C back stile, D bot rail, E top rail, I raised panel) ──
  const bStileW = 1.25 * IN;
  const cStileW = 2.0 * IN;
  const sideZEnd = halfD - T - GAP;
  const sideZStart = -halfD;
  const sideRailLen = (sideZEnd - bStileW) - (sideZStart + cStileW) - 2 * GAP;
  const sideRailZCenter = ((sideZStart + cStileW) + (sideZEnd - bStileW)) * 0.5;
  const sidePanelH = caseH - gRailH - hRailH - 2 * GAP;
  const sidePanelYCenter = gRailH + GAP + sidePanelH * 0.5;

  for (const dir of [-1, 1]) {
    const tag = dir < 0 ? 'L' : 'R';
    const xCenter = dir * (halfW - T * 0.5);

    addPart(Solid.box(T, caseH, bStileW, true, {
      name: `B_${tag}`, color: sp.frameColor, ...frameWoodMat,
    }).translate(xCenter, caseH * 0.5, sideZEnd - bStileW * 0.5), 'y', 'Sides');

    addPart(Solid.box(T, caseH, cStileW, true, {
      name: `C_${tag}`, color: sp.frameColor, ...frameWoodMat,
    }).translate(xCenter, caseH * 0.5, sideZStart + cStileW * 0.5), 'y', 'Sides');

    addPart(Solid.box(T, gRailH, sideRailLen, true, {
      name: `D_${tag}`, color: sp.frameColor, ...frameWoodMat,
    }).translate(xCenter, gRailH * 0.5, sideRailZCenter), 'z', 'Sides');

    addPart(Solid.box(T, hRailH, sideRailLen, true, {
      name: `E_${tag}`, color: sp.frameColor, ...frameWoodMat,
    }).translate(xCenter, caseH - hRailH * 0.5, sideRailZCenter), 'z', 'Sides');

    if (sidePanelH > 12 && sideRailLen > 12) {
      addPart(buildRaisedPanel(Solid, sidePanelH, sideRailLen, PAN_T, {
        name: `I_${tag}`, color: sp.panelColor, ...panelWoodMat,
      }, dir < 0 ? 'x_neg' : 'x_pos').translate(xCenter, sidePanelYCenter, sideRailZCenter), 'y', 'Sides');
    }
  }

  // ── 3. BACK RAILS (J_bot, J_top) ──
  const backRailLen = caseW - 2 * T - 2 * GAP;
  const backRailZ = -halfD + PLY + GAP + T * 0.5;
  const jRailH = 2.0 * IN;

  addPart(Solid.box(backRailLen, jRailH, T, true, {
    name: 'J_bot', color: sp.frameColor, ...frameWoodMat,
  }).translate(0, jRailH * 0.5, backRailZ), 'x', 'Carcase');

  addPart(Solid.box(backRailLen, jRailH, T, true, {
    name: 'J_top', color: sp.frameColor, ...frameWoodMat,
  }).translate(0, caseH - jRailH * 0.5, backRailZ), 'x', 'Carcase');

  // ── 4. 1/4" PLYWOOD CABINET BOTTOM (K) & BACK (O) ──
  const kDepth = (halfD - T - GAP) - (-halfD + PLY + GAP + T + GAP);
  const kZCenter = ((-halfD + PLY + GAP + T + GAP) + (halfD - T - GAP)) * 0.5;
  addPart(Solid.box(backRailLen, PLY, kDepth, true, {
    name: 'K_bottom', color: sp.plyColor, ...plyMat,
  }).translate(0, gRailH - PLY * 0.5, kZCenter), 'x', 'Carcase');

  addPart(Solid.box(backRailLen, caseH, PLY, true, {
    name: 'O_back', color: sp.plyColor, ...plyMat,
  }).translate(0, caseH * 0.5, -halfD + PLY * 0.5), 'x', 'Carcase');

  // ── 5. MITERED & ARCHED BASE MOLDING (P_front, P_left, P_right) ──
  const moldH = Math.min(2.0 * IN, Math.max(1.25 * IN, gRailH));
  const archRise = Math.min(0.5 * IN, moldH * 0.28);

  addPart(buildArchedMolding(CrossSection, 'front', caseW, caseD, moldH, T, archRise, {
    name: 'P_front', color: sp.moldingColor, ...frameWoodMat,
  }), 'x', 'Base & Top');
  addPart(buildArchedMolding(CrossSection, 'left', caseW, caseD, moldH, T, archRise, {
    name: 'P_left', color: sp.moldingColor, ...frameWoodMat,
  }), 'z', 'Base & Top');
  addPart(buildArchedMolding(CrossSection, 'right', caseW, caseD, moldH, T, archRise, {
    name: 'P_right', color: sp.moldingColor, ...frameWoodMat,
  }), 'z', 'Base & Top');

  // ── 6. HINGED FRAME-AND-PANEL DOORS (L, M, N + Brass Hinges) ──
  const doorPivots = {};
  const doorSolidNames = [];
  let doorW = 0;
  let doorH = 0;
  let doorZ = halfD + GAP + T * 0.5;
  let doorY0 = moldH + (1 / 8) * IN;
  let doorY1 = caseH - (1 / 8) * IN;
  const doorGap = (3 / 32) * IN; // 2.38 mm Minwax Step 34 spacer!

  if (hasDoors) {
    doorH = doorY1 - doorY0;
    const doorYMid = (doorY0 + doorY1) * 0.5;
    const doorTotalW = (caseW - 2 * fStileW) + 0.5 * IN; // 1/4" overlay each side
    doorW = (doorTotalW - doorGap) * 0.5;
    const dStileW = Math.min(1.5 * IN, doorW * 0.26);
    const dRailH = Math.min(1.5 * IN, doorH * 0.22);
    const dRailLen = doorW - 2 * dStileW - 2 * GAP;
    const dPanH = doorH - 2 * dRailH - 2 * GAP;

    for (const dir of [-1, 1]) {
      const side = dir < 0 ? 'L' : 'R';
      const dXOuter = dir * (doorTotalW * 0.5);
      const dXInner = dir * (doorGap * 0.5);
      const dXMid = (dXOuter + dXInner) * 0.5;
      const outerStileX = dir < 0 ? dXOuter + dStileW * 0.5 : dXOuter - dStileW * 0.5;
      const innerStileX = dir < 0 ? dXInner - dStileW * 0.5 : dXInner + dStileW * 0.5;

      const sOuter = `L_${side}1`;
      const sInner = `L_${side}2`;
      const sBot = `M_${side}_bot`;
      const sTop = `M_${side}_top`;
      const sPan = `N_${side}`;
      const h1 = `HINGE_${side}1`;
      const h2 = `HINGE_${side}2`;

      addPart(Solid.box(dStileW, doorH, T, true, {
        name: sOuter, color: sp.frameColor, ...frameWoodMat,
      }).translate(outerStileX, doorYMid, doorZ), 'y', 'Doors');

      addPart(Solid.box(dStileW, doorH, T, true, {
        name: sInner, color: sp.frameColor, ...frameWoodMat,
      }).translate(innerStileX, doorYMid, doorZ), 'y', 'Doors');

      addPart(Solid.box(dRailLen, dRailH, T, true, {
        name: sBot, color: sp.frameColor, ...frameWoodMat,
      }).translate(dXMid, doorY0 + dRailH * 0.5, doorZ), 'x', 'Doors');

      // Top rail with subtle 2" cove finger-pull cutout at top-inside corner
      let topRail = Solid.box(dRailLen, dRailH, T, true);
      const pullLen = Math.min(2.0 * IN, dRailLen * 0.45);
      const pullDepth = Math.min(7.5, dRailH * 0.25);
      const pullSign = dir < 0 ? 1 : -1; // inside corner toward X=0
      const pullCut = Solid.cylinder(T + 4, pullDepth * 1.4, pullDepth * 1.4, 20, true)
        .rotateX(90)
        .translate(pullSign * (dRailLen * 0.5 - pullLen * 0.45), dRailH * 0.5 + pullDepth * 0.4, 0);
      try {
        const sub = topRail.subtract(pullCut);
        if (sub && sub.validate().openEdges === 0) topRail = sub;
      } catch {
        // Keep clean rectangular rail if subtraction unavailable
      }
      addPart(topRail.withMeta({
        name: sTop, color: sp.frameColor, ...frameWoodMat,
      }).translate(dXMid, doorY1 - dRailH * 0.5, doorZ), 'x', 'Doors');

      if (dPanH > 10 && dRailLen > 10) {
        addPart(buildRaisedPanel(Solid, dPanH, dRailLen, PAN_T, {
          name: sPan, color: sp.panelColor, ...panelWoodMat,
        }, 'z').translate(dXMid, doorYMid, doorZ), 'y', 'Doors');
      }

      // Two brushed-brass hinge knuckles on outer door edge (0.3 mm clear of stile & face frame)
      const hingeOffset = Math.min(1.8 * IN, doorH * 0.22);
      const hingeX = dir * (doorTotalW * 0.5 + 3.2);
      const hingeZ = doorZ - T * 0.22;
      addPart(Solid.cylinder(42, 3.0, 3.0, 16, true, {
        name: h1, ...brassMat, role: 'cots',
      }).translate(hingeX, doorY0 + hingeOffset, hingeZ), 'y', 'Doors');
      addPart(Solid.cylinder(42, 3.0, 3.0, 16, true, {
        name: h2, ...brassMat, role: 'cots',
      }).translate(hingeX, doorY1 - hingeOffset, hingeZ), 'y', 'Doors');

      const groupSolids = [sOuter, sInner, sBot, sTop, sPan, h1, h2];
      doorSolidNames.push(...groupSolids);
      doorPivots[dir < 0 ? 'left' : 'right'] = {
        pivot: [hingeX, doorYMid, hingeZ],
        dir: dir < 0 ? -1 : 1, // _sv2_mat4RotY(+rad) rotates +X toward -Z; left door (+X) needs -angle, right door (-X) needs +angle to swing outward (+Z)
        solids: groupSolids,
      };
    }
  }

  // ── 7. TABLETOP FIGURE-8 / Z-CLIP FASTENERS (TT_1..4) ──
  const ttSolidNames = [];
  const ttY = caseH - (7 / 16) * IN; // Minwax Step 10: 7/16" offset from top edge
  const ttZs = [-sideRailLen * 0.28 + sideRailZCenter, sideRailLen * 0.28 + sideRailZCenter];
  let ttIdx = 1;
  for (const dir of [-1, 1]) {
    for (const tz of ttZs) {
      const ttName = `TT_${ttIdx++}`;
      addPart(Solid.box(14, 6, 22, true, {
        name: ttName, ...brassMat, role: 'cots',
      }).translate(dir * (halfW - T - 7.3), ttY, tz), 'x', 'Hardware');
      ttSolidNames.push(ttName);
    }
  }

  // ── 8. REMOVABLE TOP (A_top) WITH TRUE 2D-BOOLEAN BOWL CUTOUTS ──
  const topY = caseH + GAP;
  const topCS = CrossSection.rect(topL, topD, true)
    .subtract(CrossSection.circle(cutoutR, 48).translate(-bowlCenterX, 0))
    .subtract(CrossSection.circle(cutoutR, 48).translate(bowlCenterX, 0));
  const topSolid = topCS.extrude(T)
    .translate(0, topY, 0)
    .withMeta({ name: 'A_top', color: sp.topColor, ...frameWoodMat });
  addPart(topSolid, 'x', 'Base & Top');

  // ── 9. TWO COTS STAINLESS STEEL BOWLS (BOWL_L, BOWL_R) ──
  const bowlBodyR = cutoutR - 1.8; // 1.8 mm radial drop-in clearance
  const bowlBotR = Math.max(25, bowlBodyR - 14);
  const bowlRimR = bowlDia * 0.5;
  const bowlDepth = Math.min(82, Math.max(48, caseH - gRailH - 18));
  const bowlWall = 2.2;
  const bowlTopY = topY + T + 0.2;
  const bowlProfile = [
    [0, -bowlDepth],
    [bowlBotR, -bowlDepth],
    [bowlBodyR, -1.8],
    [bowlRimR, -1.8],
    [bowlRimR, 2.0],
    [bowlBodyR - bowlWall, 2.0],
    [bowlBodyR - bowlWall, -1.8],
    [bowlBotR - bowlWall, -bowlDepth + bowlWall],
    [0, -bowlDepth + bowlWall],
  ];
  const makeBowl = (name, x) => CrossSection.from(bowlProfile).revolve(40, 360)
    .translate(x, bowlTopY, 0)
    .withMeta({ name, ...steelMat, role: 'cots' });

  addPart(makeBowl('BOWL_L', -bowlCenterX), 'none', 'COTS');
  addPart(makeBowl('BOWL_R', bowlCenterX), 'none', 'COTS');

  // ── 10. REAL STRUCTURAL & NDS POCKET-SCREW VERIFICATION (blood_stiff.wasm) ──
  const woodMat = Catalog.materials[sp.catalogKey];
  const fm = new FrameModel();
  const fx = halfW - fStileW * 0.5;
  const fz = frontZ;
  const bz = backRailZ;
  fm.addNode('nFLb', -fx, 0, fz).defSupport('nFLb', true, true, true, true, true, true);
  fm.addNode('nFRb', fx, 0, fz).defSupport('nFRb', true, true, true, true, true, true);
  fm.addNode('nBLb', -fx, 0, bz).defSupport('nBLb', true, true, true, true, true, true);
  fm.addNode('nBRb', fx, 0, bz).defSupport('nBRb', true, true, true, true, true, true);
  const topNodeY = caseH - hRailH * 0.5;
  fm.addNode('nFLt', -fx, topNodeY, fz);
  fm.addNode('nFRt', fx, topNodeY, fz);
  fm.addNode('nBLt', -fx, topNodeY, bz);
  fm.addNode('nBRt', fx, topNodeY, bz);

  fm.addMaterial('wood', sp.catalogKey);
  fm.addSection('stile', { b: T, h: fStileW, t: 0 });
  fm.addSection('rail', { b: T, h: hRailH, t: 0 });
  fm.addMember('F_L', 'nFLb', 'nFLt', 'wood', 'stile');
  fm.addMember('F_R', 'nFRb', 'nFRt', 'wood', 'stile');
  fm.addMember('C_L', 'nBLb', 'nBLt', 'wood', 'stile');
  fm.addMember('C_R', 'nBRb', 'nBRt', 'wood', 'stile');
  fm.addMember('H_front_top', 'nFLt', 'nFRt', 'wood', 'rail');
  fm.addMember('J_top', 'nBLt', 'nBRt', 'wood', 'rail');
  fm.addMember('E_L', 'nFLt', 'nBLt', 'wood', 'rail');
  fm.addMember('E_R', 'nFRt', 'nBRt', 'wood', 'rail');

  // Pinned face-frame pocket-screw joints carry vertical shear (top A bears directly on stiles F/B/C)
  const pinnedEnds = [false, false, false, false, true, true, false, false, false, false, true, true];
  fm.defReleases('H_front_top', pinnedEnds);
  fm.defReleases('J_top', pinnedEnds);
  // Two full bowls (~70 N) + moderate resting force shared across rails & stiles
  const wFront = -60 / Math.max(100, frontRailLen);
  const wBack = -55 / Math.max(100, backRailLen);
  fm.addMemberDistLoad('H_front_top', 'FY', wFront, wFront);
  fm.addMemberDistLoad('J_top', 'FY', wBack, wBack);
  const fea = fm.solve();
  const jointRes = fm.checkJoints(fea, [
    {
      label: 'H_front_top -> F_L (pocket)',
      member: 'H_front_top',
      end: 'i',
      connectedMember: 'F_L',
      type: 'pocket_screw',
      fastener: sp.screwKey,
      count: hasDoors ? 1 : 2,
      embedMm: Math.max(10, Math.min(20, T - 3)),
      woodMat: sp.catalogKey,
    },
    {
      label: 'J_top -> C_L (pocket)',
      member: 'J_top',
      end: 'i',
      connectedMember: 'C_L',
      type: 'pocket_screw',
      fastener: sp.screwKey,
      count: 2,
      embedMm: Math.max(10, Math.min(20, T - 3)),
      woodMat: sp.catalogKey,
    },
  ]);

  // ── 11. EXACT NOMINAL SHOP CUT LENGTHS & MASTER PART DIRECTORY ──
  // 3D solids use GAP=0.2mm for zero-touch BVH checks; cut lists use exact shop dimensions with zero rounding.
  const overallH = topY + T;
  const frontRailCutLen = caseW - 2 * fStileW;
  const sideRailCutLen = (caseD - T) - bStileW - cStileW;
  const backRailCutLen = caseW - 2 * T;
  const sidePanelCutH = caseH - gRailH - hRailH;
  const kDepthCut = caseD - 2 * T - PLY;
  const moldFrontCutLen = caseW + 2 * T;
  const moldSideCutLen = caseD + T;
  const dStileWDisp = hasDoors ? Math.min(1.5 * IN, doorW * 0.26) : 0;
  const dRailHDisp = hasDoors ? Math.min(1.5 * IN, doorH * 0.22) : 0;
  const dRailCutLen = hasDoors ? (doorW - 2 * dStileWDisp) : 0;
  const dPanCutH = hasDoors ? (doorH - 2 * dRailHDisp) : 0;
  const tDisp = fmtMm(T, units);
  const plyDisp = fmtMm(PLY, units);
  const panDisp = fmtMm(PAN_T, units);

  const partDirectory = {
    A: {
      key: 'A', name: 'Top Panel', group: 'Base & Top', qty: 1,
      dimsMm: { t: T, w: topD, l: topL }, dimsLabel: fmtDims3(T, topD, topL, units),
      material: sp.shortLabel, grainAxis: 'x', jointFixity: 'removable',
      solidNames: ['A_top'], stockSourceId: 'stk_1x10', cutLabels: ['[A] Top Panel', '[A] Top Glue-Up Strip'],
      stripsPerPart: 2,
      physicalSpec: {
        cutoutDiaMm: Math.round(cutoutDia * 100),
        bowlSpacingMm: Math.round(bowlCenterX * 200),
      },
      notes: `Edge-glue 1×10 + 1×6 strips to ${fmtMm(topD, units)} wide; cut two Ø ${fmtMm(cutoutDia, units)} holes centered ${fmtMm(bowlCenterX * 2, units)} apart.`,
    },
    B: {
      key: 'B', name: 'Side Stiles — Front', group: 'Sides', qty: 2,
      dimsMm: { t: T, w: bStileW, l: caseH }, dimsLabel: fmtDims3(T, bStileW, caseH, units),
      material: sp.shortLabel, grainAxis: 'y', jointFixity: 'glued',
      solidNames: ['B_L', 'B_R'], stockSourceId: 'stk_1x6', cutLabels: ['[B] Side Front Stiles'],
      notes: `${plyDisp} groove on inside edge for raised panel.`,
    },
    C: {
      key: 'C', name: 'Side Stiles — Back', group: 'Sides', qty: 2,
      dimsMm: { t: T, w: cStileW, l: caseH }, dimsLabel: fmtDims3(T, cStileW, caseH, units),
      material: sp.shortLabel, grainAxis: 'y', jointFixity: 'glued',
      solidNames: ['C_L', 'C_R'], stockSourceId: 'stk_1x6', cutLabels: ['[C] Side Back Stiles'],
      notes: `Back inside edge receives ${plyDisp} × 3/8" rabbet for cabinet back [O].`,
    },
    D: {
      key: 'D', name: 'Side Rails — Bottom', group: 'Sides', qty: 2,
      dimsMm: { t: T, w: gRailH, l: sideRailCutLen }, dimsLabel: fmtDims3(T, gRailH, sideRailCutLen, units),
      material: sp.shortLabel, grainAxis: 'z', jointFixity: 'glued',
      solidNames: ['D_L', 'D_R'], stockSourceId: 'stk_1x6', cutLabels: ['[D] Side Bottom Rails'],
      notes: 'Tongue on both ends mates into stiles [B]/[C].',
    },
    E: {
      key: 'E', name: 'Side Rails — Top', group: 'Sides', qty: 2,
      dimsMm: { t: T, w: hRailH, l: sideRailCutLen }, dimsLabel: fmtDims3(T, hRailH, sideRailCutLen, units),
      material: sp.shortLabel, grainAxis: 'z', jointFixity: 'glued',
      solidNames: ['E_L', 'E_R'], stockSourceId: 'stk_1x6', cutLabels: ['[E] Side Top Rails'],
      notes: 'Saw kerf 7/16" from top inner edge accepts tabletop fasteners.',
    },
    F: {
      key: 'F', name: 'Front Stiles', group: 'Carcase', qty: 2,
      dimsMm: { t: T, w: fStileW, l: caseH }, dimsLabel: fmtDims3(T, fStileW, caseH, units),
      material: sp.shortLabel, grainAxis: 'y', jointFixity: 'glued',
      solidNames: ['F_L', 'F_R'], stockSourceId: 'stk_1x6', cutLabels: ['[F] Front Stiles'],
      notes: 'Joined to side assemblies with two #20 biscuits per edge.',
    },
    G: {
      key: 'G', name: 'Front Rail — Bottom', group: 'Carcase', qty: 1,
      dimsMm: { t: T, w: gRailH, l: frontRailCutLen }, dimsLabel: fmtDims3(T, gRailH, frontRailCutLen, units),
      material: sp.shortLabel, grainAxis: 'x', jointFixity: 'pocket_screw',
      solidNames: ['G_front_bot'], stockSourceId: 'stk_1x6', cutLabels: ['[G] Front Bottom Rail'],
      notes: `2 pocket holes per end (${sp.screwLabel}). Hide bores on inside face!`,
    },
    H: {
      key: 'H', name: 'Front Rail — Top', group: 'Carcase', qty: 1,
      dimsMm: { t: T, w: hRailH, l: frontRailCutLen }, dimsLabel: fmtDims3(T, hRailH, frontRailCutLen, units),
      material: sp.shortLabel, grainAxis: 'x', jointFixity: 'pocket_screw',
      solidNames: ['H_front_top'], stockSourceId: 'stk_1x6', cutLabels: ['[H] Front Top Rail'],
      physicalSpec: { pocketHoleCount: hasDoors ? 1 : 2 },
      notes: `${hasDoors ? '1' : '2'} pocket hole(s) per end on hidden inside face.`,
    },
    I: {
      key: 'I', name: 'Side Raised Panels', group: 'Sides', qty: 2,
      dimsMm: { t: PAN_T, w: sideRailCutLen, l: sidePanelCutH }, dimsLabel: fmtDims3(PAN_T, sideRailCutLen, sidePanelCutH, units),
      material: sp.shortLabel, grainAxis: 'y', jointFixity: 'floating',
      solidNames: ['I_L', 'I_R'], stockSourceId: 'stk_1x10', cutLabels: ['[I] Side Raised Panels'],
      notes: `DO NOT GLUE — ${panDisp} thick panel floats 1/16" loose inside frame grooves for seasonal movement.`,
    },
    J: {
      key: 'J', name: 'Back Rails (Upper & Lower)', group: 'Carcase', qty: 2,
      dimsMm: { t: T, w: jRailH, l: backRailCutLen }, dimsLabel: fmtDims3(T, jRailH, backRailCutLen, units),
      material: sp.shortLabel, grainAxis: 'x', jointFixity: 'pocket_screw',
      solidNames: ['J_bot', 'J_top'], stockSourceId: 'stk_1x6', cutLabels: ['[J] Back Rails'],
      notes: 'Measure between glued side frames before final cut; 2 pocket holes per end.',
    },
    K: {
      key: 'K', name: 'Cabinet Bottom', group: 'Carcase', qty: 1,
      dimsMm: { t: PLY, w: kDepthCut, l: backRailCutLen }, dimsLabel: fmtDims3(PLY, kDepthCut, backRailCutLen, units),
      material: plyLabel, materialSpec: 'plywood', grainAxis: 'x', jointFixity: 'glued',
      solidNames: ['K_bottom'], stockSourceId: 'stk_ply', cutLabels: ['[K] Cabinet Bottom'],
      notes: 'Cut square to actual inside dimensions after carcase cure.',
    },
    O: {
      key: 'O', name: 'Cabinet Back', group: 'Carcase', qty: 1,
      dimsMm: { t: PLY, w: caseH, l: backRailCutLen }, dimsLabel: fmtDims3(PLY, caseH, backRailCutLen, units),
      material: plyLabel, materialSpec: 'plywood', grainAxis: 'y', jointFixity: 'fastened',
      solidNames: ['O_back'], stockSourceId: 'stk_ply', cutLabels: ['[O] Cabinet Back'],
      notes: 'Sits flush in back rabbet; helps lock cabinet dead square.',
    },
    PF: {
      key: 'PF', name: 'Arched Base Molding — Front', group: 'Base & Top', qty: 1,
      dimsMm: { t: T, w: moldH, l: moldFrontCutLen }, dimsLabel: fmtDims3(T, moldH, moldFrontCutLen, units),
      material: sp.shortLabel, grainAxis: 'x', jointFixity: 'fastened',
      solidNames: ['P_front'], stockSourceId: 'stk_1x4', cutLabels: ['[PF] Front Base Molding'],
      physicalSpec: { archRiseMm: Math.round(archRise * 100), miterDeg: 45 },
      notes: `45° miter BOTH ends (long-to-long ${fmtMm(moldFrontCutLen, units)}); ${fmtMm(archRise, units)} bottom arch curve; fasten from INSIDE.`,
    },
    PS: {
      key: 'PS', name: 'Arched Base Molding — Sides', group: 'Base & Top', qty: 2,
      dimsMm: { t: T, w: moldH, l: moldSideCutLen }, dimsLabel: fmtDims3(T, moldH, moldSideCutLen, units),
      material: sp.shortLabel, grainAxis: 'z', jointFixity: 'fastened',
      solidNames: ['P_left', 'P_right'], stockSourceId: 'stk_1x4', cutLabels: ['[PS] Side Base Molding'],
      physicalSpec: { archRiseMm: Math.round(archRise * 100), miterDeg: 45 },
      notes: `45° front miter, square rear cut (long point ${fmtMm(moldSideCutLen, units)}); ${fmtMm(archRise, units)} bottom arch curve; fasten from INSIDE.`,
    },
    TT: {
      key: 'TT', name: 'Tabletop Fasteners (Z-Clips)', group: 'Hardware', qty: 4,
      dimsMm: { t: 6, w: 14, l: 22 }, dimsLabel: '4× Fig-8 / Z-clip',
      material: 'Brass Hardware', grainAxis: 'none', jointFixity: 'slotted_expansion',
      solidNames: ttSolidNames, stockSourceId: 'cots_hw', cutLabels: [],
      notes: 'Allows solid wood top [A] to expand/contract seasonally across its grain.',
    },
    BW: {
      key: 'BW', name: 'Stainless Food & Water Bowls', group: 'COTS', qty: 2,
      dimsMm: { t: bowlDepth, w: bowlDia, l: bowlDia }, dimsLabel: `Ø ${fmtMm(bowlDia, units)} × ${fmtMm(bowlDepth, units)} deep`,
      material: 'Stainless Steel', grainAxis: 'none', jointFixity: 'removable',
      solidNames: ['BOWL_L', 'BOWL_R'], stockSourceId: 'cots_bowls', cutLabels: [],
      physicalSpec: { bowlDiaMm: Math.round(bowlDia * 100), bowlLipMm: Math.round(bowlLip * 100) },
      notes: 'Measure real rim outer dia and lip width BEFORE cutting top holes.',
    },
  };

  if (hasDoors) {
    partDirectory.L = {
      key: 'L', name: 'Door Stiles', group: 'Doors', qty: 4,
      dimsMm: { t: T, w: dStileWDisp, l: doorH }, dimsLabel: fmtDims3(T, dStileWDisp, doorH, units),
      material: sp.shortLabel, grainAxis: 'y', jointFixity: 'glued',
      solidNames: ['L_L1', 'L_L2', 'L_R1', 'L_R2'], stockSourceId: 'stk_1x4', cutLabels: ['[L] Door Stiles'],
      notes: 'Ease edges with 1/4" round-over bit after glue-up.',
    };
    partDirectory.M = {
      key: 'M', name: 'Door Rails (w/ Cove Pull)', group: 'Doors', qty: 4,
      dimsMm: { t: T, w: dRailHDisp, l: dRailCutLen }, dimsLabel: fmtDims3(T, dRailHDisp, dRailCutLen, units),
      material: sp.shortLabel, grainAxis: 'x', jointFixity: 'glued',
      solidNames: ['M_L_bot', 'M_L_top', 'M_R_bot', 'M_R_top'], stockSourceId: 'stk_1x4', cutLabels: ['[M] Door Rails'],
      notes: 'Rout 2" long × 5/16" deep 3/8" cove on top inside corner for finger pull.',
    };
    partDirectory.N = {
      key: 'N', name: 'Door Raised Panels', group: 'Doors', qty: 2,
      dimsMm: { t: PAN_T, w: dRailCutLen, l: dPanCutH }, dimsLabel: fmtDims3(PAN_T, dRailCutLen, dPanCutH, units),
      material: sp.shortLabel, grainAxis: 'y', jointFixity: 'floating',
      solidNames: ['N_L', 'N_R'], stockSourceId: 'stk_1x10', cutLabels: ['[N] Door Panels'],
      notes: `${panDisp} thick; pre-finish before assembly; float loose inside grooves.`,
    };
    partDirectory.HG = {
      key: 'HG', name: 'Butt Hinges (1/4" Overlay)', group: 'Hardware', qty: 4,
      dimsMm: { t: 6, w: 6, l: 42 }, dimsLabel: '2 pair (4 hinges)',
      material: 'Brass Hardware', grainAxis: 'none', jointFixity: 'fastened',
      solidNames: ['HINGE_L1', 'HINGE_L2', 'HINGE_R1', 'HINGE_R2'], stockSourceId: 'cots_hw', cutLabels: [],
      notes: 'Drive 1 screw per hinge first until 3/32" center gap looks dead even.',
    };
  }

  // ── 12. 1D LUMBER CUT-LIST & 2D SHEET NEST (derived 1:1 from partDirectory, zero rounding!) ──
  const lumberCuts = [
    { label: '[A] Top Panel', length: partDirectory.A.dimsMm.l, section: '1x10', qty: partDirectory.A.qty },
    { label: '[A] Top Glue-Up Strip', length: partDirectory.A.dimsMm.l, section: '1x6', qty: partDirectory.A.qty },
    { label: '[F] Front Stiles', length: partDirectory.F.dimsMm.l, section: '1x6', qty: partDirectory.F.qty },
    { label: '[G] Front Bottom Rail', length: partDirectory.G.dimsMm.l, section: '1x6', qty: partDirectory.G.qty },
    { label: '[H] Front Top Rail', length: partDirectory.H.dimsMm.l, section: '1x6', qty: partDirectory.H.qty },
    { label: '[B] Side Front Stiles', length: partDirectory.B.dimsMm.l, section: '1x6', qty: partDirectory.B.qty },
    { label: '[C] Side Back Stiles', length: partDirectory.C.dimsMm.l, section: '1x6', qty: partDirectory.C.qty },
    { label: '[D] Side Bottom Rails', length: partDirectory.D.dimsMm.l, section: '1x6', qty: partDirectory.D.qty },
    { label: '[E] Side Top Rails', length: partDirectory.E.dimsMm.l, section: '1x6', qty: partDirectory.E.qty },
    { label: '[I] Side Raised Panels', length: partDirectory.I.dimsMm.l, section: '1x10', qty: partDirectory.I.qty },
    { label: '[J] Back Rails', length: partDirectory.J.dimsMm.l, section: '1x6', qty: partDirectory.J.qty },
    { label: '[PF] Front Base Molding', length: partDirectory.PF.dimsMm.l, section: '1x4', qty: partDirectory.PF.qty },
    { label: '[PS] Side Base Molding', length: partDirectory.PS.dimsMm.l, section: '1x4', qty: partDirectory.PS.qty },
  ];
  if (hasDoors) {
    lumberCuts.push(
      { label: '[L] Door Stiles', length: partDirectory.L.dimsMm.l, section: '1x4', qty: partDirectory.L.qty },
      { label: '[M] Door Rails', length: partDirectory.M.dimsMm.l, section: '1x4', qty: partDirectory.M.qty },
      { label: '[N] Door Panels', length: partDirectory.N.dimsMm.l, section: '1x10', qty: partDirectory.N.qty },
    );
  }
  const cutsBySecRaw = {};
  const expandedCuts = [];
  for (const c of lumberCuts) {
    if (!cutsBySecRaw[c.section]) cutsBySecRaw[c.section] = [];
    for (let i = 0; i < c.qty; i++) {
      const item = { label: c.label, length: c.length, section: c.section, miterStart: 0, miterEnd: 0 };
      cutsBySecRaw[c.section].push(item);
      expandedCuts.push(item);
    }
  }
  const stockLenForSec = (items) => (Math.max(...items.map((x) => x.length)) > 2400 ? 3048 : 2438.4);
  const cutListsBySection = {};
  for (const [sec, items] of Object.entries(cutsBySecRaw)) {
    cutListsBySection[sec] = optimizeCutList(items, stockLenForSec(items), 3.175, { endTrim: 25.4 });
  }
  const has10ftStock = expandedCuts.some((x) => x.length > 2400);
  const cutList = optimizeCutList(expandedCuts, has10ftStock ? 3048 : 2438.4, 3.175, { endTrim: 25.4 });
  const cutListSvg = renderCutListSVG({ cutListsBySection }, {
    title: `Dog Feeding Station — ${has10ftStock ? '8–10 ft' : '8 ft'} ${sp.shortLabel} Cut-List (1" end trim)`,
    units,
    fractionDenom: 32,
    theme: 'dark',
  });

  const sheetParts = [
    { name: `[O] Cabinet Back (${plyDisp} Ply)`, width: partDirectory.O.dimsMm.l, height: partDirectory.O.dimsMm.w, qty: partDirectory.O.qty },
    { name: `[K] Cabinet Bottom (${plyDisp} Ply)`, width: partDirectory.K.dimsMm.l, height: partDirectory.K.dimsMm.w, qty: partDirectory.K.qty },
  ];
  const sheetNest = nestSheets(sheetParts, 1219.2, 1219.2, { kerf: 3.175 });
  const sheetNestSvg = renderSheetNestSVG(sheetNest, {
    title: `${plyDisp} Plywood Half-Sheet Nest (4' × 4')`,
    units,
    fractionDenom: 32,
    theme: 'dark',
  });

  const templateSvg = buildTemplateSvg({ bowlDiaMm: bowlDia, cutoutDiaMm: cutoutDia, units, hasDoors });

  // ── 13. DYNAMIC 15-STEP BUILD PLAN (Minwax Advanced PDF craft flow) ──
  const pocketTraj = [
    { from: [-halfW + fStileW + 58, gRailH * 0.35 + 16, frontZ - T * 0.5 - 64], to: [-halfW + fStileW - 14, gRailH * 0.35, frontZ], color: '#38bdf8', label: 'Pocket screw' },
    { from: [-halfW + fStileW + 58, gRailH * 0.72 + 16, frontZ - T * 0.5 - 64], to: [-halfW + fStileW - 14, gRailH * 0.72, frontZ], color: '#38bdf8' },
    { from: [halfW - fStileW - 58, gRailH * 0.35 + 16, frontZ - T * 0.5 - 64], to: [halfW - fStileW + 14, gRailH * 0.35, frontZ], color: '#38bdf8' },
    { from: [halfW - fStileW - 58, gRailH * 0.72 + 16, frontZ - T * 0.5 - 64], to: [halfW - fStileW + 14, gRailH * 0.72, frontZ], color: '#38bdf8' },
    { from: [-halfW + fStileW + 56, caseH - hRailH * 0.5 + 14, frontZ - T * 0.5 - 64], to: [-halfW + fStileW - 14, caseH - hRailH * 0.5, frontZ], color: '#38bdf8' },
    { from: [halfW - fStileW - 56, caseH - hRailH * 0.5 + 14, frontZ - T * 0.5 - 64], to: [halfW - fStileW + 14, caseH - hRailH * 0.5, frontZ], color: '#38bdf8' },
  ];
  const biscuitTraj = [
    { from: [-halfW + T * 0.5, caseH * 0.22, frontZ - 58], to: [-halfW + T * 0.5, caseH * 0.22, frontZ + 4], color: '#34d399', label: '#20 Biscuit' },
    { from: [-halfW + T * 0.5, caseH * 0.78, frontZ - 58], to: [-halfW + T * 0.5, caseH * 0.78, frontZ + 4], color: '#34d399' },
    { from: [halfW - T * 0.5, caseH * 0.22, frontZ - 58], to: [halfW - T * 0.5, caseH * 0.22, frontZ + 4], color: '#34d399' },
    { from: [halfW - T * 0.5, caseH * 0.78, frontZ - 58], to: [halfW - T * 0.5, caseH * 0.78, frontZ + 4], color: '#34d399' },
  ];
  const moldScrewTraj = [
    { from: [-caseW * 0.28, moldH * 0.5, halfD - 64], to: [-caseW * 0.28, moldH * 0.5, halfD + 22], color: '#f59e0b', label: '#8 × 1-1/4" from inside' },
    { from: [caseW * 0.28, moldH * 0.5, halfD - 64], to: [caseW * 0.28, moldH * 0.5, halfD + 22], color: '#f59e0b' },
    { from: [-halfW + 64, moldH * 0.5, 0], to: [-halfW - 22, moldH * 0.5, 0], color: '#f59e0b' },
    { from: [halfW - 64, moldH * 0.5, 0], to: [halfW + 22, moldH * 0.5, 0], color: '#f59e0b' },
  ];
  const steps = [
    {
      id: 'buy_measure_bowls',
      phase: 'buy_cots',
      title: 'Buy Bowls & Verify Real Dimensions',
      summary: `Measure your real bowl rim (Ø ${fmtMm(bowlDia, units)}) and lip width (${fmtMm(bowlLip, units)}) before making a single saw cut.`,
      instructions: [
        `Buy two matching stainless bowls (target outer rim Ø ${fmtMm(bowlDia, units)}).`,
        `Measure maximum rim diameter and subtract 2× lip width: ${fmtMm(bowlDia, units)} − 2×${fmtMm(bowlLip, units)} = Ø ${fmtMm(cutoutDia, units)} cutout.`,
        'If your bowls differ, slide or type exact fractions in Customize right now — every board, cut-list, and template updates live.',
      ],
      activePartKeys: ['BW'],
      activeSolids: ['BOWL_L', 'BOWL_R'],
      builtSolids: ['BOWL_L', 'BOWL_R'],
      physicalSpec: { bowlDiaMm: Math.round(bowlDia * 100), bowlLipMm: Math.round(bowlLip * 100) },
      approachVectors: { BOWL_L: [0, 120, 0], BOWL_R: [0, 120, 0] },
      toolsUsed: ['Tape measure / calipers', 'Pencil'],
      fastenersUsed: [],
      tip: 'Measure below the rolled lip too — that inside diameter sets your actual jigsaw cut line.',
      videoDurationSec: 2.8,
      camera: { yawDeg: 28, pitchDeg: 34, distScale: 0.95, focus: [0, topY, 0] },
    },
    {
      id: 'glue_top_blank',
      phase: 'mill_cut',
      title: 'Edge-Glue & Flatten Top Blank [A]',
      summary: `Glue up a flat ${fmtMm(topD, units)} × ${fmtMm(topL, units)} blank for removable top [A].`,
      instructions: [
        `Mill ${tDisp} ${sp.shortLabel} stock flat and straight; edge-glue strips slightly wider than ${fmtMm(topD, units)}.`,
        'Alternate clamp bars above and below the blank to keep it dead flat.',
        'Scrape semi-cured glue squeeze-out after 20 min, cure 4 hrs, then rip/crosscut square (check diagonals match!).',
      ],
      activePartKeys: ['A'],
      activeSolids: ['A_top'],
      builtSolids: ['A_top'],
      approachVectors: { A_top: [0, 110, 0] },
      toolsUsed: ['Table saw', 'Bar clamps', 'Paint scraper'],
      fastenersUsed: [],
      tip: 'Keep the bowl holes un-cut until Step 13 so you can sand and ease the outer top cleanly first.',
      videoDurationSec: 2.6,
      camera: { yawDeg: 36, pitchDeg: 32, distScale: 0.98, focus: [0, topY, 0] },
    },
    {
      id: 'machine_side_joinery',
      phase: 'machine_joinery',
      title: 'Cut Side Frame Stiles & Rails [B–E]',
      summary: `Mill matching left & right rail-and-stile frames with centered ${plyDisp} panel grooves.`,
      instructions: [
        `Cut front stiles [B] (${fmtMm(caseH, units)}), back stiles [C] (${fmtMm(caseH, units)}), and rails [D, E] (${fmtMm(sideRailCutLen, units)}).`,
        'Rout matching tongue-and-groove joints across all 8 frame parts (test fit on scrap first!).',
        'IMPORTANT: Mark INSIDE/TOP faces clearly — [B] is 1-1/4" wide (front) and [C] is 2" wide (back). Build a mirrored LEFT and RIGHT pair.',
      ],
      activePartKeys: ['B', 'C', 'D', 'E'],
      activeSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R'],
      builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R'],
      approachVectors: {
        B_L: [-90, 0, 80], C_L: [-90, 0, -80], D_L: [-90, -50, 0], E_L: [-90, 50, 0],
        B_R: [90, 0, 80], C_R: [90, 0, -80], D_R: [90, -50, 0], E_R: [90, 50, 0],
      },
      toolsUsed: ['Table saw', 'Miter saw', 'Router table (T&G bit)'],
      fastenersUsed: [],
      tip: 'Always double-check you have ONE left and ONE right side frame before reaching for glue.',
      videoDurationSec: 3.0,
      camera: { yawDeg: 52, pitchDeg: 20, distScale: 1.05, focus: [0, caseH * 0.5, 0] },
    },
    {
      id: 'pre_finish_side_panels',
      phase: 'pre_finish',
      title: 'Shape & Pre-Finish Side Panels [I]',
      summary: 'Sand and stain raised side panels BEFORE glue-up so seasonal shrinkage never reveals raw wood.',
      instructions: [
        `Plane/resaw panels [I] to ${panDisp} thick and bevel edges to fit snugly into the ${plyDisp} grooves.`,
        'Size panel width 1/8" narrower than rail shoulder span for seasonal cross-grain expansion.',
        'Sand 120 → 220 grit and apply stain/pre-conditioner to panel fields NOW (leave glue tenons bare!).',
      ],
      activePartKeys: ['I'],
      activeSolids: ['I_L', 'I_R'],
      builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R'],
      approachVectors: { I_L: [-120, 40, 0], I_R: [120, 40, 0] },
      toolsUsed: ['Router table / raised-panel bit', 'Orbital sander (120/220)', 'Tack cloth'],
      fastenersUsed: [],
      tip: 'NEVER glue the floating panel inside the grooves — glue only the rail tenons into the stiles.',
      safety: sp.finishNote,
      videoDurationSec: 3.0,
      camera: { yawDeg: 66, pitchDeg: 20, distScale: 0.96, focus: [0, caseH * 0.5, 0] },
    },
    {
      id: 'pocket_hole_front_frame',
      phase: 'subassembly',
      title: 'Build Pocket-Hole Front Frame [F, G, H]',
      summary: `Assemble face frame with hidden ${sp.screwLabel} on the inside face.`,
      instructions: [
        `Cut stiles [F] (${fmtMm(caseH, units)}) and rails [G, H] (${fmtMm(frontRailCutLen, units)}).`,
        `Bore 2 pocket holes per end of bottom rail [G] and ${hasDoors ? '1' : '2'} per end of top rail [H] on the BACK (inside) face.`,
        `Clamp dead flush on a flat workbench and drive ${sp.screwLengthNote} — keep speed low to avoid stripping.`,
      ],
      activePartKeys: ['F', 'G', 'H'],
      activeSolids: ['F_L', 'F_R', 'G_front_bot', 'H_front_top'],
      builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R', 'F_L', 'F_R', 'G_front_bot', 'H_front_top'],
      approachVectors: { F_L: [-80, 0, 120], F_R: [80, 0, 120], G_front_bot: [0, -60, 120], H_front_top: [0, 60, 120] },
      trajectories: pocketTraj,
      fastenerLine: `${hasDoors ? 6 : 8}× ${sp.screwLengthNote} · NDS SF ${(jointRes.summary?.minJointSF ?? 0).toFixed(1)}×`,
      toolsUsed: ['Pocket-hole jig', 'Drill w/ SQ2 driver', 'Face-frame clamps'],
      fastenersUsed: [{ qty: hasDoors ? 6 : 8, spec: sp.screwLengthNote, joint: '[G, H] → [F]' }],
      tip: `Because you chose ${sp.shortLabel}, use ${sp.kind === 'hardwood' ? 'FINE thread (#7)' : 'COARSE thread (#8)'} pocket screws.`,
      videoDurationSec: 3.4,
      camera: { yawDeg: 148, pitchDeg: 18, distScale: 0.92, focus: [0, caseH * 0.48, frontZ] },
    },
    {
      id: 'kerf_and_biscuits',
      phase: 'machine_joinery',
      title: 'Cut Fastener Kerfs, Rabbets & Biscuits',
      summary: `Machine 7/16" tabletop-fastener kerf inside [E], rear rabbet in [C] (${plyDisp}), and #20 biscuit slots.`,
      instructions: [
        'On the table saw, cut a 1/8" kerf 7/16" down from the top inner edge of side top rails [E] for the figure-8/Z-clips.',
        `Cut a ${plyDisp} wide × 3/8" deep rabbet on the back inside edge of rear side stiles [C] to receive back panel [O].`,
        'Cut two #20 biscuit slots on the front edge of [B] and matching back face of [F] (2" from top & bottom).',
      ],
      activePartKeys: ['E', 'C', 'B', 'F'],
      activeSolids: ['E_L', 'E_R', 'C_L', 'C_R', 'B_L', 'B_R', 'F_L', 'F_R'],
      builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R', 'F_L', 'F_R', 'G_front_bot', 'H_front_top'],
      physicalSpec: { rabbetWidthMm: Math.round(PLY * 100) },
      trajectories: biscuitTraj,
      fastenerLine: '4× #20 biscuits align sides [B] flush to face frame [F]',
      toolsUsed: ['Table saw', 'Biscuit joiner', 'Featherboard'],
      fastenersUsed: [{ qty: 4, spec: '#20 hardwood biscuits', joint: '[B] ↔ [F]' }],
      tip: 'Measure your actual Z-clip offset and add 1/16" so the clip pulls the top tight without bottoming out.',
      videoDurationSec: 2.8,
      camera: { yawDeg: 44, pitchDeg: 26, distScale: 0.94, focus: [0, caseH * 0.72, 0] },
    },
    {
      id: 'glue_carcase_sides',
      phase: 'carcase',
      title: 'Glue Sides to Front Frame & Check Square',
      summary: 'Mate left/right side panels to face frame [F] with #20 biscuits and clamp 90° square.',
      instructions: [
        'Glue and clamp both side assemblies onto front frame [F] with biscuits aligned.',
        'Check corners with a framing square and measure diagonals end-to-end before leaving to cure.',
        'Wipe wet glue squeeze-out IMMEDIATELY with a water-soaked cloth — dried glue seals pores and blocks stain.',
      ],
      activePartKeys: ['B', 'C', 'D', 'E', 'F'],
      activeSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'F_L', 'F_R'],
      builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R', 'F_L', 'F_R', 'G_front_bot', 'H_front_top'],
      approachVectors: {
        B_L: [-90, 0, 0], C_L: [-90, 0, 0], D_L: [-90, 0, 0], E_L: [-90, 0, 0], I_L: [-90, 0, 0],
        B_R: [90, 0, 0], C_R: [90, 0, 0], D_R: [90, 0, 0], E_R: [90, 0, 0], I_R: [90, 0, 0],
      },
      toolsUsed: ['Bar / parallel clamps', 'Adjustable square', 'Wet rag'],
      fastenersUsed: [],
      tip: 'Use a wet — not merely damp — rag so water dilutes glue squeeze-out out of open wood fibers.',
      videoDurationSec: 2.8,
      camera: { yawDeg: 38, pitchDeg: 24, distScale: 1.04, focus: [0, caseH * 0.5, 0] },
    },
    {
      id: 'measure_install_back_rails',
      phase: 'carcase',
      title: 'Measure-to-Fit & Install Back Rails [J]',
      summary: 'Measure actual span inside cured sides before cutting and pocket-screwing upper & lower back rails.',
      instructions: [
        `Measure side-to-side between inner faces (target ${fmtMm(backRailCutLen, units)}) and crosscut both rails [J] to match.`,
        'Bore 2 pocket holes per end facing inward/rearward and drive screws into back stiles [C].',
      ],
      activePartKeys: ['J'],
      activeSolids: ['J_bot', 'J_top'],
      builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R', 'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top'],
      approachVectors: { J_bot: [0, -30, -140], J_top: [0, 30, -140] },
      trajectories: [
        { from: [-halfW + T + 28, jRailH * 0.5, backRailZ + 28], to: [-halfW + T - 12, jRailH * 0.5, backRailZ], color: '#38bdf8', label: 'Pocket screw' },
        { from: [halfW - T - 28, caseH - jRailH * 0.5, backRailZ + 28], to: [halfW - T + 12, caseH - jRailH * 0.5, backRailZ], color: '#38bdf8' },
      ],
      fastenerLine: `8× ${sp.screwLengthNote} into rear stiles [C]`,
      toolsUsed: ['Tape measure', 'Miter saw', 'Pocket-hole jig'],
      fastenersUsed: [{ qty: 8, spec: sp.screwLengthNote, joint: '[J] → [C]' }],
      tip: 'Measure-to-fit here guarantees a tight, twist-free carcase even if your glue-up shifted 1/32".',
      videoDurationSec: 2.8,
      camera: { yawDeg: 146, pitchDeg: 24, distScale: 1.0, focus: [0, caseH * 0.5, -halfD * 0.5] },
    },
    {
      id: 'miter_base_molding',
      phase: 'subassembly',
      title: 'Miter, Arch & Attach Base Molding [PF, PS]',
      summary: `Test-fit 45° front corner miters using ${tDisp} scrap spacer blocks; fasten silently from inside.`,
      instructions: [
        `Cut 1 front piece [PF] (${fmtMm(moldFrontCutLen, units)}, 45° both ends) and 2 side pieces [PS] (${fmtMm(moldSideCutLen, units)}, 45° front / square rear).`,
        `Ease the top outer edge with a 1/4" round-over bit, and cut the ${fmtMm(archRise, units)} bottom arch curve.`,
        `Set two ${tDisp} scrap spacer blocks flush on the front rail to position molding evenly while fine-tuning both 45° miters.`,
        'Clamp tight and drive #8 × 1-1/4" wood screws from INSIDE the cabinet so zero screw heads show outside!',
      ],
      activePartKeys: ['PF', 'PS'],
      activeSolids: ['P_front', 'P_left', 'P_right'],
      builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R', 'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top', 'P_front', 'P_left', 'P_right'],
      physicalSpec: { archRiseMm: Math.round(archRise * 100) },
      approachVectors: { P_front: [0, 0, 120], P_left: [-120, 0, 0], P_right: [120, 0, 0] },
      trajectories: moldScrewTraj,
      spacerGuides: [
        { pos: [-caseW * 0.3, moldH * 0.5, halfD + GAP * 0.5 + T * 0.5], size: [T, T, T], label: `${tDisp} spacer` },
        { pos: [caseW * 0.3, moldH * 0.5, halfD + GAP * 0.5 + T * 0.5], size: [T, T, T], label: `${tDisp} spacer` },
      ],
      fastenerLine: '8× #8 × 1-1/4" flathead screws driven from INSIDE carcase',
      toolsUsed: ['Miter saw', 'Jigsaw / bandsaw', 'Router (1/4" round-over)', 'Clamps'],
      fastenersUsed: [{ qty: 8, spec: '#8 × 1-1/4" wood screws', joint: '[G, D] → [PF, PS] (inside)' }],
      tip: 'Flex a thin strip of hardboard between layout marks (2" from ends, 1/2" up at center) to draw a smooth arch.',
      videoDurationSec: 3.4,
      camera: { yawDeg: 32, pitchDeg: 16, distScale: 0.98, focus: [0, moldH * 0.7, halfD * 0.4] },
    },
  ];

  if (hasDoors) {
    steps.push(
      {
        id: 'build_doors_cove_pull',
        phase: 'subassembly',
        title: 'Build Frame-and-Panel Doors [L, M, N]',
        summary: 'Assemble raised-panel doors, ease edges, and rout the 2" integrated cove finger-pull.',
        instructions: [
          `Build 2 identical doors (${fmtMm(doorW, units)} W × ${fmtMm(doorH, units)} H) from stiles [L], rails [M], and pre-finished floating panels [N].`,
          'Ease front door perimeters with a 1/4" round-over bit.',
          'Install a 3/8" cove bit (5/16" deep) and rout a 2" finger pull along the top-inside corner of each door.',
        ],
        activePartKeys: ['L', 'M', 'N'],
        activeSolids: ['L_L1', 'L_L2', 'M_L_bot', 'M_L_top', 'N_L', 'L_R1', 'L_R2', 'M_R_bot', 'M_R_top', 'N_R'],
        builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R', 'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top', 'P_front', 'P_left', 'P_right', 'L_L1', 'L_L2', 'M_L_bot', 'M_L_top', 'N_L', 'L_R1', 'L_R2', 'M_R_bot', 'M_R_top', 'N_R'],
        approachVectors: {
          L_L1: [-40, 0, 140], L_L2: [-15, 0, 140], M_L_bot: [-28, -30, 140], M_L_top: [-28, 30, 140], N_L: [-28, 0, 160],
          L_R1: [40, 0, 140], L_R2: [15, 0, 140], M_R_bot: [28, -30, 140], M_R_top: [28, 30, 140], N_R: [28, 0, 160],
        },
        toolsUsed: ['Router table (3/8" cove & 1/4" round-over)', 'Clamps', 'Orbital sander'],
        fastenersUsed: [],
        tip: 'Pre-finish panel [N] before clamping door frames; see Cuts & Templates for the cove pull profile.',
        videoDurationSec: 3.0,
        camera: { yawDeg: 18, pitchDeg: 18, distScale: 0.96, focus: [0, (doorY0 + doorY1) * 0.5, doorZ] },
      },
      {
        id: 'hang_align_doors',
        phase: 'hardware',
        title: 'Mount Hinges & Align 3/32" Center Gap',
        summary: 'Use the one-screw alignment trick and a 3/32" scrap spacer so both doors swing effortlessly.',
        instructions: [
          'Mount 2 pair of brass butt hinges flush on the outer edge of each door (pre-drill pilot holes).',
          'Mark the 1/4" overlay on face frame [F] and secure the first door with just ONE screw per hinge.',
          'Slip a 3/32" spacer between doors, align the second door with ONE screw per hinge, verify swing & gap, then drive all remaining screws.',
        ],
        activePartKeys: ['HG'],
        activeSolids: ['HINGE_L1', 'HINGE_L2', 'HINGE_R1', 'HINGE_R2'],
        builtSolids: ['B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R', 'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top', 'P_front', 'P_left', 'P_right', 'L_L1', 'L_L2', 'M_L_bot', 'M_L_top', 'N_L', 'L_R1', 'L_R2', 'M_R_bot', 'M_R_top', 'N_R', 'HINGE_L1', 'HINGE_L2', 'HINGE_R1', 'HINGE_R2'],
        spacerGuides: [
          { pos: [0, (doorY0 + doorY1) * 0.5, doorZ], size: [doorGap, doorH * 0.85, T + 8], label: '3/32" gap shim' },
        ],
        testDoorSwing: true,
        fastenerLine: '2 pair overlay butt hinges · One screw first for easy micro-adjustment!',
        toolsUsed: ['Self-centering Vix bit / drill', 'Screwdriver', '3/32" spacer'],
        fastenersUsed: [{ qty: 4, spec: 'Overlay butt hinges w/ #6 screws', joint: '[L] ↔ [F]' }],
        tip: 'Remove the doors temporarily before staining/topcoating for flawless coverage behind the hinges.',
        videoDurationSec: 3.4,
        camera: { yawDeg: 26, pitchDeg: 24, distScale: 1.16, focus: [0, (doorY0 + doorY1) * 0.5, doorZ] },
      },
    );
  }

  steps.push(
    {
      id: 'install_bottom_and_back',
      phase: 'carcase',
      title: `Fit ${plyDisp} Plywood Bottom [K] & Back [O]`,
      summary: 'Drop in the storage floor and fasten the recessed back panel to lock cabinet square.',
      instructions: [
        `Cut cabinet bottom [K] (${fmtMm(backRailCutLen, units)} × ${fmtMm(kDepthCut, units)}) from ${plyDisp} plywood and set flush onto bottom rails.`,
        `Cut back [O] (${fmtMm(backRailCutLen, units)} × ${fmtMm(caseH, units)}) to nest cleanly in the rear rabbets and fasten.`,
      ],
      activePartKeys: ['K', 'O'],
      activeSolids: ['K_bottom', 'O_back'],
      builtSolids: [...new Set([
        'B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R',
        'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top',
        'P_front', 'P_left', 'P_right', ...doorSolidNames, 'K_bottom', 'O_back',
      ])],
      approachVectors: { K_bottom: [0, 140, 0], O_back: [0, 0, -140] },
      toolsUsed: ['Circular saw / table saw', 'Brad nailer or drill'],
      fastenersUsed: [{ qty: 10, spec: '3/4" brads or #6 pan screws', joint: '[O] → [C, J]' }],
      tip: 'Measure diagonals one last time while pinning back [O] — a square back keeps doors aligned forever.',
      videoDurationSec: 2.8,
      camera: { yawDeg: 144, pitchDeg: 28, distScale: 1.06, focus: [0, caseH * 0.45, -halfD * 0.5] },
    },
    {
      id: 'cut_bowl_openings',
      phase: 'machine_joinery',
      title: 'Cut Equal-Spaced Bowl Holes in Top [A]',
      summary: `Use the 1:1 printable template to mark Ø ${fmtMm(cutoutDia, units)} openings spaced ${fmtMm(bowlGap_in * IN, units)} apart.`,
      instructions: [
        'Round top [A] outer edges with a 1/4" round-over bit (leave the back-bottom corner crisp).',
        `Lay out bowl centers equal-spaced: (Length − 2×${fmtMm(cutoutDia, units)}) ÷ 3 = ${fmtMm(bowlGap_in * IN, units)} margin.`,
        'Drill a 3/8" starter hole inside each circle, cut slowly with a jigsaw, and drum-sand edges smooth.',
      ],
      activePartKeys: ['A'],
      activeSolids: ['A_top'],
      builtSolids: [...new Set([
        'B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R',
        'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top',
        'P_front', 'P_left', 'P_right', ...doorSolidNames, 'K_bottom', 'O_back', 'A_top',
      ])],
      physicalSpec: { cutoutDiaMm: Math.round(cutoutDia * 100), bowlSpacingMm: Math.round(bowlCenterX * 200) },
      approachVectors: { A_top: [0, 120, 0] },
      toolsUsed: ['Compass or 1:1 Studio Template', 'Jigsaw', '1/4" round-over bit', 'Drum sander'],
      fastenersUsed: [],
      tip: 'Grab the 1:1 SVG under Cuts & Templates and measure the 1" square with a ruler before cutting!',
      videoDurationSec: 3.0,
      camera: { yawDeg: 22, pitchDeg: 48, distScale: 1.02, focus: [0, topY, 0] },
    },
    {
      id: 'sand_stain_seal',
      phase: 'finish',
      title: 'Sand, Stain & Waterproof Seal (Spar Urethane)',
      summary: 'Apply 2 coats of water-resistant spar urethane so spilled water and slobber wipe clean.',
      instructions: [
        'Finish-sand all accessible surfaces with 220-grit paper following the grain; vacuum & wipe with lint-free cloth.',
        sp.finishNote,
        'Apply stain with grain (wipe excess after 5–15 min; let dry 24 hrs), then apply 2 thin coats of spar urethane, sanding lightly with 220-grit between coats. Cure several days.',
      ],
      activePartKeys: ['A', 'PF', 'PS'],
      activeSolids: ['A_top', 'P_front', 'P_left', 'P_right'],
      builtSolids: [...new Set([
        'B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R',
        'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top',
        'P_front', 'P_left', 'P_right', ...doorSolidNames, 'K_bottom', 'O_back', 'A_top',
      ])],
      toolsUsed: ['220-grit sandpaper', 'Natural-bristle brush', 'Lint-free rags', 'Respirator & gloves'],
      fastenersUsed: [],
      safety: 'DANGER: Oil-soaked rags & steel wool can spontaneously combust. Place immediately in a sealed, water-filled metal container!',
      videoDurationSec: 2.8,
      camera: { yawDeg: 38, pitchDeg: 26, distScale: 1.04, focus: [0, caseH * 0.55, 0] },
    },
    {
      id: 'attach_top_and_bowls',
      phase: 'final_assembly',
      title: 'Attach Removable Top [TT] & Drop Bowls [BW]',
      summary: 'Flip upside down to secure tabletop fasteners in the 7/16" kerfs, then drop stainless bowls into place.',
      instructions: [
        'Lay finished top [A] upside down on a blanket and set cabinet upside down centered on top.',
        'Slip the 4 brass tabletop fasteners [TT] into the 7/16" kerfs inside side top rails [E] and drive short pan screws into [A].',
        'Flip upright, reinstall doors if removed, and drop in both stainless steel bowls!',
      ],
      activePartKeys: ['TT', 'BW'],
      activeSolids: [...ttSolidNames, 'BOWL_L', 'BOWL_R'],
      builtSolids: [...new Set([
        'B_L', 'C_L', 'D_L', 'E_L', 'B_R', 'C_R', 'D_R', 'E_R', 'I_L', 'I_R',
        'F_L', 'F_R', 'G_front_bot', 'H_front_top', 'J_bot', 'J_top',
        'P_front', 'P_left', 'P_right', ...doorSolidNames, 'K_bottom', 'O_back',
        'A_top', ...ttSolidNames, 'BOWL_L', 'BOWL_R',
      ])],
      approachVectors: {
        BOWL_L: [0, 140, 0], BOWL_R: [0, 140, 0],
        ...Object.fromEntries(ttSolidNames.map((n) => [n, [0, -35, 0]])),
      },
      trajectories: [
        { from: [-bowlCenterX, bowlTopY + 135, 0], to: [-bowlCenterX, bowlTopY + 8, 0], color: '#cbd5e1', label: 'Drop in' },
        { from: [bowlCenterX, bowlTopY + 135, 0], to: [bowlCenterX, bowlTopY + 8, 0], color: '#cbd5e1' },
      ],
      flipUpsideDown: false,
      fastenerLine: '4× brass Z-clips allow cross-grain seasonal movement in solid wood top [A]',
      toolsUsed: ['Screwdriver', 'Protective shop blanket'],
      fastenersUsed: [{ qty: 4, spec: 'Tabletop Z-clips w/ #8 × 5/8" screws', joint: '[E] → [A]' }],
      tip: 'Always orient solid-wood tabletop fasteners so they can slide perpendicular to grain direction.',
      videoDurationSec: 3.4,
      camera: { yawDeg: 32, pitchDeg: 28, distScale: 1.04, focus: [0, overallH * 0.56, 0] },
    },
  );

  // Shopping list dynamically tied to real cut-list board counts (unit-independent stockSpec for stable checkboxes)
  const stkFt = (sec) => ((cutListsBySection[sec]?.stockLen || 2438.4) > 2500 ? "10'" : "8'");
  const n1x10 = cutListsBySection['1x10']?.sticksUsed || 1;
  const n1x6 = cutListsBySection['1x6']?.sticksUsed || 2;
  const n1x4 = cutListsBySection['1x4']?.sticksUsed || 1;
  const nPly = sheetNest.sheetsUsed || 1;
  const customStockNote = (Math.abs(solidThickIn - 0.75) > 0.005 || Math.abs(plyThickIn - 0.25) > 0.005 || Math.abs(actualPanelIn - 0.5) > 0.005)
    ? ` · Stock ${tDisp}/${plyDisp}/${panDisp}`
    : '';
  const shoppingList = [
    { id: 'stk_1x10', partKeys: 'A, I' + (hasDoors ? ', N' : ''), item: `1×10 × ${stkFt('1x10')} ${sp.shortLabel} (actual ${tDisp})`, stockSpec: `1x10x${stkFt('1x10')}_${speciesKey}`, physicalSpec: { t: Math.round(T * 100), panT: Math.round(PAN_T * 100) }, qty: `${n1x10} board(s)`, estUsd: Math.round(n1x10 * (stkFt('1x10') === "10'" ? 10 : 8) * sp.boardCostPerLf * 1.35) },
    { id: 'stk_1x6', partKeys: 'B, C, D, E, F, G, H, J', item: `1×6 × ${stkFt('1x6')} ${sp.shortLabel} (actual ${tDisp})`, stockSpec: `1x6x${stkFt('1x6')}_${speciesKey}`, physicalSpec: { t: Math.round(T * 100) }, qty: `${n1x6} board(s)`, estUsd: Math.round(n1x6 * (stkFt('1x6') === "10'" ? 10 : 8) * sp.boardCostPerLf) },
    { id: 'stk_1x4', partKeys: 'PF, PS' + (hasDoors ? ', L, M' : ''), item: `1×4 × ${stkFt('1x4')} ${sp.shortLabel} (actual ${tDisp})`, stockSpec: `1x4x${stkFt('1x4')}_${speciesKey}`, physicalSpec: { t: Math.round(T * 100) }, qty: `${n1x4} board(s)`, estUsd: Math.round(n1x4 * (stkFt('1x4') === "10'" ? 10 : 8) * sp.boardCostPerLf * 0.78) },
    { id: 'stk_ply', partKeys: 'K, O', item: `${plyDisp} Hardwood Plywood (4'×4' half-sheet)`, stockSpec: 'ply_half_sheet', physicalSpec: { plyT: Math.round(PLY * 100) }, qty: `${nPly} sheet(s)`, estUsd: 24 * nPly },
    { id: 'cots_bowls', partKeys: 'BW', item: `Stainless Dog Bowls (Ø ${fmtMm(bowlDia, units)} rim)`, stockSpec: 'Stainless Dog Bowls', physicalSpec: { bowlDiaMm: Math.round(bowlDia * 100) }, qty: '2 bowls', estUsd: 26, vendorNote: 'Measure real bowls before cutting top!' },
    { id: 'cots_hw', partKeys: 'TT' + (hasDoors ? ', HG' : ''), item: hasDoors ? '4× Z-Clips + 2 pr Butt Hinges + Screws' : '4× Tabletop Z-Clips + Screws', stockSpec: hasDoors ? 'hw_doors' : 'hw_open', qty: '1 kit', estUsd: hasDoors ? 24 : 11 },
  ];
  const estTotalUsd = shoppingList.reduce((acc, item) => acc + (item.estUsd || 0), 0);

  const report = asm.verify();

  const dimsSummary = `${fmtMm(topL, units)} W × ${fmtMm(topD, units)} D × ${fmtMm(overallH, units)} H`;
  const pocketSF = Number.isFinite(jointRes.summary?.minJointSF) ? jointRes.summary.minJointSF : 0;
  const pocketOk = pocketSF >= 2.0;
  const geomOk = report.ok && report.interferences.length === 0;
  const allOk = geomOk && fea.ok && pocketOk;
  const verificationWarnings = [];
  if (!report.ok) verificationWarnings.push('One or more generated solids are not watertight.');
  if (report.interferences.length > 0) verificationWarnings.push(`${report.interferences.length} 3D interference pair(s) detected.`);
  if (!fea.ok) verificationWarnings.push('Structural FEA solver did not converge.');
  if (!pocketOk) verificationWarnings.push(`Modeled pocket-screw joint safety factor is ${pocketSF.toFixed(1)}× (target ≥ 2.0×) — check wood species or thickness.`);
  const severity = (!geomOk || !fea.ok) ? 'fail' : (allOk ? 'pass' : 'warn');
  const verificationBadge = allOk
    ? `Watertight · 0 Clashes · NDS Pocket SF ${pocketSF.toFixed(1)}×`
    : `${!geomOk ? 'GEOMETRY WARN' : 'STRUCTURAL WARN'} · ${report.interferences.length} Clashes · NDS Pocket SF ${pocketSF.toFixed(1)}×`;

  const buildPlan = createBuildPlan({
    project: {
      id: 'dog_feeding_station',
      title: 'Dog Feeding Station',
      subtitle: 'Parametric Frame-and-Panel Feeder · Live Blood WASM Studio v2 Slice',
      skillLevel: hasDoors ? 'INTERMEDIATE–ADVANCED' : 'BEGINNER–INTERMEDIATE',
      estBuildHours: hasDoors ? '6–8 hrs' : '3–5 hrs',
      estCostUsd: estTotalUsd,
      overallDimsMm: { width: topL, depth: topD, height: overallH },
      dimsSummary,
      speciesLabel: sp.label,
      fitToItemNote: `Sized to Ø ${fmtMm(bowlDia, units)} bowls (lip ${fmtMm(bowlLip, units)} → cutout Ø ${fmtMm(cutoutDia, units)})${customStockNote}${doorsAutoDisabled ? ' · Open front auto-enabled below 10-1/2"' : ''}`,
    },
    tools: {
      hand: ['Pocket-hole jig (15° stepped bore)', 'Adjustable framing square', 'Pipe / parallel bar clamps (4+)', 'Sanding block', `${tDisp} & 3/32" scrap spacers`],
      power: ['Table saw (rip + crosscut)', 'Miter saw', 'Router table (T&G, 1/4" round-over, 3/8" cove)', 'Biscuit joiner (#20)', 'Jigsaw', 'Cordless drill w/ SQ2 bit', 'Orbital sander'],
      bitsAndConsumables: ['Wood glue + wet cleanup rag', 'Sandpaper: 120, 150, 220-grit', 'Self-centering hinge pilot bit', 'Natural-bristle brush & lint-free rags', 'Safety glasses, respirator & nitrile gloves'],
    },
    shoppingList,
    fastenersByJoint: [
      { qty: hasDoors ? 6 : 8, spec: sp.screwLengthNote, joint: 'Front rails [G, H] → Front stiles [F]', note: `Auto-matched to ${sp.kind}` },
      { qty: 8, spec: sp.screwLengthNote, joint: 'Back rails [J] → Back stiles [C]', note: 'Pocket holes on hidden inside face' },
      { qty: 4, spec: '#20 hardwood biscuits', joint: 'Side front stiles [B] ↔ Face frame [F]', note: '2 per vertical edge' },
      { qty: 8, spec: '#8 × 1-1/4" flathead wood screws', joint: 'Carcase [G, D] → Base molding [PF, PS]', note: 'Driven from INSIDE — zero exposed heads' },
      { qty: 4, spec: 'Brass Fig-8 / Z-clip tabletop fasteners', joint: 'Side top rails [E] → Top [A]', note: 'Allows cross-grain wood movement' },
      ...(hasDoors ? [{ qty: 4, spec: '1/4" overlay butt hinges w/ #6 screws', joint: 'Door stiles [L] ↔ Face frame [F]', note: 'Drive 1 screw/hinge first to align gap' }] : []),
    ],
    jigsAndSpacers: [
      { name: `Two ${tDisp} × ${tDisp} scrap spacer blocks`, usedIn: 'Step 9', purpose: 'Holds base molding [PF, PS] evenly while tuning 45° corner miters.' },
      ...(hasDoors ? [{ name: '3/32" center gap shim (or stacked playing cards)', usedIn: 'Step 11', purpose: 'Locks crisp symmetrical reveal between doors.' }] : []),
      { name: '1:1 Printable Bowl Cutout Template', usedIn: `Step ${hasDoors ? 13 : 11}`, purpose: 'True-scale jigsaw cut guide + 1" calibration check square (under Cuts & Templates tab).' },
    ],
    finishing: {
      recommended: [
        `Prep: Sand 120 → 220 grit with grain. ${sp.finishNote}`,
        'Stain: Minwax PolyShades (Natural Cherry) or Wood Finish stain — wipe excess WITH the grain.',
        'Topcoat: 2–3 thin coats Helmsman Spar Urethane (water-resistant for spilled water/food). Light 220-grit sand between coats.',
        'Cure: Allow several days full cure before dropping in stainless bowls.',
      ],
      alternate: [
        'Prep: Water-based pre-stain wood conditioner (if staining pine/softwood).',
        'Stain: Water-based wood stain (low odor, soap-and-water cleanup).',
        'Topcoat: 3 coats water-based Polycrylic satin/semi-gloss for zero-yellowing finish on Maple/Oak.',
      ],
      safetyWarnings: [
        'SPONTANEOUS COMBUSTION: Immediately place oil-soaked rags & sanding dust in a sealed, water-filled metal container.',
        'Always wear safety glasses, hearing protection, and a NIOSH respirator when sanding or applying finishes.',
      ],
    },
    partDirectory,
    allSolids: parts.map((s) => s.name),
    hasDoors,
    explodeSubtitle: `Carcase · Base Molding · ${hasDoors ? 'Hinged Doors · ' : ''}Removable Top · Stainless Bowls`,
    closingNote: 'Interactive cuts, 1:1 bowl template & BOM ready in Studio v2',
    actionDemoMeta: {
      title: hasDoors ? 'Doors, Removable Top & Bowls' : 'Removable Top & Bowls Demo',
      subtitle: hasDoors
        ? '1/4" overlay doors clear base molding cleanly; top lifts off for washing.'
        : 'Easy-clean open front with removable top & drop-in stainless bowls.',
      fastenerLine: 'Clearance verified across full motion range',
      sequence: hasDoors
        ? [
          { actionId: 'doors', startT: 0, endT: 0.52, peak: 1 },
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

  const totalLumber = (cutListsBySection['1x10']?.sticksUsed || 0)
    + (cutListsBySection['1x6']?.sticksUsed || 0)
    + (cutListsBySection['1x4']?.sticksUsed || 0);
  const feaPartMap = {
    F_L: ['F_L'],
    F_R: ['F_R'],
    C_L: ['C_L'],
    C_R: ['C_R'],
    H_front_top: ['H_front_top'],
    J_top: ['J_top'],
    E_L: ['E_L'],
    E_R: ['E_R'],
  };
  const actions = [
    {
      id: 'doors',
      label: 'Doors',
      enabled: hasDoors,
      transforms: Object.values(doorPivots).map((dp) => ({
        kind: 'rotateY',
        pivot: dp.pivot,
        angleDeg: 96 * dp.dir,
        solids: dp.solids,
      })),
    },
    {
      id: 'lift_top',
      label: 'Lift Top',
      enabled: true,
      transforms: [
        { kind: 'translate', delta: [0, 140, 0], solids: ['A_top'] },
        { kind: 'translate', delta: [0, 245, 0], solids: ['BOWL_L', 'BOWL_R'] },
      ],
    },
  ];
  const maxDispMm = fea.summary?.maxDisp ?? 0;

  // Expose live structural, fabrication & template payload right alongside standard report
  return {
    ...report,
    ok: allOk,
    warnings: [...(report.warnings || []), ...verificationWarnings],
    params: {
      bowlDiaIn,
      bowlLipIn,
      heightIn,
      solidThickIn,
      plyThickIn,
      panelThickIn: actualPanelIn,
      includeDoors: wantDoors,
      hasDoors,
      doorsAutoDisabled,
      woodSpecies: speciesKey,
      units,
    },
    species: sp,
    cutoutDiaMm: cutoutDia,
    bowlDiaMm: bowlDia,
    overallDimsMm: { width: topL, depth: topD, height: overallH },
    grainAxes,
    doorPivots,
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
      maxVmMpa: fea.summary?.maxVmStress ?? 0,
      maxDispMm,
      l360LimitMm: null,
      minSF: fea.summary?.minSafetyFactor ?? 999,
      jointSF: pocketSF,
      jointLabel: sp.screwLabel,
      statusOk: pocketOk,
    },
    headerMeta: {
      subLabel: sp.shortLabel,
      verifyBadge: `${allOk ? '✓' : '⚠'} ${report.interferences.length} Clashes · NDS SF ${pocketSF.toFixed(1)}×${!pocketOk ? ' WARN' : ''}`,
      verifyOk: allOk,
      preflightBadge: `NDS ${sp.screwLabel} · SF ${pocketSF.toFixed(1)}× · Defl ${maxDispMm.toFixed(2)} mm`,
    },
    controlNotes: {
      includeDoors: doorsAutoDisabled
        ? 'Auto-switched to open front below 10-1/2" height.'
        : (hasDoors ? '1/4" overlay raised-panel doors active.' : 'Open front for small dogs / easy cleaning.'),
    },
    liveStats: [
      { label: 'Overall', value: dimsSummary },
      { label: 'Bowl Cutout', value: `Ø ${formatInchesFrac(cutoutDia, 32)} (${cutoutDia.toFixed(1)} mm)` },
      { label: 'Actual Stock', value: `${tDisp} solid · ${plyDisp} ply · ${panDisp} panel` },
      { label: 'Screws', value: sp.screwLabel },
      { label: 'NDS Joint SF', value: `${pocketSF.toFixed(2)}× · Defl ${maxDispMm.toFixed(3)} mm` },
      { label: 'Stock', value: `${totalLumber} boards + ${sheetNest.sheetsUsed} half-sheet · ~$${estTotalUsd}` },
      { label: 'Clashes / Solid', value: `${report.interferences.length} · Watertight: ${report.ok ? 'YES' : 'NO'}` },
    ],
    cutsMeta: {
      title: 'Cutting List, Board Maps & 1:1 Bowl Template',
      subtitle: 'Click any part row to highlight it in 3D · 1/8" kerf · 1" factory end trim · Exact 1/32" cut reconciliation',
      lumberCardTitle: `1D Lumber Cut-List Map (${has10ftStock ? '8–10 ft' : '8 ft'} ${sp.shortLabel})`,
      sheetCardTitle: `2D Plywood Half-Sheet Nest (${plyDisp}, 4' × 4')`,
      templateCardTitle: `1:1 Printable Bowl Cutout & Calibration Template (Ø ${(cutoutDia / 25.4).toFixed(3)}" cut line)`,
      templateFilename: 'dog-feeder-bowl-template-1to1.svg',
    },
    actions,
    feaSummary: {
      ok: fea.ok,
      maxDeflectionMm: maxDispMm,
      minSafetyFactor: fea.summary?.minSafetyFactor ?? 999,
      pocketScrewType: sp.screwKey,
      pocketScrewLabel: sp.screwLabel,
      pocketJointSF: pocketSF,
      diagnostics: [...(jointRes.diagnostics || [])],
      joints: jointRes.joints || [],
    },
    bom: shoppingList.map((s) => ({ item: s.item, qty: s.qty, note: `Parts ${s.partKeys}${s.estUsd ? ` · ~$${s.estUsd}` : ''}` })),
    exportParts: parts.filter((s) => s.role !== 'cots'),
    allParts: parts,
    camera: {
      yawDeg: 34,
      pitchDeg: 22,
      dist: Math.max(topL, topD, overallH) * 2.05,
      target: [0, overallH * 0.48, 0],
    },
  };
}

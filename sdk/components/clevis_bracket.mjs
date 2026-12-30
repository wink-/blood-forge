// Parametric welded structural clevis bracket (`clevis-bracket`) for blood-forge.
// Base plate bottom rests on Y = 0; ears straddle Z = ±(gap/2 + plateThickness/2)
// so `pin_axis` points along +Z (matching `gas-strut` / `hydraulic-cylinder` pivots).
// Zero-dependency ESM module; all private helpers/constants use the `_cb` prefix
// for pack_studio.mjs and Worker single-file concatenation safety.

import { defineComponent } from '../component.mjs';
import { Frame3D, Port } from '../frame3d.mjs';

const _cbPinYieldMpa = 450; // AISI 1045 / Grade 8 conservative pin yield
const _cbShearFactor = 0.58;

const _cbMaterials = Object.freeze({
  steel_a36: Object.freeze({
    name: 'ASTM A36 Steel',
    fy: 250,
    fu: 400,
    rho: 7.85e-6, // kg / mm^3
    color: Object.freeze([0.40, 0.43, 0.48]),
    metalness: 0.82,
    roughness: 0.38,
  }),
  aluminum_6061: Object.freeze({
    name: '6061-T6 Aluminum',
    fy: 276,
    fu: 310,
    rho: 2.70e-6,
    color: Object.freeze([0.76, 0.79, 0.82]),
    metalness: 0.90,
    roughness: 0.25,
  }),
  stainless_304: Object.freeze({
    name: '304 Stainless Steel',
    fy: 215,
    fu: 505,
    rho: 8.00e-6,
    color: Object.freeze([0.78, 0.80, 0.83]),
    metalness: 0.92,
    roughness: 0.22,
  }),
});

function _cbRound2(n) {
  return n === 0 ? 0 : Math.round(n * 100) / 100;
}

function _cbCircleRingCW(cx, cy, r, segs = 20) {
  const ring = [];
  for (let i = 0; i < segs; i++) {
    const a = (-Math.PI * 2 * i) / segs;
    ring.push([_cbRound2(cx + r * Math.cos(a)), _cbRound2(cy + r * Math.sin(a))]);
  }
  return ring;
}

function _cbRoundedRectCCW(w, h, r, arcSegs = 4) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) * 0.5 - 0.1));
  const hw = w * 0.5;
  const hh = h * 0.5;
  if (rr < 0.2) {
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  }
  const cxs = [hw - rr, hw - rr, -hw + rr, -hw + rr];
  const cys = [-hh + rr, hh - rr, hh - rr, -hh + rr];
  const a0s = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
  const pts = [];
  for (let c = 0; c < 4; c++) {
    for (let k = 0; k <= arcSegs; k++) {
      const a = a0s[c] + (Math.PI / 2) * (k / arcSegs);
      pts.push([cxs[c] + rr * Math.cos(a), cys[c] + rr * Math.sin(a)]);
    }
  }
  return pts;
}

function _cbEarOuterCCW(earR, earHeight, arcSegs = 20) {
  const pts = [
    [-earR, 0],
    [earR, 0],
  ];
  for (let i = 0; i <= arcSegs; i++) {
    const a = (Math.PI * i) / arcSegs;
    pts.push([earR * Math.cos(a), earHeight + earR * Math.sin(a)]);
  }
  return pts;
}

function _cbSafeBaseHoles(baseLength, baseWidth, earOuterZ, reqBoltDia, holeCount) {
  const flangeZ = Math.max(0, baseWidth * 0.5 - earOuterZ);
  const minWall = 1.2;
  const maxDiaZ = flangeZ - 2 * minWall;
  const maxDiaX = holeCount === 4 ? (baseLength * 0.5 - 2 * minWall - 0.6) : (baseLength - 2 * minWall);
  const effBoltDia = Math.max(2.0, Math.min(reqBoltDia, maxDiaZ, maxDiaX));
  const effBoltR = effBoltDia * 0.5;
  const holeZ = earOuterZ + flangeZ * 0.5;
  const positions = [];
  if (holeCount === 2) {
    positions.push([0, holeZ], [0, -holeZ]);
  } else {
    const desiredX = Math.min(baseLength * 0.5 - effBoltR - Math.max(2.5, effBoltR * 0.7), baseLength * 0.28);
    const minX = effBoltR + 1.0;
    const maxX = Math.max(minX, baseLength * 0.5 - effBoltR - minWall);
    const holeX = Math.max(minX, Math.min(maxX, desiredX));
    positions.push(
      [holeX, holeZ],
      [holeX, -holeZ],
      [-holeX, holeZ],
      [-holeX, -holeZ],
    );
  }
  return { effBoltDia, effBoltR, positions, flangeZ };
}

export const clevisBracketComponent = defineComponent({
  id: 'clevis-bracket',
  version: '1.0.0',
  title: 'Welded Clevis Bracket',
  description: 'Parametric welded structural twin-ear clevis lug bracket with base mounting plate and pin bore along +Z.',
  domain: 'structural',
  role: 'part',
  sourcing: {
    kind: 'fabricated',
    notes: 'Fabricated welded clevis bracket; DXF profiles included in polyNest.',
  },
  tags: ['clevis', 'bracket', 'lug', 'mount', 'structural', 'steel', 'welded'],
  ports: {
    pin_axis: { kind: 'pin' },
    mount_face: { kind: 'bolt_pattern' },
  },
  params: {
    pinDia: { type: 'length', default: '10 mm', min: '4 mm', max: '50 mm', label: 'Pin Diameter' },
    gap: { type: 'length', default: '16 mm', min: '6 mm', max: '120 mm', label: 'Ear Inner Gap' },
    plateThickness: { type: 'length', default: '5 mm', min: '3 mm', max: '25 mm', label: 'Plate Thickness' },
    earHeight: {
      type: 'length',
      default: (p) => Math.max(p.pinDia * 2.2, 22),
      min: (p) => p.pinDia * 1.35 + 4,
      max: '200 mm',
      label: 'Pin Height Above Base',
    },
    baseWidth: {
      type: 'length',
      default: (p) => p.gap + 2 * p.plateThickness + Math.max(24, p.boltDia * 3.5) * 2,
      min: (p) => p.gap + 2 * p.plateThickness + 16,
      max: '400 mm',
      label: 'Base Width (Z)',
    },
    baseLength: {
      type: 'length',
      default: (p) => Math.max(p.pinDia * 3.2, p.boltDia * 4.5, 42),
      min: (p) => Math.max(p.pinDia * 2.4, 28),
      max: '400 mm',
      label: 'Base Length (X)',
    },
    boltDia: { type: 'length', default: '8 mm', min: '4 mm', max: '24 mm', label: 'Bolt Hole Diameter' },
    holeCount: { type: 'enum', default: 2, options: [2, 4], label: 'Mounting Hole Count' },
    material: {
      type: 'enum',
      default: 'steel_a36',
      options: ['steel_a36', 'aluminum_6061', 'stainless_304'],
      label: 'Material',
    },
    weldLegMm: {
      type: 'length',
      default: (p) => Math.max(3, Math.min(p.plateThickness, 10)),
      min: '2 mm',
      max: '16 mm',
      label: 'Fillet Weld Leg',
    },
    designLoadN: { type: 'number', default: 5000, min: 100, max: 500000, label: 'Design Load (N)' },
  },
  build(forge, p) {
    const { CrossSection } = forge;
    const warnings = [];
    const hints = [];

    const mat = _cbMaterials[p.material] || _cbMaterials.steel_a36;
    const pinR = p.pinDia * 0.5;
    const earOuterZ = p.gap * 0.5 + p.plateThickness;
    const earR = Math.min(p.baseLength * 0.5, Math.max(p.pinDia * 1.15, pinR + 4));

    const { effBoltDia, effBoltR, positions: holePositions, flangeZ } = _cbSafeBaseHoles(
      p.baseLength,
      p.baseWidth,
      earOuterZ,
      p.boltDia,
      p.holeCount,
    );

    if (effBoltDia < p.boltDia - 0.05) {
      warnings.push(
        `Base margins (flangeZ=${flangeZ.toFixed(1)} mm, baseLength=${p.baseLength.toFixed(1)} mm) cannot fit ${p.boltDia.toFixed(1)} mm bolt holes; clamped hole bore to ${effBoltDia.toFixed(1)} mm to preserve edge wall.`,
      );
      hints.push('Increase baseWidth or baseLength, or reduce boltDia / holeCount.');
    }

    // Small corner rounding kept strictly clear of hole bores at tight margins.
    const cornerR = Math.min(
      5,
      Math.max(0.5, Math.min(flangeZ * 0.5 - effBoltR, p.baseLength * 0.5 - Math.abs(holePositions[0][0]) - effBoltR) * 0.5),
    );
    const baseOuter = _cbRoundedRectCCW(p.baseLength, p.baseWidth, cornerR, 4);
    const baseHoleRings = holePositions.map(([hx, hz]) => _cbCircleRingCW(hx, hz, effBoltR, 20));
    const baseRings = [baseOuter, ...baseHoleRings];
    const baseCS = CrossSection.from(baseRings);

    const partMeta = (name) => ({
      name,
      color: [mat.color[0], mat.color[1], mat.color[2]],
      metalness: mat.metalness,
      roughness: mat.roughness,
      material: mat.name,
    });

    // Frame3D.XZ(0) extrudes along +Y (2D x -> +X, 2D y -> -Z); symmetric holes keep +/-Z identical.
    const basePlate = Frame3D.XZ(0).extrude(baseCS, p.plateThickness, { meta: partMeta('base_plate') });

    const earOuter = _cbEarOuterCCW(earR, p.earHeight, 20);
    const earHole = _cbCircleRingCW(0, p.earHeight, pinR, 24);
    const earRings = [earOuter, earHole];
    const earCS = CrossSection.from(earRings);

    const earPosZ = Frame3D.XY(p.gap * 0.5)
      .translate(0, p.plateThickness, 0)
      .extrude(earCS, p.plateThickness, { meta: partMeta('ear_pos_z') });

    const earNegZ = Frame3D.XY(-p.gap * 0.5 - p.plateThickness)
      .translate(0, p.plateThickness, 0)
      .extrude(earCS, p.plateThickness, { meta: partMeta('ear_neg_z') });

    const pinY = p.plateThickness + p.earHeight;
    const ports = {
      pin_axis: new Port('pin_axis', Frame3D.fromOriginNormal([0, pinY, 0], [0, 0, 1], [1, 0, 0]), {
        kind: 'pin',
        dia: _cbRound2(p.pinDia),
      }),
      mount_face: new Port('mount_face', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), {
        kind: 'bolt_pattern',
        dia: _cbRound2(effBoltDia),
        meta: {
          holeCount: p.holeCount,
          boltDia: _cbRound2(p.boltDia),
          effectiveBoltDia: _cbRound2(effBoltDia),
          baseWidth: _cbRound2(p.baseWidth),
          baseLength: _cbRound2(p.baseLength),
          holePositions: holePositions.map(([x, z]) => [_cbRound2(x), _cbRound2(z)]),
        },
      }),
    };

    const internalPairs = [
      ['base_plate', 'ear_pos_z'],
      ['base_plate', 'ear_neg_z'],
    ];

    // Strength checks (double-shear clevis lug carrying designLoadN).
    const pinAreaMm2 = Math.PI * pinR * pinR;
    const pinShearCapN = 2 * pinAreaMm2 * _cbShearFactor * _cbPinYieldMpa;
    const pinShearSF = pinShearCapN / p.designLoadN;

    const earBearingCapN = 2 * p.plateThickness * p.pinDia * mat.fy;
    const earBearingSF = earBearingCapN / p.designLoadN;

    const eClear = Math.max(0.5, earR - pinR);
    const earTearoutCapN = 4 * p.plateThickness * eClear * (_cbShearFactor * mat.fy);
    const earTearoutSF = earTearoutCapN / p.designLoadN;

    const weldThroatMm = p.weldLegMm * Math.SQRT1_2;
    const weldLenMm = 4 * (2 * earR); // both sides of each ear
    const weldCapN = weldLenMm * weldThroatMm * (_cbShearFactor * mat.fy);
    const weldThroatSF = weldCapN / p.designLoadN;

    const governingSF = Math.min(pinShearSF, earBearingSF, earTearoutSF, weldThroatSF);

    if (governingSF < 1.5) {
      warnings.push(
        `Governing safety factor is ${governingSF.toFixed(2)} (< 1.5) at ${Math.round(p.designLoadN)} N (pin=${pinShearSF.toFixed(2)}, bearing=${earBearingSF.toFixed(2)}, tearout=${earTearoutSF.toFixed(2)}, weld=${weldThroatSF.toFixed(2)}).`,
      );
      hints.push('Increase pinDia, plateThickness, weldLegMm, or switch to a higher-yield material.');
    }

    const baseVolMm3 = basePlate.validate().volumeMm3;
    const earVolMm3 = earPosZ.validate().volumeMm3;
    const massKg = (baseVolMm3 + 2 * earVolMm3) * mat.rho;

    const polyNest = [
      {
        label: 'base_plate',
        rings: baseRings,
        qty: 1,
        thicknessMm: _cbRound2(p.plateThickness),
        material: p.material,
      },
      {
        label: 'ear_plate',
        rings: earRings,
        qty: 2,
        thicknessMm: _cbRound2(p.plateThickness),
        material: p.material,
      },
    ];

    const metrics = {
      pinShearSF: _cbRound2(pinShearSF),
      earBearingSF: _cbRound2(earBearingSF),
      earTearoutSF: _cbRound2(earTearoutSF),
      weldThroatSF: _cbRound2(weldThroatSF),
      weldLegMm: _cbRound2(p.weldLegMm),
      governingSF: _cbRound2(governingSF),
      massKg: _cbRound2(massKg),
    };

    return {
      title: `Clevis Bracket Ø${_cbRound2(p.pinDia)}mm / ${p.gap.toFixed(0)}mm gap`,
      parts: [basePlate, earPosZ, earNegZ],
      keepouts: [],
      ports,
      polyNest,
      internalPairs,
      metrics,
      warnings,
      hints,
    };
  },
});

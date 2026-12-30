// Parametric industrial swivel/rigid caster wheel (`caster-wheel`) for blood-forge.
// Wheel bottom tangent touches Y = 0; top mount plate top face sits at Y = overallHeight.
// Zero-dependency ESM module; all private helpers/constants use the `_cw` prefix
// for pack_studio.mjs and Worker single-file concatenation safety.

import { defineComponent } from '../component.mjs';
import { Frame3D, Port } from '../frame3d.mjs';

const _cwNPerLb = 4.4482216152605;
const _cwSteelRho = 7.85e-6; // kg / mm^3

const _cwTreadMaterials = Object.freeze({
  polyurethane: Object.freeze({
    name: 'Polyurethane',
    color: Object.freeze([0.85, 0.22, 0.14]),
    metalness: 0.08,
    roughness: 0.45,
    rho: 1.20e-6,
  }),
  rubber: Object.freeze({
    name: 'Rubber',
    color: Object.freeze([0.14, 0.15, 0.17]),
    metalness: 0.02,
    roughness: 0.85,
    rho: 1.15e-6,
  }),
  nylon: Object.freeze({
    name: 'Nylon',
    color: Object.freeze([0.88, 0.86, 0.80]),
    metalness: 0.04,
    roughness: 0.35,
    rho: 1.14e-6,
  }),
  cast_iron: Object.freeze({
    name: 'Cast Iron',
    color: Object.freeze([0.24, 0.26, 0.29]),
    metalness: 0.78,
    roughness: 0.52,
    rho: 7.20e-6,
  }),
});

function _cwRound2(n) {
  return n === 0 ? 0 : Math.round(n * 100) / 100;
}

function _cwBuildForkLegProfile(CrossSection, crownBotY, legTopHalf, effOffset, wheelR, axleR, axleEarR) {
  const pts = [
    [-legTopHalf, crownBotY],
    [legTopHalf, crownBotY],
  ];
  const arcSegs = 16;
  const cx = -effOffset;
  const cy = wheelR;
  for (let i = 0; i <= arcSegs; i++) {
    const a = -(Math.PI * i) / arcSegs;
    pts.push([cx + axleEarR * Math.cos(a), cy + axleEarR * Math.sin(a)]);
  }
  return CrossSection.from([pts]).subtract(CrossSection.circle(axleR, 20).translate(cx, cy));
}

function _cwBuildBrakePedal(CrossSection, Solid, effOffset, wheelR, axleR, outerLegZ, legT, meta) {
  const cx = -effOffset;
  const cy = wheelR;
  const armT = Math.max(2.0, Math.min(3.5, legT * 0.75));
  const armH = Math.max(5.5, Math.min(10, axleR * 1.4));
  const armStartX = cx - axleR * 0.4;
  const tabInnerX = cx - wheelR - 4.0;
  const tabLenX = Math.max(12, Math.min(20, wheelR * 0.32));
  const tabOuterX = tabInnerX - tabLenX;
  const tabCenterY = Math.max(8, wheelR * 0.78);
  const tabThickY = Math.max(3.0, Math.min(5.0, wheelR * 0.08));

  const armProf = CrossSection.from([[
    [armStartX, cy - armH * 0.5],
    [armStartX, cy + armH * 0.5],
    [tabInnerX + 1.0, tabCenterY + tabThickY * 0.5],
    [tabInnerX + 1.0, tabCenterY - tabThickY * 0.5],
  ]]);
  const armPosZ = Frame3D.XY(outerLegZ).extrude(armProf, armT);
  const armNegZ = Frame3D.XY(-outerLegZ - armT).extrude(armProf, armT);

  const tabSpanZ = (outerLegZ + armT) * 2;
  const tabProf = CrossSection.roundedRect(tabLenX + 1.0, tabSpanZ, 2.0, 4, true);
  const tab = Frame3D.XZ(tabCenterY - tabThickY * 0.5)
    .translate(tabOuterX + (tabLenX + 1.0) * 0.5, 0, 0)
    .extrude(tabProf, tabThickY);

  return Solid.unionAll([armPosZ, armNegZ, tab], meta);
}

export const casterWheelComponent = defineComponent({
  id: 'caster-wheel',
  version: '1.0.0',
  title: 'Caster Wheel',
  description: 'Parametric industrial swivel or rigid plate-mount caster wheel with optional brake pedal and swivel keep-out.',
  domain: 'hardware',
  role: 'cots',
  tags: ['caster', 'wheel', 'swivel', 'mobility', 'cart', 'hardware'],
  ports: {
    mount_plate: { kind: 'bolt_pattern' },
    floor_contact: { kind: 'face' },
  },
  params: {
    wheelDia: { type: 'length', default: '100 mm', min: '40 mm', max: '250 mm', label: 'Wheel Diameter' },
    wheelWidth: { type: 'length', default: '32 mm', min: '16 mm', max: '80 mm', label: 'Wheel Width' },
    overallHeight: {
      type: 'length',
      default: (p) => p.wheelDia + 28,
      min: (p) => p.wheelDia + 18,
      max: (p) => p.wheelDia + 90,
      label: 'Overall Height',
    },
    plateLength: { type: 'length', default: '95 mm', min: '45 mm', max: '180 mm', label: 'Top Plate Length (X)' },
    plateWidth: { type: 'length', default: '67 mm', min: '35 mm', max: '150 mm', label: 'Top Plate Width (Z)' },
    plateThickness: { type: 'length', default: '4 mm', min: '2.5 mm', max: '12 mm', label: 'Top Plate Thickness' },
    boltSpacingX: {
      type: 'length',
      default: (p) => Math.max(20, p.plateLength - 23),
      min: '20 mm',
      max: (p) => p.plateLength - 10,
      label: 'Bolt Spacing X',
    },
    boltSpacingZ: {
      type: 'length',
      default: (p) => Math.max(16, p.plateWidth - 22),
      min: '16 mm',
      max: (p) => p.plateWidth - 10,
      label: 'Bolt Spacing Z',
    },
    boltHoleDia: { type: 'length', default: '8.5 mm', min: '4 mm', max: '16 mm', label: 'Bolt Hole Diameter' },
    swivel: { type: 'boolean', default: true, label: 'Swivel Fork' },
    swivelOffset: {
      type: 'length',
      default: (p) => (p.swivel ? Math.round(p.wheelDia * 0.3) : 0),
      min: '0 mm',
      max: (p) => p.wheelDia * 0.6,
      label: 'Swivel Trail Offset',
    },
    swivelAngleDeg: { type: 'angle', default: 0, min: -180, max: 180, label: 'Swivel Angle' },
    brake: { type: 'boolean', default: false, label: 'Total-Lock Brake Pedal' },
    loadRatingLb: { type: 'number', default: 300, min: 25, max: 5000, label: 'Load Rating (lb)' },
    treadMaterial: {
      type: 'enum',
      default: 'polyurethane',
      options: ['polyurethane', 'rubber', 'nylon', 'cast_iron'],
      label: 'Tread Material',
    },
  },
  build(forge, p) {
    const { Solid, CrossSection } = forge;
    const warnings = [];
    const hints = [];

    const wheelR = p.wheelDia * 0.5;
    const plateBotY = p.overallHeight - p.plateThickness;
    const stackGap = plateBotY - p.wheelDia; // always >= 6 mm from parameter bounds
    const racewayH = Math.min(12, Math.max(2.0, stackGap * 0.42));
    const crownH = Math.min(6, Math.max(2.0, stackGap - racewayH - 1.5));
    const crownTopY = plateBotY - racewayH;
    const crownBotY = crownTopY - crownH;

    const effOffset = p.swivelOffset;
    const effAngle = p.swivel ? p.swivelAngleDeg : 0;

    // Top plate with 4 bolt holes clamped safely within margins/webs.
    const maxEdgeX = p.plateLength * 0.5 - p.boltSpacingX * 0.5 - 1.2;
    const maxEdgeZ = p.plateWidth * 0.5 - p.boltSpacingZ * 0.5 - 1.2;
    const maxPairX = p.boltSpacingX * 0.5 - 0.8;
    const maxPairZ = p.boltSpacingZ * 0.5 - 0.8;
    const effHoleR = Math.max(1.2, Math.min(p.boltHoleDia * 0.5, maxEdgeX, maxEdgeZ, maxPairX, maxPairZ));
    if (effHoleR * 2 < p.boltHoleDia - 0.05) {
      warnings.push(
        `Top plate margins cannot fit ${p.boltHoleDia.toFixed(1)} mm bolt holes at (${p.boltSpacingX.toFixed(1)}×${p.boltSpacingZ.toFixed(1)} mm); clamped hole bore to ${(effHoleR * 2).toFixed(1)} mm.`,
      );
      hints.push('Increase plateLength/plateWidth or reduce boltSpacing/boltHoleDia.');
    }

    const plateCornerR = Math.min(4.5, Math.max(0.5, Math.min(maxEdgeX, maxEdgeZ) * 0.45));
    let plateCS = CrossSection.roundedRect(p.plateLength, p.plateWidth, plateCornerR, 4, true);
    const hx = p.boltSpacingX * 0.5;
    const hz = p.boltSpacingZ * 0.5;
    const holeCircle = CrossSection.circle(effHoleR, 18);
    plateCS = plateCS
      .subtract(holeCircle.translate(hx, hz))
      .subtract(holeCircle.translate(hx, -hz))
      .subtract(holeCircle.translate(-hx, hz))
      .subtract(holeCircle.translate(-hx, -hz));

    const steelMeta = (name) => ({
      name,
      color: [0.66, 0.70, 0.75],
      metalness: 0.80,
      roughness: 0.34,
      material: 'Zinc Steel',
    });

    const topPlate = Frame3D.XZ(plateBotY).extrude(plateCS, p.plateThickness, { meta: steelMeta('top_plate') });

    const racewayR = Math.min(
      p.plateLength * 0.42,
      p.plateWidth * 0.42,
      Math.max(12, Math.min(wheelR * 0.45, 34)),
    );
    const racewayCollar = Solid.cylinder(racewayH, racewayR, racewayR, 28, false, {
      name: 'raceway_collar',
      color: [0.46, 0.50, 0.56],
      metalness: 0.82,
      roughness: 0.32,
      material: 'Zinc Steel',
    }).translate(0, crownTopY, 0);

    // Fork geometry authored in unrotated swivel frame (kingpin on Y axis, wheel center at [-effOffset, wheelR, 0]).
    const axleR = Math.max(3.5, Math.min(10, p.wheelDia * 0.065));
    const tireThickness = Math.max(3.5, Math.min(wheelR * 0.34, 18));
    const hubR = Math.max(axleR + 2.5, Math.min(wheelR - 2.0, wheelR - tireThickness));
    const legT = Math.max(2.5, Math.min(5.0, p.wheelWidth * 0.14));
    const wheelGapZ = Math.max(1.5, p.wheelWidth * 0.06);
    const innerLegZ = p.wheelWidth * 0.5 + wheelGapZ;
    const outerLegZ = innerLegZ + legT;
    const axleEarR = Math.max(axleR + 3.0, Math.min(wheelR * 0.28, 18));
    const legTopHalf = Math.max(axleEarR, Math.min(racewayR * 0.85, 22));
    const crownHalfX = Math.max(racewayR, legTopHalf);
    const crownSpanZ = outerLegZ * 2;
    const crownPad = CrossSection.circle(racewayR, 28)
      .union(CrossSection.roundedRect(crownHalfX * 2, crownSpanZ, Math.min(3.0, crownSpanZ * 0.15), 4, true));

    const rotateSwivel = (s) => (Math.abs(effAngle) > 1e-6 ? s.rotateY(effAngle) : s);

    const yokeCrown = rotateSwivel(
      Frame3D.XZ(crownBotY).extrude(crownPad, crownH, { meta: steelMeta('yoke_crown') }),
    );

    const legProf = _cwBuildForkLegProfile(CrossSection, crownBotY, legTopHalf, effOffset, wheelR, axleR, axleEarR);
    const yokeLegPosZ = rotateSwivel(
      Frame3D.XY(innerLegZ).extrude(legProf, legT, { meta: steelMeta('yoke_leg_pos_z') }),
    );
    const yokeLegNegZ = rotateSwivel(
      Frame3D.XY(-outerLegZ).extrude(legProf, legT, { meta: steelMeta('yoke_leg_neg_z') }),
    );

    const axleHalfLen = outerLegZ + 2.2;
    const axleShaft = Solid.cylinder(axleHalfLen * 2, axleR, axleR, 20, true)
      .rotateX(90)
      .translate(-effOffset, wheelR, 0);
    const headR = axleR * 1.45;
    const headT = Math.max(2.5, axleR * 0.65);
    const axleHead = Solid.cylinder(headT, headR, headR, 6, false)
      .rotateX(90)
      .translate(-effOffset, wheelR, axleHalfLen);
    const axleNut = Solid.cylinder(headT, headR, headR, 6, false)
      .rotateX(-90)
      .translate(-effOffset, wheelR, -axleHalfLen);
    const axleBolt = rotateSwivel(Solid.unionAll([axleShaft, axleHead, axleNut], {
      name: 'axle_bolt',
      color: [0.30, 0.34, 0.39],
      metalness: 0.88,
      roughness: 0.28,
      material: 'Hardened Steel',
    }));

    const hubW = p.wheelWidth * 0.92;
    const hubCS = CrossSection.circle(hubR, 36).subtract(CrossSection.circle(axleR, 20));
    const wheelHub = rotateSwivel(
      Frame3D.XY(-hubW * 0.5)
        .translate(-effOffset, wheelR, 0)
        .extrude(hubCS, hubW, {
          meta: {
            name: 'wheel_hub',
            color: [0.22, 0.25, 0.30],
            metalness: 0.35,
            roughness: 0.45,
            material: p.treadMaterial === 'cast_iron' ? 'Cast Iron' : 'Core Hub',
          },
        }),
    );

    const treadMat = _cwTreadMaterials[p.treadMaterial] || _cwTreadMaterials.polyurethane;
    const tireCS = CrossSection.circle(wheelR, 40).subtract(CrossSection.circle(hubR, 36));
    const wheelTire = rotateSwivel(
      Frame3D.XY(-p.wheelWidth * 0.5)
        .translate(-effOffset, wheelR, 0)
        .extrude(tireCS, p.wheelWidth, {
          meta: {
            name: 'wheel_tire',
            color: [treadMat.color[0], treadMat.color[1], treadMat.color[2]],
            metalness: treadMat.metalness,
            roughness: treadMat.roughness,
            material: treadMat.name,
          },
        }),
    );

    const parts = [topPlate, racewayCollar, yokeCrown, yokeLegPosZ, yokeLegNegZ, axleBolt, wheelHub, wheelTire];
    const internalPairs = [
      ['top_plate', 'raceway_collar'],
      ['raceway_collar', 'yoke_crown'],
      ['yoke_crown', 'yoke_leg_pos_z'],
      ['yoke_crown', 'yoke_leg_neg_z'],
      ['yoke_leg_pos_z', 'axle_bolt'],
      ['yoke_leg_neg_z', 'axle_bolt'],
      ['axle_bolt', 'wheel_hub'],
      ['wheel_hub', 'wheel_tire'],
    ];

    if (p.brake) {
      const brakePedal = rotateSwivel(
        _cwBuildBrakePedal(CrossSection, Solid, effOffset, wheelR, axleR, outerLegZ, legT, {
          name: 'brake_pedal',
          color: [0.78, 0.18, 0.14],
          metalness: 0.35,
          roughness: 0.42,
          material: 'Painted Steel',
        }),
      );
      parts.push(brakePedal);
      internalPairs.push(
        ['brake_pedal', 'yoke_leg_pos_z'],
        ['brake_pedal', 'yoke_leg_neg_z'],
        ['brake_pedal', 'axle_bolt'],
      );
    }

    const swivelRadiusMm = effOffset + wheelR;
    const keepouts = [];
    if (p.swivel) {
      const koHeight = Math.max(1, plateBotY - 2);
      const swivelKeepout = Solid.cylinder(koHeight, swivelRadiusMm + 4, swivelRadiusMm + 4, 32, false, {
        name: 'swivel_clearance',
        role: 'keepout',
        color: [0.22, 0.74, 0.97],
        roughness: 0.6,
        metalness: 0.1,
      }).translate(0, 2, 0);
      keepouts.push(swivelKeepout);
    }

    const ports = {
      mount_plate: new Port('mount_plate', Frame3D.fromOriginNormal([0, p.overallHeight, 0], [0, 1, 0], [1, 0, 0]), {
        kind: 'bolt_pattern',
        dia: _cwRound2(p.boltHoleDia),
        meta: {
          plateLength: _cwRound2(p.plateLength),
          plateWidth: _cwRound2(p.plateWidth),
          boltSpacingX: _cwRound2(p.boltSpacingX),
          boltSpacingZ: _cwRound2(p.boltSpacingZ),
          boltHoleDia: _cwRound2(p.boltHoleDia),
          holeCount: 4,
        },
      }),
      floor_contact: new Port('floor_contact', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), {
        kind: 'face',
        meta: { subtype: 'contact' },
      }),
    };

    const steelVol = topPlate.validate().volumeMm3
      + racewayCollar.validate().volumeMm3
      + yokeCrown.validate().volumeMm3
      + yokeLegPosZ.validate().volumeMm3
      + yokeLegNegZ.validate().volumeMm3
      + axleBolt.validate().volumeMm3
      + (parts.length > 8 ? parts[8].validate().volumeMm3 : 0);
    const hubVol = wheelHub.validate().volumeMm3;
    const tireVol = wheelTire.validate().volumeMm3;
    const massKg = steelVol * _cwSteelRho + hubVol * 1.4e-6 + tireVol * treadMat.rho;

    const metrics = {
      overallHeightMm: _cwRound2(p.overallHeight),
      swivelRadiusMm: _cwRound2(swivelRadiusMm),
      loadRatingLb: _cwRound2(p.loadRatingLb),
      loadRatingN: _cwRound2(p.loadRatingLb * _cwNPerLb),
      massKg: _cwRound2(massKg),
    };

    return {
      title: `${p.swivel ? 'Swivel' : 'Rigid'} Caster Ø${_cwRound2(p.wheelDia)}mm${p.brake ? ' (Brake)' : ''}`,
      parts,
      keepouts,
      ports,
      internalPairs,
      metrics,
      warnings,
      hints,
    };
  },
});

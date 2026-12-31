// Parametric gas spring / lift strut component (`gas-strut`) for blood-forge.
// Oriented along +Y from `base_pivot` ([0, 0, 0]) to `rod_pivot` ([0, currentLen, 0]).
// Zero-dependency ESM module; all private helpers/constants use the `_cg` prefix
// for pack_studio.mjs and Worker single-file concatenation safety.

import { defineComponent } from '../component.mjs';
import { Frame3D, Port } from '../frame3d.mjs';

const _cgSteelE = 200000; // MPa (N/mm^2)
const _cgNPerLb = 4.4482216152605;

function _cgRound2(n) {
  return n === 0 ? 0 : Math.round(n * 100) / 100;
}

function _cgCalcNeckLen(knuckleR, eyeW) {
  const eyeZLen = Math.max(eyeW, knuckleR * 1.4);
  return Math.max(2, knuckleR * 1.15, eyeZLen * 0.5 + 1.0);
}

function _cgBuildBaseEndCap(Solid, barrelStartY, barrelR, knuckleR, eyeW, neckLen, mountKind, meta) {
  const parts = [];
  const eyeZLen = mountKind === 'clevis' ? eyeW : Math.max(eyeW, knuckleR * 1.4);
  const eye = Solid.cylinder(eyeZLen, knuckleR, knuckleR, 24, true).rotateX(90);
  parts.push(eye);

  if (mountKind === 'clevis') {
    const pinR = Math.max(2.2, knuckleR * 0.46);
    const earR = Math.max(pinR * 1.9, knuckleR * 1.05);
    const gapHalf = eyeW * 0.5 + 0.45;
    const narrowR = Math.max(1.5, Math.min(knuckleR * 0.92, gapHalf - 0.5, barrelR));
    const flareY0 = Math.min(earR + 0.5, Math.max(earR + 0.15, barrelStartY - 0.25));
    if (barrelStartY > flareY0 + 0.05 && flareY0 > 0.5) {
      const overlap = Math.min(0.05, barrelStartY - flareY0);
      parts.push(Solid.cylinder(flareY0 + overlap, narrowR, narrowR, 24, false));
      parts.push(
        Solid.cylinder(barrelStartY - flareY0, narrowR, barrelR, 24, false)
          .translate(0, flareY0, 0),
      );
    } else {
      parts.push(Solid.cylinder(Math.max(1.5, barrelStartY), narrowR, barrelR, 24, false));
    }
  } else {
    const neckR = Math.max(3.2, knuckleR * 0.72);
    const neck = Solid.cylinder(neckLen, neckR, neckR, 20, false)
      .rotateX(-90)
      .translate(0, 0, 0);
    parts.push(neck);

    const r0 = Math.min(knuckleR, barrelR * 0.72);
    let shoulderY0 = Math.max(0.5, knuckleR * 0.35);
    const tAtNeck = (barrelStartY - shoulderY0) > 0.5 ? (neckR - shoulderY0) / (barrelStartY - shoulderY0) : 1;
    const rAtNeck = r0 + (barrelR - r0) * Math.max(0, Math.min(1, tAtNeck));
    if (rAtNeck > neckLen - 0.3 && barrelStartY > neckR + 0.5) {
      shoulderY0 = Math.max(shoulderY0, Math.min(barrelStartY - 0.5, neckR + 0.35));
    }
    const shoulderH = barrelStartY - shoulderY0;
    if (shoulderH > 0.5) {
      parts.push(
        Solid.cylinder(shoulderH, r0, barrelR, 24, false)
          .translate(0, shoulderY0, 0),
      );
    } else {
      parts.push(Solid.cylinder(Math.max(1.5, barrelStartY), barrelR * 0.75, barrelR, 24, false));
    }
  }

  return Solid.unionAll(parts, meta);
}

function _cgBuildRodEndCap(Solid, currentLen, rodCapLen, rodR, knuckleR, eyeW, neckLen, mountKind, meta) {
  const parts = [];
  const eyeZLen = mountKind === 'clevis' ? eyeW : Math.max(eyeW, knuckleR * 1.4);
  const eye = Solid.cylinder(eyeZLen, knuckleR, knuckleR, 24, true)
    .rotateX(90)
    .translate(0, currentLen, 0);
  parts.push(eye);

  const shoulderBotY = currentLen - rodCapLen;
  const collarR = Math.max(rodR + 1.8, Math.min(knuckleR, rodR * 1.85));

  if (mountKind === 'clevis') {
    const pinR = Math.max(2.2, knuckleR * 0.46);
    const earR = Math.max(pinR * 1.9, knuckleR * 1.05);
    const gapHalf = eyeW * 0.5 + 0.45;
    const narrowR = Math.max(1.5, Math.min(knuckleR * 0.92, gapHalf - 0.5, collarR));
    const flareDrop = Math.min(earR + 0.5, Math.max(earR + 0.15, rodCapLen - 0.25));
    const flareTopY = currentLen - flareDrop;
    if (flareTopY > shoulderBotY + 0.05 && flareDrop > 0.5) {
      const overlap = Math.min(0.05, flareTopY - shoulderBotY);
      parts.push(
        Solid.cylinder(flareDrop + overlap, narrowR, narrowR, 24, false)
          .translate(0, flareTopY - overlap, 0),
      );
      parts.push(
        Solid.cylinder(flareTopY - shoulderBotY, collarR, narrowR, 24, false)
          .translate(0, shoulderBotY, 0),
      );
    } else {
      parts.push(Solid.cylinder(Math.max(1.5, rodCapLen), collarR, narrowR, 24, false).translate(0, shoulderBotY, 0));
    }
  } else {
    const neckR = Math.max(3.2, knuckleR * 0.72);
    const neck = Solid.cylinder(neckLen, neckR, neckR, 20, false)
      .rotateX(-90)
      .translate(0, currentLen, 0);
    parts.push(neck);

    const rTop = Math.min(knuckleR, collarR * 1.05);
    let shoulderTopY = currentLen - Math.max(0.5, knuckleR * 0.35);
    const shoulderSpan = shoulderTopY - shoulderBotY;
    const tAtNeck = shoulderSpan > 0.5 ? (neckR - (currentLen - shoulderTopY)) / shoulderSpan : 1;
    const rAtNeck = rTop + (collarR - rTop) * Math.max(0, Math.min(1, tAtNeck));
    if (rAtNeck > neckLen - 0.3 && rodCapLen > neckR + 0.5) {
      shoulderTopY = Math.min(shoulderTopY, Math.max(shoulderBotY + 0.5, currentLen - (neckR + 0.35)));
    }
    const shoulderH = shoulderTopY - shoulderBotY;
    if (shoulderH > 0.5) {
      parts.push(
        Solid.cylinder(shoulderH, collarR, rTop, 24, false)
          .translate(0, shoulderBotY, 0),
      );
    } else {
      parts.push(Solid.cylinder(Math.max(1.5, rodCapLen), collarR, knuckleR * 0.9, 24, false).translate(0, shoulderBotY, 0));
    }
  }

  return Solid.unionAll(parts, meta);
}

function _cgBuildGlandCollar(CrossSection, barrelEndY, glandH, barrelR, rodR, meta) {
  const innerR = rodR + 0.25;
  const outerBaseR = Math.max(innerR + 1.2, barrelR + 0.5);
  const outerTopR = Math.max(innerR + 1.0, Math.min(outerBaseR - 0.6, rodR + 2.4));
  const pts = [
    [innerR, 0],
    [outerBaseR, 0],
    [outerBaseR, glandH * 0.58],
    [outerTopR, glandH],
    [innerR, glandH],
  ];
  return CrossSection.from(pts).revolve(28, 360).translate(0, barrelEndY, 0).withMeta(meta);
}

function _cgBuildMountBracket(CrossSection, Solid, kind, pivotY, dirSign, opts, meta) {
  const knuckleR = opts.knuckleR;
  const eyeW = opts.eyeW;
  const barrelR = opts.barrelR ?? 0;
  const neckLen = opts.neckLen ?? _cgCalcNeckLen(knuckleR, eyeW);
  const zNeckEnd = -neckLen;
  const plateT = Math.max(2.2, Math.min(4.0, opts.plateT ?? 2.6));
  const zFront = Math.min(zNeckEnd - Math.max(4, knuckleR * 0.55), -(barrelR + 2.5));
  const zBack = zFront - plateT;

  if (kind === 'flat_2slot') {
    const len = opts.plateLen;
    const w = opts.plateW;
    const holeW = Math.max(3.4, Math.min(w * 0.34, 5.2));
    const slotLen = Math.max(holeW + 1.5, Math.min(len * 0.26, 10));
    const slotOffsetY = Math.max(slotLen * 0.5 + 3.5, len * 0.5 - Math.max(5.5, slotLen * 0.5 + 2.5));
    let prof = CrossSection.roundedRect(w, len, Math.min(2.5, w * 0.2), 6, true);
    const slot = CrossSection.slot(slotLen, holeW, 8).rotate(90);
    prof = prof.subtract(slot.translate(0, slotOffsetY));
    prof = prof.subtract(slot.translate(0, -slotOffsetY));
    const plateFrame = Frame3D.XY(zBack).translate(0, pivotY, 0);
    const plate = plateFrame.extrude(prof, plateT);
    const stemLen = zNeckEnd - zFront + 0.6;
    const stemR = Math.max(3.2, knuckleR * 0.72);
    const stem = Solid.cylinder(stemLen, stemR, stemR, 20, false)
      .rotateX(90)
      .translate(0, pivotY, zFront - 0.6);
    const solid = Solid.unionAll([plate, stem], meta);
    const port = new Port(
      opts.portName,
      Frame3D.fromOriginNormal([0, pivotY, zBack], [0, 0, -1], [1, 0, 0]),
      { kind: 'bolt_pattern', dia: holeW, meta: { mount: kind, screwLenMm: opts.screwLen } },
    );
    return { solid, port };
  }

  if (kind === 'round_3hole') {
    const dia = opts.plateDia;
    const r = dia * 0.5;
    const holeR = Math.max(1.7, Math.min(dia * 0.085, 2.8));
    const boltCircleR = Math.max(holeR + 3.0, Math.min(r - holeR - 2.2, r * 0.62));
    let prof = CrossSection.circle(r, 32);
    const holes = CrossSection.circle(holeR, 18).circularPattern(3, boltCircleR, 90);
    prof = prof.subtract(holes);
    const plateFrame = Frame3D.XY(zBack).translate(0, pivotY, 0);
    const plate = plateFrame.extrude(prof, plateT);
    const stemLen = zNeckEnd - zFront + 0.6;
    const stemR = Math.max(3.2, knuckleR * 0.72);
    const stem = Solid.cylinder(stemLen, stemR, stemR, 20, false)
      .rotateX(90)
      .translate(0, pivotY, zFront - 0.6);
    const solid = Solid.unionAll([plate, stem], meta);
    const port = new Port(
      opts.portName,
      Frame3D.fromOriginNormal([0, pivotY, zBack], [0, 0, -1], [1, 0, 0]),
      { kind: 'bolt_pattern', dia: holeR * 2, meta: { mount: kind, screwLenMm: opts.screwLen } },
    );
    return { solid, port };
  }

  if (kind === 'ball_stud') {
    const studFlangeZ = zFront - 2.0;
    const ballR = Math.max(3.4, knuckleR * 0.68);
    const shankR = Math.max(2.6, ballR * 0.65);
    const hexR = Math.max(shankR + 2.2, ballR * 1.15);
    const flangeT = 3.2;
    const studBody = Solid.unionAll([
      Solid.cylinder(flangeT, hexR, hexR, 6, false).rotateX(90).translate(0, pivotY, studFlangeZ - flangeT),
      Solid.cylinder(zNeckEnd - studFlangeZ + 0.4, shankR, shankR, 20, false).rotateX(90).translate(0, pivotY, studFlangeZ - 0.4),
      Solid.sphere(ballR, 20, 12).translate(0, pivotY, zNeckEnd),
    ], meta);
    const port = new Port(
      opts.portName,
      Frame3D.fromOriginNormal([0, pivotY, studFlangeZ - flangeT], [0, 0, -1], [1, 0, 0]),
      { kind: 'bolt_pattern', dia: shankR * 2, meta: { mount: kind, screwLenMm: opts.screwLen } },
    );
    return { solid: studBody, port };
  }

  // 'clevis' twin-ear U-bracket with pin bore along Z
  const pinR = Math.max(2.2, knuckleR * 0.46);
  const earR = Math.max(pinR * 1.9, knuckleR * 1.05);
  const earT = Math.max(2.6, knuckleR * 0.46);
  const gapHalf = eyeW * 0.5 + 0.45;
  const backOffset = earR + Math.max(5, knuckleR * 0.9);
  const bridgeT = Math.max(3.0, earT * 1.15);

  let earProf = CrossSection.circle(earR, 24);
  const earExt = CrossSection.rect(earR * 2, earR * 1.3, true).translate(0, dirSign * earR * 0.65);
  earProf = earProf.union(earExt).subtract(CrossSection.circle(pinR, 20));

  const earL = Frame3D.XY(-gapHalf - earT).translate(0, pivotY, 0).extrude(earProf, earT);
  const earRhs = Frame3D.XY(gapHalf).translate(0, pivotY, 0).extrude(earProf, earT);
  const bridgeW = earR * 2;
  const bridgeD = (gapHalf + earT) * 2;
  const bridgeY = pivotY + dirSign * (backOffset - bridgeT * 0.5);
  const bridge = Solid.box(bridgeW, bridgeT, bridgeD, true).translate(0, bridgeY, 0);
  const joinY = pivotY + dirSign * (earR * 1.12);
  const joinH = Math.max(1.8, backOffset - bridgeT - earR * 0.95 + 0.6);
  const riserL = Solid.box(bridgeW, joinH, earT, true).translate(0, joinY + dirSign * (joinH * 0.5 - 0.3), -gapHalf - earT * 0.5);
  const riserR = Solid.box(bridgeW, joinH, earT, true).translate(0, joinY + dirSign * (joinH * 0.5 - 0.3), gapHalf + earT * 0.5);
  const solid = Solid.unionAll([earL, earRhs, riserL, riserR, bridge], meta);
  const mountY = pivotY + dirSign * backOffset;
  const port = new Port(
    opts.portName,
    Frame3D.fromOriginNormal([0, mountY, 0], [0, dirSign, 0], [1, 0, 0]),
    { kind: 'bolt_pattern', dia: pinR * 2, meta: { mount: kind, pinDiaMm: pinR * 2 } },
  );
  return { solid, port };
}

export const gasStrutComponent = defineComponent({
  id: 'gas-strut',
  version: '1.0.0',
  title: 'Gas Strut',
  description: 'Parametric lift support gas spring along +Y from base_pivot to rod_pivot with swappable end brackets.',
  domain: 'mechanical',
  role: 'cots',
  tags: ['cots', 'actuator', 'gas-spring', 'cabinet', 'lid-support'],
  ports: {
    base_pivot: { kind: 'pin' },
    rod_pivot: { kind: 'pin' },
    base_mount: { kind: 'bolt_pattern' },
    rod_mount: { kind: 'bolt_pattern' },
  },
  params: {
    extendedLen: { type: 'length', default: '248 mm', min: '80 mm', max: '1200 mm', label: 'Extended Length' },
    barrelLen: { type: 'length', default: '120 mm', min: '30 mm', max: (p) => p.extendedLen - 20, maxFormula: 'extendedLen - 20', dependsOn: ['extendedLen'], label: 'Barrel Length' },
    stroke: { type: 'length', default: '82 mm', min: '15 mm', max: (p) => Math.max(15, p.barrelLen - 8), maxFormula: 'max(15, barrelLen - 8)', dependsOn: ['barrelLen'], label: 'Stroke' },
    barrelDia: { type: 'length', default: '15 mm', min: '8 mm', max: '50 mm', label: 'Barrel Diameter' },
    rodDia: { type: 'length', default: '6 mm', min: '3 mm', max: (p) => p.barrelDia * 0.7, maxFormula: 'barrelDia * 0.7', dependsOn: ['barrelDia'], label: 'Rod Diameter' },
    forceN: { type: 'number', default: 100, min: 10, max: 5000, label: 'Force (N)' },
    extension: { type: 'length', default: null, nullable: true, min: 0, max: (p) => p.stroke, maxFormula: 'stroke', dependsOn: ['stroke'], label: 'Extension' },
    baseMount: { type: 'enum', default: 'flat_2slot', options: ['flat_2slot', 'round_3hole', 'ball_stud', 'clevis'], label: 'Base Mount' },
    rodMount: { type: 'enum', default: 'round_3hole', options: ['round_3hole', 'flat_2slot', 'ball_stud', 'clevis'], label: 'Rod Mount' },
    basePlateLen: { type: 'length', default: '40 mm', min: '20 mm', max: '100 mm', label: 'Base Plate Length' },
    basePlateW: { type: 'length', default: '15 mm', min: '8 mm', max: '50 mm', label: 'Base Plate Width' },
    rodPlateDia: { type: 'length', default: '30 mm', min: '16 mm', max: '70 mm', label: 'Rod Plate Diameter' },
    screwLen: { type: 'length', default: '16 mm', min: '8 mm', max: '50 mm', label: 'Screw Length' },
  },
  build(forge, p) {
    const { Solid, CrossSection } = forge;
    const warnings = [];
    const hints = [];

    const extendedLen = p.extendedLen;
    const barrelLen = p.barrelLen;
    const stroke = p.stroke;
    const compressedLen = extendedLen - stroke;
    const effExt = p.extension === null ? stroke : p.extension;
    const currentLen = compressedLen + effExt;
    const barrelR = p.barrelDia * 0.5;
    const rodR = p.rodDia * 0.5;

    const spare = Math.max(0, extendedLen - barrelLen - stroke);
    const barrelStartY = Math.max(3, Math.min(13, spare * 0.27));
    const glandH = Math.max(3, Math.min(9, spare * 0.19));
    const rodCapLen = Math.max(4, Math.min(13, spare * 0.27));
    const barrelEndY = barrelStartY + barrelLen;
    const glandEndY = barrelEndY + glandH;

    const knuckleR = Math.max(
      4.0,
      Math.min(
        barrelR * 0.78,
        14,
        Math.max(4.0, barrelStartY - 1.2),
        Math.max(4.0, rodCapLen - 1.2),
      ),
    );
    const eyeW = Math.max(5.5, p.barrelDia * 0.56);
    const neckLen = _cgCalcNeckLen(knuckleR, eyeW);

    if (compressedLen < barrelEndY + 2) {
      warnings.push(
        `Compressed length (${compressedLen.toFixed(1)} mm) is tighter than barrel end (${barrelEndY.toFixed(1)} mm); check extendedLen/barrelLen/stroke.`,
      );
      hints.push('Increase extendedLen or reduce barrelLen/stroke so gland clears rod end cap when compressed.');
    }

    const rodTopY = Math.max(barrelStartY + 8, currentLen - rodCapLen);
    const minEngagement = Math.min(18, Math.max(6, barrelLen * 0.16));
    const bottomClear = Math.min(6, Math.max(2, barrelLen * 0.06));
    const minRodLen = (extendedLen - rodCapLen) - (barrelEndY - minEngagement);
    const maxRodLen = Math.max(4, (compressedLen - rodCapLen) - (barrelStartY + bottomClear));
    const rodLen = Math.max(4, Math.min(maxRodLen, Math.max(minRodLen, 0.5 * (minRodLen + maxRodLen))));
    const rodBotY = rodTopY - rodLen;

    const endCapBase = _cgBuildBaseEndCap(Solid, barrelStartY, barrelR, knuckleR, eyeW, neckLen, p.baseMount, {
      name: 'end_cap_base',
      color: [0.22, 0.26, 0.32],
      metalness: 0.45,
      roughness: 0.48,
      material: 'Steel',
    });

    const barrel = Solid.cylinder(barrelLen, barrelR, barrelR, 28, false, {
      name: 'barrel',
      color: [0.68, 0.73, 0.79],
      metalness: 0.72,
      roughness: 0.30,
      material: 'Aluminum',
    }).translate(0, barrelStartY, 0);

    const glandCollar = _cgBuildGlandCollar(CrossSection, barrelEndY, glandH, barrelR, rodR, {
      name: 'gland_collar',
      color: [0.26, 0.31, 0.38],
      metalness: 0.65,
      roughness: 0.42,
      material: 'Steel',
    });

    const rod = Solid.cylinder(rodLen, rodR, rodR, 24, false, {
      name: 'rod',
      color: [0.88, 0.91, 0.95],
      metalness: 0.92,
      roughness: 0.14,
      material: 'Chrome Steel',
    }).translate(0, rodBotY, 0);

    const endCapRod = _cgBuildRodEndCap(Solid, currentLen, rodCapLen, rodR, knuckleR, eyeW, neckLen, p.rodMount, {
      name: 'end_cap_rod',
      color: [0.22, 0.26, 0.32],
      metalness: 0.45,
      roughness: 0.48,
      material: 'Steel',
    });

    const baseBuilt = _cgBuildMountBracket(CrossSection, Solid, p.baseMount, 0, -1, {
      knuckleR,
      eyeW,
      barrelR,
      neckLen,
      plateLen: p.basePlateLen,
      plateW: p.basePlateW,
      plateDia: p.rodPlateDia,
      screwLen: p.screwLen,
      portName: 'base_mount',
    }, {
      name: 'base_bracket',
      color: [0.58, 0.63, 0.70],
      metalness: 0.70,
      roughness: 0.34,
      material: 'Zinc Steel',
    });

    const rodBuilt = _cgBuildMountBracket(CrossSection, Solid, p.rodMount, currentLen, 1, {
      knuckleR,
      eyeW,
      barrelR,
      neckLen,
      plateLen: p.basePlateLen,
      plateW: p.basePlateW,
      plateDia: p.rodPlateDia,
      screwLen: p.screwLen,
      portName: 'rod_mount',
    }, {
      name: 'rod_bracket',
      color: [0.58, 0.63, 0.70],
      metalness: 0.70,
      roughness: 0.34,
      material: 'Zinc Steel',
    });

    const bodyKeepout = Solid.cylinder(currentLen, barrelR + 3, barrelR + 3, 20, false, {
      name: 'body_keepout',
      role: 'keepout',
      color: [0.22, 0.74, 0.97],
      roughness: 0.6,
      metalness: 0.1,
    });

    const pinDia = Math.max(4, knuckleR * 0.92);
    const ports = {
      base_pivot: new Port('base_pivot', Frame3D.fromOriginNormal([0, 0, 0], [0, 1, 0], [1, 0, 0]), {
        kind: 'pin',
        dia: _cgRound2(pinDia),
      }),
      rod_pivot: new Port('rod_pivot', Frame3D.fromOriginNormal([0, currentLen, 0], [0, 1, 0], [1, 0, 0]), {
        kind: 'pin',
        dia: _cgRound2(pinDia),
      }),
      base_mount: baseBuilt.port,
      rod_mount: rodBuilt.port,
    };

    const fixedParts = ['end_cap_base', 'barrel', 'gland_collar', 'base_bracket'];
    const movingParts = ['rod', 'end_cap_rod', 'rod_bracket'];
    const internalPairs = [
      ['end_cap_base', 'barrel'],
      ['barrel', 'gland_collar'],
      ['barrel', 'rod'],
      ['gland_collar', 'rod'],
      ['rod', 'end_cap_rod'],
    ];
    if (p.baseMount === 'ball_stud') internalPairs.push(['end_cap_base', 'base_bracket']);
    if (p.rodMount === 'ball_stud') internalPairs.push(['end_cap_rod', 'rod_bracket']);

    const iRod = (Math.PI * Math.pow(p.rodDia, 4)) / 64;
    const lExposedMax = Math.max(1, Math.max(stroke, extendedLen - barrelLen));
    const rodBucklingPcrN = (Math.PI * Math.PI * _cgSteelE * iRod) / (lExposedMax * lExposedMax);
    const rodBucklingSF = rodBucklingPcrN / p.forceN;
    if (rodBucklingSF < 2.0) {
      warnings.push(`Gas strut rod buckling safety factor is low (${rodBucklingSF.toFixed(2)}).`);
      hints.push('Increase rodDia or reduce stroke/forceN for adequate buckling margin.');
    }

    const metrics = {
      forceN: _cgRound2(p.forceN),
      forceLb: _cgRound2(p.forceN / _cgNPerLb),
      compressedLenMm: _cgRound2(compressedLen),
      extendedLenMm: _cgRound2(extendedLen),
      currentLenMm: _cgRound2(currentLen),
      strokeMm: _cgRound2(stroke),
      extensionMm: _cgRound2(effExt),
      barrelLenMm: _cgRound2(barrelLen),
      barrelDiaMm: _cgRound2(p.barrelDia),
      rodDiaMm: _cgRound2(p.rodDia),
      glandEndYMm: _cgRound2(glandEndY),
      rodBucklingPcrN: _cgRound2(rodBucklingPcrN),
      rodBucklingSF: _cgRound2(rodBucklingSF),
    };

    return {
      title: `Gas Strut ${Math.round(p.forceN)}N ${Math.round(extendedLen)}mm`,
      parts: [endCapBase, barrel, glandCollar, baseBuilt.solid, rod, endCapRod, rodBuilt.solid],
      keepouts: [bodyKeepout],
      ports,
      dof: {
        extension: {
          param: 'extension',
          kind: 'prismatic',
          fromPort: 'base_pivot',
          toPort: 'rod_pivot',
          min: 0,
          max: stroke,
          compressedLen,
          extendedLen,
          fixedParts,
          movingParts,
        },
      },
      fixedParts,
      movingParts,
      internalPairs,
      metrics,
      warnings,
      hints,
    };
  },
});

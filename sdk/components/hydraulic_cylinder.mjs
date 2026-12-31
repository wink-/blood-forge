// Parametric welded clevis/tang hydraulic cylinder (`hydraulic-cylinder`) for blood-forge.
// Oriented along +Y from `base_pin` ([0, 0, 0]) to `rod_pin` ([0, currentLen, 0]).
// Zero-dependency ESM module; all private helpers/constants use the `_ch` prefix
// for pack_studio.mjs and Worker single-file concatenation safety.

import { defineComponent } from '../component.mjs';
import { Frame3D, Port } from '../frame3d.mjs';

const _chSteelE = 200000; // MPa (N/mm^2)
const _chPinYieldMpa = 450; // AISI 1045 / Grade 8 conservative yield
const _chShearFactor = 0.58;
const _chNPerLb = 4.4482216152605;
const _chMmPerIn = 25.4;

function _chRound2(n) {
  return n === 0 ? 0 : Math.round(n * 100) / 100;
}

function _chBuildPinMount(CrossSection, Solid, kind, pinY, attachDir, spec, meta) {
  const pinR = spec.pinR;
  const earR = spec.earR;
  const earT = spec.earT;
  const eyeW = spec.eyeW;
  const gapHalf = spec.clevisGap * 0.5;
  const mountH = spec.mountH;
  const neckR = spec.neckR;

  let earProf = CrossSection.circle(earR, 28);
  const extH = Math.max(pinR * 2, mountH * 0.72);
  earProf = earProf.union(
    CrossSection.rect(earR * 2, extH, true).translate(0, attachDir * (extH * 0.5)),
  );
  earProf = earProf.subtract(CrossSection.circle(pinR, 24));

  const solids = [];
  if (kind === 'clevis') {
    solids.push(Frame3D.XY(-gapHalf - earT).translate(0, pinY, 0).extrude(earProf, earT));
    solids.push(Frame3D.XY(gapHalf).translate(0, pinY, 0).extrude(earProf, earT));
    const bridgeBotDist = Math.max(pinR + 3.0, earR * 0.72);
    const bridgeH = Math.max(4, mountH - bridgeBotDist);
    const bridgeCenterY = pinY + attachDir * (bridgeBotDist + bridgeH * 0.5);
    const bridgeD = (gapHalf + earT) * 2;
    solids.push(Solid.box(earR * 2, bridgeH, bridgeD, true).translate(0, bridgeCenterY, 0));
  } else {
    solids.push(Frame3D.XY(-eyeW * 0.5).translate(0, pinY, 0).extrude(earProf, eyeW));
    const collarBotDist = Math.max(pinR + 3.0, earR * 0.72);
    const collarH = Math.max(4, mountH - collarBotDist);
    const collarY = attachDir > 0 ? pinY + collarBotDist : pinY - mountH;
    solids.push(Solid.cylinder(collarH, neckR, neckR, 24, false).translate(0, collarY, 0));
  }

  return Solid.unionAll(solids, meta);
}

function _chBuildGland(CrossSection, barrelEndY, glandH, outerR, rodR, meta) {
  const innerR = rodR + 0.35;
  const bodyR = outerR + 2.0;
  const lipR = Math.max(innerR + 2.2, Math.min(bodyR - 2.5, rodR + Math.max(6, (outerR - rodR) * 0.42)));
  const pts = [
    [innerR, 0],
    [bodyR, 0],
    [bodyR, glandH * 0.76],
    [lipR, glandH * 0.84],
    [lipR, glandH],
    [innerR, glandH],
  ];
  return CrossSection.from(pts).revolve(32, 360).translate(0, barrelEndY, 0).withMeta(meta);
}

function _chSaePortInfo(boreIn) {
  if (boreIn <= 1.75) return { thread: 'SAE-6 (9/16-18)', diaMm: 14.3, bossR: 11.5 };
  if (boreIn <= 3.5) return { thread: 'SAE-8 (3/4-16)', diaMm: 19.05, bossR: 14.0 };
  return { thread: 'SAE-12 (1-1/16-12)', diaMm: 27.0, bossR: 18.5 };
}

export const hydraulicCylinderComponent = defineComponent({
  id: 'hydraulic-cylinder',
  version: '1.0.0',
  title: 'Hydraulic Cylinder',
  description: 'Welded clevis/tang double-acting hydraulic cylinder along +Y from base_pin to rod_pin.',
  domain: 'mechanical',
  role: 'cots',
  tags: ['cots', 'hydraulic', 'cylinder', 'actuator', 'heavy-equipment'],
  ports: {
    base_pin: { kind: 'pin' },
    rod_pin: { kind: 'pin' },
    fluid_port_a: { kind: 'pipe' },
    fluid_port_b: { kind: 'pipe' },
  },
  params: {
    bore: { type: 'length', default: '2 in', min: '0.75 in', max: '12 in', label: 'Bore Diameter' },
    rodDia: { type: 'length', default: '1 in', min: '0.375 in', max: (p) => p.bore * 0.85, maxFormula: 'bore * 0.85', dependsOn: ['bore'], label: 'Rod Diameter' },
    stroke: { type: 'length', default: '12 in', min: '2 in', max: '120 in', label: 'Stroke' },
    pressurePsi: { type: 'number', default: 2500, min: 100, max: 6000, label: 'Working Pressure (PSI)' },
    wallThickness: { type: 'length', default: '0.25 in', min: '0.125 in', max: '1.5 in', label: 'Wall Thickness' },
    pinDia: { type: 'length', default: '0.75 in', min: '0.375 in', max: '4 in', label: 'Pin Diameter' },
    mountA: { type: 'enum', default: 'clevis', options: ['clevis', 'tang'], label: 'Base Mount' },
    mountB: { type: 'enum', default: 'clevis', options: ['clevis', 'tang'], label: 'Rod Mount' },
    extension: { type: 'length', default: 0, min: 0, max: (p) => p.stroke, maxFormula: 'stroke', dependsOn: ['stroke'], label: 'Extension' },
  },
  build(forge, p) {
    const { Solid, CrossSection } = forge;
    const warnings = [];
    const hints = [];

    const boreR = p.bore * 0.5;
    const outerR = boreR + p.wallThickness;
    const rodR = p.rodDia * 0.5;
    const pinR = p.pinDia * 0.5;
    const earR = Math.max(pinR * 1.9, pinR + 8);
    const eyeW = Math.max(12, Math.min(outerR * 1.15, p.pinDia * 1.4));
    const earT = Math.max(6, Math.min(eyeW * 0.55, p.pinDia * 0.48));
    const clevisGap = eyeW + 2;
    const mountH = earR + Math.max(12, earR * 0.85);
    const capH = Math.max(14, Math.min(34, p.bore * 0.45));
    const glandH = Math.max(18, Math.min(44, p.bore * 0.58));
    const engagement = Math.min(18, Math.max(10, p.bore * 0.28));
    const pistonAllowance = Math.max(24, p.bore * 0.55, engagement + 10);
    const barrelLen = p.stroke + pistonAllowance;

    const baseCapStartY = mountH;
    const barrelStartY = baseCapStartY + capH;
    const barrelEndY = barrelStartY + barrelLen;
    const glandEndY = barrelEndY + glandH;
    const compressedLen = glandEndY + mountH;
    const extendedLen = compressedLen + p.stroke;
    const currentLen = compressedLen + p.extension;

    const rodTopY = currentLen - mountH;
    const rodLen = p.stroke + glandH + engagement;
    const rodBotY = rodTopY - rodLen;

    const boreIn = p.bore / _chMmPerIn;
    const rodDiaIn = p.rodDia / _chMmPerIn;
    const portInfo = _chSaePortInfo(boreIn);
    const bossLen = Math.max(14, portInfo.bossR * 1.1);
    const bossEmbed = Math.min(3.5, Math.max(1.5, p.wallThickness * 0.5));
    const bossSpan = bossLen + bossEmbed;
    const portOffsetY = Math.min(Math.max(portInfo.bossR + 6, 24), barrelLen * 0.22);
    const portAY = barrelStartY + portOffsetY;
    const portBY = barrelEndY - portOffsetY;
    const portTipX = outerR + bossLen;
    const hoseLen = Math.max(50, p.bore * 1.1);
    const hoseR = Math.max(12, portInfo.bossR * 1.25);

    const clevisBase = _chBuildPinMount(CrossSection, Solid, p.mountA, 0, 1, {
      pinR,
      earR,
      earT,
      eyeW,
      clevisGap,
      mountH,
      neckR: Math.max(rodR + 4, outerR * 0.72),
    }, {
      name: 'clevis_base',
      color: [0.22, 0.26, 0.32],
      metalness: 0.65,
      roughness: 0.42,
      material: 'Steel',
    });

    const baseCap = Solid.cylinder(capH, outerR + 2.5, outerR + 2.5, 32, false, {
      name: 'base_cap',
      color: [0.11, 0.31, 0.85],
      metalness: 0.58,
      roughness: 0.36,
      material: 'Steel',
    }).translate(0, baseCapStartY, 0);

    const barrel = Solid.cylinder(barrelLen, outerR, outerR, 32, false, {
      name: 'barrel',
      color: [0.15, 0.39, 0.92],
      metalness: 0.58,
      roughness: 0.34,
      material: 'Steel',
    }).translate(0, barrelStartY, 0);

    const gland = _chBuildGland(CrossSection, barrelEndY, glandH, outerR, rodR, {
      name: 'gland',
      color: [0.28, 0.33, 0.41],
      metalness: 0.72,
      roughness: 0.36,
      material: 'Steel',
    });

    const portBossA = Solid.cylinder(bossSpan, portInfo.bossR, portInfo.bossR, 20, false, {
      name: 'port_boss_a',
      color: [0.40, 0.46, 0.55],
      metalness: 0.75,
      roughness: 0.35,
      material: 'Steel',
    }).rotateZ(-90).translate(outerR - bossEmbed, portAY, 0);

    const portBossB = Solid.cylinder(bossSpan, portInfo.bossR, portInfo.bossR, 20, false, {
      name: 'port_boss_b',
      color: [0.40, 0.46, 0.55],
      metalness: 0.75,
      roughness: 0.35,
      material: 'Steel',
    }).rotateZ(-90).translate(outerR - bossEmbed, portBY, 0);

    const rod = Solid.cylinder(rodLen, rodR, rodR, 28, false, {
      name: 'rod',
      color: [0.89, 0.92, 0.96],
      metalness: 0.94,
      roughness: 0.12,
      material: 'Chrome Steel',
    }).translate(0, rodBotY, 0);

    const clevisRod = _chBuildPinMount(CrossSection, Solid, p.mountB, currentLen, -1, {
      pinR,
      earR,
      earT,
      eyeW,
      clevisGap,
      mountH,
      neckR: Math.max(rodR + 3.5, pinR + 4),
    }, {
      name: 'clevis_rod',
      color: [0.22, 0.26, 0.32],
      metalness: 0.65,
      roughness: 0.42,
      material: 'Steel',
    });

    const hoseKeepoutA = Solid.cylinder(hoseLen, hoseR, hoseR, 20, false, {
      name: 'hose_keepout_a',
      role: 'keepout',
      color: [0.22, 0.74, 0.97],
      roughness: 0.6,
      metalness: 0.1,
    }).rotateZ(-90).translate(portTipX, portAY, 0);

    const hoseKeepoutB = Solid.cylinder(hoseLen, hoseR, hoseR, 20, false, {
      name: 'hose_keepout_b',
      role: 'keepout',
      color: [0.22, 0.74, 0.97],
      roughness: 0.6,
      metalness: 0.1,
    }).rotateZ(-90).translate(portTipX, portBY, 0);

    const ports = {
      base_pin: new Port('base_pin', Frame3D.fromOriginNormal([0, 0, 0], [0, 0, 1], [1, 0, 0]), {
        kind: 'pin',
        dia: _chRound2(p.pinDia),
      }),
      rod_pin: new Port('rod_pin', Frame3D.fromOriginNormal([0, currentLen, 0], [0, 0, 1], [1, 0, 0]), {
        kind: 'pin',
        dia: _chRound2(p.pinDia),
      }),
      fluid_port_a: new Port('fluid_port_a', Frame3D.fromOriginNormal([portTipX, portAY, 0], [1, 0, 0], [0, 1, 0]), {
        kind: 'pipe',
        dia: portInfo.diaMm,
        thread: portInfo.thread,
        clearLen: _chRound2(hoseLen),
      }),
      fluid_port_b: new Port('fluid_port_b', Frame3D.fromOriginNormal([portTipX, portBY, 0], [1, 0, 0], [0, 1, 0]), {
        kind: 'pipe',
        dia: portInfo.diaMm,
        thread: portInfo.thread,
        clearLen: _chRound2(hoseLen),
      }),
    };

    const fixedParts = ['clevis_base', 'base_cap', 'barrel', 'gland', 'port_boss_a', 'port_boss_b'];
    const movingParts = ['rod', 'clevis_rod'];
    const internalPairs = [
      ['barrel', 'rod'],
      ['gland', 'rod'],
      ['barrel', 'port_boss_a'],
      ['barrel', 'port_boss_b'],
    ];

    const pushAreaIn2 = Math.PI * (boreIn * 0.5) * (boreIn * 0.5);
    const pullAreaIn2 = Math.PI * ((boreIn * 0.5) * (boreIn * 0.5) - (rodDiaIn * 0.5) * (rodDiaIn * 0.5));
    const pushForceLb = p.pressurePsi * pushAreaIn2;
    const pullForceLb = p.pressurePsi * pullAreaIn2;
    const pushForceN = pushForceLb * _chNPerLb;
    const pullForceN = pullForceLb * _chNPerLb;

    const iRod = (Math.PI * Math.pow(p.rodDia, 4)) / 64;
    const lBuckle = Math.max(1, extendedLen);
    const rodBucklingPcrN = (Math.PI * Math.PI * _chSteelE * iRod) / (lBuckle * lBuckle);
    const rodBucklingSF = rodBucklingPcrN / pushForceN;

    const pinAreaMm2 = Math.PI * pinR * pinR;
    const pinShearCapacityN = 2 * pinAreaMm2 * _chShearFactor * _chPinYieldMpa;
    const pinShearSF = pinShearCapacityN / pushForceN;

    if (rodBucklingSF < 1.5) {
      warnings.push(`Rod Euler buckling SF at full extension is ${rodBucklingSF.toFixed(2)} (< 1.5) under ${Math.round(pushForceLb)} lb push load.`);
      hints.push('Increase rodDia, reduce stroke, or lower pressurePsi to keep rodBucklingSF >= 1.5.');
    }
    if (pinShearSF < 1.5) {
      warnings.push(`Double-shear clevis pin SF is ${pinShearSF.toFixed(2)} (< 1.5) under ${Math.round(pushForceLb)} lb push load.`);
      hints.push('Increase pinDia or upgrade pin steel strength.');
    }

    const metrics = {
      boreMm: _chRound2(p.bore),
      rodDiaMm: _chRound2(p.rodDia),
      strokeMm: _chRound2(p.stroke),
      extensionMm: _chRound2(p.extension),
      closedLenMm: _chRound2(compressedLen),
      compressedLenMm: _chRound2(compressedLen),
      extendedLenMm: _chRound2(extendedLen),
      currentLenMm: _chRound2(currentLen),
      pushForceLb: _chRound2(pushForceLb),
      pushForceN: _chRound2(pushForceN),
      pullForceLb: _chRound2(pullForceLb),
      pullForceN: _chRound2(pullForceN),
      rodBucklingPcrN: _chRound2(rodBucklingPcrN),
      rodBucklingSF: _chRound2(rodBucklingSF),
      pinShearCapacityN: _chRound2(pinShearCapacityN),
      pinShearSF: _chRound2(pinShearSF),
      pressurePsi: _chRound2(p.pressurePsi),
    };

    return {
      title: `Hydraulic Cylinder ${boreIn.toFixed(1).replace(/\.0$/, '')}" × ${(p.stroke / _chMmPerIn).toFixed(1).replace(/\.0$/, '')}"`,
      parts: [clevisBase, baseCap, barrel, gland, portBossA, portBossB, rod, clevisRod],
      keepouts: [hoseKeepoutA, hoseKeepoutB],
      ports,
      dof: {
        extension: {
          param: 'extension',
          kind: 'prismatic',
          fromPort: 'base_pin',
          toPort: 'rod_pin',
          min: 0,
          max: p.stroke,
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

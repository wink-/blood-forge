// Parametric NEMA 17 / 23 / 34 stepper motor (`nema-stepper`) for blood-forge.
// Faceplate sits on Y = 0 with pilot boss and output shaft pointing +Y; body extends to Y = -bodyLen.
// Zero-dependency ESM module; all private helpers/constants use the `_cn` prefix
// for pack_studio.mjs and Worker single-file concatenation safety.

import { defineComponent } from '../component.mjs';
import { Frame3D, Port } from '../frame3d.mjs';

const _cnSpecs = Object.freeze({
  nema17: Object.freeze({
    flange: 42.3,
    boltSquare: 31.0,
    boltDia: 3.0,
    thread: 'M3',
    pilotDia: 22.0,
    pilotH: 2.0,
    bodyLen: 40,
    shaftDia: 5.0,
    shaftLen: 24,
    chamfer: 4.5,
    endbellH: 9.0,
    connW: 16,
    connH: 6.5,
    connD: 8.5,
    baseMass: 0.06,
    massPerMm: 0.0055,
  }),
  nema23: Object.freeze({
    flange: 57.2,
    boltSquare: 47.14,
    boltDia: 5.2,
    thread: 'M5',
    pilotDia: 38.1,
    pilotH: 1.6,
    bodyLen: 56,
    shaftDia: 6.35,
    shaftLen: 21,
    chamfer: 5.5,
    endbellH: 10.5,
    connW: 19,
    connH: 8.0,
    connD: 9.5,
    baseMass: 0.14,
    massPerMm: 0.0095,
  }),
  nema34: Object.freeze({
    flange: 86.0,
    boltSquare: 69.6,
    boltDia: 6.5,
    thread: 'M6',
    pilotDia: 73.0,
    pilotH: 1.6,
    bodyLen: 80,
    shaftDia: 14.0,
    shaftLen: 32,
    chamfer: 8.0,
    endbellH: 13.5,
    connW: 24,
    connH: 10.0,
    connD: 11.0,
    baseMass: 0.35,
    massPerMm: 0.024,
  }),
});

const _cnDirVecs = Object.freeze({
  '+X': Object.freeze([1, 0, 0]),
  '-X': Object.freeze([-1, 0, 0]),
  '+Z': Object.freeze([0, 0, 1]),
  '-Z': Object.freeze([0, 0, -1]),
});

function _cnRound2(n) {
  return n === 0 ? 0 : Math.round(n * 100) / 100;
}

function _cnChamferedSquare(CrossSection, size, chamfer) {
  const h = size * 0.5;
  const c = Math.max(0.5, Math.min(chamfer, h * 0.45));
  return CrossSection.from([[
    [h - c, -h],
    [h, -h + c],
    [h, h - c],
    [h - c, h],
    [-h + c, h],
    [-h, h - c],
    [-h, -h + c],
    [-h + c, -h],
  ]]);
}

export const nemaStepperComponent = defineComponent({
  id: 'nema-stepper',
  version: '1.0.0',
  title: 'NEMA Stepper Motor',
  description: 'Parametric NEMA 17/23/34 stepper motor with chamfered aluminum endbells, laminated stator, pilot boss, optional D-flat/rear shaft, and JST connector.',
  domain: 'robotics',
  role: 'cots',
  tags: ['nema', 'stepper', 'motor', 'nema17', 'nema23', 'nema34', 'cnc', 'robotics'],
  ports: {
    face_mount: { kind: 'bolt_pattern' },
    shaft_tip: { kind: 'shaft' },
    connector: { kind: 'generic' },
  },
  params: {
    size: { type: 'enum', default: 'nema17', options: ['nema17', 'nema23', 'nema34'], label: 'Frame Size' },
    bodyLen: {
      type: 'length',
      default: (p) => _cnSpecs[p.size].bodyLen,
      min: '20 mm',
      max: '160 mm',
      label: 'Body Length',
    },
    shaftDia: {
      type: 'length',
      default: (p) => _cnSpecs[p.size].shaftDia,
      min: '3 mm',
      max: '20 mm',
      label: 'Shaft Diameter',
    },
    shaftLen: {
      type: 'length',
      default: (p) => _cnSpecs[p.size].shaftLen,
      min: '10 mm',
      max: '80 mm',
      label: 'Shaft Length',
    },
    dFlat: { type: 'boolean', default: true, label: 'D-Flat Shaft' },
    rearShaft: { type: 'boolean', default: false, label: 'Rear Shaft' },
    connectorDir: { type: 'enum', default: '+X', options: ['+X', '-X', '+Z', '-Z'], label: 'Connector Side' },
  },
  build(forge, p) {
    const { Solid, CrossSection } = forge;
    const warnings = [];
    const hints = [];

    const spec = _cnSpecs[p.size] || _cnSpecs.nema17;
    const halfFlange = spec.flange * 0.5;
    const endbellH = Math.min(spec.endbellH, p.bodyLen * 0.30);
    const statorH = Math.max(4, p.bodyLen - 2 * endbellH);
    const pilotR = spec.pilotDia * 0.5;
    const shaftR = p.shaftDia * 0.5;

    if (p.shaftDia > spec.pilotDia - 1.5) {
      warnings.push(
        `shaftDia (${p.shaftDia.toFixed(2)} mm) approaches or exceeds ${p.size} pilotDia (${spec.pilotDia.toFixed(1)} mm); verify shaft coupling clearance.`,
      );
      hints.push('Reduce shaftDia or step up to a larger NEMA frame size.');
    }

    const aluMeta = (name) => ({
      name,
      color: [0.76, 0.79, 0.82],
      metalness: 0.88,
      roughness: 0.28,
      material: 'Aluminum',
    });

    // Front aluminum endbell with 4 corner mounting holes (top face at Y = 0).
    let frontCS = _cnChamferedSquare(CrossSection, spec.flange, spec.chamfer);
    const halfSq = spec.boltSquare * 0.5;
    const hole = CrossSection.circle(spec.boltDia * 0.5, 18);
    frontCS = frontCS
      .subtract(hole.translate(halfSq, halfSq))
      .subtract(hole.translate(halfSq, -halfSq))
      .subtract(hole.translate(-halfSq, halfSq))
      .subtract(hole.translate(-halfSq, -halfSq));
    const frontEndbell = Frame3D.XZ(-endbellH).extrude(frontCS, endbellH, { meta: aluMeta('front_endbell') });

    // Laminated dark stator stack recessed slightly inside the flange.
    const statorCS = _cnChamferedSquare(CrossSection, spec.flange - 1.2, spec.chamfer + 0.6);
    const statorCore = Frame3D.XZ(-endbellH - statorH).extrude(statorCS, statorH, {
      meta: {
        name: 'stator_core',
        color: [0.15, 0.16, 0.19],
        metalness: 0.55,
        roughness: 0.56,
        material: 'Laminated Steel',
      },
    });

    // Rear aluminum endbell (bottom face at Y = -bodyLen).
    const rearCS = _cnChamferedSquare(CrossSection, spec.flange, spec.chamfer);
    const rearEndbell = Frame3D.XZ(-p.bodyLen).extrude(rearCS, endbellH, { meta: aluMeta('rear_endbell') });

    // Pilot boss sitting on Y = 0.
    const pilotBoss = Solid.cylinder(spec.pilotH, pilotR, pilotR, 36, false, aluMeta('pilot_boss'));

    // Output shaft pointing +Y from top of pilot boss.
    let outputShaft;
    const shaftMeta = {
      name: 'output_shaft',
      color: [0.88, 0.91, 0.95],
      metalness: 0.94,
      roughness: 0.14,
      material: 'Hardened Steel',
    };
    if (p.dFlat) {
      const flatCut = CrossSection.rect(shaftR * 1.2, shaftR * 2.4, false).translate(shaftR * 0.8, -shaftR * 1.2);
      const dCS = CrossSection.circle(shaftR, 28).subtract(flatCut);
      outputShaft = Frame3D.XZ(spec.pilotH).extrude(dCS, p.shaftLen, { meta: shaftMeta });
    } else {
      outputShaft = Solid.cylinder(p.shaftLen, shaftR, shaftR, 28, false, shaftMeta).translate(0, spec.pilotH, 0);
    }

    const parts = [frontEndbell, statorCore, rearEndbell, pilotBoss, outputShaft];
    const internalPairs = [
      ['front_endbell', 'stator_core'],
      ['stator_core', 'rear_endbell'],
      ['front_endbell', 'pilot_boss'],
      ['pilot_boss', 'output_shaft'],
    ];

    if (p.rearShaft) {
      const rearShaftLen = Math.max(10, Math.min(p.shaftLen, 20));
      const rearShaft = Solid.cylinder(rearShaftLen, shaftR, shaftR, 24, false, {
        ...shaftMeta,
        name: 'rear_shaft',
      }).translate(0, -p.bodyLen - rearShaftLen, 0);
      parts.push(rearShaft);
      internalPairs.push(['rear_endbell', 'rear_shaft']);
    }

    // White JST connector housing mounted flush on the chosen rear endbell face.
    const dir = _cnDirVecs[p.connectorDir] || _cnDirVecs['+X'];
    const connH = Math.min(spec.connH, endbellH * 0.84);
    const connY = -p.bodyLen + endbellH * 0.5;
    const isX = dir[0] !== 0;
    const boxX = isX ? spec.connD : spec.connW;
    const boxZ = isX ? spec.connW : spec.connD;
    const connCenterX = dir[0] * (halfFlange + spec.connD * 0.5);
    const connCenterZ = dir[2] * (halfFlange + spec.connD * 0.5);
    const connectorBlock = Solid.box(boxX, connH, boxZ, true, {
      name: 'connector_block',
      color: [0.93, 0.93, 0.90],
      metalness: 0.02,
      roughness: 0.48,
      material: 'Nylon (JST)',
    }).translate(connCenterX, connY, connCenterZ);
    parts.push(connectorBlock);
    internalPairs.push(['rear_endbell', 'connector_block']);

    // 24 mm plug & wire-bend clearance keep-out extending outward along connectorDir.
    const koDepth = 24;
    const koX = isX ? koDepth : (spec.connW + 4);
    const koZ = isX ? (spec.connW + 4) : koDepth;
    const koCenterX = dir[0] * (halfFlange + spec.connD + koDepth * 0.5);
    const koCenterZ = dir[2] * (halfFlange + spec.connD + koDepth * 0.5);
    const connectorKeepout = Solid.box(koX, connH + 6, koZ, true, {
      name: 'connector_clearance',
      role: 'keepout',
      color: [0.22, 0.74, 0.97],
      roughness: 0.6,
      metalness: 0.1,
    }).translate(koCenterX, connY, koCenterZ);

    const connFaceX = dir[0] * (halfFlange + spec.connD);
    const connFaceZ = dir[2] * (halfFlange + spec.connD);
    const ports = {
      face_mount: new Port('face_mount', Frame3D.fromOriginNormal([0, 0, 0], [0, 1, 0], [1, 0, 0]), {
        kind: 'bolt_pattern',
        dia: spec.pilotDia,
        thread: spec.thread,
        meta: {
          size: p.size,
          flangeMm: spec.flange,
          boltSquareMm: spec.boltSquare,
          boltDiaMm: spec.boltDia,
          pilotDiaMm: spec.pilotDia,
          pilotHeightMm: spec.pilotH,
          holeCount: 4,
        },
      }),
      shaft_tip: new Port('shaft_tip', Frame3D.fromOriginNormal([0, spec.pilotH + p.shaftLen, 0], [0, 1, 0], [1, 0, 0]), {
        kind: 'shaft',
        dia: _cnRound2(p.shaftDia),
        meta: { dFlat: p.dFlat, shaftLen: _cnRound2(p.shaftLen) },
      }),
      connector: new Port('connector', Frame3D.fromOriginNormal([connFaceX, connY, connFaceZ], [dir[0], dir[1], dir[2]]), {
        kind: 'generic',
        meta: { subtype: 'connector', dir: p.connectorDir },
      }),
    };

    const massKg = spec.baseMass + spec.massPerMm * p.bodyLen;
    const metrics = {
      flangeMm: spec.flange,
      boltSquareMm: spec.boltSquare,
      pilotDiaMm: spec.pilotDia,
      bodyLenMm: _cnRound2(p.bodyLen),
      shaftDiaMm: _cnRound2(p.shaftDia),
      shaftLenMm: _cnRound2(p.shaftLen),
      massKg: _cnRound2(massKg),
    };

    return {
      title: `${p.size.toUpperCase()} Stepper (${Math.round(p.bodyLen)}mm)`,
      parts,
      keepouts: [connectorKeepout],
      ports,
      internalPairs,
      metrics,
      warnings,
      hints,
    };
  },
});

// Built-in standard COTS hardware parametric components for blood-forge.
// All private helpers use the `_hw` prefix for single-file bundle concatenation safety.

import { defineComponent, Frame3D, Port } from '../component.mjs';

const _HW_FASTENER_DIMS = Object.freeze({
  '1/4-20': { nominalMm: 6.35, hexAfMm: 11.1125, hexHeadHMm: 4.16, panHeadDMm: 12.7, panHeadHMm: 4.4, nutHMm: 5.556, locknutHMm: 7.938, washerIdMm: 7.14, washerOdMm: 15.875, washerTMm: 1.65, label: '1/4 in' },
  '#10-24': { nominalMm: 4.826, hexAfMm: 9.525, hexHeadHMm: 3.18, panHeadDMm: 9.47, panHeadHMm: 3.38, nutHMm: 3.3, locknutHMm: 6.35, washerIdMm: 5.56, washerOdMm: 12.7, washerTMm: 1.24, label: '#10' },
  '#6-32': { nominalMm: 3.505, hexAfMm: 7.938, hexHeadHMm: 2.38, panHeadDMm: 6.86, panHeadHMm: 2.46, nutHMm: 2.77, locknutHMm: 4.76, washerIdMm: 4.0, washerOdMm: 9.525, washerTMm: 0.81, label: '#6' },
  'M4': { nominalMm: 4.0, hexAfMm: 7.0, hexHeadHMm: 2.8, panHeadDMm: 8.0, panHeadHMm: 3.1, nutHMm: 3.2, locknutHMm: 5.0, washerIdMm: 4.3, washerOdMm: 9.0, washerTMm: 0.8, label: 'M4' },
  'M5': { nominalMm: 5.0, hexAfMm: 8.0, hexHeadHMm: 3.5, panHeadDMm: 10.0, panHeadHMm: 3.8, nutHMm: 4.7, locknutHMm: 5.0, washerIdMm: 5.3, washerOdMm: 10.0, washerTMm: 1.0, label: 'M5' },
  'M6': { nominalMm: 6.0, hexAfMm: 10.0, hexHeadHMm: 4.0, panHeadDMm: 12.0, panHeadHMm: 4.6, nutHMm: 5.2, locknutHMm: 6.0, washerIdMm: 6.4, washerOdMm: 12.0, washerTMm: 1.6, label: 'M6' },
  'M8': { nominalMm: 8.0, hexAfMm: 13.0, hexHeadHMm: 5.3, panHeadDMm: 16.0, panHeadHMm: 6.0, nutHMm: 6.8, locknutHMm: 8.0, washerIdMm: 8.4, washerOdMm: 16.0, washerTMm: 1.6, label: 'M8' },
});

const _HW_SIZE_OPTIONS = Object.keys(_HW_FASTENER_DIMS);

function _hwHexRing(afMm, ccw = true) {
  const r = (afMm * 0.5) / Math.cos(Math.PI / 6);
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (ccw ? 1 : -1) * (i * Math.PI) / 3;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

function _hwCircleRing(r, segs = 24, cw = true) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = (cw ? -1 : 1) * (i / segs) * Math.PI * 2;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

function _hwFmtLenInOrMm(sizeKey, mm) {
  if (/^M\d/.test(sizeKey)) return `${Math.round(mm)} mm`;
  const inches = mm / 25.4;
  if (Math.abs(inches - Math.round(inches)) < 0.02) return `${Math.round(inches)} in`;
  const q = Math.round(inches * 4) / 4;
  if (Math.abs(inches - q) < 0.02) {
    const whole = Math.floor(q);
    const rem = Math.round((q - whole) * 4);
    const f = rem === 2 ? '1/2' : `${rem}/4`;
    return whole > 0 ? `${whole}-${f} in` : `${f} in`;
  }
  return `${inches.toFixed(2)} in`;
}

export const hexBoltComponent = defineComponent({
  id: 'hex-bolt',
  version: '1.0.0',
  title: 'Standard Bolt / Machine Screw',
  domain: 'mechanical',
  role: 'hardware',
  tags: ['bolt', 'screw', 'fastener', 'cots', 'hardware'],
  params: {
    size: { type: 'enum', default: '1/4-20', options: _HW_SIZE_OPTIONS, label: 'Thread Size' },
    length: { type: 'length', default: '1 in', min: '6 mm', max: '200 mm', label: 'Length' },
    headStyle: { type: 'enum', default: 'hex', options: ['hex', 'pan', 'flat'], label: 'Head Style' },
    fullyThreaded: { type: 'boolean', default: true, label: 'Fully Threaded' },
  },
  sourcing: { kind: 'cots' },
  build(forge, p) {
    const d = _HW_FASTENER_DIMS[p.size];
    const r = d.nominalMm * 0.5;
    const lenMm = p.length;
    const lenLbl = _hwFmtLenInOrMm(p.size, lenMm);
    const styleLbl = p.headStyle === 'hex'
      ? (p.fullyThreaded ? 'hex tap bolt (fully threaded)' : 'hex bolt')
      : (p.headStyle === 'pan' ? 'pan-head machine screw' : 'flat-head machine screw');
    const designation = `${p.size} x ${lenLbl} ${styleLbl}`;
    const steelMeta = { material: 'steel_1018', color: [0.66, 0.70, 0.74], roughness: 0.28, metalness: 0.88, role: 'hardware', bought: true, designation };

    let head;
    let shank;
    let underHeadY = 0;
    if (p.headStyle === 'hex') {
      head = forge.CrossSection.from([_hwHexRing(d.hexAfMm, true)]).extrude(d.hexHeadHMm).withMeta({ name: 'head', ...steelMeta });
      shank = forge.Solid.cylinder(lenMm, r, r, 16, false, { name: 'shank', ...steelMeta }).translate(0, d.hexHeadHMm, 0);
      underHeadY = d.hexHeadHMm;
    } else if (p.headStyle === 'pan') {
      head = forge.Solid.cylinder(d.panHeadHMm, d.panHeadDMm * 0.5, d.panHeadDMm * 0.44, 20, false, { name: 'head', ...steelMeta });
      shank = forge.Solid.cylinder(lenMm, r, r, 16, false, { name: 'shank', ...steelMeta }).translate(0, d.panHeadHMm, 0);
      underHeadY = d.panHeadHMm;
    } else {
      const fh = Math.max(1.8, d.nominalMm * 0.62);
      head = forge.Solid.cylinder(fh, d.nominalMm * 0.98, r, 20, false, { name: 'head', ...steelMeta });
      shank = forge.Solid.cylinder(Math.max(1, lenMm - fh), r, r, 16, false, { name: 'shank', ...steelMeta }).translate(0, fh, 0);
      underHeadY = 0;
    }
    const solid = forge.Solid.unionAll([head, shank], { name: 'bolt', ...steelMeta });
    return {
      parts: [solid],
      ports: {
        under_head: new Port('under_head', Frame3D.fromOriginNormal([0, underHeadY, 0], [0, -1, 0], [1, 0, 0]), { kind: 'shaft', dia: d.nominalMm }),
        tip: new Port('tip', Frame3D.fromOriginNormal([0, underHeadY + lenMm, 0], [0, 1, 0], [1, 0, 0]), { kind: 'shaft', dia: d.nominalMm }),
      },
      bom: [{ id: designation, title: 'Bolt', designation, qty: 1, sourcing: { kind: 'cots', designation } }],
      metrics: { lengthMm: lenMm, nominalMm: d.nominalMm },
    };
  },
});

export const hexNutComponent = defineComponent({
  id: 'hex-nut',
  version: '1.0.0',
  title: 'Standard Hex / Lock Nut',
  domain: 'mechanical',
  role: 'hardware',
  tags: ['nut', 'locknut', 'fastener', 'cots', 'hardware'],
  params: {
    size: { type: 'enum', default: '1/4-20', options: _HW_SIZE_OPTIONS, label: 'Thread Size' },
    locknut: { type: 'boolean', default: false, label: 'Nylon-Insert Lock Nut' },
  },
  sourcing: { kind: 'cots' },
  build(forge, p) {
    const d = _HW_FASTENER_DIMS[p.size];
    const h = p.locknut ? d.locknutHMm : d.nutHMm;
    const designation = p.locknut ? `${p.size} nylon-insert lock nut` : `${p.size} hex nut`;
    const body = forge.CrossSection.from([
      _hwHexRing(d.hexAfMm, true),
      _hwCircleRing(d.nominalMm * 0.44, 18, true),
    ]).extrude(h).withMeta({
      name: 'nut',
      material: 'steel_1018',
      color: [0.68, 0.72, 0.76],
      roughness: 0.28,
      metalness: 0.88,
      role: 'hardware',
      bought: true,
      designation,
    });
    return {
      parts: [body],
      ports: {
        base: new Port('base', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'shaft', dia: d.nominalMm }),
        top: new Port('top', Frame3D.fromOriginNormal([0, h, 0], [0, 1, 0], [1, 0, 0]), { kind: 'shaft', dia: d.nominalMm }),
      },
      bom: [{ id: designation, title: p.locknut ? 'Lock nut' : 'Hex nut', designation, qty: 1, sourcing: { kind: 'cots', designation } }],
      metrics: { heightMm: h, acrossFlatsMm: d.hexAfMm },
    };
  },
});

export const flatWasherComponent = defineComponent({
  id: 'flat-washer',
  version: '1.0.0',
  title: 'Standard Flat Washer',
  domain: 'mechanical',
  role: 'hardware',
  tags: ['washer', 'fastener', 'cots', 'hardware'],
  params: {
    size: { type: 'enum', default: '1/4-20', options: _HW_SIZE_OPTIONS, label: 'Nominal Size' },
  },
  sourcing: { kind: 'cots' },
  build(forge, p) {
    const d = _HW_FASTENER_DIMS[p.size];
    const designation = /^M\d/.test(p.size)
      ? `${d.label} flat washer, ${d.washerOdMm} mm OD`
      : `${d.label} SAE flat washer, ${_hwFmtLenInOrMm(p.size, d.washerOdMm)} OD`;
    const body = forge.CrossSection.from([
      _hwCircleRing(d.washerOdMm * 0.5, 24, false),
      _hwCircleRing(d.washerIdMm * 0.5, 20, true),
    ]).extrude(d.washerTMm).withMeta({
      name: 'washer',
      material: 'steel_1018',
      color: [0.72, 0.75, 0.79],
      roughness: 0.26,
      metalness: 0.90,
      role: 'hardware',
      bought: true,
      designation,
    });
    return {
      parts: [body],
      ports: {
        bottom: new Port('bottom', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }),
        top: new Port('top', Frame3D.fromOriginNormal([0, d.washerTMm, 0], [0, 1, 0], [1, 0, 0]), { kind: 'face' }),
      },
      bom: [{ id: designation, title: 'Washer', designation, qty: 1, sourcing: { kind: 'cots', designation } }],
      metrics: { idMm: d.washerIdMm, odMm: d.washerOdMm, thicknessMm: d.washerTMm },
    };
  },
});

export const shaftCollarComponent = defineComponent({
  id: 'shaft-collar',
  version: '1.0.0',
  title: 'Set-Screw Shaft Collar',
  domain: 'mechanical',
  role: 'hardware',
  tags: ['collar', 'shaft', 'hardware', 'cots'],
  params: {
    boreD: { type: 'length', default: '1/4 in', min: '3 mm', max: '50 mm', label: 'Bore Diameter' },
    od: { type: 'length', default: '1/2 in', min: '6 mm', max: '80 mm', label: 'Outer Diameter' },
    width: { type: 'length', default: '9/32 in', min: '3 mm', max: '30 mm', label: 'Width' },
  },
  sourcing: { kind: 'cots' },
  build(forge, p) {
    const idR = p.boreD * 0.5;
    const odR = Math.max(idR + 1.5, p.od * 0.5);
    const w = p.width;
    const designation = `${_hwFmtLenInOrMm('in', p.boreD)} bore set-screw shaft collar, ${_hwFmtLenInOrMm('in', odR * 2)} OD x ${_hwFmtLenInOrMm('in', w)} wide`;
    const ring = forge.CrossSection.from([
      _hwCircleRing(odR, 24, false),
      _hwCircleRing(idR, 20, true),
    ]).extrude(w).withMeta({
      name: 'collar',
      material: 'steel_1018',
      color: [0.32, 0.35, 0.40],
      roughness: 0.38,
      metalness: 0.85,
      role: 'hardware',
      bought: true,
      designation,
    });
    return {
      parts: [ring],
      ports: {
        bore_bottom: new Port('bore_bottom', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'shaft', dia: p.boreD }),
        bore_top: new Port('bore_top', Frame3D.fromOriginNormal([0, w, 0], [0, 1, 0], [1, 0, 0]), { kind: 'shaft', dia: p.boreD }),
      },
      bom: [{ id: designation, title: 'Shaft collar', designation, qty: 1, sourcing: { kind: 'cots', designation } }],
      metrics: { boreDMm: p.boreD, odMm: odR * 2, widthMm: w },
    };
  },
});

export const guideRodComponent = defineComponent({
  id: 'guide-rod',
  version: '1.0.0',
  title: 'Precision Guide Rod',
  domain: 'mechanical',
  role: 'hardware',
  tags: ['rod', 'shaft', 'linear', 'hardware', 'cots'],
  params: {
    diameter: { type: 'length', default: '1/4 in', min: '2 mm', max: '30 mm', label: 'Diameter' },
    length: { type: 'length', default: '6 in', min: '15 mm', max: '600 mm', label: 'Length' },
    material: { type: 'enum', default: 'aluminum', options: ['aluminum', 'steel'], label: 'Material' },
  },
  sourcing: { kind: 'cots' },
  build(forge, p) {
    const r = p.diameter * 0.5;
    const isAl = p.material === 'aluminum';
    const designation = `${_hwFmtLenInOrMm('in', p.diameter)} diameter x ${_hwFmtLenInOrMm('in', p.length)} ${p.material} rod`;
    const rod = forge.Solid.cylinder(p.length, r, r, 24, false, {
      name: 'rod',
      material: isAl ? 'al_6061' : 'steel_1018',
      color: isAl ? [0.76, 0.79, 0.83] : [0.58, 0.62, 0.66],
      roughness: 0.22,
      metalness: 0.90,
      role: 'hardware',
      bought: true,
      designation,
    });
    return {
      parts: [rod],
      ports: {
        end_a: new Port('end_a', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'shaft', dia: p.diameter }),
        end_b: new Port('end_b', Frame3D.fromOriginNormal([0, p.length, 0], [0, 1, 0], [1, 0, 0]), { kind: 'shaft', dia: p.diameter }),
      },
      bom: [{ id: designation, title: 'Guide rod', designation, qty: 1, sourcing: { kind: 'cots', designation } }],
      metrics: { diameterMm: p.diameter, lengthMm: p.length },
    };
  },
});

export const rubberFootComponent = defineComponent({
  id: 'rubber-foot',
  version: '1.0.0',
  title: 'Adhesive Rubber Bumper Foot',
  domain: 'mechanical',
  role: 'hardware',
  tags: ['foot', 'bumper', 'rubber', 'hardware', 'cots'],
  params: {
    diameter: { type: 'length', default: '1/2 in', min: '6 mm', max: '40 mm', label: 'Diameter' },
    height: { type: 'length', default: '1/8 in', min: '1.5 mm', max: '20 mm', label: 'Height' },
  },
  sourcing: { kind: 'cots' },
  build(forge, p) {
    const rBot = p.diameter * 0.48;
    const rTop = p.diameter * 0.5;
    const designation = `Adhesive rubber bumper, ${_hwFmtLenInOrMm('in', p.diameter)} diameter x ${_hwFmtLenInOrMm('in', p.height)} high`;
    const foot = forge.Solid.cylinder(p.height, rBot, rTop, 20, false, {
      name: 'foot',
      material: 'tpu',
      color: [0.10, 0.11, 0.13],
      roughness: 0.85,
      metalness: 0.0,
      role: 'hardware',
      bought: true,
      designation,
    });
    return {
      parts: [foot],
      ports: {
        bottom: new Port('bottom', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }),
        adhesive_top: new Port('adhesive_top', Frame3D.fromOriginNormal([0, p.height, 0], [0, 1, 0], [1, 0, 0]), { kind: 'face' }),
      },
      bom: [{ id: designation, title: 'Rubber foot', designation, qty: 1, sourcing: { kind: 'cots', designation } }],
      metrics: { diameterMm: p.diameter, heightMm: p.height },
    };
  },
});

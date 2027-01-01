// Options and public metadata for Blood's involute, rack and spring kernels.
import { withArena } from './wasm_loader.mjs';
import { loadLocalKernelSync } from './standalone.mjs';
import { createStiffApi } from './stiff.mjs';

// Associate each CrossSection class with its own forge, including explicitly
// supplied WASM modules. Only the standalone profile exports use the default.
const _mhKernels = new WeakMap();
let _mhDefaultPoly;
export function bindMechanisms(CrossSection, poly, stiff, mesh) {
  _mhKernels.set(CrossSection, { poly, stiff, mesh });
  _mhDefaultPoly = poly;
  return {
    buildInvoluteGearProfile: (opts = {}) => _mhGear(poly, opts),
    buildGearRackProfile: (opts = {}) => _mhRack(poly, opts),
  };
}

function _mhProfile(ex, fn, params, capacity) {
  return withArena(ex, a => {
    const p = a.f64In(params);
    const meta = a.f64Out(10);
    for (let attempt = 0; attempt < 2; attempt++) {
      const xy = a.f64Out(capacity);
      const code = fn(p.ptr, p.len, xy.ptr, xy.len, meta.ptr, meta.len);
      const stats = meta.read();
      if (code === 1) return { xy: xy.read(stats[0]), stats };
      if (code === 2) {
        throw new Error(`involuteGear boreD (${params[7]} mm) leaves insufficient radial wall below root diameter (${(stats[5] * 2).toFixed(2)} mm).`);
      }
      if (stats[0] <= capacity) break;
      capacity = stats[0];
    }
    throw new Error('Invalid mechanical profile dimensions.');
  });
}

function _mhRings({ xy, offsets }) {
  return Array.from(offsets, (start, i) => {
    const end = offsets[i + 1] ?? xy.length / 2;
    const ring = [];
    for (let j = start * 2; j < end * 2; j += 2) ring.push([xy[j], xy[j + 1]]);
    return ring;
  });
}

function _mhNum(v, fallback, label = 'value') {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid ${label}: expected finite number, got ${String(v)}.`);
  }
  return n;
}

function _mhResolveModuleAndDp(opts = {}) {
  const hasMod = opts.moduleMm !== undefined && opts.moduleMm !== null && opts.moduleMm !== '';
  const hasDp = opts.dp !== undefined && opts.dp !== null && opts.dp !== '';
  let moduleMm = hasMod ? _mhNum(opts.moduleMm, 2.0, 'moduleMm') : NaN;
  let dp = hasDp ? _mhNum(opts.dp, 12.0, 'dp') : NaN;
  if (hasMod && moduleMm > 0) {
    if (!hasDp || !(dp > 0)) dp = 25.4 / moduleMm;
  } else if (hasDp && dp > 0) {
    moduleMm = 25.4 / dp;
  } else if (opts.module !== undefined && opts.module !== null && opts.module !== '') {
    moduleMm = _mhNum(opts.module, 2.0, 'module');
    dp = moduleMm > 0 ? 25.4 / moduleMm : NaN;
  } else {
    moduleMm = 2.0;
    dp = 25.4 / moduleMm;
  }
  if (!(moduleMm > 0) || !Number.isFinite(moduleMm)) {
    throw new Error(`Invalid gear module/dp: moduleMm=${moduleMm}, dp=${dp}`);
  }
  return { moduleMm, dp: Number(dp.toFixed(6)) };
}

/**
 * Generates an exact CCW involute spur gear CrossSection profile (in X-Y plane, centered at 0,0)
 * plus complete engineering metadata (pitch/OD/root/base diameters, undercut warning, clearance).
 */
export function buildInvoluteGearProfile(opts = {}) {
  return _mhGear(_mhDefaultPoly ??= loadLocalKernelSync('poly'), opts);
}

function _mhGear(ex, opts) {
  const { profile, gearMeta } = gearProfileData(ex, opts);
  return { rings: _mhRings(profile), gearMeta };
}

export function gearProfileData(ex, opts) {
  const teeth = Math.round(_mhNum(opts.teeth, 16, 'teeth'));
  if (teeth < 6) throw new Error(`involuteGear requires teeth >= 6 (got ${teeth}).`);
  const { moduleMm, dp } = _mhResolveModuleAndDp(opts);
  const pressureAngleDeg = _mhNum(opts.pressureAngleDeg, 20, 'pressureAngleDeg');
  if (pressureAngleDeg <= 5 || pressureAngleDeg >= 40) {
    throw new Error(`involuteGear pressureAngleDeg must be in (5, 40) (got ${pressureAngleDeg}).`);
  }
  const backlashMm = Math.max(0, _mhNum(opts.backlashMm, 0.15, 'backlashMm'));
  const profileShift = _mhNum(opts.profileShift, 0, 'profileShift');
  const involuteSteps = Math.max(3, Math.min(16, Math.round(_mhNum(opts.involuteSteps, 6, 'involuteSteps'))));
  const clearanceFactor = _mhNum(opts.clearanceFactor, 0.25, 'clearanceFactor');

  const boreD = _mhNum(opts.boreD, 0, 'boreD');
  const boreSegs = boreD > 0 ? Math.max(16, Math.min(48, Math.round(_mhNum(opts.boreSegs, 24, 'boreSegs')))) : 24;
  const { xy, stats } = _mhProfile(ex, ex.poly_gear_profile, [
    teeth, moduleMm, pressureAngleDeg, backlashMm, profileShift, involuteSteps, clearanceFactor,
    boreD, boreSegs, Number(opts.keyway?.width), Number(opts.keyway?.depth),
  ], 2 * (teeth * (2 * involuteSteps + 4) + boreSegs + 3));
  const [n, outer, rp, rb, ro, rr, addendum, dedendum, clearance, minTeethNoUndercut] = stats;
  const profile = { xy, offsets: new Uint32Array(n === outer ? [0] : [0, outer / 2]) };
  const gearMeta = {
    kind: 'spur_gear',
    teeth,
    moduleMm: Number(moduleMm.toFixed(6)),
    dp,
    pressureAngleDeg,
    pitchDiameterMm: Number((rp * 2).toFixed(4)),
    pitchRadiusMm: Number(rp.toFixed(4)),
    outerDiameterMm: Number((ro * 2).toFixed(4)),
    rootDiameterMm: Number((rr * 2).toFixed(4)),
    baseDiameterMm: Number((rb * 2).toFixed(4)),
    addendumMm: Number(addendum.toFixed(4)),
    dedendumMm: Number(dedendum.toFixed(4)),
    backlashMm: Number(backlashMm.toFixed(4)),
    toothClearanceMm: Number(clearance.toFixed(4)),
    profileShift,
    minTeethNoUndercut,
    undercutRisk: teeth < minTeethNoUndercut,
  };
  return { profile, gearMeta };
}

/**
 * Generates an exact CCW mating gear-rack CrossSection profile in the X-Y plane:
 *  - Length runs along +X (starting at x = -plainStartMm, pitch line at y = 0)
 *  - Teeth point toward +Y (tip at y = +addendum, root at y = -dedendum)
 *  - Backing spans y = -(dedendum + backingH) .. -dedendum
 */
export function buildGearRackProfile(opts = {}) {
  return _mhRack(_mhDefaultPoly ??= loadLocalKernelSync('poly'), opts);
}

function _mhRack(ex, opts) {
  const { profile, rackMeta } = rackProfileData(ex, opts);
  return { rings: _mhRings(profile), rackMeta };
}

export function rackProfileData(ex, opts) {
  const { moduleMm, dp } = _mhResolveModuleAndDp(opts);
  const pressureAngleDeg = _mhNum(opts.pressureAngleDeg, 20, 'pressureAngleDeg');
  const backlashMm = Math.max(0, _mhNum(opts.backlashMm, 0.15, 'backlashMm'));
  const clearanceFactor = _mhNum(opts.clearanceFactor, 0.25, 'clearanceFactor');
  const rawLen = _mhNum(opts.length, 0, 'length');
  const count = opts.teeth !== undefined && opts.teeth !== null && opts.teeth !== ''
    ? Math.max(2, Math.round(_mhNum(opts.teeth, 10, 'teeth'))) : 0;
  const backing = _mhNum(opts.backingH, moduleMm * 2.5, 'backingH');
  const plainStartMm = Math.max(0, _mhNum(opts.plainStartMm, 0, 'plainStartMm'));
  const plainEndMm = Math.max(0, _mhNum(opts.plainEndMm, 0, 'plainEndMm'));
  const { xy, stats } = _mhProfile(ex, ex.poly_rack_profile, [
    count, moduleMm, pressureAngleDeg, backlashMm, clearanceFactor, rawLen, backing, plainStartMm, plainEndMm,
  ], 8 * ((count || 32) + 1));
  const [, teeth, pitchMm, toothedLen, totalLen, pitchOffset, addendum, dedendum, backingH] = stats;
  const rackMeta = {
    kind: 'gear_rack',
    teeth,
    moduleMm: Number(moduleMm.toFixed(6)),
    dp,
    pressureAngleDeg,
    pitchMm: Number(pitchMm.toFixed(4)),
    toothedLengthMm: Number(toothedLen.toFixed(4)),
    totalLengthMm: Number(totalLen.toFixed(4)),
    pitchLineOffsetMm: Number(pitchOffset.toFixed(4)),
    addendumMm: Number(addendum.toFixed(4)),
    dedendumMm: Number(dedendum.toFixed(4)),
    backingH: Number(backingH.toFixed(4)),
    backlashMm: Number(backlashMm.toFixed(4)),
    plainStartMm: Number(plainStartMm.toFixed(4)),
    plainEndMm: Number(plainEndMm.toFixed(4)),
  };
  return { profile: { xy, offsets: new Uint32Array([0]) }, rackMeta };
}

/**
 * Creates a watertight 3D involute spur gear Solid (extruded along +Y by default, matching Solid.cylinder).
 */
export function createSpurGearSolid(polyApi, opts = {}) {
  const { CrossSection } = polyApi;
  const { profile, gearMeta } = gearProfileData(_mhKernels.get(CrossSection).poly, opts);
  const width = Math.max(0.5, _mhNum(opts.width ?? opts.faceWidth ?? opts.h, 10, 'width'));
  let s = CrossSection.from(profile).extrude(width);
  if (opts.centered) s = s.translate(0, -width * 0.5, 0);
  if (opts.axis === 'z') s = s.rotateX(90);
  else if (opts.axis === 'x') s = s.rotateZ(-90);
  const meta = {
    ...(opts.meta && typeof opts.meta === 'object' ? opts.meta : {}),
    ...(opts.name ? { name: opts.name } : {}),
    ...(opts.material ? { material: opts.material } : {}),
    ...(opts.color ? { color: opts.color } : {}),
    ...(opts.colorName ? { colorName: opts.colorName } : {}),
    ...(opts.roughness !== undefined ? { roughness: opts.roughness } : {}),
    ...(opts.metalness !== undefined ? { metalness: opts.metalness } : {}),
    gearMeta,
  };
  return s.withMeta(meta);
}

/**
 * Creates a watertight 3D gear rack Solid.
 * Extrusion puts length along +X, face width along Y and teeth toward -Z.
 */
export function createGearRackSolid(polyApi, opts = {}) {
  const { CrossSection } = polyApi;
  const { profile, rackMeta } = rackProfileData(_mhKernels.get(CrossSection).poly, opts);
  const width = Math.max(0.5, _mhNum(opts.width ?? opts.faceWidth ?? opts.h, 10, 'width'));
  let s = CrossSection.from(profile).extrude(width);
  if (opts.centered !== false) {
    s = s.translate(0, -width * 0.5, 0);
  }
  const meta = {
    ...(opts.meta && typeof opts.meta === 'object' ? opts.meta : {}),
    ...(opts.name ? { name: opts.name } : {}),
    ...(opts.material ? { material: opts.material } : {}),
    ...(opts.color ? { color: opts.color } : {}),
    ...(opts.colorName ? { colorName: opts.colorName } : {}),
    ...(opts.roughness !== undefined ? { roughness: opts.roughness } : {}),
    ...(opts.metalness !== undefined ? { metalness: opts.metalness } : {}),
    rackMeta,
  };
  return s.withMeta(meta);
}

/**
 * Creates a watertight helical compression spring Solid swept along +Y (resting at y=0, height=freeLen)
 * with exact spring rate (N/mm and lb/in), Wahl stress factor, solid height, and coil-bind check.
 */
export function createHelicalSpringSolid(polyApi, opts = {}) {
  const { CrossSection } = polyApi;
  const od = Math.max(1, _mhNum(opts.od, 12.7, 'od'));
  const wireD = Math.max(0.2, _mhNum(opts.wireD, 1.15, 'wireD'));
  if (wireD * 2 >= od) {
    throw new Error(`helicalSpring wireD (${wireD} mm) must be < od / 2 (${(od * 0.5).toFixed(2)} mm).`);
  }
  const freeLen = Math.max(wireD * 2, _mhNum(opts.freeLen, 19.05, 'freeLen'));
  const activeCoils = Math.max(1, _mhNum(opts.activeCoils, 5, 'activeCoils'));
  const totalCoils = Math.max(activeCoils, _mhNum(opts.totalCoils, activeCoils + 2, 'totalCoils'));
  const shearModulusGpa = Math.max(1, _mhNum(opts.shearModulusGpa, 79.3, 'shearModulusGpa'));
  const segsPerCoil = Math.max(8, Math.min(24, Math.round(_mhNum(opts.segsPerCoil, 12, 'segsPerCoil'))));
  const profileSegs = Math.max(6, Math.min(16, Math.round(_mhNum(opts.profileSegs, 8, 'profileSegs'))));

  const compressedLenMm = (opts.compressedLen !== undefined && opts.compressedLen !== null && opts.compressedLen !== '')
    ? _mhNum(opts.compressedLen, freeLen, 'compressedLen')
    : null;
  const kernels = _mhKernels.get(CrossSection);
  const stiff = kernels.stiff ??= createStiffApi(loadLocalKernelSync('stiff'));
  const [meanD, springIndexC, wahlFactor, solidHeightMm, rateNPerMm, rateLbPerIn, deflection, force, bind] =
    stiff.spring([od, wireD, freeLen, activeCoils, totalCoils, shearModulusGpa, compressedLenMm ?? NaN]);
  const deflectionMm = compressedLenMm === null ? null : deflection;
  const forceAtCompressedN = compressedLenMm === null ? null : force;
  const coilBind = Boolean(bind);
  const steps = Math.round(totalCoils * segsPerCoil);
  const size = (steps + 1) * profileSegs;
  let s = kernels.mesh((a, v, t, counts) => kernels.poly.poly_helical_spring(
    meanD, wireD, freeLen, totalCoils, steps, profileSegs,
    v.ptr, v.len, t.ptr, t.len, counts.ptr, counts.len,
  ), 3 * size, 6 * size);
  if (s.isEmpty()) throw new Error('helicalSpring produced an empty mesh.');
  if (opts.centered) s = s.translate(0, -freeLen * 0.5, 0);

  const bought = opts.bought !== undefined ? Boolean(opts.bought) : true;
  const designation = opts.designation
    ? String(opts.designation)
    : `Compression spring, ${(od / 25.4).toFixed(2)} in OD x ${(freeLen / 25.4).toFixed(2)} in long, about ${Math.round(rateLbPerIn)} lb/in (${(wireD / 25.4).toFixed(3)} in wire)`;

  const springMeta = {
    kind: 'helical_spring',
    odMm: Number(od.toFixed(4)),
    wireDMm: Number(wireD.toFixed(4)),
    meanDiaMm: Number(meanD.toFixed(4)),
    springIndexC: Number(springIndexC.toFixed(2)),
    wahlFactor: Number(wahlFactor.toFixed(3)),
    freeLenMm: Number(freeLen.toFixed(4)),
    solidHeightMm: Number(solidHeightMm.toFixed(3)),
    activeCoils,
    totalCoils,
    shearModulusGpa,
    rateNPerMm: Number(rateNPerMm.toFixed(4)),
    rateLbPerIn: Number(rateLbPerIn.toFixed(2)),
    compressedLenMm: compressedLenMm !== null ? Number(compressedLenMm.toFixed(3)) : null,
    deflectionMm: deflectionMm !== null ? Number(deflectionMm.toFixed(3)) : null,
    forceAtCompressedN: forceAtCompressedN !== null ? Number(forceAtCompressedN.toFixed(3)) : null,
    coilBind,
  };

  const meta = {
    ...(opts.meta && typeof opts.meta === 'object' ? opts.meta : {}),
    ...(opts.name ? { name: opts.name } : {}),
    material: opts.material || 'steel_1018',
    color: opts.color || [0.55, 0.58, 0.62],
    roughness: opts.roughness ?? 0.30,
    metalness: opts.metalness ?? 0.85,
    bought,
    designation,
    springMeta,
  };
  return s.withMeta(meta);
}

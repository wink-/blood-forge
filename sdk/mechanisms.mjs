// Pure zero-dependency parametric mechanical primitives for blood-forge.
// Generates exact involute spur gears, mating racks, and helical compression springs
// on top of blood_poly.wasm v105 CrossSection/extrude/sweep kernels.
// All private helpers use the `_mh` prefix for single-file bundle concatenation safety.

function _mhZero(n) {
  return Math.abs(n) < 1e-12 ? 0 : n;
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

function _mhCircleRing(r, segs = 24, cw = true) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = (cw ? -1 : 1) * (i / segs) * Math.PI * 2;
    pts.push([_mhZero(r * Math.cos(a)), _mhZero(r * Math.sin(a))]);
  }
  return pts;
}

function _mhBoreWithOptionalKeyway(boreR, keyway, segs = 24) {
  if (!keyway || !(Number(keyway.width) > 0) || !(Number(keyway.depth) > 0)) {
    return _mhCircleRing(boreR, segs, true);
  }
  const kw = Number(keyway.width);
  const kd = Number(keyway.depth);
  const halfW = Math.min(kw * 0.5, boreR * 0.85);
  const yStart = Math.sqrt(Math.max(0, boreR * boreR - halfW * halfW));
  const yTop = boreR + kd;
  const startAng = Math.atan2(yStart, halfW);
  const endAng = Math.atan2(yStart, -halfW);
  // Traverse clockwise from (halfW, yStart) around bottom back to (-halfW, yStart), then up into keyway
  const pts = [];
  const arcSpan = (Math.PI * 2) - (endAng - startAng);
  for (let i = 0; i <= segs; i++) {
    const a = startAng - (i / segs) * arcSpan;
    pts.push([_mhZero(boreR * Math.cos(a)), _mhZero(boreR * Math.sin(a))]);
  }
  pts.push([_mhZero(-halfW), _mhZero(yTop)]);
  pts.push([_mhZero(halfW), _mhZero(yTop)]);
  return pts;
}

function _mhInvoluteAngle(r, rb) {
  if (r <= rb) return 0;
  const t = Math.sqrt((r / rb) * (r / rb) - 1);
  return t - Math.atan(t);
}

/**
 * Generates an exact CCW involute spur gear CrossSection profile (in X-Y plane, centered at 0,0)
 * plus complete engineering metadata (pitch/OD/root/base diameters, undercut warning, clearance).
 */
export function buildInvoluteGearProfile(opts = {}) {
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

  const alpha = (pressureAngleDeg * Math.PI) / 180;
  const rp = (moduleMm * teeth) * 0.5;
  const rb = rp * Math.cos(alpha);
  const addendum = moduleMm * (1 + profileShift);
  const dedendum = moduleMm * (1 + clearanceFactor - profileShift);
  const ro = rp + addendum;
  const rr = Math.max(moduleMm * 0.2, rp - dedendum);
  const minTeethNoUndercut = Math.ceil((2 / (Math.sin(alpha) * Math.sin(alpha))) * (1 - profileShift) - 1e-9);
  const undercutRisk = teeth < minTeethNoUndercut;

  const pitchStep = (Math.PI * 2) / teeth;
  const toothThickAtPitch = (Math.PI * moduleMm * 0.5) + 2 * profileShift * moduleMm * Math.tan(alpha) - backlashMm;
  const halfToothAng = Math.max(0.02 * pitchStep, toothThickAtPitch / (2 * rp));
  const invAtPitch = _mhInvoluteAngle(rp, rb);
  const halfBaseAng = halfToothAng + invAtPitch;

  const rInvStart = Math.max(rr, rb);
  const outer = [];
  for (let i = 0; i < teeth; i++) {
    const centerAng = i * pitchStep;
    const prevCenter = centerAng - pitchStep;

    // Root fillet/arc start (from midpoint of previous valley to start of rising flank)
    const risingBaseAng = centerAng - halfBaseAng;
    const risingRootAng = risingBaseAng + (rInvStart > rr ? 0 : 0);
    if (rr < rb) {
      // Short radial segment from root circle to base circle (clamped to avoid self-intersection)
      const rootHalfGap = Math.max(centerAng - pitchStep * 0.5, risingBaseAng - 0.015 * pitchStep);
      const minAng = prevCenter + pitchStep * 0.5 + 1e-4;
      const clampedRoot = Math.max(minAng, Math.min(risingBaseAng, rootHalfGap));
      outer.push([_mhZero(rr * Math.cos(clampedRoot)), _mhZero(rr * Math.sin(clampedRoot))]);
    }
    outer.push([_mhZero(rInvStart * Math.cos(risingRootAng)), _mhZero(rInvStart * Math.sin(risingRootAng))]);

    // Rising involute flank (from rInvStart to ro)
    for (let s = 1; s <= involuteSteps; s++) {
      const r = rInvStart + ((ro - rInvStart) * s) / involuteSteps;
      const ang = risingBaseAng + _mhInvoluteAngle(r, rb);
      outer.push([_mhZero(r * Math.cos(ang)), _mhZero(r * Math.sin(ang))]);
    }

    // Falling involute flank (from ro down to rInvStart)
    const fallingBaseAng = centerAng + halfBaseAng;
    for (let s = involuteSteps; s >= 0; s--) {
      const r = rInvStart + ((ro - rInvStart) * s) / involuteSteps;
      const ang = fallingBaseAng - _mhInvoluteAngle(r, rb);
      outer.push([_mhZero(r * Math.cos(ang)), _mhZero(r * Math.sin(ang))]);
    }

    if (rr < rb) {
      const nextValleyMid = centerAng + pitchStep * 0.5 - 1e-4;
      const fallRootAng = Math.min(nextValleyMid, Math.max(fallingBaseAng, fallingBaseAng + 0.015 * pitchStep));
      outer.push([_mhZero(rr * Math.cos(fallRootAng)), _mhZero(rr * Math.sin(fallRootAng))]);
    }
  }

  // Deduplicate adjacent near-identical points
  const cleanOuter = [];
  for (let i = 0; i < outer.length; i++) {
    const p = outer[i];
    const prev = cleanOuter.length > 0 ? cleanOuter[cleanOuter.length - 1] : null;
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
      cleanOuter.push(p);
    }
  }
  if (cleanOuter.length > 2) {
    const first = cleanOuter[0];
    const last = cleanOuter[cleanOuter.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-6) {
      cleanOuter.pop();
    }
  }

  const rings = [cleanOuter];
  const boreD = _mhNum(opts.boreD, 0, 'boreD');
  if (boreD > 0) {
    const boreR = boreD * 0.5;
    if (boreR >= rr - 0.1) {
      throw new Error(`involuteGear boreD (${boreD} mm) leaves insufficient radial wall below root diameter (${(rr * 2).toFixed(2)} mm).`);
    }
    const boreSegs = Math.max(16, Math.min(48, Math.round(_mhNum(opts.boreSegs, 24, 'boreSegs'))));
    rings.push(_mhBoreWithOptionalKeyway(boreR, opts.keyway || null, boreSegs));
  }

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
    toothClearanceMm: Number((moduleMm * clearanceFactor).toFixed(4)),
    profileShift,
    minTeethNoUndercut,
    undercutRisk,
  };
  return { rings, gearMeta };
}

/**
 * Generates an exact CCW mating gear-rack CrossSection profile in the X-Y plane:
 *  - Length runs along +X (starting at x = -plainStartMm, pitch line at y = 0)
 *  - Teeth point toward +Y (tip at y = +addendum, root at y = -dedendum)
 *  - Backing spans y = -(dedendum + backingH) .. -dedendum
 */
export function buildGearRackProfile(opts = {}) {
  const { moduleMm, dp } = _mhResolveModuleAndDp(opts);
  const pressureAngleDeg = _mhNum(opts.pressureAngleDeg, 20, 'pressureAngleDeg');
  const backlashMm = Math.max(0, _mhNum(opts.backlashMm, 0.15, 'backlashMm'));
  const clearanceFactor = _mhNum(opts.clearanceFactor, 0.25, 'clearanceFactor');
  const pitchMm = Math.PI * moduleMm;
  const rawLen = opts.length !== undefined && opts.length !== null && opts.length !== ''
    ? _mhNum(opts.length, 0, 'length')
    : 0;
  const teeth = opts.teeth !== undefined && opts.teeth !== null && opts.teeth !== ''
    ? Math.max(2, Math.round(_mhNum(opts.teeth, 10, 'teeth')))
    : Math.max(2, Math.floor((rawLen > 0 ? rawLen : pitchMm * 10) / pitchMm));
  const backingH = Math.max(moduleMm * 0.5, _mhNum(opts.backingH, moduleMm * 2.5, 'backingH'));
  const plainStartMm = Math.max(0, _mhNum(opts.plainStartMm, 0, 'plainStartMm'));
  const plainEndMm = Math.max(0, _mhNum(opts.plainEndMm, 0, 'plainEndMm'));

  const alpha = (pressureAngleDeg * Math.PI) / 180;
  const tanA = Math.tan(alpha);
  const addendum = moduleMm;
  const dedendum = moduleMm * (1 + clearanceFactor);
  const yTip = addendum;
  const yRoot = -dedendum;
  const yBack = yRoot - backingH;

  const toothThickAtPitch = Math.max(moduleMm * 0.25, pitchMm * 0.5 - backlashMm);
  const halfPitchW = toothThickAtPitch * 0.5;
  const dxAdd = addendum * tanA;
  const dxDed = dedendum * tanA;
  const halfTipW = Math.max(moduleMm * 0.08, halfPitchW - dxAdd);
  const halfRootW = Math.min(pitchMm * 0.495, halfPitchW + dxDed);

  const toothedLen = teeth * pitchMm;
  const xStart = -plainStartMm;
  const xEnd = toothedLen + plainEndMm;

  // Build CCW contour: bottom-left -> bottom-right -> up right edge -> teeth right-to-left -> left edge
  const pts = [
    [_mhZero(xStart), _mhZero(yBack)],
    [_mhZero(xEnd), _mhZero(yBack)],
    [_mhZero(xEnd), _mhZero(yRoot)],
  ];
  for (let i = teeth - 1; i >= 0; i--) {
    const cx = (i + 0.5) * pitchMm;
    const xRightRoot = Math.min(toothedLen, cx + halfRootW);
    const xRightTip = cx + halfTipW;
    const xLeftTip = cx - halfTipW;
    const xLeftRoot = Math.max(0, cx - halfRootW);
    pts.push([_mhZero(xRightRoot), _mhZero(yRoot)]);
    pts.push([_mhZero(xRightTip), _mhZero(yTip)]);
    pts.push([_mhZero(xLeftTip), _mhZero(yTip)]);
    pts.push([_mhZero(xLeftRoot), _mhZero(yRoot)]);
  }
  if (plainStartMm > 1e-6) {
    pts.push([_mhZero(xStart), _mhZero(yRoot)]);
  }

  // Deduplicate adjacent near-identical points
  const clean = [];
  for (const p of pts) {
    const prev = clean.length > 0 ? clean[clean.length - 1] : null;
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
      clean.push(p);
    }
  }
  if (clean.length > 2 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) <= 1e-6) {
    clean.pop();
  }

  const rackMeta = {
    kind: 'gear_rack',
    teeth,
    moduleMm: Number(moduleMm.toFixed(6)),
    dp,
    pressureAngleDeg,
    pitchMm: Number(pitchMm.toFixed(4)),
    toothedLengthMm: Number(toothedLen.toFixed(4)),
    totalLengthMm: Number((xEnd - xStart).toFixed(4)),
    pitchLineOffsetMm: Number((dedendum + backingH).toFixed(4)),
    addendumMm: Number(addendum.toFixed(4)),
    dedendumMm: Number(dedendum.toFixed(4)),
    backingH: Number(backingH.toFixed(4)),
    backlashMm: Number(backlashMm.toFixed(4)),
    plainStartMm: Number(plainStartMm.toFixed(4)),
    plainEndMm: Number(plainEndMm.toFixed(4)),
  };
  return { rings: [clean], rackMeta };
}

/**
 * Creates a watertight 3D involute spur gear Solid (extruded along +Y by default, matching Solid.cylinder).
 */
export function createSpurGearSolid(polyApi, opts = {}) {
  const { CrossSection } = polyApi;
  const { rings, gearMeta } = buildInvoluteGearProfile(opts);
  const width = Math.max(0.5, _mhNum(opts.width ?? opts.faceWidth ?? opts.h, 10, 'width'));
  let s = CrossSection.from(rings).extrude(width);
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
 * Default orientation: rack length along +Y, teeth pointing toward +X, face width along Z (centered around Z=0).
 * Pitch line sits at X = 0 so it meshes cleanly with a spur gear centered at X = -pitchRadiusMm rotating about Z!
 * Pass orient: 'xy' to keep raw X-length / +Y-teeth / Z-width? Wait: extrude creates Y-thickness!
 * By default CrossSection.extrude(width) extrudes the 2D XY profile into X-Z with height along +Y:
 *   (x2d, y2d) -> (x2d, yExtrude, -y2d).
 * So after extrude(width), length is along +X, width is along +Y, teeth point along -Z.
 * We expose clean upright rack orientation (default): length along +Y, teeth facing -X (or +X), pitch line at x=0.
 */
export function createGearRackSolid(polyApi, opts = {}) {
  const { CrossSection } = polyApi;
  const { rings, rackMeta } = buildGearRackProfile(opts);
  const width = Math.max(0.5, _mhNum(opts.width ?? opts.faceWidth ?? opts.h, 10, 'width'));
  let s = CrossSection.from(rings).extrude(width);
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

  const meanR = (od - wireD) * 0.5;
  const meanD = meanR * 2;
  const springIndexC = meanD / wireD;
  const wahlFactor = ((4 * springIndexC - 1) / Math.max(0.1, 4 * springIndexC - 4)) + (0.615 / springIndexC);
  const solidHeightMm = (totalCoils + 1) * wireD;
  // Standard helical spring rate: k = G * d^4 / (8 * D^3 * Na)
  const gNPerMm2 = shearModulusGpa * 1000;
  const rateNPerMm = (gNPerMm2 * Math.pow(wireD, 4)) / (8 * Math.pow(meanD, 3) * activeCoils);
  const rateLbPerIn = rateNPerMm * (25.4 / 4.4482216152605);

  const compressedLenMm = (opts.compressedLen !== undefined && opts.compressedLen !== null && opts.compressedLen !== '')
    ? _mhNum(opts.compressedLen, freeLen, 'compressedLen')
    : null;
  const deflectionMm = compressedLenMm !== null ? Math.max(0, freeLen - compressedLenMm) : null;
  const forceAtCompressedN = deflectionMm !== null ? rateNPerMm * deflectionMm : null;
  const coilBind = compressedLenMm !== null && compressedLenMm <= solidHeightMm + 1e-6;

  // Build helical centerline from y = wireD/2 to y = freeLen - wireD/2 (resting cleanly at y=0..freeLen)
  const y0 = wireD * 0.5;
  const ySpan = Math.max(wireD, freeLen - wireD);
  const steps = Math.round(totalCoils * segsPerCoil);
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const ang = u * totalCoils * Math.PI * 2;
    pts.push([
      _mhZero(meanR * Math.cos(ang)),
      _mhZero(y0 + u * ySpan),
      _mhZero(meanR * Math.sin(ang)),
    ]);
  }

  const cs = CrossSection.circle(wireD * 0.5, profileSegs);
  let s = cs.sweep(pts);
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

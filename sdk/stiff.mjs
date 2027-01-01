// Codemode JS API wrapping the zero-import Blood `blood_stiff.wasm` 3D DSM FEA kernel
// + engineering materials & sections catalog (mm / N / MPa / kg/mm^3 units).
import { withArena } from './wasm_loader.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { exportDXF } from './export_dxf.mjs';
import { parseLengthMm } from './units.mjs';
import { ForgeError, createDiagnostic, pushDiagnostic } from './diagnostics.mjs';

const _stJointTypes = ['weld', 'bolt', 'pin', 'clevis', 'shear_pin', 'wood_screw', 'lag_bolt', 'pocket_screw', 'pocket_hole'];
// Indices are the pattern codes consumed by stiff_check_joints.
const _stWeldPatterns = ['all_around', 'two_parallel', 'single'];

function _stJointChoice(label, field, value, options) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!options.includes(key)) {
    throw new ForgeError('INPUT_INVALID_PARAM',
      `checkJoints "${label}": invalid ${field} ${JSON.stringify(value)}. Expected one of ${options.join(', ')}.`,
      { target: label, validOptions: options });
  }
  return key;
}

function _stJointForces(spec, label, member) {
  if (spec.forces !== undefined) {
    const f = spec.forces;
    if (!Array.isArray(f) || f.length !== 6) {
      throw new ForgeError('INPUT_INVALID_PARAM',
        `checkJoints "${label}": forces must contain six finite numbers [P, Vy, Vz, T, My, Mz].`,
        { target: label });
    }
    return f;
  }
  const ef = member?.endForces;
  if (!ef || ef.length !== 12) {
    throw new ForgeError('INPUT_INVALID_PARAM',
      `checkJoints "${label}": provide a solved member or an explicit forces array.`, { target: label });
  }
  // Negate the j-end forces to use the same joint convention at both ends.
  return spec.end === 'j'
    ? [-ef[6], -ef[7], -ef[8], -ef[9], -ef[10], -ef[11]]
    : [ef[0], ef[1], ef[2], ef[3], ef[4], ef[5]];
}

function _stParseLen(val, label, { allowZero = false } = {}) {
  let mm;
  try {
    mm = parseLengthMm(val, NaN);
  } catch (err) {
    throw new ForgeError(err?.code || 'INPUT_UNIT_PARSE', `${label}: ${err.message}`, { fix: err?.fix });
  }
  if (!Number.isFinite(mm) || (allowZero ? mm < 0 : mm <= 0)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `${label} must be ${allowZero ? '>= 0' : '> 0'} mm or a valid length string (got ${JSON.stringify(val)}).`);
  }
  return mm;
}

function _stCleanK(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function _stNormalizeKSpec(kSpec, kyArg = 0, kzArg = 0) {
  if (kSpec && typeof kSpec === 'object') {
    return {
      effectiveK: _stCleanK(kSpec.k ?? kSpec.effectiveLengthK ?? 0),
      effectiveKy: _stCleanK(kSpec.ky ?? kSpec.effectiveLengthKy ?? kyArg),
      effectiveKz: _stCleanK(kSpec.kz ?? kSpec.effectiveLengthKz ?? kzArg),
    };
  }
  return {
    effectiveK: _stCleanK(kSpec),
    effectiveKy: _stCleanK(kyArg),
    effectiveKz: _stCleanK(kzArg),
  };
}

function _stMemberKEq(m, sec) {
  const k = m.effectiveK > 0 ? m.effectiveK : 0;
  const ky = m.effectiveKy > 0 ? m.effectiveKy : 0;
  const kz = m.effectiveKz > 0 ? m.effectiveKz : 0;
  if (ky > 0 || kz > 0) {
    const kyEff = ky > 0 ? ky : (k > 0 ? k : 1.0);
    const kzEff = kz > 0 ? kz : (k > 0 ? k : 1.0);
    if (sec && sec.iy > 1e-12 && sec.iz > 1e-12) {
      const iMin = Math.min(sec.iy, sec.iz);
      return {
        kEq: Math.max(kyEff * Math.sqrt(iMin / sec.iy), kzEff * Math.sqrt(iMin / sec.iz)),
        kyEff,
        kzEff,
        dualAxis: true,
      };
    }
    return { kEq: Math.max(kyEff, kzEff), kyEff, kzEff, dualAxis: true };
  }
  return { kEq: k, kyEff: k, kzEff: k, dualAxis: false };
}

function _stBucklingAxisInfo(m, sec, len, kEffFromWasm) {
  const ki = _stMemberKEq(m, sec);
  const ky = ki.dualAxis ? ki.kyEff : kEffFromWasm;
  const kz = ki.dualAxis ? ki.kzEff : kEffFromWasm;
  if (sec && sec.a > 1e-12 && sec.iy > 1e-12 && sec.iz > 1e-12 && len > 1e-12) {
    const ry = Math.sqrt(sec.iy / sec.a);
    const rz = Math.sqrt(sec.iz / sec.a);
    const slendY = (ky * len) / ry;
    const slendZ = (kz * len) / rz;
    return {
      ky,
      kz,
      critAxis: slendY >= slendZ ? 'y' : 'z',
      slenderness: Math.max(slendY, slendZ),
    };
  }
  return {
    ky,
    kz,
    critAxis: sec && sec.iy <= sec.iz ? 'y' : 'z',
    slenderness: 0,
  };
}

function _stClassifyWoodOrNonWood(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('cedar')) return { isWood: true, sg: 0.36, kind: 'softwood', isMdf: false, isExterior: true, raw };
  if (s.includes('spf') || s.includes('pine')) return { isWood: true, sg: 0.42, kind: 'softwood', isMdf: false, isExterior: false, raw };
  if (s.includes('douglas_fir') || s.includes('fir')) return { isWood: true, sg: 0.50, kind: 'softwood', isMdf: false, isExterior: false, raw };
  if (s.includes('syp') || s.includes('pressure_treated')) return { isWood: true, sg: 0.55, kind: 'softwood', isMdf: false, isExterior: true, raw };
  if (s.includes('birch') || s.includes('ply')) return { isWood: true, sg: 0.62, kind: 'plywood', isMdf: false, isExterior: false, raw };
  if (s.includes('maple')) return { isWood: true, sg: 0.63, kind: 'hardwood', isMdf: false, isExterior: false, raw };
  if (s.includes('mdf') || s.includes('particleboard') || s.includes('particle_board') || s.includes('melamine')) {
    return { isWood: true, sg: 0.65, kind: 'mdf', isMdf: true, isExterior: false, raw };
  }
  if (s.includes('white_oak') || s.includes('oak')) return { isWood: true, sg: 0.68, kind: 'hardwood', isMdf: false, isExterior: false, raw };
  if (/\b(wood|timber|lumber|ash|walnut|cherry|poplar|hickory|beech|mahogany|teak|redwood|cypress|hemlock|spruce|osb)\b/.test(s)) {
    return { isWood: true, sg: 0.50, kind: 'softwood', isMdf: false, isExterior: /\b(redwood|cypress|teak)\b/.test(s), raw };
  }
  if (/(steel|a36|a500|4140|stainless|iron|\bal_|alum|6061|7075|brass|copper|titanium)/.test(s)) {
    return { isWood: false, nonWoodKind: 'metal', raw };
  }
  if (/\b(pla|petg|abs|asa|tpu|nylon|polycarb|acrylic|delrin|hdpe|pvc|silicone|plastic|polymer)\b/.test(s) || s.includes('silicone_mold')) {
    return { isWood: false, nonWoodKind: 'plastic', raw };
  }
  if (/(concrete|masonry|brick|stone|mortar|glass)/.test(s)) {
    return { isWood: false, nonWoodKind: 'masonry', raw };
  }
  return null;
}

function _stInferWoodProps(sp, mr, solveRes, modelMembers, modelMaterials) {
  let explicitSg = null;
  if (sp.woodSg !== undefined && sp.woodSg !== null && sp.woodSg !== '') {
    const sg = Number(sp.woodSg);
    if (!Number.isFinite(sg) || sg <= 0) {
      throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints woodSg must be finite and > 0 (got ${JSON.stringify(sp.woodSg)}).`);
    }
    explicitSg = sg;
  }
  const hasExplicitConn = sp.connectedMember !== undefined && sp.connectedMember !== null && sp.connectedMember !== '';
  const explicitConnSet = hasExplicitConn
    ? new Set(Array.isArray(sp.connectedMember) ? sp.connectedMember : [sp.connectedMember])
    : null;
  const entries = [];
  const seenMembers = new Set();
  const pushMemberStrings = (memName, solveMat) => {
    const key = memName || '__anon__';
    if (seenMembers.has(key)) return;
    seenMembers.add(key);
    const strs = [];
    if (Array.isArray(modelMembers) && Array.isArray(modelMaterials) && memName) {
      const mm = modelMembers.find((m) => m.name === memName);
      if (mm) {
        const mObj = modelMaterials[mm.matIdx];
        if (mObj?.catalogKey) strs.push(String(mObj.catalogKey));
        if (mObj?.catalogName) strs.push(String(mObj.catalogName));
        if (mObj?.name) strs.push(String(mObj.name));
      }
    }
    if (solveMat) strs.push(String(solveMat));
    if (strs.length > 0) entries.push({ member: memName || '', strs });
  };

  if (sp.member) {
    pushMemberStrings(sp.member, mr?.material);
  }
  // Scan connected mating members only when solveRes is valid (so unrelated members sharing dummy nodes in null-solve tests are ignored) or when connectedMember is explicitly specified.
  if (hasExplicitConn) {
    for (const cmName of explicitConnSet) {
      const sm = Array.isArray(solveRes?.members) ? solveRes.members.find((m) => m.name === cmName) : null;
      pushMemberStrings(cmName, sm?.material);
    }
  } else if (solveRes?.ok && mr && Array.isArray(solveRes.members)) {
    const jointNode = String(sp.end || 'i').toLowerCase() === 'j' ? mr.nj : mr.ni;
    for (const cm of solveRes.members) {
      if (cm.ni === jointNode || cm.nj === jointNode) {
        pushMemberStrings(cm.name, cm.material);
      }
    }
    if (Array.isArray(modelMembers)) {
      for (const cm of modelMembers) {
        if (cm.niName === jointNode || cm.njName === jointNode) {
          pushMemberStrings(cm.name, '');
        }
      }
    }
  }

  let isMdf = false;
  let mdfMaterialRaw = '';
  let isExterior = false;
  let exteriorMaterialRaw = '';
  const woodMatches = [];
  const nonWood = [];
  for (const ent of entries) {
    let cls = null;
    for (const raw of ent.strs) {
      cls = _stClassifyWoodOrNonWood(raw);
      if (cls) break;
    }
    if (!cls) continue;
    if (cls.isWood) {
      if (cls.isMdf && !isMdf) {
        isMdf = true;
        mdfMaterialRaw = ent.member && ent.member !== sp.member ? `${ent.member} (${cls.raw})` : cls.raw;
      }
      if (cls.isExterior && !isExterior) {
        isExterior = true;
        exteriorMaterialRaw = ent.member && ent.member !== sp.member ? `${ent.member} (${cls.raw})` : cls.raw;
      }
      woodMatches.push({ ...cls, member: ent.member });
    } else {
      nonWood.push({ member: ent.member, material: cls.raw, kind: cls.nonWoodKind });
    }
  }

  let sg = 0.50;
  let kind = 'softwood';
  let materialRaw = entries[0]?.strs?.[0] || '';
  if (woodMatches.length > 0) {
    const nonMdfWood = woodMatches.filter((w) => !w.isMdf);
    const pool = nonMdfWood.length > 0 ? nonMdfWood : woodMatches;
    let weakest = pool[0];
    for (let i = 1; i < pool.length; i++) {
      if (pool[i].sg < weakest.sg) weakest = pool[i];
    }
    sg = weakest.sg;
    kind = weakest.kind;
    materialRaw = weakest.raw;
  }
  const hasNonWood = nonWood.length > 0;
  const allNonWood = woodMatches.length === 0 && nonWood.length > 0;
  const nonWoodSummary = [...new Set(nonWood.map((n) => (n.member && n.member !== sp.member ? `${n.member} (${n.material})` : n.material)))].join(', ');
  if (explicitSg !== null) sg = explicitSg;
  return {
    sg,
    kind,
    isMdf,
    mdfMaterialRaw,
    isExterior,
    exteriorMaterialRaw,
    hasNonWood,
    allNonWood,
    nonWood,
    nonWoodSummary,
    explicitSg: explicitSg !== null,
    materialRaw,
  };
}

function _stInferWoodSg(sp, mr, solveRes, modelMembers, modelMaterials) {
  return _stInferWoodProps(sp, mr, solveRes, modelMembers, modelMaterials).sg;
}

const NODAL_DIR = { FX: 0, FY: 1, FZ: 2, MX: 3, MY: 4, MZ: 5 };
const PT_DIR = { Fx: 0, Fy: 1, Fz: 2, Mx: 3, My: 4, Mz: 5, FX: 6, FY: 7, FZ: 8, MX: 9, MY: 10, MZ: 11 };
const DIST_DIR = { Fx: 0, Fy: 1, Fz: 2, FX: 3, FY: 4, FZ: 5 };

function rectTube(b, h, t) {
  const hollow = t > 0 && 2 * t < b && 2 * t < h;
  const bi = hollow ? b - 2 * t : 0;
  const hi = hollow ? h - 2 * t : 0;
  const a = b * h - bi * hi;
  const iz = (b * h ** 3 - bi * hi ** 3) / 12;
  const iy = (h * b ** 3 - hi * bi ** 3) / 12;
  const sz = iz / (h * 0.5);
  const sy = iy / (b * 0.5);
  // Bredt-Batho closed thin-wall torsion constant J for hollow box, else Saint-Venant solid rect.
  let j;
  if (t > 0 && bi > 0 && hi > 0) {
    const bm = b - t, hm = h - t;
    const am = bm * hm;
    j = (4 * am * am) / (2 * (bm + hm) / t);
  } else {
    const d1 = Math.max(b, h), d2 = Math.min(b, h);
    j = d1 * d2 ** 3 * (1 / 3 - 0.21 * (d2 / d1) * (1 - (d2 ** 4) / (12 * d1 ** 4)));
  }
  return { name: t > 0 ? `${Math.abs(b - h) < 1e-6 ? 'SHS' : 'RHS'} ${b}x${h}x${t}` : `Solid ${b}x${h}`, b, h, t, a, iy, iz, j, sy, sz, ct: Math.max(b, h) * 0.5 };
}

export const Catalog = {
  materials: {
    // Units: E (MPa = N/mm^2), G (MPa), rho (kg/mm^3), fy (MPa)
    steel_a500b: { name: 'ASTM A500 Gr B Steel', e: 200000, g: 77200, rho: 7.85e-6, fy: 317, color: [0.36, 0.40, 0.46], metalness: 0.85, roughness: 0.34 },
    steel_a36: { name: 'ASTM A36 Steel', e: 200000, g: 77200, rho: 7.85e-6, fy: 250, color: [0.40, 0.43, 0.48], metalness: 0.82, roughness: 0.38 },
    steel_4140: { name: '4140 Chromoly Steel', e: 205000, g: 80000, rho: 7.85e-6, fy: 655, color: [0.32, 0.35, 0.42], metalness: 0.88, roughness: 0.28 },
    al_6061_t6: { name: '6061-T6 Aluminum', e: 68900, g: 26000, rho: 2.70e-6, fy: 276, color: [0.76, 0.79, 0.82], metalness: 0.90, roughness: 0.25 },
    cedar_western_red: { name: 'Western Red Cedar', e: 7700, g: 550, rho: 0.37e-6, fy: 20.0, color: [0.66, 0.40, 0.24], metalness: 0.0, roughness: 0.78 },
    spf_pine: { name: 'SPF Softwood Lumber (#2)', e: 9700, g: 610, rho: 0.42e-6, fy: 21.0, color: [0.84, 0.72, 0.52], metalness: 0.0, roughness: 0.74 },
    douglas_fir: { name: 'Douglas Fir (#2)', e: 11000, g: 700, rho: 0.53e-6, fy: 25.0, color: [0.76, 0.57, 0.35], metalness: 0.0, roughness: 0.72 },
    pressure_treated: { name: 'Pressure-Treated SYP Lumber', e: 11700, g: 730, rho: 0.59e-6, fy: 26.0, color: [0.56, 0.52, 0.36], metalness: 0.0, roughness: 0.78 },
    baltic_birch_ply: { name: 'Baltic Birch Plywood', e: 9500, g: 650, rho: 0.68e-6, fy: 28.0, color: [0.85, 0.74, 0.55], metalness: 0.0, roughness: 0.60 },
    white_oak: { name: 'White Oak Hardwood', e: 12300, g: 770, rho: 0.72e-6, fy: 35.0, color: [0.68, 0.54, 0.36], metalness: 0.0, roughness: 0.64 },
    maple_hard: { name: 'Hard Maple', e: 12600, g: 790, rho: 0.68e-6, fy: 38.0, color: [0.86, 0.76, 0.58], metalness: 0.0, roughness: 0.58 },
    mdf: { name: 'MDF Sheet (Medium Density Fiberboard)', e: 3800, g: 1500, rho: 0.74e-6, fy: 18.0, color: [0.72, 0.60, 0.45], metalness: 0.0, roughness: 0.78 },
    pla: { name: 'PLA (3D Printed)', e: 3200, g: 1180, rho: 1.24e-6, fy: 45.0, color: [0.22, 0.60, 0.88], metalness: 0.0, roughness: 0.36 },
    petg: { name: 'PETG (3D Printed)', e: 2100, g: 760, rho: 1.27e-6, fy: 38.0, color: [0.16, 0.72, 0.58], metalness: 0.0, roughness: 0.30 },
    asa: { name: 'ASA (3D Printed)', e: 2100, g: 760, rho: 1.07e-6, fy: 42.0, color: [0.30, 0.34, 0.40], metalness: 0.0, roughness: 0.38 },
    abs: { name: 'ABS (3D Printed)', e: 2200, g: 800, rho: 1.04e-6, fy: 40.0, color: [0.26, 0.28, 0.32], metalness: 0.0, roughness: 0.35 },
    tpu: { name: 'TPU 95A (Flexible 3D Printed)', e: 60, g: 21, rho: 1.21e-6, fy: 26.0, color: [0.90, 0.52, 0.16], metalness: 0.0, roughness: 0.55 },
    concrete_4000: { name: 'Cast Concrete (4000 psi)', e: 24800, g: 10300, rho: 2.35e-6, fy: 27.6, color: [0.69, 0.68, 0.64], metalness: 0.0, roughness: 0.88 },
    silicone_mold: { name: 'Mold Shell (Fiberglass/Silicone)', e: 8000, g: 3000, rho: 1.50e-6, fy: 50.0, color: [0.92, 0.44, 0.20], metalness: 0.0, roughness: 0.48 },
  },
  sections: {
    // Structural tubing (exact mm)
    rhs_2x3x0120: rectTube(50.8, 76.2, 3.05),
    shs_2x2x0120: rectTube(50.8, 50.8, 3.05),
    rhs_2x4x0120: rectTube(50.8, 101.6, 3.05),
    shs_1x1x0083: rectTube(25.4, 25.4, 2.11),
    shs_1_25x1_25x0083: rectTube(31.75, 31.75, 2.11),
    shs_1_5x1_5x0083: rectTube(38.1, 38.1, 2.11),
    shs_1_5x1_5x0120: rectTube(38.1, 38.1, 3.05),
    shs_2x2x0188: rectTube(50.8, 50.8, 4.76),
    shs_2x2x0250: rectTube(50.8, 50.8, 6.35),
    shs_3x3x0188: rectTube(76.2, 76.2, 4.76),
    shs_4x4x0250: rectTube(101.6, 101.6, 6.35),
    rhs_2x6x0188: rectTube(50.8, 152.4, 4.76),
    rhs_3x5x0188: rectTube(76.2, 127.0, 4.76),
    solid_2x2: rectTube(50.8, 50.8, 0),
    // Dimensional S4S lumber (actual dressed mm)
    cedar_picket: rectTube(15.875, 139.7, 0),
    lumber_1x2: rectTube(19.05, 38.1, 0),
    lumber_1x3: rectTube(19.05, 63.5, 0),
    lumber_1x4: rectTube(19.05, 88.9, 0),
    lumber_1x6: rectTube(19.05, 139.7, 0),
    lumber_1x8: rectTube(19.05, 184.15, 0),
    lumber_1x10: rectTube(19.05, 234.95, 0),
    lumber_1x12: rectTube(19.05, 285.75, 0),
    lumber_2x2: rectTube(38.1, 38.1, 0),
    lumber_2x3: rectTube(38.1, 63.5, 0),
    lumber_2x4: rectTube(38.1, 88.9, 0),
    lumber_2x6: rectTube(38.1, 139.7, 0),
    lumber_2x8: rectTube(38.1, 184.15, 0),
    lumber_2x10: rectTube(38.1, 234.95, 0),
    lumber_2x12: rectTube(38.1, 285.75, 0),
    lumber_4x4: rectTube(88.9, 88.9, 0),
    lumber_4x6: rectTube(88.9, 139.7, 0),
    lumber_6x6: rectTube(139.7, 139.7, 0),
    customRect: rectTube,
  },
  welds: {
    // Fillet weld consumables: fExx (MPa)
    er70s6: { name: 'ER70S-6 MIG (70 ksi)', fExx: 482.6, defaultLegMm: 4.8 },
    e7018: { name: 'E7018 Stick (70 ksi)', fExx: 482.6, defaultLegMm: 6.4 },
    e6011: { name: 'E6011 Stick (60 ksi)', fExx: 413.7, defaultLegMm: 4.8 },
    er4043: { name: 'ER4043 Aluminum MIG', fExx: 186.0, defaultLegMm: 4.8 },
  },
  bolts: {
    // Structural bolt grades: fUb (MPa)
    grade_5: { name: 'SAE Grade 5', fUb: 827, threadsInShear: true },
    grade_8: { name: 'SAE Grade 8', fUb: 1034, threadsInShear: true },
    a325: { name: 'ASTM A325 (F3125)', fUb: 827, threadsInShear: true },
    a307: { name: 'ASTM A307 / Carriage', fUb: 414, threadsInShear: true },
    class_8_8: { name: 'ISO Class 8.8', fUb: 830, threadsInShear: true },
    class_10_9: { name: 'ISO Class 10.9', fUb: 1040, threadsInShear: true },
  },
  fasteners: {
    // Standard shop/3D-print hardware dimensions (all mm; SHCS head, flathead CSK, hex nut AF/thick, brass heat-set insert OD/depth)
    m2: { name: 'M2 ISO Metric', nominalMm: 2.0, clearanceMm: 2.4, closeClearanceMm: 2.2, tapDrillMm: 1.6, headDiaMm: 4.2, headHeightMm: 2.2, cskDiaMm: 4.4, cskAngleDeg: 90, hexNutAfMm: 4.2, hexNutThickMm: 1.7, insertOdMm: 3.2, insertDepthMm: 4.0 },
    m2_5: { name: 'M2.5 ISO Metric', nominalMm: 2.5, clearanceMm: 2.9, closeClearanceMm: 2.7, tapDrillMm: 2.05, headDiaMm: 4.9, headHeightMm: 2.7, cskDiaMm: 5.4, cskAngleDeg: 90, hexNutAfMm: 5.2, hexNutThickMm: 2.1, insertOdMm: 4.0, insertDepthMm: 4.8 },
    m3: { name: 'M3 ISO Metric', nominalMm: 3.0, clearanceMm: 3.4, closeClearanceMm: 3.2, tapDrillMm: 2.5, headDiaMm: 5.8, headHeightMm: 3.2, cskDiaMm: 6.4, cskAngleDeg: 90, hexNutAfMm: 5.7, hexNutThickMm: 2.6, insertOdMm: 4.6, insertDepthMm: 5.7 },
    m4: { name: 'M4 ISO Metric', nominalMm: 4.0, clearanceMm: 4.5, closeClearanceMm: 4.3, tapDrillMm: 3.3, headDiaMm: 7.4, headHeightMm: 4.2, cskDiaMm: 8.6, cskAngleDeg: 90, hexNutAfMm: 7.2, hexNutThickMm: 3.4, insertOdMm: 5.6, insertDepthMm: 8.1 },
    m5: { name: 'M5 ISO Metric', nominalMm: 5.0, clearanceMm: 5.5, closeClearanceMm: 5.3, tapDrillMm: 4.2, headDiaMm: 9.0, headHeightMm: 5.2, cskDiaMm: 10.6, cskAngleDeg: 90, hexNutAfMm: 8.2, hexNutThickMm: 4.2, insertOdMm: 6.4, insertDepthMm: 9.5 },
    m6: { name: 'M6 ISO Metric', nominalMm: 6.0, clearanceMm: 6.6, closeClearanceMm: 6.4, tapDrillMm: 5.0, headDiaMm: 10.6, headHeightMm: 6.2, cskDiaMm: 12.8, cskAngleDeg: 90, hexNutAfMm: 10.2, hexNutThickMm: 5.2, insertOdMm: 8.0, insertDepthMm: 12.7 },
    m8: { name: 'M8 ISO Metric', nominalMm: 8.0, clearanceMm: 9.0, closeClearanceMm: 8.4, tapDrillMm: 6.8, headDiaMm: 13.6, headHeightMm: 8.2, cskDiaMm: 16.8, cskAngleDeg: 90, hexNutAfMm: 13.2, hexNutThickMm: 6.8, insertOdMm: 10.2, insertDepthMm: 12.7 },
    m10: { name: 'M10 ISO Metric', nominalMm: 10.0, clearanceMm: 11.0, closeClearanceMm: 10.5, tapDrillMm: 8.5, headDiaMm: 16.6, headHeightMm: 10.2, cskDiaMm: 20.8, cskAngleDeg: 90, hexNutAfMm: 16.4, hexNutThickMm: 8.4, insertOdMm: 12.5, insertDepthMm: 14.0 },
    m12: { name: 'M12 ISO Metric', nominalMm: 12.0, clearanceMm: 13.5, closeClearanceMm: 13.0, tapDrillMm: 10.2, headDiaMm: 18.6, headHeightMm: 12.2, cskDiaMm: 24.8, cskAngleDeg: 90, hexNutAfMm: 18.5, hexNutThickMm: 10.8, insertOdMm: 15.0, insertDepthMm: 16.0 },
    sae_4: { name: '#4-40 UNC', nominalMm: 2.84, clearanceMm: 3.26, closeClearanceMm: 3.05, tapDrillMm: 2.26, headDiaMm: 5.1, headHeightMm: 3.0, cskDiaMm: 6.0, cskAngleDeg: 82, hexNutAfMm: 6.55, hexNutThickMm: 2.5, insertOdMm: 4.0, insertDepthMm: 4.8 },
    sae_6: { name: '#6-32 UNC', nominalMm: 3.51, clearanceMm: 3.9, closeClearanceMm: 3.7, tapDrillMm: 2.71, headDiaMm: 6.1, headHeightMm: 3.7, cskDiaMm: 7.4, cskAngleDeg: 82, hexNutAfMm: 8.15, hexNutThickMm: 2.9, insertOdMm: 4.8, insertDepthMm: 5.7 },
    sae_8: { name: '#8-32 UNC', nominalMm: 4.17, clearanceMm: 4.6, closeClearanceMm: 4.4, tapDrillMm: 3.45, headDiaMm: 7.2, headHeightMm: 4.4, cskDiaMm: 8.8, cskAngleDeg: 82, hexNutAfMm: 8.95, hexNutThickMm: 3.5, insertOdMm: 5.6, insertDepthMm: 7.6 },
    sae_10: { name: '#10-24 / #10-32 UNC', nominalMm: 4.83, clearanceMm: 5.3, closeClearanceMm: 5.05, tapDrillMm: 3.8, headDiaMm: 8.3, headHeightMm: 5.0, cskDiaMm: 10.1, cskAngleDeg: 82, hexNutAfMm: 9.75, hexNutThickMm: 3.5, insertOdMm: 6.4, insertDepthMm: 9.5 },
    sae_1_4: { name: '1/4"-20 UNC', nominalMm: 6.35, clearanceMm: 6.9, closeClearanceMm: 6.6, tapDrillMm: 5.1, headDiaMm: 10.1, headHeightMm: 6.5, cskDiaMm: 13.0, cskAngleDeg: 82, hexNutAfMm: 11.35, hexNutThickMm: 5.7, insertOdMm: 8.2, insertDepthMm: 12.7 },
    sae_5_16: { name: '5/16"-18 UNC', nominalMm: 7.94, clearanceMm: 8.73, closeClearanceMm: 8.33, tapDrillMm: 6.53, headDiaMm: 12.5, headHeightMm: 8.0, cskDiaMm: 16.5, cskAngleDeg: 82, hexNutAfMm: 12.9, hexNutThickMm: 6.9, insertOdMm: 10.2, insertDepthMm: 12.7 },
    sae_3_8: { name: '3/8"-16 UNC', nominalMm: 9.525, clearanceMm: 10.32, closeClearanceMm: 9.92, tapDrillMm: 7.94, headDiaMm: 14.8, headHeightMm: 9.6, cskDiaMm: 19.6, cskAngleDeg: 82, hexNutAfMm: 14.5, hexNutThickMm: 8.5, insertOdMm: 12.0, insertDepthMm: 14.0 },
    sae_1_2: { name: '1/2"-13 UNC', nominalMm: 12.7, clearanceMm: 13.5, closeClearanceMm: 13.1, tapDrillMm: 10.72, headDiaMm: 19.6, headHeightMm: 12.8, cskDiaMm: 25.4, cskAngleDeg: 82, hexNutAfMm: 19.3, hexNutThickMm: 11.4, insertOdMm: 15.5, insertDepthMm: 16.0 },
    pocket_screw_coarse: { name: '#8 Coarse Pocket-Hole Screw (Softwood/Ply)', nominalMm: 4.17, clearanceMm: 4.5, closeClearanceMm: 4.2, tapDrillMm: 3.18, headDiaMm: 9.5, headHeightMm: 2.5, cskDiaMm: 9.5, cskAngleDeg: 180, hexNutAfMm: 0, hexNutThickMm: 0, insertOdMm: 0, insertDepthMm: 0, pocketAngleDeg: 15, pocketBoreMm: 9.525, pocketPilotMm: 4.37, threadType: 'coarse', drive: 'SQ2', lengthByStockMm: { '12.7': 25.4, '19.05': 31.75, '38.1': 63.5 }, note: 'Kreg-style #8 coarse washer-head pocket screw for softwood/plywood (prohibited in MDF; 15° 3/8" stepped bore). Non-structural cabinet/face-frame/furniture joinery (~0.55× withdrawal vs straight wood_screw).' },
    pocket_screw_fine: { name: '#7 Fine Pocket-Hole Screw (Hardwood)', nominalMm: 3.81, clearanceMm: 4.2, closeClearanceMm: 3.9, tapDrillMm: 2.8, headDiaMm: 8.5, headHeightMm: 2.3, cskDiaMm: 8.5, cskAngleDeg: 180, hexNutAfMm: 0, hexNutThickMm: 0, insertOdMm: 0, insertDepthMm: 0, pocketAngleDeg: 15, pocketBoreMm: 9.525, pocketPilotMm: 4.37, threadType: 'fine', drive: 'SQ2', lengthByStockMm: { '12.7': 25.4, '19.05': 31.75, '38.1': 63.5 }, note: 'Kreg-style #7 fine washer-head pocket screw for oak/maple hardwood (prohibited in MDF; 15° 3/8" stepped bore). Non-structural joinery.' },
    deck_screw_8: { name: '#8 Exterior Deck Screw', nominalMm: 4.17, clearanceMm: 4.6, closeClearanceMm: 4.3, tapDrillMm: 3.0, headDiaMm: 8.4, headHeightMm: 3.2, cskDiaMm: 8.6, cskAngleDeg: 82, hexNutAfMm: 0, hexNutThickMm: 0, insertOdMm: 0, insertDepthMm: 0, drive: 'T20/SQ2', note: 'Standard #8 exterior bugle-head wood/deck screw (1-5/8" to 3" common lengths).' },
    deck_screw_10: { name: '#10 Exterior Structural/Deck Screw', nominalMm: 4.83, clearanceMm: 5.3, closeClearanceMm: 5.0, tapDrillMm: 3.5, headDiaMm: 9.5, headHeightMm: 3.6, cskDiaMm: 9.8, cskAngleDeg: 82, hexNutAfMm: 0, hexNutThickMm: 0, insertOdMm: 0, insertDepthMm: 0, drive: 'T25', note: 'Standard #10 heavy exterior deck/framing screw (2-1/2" to 4" common lengths).' },
  },
};

export function createStiffApi(ex) {
  class FrameModel {
    constructor() {
      this.nodes = [];
      this.nodeMap = new Map();
      this.materials = [];
      this.matMap = new Map();
      this.sections = [];
      this.secMap = new Map();
      this.members = [];
      this.memberMap = new Map();
      this.nodalLoads = [];
      this.ptLoads = [];
      this.distLoads = [];
      this.cases = new Map([['Default', 0]]);
    }
    _caseId(name = 'Default') {
      if (!this.cases.has(name)) this.cases.set(name, this.cases.size);
      return this.cases.get(name);
    }
    addNode(name, x, y, z) {
      if (this.nodeMap.has(name)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Duplicate node "${name}". Choose a unique node ID.`, { target: name });
      }
      const idx = this.nodes.length;
      this.nodes.push({ name, x, y, z, sup: [0, 0, 0, 0, 0, 0] });
      this.nodeMap.set(name, idx);
      return this;
    }
    defSupport(name, dx, dy, dz, rx = false, ry = false, rz = false) {
      const idx = this.nodeMap.get(name);
      if (idx === undefined) throw new ForgeError('INPUT_UNKNOWN_NODE', `Unknown node "${name}"`, { target: name, validOptions: this.nodes.map((n) => n.name) });
      this.nodes[idx].sup = [dx ? 1 : 0, dy ? 1 : 0, dz ? 1 : 0, rx ? 1 : 0, ry ? 1 : 0, rz ? 1 : 0];
      return this;
    }
    addMaterial(name, props) {
      const ref = (props === undefined && typeof name === 'string') ? name : props;
      const mat = typeof ref === 'string' ? Catalog.materials[ref] : ref;
      if (!mat) {
        const validKeys = Object.keys(Catalog.materials);
        const valid = validKeys.join(', ');
        throw new ForgeError('INPUT_UNKNOWN_MATERIAL', `Unknown material "${ref}". Valid materials: ${valid}`, { target: String(ref), validOptions: validKeys });
      }
      const idx = this.materials.length;
      this.materials.push({
        name,
        catalogKey: typeof ref === 'string' ? ref : '',
        catalogName: mat.name || '',
        e: mat.e,
        g: mat.g,
        rho: mat.rho ?? 0,
        fy: mat.fy ?? 0,
      });
      this.matMap.set(name, idx);
      return this;
    }
    setMaterial(name, props) {
      const idx = this.matMap.get(name);
      if (idx === undefined) throw new ForgeError('INPUT_UNKNOWN_MATERIAL', `Unknown material alias "${name}". Call addMaterial('${name}', ...) first.`, { target: name, validOptions: this.materials.map((m) => m.name) });
      const mat = typeof props === 'string' ? Catalog.materials[props] : props;
      if (!mat) {
        const validKeys = Object.keys(Catalog.materials);
        const valid = validKeys.join(', ');
        throw new ForgeError('INPUT_UNKNOWN_MATERIAL', `Unknown material "${props}". Valid materials: ${valid}`, { target: String(props), validOptions: validKeys });
      }
      this.materials[idx] = {
        name,
        catalogKey: typeof props === 'string' ? props : '',
        catalogName: mat.name || '',
        e: mat.e,
        g: mat.g,
        rho: mat.rho ?? 0,
        fy: mat.fy ?? 0,
      };
      return this;
    }
    _resolveSection(name, props, allowShorthand = false) {
      const ref = (allowShorthand && props === undefined && typeof name === 'string') ? name : props;
      let sec = typeof ref === 'string'
        ? (ref === 'customRect' ? null : Catalog.sections[ref])
        : ref;
      if (!sec || typeof sec !== 'object') {
        const validKeys = Object.keys(Catalog.sections).filter((k) => k !== 'customRect');
        const valid = validKeys.join(', ');
        throw new ForgeError('INPUT_UNKNOWN_SECTION', `Unknown section "${ref}". Valid sections: ${valid} (or Catalog.sections.customRect(b, h, t))`, { target: String(ref), validOptions: validKeys });
      }
      let bVal = sec.b ?? 0;
      let hVal = sec.h ?? 0;
      let tVal = sec.t ?? 0;
      let outName = name;
      const missingProp = sec.a === undefined || sec.iy === undefined || sec.iz === undefined || sec.j === undefined;
      if (missingProp && sec.b !== undefined && sec.h !== undefined) {
        const bMm = _stParseLen(sec.b, `section "${name}" b`, { allowZero: false });
        const hMm = _stParseLen(sec.h, `section "${name}" h`, { allowZero: false });
        const tMm = (sec.t === undefined || sec.t === null || sec.t === 0 || sec.t === '')
          ? 0
          : _stParseLen(sec.t, `section "${name}" t`, { allowZero: true });
        const computed = rectTube(bMm, hMm, tMm);
        outName = sec.name || name || computed.name;
        bVal = bMm;
        hVal = hMm;
        tVal = tMm;
        sec = {
          ...computed,
          ...sec,
          name: sec.name || computed.name,
          a: sec.a ?? computed.a,
          iy: sec.iy ?? computed.iy,
          iz: sec.iz ?? computed.iz,
          j: sec.j ?? computed.j,
          sy: sec.sy ?? computed.sy,
          sz: sec.sz ?? computed.sz,
          ct: sec.ct ?? computed.ct,
        };
      } else {
        if (typeof sec.b === 'string') bVal = _stParseLen(sec.b, `section "${name}" b`, { allowZero: true });
        if (typeof sec.h === 'string') hVal = _stParseLen(sec.h, `section "${name}" h`, { allowZero: true });
        if (typeof sec.t === 'string') tVal = _stParseLen(sec.t, `section "${name}" t`, { allowZero: true });
      }
      for (const prop of ['a', 'iy', 'iz', 'j']) {
        const raw = sec[prop];
        if (raw === undefined || raw === null || raw === '') {
          throw new ForgeError('INPUT_INVALID_PARAM', `Invalid section "${name}": missing required property "${prop}". Provide a Catalog section, { b, h, t }, or finite non-negative { a, iy, iz, j }.`, { target: name });
        }
        const v = Number(raw);
        if (!Number.isFinite(v) || v < 0) {
          throw new ForgeError('INPUT_INVALID_PARAM', `Invalid section "${name}": property "${prop}" must be finite and >= 0 (got ${JSON.stringify(raw)}). Provide a Catalog section, { b, h, t }, or valid { a, iy, iz, j }.`, { target: name });
        }
      }
      return {
        name: outName,
        a: Number(sec.a), iy: Number(sec.iy), iz: Number(sec.iz), j: Number(sec.j),
        sy: sec.sy ?? 1, sz: sec.sz ?? 1, ct: sec.ct ?? 1,
        b: bVal, h: hVal, t: tVal,
      };
    }
    addSection(name, props) {
      const idx = this.sections.length;
      this.sections.push(this._resolveSection(name, props, true));
      this.secMap.set(name, idx);
      return this;
    }
    setSection(name, props) {
      const idx = this.secMap.get(name);
      if (idx === undefined) throw new ForgeError('INPUT_UNKNOWN_SECTION', `Unknown section alias "${name}". Call addSection('${name}', ...) first.`, { target: name, validOptions: this.sections.map((s) => s.name) });
      this.sections[idx] = this._resolveSection(name, props, false);
      return this;
    }
    addMember(name, niName, njName, matName, secName, rotationDeg = 0, releases = null, effectiveK = 0, effectiveKy = 0, effectiveKz = 0) {
      if (this.memberMap.has(name)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Duplicate member "${name}". Choose a unique member ID.`, { target: name });
      }
      const ni = this.nodeMap.get(niName);
      const nj = this.nodeMap.get(njName);
      const mi = this.matMap.get(matName);
      const si = this.secMap.get(secName);
      if (ni === undefined || nj === undefined || mi === undefined || si === undefined) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Invalid member "${name}" refs (${niName}, ${njName}, ${matName}, ${secName})`, { target: name });
      }
      if (releases && (!Array.isArray(releases) || releases.length !== 12)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Member "${name}" releases must be an array of 12 booleans (got length ${releases?.length}).`, { target: name });
      }
      const rel = releases ? releases.map((v) => (v ? 1 : 0)) : new Array(12).fill(0);
      const kSpec = _stNormalizeKSpec(effectiveK, effectiveKy, effectiveKz);
      const idx = this.members.length;
      this.members.push({
        name,
        niName,
        njName,
        ni,
        nj,
        matIdx: mi,
        secIdx: si,
        rotationDeg,
        releases: rel,
        effectiveK: kSpec.effectiveK,
        effectiveKy: kSpec.effectiveKy,
        effectiveKz: kSpec.effectiveKz,
      });
      this.memberMap.set(name, idx);
      return this;
    }
    setMemberK(memberName, k) {
      const mi = this.memberMap.get(memberName);
      if (mi === undefined) throw new ForgeError('INPUT_UNKNOWN_MEMBER', `Unknown member "${memberName}"`, { target: memberName, validOptions: this.members.map((m) => m.name) });
      const kSpec = _stNormalizeKSpec(k);
      this.members[mi].effectiveK = kSpec.effectiveK;
      this.members[mi].effectiveKy = kSpec.effectiveKy;
      this.members[mi].effectiveKz = kSpec.effectiveKz;
      return this;
    }
    setMemberEffectiveK(memberName, kSpec) {
      return this.setMemberK(memberName, kSpec);
    }
    setMemberSection(memberName, secName) {
      const mi = this.memberMap.get(memberName);
      if (mi === undefined) throw new ForgeError('INPUT_UNKNOWN_MEMBER', `Unknown member "${memberName}"`, { target: memberName, validOptions: this.members.map((m) => m.name) });
      const si = this.secMap.get(secName);
      if (si === undefined) throw new ForgeError('INPUT_UNKNOWN_SECTION', `Unknown section alias "${secName}". Call addSection('${secName}', ...) first.`, { target: secName, validOptions: this.sections.map((s) => s.name) });
      this.members[mi].secIdx = si;
      return this;
    }
    defReleases(name, r) {
      const idx = this.memberMap.get(name);
      if (idx === undefined) throw new ForgeError('INPUT_UNKNOWN_MEMBER', `Unknown member "${name}"`, { target: name, validOptions: this.members.map((m) => m.name) });
      if (!Array.isArray(r) || r.length !== 12) {
        throw new ForgeError('INPUT_INVALID_PARAM', `defReleases("${name}", r) requires an array of 12 booleans (got length ${r?.length}).`, { target: name });
      }
      this.members[idx].releases = r.map((v) => (v ? 1 : 0));
      return this;
    }
    addNodalLoad(nodeName, dir, mag, caseName = 'Default') {
      const ni = this.nodeMap.get(nodeName);
      const d = NODAL_DIR[dir];
      if (ni === undefined || d === undefined) throw new ForgeError('INPUT_INVALID_PARAM', `Invalid nodal load (${nodeName}, ${dir}). Valid dirs: ${Object.keys(NODAL_DIR).join(', ')}`, { target: nodeName, validOptions: Object.keys(NODAL_DIR) });
      if (!Number.isFinite(mag)) throw new ForgeError('INPUT_INVALID_PARAM', `nodal load "${nodeName}" (${dir}) mag must be a finite number (got ${mag}).`, { target: nodeName });
      this.nodalLoads.push({ ni, dir: d, mag, caseId: this._caseId(caseName) });
      return this;
    }
    addMemberPtLoad(memName, dir, mag, x, caseName = 'Default') {
      const mi = this.memberMap.get(memName);
      const d = PT_DIR[dir];
      if (mi === undefined || d === undefined) throw new ForgeError('INPUT_INVALID_PARAM', `Invalid pt load (${memName}, ${dir}). Valid dirs: ${Object.keys(PT_DIR).join(', ')}`, { target: memName, validOptions: Object.keys(PT_DIR) });
      if (!Number.isFinite(mag)) throw new ForgeError('INPUT_INVALID_PARAM', `memberPoint load "${memName}" (${dir}) mag must be a finite number (got ${mag}).`, { target: memName });
      this.ptLoads.push({ mi, dir: d, mag, x, caseId: this._caseId(caseName) });
      return this;
    }
    addMemberDistLoad(memName, dir, w1, w2, x1 = 0, x2 = null, caseName = 'Default') {
      const mi = this.memberMap.get(memName);
      const d = DIST_DIR[dir];
      if (mi === undefined || d === undefined) throw new ForgeError('INPUT_INVALID_PARAM', `Invalid dist load (${memName}, ${dir}). Valid dirs: ${Object.keys(DIST_DIR).join(', ')}`, { target: memName, validOptions: Object.keys(DIST_DIR) });
      if (!Number.isFinite(w1) || !Number.isFinite(w2)) throw new ForgeError('INPUT_INVALID_PARAM', `memberDist load "${memName}" (${dir}) w1/w2 must be finite numbers (N/mm) (got w1=${w1}, w2=${w2}).`, { target: memName });
      const m = this.members[mi];
      const ni = this.nodes[m.ni], nj = this.nodes[m.nj];
      const L = Math.hypot(nj.x - ni.x, nj.y - ni.y, nj.z - ni.z);
      this.distLoads.push({ mi, dir: d, w1, w2, x1, x2: x2 === null ? L : x2, caseId: this._caseId(caseName) });
      return this;
    }
    _checkComboWarnings(comboList, suppressUnused = false) {
      const solveWarnings = [];
      const seenUnknown = new Set();
      const loadedCaseIds = new Set([
        ...this.nodalLoads.map((l) => l.caseId),
        ...this.ptLoads.map((l) => l.caseId),
        ...this.distLoads.map((l) => l.caseId),
      ]);
      const activeLoadedCaseIds = new Set();
      for (const cf of (comboList || [])) {
        for (const [cname, factor] of Object.entries(cf || {})) {
          if (Number(factor) !== 0 && !this.cases.has(cname) && !seenUnknown.has(cname)) {
            seenUnknown.add(cname);
            const defined = Array.from(this.cases.keys()).join(', ');
            solveWarnings.push(`Load combo references unknown load case "${cname}" (factor=${factor}). Defined cases: ${defined}.`);
          }
        }
        for (const [cname, cid] of this.cases.entries()) {
          const fac = Number(cf?.[cname] ?? 0);
          if (loadedCaseIds.has(cid) && Math.abs(fac) > 0) activeLoadedCaseIds.add(cid);
        }
      }
      if (loadedCaseIds.size > 0 && activeLoadedCaseIds.size === 0) {
        const loadedNames = Array.from(this.cases.entries())
          .filter(([, cid]) => loadedCaseIds.has(cid))
          .map(([cname]) => cname)
          .join(', ');
        solveWarnings.push(`Model defines loads in case(s) [${loadedNames}], but active comboFactors apply 0 load. Check case names in solve(comboFactors).`);
      } else if (!suppressUnused && loadedCaseIds.size > activeLoadedCaseIds.size) {
        const unusedNames = Array.from(this.cases.entries())
          .filter(([, cid]) => loadedCaseIds.has(cid) && !activeLoadedCaseIds.has(cid))
          .map(([cname]) => cname);
        solveWarnings.push(`Model defines loads in case(s) [${unusedNames.join(', ')}] that have 0 factor in all active load combos — those loads were NOT included in the FEA solve. Add them to combo/combos (e.g. "Dead": 1.0 or 1.2) or remove unused loads.`);
      }
      return solveWarnings;
    }
    solve(comboFactors = { Default: 1.0 }, nStations = 11, opts = {}) {
      const nn = this.nodes.length;
      const nm = this.members.length;
      if (nn < 2 || nm < 1) {
        return {
          ok: false, status: 'INVALID', statusCode: 2,
          diagnostic: {
            kind: 'INVALID_MODEL',
            hint: `Model needs at least 2 nodes and 1 member (found ${nn} nodes, ${nm} members).`,
          },
        };
      }
      const totalRestraints = this.nodes.reduce((acc, n) => acc + n.sup.reduce((a, b) => a + b, 0), 0);
      if (totalRestraints === 0) {
        return {
          ok: false, status: 'UNSTABLE', statusCode: 1,
          diagnostic: {
            kind: 'NO_SUPPORTS',
            node: this.nodes[0].name,
            dof: 'DX',
            hint: `No supports defined on any node. Call defSupport('${this.nodes[0].name}', true, true, true, ...) to restrain rigid-body motion.`,
          },
        };
      }
      const nodesArr = new Float64Array(nn * 9);
      this.nodes.forEach((n, i) => {
        nodesArr.set([n.x, n.y, n.z, ...n.sup], i * 9);
      });
      const matsArr = new Float64Array(this.materials.length * 4);
      this.materials.forEach((m, i) => matsArr.set([m.e, m.g, m.rho, m.fy], i * 4));
      const secsArr = new Float64Array(this.sections.length * 7);
      this.sections.forEach((s, i) => secsArr.set([s.a, s.iy, s.iz, s.j, s.sy, s.sz, s.ct], i * 7));
      const memsArr = new Float64Array(nm * 17);
      this.members.forEach((m, i) => {
        memsArr.set([m.ni, m.nj, m.matIdx, m.secIdx, m.rotationDeg, ...m.releases], i * 17);
      });
      const nlArr = new Float64Array(this.nodalLoads.length * 4);
      this.nodalLoads.forEach((l, i) => nlArr.set([l.ni, l.dir, l.mag, l.caseId], i * 4));
      const plArr = new Float64Array(this.ptLoads.length * 5);
      this.ptLoads.forEach((l, i) => plArr.set([l.mi, l.dir, l.mag, l.x, l.caseId], i * 5));
      const dlArr = new Float64Array(this.distLoads.length * 7);
      this.distLoads.forEach((l, i) => dlArr.set([l.mi, l.dir, l.w1, l.w2, l.x1, l.x2, l.caseId], i * 7));
      const facArr = new Float64Array(Math.max(1, this.cases.size));
      const solveWarnings = this._checkComboWarnings([comboFactors], Boolean(opts?.suppressUnusedCaseWarn));
      for (const [cname, cid] of this.cases.entries()) {
        facArr[cid] = comboFactors?.[cname] ?? 0;
      }

      return withArena(ex, (a) => {
        const nIn = a.f64In(nodesArr);
        const mIn = a.f64In(matsArr);
        const sIn = a.f64In(secsArr);
        const eIn = a.f64In(memsArr);
        const nlIn = a.f64In(nlArr);
        const plIn = a.f64In(plArr);
        const dlIn = a.f64In(dlArr);
        const fIn = a.f64In(facArr);
        const outD = a.f64Out(nn * 6);
        const outR = a.f64Out(nn * 6);
        const outF = a.f64Out(nm * 12);
        const outSt = a.f64Out(nm * nStations * 12);
        const outSum = a.f64Out(4);
        const status = ex.stiff_solve_frame(
          nIn.ptr, nIn.len, mIn.ptr, mIn.len, sIn.ptr, sIn.len, eIn.ptr, eIn.len,
          nlIn.ptr, nlIn.len, plIn.ptr, plIn.len, dlIn.ptr, dlIn.len, fIn.ptr, fIn.len,
          nStations >>> 0,
          outD.ptr, outD.len, outR.ptr, outR.len, outF.ptr, outF.len, outSt.ptr, outSt.len, outSum.ptr, outSum.len,
        ) >>> 0;
        const sum = outSum.read();
        if (status !== 0) {
          const failKind = Math.round(sum[0]);
          const failIdx = Math.round(sum[1]);
          const failDof = Math.round(sum[2]);
          const failVal = sum[3];
          const dofNames = ['DX', 'DY', 'DZ', 'RX', 'RY', 'RZ'];
          let diagnostic = { kind: status === 1 ? 'UNSTABLE' : 'INVALID', hint: 'Inspect supports, member connectivity, and section properties.' };
          if (failKind === 1) {
            const nodeName = this.nodes[failIdx]?.name ?? `#${failIdx}`;
            const dof = dofNames[failDof] ?? `#${failDof}`;
            diagnostic = {
              kind: 'SINGULAR_DOF',
              node: nodeName,
              dof,
              pivot: failVal,
              hint: `Node "${nodeName}" is unrestrained or part of a mechanism in ${dof} (pivot=${failVal.toExponential(2)}). Add support via defSupport('${nodeName}', ...), add a rotation-only support at co-planar joints (e.g. RY), or brace connected members.`,
            };
          } else if (failKind === 2) {
            const memName = this.members[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'SINGULAR_MEMBER_RELEASE',
              member: memName,
              hint: `Member "${memName}" has unstable end releases (e.g., torsion or axial released at both ends).`,
            };
          } else if (failKind === 3) {
            const memName = this.members[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'ZERO_LENGTH_MEMBER',
              member: memName,
              hint: `Member "${memName}" connects coincident nodes (length ≈ 0).`,
            };
          } else if (failKind === 4) {
            const secName = this.sections[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'DEGENERATE_SECTION',
              section: secName,
              hint: `Section "${secName}" has zero or non-positive A, Iy, Iz, or J. Use a valid Catalog section or customRect(b, h, t) with b>0, h>0.`,
            };
          }
          return { ok: false, status: status === 1 ? 'UNSTABLE' : 'INVALID', statusCode: status, diagnostic, warnings: solveWarnings };
        }
        const disp = outD.read();
        const rxn = outR.read();
        const endForces = outF.read();
        const stRaw = outSt.read();

        const nodeResults = {};
        this.nodes.forEach((n, i) => {
          const b = i * 6;
          nodeResults[n.name] = {
            disp: { DX: disp[b], DY: disp[b + 1], DZ: disp[b + 2], RX: disp[b + 3], RY: disp[b + 4], RZ: disp[b + 5] },
            rxn: { FX: rxn[b], FY: rxn[b + 1], FZ: rxn[b + 2], MX: rxn[b + 3], MY: rxn[b + 4], MZ: rxn[b + 5] },
          };
        });

        const memberResults = this.members.map((m, mi) => {
          const mat = this.materials[m.matIdx];
          const sec = this.sections[m.secIdx];
          const stations = [];
          let peakVm = 0;
          let peakDisp = 0;
          for (let k = 0; k < nStations; k++) {
            const ob = (mi * nStations + k) * 12;
            const vm = stRaw[ob + 11];
            const dmag = Math.hypot(stRaw[ob + 3], stRaw[ob + 4], stRaw[ob + 5]);
            if (vm > peakVm) peakVm = vm;
            if (dmag > peakDisp) peakDisp = dmag;
            stations.push({
              pos: [stRaw[ob], stRaw[ob + 1], stRaw[ob + 2]],
              disp: [stRaw[ob + 3], stRaw[ob + 4], stRaw[ob + 5]],
              axial: stRaw[ob + 6],
              vy: stRaw[ob + 7],
              vz: stRaw[ob + 8],
              my: stRaw[ob + 9],
              mz: stRaw[ob + 10],
              vmStress: vm,
              utilization: mat.fy > 0 ? vm / mat.fy : 0,
            });
          }
          const fb = mi * 12;
          return {
            name: m.name,
            ni: m.niName,
            nj: m.njName,
            section: sec.name,
            material: mat.name,
            fy: mat.fy,
            sectionDims: [sec.b, sec.h, sec.t],
            endForces: Array.from(endForces.slice(fb, fb + 12)),
            peakVmStress: peakVm,
            peakUtilization: mat.fy > 0 ? peakVm / mat.fy : 0,
            peakDisp,
            stations,
          };
        });

        const hotspots = [...memberResults]
          .sort((a, b) => b.peakUtilization - a.peakUtilization)
          .slice(0, 3)
          .map((m) => ({
            name: m.name,
            section: m.section,
            material: m.material,
            peakVmStress: Number(m.peakVmStress.toFixed(2)),
            safetyFactor: m.peakVmStress > 1e-9 && m.fy > 0 ? Number((m.fy / m.peakVmStress).toFixed(2)) : 999,
            peakUtilization: Number(m.peakUtilization.toFixed(3)),
            peakDisp: Number(m.peakDisp.toFixed(2)),
          }));

        const solveRes = {
          ok: true,
          status: 'OK',
          statusCode: 0,
          warnings: solveWarnings,
          hotspots,
          summary: {
            maxDisp: sum[0],
            maxVmStress: sum[1],
            minSafetyFactor: sum[2],
            totalMassKg: sum[3],
            minBucklingSF: 999,
            governingBucklingMember: null,
          },
          nodes: nodeResults,
          members: memberResults,
        };
        const bk = this.checkBuckling(solveRes);
        if (bk) {
          solveRes.buckling = bk;
          solveRes.summary.minBucklingSF = bk.summary.minBucklingSF;
          solveRes.summary.governingBucklingMember = bk.summary.governingMember;
          solveRes.bucklingHotspots = bk.hotspots;
          if (Array.isArray(bk.warnings) && bk.warnings.length > 0) {
            solveWarnings.push(...bk.warnings);
          }
          for (let mi = 0; mi < memberResults.length; mi++) {
            memberResults[mi].buckling = bk.members[mi];
          }
        }
        return solveRes;
      });
    }
    _packBase() {
      const nn = this.nodes.length;
      const nm = this.members.length;
      const nodesArr = new Float64Array(nn * 9);
      this.nodes.forEach((n, i) => nodesArr.set([n.x, n.y, n.z, ...n.sup], i * 9));
      const matsArr = new Float64Array(this.materials.length * 4);
      this.materials.forEach((m, i) => matsArr.set([m.e, m.g, m.rho, m.fy], i * 4));
      const secsArr = new Float64Array(this.sections.length * 7);
      this.sections.forEach((s, i) => secsArr.set([s.a, s.iy, s.iz, s.j, s.sy, s.sz, s.ct], i * 7));
      const memsArr = new Float64Array(nm * 17);
      const kArr = new Float64Array(nm);
      this.members.forEach((m, i) => {
        memsArr.set([m.ni, m.nj, m.matIdx, m.secIdx, m.rotationDeg, ...m.releases], i * 17);
        const sec = this.sections[m.secIdx];
        kArr[i] = _stMemberKEq(m, sec).kEq;
      });
      const nlArr = new Float64Array(this.nodalLoads.length * 4);
      this.nodalLoads.forEach((l, i) => nlArr.set([l.ni, l.dir, l.mag, l.caseId], i * 4));
      const plArr = new Float64Array(this.ptLoads.length * 5);
      this.ptLoads.forEach((l, i) => plArr.set([l.mi, l.dir, l.mag, l.x, l.caseId], i * 5));
      const dlArr = new Float64Array(this.distLoads.length * 7);
      this.distLoads.forEach((l, i) => dlArr.set([l.mi, l.dir, l.w1, l.w2, l.x1, l.x2, l.caseId], i * 7));
      return { nn, nm, nodesArr, matsArr, secsArr, memsArr, kArr, nlArr, plArr, dlArr };
    }
    checkBuckling(solveRes) {
      if (!solveRes || !solveRes.ok) return null;
      const { nm, nodesArr, matsArr, secsArr, memsArr, kArr } = this._packBase();
      const peakComp = new Float64Array(nm);
      for (let mi = 0; mi < nm; mi++) {
        const mr = solveRes.members[mi];
        let pc = 0;
        if (mr?.endForces?.length >= 7) {
          pc = Math.max(pc, mr.endForces[0], -mr.endForces[6]);
        }
        if (Array.isArray(mr?.stations)) {
          for (const st of mr.stations) {
            if (st.axial > pc) pc = st.axial;
          }
        }
        peakComp[mi] = pc;
      }
      return withArena(ex, (a) => {
        const nIn = a.f64In(nodesArr);
        const mIn = a.f64In(matsArr);
        const sIn = a.f64In(secsArr);
        const eIn = a.f64In(memsArr);
        const pIn = a.f64In(peakComp);
        const kIn = a.f64In(kArr);
        const outM = a.f64Out(nm * 7);
        const outS = a.f64Out(4);
        const ok = ex.stiff_check_buckling(
          nIn.ptr, nIn.len, mIn.ptr, mIn.len, sIn.ptr, sIn.len, eIn.ptr, eIn.len,
          pIn.ptr, pIn.len, kIn.ptr, kIn.len, outM.ptr, outM.len, outS.ptr, outS.len,
        ) >>> 0;
        if (!ok) return null;
        const rm = outM.read();
        const rs = outS.read();
        const members = this.members.map((m, mi) => {
          const b = mi * 7;
          const sec = this.sections[m.secIdx];
          const ni = this.nodes[m.ni];
          const nj = this.nodes[m.nj];
          const len = Math.hypot(nj.x - ni.x, nj.y - ni.y, nj.z - ni.z);
          const axInfo = _stBucklingAxisInfo(m, sec, len, rm[b + 2]);
          return {
            name: m.name,
            pCompN: rm[b],
            pCrN: rm[b + 1],
            kEff: rm[b + 2],
            ky: axInfo.ky,
            kz: axInfo.kz,
            slenderness: axInfo.slenderness > 0 ? axInfo.slenderness : rm[b + 3],
            bucklingSF: rm[b + 4],
            utilization: rm[b + 5],
            critAxis: axInfo.critAxis,
          };
        });
        const nodeDeg = new Int32Array(this.nodes.length);
        const hasDiagBrace = new Uint8Array(this.nodes.length);
        for (let mi = 0; mi < this.members.length; mi++) {
          const m = this.members[mi];
          nodeDeg[m.ni]++;
          nodeDeg[m.nj]++;
          const ni = this.nodes[m.ni];
          const nj = this.nodes[m.nj];
          const len = Math.hypot(nj.x - ni.x, nj.y - ni.y, nj.z - ni.z);
          if (len > 1e-6) {
            const ratio = Math.abs(nj.y - ni.y) / len;
            if (ratio > 0.15 && ratio < 0.85) {
              hasDiagBrace[m.ni] = 1;
              hasDiagBrace[m.nj] = 1;
            }
          }
        }
        const swayCols = [];
        let kVal = 1.0;
        let maxSlend = 0;
        let maxSwaySlend = 0;
        let minSwaySF = Infinity;
        for (let mi = 0; mi < this.members.length; mi++) {
          const m = this.members[mi];
          const bm = members[mi];
          if (m.effectiveK > 0 || m.effectiveKy > 0 || m.effectiveKz > 0 || bm.kEff <= 0 || bm.kEff > 1.01 || bm.pCompN <= 10) continue;
          const ni = this.nodes[m.ni];
          const nj = this.nodes[m.nj];
          const dy = Math.abs(nj.y - ni.y);
          const len = Math.hypot(nj.x - ni.x, nj.y - ni.y, nj.z - ni.z);
          if (len <= 1e-6 || dy <= 0.85 * len) continue;
          const topIdx = ni.y >= nj.y ? m.ni : m.nj;
          const topNode = this.nodes[topIdx];
          if (nodeDeg[topIdx] < 2) continue;
          if (topNode.sup[0] && topNode.sup[2]) continue;
          if (hasDiagBrace[topIdx]) continue;
          const swaySlend = bm.slenderness * (2.0 / bm.kEff);
          const swaySF = bm.bucklingSF * (bm.kEff / 2.0) ** 2;
          if (swaySlend > 120 || swaySF < 4.0) {
            swayCols.push(m.name);
            kVal = bm.kEff;
            if (bm.slenderness > maxSlend) maxSlend = bm.slenderness;
            if (swaySlend > maxSwaySlend) maxSwaySlend = swaySlend;
            if (swaySF < minSwaySF) minSwaySF = swaySF;
          }
        }
        const bucklingWarnings = [];
        if (swayCols.length > 0) {
          bucklingWarnings.push(`Unbraced sway column(s) [${swayCols.join(', ')}] defaulted to K=${Number(kVal.toFixed(2))} (KL/r=${maxSlend.toFixed(1)}; at sway K=2.0, KL/r=${maxSwaySlend.toFixed(1)} and minBucklingSF drops to ${minSwaySF.toFixed(2)}). Set explicit effectiveLengthK (e.g. 1.5-2.0) or add diagonal/knee bracing.`);
        }
        const compressedCount = Math.round(rs[3]);
        // When all SFs hit the 999 cap the kernel's default index can be a
        // tension member. Utilization is uncapped, even for very light loads.
        const compressed = members.filter((m) => m.pCompN > 1e-9)
          .sort((a, b) => b.utilization - a.utilization);
        const hotspots = compressed
          .slice(0, 3)
          .map((m) => ({
            name: m.name,
            kEff: m.kEff,
            slenderness: Number(m.slenderness.toFixed(1)),
            pCompN: Number(m.pCompN.toFixed(1)),
            pCrN: Number(m.pCrN.toFixed(1)),
            bucklingSF: Number(m.bucklingSF.toFixed(2)),
            utilization: Number(m.utilization.toFixed(3)),
          }));
        return {
          summary: {
            minBucklingSF: rs[0],
            governingMember: compressed[0]?.name ?? null,
            maxSlenderness: rs[2],
            compressedMembers: compressedCount,
          },
          members,
          hotspots,
          warnings: bucklingWarnings,
        };
      });
    }
    checkJoints(solveRes, jointSpecs = []) {
      const specs = Array.isArray(jointSpecs) ? jointSpecs : [];
      if (specs.length === 0) {
        return { ok: true, summary: { minJointSF: 999, maxUtilization: 0, governingJoint: null }, joints: [], warnings: [] };
      }
      const memberDir = (mObj) => {
        if (!mObj) return null;
        const niIdx = this.nodeMap.get(mObj.ni);
        const njIdx = this.nodeMap.get(mObj.nj);
        if (niIdx === undefined || njIdx === undefined) return null;
        const a = this.nodes[niIdx];
        const b = this.nodes[njIdx];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dy, dz);
        return len > 1e-6 ? [dx / len, dy / len, dz / len] : null;
      };
      const sameSection = (a, b) => {
        if (!a || !b) return false;
        if (a.section && b.section && a.section === b.section) return true;
        const ad = a.sectionDims;
        const bd = b.sectionDims;
        if (Array.isArray(ad) && Array.isArray(bd) && ad.length >= 3 && bd.length >= 3) {
          return Math.abs(ad[0] - bd[0]) < 1e-3 && Math.abs(ad[1] - bd[1]) < 1e-3 && Math.abs(ad[2] - bd[2]) < 1e-3;
        }
        return false;
      };
      const modeNames = ['weld_throat', 'bolt_shear', 'bolt_tension', 'bolt_combined', 'bolt_bearing'];
      const arr = new Float64Array(specs.length * 16);
      const labels = [];
      const types = [];
      const jMeta = [];
      const preWarningsAll = [];
      const preDiagnosticsAll = [];
      const availMembers = (solveRes?.ok && Array.isArray(solveRes.members) && solveRes.members.length > 0)
        ? solveRes.members
        : (Array.isArray(this.members) && this.members.length > 0 ? this.members : null);
      for (let i = 0; i < specs.length; i++) {
        const input = specs[i];
        if (!input || typeof input !== 'object' || Array.isArray(input)) {
          throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints: expected a joint object at index ${i}.`);
        }
        const name = input.label || input.name || input.member || `joint_${i + 1}`;
        const end = input.end === undefined ? 'i' : _stJointChoice(name, 'end', input.end, ['i', 'j']);
        const sp = { ...input, end };
        const lbl = sp.label || sp.name || (sp.member ? `${sp.member}_${end}` : name);
        if (sp.member !== undefined && sp.member !== null && sp.member !== '') {
          if (availMembers && !availMembers.some((m) => m.name === sp.member)) {
            const namesList = availMembers.map((m) => m.name);
            throw new ForgeError('INPUT_UNKNOWN_MEMBER', `checkJoints "${lbl}": unknown member "${sp.member}". Available members: ${namesList.slice(0, 24).join(', ')}${namesList.length > 24 ? ', ...' : ''}.`, { target: lbl, validOptions: namesList.slice(0, 24) });
          }
        }
        if (sp.connectedMember !== undefined && sp.connectedMember !== null && sp.connectedMember !== '' && availMembers) {
          const cmList = Array.isArray(sp.connectedMember) ? sp.connectedMember : [sp.connectedMember];
          for (const cmName of cmList) {
            if (!availMembers.some((m) => m.name === cmName)) {
              const namesList = availMembers.map((m) => m.name);
              throw new ForgeError('INPUT_UNKNOWN_MEMBER', `checkJoints "${lbl}": unknown connectedMember "${cmName}". Available members: ${namesList.slice(0, 24).join(', ')}${namesList.length > 24 ? ', ...' : ''}.`, { target: lbl, validOptions: namesList.slice(0, 24) });
            }
          }
        }
        const fastenerId = (sp.fastener !== undefined && sp.fastener !== null && sp.fastener !== '') ? String(sp.fastener) : null;
        const fPreset = fastenerId ? (Catalog.fasteners?.[fastenerId] || null) : null;
        if (fastenerId && !fPreset) {
          const validFasteners = Object.keys(Catalog.fasteners || {});
          throw new ForgeError('INPUT_UNKNOWN_FASTENER', `checkJoints "${lbl}" unknown fastener "${fastenerId}". Valid fasteners: ${validFasteners.join(', ')}`, { target: lbl, validOptions: validFasteners });
        }
        const preTypeWarnings = [];
        const preTypeDiagnostics = [];
        let rawType = sp.type === undefined ? '' : _stJointChoice(lbl, 'type', sp.type, _stJointTypes);
        if (fastenerId && fastenerId.startsWith('pocket_screw')) {
          if (rawType && rawType !== 'pocket_screw' && rawType !== 'pocket_hole') {
            const msg = `Joint "${lbl}" specified type "${sp.type}" with pocket-hole fastener "${fastenerId}" — enforcing "pocket_screw" (0.55×/0.65× pocket derate and MDF/non-wood rules apply).`;
            preTypeWarnings.push(msg);
            preTypeDiagnostics.push(createDiagnostic('JOINT_TYPE_CONFLICT', {
              target: lbl,
              actual: String(sp.type),
              expected: 'pocket_screw',
              message: msg,
            }));
          }
          rawType = 'pocket_screw';
        } else if (fastenerId && fastenerId.startsWith('deck_screw')) {
          if (rawType && rawType !== 'wood_screw' && rawType !== 'lag_bolt') {
            const msg = `Joint "${lbl}" specified type "${sp.type}" with wood fastener "${fastenerId}" — enforcing "wood_screw".`;
            preTypeWarnings.push(msg);
            preTypeDiagnostics.push(createDiagnostic('JOINT_TYPE_CONFLICT', {
              target: lbl,
              actual: String(sp.type),
              expected: 'wood_screw',
              message: msg,
            }));
          }
          rawType = 'wood_screw';
        } else if (!rawType) {
          rawType = 'weld';
        }
        preWarningsAll.push(preTypeWarnings);
        preDiagnosticsAll.push(preTypeDiagnostics);
        const isPin = rawType === 'pin' || rawType === 'clevis' || rawType === 'shear_pin';
        const isPocketScrew = rawType === 'pocket_screw' || rawType === 'pocket_hole';
        const isWoodType = rawType === 'wood_screw' || rawType === 'lag_bolt' || isPocketScrew;
        const isWood = isWoodType || Boolean(sp.woodCheck) || sp.embedMm !== undefined;
        const jType = (rawType === 'bolt' || isPin || isWood) ? 1 : 0;
        const axialInShear = jType === 1 && (isPin || Boolean(sp.axialInShear || sp.clevis));
        const mr = sp.member && solveRes?.ok ? solveRes.members?.find((m) => m.name === sp.member) : null;
        const [P, Vy, Vz, T, My, Mz] = _stJointForces(sp, lbl, mr);
        if (!Number.isFinite(P) || !Number.isFinite(Vy) || !Number.isFinite(Vz) || !Number.isFinite(T) || !Number.isFinite(My) || !Number.isFinite(Mz)) {
          throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints "${lbl}" has non-finite force components.`, { target: lbl });
        }
        const b = i * 16;
        arr[b] = jType;
        if (axialInShear) {
          const vTotal = Math.hypot(P, Vy, Vz);
          arr[b + 1] = 0;
          arr[b + 2] = vTotal;
          arr[b + 3] = 0;
        } else {
          arr[b + 1] = P;
          arr[b + 2] = Vy;
          arr[b + 3] = Vz;
        }
        arr[b + 4] = T; arr[b + 5] = My; arr[b + 6] = Mz;
        if (jType === 0) {
          const grade = (sp.weldGrade === undefined || sp.weldGrade === null) ? null
            : _stJointChoice(lbl, 'weldGrade', sp.weldGrade, Object.keys(Catalog.welds));
          const preset = grade ? Catalog.welds[grade] : null;
          const defB = mr?.sectionDims?.[0] || 50.8;
          const defH = mr?.sectionDims?.[1] || 50.8;
          const memberWallMm = mr?.sectionDims?.[2] > 0 ? mr.sectionDims[2] : 0;
          let minConnectedWallMm = memberWallMm;
          if (sp.matingWallMm !== undefined && sp.matingWallMm !== null && sp.matingWallMm !== '') {
            const matingWallMm = _stParseLen(sp.matingWallMm, `checkJoints "${lbl}" matingWallMm`, { allowZero: false });
            minConnectedWallMm = Math.min(memberWallMm > 0 ? memberWallMm : Infinity, matingWallMm);
          } else if (sp.connectedMember !== undefined && sp.connectedMember !== null && sp.connectedMember !== '') {
            const allowed = new Set(Array.isArray(sp.connectedMember) ? sp.connectedMember : [sp.connectedMember]);
            if (sp.member) allowed.add(sp.member);
            if (Array.isArray(solveRes?.members)) {
              for (const cm of solveRes.members) {
                if (allowed.has(cm.name) && cm.sectionDims?.[2] > 0) {
                  if (minConnectedWallMm <= 0 || cm.sectionDims[2] < minConnectedWallMm) {
                    minConnectedWallMm = cm.sectionDims[2];
                  }
                }
              }
            }
          } else if (mr && Array.isArray(solveRes?.members)) {
            const jointNode = end === 'j' ? mr.nj : mr.ni;
            const mrDir = memberDir(mr);
            const mrMaxDim = Math.max(mr.sectionDims?.[0] || 0, mr.sectionDims?.[1] || 0);
            const isThroughMember = mrDir !== null && solveRes.members.some((other) => {
              if (other.name === mr.name || (other.ni !== jointNode && other.nj !== jointNode)) return false;
              if (!sameSection(mr, other)) return false;
              const oDir = memberDir(other);
              if (!oDir) return false;
              const dot = Math.abs(mrDir[0] * oDir[0] + mrDir[1] * oDir[1] + mrDir[2] * oDir[2]);
              return dot > 0.99;
            });
            for (const cm of solveRes.members) {
              if ((cm.ni === jointNode || cm.nj === jointNode) && cm.sectionDims?.[2] > 0) {
                if (isThroughMember && cm.name !== mr.name) {
                  const cmMaxDim = Math.max(cm.sectionDims?.[0] || 0, cm.sectionDims?.[1] || 0);
                  const cDir = memberDir(cm);
                  const dot = (mrDir && cDir)
                    ? Math.abs(mrDir[0] * cDir[0] + mrDir[1] * cDir[1] + mrDir[2] * cDir[2])
                    : 0;
                  if (dot < 0.5 && mrMaxDim > 0 && cmMaxDim < 0.55 * mrMaxDim) continue;
                }
                if (minConnectedWallMm <= 0 || cm.sectionDims[2] < minConnectedWallMm) {
                  minConnectedWallMm = cm.sectionDims[2];
                }
              }
            }
          }
          const patStr = sp.pattern === undefined ? 'all_around' : _stJointChoice(lbl, 'pattern', sp.pattern, _stWeldPatterns);
          const legMm = _stParseLen(sp.legMm ?? preset?.defaultLegMm ?? 4.8, `checkJoints "${lbl}" legMm`, { allowZero: false });
          const fExx = Number(sp.fExx ?? preset?.fExx ?? 482.6);
          if (!Number.isFinite(fExx) || fExx <= 0) {
            throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints "${lbl}" fExx must be finite and > 0 (got ${JSON.stringify(sp.fExx)}).`, { target: lbl });
          }
          const bMm = _stParseLen(sp.b ?? defB, `checkJoints "${lbl}" b`, { allowZero: false });
          const hMm = _stParseLen(sp.h ?? defH, `checkJoints "${lbl}" h`, { allowZero: false });
          const lenMm = _stParseLen(sp.length ?? bMm, `checkJoints "${lbl}" length`, { allowZero: false });
          arr[b + 7] = legMm;
          arr[b + 8] = fExx;
          arr[b + 9] = bMm;
          arr[b + 10] = hMm;
          arr[b + 11] = _stWeldPatterns.indexOf(patStr);
          arr[b + 12] = lenMm;
          jMeta.push({
            legMm: Number(legMm.toFixed(2)),
            pattern: patStr,
            weldGrade: grade,
            fExx,
            memberWallMm,
            minConnectedWallMm,
          });
        } else {
          const preset = typeof sp.grade === 'string' ? Catalog.bolts[sp.grade] : null;
          const modelMem = sp.member && Array.isArray(this.members) ? this.members.find((m) => m.name === sp.member) : null;
          const modelSec = modelMem && Array.isArray(this.sections) ? this.sections[modelMem.secIdx] : null;
          const memberDims = mr?.sectionDims || (modelSec ? [modelSec.b, modelSec.h, modelSec.t || 0] : null);
          const memberMinDim = memberDims ? Math.min(memberDims[0] || 0, memberDims[1] || 0) : 0;
          let connectedMinDim = 0;
          if (sp.connectedMember !== undefined && sp.connectedMember !== null && sp.connectedMember !== '') {
            const cmSet = new Set(Array.isArray(sp.connectedMember) ? sp.connectedMember : [sp.connectedMember]);
            const scanList = (solveRes?.ok && Array.isArray(solveRes.members)) ? solveRes.members : [];
            for (const cm of scanList) {
              if (!cmSet.has(cm.name) || cm.name === sp.member || !cm.sectionDims) continue;
              const dMin = Math.min(cm.sectionDims[0] || 0, cm.sectionDims[1] || 0);
              if (dMin > 0 && (connectedMinDim === 0 || dMin < connectedMinDim)) connectedMinDim = dMin;
            }
          } else if (solveRes?.ok && mr && Array.isArray(solveRes.members)) {
            const jointNode = end === 'j' ? mr.nj : mr.ni;
            for (const cm of solveRes.members) {
              if (cm.name === mr.name || (cm.ni !== jointNode && cm.nj !== jointNode) || !cm.sectionDims) continue;
              const dMin = Math.min(cm.sectionDims[0] || 0, cm.sectionDims[1] || 0);
              if (dMin > 0 && (connectedMinDim === 0 || dMin < connectedMinDim)) connectedMinDim = dMin;
            }
          }
          const rawCount = sp.count ?? sp.nBolts ?? (isPin ? 1 : 2);
          const count = Number(rawCount);
          if (!Number.isInteger(count) || count < 1) {
            throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints "${lbl}" count must be a finite integer >= 1 (got ${JSON.stringify(rawCount)}).`, { target: lbl });
          }
          const rawShearPlanes = sp.shearPlanes ?? (isPin ? 2 : 1);
          const shearPlanes = Number(rawShearPlanes);
          if (!Number.isInteger(shearPlanes) || shearPlanes < 1) {
            throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints "${lbl}" shearPlanes must be a finite integer >= 1 (got ${JSON.stringify(rawShearPlanes)}).`, { target: lbl });
          }
          const threadsInShear = isPin
            ? Boolean(sp.threadsInShear ?? false)
            : Boolean(sp.threadsInShear ?? preset?.threadsInShear ?? true);
          const defaultDia = rawType === 'lag_bolt' ? 9.525 : (isPocketScrew ? 4.17 : (rawType === 'wood_screw' ? 4.83 : 12));
          const diaMm = _stParseLen(sp.diaMm ?? fPreset?.nominalMm ?? defaultDia, `checkJoints "${lbl}" diaMm`, { allowZero: false });
          const plateThickMm = _stParseLen(sp.plateThickMm ?? 0, `checkJoints "${lbl}" plateThickMm`, { allowZero: true });
          const stockThickMm = _stParseLen(sp.stockThickMm ?? 0, `checkJoints "${lbl}" stockThickMm`, { allowZero: true });
          const explicitMatingThickMm = stockThickMm > 0 ? stockThickMm : plateThickMm;
          let matingThickMm = explicitMatingThickMm;
          let thickInferredFromSection = false;
          if (isPocketScrew && explicitMatingThickMm <= 0) {
            const inferredThick = connectedMinDim > 0 ? connectedMinDim : memberMinDim;
            if (inferredThick > 0) {
              matingThickMm = inferredThick;
              thickInferredFromSection = true;
            }
          }
          const spacingMm = _stParseLen(sp.spacingMm ?? 0, `checkJoints "${lbl}" spacingMm`, { allowZero: true });
          const fUb = Number(sp.fUb ?? preset?.fUb ?? (isWoodType ? 414 : 827));
          if (!Number.isFinite(fUb) || fUb <= 0) {
            throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints "${lbl}" fUb must be finite and > 0 (got ${JSON.stringify(sp.fUb)}).`, { target: lbl });
          }
          const plateFu = Number(sp.plateFu ?? 400);
          if (!Number.isFinite(plateFu) || plateFu <= 0) {
            throw new ForgeError('INPUT_INVALID_PARAM', `checkJoints "${lbl}" plateFu must be finite and > 0 (got ${JSON.stringify(sp.plateFu)}).`, { target: lbl });
          }
          let embedMm = 0;
          let effEmbedMm = 0;
          let blowThrough = false;
          let woodProps = null;
          let woodSg = 0;
          if (isWood) {
            let defaultEmbed = Math.max(25, diaMm * 4);
            if (isPocketScrew) {
              const refThick = matingThickMm > 0 ? matingThickMm : (memberMinDim > 0 ? memberMinDim : 0);
              defaultEmbed = refThick > 0
                ? Math.min(Math.max(10, refThick * 0.85), 32)
                : Math.max(16, diaMm * 4);
            }
            embedMm = _stParseLen(sp.embedMm ?? defaultEmbed, `checkJoints "${lbl}" embedMm`, { allowZero: false });
            blowThrough = matingThickMm > 0 && embedMm > matingThickMm + 0.5;
            effEmbedMm = blowThrough ? matingThickMm : embedMm;
            woodProps = _stInferWoodProps(sp, mr, solveRes, this.members, this.materials);
            woodSg = woodProps.sg;
          }
          // Pass threaded root diameter to WASM steel bolt shear/tension check for wood fasteners.
          const wasmDiaMm = isWoodType ? (rawType === 'lag_bolt' ? diaMm * 0.72 : diaMm * 0.75) : diaMm;
          arr[b + 7] = wasmDiaMm;
          arr[b + 8] = count;
          arr[b + 9] = shearPlanes;
          arr[b + 10] = fUb;
          arr[b + 11] = threadsInShear ? 1 : 0;
          arr[b + 12] = plateThickMm;
          arr[b + 13] = plateFu;
          arr[b + 14] = spacingMm;
          jMeta.push({
            rawType,
            isPin,
            isWood,
            isWoodType,
            isPocketScrew,
            axialInShear,
            P,
            Vy,
            Vz,
            T,
            My,
            Mz,
            spacingMm,
            fastenerId,
            fPreset,
            pocketAngleDeg: fPreset?.pocketAngleDeg ?? 15,
            diaMmRaw: diaMm,
            diaMm: Number(diaMm.toFixed(2)),
            count,
            countRaw: count,
            shearPlanes,
            grade: sp.grade || null,
            plateThickMm,
            stockThickMm,
            matingThickMm,
            thickInferredFromSection,
            embedMm,
            effEmbedMm,
            blowThrough,
            woodProps,
            woodSg,
            memberDims,
            memberMinDim,
          });
        }
        labels.push(lbl);
        types.push(jType === 0 ? 'weld' : (isPocketScrew ? 'pocket_screw' : (isWood ? rawType : (isPin ? 'pin' : 'bolt'))));
      }
      return withArena(ex, (a) => {
        const jIn = a.f64In(arr);
        const outJ = a.f64Out(specs.length * 6);
        const outS = a.f64Out(3);
        const ok = ex.stiff_check_joints(jIn.ptr, jIn.len, outJ.ptr, outJ.len, outS.ptr, outS.len) >>> 0;
        if (!ok) throw new Error('checkJoints failed (check weld leg/Fexx or bolt dia/count/grade)');
        const rj = outJ.read();
        const rs = outS.read();
        const jointWarnings = [];
        const jointDiagnostics = [];
        const emitJointDiag = (code, opts = {}) => {
          pushDiagnostic(jointDiagnostics, createDiagnostic(code, opts), jointWarnings);
        };
        const pinModeMap = {
          bolt_shear: 'pin_shear',
          bolt_tension: 'pin_tension',
          bolt_combined: 'pin_combined',
          bolt_bearing: 'pin_bearing',
        };
        const joints = specs.map((_, i) => {
          if (preDiagnosticsAll[i]?.length) {
            for (const pd of preDiagnosticsAll[i]) pushDiagnostic(jointDiagnostics, pd, jointWarnings);
          } else if (preWarningsAll[i]?.length) {
            for (const pw of preWarningsAll[i]) jointWarnings.push(pw);
          }
          const b = i * 6;
          if (!Number.isFinite(rj[b]) || !Number.isFinite(rj[b + 2]) || !Number.isFinite(rj[b + 3])) {
            throw new ForgeError('RUNTIME_ERROR', `checkJoints "${labels[i]}" produced non-finite WASM output (demand=${rj[b]}, util=${rj[b + 2]}, safetyFactor=${rj[b + 3]}).`, { target: labels[i] });
          }
          const isWeld = types[i] === 'weld';
          const base = {
            label: labels[i],
            type: types[i],
            demandMpa: rj[b],
            capacityMpa: rj[b + 1],
            utilization: rj[b + 2],
            safetyFactor: rj[b + 3],
            mode: modeNames[Math.round(rj[b + 4])] || 'unknown',
          };
          if (isWeld) {
            const mw = jMeta[i].memberWallMm;
            const mcw = jMeta[i].minConnectedWallMm;
            let wallWarning = null;
            if (mcw > 0 && jMeta[i].legMm > mcw + 0.05) {
              wallWarning = `Fillet weld "${labels[i]}" legMm (${jMeta[i].legMm.toFixed(2)} mm) exceeds HSS tube wall thickness (${mcw.toFixed(2)} mm) — base-metal shear/burn-through may govern; cap legMm <= ${mcw.toFixed(2)} mm or upsize tube wall.`;
              emitJointDiag('JOINT_WELD_EXCEEDS_WALL', {
                target: labels[i],
                actual: jMeta[i].legMm,
                expected: `<= ${mcw.toFixed(2)} mm`,
                message: wallWarning,
                fix: 'Cap fillet weld legMm <= member wall thickness (e.g. 3.0 mm on 0.120" wall, 4.76 mm on 0.188" wall) or upsize the HSS section.',
              });
            }
            return {
              ...base,
              throatMm: Number(rj[b + 5].toFixed(3)),
              legMm: jMeta[i].legMm,
              pattern: jMeta[i].pattern,
              weldGrade: jMeta[i].weldGrade,
              fExx: jMeta[i].fExx,
              ...(mcw > 0 ? { memberWallMm: Number(mw.toFixed(2)) } : {}),
              ...(mcw > 0 && Math.abs(mcw - mw) > 0.01 ? { minConnectedWallMm: Number(mcw.toFixed(2)) } : {}),
              ...(wallWarning ? { wallWarning } : {}),
              capacityBasis: '0.6*FEXX nominal (AWS D1.1; minJointSF acts as ASD Omega)',
            };
          }
          const jm = jMeta[i];
          const isBearing = base.mode === 'bolt_bearing';
          let mode = jm.isPin ? (pinModeMap[base.mode] || base.mode) : base.mode;
          let demandMpa = base.demandMpa;
          let capacityMpa = base.capacityMpa;
          let utilization = base.utilization;
          let safetyFactor = base.safetyFactor;
          let auxStressMpa = rj[b + 5];
          let woodFields = null;
          if (jm.isWood) {
            const dMm = jm.diaMmRaw;
            const dIn = dMm / 25.4;
            const lm = jm.effEmbedMm;
            const lmIn = lm / 25.4;
            const G = jm.woodSg;
            const wp = jm.woodProps || { sg: G, kind: 'softwood', isMdf: false, mdfMaterialRaw: '', isExterior: false, exteriorMaterialRaw: '', hasNonWood: false, allNonWood: false, nonWoodSummary: '', explicitSg: false, materialRaw: '' };
            const isProhibitedMdfPocket = jm.isPocketScrew && wp.isMdf;
            const isProhibitedNonWood = (jm.isPocketScrew && wp.hasNonWood) || (!jm.isPocketScrew && wp.allNonWood && !wp.explicitSg);
            if (isProhibitedMdfPocket) {
              mode = 'prohibited_mdf';
              demandMpa = 0;
              capacityMpa = 0;
              utilization = 1;
              safetyFactor = 0;
              auxStressMpa = 0;
              const mdfNote = wp.mdfMaterialRaw ? ` (${wp.mdfMaterialRaw})` : '';
              emitJointDiag('JOINT_PROHIBITED_MDF', {
                severity: 'blocker',
                target: labels[i],
                actual: wp.mdfMaterialRaw || 'mdf',
                expected: 'baltic_birch_ply | solid wood',
                message: `PROHIBITED: Pocket-hole joint "${labels[i]}" is not allowed in MDF${mdfNote} — MDF delaminates and strips under angled pocket screws. Switch material to baltic_birch_ply or solid wood, or use dadoes, glue + cleats, or straight wood/confirmat screws.`,
                fix: 'Do not use pocket screws in MDF — switch panels to baltic_birch_ply or solid wood, or use dadoes, cleats, or straight wood/confirmat screws.',
              });
              woodFields = {
                withdrawalCapN: 0,
                bearingCapN: 0,
                woodSg: jm.woodSg,
                embedMm: Number(jm.embedMm.toFixed(2)),
                ...(jm.fastenerId ? { fastener: jm.fastenerId } : {}),
                prohibited: true,
                prohibitedReason: `Pocket screws are prohibited in MDF${mdfNote}`,
              };
            } else if (isProhibitedNonWood) {
              mode = 'prohibited_non_wood';
              demandMpa = 0;
              capacityMpa = 0;
              utilization = 1;
              safetyFactor = 0;
              auxStressMpa = 0;
              const nwLbl = wp.nonWoodSummary || wp.materialRaw || 'non-wood';
              const kindTxt = jm.isPocketScrew ? 'Pocket-hole joint' : 'Wood fastener joint';
              emitJointDiag('JOINT_PROHIBITED_NON_WOOD', {
                severity: 'blocker',
                target: labels[i],
                actual: nwLbl,
                expected: 'type: "bolt" | "weld" | "pin"',
                message: `PROHIBITED: ${kindTxt} "${labels[i]}" cannot be used on non-wood material (${nwLbl}) — use type: "bolt", "weld", "pin", or material-appropriate inserts/anchors.`,
                fix: 'Do not use wood/pocket screws in non-wood materials — use type: "bolt", "weld", "pin", or material-appropriate inserts/anchors.',
              });
              woodFields = {
                withdrawalCapN: 0,
                bearingCapN: 0,
                woodSg: 0,
                embedMm: Number(jm.embedMm.toFixed(2)),
                ...(jm.fastenerId ? { fastener: jm.fastenerId } : {}),
                prohibited: true,
                prohibitedReason: `${jm.isPocketScrew ? 'Pocket screws' : 'Wood fasteners'} are prohibited in non-wood material (${nwLbl})`,
              };
            } else {
              if (!jm.isPocketScrew && wp.allNonWood && wp.explicitSg) {
                emitJointDiag('JOINT_NON_WOOD_OVERRIDE', {
                  target: labels[i],
                  actual: wp.nonWoodSummary,
                  message: `Wood fastener joint "${labels[i]}" targets non-wood material (${wp.nonWoodSummary}) with explicit woodSg=${jm.woodSg} override — verify fastener compatibility.`,
                });
              }
              const isLag = jm.rawType === 'lag_bolt';
              // NDS Table 12.2A (lag screws) vs Table 12.2B (wood screws / pocket screws).
              let wN = isLag
                ? jm.countRaw * (1800 * Math.pow(G, 1.5) * Math.pow(dIn, 0.75)) * lmIn * 4.44822
                : jm.countRaw * (2850 * G * G * dIn) * lmIn * 4.44822;
              // NDS Section 12.3.1 Yield Limit single-shear lateral capacity Z.
              const drMm = isLag ? dMm * 0.72 : dMm * 0.75;
              const fePsi = dIn < 0.25 ? 16600 * Math.pow(G, 1.84) : 11200 * G;
              const feMpa = fePsi * 0.00689476;
              const fybMpa = isLag ? 310 : 690;
              const kD = dIn <= 0.17 ? 2.2 : (dIn < 0.25 ? 10 * dIn + 0.5 : 3.2);
              const ls = jm.matingThickMm > 0
                ? jm.matingThickMm
                : Math.max(12.7, Math.min(lm, jm.memberMinDim > 0 ? jm.memberMinDim : lm));
              const modeIm = (drMm * lm * feMpa) / kD;
              const modeIs = (drMm * ls * feMpa) / kD;
              const k3 = -1 + Math.sqrt(4 + (2 * fybMpa * drMm * drMm) / Math.max(1e-9, feMpa * lm * lm));
              const modeIIIs = (k3 * drMm * lm * feMpa) / (3 * kD);
              const k2 = -1 + Math.sqrt(4 + (2 * fybMpa * drMm * drMm) / Math.max(1e-9, feMpa * ls * ls));
              const modeIIIm = (k2 * drMm * ls * feMpa) / (3 * kD);
              const modeIV = ((drMm * drMm) / kD) * Math.sqrt((feMpa * fybMpa) / 3);
              const zOneN = Math.min(modeIm, modeIs, modeIIIs, modeIIIm, modeIV);
              let vCapN = jm.countRaw * zOneN;
              if (wp.isMdf) {
                wN *= 0.30;
                vCapN *= 0.40;
              }
              if (jm.isPocketScrew) {
                wN *= 0.55;
                vCapN *= 0.65;
              }
              // Moment prying (My, Mz), torsion (T), and 15° pocket-screw shear-to-withdrawal coupling.
              const secB = jm.memberDims?.[0] || 0;
              const secH = jm.memberDims?.[1] || 0;
              const maxArmZ = secH > 0 ? Math.max(8, 0.75 * secH) : 300;
              const maxArmY = secB > 0 ? Math.max(8, 0.75 * secB) : 300;
              if (secH === 0 && secB === 0 && jm.spacingMm > 300) {
                emitJointDiag('JOINT_SPACING_CAPPED', {
                  target: labels[i],
                  actual: Number(jm.spacingMm.toFixed(0)),
                  expected: '<= 300 mm or pass member',
                  message: `Wood joint "${labels[i]}" spacingMm (${jm.spacingMm.toFixed(0)} mm) exceeds 300 mm without a member section — lever arm capped at 300 mm; pass member to derive section bounds.`,
                });
              }
              const armZ = jm.spacingMm > 0
                ? Math.min(jm.spacingMm, maxArmZ)
                : (secH > 0 ? Math.max(8, 0.60 * secH) : 38);
              const armY = jm.spacingMm > 0
                ? Math.min(jm.spacingMm, maxArmY)
                : (secB > 0 ? Math.max(8, 0.60 * secB) : 38);
              const nEff = Math.max(1, jm.countRaw * 0.5);
              const tAxPerScrew = jm.axialInShear ? 0 : Math.max(0, -jm.P) / jm.countRaw;
              const tBendPerScrew = Math.hypot(Math.abs(jm.Mz) / armZ, Math.abs(jm.My) / armY) / nEff;
              const vDirPerScrew = (jm.axialInShear ? Math.hypot(jm.P, jm.Vy, jm.Vz) : Math.hypot(jm.Vy, jm.Vz)) / jm.countRaw;
              let vTorsPerScrew = 0;
              if (Math.abs(jm.T) > 1e-6) {
                if (jm.countRaw >= 2) {
                  vTorsPerScrew = Math.abs(jm.T) / (jm.countRaw * 0.5 * Math.max(armZ, armY));
                } else {
                  vTorsPerScrew = Math.abs(jm.T) / Math.max(2, dMm * 0.5);
                  emitJointDiag('JOINT_SINGLE_SCREW_TORSION', {
                    target: labels[i],
                    actual: 1,
                    expected: '>= 2 fasteners',
                    message: `Single-fastener wood joint "${labels[i]}" (count=1) carries torsion (T=${Math.abs(jm.T).toFixed(0)} N·mm) — a single screw cannot resist twist; use count >= 2 spaced fasteners or a keyed joint.`,
                  });
                }
              }
              const vPerScrew = vDirPerScrew + vTorsPerScrew;
              const tAnglePerScrew = jm.isPocketScrew
                ? vPerScrew * Math.sin((jm.pocketAngleDeg * Math.PI) / 180)
                : 0;
              const tPerScrew = tAxPerScrew + tBendPerScrew + tAnglePerScrew;
              const w1 = wN / jm.countRaw;
              const z1 = vCapN / jm.countRaw;
              const uWithdraw = w1 > 1e-12 ? tPerScrew / w1 : 0;
              const uWoodBear = z1 > 1e-12 ? vPerScrew / z1 : 0;
              const uWoodComb = Math.hypot(uWithdraw, uWoodBear);
              if (uWoodComb >= utilization) {
                const areaW = Math.PI * dMm * lm;
                const areaB = dMm * lm;
                utilization = uWoodComb;
                auxStressMpa = 0;
                if (uWoodComb === 0) {
                  demandMpa = 0;
                  if (w1 <= z1) {
                    mode = 'wood_withdrawal';
                    capacityMpa = areaW > 1e-12 ? w1 / areaW : 0;
                  } else {
                    mode = 'wood_bearing';
                    capacityMpa = areaB > 1e-12 ? z1 / areaB : 0;
                  }
                } else if (uWithdraw > 0.1 * uWoodComb && uWoodBear > 0.1 * uWoodComb) {
                  mode = 'wood_combined';
                  capacityMpa = uWithdraw >= uWoodBear
                    ? (areaW > 1e-12 ? w1 / areaW : 0)
                    : (areaB > 1e-12 ? z1 / areaB : 0);
                  demandMpa = capacityMpa * uWoodComb;
                } else if (uWithdraw >= uWoodBear) {
                  mode = 'wood_withdrawal';
                  demandMpa = areaW > 1e-12 ? tPerScrew / areaW : 0;
                  capacityMpa = areaW > 1e-12 ? w1 / areaW : 0;
                } else {
                  mode = 'wood_bearing';
                  demandMpa = areaB > 1e-12 ? vPerScrew / areaB : 0;
                  capacityMpa = areaB > 1e-12 ? z1 / areaB : 0;
                }
              }
              safetyFactor = utilization > 1e-12 ? Math.min(999, 1 / utilization) : 999;
              if (!Number.isFinite(demandMpa) || !Number.isFinite(capacityMpa) || !Number.isFinite(utilization) || !Number.isFinite(safetyFactor)) {
                throw new ForgeError('RUNTIME_ERROR', `checkJoints "${labels[i]}" produced non-finite wood check output.`, { target: labels[i] });
              }
              if (jm.blowThrough) {
                const infNote = jm.thickInferredFromSection ? ' (inferred from member section — set stockThickMm if mating stock differs)' : '';
                emitJointDiag('JOINT_BLOW_THROUGH', {
                  target: labels[i],
                  actual: Number(jm.embedMm.toFixed(1)),
                  expected: `<= ${jm.matingThickMm.toFixed(1)} mm`,
                  message: `Wood joint "${labels[i]}" embedMm (${jm.embedMm.toFixed(1)} mm) exceeds stock thickness (${jm.matingThickMm.toFixed(1)} mm)${infNote} — screw will blow through the opposite face; capacity clamped to stock thickness.`,
                  fix: 'Reduce embedMm below stockThickMm/plateThickMm (e.g. ~85% of mating stock thickness) or use thicker stock.',
                });
              }
              if (jm.fastenerId === 'pocket_screw_coarse' && wp.kind === 'hardwood') {
                emitJointDiag('JOINT_FASTENER_MISMATCH', {
                  target: labels[i],
                  actual: jm.fastenerId,
                  expected: 'pocket_screw_fine',
                  message: `Fastener mismatch on "${labels[i]}": coarse-thread pocket_screw_coarse in hardwood risks splitting — use pocket_screw_fine (#7 fine).`,
                });
              } else if (jm.fastenerId === 'pocket_screw_fine' && (wp.kind === 'softwood' || wp.kind === 'plywood')) {
                emitJointDiag('JOINT_FASTENER_MISMATCH', {
                  target: labels[i],
                  actual: jm.fastenerId,
                  expected: 'pocket_screw_coarse',
                  message: `Fastener mismatch on "${labels[i]}": fine-thread pocket_screw_fine in ${wp.kind} reduces pullout resistance — use pocket_screw_coarse (#8 coarse).`,
                });
              }
              if (jm.isPocketScrew && wp.isExterior) {
                emitJointDiag('JOINT_EXTERIOR_POCKET', {
                  target: labels[i],
                  actual: wp.exteriorMaterialRaw || wp.materialRaw || 'exterior',
                  message: `Pocket-hole joint "${labels[i]}" in exterior/wet wood (${wp.exteriorMaterialRaw || wp.materialRaw || 'exterior'}) traps moisture in angled bores and degrades quickly; use coated deck_screw, lag_bolt, or through-bolts.`,
                });
              }
              if (jm.isPocketScrew && (safetyFactor < 3.0 || Math.hypot(jm.P, jm.Vy, jm.Vz) > 1000 || (tBendPerScrew > 0 && tBendPerScrew / Math.max(1e-9, w1) > 0.35))) {
                emitJointDiag('JOINT_NON_STRUCTURAL_POCKET', {
                  target: labels[i],
                  actual: Number(safetyFactor.toFixed(2)),
                  message: `Pocket-hole joint "${labels[i]}" is non-structural angled joinery (derated 0.55× withdrawal / 0.65× lateral); for heavy framing or primary load paths, use straight wood_screw, lag_bolt, or through-bolts.`,
                  fix: 'Upgrade primary or moment-resisting pocket_screw joints to straight wood_screw, lag_bolt, through-bolts, mortise/tenon, or add cleats/diagonal bracing.',
                });
              }
              woodFields = {
                withdrawalCapN: Number(wN.toFixed(1)),
                bearingCapN: Number(vCapN.toFixed(1)),
                woodSg: jm.woodSg,
                embedMm: Number(jm.embedMm.toFixed(2)),
                ...(jm.blowThrough ? { effectiveEmbedMm: Number(jm.effEmbedMm.toFixed(2)) } : {}),
                ...(jm.fastenerId ? { fastener: jm.fastenerId } : {}),
                ...(wp.isMdf ? { compositeDerate: { material: 'mdf', withdrawal: 0.30, bearing: 0.40 } } : {}),
                ...(jm.isPocketScrew ? { pocketDerate: { withdrawal: 0.55, bearing: 0.65 } } : {}),
              };
            }
          }
          // In blood_stiff check_joints, P > 0 is compression and produces zero bolt tension (max(0, -P)).
          if (!jm.isWood && !jm.isPin && !jm.axialInShear && jm.P > 10 && Math.hypot(jm.Vy, jm.Vz) < Math.abs(jm.P) * 0.05 && demandMpa < 0.05) {
            emitJointDiag('JOINT_PIN_COMPRESSION', {
              target: labels[i],
              actual: Number(jm.P.toFixed(1)),
              expected: 'type: "pin" or axialInShear: true',
              message: `Bolt joint "${labels[i]}" carries axial compression (P=${jm.P.toFixed(1)} N) with negligible shear (V=${Math.hypot(jm.Vy, jm.Vz).toFixed(1)} N) and near-zero reported stress (${demandMpa.toFixed(3)} MPa). For pinned compression struts or clevises where axial load loads the pin in shear, use type: "pin" or axialInShear: true.`,
              fix: 'Use type: "pin" (or axialInShear: true on bolt joints) for clevis/pinned struts carrying axial load in shear.',
            });
          }
          return {
            ...base,
            demandMpa,
            capacityMpa,
            utilization,
            safetyFactor,
            mode,
            auxStressMpa,
            ...(isBearing && mode === 'bolt_bearing' ? {
              bearingStressMpa: Number(rj[b].toFixed(2)),
              shearStressMpa: Number(rj[b + 5].toFixed(2)),
            } : {}),
            diaMm: jm.diaMm,
            count: jm.count,
            grade: jm.grade,
            ...(jm.isPin || jm.axialInShear ? {
              axialInShear: true,
              shearPlanes: jm.shearPlanes,
            } : {}),
            ...(jm.isPin && jm.plateThickMm > 0 ? { plateThickMm: jm.plateThickMm } : {}),
            ...(woodFields || {}),
          };
        });
        const prohibitedCount = joints.filter((j) => j.prohibited).length;
        let minJointSF = rs[0];
        let maxUtilization = rs[1];
        let govIdx = Math.round(rs[2]);
        if (jMeta.some((m) => m.isWood)) {
          minJointSF = 999;
          maxUtilization = 0;
          govIdx = 0;
          for (let i = 0; i < joints.length; i++) {
            if (joints[i].prohibited) {
              if (minJointSF > 0) {
                minJointSF = 0;
                govIdx = i;
              }
              if (joints[i].utilization > maxUtilization) maxUtilization = joints[i].utilization;
              continue;
            }
            if (minJointSF > 0 && joints[i].utilization > maxUtilization) {
              maxUtilization = joints[i].utilization;
              govIdx = i;
            }
            if (joints[i].safetyFactor < minJointSF) {
              minJointSF = joints[i].safetyFactor;
            }
          }
        }
        return {
          ok: prohibitedCount === 0,
          ...(prohibitedCount > 0 ? { prohibitedCount } : {}),
          summary: {
            minJointSF,
            maxUtilization,
            governingJoint: labels[govIdx] ?? null,
          },
          joints,
          warnings: jointWarnings,
          diagnostics: jointDiagnostics,
        };
      });
    }
    analyzeTopology(coincidentTolMm = 1.0) {
      const tol = Number.isFinite(coincidentTolMm) && coincidentTolMm > 0 ? coincidentTolMm : 1.0;
      const coincidentPairs = [];
      for (let i = 0; i < this.nodes.length; i++) {
        const a = this.nodes[i];
        for (let j = i + 1; j < this.nodes.length; j++) {
          const b = this.nodes[j];
          const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
          if (dist < tol) {
            coincidentPairs.push({ nodeA: a.name, nodeB: b.name, distMm: Number(dist.toFixed(4)) });
          }
        }
      }
      const adj = this.nodes.map(() => []);
      const memByNode = this.nodes.map(() => []);
      for (let mi = 0; mi < this.members.length; mi++) {
        const m = this.members[mi];
        adj[m.ni].push(m.nj);
        adj[m.nj].push(m.ni);
        memByNode[m.ni].push(mi);
        memByNode[m.nj].push(mi);
      }
      const orphanNodes = [];
      for (let i = 0; i < this.nodes.length; i++) {
        if (memByNode[i].length === 0) orphanNodes.push(this.nodes[i].name);
      }
      const visited = new Uint8Array(this.nodes.length);
      const components = [];
      for (let i = 0; i < this.nodes.length; i++) {
        if (visited[i] || memByNode[i].length === 0) continue;
        const queue = [i];
        visited[i] = 1;
        const cNodes = [];
        const cMemSet = new Set();
        let hasSupport = false;
        while (queue.length > 0) {
          const u = queue.shift();
          const nd = this.nodes[u];
          cNodes.push(nd.name);
          if (nd.sup.some((s) => s !== 0)) hasSupport = true;
          for (const mi of memByNode[u]) cMemSet.add(this.members[mi].name);
          for (const v of adj[u]) {
            if (!visited[v]) {
              visited[v] = 1;
              queue.push(v);
            }
          }
        }
        components.push({ nodes: cNodes, members: [...cMemSet], hasSupport });
      }
      const disconnectedUnsupported = components.filter((c) => c.members.length > 0 && !c.hasSupport);
      return { coincidentPairs, orphanNodes, components, disconnectedUnsupported };
    }
    solveEnvelopes(combos, nStations = 11) {
      const { nn, nm, nodesArr, matsArr, secsArr, memsArr, kArr, nlArr, plArr, dlArr } = this._packBase();
      const comboList = Array.isArray(combos)
        ? combos
        : Object.entries(combos || { Default: { Default: 1.0 } }).map(([name, factors]) => ({ name, factors }));
      if (nn < 2 || nm < 1 || comboList.length === 0) {
        return { ok: false, status: 'INVALID', diagnostic: { kind: 'INVALID_MODEL', hint: 'Need >=2 nodes, >=1 member, and >=1 load combo.' } };
      }
      const nCases = Math.max(1, this.cases.size);
      const nCombos = comboList.length;
      const envWarnings = this._checkComboWarnings(comboList.map((cl) => cl.factors || cl), false);
      const combosFlat = new Float64Array(nCombos * nCases);
      for (let c = 0; c < nCombos; c++) {
        const facMap = comboList[c].factors || comboList[c];
        for (const [cname, cid] of this.cases.entries()) {
          combosFlat[c * nCases + cid] = Number(facMap?.[cname] ?? 0);
        }
      }
      return withArena(ex, (a) => {
        const nIn = a.f64In(nodesArr);
        const mIn = a.f64In(matsArr);
        const sIn = a.f64In(secsArr);
        const eIn = a.f64In(memsArr);
        const nlIn = a.f64In(nlArr);
        const plIn = a.f64In(plArr);
        const dlIn = a.f64In(dlArr);
        const kIn = a.f64In(kArr);
        const cIn = a.f64In(combosFlat);
        const outCS = a.f64Out(nCombos * 6);
        const outEM = a.f64Out(nm * 12);
        const outEF = a.f64Out(nm * 12);
        const outSum = a.f64Out(8);
        const solveBatch = (count, offset = 0) => ex.stiff_solve_envelopes(
          nIn.ptr, nIn.len, mIn.ptr, mIn.len, sIn.ptr, sIn.len, eIn.ptr, eIn.len,
          nlIn.ptr, nlIn.len, plIn.ptr, plIn.len, dlIn.ptr, dlIn.len,
          kIn.ptr, kIn.len, cIn.ptr + offset * nCases * Float64Array.BYTES_PER_ELEMENT, count * nCases,
          count >>> 0, nCases >>> 0, nStations >>> 0,
          outCS.ptr, outCS.len, outEM.ptr, outEM.len, outEF.ptr, outEF.len, outSum.ptr, outSum.len,
        ) >>> 0;
        const status = solveBatch(nCombos);
        const rs = outSum.read();
        if (status !== 0) {
          const failKind = Math.round(rs[0]);
          const failIdx = Math.round(rs[1]);
          const failDof = Math.round(rs[2]);
          const dofNames = ['DX', 'DY', 'DZ', 'RX', 'RY', 'RZ'];
          let diagnostic = { kind: status === 1 ? 'UNSTABLE' : 'INVALID', hint: 'Inspect supports and sections.' };
          if (failKind === 1) {
            const nodeName = this.nodes[failIdx]?.name ?? `#${failIdx}`;
            const dof = dofNames[failDof] ?? `#${failDof}`;
            diagnostic = {
              kind: 'SINGULAR_DOF',
              node: nodeName,
              dof,
              pivot: rs[3],
              hint: `Node "${nodeName}" is unrestrained in ${dof} (pivot=${rs[3].toExponential(2)}). Add support via defSupport('${nodeName}', ...), add a rotation-only support at co-planar joints (e.g. RY), or brace connected members.`,
            };
          } else if (failKind === 2) {
            const memName = this.members[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'SINGULAR_MEMBER_RELEASE',
              member: memName,
              hint: `Member "${memName}" has unstable end releases (e.g., torsion or axial released at both ends).`,
            };
          } else if (failKind === 3) {
            const memName = this.members[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'ZERO_LENGTH_MEMBER',
              member: memName,
              hint: `Member "${memName}" connects coincident nodes (length ≈ 0).`,
            };
          } else if (failKind === 4) {
            const secName = this.sections[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'DEGENERATE_SECTION',
              section: secName,
              hint: `Section "${secName}" has zero or non-positive A, Iy, Iz, or J. Use a valid Catalog section or customRect(b, h, t) with b>0, h>0.`,
            };
          }
          return { ok: false, status: status === 1 ? 'UNSTABLE' : 'INVALID', statusCode: status, diagnostic, warnings: envWarnings };
        }
        const rcs = outCS.read();
        const rem = outEM.read();
        const ref = outEF.read();
        const comboResults = comboList.map((cl, c) => {
          const b = c * 6;
          return {
            name: cl.name || `Combo_${c + 1}`,
            maxDisp: rcs[b],
            maxVmStress: rcs[b + 1],
            minSafetyFactor: rcs[b + 2],
            minBucklingSF: rcs[b + 3],
            governingStressMember: this.members[Math.round(rcs[b + 4])]?.name ?? null,
            governingBucklingMember: rcs[b + 3] < 999 ? (this.members[Math.round(rcs[b + 5])]?.name ?? null) : null,
          };
        });
        const envMembers = this.members.map((m, mi) => {
          const b = mi * 12;
          const sec = this.sections[m.secIdx];
          const ni = this.nodes[m.ni];
          const nj = this.nodes[m.nj];
          const len = Math.hypot(nj.x - ni.x, nj.y - ni.y, nj.z - ni.z);
          const axInfo = _stBucklingAxisInfo(m, sec, len, rem[b + 11]);
          return {
            name: m.name,
            peakVmStress: rem[b],
            minSafetyFactor: rem[b + 1],
            governingStressCombo: comboList[Math.round(rem[b + 2])]?.name ?? null,
            maxDisp: rem[b + 3],
            maxCompAxial: rem[b + 4],
            maxTensAxial: rem[b + 5],
            pCrN: rem[b + 6],
            minBucklingSF: rem[b + 7],
            governingBucklingCombo: rem[b + 7] < 999 ? comboResults[Math.round(rem[b + 8])]?.name ?? null : null,
            maxShear: rem[b + 9],
            maxMoment: rem[b + 10],
            kEff: rem[b + 11],
            ky: axInfo.ky,
            kz: axInfo.kz,
            critAxis: axInfo.critAxis,
            slenderness: axInfo.slenderness,
            endForces: Array.from(ref.slice(b, b + 12)),
          };
        });
        // 999 means either no compression or a capped SF. The batch summary
        // cannot distinguish them. For ambiguous rows only, reuse the packed
        // model and output buffers to read that combination's axial envelope.
        let bucklingCombo = rs[4] < 999 ? comboResults[Math.round(rs[7])]?.name ?? null : null;
        if (envMembers.some((m) => m.maxCompAxial > 1e-9)) {
          let peakUtil = -1;
          for (const [c, combo] of comboResults.entries()) {
            if (combo.minBucklingSF < 999) continue;
            if (nCombos > 1 && solveBatch(1, c) !== 0) {
              throw new Error(`Unable to resolve buckling for combination "${combo.name}".`);
            }
            const row = nCombos === 1 ? rem : outEM.read();
            let comboUtil = -1;
            for (const [i, m] of envMembers.entries()) {
              const axial = row[i * 12 + 4];
              if (axial <= 1e-9) continue;
              if (!m.governingBucklingCombo && axial === m.maxCompAxial) m.governingBucklingCombo = combo.name;
              const util = m.pCrN > 0 ? axial / m.pCrN : 0;
              if (util > comboUtil) {
                comboUtil = util;
                combo.governingBucklingMember = m.name;
              }
            }
            if (rs[4] === 999 && comboUtil > peakUtil) {
              peakUtil = comboUtil;
              bucklingCombo = combo.name;
            }
          }
        }
        return {
          ok: true,
          status: 'OK',
          summary: {
            maxDisp: rs[0],
            maxVmStress: rs[1],
            minSafetyFactor: rs[2],
            totalMassKg: rs[3],
            minBucklingSF: rs[4],
            governingStressCombo: comboList[Math.round(rs[5])]?.name ?? null,
            governingDispCombo: comboList[Math.round(rs[6])]?.name ?? null,
            governingBucklingCombo: bucklingCombo,
          },
          governingStressCombo: comboList[Math.round(rs[5])]?.name ?? null,
          governingDispCombo: comboList[Math.round(rs[6])]?.name ?? null,
          governingBucklingCombo: bucklingCombo,
          combos: comboResults,
          members: envMembers,
          warnings: envWarnings,
        };
      });
    }
    sweep(variants, opts = {}) {
      const { nn, nm, nodesArr, matsArr, secsArr, memsArr, kArr, nlArr, plArr, dlArr } = this._packBase();
      const nv = variants.length;
      if (nv === 0) return [];
      const nCases = Math.max(1, this.cases.size);
      const combosInput = opts.combos || { Default: Object.fromEntries([...this.cases.keys()].map((k) => [k, 1])) };
      const comboList = Array.isArray(combosInput)
        ? combosInput
        : (typeof Object.values(combosInput)[0] === 'object'
          ? Object.entries(combosInput).map(([name, factors]) => ({ name, factors }))
          : [{ name: 'Default', factors: combosInput }]);
      const nCombos = comboList.length;
      const combosFlat = new Float64Array(nCombos * nCases);
      for (let c = 0; c < nCombos; c++) {
        const fm = comboList[c].factors || comboList[c];
        for (const [cname, cid] of this.cases.entries()) {
          combosFlat[c * nCases + cid] = Number(fm?.[cname] ?? 0);
        }
      }

      const hasSec = variants.some((v) => v.secIdx || v.memberSections);
      const hasXyz = variants.some((v) => v.nodeXYZ || v.nodes);
      const hasDw = variants.some((v) => v.distW);
      const hasLs = variants.some((v) => v.loadScale !== undefined);
      const hasBal = variants.some((v) => v.balance);

      const varSec = hasSec ? new Uint32Array(nv * nm) : new Uint32Array(0);
      const varXyz = hasXyz ? new Float64Array(nv * nn * 3) : new Float64Array(0);
      const ndl = this.distLoads.length;
      const varDw = hasDw && ndl > 0 ? new Float64Array(nv * ndl) : new Float64Array(0);
      const varLs = hasLs ? new Float64Array(nv) : new Float64Array(0);
      const varBal = hasBal ? new Float64Array(nv * 5) : new Float64Array(0);

      for (let v = 0; v < nv; v++) {
        const spec = variants[v];
        if (hasSec) {
          const sb = v * nm;
          for (let mi = 0; mi < nm; mi++) {
            const m = this.members[mi];
            let si = m.secIdx;
            if (Array.isArray(spec.secIdx)) si = spec.secIdx[mi];
            else if (spec.memberSections && spec.memberSections[m.name] !== undefined) {
              const ref = spec.memberSections[m.name];
              si = typeof ref === 'number' ? ref : (this.secMap.get(ref) ?? si);
            }
            varSec[sb + mi] = si >>> 0;
          }
        }
        if (hasXyz) {
          const vb = v * nn * 3;
          for (let ni = 0; ni < nn; ni++) {
            const n = this.nodes[ni];
            const ov = spec.nodes?.[n.name];
            if (Array.isArray(spec.nodeXYZ)) {
              varXyz[vb + ni * 3] = spec.nodeXYZ[ni * 3];
              varXyz[vb + ni * 3 + 1] = spec.nodeXYZ[ni * 3 + 1];
              varXyz[vb + ni * 3 + 2] = spec.nodeXYZ[ni * 3 + 2];
            } else if (Array.isArray(ov)) {
              varXyz[vb + ni * 3] = ov[0];
              varXyz[vb + ni * 3 + 1] = ov[1];
              varXyz[vb + ni * 3 + 2] = ov[2];
            } else {
              varXyz[vb + ni * 3] = n.x;
              varXyz[vb + ni * 3 + 1] = n.y;
              varXyz[vb + ni * 3 + 2] = n.z;
            }
          }
        }
        if (varDw.length > 0) {
          const db = v * ndl;
          for (let di = 0; di < ndl; di++) {
            varDw[db + di] = Array.isArray(spec.distW) ? spec.distW[di] : this.distLoads[di].w1;
          }
        }
        if (hasLs) varLs[v] = spec.loadScale ?? 1.0;
        if (hasBal && spec.balance) {
          const bb = v * 5;
          varBal[bb] = spec.balance.hitchX;
          varBal[bb + 1] = spec.balance.axleX;
          varBal[bb + 2] = spec.balance.payloadKg;
          varBal[bb + 3] = spec.balance.payloadX;
          varBal[bb + 4] = spec.balance.extraAxleKg ?? 0;
        }
      }

      // If caller passes useSentinelX2, mark full-length dist loads with x2 = -1 so moving nodes preserve uniform load span.
      const dlPacked = dlArr.slice();
      if (opts.useSentinelX2 && dlPacked.length > 0) {
        for (let i = 0; i < ndl; i++) {
          const dl = this.distLoads[i];
          const m = this.members[dl.mi];
          const ni = this.nodes[m.ni], nj = this.nodes[m.nj];
          const baseL = Math.hypot(nj.x - ni.x, nj.y - ni.y, nj.z - ni.z);
          if (dl.x1 === 0 && Math.abs(dl.x2 - baseL) < 1e-6) dlPacked[i * 7 + 5] = -1.0;
        }
      }

      return withArena(ex, (a) => {
        const nIn = a.f64In(nodesArr);
        const mIn = a.f64In(matsArr);
        const sIn = a.f64In(secsArr);
        const eIn = a.f64In(memsArr);
        const nlIn = a.f64In(nlArr);
        const plIn = a.f64In(plArr);
        const dlIn = a.f64In(dlPacked);
        const kIn = a.f64In(kArr);
        const cIn = a.f64In(combosFlat);
        const vsIn = a.u32In(varSec);
        const vxIn = a.f64In(varXyz);
        const vdIn = a.f64In(varDw);
        const vlIn = a.f64In(varLs);
        const vbIn = a.f64In(varBal);
        const outR = a.f64Out(nv * 8);
        const ok = ex.stiff_sweep_frame(
          nIn.ptr, nIn.len, mIn.ptr, mIn.len, sIn.ptr, sIn.len, eIn.ptr, eIn.len,
          nlIn.ptr, nlIn.len, plIn.ptr, plIn.len, dlIn.ptr, dlIn.len,
          kIn.ptr, kIn.len, cIn.ptr, cIn.len,
          nCombos >>> 0, nCases >>> 0, nv >>> 0,
          vsIn.ptr, vsIn.len, vxIn.ptr, vxIn.len, vdIn.ptr, vdIn.len,
          vlIn.ptr, vlIn.len, vbIn.ptr, vbIn.len,
          outR.ptr, outR.len,
        ) >>> 0;
        if (!ok) throw new Error('FrameModel.sweep failed');
        const rr = outR.read();
        const out = new Array(nv);
        for (let v = 0; v < nv; v++) {
          const b = v * 8;
          out[v] = {
            ok: Math.round(rr[b]) === 0,
            status: Math.round(rr[b]),
            maxDisp: rr[b + 1],
            maxVmStress: rr[b + 2],
            minSafetyFactor: rr[b + 3],
            minBucklingSF: rr[b + 4],
            totalMassKg: rr[b + 5],
            tongueWeightPct: rr[b + 6],
            governingCombo: comboList[Math.round(rr[b + 7])]?.name ?? null,
          };
        }
        return out;
      });
    }
  }

  const optimizeCutList = (items, rawStockLen, rawKerf = 3.2, opts = {}) => {
    const stockLen = _stParseLen(rawStockLen, 'optimizeCutList stockLen', { allowZero: false });
    const kerf = _stParseLen(rawKerf, 'optimizeCutList kerf', { allowZero: true });
    const endTrim = _stParseLen(opts?.endTrim ?? 0, 'optimizeCutList endTrim', { allowZero: true });
    const effectiveStockLen = stockLen - endTrim;
    if (!(effectiveStockLen > 0)) {
      throw new ForgeError('INPUT_INVALID_PARAM', `optimizeCutList usable stockLen (stockLen=${stockLen} - endTrim=${endTrim} = ${effectiveStockLen}) must be > 0.`);
    }
    const expandedItems = [];
    const lens = [];
    for (let i = 0; i < (items || []).length; i++) {
      const x = items[i];
      const isPrimitive = typeof x === 'number' || typeof x === 'string';
      if (!isPrimitive && (!x || typeof x !== 'object')) {
        throw new ForgeError('INPUT_INVALID_PARAM', `optimizeCutList item[${i}] must be a length (number/string) or object (got ${JSON.stringify(x)}).`);
      }
      const lbl = isPrimitive ? `Part ${i + 1}` : (x.label ?? x.name ?? `Part ${i + 1}`);
      const rawLen = isPrimitive ? x : (x.length ?? x.len);
      const len = _stParseLen(rawLen, `optimizeCutList item "${lbl}" length`, { allowZero: false });
      if (len > effectiveStockLen) {
        if (endTrim > 0) {
          throw new ForgeError('INPUT_INVALID_PARAM', `optimizeCutList item "${lbl}" (length=${len} mm) exceeds usable stockLen=${effectiveStockLen} mm (stockLen=${stockLen} mm - endTrim=${endTrim} mm). Split the member or use longer stock.`, { target: lbl });
        }
        throw new ForgeError('INPUT_INVALID_PARAM', `optimizeCutList item "${lbl}" (length=${len} mm) exceeds stockLen=${stockLen} mm. Split the member or use longer stock.`, { target: lbl });
      }
      const rawQty = isPrimitive ? 1 : (x.qty ?? x.count ?? 1);
      const qty = Number(rawQty);
      if (!Number.isInteger(qty) || qty < 1) {
        throw new ForgeError('INPUT_INVALID_PARAM', `optimizeCutList item "${lbl}" qty must be a finite integer >= 1 (got ${JSON.stringify(rawQty)}).`, { target: lbl });
      }
      const baseEntry = isPrimitive
        ? { label: lbl, length: len, miterStart: 0, miterEnd: 0 }
        : { ...x, label: lbl, length: len, miterStart: x.miterStart ?? 0, miterEnd: x.miterEnd ?? 0 };
      if (!isPrimitive) {
        delete baseEntry.qty;
        delete baseEntry.count;
      }
      for (let q = 0; q < qty; q++) {
        expandedItems.push({ ...baseEntry });
        lens.push(len);
      }
    }
    if (lens.length === 0) {
      return {
        stockLen,
        kerf,
        ...(endTrim > 0 ? { endTrim, usableStockLen: effectiveStockLen } : {}),
        sticksUsed: 0,
        totalStockLen: 0,
        totalUsedLen: 0,
        wastePct: 0,
        sticks: [],
      };
    }
    return withArena(ex, (a) => {
      const cIn = a.f64In(lens);
      const sticks = a.u32Out(lens.length);
      const sum = a.f64Out(4);
      const ok = ex.stiff_optimize_cutlist(cIn.ptr, cIn.len, effectiveStockLen, kerf, sticks.ptr, sticks.len, sum.ptr, sum.len) >>> 0;
      if (!ok) {
        throw new ForgeError('INPUT_INVALID_PARAM', endTrim > 0 ? 'optimizeCutList failed (check cut lengths <= stockLen - endTrim)' : 'optimizeCutList failed (check cut lengths <= stockLen)');
      }
      const sIdx = sticks.read();
      const s = sum.read();
      const numSticks = Math.round(s[0]);
      const packed = Array.from({ length: numSticks }, (_, i) => ({
        stick: i + 1,
        stockLen,
        ...(endTrim > 0 ? { endTrim } : {}),
        cuts: [],
        used: 0,
        kerfLoss: 0,
        rem: effectiveStockLen,
        ...(endTrim > 0 ? { rawRem: stockLen } : {}),
      }));
      expandedItems.forEach((entry, i) => {
        const bin = packed[sIdx[i]];
        const kCost = bin.cuts.length === 0 ? 0 : kerf;
        bin.cuts.push(entry);
        bin.used += entry.length;
        bin.kerfLoss += kCost;
        bin.rem = Math.max(0, effectiveStockLen - bin.used - bin.kerfLoss);
        if (endTrim > 0) {
          bin.rawRem = Math.max(0, stockLen - bin.used - bin.kerfLoss);
        }
      });
      const totalStockLen = numSticks * stockLen;
      const totalUsedLen = lens.reduce((acc, v) => acc + v, 0);
      const wastePct = totalStockLen > 0 ? ((totalStockLen - totalUsedLen) / totalStockLen) * 100 : 0;
      return {
        stockLen,
        kerf,
        ...(endTrim > 0 ? { endTrim, usableStockLen: effectiveStockLen } : {}),
        sticksUsed: numSticks,
        totalStockLen,
        totalUsedLen,
        wastePct,
        sticks: packed,
      };
    });
  };

  const analyzeTrailerBalance = (components, hitchX, axleX) => {
    if (!(Math.abs(axleX - hitchX) > 1e-6)) {
      throw new ForgeError('INPUT_INVALID_PARAM', `analyzeTrailerBalance requires distinct hitchX (${hitchX}) and axleX (${axleX}).`);
    }
    const masses = components.map((c) => c.massKg);
    const totalMass = masses.reduce((a, b) => a + b, 0);
    if (!(Number.isFinite(totalMass) && totalMass > 0)) {
      throw new ForgeError('INPUT_INVALID_PARAM', `analyzeTrailerBalance requires positive total mass (got ${totalMass}).`);
    }
    const xs = components.map((c) => c.x);
    return withArena(ex, (a) => {
      const mIn = a.f64In(masses);
      const xIn = a.f64In(xs);
      const sum = a.f64Out(6);
      const ok = ex.stiff_trailer_balance(mIn.ptr, mIn.len, xIn.ptr, xIn.len, hitchX, axleX, sum.ptr, sum.len) >>> 0;
      if (!ok) throw new ForgeError('RUNTIME_ERROR', 'analyzeTrailerBalance failed');
      const s = sum.read();
      return {
        totalMassKg: s[0],
        cgX: s[1],
        hitchLoadKg: s[2],
        axleLoadKg: s[3],
        tongueWeightPct: s[4],
        inSafeBand: s[5] === 1,
        hitchX,
        axleX,
      };
    });
  };

  const nestSheets = (items, rawSheetW, rawSheetH, opts = {}) => {
    const sheetW = _stParseLen(rawSheetW, 'nestSheets sheetW', { allowZero: false });
    const sheetH = _stParseLen(rawSheetH, 'nestSheets sheetH', { allowZero: false });
    const kerf = _stParseLen(opts.kerf ?? 3.2, 'nestSheets kerf', { allowZero: true });
    const margin = _stParseLen(opts.margin ?? 5, 'nestSheets margin', { allowZero: true });
    const defaultAllowRotate = opts.allowRotate !== false;
    if (sheetW <= 2 * margin || sheetH <= 2 * margin) {
      throw new ForgeError('INPUT_INVALID_PARAM', `nestSheets usable sheet size must be positive after margin=${margin} (sheet=${sheetW}x${sheetH}).`);
    }

    const expanded = [];
    for (let i = 0; i < (items || []).length; i++) {
      const it = items[i];
      if (!it || typeof it !== 'object') {
        throw new ForgeError('INPUT_INVALID_PARAM', `nestSheets item[${i}] must be an object with width and height (got ${JSON.stringify(it)}).`);
      }
      const lbl = it.label ?? it.name ?? `Part ${i + 1}`;
      const w = _stParseLen(it.width ?? it.w, `nestSheets item "${lbl}" width`, { allowZero: false });
      const h = _stParseLen(it.height ?? it.h, `nestSheets item "${lbl}" height`, { allowZero: false });
      const rawQty = it.qty ?? it.count ?? 1;
      const qty = Number(rawQty);
      if (!Number.isInteger(qty) || qty < 1) {
        throw new ForgeError('INPUT_INVALID_PARAM', `nestSheets item "${lbl}" qty must be a finite integer >= 1 (got ${JSON.stringify(rawQty)}).`, { target: lbl });
      }
      const allowRot = it.allowRotate ?? defaultAllowRotate;
      const fitsNormal = w <= sheetW - 2 * margin + 1e-6 && h <= sheetH - 2 * margin + 1e-6;
      const fitsRot = allowRot && h <= sheetW - 2 * margin + 1e-6 && w <= sheetH - 2 * margin + 1e-6;
      if (!fitsNormal && !fitsRot) {
        throw new ForgeError('INPUT_INVALID_PARAM', `nestSheets item "${lbl}" (${w}x${h} mm) does not fit inside usable sheet ${sheetW - 2 * margin}x${sheetH - 2 * margin} mm.`, { target: lbl });
      }
      for (let q = 0; q < qty; q++) {
        expanded.push({
          origIdx: expanded.length,
          label: qty > 1 ? `${lbl} #${q + 1}` : lbl,
          origWidth: w,
          origHeight: h,
          allowRotate: Boolean(allowRot),
          material: it.material,
        });
      }
    }

    if (expanded.length === 0) {
      const emptyRes = {
        sheetW, sheetH, kerf, margin,
        sheetsUsed: 0, totalSheetAreaMm2: 0, totalPartsAreaMm2: 0, wastePct: 0,
        sheets: [],
        placements: [],
        toSVG(o = {}) { return renderSheetNestSVG(emptyRes, o); },
        toDXF(o = {}) { return exportDXF(emptyRes, o); },
      };
      return emptyRes;
    }

    const runTrial = (orderIndices, trialW, trialH, transposed) => {
      const whArr = new Float64Array(expanded.length * 3);
      for (let k = 0; k < orderIndices.length; k++) {
        const p = expanded[orderIndices[k]];
        whArr[k * 3] = p.origWidth;
        whArr[k * 3 + 1] = p.origHeight;
        whArr[k * 3 + 2] = p.allowRotate ? 1 : 0;
      }
      return withArena(ex, (a) => {
        const inWh = a.f64In(whArr);
        const outPlaced = a.f64Out(expanded.length * 6);
        const outSum = a.f64Out(4);
        const ok = ex.stiff_nest_sheets_2d(inWh.ptr, inWh.len, trialW, trialH, kerf, margin, outPlaced.ptr, outPlaced.len, outSum.ptr, outSum.len) >>> 0;
        if (!ok) return null;
        const pl = outPlaced.read();
        const s = outSum.read();
        const sheetsUsed = Math.round(s[0]);
        const placements = new Array(expanded.length);
        const sheets = Array.from({ length: sheetsUsed }, (_, idx) => ({
          sheet: idx + 1,
          sheetW,
          sheetH,
          margin,
          kerf,
          usedAreaMm2: 0,
          wastePct: 0,
          placements: [],
        }));
        for (let k = 0; k < orderIndices.length; k++) {
          const origIdx = orderIndices[k];
          const item = expanded[origIdx];
          const b = k * 6;
          const sIdx = Math.round(pl[b]);
          const px = pl[b + 1];
          const py = pl[b + 2];
          const pw = pl[b + 3];
          const ph = pl[b + 4];
          const rot = pl[b + 5] > 0.5;
          const entry = {
            index: origIdx,
            sheet: sIdx,
            label: item.label,
            material: item.material,
            x: transposed ? py : px,
            y: transposed ? px : py,
            width: transposed ? ph : pw,
            height: transposed ? pw : ph,
            rotated: transposed ? !rot : rot,
          };
          placements[origIdx] = entry;
        }
        for (let i = 0; i < placements.length; i++) {
          const entry = placements[i];
          sheets[entry.sheet].placements.push(entry);
          sheets[entry.sheet].usedAreaMm2 += entry.width * entry.height;
        }
        const sheetArea = sheetW * sheetH;
        for (const sh of sheets) {
          sh.wastePct = sheetArea > 0 ? ((sheetArea - sh.usedAreaMm2) / sheetArea) * 100 : 0;
        }
        const lastSheetUsedArea = sheetsUsed > 0 ? sheets[sheetsUsed - 1].usedAreaMm2 : 0;
        return {
          sheetsUsed,
          lastSheetUsedArea,
          totalSheetAreaMm2: s[1],
          totalPartsAreaMm2: s[2],
          wastePct: s[3],
          sheets,
          placements,
        };
      });
    };

    const baseIndices = expanded.map((_, i) => i);
    const candidateOrders = [baseIndices];
    const canTranspose = expanded.length >= 2
      && expanded.length <= 64
      && defaultAllowRotate
      && expanded.every((p) => p.allowRotate)
      && Math.abs(sheetW - sheetH) > 1;
    if (expanded.length >= 2 && expanded.length <= 64) {
      const seenOrders = new Set([baseIndices.join(',')]);
      const pushOrder = (arr) => {
        const key = arr.join(',');
        if (!seenOrders.has(key)) {
          seenOrders.add(key);
          candidateOrders.push(arr);
        }
      };
      pushOrder([...baseIndices].sort((ia, ib) => {
        const a = expanded[ia];
        const b = expanded[ib];
        return (b.origWidth * b.origHeight - a.origWidth * a.origHeight) || (ia - ib);
      }));
      pushOrder([...baseIndices].sort((ia, ib) => {
        const a = expanded[ia];
        const b = expanded[ib];
        const dMax = Math.max(b.origWidth, b.origHeight) - Math.max(a.origWidth, a.origHeight);
        return dMax || (b.origWidth * b.origHeight - a.origWidth * a.origHeight) || (ia - ib);
      }));
      pushOrder([...baseIndices].sort((ia, ib) => {
        const a = expanded[ia];
        const b = expanded[ib];
        return (b.origHeight - a.origHeight) || (b.origWidth - a.origWidth) || (ia - ib);
      }));
    }

    let best = null;
    for (const order of candidateOrders) {
      const cand = runTrial(order, sheetW, sheetH, false);
      if (cand && (!best || cand.sheetsUsed < best.sheetsUsed || (cand.sheetsUsed === best.sheetsUsed && cand.lastSheetUsedArea < best.lastSheetUsedArea - 1e-6))) {
        best = cand;
      }
      if (canTranspose) {
        const candT = runTrial(order, sheetH, sheetW, true);
        if (candT && (!best || candT.sheetsUsed < best.sheetsUsed || (candT.sheetsUsed === best.sheetsUsed && candT.lastSheetUsedArea < best.lastSheetUsedArea - 1e-6))) {
          best = candT;
        }
      }
    }
    if (!best) throw new Error('nestSheets failed (check part dimensions against usable sheet size).');
    const result = {
      sheetW,
      sheetH,
      kerf,
      margin,
      sheetsUsed: best.sheetsUsed,
      totalSheetAreaMm2: best.totalSheetAreaMm2,
      totalPartsAreaMm2: best.totalPartsAreaMm2,
      wastePct: best.wastePct,
      sheets: best.sheets,
      placements: best.placements,
      toSVG(o = {}) { return renderSheetNestSVG(result, o); },
      toDXF(o = {}) { return exportDXF(result, o); },
    };
    return result;
  };

  return {
    version: ex.stiff_version() >>> 0,
    memory: ex.memory,
    Catalog,
    FrameModel,
    optimizeCutList,
    nestSheets,
    analyzeTrailerBalance,
  };
}

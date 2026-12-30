// 1-call fluent assembly builder & verifier for codemode AI agents.
// Validates watertightness, runs domain-appropriate DFM, solves FEA, packs cut-list,
// checks trailer balance, frames camera, and provides .toSTL() / .to3MF() / .toBlueprintSVG().
import { export3MF } from './export_3mf.mjs';
import { exportGLB, buildSceneManifest } from './export_glb.mjs';
import { renderBlueprintSVG, renderBlueprintPNG } from './blueprint.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { renderCutListSVG } from './cut_list.mjs';
import { exportDXF, exportCutSVG } from './export_dxf.mjs';
import { packForPrintBed } from './print_bed.mjs';
import { renderShopMarkdown } from './packet.mjs';
import { parseLengthMm } from './units.mjs';

function _asCloneVecOrStr(val) {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(Number);
  if (ArrayBuffer.isView(val)) return Array.from(val, Number);
  return undefined;
}

function _asPairKey(a, b) {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

function _asMulMat3(A, B) {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

function _asRodriguesMat(u0, u1) {
  const dot = Math.max(-1, Math.min(1, u0[0] * u1[0] + u0[1] * u1[1] + u0[2] * u1[2]));
  if (dot > 1 - 1e-10) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (dot < -1 + 1e-10) {
    const ref = Math.abs(u0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ax = u0[1] * ref[2] - u0[2] * ref[1];
    let ay = u0[2] * ref[0] - u0[0] * ref[2];
    let az = u0[0] * ref[1] - u0[1] * ref[0];
    const al = Math.hypot(ax, ay, az) || 1;
    ax /= al; ay /= al; az /= al;
    return [
      2 * ax * ax - 1, 2 * ax * ay, 2 * ax * az,
      2 * ay * ax, 2 * ay * ay - 1, 2 * ay * az,
      2 * az * ax, 2 * az * ay, 2 * az * az - 1,
    ];
  }
  const vx = u0[1] * u1[2] - u0[2] * u1[1];
  const vy = u0[2] * u1[0] - u0[0] * u1[2];
  const vz = u0[0] * u1[1] - u0[1] * u1[0];
  const k = 1 / (1 + dot);
  const vxx = vx * vx, vyy = vy * vy, vzz = vz * vz;
  const vxy = vx * vy, vxz = vx * vz, vyz = vy * vz;
  return [
    1 + k * (-vyy - vzz), -vz + k * vxy, vy + k * vxz,
    vz + k * vxy, 1 + k * (-vxx - vzz), -vx + k * vyz,
    -vy + k * vxz, vx + k * vyz, 1 + k * (-vxx - vyy),
  ];
}

function _asResolvePrintOrient(solid, spec, maxOverhangDeg) {
  if (spec === 'auto') {
    return solid.autoOrient({ maxOverhangDeg }).solid.restOnFloor(0);
  }
  if (Array.isArray(spec) && spec.length >= 3) {
    let ps = solid;
    const rx = Number(spec[0] ?? 0) || 0;
    const ry = Number(spec[1] ?? 0) || 0;
    const rz = Number(spec[2] ?? 0) || 0;
    if (Math.abs(rx) > 1e-12) ps = ps.rotateX(rx);
    if (Math.abs(ry) > 1e-12) ps = ps.rotateY(ry);
    if (Math.abs(rz) > 1e-12) ps = ps.rotateZ(rz);
    return ps.restOnFloor(0);
  }
  return null;
}

function _asConvexHull2D(pts) {
  if (!pts || pts.length === 0) return [];
  const sorted = pts.slice().sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const uniq = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    if (uniq.length === 0 || Math.hypot(p[0] - uniq[uniq.length - 1][0], p[1] - uniq[uniq.length - 1][1]) > 1e-6) {
      uniq.push([p[0], p[1]]);
    }
  }
  if (uniq.length <= 2) return uniq;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-9) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-9) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function _asAlignSolidToSegment(solid, A0, B0, endMode, isStretch, offsetA, offsetB, baseAxis) {
  if (!solid || solid.isEmpty()) return solid;
  const vx = B0[0] - A0[0], vy = B0[1] - A0[1], vz = B0[2] - A0[2];
  const L0 = Math.hypot(vx, vy, vz);
  if (L0 <= 1e-9) return solid;
  const u0 = [vx / L0, vy / L0, vz / L0];
  const b = solid.bbox();
  const c = b.center;

  if (!Array.isArray(baseAxis) || baseAxis.length < 3) {
    const wx = c[0] - A0[0], wy = c[1] - A0[1], wz = c[2] - A0[2];
    const projC = wx * u0[0] + wy * u0[1] + wz * u0[2];
    const distToLine = Math.hypot(wx - projC * u0[0], wy - projC * u0[1], wz - projC * u0[2]);
    let minAlong = Infinity, maxAlong = -Infinity, maxPerp = 0;
    const verts = solid.verts;
    for (let i = 0; i < verts.length; i += 3) {
      const dx = verts[i] - A0[0], dy = verts[i + 1] - A0[1], dz = verts[i + 2] - A0[2];
      const along = dx * u0[0] + dy * u0[1] + dz * u0[2];
      if (along < minAlong) minAlong = along;
      if (along > maxAlong) maxAlong = along;
      const perp = Math.hypot(dx - along * u0[0], dy - along * u0[1], dz - along * u0[2]);
      if (perp > maxPerp) maxPerp = perp;
    }
    const alongSpan = maxAlong - minAlong;
    if (
      distToLine <= Math.max(1.0, 0.1 * L0)
      && alongSpan > 1e-6
      && (maxPerp / alongSpan) < 0.35
      && minAlong >= -L0 * 0.25
      && maxAlong <= L0 * 1.25
    ) {
      return solid;
    }
  }

  let sU0, sA0, sB0, sL0;
  if (Array.isArray(baseAxis) && baseAxis.length >= 3) {
    const al = Math.hypot(Number(baseAxis[0]) || 0, Number(baseAxis[1]) || 0, Number(baseAxis[2]) || 0) || 1;
    sU0 = [(Number(baseAxis[0]) || 0) / al, (Number(baseAxis[1]) || 0) / al, (Number(baseAxis[2]) || 0) / al];
    let minP = Infinity, maxP = -Infinity;
    const verts = solid.verts;
    for (let i = 0; i < verts.length; i += 3) {
      const p = (verts[i] - c[0]) * sU0[0] + (verts[i + 1] - c[1]) * sU0[1] + (verts[i + 2] - c[2]) * sU0[2];
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
    }
    sA0 = [c[0] + minP * sU0[0], c[1] + minP * sU0[1], c[2] + minP * sU0[2]];
    sB0 = [c[0] + maxP * sU0[0], c[1] + maxP * sU0[1], c[2] + maxP * sU0[2]];
    sL0 = maxP - minP;
  } else {
    const axIdx = (b.size[0] >= b.size[1] && b.size[0] >= b.size[2]) ? 0 : (b.size[1] >= b.size[2] ? 1 : 2);
    sU0 = [axIdx === 0 ? 1 : 0, axIdx === 1 ? 1 : 0, axIdx === 2 ? 1 : 0];
    sA0 = [c[0], c[1], c[2]];
    sB0 = [c[0], c[1], c[2]];
    sA0[axIdx] = b.min[axIdx];
    sB0[axIdx] = b.max[axIdx];
    sL0 = b.size[axIdx];
  }

  const R = _asRodriguesMat(sU0, u0);
  let mat9 = R;
  if (isStretch && sL0 > 1e-9) {
    const k = (L0 / sL0) - 1;
    const S = [
      1 + k * u0[0] * u0[0], k * u0[0] * u0[1], k * u0[0] * u0[2],
      k * u0[1] * u0[0], 1 + k * u0[1] * u0[1], k * u0[1] * u0[2],
      k * u0[2] * u0[0], k * u0[2] * u0[1], 1 + k * u0[2] * u0[2],
    ];
    mat9 = _asMulMat3(S, R);
  }
  let pivot0, pivot1;
  if (endMode === 'b') {
    pivot0 = sB0;
    pivot1 = [B0[0] - offsetB * u0[0], B0[1] - offsetB * u0[1], B0[2] - offsetB * u0[2]];
  } else if (endMode === 'mid') {
    pivot0 = [(sA0[0] + sB0[0]) * 0.5, (sA0[1] + sB0[1]) * 0.5, (sA0[2] + sB0[2]) * 0.5];
    pivot1 = [(A0[0] + B0[0]) * 0.5, (A0[1] + B0[1]) * 0.5, (A0[2] + B0[2]) * 0.5];
  } else {
    pivot0 = sA0;
    pivot1 = [A0[0] + offsetA * u0[0], A0[1] + offsetA * u0[1], A0[2] + offsetA * u0[2]];
  }
  return solid
    .translate(-pivot0[0], -pivot0[1], -pivot0[2])
    .transform3x3(mat9)
    .translate(pivot1[0], pivot1[1], pivot1[2]);
}

export function createAssembly(forge, title = 'Assembly', opts = {}) {
  const entries = [];
  let frameModel = null;
  let frameCombo = { Default: 1.0 };
  let frameStations = 11;
  let jointSpec = null;
  let cutSpec = null;
  let sheetSpec = null;
  let polyNestSpec = null;
  let balSpec = null;
  let posesSpec = null;
  let posesOpts = {};
  let stabSpec = null;
  let bomItems = opts.bom || [];

  const api = {
    add(solid, entryOpts = {}) {
      if (!solid) return api;
      const rawRole = entryOpts.role !== undefined ? entryOpts.role : solid.role;
      const role = (rawRole ? String(rawRole).trim().toLowerCase() : '') || 'part';
      const isKeepout = role === 'keepout';
      const exportable = entryOpts.exportable !== undefined ? entryOpts.exportable !== false : !isKeepout;
      const dfm = entryOpts.dfm !== undefined ? entryOpts.dfm !== false : (isKeepout ? false : exportable);
      const metaPatch = {};
      if (entryOpts.name) metaPatch.name = entryOpts.name;
      if (entryOpts.material !== undefined) metaPatch.material = entryOpts.material;
      if (entryOpts.color !== undefined) metaPatch.color = entryOpts.color;
      if (entryOpts.roughness !== undefined) metaPatch.roughness = entryOpts.roughness;
      if (entryOpts.metalness !== undefined) metaPatch.metalness = entryOpts.metalness;
      if (entryOpts.feaMember !== undefined) metaPatch.feaMember = entryOpts.feaMember;
      if (entryOpts.feaMembers !== undefined) metaPatch.feaMembers = entryOpts.feaMembers;
      if (entryOpts.pullAxis !== undefined) metaPatch.pullAxis = entryOpts.pullAxis === null ? null : _asCloneVecOrStr(entryOpts.pullAxis);
      if (entryOpts.printOrient !== undefined) metaPatch.printOrient = entryOpts.printOrient === null ? null : _asCloneVecOrStr(entryOpts.printOrient);
      if (entryOpts.explodeDir !== undefined) metaPatch.explodeDir = entryOpts.explodeDir === null ? null : _asCloneVecOrStr(entryOpts.explodeDir);
      if (isKeepout && solid.role !== 'keepout') metaPatch.role = 'keepout';
      else if (role !== 'part' && solid.role !== role) metaPatch.role = role;
      else if (entryOpts.role !== undefined && role === 'part' && solid.role) metaPatch.role = null;
      const storedSolid = Object.keys(metaPatch).length > 0 ? solid.withMeta(metaPatch) : solid;
      const pullAxis = _asCloneVecOrStr(storedSolid.pullAxis);
      const printOrient = _asCloneVecOrStr(storedSolid.printOrient);
      const explodeDir = _asCloneVecOrStr(storedSolid.explodeDir);
      entries.push({
        solid: storedSolid,
        role,
        exportable,
        dfm,
        allowFloating: entryOpts.allowFloating === true,
        allowOverlap: Boolean(entryOpts.allowOverlap),
        ...(pullAxis !== undefined ? { pullAxis } : {}),
        ...(printOrient !== undefined ? { printOrient } : {}),
        ...(explodeDir !== undefined ? { explodeDir } : {}),
      });
      return api;
    },
    addMany(solids, entryOpts = {}) {
      for (const s of solids) api.add(s, entryOpts);
      return api;
    },
    withFrame(fm, comboFactors = { Default: 1.0 }, nStations = 11) {
      frameModel = fm;
      frameCombo = comboFactors;
      frameStations = nStations;
      return api;
    },
    withJoints(specs) {
      jointSpec = Array.isArray(specs) ? specs : null;
      return api;
    },
    withCutList(items, stockLen, kerf = 3.2, cutOpts = {}) {
      cutSpec = { items, stockLen, kerf, opts: cutOpts && typeof cutOpts === 'object' ? cutOpts : {} };
      return api;
    },
    withSheetNest(items, sheetW, sheetH, sheetOpts = {}) {
      sheetSpec = { items, sheetW, sheetH, opts: sheetOpts };
      return api;
    },
    withPolyNest(items, sheetW, sheetH, polyOpts = {}) {
      polyNestSpec = { items, sheetW, sheetH, opts: polyOpts && typeof polyOpts === 'object' ? polyOpts : {} };
      return api;
    },
    withTrailerBalance(components, hitchX, axleX) {
      balSpec = { components, hitchX, axleX };
      return api;
    },
    withPoses(spec, poseOpts = {}) {
      posesSpec = spec && typeof spec === 'object' ? spec : null;
      posesOpts = poseOpts && typeof poseOpts === 'object' ? poseOpts : {};
      return api;
    },
    withStability(spec = {}) {
      stabSpec = spec && typeof spec === 'object' ? { ...spec } : {};
      return api;
    },
    withBom(items) {
      bomItems = items;
      return api;
    },
    verify(domain = 'generic', thresholds = {}) {
      const warnings = [];
      const hints = [];
      const minSF = thresholds.minSafetyFactor ?? 1.5;
      const minBucklingSF = thresholds.minBucklingSF ?? minSF;
      const minJointSF = thresholds.minJointSF ?? 1.0;
      const maxOverhangDeg = thresholds.maxOverhangDeg ?? 45;
      const minDraftDeg = thresholds.minDraftDeg ?? 3.0;
      const pullDir = thresholds.pullDir ?? [0, 1, 0];
      const floatingTolMm = thresholds.floatingTolMm ?? 1.5;

      const identityPt = (pt) => [Number(pt[0] ?? 0) || 0, Number(pt[1] ?? 0) || 0, Number(pt[2] ?? 0) || 0];
      const makeResolveAnchor = (bcMap) => (anc, xformPtByPart) => {
        if (Array.isArray(anc)) {
          const p = [Number(anc[0] ?? 0) || 0, Number(anc[1] ?? 0) || 0, Number(anc[2] ?? 0) || 0];
          return { p0: p, pt: p };
        }
        if (typeof anc === 'string') {
          if (!bcMap.has(anc)) {
            const avail = [...bcMap.keys()];
            throw new Error(`trackBetween anchor "${anc}" does not match any assembly part. Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`);
          }
          const bc = bcMap.get(anc);
          const p0 = [bc[0], bc[1], bc[2]];
          const xf = xformPtByPart.get(anc) || identityPt;
          return { p0, pt: xf(p0) };
        }
        if (anc && typeof anc === 'object') {
          const partName = anc.part;
          const xf = (partName && xformPtByPart.get(partName)) || identityPt;
          let p0;
          if (Array.isArray(anc.point)) {
            p0 = [Number(anc.point[0] ?? 0) || 0, Number(anc.point[1] ?? 0) || 0, Number(anc.point[2] ?? 0) || 0];
          } else {
            const bc = (partName && bcMap.get(partName)) || [0, 0, 0];
            const loc = Array.isArray(anc.local) ? anc.local : [0, 0, 0];
            p0 = [bc[0] + (Number(loc[0] ?? 0) || 0), bc[1] + (Number(loc[1] ?? 0) || 0), bc[2] + (Number(loc[2] ?? 0) || 0)];
          }
          return { p0, pt: xf(p0) };
        }
        return { p0: [0, 0, 0], pt: [0, 0, 0] };
      };

      // Shallow-copy entries so baseTrackBetween / applyToBase alignment stays idempotent across verify() calls.
      const activeEntries = entries.map((e) => ({ ...e }));
      const baseSleevePairs = new Set();
      {
        const baseTrackJobs = [];
        const seenBaseTrack = new Set();
        const addBaseTrackJob = (partName, tb) => {
          if (!partName || !tb || typeof tb !== 'object' || seenBaseTrack.has(partName)) return;
          seenBaseTrack.add(partName);
          baseTrackJobs.push({ part: partName, tb });
        };
        const rawBtb = posesOpts.baseTrackBetween;
        if (Array.isArray(rawBtb)) {
          for (const item of rawBtb) {
            if (item && typeof item === 'object' && typeof item.part === 'string') {
              addBaseTrackJob(item.part, item);
            }
          }
        } else if (rawBtb && typeof rawBtb === 'object') {
          if (typeof rawBtb.part === 'string' && rawBtb.a !== undefined && rawBtb.b !== undefined) {
            addBaseTrackJob(rawBtb.part, rawBtb);
          } else {
            for (const [partName, tb] of Object.entries(rawBtb)) {
              addBaseTrackJob(partName, tb);
            }
          }
        }
        if (posesSpec && typeof posesSpec === 'object') {
          for (const rawPoseCfg of Object.values(posesSpec)) {
            if (!rawPoseCfg || typeof rawPoseCfg !== 'object') continue;
            const po = (rawPoseCfg.transforms && typeof rawPoseCfg.transforms === 'object' && !Array.isArray(rawPoseCfg.transforms))
              ? rawPoseCfg.transforms
              : Object.fromEntries(Object.entries(rawPoseCfg).filter(([k]) => k !== 'sweepSteps' && k !== 'transforms' && k !== 'stages'));
            for (const [partName, ov] of Object.entries(po)) {
              if (ov && typeof ov === 'object' && ov.trackBetween && typeof ov.trackBetween === 'object' && ov.trackBetween.applyToBase === true) {
                addBaseTrackJob(partName, ov.trackBetween);
              }
            }
          }
        }
        if (baseTrackJobs.length > 0) {
          const initCenters = new Map();
          const initIndex = new Map();
          for (let i = 0; i < activeEntries.length; i++) {
            const s = activeEntries[i].solid;
            const bb = s.bbox();
            initCenters.set(s.name, bb.center);
            initIndex.set(s.name, i);
          }
          const resolveInitAnchor = makeResolveAnchor(initCenters);
          const emptyXf = new Map();
          for (const job of baseTrackJobs) {
            if (!initIndex.has(job.part)) {
              const avail = [...initIndex.keys()];
              throw new Error(`baseTrackBetween part "${job.part}" does not match any assembly part. Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`);
            }
            const tb = job.tb;
            const { p0: A0 } = resolveInitAnchor(tb.a, emptyXf);
            const { p0: B0 } = resolveInitAnchor(tb.b, emptyXf);
            const endMode = tb.anchorEnd === 'b' ? 'b' : (tb.anchorEnd === 'mid' ? 'mid' : 'a');
            const isStretch = tb.mode === 'stretch';
            const offsetA = (tb.offsetA !== undefined && tb.offsetA !== null && tb.offsetA !== '')
              ? parseLengthMm(tb.offsetA, 0)
              : 0;
            const offsetB = (tb.offsetB !== undefined && tb.offsetB !== null && tb.offsetB !== '')
              ? parseLengthMm(tb.offsetB, 0)
              : 0;
            const bodyIdx = initIndex.get(job.part);
            activeEntries[bodyIdx].solid = _asAlignSolidToSegment(
              activeEntries[bodyIdx].solid, A0, B0, endMode, isStretch, offsetA, offsetB, tb.baseAxis,
            );
            const rodName = (typeof tb.rodPart === 'string' && tb.rodPart) ? tb.rodPart : null;
            if (rodName && initIndex.has(rodName)) {
              const rodIdx = initIndex.get(rodName);
              activeEntries[rodIdx].solid = _asAlignSolidToSegment(
                activeEntries[rodIdx].solid, A0, B0, 'b', false, offsetA, offsetB, tb.rodAxis ?? tb.baseAxis,
              );
              baseSleevePairs.add(_asPairKey(job.part, rodName));
            }
          }
        }
      }

      const partReports = [];
      const partsSummary = [];
      const partsWithDfm = [];
      const exportParts = [];
      const overhangByPart = [];
      const flaggedUnorientedParts = [];
      let totalVolMm3 = 0;
      let nonKeepoutVolMm3 = 0;
      let exportableVolMm3 = 0;
      let exportableMassG = 0;
      let cgMassKg = 0;
      let cgSumMx = 0;
      let cgSumMy = 0;
      let cgSumMz = 0;
      let totalTris = 0;
      let openEdges = 0;
      let nonManifoldEdges = 0;
      let allManifold = activeEntries.length > 0;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let nkMinX = Infinity, nkMinY = Infinity, nkMinZ = Infinity;
      let nkMaxX = -Infinity, nkMaxY = -Infinity, nkMaxZ = -Infinity;
      let nkEnvCount = 0;
      let exMinX = Infinity, exMinY = Infinity, exMinZ = Infinity;
      let exMaxX = -Infinity, exMaxY = -Infinity, exMaxZ = -Infinity;
      let exEnvCount = 0;

      let flaggedOverhangTris = 0;
      let severeOverhangTris = 0;
      let worstOverhangDeg = 0;
      let undercutTris = 0;
      let shallowDraftTris = 0;
      let minDraftFoundDeg = 90;

      const matCatalog = forge.Catalog?.materials || {};
      const matByName = new Map();
      for (const [mk, mv] of Object.entries(matCatalog)) {
        matByName.set(mk.toLowerCase(), mv.rho);
        if (mv?.name) matByName.set(String(mv.name).toLowerCase(), mv.rho);
      }
      const defaultPrintRho = matCatalog.pla?.rho ?? 1.24e-6;
      const r1 = (n) => Number.isFinite(n) ? Number(n.toFixed(1)) : 0;
      const r2 = (n) => Number.isFinite(n) ? Number(n.toFixed(2)) : 0;

      if (activeEntries.length === 0) {
        warnings.push('Assembly has 0 parts.');
        hints.push('Add at least one Solid via .add(solid) or .addMany([...]) before calling .verify().');
      }

      for (const e of activeEntries) {
        const s = e.solid;
        const rep = s.validate();
        const partRep = { name: s.name, ...rep };
        partReports.push(partRep);
        const bmin = rep.bbox.min;
        const bmax = rep.bbox.max;
        const isKeepout = e.role === 'keepout';
        partsSummary.push({
          name: s.name,
          material: s.material,
          min: [r1(bmin[0]), r1(bmin[1]), r1(bmin[2])],
          max: [r1(bmax[0]), r1(bmax[1]), r1(bmax[2])],
          size: [r1(bmax[0] - bmin[0]), r1(bmax[1] - bmin[1]), r1(bmax[2] - bmin[2])],
          center: [r1((bmin[0] + bmax[0]) * 0.5), r1((bmin[1] + bmax[1]) * 0.5), r1((bmin[2] + bmax[2]) * 0.5)],
          volumeCm3: r2(rep.volumeCm3),
          watertight: rep.isManifold,
          openEdges: rep.openEdges,
          ...(e.role && e.role !== 'part' ? { role: e.role } : {}),
          ...(e.exportable ? {} : { exportable: false }),
          ...(s.modifierInfo ? { modifierInfo: s.modifierInfo } : {}),
          ...(Array.isArray(s.modifierHistory) && s.modifierHistory.length > 1 ? { modifierHistory: s.modifierHistory } : {}),
          ...(s.slicerMeta ? { slicerMeta: s.slicerMeta } : {}),
        });
        if (!rep.isManifold) {
          allManifold = false;
          if (rep.triCount === 0) {
            warnings.push(`Part "${s.name}" is empty (0 triangles) — boolean subtract/intersect or profile offset produced no geometry.`);
            hints.push(`Check operand alignment/overlap for "${s.name}" (ensure subtract cutter does not engulf base, and intersect operands overlap).`);
          } else {
            warnings.push(`Part "${s.name}" is not watertight (openEdges=${rep.openEdges}, nonManifold=${rep.nonManifoldEdges}, vol=${rep.volumeCm3.toFixed(2)} cm3).`);
          }
        }
        openEdges += rep.openEdges;
        nonManifoldEdges += rep.nonManifoldEdges;
        totalVolMm3 += rep.volumeMm3;
        totalTris += rep.triCount;
        minX = Math.min(minX, bmin[0]);
        minY = Math.min(minY, bmin[1]);
        minZ = Math.min(minZ, bmin[2]);
        maxX = Math.max(maxX, bmax[0]);
        maxY = Math.max(maxY, bmax[1]);
        maxZ = Math.max(maxZ, bmax[2]);
        if (!isKeepout) {
          nonKeepoutVolMm3 += rep.volumeMm3;
          nkEnvCount++;
          nkMinX = Math.min(nkMinX, bmin[0]);
          nkMinY = Math.min(nkMinY, bmin[1]);
          nkMinZ = Math.min(nkMinZ, bmin[2]);
          nkMaxX = Math.max(nkMaxX, bmax[0]);
          nkMaxY = Math.max(nkMaxY, bmax[1]);
          nkMaxZ = Math.max(nkMaxZ, bmax[2]);
        }

        const needOverhang = e.dfm && (domain === '3d_print' || thresholds.checkOverhang);
        const needDraft = e.dfm && (domain === 'cast_cement' || thresholds.checkDraft);
        const printOrientSpec = e.printOrient ?? s.printOrient ?? s.slicerMeta?.printOrient;
        const hasExplicitPrintOrient = domain === '3d_print'
          && printOrientSpec !== undefined && printOrientSpec !== null && printOrientSpec !== '';
        let ovSolid = s;
        if (needOverhang && hasExplicitPrintOrient) {
          try {
            ovSolid = _asResolvePrintOrient(s, printOrientSpec, maxOverhangDeg) || s;
          } catch (_err) {
            ovSolid = s;
          }
        }
        const ov = needOverhang ? ovSolid.analyzeOverhangs(maxOverhangDeg, 0.5) : null;
        const hasCustomPull = (Array.isArray(e.pullAxis) && e.pullAxis.length >= 3)
          || (Array.isArray(s.pullAxis) && s.pullAxis.length >= 3);
        const partPull = (Array.isArray(e.pullAxis) && e.pullAxis.length >= 3)
          ? e.pullAxis
          : ((Array.isArray(s.pullAxis) && s.pullAxis.length >= 3) ? s.pullAxis : pullDir);
        const dr = needDraft ? s.analyzeMoldDraft(partPull, minDraftDeg) : null;
        if (ov) {
          flaggedOverhangTris += ov.flaggedTris;
          severeOverhangTris += ov.severeTris;
          worstOverhangDeg = Math.max(worstOverhangDeg, ov.worstAngleDeg);
          if (hasExplicitPrintOrient) {
            partRep.dfm = {
              ...(partRep.dfm || {}),
              mode: 'overhang',
              printOrient: _asCloneVecOrStr(printOrientSpec),
              flaggedTris: ov.flaggedTris,
              severeTris: ov.severeTris,
              worstAngleDeg: r1(ov.worstAngleDeg),
            };
          } else if (domain === '3d_print' && ov.flaggedTris > 0) {
            flaggedUnorientedParts.push({ name: s.name, solid: s });
          }
          if (ov.flaggedTris > 0) {
            let ovMinY = Infinity;
            let ovMaxY = -Infinity;
            const vr = ov.vertRisk;
            const sv = ovSolid.verts;
            for (let vi = 0; vi < vr.length; vi++) {
              if (vr[vi] >= 0.5) {
                const vy = sv[vi * 3 + 1];
                if (vy < ovMinY) ovMinY = vy;
                if (vy > ovMaxY) ovMaxY = vy;
              }
            }
            overhangByPart.push({
              name: s.name,
              flaggedTris: ov.flaggedTris,
              severeTris: ov.severeTris,
              worstAngleDeg: r1(ov.worstAngleDeg),
              minY: Number.isFinite(ovMinY) ? r1(ovMinY) : r1(bmin[1]),
              maxY: Number.isFinite(ovMaxY) ? r1(ovMaxY) : r1(bmax[1]),
              ...(hasExplicitPrintOrient ? { printOrient: _asCloneVecOrStr(printOrientSpec) } : {}),
            });
          }
        }
        if (dr) {
          undercutTris += dr.undercutTris;
          shallowDraftTris += dr.flaggedTris - dr.undercutTris;
          minDraftFoundDeg = Math.min(minDraftFoundDeg, dr.minFoundDeg);
          if (hasCustomPull) {
            partRep.dfm = {
              ...(partRep.dfm || {}),
              mode: 'mold_draft',
              pullAxis: partPull.slice(0, 3),
              minDraftReqDeg: minDraftDeg,
              minFoundDeg: Number(dr.minFoundDeg.toFixed(1)),
              undercutTris: dr.undercutTris,
              shallowDraftTris: dr.flaggedTris - dr.undercutTris,
            };
          }
        }
        partsWithDfm.push({
          solid: s,
          ...(e.role && e.role !== 'part' ? { role: e.role } : {}),
          overhangRisk: ov ? ov.vertRisk : new Float32Array(s.verts.length / 3),
          draftRisk: dr ? dr.vertRisk : new Float32Array(s.verts.length / 3),
        });
        if (e.exportable) {
          exportParts.push(s);
          if (!isKeepout) {
            exportableVolMm3 += rep.volumeMm3;
            exEnvCount++;
            exMinX = Math.min(exMinX, bmin[0]);
            exMinY = Math.min(exMinY, bmin[1]);
            exMinZ = Math.min(exMinZ, bmin[2]);
            exMaxX = Math.max(exMaxX, bmax[0]);
            exMaxY = Math.max(exMaxY, bmax[1]);
            exMaxZ = Math.max(exMaxZ, bmax[2]);
            const mKey = String(s.material || '').toLowerCase();
            const ftKey = String(s.slicerMeta?.filamentType || '').toLowerCase();
            const rho = matByName.get(mKey) ?? matByName.get(ftKey)
              ?? (mKey.includes('petg') ? 1.27e-6 : (mKey.includes('tpu') ? 1.21e-6 : (mKey.includes('abs') ? 1.04e-6 : defaultPrintRho)));
            const partMassKg = Math.max(0, rep.volumeMm3) * rho;
            exportableMassG += partMassKg * 1000;
            if (partMassKg > 0 && Array.isArray(rep.centerOfMass)) {
              cgMassKg += partMassKg;
              cgSumMx += partMassKg * rep.centerOfMass[0];
              cgSumMy += partMassKg * rep.centerOfMass[1];
              cgSumMz += partMassKg * rep.centerOfMass[2];
            }
          }
        }
      }

      let printOrientedSummary = null;
      if (domain === '3d_print' && flaggedUnorientedParts.length > 0) {
        let minOverhangAreaMm2 = 0;
        const suggestions = [];
        for (const item of flaggedUnorientedParts) {
          try {
            const ao = item.solid.autoOrient({ maxOverhangDeg });
            const area = Number(ao.overhangAreaMm2 ?? 0) || 0;
            minOverhangAreaMm2 += area;
            suggestions.push({
              part: item.name,
              tiltDeg: Number((ao.tiltDeg ?? 0).toFixed(2)),
              supportSavedPct: Number((ao.supportSavedPct ?? 0).toFixed(1)),
              overhangAreaMm2: Number(area.toFixed(2)),
            });
          } catch (_err) {
            // Skip advisory orientation check on degenerate parts.
          }
        }
        if (suggestions.length > 0) {
          printOrientedSummary = {
            flaggedPartsChecked: suggestions.length,
            minOverhangAreaMm2: Number(minOverhangAreaMm2.toFixed(2)),
            suggestions,
          };
        }
      }

      // Detect floating/detached parts using minimum 3D AABB gap distance.
      // Floor-seated parts with an explicit print plate are exempt (co-plated or multi-plate).
      const detachedParts = [];
      if (activeEntries.length > 1 && !thresholds.allowFloatingParts) {
        for (let i = 0; i < activeEntries.length; i++) {
          if (activeEntries[i].allowFloating || activeEntries[i].role === 'keepout') continue;
          const bi = partReports[i].bbox;
          const plateI = activeEntries[i].solid.slicerMeta?.plate;
          const hasExplicitPlate = plateI !== undefined && plateI !== null;
          if (hasExplicitPlate && Math.abs(bi.min[1]) <= 0.5) continue;
          let minGap = Infinity;
          let nearestPart = '';
          let checkedPeers = 0;
          for (let j = 0; j < activeEntries.length; j++) {
            if (i === j) continue;
            if (activeEntries[j].role === 'keepout') continue;
            // Non-exportable visual/load proxies (e.g. wet_soil_bed, water_surface) must not hold up real structural parts.
            if (activeEntries[i].exportable && !activeEntries[j].exportable) continue;
            checkedPeers++;
            const bj = partReports[j].bbox;
            const dx = Math.max(0, bi.min[0] - bj.max[0], bj.min[0] - bi.max[0]);
            const dy = Math.max(0, bi.min[1] - bj.max[1], bj.min[1] - bi.max[1]);
            const dz = Math.max(0, bi.min[2] - bj.max[2], bj.min[2] - bi.max[2]);
            const gap = Math.hypot(dx, dy, dz);
            if (gap < minGap) {
              minGap = gap;
              nearestPart = partReports[j].name;
            }
          }
          if (checkedPeers === 0) continue;
          if (minGap > floatingTolMm) {
            const gRounded = r1(minGap);
            detachedParts.push({ part: partReports[i].name, nearestPart, gapMm: gRounded });
            warnings.push(`Part "${partReports[i].name}" is floating ${gRounded} mm away from nearest part "${nearestPart}".`);
            hints.push(`Seat "${partReports[i].name}" with .placeOnTopOf() or .align(), or pass { allowFloating: true } if intentionally exploded.`);
          }
        }
      }

      if (severeOverhangTris > 0 && domain === '3d_print') {
        warnings.push(`${severeOverhangTris} triangles exceed ${maxOverhangDeg + 10}° overhang.`);
        hints.push('Add chamfers, split the part, or rotate the print orientation to eliminate severe overhangs.');
      }
      if (undercutTris > 0 && domain === 'cast_cement') {
        warnings.push(`${undercutTris} triangles form mold undercuts along pull axis [${pullDir.join(',')}].`);
        hints.push('Increase draft taper or split the casting mold into additional parting halves.');
      }

      const isMultiCombo = Boolean(
        frameModel && (
          Array.isArray(frameCombo) ||
          (frameCombo && typeof frameCombo === 'object' && Object.values(frameCombo).length > 0 && typeof Object.values(frameCombo)[0] === 'object')
        )
      );
      let fea = null;
      let feaEnvelopes = null;
      let feaComboList = null;
      if (frameModel) {
        if (isMultiCombo && typeof frameModel.solveEnvelopes === 'function') {
          feaComboList = Array.isArray(frameCombo)
            ? frameCombo
            : Object.entries(frameCombo).map(([name, factors]) => ({ name, factors }));
          feaEnvelopes = frameModel.solveEnvelopes(feaComboList, frameStations);
          if (feaEnvelopes.ok) {
            const govEntry = feaComboList.find((c) => c.name === feaEnvelopes.governingStressCombo) || feaComboList[0];
            fea = frameModel.solve(govEntry.factors || govEntry, frameStations, { suppressUnusedCaseWarn: true });
            if (fea?.ok) {
              fea.envelopes = feaEnvelopes;
              fea.summary.maxDisp = Math.max(fea.summary.maxDisp, feaEnvelopes.summary.maxDisp ?? 0);
              fea.summary.governingStressCombo = feaEnvelopes.governingStressCombo;
              fea.summary.governingDispCombo = feaEnvelopes.governingDispCombo;
              fea.summary.governingBucklingCombo = feaEnvelopes.governingBucklingCombo;
              if ((feaEnvelopes.summary.minBucklingSF ?? 999) < (fea.summary.minBucklingSF ?? 999)) {
                fea.summary.minBucklingSF = feaEnvelopes.summary.minBucklingSF;
                const govBCombo = feaEnvelopes.combos?.find((c) => c.name === feaEnvelopes.governingBucklingCombo);
                const govBMem = govBCombo?.governingBucklingMember ?? null;
                fea.summary.governingBucklingMember = govBMem;
                if (fea.buckling?.summary) {
                  fea.buckling.summary.minBucklingSF = feaEnvelopes.summary.minBucklingSF;
                  fea.buckling.summary.governingMember = govBMem;
                }
              }
              if (Array.isArray(feaEnvelopes.members) && feaEnvelopes.members.length > 0) {
                const memByName = new Map((fea.members || []).map((m) => [m.name, m]));
                const govStressComboObj = feaEnvelopes.combos?.find((c) => c.name === feaEnvelopes.governingStressCombo);
                const govStressMemName = govStressComboObj?.governingStressMember ?? null;
                fea.hotspots = [...feaEnvelopes.members]
                  .map((em) => {
                    const bm = memByName.get(em.name);
                    const util = bm?.fy > 0 ? em.peakVmStress / bm.fy : 0;
                    const entry = {
                      name: em.name,
                      section: bm?.section || '',
                      material: bm?.material || '',
                      peakVmStress: Number(em.peakVmStress.toFixed(2)),
                      safetyFactor: em.peakVmStress > 1e-9 && bm?.fy > 0 ? Number((bm.fy / em.peakVmStress).toFixed(2)) : Number(em.minSafetyFactor.toFixed(2)),
                      peakUtilization: Number(util.toFixed(3)),
                      peakDisp: Number(em.maxDisp.toFixed(2)),
                      governingCombo: em.governingStressCombo,
                      governingStressCombo: em.governingStressCombo,
                    };
                    if (em.governingStressCombo === feaEnvelopes.governingStressCombo && bm?.peakDisp !== undefined) {
                      entry.governingStressDisp = Number(bm.peakDisp.toFixed(2));
                    }
                    return { entry, rawUtil: util, rawMinSF: em.minSafetyFactor };
                  })
                  .sort((a, b) => {
                    if (Math.abs(b.rawUtil - a.rawUtil) > 1e-9) return b.rawUtil - a.rawUtil;
                    if (Math.abs(a.rawMinSF - b.rawMinSF) > 1e-9) return a.rawMinSF - b.rawMinSF;
                    const aGov = a.entry.name === govStressMemName ? 1 : 0;
                    const bGov = b.entry.name === govStressMemName ? 1 : 0;
                    if (bGov !== aGov) return bGov - aGov;
                    return a.entry.name.localeCompare(b.entry.name);
                  })
                  .slice(0, 3)
                  .map((x) => x.entry);
                if (fea.buckling) {
                  const bkByName = new Map((fea.buckling.members || []).map((m) => [m.name, m]));
                  const envCompressed = feaEnvelopes.members.filter((em) => em.maxCompAxial > 1e-6);
                  const envSorted = [...envCompressed].sort((a, b) => a.minBucklingSF - b.minBucklingSF);
                  fea.buckling.summary.governingCombo = feaEnvelopes.governingBucklingCombo;
                  fea.buckling.summary.compressedMembers = Math.max(fea.buckling.summary.compressedMembers || 0, envCompressed.length);
                  if (envSorted.length > 0 && !fea.buckling.summary.governingMember) {
                    fea.buckling.summary.governingMember = envSorted[0].name;
                  }
                  fea.buckling.hotspots = envSorted
                    .slice(0, 3)
                    .map((em) => {
                      const bb = bkByName.get(em.name);
                      const util = em.pCrN > 1e-9 ? em.maxCompAxial / em.pCrN : 0;
                      return {
                        name: em.name,
                        kEff: em.kEff,
                        slenderness: Number((bb?.slenderness ?? 0).toFixed(1)),
                        pCompN: Number(em.maxCompAxial.toFixed(1)),
                        pCrN: Number(em.pCrN.toFixed(1)),
                        bucklingSF: Number(em.minBucklingSF.toFixed(2)),
                        utilization: Number(util.toFixed(3)),
                        governingCombo: em.governingBucklingCombo,
                      };
                    });
                }
              }
            }
          } else {
            fea = feaEnvelopes;
          }
        } else {
          fea = frameModel.solve(frameCombo, frameStations);
        }
      }
      const feaBuckling = fea?.ok ? (fea.buckling || null) : null;
      let feaJoints = null;
      if (fea?.ok && jointSpec && typeof frameModel?.checkJoints === 'function') {
        if (feaComboList && feaComboList.length > 0) {
          const govName = feaEnvelopes?.governingStressCombo;
          let worstJoints = null;
          let govJointCombo = govName || feaComboList[0].name || 'Combo_1';
          let worstMinSF = Infinity;
          const seenJointWarn = new Set();
          const jointWarningsAll = [];
          for (let ci = 0; ci < feaComboList.length; ci++) {
            const cl = feaComboList[ci];
            const cName = cl.name || `Combo_${ci + 1}`;
            const cSolve = (cName === govName) ? fea : frameModel.solve(cl.factors || cl, 2);
            if (!cSolve?.ok) continue;
            const cj = frameModel.checkJoints(cSolve, jointSpec);
            for (const jw of (cj.warnings || [])) {
              if (!seenJointWarn.has(jw)) { seenJointWarn.add(jw); jointWarningsAll.push(jw); }
            }
            if (!worstJoints) {
              worstJoints = {
                ok: true,
                summary: { ...cj.summary, governingJointCombo: cName },
                joints: cj.joints.map((j) => ({ ...j, governingCombo: cName })),
                warnings: [],
              };
              worstMinSF = cj.summary.minJointSF;
              govJointCombo = cName;
            } else {
              for (let ji = 0; ji < cj.joints.length; ji++) {
                const cand = cj.joints[ji];
                const cur = worstJoints.joints[ji];
                if (!cur || cand.safetyFactor < cur.safetyFactor || (cand.safetyFactor === cur.safetyFactor && cand.utilization > cur.utilization)) {
                  worstJoints.joints[ji] = { ...cand, governingCombo: cName };
                }
              }
              if (cj.summary.minJointSF < worstMinSF) {
                worstMinSF = cj.summary.minJointSF;
                govJointCombo = cName;
              }
            }
          }
          if (worstJoints) {
            let minSFJ = Infinity;
            let maxUtilJ = -Infinity;
            let govLabelJ = null;
            let govComboJ = govJointCombo;
            for (const j of worstJoints.joints) {
              if (j.safetyFactor < minSFJ) {
                minSFJ = j.safetyFactor;
                govLabelJ = j.label;
                govComboJ = j.governingCombo;
              }
              if (j.utilization > maxUtilJ) maxUtilJ = j.utilization;
            }
            worstJoints.summary = {
              minJointSF: Number.isFinite(minSFJ) ? minSFJ : 999,
              maxUtilization: Number.isFinite(maxUtilJ) ? maxUtilJ : 0,
              governingJoint: govLabelJ,
              governingJointCombo: govComboJ,
            };
            worstJoints.warnings = jointWarningsAll;
            feaJoints = worstJoints;
          }
        } else {
          feaJoints = frameModel.checkJoints(fea, jointSpec);
        }
        if (feaJoints) {
          const jointsPass = feaJoints.summary.minJointSF >= minJointSF;
          feaJoints.passedTarget = jointsPass;
          feaJoints.minJointSFTarget = minJointSF;
          feaJoints.ok = jointsPass;
        }
      }
      if (fea?.ok && feaJoints) fea.joints = feaJoints;

      const feaWarnings = [...new Set([
        ...(Array.isArray(feaEnvelopes?.warnings) ? feaEnvelopes.warnings : []),
        ...(Array.isArray(fea?.warnings) ? fea.warnings : []),
      ])];
      if (fea && feaWarnings.length > 0) fea.warnings = feaWarnings;
      const feaHotspots = fea?.ok ? (fea.hotspots || []) : [];
      let feaZeroLoadError = false;
      for (const fw of feaWarnings) {
        warnings.push(fw);
        if (fw.includes('apply 0 load')) {
          feaZeroLoadError = true;
          hints.push('Match comboFactors keys in withFrame(fm, comboFactors) to the load case names passed to add*Load().');
        } else if (fw.includes('were NOT included in the FEA solve')) {
          hints.push('Include all loaded case names (e.g. "Dead": 1.0 or 1.2 when addSelfWeight is true) in combo/combos.');
        } else if (fw.includes('Unbraced sway column')) {
          hints.push('Set explicit effectiveLengthK (e.g. 1.5-2.0) on unbraced sway columns or add diagonal/knee bracing.');
        }
      }
      if (feaJoints?.warnings?.length) {
        let addedWeldWallHint = false;
        let addedPinHint = false;
        for (const jw of feaJoints.warnings) {
          if (!warnings.includes(jw)) warnings.push(jw);
          if (!addedWeldWallHint && jw.includes('exceeds HSS tube wall thickness')) {
            hints.push('Cap fillet weld legMm <= member wall thickness (e.g. 3.0 mm on 0.120" wall, 4.76 mm on 0.188" wall) or upsize the HSS section.');
            addedWeldWallHint = true;
          }
          if (!addedPinHint && (jw.includes('axialInShear') || jw.includes('type: "pin"'))) {
            hints.push('Use type: "pin" (or axialInShear: true on bolt joints) for clevis/pinned struts carrying axial load in shear.');
            addedPinHint = true;
          }
        }
      }
      if (fea && !fea.ok) {
        warnings.push(`FEA solve failed (${fea.status}): ${fea.diagnostic?.hint || 'Check supports and sections.'}`);
        if (fea.diagnostic?.hint) hints.push(fea.diagnostic.hint);
      } else if (fea) {
        if (fea.summary.minSafetyFactor < minSF) {
          const hs = feaHotspots[0];
          if (hs) {
            warnings.push(`FEA safety factor ${fea.summary.minSafetyFactor.toFixed(2)} below target ${minSF} (hotspot: "${hs.name}" [${hs.section}], ${hs.peakVmStress} MPa, SF=${hs.safetyFactor}).`);
            hints.push(`Upsize member "${hs.name}" (section "${hs.section}") via setSection()/setMemberSection() or add bracing to reduce bending span.`);
          } else {
            warnings.push(`FEA safety factor ${fea.summary.minSafetyFactor.toFixed(2)} below target ${minSF}.`);
            hints.push('Upsize the highest-utilization member section or add bracing to reduce bending span.');
          }
        }
        if (Number.isFinite(fea.summary.minBucklingSF) && fea.summary.minBucklingSF < minBucklingSF) {
          const govB = fea.summary.governingBucklingMember || feaBuckling?.summary?.governingMember || 'member';
          warnings.push(`Euler buckling SF ${fea.summary.minBucklingSF.toFixed(2)} below target ${minBucklingSF} (member: "${govB}").`);
          hints.push(`Reduce unbraced length, add lateral bracing, or upsize weak-axis stiffness (Iy/Iz) on "${govB}".`);
        }
        if (feaJoints && feaJoints.summary.minJointSF < minJointSF) {
          const failingJoints = feaJoints.joints.filter((j) => j.safetyFactor < minJointSF);
          const toWarn = failingJoints.length > 0 ? failingJoints : [{ label: feaJoints.summary.governingJoint || 'joint', safetyFactor: feaJoints.summary.minJointSF, mode: 'check' }];
          for (const jRec of toWarn) {
            const gj = jRec.label || 'joint';
            const gcNote = jRec.governingCombo ? `, combo "${jRec.governingCombo}"` : '';
            warnings.push(`Joint "${gj}" (${jRec.mode || 'check'}${gcNote}) safety factor ${jRec.safetyFactor.toFixed(2)} below target ${minJointSF}.`);
            hints.push(jRec.type === 'weld'
              ? `Increase fillet weld legMm or weldGrade strength on joint "${gj}".`
              : jRec.type === 'pin'
                ? `Increase pin diaMm, grade, shearPlanes, or bracket plateThickMm on joint "${gj}".`
                : `Increase bolt diaMm, count, grade, shearPlanes, or plateThickMm on joint "${gj}".`);
          }
        }
      }
      if (fea?.ok && entries.length > 0) {
        const mappedFea = new Set();
        for (const e of entries) {
          const s = e.solid;
          if (s?.name) mappedFea.add(s.name);
          if (Array.isArray(s?.feaMembers)) {
            for (const fmName of s.feaMembers) if (typeof fmName === 'string' && fmName) mappedFea.add(fmName);
          }
          if (typeof s?.feaMember === 'string' && s.feaMember) mappedFea.add(s.feaMember);
          else if (Array.isArray(s?.feaMember)) {
            for (const fmName of s.feaMember) if (typeof fmName === 'string' && fmName) mappedFea.add(fmName);
          }
        }
        const fyByMem = new Map((fea.members || []).map((m) => [m.name, m.fy]));
        const unmappedHigh = [];
        const seenUnmapped = new Set();
        const addUnmapped = (name, util) => {
          if (!name || mappedFea.has(name) || seenUnmapped.has(name) || !(util >= 0.15)) return;
          seenUnmapped.add(name);
          unmappedHigh.push({ name, util });
        };
        for (const hs of feaHotspots) addUnmapped(hs.name, Number(hs.peakUtilization ?? 0));
        if (Array.isArray(feaEnvelopes?.members)) {
          for (const em of feaEnvelopes.members) {
            const fy = fyByMem.get(em.name) || 0;
            const util = fy > 0 ? em.peakVmStress / fy : (em.minSafetyFactor > 0 ? 1 / em.minSafetyFactor : 0);
            addUnmapped(em.name, util);
          }
        } else if (Array.isArray(fea.members)) {
          for (const m of fea.members) {
            addUnmapped(m.name, Number(m.peakUtilization ?? (m.fy > 0 ? m.peakVmStress / m.fy : 0)));
          }
        }
        if (unmappedHigh.length > 0) {
          unmappedHigh.sort((a, b) => b.util - a.util);
          const sample = unmappedHigh.slice(0, 4).map((x) => `${x.name} (${Math.round(x.util * 100)}%)`);
          const extra = unmappedHigh.length > 4 ? ` +${unmappedHigh.length - 4} more` : '';
          hints.push(`High-stress FEA member(s) [${sample.join(', ')}${extra}] are unmapped to assembly solids; attach .withMeta({ feaMember: '...' }) or { feaMembers: [...] }.`);
        }
      }

      const feaConfig = frameModel ? {
        combos: feaComboList
          ? feaComboList.map((cl) => ({ name: cl.name, factors: cl.factors || cl }))
          : [{ name: 'Default', factors: frameCombo }],
        explicitKCount: frameModel.members.filter((m) => m.effectiveK > 0).length,
        kEffValues: [...new Set((feaBuckling?.members || []).map((m) => Number(m.kEff.toFixed(2))))].sort((a, b) => a - b),
        jointCount: feaJoints?.joints?.length || 0,
      } : null;

      // Pairwise 3D BVH + Moller interference detection across assembly parts.
      const interferences = [];
      const interferenceTolMm = thresholds.interferenceTolMm ?? 0.15;
      if (activeEntries.length > 1 && (thresholds.checkInterference || thresholds.strictInterference)) {
        for (let i = 0; i < activeEntries.length; i++) {
          if (activeEntries[i].allowOverlap) continue;
          for (let j = i + 1; j < activeEntries.length; j++) {
            if (activeEntries[j].allowOverlap) continue;
            if (activeEntries[i].role === 'keepout' && activeEntries[j].role === 'keepout') continue;
            if (baseSleevePairs.has(_asPairKey(activeEntries[i].solid.name, activeEntries[j].solid.name))) continue;
            const hit = activeEntries[i].solid.intersects(activeEntries[j].solid, interferenceTolMm);
            if (hit.collides) {
              const keepoutTag = (activeEntries[i].role === 'keepout' || activeEntries[j].role === 'keepout') ? ' [keepout]' : '';
              interferences.push({
                partA: activeEntries[i].solid.name,
                partB: activeEntries[j].solid.name,
                intersectingTris: hit.intersectingTris,
                contained: hit.contained,
                samplePoint: hit.samplePoint,
                maxPenetration: hit.maxPenetration,
              });
              warnings.push(`Parts "${activeEntries[i].solid.name}" and "${activeEntries[j].solid.name}" interfere (${hit.contained ? 'contained' : `${hit.intersectingTris} crossing tri pairs`})${keepoutTag}.`);
              hints.push(`Separate "${activeEntries[i].solid.name}" and "${activeEntries[j].solid.name}" via .placeOnTopOf()/.align(), or pass { allowOverlap: true } for intentional press/joinery overlap.`);
            }
          }
        }
      }

      const fmtDim = (n) => {
        const v = Math.max(0, n);
        const rounded = Math.round(v + 1e-9);
        if (v >= 100 || Math.abs(v - rounded) < 0.05) return String(rounded);
        const d1 = Number(v.toFixed(1));
        return Math.abs(d1 - Math.round(d1)) < 1e-9 ? String(Math.round(d1)) : d1.toFixed(1);
      };

      const pairKey = _asPairKey;
      const mulMat3 = _asMulMat3;
      const rodriguesMat = _asRodriguesMat;
      const makeRigidXform = (ov, baseCenter, t) => {
        const rot = Array.isArray(ov?.rotate) ? ov.rotate : null;
        const rx = (Number(rot?.[0] ?? 0) || 0) * t;
        const ry = (Number(rot?.[1] ?? 0) || 0) * t;
        const rz = (Number(rot?.[2] ?? 0) || 0) * t;
        const tr = Array.isArray(ov?.translate) ? ov.translate : null;
        const tx = (Number(tr?.[0] ?? 0) || 0) * t;
        const ty = (Number(tr?.[1] ?? 0) || 0) * t;
        const tz = (Number(tr?.[2] ?? 0) || 0) * t;
        const hasRot = Math.abs(rx) > 1e-12 || Math.abs(ry) > 1e-12 || Math.abs(rz) > 1e-12;
        const hasTr = Math.abs(tx) > 1e-12 || Math.abs(ty) > 1e-12 || Math.abs(tz) > 1e-12;
        let px = 0, py = 0, pz = 0;
        if (hasRot) {
          if (ov.pivot === 'center') {
            px = baseCenter[0]; py = baseCenter[1]; pz = baseCenter[2];
          } else if (Array.isArray(ov.pivot)) {
            px = Number(ov.pivot[0] ?? 0) || 0;
            py = Number(ov.pivot[1] ?? 0) || 0;
            pz = Number(ov.pivot[2] ?? 0) || 0;
          }
        }
        const hasPivot = hasRot && (Math.abs(px) > 1e-12 || Math.abs(py) > 1e-12 || Math.abs(pz) > 1e-12);
        const moved = Math.abs(rx) > 1e-9 || Math.abs(ry) > 1e-9 || Math.abs(rz) > 1e-9
          || Math.abs(tx) > 1e-9 || Math.abs(ty) > 1e-9 || Math.abs(tz) > 1e-9;
        const cx = Math.cos((rx * Math.PI) / 180), sx = Math.sin((rx * Math.PI) / 180);
        const cy = Math.cos((ry * Math.PI) / 180), sy = Math.sin((ry * Math.PI) / 180);
        const cz = Math.cos((rz * Math.PI) / 180), sz = Math.sin((rz * Math.PI) / 180);
        const xformPt = (pt) => {
          let x = Number(pt[0] ?? 0) || 0;
          let y = Number(pt[1] ?? 0) || 0;
          let z = Number(pt[2] ?? 0) || 0;
          if (hasRot) {
            if (hasPivot) { x -= px; y -= py; z -= pz; }
            if (Math.abs(rx) > 1e-12) { const ny = y * cx - z * sx; const nz = y * sx + z * cx; y = ny; z = nz; }
            if (Math.abs(ry) > 1e-12) { const nx = x * cy + z * sy; const nz = -x * sy + z * cy; x = nx; z = nz; }
            if (Math.abs(rz) > 1e-12) { const nx = x * cz - y * sz; const ny = x * sz + y * cz; x = nx; y = ny; }
            if (hasPivot) { x += px; y += py; z += pz; }
          }
          if (hasTr) { x += tx; y += ty; z += tz; }
          return [x, y, z];
        };
        const applyToSolid = (solid) => {
          let ps = solid;
          if (hasRot) {
            if (hasPivot) ps = ps.translate(-px, -py, -pz);
            if (Math.abs(rx) > 1e-12) ps = ps.rotateX(rx);
            if (Math.abs(ry) > 1e-12) ps = ps.rotateY(ry);
            if (Math.abs(rz) > 1e-12) ps = ps.rotateZ(rz);
            if (hasPivot) ps = ps.translate(px, py, pz);
          }
          if (hasTr) ps = ps.translate(tx, ty, tz);
          return ps;
        };
        return { xformPt, applyToSolid, moved };
      };
      const baseCenterByPart = new Map();
      const entryIndexByName = new Map();
      for (let i = 0; i < activeEntries.length; i++) {
        const b = partReports[i].bbox;
        const bc = [(b.min[0] + b.max[0]) * 0.5, (b.min[1] + b.max[1]) * 0.5, (b.min[2] + b.max[2]) * 0.5];
        baseCenterByPart.set(activeEntries[i].solid.name, bc);
        entryIndexByName.set(activeEntries[i].solid.name, i);
      }
      const resolveAnchor = makeResolveAnchor(baseCenterByPart);
      const applyLinkageXform = (solid, A0, B0, A1, B1, mat9, u1, endMode, offsetA, offsetB) => {
        let pivot0, pivot1;
        if (endMode === 'b') {
          pivot0 = B0;
          pivot1 = [B1[0] - offsetB * u1[0], B1[1] - offsetB * u1[1], B1[2] - offsetB * u1[2]];
        } else if (endMode === 'mid') {
          pivot0 = [(A0[0] + B0[0]) * 0.5, (A0[1] + B0[1]) * 0.5, (A0[2] + B0[2]) * 0.5];
          pivot1 = [(A1[0] + B1[0]) * 0.5, (A1[1] + B1[1]) * 0.5, (A1[2] + B1[2]) * 0.5];
        } else {
          pivot0 = A0;
          pivot1 = [A1[0] + offsetA * u1[0], A1[1] + offsetA * u1[1], A1[2] + offsetA * u1[2]];
        }
        return solid
          .translate(-pivot0[0], -pivot0[1], -pivot0[2])
          .transform3x3(mat9)
          .translate(pivot1[0], pivot1[1], pivot1[2]);
      };
      const resolvePartT = (ov, t, poseStages) => {
        if (Array.isArray(ov?.tRange) && ov.tRange.length >= 2) {
          const t0 = Number(ov.tRange[0]);
          const t1 = Number(ov.tRange[1]);
          if (Number.isFinite(t0) && Number.isFinite(t1)) {
            return Math.max(0, Math.min(1, (t - t0) / Math.max(1e-9, t1 - t0)));
          }
        }
        if (ov?.stage !== undefined && ov?.stage !== null) {
          const k = Number(ov.stage);
          const nRaw = ov.stages !== undefined ? ov.stages : poseStages;
          const N = Number.isFinite(Number(nRaw)) && Number(nRaw) >= 1 ? Number(nRaw) : 2;
          if (Number.isFinite(k)) {
            const t0 = (k - 1) / N;
            const t1 = k / N;
            return Math.max(0, Math.min(1, (t - t0) / Math.max(1e-9, t1 - t0)));
          }
        }
        return t;
      };
      const evalPoseAt = (partOverrides, t, poseStages) => {
        const rodPartNames = new Set();
        const pass2Names = new Set();
        const hiddenIdx = new Set();
        for (let i = 0; i < activeEntries.length; i++) {
          const e = activeEntries[i];
          const ov = partOverrides[e.solid.name];
          if (!ov || typeof ov !== 'object') continue;
          if (ov.visible === false || ov.hidden === true) {
            hiddenIdx.add(i);
            continue;
          }
          const tb = ov.trackBetween;
          if (tb && typeof tb === 'object') {
            pass2Names.add(e.solid.name);
            if (typeof tb.rodPart === 'string' && tb.rodPart) {
              rodPartNames.add(tb.rodPart);
            }
          }
        }
        const slots = new Array(activeEntries.length).fill(null);
        const xformPtByPart = new Map();
        const rigidXfByPart = new Map();
        const sleevePairs = new Set();
        const linkSamples = [];

        // Pass 1: collect rigid part indices and topologically sort parent-child chains.
        const pass1Idx = [];
        const pass1Set = new Set();
        for (let i = 0; i < activeEntries.length; i++) {
          const name = activeEntries[i].solid.name;
          if (hiddenIdx.has(i) || pass2Names.has(name) || rodPartNames.has(name)) {
            xformPtByPart.set(name, identityPt);
            continue;
          }
          pass1Idx.push(i);
          pass1Set.add(i);
        }

        const visitState = new Uint8Array(activeEntries.length); // 0=unvisited, 1=visiting, 2=visited
        const topoOrder = [];
        const visit = (idx) => {
          if (visitState[idx] === 2) return;
          const name = activeEntries[idx].solid.name;
          visitState[idx] = 1;
          const ov = partOverrides[name];
          if (ov && typeof ov === 'object' && typeof ov.parent === 'string' && ov.parent) {
            const pName = ov.parent;
            if (!entryIndexByName.has(pName)) {
              const avail = [...entryIndexByName.keys()];
              throw new Error(`Pose part "${name}" references missing parent "${pName}". Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`);
            }
            const pIdx = entryIndexByName.get(pName);
            if (pass2Names.has(pName) || rodPartNames.has(pName)) {
              throw new Error(`Pose part "${name}" cannot parent to trackBetween linkage or rodPart "${pName}".`);
            }
            if (pass1Set.has(pIdx)) {
              if (visitState[pIdx] === 1) {
                throw new Error(`Cycle detected in pose parent hierarchy involving "${name}" -> "${pName}".`);
              }
              if (visitState[pIdx] === 0) visit(pIdx);
            }
          }
          visitState[idx] = 2;
          topoOrder.push(idx);
        };
        for (const idx of pass1Idx) visit(idx);

        // Pass 1: evaluate local rigid transforms at tLocal and compose with parent world transform.
        for (const i of topoOrder) {
          const e = activeEntries[i];
          const name = e.solid.name;
          const ov = partOverrides[name];
          const bc = baseCenterByPart.get(name) || [0, 0, 0];
          const parentName = (ov && typeof ov === 'object' && typeof ov.parent === 'string' && ov.parent) ? ov.parent : null;
          const parentRec = parentName ? rigidXfByPart.get(parentName) : null;
          let localXf = null;
          if (ov && typeof ov === 'object') {
            const tLocal = resolvePartT(ov, t, poseStages);
            localXf = makeRigidXform(ov, bc, tLocal);
          }
          const xformPt = parentRec
            ? (localXf ? (pt) => parentRec.xformPt(localXf.xformPt(pt)) : parentRec.xformPt)
            : (localXf ? localXf.xformPt : identityPt);
          const applyToSolid = parentRec
            ? (localXf ? (solid) => parentRec.applyToSolid(localXf.applyToSolid(solid)) : parentRec.applyToSolid)
            : (localXf ? localXf.applyToSolid : (solid) => solid);
          const moved = Boolean(localXf?.moved || parentRec?.moved);
          const xfRec = { xformPt, applyToSolid, moved };
          rigidXfByPart.set(name, xfRec);
          xformPtByPart.set(name, xformPt);
          slots[i] = { solid: applyToSolid(e.solid), role: e.role, allowOverlap: e.allowOverlap, moved };
        }

        // Pass 2: trackBetween linkages and their telescoping rodPart companions.
        for (let i = 0; i < activeEntries.length; i++) {
          const e = activeEntries[i];
          const name = e.solid.name;
          const ov = partOverrides[name];
          if (!ov || typeof ov !== 'object') continue;
          if (ov.visible === false || ov.hidden === true) continue;
          const tb = ov.trackBetween;
          if (!tb || typeof tb !== 'object') continue;

          const { p0: A0, pt: A1 } = resolveAnchor(tb.a, xformPtByPart);
          const { p0: B0, pt: B1 } = resolveAnchor(tb.b, xformPtByPart);
          const v0x = B0[0] - A0[0], v0y = B0[1] - A0[1], v0z = B0[2] - A0[2];
          const v1x = B1[0] - A1[0], v1y = B1[1] - A1[1], v1z = B1[2] - A1[2];
          const L0 = Math.hypot(v0x, v0y, v0z);
          const L1 = Math.hypot(v1x, v1y, v1z);
          const u0 = L0 > 1e-9 ? [v0x / L0, v0y / L0, v0z / L0] : [1, 0, 0];
          const u1 = L1 > 1e-9 ? [v1x / L1, v1y / L1, v1z / L1] : u0;
          const R = (L0 > 1e-9 && L1 > 1e-9) ? rodriguesMat(u0, u1) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
          const mode = tb.mode === 'stretch' ? 'stretch' : 'rigid';
          const anchorEnd = tb.anchorEnd === 'b' ? 'b' : (tb.anchorEnd === 'mid' ? 'mid' : 'a');
          const offsetA = (tb.offsetA !== undefined && tb.offsetA !== null && tb.offsetA !== '')
            ? parseLengthMm(tb.offsetA, 0)
            : 0;
          const offsetB = (tb.offsetB !== undefined && tb.offsetB !== null && tb.offsetB !== '')
            ? parseLengthMm(tb.offsetB, 0)
            : 0;
          let mat9 = R;
          if (mode === 'stretch' && L0 > 1e-9 && L1 > 1e-9) {
            const s = L1 / L0;
            const k = s - 1;
            const S = [
              1 + k * u1[0] * u1[0], k * u1[0] * u1[1], k * u1[0] * u1[2],
              k * u1[1] * u1[0], 1 + k * u1[1] * u1[1], k * u1[1] * u1[2],
              k * u1[2] * u1[0], k * u1[2] * u1[1], 1 + k * u1[2] * u1[2],
            ];
            mat9 = mulMat3(S, R);
          }
          const linkMoved = Math.hypot(A1[0] - A0[0], A1[1] - A0[1], A1[2] - A0[2]) > 1e-6
            || Math.hypot(B1[0] - B0[0], B1[1] - B0[1], B1[2] - B0[2]) > 1e-6;
          slots[i] = {
            solid: applyLinkageXform(e.solid, A0, B0, A1, B1, mat9, u1, anchorEnd, offsetA, offsetB),
            role: e.role,
            allowOverlap: e.allowOverlap,
            moved: linkMoved,
          };

          const rodName = (typeof tb.rodPart === 'string' && tb.rodPart) ? tb.rodPart : null;
          if (rodName && entryIndexByName.has(rodName)) {
            const rodIdx = entryIndexByName.get(rodName);
            const rodEntry = activeEntries[rodIdx];
            const rodOv = partOverrides[rodName];
            const rodHidden = rodOv && typeof rodOv === 'object' && (rodOv.visible === false || rodOv.hidden === true);
            if (!rodHidden) {
              const rodMat9 = mode === 'stretch' ? R : mat9;
              slots[rodIdx] = {
                solid: applyLinkageXform(rodEntry.solid, A0, B0, A1, B1, rodMat9, u1, 'b', offsetA, offsetB),
                role: rodEntry.role,
                allowOverlap: rodEntry.allowOverlap,
                moved: linkMoved,
              };
              sleevePairs.add(pairKey(name, rodName));
            }
          }

          const parseOptLen = (v) => {
            if (v === undefined || v === null || v === '') return null;
            if (typeof v === 'number' && !Number.isFinite(v)) return null;
            const n = parseLengthMm(v, null);
            return Number.isFinite(n) ? n : null;
          };
          linkSamples.push({
            part: name,
            rodPart: rodName,
            mode,
            anchorEnd,
            L0,
            L1,
            minLen: parseOptLen(tb.minLen),
            maxLen: parseOptLen(tb.maxLen),
            t,
          });
        }

        const posedEntries = [];
        const posedSolids = [];
        for (let i = 0; i < slots.length; i++) {
          if (!slots[i]) continue;
          posedEntries.push(slots[i]);
          posedSolids.push(slots[i].solid);
        }
        return { posedEntries, posedSolids, sleevePairs, linkSamples };
      };

      const poses = {};
      const poseSummary = {};
      let poseInterferences = 0;
      let totalSweepInterferences = 0;
      let totalStrokeViolations = 0;
      let anyStrokeViolation = false;
      if (posesSpec && typeof posesSpec === 'object' && Object.keys(posesSpec).length > 0) {
        for (const [poseName, rawPoseCfg] of Object.entries(posesSpec)) {
          if (!rawPoseCfg || typeof rawPoseCfg !== 'object') continue;
          const rawSteps = rawPoseCfg.sweepSteps !== undefined ? rawPoseCfg.sweepSteps : posesOpts.sweepSteps;
          const stepsNum = Number(rawSteps);
          const steps = Number.isFinite(stepsNum) ? Math.max(0, Math.min(24, Math.floor(stepsNum))) : 0;
          const poseStages = rawPoseCfg.stages;
          const partOverrides = (rawPoseCfg.transforms && typeof rawPoseCfg.transforms === 'object' && !Array.isArray(rawPoseCfg.transforms))
            ? rawPoseCfg.transforms
            : Object.fromEntries(Object.entries(rawPoseCfg).filter(([k]) => k !== 'sweepSteps' && k !== 'transforms' && k !== 'stages'));

          const sweepMap = new Map();
          const linkStatsMap = new Map();
          const strokeViolMap = new Map();
          const recordLinkSamples = (samples, isEnd) => {
            for (const ls of samples) {
              let rec = linkStatsMap.get(ls.part);
              if (!rec) {
                rec = {
                  part: ls.part,
                  ...(ls.rodPart ? { rodPart: ls.rodPart } : {}),
                  mode: ls.mode,
                  anchorEnd: ls.anchorEnd,
                  baseLenMm: Number(ls.L0.toFixed(2)),
                  endLenMm: Number(ls.L1.toFixed(2)),
                  minObservedMm: ls.L1,
                  maxObservedMm: ls.L1,
                  ...(ls.minLen !== null ? { minLenMm: ls.minLen } : {}),
                  ...(ls.maxLen !== null ? { maxLenMm: ls.maxLen } : {}),
                };
                linkStatsMap.set(ls.part, rec);
              } else {
                if (ls.L1 < rec.minObservedMm) rec.minObservedMm = ls.L1;
                if (ls.L1 > rec.maxObservedMm) rec.maxObservedMm = ls.L1;
                if (isEnd) rec.endLenMm = Number(ls.L1.toFixed(2));
              }
              if (ls.minLen !== null && ls.L1 < ls.minLen - 1e-6) {
                const vk = `${ls.part}\0bottom_out`;
                const prev = strokeViolMap.get(vk);
                if (!prev || ls.L1 < prev.rawLen) {
                  strokeViolMap.set(vk, {
                    part: ls.part,
                    ...(ls.rodPart ? { rodPart: ls.rodPart } : {}),
                    kind: 'bottom_out',
                    actualLen: Number(ls.L1.toFixed(2)),
                    limitLen: ls.minLen,
                    atT: Number(ls.t.toFixed(3)),
                    rawLen: ls.L1,
                  });
                }
              }
              if (ls.maxLen !== null && ls.L1 > ls.maxLen + 1e-6) {
                const vk = `${ls.part}\0over_stroke`;
                const prev = strokeViolMap.get(vk);
                if (!prev || ls.L1 > prev.rawLen) {
                  strokeViolMap.set(vk, {
                    part: ls.part,
                    ...(ls.rodPart ? { rodPart: ls.rodPart } : {}),
                    kind: 'over_stroke',
                    actualLen: Number(ls.L1.toFixed(2)),
                    limitLen: ls.maxLen,
                    atT: Number(ls.t.toFixed(3)),
                    rawLen: ls.L1,
                  });
                }
              }
            }
          };

          if (steps >= 2) {
            for (let k = 1; k < steps; k++) {
              const t = k / steps;
              const stepRes = evalPoseAt(partOverrides, t, poseStages);
              recordLinkSamples(stepRes.linkSamples, false);
              const se = stepRes.posedEntries;
              for (let i = 0; i < se.length; i++) {
                if (se[i].allowOverlap) continue;
                for (let j = i + 1; j < se.length; j++) {
                  if (se[j].allowOverlap) continue;
                  if (!se[i].moved && !se[j].moved) continue;
                  if (se[i].role === 'keepout' && se[j].role === 'keepout') continue;
                  const pk = pairKey(se[i].solid.name, se[j].solid.name);
                  if (stepRes.sleevePairs.has(pk)) continue;
                  const hit = se[i].solid.intersects(se[j].solid, interferenceTolMm);
                  if (hit.collides) {
                    const pen = Number(hit.maxPenetration ?? 0) || 0;
                    const rec = sweepMap.get(pk);
                    if (!rec) {
                      sweepMap.set(pk, {
                        partA: se[i].solid.name,
                        partB: se[j].solid.name,
                        firstT: Number(t.toFixed(3)),
                        worstT: Number(t.toFixed(3)),
                        maxPenetration: pen,
                        hitSteps: 1,
                        samplePoint: hit.samplePoint,
                      });
                    } else {
                      rec.hitSteps += 1;
                      if (pen > rec.maxPenetration || (pen === rec.maxPenetration && hit.contained)) {
                        rec.maxPenetration = pen;
                        rec.worstT = Number(t.toFixed(3));
                        rec.samplePoint = hit.samplePoint;
                      }
                    }
                  }
                }
              }
            }
          }

          const endRes = evalPoseAt(partOverrides, 1, poseStages);
          recordLinkSamples(endRes.linkSamples, true);
          const posedEntries = endRes.posedEntries;
          const posedSolids = endRes.posedSolids;

          const pInts = [];
          for (let i = 0; i < posedEntries.length; i++) {
            if (posedEntries[i].allowOverlap) continue;
            for (let j = i + 1; j < posedEntries.length; j++) {
              if (posedEntries[j].allowOverlap) continue;
              if (posedEntries[i].role === 'keepout' && posedEntries[j].role === 'keepout') continue;
              const pk = pairKey(posedEntries[i].solid.name, posedEntries[j].solid.name);
              if (endRes.sleevePairs.has(pk)) continue;
              const hit = posedEntries[i].solid.intersects(posedEntries[j].solid, interferenceTolMm);
              if (hit.collides) {
                pInts.push({
                  partA: posedEntries[i].solid.name,
                  partB: posedEntries[j].solid.name,
                  intersectingTris: hit.intersectingTris,
                  contained: hit.contained,
                  samplePoint: hit.samplePoint,
                  maxPenetration: hit.maxPenetration,
                });
              }
            }
          }

          let pMinX = Infinity, pMinY = Infinity, pMinZ = Infinity;
          let pMaxX = -Infinity, pMaxY = -Infinity, pMaxZ = -Infinity;
          let nkPMinX = Infinity, nkPMinY = Infinity, nkPMinZ = Infinity;
          let nkPMaxX = -Infinity, nkPMaxY = -Infinity, nkPMaxZ = -Infinity;
          let nkPCount = 0;
          for (const pe of posedEntries) {
            const b = pe.solid.bbox();
            if (b.min[0] < pMinX) pMinX = b.min[0]; if (b.max[0] > pMaxX) pMaxX = b.max[0];
            if (b.min[1] < pMinY) pMinY = b.min[1]; if (b.max[1] > pMaxY) pMaxY = b.max[1];
            if (b.min[2] < pMinZ) pMinZ = b.min[2]; if (b.max[2] > pMaxZ) pMaxZ = b.max[2];
            if (pe.role !== 'keepout') {
              nkPCount++;
              if (b.min[0] < nkPMinX) nkPMinX = b.min[0]; if (b.max[0] > nkPMaxX) nkPMaxX = b.max[0];
              if (b.min[1] < nkPMinY) nkPMinY = b.min[1]; if (b.max[1] > nkPMaxY) nkPMaxY = b.max[1];
              if (b.min[2] < nkPMinZ) nkPMinZ = b.min[2]; if (b.max[2] > nkPMaxZ) nkPMaxZ = b.max[2];
            }
          }
          const sizeMm = nkPCount > 0 && Number.isFinite(nkPMinX)
            ? [nkPMaxX - nkPMinX, nkPMaxY - nkPMinY, nkPMaxZ - nkPMinZ]
            : (posedSolids.length > 0 && Number.isFinite(pMinX)
              ? [pMaxX - pMinX, pMaxY - pMinY, pMaxZ - pMinZ]
              : [0, 0, 0]);
          const poseDims = posedSolids.length > 0
            ? `${fmtDim(sizeMm[0])} × ${fmtDim(sizeMm[1])} × ${fmtDim(sizeMm[2])}`
            : '0 × 0 × 0';

          const sweepPairs = [...sweepMap.values()];
          const linkages = [...linkStatsMap.values()].map((rec) => ({
            ...rec,
            minObservedMm: Number(rec.minObservedMm.toFixed(2)),
            maxObservedMm: Number(rec.maxObservedMm.toFixed(2)),
          }));
          const strokeViolations = [...strokeViolMap.values()].map(({ rawLen: _rawLen, ...rest }) => rest);

          const poseOk = pInts.length === 0 && sweepPairs.length === 0 && strokeViolations.length === 0;
          const basePoseMeta = {
            ok: poseOk,
            interferenceCount: pInts.length,
            interferences: pInts,
            dimensionsMm: poseDims,
            sizeMm,
            ...(steps >= 2 ? {
              sweepSteps: steps,
              sweepInterferenceCount: sweepPairs.length,
              sweepInterferences: sweepPairs,
            } : {}),
            ...(linkages.length > 0 ? { linkages } : {}),
            ...(strokeViolations.length > 0 ? { strokeViolations } : {}),
          };
          poses[poseName] = { ...basePoseMeta, parts: posedSolids };
          poseSummary[poseName] = basePoseMeta;
          poseInterferences += pInts.length + sweepPairs.length;
          totalSweepInterferences += sweepPairs.length;
          totalStrokeViolations += strokeViolations.length;
          if (strokeViolations.length > 0) anyStrokeViolation = true;

          if (pInts.length > 0) {
            for (const pi of pInts) {
              warnings.push(`Pose "${poseName}": parts "${pi.partA}" and "${pi.partB}" interfere (${pi.contained ? 'contained' : `${pi.intersectingTris} crossing tri pairs`}).`);
            }
            hints.push(`Adjust pivot, rotate, translate, or part clearance in pose "${poseName}" (or set allowOverlap: true for intentional contact).`);
          }
          if (sweepPairs.length > 0) {
            for (const sw of sweepPairs) {
              warnings.push(`Pose "${poseName}": swept collision between "${sw.partA}" and "${sw.partB}" (firstT=${sw.firstT}, worstT=${sw.worstT}, maxPen=${Number(sw.maxPenetration).toFixed(2)} mm, ${sw.hitSteps} step(s)).`);
            }
            hints.push(`Clear mid-travel interference in pose "${poseName}" by adjusting pivot, path, clearance, or staging motion.`);
          }
          if (strokeViolations.length > 0) {
            for (const sv of strokeViolations) {
              warnings.push(`Pose "${poseName}": linkage "${sv.part}"${sv.rodPart ? ` (rod "${sv.rodPart}")` : ''} ${sv.kind} at t=${sv.atT} (len=${sv.actualLen} mm vs limit=${sv.limitLen} mm).`);
            }
            hints.push(`Adjust anchor locations, travel angle, or minLen/maxLen stroke limits in pose "${poseName}".`);
          }
        }
      }
      const poseCount = Object.keys(poses).length;

      const cutList = cutSpec ? forge.optimizeCutList(cutSpec.items, cutSpec.stockLen, cutSpec.kerf, cutSpec.opts) : null;
      const sheetNest = (polyNestSpec && typeof forge.nestPolygons === 'function')
        ? forge.nestPolygons(polyNestSpec.items, polyNestSpec.sheetW, polyNestSpec.sheetH, polyNestSpec.opts)
        : (sheetSpec ? forge.nestSheets(sheetSpec.items, sheetSpec.sheetW, sheetSpec.sheetH, sheetSpec.opts) : null);
      const balance = balSpec ? forge.analyzeTrailerBalance(balSpec.components, balSpec.hitchX, balSpec.axleX) : null;
      if (balance && !balance.inSafeBand) {
        warnings.push(`Trailer tongue weight ${balance.tongueWeightPct.toFixed(1)}% is outside the 10-15% safe towing band.`);
        hints.push('Shift axle position rearward to raise tongue weight, or forward to lower tongue weight.');
      }

      const hasBounds = Number.isFinite(minX);
      const sx = hasBounds ? maxX - minX : 0;
      const sy = hasBounds ? maxY - minY : 0;
      const sz = hasBounds ? maxZ - minZ : 0;
      const maxDim = Math.max(sx, sy, sz, 50);
      const boundRadius = hasBounds ? 0.5 * Math.hypot(sx, sy, sz) : 50;
      const fitDist = Math.max(maxDim * 1.65, (boundRadius / Math.sin((21 * Math.PI) / 180)) * 1.08);
      const camera = {
        yaw: 0.68,
        pitch: 0.42,
        dist: fitDist,
        target: hasBounds ? [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5] : [0, 0, 0],
      };

      let stability = null;
      if (stabSpec) {
        let totalMassKg = cgMassKg;
        let sumMx = cgSumMx;
        let sumMy = cgSumMy;
        let sumMz = cgSumMz;
        const loads = Array.isArray(stabSpec.loads) ? stabSpec.loads : [];
        for (const ld of loads) {
          if (!ld || typeof ld !== 'object') continue;
          const mKg = Number(ld.massKg ?? ld.mass ?? 0);
          if (!Number.isFinite(mKg) || mKg <= 0 || !Array.isArray(ld.pos) || ld.pos.length < 3) continue;
          totalMassKg += mKg;
          sumMx += mKg * (Number(ld.pos[0]) || 0);
          sumMy += mKg * (Number(ld.pos[1]) || 0);
          sumMz += mKg * (Number(ld.pos[2]) || 0);
        }
        const cgMmRaw = totalMassKg > 1e-12 ? [sumMx / totalMassKg, sumMy / totalMassKg, sumMz / totalMassKg] : [0, 0, 0];
        const floorMinY = nkEnvCount > 0 && Number.isFinite(nkMinY) ? nkMinY : 0;
        const floorPts = [];
        for (const e of activeEntries) {
          if (e.role === 'keepout') continue;
          const v = e.solid.verts;
          for (let vi = 0; vi < v.length; vi += 3) {
            if (v[vi + 1] <= floorMinY + 2.5) {
              floorPts.push([v[vi], v[vi + 2]]);
            }
          }
        }
        let hull = _asConvexHull2D(floorPts);
        if (hull.length < 3 && nkEnvCount > 0 && Number.isFinite(nkMinX)) {
          hull = _asConvexHull2D([
            [nkMinX, nkMinZ],
            [nkMaxX, nkMinZ],
            [nkMaxX, nkMaxZ],
            [nkMinX, nkMaxZ],
          ]);
        }
        const rawDirs = (Array.isArray(stabSpec.directions) && stabSpec.directions.length > 0)
          ? stabSpec.directions
          : [[1, 0], [-1, 0], [0, 1], [0, -1]];
        const tippingForceN = Math.max(0, Number(stabSpec.tippingForceN ?? 0) || 0);
        const minTippingSFTarget = Number.isFinite(Number(stabSpec.minTippingSF)) ? Number(stabSpec.minTippingSF) : 1.5;
        const heightYMm = Number.isFinite(Number(stabSpec.heightY))
          ? Number(stabSpec.heightY)
          : (nkEnvCount > 0 && Number.isFinite(nkMaxY) ? nkMaxY : floorMinY);
        const leverMm = Math.max(1, heightYMm - floorMinY);
        const cases = [];
        let minTippingSF = hull.length > 0 ? Infinity : 0;
        let governingDirection = [1, 0];
        for (const rawDir of rawDirs) {
          if (!Array.isArray(rawDir) || rawDir.length < 2) continue;
          const rx = Number(rawDir[0]) || 0;
          const rz = Number(rawDir[1]) || 0;
          const dLen = Math.hypot(rx, rz);
          if (dLen < 1e-9) continue;
          const dx = rx / dLen;
          const dz = rz / dLen;
          if (hull.length === 0) continue;
          let maxDot = -Infinity;
          for (const hv of hull) {
            const dot = hv[0] * dx + hv[1] * dz;
            if (dot > maxDot) maxDot = dot;
          }
          const dEdge = maxDot - (cgMmRaw[0] * dx + cgMmRaw[2] * dz);
          const restoring = totalMassKg * 9.81 * Math.max(0, dEdge);
          const overturning = tippingForceN * leverMm;
          const sf = dEdge < 0 ? 0 : (overturning > 1e-9 ? restoring / overturning : 999);
          const dirOut = [Number(dx.toFixed(3)), Number(dz.toFixed(3))];
          cases.push({
            direction: dirOut,
            edgeDistMm: Number(dEdge.toFixed(2)),
            restoringMomentNmm: Number(restoring.toFixed(1)),
            overturningMomentNmm: Number(overturning.toFixed(1)),
            tippingSF: Number(sf.toFixed(2)),
          });
          if (sf < minTippingSF) {
            minTippingSF = sf;
            governingDirection = dirOut;
          }
        }
        if (!Number.isFinite(minTippingSF)) minTippingSF = 0;
        const stabOk = minTippingSF >= minTippingSFTarget;
        stability = {
          ok: stabOk,
          totalMassKg: Number(totalMassKg.toFixed(3)),
          cgMm: [r1(cgMmRaw[0]), r1(cgMmRaw[1]), r1(cgMmRaw[2])],
          supportPolygonXZ: hull.map(([hx, hz]) => [r1(hx), r1(hz)]),
          minTippingSF: Number(minTippingSF.toFixed(2)),
          governingDirection,
          minTippingSFTarget,
          tippingForceN,
          heightYMm: r1(heightYMm),
          cases,
        };
        if (!stabOk) {
          warnings.push(`Stability tipping SF ${minTippingSF.toFixed(2)} below target ${minTippingSFTarget} (dir=[${governingDirection.join(', ')}]).`);
          hints.push('Widen the floor footprint, lower the center of gravity, add ballast, or reduce lateral tipping force height.');
        }
      }

      const dfm = (domain === '3d_print' || thresholds.checkOverhang)
        ? {
            mode: 'overhang',
            maxAllowedDeg: maxOverhangDeg,
            flaggedTris: flaggedOverhangTris,
            severeTris: severeOverhangTris,
            worstAngleDeg: Number(worstOverhangDeg.toFixed(1)),
            ...(overhangByPart.length > 0 ? { byPart: overhangByPart } : {}),
            ...(printOrientedSummary ? { printOrientedSummary } : {}),
          }
        : (domain === 'cast_cement' || thresholds.checkDraft)
          ? {
              mode: 'mold_draft',
              minDraftReqDeg: minDraftDeg,
              minFoundDeg: Number(minDraftFoundDeg.toFixed(1)),
              undercutTris,
              shallowDraftTris,
            }
          : null;

      const useExBounds = exEnvCount > 0 && Number.isFinite(exMinX);
      const useNkBounds = !useExBounds && nkEnvCount > 0 && Number.isFinite(nkMinX);
      const msx = useExBounds ? (exMaxX - exMinX) : (useNkBounds ? (nkMaxX - nkMinX) : sx);
      const msy = useExBounds ? (exMaxY - exMinY) : (useNkBounds ? (nkMaxY - nkMinY) : sy);
      const msz = useExBounds ? (exMaxZ - exMinZ) : (useNkBounds ? (nkMaxZ - nkMinZ) : sz);
      const envelopeMm = activeEntries.length === 0 ? [0, 0, 0] : [msx, msy, msz];
      const metrics = {
        dimensionsMm: activeEntries.length === 0 ? '0 × 0 × 0' : `${fmtDim(msx)} × ${fmtDim(msy)} × ${fmtDim(msz)}`,
        partCount: activeEntries.length,
        totalTris,
        volumeCm3: Number(((exEnvCount > 0 ? exportableVolMm3 : (nkEnvCount > 0 ? nonKeepoutVolMm3 : 0)) / 1000).toFixed(2)),
        watertight: allManifold,
        openEdges,
        nonManifoldEdges,
      };
      if (domain === '3d_print' && exportableVolMm3 > 0) {
        metrics.estimatedMassG = Number(exportableMassG.toFixed(1));
      }
      if (fea?.ok) {
        metrics.maxVmStressMpa = Number(fea.summary.maxVmStress.toFixed(2));
        metrics.safetyFactor = Number(fea.summary.minSafetyFactor.toFixed(2));
        metrics.maxDeflectionMm = Number(fea.summary.maxDisp.toFixed(2));
        if (Number.isFinite(fea.summary.minBucklingSF)) {
          metrics.minBucklingSF = Number(fea.summary.minBucklingSF.toFixed(2));
        }
      }
      if (feaJoints && Number.isFinite(feaJoints.summary.minJointSF)) {
        metrics.minJointSF = Number(feaJoints.summary.minJointSF.toFixed(2));
      }
      if (balance) {
        metrics.tongueWeightPct = Number(balance.tongueWeightPct.toFixed(1));
        metrics.hitchLoadKg = Number(balance.hitchLoadKg.toFixed(1));
        metrics.axleLoadKg = Number(balance.axleLoadKg.toFixed(1));
      }
      if (stability) {
        metrics.minTippingSF = stability.minTippingSF;
      }
      if (cutList) {
        metrics.sticksNeeded = cutList.sticksUsed;
        metrics.cutWastePct = Number(cutList.wastePct.toFixed(2));
      }
      if (sheetNest) {
        metrics.sheetsNeeded = sheetNest.sheetsUsed;
        metrics.sheetWastePct = Number(sheetNest.wastePct.toFixed(2));
      }
      if (poseCount > 0) {
        metrics.poseCount = poseCount;
        metrics.poseInterferences = poseInterferences;
        metrics.sweepInterferences = totalSweepInterferences;
        if (anyStrokeViolation) metrics.strokeViolationCount = totalStrokeViolations;
      }

      const ok = allManifold
        && detachedParts.length === 0
        && (!thresholds.strictInterference || (interferences.length === 0 && poseInterferences === 0 && !anyStrokeViolation))
        && (!fea || (fea.ok && !feaZeroLoadError && fea.summary.minSafetyFactor >= minSF && (!Number.isFinite(fea.summary.minBucklingSF) || fea.summary.minBucklingSF >= minBucklingSF)))
        && (!feaJoints || feaJoints.summary.minJointSF >= minJointSF)
        && (!balance || balance.inSafeBand)
        && (!stability || stability.ok);

      const report = {
        ok,
        domain,
        title,
        defaultMode: fea?.ok ? 'fea' : (domain === 'cast_cement' ? 'mold_draft' : 'pbr'),
        parts: partsWithDfm,
        exportParts,
        partReports,
        partsSummary,
        detachedParts,
        interferences,
        ...(poseCount > 0 ? { poses, poseSummary } : {}),
        envelopeMm,
        metrics,
        dfm,
        fea,
        feaHotspots,
        feaBuckling,
        feaJoints,
        feaEnvelopes,
        feaWarnings,
        feaConfig,
        balance,
        ...(stability ? { stability } : {}),
        cutList,
        sheetNest,
        bom: bomItems,
        warnings,
        hints,
        camera,
        toJSON() {
          return {
            ok: report.ok,
            domain: report.domain,
            title: report.title,
            envelopeMm: report.envelopeMm,
            metrics: report.metrics,
            partsSummary: report.partsSummary,
            detachedParts: report.detachedParts,
            interferences: report.interferences,
            ...(report.poseSummary ? { poseSummary: report.poseSummary } : {}),
            dfm: report.dfm,
            feaOk: fea ? fea.ok : null,
            feaDiagnostic: fea && !fea.ok ? fea.diagnostic : null,
            feaSummary: fea?.ok ? fea.summary : null,
            feaHotspots: report.feaHotspots,
            feaBuckling: report.feaBuckling ? { summary: report.feaBuckling.summary, hotspots: report.feaBuckling.hotspots } : null,
            feaJoints: report.feaJoints,
            feaEnvelopes: report.feaEnvelopes ? { summary: report.feaEnvelopes.summary, governingStressCombo: report.feaEnvelopes.governingStressCombo, governingDispCombo: report.feaEnvelopes.governingDispCombo, governingBucklingCombo: report.feaEnvelopes.governingBucklingCombo, combos: report.feaEnvelopes.combos } : null,
            feaWarnings: report.feaWarnings,
            feaConfig: report.feaConfig,
            balance: report.balance,
            ...(report.stability ? { stability: report.stability } : {}),
            cutListSummary: report.cutList
              ? {
                  stockLen: report.cutList.stockLen,
                  kerf: report.cutList.kerf,
                  ...(Number(report.cutList.endTrim) > 0 ? { endTrim: report.cutList.endTrim } : {}),
                  sticksUsed: report.cutList.sticksUsed,
                  wastePct: Number(report.cutList.wastePct.toFixed(2)),
                }
              : null,
            cutListSticks: report.cutList
              ? report.cutList.sticks.map((st) => ({
                  stick: st.stick,
                  ...(st.section ? { section: st.section } : {}),
                  stockLen: st.stockLen,
                  rem: Number(st.rem.toFixed(1)),
                  cuts: st.cuts.map((c) => ({ label: c.label, length: c.length, miterStart: c.miterStart || 0, miterEnd: c.miterEnd || 0 })),
                }))
              : null,
            ...(report.cutListsBySection ? {
              cutListsBySection: Object.fromEntries(
                Object.entries(report.cutListsBySection).map(([sec, cl]) => [
                  sec,
                  {
                    sticksUsed: cl.sticksUsed,
                    wastePct: Number(cl.wastePct.toFixed(2)),
                    stockLen: cl.stockLen,
                    kerf: cl.kerf,
                  },
                ]),
              ),
            } : {}),
            sheetNestSummary: report.sheetNest
              ? { sheetW: report.sheetNest.sheetW, sheetH: report.sheetNest.sheetH, kerf: report.sheetNest.kerf, margin: report.sheetNest.margin, sheetsUsed: report.sheetNest.sheetsUsed, wastePct: Number(report.sheetNest.wastePct.toFixed(2)), ...(report.sheetNest.packingMode ? { packingMode: report.sheetNest.packingMode } : {}) }
              : null,
            sheetNestSheets: report.sheetNest
              ? report.sheetNest.sheets.map((sh) => ({
                  sheet: sh.sheet,
                  wastePct: Number(sh.wastePct.toFixed(2)),
                  placements: sh.placements.map((p) => ({ label: p.label, x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)), width: p.width, height: p.height, rotated: p.rotated, ...(p.rotDeg ? { rotDeg: p.rotDeg } : {}) })),
                }))
              : null,
            bom: report.bom,
            warnings: [...report.warnings],
            hints: [...report.hints],
          };
        },
        toSTL(stlOpts = {}) {
          if (!exportParts.length) return new Uint8Array(0);
          const merged = exportParts.length === 1 ? exportParts[0] : forge.Solid.merge(exportParts);
          const optsObj = stlOpts && typeof stlOpts === 'object' ? stlOpts : {};
          const zUp = optsObj.zUp !== undefined ? Boolean(optsObj.zUp) : (domain === '3d_print');
          return merged.toBinarySTL({ ...optsObj, zUp });
        },
        to3MF(mfOpts) {
          const defaultBed = {};
          if (Number.isFinite(report.metrics?.bedW) && report.metrics.bedW > 0) defaultBed.bedW = report.metrics.bedW;
          if (Number.isFinite(report.metrics?.bedD) && report.metrics.bedD > 0) defaultBed.bedD = report.metrics.bedD;
          const hasDefaultBed = Object.keys(defaultBed).length > 0;
          const arg = typeof mfOpts === 'string'
            ? (hasDefaultBed ? { title: mfOpts, ...defaultBed } : mfOpts)
            : (mfOpts && typeof mfOpts === 'object'
              ? { title, ...defaultBed, ...mfOpts }
              : (hasDefaultBed ? { title, ...defaultBed } : title));
          const partsToExport = report.printParts?.length ? report.printParts : exportParts;
          return export3MF(partsToExport, arg, forge.render);
        },
        toGLB(glbOpts = {}) {
          const optsObj = glbOpts && typeof glbOpts === 'object' ? glbOpts : {};
          return exportGLB(report, { title, ...optsObj });
        },
        toSceneManifest(manifestOpts = {}) {
          const optsObj = manifestOpts && typeof manifestOpts === 'object' ? manifestOpts : {};
          return buildSceneManifest(report, { title, ...optsObj });
        },
        toBlueprintSVG(svgOpts = {}) {
          return renderBlueprintSVG(report, svgOpts, forge.render);
        },
        toBlueprintPNG(pngOpts = {}) {
          return renderBlueprintPNG(report, pngOpts, forge.render);
        },
        toPoseComparePNG(pcOpts = {}) {
          return forge.renderPoseComparePNG(report, pcOpts);
        },
        toSheetNestSVG(snOpts = {}) {
          if (!sheetNest) return '';
          return typeof sheetNest.toSVG === 'function' ? sheetNest.toSVG(snOpts) : renderSheetNestSVG(sheetNest, snOpts);
        },
        toCutListSVG(clOpts = {}) {
          let cl = (report.cutList && Array.isArray(report.cutList.sticks) && report.cutList.sticks.length > 0)
            ? report.cutList
            : null;
          if (!cl && report.cutListsBySection && typeof report.cutListsBySection === 'object') {
            const bySecEntries = Object.entries(report.cutListsBySection)
              .filter(([, scl]) => scl && Array.isArray(scl.sticks) && scl.sticks.length > 0);
            if (bySecEntries.length > 0) {
              const sticks = [];
              let totalStockLen = 0;
              let totalUsedLen = 0;
              let maxEndTrim = 0;
              let kerfVal = Number.isFinite(Number(report.cutList?.kerf)) ? Number(report.cutList.kerf) : null;
              let firstStockLen = null;
              for (const [sec, scl] of bySecEntries) {
                if (kerfVal === null && Number.isFinite(Number(scl.kerf))) kerfVal = Number(scl.kerf);
                if (firstStockLen === null && Number.isFinite(Number(scl.stockLen))) firstStockLen = Number(scl.stockLen);
                if (Number.isFinite(Number(scl.endTrim))) maxEndTrim = Math.max(maxEndTrim, Number(scl.endTrim));
                const secStockLen = Number(scl.stockLen) || 0;
                totalStockLen += Number.isFinite(Number(scl.totalStockLen))
                  ? Number(scl.totalStockLen)
                  : scl.sticks.length * secStockLen;
                totalUsedLen += Number.isFinite(Number(scl.totalUsedLen))
                  ? Number(scl.totalUsedLen)
                  : scl.sticks.reduce((a, st) => a + (st.cuts || []).reduce((ca, c) => ca + (Number(c.length) || 0), 0), 0);
                for (const st of scl.sticks) {
                  sticks.push({
                    ...st,
                    stick: sticks.length + 1,
                    section: st.section ? String(st.section) : sec,
                  });
                }
              }
              cl = {
                sticks,
                sticksUsed: sticks.length,
                totalStockLen,
                totalUsedLen,
                wastePct: totalStockLen > 0 ? Math.max(0, ((totalStockLen - totalUsedLen) / totalStockLen) * 100) : 0,
                kerf: kerfVal ?? 3.2,
                stockLen: firstStockLen ?? (sticks[0]?.stockLen || 0),
                ...(maxEndTrim > 0 ? { endTrim: maxEndTrim } : {}),
              };
            }
          }
          if (!cl) return '';
          return renderCutListSVG(cl === report.cutList ? report : { ...report, cutList: cl }, clOpts);
        },
        toDXF(dxfOpts = {}) {
          if (!sheetNest) return '';
          return typeof sheetNest.toDXF === 'function' ? sheetNest.toDXF(dxfOpts) : exportDXF(sheetNest, dxfOpts, forge.poly);
        },
        toCutSVG(cutOpts = {}) {
          if (!sheetNest) return '';
          return typeof sheetNest.toCutSVG === 'function' ? sheetNest.toCutSVG(cutOpts) : exportCutSVG(sheetNest, cutOpts, forge.poly);
        },
        toPrintBed(pbOpts = {}) {
          const partsToPack = report.printParts?.length ? report.printParts : exportParts;
          return packForPrintBed(forge, partsToPack, pbOpts);
        },
        toShopMarkdown(mdOpts = {}) {
          return renderShopMarkdown(report, report.spec || null, mdOpts);
        },
        slice(sliceOpts = {}) {
          const partsToSlice = report.printParts?.length ? report.printParts : exportParts;
          const sr = forge.slice(partsToSlice, { title, ...sliceOpts });
          report.sliceSummary = sr;
          return sr;
        },
        toLayerSVG(layerOpts = {}) {
          const sr = report.slice(layerOpts);
          return sr.toLayerSVG({ title, ...layerOpts });
        },
        toLayerPNG(layerOpts = {}) {
          const sr = report.slice(layerOpts);
          return sr.toLayerPNG({ title, ...layerOpts });
        },
      };
      return report;
    },
  };
  return api;
}

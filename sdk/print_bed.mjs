// Zero-dependency 3D print-bed auto-orient and multi-plate packer.
// All internal helpers/constants use the `_pb` prefix for pack_studio.mjs concatenation safety.

const _pbPlateGapMm = 40;
const _pbFlipMinGainMm2 = 1.0;

function _pbUnwrapSolid(item) {
  if (!item) return null;
  if (item.solid) {
    if (item.name && typeof item.solid.withMeta === 'function') {
      return item.solid.withMeta({ name: item.name });
    }
    return item.solid;
  }
  return item;
}

function _pbSelectPlate(placedSolids, placements, plateIdx) {
  if (plateIdx === undefined) return placedSolids;
  const out = [];
  for (let i = 0; i < placements.length; i++) {
    if (placements[i].plate === plateIdx) out.push(placedSolids[i]);
  }
  return out;
}

export function packForPrintBed(forge, parts, opts = {}) {
  const bedW = opts.bedW ?? 250;
  const bedD = opts.bedD ?? 210;
  const spacing = opts.spacing ?? 8;
  const margin = opts.margin ?? 5;
  const autoOrient = opts.autoOrient ?? true;
  const allowRotate = opts.allowRotate ?? true;
  const title = opts.title ?? 'Print Bed';

  const rawList = Array.isArray(parts) ? parts : [parts];
  const oriented = [];
  for (let i = 0; i < rawList.length; i++) {
    const s = _pbUnwrapSolid(rawList[i]);
    if (!s) continue;
    const upright = s.restOnFloor(0);
    let chosen = upright;
    let flipped = false;
    let orientation = null;
    let orientationSource = 'design';
    const partOrient = s.slicerMeta?.printOrient ?? s.printOrient;
    if (Array.isArray(partOrient) && partOrient.length >= 3 && partOrient.slice(0, 3).every((v) => Number.isFinite(Number(v)))) {
      const rx = Number(partOrient[0]);
      const ry = Number(partOrient[1]);
      const rz = Number(partOrient[2]);
      let rotS = s;
      if (Math.abs(rx) > 1e-6) rotS = rotS.rotateX(rx);
      if (Math.abs(ry) > 1e-6) rotS = rotS.rotateY(ry);
      if (Math.abs(rz) > 1e-6) rotS = rotS.rotateZ(rz);
      chosen = rotS.restOnFloor(0);
      orientationSource = 'manual_orient';
      orientation = {
        tiltDeg: Number(Math.min(180, Math.hypot(rx, rz)).toFixed(2)),
        manualOrient: [rx, ry, rz],
      };
    } else if (autoOrient || partOrient === 'auto') {
      const orient = upright.autoOrient({
        maxOverhangDeg: opts.maxOverhangDeg ?? 45,
        bedYTol: opts.bedYTol ?? 0.35,
      });
      chosen = orient.solid;
      flipped = orient.flipped;
      orientationSource = 'auto_orient';
      orientation = {
        downDir: orient.downDir,
        tiltDeg: orient.tiltDeg,
        bedContactAreaMm2: orient.bedContactAreaMm2,
        overhangAreaMm2: orient.overhangAreaMm2,
        supportVolumeMm3: orient.supportVolumeMm3,
        supportSavedPct: orient.supportSavedPct,
        hullFacets: orient.hullFacets,
        candidatesEvaluated: orient.candidatesEvaluated,
      };
    }
    // Guarantee min.y === 0 regardless of orientation branch.
    chosen = chosen.restOnFloor(0);
    oriented.push({ solid: chosen, flipped, orientation, orientationSource });
  }

  if (oriented.length === 0) {
    return {
      bedW,
      bedD,
      spacing,
      margin,
      platesUsed: 0,
      fitsSinglePlate: true,
      parts: [],
      placements: [],
      nest: { sheetW: bedW, sheetH: bedD, kerf: spacing, margin, sheetsUsed: 0, sheets: [], placements: [] },
      toSTL() { return new Uint8Array(0); },
      to3MF() { return forge.export3MF([], title); },
      slice(sliceOpts = {}) { return forge.slice([], { title, ...sliceOpts }); },
    };
  }

  const packingMode = (opts.packingMode ?? 'polygon') === 'rect'
    ? 'rect'
    : (typeof forge.nestPolygons === 'function' && typeof oriented[0].solid.footprint2D === 'function' ? 'polygon' : 'rect');

  const _pbNestGroup = (group) => {
    if (packingMode === 'polygon') {
      const gridRes = opts.gridRes ?? 64;
      const rotSteps = allowRotate ? (opts.rotationSteps ?? 4) : 1;
      const allowHoles = opts.allowHoles ?? true;
      const polyItems = group.map(({ solid, origIdx }) => {
        const fp = solid.footprint2D(gridRes);
        return {
          label: solid.name || `part_${origIdx + 1}`,
          crossSection: fp,
          rotationSteps: rotSteps,
        };
      });
      return forge.nestPolygons(polyItems, bedW, bedD, {
        kerf: spacing,
        margin,
        rotationSteps: rotSteps,
        allowHoles,
        title,
      });
    }
    const items = group.map(({ solid, origIdx }) => {
      const bb = solid.bbox();
      return {
        label: solid.name || `part_${origIdx + 1}`,
        width: bb.size[0],
        height: bb.size[2],
        allowRotate,
      };
    });
    return forge.nestSheets(items, bedW, bedD, { kerf: spacing, margin, allowRotate });
  };

  const explicitPlateIds = new Set();
  for (let i = 0; i < oriented.length; i++) {
    const pid = Math.round(Number(oriented[i].solid?.slicerMeta?.plate));
    if (Number.isFinite(pid) && pid >= 1) explicitPlateIds.add(pid);
  }
  const respectPlates = opts.respectPlates !== false && explicitPlateIds.size > 1;

  let nest;
  let platesUsed = 0;
  const placedSolids = new Array(oriented.length);
  const placements = new Array(oriented.length);

  const applyGroupNest = (group, groupNest, plateOffset) => {
    const rawPlacements = Array.isArray(groupNest.placements) ? groupNest.placements : [];
    for (let i = 0; i < rawPlacements.length; i++) {
      const p = rawPlacements[i];
      const localIdx = Number.isInteger(p.index) ? p.index : i;
      const gItem = group[localIdx];
      const idx = gItem.origIdx;
      let solid = gItem.solid;
      const targetPlate = plateOffset + p.sheet;
      const rotDeg = packingMode === 'polygon' ? (p.rotDeg ?? 0) : (p.rotated ? 90 : 0);
      if (packingMode === 'polygon') {
        // 2D XZ rotation (x', z') = (x cos a - z sin a, x sin a + z cos a) matches rotateY(-a).
        if (Math.abs(rotDeg % 360) > 1e-4) solid = solid.rotateY(-rotDeg);
        const minX = targetPlate * (bedW + _pbPlateGapMm) + p.tx;
        const minZ = p.ty;
        solid = solid.translate(minX, 0, minZ).restOnFloor(0);
      } else {
        if (p.rotated) solid = solid.rotateY(90);
        solid = solid.restOnFloor(0);
        // Per plate occupies X in [0, bedW], Z in [0, bedD], shifted along +X for multi-plate viewing.
        const minX = targetPlate * (bedW + _pbPlateGapMm) + p.x;
        const minZ = p.y;
        solid = solid.align({ minX, minY: 0, minZ });
      }
      const bb = solid.bbox();

      const r2 = (n) => Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
      placedSolids[idx] = solid;
      placements[idx] = {
        plate: targetPlate,
        plateIndex: targetPlate,
        plateNumber: targetPlate + 1,
        // x, z are plate-local bed coordinates inside [0, bedW] x [0, bedD].
        x: r2(p.x),
        z: r2(p.y),
        width: r2(bb.size[0]),
        depth: r2(bb.size[2]),
        height: r2(bb.size[1]),
        rotated: Boolean(p.rotated),
        rotDeg: r2(rotDeg),
        flipped: gItem.flipped,
        orientationSource: gItem.orientationSource || 'design',
        ...(gItem.orientation ? { orientation: gItem.orientation } : {}),
        name: solid.name,
      };
    }
  };

  if (respectPlates) {
    const groupsMap = new Map();
    for (let i = 0; i < oriented.length; i++) {
      const rawPid = Math.round(Number(oriented[i].solid?.slicerMeta?.plate));
      const pid = Number.isFinite(rawPid) && rawPid >= 1 ? rawPid : 1;
      if (!groupsMap.has(pid)) groupsMap.set(pid, []);
      groupsMap.get(pid).push({ ...oriented[i], origIdx: i });
    }
    const sortedPids = [...groupsMap.keys()].sort((a, b) => a - b);
    const mergedSheets = [];
    const mergedPlacements = [];
    let totalUsedArea = 0;
    let totalSheetArea = 0;
    let firstNest = null;
    for (const pid of sortedPids) {
      const group = groupsMap.get(pid);
      const gn = _pbNestGroup(group);
      if (!firstNest) firstNest = gn;
      const gUsed = gn.sheetsUsed ?? (Array.isArray(gn.sheets) ? gn.sheets.length : 0);
      applyGroupNest(group, gn, platesUsed);
      const gSheets = Array.isArray(gn.sheets) ? gn.sheets : [];
      for (let si = 0; si < gSheets.length; si++) {
        mergedSheets.push({ ...gSheets[si], sheet: platesUsed + si + 1 });
        totalSheetArea += bedW * bedD;
      }
      const gPls = Array.isArray(gn.placements) ? gn.placements : [];
      for (let pi = 0; pi < gPls.length; pi++) {
        const gp = gPls[pi];
        mergedPlacements.push({ ...gp, sheet: platesUsed + gp.sheet, index: group[Number.isInteger(gp.index) ? gp.index : pi].origIdx });
        totalUsedArea += Number(gp.area ?? (gp.width ?? 0) * (gp.height ?? 0));
      }
      platesUsed += gUsed;
    }
    const wastePct = totalSheetArea > 0 ? Math.max(0, Math.min(100, ((totalSheetArea - totalUsedArea) / totalSheetArea) * 100)) : 0;
    nest = {
      ...(firstNest || {}),
      sheetW: bedW,
      sheetH: bedD,
      kerf: spacing,
      margin,
      sheetsUsed: platesUsed,
      sheets: mergedSheets,
      placements: mergedPlacements,
      wastePct,
    };
  } else {
    const group = oriented.map((item, origIdx) => ({ ...item, origIdx }));
    nest = _pbNestGroup(group);
    applyGroupNest(group, nest, 0);
    platesUsed = nest.sheetsUsed ?? (Array.isArray(nest.sheets) ? nest.sheets.length : 0);
  }

  return {
    bedW,
    bedD,
    spacing,
    margin,
    packingMode,
    platesUsed,
    fitsSinglePlate: platesUsed <= 1,
    parts: placedSolids,
    placements,
    nest,
    toNestSVG(svgOpts = {}) {
      return typeof nest.toSVG === 'function' ? nest.toSVG({ title, ...svgOpts }) : '';
    },
    toDXF(dxfOpts = {}) {
      return typeof nest.toDXF === 'function' ? nest.toDXF(dxfOpts) : '';
    },
    toSTL(plateIdx, opts = {}) {
      const pIdx = typeof plateIdx === 'number' ? plateIdx : undefined;
      const stlOpts = (plateIdx && typeof plateIdx === 'object') ? plateIdx : (opts || {});
      const zUp = stlOpts.zUp !== false;
      const indices = [];
      for (let i = 0; i < placements.length; i++) {
        if (pIdx === undefined || placements[i].plate === pIdx) indices.push(i);
      }
      if (indices.length === 0) return new Uint8Array(0);
      const list = indices.map((i) => {
        const s = placedSolids[i];
        const pl = placements[i];
        return s.translate(-pl.plate * (bedW + _pbPlateGapMm), 0, zUp ? -bedD : 0);
      });
      const merged = list.length === 1 ? list[0] : forge.Solid.merge(list);
      return merged.toBinarySTL({ zUp });
    },
    to3MF(plateIdxOrOpts) {
      if (typeof plateIdxOrOpts === 'number') {
        const list = _pbSelectPlate(placedSolids, placements, plateIdxOrOpts);
        const exportTitle = `${title} - Plate ${plateIdxOrOpts + 1}`;
        // Shift Z by -bedD so threemf.blood's (x, y, z) -> (x, -z, y) places vertices directly
        // inside positive [margin, bedW - margin] x [margin, bedD - margin] x [0, +H].
        const plateDescs = list.map((s) => s.translate(-plateIdxOrOpts * (bedW + _pbPlateGapMm), 0, -bedD));
        return forge.export3MF(
          plateDescs.map((s) => ({ solid: s, plate: 1, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] })),
          { title: exportTitle, bedW, bedD, plates: [{ id: 1, name: `Plate ${plateIdxOrOpts + 1}`, bedW, bedD }] },
        );
      }
      const userOpts = plateIdxOrOpts && typeof plateIdxOrOpts === 'object' ? plateIdxOrOpts : {};
      const nPlates = Math.max(1, platesUsed);
      const plateDefs = Array.from({ length: nPlates }, (_, k) => ({
        id: k + 1,
        name: `Plate ${k + 1}`,
        bedW,
        bedD,
      }));
      const descriptors = [];
      for (let i = 0; i < placedSolids.length; i++) {
        const s = placedSolids[i];
        const pl = placements[i];
        if (!s || !pl) continue;
        // Undo display gap along +X and shift Z by -bedD so threemf.blood's (x, y, z) -> (x, -z, y)
        // places vertices directly in plate-local [0, bedW] x [0, bedD] x [0, +H] (keeping CCW winding).
        const localSolid = s.translate(-pl.plate * (bedW + _pbPlateGapMm), 0, -bedD);
        descriptors.push({
          solid: localSolid,
          plate: pl.plate + 1,
          transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
        });
      }
      return forge.export3MF(descriptors, { title, bedW, bedD, plates: plateDefs, ...userOpts });
    },
    slice(sliceOpts = {}) {
      const { plateIdx } = sliceOpts;
      const list = [];
      for (const [i, solid] of placedSolids.entries()) {
        const { plate, plateNumber } = placements[i];
        if (plateIdx !== undefined && plate !== plateIdx) continue;
        // Keep the overview side by side. A selected plate uses local coordinates.
        const part = plateIdx ? solid.translate(-plate * (bedW + _pbPlateGapMm), 0, 0) : solid;
        list.push(part.withSlicerMeta({ plate: plateNumber }));
      }
      // The 3MF already fixes the orientation, including any bed rotation.
      return forge.slice(list, { title, ...sliceOpts, autoOrient: false, orientationSource: 'print_bed' });
    },
  };
}

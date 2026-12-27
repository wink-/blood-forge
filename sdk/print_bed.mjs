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
    if (autoOrient) {
      const orient = upright.autoOrient({
        maxOverhangDeg: opts.maxOverhangDeg ?? 45,
        bedYTol: opts.bedYTol ?? 0.35,
      });
      chosen = orient.solid;
      flipped = orient.flipped;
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
    oriented.push({ solid: chosen, flipped, orientation });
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

  let nest;
  let rawPlacements;
  if (packingMode === 'polygon') {
    const gridRes = opts.gridRes ?? 64;
    const rotSteps = allowRotate ? (opts.rotationSteps ?? 4) : 1;
    const allowHoles = opts.allowHoles ?? true;
    const polyItems = oriented.map(({ solid }, idx) => {
      const fp = solid.footprint2D(gridRes);
      return {
        label: solid.name || `part_${idx + 1}`,
        crossSection: fp,
        rotationSteps: rotSteps,
      };
    });
    nest = forge.nestPolygons(polyItems, bedW, bedD, {
      kerf: spacing,
      margin,
      rotationSteps: rotSteps,
      allowHoles,
      title,
    });
    rawPlacements = Array.isArray(nest.placements) ? nest.placements : [];
  } else {
    const items = oriented.map(({ solid }, idx) => {
      const bb = solid.bbox();
      return {
        label: solid.name || `part_${idx + 1}`,
        width: bb.size[0],
        height: bb.size[2],
        allowRotate,
      };
    });
    nest = forge.nestSheets(items, bedW, bedD, { kerf: spacing, margin, allowRotate });
    rawPlacements = Array.isArray(nest.placements) ? nest.placements : [];
  }

  const placedSolids = new Array(oriented.length);
  const placements = new Array(oriented.length);

  for (let i = 0; i < rawPlacements.length; i++) {
    const p = rawPlacements[i];
    const idx = Number.isInteger(p.index) ? p.index : i;
    const entry = oriented[idx];
    let solid = entry.solid;
    const rotDeg = packingMode === 'polygon' ? (p.rotDeg ?? 0) : (p.rotated ? 90 : 0);
    if (packingMode === 'polygon') {
      // 2D XZ rotation (x', z') = (x cos a - z sin a, x sin a + z cos a) matches rotateY(-a).
      if (Math.abs(rotDeg % 360) > 1e-4) solid = solid.rotateY(-rotDeg);
      const minX = p.sheet * (bedW + _pbPlateGapMm) + p.tx;
      const minZ = p.ty;
      solid = solid.translate(minX, 0, minZ).restOnFloor(0);
    } else {
      if (p.rotated) solid = solid.rotateY(90);
      solid = solid.restOnFloor(0);
      // Per plate occupies X in [0, bedW], Z in [0, bedD], shifted along +X for multi-plate viewing.
      const minX = p.sheet * (bedW + _pbPlateGapMm) + p.x;
      const minZ = p.y;
      solid = solid.align({ minX, minY: 0, minZ });
    }
    const bb = solid.bbox();

    const r2 = (n) => Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
    placedSolids[idx] = solid;
    placements[idx] = {
      plate: p.sheet,
      // x, z are plate-local bed coordinates inside [0, bedW] x [0, bedD].
      x: r2(p.x),
      z: r2(p.y),
      width: r2(bb.size[0]),
      depth: r2(bb.size[2]),
      height: r2(bb.size[1]),
      rotated: Boolean(p.rotated),
      rotDeg: r2(rotDeg),
      flipped: entry.flipped,
      ...(entry.orientation ? { orientation: entry.orientation } : {}),
      name: solid.name,
    };
  }

  const platesUsed = nest.sheetsUsed ?? (Array.isArray(nest.sheets) ? nest.sheets.length : 0);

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
    toSTL(plateIdx) {
      const list = _pbSelectPlate(placedSolids, placements, plateIdx);
      if (list.length === 0) return new Uint8Array(0);
      const merged = list.length === 1 ? list[0] : forge.Solid.merge(list);
      return merged.toBinarySTL();
    },
    to3MF(plateIdxOrOpts) {
      if (typeof plateIdxOrOpts === 'number') {
        const list = _pbSelectPlate(placedSolids, placements, plateIdxOrOpts);
        const exportTitle = `${title} - Plate ${plateIdxOrOpts + 1}`;
        const plateDescs = list.map((s) => s.translate(-plateIdxOrOpts * (bedW + _pbPlateGapMm), 0, 0));
        return forge.export3MF(
          plateDescs.map((s) => ({ solid: s, plate: 1, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, bedD, 0] })),
          { title: exportTitle, plates: [{ id: 1, name: `Plate ${plateIdxOrOpts + 1}`, bedW, bedD }] },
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
        // Undo display gap along +X so each part sits in plate-local [0, bedW] x [0, bedD],
        // and shift Y_3mf = bedD - Z into [0, bedD] (keeping right-handed CCW winding).
        const localSolid = s.translate(-pl.plate * (bedW + _pbPlateGapMm), 0, 0);
        descriptors.push({
          solid: localSolid,
          plate: pl.plate + 1,
          transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, bedD, 0],
        });
      }
      return forge.export3MF(descriptors, { title, bedW, bedD, plates: plateDefs, ...userOpts });
    },
    slice(sliceOpts = {}) {
      const list = sliceOpts.plateIdx !== undefined
        ? _pbSelectPlate(placedSolids, placements, sliceOpts.plateIdx)
        : placedSolids;
      return forge.slice(list, { title, ...sliceOpts });
    },
  };
}

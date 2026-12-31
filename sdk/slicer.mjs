// Zero-dependency 2.5D slicer report orchestrator and headless SVG / Blood-native PNG layer previewers.
// All private helpers/constants use the `_sl`/`_SL_` prefix for pack_studio.mjs concatenation safety.
import { getDefaultRenderApi } from './render.mjs';
import { Catalog } from './stiff.mjs';

const _SL_DEFAULT_DENSITY_G_CM3 = 1.24;

function _slRound(n, d = 2) {
  return Number.isFinite(n) ? Number(n.toFixed(d)) : 0;
}

function _slEscXml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function _slNormText(s) {
  return String(s ?? '')
    .replace(/[×]/g, 'X')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–]/g, '-')
    .replace(/[°]/g, 'DEG')
    .replace(/[^\x20-\x7E]/g, ' ')
    .toUpperCase();
}

function _slDensityForSolid(solid, override) {
  if (Number.isFinite(override) && override > 0.05) return override;
  const rawMat = String(solid?.material || '').trim().toLowerCase();
  const key = (rawMat && rawMat !== 'generic')
    ? rawMat
    : String(solid?.slicerMeta?.filamentType || rawMat).trim().toLowerCase();
  let mat = Catalog?.materials?.[key];
  if (!mat && key && Catalog?.materials) {
    for (const [mk, mv] of Object.entries(Catalog.materials)) {
      if (mk.toLowerCase() === key || String(mv?.name || '').toLowerCase() === key) {
        mat = mv;
        break;
      }
    }
  }
  if (mat && Number.isFinite(mat.rho) && mat.rho > 0) {
    return Number((mat.rho * 1e6).toFixed(3));
  }
  if (key.includes('asa')) return 1.07;
  if (key.includes('petg')) return 1.27;
  if (key.includes('abs')) return 1.04;
  if (key.includes('tpu')) return 1.21;
  if (key.includes('al_6061') || key.includes('aluminum')) return 2.70;
  return _SL_DEFAULT_DENSITY_G_CM3;
}

function _slExtractSolids(target) {
  if (!target) return [];
  if (Array.isArray(target)) return target.map((x) => x?.solid ?? x).filter((s) => s && s.verts && s.tris);
  if (target.verts && target.tris) return [target];
  if (Array.isArray(target.printParts) && target.printParts.length > 0) return target.printParts.filter((s) => s && s.verts && s.tris);
  if (Array.isArray(target.exportParts) && target.exportParts.length > 0) return target.exportParts.filter((s) => s && s.verts && s.tris);
  if (Array.isArray(target.parts) && target.parts.length > 0) return target.parts.map((p) => p?.solid ?? p).filter((s) => s && s.verts && s.tris);
  return [];
}

function _slNormalizeOpts(opts = {}) {
  const nozzleWidthMm = Number.isFinite(opts.nozzleWidthMm) && opts.nozzleWidthMm > 0 ? opts.nozzleWidthMm : 0.4;
  const layerHeightMm = Number.isFinite(opts.layerHeightMm) && opts.layerHeightMm > 0 ? opts.layerHeightMm : 0.2;
  const lineWidthMm = Number.isFinite(opts.lineWidthMm) && opts.lineWidthMm > 0 ? opts.lineWidthMm : nozzleWidthMm;
  const wallLoops = Number.isFinite(opts.wallLoops) ? Math.max(0, Math.round(opts.wallLoops)) : 2;
  const topLayers = Number.isFinite(opts.topLayers) ? Math.max(0, Math.round(opts.topLayers)) : 4;
  const bottomLayers = Number.isFinite(opts.bottomLayers) ? Math.max(0, Math.round(opts.bottomLayers)) : 4;
  const infillPct = Number.isFinite(opts.infillPct) ? Math.max(0, Math.min(100, opts.infillPct)) : 15;
  const infillPattern = opts.infillPattern === 'grid' ? 'grid' : 'rectilinear';
  const filamentDiameterMm = Number.isFinite(opts.filamentDiameterMm) && opts.filamentDiameterMm > 0 ? opts.filamentDiameterMm : 1.75;
  const overhangDeg = Number.isFinite(opts.overhangDeg) && opts.overhangDeg > 0 ? opts.overhangDeg : 45;
  const supportDensityPct = Number.isFinite(opts.supportDensityPct) ? Math.max(0, Math.min(100, opts.supportDensityPct)) : 15;
  const printSpeedMmS = Number.isFinite(opts.printSpeedMmS) && opts.printSpeedMmS > 0 ? opts.printSpeedMmS : 60;
  return {
    layerHeightMm,
    nozzleWidthMm,
    lineWidthMm,
    wallLoops,
    topLayers,
    bottomLayers,
    infillPct,
    infillPattern,
    filamentDiameterMm,
    densityGCm3: opts.densityGCm3,
    overhangDeg,
    supportDensityPct,
    printSpeedMmS,
    autoOrient: Boolean(opts.autoOrient),
    title: opts.title,
  };
}

function _slPickPart(orientedSolids, opts = {}, fallbackIdx = 0) {
  if (orientedSolids.length === 0) return null;
  if (opts.partName) {
    const found = orientedSolids.find((s) => s.name === opts.partName);
    if (found) return found;
  }
  if (Number.isInteger(opts.partIndex) && opts.partIndex >= 0 && opts.partIndex < orientedSolids.length) {
    return orientedSolids[opts.partIndex];
  }
  return orientedSolids[Math.max(0, Math.min(orientedSolids.length - 1, fallbackIdx))];
}

export function sliceSolid(forge, target, rawOpts = {}) {
  const hasExplicitLoops = rawOpts.wallLoops !== undefined;
  const hasExplicitInfill = rawOpts.infillPct !== undefined;
  const opts = _slNormalizeOpts(rawOpts);
  const rawSolids = _slExtractSolids(target);
  const orientedSolids = [];
  const partReports = [];
  const thinWallLayers = [];
  const warnings = [];
  const hints = [];

  let layerCount = 0;
  let heightMm = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let volTotal = 0, volPart = 0, volWalls = 0, volSkin = 0, volInfill = 0, volSupport = 0;
  let massTotal = 0, massWalls = 0, massSkin = 0, massInfill = 0, massSupport = 0;
  let filLenM = 0;
  let timeTotal = 0, timeWalls = 0, timeSkin = 0, timeInfill = 0, timeSupport = 0, timeOverhead = 0;
  let minWall = Infinity;
  let thinLayerCount = 0;
  let thinSegCount = 0;
  let supportProjArea = 0;
  let worstThinPartIdx = 0;
  let worstThinMm = Infinity;

  const useMeta = rawOpts.ignorePartSlicerMeta !== true;
  const optOrientSource = typeof rawOpts.orientationSource === 'string' ? rawOpts.orientationSource : null;
  let anyOriented = opts.autoOrient || optOrientSource === 'print_bed';
  let anyAutoOriented = false;
  const _slInvEulerDownDir = (rxDeg, ryDeg, rzDeg) => {
    const rx = (-rxDeg * Math.PI) / 180;
    const ry = (-ryDeg * Math.PI) / 180;
    const rz = (-rzDeg * Math.PI) / 180;
    let x = 0, y = -1, z = 0;
    // Forward was rotateX(rx) -> rotateY(ry) -> rotateZ(rz); inverse is R_x(-rx) R_y(-ry) R_z(-rz).
    if (Math.abs(rz) > 1e-12) { const c = Math.cos(rz), s = Math.sin(rz); const nx = x * c - y * s; const ny = x * s + y * c; x = nx; y = ny; }
    if (Math.abs(ry) > 1e-12) { const c = Math.cos(ry), s = Math.sin(ry); const nx = x * c + z * s; const nz = -x * s + z * c; x = nx; z = nz; }
    if (Math.abs(rx) > 1e-12) { const c = Math.cos(rx), s = Math.sin(rx); const ny = y * c - z * s; const nz = y * s + z * c; y = ny; z = nz; }
    return [_slRound(x, 4), _slRound(y, 4), _slRound(z, 4)];
  };
  for (let i = 0; i < rawSolids.length; i++) {
    const src = rawSolids[i];
    if (!src || src.isEmpty()) continue;
    const partOrient = useMeta && rawOpts.autoOrient !== false && optOrientSource !== 'print_bed' ? (src.slicerMeta?.printOrient ?? src.printOrient) : undefined;
    let orientInfo = null;
    let partOrientSource = optOrientSource || 'design';
    let solid = src;
    if (Array.isArray(partOrient) && partOrient.length >= 3 && partOrient.slice(0, 3).every((v) => Number.isFinite(Number(v)))) {
      const rx = Number(partOrient[0]);
      const ry = Number(partOrient[1]);
      const rz = Number(partOrient[2]);
      if (Math.abs(rx) > 1e-6) solid = solid.rotateX(rx);
      if (Math.abs(ry) > 1e-6) solid = solid.rotateY(ry);
      if (Math.abs(rz) > 1e-6) solid = solid.rotateZ(rz);
      solid = solid.restOnFloor(0);
      orientInfo = {
        tiltDeg: _slRound(Math.min(180, Math.hypot(rx, rz)), 2),
        downDir: _slInvEulerDownDir(rx, ry, rz),
        supportSavedPct: 0,
        manualOrient: [rx, ry, rz],
      };
      partOrientSource = 'manual_orient';
      anyOriented = true;
    } else if (opts.autoOrient || partOrient === 'auto') {
      orientInfo = src.autoOrient({ maxOverhangDeg: opts.overhangDeg });
      solid = orientInfo.solid;
      partOrientSource = 'auto_orient';
      anyOriented = true;
      anyAutoOriented = true;
    }
    if (solid.bbox().size[1] <= 1e-6) continue;
    orientedSolids.push(solid);
    const partIdx = orientedSolids.length - 1;
    const density = _slDensityForSolid(solid, opts.densityGCm3);
    const partWallLoops = useMeta && Number.isFinite(solid.slicerMeta?.wallLoops) && solid.slicerMeta.wallLoops >= 0
      ? Math.round(solid.slicerMeta.wallLoops)
      : opts.wallLoops;
    const partInfillPct = useMeta && Number.isFinite(solid.slicerMeta?.infillPct) && solid.slicerMeta.infillPct >= 0 && solid.slicerMeta.infillPct <= 100
      ? Number(solid.slicerMeta.infillPct)
      : opts.infillPct;
    const pr = solid._sliceRaw({ ...opts, wallLoops: partWallLoops, infillPct: partInfillPct, densityGCm3: density });
    partReports.push({
      name: solid.name || `part_${partIdx + 1}`,
      material: solid.material || 'generic',
      densityGCm3: density,
      wallLoops: partWallLoops,
      infillPct: partInfillPct,
      plate: solid.slicerMeta?.plate ?? null,
      orientationSource: partOrientSource,
      oriented: orientInfo ? { tiltDeg: orientInfo.tiltDeg, downDir: orientInfo.downDir, supportSavedPct: orientInfo.supportSavedPct, ...(orientInfo.manualOrient ? { manualOrient: orientInfo.manualOrient } : {}) } : null,
      ...pr,
    });

    layerCount = Math.max(layerCount, pr.layerCount);
    heightMm = Math.max(heightMm, pr.heightMm);
    minY = Math.min(minY, pr.minY);
    maxY = Math.max(maxY, pr.maxY);

    volPart += pr.volumeMm3.part;
    volWalls += pr.volumeMm3.walls;
    volSkin += pr.volumeMm3.skin;
    volInfill += pr.volumeMm3.infill;
    volSupport += pr.volumeMm3.support;
    volTotal += pr.volumeMm3.total;

    massWalls += pr.massG.walls;
    massSkin += pr.massG.skin;
    massInfill += pr.massG.infill;
    massSupport += pr.massG.support;
    massTotal += pr.massG.total;

    filLenM += pr.filamentLengthM;
    timeWalls += pr.timeMin.walls;
    timeSkin += pr.timeMin.skin;
    timeInfill += pr.timeMin.infill;
    timeSupport += pr.timeMin.support;
    timeOverhead += pr.timeMin.overhead;
    timeTotal += pr.timeMin.total;

    supportProjArea += pr.supportProjectedAreaMm2;
    thinLayerCount += pr.thinWallLayerCount;
    thinSegCount += pr.thinWallSegmentCount;

    if (pr.minWallThicknessMm !== null && pr.minWallThicknessMm < minWall) {
      minWall = pr.minWallThicknessMm;
    }
    if (pr.thinWallLayerCount > 0 && pr.minWallThicknessMm !== null && pr.minWallThicknessMm < worstThinMm) {
      worstThinMm = pr.minWallThicknessMm;
      worstThinPartIdx = partIdx;
    }
    for (const tw of pr.thinWallLayers) {
      thinWallLayers.push({ part: solid.name || `part_${partIdx + 1}`, partIndex: partIdx, ...tw });
    }
  }

  thinWallLayers.sort((a, b) => a.minWallMm - b.minWallMm);
  if (thinWallLayers.length > 64) thinWallLayers.length = 64;

  if (!anyOriented && orientedSolids.length > 1 && Number.isFinite(minY) && Number.isFinite(maxY)) {
    heightMm = Math.max(heightMm, maxY - minY);
    layerCount = Math.max(layerCount, Math.max(1, Math.ceil(heightMm / opts.layerHeightMm)));
  }

  const minWallThicknessMm = Number.isFinite(minWall) ? _slRound(minWall, 3) : null;
  if (thinLayerCount > 0) {
    warnings.push(
      `Thin wall detected (< ${opts.nozzleWidthMm} mm nozzle): min ${minWallThicknessMm ?? '?'} mm across ${thinLayerCount} layer(s) (${thinSegCount} sample hit(s)).`,
    );
    hints.push(
      `Thicken wall features to >= ${(opts.nozzleWidthMm * 2).toFixed(2)} mm (2 perimeters) or switch to a smaller nozzleWidthMm (e.g., 0.25 mm).`,
    );
  }
  if (volSupport > 1.0 && !anyOriented) {
    warnings.push(`Estimated ${_slRound(massSupport, 2)} g of support material (${_slRound(volSupport, 1)} mm³).`);
    hints.push('Re-run with autoOrient: true or packForPrintBed() to search Quickhull resting faces that reduce supports.');
  }

  if (anyOriented && orientedSolids.length > 1) {
    const gap = 10;
    const bboxes = orientedSolids.map((s) => s.bbox());
    const totalW = bboxes.reduce((acc, bb) => acc + (bb.max[0] - bb.min[0]), 0) + gap * (orientedSolids.length - 1);
    let cursorX = -0.5 * totalW;
    for (let i = 0; i < orientedSolids.length; i++) {
      const bb = bboxes[i];
      const w = bb.max[0] - bb.min[0];
      const dx = cursorX - bb.min[0];
      const dz = -0.5 * (bb.min[2] + bb.max[2]);
      orientedSolids[i] = orientedSolids[i].translate(dx, 0, dz);
      cursorX += w + gap;
    }
  }

  const sliceLayerFn = (layerOpts = {}) => {
    const merged = { ...opts, ...layerOpts };
    if (rawOpts.ignorePartSlicerMeta && layerOpts.ignorePartSlicerMeta === undefined) {
      merged.ignorePartSlicerMeta = true;
    }
    if (!hasExplicitLoops && layerOpts.wallLoops === undefined) delete merged.wallLoops;
    if (!hasExplicitInfill && layerOpts.infillPct === undefined) delete merged.infillPct;
    if (orientedSolids.length > 1 && layerOpts.partName === undefined && layerOpts.partIndex === undefined && layerOpts.mergeParts !== true) {
      const layerH = Math.max(0.04, merged.layerHeightMm ?? 0.2);
      const asmMinY = Number.isFinite(minY) ? minY : 0;
      const asmMaxY = Number.isFinite(maxY) ? maxY : asmMinY;
      const asmH = Math.max(0, asmMaxY - asmMinY);
      let yPlane;
      if (Number.isFinite(merged.layerY)) yPlane = merged.layerY;
      else if (Number.isFinite(merged.y)) yPlane = merged.y;
      else if (Number.isFinite(merged.layerZ)) yPlane = merged.layerZ;
      else if (Number.isFinite(merged.z)) yPlane = merged.z;
      else if (Number.isInteger(merged.layerIndex)) yPlane = asmMinY + (Math.max(0, merged.layerIndex) + 0.5) * layerH;
      else yPlane = asmMinY + asmH * (Math.max(0.5, Math.min(99.5, merged.layerPct ?? 50)) / 100);
      const crossing = orientedSolids.filter((s) => {
        const b = s.bbox();
        return b.min[1] <= yPlane + 1e-4 && b.max[1] >= yPlane - 1e-4;
      });
      if (crossing.length === 1) {
        return crossing[0].sliceLayer({ ...merged, layerY: yPlane });
      }
    }
    if (merged.mergeParts || (orientedSolids.length > 1 && layerOpts.partName === undefined && layerOpts.partIndex === undefined && layerOpts.mergeParts !== false)) {
      const m = orientedSolids.length === 1 ? orientedSolids[0] : forge.Solid.merge(orientedSolids, { name: opts.title || 'Slice Assembly' });
      return m.sliceLayer(merged);
    }
    const chosen = _slPickPart(orientedSolids, layerOpts, worstThinPartIdx);
    if (!chosen) return null;
    return chosen.sliceLayer(merged);
  };

  const uniformWallLoops = partReports.length > 0 && partReports.every((pr) => pr.wallLoops === partReports[0].wallLoops)
    ? partReports[0].wallLoops
    : null;
  const uniformInfillPct = partReports.length > 0 && partReports.every((pr) => pr.infillPct === partReports[0].infillPct)
    ? partReports[0].infillPct
    : null;
  const effectiveWallLoops = uniformWallLoops !== null ? uniformWallLoops : opts.wallLoops;
  const effectiveInfillPct = uniformInfillPct !== null ? uniformInfillPct : opts.infillPct;

  const report = {
    ok: orientedSolids.length > 0 && thinLayerCount === 0,
    layerCount,
    layerHeightMm: opts.layerHeightMm,
    nozzleWidthMm: opts.nozzleWidthMm,
    lineWidthMm: opts.lineWidthMm,
    wallLoops: effectiveWallLoops,
    ...(effectiveWallLoops !== opts.wallLoops ? { defaultWallLoops: opts.wallLoops } : {}),
    topLayers: opts.topLayers,
    bottomLayers: opts.bottomLayers,
    infillPct: effectiveInfillPct,
    ...(effectiveInfillPct !== opts.infillPct ? { defaultInfillPct: opts.infillPct } : {}),
    infillPattern: opts.infillPattern,
    filamentDiameterMm: opts.filamentDiameterMm,
    overhangDeg: opts.overhangDeg,
    supportDensityPct: opts.supportDensityPct,
    printSpeedMmS: opts.printSpeedMmS,
    autoOriented: anyAutoOriented,
    orientationSource: optOrientSource || (anyAutoOriented ? 'auto_orient' : (anyOriented ? 'manual_orient' : 'design')),
    heightMm: _slRound(heightMm, 2),
    minY: Number.isFinite(minY) ? _slRound(minY, 3) : 0,
    maxY: Number.isFinite(maxY) ? _slRound(maxY, 3) : 0,
    volumeMm3: {
      part: _slRound(volPart, 1),
      walls: _slRound(volWalls, 1),
      skin: _slRound(volSkin, 1),
      infill: _slRound(volInfill, 1),
      support: _slRound(volSupport, 1),
      total: _slRound(volTotal, 1),
    },
    massG: {
      walls: _slRound(massWalls, 2),
      skin: _slRound(massSkin, 2),
      infill: _slRound(massInfill, 2),
      support: _slRound(massSupport, 2),
      total: _slRound(massTotal, 2),
    },
    filamentLengthM: _slRound(filLenM, 2),
    timeMin: {
      walls: _slRound(timeWalls, 2),
      skin: _slRound(timeSkin, 2),
      infill: _slRound(timeInfill, 2),
      support: _slRound(timeSupport, 2),
      overhead: _slRound(timeOverhead, 2),
      total: _slRound(timeTotal, 2),
    },
    supportProjectedAreaMm2: _slRound(supportProjArea, 1),
    minWallThicknessMm,
    thinWallLayerCount: thinLayerCount,
    thinWallSegmentCount: thinSegCount,
    thinWallLayers,
    warnings,
    hints,
    parts: partReports,
    sliceLayer: sliceLayerFn,
    toLayerSVG(layerOpts = {}) {
      const ld = sliceLayerFn(layerOpts);
      return ld ? renderSliceLayerSVG(ld, layerOpts) : '';
    },
    toLayerPNG(layerOpts = {}) {
      const ld = sliceLayerFn(layerOpts);
      return ld ? renderSliceLayerPNG(ld, layerOpts, forge.render) : new Uint8Array(0);
    },
  };
  if (partReports.some((pr) => pr.plate !== null && pr.plate !== undefined)) {
    const byPlate = new Map();
    for (const pr of partReports) {
      const pk = pr.plate ?? 1;
      if (!byPlate.has(pk)) {
        byPlate.set(pk, { plate: pk, parts: [], layerCount: 0, heightMm: 0, massG: 0, timeMin: 0, filamentLengthM: 0 });
      }
      const entry = byPlate.get(pk);
      entry.parts.push(pr.name);
      entry.layerCount = Math.max(entry.layerCount, pr.layerCount);
      entry.heightMm = Math.max(entry.heightMm, pr.heightMm);
      entry.massG += pr.massG.total;
      entry.timeMin += pr.timeMin.total;
      entry.filamentLengthM += pr.filamentLengthM;
    }
    report.plates = [...byPlate.values()]
      .sort((a, b) => Number(a.plate) - Number(b.plate))
      .map((pl) => ({
        plate: pl.plate,
        parts: pl.parts,
        layerCount: pl.layerCount,
        heightMm: _slRound(pl.heightMm, 2),
        massG: _slRound(pl.massG, 2),
        timeMin: _slRound(pl.timeMin, 2),
        filamentLengthM: _slRound(pl.filamentLengthM, 2),
      }));
  }
  return report;
}

function _slLayerBounds(ld) {
  const b = ld?.bbox || {};
  let minX = Number.isFinite(b.minX) ? b.minX : -10;
  let maxX = Number.isFinite(b.maxX) ? b.maxX : 10;
  let minZ = Number.isFinite(b.minZ) ? b.minZ : -10;
  let maxZ = Number.isFinite(b.maxZ) ? b.maxZ : 10;
  if (maxX <= minX + 1e-4) { minX -= 10; maxX += 10; }
  if (maxZ <= minZ + 1e-4) { minZ -= 10; maxZ += 10; }
  return { minX, maxX, minZ, maxZ, sx: maxX - minX, sz: maxZ - minZ };
}

function _slNiceGridStep(span) {
  const raw = Math.max(1e-3, span / 8);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const r = raw / p;
  if (r <= 1.5) return p;
  if (r <= 3.5) return 2 * p;
  if (r <= 7.5) return 5 * p;
  return 10 * p;
}

export function renderSliceLayerSVG(layerData, opts = {}) {
  const ld = layerData || {};
  const W = Math.max(320, Math.round(opts.width ?? 960));
  const H = Math.max(240, Math.round(opts.height ?? 720));
  const title = opts.title || ld.title || `${ld.partName || 'Layer'} — 2.5D Slice Preview`;
  const headerH = 42;
  const footerH = 66;
  const vx = 16;
  const vy = headerH + 8;
  const vw = W - 32;
  const vh = H - headerH - footerH - 16;
  const pad = 42;

  const b = _slLayerBounds(ld);
  const scale = Math.min((vw - 2 * pad) / b.sx, (vh - 2 * pad) / b.sz);
  const cxW = (b.minX + b.maxX) * 0.5;
  const czW = (b.minZ + b.maxZ) * 0.5;
  const cxP = vx + vw * 0.5;
  const cyP = vy + vh * 0.5;
  const mapX = (x) => cxP + (x - cxW) * scale;
  const mapY = (z) => cyP + (z - czW) * scale;

  // Grid lines in world mm.
  const step = _slNiceGridStep(Math.max(b.sx, b.sz));
  let gridSvg = '';
  const gx0 = Math.floor((b.minX - pad / scale) / step) * step;
  const gx1 = Math.ceil((b.maxX + pad / scale) / step) * step;
  for (let gx = gx0; gx <= gx1; gx += step) {
    const px = mapX(gx);
    if (px >= vx && px <= vx + vw) {
      gridSvg += `<line x1="${px.toFixed(1)}" y1="${vy}" x2="${px.toFixed(1)}" y2="${vy + vh}" stroke="#162032" stroke-width="1"/>`;
    }
  }
  const gz0 = Math.floor((b.minZ - pad / scale) / step) * step;
  const gz1 = Math.ceil((b.maxZ + pad / scale) / step) * step;
  for (let gz = gz0; gz <= gz1; gz += step) {
    const py = mapY(gz);
    if (py >= vy && py <= vy + vh) {
      gridSvg += `<line x1="${vx}" y1="${py.toFixed(1)}" x2="${vx + vw}" y2="${py.toFixed(1)}" stroke="#162032" stroke-width="1"/>`;
    }
  }

  // Contour fill path (outer + hole even-odd) and stroke paths.
  const rings = ld.rings || [];
  let fillPath = '';
  let contourSvg = '';
  for (const r of rings) {
    const pts = r.points || [];
    if (pts.length < 3) continue;
    let d = `M ${mapX(pts[0][0]).toFixed(2)} ${mapY(pts[0][1]).toFixed(2)}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` L ${mapX(pts[i][0]).toFixed(2)} ${mapY(pts[i][1]).toFixed(2)}`;
    }
    d += ' Z';
    if (r.kind === 0 || r.kind === 1) {
      fillPath += ` ${d}`;
      contourSvg += `<path d="${d}" fill="none" stroke="${r.kind === 0 ? '#38bdf8' : '#7dd3fc'}" stroke-width="1.8" stroke-linejoin="round"/>`;
    } else if (r.kind === 2) {
      contourSvg += `<path d="${d}" fill="none" stroke="#60a5fa" stroke-width="1.15" stroke-linejoin="round"/>`;
    } else {
      contourSvg += `<path d="${d}" fill="none" stroke="#3b82f6" stroke-width="1.0" stroke-dasharray="4 2" stroke-linejoin="round"/>`;
    }
  }

  // Toolpath segments: 0 = sparse infill (amber), 1 = solid skin (emerald), 2 = thin wall (magenta).
  const segs = ld.segments || [];
  let segSvg = '';
  for (const s of segs) {
    const x0 = mapX(s.x0).toFixed(2);
    const y0 = mapY(s.z0).toFixed(2);
    const x1 = mapX(s.x1).toFixed(2);
    const y1 = mapY(s.z1).toFixed(2);
    if (s.kind === 2) {
      segSvg += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#ec4899" stroke-width="2.6" stroke-linecap="round"/>`;
      segSvg += `<circle cx="${x0}" cy="${y0}" r="3.2" fill="#f472b6" opacity="0.85"/>`;
      segSvg += `<circle cx="${x1}" cy="${y1}" r="3.2" fill="#f472b6" opacity="0.85"/>`;
    } else if (s.kind === 1) {
      segSvg += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#10b981" stroke-width="0.95" opacity="0.78"/>`;
    } else {
      segSvg += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#f59e0b" stroke-width="1.1" opacity="0.88"/>`;
    }
  }

  // Dimensions.
  const dx0 = mapX(b.minX);
  const dx1 = mapX(b.maxX);
  const dy0 = mapY(b.minZ);
  const dy1 = mapY(b.maxZ);
  const dimY = Math.max(vy + 18, dy0 - 16);
  const dimX = Math.min(vx + vw - 22, dx1 + 18);
  const dimsSvg = `<line x1="${dx0.toFixed(1)}" y1="${dimY.toFixed(1)}" x2="${dx1.toFixed(1)}" y2="${dimY.toFixed(1)}" stroke="#38bdf8" stroke-width="1"/>`
    + `<text x="${((dx0 + dx1) * 0.5).toFixed(1)}" y="${(dimY - 5).toFixed(1)}" fill="#38bdf8" font-family="ui-monospace,monospace" font-size="10.5" text-anchor="middle">${b.sx.toFixed(1)} mm</text>`
    + `<line x1="${dimX.toFixed(1)}" y1="${dy0.toFixed(1)}" x2="${dimX.toFixed(1)}" y2="${dy1.toFixed(1)}" stroke="#38bdf8" stroke-width="1"/>`
    + `<text x="${(dimX + 6).toFixed(1)}" y="${((dy0 + dy1) * 0.5 + 3).toFixed(1)}" fill="#38bdf8" font-family="ui-monospace,monospace" font-size="10.5">${b.sz.toFixed(1)} mm</text>`;

  const minWallLabel = ld.minWallThicknessMm !== null && ld.minWallThicknessMm !== undefined ? `${ld.minWallThicknessMm.toFixed(2)} mm` : 'N/A';
  const okCol = (ld.thinWallHits || 0) === 0 ? '#4ade80' : '#f472b6';
  const stats = [
    ['LAYER Y', `${Number(ld.yMm ?? 0).toFixed(2)} mm`],
    ['AREA / PERIM', `${Number(ld.areaMm2 ?? 0).toFixed(1)} mm² · ${Number(ld.perimeterMm ?? 0).toFixed(1)} mm`],
    ['OUTER / HOLES', `${ld.outerRingCount ?? 0} / ${ld.holeRingCount ?? 0}`],
    ['INFILL / SKIN', `${Number(ld.infillLengthMm ?? 0).toFixed(0)} / ${Number(ld.skinLengthMm ?? 0).toFixed(0)} mm`],
    ['MIN WALL', `${minWallLabel} (${ld.thinWallHits || 0} warn)`],
  ];
  const colW = (W - 24) / stats.length;
  const footerSvg = stats.map(([k, v], i) => {
    const x = 14 + i * colW;
    return `<text x="${x.toFixed(1)}" y="${H - footerH + 22}" fill="#7f91aa" font-family="ui-monospace,monospace" font-size="9.5" font-weight="700">${_slEscXml(k)}</text>`
      + `<text x="${x.toFixed(1)}" y="${H - footerH + 42}" fill="${i === 4 ? okCol : '#e2e8f0'}" font-family="ui-monospace,monospace" font-size="12" font-weight="700">${_slEscXml(v)}</text>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#0b0e14"/>
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="#253145"/>
  <rect x="0" y="0" width="${W}" height="3" fill="${okCol}"/>
  <text x="16" y="27" fill="#f1f5f9" font-family="ui-sans-serif,system-ui,sans-serif" font-size="15" font-weight="700">${_slEscXml(title)}</text>
  <text x="${W - 16}" y="27" fill="${okCol}" font-family="ui-monospace,monospace" font-size="11" font-weight="700" text-anchor="end">Y=${Number(ld.yMm ?? 0).toFixed(2)}mm · ${ld.isSolidSkin ? 'SOLID SKIN' : `${ld.infillPct ?? 15}% ${(ld.infillPattern || 'rectilinear').toUpperCase()}`} · NOZZLE ${ld.nozzleWidthMm ?? 0.4}mm</text>
  <rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" rx="4" fill="#0f1520" stroke="#253145"/>
  <clipPath id="clip_layer"><rect x="${vx + 1}" y="${vy + 1}" width="${vw - 2}" height="${vh - 2}" rx="3"/></clipPath>
  <g clip-path="url(#clip_layer)">
    ${gridSvg}
    ${fillPath ? `<path d="${fillPath}" fill="#1e293b" fill-opacity="0.72" fill-rule="evenodd"/>` : ''}
    ${segSvg}
    ${contourSvg}
    ${dimsSvg}
  </g>
  <g transform="translate(${vx + 12}, ${vy + vh - 24})">
    <rect x="0" y="0" width="388" height="18" rx="3" fill="#0b0e14" fill-opacity="0.88" stroke="#253145"/>
    <line x1="8" y1="9" x2="24" y2="9" stroke="#38bdf8" stroke-width="2"/><text x="29" y="12.5" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="9.5">CONTOUR</text>
    <line x1="86" y1="9" x2="102" y2="9" stroke="#60a5fa" stroke-width="1.5"/><text x="107" y="12.5" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="9.5">WALLS</text>
    <line x1="154" y1="9" x2="170" y2="9" stroke="#f59e0b" stroke-width="1.5"/><text x="175" y="12.5" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="9.5">INFILL</text>
    <line x1="226" y1="9" x2="242" y2="9" stroke="#10b981" stroke-width="1.5"/><text x="247" y="12.5" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="9.5">SKIN</text>
    <line x1="286" y1="9" x2="302" y2="9" stroke="#ec4899" stroke-width="2.4"/><text x="307" y="12.5" fill="#f9a8d4" font-family="ui-monospace,monospace" font-size="9.5">THIN WALL</text>
  </g>
  <rect x="8" y="${H - footerH}" width="${W - 16}" height="${footerH - 8}" rx="4" fill="#101723" stroke="#253145"/>
  ${footerSvg}
</svg>`;
}

export function renderSliceLayerPNG(layerData, opts = {}, renderApi = null) {
  const r = renderApi || opts.renderApi || getDefaultRenderApi();
  const ld = layerData || {};
  const W = Math.max(320, Math.round(opts.width ?? 960));
  const H = Math.max(240, Math.round(opts.height ?? 720));
  const headerH = 38;
  const footerH = 66;
  const vx = 10;
  const vy = headerH + 6;
  const vw = W - 20;
  const vh = H - headerH - footerH - 12;
  const pad = 42;

  const b = _slLayerBounds(ld);
  const scale = Math.min((vw - 2 * pad) / b.sx, (vh - 2 * pad) / b.sz);
  const cxW = (b.minX + b.maxX) * 0.5;
  const czW = (b.minZ + b.maxZ) * 0.5;
  const cxP = vx + vw * 0.5;
  const cyP = vy + vh * 0.5;
  const mapX = (x) => Math.round(cxP + (x - cxW) * scale);
  const mapY = (z) => Math.round(cyP + (z - czW) * scale);

  const ops = [];
  let text = '';
  const pushStr = (raw) => {
    const s = _slNormText(raw);
    const off = text.length;
    text += s;
    return [off, s.length];
  };
  const fillRect = (x, y, w, h, rgb) => ops.push(2, Math.round(x), Math.round(y), Math.round(w), Math.round(h), rgb[0], rgb[1], rgb[2]);
  const strokeRect = (x, y, w, h, rgb) => ops.push(3, Math.round(x), Math.round(y), Math.round(w), Math.round(h), rgb[0], rgb[1], rgb[2]);
  const drawLine = (x0, y0, x1, y1, rgb) => ops.push(4, x0, y0, x1, y1, rgb[0], rgb[1], rgb[2]);
  const drawText = (x, y, str, rgb, sc = 1, align = 0) => {
    const [off, len] = pushStr(str);
    ops.push(5, Math.round(x), Math.round(y), sc, align, rgb[0], rgb[1], rgb[2], off, len);
  };

  // Clear background + frame.
  ops.push(1, 11, 14, 20);
  const ok = (ld.thinWallHits || 0) === 0;
  const okRgb = ok ? [74, 222, 128] : [244, 114, 182];
  fillRect(0, 0, W, 3, okRgb);
  strokeRect(0, 0, W, H, [37, 49, 69]);
  fillRect(vx, vy, vw, vh, [15, 21, 32]);
  strokeRect(vx, vy, vw, vh, [37, 49, 69]);

  // Header HUD.
  const rawTitle = opts.title || ld.title || `${ld.partName || 'SLICE'} - 2.5D LAYER`;
  const modeTag = ld.isSolidSkin ? 'SOLID SKIN' : `${ld.infillPct ?? 15}% ${(ld.infillPattern || 'RECT').toUpperCase()}`;
  const rightHdr = `Y=${Number(ld.yMm ?? 0).toFixed(2)}MM - ${modeTag} - NZ ${ld.nozzleWidthMm ?? 0.4}`;
  const rightHdrW = _slNormText(rightHdr).length * 6;
  const maxTitlePx = Math.max(48, W - 28 - rightHdrW - 16);
  const normTitle = _slNormText(rawTitle);
  let titleScale = normTitle.length * 12 <= maxTitlePx ? 2 : 1;
  const titleCharW = 6 * titleScale;
  const maxTitleChars = Math.max(4, Math.floor(maxTitlePx / titleCharW));
  const fitTitle = normTitle.length > maxTitleChars ? `${normTitle.slice(0, Math.max(2, maxTitleChars - 2))}..` : normTitle;
  drawText(14, titleScale === 2 ? 14 : 17, fitTitle, [241, 245, 249], titleScale, 0);
  drawText(W - 14, 17, rightHdr, okRgb, 1, 2);

  // Faint world-mm grid.
  const step = _slNiceGridStep(Math.max(b.sx, b.sz));
  const gx0 = Math.floor((b.minX - pad / scale) / step) * step;
  const gx1 = Math.ceil((b.maxX + pad / scale) / step) * step;
  for (let gx = gx0; gx <= gx1; gx += step) {
    const px = mapX(gx);
    if (px > vx + 1 && px < vx + vw - 1) drawLine(px, vy + 1, px, vy + vh - 2, [22, 32, 50]);
  }
  const gz0 = Math.floor((b.minZ - pad / scale) / step) * step;
  const gz1 = Math.ceil((b.maxZ + pad / scale) / step) * step;
  for (let gz = gz0; gz <= gz1; gz += step) {
    const py = mapY(gz);
    if (py > vy + 1 && py < vy + vh - 1) drawLine(vx + 1, py, vx + vw - 2, py, [22, 32, 50]);
  }

  // Clamp helper for lines inside panel.
  const cx0 = vx + 2, cx1 = vx + vw - 3, cy0 = vy + 2, cy1 = vy + vh - 3;
  const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Hatch & thin-wall segments first (under crisp contour outlines).
  for (const s of (ld.segments || [])) {
    const x0 = cl(mapX(s.x0), cx0, cx1);
    const y0 = cl(mapY(s.z0), cy0, cy1);
    const x1 = cl(mapX(s.x1), cx0, cx1);
    const y1 = cl(mapY(s.z1), cy0, cy1);
    if (s.kind === 2) {
      drawLine(x0, y0, x1, y1, [236, 72, 153]);
      fillRect(x0 - 2, y0 - 2, 5, 5, [244, 114, 182]);
      fillRect(x1 - 2, y1 - 2, 5, 5, [244, 114, 182]);
    } else if (s.kind === 1) {
      drawLine(x0, y0, x1, y1, [16, 185, 129]);
    } else {
      drawLine(x0, y0, x1, y1, [245, 158, 11]);
    }
  }

  // Contours and perimeter wall loops.
  for (const ring of (ld.rings || [])) {
    const pts = ring.points || [];
    if (pts.length < 3) continue;
    const rgb = ring.kind === 0 ? [56, 189, 248] : ring.kind === 1 ? [125, 211, 252] : ring.kind === 2 ? [96, 165, 250] : [59, 130, 246];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const c = pts[(i + 1) % pts.length];
      const ax = cl(mapX(a[0]), cx0, cx1);
      const ay = cl(mapY(a[1]), cy0, cy1);
      const bx = cl(mapX(c[0]), cx0, cx1);
      const by = cl(mapY(c[1]), cy0, cy1);
      drawLine(ax, ay, bx, by, rgb);
      if (ring.kind === 0 || ring.kind === 1) {
        drawLine(ax, Math.min(cy1, ay + 1), bx, Math.min(cy1, by + 1), rgb);
      }
    }
  }

  // Dimension bars using blood_render opcodes 7 & 8.
  const [offH, lenH] = pushStr(`${b.sx.toFixed(1)} MM`);
  ops.push(7, mapX(b.minX), mapX(b.maxX), Math.max(vy + 18, mapY(b.minZ) - 16), vx, vy, vw, vh, offH, lenH);
  const [offV, lenV] = pushStr(`${b.sz.toFixed(1)} MM`);
  ops.push(8, Math.min(vx + vw - 22, mapX(b.maxX) + 22), mapY(b.minZ), mapY(b.maxZ), vx, vy, vw, vh, offV, lenV);

  // Legend box.
  const ly = vy + vh - 22;
  fillRect(vx + 8, ly - 4, 344, 18, [11, 14, 20]);
  strokeRect(vx + 8, ly - 4, 344, 18, [37, 49, 69]);
  fillRect(vx + 16, ly + 3, 12, 3, [56, 189, 248]);
  drawText(vx + 32, ly + 1, 'CONTOUR', [203, 213, 225], 1, 0);
  fillRect(vx + 84, ly + 3, 12, 3, [96, 165, 250]);
  drawText(vx + 100, ly + 1, 'WALL', [203, 213, 225], 1, 0);
  fillRect(vx + 136, ly + 3, 12, 3, [245, 158, 11]);
  drawText(vx + 152, ly + 1, 'INFILL', [203, 213, 225], 1, 0);
  fillRect(vx + 198, ly + 3, 12, 3, [16, 185, 129]);
  drawText(vx + 214, ly + 1, 'SKIN', [203, 213, 225], 1, 0);
  fillRect(vx + 248, ly + 3, 12, 3, [236, 72, 153]);
  drawText(vx + 264, ly + 1, 'THIN WALL', [249, 168, 212], 1, 0);

  // Footer box.
  fillRect(8, H - footerH, W - 16, footerH - 8, [16, 23, 35]);
  strokeRect(8, H - footerH, W - 16, footerH - 8, [37, 49, 69]);
  const minW = ld.minWallThicknessMm !== null && ld.minWallThicknessMm !== undefined ? `${ld.minWallThicknessMm.toFixed(2)}MM` : 'N/A';
  const cells = [
    ['LAYER Y', `${Number(ld.yMm ?? 0).toFixed(2)} MM`],
    ['AREA', `${Number(ld.areaMm2 ?? 0).toFixed(1)} MM2`],
    ['OUTER/HOLES', `${ld.outerRingCount ?? 0} / ${ld.holeRingCount ?? 0}`],
    ['HATCH LEN', `${Math.round(Number(ld.infillLengthMm ?? 0) + Number(ld.skinLengthMm ?? 0))} MM`],
    ['MIN WALL', `${minW} (${ld.thinWallHits || 0})`],
  ];
  const cw = (W - 24) / cells.length;
  for (let i = 0; i < cells.length; i++) {
    const cx = 14 + i * cw;
    if (i > 0) drawLine(Math.round(cx - 4), H - footerH + 8, Math.round(cx - 4), H - 14, [35, 47, 66]);
    drawText(cx + 6, H - footerH + 14, cells[i][0], [127, 145, 170], 1, 0);
    drawText(cx + 6, H - footerH + 30, cells[i][1], i === 4 ? okRgb : [226, 232, 240], 1, 0);
  }

  return r.renderCanvasPng(W, H, ops, text);
}

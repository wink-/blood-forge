// 1-call fluent assembly builder & verifier for codemode AI agents.
// Validates watertightness, runs domain-appropriate DFM, solves FEA, packs cut-list,
// checks trailer balance, frames camera, and provides .toSTL() / .to3MF() / .toBlueprintSVG().
import { export3MF } from './export_3mf.mjs';
import { renderBlueprintSVG } from './blueprint.mjs';

export function createAssembly(forge, title = 'Assembly', opts = {}) {
  const entries = [];
  let frameModel = null;
  let frameCombo = { Default: 1.0 };
  let frameStations = 11;
  let cutSpec = null;
  let balSpec = null;
  let bomItems = opts.bom || [];

  const api = {
    add(solid, entryOpts = {}) {
      if (!solid) return api;
      entries.push({
        solid: entryOpts.name ? solid.withMeta({ name: entryOpts.name }) : solid,
        exportable: entryOpts.exportable !== false,
        dfm: entryOpts.dfm !== false,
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
    withCutList(items, stockLen, kerf = 3.2) {
      cutSpec = { items, stockLen, kerf };
      return api;
    },
    withTrailerBalance(components, hitchX, axleX) {
      balSpec = { components, hitchX, axleX };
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
      const maxOverhangDeg = thresholds.maxOverhangDeg ?? 45;
      const minDraftDeg = thresholds.minDraftDeg ?? 3.0;
      const pullDir = thresholds.pullDir ?? [0, 1, 0];

      const partReports = [];
      const partsWithDfm = [];
      const exportParts = [];
      let totalVolMm3 = 0;
      let totalTris = 0;
      let openEdges = 0;
      let nonManifoldEdges = 0;
      let allManifold = entries.length > 0;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

      let flaggedOverhangTris = 0;
      let severeOverhangTris = 0;
      let worstOverhangDeg = 0;
      let undercutTris = 0;
      let shallowDraftTris = 0;
      let minDraftFoundDeg = 90;

      for (const e of entries) {
        const s = e.solid;
        const rep = s.validate();
        partReports.push({ name: s.name, ...rep });
        if (!rep.isManifold) {
          allManifold = false;
          warnings.push(`Part "${s.name}" is not watertight (openEdges=${rep.openEdges}, nonManifold=${rep.nonManifoldEdges}).`);
        }
        openEdges += rep.openEdges;
        nonManifoldEdges += rep.nonManifoldEdges;
        totalVolMm3 += rep.volumeMm3;
        totalTris += rep.triCount;
        minX = Math.min(minX, rep.bbox.min[0]);
        minY = Math.min(minY, rep.bbox.min[1]);
        minZ = Math.min(minZ, rep.bbox.min[2]);
        maxX = Math.max(maxX, rep.bbox.max[0]);
        maxY = Math.max(maxY, rep.bbox.max[1]);
        maxZ = Math.max(maxZ, rep.bbox.max[2]);

        const needOverhang = e.dfm && (domain === '3d_print' || thresholds.checkOverhang);
        const needDraft = e.dfm && (domain === 'cast_cement' || thresholds.checkDraft);
        const ov = needOverhang ? s.analyzeOverhangs(maxOverhangDeg, 0.5) : null;
        const dr = needDraft ? s.analyzeMoldDraft(pullDir, minDraftDeg) : null;
        if (ov) {
          flaggedOverhangTris += ov.flaggedTris;
          severeOverhangTris += ov.severeTris;
          worstOverhangDeg = Math.max(worstOverhangDeg, ov.worstAngleDeg);
        }
        if (dr) {
          undercutTris += dr.undercutTris;
          shallowDraftTris += dr.flaggedTris - dr.undercutTris;
          minDraftFoundDeg = Math.min(minDraftFoundDeg, dr.minFoundDeg);
        }
        partsWithDfm.push({
          solid: s,
          overhangRisk: ov ? ov.vertRisk : new Float32Array(s.verts.length / 3),
          draftRisk: dr ? dr.vertRisk : new Float32Array(s.verts.length / 3),
        });
        if (e.exportable) exportParts.push(s);
      }

      if (severeOverhangTris > 0 && domain === '3d_print') {
        warnings.push(`${severeOverhangTris} triangles exceed ${maxOverhangDeg + 10}° overhang.`);
        hints.push('Add chamfers, split the part, or rotate the print orientation to eliminate severe overhangs.');
      }
      if (undercutTris > 0 && domain === 'cast_cement') {
        warnings.push(`${undercutTris} triangles form mold undercuts along pull axis [${pullDir.join(',')}].`);
        hints.push('Increase draft taper or split the casting mold into additional parting halves.');
      }

      const fea = frameModel ? frameModel.solve(frameCombo, frameStations) : null;
      if (fea && !fea.ok) {
        warnings.push(`FEA solve failed (${fea.status}): ${fea.diagnostic?.hint || 'Check supports and sections.'}`);
        if (fea.diagnostic?.hint) hints.push(fea.diagnostic.hint);
      } else if (fea && fea.summary.minSafetyFactor < minSF) {
        warnings.push(`FEA safety factor ${fea.summary.minSafetyFactor.toFixed(2)} below target ${minSF}.`);
        hints.push('Upsize the highest-utilization member section or add bracing to reduce bending span.');
      }

      const cutList = cutSpec ? forge.optimizeCutList(cutSpec.items, cutSpec.stockLen, cutSpec.kerf) : null;
      const balance = balSpec ? forge.analyzeTrailerBalance(balSpec.components, balSpec.hitchX, balSpec.axleX) : null;
      if (balance && !balance.inSafeBand) {
        warnings.push(`Trailer tongue weight ${balance.tongueWeightPct.toFixed(1)}% is outside the 10-15% safe towing band.`);
        hints.push('Shift axle position rearward to raise tongue weight, or forward to lower tongue weight.');
      }

      if (!Number.isFinite(minX)) { minX = 0; maxX = 100; minY = 0; maxY = 100; minZ = 0; maxZ = 100; }
      const sx = maxX - minX, sy = maxY - minY, sz = maxZ - minZ;
      const maxDim = Math.max(sx, sy, sz, 50);
      const camera = {
        yaw: 0.68,
        pitch: 0.42,
        dist: maxDim * 1.65,
        target: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
      };

      const dfm = (domain === '3d_print' || thresholds.checkOverhang)
        ? {
            mode: 'overhang',
            maxAllowedDeg: maxOverhangDeg,
            flaggedTris: flaggedOverhangTris,
            severeTris: severeOverhangTris,
            worstAngleDeg: Number(worstOverhangDeg.toFixed(1)),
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

      const metrics = {
        dimensionsMm: `${Math.round(sx)} × ${Math.round(sy)} × ${Math.round(sz)}`,
        partCount: entries.length,
        totalTris,
        volumeCm3: Number((totalVolMm3 / 1000).toFixed(2)),
        watertight: allManifold,
        openEdges,
        nonManifoldEdges,
      };
      if (fea?.ok) {
        metrics.maxVmStressMpa = Number(fea.summary.maxVmStress.toFixed(2));
        metrics.safetyFactor = Number(fea.summary.minSafetyFactor.toFixed(2));
        metrics.maxDeflectionMm = Number(fea.summary.maxDisp.toFixed(2));
      }
      if (balance) {
        metrics.tongueWeightPct = Number(balance.tongueWeightPct.toFixed(1));
        metrics.hitchLoadKg = Number(balance.hitchLoadKg.toFixed(1));
        metrics.axleLoadKg = Number(balance.axleLoadKg.toFixed(1));
      }
      if (cutList) {
        metrics.sticksNeeded = cutList.sticksUsed;
        metrics.cutWastePct = Number(cutList.wastePct.toFixed(1));
      }

      const ok = allManifold
        && (!fea || (fea.ok && fea.summary.minSafetyFactor >= minSF))
        && (!balance || balance.inSafeBand);

      const report = {
        ok,
        domain,
        title,
        defaultMode: fea?.ok ? 'fea' : (domain === 'cast_cement' ? 'mold_draft' : 'pbr'),
        parts: partsWithDfm,
        exportParts,
        partReports,
        metrics,
        dfm,
        fea,
        balance,
        cutList,
        bom: bomItems,
        warnings,
        hints,
        camera,
        toJSON() {
          return {
            ok: report.ok,
            domain: report.domain,
            title: report.title,
            metrics: report.metrics,
            dfm: report.dfm,
            feaOk: fea ? fea.ok : null,
            feaDiagnostic: fea && !fea.ok ? fea.diagnostic : null,
            feaSummary: fea?.ok ? fea.summary : null,
            balance: report.balance,
            cutListSummary: cutList
              ? { stockLen: cutList.stockLen, kerf: cutList.kerf, sticksUsed: cutList.sticksUsed, wastePct: Number(cutList.wastePct.toFixed(2)) }
              : null,
            bom: report.bom,
            warnings: report.warnings,
            hints: report.hints,
          };
        },
        toSTL() {
          if (!exportParts.length) return new Uint8Array(0);
          const merged = exportParts.length === 1 ? exportParts[0] : forge.Solid.merge(exportParts);
          return merged.toBinarySTL();
        },
        to3MF() {
          return export3MF(exportParts, title);
        },
        toBlueprintSVG(svgOpts = {}) {
          return renderBlueprintSVG(report, svgOpts);
        },
      };
      return report;
    },
  };
  return api;
}

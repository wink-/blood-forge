// 1-call fluent assembly builder & verifier for codemode AI agents.
// Validates watertightness, runs domain-appropriate DFM, solves FEA, packs cut-list,
// checks trailer balance, frames camera, and provides .toSTL() / .to3MF() / .toBlueprintSVG().
import { export3MF } from './export_3mf.mjs';
import { renderBlueprintSVG, renderBlueprintPNG } from './blueprint.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { renderCutListSVG } from './cut_list.mjs';
import { exportDXF } from './export_dxf.mjs';
import { packForPrintBed } from './print_bed.mjs';
import { renderShopMarkdown } from './packet.mjs';

export function createAssembly(forge, title = 'Assembly', opts = {}) {
  const entries = [];
  let frameModel = null;
  let frameCombo = { Default: 1.0 };
  let frameStations = 11;
  let jointSpec = null;
  let cutSpec = null;
  let sheetSpec = null;
  let balSpec = null;
  let posesSpec = null;
  let bomItems = opts.bom || [];

  const api = {
    add(solid, entryOpts = {}) {
      if (!solid) return api;
      entries.push({
        solid: entryOpts.name ? solid.withMeta({ name: entryOpts.name }) : solid,
        exportable: entryOpts.exportable !== false,
        dfm: entryOpts.dfm !== undefined ? entryOpts.dfm !== false : (entryOpts.exportable !== false),
        allowFloating: entryOpts.allowFloating === true,
        allowOverlap: entryOpts.allowOverlap === true,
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
    withTrailerBalance(components, hitchX, axleX) {
      balSpec = { components, hitchX, axleX };
      return api;
    },
    withPoses(spec) {
      posesSpec = spec && typeof spec === 'object' ? spec : null;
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

      const partReports = [];
      const partsSummary = [];
      const partsWithDfm = [];
      const exportParts = [];
      const overhangByPart = [];
      let totalVolMm3 = 0;
      let exportableVolMm3 = 0;
      let exportableMassG = 0;
      let totalTris = 0;
      let openEdges = 0;
      let nonManifoldEdges = 0;
      let allManifold = entries.length > 0;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let exMinX = Infinity, exMinY = Infinity, exMinZ = Infinity;
      let exMaxX = -Infinity, exMaxY = -Infinity, exMaxZ = -Infinity;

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

      if (entries.length === 0) {
        warnings.push('Assembly has 0 parts.');
        hints.push('Add at least one Solid via .add(solid) or .addMany([...]) before calling .verify().');
      }

      for (const e of entries) {
        const s = e.solid;
        const rep = s.validate();
        partReports.push({ name: s.name, ...rep });
        const bmin = rep.bbox.min;
        const bmax = rep.bbox.max;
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

        const needOverhang = e.dfm && (domain === '3d_print' || thresholds.checkOverhang);
        const needDraft = e.dfm && (domain === 'cast_cement' || thresholds.checkDraft);
        const ov = needOverhang ? s.analyzeOverhangs(maxOverhangDeg, 0.5) : null;
        const dr = needDraft ? s.analyzeMoldDraft(pullDir, minDraftDeg) : null;
        if (ov) {
          flaggedOverhangTris += ov.flaggedTris;
          severeOverhangTris += ov.severeTris;
          worstOverhangDeg = Math.max(worstOverhangDeg, ov.worstAngleDeg);
          if (ov.flaggedTris > 0) {
            let ovMinY = Infinity;
            let ovMaxY = -Infinity;
            const vr = ov.vertRisk;
            const sv = s.verts;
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
            });
          }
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
        if (e.exportable) {
          exportParts.push(s);
          exportableVolMm3 += rep.volumeMm3;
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
          exportableMassG += rep.volumeMm3 * rho * 1000;
        }
      }

      // Detect floating/detached parts using minimum 3D AABB gap distance.
      // Floor-seated parts with an explicit print plate are exempt (co-plated or multi-plate).
      const detachedParts = [];
      if (entries.length > 1 && !thresholds.allowFloatingParts) {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].allowFloating) continue;
          const bi = partReports[i].bbox;
          const plateI = entries[i].solid.slicerMeta?.plate;
          const hasExplicitPlate = plateI !== undefined && plateI !== null;
          if (hasExplicitPlate && Math.abs(bi.min[1]) <= 0.5) continue;
          let minGap = Infinity;
          let nearestPart = '';
          let checkedPeers = 0;
          for (let j = 0; j < entries.length; j++) {
            if (i === j) continue;
            // Non-exportable visual/load proxies (e.g. wet_soil_bed, water_surface) must not hold up real structural parts.
            if (entries[i].exportable && !entries[j].exportable) continue;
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
      if (entries.length > 1 && (thresholds.checkInterference || thresholds.strictInterference)) {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].allowOverlap) continue;
          for (let j = i + 1; j < entries.length; j++) {
            if (entries[j].allowOverlap) continue;
            const hit = entries[i].solid.intersects(entries[j].solid, interferenceTolMm);
            if (hit.collides) {
              interferences.push({
                partA: entries[i].solid.name,
                partB: entries[j].solid.name,
                intersectingTris: hit.intersectingTris,
                contained: hit.contained,
                samplePoint: hit.samplePoint,
                maxPenetration: hit.maxPenetration,
              });
              warnings.push(`Parts "${entries[i].solid.name}" and "${entries[j].solid.name}" interfere (${hit.contained ? 'contained' : `${hit.intersectingTris} crossing tri pairs`}).`);
              hints.push(`Separate "${entries[i].solid.name}" and "${entries[j].solid.name}" via .placeOnTopOf()/.align(), or pass { allowOverlap: true } for intentional press/joinery overlap.`);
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

      const poses = {};
      const poseSummary = {};
      let poseInterferences = 0;
      if (posesSpec && typeof posesSpec === 'object' && Object.keys(posesSpec).length > 0) {
        for (const [poseName, overrides] of Object.entries(posesSpec)) {
          if (!overrides || typeof overrides !== 'object') continue;
          const posedEntries = [];
          const posedSolids = [];
          for (const e of entries) {
            const ov = overrides[e.solid.name];
            if (ov && (ov.visible === false || ov.hidden === true)) continue;
            let ps = e.solid;
            if (ov && typeof ov === 'object') {
              const rot = Array.isArray(ov.rotate) ? ov.rotate : null;
              const rx = Number(rot?.[0] ?? 0) || 0;
              const ry = Number(rot?.[1] ?? 0) || 0;
              const rz = Number(rot?.[2] ?? 0) || 0;
              if (Math.abs(rx) > 1e-12 || Math.abs(ry) > 1e-12 || Math.abs(rz) > 1e-12) {
                let px = 0, py = 0, pz = 0;
                if (ov.pivot === 'center') {
                  const bc = ps.bbox().center;
                  px = bc[0]; py = bc[1]; pz = bc[2];
                } else if (Array.isArray(ov.pivot)) {
                  px = Number(ov.pivot[0] ?? 0) || 0;
                  py = Number(ov.pivot[1] ?? 0) || 0;
                  pz = Number(ov.pivot[2] ?? 0) || 0;
                }
                const hasPivot = Math.abs(px) > 1e-12 || Math.abs(py) > 1e-12 || Math.abs(pz) > 1e-12;
                if (hasPivot) ps = ps.translate(-px, -py, -pz);
                if (Math.abs(rx) > 1e-12) ps = ps.rotateX(rx);
                if (Math.abs(ry) > 1e-12) ps = ps.rotateY(ry);
                if (Math.abs(rz) > 1e-12) ps = ps.rotateZ(rz);
                if (hasPivot) ps = ps.translate(px, py, pz);
              }
              const tr = Array.isArray(ov.translate) ? ov.translate : null;
              const tx = Number(tr?.[0] ?? 0) || 0;
              const ty = Number(tr?.[1] ?? 0) || 0;
              const tz = Number(tr?.[2] ?? 0) || 0;
              if (Math.abs(tx) > 1e-12 || Math.abs(ty) > 1e-12 || Math.abs(tz) > 1e-12) {
                ps = ps.translate(tx, ty, tz);
              }
            }
            posedEntries.push({ solid: ps, allowOverlap: e.allowOverlap });
            posedSolids.push(ps);
          }
          const pInts = [];
          for (let i = 0; i < posedEntries.length; i++) {
            if (posedEntries[i].allowOverlap) continue;
            for (let j = i + 1; j < posedEntries.length; j++) {
              if (posedEntries[j].allowOverlap) continue;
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
          for (const ps of posedSolids) {
            const b = ps.bbox();
            if (b.min[0] < pMinX) pMinX = b.min[0]; if (b.max[0] > pMaxX) pMaxX = b.max[0];
            if (b.min[1] < pMinY) pMinY = b.min[1]; if (b.max[1] > pMaxY) pMaxY = b.max[1];
            if (b.min[2] < pMinZ) pMinZ = b.min[2]; if (b.max[2] > pMaxZ) pMaxZ = b.max[2];
          }
          const poseDims = posedSolids.length > 0 && Number.isFinite(pMinX)
            ? `${fmtDim(pMaxX - pMinX)} × ${fmtDim(pMaxY - pMinY)} × ${fmtDim(pMaxZ - pMinZ)}`
            : '0 × 0 × 0';
          const poseOk = pInts.length === 0;
          poses[poseName] = { ok: poseOk, interferenceCount: pInts.length, interferences: pInts, dimensionsMm: poseDims, parts: posedSolids };
          poseSummary[poseName] = { ok: poseOk, interferenceCount: pInts.length, interferences: pInts, dimensionsMm: poseDims };
          poseInterferences += pInts.length;
          if (pInts.length > 0) {
            for (const pi of pInts) {
              warnings.push(`Pose "${poseName}": parts "${pi.partA}" and "${pi.partB}" interfere (${pi.contained ? 'contained' : `${pi.intersectingTris} crossing tri pairs`}).`);
            }
            hints.push(`Adjust pivot, rotate, translate, or part clearance in pose "${poseName}" (or set allowOverlap: true for intentional contact).`);
          }
        }
      }
      const poseCount = Object.keys(poses).length;

      const cutList = cutSpec ? forge.optimizeCutList(cutSpec.items, cutSpec.stockLen, cutSpec.kerf, cutSpec.opts) : null;
      const sheetNest = sheetSpec ? forge.nestSheets(sheetSpec.items, sheetSpec.sheetW, sheetSpec.sheetH, sheetSpec.opts) : null;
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

      const dfm = (domain === '3d_print' || thresholds.checkOverhang)
        ? {
            mode: 'overhang',
            maxAllowedDeg: maxOverhangDeg,
            flaggedTris: flaggedOverhangTris,
            severeTris: severeOverhangTris,
            worstAngleDeg: Number(worstOverhangDeg.toFixed(1)),
            ...(overhangByPart.length > 0 ? { byPart: overhangByPart } : {}),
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

      const useExBounds = exportParts.length > 0 && Number.isFinite(exMinX);
      const msx = useExBounds ? (exMaxX - exMinX) : sx;
      const msy = useExBounds ? (exMaxY - exMinY) : sy;
      const msz = useExBounds ? (exMaxZ - exMinZ) : sz;
      const metrics = {
        dimensionsMm: entries.length === 0 ? '0 × 0 × 0' : `${fmtDim(msx)} × ${fmtDim(msy)} × ${fmtDim(msz)}`,
        partCount: entries.length,
        totalTris,
        volumeCm3: Number(((exportParts.length > 0 ? exportableVolMm3 : totalVolMm3) / 1000).toFixed(2)),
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
      }

      const ok = allManifold
        && detachedParts.length === 0
        && (!thresholds.strictInterference || (interferences.length === 0 && poseInterferences === 0))
        && (!fea || (fea.ok && !feaZeroLoadError && fea.summary.minSafetyFactor >= minSF && (!Number.isFinite(fea.summary.minBucklingSF) || fea.summary.minBucklingSF >= minBucklingSF)))
        && (!feaJoints || feaJoints.summary.minJointSF >= minJointSF)
        && (!balance || balance.inSafeBand);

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
        toBlueprintSVG(svgOpts = {}) {
          return renderBlueprintSVG(report, svgOpts, forge.render);
        },
        toBlueprintPNG(pngOpts = {}) {
          return renderBlueprintPNG(report, pngOpts, forge.render);
        },
        toSheetNestSVG(snOpts = {}) {
          return sheetNest ? renderSheetNestSVG(sheetNest, snOpts) : '';
        },
        toCutListSVG(clOpts = {}) {
          return report.cutList ? renderCutListSVG(report, clOpts) : '';
        },
        toDXF(dxfOpts = {}) {
          if (sheetNest) return exportDXF(sheetNest, dxfOpts, forge.poly);
          return '';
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

---
name: blood-forge
description: Design declaratively in natural human units with a closed-loop goal-driven workflow (build, review, surgical patch/WASM optimize, diff, ship packet), watertight 3D Solid Boolean CSG, 3D parallel-transport sweep (`pathFillet3D`), multi-station loft, `Frame3D`/`Workplane`, `Port`, transforms/mirrors/linear & circular patterns, parametric 3D edge chamfer/fillet and hollow shelling, 1D cut-list SVGs (endTrim/endTrimBySection, in_frac/both), axis-aware exploded callout blueprints, multi-stage mechanism poses (tRange/stage/stages/parent, trackBetween/baseTrackBetween), keep-out zones, pose comparison PNGs, CG tipping stability checks, standard fastener/teardrop CAD primitives, 2.5D mesh slicing, Quickhull 3D auto-orientation, selective CNC dogbones, profile extraction, polygon-with-holes nesting (fromParts), and R12 DXF emission (--dxf-units mm|in) (blood_poly.wasm v105), 3D FEA with dual-axis Euler buckling, scoped AWS D1.1 weld, bolt, pin/clevis & NDS wood/pocket-screw checks (incl. hard MDF/non-wood bans), multi-combo LU envelopes, and batch sweep optimization (blood_stiff.wasm v101), render Blood banded 2x SSAA crease-outlined blueprint PNGs, layer previews, and Blood-native slicer .3MF archives for Bambu/Prusa/Orca (blood_render.wasm v102), standardized 51-code Diagnostic Catalog & ForgeError envelope, emit shop-ready README_SHOP.md packets, and export watertight .STL / .3MF / .DXF / .GLB (Contract 2 scene.manifest.json) & multi-plate polygon-packed print-bed layouts using blood-forge v0.17.1 (local stdio or remote HTTP MCP https://blood-forge-mcp.cloud.run/mcp / https://blood-forge-mcp.winkky.workers.dev/mcp).
---

# blood-forge Agent Skill (v0.17.1)

Use `blood-forge` whenever building, analyzing, optimizing, iterating on, or exporting physical-world CAD parts, molds, CNC brackets/sheet layouts, timber/furniture builds, or welded steel frames.

- **Local stdio MCP:** `npx -y blood-forge mcp` (full disk shop-packet exports; 15 tools).
- **Full-power remote Streamable-HTTP MCP:** `https://blood-forge-mcp.cloud.run/mcp` (zero Node install; Cloud Run Starter Tier `$0`, 8 inline tools with high-res blueprint PNGs and full optimizer budgets).
- **Fast lightweight remote Streamable-HTTP MCP:** `https://blood-forge-mcp.winkky.workers.dev/mcp` (Cloudflare Workers `$0` free tier; 8 inline tools, lightweight JSON/SVG default).

## Phase 3 Component Library & Closed-Loop Workflow (Primary Path)

Local MCP keeps the component directory with each build. Set `projectDir` on `design` once. Cached patches and optimizations inherit it unless explicitly overridden. Check `check_interference.ok` and `strokeViolationCount` even when `interferenceCount` is zero. Base stroke violations appear under `strokeViolations`, separate from each named pose.

`Search Library (search_components) → Reuse or Invent (.bf.mjs) → Corner-Fuzz Verify (verifyComponent) → Save (save_component / save_preset) → Compose (addComponent / use)`

Run every physical design task as a closed verification loop until `review.readyToShip === true`:

1. **Component Library First (`./components/` → `~/.blood-forge/components/` → built-in):**
   - Call `search_components()` (or `blood-forge lib list|search`) to reuse the 5 built-in parametric components (`gas-strut`, `hydraulic-cylinder`, `clevis-bracket`, `caster-wheel`, `nema-stepper`) and COTS preset `mahiong-100n-10in-gas-strut` (`B0BQ6SY47F`), plus saved `.bf.mjs` / `.part.json` items (with `.meta.json` `sha256` & `portsSummary` sidecars).
   - Use `inspect_component({ id, params?, includePreviewPng: true })` (e.g. `params: { size: 'nema23' }`, or `blood-forge lib inspect <id>`) to view live ports (`showPorts: true` default) and resized metrics. When inventing a reusable component or COTS preset, persist via `save_component({ source, scope?, draft? })` / `save_preset({ preset, scope?, draft? })` (or `blood-forge lib save|import`), which automatically runs corner-fuzz `verifyComponent()` (`0% / 50% / 100%` DOF sweep; nested or flat single-DOF forms accepted) and returns structured rejection JSON unless `draft: true`.
2. **Human request → Spec + Measurable `goals`:**
   - Discover schemas & units via MCP (`blood-forge://builders.json` / `get_docs({ kind: 'builders' })`, `blood-forge://llms.txt`, `get_catalog` incl. `materials` w/ `tpu`, `SHS`/`RHS`/lumber `sections`, `welds`, `bolts`, `fasteners` 21 ISO/UNC/wood/pocket sizes) or CLI (`npx -y blood-forge builders <kind>`, `catalog`, `docs`, `skill`, `types`).
   - Write a declarative spec in human units (`"5 ft"`, `"24 in"`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`) plus `goals`: `ok`, `minSafetyFactor`, `minBucklingSF`, `minJointSF`, `minTippingSF`, `maxDeflectionMm` (unit string OK), `tongueWeightRange`, `maxSheets`, `maxSticks`, `maxWeightKg` (unit string OK), `maxMassG` (unit string OK), `maxFilamentG` (unit string OK), `zeroInterference`, `zeroUndercuts`, `zeroShallowDraft`, `minDraftDeg`, `fitsSinglePrintPlate`, `bedW`, `bedD`, `zeroWarnings`, `zeroThinWalls`, `maxPrintTimeMin`, `maxCutWastePct`, `maxSheetWastePct`, `maxPlates`, `dxfClearance`.
3. **Build & `review` (`readyToShip`, `goalChecks`, `recommendedViews`):**
   - **MCP:** `design({ spec, goals, buildId?, units?, fractionDenom?, pose?, explodePct?, callouts?, outPngPath? })`, `build_component({ id, params?, buildId?, goals?, showPorts?, outPngPath? })`, or `build_and_verify({ code|scriptPath, goals?, prevBuildId?, outPngPath?, units?, fractionDenom?, explodePct?, callouts?, pose? })`. Passing `outPngPath` writes PNG to disk and returns `pngSavedTo`/`pngBytes` instead of inline base64.
   - **CLI:** `node bin/blood-forge.mjs design --spec spec.json --goals '{"minSafetyFactor":2.5,"zeroWarnings":true}' --units in_frac --fraction-denom 16 --show-ports --out-dir ./out --out-name v1 --packet` (exits `1` when goals fail) or `node bin/blood-forge.mjs lib build <id> --params JSON --packet --show-ports --units in_frac --out-dir ./out --out-name slug`.
   - Inspect each `goalChecks[].outcome`. Repair `fail` using the measured value. For `missing`, run the analysis in `hint`. A single part has no eligible collision pair and can pass as `inapplicable`. `zeroInterference` runs on demand for live assemblies. Use `checkDraft: true` to add mold evidence to a print assembly.
4. **Surgical `patchSpec` / `patch_design` OR WASM `optimize` (auto-inheriting `goals`):**
   - **MCP:** `patch_design({ buildId, newBuildId, patch, units?, fractionDenom?, pose?, explodePct?, callouts?, outPngPath? })` — supports `updateParts`, `updateMembers`, `updateJoints`, `updateCutouts`, `updateLoads`, `add*`/`remove*`, `removeNodes`. Auto-inherits cached `goals`.
   - **MCP / CLI WASM Optimizer (`6–9×` sweep):** `optimize_design({ spec | buildId, goals, lock?, title?, objective, direction, search?, outPngPath? })` or `--optimize '{"goals":...,"objective":"mass"}'`. Automatically sweeps `assembly.sectionGroups` ladders (supports dotted `search` paths and nested `lock`, e.g. `sectionGroups.legs`).
5. **Re-review (`goalsFlipped`, `sliceDelta`, `slicerMetaDelta`, `feaConfigDelta`) until `readyToShip: true`:**
   - **MCP `inspect_build({ buildId, section })`:** `'summary' | 'part' | 'fea' | 'cutlist' (format:'svg', theme, units, fractionDenom) | 'sheetnest' (format:'svg', theme, units, fractionDenom) | 'bom' | 'codemode' | 'shopMarkdown' (units, fractionDenom) | 'review' | 'view' (incl. view:'pose_compare', poseA, poseB, pose, explodePct, callouts, units, fractionDenom, outPngPath) | 'slice' | 'layer' (outPngPath)`.
   - `check_interference({ buildId, pose?, tolMm? })`: checks single pose or base + all poses when omitted (surfaces `sweepSteps`, `sweepInterferenceCount`, `sweepInterferences`, `linkages`, `strokeViolations`).
   - Standalone diff CLI: `node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json`.
   - A changed `tolMm` rechecks every configured sweep sample. Read `firstT` and `hitSteps` for colliding pairs. Refine the path or increase `sweepSteps` to investigate gaps between samples.
6. **Export and check the packet**
   - `export_artifacts` returns an export-specific `review`. Verify `review.readyToShip` after changing bed size, orientation, infill or walls. `ok` reports write success. Keep failed packets for diagnosis or set `requireReady: true` (CLI `--require-ready`) to suppress writes. Remote `export_inline` accepts `goals` with the spec.
   - **MCP:** `export_artifacts({ buildId, outDir, name, packet: true, glb?, sceneManifest?, includeProxies?, showPorts?, units?, fractionDenom?, pose?, poseA?, poseB?, cutListSvg?, explodePct?, callouts?, slicer?, wallLoops?, dxf?, dxfUnits?, kerf?, toolRadius?, dogbone?, sliceJson?, layerSvg?, layerPng? })`. `packet: true` auto-emits `<slug>-fea.blueprint.png`, `<slug>-iso.png`, `<slug>-overhang.blueprint.png` (for `domain: '3d_print'`), `<slug>-exploded.png` (>=3 exportable non-keepout parts; honors `explodeDir` & lifts horizontal rings `+Y`), `<slug>-poses-compare.png` (when posed; respects `poseA`/`poseB`, skips `mid`/`_45` poses by default), and up to 4 material-default `<slug>-pose-<name>.png`. Remote `export_inline` adds `explodedPng`, `overhangPng`, `poseComparePng`, `poseA`, `poseB`, and `dxfUnits` (`'mm' | 'in'`).
   - **CLI:** `--packet` emits `<slug>.cut-list.svg` (when `cutList`/`cutListsBySection` exists), `<slug>-fea.blueprint.png`, `<slug>-iso.png`, `<slug>-overhang.blueprint.png` (for `3d_print`), `<slug>-exploded.png` (>=3 parts), `<slug>-poses-compare.png`, and up to 4 material-default `<slug>-pose-<name>.png`. Use `--units mm|in_frac|both --fraction-denom 8|16|32|64 --dxf-units mm|in --pose NAME --pose-a NAME --pose-b NAME` (`--auto-orient` is opt-in for `--slice`).

## Keeping experiments comparable

- Fork a cached build with `newBuildId`. Use `componentMode: "pinned"` to isolate a geometry edit from library changes. Switch to `"live"` to pick up newly saved sources. Check `componentChanges` and `components[].params` on refresh. Keep the MCP session open for pinned replay.
- Local patches and optimizations merge goals. Set `replaceGoals: true` and pass the desired set to remove limits. Read `review.goalChanges` and `review.originalBrief` after changes. If the original status is `UNVERIFIED`, restore the listed exemptions and rerun.
- For fast library experiments pass `maxCases` to `save_component` or `save_preset`. Check `verification.omittedCases` and `verification.skippedCases`. A clean partial save stays usable with `verified: false`. Resume an SDK run using the same definition and `{ resume: quickResult }`. Replay a failure with `failures[i].overrides`.
- Use `searchFailures.groups[].path`, `message` and the example `patch` to remove invalid search ranges. Inspect `constraintChecks` for unmet goals and `searchBudget.omittedCandidates` for unexplored grid points. Continue with the winner's build ID or `bestSpec`.

## Reading verification and export results

- Use `review.goalChecks[].actual` for the full-precision deflection comparison. Read `feaSummary.maxDisp` for the peak in mm. A failed check can differ from its limit by less than 0.01 mm.
- A buckling factor of 999 is capped. Check `governingBucklingMember` for each combination. A null member means no compression. The shop table gives each member's peak compression across combinations.
- Linkage minima and maxima include the base, all sampled positions and the endpoint. Check `inRange` and `check_interference.ok`, including for poses with no sweep.
- Export `printBed: true, sliceJson: true, layerPng: true` together to inspect the packed layout. A 3D print packet also requests packing. Check `source: "printBed"` in the slice JSON. Use the extra `_bed_p1`, `_bed_p2` files for separate plates. Use a standalone slice request for assembly coordinates.

## 7 Builder Kinds & Domain Notes
- **Workbench shelf cuts.** Nesting reserves the full rectangular blank. DXF and SVG follow the modeled notches, and the shop BOM gives the corner cuts before sheet rotation and kerf compensation.
- **`enclosure`:** `height` body-only; 6-face cutouts (incl. `type: 'teardrop'`, `overhangDeg`); `bossScrew` (`M2`–`M6`); `bossInsert: true` & per-boss `insert`; `bossMode: 'standoff' | 'lid'` & `lidCounterbore: true`; `edgeChamfer`/`edgeFillet`; `bodyColor`/`lidColor`.
- **`planter`:** `cedar_picket`, `lumber_1x2`/`lumber_2x2`, `postMaterial`, `slatGap`, rectangular posts, `capJoinery: 'miter' | 'butt'`, `capSection: 'none'`, `drainSection`, notched `wet_soil_bed`, `woodWeightKg`/`totalLoadedWeightKg`, 3-decimal `kerf`, `endTrim`/`endTrimBySection`.
- **`workbench` / `trailer` / `frame`:** `combos`, `joints` (`weld` [scoped AWS D1.1 `connectedMember`/`matingWallMm`, collinear through-member exclusion] / `bolt` / `pin` | `clevis` | `shear_pin` / `wood_screw` | `lag_bolt` | `pocket_screw` | `pocket_hole` [NDS `woodCheck`, `fastener`, `stockThickMm`, `woodSg`, `embedMm`, `withdrawalCapN`, `bearingCapN`, hard MDF & non-wood pocket-screw bans, mixed-material weakest-wood-SG node aggregation]; unit strings accepted, fails closed on invalid/zero dims), dual-axis `effectiveLengthKy`/`effectiveLengthKz` (`effectiveLengthK: { k?, ky?, kz? }`), `minBucklingSF`, `minJointSF`, `cutListsBySection`, `endTrim`/`endTrimBySection`, `sheetGap`, envelope `ENV` FEA heatmaps. `trailer` adds `Bump_Brake_Sway` default combo, `tireDiameter`/`tireWidth`/`fenders` (3-panel welded fenders), and 3D non-exportable `frontPayload` box (`forge.analyzeTrailerBalance(components, hitchX, axleX)`). `frame` infers `domain: 'wood_frame'` for wood materials, adds `continuousGroups`, `mergeCollinearCuts`, sloped `deck` (`slopeDeg`/`pitch`/`yFront`/`yBack`/`yLeft`/`yRight`/`slopeAxis`, `metrics.deckSlopeDeg`), improved `autoMiterAtNode`, `sections`/inline `{b,h,t?}`, and `cutList.isCenterline = true`. `README_SHOP.md` includes `### Euler Buckling Check (All Compressed Members)`, `## Tipping & Stability Check`, `Part spacing:` vs `Kerf:`, consistent `in_frac` formatting across 11 length metrics, FEA deflection/envelopes/joints `units`, `N/A (no compression)`, and `Batch Stop-Block Cut Summary`.
- **`fountain`:** positive-draft `+Y` revolve + `moldMode: 'revolve' | 'boolean'`, elevated birdbath pedestal (`pedestalHeight`, `pedestalBottomRadius`, `pedestalTopRadius`, `pedestalMode: 'elevated' | 'base'`, `totalHeightMm`), per-part mold `pullAxis` (`0` false undercuts), shallow-cavity guard (`cavityDepthMm`), conditional pump BOM when `includePedestal: true`.
- **`assembly`:** `$vars` substitution, `sectionGroups` inheritance, `box`, `cylinder`, `sphere`, `extrude` (`profile: 'teardrop'`, pre-extrude `dogbone`/`toolRadius`), `revolve` (`rings` or `profile` as `[[r,y],...]`), `wallWithCutouts`, `beam`, `boolean`, `counterbore`, `countersink`, `heatSetBoss`, `hexNutPocket` (`rotDeg`, `blind`, `ceilingConeDeg`); `translate`/`rotate` MUST be `[x,y,z]` arrays; inline booleans; `role: 'keepout'` (dashed cyan wireframe + cylinder/sphere silhouettes, non-exportable/no-DFM/no-callout, collides vs real parts); `pullAxis`/`printOrient`/`explodeDir`, `slicerMeta` (`printOrient`); `feaMember`/`feaMembers` stress links; declarative `fea`, `trailerBalance`, `stability` (`loads`, `tippingForceN`/`tippingForce`, `heightY`/`height`, `directions`, `minTippingSF`); `poseSweepSteps` (`0..24`), and `poses` (flat or `{ sweepSteps, stages, transforms }`, per-part `tRange`/`stage`/`parent` rigid composition, `trackBetween` w/ `applyToBase` / `baseTrackBetween`, unit-string `rodPart`/`minLen`/`maxLen`/`offsetA`/`offsetB`); raw float `envelopeMm`/`sizeMm`; `cutList` (`fromBeams`, `items`, `stockLenBySection`, `endTrim`/`endTrimBySection`), `sheetNest` (multi-order/transposed `nestSheets`), `polyNest` (`fromParts: true | string[]`, `qty`/`qtyByPart` via `extractProfile2D()`, or `items`); `dfm.byPart` & `dfm.printOrientedSummary` advisory.

## Power Layer & Display Helpers
- Units: `formatInchesFrac(mm, denom=16)`, `formatLength(mm, { units, fractionDenom })`, `formatDimPair(w, h, opts)`. New catalog entries: materials `asa`, `abs`, `pressure_treated`, `steel_4140`, `tpu`; sections `solid_2x2`, `lumber_1x2`, `lumber_2x2`.
- `CrossSection.teardrop(r, overhangDeg=45, segs=24)`, `CrossSection.applyDogbones(toolRadius, mode?)`, `Solid.extractProfile2D({ axis?, forceSlice? })`, `Solid.pocketHole(f?, t?, opts?)`, `Solid.counterboreHole`, `Solid.countersinkHole`, `Solid.heatSetBoss`, `Solid.hexNutPocket` (`Catalog.fasteners`, 21 sizes incl. `pocket_screw_coarse`/`pocket_screw_fine`/`deck_screw_8`/`deck_screw_10`).
- **51-Code Diagnostic Catalog & `ForgeError` (`blood-forge/diagnostics`):** reports return structured `diagnostics[]` (`{ code, severity, domain, message, target?, actual?, expected?, validOptions?, fix?, meta? }`); `buildReview()` emits `blockerCodes`, `diagnosticCounts`, and diagnostic-driven `nextAction`; `diffReports()` emits `diagnosticsAdded`/`diagnosticsResolved`; invalid inputs and runtime failures emit standardized `ForgeError` envelopes across CLI, stdio MCP, Cloud Run MCP, and Worker MCP.
- Use `forge.assembly(title)` (factory function, **NOT** `new forge.Assembly()`), `asm.add(solid, { material, color, roughness, metalness, feaMember, feaMembers, pullAxis, printOrient, explodeDir, ... })`, `asm.withStability(spec)`, `forge.analyzeTrailerBalance(components, hitchX, axleX)`, `FrameModel.setMemberEffectiveK(name, kSpec)`, and 1-arg `FrameModel.addMaterial('steel_a500b')` / `addSection('rhs_2x4x0120')` shorthand.
- `optimizeCutList(items, stockLen, kerf, { endTrim })` (supports `qty`/`count` & unit strings), `assembly.withCutList(..., { endTrim })`, `assembly.withPolyNest(items, sheetW, sheetH, polyOpts?)` (`toSheetNestSVG`, `toDXF`, `toCutSVG`), `assembly.withPoses(posesSpec, { sweepSteps, baseTrackBetween })`.
- **Phase 1 Geometry (`blood_poly.wasm` v105):** `CrossSection.{sweep,linearPattern,circularPattern,mirror}`, `Solid.{sweep,loft,transform,mirror,linearPattern,circularPattern,faceFrame}`, `Frame3D`/`Workplane` (`fromOriginNormal`, `fromFace`, `extrude` `±h`, `drill`, `transformTo`, `port`), `Port` (`transform`/`translate`/`rotateX|Y|Z`/`flipped`/`toJSON`), and `pathFillet3D(points, radius, segs?, { closed? })`.
- **Phase 2 & 3 Components, Verifier & Layered Library:** `defineComponent`, `definePreset`, `normalizeSourcing`, `computeHardwareBomRollup`, `defaultComponentRegistry` (`forge.components`), `verifyComponent` / `formatVerifyFailures` (`blood-forge/verify`), and `createComponentLibrary` / `loadComponentSource` (`blood-forge/library`). Precedence: `./components/` (`project`) > `~/.blood-forge/components/` (`global`) > `builtin`; stores `.bf.mjs` + `catalog/*.part.json` + `.meta.json` (`sha256`, `portsSummary`). **5 built-in components:** `gas-strut`, `hydraulic-cylinder`, `clevis-bracket`, `caster-wheel`, `nema-stepper`; **preset:** `mahiong-100n-10in-gas-strut` (`ASIN: B0BQ6SY47F`, `248/120/82/166 mm`, `100 N`, `packQty: 10`, `$18.99`). Mount with `asm.addPort(name, frameOrSpec)` / `asm.getPort(name)` / `asm.addComponent(use, params, { as?, mount?, flip?, spinDeg?, offset?, upHint?, at? })`, or declaratively via `ports` / `components` / `{ use: '<id>', ... }` in `assembly` specs. Reports include `components`, `ports`, `strokeViolations`, and `hardwareBom` (`## Hardware & Purchased Parts BOM` in `README_SHOP.md`). CLI: `blood-forge lib <list|search|inspect|verify|save|import|build>`.
- **Contract 2 `scene.manifest.json` (`schema_version: 1`, `origin_convention: 'floor_center_y_up_m'` SI meters):** exact `glb_sha256` parity with sibling `.glb` (`keepouts[]` excluded from GLB mesh nodes), plus additive `components[]`, `ports{}`, `sourcing{}` (`items[]`, `total_usd`, `total_items`), `keepouts[]`, and per-part `component_alias` / `component_id` / `preset_id` (non-component builds emit empty arrays/objects and `null` part tags). Export via CLI `--glb --scene-manifest`, stdio MCP `export_artifacts({ glb: true, sceneManifest: true })`, or Worker MCP `export_inline({ glb: true, sceneManifest: true })`.
- `report.toCutListSVG/toSheetNestSVG/toShopMarkdown({ theme?, units?, fractionDenom? })`, `report.toBlueprintSVG/PNG({ units?, fractionDenom?, pose?, explodePct?, callouts?, showPorts?, ... })` (pose views default `colorBy: 'material'`), `report.toPoseComparePNG({ poseA?, poseB?, units?, fractionDenom?, detail?, colorBy? })`, `report.slice()` (honors `slicerMeta.printOrient`), `report.toDXF({ dxfUnits?: 'mm' | 'in', ... })`, `report.to3MF(opts)`, `report.toPrintBed()`.

## `.bf.mjs` Authoring Template & Exact `mount` Grammar

The following named imports work in both native Node ESM and the local component loader.
Copy-pasteable component template (`defineComponent`; linear RGB `[0..1]`, `internalPairs` exempts intentional mating overlap, `fixedParts`/`movingParts` splits kinematic halves; both nested `dof: { extension: { ... } }` and flat single-DOF `dof: { kind: 'prismatic', param, min, max, fromPort?, toPort? }` work, and `verifyComponent` fuzzes `0% / 50% / 100%`):
```js
import { defineComponent, Frame3D, Port } from 'blood-forge/component';

export default defineComponent({
  id: 'sliding-stop',
  version: '1.0.0',
  title: 'Sliding Rail Stop',
  domain: 'mechanical',
  role: 'part',
  tags: ['stop', 'rail', 'prismatic'],
  dof: { kind: 'prismatic', param: 'offsetPct', min: 0, max: 100, fromPort: 'rail_origin', toPort: 'stop_face' },
  params: {
    offsetPct: { type: 'number', default: 0, min: 0, max: 100, label: 'Offset (%)' },
    railLen: { type: 'length', default: '140 mm', min: '100 mm', max: '240 mm', label: 'Rail Length' },
  },
  build(forge, p) {
    const x = 20 + (p.offsetPct / 100) * (p.railLen - 40);
    const rail = forge.Solid.box(p.railLen, 10, 30, true, { name: 'rail', material: '6061-T6 Aluminum', color: [0.72, 0.76, 0.80] }).translate(p.railLen * 0.5, 5, 0);
    const carriage = forge.Solid.box(18, 14, 24, true, { name: 'carriage', material: 'Steel', color: [0.22, 0.45, 0.78] }).translate(x, 17, 0);
    const clearance = forge.Solid.box(18, 18, 24, true, { name: 'stop_clearance', role: 'keepout', color: [0.22, 0.74, 0.97] }).translate(x, 33, 0);
    return {
      parts: [rail, carriage],
      keepouts: [clearance],
      ports: {
        rail_origin: new Port('rail_origin', Frame3D.fromOriginNormal([0, 17, 0], [1, 0, 0], [0, 1, 0]), { kind: 'face' }),
        stop_face: new Port('stop_face', Frame3D.fromOriginNormal([x, 17, 0], [1, 0, 0], [0, 1, 0]), { kind: 'face' }),
        base_mount: new Port('base_mount', Frame3D.fromOriginNormal([p.railLen * 0.5, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }),
      },
      fixedParts: ['rail'],
      movingParts: ['carriage'],
      internalPairs: [], // add ['partA', 'partB'] for intentional mating contacts
      metrics: { stopXMm: x },
    };
  },
});
```
Exact `addComponent(use, params, opts)` / declarative `{ use, as, params, mount }` grammar:
- **1-port rigid mate** (`{ localPort: targetPort }`): aligns `localPort.zAxis` **parallel** to `targetPort.zAxis`; use `flip: true` for **anti-parallel** (face-to-face) mating, plus optional `spinDeg` and `offset` (`mm` or `[dx, dy, dz]`): e.g. `mount: { base_mount: { port: 'target_port', flip: true, spinDeg: 90, offset: [0, 0, 5] } }`. `targetPort` accepts a port name, `Port`, `Frame3D`, `{ origin, normal, xHint? }`, or `{ part, offset?, axis? }`.
- **2-port kinematic span** (`{ base_pivot: targetA, rod_pivot: targetB }`): spans prismatic `fromPort`→`toPort` between targets (re-solved across poses & `sweepSteps`, records `strokeViolations`), with optional `upHint: [x, y, z]` to lock roll.
- Inspect live resized ports/metrics before mounting via `inspect_component({ id, params })` (e.g. `{ id: 'nema-stepper', params: { size: 'nema23' } }`).

## Interactive Studio v2 & WebGPU Studio v0.17.1 RPC Bridge
- **Studio v2 (multi-project BuildPlan companion, FEA heatmap, cut reconciliation & video export):** https://blood-forge-mcp.cloud.run/studio-v2
- **Studio v1:** In `docs/index.html` or https://wink-.github.io/blood-forge/, `window.__BLOOD_FORGE_API__` & `postMessage` add `getCutListSVG` alongside `getVersions` (`poly: 105`, `stiff: 101`, `render: 102`), `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `slice`, `getSliceLayerSVG/PNG`, `getBlueprintSVG/PNG`, `getSheetNestSVG`, `nestPolygons`, `exportDXF`, and `export3MF(opts)`.

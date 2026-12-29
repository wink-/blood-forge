---
name: blood-forge
description: Design declaratively in natural human units with a closed-loop goal-driven workflow (build, review, surgical patch/WASM optimize, diff, ship packet), watertight 3D Solid Boolean CSG, parametric 3D edge chamfer/fillet and hollow shelling, 1D cut-list SVGs (endTrim, in_frac/both), exploded callout blueprints, swept mechanism poses, trackBetween linkages, keep-out zones, pose comparison PNGs, standard fastener/teardrop CAD primitives, 2.5D mesh slicing, Quickhull 3D auto-orientation, kerf/dogbone CNC reliefs, irregular polygon-with-holes nesting, and R12 DXF emission (blood_poly.wasm v104), 3D FEA with Euler buckling, weld/bolt/pin-clevis joint checks, multi-combo LU envelopes, and batch sweep optimization (blood_stiff.wasm v101), render Blood banded 2x SSAA crease-outlined blueprint PNGs, layer previews, and Blood-native slicer .3MF archives for Bambu/Prusa/Orca (blood_render.wasm v102), emit shop-ready README_SHOP.md packets, and export watertight .STL / .3MF / .DXF & multi-plate polygon-packed print-bed layouts using blood-forge v0.15.0 (local stdio or remote HTTP MCP https://blood-forge-mcp.cloud.run/mcp / https://blood-forge-mcp.winkky.workers.dev/mcp).
---

# blood-forge Agent Skill (v0.15.0)

Use `blood-forge` whenever building, analyzing, optimizing, iterating on, or exporting physical-world CAD parts, molds, CNC brackets/sheet layouts, timber/furniture builds, or welded steel frames.

- **Local stdio MCP:** `npx -y blood-forge mcp` (full disk shop-packet exports; 10 tools).
- **Full-power remote Streamable-HTTP MCP:** `https://blood-forge-mcp.cloud.run/mcp` (zero Node install; Cloud Run Starter Tier `$0`, 8 inline tools with high-res blueprint PNGs and full optimizer budgets).
- **Fast lightweight remote Streamable-HTTP MCP:** `https://blood-forge-mcp.winkky.workers.dev/mcp` (Cloudflare Workers `$0` free tier; 8 inline tools, lightweight JSON/SVG default).

## Closed-Loop Goal-Driven Workflow (Primary Path)

Run every physical design task as a closed verification loop until `review.readyToShip === true`:

1. **Human request → Spec + Measurable `goals`:**
   - Discover schemas & units via MCP (`blood-forge://builders.json` / `get_docs({ kind: 'builders' })`, `blood-forge://llms.txt`, `get_catalog` incl. `materials` w/ `tpu`, `SHS`/`RHS`/lumber `sections`, `welds`, `bolts`, `fasteners` 12 ISO/UNC sizes) or CLI (`npx -y blood-forge builders <kind>`, `catalog`, `docs`, `skill`, `types`).
   - Write a declarative spec in human units (`"5 ft"`, `"24 in"`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`) plus `goals`: `ok`, `minSafetyFactor`, `minBucklingSF`, `minJointSF`, `maxDeflectionMm`, `tongueWeightRange`, `maxSheets`, `maxSticks`, `maxWeightKg`, `maxMassG`, `maxFilamentG`, `zeroInterference`, `zeroUndercuts`, `zeroShallowDraft`, `minDraftDeg`, `fitsSinglePrintPlate`, `bedW`, `bedD`, `zeroWarnings`, `zeroThinWalls`, `maxPrintTimeMin`, `maxCutWastePct`, `maxSheetWastePct`, `maxPlates`, `dxfClearance`.
2. **Build & `review` (`readyToShip`, `goalChecks`, `recommendedViews`):**
   - **MCP:** `design({ spec, goals, buildId?, units?, fractionDenom?, pose?, explodePct?, callouts?, outPngPath? })` or `build_and_verify({ code|scriptPath, goals?, prevBuildId?, outPngPath?, units?, fractionDenom?, explodePct?, callouts?, pose? })`. Passing `outPngPath` writes PNG to disk and returns `pngSavedTo`/`pngBytes` instead of inline base64.
   - **CLI:** `node bin/blood-forge.mjs design --spec spec.json --goals '{"minSafetyFactor":2.5,"zeroWarnings":true}' --units in_frac --fraction-denom 16 --out-dir ./out --out-name v1 --packet` (exits `1` when goals fail).
3. **Surgical `patchSpec` / `patch_design` OR WASM `optimize` (auto-inheriting `goals`):**
   - **MCP:** `patch_design({ buildId, newBuildId, patch, units?, fractionDenom?, pose?, explodePct?, callouts?, outPngPath? })` — supports `updateParts`, `updateMembers`, `updateJoints`, `updateCutouts`, `updateLoads`, `add*`/`remove*`, `removeNodes`. Auto-inherits cached `goals`.
   - **MCP / CLI WASM Optimizer (`6–9×` sweep):** `optimize_design({ spec | buildId, goals, lock?, title?, objective, direction, search?, outPngPath? })` or `--optimize '{"goals":...,"objective":"mass"}'`.
4. **Re-review (`goalsFlipped`, `sliceDelta`, `slicerMetaDelta`, `feaConfigDelta`) until `readyToShip: true`:**
   - **MCP `inspect_build({ buildId, section })`:** `'summary' | 'part' | 'fea' | 'cutlist' (format:'svg', theme, units, fractionDenom) | 'sheetnest' (format:'svg', theme, units, fractionDenom) | 'bom' | 'codemode' | 'shopMarkdown' (units, fractionDenom) | 'review' | 'view' (incl. view:'pose_compare', poseA, poseB, pose, explodePct, callouts, units, fractionDenom, outPngPath) | 'slice' | 'layer' (outPngPath)`.
   - `check_interference({ buildId, pose? })`: checks single pose or base + all poses when omitted (surfaces `sweepSteps`, `sweepInterferenceCount`, `sweepInterferences`, `linkages`, `strokeViolations`).
   - Standalone diff CLI: `node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json`.
5. **Export Shop Packet (once `readyToShip: true`):**
   - **MCP:** `export_artifacts({ buildId, outDir, name, packet: true, units?, fractionDenom?, pose?, cutListSvg?, explodePct?, callouts?, slicer?, wallLoops?, dxf?, kerf?, toolRadius?, dogbone?, sliceJson?, layerSvg?, layerPng? })`. `packet: true` auto-emits `<slug>-fea.blueprint.png`, `<slug>-iso.png`, `<slug>-exploded.png` (>=3 exportable non-keepout parts), `<slug>-poses-compare.png` (when posed), and up to 4 material-default `<slug>-pose-<name>.png`. Remote `export_inline` adds `explodedPng`, `poseComparePng`, `poseA`, `poseB`.
   - **CLI:** `--packet` emits `<slug>.cut-list.svg` (when `cutList` exists), `<slug>-fea.blueprint.png`, `<slug>-iso.png`, `<slug>-exploded.png` (>=3 parts), `<slug>-poses-compare.png`, and up to 4 material-default `<slug>-pose-<name>.png`. Use `--units mm|in_frac|both --fraction-denom 8|16|32|64 --pose NAME`.

## 7 Builder Kinds & Domain Notes
- **`enclosure`:** `height` body-only; 6-face cutouts (incl. `type: 'teardrop'`, `overhangDeg`); `bossScrew` (`M2`–`M6`); `bossInsert: true` & per-boss `insert`; `bossMode: 'standoff' | 'lid'` & `lidCounterbore: true`; `edgeChamfer`/`edgeFillet`; `bodyColor`/`lidColor`.
- **`planter`:** `cedar_picket`, `lumber_1x2`/`lumber_2x2`, `slatGap`, rectangular posts, `capJoinery: 'miter' | 'butt'`, `capSection: 'none'`, `drainSection`, notched `wet_soil_bed`, `woodWeightKg`/`totalLoadedWeightKg`, 3-decimal `kerf`, `endTrim`.
- **`workbench` / `trailer` / `frame`:** `combos`, `joints` (`weld` / `bolt` / `pin` | `clevis` | `shear_pin`, `axialInShear: true`, `clevis: true`), `effectiveLengthK`, `minBucklingSF`, `minJointSF`, `cutListsBySection`, `endTrim`, `sheetGap`, envelope `ENV` FEA heatmaps; `README_SHOP.md` respects `units` on FEA deflection/envelopes/joints & includes `Batch Stop-Block Cut Summary`.
- **`fountain`:** positive-draft `+Y` revolve + `moldMode: 'revolve' | 'boolean'`, shallow-cavity guard (`cavityDepthMm`), conditional pump BOM when `includePedestal: true`.
- **`assembly`:** `box`, `cylinder`, `sphere`, `extrude` (`profile: 'teardrop'`), `revolve`, `wallWithCutouts`, `beam`, `boolean`, `counterbore`, `countersink`, `heatSetBoss`, `hexNutPocket` (`rotDeg`, `blind`, `ceilingConeDeg`); inline booleans; `role: 'keepout'` (dashed cyan wireframe, non-exportable/no-DFM/no-callout, collides vs real parts); `feaMember`/`feaMembers` stress links; declarative `fea`, `poseSweepSteps` (`0..24`), and `poses` (flat or `{ sweepSteps, transforms }`, `trackBetween` w/ `rodPart`/`minLen`/`maxLen`); raw float `envelopeMm`/`sizeMm` for exact `in_frac`; `cutList.endTrim`; `dfm.byPart`.

## Power Layer & Display Helpers
- Units: `formatInchesFrac(mm, denom=16)`, `formatLength(mm, { units, fractionDenom })`, `formatDimPair(w, h, opts)`.
- `CrossSection.teardrop(r, overhangDeg=45, segs=24)`, `Solid.counterboreHole`, `Solid.countersinkHole`, `Solid.heatSetBoss`, `Solid.hexNutPocket` (`Catalog.fasteners`).
- `optimizeCutList(items, stockLen, kerf, { endTrim })`, `assembly.withCutList(..., { endTrim })`, `assembly.withPoses(posesSpec, { sweepSteps })`.
- `report.toCutListSVG/toSheetNestSVG/toShopMarkdown({ theme?, units?, fractionDenom? })`, `report.toBlueprintSVG/PNG({ units?, fractionDenom?, pose?, explodePct?, callouts?, ... })` (pose views default `colorBy: 'material'`), `report.toPoseComparePNG({ poseA?, poseB?, units?, fractionDenom?, detail?, colorBy? })`, `report.slice()`, `report.toDXF()`, `report.to3MF(opts)`, `report.toPrintBed()`.

## Interactive WebGPU Studio v0.15.0 & RPC Bridge
In `docs/index.html` or https://wink-.github.io/blood-forge/, `window.__BLOOD_FORGE_API__` & `postMessage` add `getCutListSVG` alongside `getVersions` (`poly: 104`, `stiff: 101`, `render: 102`), `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `slice`, `getSliceLayerSVG/PNG`, `getBlueprintSVG/PNG`, `getSheetNestSVG`, `nestPolygons`, `exportDXF`, and `export3MF(opts)`.

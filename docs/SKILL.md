---
name: blood-forge
description: Design declaratively in natural human units with a closed-loop goal-driven workflow (build, review, surgical patch/WASM optimize, diff, ship packet), watertight 3D Solid Boolean CSG, parametric 3D edge chamfer/fillet and hollow shelling, 1D cut-list SVGs, exploded callout blueprints, standard fastener/teardrop CAD primitives, 2.5D mesh slicing, Quickhull 3D auto-orientation, kerf/dogbone CNC reliefs, irregular polygon-with-holes nesting, and R12 DXF emission (blood_poly.wasm v104), 3D FEA with Euler buckling, weld/bolt joint checks, multi-combo LU envelopes, and batch sweep optimization (blood_stiff.wasm v101), render Blood banded 2x SSAA crease-outlined blueprint PNGs, layer previews, and Blood-native slicer .3MF archives for Bambu/Prusa/Orca (blood_render.wasm v102), emit shop-ready README_SHOP.md packets, and export watertight .STL / .3MF / .DXF & multi-plate polygon-packed print-bed layouts using blood-forge v0.13.3 (local stdio or remote HTTP MCP https://blood-forge-mcp.cloud.run/mcp / https://blood-forge-mcp.winkky.workers.dev/mcp).
---

# blood-forge Agent Skill (v0.13.3)

Use `blood-forge` whenever building, analyzing, optimizing, iterating on, or exporting physical-world CAD parts, molds, CNC brackets/sheet layouts, timber/furniture builds, or welded steel frames.

- **Local stdio MCP:** `npx -y blood-forge mcp` (full disk shop-packet exports; 10 tools).
- **Full-power remote Streamable-HTTP MCP:** `https://blood-forge-mcp.cloud.run/mcp` (zero Node install; Cloud Run Starter Tier `$0`, 8 inline tools with high-res blueprint PNGs and full optimizer budgets).
- **Fast lightweight remote Streamable-HTTP MCP:** `https://blood-forge-mcp.winkky.workers.dev/mcp` (Cloudflare Workers `$0` free tier; 8 inline tools, lightweight JSON/SVG default).

## Closed-Loop Goal-Driven Workflow (Primary Path)

Run every physical design task as a closed verification loop until `review.readyToShip === true`:

1. **Human request → Spec + Measurable `goals`:**
   - First time only, discover schemas & units via MCP (`blood-forge://builders.json` / `get_docs({ kind: 'builders' })`, `blood-forge://llms.txt`, `get_catalog` incl. `materials` with `tpu`, `SHS`/`RHS`/lumber `sections` incl. 5 new SHS + `cedar_picket`, `lumber_1x2`, `lumber_2x2`, `welds`, `bolts`, **`fasteners`** 12 ISO/UNC sizes) or CLI (`npx -y blood-forge builders <kind>`, `catalog`, `docs`, `skill`, `types`).
   - Translate requirements into a declarative spec in natural human units (`"5 ft"`, `"24 in"`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`) plus measurable `goals`: `ok`, `minSafetyFactor`, `minBucklingSF`, `minJointSF`, `maxDeflectionMm`, `tongueWeightRange`, `maxSheets`, `maxSticks`, `maxWeightKg`, `maxMassG` (populated on `3d_print` assemblies too), `maxFilamentG`, `zeroInterference`, `zeroUndercuts`, `zeroShallowDraft`, `minDraftDeg`, `fitsSinglePrintPlate` (fallback via `toPrintBed`), `bedW`, `bedD`, `zeroWarnings`, `zeroThinWalls`, `maxPrintTimeMin`, `maxCutWastePct`, `maxSheetWastePct`, `maxPlates`, `dxfClearance`.
2. **Build & `review` (`readyToShip`, `goalChecks`, `recommendedViews`):**
   - **MCP:** `design({ spec, goals, buildId?, explodePct?, callouts? })` — returns verified JSON including `review` + labeled blueprint PNG.
   - **CLI:** `node bin/blood-forge.mjs design --spec spec.json --goals '{"minSafetyFactor":2.5,"zeroWarnings":true}' --layer-height 0.2 --nozzle 0.4 --wall-loops 3 --infill 20 --print-speed 120 --bed-w 250 --bed-d 210 --out-dir ./out --out-name v1 --packet` (exits `1` when goals fail).
3. **Surgical `patchSpec` / `patch_design` OR WASM `optimize` (auto-inheriting `goals`):**
   - **MCP:** `patch_design({ buildId, newBuildId, patch, explodePct?, callouts? })` — supports `updateParts`, `updateMembers`, `updateJoints`, `updateCutouts`, `updateLoads`, `add*`/`remove*`, `removeNodes`. Auto-inherits cached `goals`.
   - **MCP / CLI WASM Optimizer (`6–9×` sweep):** `optimize_design({ spec | buildId, goals, lock?, title?, objective, direction, search? })` or `--optimize '{"goals":...,"objective":"mass"}'`. CLI forwards `--layer-height`/`--nozzle`/`--wall-loops`/`--infill`/`--print-speed`/`--bed-w`/`--bed-d` into `optimize`, keeping optimizer advisories under `optimization.warnings` so `zeroWarnings: true` succeeds cleanly.
4. **Re-review (`goalsFlipped`, `sliceDelta`, `slicerMetaDelta`, `feaConfigDelta`) until `readyToShip: true`:**
   - **MCP `inspect_build({ buildId, section })`:** `'summary' | 'part' | 'fea' | 'cutlist' (supports format:'svg') | 'sheetnest' | 'bom' | 'codemode' | 'shopMarkdown' | 'review' | 'view' (supports explodePct, callouts) | 'slice' | 'layer' (supports printSpeedMmS)`.
   - Standalone diff CLI: `node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json`.
5. **Export Shop Packet (once `readyToShip: true`):**
   - **MCP:** `export_artifacts({ buildId, outDir, name, packet: true, cutListSvg?, explodePct?, callouts?, slicer?, wallLoops?, dxf?, kerf?, toolRadius?, dogbone?, sliceJson?, layerSvg?, layerPng? })`.
   - **CLI:** `--packet` automatically emits `<slug>.cut-list.svg` when `cutList` is present (or pass `--cut-list-svg` standalone); pass `--explode PCT --callouts` for exploded/numbered assembly views.

## 7 Builder Kinds & Domain Notes
- **`enclosure`:** `height` body-only; 6-face cutouts (incl. `type: 'teardrop'`, `overhangDeg`); `bossScrew` (`M2`–`M6`); `bossInsert: true` & per-boss `insert` (`Solid.heatSetBoss`); `bossMode: 'standoff' | 'lid'` & `lidCounterbore: true`; `edgeChamfer`/`edgeFillet` (with layer-1 mounting-ear root bridge); `bodyColor`/`lidColor`.
- **`planter`:** `cedar_picket`, `lumber_1x2`/`lumber_2x2`, `slatGap` (`0` = tight rows), rectangular posts, `capJoinery: 'miter' | 'butt'`, `capSection: 'none'`, `drainSection` (warns on wide side drain voids), notched `wet_soil_bed`, `woodWeightKg`/`totalLoadedWeightKg`, 3-decimal `kerf`, auto-scaled `#10` SS screws.
- **`workbench` / `trailer` / `frame`:** `combos`, `joints` (`bolt_bearing` reports `bearingStressMpa` + `shearStressMpa`; non-bearing bolts omit `bearingStressMpa`), `effectiveLengthK`, `minBucklingSF` (tension-only `>= 998.5` rendered `N/A (no compression)` in `README_SHOP.md`), `minJointSF`, `cutListsBySection`, `sheetGap`, envelope `ENV` FEA heatmaps.
- **`fountain`:** positive-draft `+Y` revolve + `moldMode: 'revolve' | 'boolean'`, shallow-cavity guard (`cavityDepthMm`), conditional pump BOM when `includePedestal: true`.
- **`assembly`:** `box`, `cylinder`, `sphere`, `extrude` (incl. `profile: 'teardrop'`), `revolve`, `wallWithCutouts`, `beam`, `boolean`, **`counterbore`, `countersink`, `heatSetBoss`, `hexNutPocket` (w/ `rotDeg`, `blind`, `ceilingConeDeg`)**; `chamfer`/`fillet`/`shell` before inline booleans (executed in key declaration order: list `unionWith` before `subtract` to cut through unioned parts); floor-seated parts w/ explicit `plate` exempt from floating; `exportable: false` excluded from `dfm`/`volumeCm3`/`dimensionsMm`; `dfm.byPart` overhang Y-ranges; `domain: '3d_print'` populates `metrics.estimatedMassG`.

## Power Layer & Fastener Primitives
- `CrossSection.teardrop(r, overhangDeg=45, segs=24)` for support-free horizontal holes.
- `Solid.counterboreHole(f, depth, opts?)`, `Solid.countersinkHole(f, depth, opts?)`, `Solid.heatSetBoss(f, height, { through?, wallThick?, boreDepth? })`, `Solid.hexNutPocket(f, depth?, { af?, rotDeg?, blind?, ceilingConeDeg?, clearanceDia? })` using `Catalog.fasteners` (`m2`–`m8`, `sae_4`–`sae_1_4`).
- `report.toCutListSVG({ theme?: 'dark' | 'light', ... })`, `report.toSheetNestSVG({ theme?: 'dark' | 'light', ... })`, `report.toBlueprintSVG/PNG({ explodePct, callouts, ... })`, `report.slice({ printSpeedMmS, ... })`, `report.toLayerSVG/PNG()`, `report.toDXF()`, `report.to3MF(opts)`, `report.toPrintBed({ bedW, bedD })`, `report.toShopMarkdown()`.

## Interactive WebGPU Studio v0.13.3 & RPC Bridge
In `docs/index.html` or https://wink-.github.io/blood-forge/, `window.__BLOOD_FORGE_API__` & `postMessage` add `getCutListSVG` alongside `getVersions` (`poly: 104`, `stiff: 101`, `render: 102`), `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `slice`, `getSliceLayerSVG/PNG`, `getBlueprintSVG/PNG`, `getSheetNestSVG`, `nestPolygons`, `exportDXF`, and `export3MF(opts)`.

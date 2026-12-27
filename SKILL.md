---
name: blood-forge
description: Design declaratively in natural human units with watertight 3D Solid Boolean CSG, parametric 3D edge chamfer/fillet and hollow shelling, 2.5D mesh slicing, Quickhull 3D auto-orientation, kerf/dogbone CNC reliefs, irregular polygon-with-holes nesting, and R12 DXF emission (blood_poly.wasm v104), 3D FEA with Euler buckling, weld/bolt joint checks, multi-combo LU envelopes, and batch sweep optimization (blood_stiff.wasm v101), render Blood banded 2x SSAA crease-outlined blueprint PNGs, layer previews, and Blood-native slicer .3MF archives for Bambu/Prusa/Orca (blood_render.wasm v102), emit shop-ready README_SHOP.md packets, and export watertight .STL / .3MF / .DXF & multi-plate polygon-packed print-bed layouts using blood-forge v0.10.0.
---

# blood-forge Agent Skill (v0.10.0)

Use `blood-forge` whenever building, analyzing, optimizing, iterating on, or exporting physical-world CAD parts, molds, CNC brackets/sheet layouts, timber/furniture builds, or welded steel frames.

## Primary Workflow (Declarative Fast Path)
1. **Discover schemas & units (first time only):**
   - MCP: read resource `blood-forge://builders.json` (or `get_docs({ kind: 'builders' })`), `blood-forge://llms.txt`, `get_catalog` (includes `materials`, `sections`, `welds`, `bolts`), or invoke prompt `design-physical-object`.
   - CLI: `node bin/blood-forge.mjs builders [kind]`, `catalog`, `docs`, `skill`, or `types`.
2. **Design in one call using natural human units (`"5 ft"`, `"24 in"`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`):**
   - **MCP:** call `design({ spec, buildId })` — returns verified JSON (including `feaBuckling`, `feaJoints`, `feaEnvelopes` when applicable) + labeled blueprint PNG (`detail: 'fast' | 'high'`, `edges`, `colorBy`, `sectionPct`).
   - **CLI:** `node bin/blood-forge.mjs design --spec spec.json --out-dir ./out --out-name v1 --packet` (omit `--out-dir` with `--json` for pure stdout JSON without writing stray files).
   - **7 builder kinds:** `enclosure`, `workbench`, `trailer`, `planter`, `fountain`, `frame`, `assembly`.
   - Structural builders (`frame`, `trailer`, `workbench`) accept `combos` (multi-combo LU envelopes), `joints` (weld throat / bolt shear+tension+bearing checks evaluated across **all** combos; per-joint `governingCombo` may differ from `feaJoints.summary.governingJointCombo`, and `README_SHOP.md` includes a `Combo` column), `effectiveLengthK`, `minBucklingSF`, and `minJointSF`. Default weld checks run on `trailer` and default carriage-bolt checks run on `workbench`; `workbench`, `planter`, and `frame` emit per-section `cutListsBySection`.
   - Enclosure notes: `cutouts` on side walls use `x=0` centered, `y=0` floor top (`top` maps `(x,y) -> (X,Z)`); `bosses` are internal PCB standoffs stopping below the lid lip; rounded corners (`cornerR > 0`) work **with** side cutouts via 3D boolean subtraction; optional `edgeChamfer`/`edgeFillet` applies 3D modifiers before union and custom `bodyColor`/`lidColor` colors `report.printParts` (preferred by `to3MF()` with dual-extruder PLA/PETG `slicerMeta`).
   - Fountain notes: single-pull `+Y` positive-draft geometry (`draftDeg >= 3` yields `undercutTris=0`, `shallowDraftTris=0`); pass `moldMode: 'boolean'` for a 2-part outer pour mold carved directly by 3D boolean cavity subtraction (default `'revolve'`).
   - Assembly notes: supports `shape: 'boolean'`, `toolOnly: true`, **`chamfer` / `fillet` / `shell` applied before inline booleans** (`subtract` / `unionWith` / `intersectWith`, emitting non-fatal warnings if `0` edges or `0` thickness apply), **`extruder` / `plate` / `wallLoops` / `infillPct` / `support` / `filamentType` / `slicerMeta`**, `allowFloating: true` for intentionally separated floor-seated multi-plate parts, and `polyNest` for irregular polygon-with-holes nesting.
   - Trailer notes: continuous full-length side rails (`rail_L`, `rail_R`), per-section 1D cut-lists (`cutListsBySection`), true A-frame miter half-angle (`atan2(hw, tongueL)`), real catalog IDs in `feaHotspots`, and `steelVolumeCm3` excluding running gear.
   - Unknown keys trigger Levenshtein-based warnings with closest documented param names.
3. **Iterate with targeted patches (never rewrite the whole spec):**
   - **MCP:** `patch_design({ buildId, newBuildId, patch })` — supports scalar overrides plus `addCutouts`, `removeCutoutIndex`, `addParts`, `removeParts`, `addMembers`, `addLoads`. Returns updated report, semantic `diff` (`partsMoved`, `feaDelta` incl. `deltaBucklingSF`/`deltaJointSF`, `sheetNestDelta`, `interferenceDelta`), and PNG.
4. **Auto-solve constraints directly in WASM (batch sweep accelerated `6–9×`):**
   - **MCP:** `optimize_design({ spec | code | buildId, goals, objective, direction, search?, maxEvaluations?, newBuildId })` (returns `sweepStats`, `searchUsed`, `topCandidates`, `diffFromStart`, `explanation`, and PNG).
   - **CLI:** `node bin/blood-forge.mjs design --spec spec.json --optimize '{"goals":{"minSafetyFactor":2.5,"minBucklingSF":2.0,"tongueWeightRange":[11,13]},"objective":"mass"}' --packet`.
5. **Inspect specific sections, headless 3D views & 2.5D slice layers without bloat:**
   - **MCP:** `inspect_build({ buildId, section })` where `section` is `'summary' | 'part' | 'fea' | 'cutlist' | 'sheetnest' | 'bom' | 'codemode' | 'shopMarkdown' | 'view' | 'slice' | 'layer'`.
   - `fea` returns `{ ok, summary, hotspots, buckling, joints, envelopes, warnings, diagnostic }`.
   - `view` options: `'all' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso' | 'iso_back'`, custom `yawDeg`/`pitchDeg`, `sectionPct`/`sectionY`, `colorBy: 'material' | 'fea' | 'overhang' | 'mold_draft' | 'part'`, `edges`, and `detail: 'fast' | 'high'`.
   - `slice` / `layer` options: `layerHeightMm`, `nozzleWidthMm`, `wallLoops`, `infillPct`, `infillPattern`, `layerIndex`, `layerPct`, `layerY`/`layerZ`, `autoOrient`, `format` (`'png' | 'svg' | 'json'`).
6. **Export a complete shop-ready packet in one call:**
   - **MCP:** `export_artifacts({ buildId, outDir, name, packet: true, slicer: 'all'|'bambu'|'prusa'|'orca'|'core', wallLoops?, designer?, description?, dxf: true, kerf?, toolRadius?, dogbone?, sliceJson?, layerSvg?, layerPng? })` writes `README_SHOP.md`, `.report.json`, `.blueprint.svg`, `.blueprint.png`, `.stl`, Blood-native slicer `.3mf` (Bambu/Orca `model_settings.config`, Prusa `Slic3r_PE_model.config`, `slice_info.config`, `<m:colorgroup>`, `<basematerials>`), `.codemode.mjs`, Blood-native R12 `AC1009` `.dxf`, `.sheet-nest.svg`, multi-plate polygon-packed `_bed.3mf`/`_bed.stl`, and optional slice artifacts.

## Power Layer (Eject to Codemode Anytime)
- Call `inspect_build({ buildId, section: 'codemode' })` or `report.toCodemode()` to eject any declarative design into a self-contained runnable ESM script preserving exact decimal defaults.
- Run custom codemode scripts via MCP `build_and_verify` or CLI `node bin/blood-forge.mjs run script.mjs --out-dir ./out --out-name v1 --stl --3mf --slicer all --wall-loops 4 --svg --dxf --kerf 0.2 --tool-radius 3.175 --dogbone dogbone --print-bed --slice --layer-svg --layer-png --json`. Do **not** `import` `blood-forge` in injected scripts (`forge` is passed directly).
- Key v0.10.0 codemode APIs: `solid.chamfer(d, opts)`, `solid.fillet(r, opts)`, `solid.shell(t, opts)`, `solid.withSlicerMeta(meta)`, `forge.export3MF(parts, opts)`, `bed.to3MF(opts)`, `cs.kerfCompensate(kerf, { toolRadius, dogbone })`, `cs.addDogbones(toolRadius, mode)`, `solid.footprint2D(gridRes)`, `forge.nestPolygons(items, sheetW, sheetH, opts)`, `forge.poly.writeDXF2D(...)`, `fm.setMemberK(name, k)`, `fm.checkBuckling(res)`, `fm.checkJoints(res, jointSpecs)`, `fm.solveEnvelopes(combos)`, `fm.sweep(variants, opts)`, `asm.withJoints(jointSpecs)`.

## Interactive WebGPU Studio v0.10.0 & RPC Bridge
- Open `docs/index.html` or https://wink-.github.io/blood-forge/.
- Drive programmatically via `window.__BLOOD_FORGE_API__` or `window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*')` including `getVersions` (`poly: 104`, `stiff: 101`, `render: 102`), `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `slice`, `getSliceLayerSVG`, `getSliceLayerPNG`, `getBlueprintPNG`, `getSheetNestSVG`, `nestPolygons`, `exportDXF`, and `export3MF(opts)`.

---
name: blood-forge
description: Design declaratively in natural human units with watertight 3D Solid Boolean CSG, 2.5D mesh slicing, and Quickhull 3D auto-orientation (blood_poly.wasm v102), auto-optimize structural/material constraints in WASM, patch & diff revisions, render Blood banded 2x SSAA crease-outlined blueprint PNGs (9 views, custom orbit, Y-axis amber section cuts, overhang/mold_draft/part heatmaps, fast 960x640 mode) and Blood-native layer-preview PNGs/SVGs, emit shop-ready README_SHOP.md packets, and export watertight .STL / DEFLATE-compressed .3MF (7.9x smaller) / .DXF & print-bed layouts using blood-forge v0.8.0.
---

# blood-forge Agent Skill (v0.8.0)

Use `blood-forge` whenever building, analyzing, optimizing, iterating on, or exporting physical-world CAD parts, molds, timber/furniture builds, sheet-goods layouts, or welded steel frames.

## Primary Workflow (Declarative Fast Path)
1. **Discover schemas & units (first time only):**
   - MCP: read resource `blood-forge://builders.json` (or `get_docs({ kind: 'builders' })`), `blood-forge://llms.txt`, `get_catalog`, or invoke prompt `design-physical-object`.
   - CLI: `node bin/blood-forge.mjs builders [kind]`, `catalog`, `docs`, `skill`, or `types`.
2. **Design in one call using natural human units (`"5 ft"`, `"24 in"`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`):**
   - **MCP:** call `design({ spec, buildId })` — returns verified JSON + labeled blueprint PNG (`detail: 'fast' | 'high'`, `edges`, `colorBy`, `sectionPct`).
   - **CLI:** `node bin/blood-forge.mjs design --spec spec.json --out-dir ./out --out-name v1 --packet` (omit `--out-dir` with `--json` for pure stdout JSON without writing stray files).
   - **7 builder kinds:** `enclosure`, `workbench`, `trailer`, `planter`, `fountain`, `frame`, `assembly`.
   - Enclosure notes: `cutouts` on side walls use `x=0` centered, `y=0` floor top (`top` maps `(x,y) -> (X,Z)`); `bosses` are internal PCB standoffs stopping below the lid lip; rounded corners (`cornerR > 0`) now work **with** side cutouts via 3D boolean subtraction (`cornerR: 0` keeps fast square 4-wall construction); `report.printParts` boolean-unions into 2 single-manifold slice-ready bodies (`enclosure_body`, `enclosure_lid_assembly` with `components === 1` and zero internal seam walls).
   - Fountain notes: pass `moldMode: 'boolean'` for a 2-part outer pour mold carved directly by 3D boolean cavity subtraction (default `'revolve'`).
   - Assembly notes: supports `shape: 'boolean'` (`op: 'union' | 'subtract' | 'intersect'`, `base`/`a`, `tools`/`b`), `toolOnly: true`, and post-transform `subtract` / `unionWith` / `intersectWith`.
   - Trailer notes: continuous full-length side rails (`rail_L`, `rail_R`), per-section 1D cut-lists (`cutListsBySection` — never mixes HSS profiles on one stick), true A-frame miter half-angle (`atan2(hw, tongueL)`), real catalog IDs in `feaHotspots`, and `steelVolumeCm3` excluding running gear.
3. **Iterate with targeted patches (never rewrite the whole spec):**
   - **MCP:** `patch_design({ buildId, newBuildId, patch })` — supports scalar overrides plus `addCutouts`, `removeCutoutIndex`, `addParts`, `removeParts`, `addMembers`, `addLoads`. Returns updated report, semantic `diff` (`partsMoved`, `sheetNestDelta`, `interferenceDelta`), and PNG.
4. **Auto-solve constraints directly in WASM:**
   - **MCP:** `optimize_design({ spec | code | buildId, goals, objective, direction, search?, maxEvaluations?, newBuildId })` (returns `searchUsed`, `topCandidates`, `diffFromStart`, `explanation`, and PNG).
   - **CLI:** `node bin/blood-forge.mjs design --spec spec.json --optimize '{"goals":{"minSafetyFactor":2.5,"tongueWeightRange":[11,13]},"objective":"mass"}' --packet`.
   - Oversized Cartesian grids are evenly stride-sampled (up to `maxEvaluations <= 600`) so boundary candidates are always evaluated.
5. **Inspect specific sections, headless 3D views & 2.5D slice layers without bloat:**
   - **MCP:** `inspect_build({ buildId, section })` where `section` is `'summary' | 'part' | 'fea' | 'cutlist' | 'sheetnest' | 'bom' | 'codemode' | 'shopMarkdown' | 'view' | 'slice' | 'layer'`.
   - `view` options: `'all' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso' | 'iso_back'`, custom `yawDeg`/`pitchDeg`, `sectionPct`/`sectionY` (amber interior wall + gold cut rim), `colorBy: 'material' | 'fea' | 'overhang' | 'mold_draft' | 'part'`, `edges`, and `detail: 'fast'` (`960×640`, `~37 ms`) / `'high'` (`1200×800`).
   - `slice` / `layer` options: `layerHeightMm`, `nozzleWidthMm`, `wallLoops`, `infillPct`, `infillPattern` (`'rectilinear' | 'grid'`), `layerIndex`, `layerPct`, `layerY` (alias `layerZ`), `autoOrient`, `format` (`'png' | 'svg' | 'json'`). Returns filament mass (`g`), length (`m`), print time (`min`), BVH support mass, thin-wall `< nozzleWidth` warnings, and Blood-native PNG/SVG layer preview.
   - `cutlist` includes `bySection` for multi-profile steel frames.
6. **Export a complete shop-ready packet in one call:**
   - **MCP:** `export_artifacts({ buildId, outDir, name, packet: true, sliceJson?, layerSvg?, layerPng? })` writes `README_SHOP.md`, `.report.json`, `.blueprint.svg`, `.blueprint.png`, `.stl`, DEFLATE-compressed `.3mf` (`7.9×` smaller), `.codemode.mjs`, plus `.sheet-nest.svg`/`.dxf` (when sheet-nested), `_bed.3mf`/`_bed.stl` (Quickhull auto-oriented, using boolean-unioned `report.printParts`), and optional `.slice.json`/`.layer.svg`/`.layer.png`.

## Power Layer (Eject to Codemode Anytime)
- Call `inspect_build({ buildId, section: 'codemode' })` or `report.toCodemode()` to eject any declarative design into a self-contained runnable ESM script (`export const meta`, `BASE_SPEC`, `export async function build(forge, params)`) preserving exact decimal defaults.
- Run custom codemode scripts via MCP `build_and_verify` or CLI `node bin/blood-forge.mjs run script.mjs --out-dir ./out --out-name v1 --stl --3mf --svg --dxf --print-bed --slice --layer-svg --layer-png --json` (also supports `--view`, `--yaw`, `--pitch`, `--section-pct`, `--section-y`, `--color-by`, `--no-edges`, `--detail fast|high`, `--layer-pct`, `--layer-y`, `--layer-index`, `--nozzle`, `--layer-height`, `--infill`, `--auto-orient`). Do **not** `import` `blood-forge` in injected scripts (`forge` is passed directly).
- Use `Solid.union/subtract/intersect/boolean/unionAll/subtractAll` for custom 3D CSG, `Solid.convexHull()` / `autoOrient()` / `slice()` / `sliceLayer()` for slicing & orientation, and `check_interference` / `diff_builds` to inspect custom assemblies; follow `feaDiagnostic.hint` (`SINGULAR_DOF`, `SINGULAR_MEMBER_RELEASE`, `DEGENERATE_SECTION`, `ZERO_LENGTH_MEMBER`, `NO_SUPPORTS`), `feaHotspots`, `detachedParts`, and `interferences`.

## Interactive WebGPU Studio v0.8.0 & RPC Bridge
- Open `docs/index.html` or `https://wink-.github.io/blood-forge/`.
- Drive programmatically via `window.__BLOOD_FORGE_API__` or `window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*')` including `getVersions` (`poly: 102`, `render: 101`), `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `slice`, `getSliceLayerSVG`, `getSliceLayerPNG`, `getBlueprintPNG`, `getSheetNestSVG`, and `exportDXF`.

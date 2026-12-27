# blood-forge

**Agent-native physical-world CAD + 3D Structural FEA + DFM + Cut-List + Constraint Auto-Solver + 2× SSAA Render/DEFLATE Engine powered by zero-import Blood `v0.0.23` WebAssembly and WebGPU.**

Live Studio: **https://wink-.github.io/blood-forge/**
Roadmap: [**ROADMAP.md**](ROADMAP.md)

`blood-forge` ports proven open-source geometry, structural engineering, rasterization, and compression pipelines into three compact, zero-import Blood `wasm32` kernels (**`122.4 KB`** gzip-9 **combined**, `0` imports, `45` exports), paired with a zero-dependency TypeScript/ESM SDK, watertight 3D Solid Boolean CSG, Blood-native 2.5D mesh slicing & Quickhull 3D auto-orientation, declarative human-unit builders, a WASM constraint auto-solver, crease-outlined blueprint PNGs (9 views, custom orbit, Y-axis section cuts, overhang/mold-draft/part heatmaps), DEFLATE-compressed `.3MF` exports, shop-ready `README_SHOP.md` build packets, a stateful stdio MCP v0.8.0 server, and a single-file All-in-WebGPU Studio streaming zero-copy WASM vertex buffers straight into WebGPU.

---

## Five Physical-World Domains in One Tiny Runtime

| Plastic Enclosure (3D Print) | Cement Fountain + 2-Part Mold |
| :---: | :---: |
| ![Plastic Enclosure](docs/assets/hero-enclosure.png) | ![Cement Fountain + Mold](docs/assets/hero-fountain-mold.png) |
| **Cedar Planter Box + Cut-List** | **Workshop Bench (FEA + 4×8 Sheet Nest)** |
| ![Cedar Planter](docs/assets/hero-planter.png) | ![Workshop Bench FEA](docs/assets/hero-bench.png) |

| Welded 5×8 Steel Trailer Frame (3D FEA + Tongue Weight %) |
| :---: |
| ![Welded Trailer FEA](docs/assets/hero-trailer-fea.png) |

### Blood-Native Crease-Outlined Blueprints & 2D Sheet-Nest Maps (Zero Browser Needed)

Rendered 100% inside `blood_render.wasm` (**`9.69 MB`** peak WASM heap — **`4.2×` lower** than v0.6.0's `40.3 MB`; `37.4 ms` for `detail: 'fast'` `960×640`, `137.9 ms` for `1200×800` 4-view RGB PNG): **banded 2× SSAA software Z-buffer** with vertex pre-projection & incremental edge stepping, Y-axis amber section-cut clipping (`sectionPct`/`sectionY`), per-vertex overhang/mold-draft & part-ID heatmaps, dihedral hard-crease & silhouette CAD ink outlines, bit-packed 5×7 bitmap labels, clean `(XZ)`/`(XY)`/`(ZY)` panel titles, cyan dimensions, inline `LOW → PEAK` FEA / `SAFE → >55DEG` / `DRAFT → UNDERCUT` legend bars, fast 2-way `Sub`/`Up` PNG filtering, and precomputed fixed-Huffman hash-chain LZ77 DEFLATE compression.

| Welded Trailer Frame (FEA Blueprint, `70.7 KB`) | Plastic Enclosure (Orthographic + Iso Blueprint, `80.4 KB`) |
| :---: | :---: |
| ![Welded Trailer Blueprint](docs/assets/blueprint-trailer.svg) | ![Plastic Enclosure Blueprint](docs/assets/blueprint-enclosure.svg) |

| Workshop Bench — Real 4×8 ft (`2440×1220 mm`) Baltic Birch MaxRects BSSF Nest (`7.4 KB`) |
| :---: |
| ![Workshop Bench Sheet Nest](docs/assets/sheet-nest-bench.svg) |

*Real carpentry math:* two `1524 × 610 mm` laminated benchtop plies plus a `3.2 mm` saw kerf and `6 mm` edge trims exceed `1220 mm` (`1235.2 > 1220`), so the Workshop Bench truthfully reports **2 sheets (`60.7%` waste)** instead of a hardcoded 1-sheet estimate — and `forge.optimize` automatically finds a **`1484 × 602 mm` 1-sheet bench** in `~168 ms` (`60` evals).

---

## Blood-Forward Kernel Stack (v0.8.0 — Zero Imports)

| Kernel | What Runs in Blood `wasm32` | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | **Upgraded in v0.8.0 (v102):** `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection` (strict-interior saddle-safe winding), collapse-safe offsets, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, watertight coplanar-safe 3D Solid Boolean CSG, **Quickhull 3D convex hull & multi-axis auto-orientation** (NaN-safe bbox, dead-zone-free `0.057°` dir dedup, `~0.5°` coplanar facet clustering, 6 cardinal + top 24 hull normals), **2.5D mesh slicer** (Y-bucketed active-triangle slicing, perimeter/infill/skin hatch clipping, straddle-rejected inward-normal + curved-hole-bridge thin-wall detector, downward-BVH support volume), NaN/winding-safe halfedge validator, BVH + strict-interior Möller 1997 3D interference & containment, overhang & mold-draft DFM, binary `.STL` | `219,767 B` | **`201,247 B`** | **`80.6 KB`** | **`0`** | `21` |
| `blood_stiff.wasm` | `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, pinpoint instability diagnostics, 1D FFD cut-list, **2D MaxRects BSSF sheet nesting**, trailer balance | `51,680 B` | **`46,847 B`** | **`20.2 KB`** | **`0`** | `9` |
| `blood_render.wasm` | **v101:** banded 2× SSAA Z-buffer (`9.69 MB` peak RAM) + vertex pre-projection + incremental edge stepping + **Y-axis section cuts** (amber interior + gold rim) + **Blood-native FEA/DFM risk colormaps** + CAD silhouette/crease outlines (`edges`), bit-packed 5×7 font & HUD interpreter (`FEA_BAR` + `RISK_BAR`), **2D canvas rasterizer** (used for Blood-native 2.5D slice layer PNGs), CRC-32, Adler-32, **LUT-accelerated RFC 1951 hash-chain LZ77 DEFLATE**, Zlib, **fast 2-way Sub/Up PNG RGB**, **DEFLATE `.3MF`** (`7.9×` smaller!), and **zero-copy/`copy:true` WebGPU** packer | `57,072 B` | **`51,403 B`** | **`21.6 KB`** | **`0`** | `15` |
| **Combined** | Full CAD + 3D Boolean CSG + 2.5D Slicer + Quickhull 3D + 3D FEA + DFM + 1D/2D Nesting + Interference + Banded 2× SSAA Render + DEFLATE/PNG/3MF + GPU Packer | `328,519 B` | **`299,497 B`** | **`122.4 KB`** | **`0`** | `45` |

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding all three base64 WASM kernels + SDK + 5 recipes + shaders): **`846.9 KB`** (`867,238 B`) total, zero external network dependencies.

---

## Agent-Native Platform (v0.8.0)

Designed so AI agents prefer calling `blood-forge` directly over writing raw geometry code — with instant codemode ejection whenever custom logic is needed:

- **7 Declarative Human-Unit Builders (`sdk/builders.mjs`, `sdk/units.mjs`)** — `enclosure` (now preserving rounded `cornerR` WITH side cutouts via 3D boolean subtraction + single-manifold boolean-unioned `printParts`), `workbench`, `trailer`, `planter`, `fountain` (with optional `moldMode: 'boolean'`), `frame`, and `assembly` (with `shape: 'boolean'`, `toolOnly`, `subtract`, `unionWith`, `intersectWith`) accept natural metric/imperial inputs (`"5' 6\""`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`), patch cleanly with `patchSpec()`, and eject to exact-precision runnable ESM scripts via `specToCodemode()` / `report.toCodemode()`.
- **Goal-Driven WASM Constraint Auto-Solver (`sdk/optimize.mjs`)** — `forge.optimize()` searches declarative specs, codemode strings, or async builder functions directly in Blood WASM against `constraints` (or `goals`): `minSafetyFactor`, `maxDeflectionMm`, `tongueWeightRange`, `maxSheets`, `maxSticks`, `maxWeightKg`, `maxMassG`, `zeroInterference`, `zeroUndercuts`, and `fitsSinglePrintPlate` (up to `600` evals, even stride-sampling for oversized grids, returning `searchUsed`, `topCandidates`, `diffFromStart`, and `explanation`).
- **2.5D Mesh Slicer & Quickhull 3D Auto-Orientation (`sdk/slicer.mjs`, `sdk/print_bed.mjs`)** — `solid.convexHull()`, `solid.autoOrient()`, `solid.slice()`, `solid.sliceLayer()`, `report.slice()`, `report.toLayerSVG()`, and Blood-native `report.toLayerPNG()` compute print time, filament mass, support volume, thin-wall warnings, and toolpath layer previews entirely in zero-import WASM (`blood_poly.wasm` + `blood_render.wasm`). `packForPrintBed()` uses Quickhull multi-axis `autoOrient()` (keeping `placement.flipped` and adding `placement.orientation`) and exposes `bed.slice()`. Multi-part `autoOrient: true` slices arrange parts side-by-side (`10 mm` gap) so merged layer previews never overlap.
- **Shop-Ready Build Packets (`sdk/packet.mjs` — `README_SHOP.md`)** — `report.toShopMarkdown()` (including `## 3D Print Slice Estimate (2.5D)`, auto-populated on `3d_print` packets) and MCP `export_artifacts({ packet: true })` emit a complete fabrication packet: `README_SHOP.md`, `.stl`, DEFLATE-compressed `.3mf` (`7.9×` smaller), crease-outlined `.blueprint.svg` & `.blueprint.png`, `.report.json`, `.codemode.mjs`, plus `.dxf`/`.sheet-nest.svg` and merged `_bed.3mf`/`_bed.stl` where applicable.
- **Stateful Zero-Dep Stdio MCP v0.8.0 Server (`bin/blood-forge-mcp.mjs`)** — exposes **4 resources** (`llms.txt`, `SKILL.md`, `types.d.ts`, `builders.json`), **1 prompt** (`design-physical-object`), and **10 tools**: `get_catalog`, `get_docs`, `design`, `patch_design`, `optimize_design`, `inspect_build` (`summary | part | fea | cutlist [bySection] | sheetnest | bom | codemode | shopMarkdown | view | slice | layer` with 9 views, `yawDeg`/`pitchDeg`, `sectionPct`/`sectionY`, `colorBy: material|fea|overhang|mold_draft|part`, `edges`, `detail: fast|high`, slicer options, and `format: png|svg|json`), `build_and_verify`, `diff_builds`, `check_interference`, and `export_artifacts` (`packet: true`, `sliceJson`, `layerSvg`, `layerPng`).
- **WebGPU Studio v0.8.0 (`web/webgpu_studio.js`)** — streams **zero-copy** `Float32Array` vertex/normal/FEA-beam/ground-grid views directly from `blood_render.wasm` linear memory into `device.queue.writeBuffer(...)` and drops raw views after upload (with `{ copy: true }` available on `packStudioScene`). Exposes `getVersions`, `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `slice`, `getSliceLayerSVG`, `getSliceLayerPNG`, `getBlueprintPNG`, `getSheetNestSVG`, and `exportDXF` on `window.__BLOOD_FORGE_API__` & `postMessage`.

### MCP Client Configuration

```json
{
  "mcpServers": {
    "blood-forge": {
      "command": "node",
      "args": ["/path/to/blood-forge/bin/blood-forge-mcp.mjs"]
    }
  }
}
```

### CLI Quick Commands (v0.8.0)

```bash
# Discover schemas, catalog, docs, skill, and TypeScript definitions
node bin/blood-forge.mjs builders                # all 7 declarative builders
node bin/blood-forge.mjs builders enclosure      # detailed schema + cutout coord docs
node bin/blood-forge.mjs catalog | docs | skill | types

# Optimize a workbench to fit 1 sheet & emit complete shop fabrication packet
node bin/blood-forge.mjs design --spec bench.json \
  --optimize '{"goals":{"maxSheets":1,"minSafetyFactor":2.0},"objective":"waste"}' \
  --out-dir ./out --out-name bench --packet

# Fast headless back/section-cut/part-ID PNG inspection without launching a browser
node bin/blood-forge.mjs design --spec enclosure.json \
  --view back --section-pct 55 --color-by part --detail fast --out-dir ./out --out-name check --png

# 2.5D mesh slice estimate + Quickhull auto-orientation + layer SVG/PNG previews
node bin/blood-forge.mjs design --spec enclosure.json \
  --slice --layer-svg --layer-png --layer-pct 40 --nozzle 0.4 --layer-height 0.2 --infill 20 --auto-orient \
  --out-dir ./out --out-name enc

# Pure stdout JSON (writes no stray files when --out-dir is omitted)
node bin/blood-forge.mjs design --spec enclosure.json --json

# Run custom codemode scripts or diff revisions
node bin/blood-forge.mjs run examples/04_workshop_bench.mjs --out-dir ./out --out-name bench --stl --3mf --svg --dxf --json
node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json
```

---

## Upstream Test Suite Parity & Verification

| Suite | Target | Result |
| --- | --- | --- |
| `blood test` (native Blood workspace) | `blood_poly` (incl. 8 3D Boolean CSG tests + 10 Quickhull/2.5D slicer/winding tests) + `blood_stiff` + `blood_render` (multi-band, section cuts, DFM risk, `RISK_BAR`, Blood-native FEA colormap) | **49/49 passed** |
| `tests/test_earcut_upstream.mjs` | All **61** official `mapbox/earcut` JSON fixtures (`expected.json`) on `dist/blood_poly.wasm` | **61/61 passed** |
| `tests/test_pynite_upstream.mjs` | **10** real `JWock82/Pynite` textbook tests on `dist/blood_stiff.wasm` | **10/10 passed** |
| `tests/test_slicer_quickhull.mjs` | Item #3 (`versions.poly === 102`): Quickhull 3D manifoldness/volume/containment, multi-axis `autoOrient` + `packForPrintBed` (`tray=180°`, `L-tilt=42.23°`, `cone=180°`, `enc=0°`, `bed=22.19g`), slicer conservation (`100%=79.36g`, `err=0.00%`, support `6.19g→0g`, `enc=75.8 ms`), thin-wall detection (`0.30mm` flagged@`0.4` / clean@`0.25`, `enc` clean=`1.8mm`, `0.25mm` fin caught=`0.25mm`), layer SVG (`10.8 KB`) & Blood-native PNG (`mid=34.0 KB`, `skin=39.7 KB`, `0` cavity leaks), MCP `v0.8.0` + CLI (`poly` heap `1.69 MB < 16 MB`, `0` imports, `21` exports) | **6/6 passed** |
| `tests/test_dogfood_item3_slicer.mjs` | Item #3 dogfood (`npm run test:dogfood-slicer`): MCP `v0.8.0` thin-wall repair (`22→0` magenta px), lid flip=`180°` (`4.70g→0.00g`), side-by-side `spanX=232.0 mm`, packet + `bed.3mf` (`2` meshes); Quickhull + `autoOrient` (`nema17=44.91°`, `T=123.61°`, `tray=154.06°`, `cone=165°`, `thin=40.12°`), `sph48`/torus/mold/scales, `bedLarge` (`4` meshes, `3,263 B`) & `bedSmall` (`2` plates, `0` collisions); nested rings (bosses + island `0` leaks/`16` hits), `64`/`45°`/`280`-seg thin walls, `negY=22.32g`, `rect`/`grid` diff=`0.2%`, `8` boundary planes; CLI full packet, auto-populated `README_SHOP.md`, clean CWD `--json`, codemode round-trip (`0.00g` diff); 35-iter endurance, bit-exact determinism, heaps (`poly=2.56 MB`, `render=4.75 MB < 16 MB`), empty/flat/tet & `0`-import invariants | **5/5 passed** |
| `tests/test_slicer_quickhull_torture.mjs` | Item #3 torture (`npm run test:slicer-torture`): Quickhull stress (`10` noise levels, `sph64=3,968` tris, `fib500=996` tris, `2000:1`, scales, leading/mixed `NaN`/Inf & degenerate clouds); `autoOrient` (`10` small tilts `0.1°–2.0°`, `8` near-`0°`/`180°` Rodrigues, `24/24` golden-spiral SO(3) incl. `i=21`, all `<1 mm²` overhang); Morse torus saddles (`y=10`/`30` `outer=2, hole=0, ~237 mm²`), `11` micro-offsets, equal/unequal kissing lobes (both orders); 3-level doll (`0` leaks, `152/88/24` hits), concave comb `8` angles (`0` leaks, `spread=0.02%`), threshold continuum, `0.30 mm` curved hole bridge (`0.3 mm`), `600`-seg fin `5/5`; BVH shield (`1840<1880 mm³`), `4000`-layer cap (`124 g`), `Swiss36` (`2,352` segs, `11.1 ms`), `bead48` (`err=0.00%`, `41.2 ms`), Y-bucket diff `0.04 mm³`, `poly` heap `3.25 MB < 16 MB` | **5/5 passed** |
| `tests/test_boolean_3d.mjs` | Zero-import 3D Solid Boolean CSG (`versions.poly >= 101`): Box-Box matrix (overlap/flush/coplanar/identical/cavity/disjoint), curved primitives (`cyl-through-box`, cross-pipe, sphere-box, chained `genus=2`), rounded enclosure w/ 4-face cutouts (`genus=6`, `66.9 ms`) + single-manifold `printParts` + `cornerR=0` fast path, declarative `assembly` booleans, `fountain` `moldMode:'boolean'` (`4.24 L` halves, `components=1`) | **5/5 passed** |
| `tests/test_dogfood_item2_boolean3d.mjs` | Item #2 dogfood: 15 rounded enclosure sizes + 3 extreme cutout cases + MCP loop (`bed.3mf` `2` meshes, `27,065` amber px), 12-op NEMA-17 manifold (`genus=7`, `54.35 cm³`, `82,929` amber px) + 90°/45° hollow steel saddle copes + 2×2 grid + oblique pipe, empty-boolean warning/hint → MCP patch recovery (`genus=2`) → codemode SDK & CLI round-trip, `fountain` `moldMode:'boolean'` optimization (`1°→10°`, `9.8 kg`) + CLI `--packet`, 40-op endurance (`poly` heap `2.44 MB < 16 MB`, bit-exact determinism, `0` imports) | **5/5 passed** |
| `tests/test_boolean_3d_torture.mjs` | Item #2 torture (`npm run test:boolean3d-torture`): shallow angles (`0.2°`, `1.0°`, 1° cone) & `32` vs `33` segs, micro-offset continuum (`19` gap offsets × 3 ops + `10` step offsets × 2 ops across `±1e-11` to `±1e-4`, zero dead-zone), topology splits/2-comp/ortho+fig-8 tori/mirrored/pinch contacts, 64-seg sphere-cyl (`25.5 ms` sub, `23.6 ms` int, `4,408` tris) + scale extremes (`0.5`, `5000`, `100000 mm`), 5 rounded enclosures + 3 boolean fountains incl. `moldGap: 0` zero interference (`48`-seg matched revolve, `poly` heap `2.69 MB < 16 MB`) | **5/5 passed** |
| `tests/test_blood_render.mjs` | RFC CRC-32 (`0xCBF43926`) & Adler-32 (`0x11E60398`), DEFLATE/Zlib vs Node `zlib` (`61.0×` XML + `100 KB` multi-block stored fallback), fast 2-way Sub/Up PNG RGB (filters `[1, 2]`, exact pixel round-trip), DEFLATE `.3MF` (`135,282 B → 17,067 B`, **`7.9×` smaller**), banded 2× SSAA (`all=111.3 ms`, `iso=114.2 ms`, `fast=38.6 ms`, **`heap=9.69 MB`**, crease diff `44,796 B`), 9 views + custom orbit + `sectionPct=50` (`15,635` amber px) + `overhang`/`mold_draft`/`part` + single-arena SVG, zero-copy & `copy:true` WebGPU packer | **7/7 passed** |
| `tests/test_dogfood_item1_render.mjs` | Item #1 dogfood: MCP 4-face cutout inspection (`back≠front`, `left≠right`, `iso_back` cut `25,121` amber px), fountain draft repair (`1°→8°`, `915 KB` diff) + lazy cross-domain DFM, 360° orbit + underside + extreme sizes (`320×240`, `600×1000`, `1600×480`) + clip edges, 30-iter endurance (`heap=10.31 MB`, `copy:true` intact, `noEdge < edge`), 7 compressed `.3MF` archives (`hi_fountain_96`: `340,484 B → 55,256 B`, `6.2×`) + CLI `--packet` vision flags | **5/5 passed** |
| `tests/test_recipes.mjs` | All **5** flagship domains: watertightness, binary `.STL`, compressed `.3MF`, FEA safety factors, trailer tongue weight (`12.1%`), 1D cut-lists, 2-sheet 4×8 nesting on Workshop Bench | **5/5 passed** |
| `tests/test_agent_dx.mjs` | Placement helpers, `Solid.wallWithCutouts()` (`genus=4`), pinpoint FEA diagnostics, `forge.assembly().verify()`, SVG blueprint XML, CLI | **5/5 passed** |
| `tests/test_dogfood_agent_loops.mjs` | Multi-turn change requests, `diffReports`, `SINGULAR_DOF`, balance sweep, hotspot upsizing, fountain draft repair, floating-shelf detection, CLI guards | **5/5 passed** |
| `tests/test_v04_features.mjs` | MaxRects 2D nesting, BVH + Möller 1997 interference, 1:1 `.DXF`/`.SVG`, `packForPrintBed`, `1200×800` PNG, CLI `--dxf`/`--print-bed` | **7/7 passed** |
| `tests/test_mcp_server.mjs` | Zero-dep stdio JSON-RPC 2.0 MCP server (`v0.8.0`, `console.log`→`stderr`, PNG, `diff_builds`, `check_interference`, `export_artifacts`) | **All passed** |
| `tests/test_v05_agent_platform.mjs` | Unit parser, 7 declarative builders, 4 optimizer scenarios, labeled PNG (`all`/`iso`), MCP v0.8.0 session (`prompts`, `builders.json`, `design`, `patch_design`, `optimize_design`, `inspect_build` vision flags, `packet: true`), dogfood regressions (rounded `cornerRApplied=6` + single-manifold `enclosure_body`), CLI `builders enclosure`, render flags & clean CWD `--json` | **All passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 15 recipe×mode sweeps, codemode re-solve, RPC, v0.4/v0.5 features, v0.6.1 (`versions.render === 101`, `zeroCopy === true`, fast `960×640` cut/part PNG, `3MF DEFLATE`), and **v0.8.0** slicer & Quickhull (`poly v102`, `mass=100.89g`, `svg=35611B`, layer PNG `640×480`) on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

---

## Declarative & Codemode Quickstart (Node 20+, Browser, or Workers)

Zero runtime npm dependencies. Start declaratively with natural human units, or drop down to raw `CrossSection` / `Solid` / `FrameModel` codemode anytime:

```js
import { createForge } from 'blood-forge';

const forge = await createForge(); // loads blood_poly, blood_stiff, and blood_render WASM kernels

const v1 = forge.design({
  kind: 'trailer',
  deckLength: '8 ft',
  deckWidth: '5 ft',
  payload: '3000 lb',
  railSection: 'shs_1_5x1_5x0120',
});
const opt = await forge.optimize(v1.spec, {
  goals: { minSafetyFactor: 2.5, tongueWeightRange: [11, 13] },
  objective: 'mass',
  direction: 'min',
});

const shopMd = opt.bestReport.toShopMarkdown();
const pngFast = opt.bestReport.toBlueprintPNG({ view: 'back', sectionPct: 55, colorBy: 'part', detail: 'fast' });
const mfBytes = opt.bestReport.to3MF(); // DEFLATE-compressed inside blood_render.wasm
const codemodeScript = opt.bestReport.toCodemode();
```

---

## Live WebGPU Studio Modes

1. **PBR Solid** — 3-point metallic/roughness studio lighting with orbit/zoom and ground grid
2. **Section Cut** — interactive Y-axis clipping plane exposing hollow walls, tubes, and mold interiors
3. **Overhang DFM** — per-vertex 3D-print overhang heatmap driven by `blood_poly.wasm`
4. **Mold Draft DFM** — pull-axis draft & undercut heatmap (`≥3°` green → shallow amber → undercut magenta)
5. **FEA Stress & Deflection** — deformed 3D structural beam prisms packed zero-copy in `blood_render.wasm` from `blood_stiff.wasm` stations with `0×–45×` deflection exaggeration and von Mises utilization colormap

---

## Build & Verify from Source

```bash
# Requires Blood v0.0.23 + clang-20/wasm-ld-20 + wasmshake (optional if using prebuilt dist/*.wasm)
bash scripts/build_all.sh
blood lint crates/blood_render

# Run all 17 Node verification suites (Earcut, Pynite, Slicer & Quickhull, Item #3 Dogfood, Slicer Torture, 3D Boolean CSG, Item #2 Dogfood, 3D Boolean Torture, blood_render, Item #1 Dogfood, Recipes, DX, Dogfood, v0.4, MCP, v0.5, WGSL)
npm test

# Render showcase Blood-rasterized blueprints & sheet-nest SVG, then pack single-file Studio
npm run blueprints
npm run pack

# Real Dawn WebGPU headless verification (Playwright + Pillow)
python3 tests/verify_webgpu.py
```

---

## License & Attributions

MIT License — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for upstream attributions to **mapbox/earcut** (ISC), **elalish/manifold** (Apache-2.0), **JWock82/Pynite** (MIT), and algorithmic references for MaxRects BSSF (Jylänki), triangle–triangle intersection (Möller 1997), RFC 1950/1951 (Zlib/DEFLATE), and PNG adaptive filtering.

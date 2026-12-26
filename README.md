# blood-forge

**Agent-native physical-world CAD + 3D Structural FEA + DFM + Cut-List + Constraint Auto-Solver powered by zero-import Blood `v0.0.23` WebAssembly and WebGPU.**

Live Studio: **https://wink-.github.io/blood-forge/**

`blood-forge` ports proven open-source geometry and structural engineering libraries with real upstream test suites into compact, zero-import Blood `wasm32` kernels (`57.0 KB` gzipped **combined**), paired with a zero-dependency TypeScript/ESM SDK, declarative human-unit builders, a WASM constraint auto-solver, labeled pure-JS blueprint PNGs, shop-ready `README_SHOP.md` build packets, a stateful stdio MCP v0.5 server, and a single-file All-in-WebGPU Studio.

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

### Labeled Z-Buffered Blueprints & 2D Sheet-Nest Maps (Zero Browser Needed)

Agents get readable `1200×800` SVG **and** direct RGB PNG blueprints (`report.toBlueprintPNG({ view: 'all' | 'top' | 'iso' | 'front' | 'right' })`, returned inline by MCP `design`, `patch_design`, `optimize_design`, and `build_and_verify`) with a built-in 5×7 bitmap font, clean `(XZ)`/`(XY)`/`(ZY)` panel labels, depth-attenuated shading (so recessed wall cutouts stand out clearly against interior walls), cyan dimension callouts, an inline `LOW → PEAK` FEA gradient legend bar, and footer engineering stats.

| Welded Trailer Frame (FEA Blueprint, `87.6 KB`) | Plastic Enclosure (Orthographic + Iso Blueprint, `84.0 KB`) |
| :---: | :---: |
| ![Welded Trailer Blueprint](docs/assets/blueprint-trailer.svg) | ![Plastic Enclosure Blueprint](docs/assets/blueprint-enclosure.svg) |

| Workshop Bench — Real 4×8 ft (`2440×1220 mm`) Baltic Birch MaxRects BSSF Nest (`7.4 KB`) |
| :---: |
| ![Workshop Bench Sheet Nest](docs/assets/sheet-nest-bench.svg) |

*Real carpentry math:* two `1524 × 610 mm` laminated benchtop plies plus a `3.2 mm` saw kerf and `6 mm` edge trims exceed `1220 mm` (`1235.2 > 1220`), so the Workshop Bench truthfully reports **2 sheets (`60.7%` waste)** instead of a hardcoded 1-sheet estimate — and `forge.optimize` automatically finds a **`1484 × 602 mm` 1-sheet bench** in `~231 ms` (`60` evals).

---

## Agent-Native Platform (v0.5.0)

Designed so AI agents prefer calling `blood-forge` directly over writing raw geometry code — with instant codemode ejection whenever custom logic is needed:

- **7 Declarative Human-Unit Builders (`sdk/builders.mjs`, `sdk/units.mjs`)** — `enclosure`, `workbench`, `trailer`, `planter`, `fountain`, `frame`, and `assembly` accept natural metric/imperial inputs (`"5' 6\""`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`), patch cleanly with `patchSpec()` (`addCutouts`, `removeCutoutIndex`, `addParts`, `removeParts`, `addMembers`, `addLoads`), and eject to exact-precision runnable ESM scripts via `specToCodemode()` / `report.toCodemode()`.
- **Goal-Driven WASM Constraint Auto-Solver (`sdk/optimize.mjs`)** — `forge.optimize()` searches declarative specs, codemode strings, or async builder functions directly in Blood WASM against `constraints` (or `goals`): `minSafetyFactor`, `maxDeflectionMm`, `tongueWeightRange`, `maxSheets`, `maxSticks`, `maxWeightKg`, `maxMassG`, `zeroInterference`, `zeroUndercuts`, and `fitsSinglePrintPlate` (up to `600` evals, even stride-sampling for oversized grids, returning `searchUsed`, `topCandidates`, `diffFromStart`, and `explanation`).
- **Shop-Ready Build Packets (`sdk/packet.mjs` — `README_SHOP.md`)** — `report.toShopMarkdown()` and MCP `export_artifacts({ packet: true })` emit a complete fabrication packet: `README_SHOP.md` (mm/in envelope, engineering metrics, FEA hotspots, trailer balance, DFM, per-section 1D cut-lists, 2D sheet nest, BOM, warnings/hints, normalized spec), `.stl`, `.3mf`, `.blueprint.svg`, `.blueprint.png`, `.report.json`, `.codemode.mjs`, plus `.dxf`/`.sheet-nest.svg` and merged `_bed.3mf`/`_bed.stl` where applicable.
- **Stateful Zero-Dep Stdio MCP v0.5 Server (`bin/blood-forge-mcp.mjs`)** — exposes **4 resources** (`llms.txt`, `SKILL.md`, `types.d.ts`, `builders.json`), **1 prompt** (`design-physical-object`), and **10 tools**: `get_catalog`, `get_docs`, `design`, `patch_design`, `optimize_design`, `inspect_build` (`summary | part | fea | cutlist [bySection] | sheetnest | bom | codemode | shopMarkdown | view`), `build_and_verify`, `diff_builds`, `check_interference`, and `export_artifacts` (`packet: true`).
- **Real-World Dogfood Accuracy** — blind cold-start agent audits surfaced and fixed: continuous full-length trailer side rails (`rail_L`/`rail_R`) with strictly **per-section** 1D cut-lists (`cutListsBySection`, never mixing HSS profiles on one stick), true `atan2(hw, tongueL)` A-frame miter half-angle (`34°` on 5×8), real catalog IDs in `feaHotspots`, `steelVolumeCm3` excluding running gear, merged 2-body enclosure `printParts` (`enclosure_body`, `enclosure_lid_assembly`), body-colored mounting ears, split body/lid filament mass & BOM, honest `cornerRApplied`, depth-shaded blueprint cutouts, inline FEA `LOW → PEAK` legend bar, clean `(XZ)`/`(XY)`/`(ZY)` axis labels, and exact decimal `specToCodemode` round-trips.
- **WebGPU Studio v0.5 (`web/webgpu_studio.js`)** — live Codemode JS editor, dynamic sliders, **Sheet Nesting** SVG, **3D Interference** cards, one-click **`STL` / `SVG` / `DXF` / `3MF`**, and Agent RPC (`window.__BLOOD_FORGE_API__` & `postMessage`) exposing `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `getBlueprintPNG`, `getSheetNestSVG`, and `exportDXF`.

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

### CLI Quick Commands (v0.5.0)

```bash
# Discover schemas, catalog, docs, skill, and TypeScript definitions
node bin/blood-forge.mjs builders                # all 7 declarative builders
node bin/blood-forge.mjs builders enclosure      # detailed schema + cutout coord docs
node bin/blood-forge.mjs catalog | docs | skill | types

# Optimize a workbench to fit 1 sheet & emit complete shop fabrication packet
node bin/blood-forge.mjs design --spec bench.json \
  --optimize '{"goals":{"maxSheets":1,"minSafetyFactor":2.0},"objective":"waste"}' \
  --out-dir ./out --out-name bench --packet

# Pure stdout JSON (writes no stray files when --out-dir is omitted)
node bin/blood-forge.mjs design --spec enclosure.json --json

# Eject to codemode or run custom scripts directly
node bin/blood-forge.mjs run examples/04_workshop_bench.mjs --out-dir ./out --out-name bench --stl --3mf --svg --dxf --json
node bin/blood-forge.mjs run examples/05_trailer_frame.mjs --params '{"payloadKg":1600,"axleOffsetPct":66}' --out-dir ./out --out-name v2 --svg --json --diff ./out/v1.report.json
node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json
```

---

## WASM Kernel Footprint (Zero Imports)

| Kernel | Upstream Port | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection`, collapse-safe offsets, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, NaN/winding-safe halfedge validator, **BVH + strict-interior Möller 1997 3D interference & containment**, overhang & mold-draft DFM, binary `.STL` | `97,411 B` | **`88,358 B`** | **`36.8 KB`** | **`0`** | `16` |
| `blood_stiff.wasm` | `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, pinpoint instability diagnostics, 1D FFD cut-list, **2D MaxRects BSSF sheet nesting**, trailer balance | `51,680 B` | **`46,847 B`** | **`20.2 KB`** | **`0`** | `9` |
| **Combined** | Full CAD + 3D FEA + DFM + 1D/2D Nesting + Interference engine | `149,091 B` | **`135,205 B`** | **`57.0 KB`** | **`0`** | `25` |

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding both base64 WASM kernels + SDK + units/builders/optimize/packet/codemode/diff/Z-buffer blueprint/sheet-nest/DXF/print-bed/assembly helpers + 5 recipes + shaders): **`582.8 KB`** total, zero external network dependencies.

---

## Upstream Test Suite Parity & Verification

| Suite | Target | Result |
| --- | --- | --- |
| `blood test` (native Blood workspace) | `blood_poly` + `blood_stiff` (incl. 10 Pynite cases, pinpoint FEA diagnostics, offset-collapse & NaN/inverted-mesh rejection, MaxRects 2D nesting, BVH + Möller 1997 interference) | **21/21 passed** |
| `tests/test_earcut_upstream.mjs` | All **61** official `mapbox/earcut` JSON fixtures (`expected.json`) on `dist/blood_poly.wasm` | **61/61 passed** |
| `tests/test_pynite_upstream.mjs` | **10** real `JWock82/Pynite` textbook tests (Logan 5.30, McGuire Ex 5.4 3D truss, torsion, end releases, sloped beam, 45°/90° rotation, `1.2D+1.6L` envelopes, instability detection) on `dist/blood_stiff.wasm` | **10/10 passed** |
| `tests/test_recipes.mjs` | All **5** flagship domains: watertightness (`openEdges === 0`), binary `.STL`, ZIP+XML `.3MF`, FEA safety factors, real trailer tongue weight (`12.1%` at `63%` axle), 1D cut-lists, real 2-sheet 4×8 nesting on Workshop Bench | **5/5 passed** |
| `tests/test_agent_dx.mjs` | Placement helpers, `Solid.wallWithCutouts()` (`genus=4`), pinpoint FEA diagnostics (`N3.DX`, `DEGENERATE_SECTION`, `NO_SUPPORTS`, valid catalog keys), `forge.assembly().verify()`, SVG blueprint XML, CLI | **5/5 passed** |
| `tests/test_dogfood_agent_loops.mjs` | Multi-turn change requests, `diffReports`, `SINGULAR_DOF` + combo-case typo warnings, real trailer balance sweep (`1.0% → 12.1% → 17.1%`), hotspot section upsizing (`setSection`), fountain draft repair, `15 mm` floating-shelf detection (`detachedParts`), kernel/SDK guards, CLI `docs`/`skill`/`diff`/`--json`/JSON `SyntaxError` | **5/5 passed** |
| `tests/test_v04_features.mjs` | MaxRects 2D invariants + kerf/margin/grain-lock + Workshop Bench 4×8 nest + SVG XML; BVH + Möller 1997 (separated, flush, overlap, diagonal, containment) + `strictInterference`/`allowOverlap`; 1:1 `.DXF` (`AC1009`) + hairline `.SVG`; `packForPrintBed` auto-flip + `Y=0` + multi-plate `.3MF`/`.STL`; pure-Node `zlib` `1200×800` RGB PNG blueprint check; CLI `--dxf` & `--print-bed` | **7/7 passed** |
| `tests/test_mcp_server.mjs` | Zero-dep stdio JSON-RPC 2.0 MCP server (`initialize`, `resources`, `tools`, `get_catalog`, `get_docs`, `build_and_verify` returning `1200×800` PNG, `console.log`→`stderr`, `diff_builds`, `check_interference`, `export_artifacts`) | **All passed** |
| `tests/test_v05_agent_platform.mjs` | Natural unit parser; all **7** declarative builders (0 interference + Shop Markdown + Codemode round-trip); **4** optimizer scenarios (trailer `80` evals `195.6 ms`, `rhs_2x3x0120`, `82.31 kg`, `SF=2.93`, `TW=12.9%`; workbench 1-sheet `60` evals `231.1 ms`, `1484×602 mm`; fountain `10°`, `9.8 kg`; codemode sweep); labeled bitmap-text PNG (`view=all` & `iso`); MCP v0.5 (`prompts`, `builders.json`, `design`, `patch_design`, `optimize_design`, `inspect_build`, `packet: true`); dogfood regressions (2 merged enclosure `printParts`, body-blue ears, split filament BOM, `cornerRApplied=0`, continuous per-section trailer cut-lists, `34°` miter, `steelVolumeCm3`, catalog hotspot IDs, exact codemode `SF`, `goals` alias, `searchUsed`, stride-sampling, CLI `builders enclosure`, clean CWD `--json`) | **All passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 5 recipes × 5 modes, `#codeBox`+`#runBtn`, ESM `setCode` dynamic sliders + SVG/STL/3MF exports, `postMessage` Agent RPC (`SINGULAR_DOF` → repaired), meta-free HUD sync, v0.4 Sheet Nesting / DXF / PNG, and v0.5 `design`/`patchDesign`/`optimizeDesign`/`ejectCodemode`/Shop Markdown/RPC on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

---

## Declarative & Codemode Quickstart (Node 20+, Browser, or Workers)

Zero runtime npm dependencies. Start declaratively with natural human units, or drop down to raw `CrossSection` / `Solid` / `FrameModel` codemode anytime:

```js
import { createForge } from 'blood-forge';

const forge = await createForge();

// Declarative build + targeted patch + WASM constraint auto-solver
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

// Outputs: shop packet Markdown, labeled PNG (all/top/iso/front/right), DXF, STL, 3MF, or eject to codemode JS
const shopMd = opt.bestReport.toShopMarkdown();
const pngBytes = opt.bestReport.toBlueprintPNG({ view: 'iso' });
const codemodeScript = opt.bestReport.toCodemode();
```

Run any of the 5 flagship recipes directly from CLI:

```bash
node examples/01_plastic_enclosure.mjs
node examples/02_cement_water_feature.mjs
node examples/03_cedar_planter.mjs
node examples/04_workshop_bench.mjs
node examples/05_trailer_frame.mjs
```

---

## Live WebGPU Studio Modes

1. **PBR Solid** — 3-point metallic/roughness studio lighting with orbit/zoom and ground grid
2. **Section Cut** — interactive Y-axis clipping plane exposing hollow walls, tubes, and mold interiors
3. **Overhang DFM** — per-vertex 3D-print overhang heatmap driven by `blood_poly.wasm`
4. **Mold Draft DFM** — pull-axis draft & undercut heatmap (`≥3°` green → shallow amber → undercut magenta)
5. **FEA Stress & Deflection** — deformed 3D structural beam prisms driven by `blood_stiff.wasm` stations with `0×–45×` deflection exaggeration and von Mises utilization colormap

Plus a live **Codemode JS Editor** with dynamic slider syncing, **FEA diagnostic / interference / agent-hint banners**, **1D stock cut-list & 2D sheet-nesting SVG visualizer**, **Trailer Tongue-Weight % gauge (10–15% safe band)**, copyable **Agent JSON**, one-click **`STL` / `SVG` / `DXF` / `3MF` export**, and programmatic `window.__BLOOD_FORGE_API__` / `postMessage` RPC control.

---

## Build & Verify from Source

```bash
# Requires Blood v0.0.23 + clang-20/wasm-ld-20 + wasmshake (optional if using prebuilt dist/*.wasm)
bash scripts/build_all.sh

# Run Node 22 WASM parity + Agent DX + dogfood + v0.4 + MCP + v0.5 + WGSL lint
npm test

# Render showcase Z-buffered SVG blueprints & sheet-nest SVG, then pack single-file Studio
npm run blueprints
npm run pack

# Real Dawn WebGPU headless verification (Playwright + Pillow)
python3 tests/verify_webgpu.py
```

---

## License & Attributions

MIT License — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for upstream attributions to **mapbox/earcut** (ISC), **elalish/manifold** (Apache-2.0), **JWock82/Pynite** (MIT), and algorithmic references for MaxRects BSSF (Jylänki) and triangle–triangle intersection (Möller 1997).

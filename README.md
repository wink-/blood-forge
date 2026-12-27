# blood-forge

**Agent-native physical-world CAD + 3D Structural FEA + DFM + Cut-List + Constraint Auto-Solver + 2× SSAA Render/DEFLATE Engine powered by zero-import Blood `v0.0.23` WebAssembly and WebGPU.**

Live Studio: **https://wink-.github.io/blood-forge/**

`blood-forge` ports proven open-source geometry, structural engineering, rasterization, and compression pipelines into three compact, zero-import Blood `wasm32` kernels (**`75.6 KB`** gzip-9 **combined**, `0` imports, `40` exports), paired with a zero-dependency TypeScript/ESM SDK, declarative human-unit builders, a WASM constraint auto-solver, crease-outlined blueprint PNGs, DEFLATE-compressed `.3MF` exports, shop-ready `README_SHOP.md` build packets, a stateful stdio MCP v0.6 server, and a single-file All-in-WebGPU Studio streaming zero-copy WASM vertex buffers straight into WebGPU.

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

Rendered 100% inside `blood_render.wasm` (`148 ms` for `1200×800` 4-view RGB PNG): **2× SSAA software Z-buffer**, dihedral hard-crease & silhouette CAD ink outlines, depth-attenuated shading, bit-packed 5×7 bitmap labels, clean `(XZ)`/`(XY)`/`(ZY)` panel titles, cyan dimensions, inline `LOW → PEAK` FEA legend bar, adaptive PNG filtering (`None`/`Sub`/`Up`/`Paeth`), and hash-chain LZ77 DEFLATE compression. Even **with** added CAD ink outlines, the adaptive Blood PNG encoder *shrank* the trailer blueprint SVG from `87.6 KB` to **`70.1 KB`**.

| Welded Trailer Frame (FEA Blueprint, `70.1 KB`) | Plastic Enclosure (Orthographic + Iso Blueprint, `79.9 KB`) |
| :---: | :---: |
| ![Welded Trailer Blueprint](docs/assets/blueprint-trailer.svg) | ![Plastic Enclosure Blueprint](docs/assets/blueprint-enclosure.svg) |

| Workshop Bench — Real 4×8 ft (`2440×1220 mm`) Baltic Birch MaxRects BSSF Nest (`7.4 KB`) |
| :---: |
| ![Workshop Bench Sheet Nest](docs/assets/sheet-nest-bench.svg) |

*Real carpentry math:* two `1524 × 610 mm` laminated benchtop plies plus a `3.2 mm` saw kerf and `6 mm` edge trims exceed `1220 mm` (`1235.2 > 1220`), so the Workshop Bench truthfully reports **2 sheets (`60.7%` waste)** instead of a hardcoded 1-sheet estimate — and `forge.optimize` automatically finds a **`1484 × 602 mm` 1-sheet bench** in `~168 ms` (`60` evals).

---

## Blood-Forward Kernel Stack (v0.6.0 — Zero Imports)

| Kernel | What Runs in Blood `wasm32` | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection`, collapse-safe offsets, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, NaN/winding-safe halfedge validator, **BVH + strict-interior Möller 1997 3D interference & containment**, overhang & mold-draft DFM, binary `.STL` | `97,411 B` | **`88,358 B`** | **`36.7 KB`** | **`0`** | `16` |
| `blood_stiff.wasm` | `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, pinpoint instability diagnostics, 1D FFD cut-list, **2D MaxRects BSSF sheet nesting**, trailer balance | `51,680 B` | **`46,847 B`** | **`20.0 KB`** | **`0`** | `9` |
| `blood_render.wasm` | **New in v0.6:** 2× SSAA Z-buffer + CAD silhouette/dihedral hard-crease outlines (`edges: true`), bit-packed 5×7 bitmap font & command-buffer HUD renderer, IEEE 802.3 CRC-32, Adler-32, **RFC 1951 hash-chain LZ77 DEFLATE** (with stored-block fallback), Zlib, **adaptive-filter PNG RGB**, **DEFLATE-compressed PKZIP `.3MF`** (`8.2×` smaller!), and **zero-copy Blood → WebGPU** vertex/normal/FEA-beam/grid packer | `51,582 B` | **`46,289 B`** | **`19.0 KB`** | **`0`** | `15` |
| **Combined** | Full CAD + 3D FEA + DFM + 1D/2D Nesting + Interference + 2× SSAA Render + DEFLATE/PNG/3MF + GPU Packer | `200,673 B` | **`181,494 B`** | **`75.6 KB`** | **`0`** | `40` |

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding all three base64 WASM kernels + SDK + 5 recipes + shaders): **`633.1 KB`** total, zero external network dependencies.

---

## Agent-Native Platform (v0.6.0)

Designed so AI agents prefer calling `blood-forge` directly over writing raw geometry code — with instant codemode ejection whenever custom logic is needed:

- **7 Declarative Human-Unit Builders (`sdk/builders.mjs`, `sdk/units.mjs`)** — `enclosure`, `workbench`, `trailer`, `planter`, `fountain`, `frame`, and `assembly` accept natural metric/imperial inputs (`"5' 6\""`, `"3/4 in"`, `"3000 lb"`, `"400 lbf"`, `"6 deg"`), patch cleanly with `patchSpec()` (`addCutouts`, `removeCutoutIndex`, `addParts`, `removeParts`, `addMembers`, `addLoads`), and eject to exact-precision runnable ESM scripts via `specToCodemode()` / `report.toCodemode()`.
- **Goal-Driven WASM Constraint Auto-Solver (`sdk/optimize.mjs`)** — `forge.optimize()` searches declarative specs, codemode strings, or async builder functions directly in Blood WASM against `constraints` (or `goals`): `minSafetyFactor`, `maxDeflectionMm`, `tongueWeightRange`, `maxSheets`, `maxSticks`, `maxWeightKg`, `maxMassG`, `zeroInterference`, `zeroUndercuts`, and `fitsSinglePrintPlate` (up to `600` evals, even stride-sampling for oversized grids, returning `searchUsed`, `topCandidates`, `diffFromStart`, and `explanation`).
- **Shop-Ready Build Packets (`sdk/packet.mjs` — `README_SHOP.md`)** — `report.toShopMarkdown()` and MCP `export_artifacts({ packet: true })` emit a complete fabrication packet: `README_SHOP.md`, `.stl`, DEFLATE-compressed `.3mf` (`8.2×` smaller), crease-outlined `.blueprint.svg` & `.blueprint.png`, `.report.json`, `.codemode.mjs`, plus `.dxf`/`.sheet-nest.svg` and merged `_bed.3mf`/`_bed.stl` where applicable.
- **Stateful Zero-Dep Stdio MCP v0.6 Server (`bin/blood-forge-mcp.mjs`)** — exposes **4 resources** (`llms.txt`, `SKILL.md`, `types.d.ts`, `builders.json`), **1 prompt** (`design-physical-object`), and **10 tools**: `get_catalog`, `get_docs`, `design`, `patch_design`, `optimize_design`, `inspect_build` (`summary | part | fea | cutlist [bySection] | sheetnest | bom | codemode | shopMarkdown | view`), `build_and_verify`, `diff_builds`, `check_interference`, and `export_artifacts` (`packet: true`).
- **WebGPU Studio v0.6 (`web/webgpu_studio.js`)** — streams **zero-copy** `Float32Array` vertex/normal/FEA-beam/ground-grid views directly from `blood_render.wasm` linear memory into `device.queue.writeBuffer(...)`, removing the JS `buildSolidVertices` pipeline. Exposes `getVersions`, `design`, `patchDesign`, `optimizeDesign`, `ejectCodemode`, `getShopMarkdown`, `getBlueprintPNG`, `getSheetNestSVG`, and `exportDXF` on `window.__BLOOD_FORGE_API__` & `postMessage`.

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

### CLI Quick Commands (v0.6.0)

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

# Run custom codemode scripts or diff revisions
node bin/blood-forge.mjs run examples/04_workshop_bench.mjs --out-dir ./out --out-name bench --stl --3mf --svg --dxf --json
node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json
```

---

## Upstream Test Suite Parity & Verification

| Suite | Target | Result |
| --- | --- | --- |
| `blood test` (native Blood workspace) | `blood_poly` + `blood_stiff` + `blood_render` (`0` lint findings on `blood_render`) | **28/28 passed** |
| `tests/test_earcut_upstream.mjs` | All **61** official `mapbox/earcut` JSON fixtures (`expected.json`) on `dist/blood_poly.wasm` | **61/61 passed** |
| `tests/test_pynite_upstream.mjs` | **10** real `JWock82/Pynite` textbook tests on `dist/blood_stiff.wasm` | **10/10 passed** |
| `tests/test_blood_render.mjs` | RFC CRC-32 (`0xCBF43926`) & Adler-32 (`0x11E60398`), DEFLATE/Zlib vs Node `zlib` (`69.6×` XML ratio + `100 KB` multi-block stored fallback), adaptive PNG RGB (filters `[1, 4]` + chunk CRCs), DEFLATE `.3MF` (`135,282 B → 16,476 B`, **`8.2×` smaller**), 2× SSAA crease-outlined blueprint PNG (`148.0 ms`, `58.9 KB`, crease diff `40,221 B`), zero-copy WebGPU views (`verts.buffer === memory.buffer`, `5,256` PBR / `5,988` FEA verts, `444` line verts) | **6/6 passed** |
| `tests/test_recipes.mjs` | All **5** flagship domains: watertightness, binary `.STL`, compressed `.3MF`, FEA safety factors, trailer tongue weight (`12.1%`), 1D cut-lists, 2-sheet 4×8 nesting on Workshop Bench | **5/5 passed** |
| `tests/test_agent_dx.mjs` | Placement helpers, `Solid.wallWithCutouts()` (`genus=4`), pinpoint FEA diagnostics, `forge.assembly().verify()`, SVG blueprint XML, CLI | **5/5 passed** |
| `tests/test_dogfood_agent_loops.mjs` | Multi-turn change requests, `diffReports`, `SINGULAR_DOF`, balance sweep, hotspot upsizing, fountain draft repair, floating-shelf detection, CLI guards | **5/5 passed** |
| `tests/test_v04_features.mjs` | MaxRects 2D nesting, BVH + Möller 1997 interference, 1:1 `.DXF`/`.SVG`, `packForPrintBed`, `1200×800` PNG, CLI `--dxf`/`--print-bed` | **7/7 passed** |
| `tests/test_mcp_server.mjs` | Zero-dep stdio JSON-RPC 2.0 MCP server (`v0.6.0`, `console.log`→`stderr`, PNG, `diff_builds`, `check_interference`, `export_artifacts`) | **All passed** |
| `tests/test_v05_agent_platform.mjs` | Unit parser, 7 declarative builders, 4 optimizer scenarios, labeled PNG (`all`/`iso`), MCP v0.6 session (`prompts`, `builders.json`, `design`, `patch_design`, `optimize_design`, `inspect_build`, `packet: true`), dogfood regressions, CLI `builders enclosure` & clean CWD `--json` | **All passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 15 recipe×mode sweeps, codemode re-solve, RPC, v0.4/v0.5 features, and **v0.6** (`versions.render === 100`, `zeroCopy === true`, `3MF DEFLATE 135275B → 16469B`) on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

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
const pngBytes = opt.bestReport.toBlueprintPNG({ view: 'iso', edges: true });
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

# Run all 10 Node verification suites (Earcut, Pynite, blood_render, Recipes, DX, Dogfood, v0.4, MCP, v0.5, WGSL)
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

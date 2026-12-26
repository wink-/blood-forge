# blood-forge

**Lightweight, codemode-first physical-world CAD + 3D Structural FEA + DFM + Cut-List builder powered by zero-import Blood `v0.0.23` WebAssembly and WebGPU.**

Live Studio: **https://wink-.github.io/blood-forge/**

`blood-forge` ports proven open-source geometry and structural engineering libraries with real upstream test suites into compact, zero-import Blood `wasm32` kernels (`57.0 KB` gzipped **combined**), paired with a zero-dependency TypeScript/ESM SDK, a zero-dependency stdio MCP server for autonomous AI agents, and a single-file All-in-WebGPU Studio.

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

### Headless 4-View Z-Buffered Blueprints & 2D Sheet-Nest Maps (Zero Browser Needed)

Agents can render dimensioned orthographic (`TOP`, `FRONT`, `RIGHT`) + isometric `1200×800` SVG blueprints (`report.toBlueprintSVG()` / `--svg`) **or** direct RGB PNG bytes (`report.toBlueprintPNG()`, returned inline by the MCP `build_and_verify` tool). Each panel is rasterized with a zero-dependency pure-JS **2× SSAA software Z-buffer** encoded as PNG inside crisp vector dimension callouts.

| Welded Trailer Frame (FEA Blueprint, `82.6 KB`) | Plastic Enclosure (Orthographic + Iso Blueprint, `55.9 KB`) |
| :---: | :---: |
| ![Welded Trailer Blueprint](docs/assets/blueprint-trailer.svg) | ![Plastic Enclosure Blueprint](docs/assets/blueprint-enclosure.svg) |

| Workshop Bench — Real 4×8 ft (`2440×1220 mm`) Baltic Birch MaxRects BSSF Nest (`7.4 KB`) |
| :---: |
| ![Workshop Bench Sheet Nest](docs/assets/sheet-nest-bench.svg) |

*Real carpentry math:* two `1524 × 610 mm` laminated benchtop plies plus a `3.2 mm` saw kerf and `6 mm` edge trims exceed `1220 mm` (`1235.2 > 1220`), so the Workshop Bench truthfully reports **2 sheets (`60.7%` waste)** instead of a hardcoded 1-sheet estimate.

---

## WASM Kernel Footprint (Zero Imports)

| Kernel | Upstream Port | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection`, collapse-safe offsets, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, NaN/winding-safe halfedge validator, **BVH + strict-interior Möller 1997 3D interference & containment**, overhang & mold-draft DFM, binary `.STL` | `97,411 B` | **`88,358 B`** | **`36.8 KB`** | **`0`** | `16` |
| `blood_stiff.wasm` | `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, pinpoint instability diagnostics, 1D FFD cut-list, **2D MaxRects BSSF sheet nesting**, trailer balance | `51,680 B` | **`46,847 B`** | **`20.2 KB`** | **`0`** | `9` |
| **Combined** | Full CAD + 3D FEA + DFM + 1D/2D Nesting + Interference engine | `149,091 B` | **`135,205 B`** | **`57.0 KB`** | **`0`** | `25` |

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding both base64 WASM kernels + SDK + codemode/diff/Z-buffer blueprint/sheet-nest/DXF/print-bed/assembly helpers + 5 recipes + shaders): **`467.8 KB`** total, zero external network dependencies.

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
| `tests/test_mcp_server.mjs` | Zero-dep stdio JSON-RPC 2.0 MCP server (`initialize`, `notifications/initialized`, `ping`, `resources/list`+`read`, `tools/list`, `get_catalog`, `get_docs`, `build_and_verify` returning `1200×800` PNG, `console.log`→`stderr` isolation, `diff_builds`, `check_interference`, `export_artifacts` writing all 7 formats) | **All passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 5 recipes × 5 modes, `#codeBox`+`#runBtn` live re-solve, ESM `setCode` dynamic sliders + SVG/STL/3MF exports, `postMessage` Agent RPC (`SINGULAR_DOF` → repaired `ok=true`), meta-free HUD sync, and v0.4 Sheet Nesting SVG / DXF / Blueprint PNG / RPC on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

---

## Agent-Native DX & Fabrication Pipeline (v0.4)

Everything an autonomous AI agent needs to build, verify, interference-check, nest, diff, self-repair, export for fabrication, and visually inspect physical parts:

- **2D Sheet-Goods Nesting (`blood_stiff.wasm` + `sdk/sheet_nest.mjs`)** — MaxRects BSSF with kerf padding, edge margins, optional grain-lock (`allowRotate: false`), multi-sheet overflow, and dimensioned dark-theme SVG cutting maps (`forge.nestSheets(...)`, `.withSheetNest(...)`, `report.toSheetNestSVG()`).
- **Exact 3D Interference Detection (`blood_poly.wasm` + `sdk/poly.mjs`)** — strict AABB reject → flat AABB BVH → strict-interior Möller 1997 triangle–triangle intersection + 3-ray majority-vote enclosed containment (`solidA.intersects(solidB, tol)`, `verify(..., { checkInterference, strictInterference })`, `{ allowOverlap: true }`). Flush-touching faces never trigger false positives.
- **1:1 `.DXF` / Laser `.SVG` + Print-Bed Auto-Layout (`sdk/export_dxf.mjs`, `sdk/print_bed.mjs`)** — AutoCAD R12 (`AC1009`) DXF (`SHEET`, `CUT`, `HOLES`, `LABELS`) and `1:1 mm` hairline `0.1 mm` SVG on `CrossSection.toDXF()/toSVG()` and `SheetNestResult.toDXF()`, plus `forge.packForPrintBed()` / `report.toPrintBed()` overhang auto-flipping (`rotateX(180)` when gain `> 1.0 mm²`), `Y=0` seating, and multi-plate `.3MF`/`.STL` export.
- **Zero-Dependency Stdio MCP Server (`bin/blood-forge-mcp.mjs`)** — `node bin/blood-forge-mcp.mjs` (or `blood-forge-mcp` bin) exposes 3 resources (`blood-forge://llms.txt`, `SKILL.md`, `types.d.ts`) and 6 tools (`get_catalog`, `get_docs`, `build_and_verify` returning composite `1200×800` PNG via `renderBlueprintPNG`, `diff_builds`, `check_interference`, `export_artifacts`).
- **Indented-Safe Codemode, Diagnostics, Diffs & Blueprints (`llms.txt`, `SKILL.md`, `sdk/index.d.ts`)** — `normalizeCodemodeScript()` handles indented `import`/`export` snippets cleanly; `diffReports()` tracks Euclidean `centerShiftMm`, metric/FEA/balance/cut-list deltas; `FrameModel` emits pinpoint `{ kind, node, dof, member, section, hint }` diagnostics and top-3 hotspots.
- **Agent CLI (`bin/blood-forge.mjs`)** — `catalog`, `types`, `docs`, `skill`, `diff <before.json> <after.json>`, and `run <script.mjs> | --eval` with `--params`, `--out-dir`, `--out-name`, `--stl`, `--3mf`, `--svg`, `--dxf`, `--print-bed`, `--json`, `--diff`, and `--color-by material|fea`.
- **WebGPU Studio Agent RPC Bridge (`web/webgpu_studio.js`)** — live `#codeBox`+`#runBtn`, **Sheet Nesting** SVG in `Cut-List & BOM`, **3D Interference** cards in `Analysis`, one-click **`STL` / `SVG` / `DXF` / `3MF`**, `window.__BLOOD_FORGE_API__`, and `window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*')` (incl. `getBlueprintPNG`, `getSheetNestSVG`, `exportDXF`).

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

### CLI Quick Commands

```bash
# Discover exact materials, sections, conventions, and TypeScript definitions
node bin/blood-forge.mjs catalog
node bin/blood-forge.mjs docs
node bin/blood-forge.mjs skill
node bin/blood-forge.mjs types

# Build Workshop Bench & emit STL, 3MF, blueprint SVG, AutoCAD R12 DXF, and JSON report
node bin/blood-forge.mjs run examples/04_workshop_bench.mjs --out-dir ./out --out-name bench --stl --3mf --svg --dxf --json

# Auto-orient & pack 3D-printable enclosure onto a 250×210 mm build plate
node bin/blood-forge.mjs run examples/01_plastic_enclosure.mjs --out-dir ./out --out-name enc --print-bed --json

# Iterate with changed params and inspect semantic diff against v1
node bin/blood-forge.mjs run examples/05_trailer_frame.mjs --params '{"payloadKg":1600,"axleOffsetPct":66}' --out-dir ./out --out-name v2 --svg --json --diff ./out/v1.report.json
node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json
```

---

## Codemode Quickstart (Node 20+, Browser, or Workers)

Zero runtime npm dependencies. Agents read `llms.txt` / `sdk/index.d.ts` and compose physical builds directly:

```js
import { createForge } from 'blood-forge';

const forge = await createForge();
const { CrossSection, Solid, FrameModel, diffReports } = forge;

// 1. Hollow wall with horizontal cutout + placement helpers
const baseProfile = CrossSection.roundedRect(110, 76, 7, 6, true);
const base = baseProfile.extrude(2.6).restOnFloor();
const frontWall = Solid.wallWithCutouts(96, 32, 2.6, [
  { type: 'roundedRect', x: 0, y: 10, w: 10, h: 4.5, r: 1.8 },
], { name: 'front_wall' }).placeOnTopOf(base).align({ maxZ: 38 });

// 2. 3D structural FEA (mm / N / MPa, right-handed Y-up)
const frame = new FrameModel()
  .addNode('N0', 0, 0, 0).defSupport('N0', true, true, true, true, true, true)
  .addNode('N1', 1500, 0, 0)
  .addMaterial('Steel', 'steel_a500b')
  .addSection('RHS', 'rhs_2x3x0120')
  .addMember('M0', 'N0', 'N1', 'Steel', 'RHS')
  .addMemberDistLoad('M0', 'FY', -1.2, -1.2, 0, null, 'Live');

// 3. 1-call verify (with interference check + sheet nest) + fabrication exports
const v1 = forge.assembly('My Build')
  .addMany([base, frontWall])
  .withFrame(frame, { Live: 1.5 })
  .withCutList([{ label: 'Side rail', length: 1200 }, { label: 'End rail', length: 500 }], 2438, 3.2)
  .withSheetNest([{ label: 'Base Panel', width: 110, height: 76, qty: 1 }], 2440, 1220, { kerf: 3.2, margin: 6 })
  .verify('3d_print', { checkInterference: true });

// baseProfile.toDXF(), baseProfile.toSVG()
// v1.toJSON(), v1.toSTL(), v1.to3MF(), v1.toDXF(), v1.toSheetNestSVG(), v1.toBlueprintSVG(), v1.toBlueprintPNG()
// const bed = v1.toPrintBed({ bedW: 250, bedD: 210 }); bed.to3MF(); bed.toSTL();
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

# Run Node 22 WASM parity + Agent DX + dogfood loops + v0.4 + MCP + WGSL lint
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

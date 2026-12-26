# blood-forge

**Lightweight, codemode-first physical-world CAD + 3D Structural FEA + DFM + Cut-List builder powered by zero-import Blood `v0.0.23` WebAssembly and WebGPU.**

Live Studio: **https://wink-.github.io/blood-forge/**

`blood-forge` ports proven open-source geometry and structural engineering libraries with real upstream test suites into compact, zero-import Blood `wasm32` kernels (`48.2 KB` gzipped **combined**), paired with a zero-dependency TypeScript/ESM SDK designed for autonomous AI agents (codemode) and a single-file All-in-WebGPU Studio.

---

## Five Physical-World Domains in One Tiny Runtime

| Plastic Enclosure (3D Print) | Cement Fountain + 2-Part Mold |
| :---: | :---: |
| ![Plastic Enclosure](docs/assets/hero-enclosure.png) | ![Cement Fountain + Mold](docs/assets/hero-fountain-mold.png) |
| **Cedar Planter Box + Cut-List** | **Workshop Bench (FEA)** |
| ![Cedar Planter](docs/assets/hero-planter.png) | ![Workshop Bench FEA](docs/assets/hero-bench.png) |

| Welded 5×8 Steel Trailer Frame (3D FEA + Tongue Weight %) |
| :---: |
| ![Welded Trailer FEA](docs/assets/hero-trailer-fea.png) |

### Headless 4-View Z-Buffered Blueprint SVGs (Zero Browser Needed)

Agents can render dimensioned orthographic (`TOP`, `FRONT`, `RIGHT`) + isometric `1200×800` SVG blueprints straight from Node (`report.toBlueprintSVG()` or `blood-forge run ... --svg`). Each panel is rasterized with a zero-dependency pure-JS **2× SSAA software Z-buffer** encoded as an inline PNG (zero painter-sort occlusion artifacts!) inside crisp vector SVG dimension callouts and title blocks — shrinking the enclosure blueprint from `752.5 KB` down to **`55.9 KB`**.

| Welded Trailer Frame (FEA Blueprint, `82.6 KB`) | Plastic Enclosure (Orthographic + Iso Blueprint, `55.9 KB`) |
| :---: | :---: |
| ![Welded Trailer Blueprint](docs/assets/blueprint-trailer.svg) | ![Plastic Enclosure Blueprint](docs/assets/blueprint-enclosure.svg) |

---

## WASM Kernel Footprint (Zero Imports)

| Kernel | Upstream Port | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection`, collapse-safe offsets, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, NaN/winding-safe halfedge validator, overhang & mold-draft DFM, binary `.STL` | `78,344 B` | **`70,570 B`** | **`30.2 KB`** | **`0`** | `15` |
| `blood_stiff.wasm` | `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, pinpoint instability diagnostics, 1D FFD cut-list, trailer balance | `45,685 B` | **`41,497 B`** | **`18.0 KB`** | **`0`** | `8` |
| **Combined** | Full CAD + 3D FEA + DFM + Cut-List engine | `124,029 B` | **`112,067 B`** | **`48.2 KB`** | **`0`** | `23` |

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding both base64 WASM kernels + SDK + codemode/diff/Z-buffer blueprint/assembly helpers + 5 recipes + shaders): **`384.9 KB`** total, zero external network dependencies.

---

## Upstream Test Suite Parity & Dogfooding

| Suite | Target | Result |
| --- | --- | --- |
| `blood test` (native Blood workspace) | `blood_poly` + `blood_stiff` (incl. 10 Pynite cases, pinpoint FEA diagnostics, offset-collapse & NaN/inverted-mesh rejection) | **19/19 passed** |
| `tests/test_earcut_upstream.mjs` | All **61** official `mapbox/earcut` JSON fixtures (`expected.json`) on `dist/blood_poly.wasm` | **61/61 passed** |
| `tests/test_pynite_upstream.mjs` | **10** real `JWock82/Pynite` textbook tests (Logan 5.30, McGuire Ex 5.4 3D truss, torsion, end releases, sloped beam, 45°/90° rotation, `1.2D+1.6L` envelopes, instability detection) on `dist/blood_stiff.wasm` | **10/10 passed** |
| `tests/test_recipes.mjs` | All **5** flagship domains: watertightness (`openEdges === 0`), binary `.STL`, ZIP+XML `.3MF`, FEA safety factors, real trailer tongue weight (`12.1%` at `63%` axle), cut-lists | **5/5 passed** |
| `tests/test_agent_dx.mjs` | Placement helpers, `Solid.wallWithCutouts()` (`genus=4`), pinpoint FEA diagnostics (`N3.DX`, `DEGENERATE_SECTION`, `NO_SUPPORTS`, valid catalog keys), `forge.assembly().verify()`, SVG blueprint XML, CLI | **5/5 passed** |
| `tests/test_dogfood_agent_loops.mjs` | Multi-turn change requests, `diffReports`, `SINGULAR_DOF` + combo-case typo warnings, real trailer balance sweep (`1.0% → 12.1% → 17.1%`), hotspot section upsizing (`setSection`), fountain draft repair, `15 mm` floating-shelf detection (`detachedParts`), kernel/SDK guards, CLI `docs`/`skill`/`diff`/`--json`/JSON `SyntaxError` | **5/5 passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 5 recipes × 5 modes, `#codeBox`+`#runBtn` live re-solve, ESM `setCode` dynamic sliders + SVG/STL/3MF exports, and `postMessage` Agent RPC (`SINGULAR_DOF` → repaired `ok=true`) on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

---

## Agent-Native DX & Change-Response Protocol (v0.3)

Everything an autonomous AI agent needs to build, verify, diff, diagnose, self-repair, and visually inspect physical parts:

- **`llms.txt` & `SKILL.md`** — conventions (Y-up, `mm`/`N`/`N/mm`/`MPa`/`kg`, no-bare-import rule for CLI/Studio scripts, self-weight & FEA member-name rules), valid catalog keys, and copy-paste parametric templates.
- **Strict `sdk/index.d.ts`** — literal unions (`MaterialId`, `SectionId`, load dirs, `DomainKind`), `FrameHotspot`, `PartSummary`, `DetachedPart`, `ReportDiff`, and fluent `this` chaining.
- **Pinpoint Diagnostics & Hotspots (`blood_stiff.wasm` + `sdk/stiff.mjs`)** — structured `{ kind, node, dof, member, section, pivot, hint }` errors, combo-case typo / zero-active-load warnings, top-3 `fea.hotspots`, and iterative mutators (`.setSection()`, `.setMemberSection()`, `.setMaterial()`).
- **Assembly Self-Checks (`sdk/assembly.mjs`)** — `partsSummary`, automatic floating/detached part detection (`detachedParts`, default `floatingTolMm = 1.5 mm`; `{ allowFloating: true }` for exploded assemblies), and per-stick fabrication cut plans (`cutListSticks`).
- **Revision Diffing & Codemode Compiler (`sdk/codemode.mjs`)** — `normalizeCodemodeScript()`, `compileCodemodeScript()`, and `diffReports(before, after)` returning metric deltas, `partsAdded`/`partsRemoved`/`partsMoved` (Euclidean `centerShiftMm`), `feaDelta`, `balanceDelta`, `cutListDelta`, and warning diffs.
- **2× SSAA Z-Buffered Blueprint SVGs (`sdk/blueprint.mjs`)** — zero-dependency pure-JS Z-buffer + RFC 1951 fixed-Huffman inline PNG panels with crisp vector SVG dimension lines and smart material-color fallback when solid names don't match FEA member IDs.
- **Agent CLI (`bin/blood-forge.mjs`)** — `catalog`, `types`, `docs`, `skill`, `diff <before.json> <after.json>`, and `run <script.mjs> | --eval` with `--params`, `--out-dir`, `--out-name`, `--stl`, `--3mf`, `--svg`, `--json`, `--diff`, and `--color-by material|fea` (structured JSON errors on failure).
- **WebGPU Studio Agent RPC Bridge (`web/webgpu_studio.js`)** — live `#codeBox`+`#runBtn` with dynamic `meta.defaults`/`meta.sliders` syncing (clearing stale params on meta-free scripts), `Export .STL`/`.SVG`/`.3MF`, `window.__BLOOD_FORGE_API__`, and `window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*')`.

```bash
# Discover exact materials, sections, conventions, and TypeScript definitions
node bin/blood-forge.mjs catalog
node bin/blood-forge.mjs docs
node bin/blood-forge.mjs skill
node bin/blood-forge.mjs types

# Build v1 and emit watertight STL, 3MF, Z-buffered SVG blueprint, and JSON report
node bin/blood-forge.mjs run examples/05_trailer_frame.mjs --out-dir ./out --out-name v1 --stl --3mf --svg --json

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
const base = CrossSection.roundedRect(110, 76, 7, 6, true).extrude(2.6).restOnFloor();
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

// 3. 1-call verify + export JSON / STL / 3MF / Z-buffered 4-view Blueprint SVG
const v1 = forge.assembly('My Build')
  .addMany([base, frontWall])
  .withFrame(frame, { Live: 1.5 })
  .withCutList([{ label: 'Side rail', length: 1200 }, { label: 'End rail', length: 500 }], 2438, 3.2)
  .verify('3d_print');
// v1.toJSON(), v1.toSTL(), v1.to3MF(), v1.toBlueprintSVG()
// Iterative mutation: frame.setSection('RHS', 'rhs_2x4x0120'); diffReports(v1, v2);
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

Plus a live **Codemode JS Editor** with dynamic slider syncing, **FEA diagnostic & agent-hint banners**, **1D stock cut-list nesting visualizer**, **Trailer Tongue-Weight % gauge (10–15% safe band)**, copyable **Agent JSON**, one-click **`.STL` / `.SVG` / `.3MF` export**, and programmatic `window.__BLOOD_FORGE_API__` / `postMessage` RPC control.

---

## Build & Verify from Source

```bash
# Requires Blood v0.0.23 + clang-20/wasm-ld-20 + wasmshake (optional if using prebuilt dist/*.wasm)
bash scripts/build_all.sh

# Run Node 22 WASM parity + Agent DX + dogfood loops + WGSL lint
npm test

# Render showcase Z-buffered SVG blueprints & pack single-file Studio
npm run blueprints
npm run pack

# Real Dawn WebGPU headless verification (Playwright + Pillow)
python3 tests/verify_webgpu.py
```

---

## License & Attributions

MIT License — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for upstream attributions to **mapbox/earcut** (ISC), **elalish/manifold** (Apache-2.0), and **JWock82/Pynite** (MIT).

# blood-forge

**Lightweight, codemode-first physical-world CAD + 3D Structural FEA + DFM + Cut-List builder powered by zero-import Blood `v0.0.23` WebAssembly and WebGPU.**

Live Studio: **https://wink-.github.io/blood-forge/**

`blood-forge` ports proven open-source geometry and structural engineering libraries with real upstream test suites into compact, zero-import Blood `wasm32` kernels (`47.8 KB` gzipped **combined**), paired with a zero-dependency TypeScript/ESM SDK designed for autonomous AI agents (codemode) and a single-file All-in-WebGPU Studio.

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

### Headless 4-View Blueprint SVGs (Zero Browser Needed)

Agents can render dimensioned orthographic (`TOP`, `FRONT`, `RIGHT`) + isometric `1200×800` SVG blueprints straight from Node (`report.toBlueprintSVG()` or `blood-forge run ... --svg`) to visually self-check alignment, proportions, and FEA stress before export. Generating these blueprints immediately caught and fixed a `3.2 mm` floating USB-C bezel in the flagship plastic enclosure recipe.

| Welded Trailer Frame (FEA Blueprint) | Plastic Enclosure (Orthographic + Iso Blueprint) |
| :---: | :---: |
| ![Welded Trailer Blueprint](docs/assets/blueprint-trailer.svg) | ![Plastic Enclosure Blueprint](docs/assets/blueprint-enclosure.svg) |

---

## WASM Kernel Footprint (Zero Imports)

| Kernel | Upstream Port | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection`, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, halfedge validator, overhang & mold-draft DFM, binary `.STL` | `77,407 B` | **`69,697 B`** | **`29.8 KB`** | **`0`** | `15` |
| `blood_stiff.wasm` | `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, pinpoint instability diagnostics, 1D FFD cut-list, trailer balance | `45,685 B` | **`41,497 B`** | **`18.0 KB`** | **`0`** | `8` |
| **Combined** | Full CAD + 3D FEA + DFM + Cut-List engine | `123,092 B` | **`111,194 B`** | **`47.8 KB`** | **`0`** | `23` |

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding both base64 WASM kernels + SDK + blueprint/assembly helpers + 5 recipes + shaders): **`346.7 KB`** total, zero external network dependencies.

---

## Upstream Test Suite Parity

| Suite | Target | Result |
| --- | --- | --- |
| `blood test` (native Blood workspace) | `blood_poly` + `blood_stiff` (incl. all 10 Pynite textbook cases + pinpoint FEA diagnostics) | **18/18 passed** |
| `tests/test_earcut_upstream.mjs` | All **61** official `mapbox/earcut` JSON fixtures (`expected.json`) on `dist/blood_poly.wasm` | **61/61 passed** |
| `tests/test_pynite_upstream.mjs` | **10** real `JWock82/Pynite` textbook tests (Logan 5.30, McGuire Ex 5.4 3D truss, torsion, end releases, sloped beam, 45°/90° rotation, `1.2D+1.6L` envelopes, instability detection) on `dist/blood_stiff.wasm` | **10/10 passed** |
| `tests/test_recipes.mjs` | All **5** flagship domains: watertightness (`openEdges === 0`), binary `.STL`, ZIP+XML `.3MF`, FEA safety factors, tongue weight (10–15%), cut-lists | **5/5 passed** |
| `tests/test_agent_dx.mjs` | Agent-Native v0.2 DX: placement helpers, `Solid.wallWithCutouts()` (`genus=4`), pinpoint FEA diagnostics (`N3.DX`, `DEGENERATE_SECTION`, `NO_SUPPORTS`, valid catalog keys), `forge.assembly().verify()`, SVG blueprint XML, `bin/blood-forge.mjs` CLI | **5/5 passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 5 recipes × 5 visual modes + live Codemode edit/re-solve on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

---

## Agent-Native DX (v0.2)

Everything an autonomous AI agent needs to build, verify, diagnose, and visually inspect physical parts in one shot:

- **`llms.txt` & `SKILL.md`** — compact conventions (Y-up, `mm`/`N`/`MPa`/`kg`, 2D-vs-3D booleans), valid catalog keys, and copy-paste codemode templates.
- **Strict `sdk/index.d.ts`** — literal union types (`MaterialId`, `SectionId`, `NodalLoadDir`, `MemberPtLoadDir`, `MemberDistLoadDir`, `DomainKind`) and fluent `this` chaining on `FrameModel`.
- **Pinpoint FEA diagnostics (`blood_stiff.wasm` + `sdk/stiff.mjs`)** — structured `{ kind, node, dof, member, section, pivot, hint }` errors for `SINGULAR_DOF` (e.g., `N3.DX`), `SINGULAR_MEMBER_RELEASE`, `ZERO_LENGTH_MEMBER`, `DEGENERATE_SECTION`, `NO_SUPPORTS`, and invalid catalog keys.
- **Placement helpers & vertical wall cutouts (`sdk/poly.mjs`)** — `.bbox()`, `.restOnFloor()`, `.centerXZ()`, `.placeOnTopOf(other, gap)`, `.align({ ... })`, and `Solid.wallWithCutouts(w, h, t, cutouts, meta)` for horizontal USB-C ports, vents, and windows.
- **1-call Assembly Builder (`sdk/assembly.mjs`)** — `forge.assembly(title).add(...).withFrame(...).withCutList(...).withTrailerBalance(...).verify(domain)` returning `.toJSON()`, `.toSTL()`, `.to3MF()`, and `.toBlueprintSVG()`.
- **4-View Blueprint SVG (`sdk/blueprint.mjs`)** — zero-browser `TOP`/`FRONT`/`RIGHT` dimensioned orthographic + flat-Lambert/FEA isometric `1200×800` SVG generator (`centroid painter-sort`).
- **Agent CLI (`bin/blood-forge.mjs`)** — machine-readable `catalog`, `types`, and `run <script.mjs> | --eval` with `--params`, `--out-dir`, `--stl`, `--3mf`, and `--svg`.

```bash
# Discover exact materials, sections, and TypeScript definitions
node bin/blood-forge.mjs catalog
node bin/blood-forge.mjs types

# Run a recipe and emit watertight STL, 3MF, and 4-view dimensioned SVG blueprint
node bin/blood-forge.mjs run examples/05_trailer_frame.mjs --out-dir ./out --stl --3mf --svg

# One-liner inline codemode evaluation
node bin/blood-forge.mjs run --eval "async function build(f){ return f.assembly('Enclosure').add(f.Solid.wallWithCutouts(100,40,3,[{type:'roundedRect',x:0,y:14,w:10,h:4.5,r:1.8}]).restOnFloor()).verify('3d_print'); }" --svg
```

---

## Codemode Quickstart (Node 20+, Browser, or Workers)

Zero runtime npm dependencies. Agents read `llms.txt` / `sdk/index.d.ts` and compose physical builds directly:

```js
import { createForge } from 'blood-forge';

const forge = await createForge();
const { CrossSection, Solid, FrameModel } = forge;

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

// 3. 1-call verify + export JSON / STL / 3MF / 4-view Blueprint SVG
const report = forge.assembly('My Build')
  .addMany([base, frontWall])
  .withFrame(frame, { Live: 1.5 })
  .withCutList([{ label: 'Side rail', length: 1200 }, { label: 'End rail', length: 500 }], 2438, 3.2)
  .verify('3d_print');
// report.toJSON(), report.toSTL(), report.to3MF(), report.toBlueprintSVG()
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

Plus a live **Codemode JS Editor**, parameter sliders, **1D stock cut-list nesting visualizer**, **Trailer Tongue-Weight % gauge (10–15% safe band)**, copyable **Agent JSON**, and one-click **`.STL` / `.3MF` export**.

---

## Build & Verify from Source

```bash
# Requires Blood v0.0.23 + clang-20/wasm-ld-20 + wasmshake (optional if using prebuilt dist/*.wasm)
bash scripts/build_all.sh

# Run Node 22 WASM parity + Agent DX suites + WGSL lint + single-file pack
npm test
npm run pack

# Real Dawn WebGPU headless verification (Playwright + Pillow)
python3 tests/verify_webgpu.py
```

---

## License & Attributions

MIT License — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for upstream attributions to **mapbox/earcut** (ISC), **elalish/manifold** (Apache-2.0), and **JWock82/Pynite** (MIT).

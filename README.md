# blood-forge

**Lightweight, codemode-first physical-world CAD + 3D Structural FEA + DFM + Cut-List builder powered by zero-import Blood `v0.0.23` WebAssembly and WebGPU.**

Live Studio: **https://wink-.github.io/blood-forge/**

`blood-forge` ports proven open-source geometry and structural engineering libraries with real upstream test suites into compact, zero-import Blood `wasm32` kernels (`47.5 KB` gzipped **combined**), paired with a zero-dependency TypeScript/ESM SDK designed for autonomous AI agents (codemode) and a single-file All-in-WebGPU Studio.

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

---

## WASM Kernel Footprint (Zero Imports)

| Kernel | Upstream Port | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection`, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, halfedge validator, overhang & mold-draft DFM, binary `.STL` | `77,407 B` | **`69,697 B`** | **`30.3 KB`** | **`0`** | `15` |
| `blood_stiff.wasm` | `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, 1D FFD cut-list, trailer balance | `44,704 B` | **`40,620 B`** | **`17.9 KB`** | **`0`** | `8` |
| **Combined** | Full CAD + 3D FEA + DFM + Cut-List engine | `122,111 B` | **`110,317 B`** | **`47.5 KB`** | **`0`** | `23` |

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding both base64 WASM kernels + SDK + 5 recipes + shaders): **`314.7 KB`** total, zero external network dependencies.

---

## Upstream Test Suite Parity

| Suite | Target | Result |
| --- | --- | --- |
| `blood test` (native Blood workspace) | `blood_poly` + `blood_stiff` (incl. all 10 Pynite textbook cases) | **17/17 passed** |
| `tests/test_earcut_upstream.mjs` | All **61** official `mapbox/earcut` JSON fixtures (`expected.json`) on `dist/blood_poly.wasm` | **61/61 passed** |
| `tests/test_pynite_upstream.mjs` | **10** real `JWock82/Pynite` textbook tests (Logan 5.30, McGuire Ex 5.4 3D truss, torsion, end releases, sloped beam, 45°/90° rotation, `1.2D+1.6L` envelopes, instability detection) on `dist/blood_stiff.wasm` | **10/10 passed** |
| `tests/test_recipes.mjs` | All **5** flagship domains: watertightness (`openEdges === 0`), binary `.STL`, ZIP+XML `.3MF`, FEA safety factors, tongue weight (10–15%), cut-lists | **5/5 passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 5 recipes × 5 visual modes + live Codemode edit/re-solve on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

---

## Codemode Quickstart (Node 20+, Browser, or Workers)

Zero runtime npm dependencies. Agents read `sdk/index.d.ts` and compose physical builds directly:

```js
import { createForge } from 'blood-forge';

const forge = await createForge();
const { CrossSection, Solid, FrameModel, optimizeCutList, export3MF } = forge;

// 1. Hollow rounded plastic enclosure with watertight verification + overhang DFM
const outer = CrossSection.roundedRect(110, 76, 7, 6, true);
const walls = outer.subtract(outer.offset(-2.6, 'miter', 2.5)).extrude(34);
const report = walls.validate(); // { isManifold: true, openEdges: 0, euler: 0, genus: 1, volumeCm3: ... }
const dfm = walls.analyzeOverhangs(45, 0.5);
const stlBytes = walls.toBinarySTL();

// 2. 3D structural FEA (mm / N / MPa, right-handed Y-up)
const frame = new FrameModel();
frame.addNode('N0', 0, 0, 0).defSupport('N0', true, true, true, true, true, true);
frame.addNode('N1', 1500, 0, 0);
frame.addMaterial('Steel', 'steel_a500b');
frame.addSection('RHS', 'rhs_2x3x0120');
frame.addMember('M0', 'N0', 'N1', 'Steel', 'RHS');
frame.addMemberDistLoad('M0', 'FY', -1.2, -1.2, 0, null, 'Live');
const fea = frame.solve({ Live: 1.5 }, 11);
// fea.summary => { maxDisp, maxVmStress, minSafetyFactor, totalMassKg }

// 3. 1D stock cut-list optimization (8 ft / 2438 mm boards, 3.2 mm kerf)
const cutList = optimizeCutList([
  { label: 'Side rail', length: 1200 },
  { label: 'End rail', length: 500 },
], 2438, 3.2);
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

# Run Node 22 WASM parity suites + WGSL lint + single-file pack
npm test
npm run pack

# Real Dawn WebGPU headless verification (Playwright + Pillow)
python3 tests/verify_webgpu.py
```

---

## License & Attributions

MIT License — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for upstream attributions to **mapbox/earcut** (ISC), **elalish/manifold** (Apache-2.0), and **JWock82/Pynite** (MIT).

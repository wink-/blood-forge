# blood-forge Blood-Forward Roadmap

Tracks the evolution of `blood-forge` into a fully **Blood-forward**, zero-import WebAssembly (`wasm32`) + WebGPU physical-world CAD, structural FEA, DFM, slicing, fabrication, and rendering engine designed for autonomous AI agents.

---

## Item #1 — `blood_render.wasm` (Render, Compression, HUD & Zero-Copy GPU Packer)
- [x] **Shipped in v0.6.0 & hardened in v0.6.1 (`c11638e`)**
  - [x] Banded 2× SSAA software Z-buffer (`9.69 MB` peak WASM heap — **`4.2×` lower** than v0.6.0's `40.3 MB`), vertex pre-projection, incremental barycentric edge stepping, active row spans, and skipping `nbuf`/`idbuf` when `edges: false`.
  - [x] CAD silhouette & dihedral hard-crease outlines with contrast-aware ink for dark parts.
  - [x] Zero-import RFC 1951 hash-chain LZ77 DEFLATE (precomputed fixed-Huffman LUT + stored-block fallback), RFC 1950 Zlib, IEEE 802.3 CRC-32, Adler-32, fast 2-way `Sub`/`Up` PNG RGB encoder, and DEFLATE-compressed PKZIP `.3MF` (`7.9×` smaller).
  - [x] Bit-packed 5×7 ASCII bitmap font + flat `i32` HUD command interpreter (`CLEAR`, `FILL_RECT`, `STROKE_RECT`, `LINE`, `TEXT`, `FEA_BAR`, `DIM_H`, `DIM_V`, `RISK_BAR`).
  - [x] Zero-copy Blood → WebGPU vertex/normal/FEA-beam/ground-grid packer (`packStudioScene`), Studio raw-view drop after upload, and `{ copy: true }` opt-in.
  - [x] Headless agent vision across SDK, MCP (`inspect_build` / `design` / `patch_design` / `optimize_design` / `export_artifacts`), and CLI:
    - 9 views: `all`, `top`, `bottom`, `front`, `back`, `left`, `right`, `iso`, `iso_back`
    - Custom orbit: `yawDeg`, `pitchDeg`
    - Y-axis section cuts: `sectionPct`, `sectionY` (warm amber interior walls + gold cut rim)
    - Color modes: `material`, `fea`, `overhang`, `mold_draft`, `part` (with Blood-native `RISK_BAR` legends)
    - Detail & edge flags: `detail: 'fast' | 'high'` (`37.4 ms` @ `960×640`), `edges` / `--no-edges`
  - [x] End-to-end 5-test dogfood suite (`tests/test_dogfood_item1_render.mjs`) + visual inspection sign-off (`df1`–`df3` PNGs verified clean).

---

## Item #2 — 3D Solid Boolean CSG in `blood_poly.wasm` (`Solid.union / subtract / intersect`) — **NEXT UP**
- [ ] Implement `elalish/manifold`-inspired 3D mesh Boolean CSG inside `crates/blood_poly/src/`, reusing existing flat BVH + Möller 1997 triangle intersections (`collide.blood`), constrained retriangulation (`earcut.blood`), and winding/containment classification.
- [ ] Expose `poly_boolean_3d` (0 WASM imports) and wire `Solid.union()`, `Solid.subtract()`, and `Solid.intersect()` in `sdk/poly.mjs` + `sdk/index.d.ts`.
- [ ] Upgrade `sdk/builders.mjs` to unlock:
  - Rounded enclosures (`cornerR > 0`) **with** side cutouts (removes current `cornerRApplied = 0` limitation).
  - True single-manifold boolean-unioned `report.printParts` with zero internal seam walls.
  - Arbitrary 3D cutouts, bolt holes, counterbores, and pockets across any face/angle.
  - Direct 2-part casting mold cavity subtraction for `fountain` and custom cast parts.
- [ ] **Verification:** watertight manifold invariants (`openEdges == 0`, `nonManifoldEdges == 0`, Euler characteristic & analytic volume checks) across primitive & builder matrices, `0` WASM imports.

---

## Item #3 — 2.5D Mesh Slicer + Quickhull 3D Auto-Orientation in `blood_poly.wasm`
- [ ] Blood-native 3D Quickhull resting-facet search replacing `sdk/print_bed.mjs`'s 2-way `0°`/`180°` flip heuristic with true multi-axis optimal print orientation (minimizing support volume and maximizing bed contact).
- [ ] 2.5D horizontal contour slicer (reusing `cross_section.blood` offsetting & `earcut.blood`):
  - Real wall/perimeter, sparse infill, top/bottom skin, and support filament mass (`g`) and print-time (`min`) estimation.
  - Thin-wall `< nozzleWidth` warnings.
  - Headless layer-`z` preview PNG/SVG for agent inspection.

---

## Item #4 — Blood-Native Fabrication & Structural Extensions (`blood_poly.wasm` + `blood_stiff.wasm`)
- [ ] **4a. Polygon-aware 2D nesting & CNC/DXF kernel in Blood:** move geometry-heavy 2D contour kerf compensation, irregular polygon nesting, and print-bed packing out of JS (`sdk/export_dxf.mjs`, `sdk/print_bed.mjs`) into Blood WASM.
- [ ] **4b. Structural upgrades in `blood_stiff.wasm`:**
  - Euler column buckling ($P_{cr}$) check per compression member.
  - Weld throat & bolt-shear joint checks.
  - In-WASM multi-combo load envelopes (`1.2D+1.6L`, `1.4D`, lateral) + batch parameter sweep to accelerate `forge.optimize` `5–10×`.

---

## Item #5 — Parametric 3D Mesh Modifiers & Slicer-Native `.3MF`
- [ ] **5a.** 3D edge chamfer/fillet & hollow shelling (`Solid.chamfer`, `Solid.shell`) in `blood_poly.wasm`.
- [ ] **5b.** Multi-material color groups, per-object metadata, and multi-plate definitions in compressed `.3MF` (`blood_render.wasm`) for Bambu Studio, PrusaSlicer, and OrcaSlicer.

---

## Housekeeping & Quality Backlog
- [ ] Clean up `TriPrep` `large_copy_struct` advisory in `crates/blood_render/src/raster.blood` (e.g., struct-of-arrays layout) so `blood lint crates/blood_render` emits 0 lines.
- [ ] Unify footer value font scale across columns on narrow portrait PNGs (e.g. `600×1000` where `MAX DISP` renders at `scale=2` alongside `scale=1` neighbors).
- [ ] Automated blind-agent MCP benchmark tracking token budget and first-try pass rate across all 7 declarative builders.

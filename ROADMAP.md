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

## Item #2 — 3D Solid Boolean CSG in `blood_poly.wasm` (`Solid.union / subtract / intersect`)
- [x] **Shipped in v0.7.0, dogfood- & torture-hardened (`blood_poly.wasm` v101: `138,999 B` shaken / `57.0 KB` gz, `0` imports, `17` exports)**
  - [x] Watertight, coplanar-safe 3D Solid Boolean CSG in `crates/blood_poly/src/boolean3d.blood`, reusing flat BVH + Möller-Trumbore ray parity (`collide.blood`, `1e-12` barycentric & near-origin thresholds), spatial-hash vertex welding, two-pass conformal edge-split propagation (0 T-junctions), **Sloan 1993 Constrained Edge-Flip** triangulation (with boundary-edge mask `bmask` + `> o_eps` convexity guard preventing boundary-chord slivers), exact parent triangle unit-normal classification, and BVH coplanar + 5-ray parity voting.
  - [x] **Torture-hardened tolerances:** `coord_scale`-scaled `weld_eps = max(1e-11, coord_scale * 1e-12)`, `plane_eps = 0.5 * weld_eps`, `edge_eps = 2.0 * weld_eps` (zero coplanar dead zone), `cop_edge_eps = 0.001 * edge_eps` + `|nd| <= 0.999999`, `1e-14` boundary-split clamping, `1e-13` endpoint exclusion, `1e-12` clip tolerance, scale-invariant `o_eps`, and 48-seg `flask`/`outerHull` in boolean fountain molds (zero chordal interference at `moldGap: 0`).
  - [x] Exposed `poly_boolean_3d` (`0` WASM imports, `poly_version = 101`) + `forge.poly.memory` observability, and wired `Solid.isEmpty()`, `boolean()`, `union()`, `subtract()`, `intersect()`, `Solid.unionAll()`, and `Solid.subtractAll()` in `sdk/poly.mjs` + `sdk/index.d.ts`.
  - [x] Upgraded `sdk/builders.mjs` & `sdk/assembly.mjs`:
    - Rounded enclosures (`cornerR > 0`) **with** side cutouts via 3D boolean subtraction (`cornerRApplied = R`; `cornerR: 0` keeps fast 4-wall path).
    - True single-manifold boolean-unioned `report.printParts` (`enclosure_body`, `enclosure_lid_assembly` — `components === 1`, `openEdges === 0`, zero internal seam walls under bosses/ears/walls) with explicit `printPartsWatertight` validation gate failing `report.ok` if any shell is non-manifold.
    - Actionable empty-boolean warning + alignment/overlap hint when a boolean part yields 0 triangles.
    - Declarative `assembly` boolean CSG (`shape: 'boolean'`, `toolOnly`, `subtract`, `unionWith`, `intersectWith`).
    - Optional 2-part boolean casting mold cavity subtraction for `fountain` (`moldMode: 'boolean'`, 48-seg matched revolve).
  - [x] **Verification:** `39/39` native Blood tests (incl. 8 3D Boolean CSG tests covering micro-offset/micro-step invariance & rounded enclosure floor∪wall / lid∪lip), `tests/test_boolean_3d.mjs` (`5/5` passed), **5-test Item #2 dogfood suite (`tests/test_dogfood_item2_boolean3d.mjs`, `5/5` passed)** covering `15/15` rounded enclosure sizes (up from `2/15` pre-fix) + extreme cutouts + MCP packet (`bed.3mf` `2` meshes), 12-op NEMA-17 manifold (`genus=7`, `82,929` amber cut px) + 90°/45° hollow steel saddle copes, empty-boolean recovery + codemode round-trip, `fountain` `moldMode: 'boolean'` optimization + CLI `--packet`, and 40-op endurance (`poly` heap `2.44 MB < 16 MB`, bit-exact determinism, `0` imports) + visual PNG sign-off (`df2_1`–`df2_4`), plus **5-part Item #2 torture suite (`tests/test_boolean_3d_torture.mjs`, `5/5` passed)** covering shallow angles (`0.2°`, `1.0°`, `32` vs `33` segs), micro-offset continuum (`19` gap offsets × 3 ops + `10` step offsets × 2 ops across `±1e-11` to `±1e-4`), topology splits/2-comp/ortho+fig-8 tori/mirrored/pinch contacts, 64-seg sphere-cyl (`25.5 ms` sub, `23.6 ms` int) + scale extremes (`0.5`, `5000`, `100000 mm`), and 5 rounded enclosures + 3 boolean fountains incl. `moldGap: 0` zero interference (`poly` heap `2.69 MB < 16 MB`).

---

## Item #3 — 2.5D Mesh Slicer + Quickhull 3D Auto-Orientation in `blood_poly.wasm` — **NEXT UP**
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

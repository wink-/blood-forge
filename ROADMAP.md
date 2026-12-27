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

## Item #3 — 2.5D Mesh Slicer + Quickhull 3D Auto-Orientation in `blood_poly.wasm`
- [x] **Shipped in v0.8.0 (`blood_poly.wasm` v102: `201,247 B` shaken / `80.6 KB` gz, `0` imports, `21` exports)**
  - [x] **Blood-native 3D Quickhull + multi-axis auto-orientation (`crates/blood_poly/src/quickhull.blood`):** conflict-graph incremental Quickhull with quantized spatial-hash deduplication, NaN-safe bbox, manifold horizon-cycle verification, dead-zone-free `0.057°` dir dedup, coplanar facet clustering (`~0.5°`), evaluation of 6 cardinal + top 24 hull facet normals, Rodrigues rotation alignment, and zero-division-safe identity/180° flip fast paths — replacing `sdk/print_bed.mjs`'s 2-way `0°`/`180°` flip heuristic while preserving `placement.flipped` and exposing `placement.orientation` + `bed.slice()`.
  - [x] **Blood-native 2.5D horizontal mesh slicer (`crates/blood_poly/src/slicer.blood`):** Y-bucketed active-triangle slicing reusing `cross_section.blood` (strict-interior saddle-safe `cs_ensure_winding`, `cs_offset`, fixed `cs_total_area` sign), exact `outer_depth > hole_depth` scanline hatch clipper (rectilinear & grid, zero cavity leaks), perimeter wall loops, top/bottom/exposed-step solid skins, sparse infill, exact downward BVH support column volume (`col_build_bvh`), realistic mass (`g`), filament length (`m`), and print-time (`min`) breakdown, plus straddle-rejected inward-normal + curved-hole-bridge thin-wall `< nozzleWidth` detection (`minWallThicknessMm`, `thinWallLayers`, magenta markers).
  - [x] **Headless preview & agent surface:** `renderCanvasPng` on `blood_render.wasm`, `sdk/slicer.mjs` (`renderSliceLayerSVG`, Blood-native `renderSliceLayerPNG` via opcodes `1/2/3/4/5/7/8`, non-overlapping side-by-side multi-part `autoOrient: true` layout), `Solid.convexHull()` / `autoOrient()` / `slice()` / `sliceLayer()`, `AssemblyReport.slice()` / `toLayerSVG()` / `toLayerPNG()`, Shop Markdown slice estimate section (auto-populated on `3d_print` packets), **MCP v0.8.0** (`inspect_build` `slice`/`layer`, `export_artifacts` `sliceJson`/`layerSvg`/`layerPng`), **CLI v0.8.0** (`--slice`, `--layer-svg`, `--layer-png`, `--layer-pct`, `--layer-y`, `--layer-index`, `--nozzle`, `--layer-height`, `--infill`, `--auto-orient`), and **WebGPU Studio RPC** (`slice`, `getSliceLayerSVG`, `getSliceLayerPNG`).
  - [x] **Verification:** `49/49` native Blood tests (`0` warnings/advisories in `quickhull.blood`, `slicer.blood`, `cross_section.blood`, `ffi.blood`), **`tests/test_slicer_quickhull.mjs` (`6/6`)**, **`tests/test_dogfood_item3_slicer.mjs` (`5/5`)**, and **`tests/test_slicer_quickhull_torture.mjs` (`5/5`)** covering `24/24` golden-spiral SO(3) tilts incl. `i=21`, `10` small tilts (`0.1°–2.0°`), Morse torus saddles (`y=10`/`30`), equal/unequal kissing lobes (both orders), 3-level Russian doll, 8-angle concave comb (`spread=0.02%`), `0.30 mm` curved hole bridge, `600`-seg fin `5/5`, BVH shield (`1840<1880 mm³`), `4000`-layer cap (`124 g`), `Swiss36` (`11.1 ms`), `bead48` (`41.2 ms`), `enc` (`75.8 ms`), Y-bucket parity (`0.04 mm³`), and `poly` heap `3.25 MB < 16 MB`.

---

## Item #4 — Blood-Native Fabrication & Structural Extensions (`blood_poly.wasm` v103 + `blood_stiff.wasm` v101)
- [x] **Shipped in v0.9.0 (`blood_poly.wasm` v103: `237,450 B` shaken / `95.4 KB` gz, `25` exports; `blood_stiff.wasm` v101: `83,643 B` shaken / `34.7 KB` gz, `13` exports; combined `151.6 KB` gz, `0` imports, `53` exports)**
  - [x] **4a. Polygon-aware 2D fabrication & CNC/DXF kernel (`crates/blood_poly/src/fab2d.blood`):**
    - `poly_kerf_compensate_2d` (`CrossSection.kerfCompensate` / `addDogbones`): winding-safe kerf offset (`+kerf/2` outer, `-kerf/2` hole) applied *before* CNC internal-corner reliefs (`dogbone`, `tbone_x`, `tbone_y`) using 16-seg disks (`0.92r` offset / `1.02r` radius, apothem `1.0004r > 0.92r`) so reliefs merge cleanly into outer/hole rings without pinching off, skipping smooth curves (32-seg circle = `0` false positives), and collapsing tiny holes safely.
    - `poly_project_footprint_2d` (`Solid.footprint2D`): Andrew's monotone chain convex hull + conservative Liang-Barsky triangle-cell rasterizer & orthogonal boundary trace for concave/holed 3D parts.
    - `poly_nest_polygons_2d` (`forge.nestPolygons`, default `packingMode: 'polygon'` in `packForPrintBed`): multi-sheet, multi-angle irregular polygon-with-holes nesting with exact `seg_seg_dist_sq` + even-odd overlap checks, hole nesting (`allowHoles`), reflex/hole anchors, `10×10` coarse grid, and 2-pass binary-halving bottom-left compaction — interlocking L-brackets achieve **`49.0%–49.7%` efficiency gain** over MaxRects AABB (`1` sheet/plate vs `2`).
    - `poly_write_dxf_2d` (`poly.writeDXF2D` / `exportDXF`): zero-import AutoCAD R12 `AC1009` DXF emitter (`$INSUNITS = 4`, closed `POLYLINE`/`VERTEX`/`SEQEND`, `SHEET`/`CUT`/`HOLES`/`LABELS`).
  - [x] **4b. Structural upgrades in `blood_stiff.wasm` (`crates/blood_stiff/src/struct_ext.blood`, `matrix.blood`):**
    - `LuFactor` (`lu_factorize` / `lu_solve`) factoring `K11` once across all load combinations.
    - `stiff_check_buckling` (`FrameModel.checkBuckling`, auto-run inside `solve()`): Euler column buckling ($P_{cr}=\pi^2 E I_{\min}/(KL)^2$, weak axis, auto `K=2.0/0.5/0.7/1.0` + `setMemberK` override, tension/zero immunity `SF=999`).
    - `stiff_check_joints` (`FrameModel.checkJoints`, `Catalog.welds`/`Catalog.bolts`, `assembly.withJoints`): fillet weld throat (`all_around`, `two_parallel`, `single`, 6-DOF vector sum) & bolt shear/tension/combined/bearing checks (compression never tensions bolts).
    - `stiff_solve_envelopes` (`FrameModel.solveEnvelopes`, multi-combo `assembly.withFrame`): single-LU multi-combo envelopes tracking per-member peak VM, yield SF, buckling SF, shear, moment, end forces, and governing combos (`1.4D`, `1.2D+1.6L`, `1.2D+1.0L+1.0W`, `0.9D+1.0W`).
    - `stiff_sweep_frame` (`FrameModel.sweep`, `forge.optimize` WASM sweep acceleration): batch variant evaluation (sections, moving nodes w/ sentinel `x2`, `distW`, `loadScale`, exact inline trailer CG/`tongueWeightPct`), **`6.3×–8.8×` faster** than full-build JS optimization (`200`-variant sweep in **`17.6 ms`**, `88 µs/variant`).
  - [x] **Agent & Studio integration:** `sdk/index.d.ts`, `sdk/packet.mjs` (Load Combination Envelopes & Joint Checks tables), **MCP `v0.9.0`** (`get_catalog` welds/bolts, `inspect_build('fea')` buckling/joints/envelopes, `optimize_design` `sweepStats`, `export_artifacts` `kerf`/`toolRadius`/`dogbone`), **CLI `v0.9.0`** (`--kerf`, `--tool-radius`, `--dogbone`, `catalog` welds/bolts), and **WebGPU Studio** (`minBucklingSF`/`minJointSF` color coding, envelopes/joints rows, `nestPolygons` API & RPC).
  - [x] **Verification:** `57/57` native Blood tests (`0` lint findings on `fab2d.blood`, `struct_ext.blood`), **`tests/test_fab_struct.mjs` (`6/6`)**, **`tests/test_dogfood_item4_fab_struct.mjs` (`5/5`)**, and **`tests/test_fab_struct_torture.mjs` (`5/5`)** (independent pure-JS exact verifier across `12` irregular nesting matrices / `4`-sheet overflow / `allowHoles` `1` vs `2` with `0` overlaps/kerf violations; dogbone merge fix caught & fixed by torture test; Euler buckling `< 1e-6`, welds/bolts `< 1e-6`, 10-combo LU env + 200-variant sweep `< 1e-9` in `17.6 ms`, `poly=1.25 MB`, `stiff=1.13 MB`, `0` imports).

---

## Item #5 — Parametric 3D Mesh Modifiers & Slicer-Native `.3MF` — **NEXT UP**
- [ ] **5a.** 3D edge chamfer/fillet & hollow shelling (`Solid.chamfer`, `Solid.shell`) in `blood_poly.wasm`.
- [ ] **5b.** Multi-material color groups, per-object metadata, and multi-plate definitions in compressed `.3MF` (`blood_render.wasm`) for Bambu Studio, PrusaSlicer, and OrcaSlicer.

---

## Housekeeping & Quality Backlog
- [ ] Clean up `TriPrep` `large_copy_struct` advisory in `crates/blood_render/src/raster.blood` (e.g., struct-of-arrays layout) so `blood lint crates/blood_render` emits 0 lines.
- [ ] Unify footer value font scale across columns on narrow portrait PNGs (e.g. `600×1000` where `MAX DISP` renders at `scale=2` alongside `scale=1` neighbors).
- [ ] Automated blind-agent MCP benchmark tracking token budget and first-try pass rate across all 7 declarative builders.

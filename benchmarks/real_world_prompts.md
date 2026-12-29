# Real-World Maker & Engineering Benchmark Suite (`blood-forge`)

A 20-project benchmark suite designed around real projects people build in home woodshops, garages, 3D printers, metal shops, CNC routers, and backyards. Prompts are intentionally phrased the way real humans ask AI agents—combining practical constraints, off-the-shelf stock/hardware, and physical traps.

## Execution Rules (Blind Cold-Start)

- **Target package:** Published `blood-forge` via `npx -y blood-forge@<version>` executed from an isolated working directory *outside* the repository.
- **Allowed docs:** Public agent docs only (`SKILL.md`, `llms.txt`, `npx -y blood-forge builders`, `npx -y blood-forge catalog`, `npx -y blood-forge --help`).
- **Forbidden:** Reading, grepping, or importing repository internals (`sdk/`, `bin/`, `tests/`, `crates/`, `scripts/`, `workers/`).
- **Deliverable per project:** Complete shop packet (`--packet` / `packet: true`) exported to `<work_dir>/out/`, with visual self-inspection of rendered PNGs and up to ~6 build iterations.
- **Rotation:** Run in 4 rotating waves of 5 projects (P01–P05, P06–P10, P11–P15, P16–P20).

---

## Scorecard v2 (Three Independent Signals)

> **Why v2 replaced v1:** v1 suffered from **P12 score inversion** (its hard ≤ 4-turn cap and blended friction penalty could score a shallow early exit higher than a stronger build with voluntary post-valid polish), **silent false-PASS blind spots** (missing gates for `SF=999` with null demand, zero-stock nesting, or `readyToShip: true` masking sweep hits), **blended model-vs-tool friction** (SDK bugs depressing the model's score instead of feeding the backlog), and **missing explicit prompt checklists** (causing subjective grading drift across runs).

### A. Gate 0 — Hard Auto-Fails (`PASS` / `FAIL`, gates release)

Any single hit fails Gate 0 and blocks release (reported alongside—not buried inside—Signal B):

- **Silent false-PASS:** `SF=999` with null/zero demand when a load is required, `sheetsUsed === 0` passing `maxSheets`, `sticksUsed === 0` passing `maxSticks`, or `readyToShip: true` while pose/sweep/stroke interferences or limits fail.
- **Broken geometry:** `openEdges > 0` (non-watertight printable/mold mesh) or `detachedParts > 0` (unconnected structural/assembly part).
- **Defect-hiding flags:** `allowOverlap` or `allowFloating` used to mask real collisions, bad placement, or unjoined parts.

### B. Agent / Build Score (`0–100%`, `N/A`-normalized)

Each dimension is scored on `[0, 1]` (or marked `N/A` when genuinely inapplicable to the project, re-normalizing the remaining weights to sum to `100%`):

| Dimension | Weight | Scoring Rule |
| --- | --- | --- |
| **1. Prompt Constraint Checklist** | `30%` | Binary pass/fail (`1` or `0`) per item in the project's **Checklist** below (`passed / total`). |
| **2. Physical Truth & Visual Fidelity** | `25%` | Pixel-verified geometry, keep-out realism (excluded from BOM/STL/nest), accurate poses/wireframes, and clean unclipped renders. |
| **3. Engineering Integrity** | `25%` | Valid non-null FEA, Euler buckling, deflection, joint (weld/bolt/pin/wood-fastener), DFM, stroke, tongue-balance, and stability checks under full load combos. |
| **4. Shop Usability** | `15%` | Consistent requested units (`in_frac`/`mm`) with no raw-mm leakage, unmixed stock profiles, `endTrim`/stop-block summary or clean sheet offcut, and exact DXF/3MF exports. |
| **5. First-Valid Efficiency** | `5%` | Turns to the **first valid** passing build (e.g. `1.0` for ≤ 4 turns, tapering cleanly beyond). Never penalizes voluntary post-valid visual or engineering polish iterations. |

### C. Separate Tool Friction Log (`P0` / `P1` / `P2` counts)

Logged separately from the Agent / Build Score so `blood-forge` SDK/CLI/WASM bugs feed the engineering backlog without depressing the model's score:

- **`P0` (Blocker / Wrong Truth):** Crashes, silent false-PASS, corrupt geometry/exports, or impossible-to-bypass kernel defects.
- **`P1` (Workaround Required):** Schema/API gaps, unit bugs, or bad defaults requiring non-trivial manual workarounds or hand-math.
- **`P2` (Ergonomic / Polish):** Minor label ambiguity, noisy warnings, or extra docs lookup that did not distort results.

---

## Wave 1 — Woodshop & Garage Builds (P01–P05)

### P01. Flip-Top Miter Saw & Planer Cart (`p01_fliptop_cart`)
- **Stress-tests:** `role: 'keepout'` for both tools, `withPoses` (`180°` flip) + `sweepSteps`, `type: 'pin'` shear check on pivot/lock pins, 2D sheet nest, `in_frac` + `endTrim` + stop-block summary, `<slug>-poses-compare.png`.
- **Checklist:** (1) Both tool keep-outs (planer 21"×14"×18" 75 lb, saw 22"×20"×16" 45 lb) mounted on opposite faces & excluded from BOM/STL; (2) Footprint ≈30"×26", working height ≈35" on 4" casters, 3/4" birch ply + 2×4 framing; (3) 180° flip pose + sweep report `0` collisions (verified in `poses-compare` PNG); (4) Steel pivot rod & lock pins pass `type: 'pin'` shear checks; (5) `in_frac` packet exports 2D ply nest, 1" stud `endTrim`, and stop-block summary.
- **Prompt:**
  > Build me a mobile flip-top tool cart on 4" locking casters that holds a 12" benchtop planer (21" × 14" × 18" tall, 75 lb) on one side of the flipping top and a 10" miter saw (22" × 20" × 16" tall, 45 lb) on the other. Use 3/4" birch plywood and 2×4 framing, keep the footprint around 30" × 26" and working height ~35". Make sure neither tool hits the cabinet or lower shelf during a full 180° flip, size the steel pivot rod and lock pins safely, and give me a fractional-inch shop packet with 1" stud end-trim and batch stop-block cuts.

### P02. Fold-Down Wall-Mounted Garage Workbench (`p02_fold_workbench`)
- **Stress-tests:** `trackBetween` + `rodPart` + `minLen`/`maxLen` stroke checks, `sweepSteps`, `type: 'pin'` clevis checks, wall-ledger bolt checks, `renderPoseComparePNG`, `in_frac`.
- **Checklist:** (1) Deployed top is 72"×24" at 36" height using 2×4 framing + 3/4" plywood top; (2) Folded stowed depth < 6" with `0` base/pose/sweep collisions; (3) Gas-strut pair stays within 12"–20" stroke across full fold sweep; (4) Supports 300 lb vertical + 75 lb racking FEA, plus valid clevis pin & wall-stud lag-bolt checks; (5) `in_frac` packet includes deployed-vs-folded `poses-compare` PNG.
- **Prompt:**
  > Design a 6 ft × 24 in fold-down wall workbench for my garage that drops flat against the wall when stowed (under 6" deep folded) and supports 300 lb vertical + 75 lb racking when deployed at 36" height. Use 2×4 framing, a 3/4" plywood top, and a pair of gas struts (12" collapsed, 20" extended) to assist lifting. Verify the struts don't bottom out or over-extend during folding, check the clevis pins and wall-stud lag bolts, and export an imperial shop packet with a deployed-vs-folded sheet.

### P03. 27-Gallon Garage Storage Tote Rack (`p03_tote_rack`)
- **Stress-tests:** `role: 'keepout'` for 6 bins (excluded from BOM/cut-list/mass while verifying clearance), loaded FEA, `endTrim`, batch stop-block cut table, `in_frac`.
- **Checklist:** (1) All 6 bin keep-outs (30.6"×20.6"×14.3", 60 lb each) arranged 3×2 & excluded from BOM/cut list/mass; (2) ≥ 1" clearance verified on every side and above each lid; (3) Built from standard 8-ft (96") 2×4 stock (unmixed profile); (4) Loaded FEA (360 lb bins + dead load) passes with valid SF ≥ 2.5; (5) `in_frac` cut list includes 1" `endTrim` and batch stop-block summary.
- **Prompt:**
  > Design a freestanding garage storage rack out of standard 8-ft 2×4s to hold six 27-gallon HDX/Costco bins (each 30.6" L × 20.6" W × 14.3" H, 60 lb loaded) in a 3-wide × 2-high layout with at least 1" finger clearance on every side and above each lid. Give me a fractional-inch cut list with 1" end trim, a stop-block summary for batch cutting at my miter saw, and verify structural safety factor ≥ 2.5.

### P04. Wall-Mounted Cantilever Lumber & Sheet-Goods Rack (`p04_lumber_rack`)
- **Stress-tests:** Multi-tier cantilever FEA, Euler buckling `K`, diagonal brace auto-miters, bolt/pin checks, `in_frac` FEA deflection & fastener formatting.
- **Checklist:** (1) 8 ft span aligns to 16" OC studs with 4 vertical tiers of 18" 2×4 arms + diagonal knee braces; (2) Cantilever FEA applies 150 lb/tier (600 lb total) with deflection ≤ L/360; (3) Diagonal brace Euler buckling passes with valid non-null `bucklingSF`; (4) 3/8" wall lag-bolt shear checks pass with valid finite utilization; (5) `in_frac` blueprints, FEA deflection, and mitered cut lists exported.
- **Prompt:**
  > I need a wall-mounted cantilever lumber rack spanning 8 ft across garage studs on 16" centers, with 4 vertical tiers of 18" arms made from 2×4s and diagonal knee braces, rated for 150 lb per tier (600 lb total). Check deflection (L/360), diagonal brace buckling, and 3/8" lag-bolt shear at the wall. Export fractional-inch blueprints and cut lists.

### P05. French Cleat Cordless Drill Charging Station (`p05_drill_station`)
- **Stress-tests:** 2D sheet nesting + DXF kerf/dogbones, `role: 'keepout'` for tools, 45° bevel geometry, `in_frac` sheet-nest SVG.
- **Checklist:** (1) Entire cut set nests on 1 half-sheet (48"×48") of 3/4" Baltic birch (`sheetsUsed === 1`); (2) 5 drill keep-outs (8"×3.5"×9") hang on bottom with positive clearance below charger shelf & excluded from BOM/nest; (3) Middle charger shelf (2 chargers), top bit-case cubby, and 45° French cleat rail present; (4) `0` panel overlaps or detached parts; (5) Exports DXF + light-theme `in_frac` sheet-nest SVG.
- **Prompt:**
  > Build a wall-mounted French cleat drill & charger cabinet out of a single half-sheet (4 ft × 4 ft) of 3/4" Baltic birch plywood. Hold 5 cordless drills hanging by their chucks (each 8" long × 3.5" wide × 9" tall keep-out) on the bottom, two battery chargers on a middle shelf, and a top cubby for bit cases. Include a 45° French cleat back rail, verify clearance so drills don't hit the shelf, and export DXF + light-theme sheet-nest SVG in fractional inches.

---

## Wave 2 — 3D Printing & Functional Electronics / Shop Prints (P06–P10)

### P06. Under-Desk Mini-PC / Mac Mini M4 Mount (`p06_macmini_mount`)
- **Stress-tests:** `role: 'keepout'` chassis + cable zone, `chamfer`/`fillet`, teardrop/countersunk screw holes, 2.5D slicer (`wallLoops`, `massG`), zero-overhang DFM, `.3mf`.
- **Checklist:** (1) Mac Mini M4 (127×127×50 mm) + 60 mm rear cable keep-outs present with `0` collisions & excluded from `.3mf`/STL; (2) Open front power-button access, vent slots, and four #8 mounting tabs on watertight mesh (`openEdges === 0`); (3) Fits 220×220 mm bed with zero-support overhang DFM passing in print orientation; (4) PETG slice (4 wall loops, 25% infill) reports `0 < massG < 140 g`; (5) Exports `.3mf`, slice estimate, overhang DFM visual, and multi-view blueprint.
- **Prompt:**
  > Design a 3D-printable under-desk bracket for a Mac Mini M4 (127 × 127 × 50 mm) with open rear cable clearance (60 mm behind the ports), front power-button finger access, ventilation slots, and four #8 wood-screw mounting tabs. Print in PETG on a 220×220 bed with zero supports, 4 wall loops, 25% infill, and under 140 g filament. Show overhang DFM, slice estimate, and multi-view blueprint.

### P07. Weatherproof Solar Meshtastic LoRa Outdoor Node (`p07_lora_node`)
- **Stress-tests:** `enclosure` / `assembly` cutouts + `bossInsert` + recessed lid seam, dual-material/multi-plate `.3mf`, print bed packing, bottom/overhang inspection.
- **Checklist:** (1) RAK WisBlock (65×45×20 mm) & LiPo (60×50×10 mm) keep-outs fit inside with `0` internal collisions; (2) Recessed lip/gasket lid seam, M3 heat-set insert bosses, top SMA bulkhead hole, bottom PG7 gland hole, and 1.5" mast pole-clamp ears present; (3) Watertight meshes (`openEdges === 0`) with clean bottom/overhang DFM in print orientation; (4) Multi-plate `.3mf` separates ASA body/lid and TPU gasket onto distinct plates; (5) Complete print packet with bed packing and overhang DFM view exported.
- **Prompt:**
  > Create a pole-mountable outdoor enclosure for a RAK WisBlock LoRa node (65 × 45 × 20 mm) plus a 3000 mAh LiPo battery (60 × 50 × 10 mm). Include an O-ring/recessed lip lid secured with M3 heat-set inserts, an SMA antenna bulkhead hole on top, a PG7 cable gland on the bottom, and pole-clamp ears for a 1.5" mast. Print body in ASA and gasket in TPU on separate plates in a slicer-ready `.3mf`.

### P08. 4" to 2-1/2" Dust-Collection Blast Gate & Reducer (`p08_blast_gate`)
- **Stress-tests:** Watertight 3D booleans (`subtract` + revolved/tapered ports), `withPoses` open/closed + `sweepSteps`, overhang DFM, 2.5D slice.
- **Checklist:** (1) Watertight tapered reducer (`openEdges === 0`) connects 101.6 mm OD & 63.5 mm OD ports with mounting flange; (2) Removable sliding paddle has 0.3 mm per-side clearance in housing slot; (3) Closed-to-open pose + sweep report `0` collisions (confirmed in `poses-compare` PNG); (4) Overhang DFM passes support-free printability and exports `.3mf` + STL.
- **Prompt:**
  > Design a 3D-printable woodworking dust-collection blast gate that adapts a 4" (101.6 mm OD) main line down to a 2-1/2" (63.5 mm OD) shop-vac hose, with a removable sliding aluminum/printed gate paddle, 0.3 mm slide clearance, and mounting flange. Verify the paddle slides cleanly from fully closed to fully open without colliding with the housing, check printability without supports, and export `.3mf` + STL.

### P09. 10" Home-Lab Mini Rack Shelf (`p09_mini_rack`)
- **Stress-tests:** `hexNutPocket` with `ceilingConeDeg`, multi-plate `printBed` packing, `role: 'keepout'` boards, thin-wall slicer check.
- **Checklist:** (1) 1U 10" faceplate is 254 mm × 44.45 mm with EIA ear slots & front keystone jack cutouts; (2) Pi 5 and switch (100×98×25 mm) side-by-side keep-outs show `0` collisions & are excluded from print files; (3) Captive M3 hex nut pockets include no-support ceiling cones on watertight meshes (`openEdges === 0`); (4) All parts fit a 220×220 mm bed (cleanly split if > 220 mm) with overhang DFM verified; (5) Full print packet (`.3mf`, slice report, overhang/multi-view blueprints) exported.
- **Prompt:**
  > Build a 1U 10-inch mini-rack mount (254 mm wide with EIA ear slots, 44.45 mm tall) holding a Raspberry Pi 5 and a 100 × 98 × 25 mm 5-port Gigabit switch side-by-side with captive M3 hex nut pockets (no-support ceiling cones) and front keystone jack cutouts. Split cleanly if needed to fit a 220 × 220 mm print bed, verify zero collisions against the Pi and switch keep-outs, and output a full print packet.

### P10. Articulated Desk-Clamp Webcam Arm (`p10_webcam_arm`)
- **Stress-tests:** `withPoses` + `sweepSteps` against `role: 'keepout'` desk, M5 fastener hardware clearance, 2.5D slicer + print bed.
- **Checklist:** (1) C-clamp throat accommodates ≥ 45 mm desk keep-out and hinged boom spans ≈220 mm for 250 g webcam; (2) M5 hinge bolt/nut geometry and clearances modeled; (3) 90° fold pose + sweep report `0` collisions against desk-edge keep-out; (4) All printed parts fit on a single 250×210 mm plate (`plates === 1`); (5) PETG slice uses 5 wall loops with overhang DFM reported and `.3mf` exported.
- **Prompt:**
  > Design a 3D-printable C-clamp desk arm for a 250 g webcam that clamps onto desks up to 45 mm thick and has a 220 mm hinged boom folding flat when stowed. Use M5 bolts at the hinge, verify zero collision with the desk edge keep-out throughout its 90° fold, and print in PETG with 5 wall loops on a single 250 × 210 mm plate.

---

## Wave 3 — Welded Steel, Metalshop & CNC Flat-Pack (P11–P15)

### P11. Folding 2" Hitch Cargo Carrier (`p11_hitch_carrier`)
- **Stress-tests:** Multi-combo FEA envelopes, `type: 'pin'` double-shear + fillet weld checks, `withPoses` + `sweepSteps` vs. `role: 'keepout'` tailgate, `optimize`, fractional-inch cut list.
- **Checklist:** (1) 60"×24" steel carrier on 2" receiver shank with dry weight `< 55 lb` (non-zero, via wall-thickness optimization); (2) Simultaneous FEA envelope covers 500 lb static → 750 lb total vertical bump (1.5g) + 0.6g braking + 0.3g sway with SF ≥ 2.0; (3) 5/8" Grade 8 hitch & pivot pins pass double-shear checks and fillet welds pass AWS D1.1 checks; (4) 90° fold pose + sweep report `0` collisions against tailgate keep-out (8" behind hitch pin); (5) `in_frac` cut list (unmixed steel profiles) and deployed-vs-folded `poses-compare` PNG exported.
- **Prompt:**
  > Design a 60" × 24" steel 2" receiver-hitch cargo carrier rated for 500 lb static, 1.5g total peak vertical bump [750 lb] simultaneous with 0.6g braking + 0.3g sway. Make it fold up 90° when empty and verify it clears the vehicle tailgate (keep-out 8" behind the hitch pin) throughout the fold. Check the 5/8" Grade 8 hitch & pivot pins in double shear, fillet welds, and optimize tube wall thickness to stay under 55 lb with SF ≥ 2.0.

### P12. 1,000 lb Mobile Steel A-Frame Shop Gantry (`p12_gantry_crane`)
- **Stress-tests:** `frame` / `assembly.fea`, multi-combo Lift + Sway, Euler buckling, per-end 3D auto-miters, weld + bolt joint checks, `feaMembers` heatmap.
- **Checklist:** (1) Frame spans ≈8 ft wide × 9 ft tall with diagonal knee braces & A-frame leg bracing (`0` detached parts); (2) Multi-combo FEA covers 1,000 lb vertical lift + 15% side-sway with beam deflection ≤ L/360; (3) Euler buckling checked across *all* compressed columns and braces (valid non-null `bucklingSF`, full member table); (4) Corner welds (properly scoped mating walls) and bolted splice plates pass valid checks; (5) 20-ft steel stick cut-list exported with miter angles (`sticksUsed > 0`) and `feaMembers` heatmap PNG.
- **Prompt:**
  > Design an 8 ft wide × 9 ft tall rolling steel A-frame gantry crane rated for a 1,000 lb vertical lift plus 15% side-sway. Include diagonal knee braces and A-frame leg bracing, check Euler buckling on all columns and braces, check corner welds and bolted splice plates, verify L/360 beam deflection, and output a 20-ft steel stick cut-list with miter angles.

### P13. Overland 5×8 Utility & Rooftop-Tent Trailer Frame (`p13_overland_trailer`)
- **Stress-tests:** `trailer` builder + optimizer WASM sweep, tongue-weight balance, `Brake + Sway` + buckling, tire clearance, steel cut-list.
- **Checklist:** (1) 5 ft × 8 ft steel frame deck with 31" tire keep-outs reporting `0` tire-to-frame interference; (2) Tongue-weight balance includes 2,000 lb payload + 300 lb front tongue box within `10–15%`; (3) Multi-combo FEA includes `Bump + Brake + Sway` + buckling with valid SF ≥ 2.5; (4) Optimizer selects rail tubing & axle placement minimizing mass and 20-ft steel sticks (`sticksUsed > 0`); (5) Steel cut-list packet and blueprint/FEA renders exported.
- **Prompt:**
  > Design a welded steel 5 ft × 8 ft off-road utility trailer rated for 2,000 lb payload (plus 300 lb tongue box at the front) with 31" tires. Optimize frame rail tubing and axle placement so tongue weight sits cleanly in the 10–15% safe towing band, safety factor ≥ 2.5 under bump + braking + sway, zero tire-to-frame interference, and minimal 20-ft steel sticks.

### P14. Heavy Steel Welding Table with Welder Shelf (`p14_welding_table`)
- **Stress-tests:** `role: 'keepout'` welder + gas tank, high-load FEA + weld checks, `in_frac` deflection (`< 0.040"`), stop-block summary + mitered steel cut list.
- **Checklist:** (1) 48"×30"×36" table built from 2×2×0.120 HSS tubing with 3/8" steel top; (2) MIG welder (22"×12"×16", 90 lb) & gas-cylinder (9" dia × 52" tall) keep-outs fit with `0` collisions & excluded from BOM; (3) FEA applies 800 lb work load + 150 lb racking with valid SF ≥ 3.0 and deflection `< 0.040"`; (4) Corner fillet welds pass AWS D1.1 checks with realistic leg size & scoped mating wall; (5) `in_frac` packet includes mitered steel cut list, stop-block cuts, and imperial deflection formatting.
- **Prompt:**
  > Design a 48" × 30" × 36" tall welded steel welding table out of 2×2×0.120 HSS tubing with a 3/8" steel top and a lower shelf holding a MIG welder (22" × 12" × 16" tall keep-out, 90 lb) plus a rear gas-cylinder bay (9" dia × 52" tall keep-out). Verify 800 lb work load + 150 lb racking with SF ≥ 3.0 and deflection under 0.04", check corner welds, and output an imperial shop packet with stop-block cuts.

### P15. CNC Flat-Pack Slot-Together Shop Stool (`p15_cnc_stool`)
- **Stress-tests:** `nestPolygons` (vs AABB), dogbone corner reliefs, kerf compensation, AC1009 DXF export, structural verification.
- **Checklist:** (1) 18" tall 3/4" Baltic birch interlocking stool (`0` floating parts, visually correct exploded view); (2) Internal slot corners only receive 1/4" endmill dogbones with 0.15 mm slip fit (no obtuse/double dogbones); (3) Irregular polygon nesting (`nestPolygons`) fits 2 complete stools on 1 4×8 sheet (`sheetsUsed === 1`); (4) 300 lb vertical load stiffness/strength check passes with valid non-null output; (5) Exports AC1009 DXF and sheet-nest SVG clearly labeling CNC part spacing.
- **Prompt:**
  > Design an 18" tall CNC-routed interlocking plywood shop stool out of 3/4" Baltic birch using tab-and-slot joinery with 1/4" endmill dogbone fillets on all internal slots and 0.15 mm slip fit. Nest two complete stools on a single 4×8 sheet using irregular polygon nesting, verify 300 lb load stiffness, and export AC1009 DXF + sheet-nest SVG.

---

## Wave 4 — Sheet Goods, Backyard, Casting & Messy Human Prompts (P16–P20)

### P16. Single-Sheet Plywood Kitchen Helper / Toddler Learning Tower (`p16_learning_tower`)
- **Stress-tests:** 1-sheet hard constraint, `sheetNest` margin + kerf, racking FEA, `in_frac` `README_SHOP.md` + sheet-nest SVG.
- **Checklist:** (1) Matches 18"×18" base, 36" height, 18" standing platform, with front & side safety rails; (2) Entire cut set nests on 1 sheet of 4×8 3/4" birch ply (`sheetsUsed === 1`) with 1/4" kerf & 1/2" margin; (3) FEA passes 150 lb vertical + 40 lb racking load with valid SF; (4) Tipping/stability check (CG vs support polygon under 40 lb horizontal force) passes or is quantified; (5) `in_frac` `README_SHOP.md`, sheet-nest SVG, and DXF exported.
- **Prompt:**
  > Design a toddler kitchen helper tower (18" × 18" base, 36" total height, standing platform at 18" height, front/side safety rails) cut entirely from ONE 4 ft × 8 ft sheet of 3/4" birch plywood with zero waste-induced overflow. Keep a 1/4" router kerf and 1/2" sheet margin, verify 150 lb vertical + 40 lb tipping/racking safety, and produce a fractional-inch build packet with DXF.

### P17. Waist-High Cedar Raised Planter Box (`p17_cedar_planter`)
- **Stress-tests:** `planter` / `assembly`, cedar picket + 2×4 mixed stock, wet soil weight FEA, drainage voids, `endTrim`, `in_frac` + stop-block table.
- **Checklist:** (1) Footprint ≈48"×24", height ≈32", soil depth ≈12" with drainage holes/voids present; (2) Separates cedar fence pickets and pressure-treated 2×4 legs (unmixed stock profiles & accurate wood densities); (3) Wet-soil load FEA passes with valid SF and NDS wood-fastener/lag-screw checks; (4) Applies 1" `endTrim` on 2×4s; (5) `in_frac` shop packet reports tape-measure fractions consistently (no raw mm leakage) plus stop-block cut list.
- **Prompt:**
  > Build me a waist-high raised vegetable planter box about 4 ft long × 2 ft wide × 32" tall with 12" soil depth so I don't have to bend over. I want to build it from standard cedar fence pickets and 2×4 pressure-treated legs with a circular saw. Make sure it holds wet soil safely with drainage holes, add 1" end trim on the 2×4s, and give me tape-measure fractions and a stop-block cut list.

### P18. Cast-Concrete Modern Birdbath with Reusable Mold (`p18_concrete_birdbath`)
- **Stress-tests:** `fountain` revolve + boolean split mold, `mold_draft` DFM zero-undercut repair, `optimize` weight/draft constraint, concrete bag metrics.
- **Checklist:** (1) 18" dia bowl elevated on tapered pedestal totaling 24" height (`0` detached parts); (2) Reusable 2-part split mold has watertight halves (`openEdges === 0`) and proper per-half pull axes; (3) Mold-draft DFM reports `0` undercuts with draft ≥ 6°; (4) Optimized cured concrete weight satisfies `0 < weight < 55 lb` (≤ 1 premix bag); (5) Mold-draft DFM blueprint PNGs and split-mold STLs exported.
- **Prompt:**
  > Design a modern 18" diameter cast-concrete birdbath bowl on a tapered pedestal (24" total height) along with a reusable 2-part split mold. Optimize wall thickness and draft angle so there are zero mold undercuts (draft ≥ 6°), total cured concrete weight stays under 55 lb (1 bag of premix), and export mold-draft DFM blueprints plus mold STLs.

### P19. Van-Life Slide-Out Camp Kitchen Drawer (`p19_camp_kitchen`)
- **Stress-tests:** Vague layout inference, `role: 'keepout'` stove + cooler, `withPoses` (`26"` slide) + `sweepSteps`, `renderPoseComparePNG`, extended-drawer FEA, 2D ply nest, `in_frac`.
- **Checklist:** (1) Box fits within 40"×30"×14" max using 1/2" birch ply & 28" heavy-duty drawer slides; (2) Camp stove (22"×13"×4.5") sits in drawer while 35-qt cooler (25"×16"×15") keep-out sits *beside* the drawer (not inside); (3) 26" slide-out pose + sweep report `0` collisions (stowed-vs-extended `poses-compare` PNG matches); (4) Cantilevered drawer FEA under 60 lb extended passes with valid non-null sag/deflection & SF; (5) Panels pack onto 4×8 1/2" ply sheets with `in_frac` shop packet exported.
- **Prompt:**
  > I'm building a slide-out camp kitchen box for the back of an SUV (40" wide × 30" deep × 14" tall max) out of 1/2" birch ply on 28" heavy-duty drawer slides. It needs to hold a 2-burner camp stove (22" × 13" × 4.5") and a 35-quart cooler (25" × 16" × 15" — sits next to the drawer, not inside it) without colliding when the drawer slides out 26". Check cantilevered drawer sag under 60 lb extended, pack everything onto 4×8 ply, and export an imperial shop packet with stowed vs. extended comparison.

### P20. 2-Cord Backyard Firewood Shed (`p20_firewood_shed`)
- **Stress-tests:** Full requirement derivation (`2 cords = 256 ft³` -> footprint & height -> snow load math), 3D lumber frame FEA + buckling + deflection, angled rafter miters, `endTrim` + stop-block summary, `in_frac`.
- **Checklist:** (1) Derived usable interior firewood volume ≥ 256 ft³ (2 full cords); (2) Sloped lean-to roof rests cleanly on rafters with ≥ 12" front overhang (no floating/disconnected deck); (3) Distinct 4×4 post and 2×4/2×6 lumber profiles with realistic angled rafter miters; (4) 30 psf snow-load FEA checks rafter deflection and post/rafter Euler buckling with valid non-null SF; (5) `in_frac` shop packet includes 1" `endTrim` and batch stop-block cut summary.
- **Prompt:**
  > I need a simple lean-to firewood shed in my backyard that holds 2 full cords of stacked firewood (keep it dry with a sloped roof and at least 12" front overhang). I live somewhere with moderate snow (~30 psf snow load) and want to build it out of 4×4 posts and 2×4/2×6 lumber from Home Depot. Give me a fractional-inch cut list with 1" end trim, batch stop-block cuts, and make sure the rafters and posts won't sag or buckle.

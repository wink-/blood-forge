# blood-forge

**Agent-native physical-world CAD + 3D Structural FEA + DFM + Cut-List + Constraint Auto-Solver + 2× SSAA Render/DEFLATE Engine powered by zero-import Blood `v0.0.30` WebAssembly and WebGPU.**

**Quick-Start & Prompt Hub:** https://wink-.github.io/blood-forge/start.html · **Live Studio v2 (Build Guides):** https://blood-forge-mcp.cloud.run/studio-v2 ([Pages mirror](https://wink-.github.io/blood-forge/studio-v2/)) · **Studio v1 (WebGPU Sandbox):** https://wink-.github.io/blood-forge/
**npm Package:** https://www.npmjs.com/package/blood-forge (`npx -y blood-forge mcp`)
**For AI Agents:** [`install.md`](install.md) ([live](https://wink-.github.io/blood-forge/install.md)) · [`llms.txt`](llms.txt) ([live](https://wink-.github.io/blood-forge/llms.txt)) · [`SKILL.md`](SKILL.md) ([live](https://wink-.github.io/blood-forge/SKILL.md)) · [`AGENTS.md`](AGENTS.md) · [`builders.json`](https://wink-.github.io/blood-forge/builders.json) · [`sdk/index.d.ts`](sdk/index.d.ts) ([live](https://wink-.github.io/blood-forge/types.d.ts)) · [`ROADMAP.md`](ROADMAP.md)

`blood-forge` packs physical-world 3D CAD, structural FEA, DFM, 2.5D slicing, CNC nesting/DXF, constraint optimization, and 2× SSAA blueprint/3MF rendering into three zero-import Blood `v0.0.30` `wasm32` kernels (**`217.2 KB`** gzip-9 combined, `0` imports, `69` exports = `66` functions + `3` linear memories). Paired with a zero-dependency TypeScript/ESM SDK, it runs identically in Node 20+, browsers (WebGPU), Cloud Run, and Cloudflare Workers.

### Native Blood migration (experimental)

The first [headless native slice](docs/native.md) provides exact-fraction length parsing and expanded woodworking layout checks as a compiled Blood CLI, without Node, WASM, GPU or browser at runtime. The existing full-featured WASM/SDK/MCP workflow remains available while native coverage grows.

### Choose How You Want to Start

| Who / Goal | Where to Go | What You Get |
| :--- | :--- | :--- |
| **Start Hub & Prompt Builder (Humans)** | https://wink-.github.io/blood-forge/start.html | Pick a project, generate OS-specific agent setup snippets, or customize & copy a starter prompt |
| **Studio v2 — Step-by-Step Build Guides** | https://blood-forge-mcp.cloud.run/studio-v2 ([mirror](https://wink-.github.io/blood-forge/studio-v2/)) | Interactive 3D build guides (Dog Feeder + Workshop Workbench), live FEA heatmap, cut-lists, printable Shop Packet, video export |
| **Studio v1 — Live WebGPU Sandbox** | https://wink-.github.io/blood-forge/ | 5 physical domains, parametric sliders, live codemode editor, instant STL/3MF/DXF/GLB/Shop Packet downloads |
| **AI Agent MCP / CLI** | Paste `Read https://wink-.github.io/blood-forge/install.md and install blood-forge for me.` | Closed-loop CAD → FEA → DFM → `README_SHOP.md` packets via local stdio MCP (`15` tools), remote HTTP MCP (`8` tools), or CLI |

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

Rendered 100% inside `blood_render.wasm` (**`9.69 MB`** peak WASM heap — **`4.2×` lower** than v0.6.0's `40.3 MB`; `36.4 ms` for `detail: 'fast'` `960×640`, `136.3 ms` for `1200×800` 4-view RGB PNG): **banded 2× SSAA software Z-buffer** with vertex pre-projection & incremental edge stepping, camera-aligned fill lighting for bright `-Y` bottom views, exploded assembly layouts & numbered part callouts, Y-axis amber section-cut clipping (`sectionPct`/`sectionY`), per-vertex overhang/mold-draft & part-ID heatmaps, dihedral hard-crease & silhouette CAD ink outlines, bit-packed 5×7 bitmap labels, clean `(XZ)`/`(XY)`/`(ZY)` panel titles, cyan dimensions, inline `LOW → PEAK` FEA / `SAFE → >55DEG` / `DRAFT → UNDERCUT` legend bars, fast 2-way `Sub`/`Up` PNG filtering, and precomputed fixed-Huffman hash-chain LZ77 DEFLATE compression.

| Welded Trailer Frame (FEA Blueprint, `70.7 KB`) | Plastic Enclosure (Orthographic + Iso Blueprint, `80.4 KB`) |
| :---: | :---: |
| ![Welded Trailer Blueprint](docs/assets/blueprint-trailer.svg) | ![Plastic Enclosure Blueprint](docs/assets/blueprint-enclosure.svg) |

| Cedar Planter Box — 1D 8 ft Stock Cut-List SVG (`cut-list-planter.svg`) | Cedar Planter Box — Exploded Assembly & Part Callouts (`blueprint-planter-exploded.png`) |
| :---: | :---: |
| ![Cedar Planter 1D Cut-List](docs/assets/cut-list-planter.svg) | ![Cedar Planter Exploded Blueprint](docs/assets/blueprint-planter-exploded.png) |

| Workshop Bench — Real 4×8 ft (`2440×1220 mm`) Baltic Birch MaxRects BSSF Nest (`7.4 KB`) |
| :---: |
| ![Workshop Bench Sheet Nest](docs/assets/sheet-nest-bench.svg) |

*Real carpentry math:* two `1524 × 610 mm` laminated benchtop plies plus a `3.2 mm` saw kerf and `6 mm` edge trims exceed `1220 mm` (`1235.2 > 1220`), so the Workshop Bench truthfully reports **2 sheets (`60.7%` waste)** instead of a hardcoded 1-sheet estimate — and `forge.optimize` automatically finds a **`1484 × 602 mm` 1-sheet bench** (or keeps the exact `5 ft × 24 in` footprint by dropping to `topPlies: 1` when you pass `lock: ["length", "depth"]`) in `23–47 ms` via `blood_stiff.wasm` batch sweep!

---

## Use `blood-forge` With Your AI Agent

`blood-forge` works **either** as a zero-dependency local stdio MCP server (`npx -y blood-forge mcp`, Node.js 20+) **or** as a zero-install stateless remote Streamable-HTTP MCP endpoint — full-power on Google Cloud Run Starter Tier (`https://blood-forge-mcp.cloud.run/mcp`, high-res PNGs & full optimizer budgets) or fast lightweight JSON/SVG on Cloudflare Workers (`https://blood-forge-mcp.winkky.workers.dev/mcp`, `$0` free tier).

> **Fastest setup — paste this into your AI agent (`agy`, Claude Code, Cursor, Codex, Windsurf):**
> `Read https://wink-.github.io/blood-forge/install.md and install blood-forge for me.`

### 1. Connect Your Selected Agent (Local Stdio `npx` or Remote HTTP)

| Agent | Local Stdio (`npx -y blood-forge mcp`, supports disk exports) | Remote Streamable-HTTP (zero Node install, inline exports) |
| :--- | :--- | :--- |
| **Antigravity (`agy` CLI / App / IDE)** | `agy mcp add blood-forge -- npx -y blood-forge mcp` | `agy mcp add --type http blood-forge https://blood-forge-mcp.cloud.run/mcp` |
| **Claude Code** | `claude mcp add blood-forge -- npx -y blood-forge mcp` | `claude mcp add --transport http blood-forge https://blood-forge-mcp.cloud.run/mcp` |
| **Cursor** | `~/.cursor/mcp.json` (`command`/`args` JSON below) | `~/.cursor/mcp.json` (`"url"` JSON below) |
| **OpenAI Codex CLI** | `~/.codex/config.toml` (`command`/`args` TOML below) | `~/.codex/config.toml` (`url` TOML below) |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` (`command`/`args` JSON below) | `~/.codeium/windsurf/mcp_config.json` (`"serverUrl"` JSON below) |
| **Any agent without MCP** | Point it to https://wink-.github.io/blood-forge/llms.txt + `npx -y blood-forge design --help` | `POST https://blood-forge-mcp.cloud.run/mcp` (or `$0` Worker: `blood-forge-mcp.winkky.workers.dev/mcp`) |

> `blood-forge` is live on [npm](https://www.npmjs.com/package/blood-forge) (`0` runtime dependencies, no `git` required). See [`server.json`](server.json) for the MCP Registry manifest (`io.github.wink-/blood-forge`).

**Antigravity (`~/.gemini/config/mcp_config.json`) / Claude Desktop / Cursor / Windsurf / VS Code / Cline — Local Stdio (MCP JSON):**
*(In `agy` CLI, run `/mcp` after adding to confirm `✓ connected`.)*

```json
{
  "mcpServers": {
    "blood-forge": {
      "command": "npx",
      "args": ["-y", "blood-forge", "mcp"]
    }
  }
}
```

> **Windows:** MCP clients that spawn without a shell (`spawn npx ENOENT`) need `"command": "cmd", "args": ["/c", "npx", "-y", "blood-forge", "mcp"]`. In Windows PowerShell 5.1 or `cmd.exe`, pass `--spec`/`--goals`/`--patch`/`--optimize` as `.json` file paths instead of single-quoted inline JSON, and prefix `call npx ...` in `.bat`/`.cmd` scripts. See [`install.md`](install.md#windows-notes) for details.

**Cursor / Windsurf — Remote Streamable-HTTP (MCP JSON):**

```json
{
  "mcpServers": {
    "blood-forge": {
      "url": "https://blood-forge-mcp.cloud.run/mcp"
    }
  }
}
```
*(Windsurf uses `"serverUrl"` instead of `"url"`. For a lightweight JSON/SVG `$0` Cloudflare Worker fallback, use `https://blood-forge-mcp.winkky.workers.dev/mcp`.)*

**OpenAI Codex CLI (`~/.codex/config.toml`):**

```toml
# Local stdio (full disk shop-packet exports):
[mcp_servers.blood-forge]
command = "npx"
args = ["-y", "blood-forge", "mcp"]

# OR zero-install stateless remote HTTP (full-power Cloud Run):
# [mcp_servers.blood-forge-remote]
# url = "https://blood-forge-mcp.cloud.run/mcp"
#
# OR fast lightweight JSON/SVG Cloudflare Worker ($0 free tier):
# [mcp_servers.blood-forge-lite]
# url = "https://blood-forge-mcp.winkky.workers.dev/mcp"
```

**Zero-MCP prompt prefix (for chat or shell agents):**

> Use `blood-forge` to build and verify this part. Read https://wink-.github.io/blood-forge/llms.txt (or run `npx -y blood-forge design --help` and `npx -y blood-forge builders <kind>`). Export a full shop packet (`--packet`) and visually inspect the generated blueprint PNG before replying.

### 2. Copy-Paste Human Prompt Examples

Once connected, just describe what you want to build in plain English and natural units:

1. **3D-Printed Enclosure + Follow-Up Edit (`enclosure`)**
   > "Design a 3D-printed Raspberry Pi 5 enclosure (`95 × 65 × 32 mm` body) in charcoal PLA with an orange PETG recessed lid, `1.5 mm` edge chamfers, M2.5 mounting standoffs (`58 × 49 mm`, `5 mm` tall), USB-C/HDMI front cutouts, side vent slots, and a top fan hole. Slice it at `0.2 mm` layer height with `4` wall loops and export a full shop packet including a dual-color `.3mf` and a `sectionPct: 55` inspection PNG."

2. **Garage Workbench — 1-Sheet Fixed Footprint + CNC DXF (`workbench`)**
   > "Build a `5 ft × 24 in × 34 in` garage workbench rated for `400 lbf` vertical load and `100 lbf` racking load. Optimize it to fit on **1** `4×8 ft` plywood sheet with `SF >= 2.0`, strictly **lock** the `5 ft × 24 in` tabletop footprint so it doesn't shrink, minimize waste, title it `'Garage Bench v2 — 1-Sheet Fixed Footprint'`, and export a shop packet plus a `3.2 mm` kerf-compensated DXF."

3. **Welded Steel Utility Trailer — FEA & Tongue Weight (`trailer`)**
   > "Design a welded `5×8 ft` steel utility trailer frame for a `2,500 lb` payload. Optimize it for minimum steel mass with yield `SF >= 2.5`, fillet weld `SF >= 2.0`, and tongue weight between `11%` and `13%`. Export the shop packet (`README_SHOP.md`, `20 ft` tube cut-list, FEA blueprint PNG, `.3mf`, `.stl`)."

4. **Cast-Concrete Garden Fountain + 2-Part Mold (`fountain`)**
   > "Create a cast-concrete garden fountain basin with an `8 in` radius, `1 in` wall thickness, and `2°` draft — show me why `2°` fails DFM. Then optimize it to `<= 15 kg` cured weight with `>= 3°` draft, zero undercuts, and zero shallow-draft triangles while keeping the exact `8 in` radius and `1 in` wall thickness locked. Title it `'Garden Fountain v2 — Ready to Cast'` and export the packet with a `mold_draft` PNG."

5. **Cedar Planter Box — Cut-List & Wet-Soil FEA (`planter`)**
   > "Design a western red cedar raised planter box `4 ft` long × `20 in` wide × `22 in` tall using `2×6` slats and mitered `45°` `2×4` top caps. Check wet-soil structural deflection and interferences, give me the per-section `8 ft` lumber cut-list (with rip-cut notes if slats are ripped), screw count, and shop packet."

6. **Custom Structural Frame or Multi-Plate 3D-Printed Bracket (`frame` / `assembly`)**
   > "Using `blood-forge`, design a `2.4 m` wide × `2.0 m` tall welded HSS steel hoist gantry carrying a `12 kN` vertical lift load plus `3.5 kN` lateral sway load across two load combinations (`LC1_Lift`, `LC2_Lift_Plus_Sway`) with knee fillet weld checks (`minJointSF >= 2.0`). Show the governing combo in `README_SHOP.md` and an FEA-colored blueprint PNG."

---

## Blood-Forward Kernel Stack (v0.18.0 — Zero Imports)

The three shaken WASM kernels share a **256 KB soft target** and a **500 KB hard limit**. The build, Studio packers and tests sum the byte sizes of the kernels compressed individually with gzip level 9. They warn above 256 KB and fail at or above 500 KB. One KB is 1,024 bytes. The [shared budget check](scripts/wasm_budget.mjs) uses exact byte counts before rounding.

| Kernel | What Runs in Blood `wasm32` | Raw `.wasm` | Shaken `.wasm` | `gzip -9` | Imports | Exports |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `blood_poly.wasm` | **v106** `mapbox/earcut` (ISC) + `elalish/manifold`-style 2D `CrossSection`, collapse-safe offsets, watertight 3D `Extrude`/`Revolve`/`MiteredPrism`, **3D parallel-transport `Sweep` (`poly_sweep_3d`, Bishop frames + miter/closed loops) & multi-station `Loft` (`poly_loft_3d`, collinear cap simplification & shorter-diagonal quad stitching)**, watertight coplanar-safe 3D Solid Boolean CSG, **parametric 3D edge chamfer/fillet (`poly_chamfer_3d`, shared-profile Case 2 multi-segment fillet) & rank-aware QEF hollow shelling (`poly_shell_3d`)**, Quickhull 3D convex hull & multi-axis auto-orientation (with cardinal stability penalty), 2.5D mesh slicer + thin-wall detector + BVH support volume, selective kerf/dogbone reliefs (`<= ~105°`, no double-dogbone), conservative 3D→2D footprint projection, irregular polygon-with-holes nesting, R12 `AC1009` DXF emitter, halfedge validator, batched BVH + Möller 1997 interference across poses, involute gear and rack profiles, helical spring sweep, overhang & mold-draft DFM (exact `45°` float-safe epsilon), binary `.STL` | `329,190 B` | **`325,064 B`** | **`128.6 KB`** | **`0`** | `33` |
| `blood_stiff.wasm` | **v102** `JWock82/Pynite` (MIT) 3D 12-DOF Direct Stiffness Method FEA, static condensation end releases, all 6 `FixedEndReactions`, `BeamSegZ`/`Y`/`X` internal diagrams, von Mises stress, pinpoint diagnostics, single-LU factorization (`LuFactor`), dual-axis Euler column buckling, scoped AWS D1.1 fillet weld throat, bolt/pin-clevis and NDS wood fastener checks, center of gravity, tipping and sliding margins, holding torque, spring rate and coil bind, multi-combo load envelopes, batch parametric sweep, 1D FFD cut-list, multi-order/transposed 2D MaxRects BSSF sheet nesting, trailer balance | `104,541 B` | **`102,798 B`** | **`43.8 KB`** | **`0`** | `17` |
| `blood_render.wasm` | **v103** SoA-packed banded 2× SSAA Z-buffer (`9.69 MB` peak RAM) + vertex pre-projection + incremental edge stepping + camera-aligned fill headlight + Y-axis section cuts + Blood-native FEA/DFM risk colormaps + CAD silhouette/crease outlines, blueprint visibility rays and keepout wire geometry, GLB triangle filtering, crease normals and planar UVs, bit-packed 5×7 font & HUD interpreter, 2D canvas rasterizer, CRC-32, Adler-32, LUT-accelerated RFC 1951 DEFLATE, Zlib, fast 2-way Sub/Up PNG RGB, **Blood-native slicer `.3MF` XML + DEFLATE archive builder (`render_pack_3mf`, Bambu/Prusa/Orca multi-plate & colorgroup, up to `10.4×` smaller)**, and zero-copy/`copy:true` WebGPU packer | `106,575 B` | **`104,959 B`** | **`44.9 KB`** | **`0`** | `19` |
| **Combined** | Full CAD + 3D Sweep/Loft + 3D Boolean CSG + 3D Chamfer/Fillet/Shell + 2.5D Slicer + Quickhull 3D + 2D Fab/CNC/Nest/DXF + 3D FEA (Dual-Axis Buckling/Joints/Envelopes/Sweep) + DFM + Interference + Banded 2× SSAA Render + DEFLATE/PNG/Slicer-3MF + GPU Packer | `540,306 B` | **`532,821 B`** | **`217.2 KB`** | **`0`** | `69` |

Run `npm run bench:kernels` to time collision sweeps, the desk lift build, joint and stability checks, mechanical primitives, GLB export and blueprint rendering. See the [before and after measurements](benchmarks/blood_kernels.md) for the fixtures and comparison procedure.

Packed single-file All-in-WebGPU Studio (`docs/index.html`, embedding all three base64 WASM kernels + SDK + 5 recipes + shaders): rebuilt via `npm run pack`.

---

## Agent-Native Platform (v0.18.0)

### Reviewing a candidate and its export

Agents can invent parts, run quick previews and save diagnostic packets throughout the loop. Use `review.readyToShip` for acceptance. A successful build or file write can still have unmet goals.

- Inspect `review.goalChecks[].outcome` (`pass | fail | missing | inapplicable`). A missing measurement includes a repair hint. A single part satisfies pairwise clearance by construction. Live assemblies check `zeroInterference` on demand even when the preview skipped checks.
- Pass `checkDraft: true` on an assembly to request mold analysis alongside print overhangs. Omit draft goals when they are irrelevant.
- Call `check_interference({ buildId, tolMm: 0.01 })` to check the base, endpoints and all configured sweep samples at the same tolerance. Discrete samples cannot establish continuous clearance.
- Check the review returned by `export_artifacts`. Packing or changing infill can change the result. To suppress writes on a failed review, use `requireReady: true` or CLI `--require-ready`.

```sh
node bin/blood-forge.mjs design --spec part.json --goals '{"maxFilamentG":100}' --infill 100 --packet --require-ready --out-dir ./out
```

### Iterating on a design

Give each local MCP experiment a `newBuildId`. You can fork the same build twice to isolate a library change.

```js
// Both patches use the same spec. Only the second picks up edits to the library.
const patch = { title: "Fit check" }
await patch_design({ buildId: "v1", newBuildId: "frozen", componentMode: "pinned", patch })
await patch_design({ buildId: "v1", newBuildId: "refreshed", componentMode: "live", patch })
await diff_builds({ beforeId: "frozen", afterId: "refreshed" })
```

Live refresh is the default. Check `componentChanges` for changes in component and preset hashes or scope. Pins last for the cached build in this server process. Both modes allow new components and parameter edits.

- A goal edit can make the active brief `READY`. Check `review.originalBrief.status` and `review.goalChanges` before calling it a repair. Use `replaceGoals: true` with the full desired goal set to drop inherited limits.
- Try `blood-forge lib verify <id> --max-cases 6` for a quick check. Read `omittedCases` separately from `skippedCases`. A clean partial run has `ok: true` and `verified: false`. The SDK can resume it with `verifyComponent(forge, def, { resume: quick })`.
- If a search stalls, check `searchFailures.groups` for a failing patch and message, then retry from the best build with a narrower grid. `searchBudget.omittedCandidates` counts grid entries outside the evaluation budget.

- Local MCP remembers the component directory for each cached build. Pass `projectDir` to `design` once. Subsequent `patch_design` and `optimize_design` calls inherit it through `buildId`, including when you save the result under a new ID. Supply a different `projectDir` to change libraries for that branch.
- Check `check_interference.ok` for mechanisms. A strut outside its travel limits can have zero mesh collisions. With no pose selected, `strokeViolations` lists base violations, `poses[name].strokeViolations` lists pose violations, and `strokeViolationCount` totals both when present.
- Workbench nesting reserves a rectangular blank for the lower shelf. The DXF and sheet preview follow the actual notched shelf profile. The shop BOM gives the cut size at each corner in the shelf's original orientation. The default 4×4 legs and 2×4 aprons produce 64 × 64 mm notches.

Built around a **closed-loop goal-driven workflow** so AI agents verify every build against measurable acceptance criteria before shipping — with instant codemode ejection whenever custom logic is needed:

> **Closed-Loop Goal-Driven Workflow:** Human request → Spec + Measurable `goals` → Build & `review` (`readyToShip`, `goalChecks`, `recommendedViews`) → Surgical `patchSpec` / `patch_design` (`updateParts`, `updateMembers`, `removeMembers`, `updateJoints`, `addJoints`, `removeJoints`, `updateCutouts`, `updateLoads`, `removeLoads`, `removeNodes`) or WASM `optimize` (auto-inheriting `goals` & sweeping `sectionGroups`) → Re-review (`goalsFlipped`, `sliceDelta`, `slicerMetaDelta`, `feaConfigDelta`) until `readyToShip: true` → Export Shop Packet (`README_SHOP.md` with Goal Acceptance Review, Euler buckling & tipping tables, weld grade, DXF toolpath, `Part spacing:` / `Sheet Gap`, per-part slicer overrides, and `-overhang.blueprint.png` for `3d_print`).

- **v0.18.0 Additions (Unified Build-It Shopping Lists, Mechanical Primitives, Sliding/Hold Physics, Studio v2 Try-It & Rack-and-Pinion Desk Lift)** — adds `bought`/`designation`/`colorName` part rollups, real 2.5D color-grouped filament rollups, first-class `consumables`/`tools`/`inputs` bounds, declarative `buildPlan` (`README_SHOP.md` + printable HTML build packets via CLI `--build-packet-html` & MCP `export_artifacts({ buildPacketHtml: true })`), exact involute `spurGear` + mating `gearRack` + `helicalSpring` primitives (`sdk/mechanisms.mjs`), 6 verified standard COTS hardware components (`hex-bolt`, `hex-nut`, `flat-washer`, `shaft-collar`, `guide-rod`, `rubber-foot`), 5 new diagnostics (`DFM_GEAR_UNDERCUT`, `DFM_PINCH_HAZARD`, `DFM_SPRING_COIL_BIND`, `BALANCE_LOW_SLIDING_SF`, `POSE_LOW_HOLD_MARGIN`), sliding friction stability & friction-hold checks (`minSlidingSF`/`minHoldSF`), coupled gear/rack kinematics (`coupledTo`), Studio v2 **Try It** tab with continuous sliders & named scenes, and the flagship **Rack-and-Pinion Desk Lift** (`examples/08_rack_and_pinion_desk_lift.mjs`) across **39 test suites**.
- **v0.17.3 Additions (PR #3 Iteration Traceability — Brief Revisions, Pinned Component Replay, Resumable Verification & Optimizer Failure Grouping)** — reconciles PR #3 onto `main` across **38 test suites** (`tests/test_agent_iteration.mjs`, local MCP, Worker MCP, and WebGPU verification): brief revision & exemption tracking (`briefRevision`, `goalChanges`, `thresholdChanged`, `originalBrief` with `UNVERIFIED` on exemption/tolerance edits, `replaceGoals`, and `## Brief Changes` in `README_SHOP.md`); pinned/live component & preset replay (`componentMode: "pinned" | "live"`, `sources`, `componentChanges`, `library.asRegistry({ pins })`); resumable corner-fuzz verification with 6-bucket endpoint prioritization (`generatedCases`, `omittedCases`, `complete`, `nextCase`, `resume`, `ok` vs `verified`, `--max-cases` / `maxCases`); and optimizer failure grouping, batch-sweep fallback & search budgets (`searchFailures`, `searchBudget`).
- **v0.17.2 Additions (5 Dogfood Root Causes / 6 P0s, PR #2 Verification Hardening, Native Component Imports & Packed Slicing)** — closes all 5 dogfood root causes (`tests/test_v0172_root_causes.mjs`, 14/14) and expands the Diagnostic Catalog to **60 codes** across **37 test suites**: consumed-key & unit-parser enforcement at boundaries (`od`/`w`/`printable`, `INPUT_UNCONSUMED_PARAM`, `POSE_STATIC_LINK`, `INPUT_UNKNOWN_POSE`, `GEOM_NOOP_BOOLEAN`); unified connectivity-graph interference (`FEA_COINCIDENT_NODES`, `FEA_ORPHAN_NODE`, `FEA_DISCONNECTED_GRAPH`, kinematic clearances); goal precondition gating (`naGoals`, `minTippingSF` / `maxSheets` `NA` states, `>3×` unrequested deflection escalation); unified `patchSpec` addressing across `assembly.fea.*`, `components[]`, and `cutouts` with `patchSummary`; and shape conventions + unified print-bed/slice orientation (`docs/start.html` Quick-Start hub + refreshed Studio v1/v2 docs). Integrates PR #2 verification hardening (`goalChecks[].outcome`, on-demand `zeroInterference`, `checkDraft`, `export_artifacts` export-specific `review`, `--require-ready` / `requireReady`, staged writes, `check_interference` `tolMm` sweep replay) plus `4736600` fixes (native ESM `defineComponent`/`Frame3D`/`Port` exports from `blood-forge/component`, capped-`999` buckling vs pure-tension disambiguation, full-precision `maxDeflectionMm` diagnostics via `formatCompared`, stroke ranges covering base/samples/endpoint, and multi-plate packed-bed slicing with `source: 'printBed'` and `_bed_pN` previews).
- **v0.17.1 Additions (npm Lockstep, Multi-Project Studio v2, Docs Sync & Workbench/MCP Fixes)** — publishes the full `v0.17.0` + `v0.17.1` toolchain to npm in lockstep with docs, Cloud Run MCP, Worker MCP, and `.3MF` metadata (fixing the hardcoded test path that blocked `v0.17.0`), adds the generalized multi-project **Studio v2** companion (`https://blood-forge-mcp.cloud.run/studio-v2`, Dog Feeding Station + Heavy Workshop Workbench with live FEA heatmap, cut reconciliation, and `MediaRecorder` video export), syncs `SKILL.md`/`llms.txt`/`install.md`, and includes the workbench shelf-cut profile, cached `projectDir` inheritance, and base `strokeViolations` fixes.

<details>
<summary><strong>Full Release History &amp; Capability Details (v0.14–v0.17.0)</strong></summary>

- **v0.17.0 Additions (Phases 1–4 Component Ecosystem, NDS Pocket-Screw Physics & 51-Code Diagnostic Catalog)** — ships the complete **Phases 1–4 reusable parametric component ecosystem** (parallel-transport 3D sweep w/ `pathFillet3D`, multi-station loft, `Frame3D`/`Workplane`, `Port`, transforms/mirrors/linear & circular patterns on `blood_poly.wasm v105`; `defineComponent`/`definePreset`, 5 built-in parametric components `gas-strut`, `hydraulic-cylinder`, `clevis-bracket`, `caster-wheel`, `nema-stepper` + Amazon preset `mahiong-100n-10in-gas-strut` [`B0BQ6SY47F`], 1-port rigid & 2-port kinematic mounts, `hardwareBom` pack rollups, blueprint `showPorts`; layered library `./components/` → `~/.blood-forge/components/` → built-in, CLI `blood-forge lib`, 5 stdio MCP tools `search_components`/`inspect_component`/`save_component`/`save_preset`/`build_component`, corner-fuzz `verifyComponent`; Contract 2 `scene.manifest.json` with `components[]`, `ports{}`, `sourcing{}`), adds **Catalog fastener & NDS pocket-screw / wood-screw physics** (withdrawal/lateral checks, hard MDF & non-wood pocket-screw bans with mixed-material node aggregation where weakest wood SG governs and any MDF/non-wood member hard-fails, fail-closed unknown member/fastener throws, and `Solid.pocketHole` unit-string length parsing), and introduces the **standardized 51-code Diagnostic Catalog & `ForgeError` envelope (`sdk/diagnostics.mjs`)** returning structured machine-readable `diagnostics[]` (`{ code, severity, domain, message, target?, actual?, expected?, validOptions?, fix?, meta? }`) across units, FEA/joints, geometry/modifiers, builders, assembly, review/optimize (`blockerCodes`, `diagnosticCounts`, diagnostic-driven `nextAction`), `diffReports` (`diagnosticsAdded`/`diagnosticsResolved`), CLI, stdio MCP, Worker MCP, and Cloud Run MCP.
- **Phase 3 Starter Components, Corner-Fuzz Verifier & Layered Library (`sdk/components/`, `sdk/component_verify.mjs`, `sdk/library.mjs`, `bin/blood-forge.mjs`, `bin/blood-forge-mcp.mjs`)** — added **`clevis-bracket`**, **`caster-wheel`**, and **`nema-stepper`** (bringing the built-in stdlib to **5 parametric components** + `mahiong-100n-10in-gas-strut` [`B0BQ6SY47F`]), corner-fuzz verification (`blood-forge/verify`: `verifyComponent`, `formatVerifyFailures`), layered local filesystem library (`blood-forge/library`: `./components/` → `~/.blood-forge/components/` → built-in, `.bf.mjs` + `catalog/*.part.json` + `.meta.json` sidecars with `sha256` & `portsSummary`), `blood-forge lib <list|search|inspect|verify|save|import|build>` CLI with `--show-ports`, and 5 new stdio MCP tools (`search_components`, `inspect_component` [with optional `params` override], `save_component`, `save_preset`, `build_component`). **Agent workflow:** *Search Library (`search_components`) → Reuse or Invent (`.bf.mjs`) → Corner-Fuzz Verify (`verifyComponent`) → Save (`save_component` / `save_preset`) → Compose (`addComponent` / `use`)*.
- **Phase 2 Parametric Components & COTS Sourcing (`sdk/component.mjs`, `sdk/components/`, `sdk/assembly.mjs`, `sdk/builders.mjs`, `sdk/blueprint.mjs`, `sdk/packet.mjs`)** — added `defineComponent`, `definePreset`, `normalizeSourcing`, `computeHardwareBomRollup`, and `defaultComponentRegistry` (hyphenated mixed-fraction unit parsing like `"2-1/2 in"`, dependent bounds `max: (p) => p.stroke`, fail-closed validation, JSON-serializable `describe()`), built-in `gas-strut` and `hydraulic-cylinder` actuators plus real Amazon preset **`mahiong-100n-10in-gas-strut`** (`ASIN: B0BQ6SY47F`, `248 / 120 / 82 / 166 mm`, `100 N`, `10-pack $18.99`, `50× 16 mm` screws), `asm.addPort`/`getPort`/`addComponent` supporting 1-port rigid mates (`flip`/`spinDeg`/`offset`) and 2-port kinematic mounts (swept prismatic re-solve + `strokeViolations`), declarative `assembly` `ports`/`components`/`{ use }` syntax, `## Hardware & Purchased Parts BOM` pack rollups with clickable vendor links in `README_SHOP.md`, and opt-in blueprint `showPorts: true` SVG (`class="bf-ports"`) / PNG overlays.
- **Phase 1 Geometry Additions (`blood_poly.wasm` v105, `sdk/frame3d.mjs`, `sdk/poly.mjs`)** — added zero-import `poly_sweep_3d` (Bishop parallel-transport frames, mitered/closed loops, `bendRadius` via `pathFillet3D`, `twistDeg`, `scaleX`/`scaleY`) and `poly_loft_3d` (multi-station loft with collinear cap simplification & fan expansion and shorter-diagonal quad stitching), `CrossSection.{sweep,linearPattern,circularPattern,mirror}` (winding-safe), `Solid.{sweep,loft,transform,mirror,linearPattern,circularPattern,faceFrame}`, `Frame3D`/`Workplane` (`fromOriginNormal`, `fromFace`, `extrude` `±h`, `drill`, `transformTo`, `port`), and immutable `Port` (`toJSON` round-trip).
- **v0.16.1 Additions (Blood `v0.0.28`, `scripts/build_all.sh`, `sdk/wasm_loader.mjs`, `sdk/export_glb.mjs`)** — upgraded the Blood compiler from `v0.0.23` to `v0.0.28` with `--lto full` on `wasm32` kernel builds (recovering cross-shard LLVM optimization to shrink combined kernels to `194.7 KB` gzip-9 / `472,366 B` shaken / `0` imports, `-4.6 KB` gz9 vs `v0.0.23`), hardened `withArena()` to skip `arena.free()` after `WebAssembly.RuntimeError` for Blood `v0.0.27`+ `wasm32` trap retirement, and added canonical glTF 2.0 (`.glb`) & **Contract 2 `scene.manifest.json`** (`schema_version: 1`, `origin_convention: 'floor_center_y_up_m'` SI meters, exact `glb_sha256`, plus additive `components[]`, `ports{}`, `sourcing{}` [`items`, `total_usd`, `total_items`], `keepouts[]` excluded from GLB mesh nodes, and per-part `component_alias`/`component_id`/`preset_id`) across SDK, CLI (`--glb --scene-manifest`), Studio, stdio MCP (`export_artifacts`), and Worker MCP (`export_inline`).
- **v0.16.0 Additions (Kernel, `sdk/*`, `bin/*`, `workers/*`)** — `solid_extrude` multi-hole T-junction manifold fix, exact `45°` overhang epsilon parity (`DFM`, `slicer`, `autoOrient`), `autoOrient` cardinal stability penalty, and selective CNC dogbones (`<= ~105°`, no double-dogbone); dual-axis buckling (`effectiveLengthKy`/`effectiveLengthKz`, `{ k, ky, kz }`, `setMemberEffectiveK`), scoped AWS D1.1 `minConnectedWallMm` (`connectedMember`, `matingWallMm`, collinear through-member exclusion), NDS wood fasteners (`wood_screw`/`lag_bolt`, `woodCheck`, `woodSg`, `embedMm`, `withdrawalCapN`, `bearingCapN`), and multi-order/transposed `nestSheets`; `CrossSection.applyDogbones()`, `Solid.extractProfile2D()`, `dxfUnits: 'mm' | 'in'` (`$INSUNITS = 1`), `Part spacing:` label for polygon nests, `pullAxis`/`printOrient`/`explodeDir` propagation, per-part `mold_draft` `pullAxis`, print-bed-oriented overhang DFM + `printOrientedSummary`, `trackBetween` `applyToBase` / `baseTrackBetween`, multi-stage `tRange`/`stage`/`stages` + `parent` rigid pose composition, `withStability()` (`report.stability`, `metrics.minTippingSF`), and `toCutListSVG()` `cutListsBySection` fallback; `frame` `continuousGroups`, `mergeCollinearCuts`, sloped `deck` (`slopeDeg`/`pitch`/`yFront`/`yBack`/`yLeft`/`yRight`), improved `autoMiterAtNode`, `trailer` `Bump_Brake_Sway` default combo, `planter` `postMaterial`/`endTrimBySection`, `fountain` elevated birdbath pedestal (`pedestalHeight`/`pedestalBottomRadius`/`pedestalTopRadius`/`pedestalMode`) & per-part mold `pullAxis`, `assembly` `$vars`/`sectionGroups`/`dogbone`/`cutList.fromBeams`/`polyNest.fromParts`/`trailerBalance`/`stability`, unit-string optimizer goals (`maxDeflectionMm`, `maxWeightKg`, `maxMassG`, `maxFilamentG`), `minTippingSF` goal, and auto `sectionGroups` sweeping; axis-aware exploded views (`explodeDir` + horizontal ring `+Y` lift), full `### Euler Buckling Check (All Compressed Members)` table, `## Tipping & Stability Check`, `in_frac` formatting across 11 length metrics, auto `<slug>-overhang.blueprint.png` on `3d_print` packets, CLI `--dxf-units mm|in`, MCP `export_artifacts` `dxfUnits`, and Worker `export_inline` `dxfUnits` & `overhangPng`.
- **v0.15.0 Additions (`sdk/poly.mjs`, `sdk/assembly.mjs`, `sdk/builders.mjs`, `sdk/blueprint.mjs`, `sdk/packet.mjs`, MCP/CLI/Worker)** — `role: 'keepout'` dashed cyan wireframe clearance volumes (auto-excluded from export/DFM/envelope/callouts, actively colliding against real parts); swept mechanism pose collision checks (`poseSweepSteps`/`sweepSteps` `0..24`), 2-pass `trackBetween` telescoping/rigid linkages (`rodPart`, `minLen`, `maxLen`, `offsetA`, `offsetB`), and `sweepInterferences`/`linkages`/`strokeViolations` surfaced in reports, `README_SHOP.md`, and MCP `check_interference`; material-default pose views; side-by-side `renderPoseComparePNG()` / `report.toPoseComparePNG()` / `view: 'pose_compare'` (`poseA`/`poseB`); raw float `envelopeMm` and pose `sizeMm` for exact `in_frac` conversion, `units` applied to FEA `Max Deflection` / `Load Combination Envelopes` / `Joint Checks` (`Ø3/8"`), and `### Batch Stop-Block Cut Summary` in `README_SHOP.md`; `packet: true` / `--packet` auto-emitting `<slug>-exploded.png` (≥3 exportable non-keepout parts), `<slug>-poses-compare.png` (when posed), and material-default `<slug>-pose-<name>.png`; Worker `export_inline` adding `explodedPng`/`poseComparePng`/`poseA`/`poseB`; and an `Updating to the Latest Version` section in `install.md`.
- **v0.14.0 Additions (`sdk/units.mjs`, `sdk/stiff.mjs`, `sdk/assembly.mjs`, `sdk/blueprint.mjs`, MCP/CLI)** — fractional-inch display helpers (`formatInchesFrac`, `formatLength`, `formatDimPair`, `units: 'mm' | 'in_frac' | 'both'`, `fractionDenom: 8 | 16 | 32 | 64`) forwarded across cut-list SVG, sheet-nest SVG, blueprint SVG/PNG, and `README_SHOP.md`; 1D stock `endTrim` deduction on `optimizeCutList` and all lumber/tube builders; pin/clevis shear joints (`type: 'pin' | 'clevis' | 'shear_pin'`, `axialInShear`, `clevis`); `Solid` `feaMember`/`feaMembers` stress links preserved across transforms/booleans; declarative `assembly.fea` and `assembly.poses` (`withPoses`, `poses`/`poseSummary`, `check_interference` per-pose checking); `build_and_verify` `goals`/`prevBuildId`/`goalsFlipped`/`outPngPath` (plus `outPngPath` across `design`, `patch_design`, `optimize_design`, and `inspect_build` to write PNGs to disk without base64 bloat); `packet: true` auto-emitting `<slug>-fea.blueprint.png`, `<slug>-iso.png`, and up to 4 `<slug>-pose-<name>.png`; CLI `--units`, `--fraction-denom`, and `--pose` flags; and a Windows PowerShell `curl.exe`/`Invoke-RestMethod` note in `install.md`.
- **Goal Review & 7 New Goal Keys (`sdk/optimize.mjs`, `sdk/codemode.mjs`)** — `validateGoals()`, `evaluateGoals()`, `recommendViews()`, and `buildReview()` return `readyToShip`, `status: 'READY' | 'NEEDS_CHANGES' | 'FAILED_BUILD'`, `goalChecks`, `goalsFlipped` (`passed` / `regressed` / `stillFailing`), `recommendedViews` (auto-flagging hidden enclosure faces `left`/`back`/`bottom` + chamfer seam & layer-1 mounting-ear slices + thin-wall/DFM/FEA views), and `nextAction`. **7 new goal keys:** `zeroWarnings`, `zeroThinWalls`, `maxPrintTimeMin`, `maxCutWastePct`, `maxSheetWastePct`, `maxPlates`, and `dxfClearance`. `diffReports()` adds `sliceDelta` and `goalsFlipped` alongside `slicerMetaDelta` and `feaConfigDelta`.
- **Surgical `patchSpec()` & 7 Declarative Human-Unit Builders (`sdk/builders.mjs`, `sdk/units.mjs`)** — `patchSpec()` adds `updateParts` (deep-merging `slicerMeta` in map or array form), `updateMembers`, `removeMembers`, `updateJoints`, `addJoints`, `removeJoints`, `updateCutouts`, `updateLoads`, `removeLoads`, and `removeNodes`. Builders: `enclosure` (analytic `cornerR` offset & seal lip, `bossMode: 'standoff' | 'lid'`, `lidCounterbore`, `bossInsert`, teardrop cutouts, layer-1 mounting-ear bridge with `edgeChamfer`/`edgeFillet`), `workbench` (`cutListsBySection`, carriage-bolt joints, `sheetGap`, 3-1/2" vs 5" bolt lengths), `trailer` (fillet weld checks, `Brake+Sway` & `Bump_Brake_Sway`, optional `combos`), `planter` (`postMaterial`, `lumber_1x2`/`lumber_2x2`, drain void checks, `woodWeightKg`/`totalLoadedWeightKg`, `slatGap`, `capJoinery`), `fountain` (elevated birdbath pedestal, shallow-cavity guard, conditional pump BOM, `moldMode: 'boolean'`, per-part `pullAxis`), `frame` (per-end diagonal auto-miters, `continuousGroups`, `mergeCollinearCuts`, sloped `deck`, `combos`, envelope `ENV` FEA heatmaps, `joints`, dual-axis `effectiveLengthKy`/`effectiveLengthKz`, `minBucklingSF`, `minJointSF`), and `assembly` (`$vars`, `sectionGroups`, inline booleans in key declaration order, `dogbone`, `hexNutPocket` `rotDeg`/`blind`/`ceilingConeDeg`, co-plated floor exemption, `exportable: false` isolation, `cutList.fromBeams`, `polyNest.fromParts`, `trailerBalance`, `stability`, `dfm.byPart`, `dfm.printOrientedSummary`). Catalog adds **`tpu`**, **`lumber_1x2`**, **`lumber_2x2`**, and 5 SHS tubing sizes.
- **Parametric 3D Modifiers & Slicer-Native `.3MF` (`sdk/poly.mjs`, `sdk/export_3mf.mjs`, `sdk/print_bed.mjs`)** — `Solid.chamfer()`, `Solid.fillet()` (incl. shared-profile Case 2 multi-segment fillets), `Solid.shell()` (all `edgeFilter` modes, open faces, outward, clamping), `Solid.withSlicerMeta()` (preserved across booleans & metadata updates), `packForPrintBed(..., { respectPlates: true })`, and 100% Blood-native `export3MF()` emitting Core + `<m:colorgroup>` + `<basematerials>` + `<metadatagroup>` + RFC 4122 `p:UUID`s + sparse `triColors` + Bambu/Orca `model_settings.config` + Prusa `Slic3r_PE_model.config` + `slice_info.config`, plus multi-plate plate-local `bed.to3MF(opts)`.
- **Batch-Sweep WASM Constraint Auto-Solver (`sdk/optimize.mjs`)** — `forge.optimize(target, goalSpec, evalOpts?)` strictly validates goal/option keys, supports `minTippingSF`, unit-string thresholds, `lock` (incl. nested e.g. `sectionGroups.legs`), `title`, `minDraftDeg`, `zeroShallowDraft`, `changedParams`, auto `sectionGroups` sweeping, and envelope-change advisories (stored under `optimization.warnings` so `zeroWarnings: true` succeeds cleanly), forwards CLI slicer/DXF/bed flags via `evalOpts`, searches fountain `basinHeight` when `maxWeightKg` is set, deduplicates `topCandidates`, and accelerates `trailer`, `workbench`, and `frame` searches using `blood_stiff.wasm` `sweep()` (**`6–9×` speedup**).
- **Polygon-Aware Nesting, Kerf/Dogbone Reliefs & Blood R12 DXF (`sdk/poly.mjs`, `sdk/export_dxf.mjs`, `sdk/print_bed.mjs`)** — `CrossSection.kerfCompensate()` / `applyDogbones()` / `addDogbones()` (selective `<= ~105°`, no double-dogbone; R12 `999` headers and clearance warnings), `Solid.footprint2D()` / `Solid.extractProfile2D()`, `forge.nestPolygons()` (interlocking L-brackets **`49.0%–49.7%` efficiency gain** vs MaxRects AABB, hole nesting), `dxfUnits: 'mm' | 'in'`, and `packForPrintBed()` defaulting to `packingMode: 'polygon'`.
- **2.5D Mesh Slicer & Quickhull 3D Auto-Orientation (`sdk/slicer.mjs`)** — `solid.convexHull()`, `solid.autoOrient()`, `solid.slice()` (honors `slicerMeta.printOrient`), `solid.sliceLayer()`, `report.slice()`, `report.toLayerSVG()`, and Blood-native `report.toLayerPNG()` (`OUTER/HOLES` label) with accurate per-part `slicerMeta` (`wallLoops`/`infillPct`) on single-crossing slices and floor-ledge top-skin (`isSolidSkin`) rendering.
- **Shop-Ready Build Packets (`sdk/packet.mjs` — `README_SHOP.md`)** — includes **`## Goal Acceptance Review`**, **`## Parts & Callout Index`**, **`## Tipping & Stability Check`**, **`## Print Bed Layout`** (when `--print-bed` is passed), `PASS (N WARNINGS)` status, full **`### Euler Buckling Check (All Compressed Members)`** table (`N/A` note for tension-only sentinel `999`), `### Load Combination Envelopes` (`Gov. Stress Member` + buckling member pairing), `### Joint Checks (Weld Throat / Bolt Shear & Bearing)`, `dfm.byPart` overhang Y-ranges, `## 3D Print Slice Estimate (2.5D)`, `Part spacing:` vs `Kerf:`, `Sheet Gap:` & `DXF Toolpath:`, `.cut-list.svg`, `.stl`, slicer-native DEFLATE `.3mf`, `.blueprint.svg/.png` (with axis-aware exploded views, `<slug>-overhang.blueprint.png` on `3d_print`), Blood-native R12 `AC1009` `.dxf`, `.sheet-nest.svg`, `<slug>.report.json`, and multi-plate polygon-packed `_bed.3mf/.stl`.
- **Stateful Zero-Dep Stdio MCP v0.18.0 Server (`bin/blood-forge-mcp.mjs`)** — 4 resources, 1 prompt, and **15 tools** (`get_catalog` incl. `tpu`, `SHS`, `lumber_1x2`/`2x2`, `welds`, `bolts`, `fasteners`; `design`/`patch_design`/`build_and_verify` with `goals`, `prevBuildId`, `outPngPath`, `units`, `fractionDenom`, `pose`; `inspect_build` incl. `view: 'pose_compare'`; `check_interference` with pose/sweep/linkage/stroke reporting; `diff_builds`; `optimize_design`; `export_artifacts` with `dxfUnits`, `glb`, and Contract 2 `sceneManifest`; plus **`search_components`**, **`inspect_component`** [optional `params` override], **`save_component`**, **`save_preset`**, **`build_component`**). Stateless remote Streamable-HTTP endpoints expose **8 tools**.
- **Studio v2 & WebGPU Studio v0.18.0 (`web/studio_v2_companion.js`, `web/webgpu_studio.js`)** — multi-project Studio v2 (`https://blood-forge-mcp.cloud.run/studio-v2`) adds BuildPlan step guides, FEA stress heatmaps, cut reconciliation, and `MediaRecorder` video export; Studio v1 links directly to `llms.txt` / `SKILL.md` / `GitHub` and exposes `nestPolygons`, kerf/dogbone `exportDXF`, and slicer-native `export3MF(opts)` on `window.__BLOOD_FORGE_API__` & `postMessage`.

</details>

### CLI Quick Commands (v0.18.0)

```bash
# Discover schemas, catalog (materials incl. tpu, SHS/RHS sections, welds, bolts), docs, skill, and types
node bin/blood-forge.mjs builders [kind]
node bin/blood-forge.mjs catalog | docs | skill | types

# Layered component library (project ./components/ -> global ~/.blood-forge/components/ -> built-in)
node bin/blood-forge.mjs lib list | search nema | inspect clevis-bracket | verify clevis-bracket
node bin/blood-forge.mjs lib save my_part.bf.mjs | import my_cots.part.json [--global] [--draft]
node bin/blood-forge.mjs lib build mahiong-100n-10in-gas-strut --packet --show-ports --units in_frac --out-dir ./out --out-name strut

# Evaluate measurable goals directly (exits 1 when goals fail; review.readyToShip / status)
node bin/blood-forge.mjs design --spec spec.json \
  --goals '{"minSafetyFactor":2.5,"zeroWarnings":true,"maxPrintTimeMin":180}' --out-dir ./out --out-name v1 --packet

# Optimize a workbench to fit 1 sheet via WASM batch sweep & emit complete shop fabrication packet
node bin/blood-forge.mjs design --spec bench.json \
  --optimize '{"goals":{"maxSheets":1,"minSafetyFactor":2.0},"objective":"waste"}' \
  --out-dir ./out --out-name bench --packet

# Slicer-native multi-plate .3MF packet for Bambu Studio / PrusaSlicer / OrcaSlicer (auto-emits -overhang.blueprint.png)
node bin/blood-forge.mjs design --spec enclosure.json \
  --packet --3mf --print-bed --slicer all --wall-loops 4 --infill 25 --out-dir ./out --out-name enc

# Blood-native R12 AC1009 DXF (mm or in) + standalone .sheet-nest.svg (clearance check runs before PNG)
node bin/blood-forge.mjs design --spec bench.json \
  --dxf --dxf-units in --sheet-nest-svg --kerf 0.2 --min-gap 7 --tool-radius 3.175 --dogbone dogbone --svg --png --out-dir ./out --out-name bench

# Fast headless back/section-cut/part-ID PNG inspection without launching a browser
node bin/blood-forge.mjs design --spec enclosure.json \
  --view back --section-pct 55 --color-by part --detail fast --out-dir ./out --out-name check --png

# 2.5D mesh slice estimate + Quickhull auto-orientation + layer SVG/PNG previews
node bin/blood-forge.mjs design --spec enclosure.json \
  --slice --layer-svg --layer-png --layer-pct 40 --nozzle 0.4 --layer-height 0.2 --infill 20 --auto-orient \
  --out-dir ./out --out-name enc

# Standalone semantic diff (passing --diff standalone exits 2 hinting this subcommand)
node bin/blood-forge.mjs diff ./out/v1.report.json ./out/v2.report.json

# Cross-model cold-start LLM MCP eval harness (openai | anthropic | gemini | ollama | replay)
npm run eval:llm -- --replay
```

---

## Upstream Test Suite Parity & Verification

| Suite | Target | Result |
| --- | --- | --- |
| `blood test` (native Blood workspace) | `blood_poly` (incl. `sweep_loft` collinear cap & antiprism regression, `modifiers3d`, coplanar seam, multi-hole T-junction, exact 45° overhang & selective dogbone tests) + `blood_stiff` + `blood_render` (incl. `pack_3mf_vec` determinism test) | **83/83 passed** |
| `tests/test_blood_kernels.mjs` | Batched collision parity, wood joint capacities, stability and holding torque, gear/rack/spring geometry, GLB filtering and index widths, blueprint occlusion and silhouettes | **6/6 passed** |
| `tests/test_earcut_upstream.mjs` | All **61** official `mapbox/earcut` JSON fixtures (`expected.json`) on `dist/blood_poly.wasm` | **61/61 passed** |
| `tests/test_pynite_upstream.mjs` | **10** real `JWock82/Pynite` textbook tests on `dist/blood_stiff.wasm` | **10/10 passed** |
| `tests/test_diagnostics.mjs` | 51-code Diagnostic Catalog & `ForgeError` envelope (`npm run test:diagnostics`): catalog structure/domains, units/stiff/poly/builder/assembly diagnostics, NDS MDF/non-wood pocket-screw bans, review `blockerCodes`/`diagnosticCounts`, `diffReports` `diagnosticsAdded`/`diagnosticsResolved`, CLI, stdio/Worker/Cloud Run MCP payloads | **7/7 passed** |
| `tests/test_phase4_contract2.mjs` | Phase 4 Contract 2 (`npm run test:phase4`): standalone `mahiong-100n-10in-gas-strut`, multi-component posed assembly (5 components, multi-SKU BOM, keep-outs excluded from GLB, posed GLB/manifest parity), non-component `planter` backward compatibility, 3-stage library lifecycle (flat DOF `offsetPct=50%` fuzz → CLI `lib build` → fresh composition + BOM), stdio MCP regressions (`nema23` `inspect_component`, `check_interference=0`, `build_component` → Contract 2 export), and bundled Worker MCP `export_inline` (`8` tools) | **6/6 passed** |
| `tests/test_agent_iteration.mjs` | Brief revisions, resumed corner checks, quick saves, and optimizer recovery (`npm run test:agent-iteration`). Local MCP, Worker, and WebGPU suites also exercise iteration history | **All passed** |
| `tests/test_phase3_library.mjs` | Phase 3 starter components (`clevis-bracket`, `caster-wheel`, `nema-stepper` 17/23/34: watertight, linear RGB, keep-outs, `polyNest`, SF metrics, ports), corner-fuzz `verifyComponent` (6/6 built-ins pass `< 410 ms`, broken slider caught at `length=max`), layered local library (`project > global > builtin`, reject/draft/save/`sha256`/`portsSummary`/COTS preset BOM/declarative & codemode), CLI `blood-forge lib` e2e (`list`/`search`/`inspect`/`verify`/`save`/`import`/`build --packet --show-ports`), 15-tool stdio MCP loop, and 5-component showcase PNG (`86,545 B`) | **6/6 passed** |
| `tests/test_phase2_components.mjs` | Phase 2 components (`defineComponent`, `definePreset`, `normalizeSourcing`, `computeHardwareBomRollup`, `defaultComponentRegistry`, `gas-strut`, `hydraulic-cylinder`, `mahiong-100n-10in-gas-strut` [`B0BQ6SY47F`]): fail-closed params/mixed fractions/dependent `max`/`describe()` JSON, 7 watertight gas-strut parts (`248/120/82/166 mm`, `100 N`, `packQty: 10`, `$18.99`), hydraulic cylinder `2"×12"`/`3"×18"` push/pull/buckling/pin SF + hose keep-outs, 1-port rigid mate (`< 1e-4 mm`), flip-top box w/ 2× `B0BQ6SY47F` (`0°→80°`, `sweepSteps: 8`, pack rollup `$18.99`, `README_SHOP.md`), dump bed w/ 2× hydraulic cylinders (`0°→45°` + `85°` over-stroke negative test), declarative `ports`/`{ use }`, blueprint `showPorts: true` SVG/PNG, `.3mf`/`.glb`+manifest/`README_SHOP.md` exports | **9/9 passed** |
| `tests/test_phase1_geometry.mjs` | Phase 1 geometry (`poly=v106(33)`, `stiff=v102(17)`, `render=v103(19)`, `69` total exports, `0` imports, `217.2 KB` gz9): hydraulic S-bend w/ `bendRadius`, 90° mitered rect tube + closed torus (`genus=1`), helical coil + `twistDeg`, hollow round→square reducer (`genus=1`) + 45° square loft (`s=48..128` watertight, `s=0` convex antiprism `109,254.83 mm³`), `Frame3D`/`Workplane` (all faces, `±extrude`, drilled `genus=2`, `transformTo < 1e-6`), `Port` (`toJSON` round-trip), `mirror`/`linearPattern`/6-bolt `circularPattern` (`genus=7`)/`rotate:false`/CS winding, 5-part integration showcase (`.3mf`, `.glb` + manifest, 2× SSAA PNG) | **9/9 passed** |
| `tests/test_modifiers_3mf.mjs` | Item #5 (`poly>=v104`, `stiff=v102(17)`, `render=v103(19)`, `0` imports, `217.2 KB` gz9): cube chamfer `7562.6667`, 32-seg cyl (`64` edges), all 5 `edgeFilter`s, fillet monotonic convergence + genus-1 plate, closed/open-top/pipe/outward/chained shells, 6-XML Blood-native `.3MF` (`4.3×` DEFLATE), declarative `enclosure`/`assembly` + codemode round-trip | **6/6 passed** |
| `tests/test_dogfood_item5_modifiers_3mf.mjs` | Item #5 dogfood (`npm run test:dogfood-modifiers-3mf`): MCP `v0.17.3` repair loop, enclosure `edgeChamfer`/`edgeFillet` dual-extruder PLA/PETG, 4-plate `150×150` Z-up `.3MF` + `bed.to3MF(0)`, CLI `v0.17.3` XML-hostile round-trip + sparse `triColors`, 40-mod + 30-`.3MF` endurance (`0` imports) | **5/5 passed** |
| `tests/test_modifiers_3mf_torture.mjs` | Item #5 torture (`npm run test:modifiers-3mf-torture`): `24` topological shapes (incl. 4-valent pyramid apex `< 1e-6 mm`, genus=2, boolean-sub, chained, clamped), box chamfer `rel=0.0e+0`, Steiner `s12` `err=0.027%`, concave L-bracket `s8=2.36%`/`s16=0.59%`, `22` shell shapes + wall probe `< 1e-6 mm`, 25p/5pl/16c `.3MF` (`10.43×` in `14.4 ms`), 8c sphere (`1932` painted tris / `6.59×`), XML/UTF-8, presets `6/5/4/3`, scales `0.5/100/10k mm`, `cyl48=2.2 ms`, 100-op endurance | **5/5 passed** |
| `tests/test_fab_struct.mjs` | Item #4 (`poly>=v103`, `stiff=v102(17)`, `render>=v101`, `0` imports): kerf, dogbone/T-bone, R12 `AC1009` DXF, `nestPolygons` (`49.0%` gain), Euler buckling, welds/bolts, `solveEnvelopes`, WASM sweep | **6/6 passed** |
| `tests/test_dogfood_item4_fab_struct.mjs` | Item #4 dogfood (`npm run test:dogfood-fab-struct`): MCP repair loop, CNC suite, envelopes, WASM sweep speedup (`trailer=7.7×`, `bench=8.9×`), CLI `--kerf`/`--dogbone`, endurance | **5/5 passed** |
| `tests/test_fab_struct_torture.mjs` | Item #4 torture (`npm run test:fab-struct-torture`): `12` polygon-nesting matrices, dogbone/T-bone, Euler buckling, welds & bolts, 10-combo LU env + 200-variant sweep | **5/5 passed** |
| `tests/test_slicer_quickhull.mjs` | Item #3 (`poly >= 102`, `exports >= 21`): Quickhull 3D, multi-axis `autoOrient` + `packForPrintBed`, slicer conservation, thin-wall detection, layer SVG/PNG, MCP `v0.17.3` + CLI | **6/6 passed** |
| `tests/test_dogfood_item3_slicer.mjs` | Item #3 dogfood (`npm run test:dogfood-slicer`): MCP `v0.17.3` thin-wall repair, multi-axis orient, nested rings, CLI packet, 35-iter endurance | **5/5 passed** |
| `tests/test_slicer_quickhull_torture.mjs` | Item #3 torture (`npm run test:slicer-torture`): Quickhull stress, `24/24` SO(3) tilts, Morse saddles, 3-level doll, BVH shield, `Swiss36`, `bead48` | **5/5 passed** |
| `tests/test_boolean_3d.mjs` | Zero-import 3D Solid Boolean CSG (`poly >= 101`): Box-Box matrix, curved primitives, rounded enclosure `genus=6`, `assembly` booleans, boolean fountain | **5/5 passed** |
| `tests/test_dogfood_item2_boolean3d.mjs` | Item #2 dogfood: 15 rounded enclosures, NEMA-17 12-op `genus=7`, MCP recovery, fountain optimize, 40-op endurance | **5/5 passed** |
| `tests/test_boolean_3d_torture.mjs` | Item #2 torture (`npm run test:boolean3d-torture`): shallow angles, micro-offset continuum, tori/pinch, 64-seg sphere-cyl, scale extremes, `moldGap: 0` | **5/5 passed** |
| `tests/test_blood_render.mjs` | CRC-32, Adler-32, DEFLATE/Zlib (`61.0×`), PNG RGB, DEFLATE `.3MF` (`7.4×`), banded 2× SSAA (`heap=9.69 MB`), 9 views, zero-copy WebGPU packer | **7/7 passed** |
| `tests/test_dogfood_item1_render.mjs` | Item #1 dogfood: MCP 4-face cutouts, DFM audit/repair, 360° orbit, pixel-verified uniform footer scale (`600×1000` `7 px`, `1200×800` `14 px`, `320×240` intact dividers), 30-iter endurance, 7 compressed `.3MF` archives | **5/5 passed** |
| `tests/test_recipes.mjs` | All **5** flagship domains: watertightness, binary `.STL`, compressed `.3MF`, FEA safety factors, trailer tongue weight (`12.1%`), cut-lists, 2-sheet nest | **5/5 passed** |
| `tests/test_agent_dx.mjs` | Placement helpers, `Solid.wallWithCutouts()` (`genus=4`), pinpoint FEA diagnostics, `forge.assembly().verify()`, SVG blueprint XML, CLI | **5/5 passed** |
| `tests/test_dogfood_agent_loops.mjs` | Multi-turn change requests, `diffReports`, `SINGULAR_DOF`, balance sweep, hotspot upsizing, fountain draft repair, floating-shelf detection, CLI guards, native `blood-forge/component` imports & stroke ranges, capped-999 buckling vs tension, full-precision deflection diagnostics | **8/8 passed** |
| `tests/test_v04_features.mjs` | MaxRects 2D nesting, BVH + Möller 1997 interference, 1:1 `.DXF`/`.SVG`, `packForPrintBed`, `1200×800` PNG, CLI `--dxf`/`--print-bed` | **7/7 passed** |
| `tests/test_mcp_server.mjs` | Zero-dep stdio JSON-RPC 2.0 MCP server (`v0.17.3`, compact wire JSON, `console.log`→`stderr`, PNG, `diff_builds`, `check_interference`, `export_artifacts` w/ `dxfUnits` & `-overhang.blueprint.png`) | **All passed** |
| `tests/test_mcp_benchmark.mjs` | Blind-agent MCP benchmark (`npm run bench:mcp`): `7/7` schema-verified first-try pass rate, `3/3` closed-loop repairs, core cold-start **`< 16,000 tok`**, max turn JSON **`< 3,500 tok`** | **All passed** |
| `tests/test_blind_eval_fixes.mjs` | v0.11.0–v0.15.0 blind-eval, closed-loop review, ship-readiness & dogfood regression suite (`npm run test:blind-fixes`): Tests 1–26 (pose material default, raw float `envelopeMm`/`sizeMm` & FEA/joint `units`, stop-block cut summary, `sweepSteps`, 2-pass `trackBetween` linkages & stroke checks, `role: 'keepout'`, `renderPoseComparePNG`/`pose_compare`, packet auto-exports, Worker `export_inline`, `Part spacing:` polygon nest footer) | **26/26 passed** |
| `tests/test_v0160_features.mjs` | v0.16.0 feature & real-world regression suite (`npm run test:v0160`): 6-cutout manifold wall (`genus=6`), exact `45°` overhang epsilon + `-overhang.blueprint.png`, selective/pre-extrude dogbones & `polyNest.fromParts`, `extractProfile2D` + inch DXF (`$INSUNITS=1`), `continuousGroups`/`mergeCollinearCuts` + dual-axis buckling & full table, scoped AWS D1.1 `minConnectedWallMm`, `sectionGroups` auto-sweep & unit-string goals, multi-stage `tRange`/`parent` + `applyToBase`/`baseTrackBetween`, NDS `lag_bolt`/`wood_screw`, trailer `Bump_Brake_Sway` + `trailerBalance`, `withStability` + `minTippingSF`, planter `postMaterial`/`endTrimBySection` + `in_frac` metrics, elevated fountain + per-part `pullAxis`, multi-order/transposed `nestSheets`, sloped `deck`, axis-aware explode + `cutListsBySection` fallback + `Part spacing:` + `printOrient` | **16/16 passed** |
| `tests/test_worker_mcp.mjs` | Stateless Cloudflare Workers Streamable-HTTP MCP bundle & handler (`npm run test:worker-mcp`): 0 `node:`/eval imports, CORS, 405, 413, `-32700`, MCP `2026-07-28` `server/discover` + protocol echo, 8 stateless WASM tools (incl. `dxfUnits` & `overhangPng`) | **All passed** |
| `tests/test_eval_harness.mjs` | Cross-model LLM cold-start eval harness offline `--replay` test (`npm run test:eval-harness`, `scripts/eval_llm_coldstart.mjs`): `7/7` replay (`20` turns, `1,979 ms`) + CLI `--replay --cases --json` (`2/2`) | **All passed** |
| `tests/test_v05_agent_platform.mjs` | Unit parser, 7 declarative builders, 4 optimizer scenarios (`40.6 ms` trailer / `27.7 ms` bench), labeled PNG, MCP `v0.17.3` session, CLI | **All passed** |
| `tests/test_wgsl_lint.mjs` | Static W3C WGSL §15.2 reserved-keyword check | **2/2 shaders passed** |
| `tests/verify_webgpu.py` | Real Dawn WebGPU (Playwright Chromium + SwiftShader Vulkan): all 15 recipe×mode sweeps, codemode re-solve, sequential `api.design()` `state.params` isolation (`fountain` → `workbench` → `enclosure`), RPC, v0.4–v0.9, and **v0.10.0** (`poly=106`, `stiff=102`, `render=103`, chamfer+shell+fillet, 6-XML slicer `.3MF`, colorgroup, 2 plates) on both `docs/index.html` and standalone artifact | **0 console / page / GPU errors** |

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
const pngFast = opt.bestReport.toBlueprintPNG({ view: 'back', sectionPct: 55, colorBy: 'part', detail: 'fast' });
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

The SDK and Studio use the prebuilt kernels in `dist/`. For portable synchronous profile and GLB helpers, initialize the kernels once with `await createForge()`. Local Node installations with `process.getBuiltinModule` can also load the relevant kernel on first use. [`workspace.blood`](workspace.blood) pins [Blood v0.0.30](https://github.com/anomalyco/blood/releases/tag/v0.0.30) for source builds. To reproduce the kernels, use `clang-20`, `wasm-ld-20`, and [WasmShake v0.10.0](https://github.com/sudo-kw/wasmshake/releases/tag/v0.10.0) in Bash.

```bash
# Check and test the Blood workspace, then rebuild the three WASM kernels and declarations
npm run build
blood lint crates/blood_render

# Render showcase Blood-rasterized blueprints & sheet-nest SVG, then pack single-file Studio
npm run blueprints
npm run pack

# Run all 40 Node suites, including the WASM budget and local MCP diagnostics checks
npm test

# Real Dawn WebGPU headless verification (Playwright + Pillow)
python3 tests/verify_webgpu.py
```

---

## License & Attributions

MIT License — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE) for upstream attributions to **mapbox/earcut** (ISC), **elalish/manifold** (Apache-2.0), **JWock82/Pynite** (MIT), and algorithmic references for MaxRects BSSF (Jylänki), triangle–triangle intersection (Möller 1997), RFC 1950/1951 (Zlib/DEFLATE), and PNG adaptive filtering.

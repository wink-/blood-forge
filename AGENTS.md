# AGENTS.md — Using `blood-forge`

`blood-forge` is a zero-dependency Blood WASM + WebGPU physical-world CAD, 3D FEA, DFM, 2.5D slicer, cut-list/nesting, and constraint auto-solver engine for AI agents.

## Using `blood-forge` to Build Physical Objects
- **Prefer MCP when available:** run `npx -y blood-forge mcp` (zero clone, zero deps; or local `node bin/blood-forge-mcp.mjs`). **15** stdio tools: `get_catalog`, `get_docs`, `design`, `patch_design`, `optimize_design`, `inspect_build`, `build_and_verify`, `diff_builds`, `check_interference`, `export_artifacts` (`glb`, `sceneManifest`), `search_components`, `inspect_component` (supports optional `params` override), `save_component`, `save_preset`, `build_component` (remote stateless HTTP endpoints expose **8** tools).
- **Phase 3 component workflow & Contract 2:** **Search Library (`search_components`) → Reuse or Invent (`.bf.mjs`) → Corner-Fuzz Verify (`verifyComponent` via `blood-forge/verify`, accepts nested or flat single-DOF specs) → Save (`save_component` / `save_preset`) → Compose (`addComponent` / `use`)**. Layered directories (`./components/` → `~/.blood-forge/components/` → built-in) hold `.bf.mjs` components, `catalog/*.part.json` COTS presets, and `.meta.json` sidecars (`sha256`, `portsSummary`). Built-in stdlib: 5 parametric components (`gas-strut`, `hydraulic-cylinder`, `clevis-bracket`, `caster-wheel`, `nema-stepper`) + `mahiong-100n-10in-gas-strut` (`B0BQ6SY47F`). Contract 2 `scene.manifest.json` (`schema_version: 1`, `origin_convention: 'floor_center_y_up_m'` SI meters, exact `glb_sha256`) adds `components[]`, `ports{}`, `sourcing{}`, `keepouts[]` (excluded from GLB mesh nodes), and per-part `component_alias`/`component_id`/`preset_id`. Exports: `blood-forge/verify`, `blood-forge/library`.
- **Or use the CLI:** `npx -y blood-forge ...` (or local `node bin/blood-forge.mjs ...`)
  - Component library CLI: `blood-forge lib <list|search|inspect|verify|save|import|build> [--show-ports] [--glb] [--scene-manifest] [--project-dir DIR] [--global] [--draft]`
  - Discover schemas compactly first: `node bin/blood-forge.mjs builders <kind>` (avoid bare `builders` if terminal output is limited), `design --help`, `catalog`.
  - Design / optimize / export packet: `node bin/blood-forge.mjs design --spec spec.json --optimize goals.json --title "Name" --out-dir ./out --out-name slug --packet`
  - Failed `--optimize` exits `1` (`ok: false`), skips writing deliverable files, and reports `artifactNotes`.
  - Check `review.readyToShip` on the final export. Local MCP `export_artifacts` returns the review for the actual slice and bed. Use `requireReady: true` or CLI `--require-ready` only when diagnostic writes should be skipped.
  - Written `<slug>.report.json` includes `optimization` and `diff`; `--kerf MM` offsets DXF `CUT` polylines outward by `kerf/2` per side.
- Local MCP caches the component directory with the build. `patch_design` and `optimize_design` inherit it unless you supply another `projectDir`.
- Keep a parent `buildId` and fork with `newBuildId`. Use `componentMode: "pinned"` for repeatable library builds or `"live"` for refresh. Compare `componentChanges` and `review.originalBrief` before crediting a repair.
- Distinguish quick checks (`ok`) from full corner coverage (`verified`). Resume SDK verification with `{ resume: partialResult }`. Inspect `searchFailures.groups` and `searchBudget` when refining an optimization.
- When checking a mechanism, inspect `check_interference.ok`. A stroke violation can fail the check even when `interferenceCount` is zero.

## Agent-Readable Documentation
- Workflow guide (Skill): [`SKILL.md`](SKILL.md) (live: https://wink-.github.io/blood-forge/SKILL.md)
- Complete API / CLI / MCP reference: [`llms.txt`](llms.txt) (live: https://wink-.github.io/blood-forge/llms.txt)
- Builder JSON schemas: live https://wink-.github.io/blood-forge/builders.json (or `blood-forge builders [kind]`)
- TypeScript SDK types: [`sdk/index.d.ts`](sdk/index.d.ts) (live: https://wink-.github.io/blood-forge/types.d.ts)
- Human setup & copy-paste prompt examples: [`README.md`](README.md)

## Contributing & Verification
- Keep zero runtime npm dependencies and zero WASM imports. Sum the gzip-9 sizes of all three shaken WASM files. Warn above the **256 KB soft target** and require **< 500 KB** (1 KB = 1024 bytes). Use `scripts/wasm_budget.mjs` for the shared check.
- Run sequentially (avoid CPU contention between tests and SwiftShader):
  - `npm run pack` (rebuilds `docs/index.html` and syncs `docs/llms.txt`, `docs/SKILL.md`, `docs/types.d.ts`, `docs/builders.json`)
  - `npm test` (37 suites)
  - `python3 tests/verify_webgpu.py` (real Dawn WebGPU check)

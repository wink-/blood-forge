---
name: blood-forge
description: Design, structurally verify (3D FEA), interference-check (BVH + Möller 1997), DFM-check, nest 1D cut-lists & 2D sheets, render Z-buffered 4-view blueprints (SVG/PNG), diff revisions, and export watertight .STL/.3MF/.DXF & print-bed layouts using blood-forge's zero-import Blood WASM SDK and MCP server.
---

# blood-forge Agent Skill

Use `blood-forge` whenever building, analyzing, iterating on, or exporting physical-world CAD parts, molds, timber/furniture builds, sheet-goods layouts, or welded steel frames.

## Workflow
1. **Discover exact keys & conventions (first time only):**
   - Run `node bin/blood-forge.mjs catalog` (JSON materials, sections, units), `docs` (`llms.txt`), or `types` (`sdk/index.d.ts`), or read MCP resources `blood-forge://llms.txt`, `blood-forge://SKILL.md`, `blood-forge://types.d.ts`.
2. **Author a build script exporting `async function build(forge, params = {})`:**
   - Do **not** `import { createForge } from 'blood-forge'` for CLI/MCP/Studio scripts (`forge` is injected directly).
   - Use right-handed **Y-up** (`mm`, `N`, `N/mm`, `MPa`, `kg`, normalized `[0..1]` RGB colors).
   - Place solids with `.restOnFloor()`, `.centerXZ()`, `.placeOnTopOf(other, gap)`, and `.align({ ... })`.
   - Use `Solid.wallWithCutouts(w, h, t, cutouts, meta)` for vertical walls with USB/vent/window openings.
   - Note: `FrameModel.solve()` does not add gravity self-weight automatically; match solid names to FEA member names to color the blueprint ISO panel and Studio FEA view by von Mises utilization.
   - Finish with `forge.assembly(title).addMany([...]).withFrame(...).withCutList(...).withSheetNest(...).verify(domain, { minSafetyFactor, checkInterference: true })`.
3. **Run, interference-check, diff & self-repair in one loop:**
   - **CLI:** `node bin/blood-forge.mjs run script.mjs --out-dir ./out --out-name v1 --stl --3mf --svg --dxf --print-bed --json` (omit `--print-bed` on large furniture/trailers that exceed a `250×210 mm` print bed).
   - **MCP (`node bin/blood-forge-mcp.mjs`):** call `build_and_verify` (returns JSON report + composite `1200×800` `image/png` blueprint directly), `check_interference`, `diff_builds`, and `export_artifacts`.
   - On revisions, add `--out-name v2 --diff ./out/v1.report.json` (or call `diff_builds` / `node bin/blood-forge.mjs diff`).
   - Read the stdout/MCP JSON:
     - If `feaDiagnostic` is present (`SINGULAR_DOF`, `SINGULAR_MEMBER_RELEASE`, `DEGENERATE_SECTION`, `ZERO_LENGTH_MEMBER`, `NO_SUPPORTS`), follow its exact `hint`.
     - Check `feaHotspots`, `feaWarnings` (combo-case typos / zero active load), `detachedParts` (`gapMm > 1.5 mm`), `interferences` (`solidA.intersects(solidB)` crossing triangles or enclosed solids), `warnings`, and `hints`.
     - Per-stick 1D cut plan is under `cutListSticks`; 2D sheet-goods nesting plan is under `sheetNestSummary` / `sheetNestSheets`.
4. **Visual self-check without a browser:**
   - Inspect `./out/<out-name>.blueprint.svg` (4-view `1200×800` SVG with 2× SSAA Z-buffered inline PNG panels + vector dims) or the `image/png` returned directly by MCP `build_and_verify` / `report.toBlueprintPNG()`.
   - For sheet-goods cuts, render `report.toSheetNestSVG()` and export 1:1 mm AutoCAD R12 `.dxf` / hairline laser `.svg` via `crossSection.toDXF()` / `crossSection.toSVG()` / `report.toDXF()`.
5. **Interactive WebGPU Studio & RPC Bridge:**
   - Open `docs/index.html` or `https://wink-.github.io/blood-forge/`, paste the script into the Codemode editor, or drive it programmatically via `window.__BLOOD_FORGE_API__` / `window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*')` (including `getBlueprintPNG`, `getSheetNestSVG`, and `exportDXF`).

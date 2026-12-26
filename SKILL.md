---
name: blood-forge
description: Design, structurally verify (3D FEA), DFM-check, nest cut-lists, render Z-buffered 4-view SVG blueprints, diff revisions, and export watertight .STL/.3MF files for physical objects using blood-forge's zero-import Blood WASM SDK.
---

# blood-forge Agent Skill

Use `blood-forge` whenever building, analyzing, iterating on, or exporting physical-world CAD parts, molds, timber/furniture builds, or welded steel frames.

## Workflow
1. **Discover exact keys & conventions (first time only):**
   - Run `node bin/blood-forge.mjs catalog` (JSON materials, sections, units), `docs` (`llms.txt`), or `types` (`sdk/index.d.ts`).
2. **Author a build script exporting `async function build(forge, params = {})`:**
   - Do **not** `import { createForge } from 'blood-forge'` for CLI/Studio scripts (`forge` is injected directly).
   - Use right-handed **Y-up** (`mm`, `N`, `N/mm`, `MPa`, `kg`, normalized `[0..1]` RGB colors).
   - Place solids with `.restOnFloor()`, `.centerXZ()`, `.placeOnTopOf(other, gap)`, and `.align({ ... })`.
   - Use `Solid.wallWithCutouts(w, h, t, cutouts, meta)` for vertical walls with USB/vent/window openings.
   - Note: `FrameModel.solve()` does not add gravity self-weight automatically; match solid names to FEA member names to color the blueprint ISO panel and Studio FEA view by von Mises utilization.
   - Finish with `forge.assembly(title).addMany([...]).withFrame(...).withCutList(...).verify(domain, { minSafetyFactor })`.
3. **Run, diff & self-repair in one loop:**
   - Execute `node bin/blood-forge.mjs run script.mjs --out-dir ./out --out-name v1 --stl --3mf --svg --json`.
   - On revisions, add `--out-name v2 --diff ./out/v1.report.json` (or call `node bin/blood-forge.mjs diff v1.report.json v2.report.json`).
   - Read the stdout JSON:
     - If `feaDiagnostic` is present (`SINGULAR_DOF`, `SINGULAR_MEMBER_RELEASE`, `DEGENERATE_SECTION`, `ZERO_LENGTH_MEMBER`, `NO_SUPPORTS`), follow its exact `hint`.
     - Check `feaHotspots`, `feaWarnings` (combo-case typos / zero active load), `detachedParts` (`gapMm > 1.5 mm`), `warnings`, and `hints` (overhangs >45°, mold undercuts, `SF < minSafetyFactor`, tongue weight outside `10–15%`).
     - Per-stick cut plan is serialized under `cutListSticks`.
4. **Visual self-check without a browser:**
   - Open `./out/<out-name>.blueprint.svg` (4-view `TOP`/`FRONT`/`RIGHT`/`ISOMETRIC` `1200×800` SVG with 2× SSAA Z-buffered inline PNG panels and crisp vector dimension callouts).
5. **Interactive WebGPU Studio & RPC Bridge:**
   - Open `docs/index.html` or `https://wink-.github.io/blood-forge/`, paste the script into the Codemode editor, or drive it programmatically via `window.__BLOOD_FORGE_API__` / `window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*')`.

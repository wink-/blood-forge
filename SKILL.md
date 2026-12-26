---
name: blood-forge
description: Design, structurally verify (3D FEA), DFM-check, nest cut-lists, render 4-view SVG blueprints, and export watertight .STL/.3MF files for physical objects (3D-printed enclosures, cast-cement water features + 2-part molds, cedar planter boxes, workshop benches, welded steel trailer frames) using blood-forge's zero-import Blood WASM SDK.
---

# blood-forge Agent Skill

Use `blood-forge` whenever building, analyzing, or exporting physical-world CAD parts, molds, timber/furniture builds, or welded steel frames.

## Workflow
1. **Discover exact keys & types (first time only):**
   - Run `node bin/blood-forge.mjs catalog` (JSON of all materials, sections, units) or read `llms.txt` / `sdk/index.d.ts`.
2. **Author a build script exporting `async function build(forge, params = {})`:**
   - Use right-handed **Y-up** (`mm`, `N`, `MPa`, `kg`).
   - Place solids with `.restOnFloor()`, `.centerXZ()`, `.placeOnTopOf(other, gap)`, and `.align({ minX|maxX|centerX|... })`.
   - Use `Solid.wallWithCutouts(w, h, t, cutouts, meta)` for vertical walls with USB/vent/window openings.
   - Finish with `forge.assembly(title).addMany([...]).withFrame(...).withCutList(...).verify(domain)`.
3. **Run & self-repair in one loop:**
   - Execute `node bin/blood-forge.mjs run script.mjs --out-dir ./out --stl --3mf --svg`.
   - Read the stdout JSON:
     - If `feaDiagnostic` is present (`SINGULAR_DOF`, `SINGULAR_MEMBER_RELEASE`, `DEGENERATE_SECTION`, `ZERO_LENGTH_MEMBER`), follow its exact `node`/`dof`/`member`/`section` `hint` and re-run.
     - Inspect `warnings` and `hints` (overhangs >45°, mold undercuts, `SF < 1.5`, trailer tongue weight outside `10–15%`).
4. **Visual self-check without a browser:**
   - Open `./out/<domain>.blueprint.svg` (4-view dimensioned `TOP`/`FRONT`/`RIGHT`/`ISOMETRIC` drawing) to catch floating parts, miter orientation errors, or proportion issues immediately.
5. **Interactive WebGPU inspection (optional):**
   - Open `docs/index.html` or `https://wink-.github.io/blood-forge/` and paste the same `build(forge, params)` script into the Codemode editor for PBR, Section Cut, Overhang DFM, Mold Draft DFM, and deformed FEA visualization.

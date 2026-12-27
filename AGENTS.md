# AGENTS.md — Using `blood-forge`

`blood-forge` is a zero-dependency Blood WASM + WebGPU physical-world CAD, 3D FEA, DFM, 2.5D slicer, cut-list/nesting, and constraint auto-solver engine for AI agents.

## Using `blood-forge` to Build Physical Objects
- **Prefer MCP when available:** run `npx -y github:wink-/blood-forge mcp` (zero-clone; or `npx -y blood-forge mcp` once published to npm, or local `node bin/blood-forge-mcp.mjs`). Tools: `get_catalog`, `get_docs`, `design`, `patch_design`, `optimize_design`, `inspect_build`, `build_and_verify`, `diff_builds`, `check_interference`, `export_artifacts`.
- **Or use the CLI:** `node bin/blood-forge.mjs` (or `npx -y github:wink-/blood-forge ...`)
  - Discover schemas compactly first: `node bin/blood-forge.mjs builders <kind>` (avoid bare `builders` if terminal output is limited), `design --help`, `catalog`.
  - Design / optimize / export packet: `node bin/blood-forge.mjs design --spec spec.json --optimize goals.json --title "Name" --out-dir ./out --out-name slug --packet`
  - Failed `--optimize` exits `1` (`ok: false`), skips writing deliverable files, and reports `artifactNotes`.
  - Written `<slug>.report.json` includes `optimization` and `diff`; `--kerf MM` offsets DXF `CUT` polylines outward by `kerf/2` per side.

## Agent-Readable Documentation
- Workflow guide (Skill): [`SKILL.md`](SKILL.md) (live: https://wink-.github.io/blood-forge/SKILL.md)
- Complete API / CLI / MCP reference: [`llms.txt`](llms.txt) (live: https://wink-.github.io/blood-forge/llms.txt)
- Builder JSON schemas: live https://wink-.github.io/blood-forge/builders.json (or `blood-forge builders [kind]`)
- TypeScript SDK types: [`sdk/index.d.ts`](sdk/index.d.ts) (live: https://wink-.github.io/blood-forge/types.d.ts)
- Human setup & copy-paste prompt examples: [`README.md`](README.md)

## Contributing & Verification
- Zero runtime npm dependencies, zero WASM imports, combined shaken WASM `gzip -9 < 200 KB`.
- Run sequentially (avoid CPU contention between tests and SwiftShader):
  - `npm run pack` (rebuilds `docs/index.html` and syncs `docs/llms.txt`, `docs/SKILL.md`, `docs/types.d.ts`, `docs/builders.json`)
  - `npm test` (26 suites)
  - `python3 tests/verify_webgpu.py` (real Dawn WebGPU check)

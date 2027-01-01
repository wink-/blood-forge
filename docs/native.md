# Blood Forge Native — first migration slice

This additive native Blood target is a first step toward the agent-first, browser-independent workflow. Build locally with the compiler version pinned by `workspace.blood` (0.0.30). The existing WASM kernels, npm SDK, MCP and browser Studio are unchanged. The native executable has no Node, Python, browser or GPU runtime dependency; Python below is only the optional test harness.

```sh
blood check forge_units forge_wood forge_native
blood test forge_units forge_wood --engine native
blood build forge_native.main --release -o ./blood-forge-native
python3 tests/test_native_cli.py ./blood-forge-native
```

On a Linux x86-64 host, use a supported Clang toolchain (Blood's platform documentation specifies the minimum; Clang 19 was used for the local verification). Windows remains a target, not a verified native binary from this slice.

## Unit conversion

`units` parses a decimal or fraction (including mixed fractions, Unicode shop fraction marks and compound feet/inches), retains the numeric value in mm, and emits a separate nearest-1/64-inch display label. The default for an unsuffixed input is mm; pass `in` explicitly for an imperial context. An explicit suffix overrides the default. Negative coordinates are allowed; a woodworking stock dimension must be strictly positive. Scientific notation in a human-readable length string is intentionally outside this initial grammar.

```sh
./blood-forge-native units '10 17/64 in'
# {"ok":true,"mm":260.746875,"inches_64":"10-17/64\""}
./blood-forge-native units '23/32' in
```

The display label never replaces the canonical numeric value. Native typed library: `forge_units.parse_length(text, default_unit)`, `inches_to_mm`, `mm_to_inches`, `format_inches_64`; parsing/format errors return `Option.None`.

## Wood check: expanded stock layout

The native CLI consumes one bounded JSON object on stdin, and returns one JSON object to stdout. Data only; no recipe code, file access, build publication or Python adapter. The coordinates use **X right, Y back, Z up** (the CAD Workshop wood-program convention); each `at` is the minimum corner. Use declared `units` (`mm` or `in`) for all input coordinates, sizes and clearance minima. JSON coordinates are numeric, not expression strings. Convert a mixed fraction with `units` first; or use its exact decimal in inches. This is not the general Workshop WoodProgram schema: expand board repeats and expressions before calling this command. It is intentionally strict about unsupported fields.

```sh
./blood-forge-native wood-check <<'JSON'
{
  "units": "in",
  "boards": [
    {"id":"left", "at":[0,0,0], "size":[0.71875,12,12]},
    {"id":"right", "at":[23.28125,0,0], "size":[0.71875,12,12]},
    {"id":"shelf", "at":[0.71875,0,4], "size":[22.5625,12,0.71875]}
  ],
  "clearances": [{"first":"left","second":"right","axis":0,"minimum":22.5625}]
}
JSON
```

The example has a 24-inch overall width and two measured 23/32-inch sides; the ordered inner face spacing is 22 9/16 inches (573.0875 mm). All output geometry and contact areas are in mm/mm². The report includes exact part IDs, bounds, pairwise shared-face contacts, volumetric overlaps, connected groups, nearest parallel-face gap (when found), diagnostics and requested face-spacing results. Each clearance is **ordered**: second negative face minus first positive face along axis 0/1/2 (X/Y/Z). This is not an assertion that a path is free of all intervening objects. The contact tolerance is 0.00001 mm, a numerical tolerance matching the pinned Workshop checker, not a machining allowance. Shared face contact and positive spacing are separate checks; edge/point contact is not a join and touching fails positive clearance.

Exit codes: `0` modeled layout and requested checks passed; `1` findings or unmet clearance; `2` invalid input/command or size limit. Invalid layout has `input_ok:false`. `fabrication_ready` is always false, and `unverified` identifies major missing checks. The current limit is 1 MiB JSON, 100 boards and 128 clearance requests. The typed `forge_wood` library accepts expanded normalized-mm `Board` values and exposes `review` and `clear_width`.

## Verification and scope

The fixture oracle is [CAD Workshop ea6e246b](https://github.com/wink-/cad-workshop/tree/ea6e246b900ef2842489dc3eb3aee6f2020b2e9f), previously exercised using its offline `wood check` CLI. The native suite reuses its expanded 800 × 55 × 500 mm slatted panel (8 pieces, 12 contacts), 5 mm disconnected mutation, measured-stock shelf, and overlap/face/edge/point cases. This is behavioral parity for basic cuboid layout only. It does not claim parity for all Workshop checks, solid geometry, machining, joinery, hardware, FEA, insertion/swept paths, STEP, PDFs, the shopping list or shop-packet generation. No real project or physical fabrication is involved.

Next increments: data-only WoodProgram expansion, named faces and cut/stock schedules; material/catalog and explicit joint requirements; verification coverage and revisions; native packet and API integration. Keep the proven legacy implementation as an oracle until each slice has matching positive and negative cases.

# Hardening the agent design loop

**Proposal.** Agents should be able to invent a component, test it cheaply, change the brief and export a draft at any point. A `READY` verdict should identify the design revision, requirements, component sources and settings that the engine actually checked.

Start with three changes that prevent false approvals. Keep separate answers to “Did it build?”, “Does it meet this brief?” and “Were the files written?” A failed candidate still gives an agent geometry to inspect and a starting point for the next patch.

## Replay the review

From a checkout with Node 22 and the repository's WASM files, run

```sh
node benchmarks/agent-hardening/replay.mjs
```

The [replay](replay.mjs) uses the SDK and a local stdio MCP server. It creates temporary project and user component libraries, writes exports there and removes the temporary directory on exit. It needs no service credentials or npm install.

Compare the JSON keys below with the observations on [359e62f](https://github.com/wink-/blood-forge/commit/359e62f87736641925c7081ccc965f9a1324215c). Exit zero means the replay ran and the controls held. For example, two touching boxes must pass, overlapping boxes must fail when checked, and the failed build must still export a packet labeled as failed. A change in an observation calls for inspection. The replay deliberately allows fixes to change its output.

## P0 · Prevent false approvals

### 1. Require evidence for each requested check

| Key | Observed behavior |
| --- | --- |
| `collision` | Two overlapping boxes passed `zeroInterference` with interference checks disabled. A direct check found one collision. |
| `draft` | A print overhang report passed `zeroUndercuts` and `zeroShallowDraft` without measuring mold draft. |
| `range` | The review accepted `tongueWeightRange: [5]` and evaluated only the general `ok` check. |
| `shop` | A custom build plan with no verification displayed “READY FOR SHOP”. A failed plan still displayed “Verified Watertight”. |

Validate goal types, finite values, units and ordered ranges once in [goal evaluation](../../sdk/optimize.mjs). Return the field path and a valid example for malformed goals. For each valid requirement, distinguish pass, fail, missing evidence and inapplicable with a reason. Compute missing evidence on demand when supported. Otherwise explain the next action and withhold approval. A single part with no eligible collision pairs can satisfy pairwise clearance by construction.

Use the same decision for optimization, reviews, [shop packets](../../sdk/build_plan.mjs) and [manifests](../../sdk/export_glb.mjs). Preserve existing `ok` and `readyToShip` fields. Keep optional analyses optional when the brief omits them.

**Acceptance.** Every requested goal has an outcome or a validation error. Missing verification and unresolved blockers cannot produce verified labels. Test the four cases above, a clear pair and a single part across the SDK, CLI, MCP and both Studio renderers where supported.

### 2. Review the actual export

**`infill`** — A 60 mm cube passed a 100 g filament limit at 57.91 g. At 100% infill the exported slice weighed 267.84 g. The JSON report still said `READY` and the scene manifest still said `ready_to_ship: true`.

Build a separate export review from the resolved [packed slice](../../bin/slice-artifacts.mjs), including plate layout, material, infill, walls, orientation and bed dimensions. Share it across the CLI and MCP report, shop document and manifest. Keep the cached design review intact. Associate files with the revision and settings that produced them. Stage the packet together to prevent stale files after a failed write. Offer strict delivery as an option while preserving diagnostic exports.

**Acceptance.** Export default, dense and default again. The same build must pass, fail and pass. Compare review mass with slice and per-plate totals within documented rounding. Repeat with reversed order, a prior inspection, a different bed and a failed packing attempt.

### 3. Respect motion tolerance at every sample

**`motion`** — A sliding box overlaps a stop by 0.10 mm during travel. Both endpoints are clear. At 0.01 mm tolerance MCP reported zero colliding pairs, a direct midpoint check found one and a fresh SDK sweep found the pair at two samples. At 0.15 mm the fresh sweep was clear.

The [MCP tool](../../bin/blood-forge-mcp.mjs) recomputes endpoints but reuses stored sweep counts. Reuse [motion results](../../sdk/assembly.mjs) only when geometry, path, step schedule, exemptions, stroke rules and tolerance match. Otherwise rerun affected samples or mark the sweep unchecked. Return the actual tolerance, sample count and first failure. Allow targeted refinement for close approaches.

**Acceptance.** Fresh and cached checks agree in both tolerance orders. Test clear travel, an obvious collision, a stop and a stroke-only failure. Describe the discrete sample coverage explicitly.

## P1 · Make iterations reproducible

| Key | Observed behavior | Proposed change and acceptance test |
| --- | --- | --- |
| `waiver` | Disabling `zeroInterference` changed the same overlapping design to `READY`. The changed-threshold list was empty. | Track the original brief and diff added, changed, removed and disabled goals, units and exemptions. Show both verdicts. A waiver must leave the original failure visible. |
| `component` | After saving a new verified source under the same ID, a title-only patch changed a shoe from 120 to 150 mm wide without a warning. | Record [library](../../sdk/library.mjs) scope, IDs, parameters and source hashes for components and presets. Pinned replay must preserve dimensions. Live refresh must identify the changed source. |
| `coverage` | An 18-parameter fixture passed 30 cases with zero skips. With more budget, three of 41 cases reached a synthetic fault at the last parameter's maximum. | In [component verification](../../sdk/component_verify.mjs), count budget omissions separately from skipped cases. Prioritize endpoints, expose the coverage of a quick run and let the next run resume omitted cases. Return failing parameters. |
| `search` | Two of four candidates threw a fit error. The optimizer spent the evaluations and omitted the reason. | Group failures by code and parameter path, with a bounded example and attempted patch. Preserve partial winners. Verify the next attempt can recover from two invalid candidates. |

## P2 · Bound long sessions and prevent release drift

These proposals follow from code review. Measure resource use before selecting limits.

- [Optimizer](../../sdk/optimize.mjs) builds the Cartesian product before sampling. Apply locks first and sample deterministic indices lazily. Compare first-result latency, peak memory and candidate diversity at equal budgets. Preserve exact small-grid results and custom ranges.
- [Local MCP](../../bin/blood-forge-mcp.mjs) holds named builds in a process-wide map. Budget entries and bytes, pin active parents and winners, evict regenerable previews first and provide a replay reference. Exercise branching, eviction, restart and release.
- [CI](../../.github/workflows/verify.yml) should test and repack [Studio v2](../../scripts/pack_studio_v2.mjs) alongside the original Studio. Check for content drift, smoke-test package imports, report the actual browser renderer and retain the 256 KB gzip target and under-500 KB limit.

## Rollout

1. Add desired-behavior regression tests for each P0 case alongside its fix. Ship the three fixes independently. Introduce evidence fields additively and give the agent a concrete recovery action for each incomplete check.
2. Tackle P1 changes independently. Replay custom designs from empty libraries, including an instrument case, a gantry and a carousel. Check that the agent can invent, verify, save, compose and repair parts without a catalog match or manual approval.
3. Track false approvals, dropped valid designs, waivers credited as repairs and unexplained geometry changes. Require zero of each on the fixtures. Compare tool calls to first valid design, median and p95 iteration time, peak memory and replay agreement before choosing P2 defaults.

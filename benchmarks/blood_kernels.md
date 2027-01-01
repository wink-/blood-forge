# Blood kernel benchmarks

The desk lift collision sweep ran **4.01× faster** after batching. Blood now computes bounds once per distinct mesh, builds a BVH only when a pair needs it, and reuses the tree across frames within a single call. Each new sweep reads the current mesh data.

## Results

The baseline is `726ade0`. Both builds use Blood v0.0.30. Values are milliseconds per SDK call. A negative change means less elapsed time. Percentages use unrounded timings.

| Workload | Calls per sample | Before (ms) | After (ms) | Time change |
|---|---:|---:|---:|---:|
| Desk lift, 8-step collision sweep | 1 | 158.18 | 39.45 | -75.1% |
| Desk lift, complete build | 1 | 445.47 | 300.32 | -32.6% |
| 96 wood joints on a solved frame | 20 | 0.32636 | 0.22568 | -30.8% |
| Box stand, fallback density | 250 | 0.03109 | 0.03175 | +2.1% |
| Box stand, A36 steel | 250 | 0.03018 | 0.02747 | -9.0% |
| 320-sided round stand, fallback density | 30 | 0.28336 | 0.25646 | -9.5% |
| Pinion, rack and spring solids | 20 | 0.29522 | 0.27475 | -6.9% |
| Desk lift GLB export | 8 | 1.1829 | 0.6659 | -43.7% |
| 640 × 480 blueprint PNG with callouts | 1 | 23.39 | 22.11 | -5.5% |

The box with a fallback material was the only slower median, up 0.66 µs per check. The ranges of the three process medians overlap for this case. The A36 plate and the round stand both took less time.

## Size

| Kernel | ABI version | Before (gzip-9 bytes) | After (gzip-9 bytes) |
|---|---|---:|---:|
| `blood_poly` | 105 → 106 | 125,929 | 131,655 |
| `blood_stiff` | 101 → 102 | 33,360 | 44,868 |
| `blood_render` | 102 → 103 | 27,451 | 45,933 |
| **Total** | | **186,740** | **222,456** |

The three shaken modules grew by 35,716 compressed bytes to 217.2 KB, below the 256 KB soft target and 500 KB hard limit (1 KB = 1,024 bytes). The build has 69 exports, zero WASM imports and zero runtime npm dependencies.

## Reproducing the comparison

Run these commands from the updated checkout. The second command uses the same [harness](../scripts/benchmark_kernels.mjs) against a separate checkout at `726ade0` with its own `sdk/`, example and prebuilt `dist/` files.

```sh
npm run bench:kernels
node scripts/benchmark_kernels.mjs /path/to/726ade0
```

The harness initializes the SDK once, then measures elapsed time at the public API boundary. Each process discards four warm-up samples and records eleven timed samples per workload. It divides each sample by the number of calls, then takes the median. The comparison uses the median of three independent process medians per revision. Runs were sequential in order before, after, after, before, before, after on an AMD Ryzen 7 5700X with Node.js 24.4.0 on Ubuntu 24.04 under WSL. Small deltas are sensitive to CPU scheduling, garbage collection and JIT warm-up.

- The [desk lift](../examples/08_rack_and_pinion_desk_lift.mjs) uses its default 16-tooth pinion. The collision measurement rechecks the `lifted` pose, including seven intermediate frames and the endpoint. The build measurement constructs a fresh design on each call. The GLB measurement reuses the finished report.
- Joint checks use one solved cedar post and 32 rows each for wood screws, lag bolts and pocket screws. The solve is outside the timed section.
- Each stand runs `verify('mechanical')` with a 1 kg offset load, tipping and sliding checks, and spring-friction holding torque. The 140 × 10 × 60 mm plate uses both the original unlisted `steel_1018` label, which triggers the fallback density, and the catalog ID `steel_a36`. The round stand has a 42 mm radius.
- The mechanical solids are an 18-tooth pinion, a 16-tooth rack and a spring compressed to 14 mm. The isometric blueprint shows 12 posts and a spherical keepout with callouts enabled. The timing includes rasterization and PNG encoding.

### Individual process medians

| Harness key | Before (ms) | After (ms) |
|---|---:|---:|
| `liftSweep` | 158.18, 157.95, 161.74 | 42.30, 39.25, 39.45 |
| `liftBuild` | 444.52, 445.47, 448.73 | 300.32, 308.89, 284.75 |
| `wood96` | 0.34391, 0.32636, 0.26585 | 0.22293, 0.22568, 0.24031 |
| `standVerify` | 0.03260, 0.03065, 0.03109 | 0.02955, 0.03175, 0.03334 |
| `steelStandVerify` | 0.03189, 0.02972, 0.03018 | 0.02566, 0.02747, 0.02894 |
| `roundStandVerify` | 0.28742, 0.28088, 0.28336 | 0.23714, 0.25646, 0.26426 |
| `gearRackSpring` | 0.30189, 0.29434, 0.29522 | 0.27277, 0.28389, 0.27475 |
| `liftGLB` | 1.2653, 1.1829, 1.0703 | 0.6211, 0.6661, 0.6659 |
| `blueprint` | 23.37, 23.39, 23.89 | 20.72, 22.11, 22.52 |

## Behavior checks

The [regression suite](../tests/test_blood_kernels.mjs) covers the six ports. Additional comparisons with `726ade0` used the same inputs on both versions.

- Desk lift base and pose reports matched at 16, 18 and 20 teeth, including tolerance overrides of 0, 0.001 and 0.4 mm. The enclosure, planter, workbench and trailer base checks matched as well.
- Across 1,440 wood joint rows, modes, capacities and warnings matched. The largest change in demand, utilization or safety factor was under 5 × 10⁻¹⁶ when divided by the larger of 1 and the absolute baseline value.
- All 300 stability and holding reports matched, including the fallback and A36 material cases.
- Across 180 gear, rack and spring cases, engineering metadata and triangle indices matched. The largest coordinate difference was 1.43 × 10⁻¹⁴ mm or less.
- With identical input meshes, 54 GLBs were byte-identical across six crease settings, and their manifests matched. All 30 PNG and SVG blueprint comparisons matched.
- Rebuilding the complete lift changed eight UV values on one gear face. Trigonometric roundoff at 45° switched which axis the face uses for planar UVs. The GLB changed by 28 of 274,684 bytes. Positions, normals, indices and JSON stayed identical. The manifest records the new GLB hash.

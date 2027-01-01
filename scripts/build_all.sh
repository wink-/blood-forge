#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.blood/bin:$PATH"
export BLOOD_CC="${BLOOD_CC:-clang-20}"
export BLOOD_WASM_LD="${BLOOD_WASM_LD:-wasm-ld-20}"

WS="${WASMSHAKE:-$(command -v wasmshake 2>/dev/null || echo "$HOME/.local/bin/wasmshake")}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

mkdir -p dist/raw dist/attest

echo "=== 1. Blood workspace check & test ==="
blood --version
blood check
blood test

echo "=== 2. Build raw wasm32 kernels (--opt z --lto full) ==="
blood build blood_poly.root --target wasm32-unknown-unknown --emit cdylib --opt z --lto full -o dist/raw/blood_poly.wasm
blood build blood_stiff.root --target wasm32-unknown-unknown --emit cdylib --opt z --lto full -o dist/raw/blood_stiff.wasm
blood build blood_render.root --target wasm32-unknown-unknown --emit cdylib --opt z --lto full -o dist/raw/blood_render.wasm

POLY_EXPORTS="memory,__wasm_call_ctors,blood_alloc,blood_free,poly_version,poly_earcut_f64,poly_deviation_f64,poly_offset_2d,poly_boolean_2d,poly_extrude,poly_revolve,poly_mitered_prism,poly_validate_mesh,poly_analyze_dfm,poly_write_stl,poly_check_interference,poly_interference_batch,poly_boolean_3d,poly_convex_hull_3d,poly_auto_orient_3d,poly_slice_mesh,poly_slice_layer,poly_kerf_compensate_2d,poly_project_footprint_2d,poly_nest_polygons_2d,poly_write_dxf_2d,poly_chamfer_3d,poly_shell_3d,poly_sweep_3d,poly_loft_3d,poly_gear_profile,poly_rack_profile,poly_helical_spring"
STIFF_EXPORTS="memory,__wasm_call_ctors,blood_alloc,blood_free,stiff_version,stiff_solve_frame,stiff_optimize_cutlist,stiff_trailer_balance,stiff_nest_sheets_2d,stiff_check_buckling,stiff_check_joints,stiff_check_wood,stiff_stability,stiff_hold,stiff_spring,stiff_solve_envelopes,stiff_sweep_frame"
RENDER_EXPORTS="memory,__wasm_call_ctors,blood_alloc,blood_free,render_version,render_crc32,render_adler32,render_deflate_raw,render_zlib_compress,render_encode_png_rgb,render_zip_pack,render_pack_3mf,render_raster_panel,render_canvas_draw,render_pack_scene_solids,render_pack_fea_and_grid,render_glb_mesh,render_blueprint_anchors,render_blueprint_edges"

echo "=== 3. wasmshake shake + superopt + attest + dts + check ==="
TOTAL_GZ=0
for pair in "blood_poly:${POLY_EXPORTS}" "blood_stiff:${STIFF_EXPORTS}" "blood_render:${RENDER_EXPORTS}"; do
  NAME="${pair%%:*}"
  EXPORTS="${pair#*:}"
  RAW="dist/raw/${NAME}.wasm"
  OUT="dist/${NAME}.wasm"
  STATIC="dist/attest/${NAME}.static.wasm"
  ATT="dist/attest/${NAME}.attest.json"

  "$WS" shake "$RAW" -o "$OUT" \
    --exports="$EXPORTS" \
    --opt --superopt --icf=safe --trim-data-zeros --strip-custom --quiet

  "$WS" attest "$RAW" -o "$STATIC" --attest="$ATT" --exports="$EXPORTS" --quiet
  "$WS" verify-attest "$ATT" --input="$RAW" --output="$STATIC" --quiet
  "$WS" dts "$OUT" -o "dist/${NAME}.d.ts" --quiet
  "$WS" check "$OUT"

  RAW_B=$(wc -c < "$RAW")
  OUT_B=$(wc -c < "$OUT")
  GZ_B=$(node -e "const fs=require('fs'),z=require('zlib');console.log(z.gzipSync(fs.readFileSync(process.argv[1]),{level:9}).length)" "$OUT")
  TOTAL_GZ=$((TOTAL_GZ + GZ_B))
  printf "  %-14s raw=%7d B  shaken=%7d B  gzip9=%6d B\n" "$NAME" "$RAW_B" "$OUT_B" "$GZ_B"
done

node --input-type=module -e "import { checkWasmBudget } from './scripts/wasm_budget.mjs'; checkWasmBudget(Number(process.argv[1]))" "$TOTAL_GZ"
echo "=== 4. Done ==="

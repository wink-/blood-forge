// Sum the gzip-9 byte counts of the three shaken kernels before rounding for display.
const TARGET_KB = 256;
const LIMIT_KB = 500;

export function checkWasmBudget(bytes, warn = console.warn) {
  const kb = bytes / 1024;
  const size = `Combined WASM gzip-9 size ${bytes} B (${kb.toFixed(1)} KB)`;
  if (kb >= LIMIT_KB) throw new Error(`${size} must be below ${LIMIT_KB} KB.`);
  if (kb > TARGET_KB) warn(`${size} exceeds the ${TARGET_KB} KB soft target.`);
  return kb;
}

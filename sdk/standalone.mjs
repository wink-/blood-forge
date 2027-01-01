// The Node SDK also exports synchronous helpers that may be used before createForge().
// Studio and Worker bundles always supply a kernel and omit this Node-only loader.
export function loadLocalKernelSync(name) {
  const fs = globalThis.process?.getBuiltinModule?.('fs');
  if (!fs || !import.meta.url.startsWith('file:')) {
    throw new Error(`Initialize blood_${name}.wasm with await createForge() before using this helper.`);
  }
  const url = new URL(`../dist/blood_${name}.wasm`, import.meta.url);
  const module = new WebAssembly.Module(fs.readFileSync(url));
  const { exports } = new WebAssembly.Instance(module, {});
  exports.__wasm_call_ctors?.();
  return exports;
}

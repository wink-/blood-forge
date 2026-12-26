// Unified codemode-first entry point for blood-forge.
import { instantiateKernel, loadDefaultWasmBytes } from './wasm_loader.mjs';
import { createPolyApi } from './poly.mjs';
import { createStiffApi, Catalog } from './stiff.mjs';
import { export3MF } from './export_3mf.mjs';
import { renderBlueprintSVG } from './blueprint.mjs';
import { createAssembly } from './assembly.mjs';

export async function createForge(opts = {}) {
  const polyBytes = opts.polyWasm ?? await loadDefaultWasmBytes('blood_poly.wasm');
  const stiffBytes = opts.stiffWasm ?? await loadDefaultWasmBytes('blood_stiff.wasm');
  const [polyEx, stiffEx] = await Promise.all([
    instantiateKernel(polyBytes),
    instantiateKernel(stiffBytes),
  ]);
  const poly = createPolyApi(polyEx);
  const stiff = createStiffApi(stiffEx);
  const forge = {
    versions: { poly: poly.version, stiff: stiff.version },
    earcut: poly.earcut,
    deviation: poly.deviation,
    CrossSection: poly.CrossSection,
    Solid: poly.Solid,
    FrameModel: stiff.FrameModel,
    Catalog,
    optimizeCutList: stiff.optimizeCutList,
    analyzeTrailerBalance: stiff.analyzeTrailerBalance,
    export3MF,
    renderBlueprintSVG,
    assembly(title, assemblyOpts) {
      return createAssembly(forge, title, assemblyOpts);
    },
  };
  return forge;
}

export { Catalog, export3MF, renderBlueprintSVG, createAssembly, createPolyApi, createStiffApi, instantiateKernel };

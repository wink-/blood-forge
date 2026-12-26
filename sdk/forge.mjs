// Unified codemode-first entry point for blood-forge.
import { instantiateKernel, loadDefaultWasmBytes } from './wasm_loader.mjs';
import { createPolyApi } from './poly.mjs';
import { createStiffApi, Catalog } from './stiff.mjs';
import { export3MF } from './export_3mf.mjs';
import { renderBlueprintSVG, renderBlueprintPNG } from './blueprint.mjs';
import { createAssembly } from './assembly.mjs';
import { normalizeCodemodeScript, compileCodemodeScript, diffReports } from './codemode.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { exportDXF, exportCutSVG } from './export_dxf.mjs';
import { packForPrintBed } from './print_bed.mjs';
import { units } from './units.mjs';
import { renderShopMarkdown } from './packet.mjs';
import { BUILDER_SCHEMAS, buildDesign, patchSpec, specToCodemode } from './builders.mjs';
import { optimizeDesign } from './optimize.mjs';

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
    units,
    BUILDER_SCHEMAS,
    earcut: poly.earcut,
    deviation: poly.deviation,
    CrossSection: poly.CrossSection,
    Solid: poly.Solid,
    FrameModel: stiff.FrameModel,
    Catalog,
    optimizeCutList: stiff.optimizeCutList,
    nestSheets: stiff.nestSheets,
    analyzeTrailerBalance: stiff.analyzeTrailerBalance,
    export3MF,
    exportDXF,
    exportCutSVG,
    renderSheetNestSVG,
    renderBlueprintSVG,
    renderBlueprintPNG,
    renderShopMarkdown,
    packForPrintBed: (parts, pbOpts) => packForPrintBed(forge, parts, pbOpts),
    design: (spec) => buildDesign(forge, spec),
    patchSpec,
    specToCodemode,
    optimize: (target, goalSpec) => optimizeDesign(forge, target, goalSpec),
    normalizeCodemodeScript,
    compileCodemodeScript,
    diffReports,
    assembly(title, assemblyOpts) {
      return createAssembly(forge, title, assemblyOpts);
    },
  };
  return forge;
}

export {
  Catalog,
  units,
  BUILDER_SCHEMAS,
  buildDesign,
  patchSpec,
  specToCodemode,
  optimizeDesign,
  renderShopMarkdown,
  export3MF,
  exportDXF,
  exportCutSVG,
  renderSheetNestSVG,
  renderBlueprintSVG,
  renderBlueprintPNG,
  packForPrintBed,
  createAssembly,
  normalizeCodemodeScript,
  compileCodemodeScript,
  diffReports,
  createPolyApi,
  createStiffApi,
  instantiateKernel,
};

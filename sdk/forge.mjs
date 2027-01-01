// Unified codemode-first entry point for blood-forge.
import { instantiateKernel, loadDefaultWasmBytes } from './wasm_loader.mjs';
import { createPolyApi } from './poly.mjs';
import { createStiffApi, Catalog } from './stiff.mjs';
import { createRenderApi } from './render.mjs';
import { export3MF } from './export_3mf.mjs';
import { exportGLB, buildSceneManifest } from './export_glb.mjs';
import { renderBlueprintSVG, renderBlueprintPNG, renderPoseComparePNG } from './blueprint.mjs';
import { createAssembly } from './assembly.mjs';
import { normalizeCodemodeScript, compileCodemodeScript, diffReports } from './codemode.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { renderCutListSVG } from './cut_list.mjs';
import { exportDXF, exportCutSVG, checkDxfClearance } from './export_dxf.mjs';
import { packForPrintBed } from './print_bed.mjs';
import { units } from './units.mjs';
import { renderShopMarkdown } from './packet.mjs';
import {
  createBuildPlan,
  buildTimeline,
  sampleTimeline,
  computeShoppingList,
  normalizeAssemblyBuildPlan,
  renderPrintableShopPacketHtml,
} from './build_plan.mjs';
import {
  buildInvoluteGearProfile,
  buildGearRackProfile,
  createSpurGearSolid,
  createGearRackSolid,
  createHelicalSpringSolid,
} from './mechanisms.mjs';
import { BUILDER_SCHEMAS, buildDesign, patchSpec, specToCodemode } from './builders.mjs';
import { optimizeDesign, validateGoals, evaluateGoals, recommendViews, buildReview } from './optimize.mjs';
import { sliceSolid, renderSliceLayerSVG, renderSliceLayerPNG } from './slicer.mjs';
import { Frame3D, Workplane, Port, pathFillet3D } from './frame3d.mjs';
import {
  defineComponent,
  definePreset,
  normalizeSourcing,
  computeHardwareBomRollup,
  createComponentRegistry,
  defaultComponentRegistry,
} from './component.mjs';
import { verifyComponent, formatVerifyFailures } from './component_verify.mjs';
import {
  gasStrutComponent,
  hydraulicCylinderComponent,
  clevisBracketComponent,
  casterWheelComponent,
  nemaStepperComponent,
  hexBoltComponent,
  hexNutComponent,
  flatWasherComponent,
  shaftCollarComponent,
  guideRodComponent,
  rubberFootComponent,
  mahiong100nGasStrutPreset,
} from './components/index.mjs';
import { VERSION } from './version.mjs';
import {
  DIAGNOSTIC_CATALOG,
  ForgeError,
  createDiagnostic,
  pushDiagnostic,
  appendReportDiagnostic,
  serializeForgeError,
} from './diagnostics.mjs';

export async function createForge(opts = {}) {
  const polyBytes = opts.polyWasm ?? await loadDefaultWasmBytes('blood_poly.wasm');
  const stiffBytes = opts.stiffWasm ?? await loadDefaultWasmBytes('blood_stiff.wasm');
  const renderBytes = opts.renderWasm ?? await loadDefaultWasmBytes('blood_render.wasm');
  const [polyEx, stiffEx, renderEx] = await Promise.all([
    instantiateKernel(polyBytes),
    instantiateKernel(stiffBytes),
    instantiateKernel(renderBytes),
  ]);
  const stiff = createStiffApi(stiffEx);
  const poly = createPolyApi(polyEx, Catalog, stiff);
  const render = createRenderApi(renderEx);
  const forge = {
    version: VERSION,
    versions: { poly: poly.version, stiff: stiff.version, render: render.version },
    units,
    DIAGNOSTIC_CATALOG,
    ForgeError,
    createDiagnostic,
    serializeForgeError,
    BUILDER_SCHEMAS,
    earcut: poly.earcut,
    deviation: poly.deviation,
    CrossSection: poly.CrossSection,
    Solid: poly.Solid,
    Frame3D,
    Workplane,
    Port,
    pathFillet3D,
    defineComponent,
    definePreset,
    components: defaultComponentRegistry,
    verifyComponent: (compOrPreset, vOpts) => verifyComponent(forge, compOrPreset, vOpts),
    computeHardwareBomRollup,
    normalizeSourcing,
    FrameModel: stiff.FrameModel,
    Catalog,
    poly,
    stiff,
    render,
    packStudioScene: render.packStudioScene,
    optimizeCutList: stiff.optimizeCutList,
    nestSheets: stiff.nestSheets,
    nestPolygons: poly.nestPolygons,
    analyzeTrailerBalance: stiff.analyzeTrailerBalance,
    export3MF: (parts, titleOrOpts) => export3MF(parts, titleOrOpts, render),
    exportGLB: (input, glbOpts) => exportGLB(input, glbOpts, render),
    buildSceneManifest: (input, manifestOpts) => buildSceneManifest(input, manifestOpts, render),
    exportDXF: (input, dxfOpts) => exportDXF(input, dxfOpts, poly),
    exportCutSVG: (input, svgOpts) => exportCutSVG(input, svgOpts, poly),
    checkDxfClearance,
    renderSheetNestSVG,
    renderCutListSVG,
    renderBlueprintSVG: (input, bpOpts) => renderBlueprintSVG(input, bpOpts, render, poly),
    renderBlueprintPNG: (input, bpOpts) => renderBlueprintPNG(input, bpOpts, render, poly),
    renderPoseComparePNG: (input, bpOpts) => renderPoseComparePNG(input, bpOpts, render, poly),
    renderShopMarkdown,
    createBuildPlan,
    buildTimeline,
    sampleTimeline,
    computeShoppingList,
    normalizeAssemblyBuildPlan,
    renderPrintableShopPacketHtml,
    buildInvoluteGearProfile: poly.buildInvoluteGearProfile,
    buildGearRackProfile: poly.buildGearRackProfile,
    slice: (target, sOpts) => sliceSolid(forge, target, sOpts),
    renderSliceLayerSVG,
    renderSliceLayerPNG: (layerData, lOpts) => renderSliceLayerPNG(layerData, lOpts, render),
    packForPrintBed: (parts, pbOpts) => packForPrintBed(forge, parts, pbOpts),
    design: (spec) => buildDesign(forge, spec),
    patchSpec,
    specToCodemode,
    optimize: (target, goalSpec, evalOpts) => optimizeDesign(forge, target, goalSpec, evalOpts),
    validateGoals,
    evaluateGoals,
    recommendViews,
    buildReview,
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
  VERSION,
  Catalog,
  units,
  DIAGNOSTIC_CATALOG,
  ForgeError,
  createDiagnostic,
  pushDiagnostic,
  appendReportDiagnostic,
  serializeForgeError,
  Frame3D,
  Workplane,
  Port,
  pathFillet3D,
  defineComponent,
  definePreset,
  normalizeSourcing,
  computeHardwareBomRollup,
  createComponentRegistry,
  defaultComponentRegistry,
  verifyComponent,
  formatVerifyFailures,
  gasStrutComponent,
  hydraulicCylinderComponent,
  clevisBracketComponent,
  casterWheelComponent,
  nemaStepperComponent,
  hexBoltComponent,
  hexNutComponent,
  flatWasherComponent,
  shaftCollarComponent,
  guideRodComponent,
  rubberFootComponent,
  mahiong100nGasStrutPreset,
  BUILDER_SCHEMAS,
  buildDesign,
  patchSpec,
  specToCodemode,
  optimizeDesign,
  validateGoals,
  evaluateGoals,
  recommendViews,
  buildReview,
  renderShopMarkdown,
  createBuildPlan,
  buildTimeline,
  sampleTimeline,
  computeShoppingList,
  normalizeAssemblyBuildPlan,
  renderPrintableShopPacketHtml,
  buildInvoluteGearProfile,
  buildGearRackProfile,
  createSpurGearSolid,
  createGearRackSolid,
  createHelicalSpringSolid,
  sliceSolid,
  renderSliceLayerSVG,
  renderSliceLayerPNG,
  export3MF,
  exportGLB,
  buildSceneManifest,
  exportDXF,
  exportCutSVG,
  checkDxfClearance,
  renderSheetNestSVG,
  renderCutListSVG,
  renderBlueprintSVG,
  renderBlueprintPNG,
  renderPoseComparePNG,
  packForPrintBed,
  createAssembly,
  normalizeCodemodeScript,
  compileCodemodeScript,
  diffReports,
  createPolyApi,
  createStiffApi,
  createRenderApi,
  instantiateKernel,
};

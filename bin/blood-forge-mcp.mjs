#!/usr/bin/env node
// Zero-dependency stdio JSON-RPC 2.0 MCP server for blood-forge.
// Speaks newline-delimited JSON-RPC on stdin/stdout; all logs go to stderr.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BUILDER_SCHEMAS,
  Catalog,
  ForgeError,
  VERSION,
  buildReview,
  checkDxfClearance,
  compileCodemodeScript,
  createForge,
  diffReports,
  export3MF,
  exportGLB,
  buildSceneManifest,
  patchSpec,
  renderBlueprintSVG,
  renderCutListSVG,
  renderShopMarkdown,
  serializeForgeError,
  specToCodemode,
} from '../sdk/index.mjs';
import { createComponentLibrary } from '../sdk/library.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let PKG_VERSION = VERSION;
try {
  PKG_VERSION = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version || PKG_VERSION;
} catch {
  // Fallback to sdk/version.mjs if package.json is unreadable
}
const SERVER_INFO = { name: 'blood-forge', version: PKG_VERSION };
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

const RESOURCES = [
  {
    uri: 'blood-forge://llms.txt',
    name: 'llms.txt',
    description: 'blood-forge declarative + codemode reference for AI agents',
    mimeType: 'text/plain',
    file: 'llms.txt',
  },
  {
    uri: 'blood-forge://SKILL.md',
    name: 'SKILL.md',
    description: 'blood-forge agent workflow skill instructions',
    mimeType: 'text/markdown',
    file: 'SKILL.md',
  },
  {
    uri: 'blood-forge://types.d.ts',
    name: 'types.d.ts',
    description: 'blood-forge TypeScript SDK declarations',
    mimeType: 'text/typescript',
    file: 'sdk/index.d.ts',
  },
  {
    uri: 'blood-forge://builders.json',
    name: 'builders.json',
    description: 'Machine-readable JSON schema catalog of all 7 declarative builders',
    mimeType: 'application/json',
    dynamic: () => JSON.stringify(BUILDER_SCHEMAS),
  },
];

const PROMPTS = [
  {
    name: 'design-physical-object',
    description: `Guide an AI agent through the closed-loop blood-forge v${PKG_VERSION} workflow: Human request → search_components (reuse or invent) → save_component/save_preset → compose (Spec + Measurable Goals) → Build & Review (readyToShip, recommendedViews) → Surgical Patch / Optimize → Re-review until readyToShip: true → Export Shop Packet.`,
    arguments: [
      { name: 'goal', description: 'What physical object to build and key requirements (units, loads, cutouts, constraints).', required: true },
    ],
  },
];

const DOC_KIND_TO_FILE = {
  llms: 'llms.txt',
  skill: 'SKILL.md',
  types: 'sdk/index.d.ts',
};

const TOOLS = [
  {
    name: 'get_catalog',
    description: 'Return blood-forge units, materials, standard structural sections, and custom section helper info.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_docs',
    description: 'Return blood-forge documentation (llms, skill, types, or builders JSON schema).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['llms', 'skill', 'types', 'builders'], default: 'llms' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'design',
    description: 'Build a physical object from a declarative human-unit JSON spec (enclosure, workbench, trailer, planter, fountain, frame, assembly), cache it, optionally evaluate measurable goals, and return JSON report + labeled 4-view blueprint PNG.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: { type: 'object', description: 'Declarative design spec with "kind" and parameters (human units like "60 in", "3000 lb", "400 lbf" supported).', additionalProperties: true },
        goals: { type: 'object', description: 'Optional measurable acceptance goals (e.g. minSafetyFactor, minBucklingSF, minJointSF, maxDeflectionMm, tongueWeightRange, maxSheets, maxSticks, maxWeightKg, maxMassG, maxFilamentG, zeroInterference, zeroUndercuts, zeroShallowDraft, minDraftDeg, fitsSinglePrintPlate, zeroWarnings, zeroThinWalls, maxPrintTimeMin, maxCutWastePct, maxSheetWastePct, maxPlates, dxfClearance). When provided, returns review and stores goals for patch_design/optimize_design inheritance.', additionalProperties: true },
        buildId: { type: 'string', description: 'Cache key (also stored as "latest").' },
        projectDir: { type: 'string', description: 'Optional project components directory override.' },
        includeBlueprintPng: { type: 'boolean', default: true },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        edges: { type: 'boolean', default: true },
        detail: { type: 'string', enum: ['fast', 'high'], default: 'high' },
        sectionPct: { type: 'number', description: 'Optional Y-axis section-cut height percentage (1..99.9).' },
        explodePct: { type: 'number' },
        callouts: { type: 'boolean' },
        showPorts: { type: 'boolean', description: 'Overlay component port markers and axes on blueprint renders.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
        fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
        pose: { type: 'string' },
        outPngPath: { type: 'string', description: 'Write PNG to disk instead of inline base64 (returns pngSavedTo + pngBytes).' },
      },
      required: ['spec'],
      additionalProperties: false,
    },
  },
  {
    name: 'patch_design',
    description: 'Apply a surgical partial patch (addCutouts, updateCutouts, removeCutoutIndex, addParts, updateParts, removeParts, addMembers, updateMembers, removeMembers, addJoints, updateJoints, removeJoints, addLoads, updateLoads, removeLoads, removeNodes) to a cached declarative build, rebuild in WASM, inherit/merge goals for re-review, and return report + semantic diff + labeled PNG.',
    inputSchema: {
      type: 'object',
      properties: {
        buildId: { type: 'string', default: 'latest', description: 'Cached source build ID to patch.' },
        newBuildId: { type: 'string', description: 'Cache key for patched build (also stored as "latest").' },
        projectDir: { type: 'string', description: 'Override the cached build’s components directory.' },
        patch: {
          type: 'object',
          description: 'Partial spec overrides plus surgical array helpers: addCutouts, updateCutouts, removeCutoutIndex, addParts, updateParts (deep-merges slicerMeta), removeParts, addMembers, updateMembers, removeMembers, addJoints, updateJoints, removeJoints, addLoads, updateLoads, removeLoads, removeNodes.',
          properties: {
            addCutouts: { type: 'array', description: 'Append cutouts to enclosure spec.', items: { type: 'object', additionalProperties: true } },
            updateCutouts: { description: 'Map of index->override or array of { index, ... } overrides for enclosure cutouts.' },
            removeCutoutIndex: { description: 'Index or array of indices to remove from spec.cutouts.' },
            addParts: { type: 'array', description: 'Append parts to assembly spec.', items: { type: 'object', additionalProperties: true } },
            updateParts: { description: 'Map of partName->override or array of { name, ... } overrides for assembly parts (deep-merges slicerMeta).' },
            removeParts: { type: 'array', description: 'Part names to remove from assembly spec.', items: { type: 'string' } },
            addMembers: { type: 'array', description: 'Append members to frame spec.', items: { type: 'object', additionalProperties: true } },
            updateMembers: { description: 'Map of memberName->override or array of { name|index, ... } overrides for frame members.' },
            removeMembers: { type: 'array', description: 'Member names/indices to remove from frame spec.', items: { type: ['string', 'number'] } },
            addJoints: { type: 'array', description: 'Append joints to frame spec.', items: { type: 'object', additionalProperties: true } },
            updateJoints: { description: 'Map of jointLabel->override or array of { label|name|index, ... } overrides for frame joints.' },
            removeJoints: { type: 'array', description: 'Joint labels/indices to remove from frame spec.', items: { type: ['string', 'number'] } },
            addLoads: { type: 'array', description: 'Append loads to frame spec.', items: { type: 'object', additionalProperties: true } },
            updateLoads: { description: 'Map of index/node->override or array of { index|node, ... } overrides for frame loads.' },
            removeLoads: { type: 'array', description: 'Load indices or node IDs to remove from frame spec.', items: { type: ['string', 'number'] } },
            removeNodes: { type: 'array', description: 'Node IDs to remove from frame spec nodes and supports.', items: { type: 'string' } },
          },
          additionalProperties: true,
        },
        goals: { type: 'object', description: 'Optional measurable acceptance goals to merge with inherited goals from the source build.', additionalProperties: true },
        includeBlueprintPng: { type: 'boolean', default: true },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        edges: { type: 'boolean', default: true },
        detail: { type: 'string', enum: ['fast', 'high'], default: 'high' },
        sectionPct: { type: 'number' },
        explodePct: { type: 'number' },
        callouts: { type: 'boolean' },
        showPorts: { type: 'boolean', description: 'Overlay component port markers and axes on blueprint renders.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
        fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
        pose: { type: 'string' },
        outPngPath: { type: 'string', description: 'Write PNG to disk instead of inline base64.' },
      },
      required: ['patch'],
      additionalProperties: false,
    },
  },
  {
    name: 'optimize_design',
    description: 'Run the goal-driven WASM constraint auto-solver against a cached build, inline spec, or codemode script to meet safety factor, deflection, tongue weight, sheet/stick, mass, draft, and interference constraints.',
    inputSchema: {
      type: 'object',
      properties: {
        buildId: { type: 'string', description: 'Optional cached build ID to optimize.' },
        newBuildId: { type: 'string', description: 'Cache key for winning build (also stored as "latest").' },
        projectDir: { type: 'string', description: 'Components directory, inherited from a cached build by default.' },
        spec: { type: 'object', additionalProperties: true },
        code: { type: 'string' },
        params: { type: 'object', additionalProperties: true },
        goals: { type: 'object', description: 'Constraints object (e.g. minSafetyFactor, minBucklingSF, minJointSF, maxDeflectionMm, tongueWeightRange, maxSheets, maxSticks, maxWeightKg, maxMassG [solid est.], maxFilamentG [sliced], zeroInterference, zeroUndercuts, zeroShallowDraft, minDraftDeg, fitsSinglePrintPlate, zeroWarnings, zeroThinWalls, maxPrintTimeMin, maxCutWastePct, maxSheetWastePct, maxPlates, dxfClearance).', additionalProperties: true },
        objective: { type: 'string', default: 'mass', description: 'mass | filament | waste | sheets | sticks | deflection | safetyFactor | volume' },
        direction: { type: 'string', enum: ['min', 'max'] },
        search: { type: 'object', additionalProperties: true },
        lock: { type: 'array', items: { type: 'string' }, description: 'Parameter names to hold fixed during default optimization search.' },
        title: { type: 'string', description: 'Optional title override for the optimized design.' },
        maxEvaluations: { type: 'number', default: 80 },
        includeBlueprintPng: { type: 'boolean', default: false, description: 'Opt-in blueprint PNG (default false to keep iterative token usage low; call inspect_build({ section: "view" }) when ready).' },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        edges: { type: 'boolean', default: true },
        detail: { type: 'string', enum: ['fast', 'high'], default: 'high' },
        sectionPct: { type: 'number' },
        outPngPath: { type: 'string', description: 'Write PNG to disk instead of inline base64.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'inspect_build',
    description: 'Deep-inspect a cached build without re-running it: summary, goal acceptance review, single part, FEA, cutlist, sheetnest, bom, ejected codemode JS, shop Markdown, zoomed headless PNG, or 2.5D slice / layer preview.',
    inputSchema: {
      type: 'object',
      properties: {
        buildId: { type: 'string', default: 'latest' },
        section: {
          type: 'string',
          enum: ['summary', 'review', 'part', 'fea', 'cutlist', 'sheetnest', 'bom', 'codemode', 'shopMarkdown', 'view', 'slice', 'layer'],
          default: 'summary',
        },
        goals: { type: 'object', description: 'Optional goals override when section is "review".', additionalProperties: true },
        partName: { type: 'string' },
        view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back', 'pose_compare'] },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        yawDeg: { type: 'number', description: 'Custom camera yaw in degrees.' },
        pitchDeg: { type: 'number', description: 'Custom camera pitch in degrees (-89..89).' },
        sectionPct: { type: 'number', description: 'Y-axis section-cut height percentage (1..99.9).' },
        sectionY: { type: 'number', description: 'World Y-axis section-cut height in mm.' },
        explodePct: { type: 'number' },
        callouts: { type: 'boolean' },
        showPorts: { type: 'boolean', description: 'Overlay component port markers and axes on blueprint renders.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
        fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
        pose: { type: 'string' },
        poseA: { type: 'string' },
        poseB: { type: 'string' },
        outPngPath: { type: 'string', description: 'Write PNG to disk instead of inline base64.' },
        edges: { type: 'boolean', default: true },
        detail: { type: 'string', enum: ['fast', 'high'], default: 'high' },
        width: { type: 'number' },
        height: { type: 'number' },
        layerHeightMm: { type: 'number' },
        nozzleWidthMm: { type: 'number' },
        wallLoops: { type: 'number' },
        infillPct: { type: 'number' },
        infillPattern: { type: 'string', enum: ['rectilinear', 'grid'] },
        printSpeedMmS: { type: 'number' },
        layerIndex: { type: 'number' },
        layerPct: { type: 'number' },
        layerY: { type: 'number' },
        layerZ: { type: 'number' },
        autoOrient: { type: 'boolean' },
        format: { type: 'string', enum: ['png', 'svg', 'json'] },
        theme: { type: 'string', enum: ['dark', 'light'] },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'build_and_verify',
    description: 'Compile and execute a blood-forge codemode script or file, cache the build report, optionally evaluate goals & prevBuildId review diff, and return JSON report plus optional blueprint PNG.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        scriptPath: { type: 'string' },
        params: { type: 'object', additionalProperties: true },
        buildId: { type: 'string' },
        prevBuildId: { type: 'string', description: 'Cached build ID to compare goalsFlipped and diff against.' },
        goals: { type: 'object', description: 'Optional measurable acceptance goals (merged with prevBuildId goals).', additionalProperties: true },
        projectDir: { type: 'string', description: 'Optional project components directory override.' },
        includeBlueprintPng: { type: 'boolean', default: true },
        outPngPath: { type: 'string', description: 'Write PNG to disk instead of inline base64.' },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        edges: { type: 'boolean', default: true },
        detail: { type: 'string', enum: ['fast', 'high'], default: 'high' },
        sectionPct: { type: 'number' },
        explodePct: { type: 'number' },
        callouts: { type: 'boolean' },
        showPorts: { type: 'boolean', description: 'Overlay component port markers and axes on blueprint renders.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
        fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
        pose: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'diff_builds',
    description: 'Compute a semantic diff (metrics, parts, FEA, balance, cut-list, sheet-nest, interference, warnings) between two cached or inline build reports.',
    inputSchema: {
      type: 'object',
      properties: {
        beforeId: { type: 'string' },
        afterId: { type: 'string' },
        beforeReport: { type: 'object', additionalProperties: true },
        afterReport: { type: 'object', additionalProperties: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_interference',
    description: 'Check solid collisions and stroke limits in the base assembly and all poses, or one named pose.',
    inputSchema: {
      type: 'object',
      properties: {
        buildId: { type: 'string' },
        code: { type: 'string' },
        scriptPath: { type: 'string' },
        params: { type: 'object', additionalProperties: true },
        tolMm: { type: 'number', default: 0.15 },
        pose: { type: 'string', description: 'Optional mechanism pose name; omit to check base + all poses.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_artifacts',
    description: 'Export fabrication files (STL, 3MF, GLB, scene-manifest JSON, blueprint SVG/PNG, sheet-nest SVG, DXF, report JSON, codemode JS, README_SHOP.md, print-bed 3MF/STL, 2.5D slice JSON / layer SVG / PNG) or a complete shop packet (`packet: true`).',
    inputSchema: {
      type: 'object',
      properties: {
        buildId: { type: 'string' },
        code: { type: 'string' },
        scriptPath: { type: 'string' },
        params: { type: 'object', additionalProperties: true },
        outDir: { type: 'string' },
        name: { type: 'string' },
        stl: { type: 'boolean' },
        threeMf: { type: 'boolean' },
        glb: { type: 'boolean', description: 'Export canonical +Y-up SI-meter glTF 2.0 binary (.glb) with 1-to-1 part node names.' },
        sceneManifest: { type: 'boolean', description: 'Export Contract 2 scene manifest JSON (<slug>.scene-manifest.json) referencing GLB SHA-256, cuts, BOM, and explode vectors.' },
        includeProxies: { type: 'boolean', description: 'Include non-exportable visual proxy parts (e.g. wet_soil_bed) in GLB/scene manifest.' },
        slicer: { type: 'string', enum: ['all', 'bambu', 'prusa', 'orca', 'core'], description: 'Slicer-native 3MF metadata preset (default "all").' },
        wallLoops: { type: 'number', description: 'Optional wall loops / perimeters metadata for slicer-native 3MF export.' },
        designer: { type: 'string', description: 'Optional Designer metadata for 3MF export.' },
        description: { type: 'string', description: 'Optional Description metadata for 3MF export.' },
        blueprintSvg: { type: 'boolean' },
        blueprintPng: { type: 'boolean' },
        sheetNestSvg: { type: 'boolean' },
        cutListSvg: { type: 'boolean' },
        theme: { type: 'string', enum: ['dark', 'light'] },
        dxf: { type: 'boolean' },
        dxfUnits: { type: 'string', enum: ['mm', 'in'], description: 'DXF output coordinate units ("mm" default or "in" with $INSUNITS = 1).' },
        kerf: { type: 'number', description: 'Optional CNC/laser kerf compensation width in mm for DXF export.' },
        toolRadius: { type: 'number', description: 'Optional CNC cutter radius in mm for internal corner relief.' },
        dogbone: { type: 'string', enum: ['none', 'dogbone', 'tbone_x', 'tbone_y'], description: 'Internal-corner CNC relief mode for DXF export.' },
        json: { type: 'boolean' },
        codemode: { type: 'boolean' },
        shopMarkdown: { type: 'boolean' },
        printBed: { type: 'boolean' },
        sliceJson: { type: 'boolean' },
        layerSvg: { type: 'boolean' },
        layerPng: { type: 'boolean' },
        layerHeightMm: { type: 'number' },
        nozzleWidthMm: { type: 'number' },
        infillPct: { type: 'number' },
        layerPct: { type: 'number' },
        layerIndex: { type: 'number' },
        layerY: { type: 'number' },
        layerZ: { type: 'number' },
        autoOrient: { type: 'boolean' },
        packet: { type: 'boolean', description: 'Write complete ready-to-fabricate shop packet folder (README_SHOP.md, report JSON, SVG/PNG blueprints, -fea.blueprint.png, -overhang.blueprint.png for 3d_print, -iso.png, -exploded.png, -poses-compare.png, up to 4 -pose-<name>.png, STL, 3MF, codemode JS, DXF/sheet-nest/cut-list if applicable, print-bed if fits).' },
        bedW: { type: 'number' },
        bedD: { type: 'number' },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'] },
        edges: { type: 'boolean', default: true },
        detail: { type: 'string', enum: ['fast', 'high'], default: 'high' },
        sectionPct: { type: 'number' },
        sectionY: { type: 'number' },
        explodePct: { type: 'number' },
        callouts: { type: 'boolean' },
        showPorts: { type: 'boolean', description: 'Overlay component port markers and axes on blueprint renders.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
        fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
        pose: { type: 'string' },
        poseA: { type: 'string', description: 'Optional pose A name (or "base") for -poses-compare.png when packet is true.' },
        poseB: { type: 'string', description: 'Optional pose B name (or "base") for -poses-compare.png when packet is true.' },
      },
      required: ['outDir'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_components',
    description: 'Search or list parametric components and COTS presets across layered libraries (project > global > builtin).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional search query matching id, title, tags, domain, ports, brand, vendor, SKU, or ASIN.' },
        scope: { type: 'string', enum: ['all', 'project', 'global', 'builtin'], default: 'all' },
        kind: { type: 'string', enum: ['all', 'component', 'preset'], default: 'all' },
        verifiedOnly: { type: 'boolean', default: false },
        projectDir: { type: 'string', description: 'Optional project components directory override.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'inspect_component',
    description: 'Inspect a component or preset manifest, metadata, source, live default ports, and optional blueprint PNG preview (with port markers shown by default).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Component or preset ID (or .bf.mjs / .part.json file path).' },
        params: { type: 'object', additionalProperties: true, description: 'Optional parameter overrides when inspecting live ports/metrics/preview (e.g. { size: "nema23" }).' },
        projectDir: { type: 'string', description: 'Optional project components directory override.' },
        includePreviewPng: { type: 'boolean', default: false },
        outPngPath: { type: 'string', description: 'Write preview PNG to disk instead of inline base64.' },
        showPorts: { type: 'boolean', default: true, description: 'Overlay component port markers and axes on blueprint renders.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
        fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'] },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_component',
    description: 'Validate, corner-fuzz verify, and save a parametric .bf.mjs component source into the project or global library. Returns structured JSON on verification rejection instead of throwing.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Full .bf.mjs source exporting defineComponent(...).' },
        scope: { type: 'string', enum: ['project', 'global'], default: 'project' },
        draft: { type: 'boolean', default: false, description: 'Save even if corner-fuzz verification fails (marked draft: true, verified: false).' },
        projectDir: { type: 'string', description: 'Optional project components directory override.' },
        includePreviewPng: { type: 'boolean', default: false },
        outPngPath: { type: 'string', description: 'Write preview PNG to disk instead of inline base64.' },
        showPorts: { type: 'boolean', default: true, description: 'Overlay component port markers and axes on blueprint renders.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
      },
      required: ['source'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_preset',
    description: 'Validate, verify, and save a COTS/configured .part.json preset referencing an existing component into the project or global library catalog. Returns structured JSON on verification rejection instead of throwing.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { description: 'Preset object or JSON string matching definePreset() schema ({ id, component, title, params, sourcing?, tags?, notes? }).' },
        scope: { type: 'string', enum: ['project', 'global'], default: 'project' },
        draft: { type: 'boolean', default: false, description: 'Save even if verification fails (marked draft: true, verified: false).' },
        projectDir: { type: 'string', description: 'Optional project components directory override.' },
      },
      required: ['preset'],
      additionalProperties: false,
    },
  },
  {
    name: 'build_component',
    description: 'Build and verify a single component or preset by ID or path, optionally evaluate measurable goals, cache the build report, and return JSON report plus optional blueprint PNG (with port markers shown by default).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Component or preset ID (or .bf.mjs / .part.json file path).' },
        params: { type: 'object', description: 'Optional parameter overrides (human units supported).', additionalProperties: true },
        buildId: { type: 'string', description: 'Cache key (also stored as "latest").' },
        goals: { type: 'object', description: 'Optional measurable acceptance goals.', additionalProperties: true },
        projectDir: { type: 'string', description: 'Optional project components directory override.' },
        units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
        fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
        showPorts: { type: 'boolean', default: true, description: 'Overlay component port markers and axes on blueprint renders.' },
        includeBlueprintPng: { type: 'boolean', default: true },
        colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
        view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'] },
        outPngPath: { type: 'string', description: 'Write PNG to disk instead of inline base64.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

let forgePromise = null;
let importSeq = 0;
const buildCache = new Map();

function getLibrary(args = {}) {
  return createComponentLibrary(args && args.projectDir ? { projectDir: resolve(process.cwd(), args.projectDir) } : {});
}

async function withLibraryComponents(forge, args, fn) {
  const prev = forge.components;
  forge.components = getLibrary(args).asRegistry();
  try {
    return await fn();
  } finally {
    forge.components = prev;
  }
}

function getForge() {
  if (!forgePromise) {
    forgePromise = createForge()
      .then((forge) => {
        forge.components = createComponentLibrary().asRegistry();
        return forge;
      })
      .catch((err) => {
        forgePromise = null;
        throw err;
      });
  }
  return forgePromise;
}

function hasGoals(obj) {
  return Boolean(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length > 0);
}

function stripSliceFns(s) {
  if (!s || typeof s !== 'object') return null;
  const { sliceLayer: _sl, toLayerSVG: _svg, toLayerPNG: _png, ...rest } = s;
  return rest;
}

function withDiffExtras(json, slice, review) {
  const out = { ...(json || {}) };
  if (slice) out.slice = slice;
  if (review) out.review = review;
  return out;
}

function serializeReport(res) {
  if (typeof res.toJSON === 'function') {
    const out = res.toJSON();
    if (res.review) out.review = res.review;
    return out;
  }
  return {
    ok: res.ok,
    domain: res.domain,
    title: res.title,
    ...(res.envelopeMm ? { envelopeMm: res.envelopeMm } : {}),
    metrics: res.metrics,
    partsSummary: res.partsSummary || null,
    detachedParts: res.detachedParts || [],
    interferences: res.interferences || [],
    dfm: res.dfm,
    feaOk: res.fea ? res.fea.ok : null,
    feaDiagnostic: res.fea && !res.fea.ok ? res.fea.diagnostic : null,
    feaSummary: res.fea?.ok ? res.fea.summary : null,
    feaHotspots: res.fea?.ok ? (res.fea.hotspots || []) : [],
    feaBuckling: res.feaBuckling ? { summary: res.feaBuckling.summary, hotspots: res.feaBuckling.hotspots } : (res.fea?.buckling ? { summary: res.fea.buckling.summary, hotspots: res.fea.buckling.hotspots } : null),
    feaJoints: res.feaJoints || res.fea?.joints || null,
    feaEnvelopes: res.feaEnvelopes ? { summary: res.feaEnvelopes.summary, governingStressCombo: res.feaEnvelopes.governingStressCombo, governingDispCombo: res.feaEnvelopes.governingDispCombo, governingBucklingCombo: res.feaEnvelopes.governingBucklingCombo, combos: res.feaEnvelopes.combos } : (res.fea?.envelopes ? { summary: res.fea.envelopes.summary, governingStressCombo: res.fea.envelopes.governingStressCombo, governingDispCombo: res.fea.envelopes.governingDispCombo, governingBucklingCombo: res.fea.envelopes.governingBucklingCombo, combos: res.fea.envelopes.combos } : null),
    feaWarnings: res.fea?.warnings || [],
    balance: res.balance || null,
    cutListSummary: res.cutList
      ? { stockLen: res.cutList.stockLen, kerf: res.cutList.kerf, sticksUsed: res.cutList.sticksUsed, wastePct: Number(res.cutList.wastePct.toFixed(2)) }
      : null,
    cutListSticks: res.cutList?.sticks
      ? res.cutList.sticks.map((st) => ({
          stick: st.stick,
          stockLen: st.stockLen,
          rem: Number(st.rem.toFixed(1)),
          cuts: (st.cuts || []).map((c) => ({ label: c.label, length: c.length, miterStart: c.miterStart || 0, miterEnd: c.miterEnd || 0 })),
        }))
      : null,
    sheetNestSummary: res.sheetNest
      ? { sheetW: res.sheetNest.sheetW, sheetH: res.sheetNest.sheetH, kerf: res.sheetNest.kerf, margin: res.sheetNest.margin, sheetsUsed: res.sheetNest.sheetsUsed, wastePct: Number(res.sheetNest.wastePct.toFixed(2)), ...(res.sheetNest.packingMode ? { packingMode: res.sheetNest.packingMode } : {}) }
      : null,
    sheetNestSheets: res.sheetNest?.sheets
      ? res.sheetNest.sheets.map((sh) => ({
          sheet: sh.sheet,
          wastePct: Number(sh.wastePct.toFixed(2)),
          placements: (sh.placements || []).map((p) => ({ label: p.label, x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)), width: p.width, height: p.height, rotated: p.rotated, ...(p.rotDeg ? { rotDeg: p.rotDeg } : {}) })),
        }))
      : null,
    bom: res.bom || [],
    ...(res.poseSummary ? { poseSummary: res.poseSummary } : {}),
    diagnostics: res.diagnostics || [],
    warnings: res.warnings || [],
    hints: res.hints || [],
    ...(res.review ? { review: res.review } : {}),
  };
}

function solidPairKey(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  return sa < sb ? `${sa}\0${sb}` : `${sb}\0${sa}`;
}

function extractExemptPairs(report) {
  const exempt = new Set();
  if (!report || typeof report !== 'object') return exempt;
  const addPairs = (pairs, prefix = '') => {
    if (!Array.isArray(pairs)) return;
    for (const pair of pairs) {
      if (Array.isArray(pair) && pair.length >= 2) {
        exempt.add(solidPairKey(`${prefix}${pair[0]}`, `${prefix}${pair[1]}`));
      }
    }
  };
  if (Array.isArray(report.components)) {
    for (const comp of report.components) {
      const prefix = comp?.as ? `${comp.as}.` : '';
      addPairs(comp?.internalPairs, prefix);
    }
  }
  if (report.component && typeof report.component === 'object') {
    addPairs(report.component.internalPairs, '');
  }
  return exempt;
}

function findSolidInterferences(solids, tolMm, exemptPairs = null) {
  const hits = [];
  for (let i = 0; i < solids.length; i++) {
    if (solids[i]?.role === 'keepout') continue;
    for (let j = i + 1; j < solids.length; j++) {
      if (solids[j]?.role === 'keepout') continue;
      const nameA = solids[i]?.name || `part_${i}`;
      const nameB = solids[j]?.name || `part_${j}`;
      if (exemptPairs && exemptPairs.has(solidPairKey(nameA, nameB))) continue;
      const res = solids[i].intersects(solids[j], tolMm);
      if (res && res.collides) {
        hits.push({ partA: nameA, partB: nameB, ...res });
      }
    }
  }
  return hits;
}

function extractSolids(report) {
  if (Array.isArray(report?.exportParts) && report.exportParts.length > 0) return report.exportParts;
  if (Array.isArray(report?.parts)) return report.parts.map((p) => p?.solid ?? p).filter(Boolean);
  return [];
}

function cacheEntry(entry, buildId, projectDir) {
  const key = buildId || 'latest';
  // Keep library context out of the portable spec and the serialized report.
  if (projectDir) entry.projectDir = resolve(projectDir);
  buildCache.set(key, entry);
  buildCache.set('latest', entry);
  return key;
}

function getCachedBuild(buildId) {
  const id = buildId || 'latest';
  const entry = buildCache.get(id);
  if (!entry) {
    const known = [...buildCache.keys()];
    throw new Error(`Build "${id}" not found in cache.${known.length ? ` Available: ${known.join(', ')}` : ' Run design or build_and_verify first.'}`);
  }
  return entry;
}

function getCatalogPayload() {
  const sections = {};
  for (const [k, v] of Object.entries(Catalog.sections)) {
    if (k !== 'customRect') sections[k] = v;
  }
  return {
    units: { length: 'mm', force: 'N', stress: 'MPa', mass: 'kg', density: 'kg/mm^3', axes: 'right-handed Y-up (+Y vertical)' },
    materials: Catalog.materials,
    sections,
    welds: Catalog.welds,
    bolts: Catalog.bolts,
    fasteners: Catalog.fasteners,
    customSectionHelper: 'Catalog.sections.customRect(b, h, wallThickness) // t=0 for solid',
  };
}

async function runWithStderrConsole(fn) {
  const origLog = console.log;
  const origInfo = console.info;
  console.log = (...args) => console.error(...args);
  console.info = (...args) => console.error(...args);
  try {
    return await fn();
  } finally {
    console.log = origLog;
    console.info = origInfo;
  }
}

async function compileAndRunSource(forge, source, params) {
  const compileFn = typeof forge.compileCodemodeScript === 'function' ? forge.compileCodemodeScript : compileCodemodeScript;
  const compiled = await compileFn(source, forge, params);
  if (typeof compiled?.build === 'function') {
    const mergedParams = { ...(compiled.meta?.defaults || {}), ...params };
    return await compiled.build(forge, mergedParams);
  }
  return compiled?.directResult;
}

async function executeBuild(forge, { code, scriptPath, params = {} }) {
  const safeParams = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  return await runWithStderrConsole(async () => {
    let report;
    let sourceCode = '';
    if (typeof code === 'string' && code.length > 0) {
      sourceCode = code;
      report = await compileAndRunSource(forge, code, safeParams);
    } else if (typeof scriptPath === 'string' && scriptPath.length > 0) {
      const absPath = resolve(process.cwd(), scriptPath);
      sourceCode = readFileSync(absPath, 'utf8');
      try {
        const modUrl = `${pathToFileURL(absPath).href}?t=${Date.now()}_${++importSeq}`;
        const mod = await import(modUrl);
        if (typeof mod.build !== 'function') throw new Error(`Script "${scriptPath}" must export async function build(forge, params)`);
        const mergedParams = { ...(mod.meta?.defaults || {}), ...safeParams };
        report = await mod.build(forge, mergedParams);
      } catch (err) {
        const msg = String(err?.message || err || '');
        if (msg.includes("Cannot find package 'blood-forge'") || (err?.code === 'ERR_MODULE_NOT_FOUND' && msg.includes('blood-forge'))) {
          report = await compileAndRunSource(forge, sourceCode, safeParams);
        } else {
          throw err;
        }
      }
    } else {
      throw new Error('Provide either "code" or "scriptPath".');
    }
    if (!report || typeof report !== 'object') throw new Error('build() did not return a report object');
    return { report, json: serializeReport(report), code: sourceCode, spec: report.spec || null, goals: null, review: null, slice: null };
  });
}

async function resolveBuildInput(forge, args) {
  if ((typeof args.code === 'string' && args.code.length > 0) || (typeof args.scriptPath === 'string' && args.scriptPath.length > 0)) {
    return await executeBuild(forge, args);
  }
  return getCachedBuild(args.buildId);
}

function textResult(text) {
  return { content: [{ type: 'text', text }] };
}

function jsonResult(value) {
  return textResult(JSON.stringify(value));
}

function buildUnitOpts(args) {
  const opts = {};
  if (args.units !== undefined) opts.units = args.units;
  if (args.fractionDenom !== undefined) opts.fractionDenom = args.fractionDenom;
  return opts;
}

function buildSvgThemeOpts(args) {
  const opts = buildUnitOpts(args);
  if (args.theme) opts.theme = args.theme;
  return opts;
}

function buildPngOpts(args, defaultView = undefined) {
  const opts = {};
  const hasOrbit = args.yawDeg !== undefined || args.pitchDeg !== undefined;
  if (args.view !== undefined) opts.view = args.view;
  else if (defaultView !== undefined && !hasOrbit) opts.view = defaultView;
  if (args.colorBy !== undefined) opts.colorBy = args.colorBy;
  if (args.edges !== undefined) opts.edges = args.edges;
  if (args.detail !== undefined) opts.detail = args.detail;
  if (args.width !== undefined) opts.width = args.width;
  if (args.height !== undefined) opts.height = args.height;
  if (args.yawDeg !== undefined) opts.yawDeg = args.yawDeg;
  if (args.pitchDeg !== undefined) opts.pitchDeg = args.pitchDeg;
  if (args.sectionY !== undefined) opts.sectionY = args.sectionY;
  if (args.sectionPct !== undefined) opts.sectionPct = args.sectionPct;
  if (args.explodePct !== undefined) opts.explodePct = args.explodePct;
  if (args.callouts !== undefined) opts.callouts = Boolean(args.callouts);
  if (args.showPorts !== undefined) opts.showPorts = Boolean(args.showPorts);
  if (args.units !== undefined) opts.units = args.units;
  if (args.fractionDenom !== undefined) opts.fractionDenom = args.fractionDenom;
  if (args.pose !== undefined) opts.pose = args.pose;
  return opts;
}

function writePngFile(outPngPath, pngBytes) {
  const savePath = resolve(process.cwd(), outPngPath);
  mkdirSync(dirname(savePath), { recursive: true });
  writeFileSync(savePath, pngBytes);
  return { pngSavedTo: savePath, pngBytes: pngBytes.byteLength };
}

function buildPngResponse(payload, forge, report, includePng, opts = {}, outPngPath = undefined) {
  const hasOutPath = typeof outPngPath === 'string' && outPngPath.trim().length > 0;
  let imageItem = null;
  if (hasOutPath) {
    const pngBytes = forge.renderBlueprintPNG(report, opts);
    Object.assign(payload, writePngFile(outPngPath, pngBytes));
  } else if (includePng) {
    const pngBytes = forge.renderBlueprintPNG(report, opts);
    imageItem = { type: 'image', data: Buffer.from(pngBytes).toString('base64'), mimeType: 'image/png' };
  }
  const content = [{ type: 'text', text: JSON.stringify(payload) }];
  if (imageItem) content.push(imageItem);
  return { content };
}

async function callTool(name, rawArgs) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};

  if (name === 'get_catalog') return jsonResult(getCatalogPayload());

  if (name === 'get_docs') {
    const kind = args.kind ?? 'llms';
    if (kind === 'builders') return jsonResult(BUILDER_SCHEMAS);
    const relPath = DOC_KIND_TO_FILE[kind];
    if (!relPath) throw new Error(`Invalid doc kind "${kind}". Expected one of: llms, skill, types, builders.`);
    return textResult(readFileSync(resolve(ROOT, relPath), 'utf8'));
  }

  if (name === 'design') {
    const forge = await getForge();
    return await withLibraryComponents(forge, args, async () => {
      const report = forge.design(args.spec);
      const json = serializeReport(report);
      const goals = hasGoals(args.goals) ? args.goals : null;
      let review = null;
      if (goals) {
        review = buildReview(report, goals);
        report.review = review;
        json.diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics.map((d) => ({ ...d })) : [];
        json.warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
        json.hints = Array.isArray(report.hints) ? [...report.hints] : [];
        json.review = review;
      }
      const slice = report.sliceSummary ? stripSliceFns(report.sliceSummary) : null;
      const code = report.toCodemode();
      const buildId = cacheEntry({ report, json, code, spec: report.spec, goals, review, slice }, args.buildId, args.projectDir);
      return buildPngResponse({ buildId, ...json }, forge, report, args.includeBlueprintPng !== false, buildPngOpts(args), args.outPngPath);
    });
  }

  if (name === 'patch_design') {
    const forge = await getForge();
    const prev = getCachedBuild(args.buildId);
    if (!prev.spec) throw new Error(`Build "${args.buildId || 'latest'}" was not created from a declarative spec and cannot be patched with patch_design.`);
    const nextSpec = patchSpec(prev.spec, args.patch || {});
    const projectDir = args.projectDir ?? prev.projectDir;
    const report = await withLibraryComponents(forge, { projectDir }, () => forge.design(nextSpec));
    const json = serializeReport(report);
    const rawMerged = (prev.goals || args.goals) ? { ...(prev.goals || {}), ...(args.goals || {}) } : null;
    const mergedGoals = hasGoals(rawMerged) ? rawMerged : null;
    let review = null;
    if (mergedGoals) {
      review = buildReview(report, mergedGoals, prev.review);
      report.review = review;
      json.diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics.map((d) => ({ ...d })) : [];
      json.warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
      json.hints = Array.isArray(report.hints) ? [...report.hints] : [];
      json.review = review;
    }
    const nextSlice = report.sliceSummary ? stripSliceFns(report.sliceSummary) : null;
    const code = report.toCodemode();
    const prevInput = withDiffExtras(prev.json, prev.slice, prev.review);
    const nextInput = withDiffExtras(json, nextSlice, review);
    const diff = diffReports(prevInput, nextInput);
    const newBuildId = cacheEntry({ report, json, code, spec: report.spec, goals: mergedGoals, review, slice: nextSlice }, args.newBuildId, projectDir);
    return buildPngResponse({ buildId: newBuildId, ...json, diff }, forge, report, args.includeBlueprintPng !== false, buildPngOpts(args), args.outPngPath);
  }

  if (name === 'optimize_design') {
    const forge = await getForge();
    let cached = null;
    let target;
    if (args.spec) target = args.spec;
    else if (typeof args.code === 'string' && args.code.length > 0) target = { code: args.code, baseParams: args.params || {} };
    else {
      cached = getCachedBuild(args.buildId);
      target = cached.spec || { code: cached.code, baseParams: args.params || {} };
    }
    const rawMerged = (cached?.goals || args.goals) ? { ...(cached?.goals || {}), ...(args.goals || {}) } : null;
    const mergedGoals = hasGoals(rawMerged) ? rawMerged : null;
    const projectDir = args.projectDir ?? cached?.projectDir;
    const opt = await withLibraryComponents(forge, { projectDir }, () => forge.optimize(target, {
      constraints: mergedGoals || {},
      objective: args.objective || 'mass',
      direction: args.direction,
      search: args.search,
      lock: args.lock,
      title: args.title,
      maxEvaluations: args.maxEvaluations,
    }));
    const report = opt.bestReport;
    const json = serializeReport(report);
    let review = null;
    if (mergedGoals) {
      review = buildReview(report, mergedGoals, cached?.review || null);
      report.review = review;
      json.diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics.map((d) => ({ ...d })) : [];
      json.warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
      json.hints = Array.isArray(report.hints) ? [...report.hints] : [];
      json.review = review;
    }
    const nextSlice = report.sliceSummary ? stripSliceFns(report.sliceSummary) : null;
    const code = typeof report.toCodemode === 'function' ? report.toCodemode() : '';
    const newBuildId = cacheEntry({ report, json, code, spec: opt.bestSpec || report.spec || null, goals: mergedGoals, review, slice: nextSlice }, args.newBuildId, projectDir);
    const payload = {
      buildId: newBuildId,
      ok: opt.ok,
      metAllConstraints: opt.metAllConstraints,
      iterations: opt.iterations,
      elapsedMs: opt.elapsedMs,
      sweepStats: opt.sweepStats,
      objective: opt.objective,
      direction: opt.direction,
      score: opt.score,
      explanation: opt.explanation,
      constraintChecks: opt.constraintChecks,
      searchUsed: opt.searchUsed,
      bestParams: opt.bestParams,
      changedParams: opt.changedParams,
      warnings: opt.warnings,
      bestSpec: opt.bestSpec,
      diffFromStart: opt.diffFromStart,
      topCandidates: opt.topCandidates,
      ...(review ? { review } : {}),
      report: json,
    };
    return buildPngResponse(payload, forge, report, args.includeBlueprintPng === true, buildPngOpts(args), args.outPngPath);
  }

  if (name === 'inspect_build') {
    const entry = getCachedBuild(args.buildId);
    const sec = args.section || 'summary';
    const unitOpts = buildUnitOpts(args);
    const svgThemeOpts = buildSvgThemeOpts(args);
    const hasOutPng = typeof args.outPngPath === 'string' && args.outPngPath.trim().length > 0;
    if (sec === 'summary') return jsonResult(entry.json);
    if (sec === 'review') {
      const candidateGoals = args.goals || entry.goals || null;
      return jsonResult(buildReview(entry.report, hasGoals(candidateGoals) ? candidateGoals : null, null));
    }
    if (sec === 'part') {
      const pName = args.partName;
      const part = (entry.json.partsSummary || []).find((p) => p.name === pName);
      if (!part) throw new Error(`Part "${pName}" not found. Available: ${(entry.json.partsSummary || []).map((p) => p.name).join(', ')}`);
      const hits = (entry.json.interferences || []).filter((it) => it.partA === pName || it.partB === pName);
      return jsonResult({ part, interferences: hits });
    }
    if (sec === 'fea') return jsonResult({ ok: entry.json.feaOk, feaOk: entry.json.feaOk, buildOk: entry.json.ok, buildWarnings: entry.json.warnings || [], summary: entry.json.feaSummary, hotspots: entry.json.feaHotspots, buckling: entry.json.feaBuckling, joints: entry.json.feaJoints, envelopes: entry.json.feaEnvelopes, warnings: entry.json.feaWarnings, diagnostic: entry.json.feaDiagnostic });
    if (sec === 'cutlist') {
      if (args.format === 'svg') {
        return textResult(typeof entry.report.toCutListSVG === 'function' ? entry.report.toCutListSVG(svgThemeOpts) : renderCutListSVG(entry.report, svgThemeOpts));
      }
      return jsonResult({ summary: entry.json.cutListSummary, sticks: entry.json.cutListSticks, ...(entry.json.cutListsBySection ? { bySection: entry.json.cutListsBySection } : {}) });
    }
    if (sec === 'sheetnest') {
      if (args.format === 'svg' && entry.report.sheetNest) {
        if (typeof entry.report.toSheetNestSVG === 'function') return textResult(entry.report.toSheetNestSVG(svgThemeOpts));
        const forge = await getForge();
        return textResult(forge.renderSheetNestSVG(entry.report.sheetNest, svgThemeOpts));
      }
      return jsonResult({ summary: entry.json.sheetNestSummary, sheets: entry.json.sheetNestSheets });
    }
    if (sec === 'bom') return jsonResult({ bom: entry.json.bom });
    if (sec === 'codemode') return textResult(entry.code || (entry.spec ? specToCodemode(entry.spec) : '// No codemode source available'));
    if (sec === 'shopMarkdown') {
      const md = typeof entry.report.toShopMarkdown === 'function' ? entry.report.toShopMarkdown(unitOpts) : renderShopMarkdown(entry.report, entry.spec, unitOpts);
      return textResult(md);
    }
    if (sec === 'view') {
      const forge = await getForge();
      let png;
      if (String(args.view || '').toLowerCase() === 'pose_compare') {
        const pcOpts = { ...buildPngOpts(args, 'iso') };
        delete pcOpts.view;
        if (args.poseA !== undefined) pcOpts.poseA = args.poseA;
        if (args.poseB !== undefined) pcOpts.poseB = args.poseB;
        png = forge.renderPoseComparePNG(entry.report, pcOpts);
      } else {
        png = forge.renderBlueprintPNG(entry.report, buildPngOpts(args, 'iso'));
      }
      if (hasOutPng) {
        return jsonResult({ ok: true, ...writePngFile(args.outPngPath, png) });
      }
      return { content: [{ type: 'image', data: Buffer.from(png).toString('base64'), mimeType: 'image/png' }] };
    }
    if (sec === 'slice' || sec === 'layer') {
      const forge = await getForge();
      const sOpts = {};
      for (const k of ['layerHeightMm', 'nozzleWidthMm', 'wallLoops', 'infillPct', 'infillPattern', 'printSpeedMmS', 'layerIndex', 'layerPct', 'layerY', 'layerZ', 'autoOrient', 'partName', 'width', 'height']) {
        if (args[k] !== undefined) sOpts[k] = args[k];
      }
      const sliceRes = typeof entry.report.slice === 'function' ? entry.report.slice(sOpts) : forge.slice(entry.report, sOpts);
      if (sec === 'slice') {
        const { sliceLayer: _sl, toLayerSVG: _svg, toLayerPNG: _png, ...sliceJson } = sliceRes;
        entry.slice = sliceJson;
        entry.report.sliceSummary = sliceJson;
        let imageItem = null;
        if (args.format !== 'json') {
          const previewOpts = { ...sOpts };
          if (previewOpts.layerIndex === undefined && previewOpts.layerY === undefined && previewOpts.layerZ === undefined && previewOpts.layerPct === undefined && sliceRes.thinWallLayers?.length > 0) {
            previewOpts.layerY = sliceRes.thinWallLayers[0].yMm;
            previewOpts.partName = sliceRes.thinWallLayers[0].part;
          }
          const png = sliceRes.toLayerPNG(previewOpts);
          if (png && png.byteLength > 0) {
            if (hasOutPng) Object.assign(sliceJson, writePngFile(args.outPngPath, png));
            else imageItem = { type: 'image', data: Buffer.from(png).toString('base64'), mimeType: 'image/png' };
          }
        }
        const content = [{ type: 'text', text: JSON.stringify(sliceJson) }];
        if (imageItem) content.push(imageItem);
        return { content };
      }
      const ld = sliceRes.sliceLayer(sOpts);
      if (!ld) throw new Error('No printable geometry available for layer slicing.');
      const { toSVG: _toSvg, toPNG: _toPng, rings: _r, segments: _sg, ...layerStats } = ld;
      if (args.format === 'svg') {
        return { content: [{ type: 'text', text: ld.toSVG(sOpts) }] };
      }
      let imageItem = null;
      if (args.format !== 'json') {
        const png = ld.toPNG(sOpts);
        if (png && png.byteLength > 0) {
          if (hasOutPng) Object.assign(layerStats, writePngFile(args.outPngPath, png));
          else imageItem = { type: 'image', data: Buffer.from(png).toString('base64'), mimeType: 'image/png' };
        }
      }
      const content = [{ type: 'text', text: JSON.stringify(layerStats) }];
      if (imageItem) content.push(imageItem);
      return { content };
    }
    throw new Error(`Unknown inspect_build section "${sec}".`);
  }

  if (name === 'build_and_verify') {
    const forge = await getForge();
    const prevEntry = args.prevBuildId ? getCachedBuild(args.prevBuildId) : null;
    const projectDir = args.projectDir ?? prevEntry?.projectDir;
    return await withLibraryComponents(forge, { projectDir }, async () => {
      const entry = await executeBuild(forge, args);
      const rawMerged = (prevEntry?.goals || args.goals) ? { ...(prevEntry?.goals || {}), ...(args.goals || {}) } : null;
      const goals = hasGoals(rawMerged) ? rawMerged : null;
      let review = null;
      if (goals) {
        review = buildReview(entry.report, goals, prevEntry?.review || null);
        entry.report.review = review;
        entry.json.diagnostics = Array.isArray(entry.report.diagnostics) ? entry.report.diagnostics.map((d) => ({ ...d })) : [];
        entry.json.warnings = Array.isArray(entry.report.warnings) ? [...entry.report.warnings] : [];
        entry.json.hints = Array.isArray(entry.report.hints) ? [...entry.report.hints] : [];
        entry.json.review = review;
      }
      entry.goals = goals;
      entry.review = review;
      const diff = prevEntry
        ? diffReports(
            withDiffExtras(prevEntry.json, prevEntry.slice, prevEntry.review),
            withDiffExtras(entry.json, entry.slice, review),
          )
        : null;
      const buildId = cacheEntry(entry, args.buildId, projectDir);
      const payload = { buildId, ...entry.json, ...(diff ? { diff } : {}) };
      return buildPngResponse(payload, forge, entry.report, args.includeBlueprintPng !== false, buildPngOpts(args), args.outPngPath);
    });
  }

  if (name === 'diff_builds') {
    const before = args.beforeReport ?? (args.beforeId ? (() => {
      const e = getCachedBuild(args.beforeId);
      return withDiffExtras(e.json, e.slice, e.review);
    })() : null);
    if (!before) throw new Error('Provide "beforeReport" or a cached "beforeId".');
    const after = args.afterReport ?? (() => {
      const e = getCachedBuild(args.afterId || 'latest');
      return withDiffExtras(e.json, e.slice, e.review);
    })();
    return jsonResult(diffReports(before, after));
  }

  if (name === 'check_interference') {
    const hasCode = typeof args.code === 'string' && args.code.length > 0;
    const hasPath = typeof args.scriptPath === 'string' && args.scriptPath.length > 0;
    const forge = (hasCode || hasPath) ? await getForge() : null;
    const entry = (hasCode || hasPath) ? await executeBuild(forge, args) : getCachedBuild(args.buildId);
    const tolMm = args.tolMm ?? 0.15;
    const hasCustomTol = args.tolMm !== undefined;
    const exemptPairs = extractExemptPairs(entry.report);
    const extractPoseExtras = (posed) => {
      const sweepCount = posed?.sweepInterferenceCount ?? (Array.isArray(posed?.sweepInterferences) ? posed.sweepInterferences.length : 0);
      const out = {};
      if (posed?.sweepSteps !== undefined) {
        out.sweepSteps = posed.sweepSteps;
        out.sweepInterferenceCount = sweepCount;
        out.sweepInterferences = posed.sweepInterferences || [];
      }
      if (Array.isArray(posed?.linkages) && posed.linkages.length > 0) {
        out.linkages = posed.linkages;
      }
      if (Array.isArray(posed?.strokeViolations) && posed.strokeViolations.length > 0) {
        out.strokeViolations = posed.strokeViolations;
      }
      return out;
    };
    if (args.pose !== undefined && args.pose !== '') {
      const poseName = String(args.pose);
      if (!entry.report.poses || !entry.report.poses[poseName]) {
        const avail = entry.report.poses ? Object.keys(entry.report.poses) : [];
        throw new Error(`Unknown pose "${poseName}". Available: ${avail.length ? avail.join(', ') : '(none)'}`);
      }
      const posed = entry.report.poses[poseName];
      const pSolids = Array.isArray(posed?.parts) ? posed.parts : (Array.isArray(posed) ? posed : []);
      const interferences = (!hasCustomTol && Array.isArray(posed?.interferences))
        ? posed.interferences
        : findSolidInterferences(pSolids, tolMm, exemptPairs);
      const extras = extractPoseExtras(posed);
      const sweepCount = extras.sweepInterferenceCount || 0;
      const strokeCount = extras.strokeViolations?.length || 0;
      return jsonResult({
        ok: interferences.length === 0 && sweepCount === 0 && strokeCount === 0,
        pose: poseName,
        interferenceCount: interferences.length,
        interferences,
        ...extras,
      });
    }
    const solids = extractSolids(entry.report);
    const spec = entry.report?.spec;
    const specChecksInterference = Boolean(spec && (
      (spec.kind === 'assembly' && (spec.checkInterference !== false || spec.strictInterference === true))
      || spec.kind === 'enclosure'
      || spec.kind === 'workbench'
      || spec.kind === 'planter'
    ));
    const reportInterferenceChecked = entry.report?.interferenceChecked === true
      || (entry.report?.interferenceChecked !== false && (
        specChecksInterference
        || (Array.isArray(entry.report?.components) && entry.report.components.length > 0 && spec?.checkInterference !== false)
      ));
    const hasReportedInterferences = Array.isArray(entry.report?.interferences) && (
      entry.report.interferences.some((it) => it?.partA || it?.partB)
      || (entry.report.interferences.length === 0 && reportInterferenceChecked)
    );
    const interferences = (!hasCustomTol && hasReportedInterferences)
      ? entry.report.interferences
      : findSolidInterferences(solids, tolMm, exemptPairs);
    // Base stroke limits are independent of mesh collisions and named poses.
    const baseStrokes = entry.report.strokeViolations || [];
    let totalStrokeViolations = baseStrokes.length;
    let poseInterferenceCount = 0;
    const poses = {};
    if (entry.report.poses && typeof entry.report.poses === 'object') {
      for (const [poseName, posed] of Object.entries(entry.report.poses)) {
        const pSolids = Array.isArray(posed?.parts) ? posed.parts : (Array.isArray(posed) ? posed : []);
        const pHits = (!hasCustomTol && Array.isArray(posed?.interferences))
          ? posed.interferences
          : findSolidInterferences(pSolids, tolMm, exemptPairs);
        const extras = extractPoseExtras(posed);
        const sweepCount = extras.sweepInterferenceCount || 0;
        const strokeCount = extras.strokeViolations?.length || 0;
        poses[poseName] = {
          ok: pHits.length === 0 && sweepCount === 0 && strokeCount === 0,
          interferenceCount: pHits.length,
          interferences: pHits,
          ...extras,
        };
        poseInterferenceCount += pHits.length + sweepCount;
        totalStrokeViolations += strokeCount;
      }
    }
    return jsonResult({
      ok: interferences.length === 0 && poseInterferenceCount === 0 && totalStrokeViolations === 0,
      interferenceCount: interferences.length,
      interferences,
      ...(baseStrokes.length ? { strokeViolations: baseStrokes } : {}),
      ...(totalStrokeViolations ? { strokeViolationCount: totalStrokeViolations } : {}),
      ...(Object.keys(poses).length ? { poseInterferenceCount, poses } : {}),
    });
  }

  if (name === 'export_artifacts') {
    if (typeof args.outDir !== 'string' || args.outDir.trim().length === 0) throw new Error('Missing required string argument "outDir".');
    const forge = await getForge();
    const entry = await resolveBuildInput(forge, args);
    const report = entry.report;
    const absOutDir = resolve(process.cwd(), args.outDir);
    mkdirSync(absOutDir, { recursive: true });
    const slug = String(args.name || report.domain || 'model').replace(/[^a-z0-9_-]/gi, '_') || 'model';
    const filesWritten = [];
    const artifactNotes = [];

    const wantPacket = Boolean(args.packet);
    const wantStl = wantPacket || Boolean(args.stl);
    const want3mf = wantPacket || Boolean(args.threeMf);
    const wantGlb = Boolean(args.glb);
    const wantSceneManifest = Boolean(args.sceneManifest);
    const includeProxies = Boolean(args.includeProxies);
    const wantSvg = wantPacket || Boolean(args.blueprintSvg);
    const wantPng = wantPacket || Boolean(args.blueprintPng);
    const wantSheetSvg = wantPacket || Boolean(args.sheetNestSvg);
    const wantCutListSvg = wantPacket || Boolean(args.cutListSvg);
    const wantDxf = wantPacket || Boolean(args.dxf);
    const wantJson = wantPacket || Boolean(args.json);
    const wantCodemode = wantPacket || Boolean(args.codemode);
    const wantShopMd = wantPacket || Boolean(args.shopMarkdown);
    let wantPrintBed = Boolean(args.printBed);
    const unitOpts = buildUnitOpts(args);
    const expPngOpts = buildPngOpts(args);
    const expSvgOpts = { ...expPngOpts };
    delete expSvgOpts.view;

    const dxfOpts = {};
    if (args.kerf !== undefined) dxfOpts.kerf = args.kerf;
    if (args.toolRadius !== undefined) dxfOpts.toolRadius = args.toolRadius;
    if (args.dogbone !== undefined) dxfOpts.dogbone = args.dogbone;
    if (args.dxfUnits !== undefined) dxfOpts.dxfUnits = args.dxfUnits;
    const dxfWarnings = [];
    if (wantDxf && report.sheetNest && Number(dxfOpts.toolRadius) > 0) {
      const clr = checkDxfClearance(report.sheetNest, dxfOpts);
      report.dxfExportMeta = {
        kerf: dxfOpts.kerf ?? 0,
        toolRadius: dxfOpts.toolRadius ?? 0,
        dogbone: dxfOpts.dogbone || 'none',
        clearGapMm: clr.clearGapMm,
        minRecommendedGapMm: clr.minRecommendedGapMm,
        ok: clr.ok,
      };
      if (!clr.ok && clr.warning) {
        report.warnings = Array.isArray(report.warnings) ? report.warnings : [];
        if (!report.warnings.includes(clr.warning)) report.warnings.push(clr.warning);
        entry.json.warnings = Array.isArray(entry.json.warnings) ? entry.json.warnings : [];
        if (!entry.json.warnings.includes(clr.warning)) entry.json.warnings.push(clr.warning);
        dxfWarnings.push(clr.warning);
        artifactNotes.push(clr.warning);
      }
    }

    if (wantStl) {
      const stl = typeof report.toSTL === 'function'
        ? report.toSTL()
        : (report.exportParts?.length ? (report.exportParts.length === 1 ? report.exportParts[0] : forge.Solid.merge(report.exportParts)).toBinarySTL() : null);
      if (stl && stl.byteLength > 0) {
        const p = resolve(absOutDir, `${slug}.stl`);
        writeFileSync(p, stl);
        filesWritten.push(p);
      }
    }
    const mfOpts = {};
    if (args.slicer) mfOpts.slicer = args.slicer;
    if (Number.isFinite(Number(args.wallLoops))) mfOpts.defaultWallLoops = Math.max(0, Math.round(Number(args.wallLoops)));
    if (Number.isFinite(Number(args.infillPct))) mfOpts.defaultInfillPct = Number(args.infillPct);
    if (args.designer) mfOpts.designer = String(args.designer);
    if (args.description) mfOpts.description = String(args.description);
    const hasMfOpts = Object.keys(mfOpts).length > 0;
    if (want3mf) {
      const mfArg = hasMfOpts ? { title: report.title || slug, ...mfOpts } : (report.title || slug);
      const mf = typeof report.to3MF === 'function'
        ? report.to3MF(hasMfOpts ? mfOpts : undefined)
        : (report.exportParts?.length ? export3MF(report.exportParts, mfArg) : null);
      if (mf && (mf.byteLength ?? mf.length ?? 0) > 0) {
        const p = resolve(absOutDir, `${slug}.3mf`);
        writeFileSync(p, mf);
        filesWritten.push(p);
      }
    }
    if (wantSvg) {
      const svg = typeof report.toBlueprintSVG === 'function' ? report.toBlueprintSVG(expSvgOpts) : renderBlueprintSVG(report, expSvgOpts);
      if (typeof svg === 'string' && svg.length > 0) {
        const p = resolve(absOutDir, `${slug}.blueprint.svg`);
        writeFileSync(p, svg, 'utf8');
        filesWritten.push(p);
      }
    }
    if (wantPng) {
      const png = forge.renderBlueprintPNG(report, expPngOpts);
      if (png && png.byteLength > 0) {
        const p = resolve(absOutDir, `${slug}.blueprint.png`);
        writeFileSync(p, png);
        filesWritten.push(p);
      }
    }
    if (wantPacket) {
      if (report.fea?.ok) {
        const feaOpts = { ...expPngOpts, view: 'all', colorBy: 'fea' };
        const feaPng = forge.renderBlueprintPNG(report, feaOpts);
        if (feaPng && feaPng.byteLength > 0) {
          const p = resolve(absOutDir, `${slug}-fea.blueprint.png`);
          writeFileSync(p, feaPng);
          filesWritten.push(p);
        }
      }
      if (report.domain === '3d_print') {
        const ovOpts = { ...expPngOpts, view: 'all', colorBy: 'overhang' };
        const ovPng = forge.renderBlueprintPNG(report, ovOpts);
        if (ovPng && ovPng.byteLength > 0) {
          const p = resolve(absOutDir, `${slug}-overhang.blueprint.png`);
          writeFileSync(p, ovPng);
          filesWritten.push(p);
        }
      }
      const isoOpts = { ...expPngOpts, view: 'iso', colorBy: 'material' };
      delete isoOpts.explodePct;
      delete isoOpts.explode;
      delete isoOpts.sectionPct;
      delete isoOpts.sectionY;
      delete isoOpts.yawDeg;
      delete isoOpts.pitchDeg;
      delete isoOpts.callouts;
      delete isoOpts.pose;
      const isoPng = forge.renderBlueprintPNG(report, isoOpts);
      if (isoPng && isoPng.byteLength > 0) {
        const p = resolve(absOutDir, `${slug}-iso.png`);
        writeFileSync(p, isoPng);
        filesWritten.push(p);
      }
      const exportableRealParts = Array.isArray(report.partsSummary) && report.partsSummary.length > 0
        ? report.partsSummary.filter((p) => p?.exportable !== false && p?.role !== 'keepout')
        : (Array.isArray(report.exportParts)
          ? report.exportParts.filter((s) => s?.role !== 'keepout')
          : (Array.isArray(report.parts) ? report.parts.filter((p) => p?.exportable !== false && (p?.role || p?.solid?.role) !== 'keepout') : []));
      if (exportableRealParts.length >= 3) {
        const expOpts = { ...expPngOpts, view: 'iso', explodePct: 35, callouts: true, colorBy: 'material' };
        delete expOpts.sectionPct;
        delete expOpts.sectionY;
        delete expOpts.pose;
        delete expOpts.explode;
        const expPng = forge.renderBlueprintPNG(report, expOpts);
        if (expPng && expPng.byteLength > 0) {
          const p = resolve(absOutDir, `${slug}-exploded.png`);
          writeFileSync(p, expPng);
          filesWritten.push(p);
        }
      }
      if (report.poses && typeof report.poses === 'object' && Object.keys(report.poses).length > 0) {
        try {
          const pcOpts = {
            units: expPngOpts.units,
            fractionDenom: expPngOpts.fractionDenom,
            detail: expPngOpts.detail,
            colorBy: args.colorBy || 'material',
          };
          if (args.poseA !== undefined) pcOpts.poseA = args.poseA;
          if (args.poseB !== undefined) pcOpts.poseB = args.poseB;
          const pcPng = forge.renderPoseComparePNG(report, pcOpts);
          if (pcPng && pcPng.byteLength > 0) {
            const p = resolve(absOutDir, `${slug}-poses-compare.png`);
            writeFileSync(p, pcPng);
            filesWritten.push(p);
          }
        } catch (err) {
          artifactNotes.push(`Pose compare PNG skipped: ${err?.message || String(err)}`);
        }
        for (const poseName of Object.keys(report.poses).slice(0, 4)) {
          try {
            const safePose = String(poseName).replace(/[^a-z0-9_-]/gi, '_') || 'pose';
            const poseOpts = { ...expPngOpts, view: 'iso', pose: poseName, colorBy: args.colorBy || 'material' };
            delete poseOpts.explodePct;
            delete poseOpts.explode;
            const posePng = forge.renderBlueprintPNG(report, poseOpts);
            if (posePng && posePng.byteLength > 0) {
              const p = resolve(absOutDir, `${slug}-pose-${safePose}.png`);
              writeFileSync(p, posePng);
              filesWritten.push(p);
            }
          } catch (err) {
            artifactNotes.push(`Pose PNG skipped for "${poseName}": ${err?.message || String(err)}`);
          }
        }
      }
    }
    const svgThemeOpts = buildSvgThemeOpts(args);
    if (wantSheetSvg && report.sheetNest) {
      const snSvg = typeof report.toSheetNestSVG === 'function' ? report.toSheetNestSVG(svgThemeOpts) : forge.renderSheetNestSVG(report.sheetNest, svgThemeOpts);
      if (snSvg) {
        const p = resolve(absOutDir, `${slug}.sheet-nest.svg`);
        writeFileSync(p, snSvg, 'utf8');
        filesWritten.push(p);
      }
    }
    if (wantCutListSvg) {
      if (report.cutList?.sticks?.length > 0) {
        const clSvg = typeof report.toCutListSVG === 'function' ? report.toCutListSVG(svgThemeOpts) : renderCutListSVG(report, svgThemeOpts);
        if (clSvg) {
          const p = resolve(absOutDir, `${slug}.cut-list.svg`);
          writeFileSync(p, clSvg, 'utf8');
          filesWritten.push(p);
        }
      } else if (args.cutListSvg) {
        artifactNotes.push('Cut-list SVG skipped: this design has no 1D cutList.');
      }
    }
    if (wantDxf) {
      let dxfStr = '';
      if (typeof report.toDXF === 'function') dxfStr = report.toDXF(dxfOpts);
      else if (report.sheetNest && typeof forge.exportDXF === 'function') dxfStr = forge.exportDXF(report.sheetNest, dxfOpts);
      if (dxfStr && dxfStr.length > 0) {
        const p = resolve(absOutDir, `${slug}.dxf`);
        writeFileSync(p, dxfStr, 'utf8');
        filesWritten.push(p);
      } else if (args.dxf) {
        artifactNotes.push('DXF skipped: this design has no 2D sheetNest or polyNest (only 2D sheet/panel designs emit cut DXFs).');
      }
    }
    if (wantJson) {
      const p = resolve(absOutDir, `${slug}.report.json`);
      writeFileSync(p, JSON.stringify(entry.json, null, 2), 'utf8');
      filesWritten.push(p);
    }
    if (wantCodemode) {
      const cm = entry.code || (entry.spec ? specToCodemode(entry.spec) : '');
      if (cm) {
        const p = resolve(absOutDir, `${slug}.codemode.mjs`);
        writeFileSync(p, cm, 'utf8');
        filesWritten.push(p);
      }
    }
    const sOpts = {};
    for (const k of ['layerHeightMm', 'nozzleWidthMm', 'wallLoops', 'infillPct', 'layerPct', 'layerIndex', 'layerY', 'layerZ', 'autoOrient']) {
      if (args[k] !== undefined) sOpts[k] = args[k];
    }
    if (args.sliceJson || args.layerSvg || args.layerPng) {
      const sliceRes = typeof report.slice === 'function' ? report.slice(sOpts) : forge.slice(report, sOpts);
      report.sliceSummary = sliceRes;
      if (args.sliceJson) {
        const { sliceLayer: _sl, toLayerSVG: _svg, toLayerPNG: _png, ...sliceJson } = sliceRes;
        const p = resolve(absOutDir, `${slug}.slice.json`);
        writeFileSync(p, JSON.stringify(sliceJson, null, 2), 'utf8');
        filesWritten.push(p);
      }
      if (args.layerSvg) {
        const lSvg = sliceRes.toLayerSVG({ title: report.title || slug, ...sOpts });
        if (lSvg) {
          const p = resolve(absOutDir, `${slug}.layer.svg`);
          writeFileSync(p, lSvg, 'utf8');
          filesWritten.push(p);
        }
      }
      if (args.layerPng) {
        const lPng = sliceRes.toLayerPNG({ title: report.title || slug, ...sOpts });
        if (lPng && lPng.byteLength > 0) {
          const p = resolve(absOutDir, `${slug}.layer.png`);
          writeFileSync(p, lPng);
          filesWritten.push(p);
        }
      }
    }

    let printBedSummary;
    const explicitPrintBed = Boolean(wantPrintBed);
    let printBedFailed = false;
    const solids = report.printParts?.length ? report.printParts : extractSolids(report);
    if (wantPacket && !wantPrintBed && solids.length > 0) {
      wantPrintBed = report.domain === '3d_print';
    }
    if (wantPrintBed && solids.length > 0) {
      const bedOpts = {};
      if (args.bedW !== undefined) bedOpts.bedW = args.bedW;
      if (args.bedD !== undefined) bedOpts.bedD = args.bedD;
      try {
        const bed = forge.packForPrintBed(solids, bedOpts);
        const bed3mf = bed.to3MF(hasMfOpts ? mfOpts : undefined);
        if (bed3mf && bed3mf.byteLength > 0) {
          const p = resolve(absOutDir, `${slug}_bed.3mf`);
          writeFileSync(p, bed3mf);
          filesWritten.push(p);
        }
        const bedStl = bed.toSTL();
        if (bedStl && bedStl.byteLength > 0) {
          const p = resolve(absOutDir, `${slug}_bed.stl`);
          writeFileSync(p, bedStl);
          filesWritten.push(p);
        }
        printBedSummary = { bedW: bed.bedW, bedD: bed.bedD, platesUsed: bed.platesUsed, fitsSinglePlate: bed.fitsSinglePlate, partCount: bed.parts?.length ?? solids.length, placements: bed.placements || [] };
        report.printBed = printBedSummary;
      } catch (err) {
        const msg = String(err?.message || err);
        if (!wantPacket) throw err;
        printBedSummary = { ok: false, skipped: true, error: msg };
        report.printBed = printBedSummary;
        artifactNotes.push(`Print bed packing skipped: ${msg}`);
        if (explicitPrintBed) printBedFailed = true;
      }
    }
    if (wantShopMd) {
      if (!report.sliceSummary && report.domain === '3d_print' && typeof report.slice === 'function') {
        report.slice({ autoOrient: true, ...sOpts });
      }
      const md = typeof report.toShopMarkdown === 'function' ? report.toShopMarkdown(unitOpts) : renderShopMarkdown(report, entry.spec, unitOpts);
      const p = resolve(absOutDir, 'README_SHOP.md');
      writeFileSync(p, md, 'utf8');
      filesWritten.push(p);
    }
    if (wantGlb || wantSceneManifest) {
      const glbOpts = {
        title: report.title || slug,
        ...(includeProxies ? { includeProxies: true } : {}),
        ...(args.pose ? { pose: args.pose } : {}),
      };
      const glbBytes = typeof report.toGLB === 'function' ? report.toGLB(glbOpts) : exportGLB(report, glbOpts);
      if (wantGlb && glbBytes && glbBytes.byteLength > 0) {
        const p = resolve(absOutDir, `${slug}.glb`);
        writeFileSync(p, glbBytes);
        filesWritten.push(p);
      }
      if (wantSceneManifest) {
        const hasFile = (suffix) => filesWritten.some((fp) => fp.endsWith(suffix));
        const manifestOpts = {
          ...glbOpts,
          glbBytes,
          glbPath: `${slug}.glb`,
          reportPath: `${slug}.report.json`,
          ...(unitOpts.units ? { units: unitOpts.units } : {}),
          ...(unitOpts.fractionDenom !== undefined ? { fractionDenom: unitOpts.fractionDenom } : {}),
          artifacts: {
            cut_list_svg: hasFile(`${slug}.cut-list.svg`) ? `${slug}.cut-list.svg` : null,
            sheet_nest_svg: hasFile(`${slug}.sheet-nest.svg`) ? `${slug}.sheet-nest.svg` : null,
            shop_md: hasFile('README_SHOP.md') ? 'README_SHOP.md' : null,
            threemf: hasFile(`${slug}.3mf`) ? `${slug}.3mf` : null,
            dxf: hasFile(`${slug}.dxf`) ? `${slug}.dxf` : null,
          },
        };
        const manifest = typeof report.toSceneManifest === 'function'
          ? report.toSceneManifest(manifestOpts)
          : buildSceneManifest(report, manifestOpts);
        const p = resolve(absOutDir, `${slug}.scene-manifest.json`);
        writeFileSync(p, JSON.stringify(manifest, null, 2), 'utf8');
        filesWritten.push(p);
      }
    }

    const out = { ok: !printBedFailed, filesWritten };
    if (artifactNotes.length > 0) out.artifactNotes = artifactNotes;
    if (dxfWarnings.length > 0) {
      out.dxfWarnings = dxfWarnings;
      out.warnings = dxfWarnings;
    }
    if (printBedSummary !== undefined) out.printBedSummary = printBedSummary;
    return jsonResult(out);
  }

  if (name === 'search_components') {
    const lib = getLibrary(args);
    const filterOpts = {
      scope: args.scope || 'all',
      kind: args.kind || 'all',
      verifiedOnly: Boolean(args.verifiedOnly),
    };
    const items = (typeof args.query === 'string' && args.query.trim().length > 0)
      ? lib.search(args.query, filterOpts)
      : lib.list(filterOpts);
    return jsonResult({ count: items.length, paths: lib.paths, items });
  }

  if (name === 'inspect_component') {
    const forge = await getForge();
    const lib = getLibrary(args);
    return await withLibraryComponents(forge, args, async () => {
      const safeParams = args.params && typeof args.params === 'object' && !Array.isArray(args.params) ? args.params : {};
      const info = lib.inspect(args.id, forge, safeParams);
      const payload = {
        id: info.id,
        kind: info.kind,
        scope: info.scope,
        file: info.file,
        verified: info.verified,
        draft: info.draft,
        sha256: info.sha256,
        manifest: info.manifest,
        meta: info.meta,
        source: info.source,
        ports: info.ports,
        ...(info.params !== undefined ? { params: info.params } : {}),
        ...(info.metrics !== undefined ? { metrics: info.metrics } : {}),
        ...(info.buildError ? { buildError: info.buildError } : {}),
      };
      const wantPng = Boolean(args.includePreviewPng) || (typeof args.outPngPath === 'string' && args.outPngPath.trim().length > 0);
      if (!wantPng) return jsonResult(payload);
      try {
        const built = lib.build(forge, args.id, safeParams);
        const pngOpts = buildPngOpts({ ...args, showPorts: args.showPorts !== false });
        return buildPngResponse(payload, forge, built.report, Boolean(args.includePreviewPng), pngOpts, args.outPngPath);
      } catch (err) {
        return jsonResult({ ...payload, previewWarning: `Preview render failed: ${err?.message || String(err)}` });
      }
    });
  }

  if (name === 'save_component') {
    const forge = await getForge();
    const lib = getLibrary(args);
    return await withLibraryComponents(forge, args, async () => {
      const res = lib.saveComponent(forge, args.source, {
        scope: args.scope || 'project',
        draft: Boolean(args.draft),
      });
      const wantPng = res.saved && (Boolean(args.includePreviewPng) || (typeof args.outPngPath === 'string' && args.outPngPath.trim().length > 0));
      if (!wantPng) return jsonResult(res);
      try {
        const built = lib.build(forge, res.id, {});
        const pngOpts = buildPngOpts({ ...args, showPorts: args.showPorts !== false });
        return buildPngResponse(res, forge, built.report, Boolean(args.includePreviewPng), pngOpts, args.outPngPath);
      } catch (err) {
        return jsonResult({ ...res, previewWarning: `Saved, but default preview render failed: ${err?.message || String(err)}` });
      }
    });
  }

  if (name === 'save_preset') {
    const forge = await getForge();
    const lib = getLibrary(args);
    return await withLibraryComponents(forge, args, async () => {
      const res = lib.savePreset(forge, args.preset, {
        scope: args.scope || 'project',
        draft: Boolean(args.draft),
      });
      return jsonResult(res);
    });
  }

  if (name === 'build_component') {
    const forge = await getForge();
    const lib = getLibrary(args);
    return await withLibraryComponents(forge, args, async () => {
      const safeParams = args.params && typeof args.params === 'object' && !Array.isArray(args.params) ? args.params : {};
      const built = lib.build(forge, args.id, safeParams);
      const report = built.report;
      const json = serializeReport(report);
      const goals = hasGoals(args.goals) ? args.goals : null;
      let review = null;
      if (goals) {
        review = buildReview(report, goals);
        report.review = review;
        json.diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics.map((d) => ({ ...d })) : [];
        json.warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
        json.hints = Array.isArray(report.hints) ? [...report.hints] : [];
        json.review = review;
      }
      const component = report.component || built.instance.toJSON();
      const buildId = cacheEntry({ report, json, code: '', spec: null, goals, review, slice: null }, args.buildId, args.projectDir);
      const payload = { buildId, component, ...json };
      const pngOpts = buildPngOpts({ ...args, showPorts: args.showPorts !== false });
      return buildPngResponse(payload, forge, report, args.includeBlueprintPng !== false, pngOpts, args.outPngPath);
    });
  }

  throw new Error(`Unknown tool: ${name}`);
}

function sendJson(obj) { process.stdout.write(`${JSON.stringify(obj)}\n`); }
function sendResult(id, result) { sendJson({ jsonrpc: '2.0', id, result }); }
function sendError(id, code, message, data) {
  sendJson({ jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } });
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    sendError(null, -32600, 'Invalid Request');
    return;
  }
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  const id = hasId ? msg.id : null;
  const method = msg.method;
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
  if (!hasId) {
    if (method && method !== 'notifications/initialized') console.error(`[blood-forge-mcp] ignored notification: ${method}`);
    return;
  }
  if (typeof method !== 'string') {
    sendError(id, -32600, 'Invalid Request: missing method');
    return;
  }
  try {
    if (method === 'initialize') {
      sendResult(id, { protocolVersion: params.protocolVersion || DEFAULT_PROTOCOL_VERSION, capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: SERVER_INFO });
      return;
    }
    if (method === 'notifications/initialized') return;
    if (method === 'ping') { sendResult(id, {}); return; }
    if (method === 'resources/list') {
      sendResult(id, { resources: RESOURCES.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType })) });
      return;
    }
    if (method === 'resources/read') {
      const res = RESOURCES.find((r) => r.uri === params.uri);
      if (!res) { sendError(id, -32002, `Resource not found: ${String(params.uri ?? '')}`); return; }
      const text = res.dynamic ? res.dynamic() : readFileSync(resolve(ROOT, res.file), 'utf8');
      sendResult(id, { contents: [{ uri: res.uri, mimeType: res.mimeType, text }] });
      return;
    }
    if (method === 'prompts/list') { sendResult(id, { prompts: PROMPTS }); return; }
    if (method === 'prompts/get') {
      const pr = PROMPTS.find((p) => p.name === params.name);
      if (!pr) { sendError(id, -32602, `Unknown prompt: ${String(params.name ?? '')}`); return; }
      const goal = params.arguments?.goal || 'Design a watertight, structurally sound physical object';
      sendResult(id, {
        description: pr.description,
        messages: [{
          role: 'user',
          content: {
            type: 'text',
            text: `Use blood-forge v${PKG_VERSION} closed-loop workflow for: ${goal}\n1. Component Library First (search_components → reuse or invent → save_component / save_preset): call search_components() to reuse existing builtin/global/project components or COTS presets before inventing new geometry. Use inspect_component({ id, includePreviewPng: true }) to inspect live ports (showPorts defaults true). When inventing a reusable part, validate & persist via save_component({ source }) or save_preset({ preset }) (corner-fuzz verified automatically).\n2. Compose (Spec/Codemode + Measurable Goals): read blood-forge://builders.json (or get_docs({kind:"builders"})) and get_catalog() for exact MaterialId/SectionId/weld/bolt keys and human-unit schemas. Translate requirements into a declarative \`spec\` (or codemode script) plus measurable \`goals\` (e.g. minSafetyFactor, minBucklingSF, minJointSF, maxDeflectionMm, tongueWeightRange, maxSheets, maxSticks, maxWeightKg, maxMassG [solid], maxFilamentG [sliced], zeroInterference, zeroUndercuts, zeroShallowDraft, minDraftDeg, fitsSinglePrintPlate, zeroWarnings, zeroThinWalls, maxPrintTimeMin, maxCutWastePct, maxSheetWastePct, maxPlates, dxfClearance).\n3. Build & Review: call design({ spec, goals, buildId: "v1" }) (or build_and_verify for custom codemode JS, or build_component for a single part). Inspect \`review\` (\`readyToShip\`, \`status\`, \`goalChecks\`, \`failedGoals\`, \`recommendedViews\`, \`nextAction\`), plus warnings, interferences, and detachedParts. Call inspect_build({ buildId, section: "review" }) anytime, inspect_build({ buildId, section: "fea" }) for structural builds, inspect_build({ buildId, section: "slice" | "layer" }) for 2.5D print checks (also caches slice data for diffing), and visually check every entry in \`review.recommendedViews\` via inspect_build({ buildId, section: "view", ... }).\n4. Surgical Patch / Optimize: amend with patch_design({ buildId, newBuildId, patch }) using surgical helpers (addCutouts, updateCutouts, removeCutoutIndex, addParts, updateParts [deep-merges slicerMeta], removeParts, addMembers, updateMembers, removeMembers, addJoints, updateJoints, removeJoints, addLoads, updateLoads, removeLoads, removeNodes) — inherits \`goals\` automatically — OR run optimize_design({ buildId, lock, objective }) (inherits \`goals\`; PNG is opt-in to save tokens). Eject via inspect_build({ section: "codemode" }) if custom geometry is needed.\n5. Re-review until readyToShip: true: check \`review.readyToShip\`, \`review.goalsFlipped\`, and diff_builds({ beforeId, afterId }) (\`goalsFlipped\`, \`sliceDelta\`, \`slicerMetaDelta\`, \`feaConfigDelta\`). Repeat step 4 until \`readyToShip: true\` and recommended views/slices are verified.\n6. Export Shop Packet: call export_artifacts({ buildId, outDir, packet: true, dxf: true, kerf, toolRadius, dogbone, slicer: "all" }) to generate README_SHOP.md (with Goal Acceptance Review, weld grade, DXF toolpath, Sheet Gap, per-part slicer overrides), blueprints, DXF, STL, slicer-native 3MF, and report JSON.`,
          },
        }],
      });
      return;
    }
    if (method === 'tools/list') { sendResult(id, { tools: TOOLS }); return; }
    if (method === 'tools/call') {
      const toolName = params.name;
      if (typeof toolName !== 'string' || !toolName) {
        sendResult(id, { content: [{ type: 'text', text: JSON.stringify(serializeForgeError(new ForgeError('INPUT_INVALID_SPEC', 'Missing tool name'))) }], isError: true });
        return;
      }
      try {
        sendResult(id, await callTool(toolName, params.arguments));
      } catch (err) {
        sendResult(id, { content: [{ type: 'text', text: JSON.stringify(serializeForgeError(err)) }], isError: true });
      }
      return;
    }
    sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    sendError(id, -32603, err?.message || String(err));
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch (err) { sendError(null, -32700, `Parse error: ${err?.message || String(err)}`); return; }
  queue = queue.then(() => handleMessage(msg)).catch((err) => console.error('[blood-forge-mcp] unhandled error:', err));
});
rl.on('close', () => { queue.then(() => { process.exitCode = 0; }); });

// Zero-dependency stateless Streamable-HTTP MCP server handler for Cloudflare Workers.
// Supports MCP 2026-07-28 (`server/discover`) and 2025/2024 Streamable HTTP JSON-RPC 2.0.
// All computation executes in precompiled zero-import Blood WASM modules with zero mutable global request state.

const MAX_BODY_BYTES = 524288; // 512 KB
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED_PROTOCOL_VERSIONS = ['2026-07-28', '2025-06-18', '2025-03-26', '2024-11-05'];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'MCP-Protocol-Version',
};

function _wmBytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < u8.length; i += step) {
    bin += String.fromCharCode(...u8.subarray(i, Math.min(u8.length, i + step)));
  }
  return btoa(bin);
}

function _wmHasGoals(obj) {
  return Boolean(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length > 0);
}

function _wmStripSliceFns(s) {
  if (!s || typeof s !== 'object') return null;
  const { sliceLayer: _sl, toLayerSVG: _svg, toLayerPNG: _png, ...rest } = s;
  return rest;
}

function _wmSerializeReport(res) {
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
    feaSummary: res.fea?.ok ? res.fea.summary : null,
    feaHotspots: res.fea?.ok ? (res.fea.hotspots || []) : [],
    feaBuckling: res.feaBuckling ? { summary: res.feaBuckling.summary, hotspots: res.feaBuckling.hotspots } : null,
    feaJoints: res.feaJoints || null,
    feaEnvelopes: res.feaEnvelopes || null,
    feaWarnings: res.fea?.warnings || [],
    balance: res.balance || null,
    cutListSummary: res.cutList
      ? { stockLen: res.cutList.stockLen, kerf: res.cutList.kerf, sticksUsed: res.cutList.sticksUsed, wastePct: Number(res.cutList.wastePct.toFixed(2)) }
      : null,
    cutListSticks: res.cutList?.sticks || null,
    sheetNestSummary: res.sheetNest
      ? { sheetW: res.sheetNest.sheetW, sheetH: res.sheetNest.sheetH, kerf: res.sheetNest.kerf, margin: res.sheetNest.margin, sheetsUsed: res.sheetNest.sheetsUsed, wastePct: Number(res.sheetNest.wastePct.toFixed(2)) }
      : null,
    sheetNestSheets: res.sheetNest?.sheets || null,
    bom: res.bom || [],
    ...(res.poseSummary ? { poseSummary: res.poseSummary } : {}),
    diagnostics: res.diagnostics || [],
    warnings: res.warnings || [],
    hints: res.hints || [],
    ...(res.review ? { review: res.review } : {}),
  };
}

const _WM_SLICE_KEYS = ['layerHeightMm', 'nozzleWidthMm', 'wallLoops', 'infillPct', 'printSpeedMmS', 'autoOrient'];

const _WM_SLICE_SCHEMA_PROPS = {
  layerHeightMm: { type: 'number' },
  nozzleWidthMm: { type: 'number' },
  wallLoops: { type: 'number' },
  infillPct: { type: 'number' },
  printSpeedMmS: { type: 'number' },
  autoOrient: { type: 'boolean' },
};

function _wmExtractSliceOpts(args) {
  const sOpts = {};
  for (const k of _WM_SLICE_KEYS) {
    if (args[k] !== undefined) sOpts[k] = args[k];
  }
  return sOpts;
}

function _wmEvalOpts(args) {
  const sliceOpts = _wmExtractSliceOpts(args);
  return Object.keys(sliceOpts).length > 0 ? { sliceOpts } : {};
}

function _wmUnitOpts(args) {
  const opts = {};
  if (args.units !== undefined) opts.units = args.units;
  if (args.fractionDenom !== undefined) opts.fractionDenom = args.fractionDenom;
  return opts;
}

function _wmThemeUnitOpts(args) {
  const opts = _wmUnitOpts(args);
  if (args.theme) opts.theme = args.theme;
  return opts;
}

function _wmAttachSliceSummary(report, json) {
  const rawSlice = (report?.sliceSummary && typeof report.sliceSummary === 'object')
    ? report.sliceSummary
    : ((report?.slice && typeof report.slice === 'object') ? report.slice : null);
  if (rawSlice) {
    json.slice = _wmStripSliceFns(rawSlice);
  }
}

function _wmBuildPngOpts(args, defaultView = undefined, defaultDetail = 'high') {
  const opts = {};
  const hasOrbit = args.yawDeg !== undefined || args.pitchDeg !== undefined;
  if (args.view !== undefined) opts.view = args.view;
  else if (defaultView !== undefined && !hasOrbit) opts.view = defaultView;
  if (args.colorBy !== undefined) opts.colorBy = args.colorBy;
  if (args.edges !== undefined) opts.edges = args.edges;
  opts.detail = args.detail !== undefined ? args.detail : defaultDetail;
  if (args.width !== undefined) opts.width = args.width;
  if (args.height !== undefined) opts.height = args.height;
  if (args.yawDeg !== undefined) opts.yawDeg = args.yawDeg;
  if (args.pitchDeg !== undefined) opts.pitchDeg = args.pitchDeg;
  if (args.sectionY !== undefined) opts.sectionY = args.sectionY;
  if (args.sectionPct !== undefined) opts.sectionPct = args.sectionPct;
  if (args.explodePct !== undefined) opts.explodePct = args.explodePct;
  if (args.callouts !== undefined) opts.callouts = Boolean(args.callouts);
  if (args.units !== undefined) opts.units = args.units;
  if (args.fractionDenom !== undefined) opts.fractionDenom = args.fractionDenom;
  if (args.pose !== undefined) opts.pose = args.pose;
  if (args.theme === 'dark' || args.theme === 'light') opts.theme = args.theme;
  return opts;
}

function _wmTextResult(text) {
  return { content: [{ type: 'text', text }] };
}

function _wmJsonResult(val) {
  return _wmTextResult(JSON.stringify(val));
}

function _wmJsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS, ...extraHeaders },
  });
}

function _wmTools({ defaultIncludeBlueprintPng = true, defaultDetail = 'high', workerFreeTier = false } = {}) {
  return [
    {
      name: 'get_catalog',
      description: 'Return blood-forge units, materials, structural sections, weld grades, bolt grades, and standard fasteners.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'get_docs',
      description: 'Return blood-forge docs (llms, skill, types, or builders JSON schema).',
      inputSchema: {
        type: 'object',
        properties: { kind: { type: 'string', enum: ['llms', 'skill', 'types', 'builders'], default: 'llms' } },
        additionalProperties: false,
      },
    },
    {
      name: 'design',
      description: 'Stateless build from a declarative human-unit JSON spec (enclosure, workbench, trailer, planter, fountain, frame, assembly). Returns report JSON + optional blueprint PNG.',
      inputSchema: {
        type: 'object',
        properties: {
          spec: { type: 'object', additionalProperties: true },
          goals: { type: 'object', additionalProperties: true },
          includeBlueprintPng: { type: 'boolean', default: defaultIncludeBlueprintPng },
          view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'] },
          colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
          edges: { type: 'boolean', default: true },
          detail: { type: 'string', enum: ['fast', 'high'], default: defaultDetail },
          sectionPct: { type: 'number' },
          explodePct: { type: 'number' },
          callouts: { type: 'boolean' },
          units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
          fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
          pose: { type: 'string' },
          ..._WM_SLICE_SCHEMA_PROPS,
        },
        required: ['spec'],
        additionalProperties: false,
      },
    },
    {
      name: 'patch_design',
      description: 'Apply a surgical patch to an inline spec, rebuild, optionally evaluate goals, and return report + semantic diff + optional blueprint PNG.',
      inputSchema: {
        type: 'object',
        properties: {
          spec: { type: 'object', additionalProperties: true },
          patch: { type: 'object', additionalProperties: true },
          beforeReport: { type: 'object', additionalProperties: true },
          goals: { type: 'object', additionalProperties: true },
          includeBlueprintPng: { type: 'boolean', default: defaultIncludeBlueprintPng },
          view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'] },
          colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
          edges: { type: 'boolean', default: true },
          detail: { type: 'string', enum: ['fast', 'high'], default: defaultDetail },
          sectionPct: { type: 'number' },
          explodePct: { type: 'number' },
          callouts: { type: 'boolean' },
          units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
          fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
          pose: { type: 'string' },
          ..._WM_SLICE_SCHEMA_PROPS,
        },
        required: ['spec', 'patch'],
        additionalProperties: false,
      },
    },
    {
      name: 'optimize_design',
      description: 'Run the goal-driven WASM constraint auto-solver against an inline declarative spec.',
      inputSchema: {
        type: 'object',
        properties: {
          spec: { type: 'object', additionalProperties: true },
          goals: { type: 'object', additionalProperties: true },
          objective: { type: 'string', default: 'mass' },
          direction: { type: 'string', enum: ['min', 'max'] },
          search: { type: 'object', additionalProperties: true },
          lock: { type: 'array', items: { type: 'string' } },
          title: { type: 'string' },
          maxEvaluations: { type: 'number', default: workerFreeTier ? 24 : 80 },
          includeBlueprintPng: { type: 'boolean', default: defaultIncludeBlueprintPng },
          view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'] },
          colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
          edges: { type: 'boolean', default: true },
          detail: { type: 'string', enum: ['fast', 'high'], default: defaultDetail },
          sectionPct: { type: 'number' },
          explodePct: { type: 'number' },
          callouts: { type: 'boolean' },
          ..._WM_SLICE_SCHEMA_PROPS,
        },
        required: ['spec'],
        additionalProperties: false,
      },
    },
    {
      name: 'inspect_spec',
      description: 'Inspect a declarative spec: summary, review, part, fea, cutlist (json or svg), sheetnest (json or svg), bom, codemode, shopMarkdown, view PNG, slice, or layer.',
      inputSchema: {
        type: 'object',
        properties: {
          spec: { type: 'object', additionalProperties: true },
          section: { type: 'string', enum: ['summary', 'review', 'part', 'fea', 'cutlist', 'sheetnest', 'bom', 'codemode', 'shopMarkdown', 'view', 'slice', 'layer'], default: 'summary' },
          goals: { type: 'object', additionalProperties: true },
          partName: { type: 'string' },
          view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back', 'pose_compare'] },
          colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
          yawDeg: { type: 'number' },
          pitchDeg: { type: 'number' },
          sectionPct: { type: 'number' },
          sectionY: { type: 'number' },
          explodePct: { type: 'number' },
          callouts: { type: 'boolean' },
          units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
          fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
          pose: { type: 'string' },
          poseA: { type: 'string' },
          poseB: { type: 'string' },
          edges: { type: 'boolean', default: true },
          detail: { type: 'string', enum: ['fast', 'high'], default: defaultDetail },
          width: { type: 'number' },
          height: { type: 'number' },
          ..._WM_SLICE_SCHEMA_PROPS,
          layerIndex: { type: 'number' },
          layerPct: { type: 'number' },
          layerY: { type: 'number' },
          format: { type: 'string', enum: ['png', 'svg', 'json'] },
          theme: { type: 'string', enum: ['dark', 'light'] },
        },
        required: ['spec'],
        additionalProperties: false,
      },
    },
    {
      name: 'diff_builds',
      description: 'Compute a semantic diff between two inline reports or two declarative specs.',
      inputSchema: {
        type: 'object',
        properties: {
          beforeReport: { type: 'object', additionalProperties: true },
          afterReport: { type: 'object', additionalProperties: true },
          beforeSpec: { type: 'object', additionalProperties: true },
          afterSpec: { type: 'object', additionalProperties: true },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'export_inline',
      description: 'Generate inline fabrication outputs from a declarative spec (shopMarkdown, blueprintSvg, blueprintPng, feaPng, overhangPng, isoPng, explodedPng, poseComparePng, cutListSvg, sheetNestSvg, dxf, codemode, stl, threeMf, glb, sceneManifest, reportJson). Binaries are base64.',
      inputSchema: {
        type: 'object',
        properties: {
          spec: { type: 'object', additionalProperties: true },
          goals: { type: 'object', additionalProperties: true },
          ..._WM_SLICE_SCHEMA_PROPS,
          shopMarkdown: { type: 'boolean' },
          blueprintSvg: { type: 'boolean' },
          blueprintPng: { type: 'boolean' },
          feaPng: { type: 'boolean' },
          overhangPng: { type: 'boolean' },
          isoPng: { type: 'boolean' },
          explodedPng: { type: 'boolean' },
          poseComparePng: { type: 'boolean' },
          cutListSvg: { type: 'boolean' },
          sheetNestSvg: { type: 'boolean' },
          dxf: { type: 'boolean' },
          codemode: { type: 'boolean' },
          stl: { type: 'boolean' },
          threeMf: { type: 'boolean' },
          glb: { type: 'boolean' },
          sceneManifest: { type: 'boolean' },
          includeProxies: { type: 'boolean' },
          reportJson: { type: 'boolean' },
          slicer: { type: 'string', enum: ['all', 'bambu', 'prusa', 'orca', 'core'] },
          kerf: { type: 'number' },
          toolRadius: { type: 'number' },
          dogbone: { type: 'string', enum: ['none', 'dogbone', 'tbone_x', 'tbone_y'] },
          dxfUnits: { type: 'string', enum: ['mm', 'in'] },
          colorBy: { type: 'string', enum: ['material', 'fea', 'overhang', 'mold_draft', 'part'] },
          theme: { type: 'string', enum: ['dark', 'light'] },
          view: { type: 'string', enum: ['all', 'top', 'bottom', 'front', 'back', 'left', 'right', 'iso', 'iso_back'] },
          explodePct: { type: 'number' },
          callouts: { type: 'boolean' },
          units: { type: 'string', enum: ['mm', 'in_frac', 'both'] },
          fractionDenom: { type: 'number', enum: [8, 16, 32, 64] },
          pose: { type: 'string' },
          poseA: { type: 'string' },
          poseB: { type: 'string' },
          detail: { type: 'string', enum: ['fast', 'high'] },
          width: { type: 'number' },
          height: { type: 'number' },
        },
        required: ['spec'],
        additionalProperties: false,
      },
    },
  ];
}

export function createMcpWorkerHandler({
  sdk,
  polyWasm,
  stiffWasm,
  renderWasm,
  docs = {},
  version = '0.18.0',
  defaultIncludeBlueprintPng = true,
  defaultDetail = 'high',
  workerFreeTier = false,
}) {
  const {
    createForge,
    Catalog,
    BUILDER_SCHEMAS,
    buildReview,
    checkDxfClearance,
    diffReports,
    export3MF,
    exportGLB,
    buildSceneManifest,
    patchSpec,
    renderBlueprintSVG,
    renderCutListSVG,
    renderShopMarkdown,
    serializeForgeError: sdkSerializeForgeError,
  } = sdk;
  const _wmSerializeError = typeof sdkSerializeForgeError === 'function'
    ? sdkSerializeForgeError
    : ((err) => ({ ok: false, error: err?.message || String(err), code: err?.code || 'RUNTIME_ERROR', severity: 'input_error', domain: err?.domain || 'runtime' }));

  const serverInfo = { name: 'blood-forge', version };
  const tools = _wmTools({ defaultIncludeBlueprintPng, defaultDetail, workerFreeTier });
  const resources = [
    { uri: 'blood-forge://llms.txt', name: 'llms.txt', description: 'blood-forge agent reference', mimeType: 'text/plain', getText: () => docs.llms || '' },
    { uri: 'blood-forge://SKILL.md', name: 'SKILL.md', description: 'blood-forge workflow skill', mimeType: 'text/markdown', getText: () => docs.skill || '' },
    { uri: 'blood-forge://types.d.ts', name: 'types.d.ts', description: 'blood-forge TypeScript declarations', mimeType: 'text/typescript', getText: () => docs.types || '' },
    { uri: 'blood-forge://builders.json', name: 'builders.json', description: 'Declarative builder schemas', mimeType: 'application/json', getText: () => JSON.stringify(BUILDER_SCHEMAS) },
  ];
  const prompts = [
    {
      name: 'design-physical-object',
      description: `Closed-loop blood-forge v${version} workflow over stateless remote Streamable-HTTP MCP.`,
      arguments: [{ name: 'goal', description: 'Physical object to build and requirements.', required: true }],
    },
  ];

  let cachedForgePromise = null;
  const getForge = () => {
    if (!cachedForgePromise) {
      cachedForgePromise = createForge({ polyWasm, stiffWasm, renderWasm }).catch((err) => {
        cachedForgePromise = null;
        throw err;
      });
    }
    return cachedForgePromise;
  };

  async function callTool(name, rawArgs) {
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    if (args.goals !== undefined && (!args.goals || typeof args.goals !== 'object' || Array.isArray(args.goals))) {
      throw new Error('Goals must be a plain object.');
    }
    if (name === 'get_catalog') {
      const forge = await getForge();
      const sections = {};
      for (const [k, v] of Object.entries(Catalog.sections)) {
        if (k !== 'customRect') sections[k] = v;
      }
      return _wmJsonResult({
        version: forge.version,
        versions: forge.versions,
        units: { length: 'mm', force: 'N', stress: 'MPa', mass: 'kg', density: 'kg/mm^3', axes: 'right-handed Y-up (+Y vertical)' },
        materials: Catalog.materials,
        sections,
        welds: Catalog.welds,
        bolts: Catalog.bolts,
        fasteners: Catalog.fasteners,
        customSectionHelper: 'Catalog.sections.customRect(b, h, wallThickness) // t=0 for solid',
      });
    }
    if (name === 'get_docs') {
      const unknownKeys = Object.keys(args).filter((k) => k !== 'kind');
      if (unknownKeys.length > 0) {
        throw new Error(`Unknown argument(s) [${unknownKeys.join(', ')}] for get_docs. Expected: kind ("llms" | "skill" | "types" | "builders").`);
      }
      const kind = args.kind ?? 'llms';
      if (kind === 'builders') return _wmJsonResult(BUILDER_SCHEMAS);
      if (kind === 'llms') return _wmTextResult(docs.llms || '');
      if (kind === 'skill') return _wmTextResult(docs.skill || '');
      if (kind === 'types') return _wmTextResult(docs.types || '');
      throw new Error(`Invalid doc kind "${kind}". Expected one of: llms, skill, types, builders.`);
    }
    if (name === 'design') {
      const forge = await getForge();
      const report = forge.design(args.spec);
      const json = _wmSerializeReport(report);
      if (_wmHasGoals(args.goals)) {
        const evalOpts = _wmEvalOpts(args);
        const review = buildReview(report, args.goals, null, evalOpts);
        report.review = review;
        json.diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics.map((d) => ({ ...d })) : [];
        json.warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
        json.hints = Array.isArray(report.hints) ? [...report.hints] : [];
        json.review = review;
        _wmAttachSliceSummary(report, json);
      }
      const content = [{ type: 'text', text: JSON.stringify(json) }];
      const incPng = args.includeBlueprintPng !== undefined ? Boolean(args.includeBlueprintPng) : defaultIncludeBlueprintPng;
      if (incPng) {
        const png = forge.renderBlueprintPNG(report, _wmBuildPngOpts(args, undefined, defaultDetail));
        content.push({ type: 'image', data: _wmBytesToBase64(png), mimeType: 'image/png' });
      }
      return { content };
    }
    if (name === 'patch_design') {
      const forge = await getForge();
      const evalOpts = _wmEvalOpts(args);
      const hasBeforeReport = Boolean(args.beforeReport && typeof args.beforeReport === 'object' && !Array.isArray(args.beforeReport));
      const prevReport = hasBeforeReport ? null : forge.design(args.spec);
      const prevJson = hasBeforeReport ? { ...args.beforeReport } : _wmSerializeReport(prevReport);
      const nextSpec = patchSpec(args.spec, args.patch || {});
      const patchSummary = nextSpec.__patchSummary || null;
      const report = forge.design(nextSpec);
      const json = _wmSerializeReport(report);
      let prevReview = hasBeforeReport ? (prevJson.review || null) : null;
      const goals = args.goals ?? prevReview?.goals;
      if (_wmHasGoals(goals) || prevReview) {
        if (!prevReview && prevReport) {
          prevReview = buildReview(prevReport, goals, null, evalOpts);
          _wmAttachSliceSummary(prevReport, prevJson);
        }
        const review = buildReview(report, goals, prevReview, evalOpts);
        report.review = review;
        json.diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics.map((d) => ({ ...d })) : [];
        json.warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
        json.hints = Array.isArray(report.hints) ? [...report.hints] : [];
        json.review = review;
        _wmAttachSliceSummary(report, json);
      }
      const diff = diffReports(prevReview && !prevJson.review ? { ...prevJson, review: prevReview } : prevJson, json);
      const content = [{ type: 'text', text: JSON.stringify({ ...json, spec: report.spec, diff, ...(patchSummary ? { patchSummary } : {}) }) }];
      const incPng = args.includeBlueprintPng !== undefined ? Boolean(args.includeBlueprintPng) : defaultIncludeBlueprintPng;
      if (incPng) {
        const png = forge.renderBlueprintPNG(report, _wmBuildPngOpts(args, undefined, defaultDetail));
        content.push({ type: 'image', data: _wmBytesToBase64(png), mimeType: 'image/png' });
      }
      return { content };
    }
    if (name === 'optimize_design') {
      const forge = await getForge();
      const goals = _wmHasGoals(args.goals) ? args.goals : {};
      const evalOpts = _wmEvalOpts(args);
      const kind = String(args.spec?.kind || '').toLowerCase();
      let defaultMaxEval = 80;
      let hardMaxEval = 120;
      if (workerFreeTier) {
        const isHeavyCsg = kind === 'enclosure' || kind === 'assembly' || kind === 'fountain';
        defaultMaxEval = isHeavyCsg ? 12 : 32;
        hardMaxEval = isHeavyCsg ? 20 : 48;
      }
      const reqMaxEval = args.maxEvaluations !== undefined ? Number(args.maxEvaluations) : defaultMaxEval;
      const effMaxEval = Number.isFinite(reqMaxEval) && reqMaxEval > 0
        ? Math.min(hardMaxEval, Math.max(1, Math.round(reqMaxEval)))
        : defaultMaxEval;
      const cappedByWorker = Number.isFinite(reqMaxEval) && reqMaxEval > hardMaxEval;
      const opt = await forge.optimize(args.spec, {
        constraints: goals,
        objective: args.objective || 'mass',
        direction: args.direction,
        search: args.search,
        lock: args.lock,
        title: args.title,
        maxEvaluations: effMaxEval,
      }, evalOpts);
      const optWarnings = Array.isArray(opt.warnings) ? [...opt.warnings] : [];
      if (cappedByWorker) {
        optWarnings.push(
          workerFreeTier
            ? `Hosted free-tier Worker capped optimization at ${effMaxEval} evaluations to stay within free limits; run locally via npx blood-forge for exhaustive sweeps.`
            : `Server capped optimization at ${effMaxEval} evaluations (hard limit ${hardMaxEval}).`,
        );
      }
      const report = opt.bestReport;
      const json = _wmSerializeReport(report);
      let review = null;
      if (_wmHasGoals(goals)) {
        review = buildReview(report, goals, null, evalOpts);
        report.review = review;
        json.diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics.map((d) => ({ ...d })) : [];
        json.warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
        json.hints = Array.isArray(report.hints) ? [...report.hints] : [];
        json.review = review;
      }
      _wmAttachSliceSummary(report, json);
      const content = [{
        type: 'text',
        text: JSON.stringify({
          ok: opt.ok,
          metAllConstraints: opt.metAllConstraints,
          iterations: opt.iterations,
          elapsedMs: opt.elapsedMs,
          sweepStats: opt.sweepStats,
          searchBudget: opt.searchBudget,
          searchFailures: opt.searchFailures,
          objective: opt.objective,
          direction: opt.direction,
          score: opt.score,
          explanation: opt.explanation,
          constraintChecks: opt.constraintChecks,
          bestParams: opt.bestParams,
          changedParams: opt.changedParams,
          warnings: optWarnings,
          bestSpec: opt.bestSpec,
          diffFromStart: opt.diffFromStart,
          topCandidates: opt.topCandidates,
          ...(review ? { review } : {}),
          report: json,
        }),
      }];
      const incPng = args.includeBlueprintPng !== undefined ? Boolean(args.includeBlueprintPng) : defaultIncludeBlueprintPng;
      if (incPng) {
        const png = forge.renderBlueprintPNG(report, _wmBuildPngOpts(args, undefined, defaultDetail));
        content.push({ type: 'image', data: _wmBytesToBase64(png), mimeType: 'image/png' });
      }
      return { content };
    }
    if (name === 'inspect_spec') {
      const forge = await getForge();
      const report = forge.design(args.spec);
      const json = _wmSerializeReport(report);
      const sec = args.section || 'summary';
      if (sec === 'summary') return _wmJsonResult(json);
      if (sec === 'review') {
        const evalOpts = _wmEvalOpts(args);
        return _wmJsonResult(buildReview(report, _wmHasGoals(args.goals) ? args.goals : null, null, evalOpts));
      }
      if (sec === 'part') {
        const part = (json.partsSummary || []).find((p) => p.name === args.partName);
        if (!part) throw new Error(`Part "${args.partName}" not found.`);
        const hits = (json.interferences || []).filter((it) => it.partA === args.partName || it.partB === args.partName);
        return _wmJsonResult({ part, interferences: hits });
      }
      if (sec === 'fea') return _wmJsonResult({ ok: json.feaOk, summary: json.feaSummary, hotspots: json.feaHotspots, buckling: json.feaBuckling, joints: json.feaJoints, envelopes: json.feaEnvelopes, warnings: json.feaWarnings });
      if (sec === 'cutlist') {
        if (args.format === 'svg') {
          const clOpts = _wmThemeUnitOpts(args);
          return _wmTextResult(typeof report.toCutListSVG === 'function' ? report.toCutListSVG(clOpts) : renderCutListSVG(report, clOpts));
        }
        return _wmJsonResult({ summary: json.cutListSummary, sticks: json.cutListSticks, ...(json.cutListsBySection ? { bySection: json.cutListsBySection } : {}) });
      }
      if (sec === 'sheetnest') {
        if (args.format === 'svg' && report.sheetNest) {
          const snOpts = _wmThemeUnitOpts(args);
          return _wmTextResult(typeof report.toSheetNestSVG === 'function' ? report.toSheetNestSVG(snOpts) : forge.renderSheetNestSVG(report.sheetNest, snOpts));
        }
        return _wmJsonResult({ summary: json.sheetNestSummary, sheets: json.sheetNestSheets });
      }
      if (sec === 'bom') return _wmJsonResult({ bom: json.bom });
      if (sec === 'codemode') return _wmTextResult(typeof report.toCodemode === 'function' ? report.toCodemode() : '// Unavailable');
      if (sec === 'shopMarkdown') {
        const mdOpts = _wmUnitOpts(args);
        return _wmTextResult(typeof report.toShopMarkdown === 'function' ? report.toShopMarkdown(mdOpts) : renderShopMarkdown(report, report.spec, mdOpts));
      }
      if (sec === 'view') {
        if (String(args.view || '').toLowerCase() === 'pose_compare') {
          const pcOpts = _wmBuildPngOpts(args, 'iso', defaultDetail);
          delete pcOpts.view;
          if (args.poseA !== undefined) pcOpts.poseA = args.poseA;
          if (args.poseB !== undefined) pcOpts.poseB = args.poseB;
          const png = forge.renderPoseComparePNG(report, pcOpts);
          return { content: [{ type: 'image', data: _wmBytesToBase64(png), mimeType: 'image/png' }] };
        }
        const png = forge.renderBlueprintPNG(report, _wmBuildPngOpts(args, 'iso', defaultDetail));
        return { content: [{ type: 'image', data: _wmBytesToBase64(png), mimeType: 'image/png' }] };
      }
      if (sec === 'slice' || sec === 'layer') {
        const sOpts = {};
        for (const k of ['layerHeightMm', 'nozzleWidthMm', 'wallLoops', 'infillPct', 'printSpeedMmS', 'layerIndex', 'layerPct', 'layerY', 'autoOrient', 'partName', 'width', 'height']) {
          if (args[k] !== undefined) sOpts[k] = args[k];
        }
        if (sec === 'slice' && args.autoOrient === undefined) {
          sOpts.autoOrient = true;
        }
        const sr = typeof report.slice === 'function' ? report.slice(sOpts) : forge.slice(report, sOpts);
        if (sec === 'slice') {
          const content = [{ type: 'text', text: JSON.stringify(_wmStripSliceFns(sr)) }];
          if (args.format !== 'json') {
            const png = sr.toLayerPNG(sOpts);
            if (png?.byteLength) content.push({ type: 'image', data: _wmBytesToBase64(png), mimeType: 'image/png' });
          }
          return { content };
        }
        const ld = sr.sliceLayer(sOpts);
        if (!ld) throw new Error('No printable geometry available for layer slicing.');
        if (args.format === 'svg') return _wmTextResult(ld.toSVG(sOpts));
        const { toSVG: _s, toPNG: _p, rings: _r, segments: _sg, ...stats } = ld;
        const content = [{ type: 'text', text: JSON.stringify(stats) }];
        if (args.format !== 'json') {
          const png = ld.toPNG(sOpts);
          if (png?.byteLength) content.push({ type: 'image', data: _wmBytesToBase64(png), mimeType: 'image/png' });
        }
        return { content };
      }
      throw new Error(`Unknown inspect_spec section "${sec}".`);
    }
    if (name === 'diff_builds') {
      const forge = (args.beforeSpec || args.afterSpec) ? await getForge() : null;
      const before = args.beforeReport ?? (args.beforeSpec ? _wmSerializeReport(forge.design(args.beforeSpec)) : null);
      const after = args.afterReport ?? (args.afterSpec ? _wmSerializeReport(forge.design(args.afterSpec)) : null);
      if (!before || !after) throw new Error('Provide beforeReport/afterReport or beforeSpec/afterSpec.');
      return _wmJsonResult(diffReports(before, after));
    }
    if (name === 'export_inline') {
      const forge = await getForge();
      const report = forge.design(args.spec);
      const out = { ok: report.ok, artifacts: {} };
      const pngOpts = _wmBuildPngOpts(args, undefined, defaultDetail);
      const svgOpts = { ...pngOpts };
      delete svgOpts.view;
      const unitOpts = _wmUnitOpts(args);
      const themeOpts = _wmThemeUnitOpts(args);
      const dxfOpts = {};
      if (args.kerf !== undefined) dxfOpts.kerf = args.kerf;
      if (args.toolRadius !== undefined) dxfOpts.toolRadius = args.toolRadius;
      if (args.dogbone !== undefined) dxfOpts.dogbone = args.dogbone;
      if (args.dxfUnits !== undefined) dxfOpts.dxfUnits = args.dxfUnits;
      if (args.dxf && report.sheetNest && Number(dxfOpts.toolRadius) > 0) {
        const clr = checkDxfClearance(report.sheetNest, dxfOpts);
        if (!clr.ok && clr.warning) out.warnings = [clr.warning];
      }
      if (_wmHasGoals(args.goals)) {
        if (out.warnings) report.warnings = [...new Set([...(report.warnings || []), ...out.warnings])];
        out.review = report.review = buildReview(report, args.goals, null, { ..._wmEvalOpts(args), dxfOpts });
      }
      if (args.reportJson) {
        out.artifacts.reportJson = _wmSerializeReport(report);
        if (report.sliceSummary) out.artifacts.reportJson.slice = _wmStripSliceFns(report.sliceSummary);
      }
      if (args.shopMarkdown) out.artifacts.shopMarkdown = typeof report.toShopMarkdown === 'function' ? report.toShopMarkdown(unitOpts) : renderShopMarkdown(report, report.spec, unitOpts);
      if (args.codemode && typeof report.toCodemode === 'function') out.artifacts.codemode = report.toCodemode();
      if (args.blueprintSvg) out.artifacts.blueprintSvg = typeof report.toBlueprintSVG === 'function' ? report.toBlueprintSVG(svgOpts) : renderBlueprintSVG(report, svgOpts);
      if (args.blueprintPng) out.artifacts.blueprintPngBase64 = _wmBytesToBase64(forge.renderBlueprintPNG(report, pngOpts));
      if (args.feaPng && report.fea?.ok) {
        const feaOpts = {
          ...pngOpts,
          view: 'all',
          colorBy: 'fea',
          detail: args.detail || (workerFreeTier ? 'fast' : defaultDetail),
          ...(workerFreeTier && args.width === undefined && args.height === undefined ? { width: 960, height: 640 } : {}),
        };
        out.artifacts.feaPngBase64 = _wmBytesToBase64(forge.renderBlueprintPNG(report, feaOpts));
      }
      if (args.overhangPng) {
        const ovOpts = {
          ...pngOpts,
          view: 'all',
          colorBy: 'overhang',
          detail: args.detail || (workerFreeTier ? 'fast' : defaultDetail),
          ...(workerFreeTier && args.width === undefined && args.height === undefined ? { width: 960, height: 640 } : {}),
        };
        out.artifacts.overhangPngBase64 = _wmBytesToBase64(forge.renderBlueprintPNG(report, ovOpts));
      }
      if (args.isoPng) {
        const isoOpts = {
          ...pngOpts,
          view: 'iso',
          colorBy: 'material',
          detail: args.detail || (workerFreeTier ? 'fast' : defaultDetail),
          ...(workerFreeTier && args.width === undefined && args.height === undefined ? { width: 960, height: 640 } : {}),
        };
        delete isoOpts.explodePct;
        delete isoOpts.explode;
        delete isoOpts.sectionPct;
        delete isoOpts.sectionY;
        delete isoOpts.yawDeg;
        delete isoOpts.pitchDeg;
        delete isoOpts.callouts;
        delete isoOpts.pose;
        out.artifacts.isoPngBase64 = _wmBytesToBase64(forge.renderBlueprintPNG(report, isoOpts));
      }
      if (args.explodedPng) {
        const expOpts = {
          ...pngOpts,
          view: 'iso',
          explodePct: args.explodePct !== undefined ? args.explodePct : 35,
          callouts: args.callouts !== undefined ? Boolean(args.callouts) : true,
          colorBy: 'material',
          detail: args.detail || (workerFreeTier ? 'fast' : defaultDetail),
          ...(workerFreeTier && args.width === undefined && args.height === undefined ? { width: 960, height: 640 } : {}),
        };
        delete expOpts.sectionPct;
        delete expOpts.sectionY;
        delete expOpts.pose;
        delete expOpts.explode;
        out.artifacts.explodedPngBase64 = _wmBytesToBase64(forge.renderBlueprintPNG(report, expOpts));
      }
      if (args.poseComparePng && report.poses && typeof report.poses === 'object' && Object.keys(report.poses).length > 0) {
        const pcOpts = {
          units: args.units,
          fractionDenom: args.fractionDenom,
          detail: args.detail || (workerFreeTier ? 'fast' : defaultDetail),
          colorBy: args.colorBy || 'material',
          ...(args.poseA !== undefined ? { poseA: args.poseA } : {}),
          ...(args.poseB !== undefined ? { poseB: args.poseB } : {}),
          ...(args.width !== undefined ? { width: args.width } : {}),
          ...(args.height !== undefined ? { height: args.height } : {}),
        };
        out.artifacts.poseComparePngBase64 = _wmBytesToBase64(forge.renderPoseComparePNG(report, pcOpts));
      }
      if (args.cutListSvg && report.cutList?.sticks?.length > 0) out.artifacts.cutListSvg = typeof report.toCutListSVG === 'function' ? report.toCutListSVG(themeOpts) : renderCutListSVG(report, themeOpts);
      if (args.sheetNestSvg && report.sheetNest) out.artifacts.sheetNestSvg = typeof report.toSheetNestSVG === 'function' ? report.toSheetNestSVG(themeOpts) : forge.renderSheetNestSVG(report.sheetNest, themeOpts);
      if (args.dxf && typeof report.toDXF === 'function') out.artifacts.dxf = report.toDXF(dxfOpts);
      if (args.stl && typeof report.toSTL === 'function') out.artifacts.stlBase64 = _wmBytesToBase64(report.toSTL());
      if (args.threeMf) {
        const mfOpts = {
          ...(args.slicer ? { slicer: args.slicer } : {}),
          ...(args.wallLoops !== undefined ? { defaultWallLoops: args.wallLoops } : {}),
          ...(args.infillPct !== undefined ? { defaultInfillPct: args.infillPct } : {}),
        };
        const mf = typeof report.to3MF === 'function' ? report.to3MF(mfOpts) : export3MF(report.exportParts || [], mfOpts ? { title: report.title, ...mfOpts } : report.title);
        out.artifacts.threeMfBase64 = _wmBytesToBase64(mf);
      }
      if (args.glb || args.sceneManifest) {
        const glbOpts = {
          title: report.title,
          ...(args.includeProxies ? { includeProxies: true } : {}),
          ...(args.pose ? { pose: args.pose } : {}),
        };
        const glbBytes = typeof report.toGLB === 'function' ? report.toGLB(glbOpts) : exportGLB(report, glbOpts);
        if (args.glb) {
          out.artifacts.glbBase64 = _wmBytesToBase64(glbBytes);
        }
        if (args.sceneManifest) {
          const manifestOpts = {
            ...glbOpts,
            glbBytes,
            glbPath: 'model.glb',
            reportPath: 'report.json',
            ...(args.units ? { units: args.units } : {}),
            ...(args.fractionDenom !== undefined ? { fractionDenom: args.fractionDenom } : {}),
            artifacts: {
              cut_list_svg: out.artifacts.cutListSvg ? 'cut-list.svg' : null,
              sheet_nest_svg: out.artifacts.sheetNestSvg ? 'sheet-nest.svg' : null,
              shop_md: out.artifacts.shopMarkdown ? 'README_SHOP.md' : null,
              threemf: out.artifacts.threeMfBase64 ? 'model.3mf' : null,
              dxf: out.artifacts.dxf ? 'model.dxf' : null,
            },
          };
          out.artifacts.sceneManifest = typeof report.toSceneManifest === 'function'
            ? report.toSceneManifest(manifestOpts)
            : buildSceneManifest(report, manifestOpts);
        }
      }
      return _wmJsonResult(out);
    }
    throw new Error(`Unknown tool: ${name}`);
  }

  async function handleRpcMessage(msg, fallbackProto = DEFAULT_PROTOCOL_VERSION) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return { response: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }, proto: fallbackProto };
    }
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    const id = hasId ? msg.id : null;
    const method = msg.method;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
    const reqProto = typeof params.protocolVersion === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(params.protocolVersion)
      ? params.protocolVersion
      : fallbackProto;
    if (!hasId) return { response: null, proto: reqProto };
    if (typeof method !== 'string') {
      return { response: { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request: missing method' } }, proto: reqProto };
    }
    try {
      if (method === 'initialize') {
        return {
          response: { jsonrpc: '2.0', id, result: { protocolVersion: reqProto, capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo } },
          proto: reqProto,
        };
      }
      if (method === 'server/discover') {
        return {
          response: {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2026-07-28',
              serverInfo,
              capabilities: { tools: {}, resources: {}, prompts: {} },
              tools,
              resources: resources.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType })),
              prompts,
            },
          },
          proto: '2026-07-28',
        };
      }
      if (method === 'ping') return { response: { jsonrpc: '2.0', id, result: {} }, proto: reqProto };
      if (method === 'resources/list') {
        return { response: { jsonrpc: '2.0', id, result: { resources: resources.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType })) } }, proto: reqProto };
      }
      if (method === 'resources/read') {
        const res = resources.find((r) => r.uri === params.uri);
        if (!res) return { response: { jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${String(params.uri ?? '')}` } }, proto: reqProto };
        return { response: { jsonrpc: '2.0', id, result: { contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.getText() }] } }, proto: reqProto };
      }
      if (method === 'prompts/list') return { response: { jsonrpc: '2.0', id, result: { prompts } }, proto: reqProto };
      if (method === 'prompts/get') {
        const pr = prompts.find((p) => p.name === params.name);
        if (!pr) return { response: { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown prompt: ${String(params.name ?? '')}` } }, proto: reqProto };
        const goal = params.arguments?.goal || 'Design a watertight, structurally sound physical object';
        return {
          response: {
            jsonrpc: '2.0',
            id,
            result: {
              description: pr.description,
              messages: [{ role: 'user', content: { type: 'text', text: `Use blood-forge v${version} stateless remote MCP for: ${goal}. Read blood-forge://builders.json and get_catalog, then design({spec,goals}), patch_design({spec,patch,goals}), optimize_design({spec,goals}), inspect_spec({spec,section}), and export_inline({spec,...}).` } }],
            },
          },
          proto: reqProto,
        };
      }
      if (method === 'tools/list') return { response: { jsonrpc: '2.0', id, result: { tools } }, proto: reqProto };
      if (method === 'tools/call') {
        if (typeof params.name !== 'string' || !params.name) {
          return { response: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(_wmSerializeError({ code: 'INPUT_INVALID_SPEC', domain: 'input', message: 'Missing tool name' })) }], isError: true } }, proto: reqProto };
        }
        try {
          return { response: { jsonrpc: '2.0', id, result: await callTool(params.name, params.arguments) }, proto: reqProto };
        } catch (err) {
          if (err instanceof WebAssembly.RuntimeError || /wasm|unreachable|out of bounds/i.test(String(err?.message || ''))) {
            cachedForgePromise = null;
          }
          return { response: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(_wmSerializeError(err)) }], isError: true } }, proto: reqProto };
        }
      }
      return { response: { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }, proto: reqProto };
    } catch (err) {
      return { response: { jsonrpc: '2.0', id, error: { code: -32603, message: err?.message || String(err) } }, proto: reqProto };
    }
  }

  return {
    async fetch(request) {
      const url = new URL(request.url);
      try {
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        if ((url.pathname === '/' || url.pathname === '/health') && request.method === 'GET') {
          return _wmJsonResponse({
            ok: true,
            name: 'blood-forge',
            version,
            transport: 'streamable-http',
            endpoint: '/mcp',
            protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
            defaultIncludeBlueprintPng,
            defaultDetail,
            workerFreeTier,
            tools: tools.map((t) => t.name),
          });
        }
        if (url.pathname === '/mcp') {
          if (request.method === 'DELETE') {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
          }
          if (request.method !== 'POST') {
            return _wmJsonResponse({ error: 'Method Not Allowed. Use POST /mcp with JSON-RPC 2.0.' }, 405, { Allow: 'POST, DELETE, OPTIONS' });
          }
          const clHeader = Number(request.headers.get('content-length') || 0);
          if (clHeader > MAX_BODY_BYTES) {
            return _wmJsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `Request body exceeds ${MAX_BODY_BYTES} bytes.` } }, 413);
          }
          const rawText = await request.text();
          if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
            return _wmJsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `Request body exceeds ${MAX_BODY_BYTES} bytes.` } }, 413);
          }
          let payload;
          try {
            payload = JSON.parse(rawText);
          } catch (err) {
            return _wmJsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err?.message || String(err)}` } }, 400);
          }
          const hdrProto = request.headers.get('MCP-Protocol-Version');
          const outProtoBase = hdrProto && SUPPORTED_PROTOCOL_VERSIONS.includes(hdrProto) ? hdrProto : DEFAULT_PROTOCOL_VERSION;
          if (Array.isArray(payload)) {
            if (payload.length === 0) {
              return _wmJsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Empty batch request' } }, 400);
            }
            const responses = [];
            let proto = outProtoBase;
            for (const item of payload) {
              const r = await handleRpcMessage(item, outProtoBase);
              if (r.proto) proto = r.proto;
              if (r.response) responses.push(r.response);
            }
            if (responses.length === 0) return new Response(null, { status: 202, headers: { ...CORS_HEADERS, 'MCP-Protocol-Version': proto } });
            return _wmJsonResponse(responses, 200, { 'MCP-Protocol-Version': proto });
          }
          const { response, proto } = await handleRpcMessage(payload, outProtoBase);
          const method = typeof payload?.method === 'string' ? payload.method : 'unknown';
          console.log(JSON.stringify({ msg: 'mcp_request', method, tool: payload?.params?.name || null, hasId: response !== null }));
          if (!response) return new Response(null, { status: 202, headers: { ...CORS_HEADERS, 'MCP-Protocol-Version': proto || outProtoBase } });
          return _wmJsonResponse(response, 200, { 'MCP-Protocol-Version': proto || outProtoBase });
        }
        return _wmJsonResponse({ error: 'Not Found', endpoint: '/mcp' }, 404);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(JSON.stringify({ msg: 'unhandled_error', path: url.pathname, error: message }));
        return _wmJsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal server error' } }, 500);
      }
    },
  };
}

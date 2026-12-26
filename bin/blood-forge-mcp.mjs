#!/usr/bin/env node
// Zero-dependency stdio JSON-RPC 2.0 MCP server for blood-forge v0.4.0.
// Speaks newline-delimited JSON-RPC on stdin/stdout; all logs go to stderr.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  Catalog,
  compileCodemodeScript,
  createForge,
  diffReports,
  export3MF,
  renderBlueprintSVG,
} from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_INFO = { name: 'blood-forge', version: '0.4.0' };
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

const RESOURCES = [
  {
    uri: 'blood-forge://llms.txt',
    name: 'llms.txt',
    description: 'blood-forge codemode reference and conventions for AI agents',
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
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_docs',
    description: 'Return blood-forge documentation (llms.txt, SKILL.md, or sdk/index.d.ts).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['llms', 'skill', 'types'],
          default: 'llms',
          description: 'Documentation file to retrieve (default: "llms").',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'build_and_verify',
    description: 'Compile and execute a blood-forge codemode script or file, cache the build report, and return the structured JSON report plus an optional 4-view blueprint PNG.',
    inputSchema: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description: 'Inline JS/ESM codemode source exporting build(forge, params) or direct expressions.',
        },
        scriptPath: {
          type: 'string',
          description: 'Path to a script file, resolved relative to process.cwd().',
        },
        params: {
          type: 'object',
          description: 'Optional parameter overrides merged over meta.defaults.',
          additionalProperties: true,
        },
        buildId: {
          type: 'string',
          description: 'Cache key for this build (also always stored under "latest").',
        },
        includeBlueprintPng: {
          type: 'boolean',
          default: true,
          description: 'Include rendered 4-view blueprint PNG image content (default: true).',
        },
        colorBy: {
          type: 'string',
          enum: ['material', 'fea'],
          description: 'Optional coloring mode for the rendered blueprint PNG.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'diff_builds',
    description: 'Compute a semantic diff between two build reports from cache IDs or inline report objects.',
    inputSchema: {
      type: 'object',
      properties: {
        beforeId: {
          type: 'string',
          description: 'Cached build ID for the baseline ("before") report.',
        },
        afterId: {
          type: 'string',
          description: 'Cached build ID for the updated ("after") report (default: "latest").',
        },
        beforeReport: {
          type: 'object',
          description: 'Inline JSON report object for the baseline ("before") build.',
          additionalProperties: true,
        },
        afterReport: {
          type: 'object',
          description: 'Inline JSON report object for the updated ("after") build.',
          additionalProperties: true,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_interference',
    description: 'Run pairwise solid-vs-solid collision/interference checks across all parts in a cached or freshly executed build.',
    inputSchema: {
      type: 'object',
      properties: {
        buildId: {
          type: 'string',
          description: 'Cached build ID to inspect (default: "latest" when no code/scriptPath is given).',
        },
        code: {
          type: 'string',
          description: 'Inline JS/ESM codemode source to build and check.',
        },
        scriptPath: {
          type: 'string',
          description: 'Path to a script file (relative to process.cwd()) to build and check.',
        },
        params: {
          type: 'object',
          description: 'Optional parameter overrides when executing code or scriptPath.',
          additionalProperties: true,
        },
        tolMm: {
          type: 'number',
          default: 0.15,
          description: 'Penetration/intersection tolerance in mm (default: 0.15).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_artifacts',
    description: 'Export requested artifacts (STL, 3MF, blueprint SVG, DXF, JSON report, and auto-packed print-bed 3MF/STL) for a cached or freshly executed build.',
    inputSchema: {
      type: 'object',
      properties: {
        buildId: {
          type: 'string',
          description: 'Cached build ID to export (default: "latest" when no code/scriptPath is given).',
        },
        code: {
          type: 'string',
          description: 'Inline JS/ESM codemode source to build and export.',
        },
        scriptPath: {
          type: 'string',
          description: 'Path to a script file (relative to process.cwd()) to build and export.',
        },
        params: {
          type: 'object',
          description: 'Optional parameter overrides when executing code or scriptPath.',
          additionalProperties: true,
        },
        outDir: {
          type: 'string',
          description: 'Output directory (created recursively if needed).',
        },
        name: {
          type: 'string',
          description: 'Base filename slug (defaults to report.domain or "model").',
        },
        stl: { type: 'boolean', description: 'Write <name>.stl.' },
        threeMf: { type: 'boolean', description: 'Write <name>.3mf.' },
        blueprintSvg: { type: 'boolean', description: 'Write <name>.blueprint.svg.' },
        dxf: { type: 'boolean', description: 'Write <name>.dxf.' },
        json: { type: 'boolean', description: 'Write <name>.report.json.' },
        printBed: { type: 'boolean', description: 'Pack parts onto print bed(s) and write <name>_bed.3mf and <name>_bed.stl.' },
        bedW: { type: 'number', description: 'Print bed width in mm (optional override).' },
        bedD: { type: 'number', description: 'Print bed depth in mm (optional override).' },
      },
      required: ['outDir'],
      additionalProperties: false,
    },
  },
];

let forgePromise = null;
let importSeq = 0;
const buildCache = new Map();

function getForge() {
  if (!forgePromise) {
    forgePromise = createForge().catch((err) => {
      forgePromise = null;
      throw err;
    });
  }
  return forgePromise;
}

function serializeReport(res) {
  if (typeof res.toJSON === 'function') return res.toJSON();
  return {
    ok: res.ok,
    domain: res.domain,
    title: res.title,
    metrics: res.metrics,
    partsSummary: res.partsSummary || null,
    detachedParts: res.detachedParts || [],
    interferences: res.interferences || [],
    dfm: res.dfm,
    feaOk: res.fea ? res.fea.ok : null,
    feaDiagnostic: res.fea && !res.fea.ok ? res.fea.diagnostic : null,
    feaSummary: res.fea?.ok ? res.fea.summary : null,
    feaHotspots: res.fea?.ok ? (res.fea.hotspots || []) : [],
    feaWarnings: res.fea?.warnings || [],
    balance: res.balance || null,
    cutListSummary: res.cutList
      ? {
          stockLen: res.cutList.stockLen,
          kerf: res.cutList.kerf,
          sticksUsed: res.cutList.sticksUsed,
          wastePct: Number(res.cutList.wastePct.toFixed(2)),
        }
      : null,
    cutListSticks: res.cutList?.sticks
      ? res.cutList.sticks.map((st) => ({
          stick: st.stick,
          stockLen: st.stockLen,
          rem: Number(st.rem.toFixed(1)),
          cuts: (st.cuts || []).map((c) => ({
            label: c.label,
            length: c.length,
            miterStart: c.miterStart || 0,
            miterEnd: c.miterEnd || 0,
          })),
        }))
      : null,
    sheetNestSummary: res.sheetNest
      ? {
          sheetW: res.sheetNest.sheetW,
          sheetH: res.sheetNest.sheetH,
          kerf: res.sheetNest.kerf,
          margin: res.sheetNest.margin,
          sheetsUsed: res.sheetNest.sheetsUsed,
          wastePct: Number(res.sheetNest.wastePct.toFixed(2)),
        }
      : null,
    sheetNestSheets: res.sheetNest?.sheets
      ? res.sheetNest.sheets.map((sh) => ({
          sheet: sh.sheet,
          wastePct: Number(sh.wastePct.toFixed(2)),
          placements: (sh.placements || []).map((p) => ({
            label: p.label,
            x: Number(p.x.toFixed(1)),
            y: Number(p.y.toFixed(1)),
            width: p.width,
            height: p.height,
            rotated: p.rotated,
          })),
        }))
      : null,
    bom: res.bom || [],
    warnings: res.warnings || [],
    hints: res.hints || [],
  };
}

function extractSolids(report) {
  if (Array.isArray(report?.exportParts) && report.exportParts.length > 0) {
    return report.exportParts;
  }
  if (Array.isArray(report?.parts)) {
    return report.parts.map((p) => p?.solid ?? p).filter(Boolean);
  }
  return [];
}

function getCachedBuild(buildId) {
  const id = buildId || 'latest';
  const entry = buildCache.get(id);
  if (!entry) {
    const known = [...buildCache.keys()];
    throw new Error(
      `Build "${id}" not found in cache.${known.length ? ` Available: ${known.join(', ')}` : ' Run build_and_verify first or pass code/scriptPath.'}`
    );
  }
  return entry;
}

function getCatalogPayload() {
  const sections = {};
  for (const [k, v] of Object.entries(Catalog.sections)) {
    if (k !== 'customRect') sections[k] = v;
  }
  return {
    units: {
      length: 'mm',
      force: 'N',
      stress: 'MPa',
      mass: 'kg',
      density: 'kg/mm^3',
      axes: 'right-handed Y-up (+Y vertical)',
    },
    materials: Catalog.materials,
    sections,
    customSectionHelper: 'Catalog.sections.customRect(b, h, wallThickness) // t=0 for solid',
  };
}

async function runWithStderrConsole(fn) {
  const origLog = console.log;
  const origInfo = console.info;
  // Redirect console.log/info to stderr during user script execution so stdout remains pure JSON-RPC.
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
  const compileFn = typeof forge.compileCodemodeScript === 'function'
    ? forge.compileCodemodeScript
    : compileCodemodeScript;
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
        if (typeof mod.build !== 'function') {
          throw new Error(`Script "${scriptPath}" must export async function build(forge, params)`);
        }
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

    if (!report || typeof report !== 'object') {
      throw new Error('build() did not return a report object');
    }
    const json = serializeReport(report);
    return { report, json, code: sourceCode };
  });
}

async function resolveBuildInput(forge, args) {
  const hasCode = typeof args.code === 'string' && args.code.length > 0;
  const hasPath = typeof args.scriptPath === 'string' && args.scriptPath.length > 0;
  if (hasCode || hasPath) {
    return await executeBuild(forge, args);
  }
  return getCachedBuild(args.buildId);
}

function textResult(text) {
  return { content: [{ type: 'text', text }] };
}

function jsonResult(value) {
  return textResult(JSON.stringify(value, null, 2));
}

async function callTool(name, rawArgs) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};

  if (name === 'get_catalog') {
    return jsonResult(getCatalogPayload());
  }

  if (name === 'get_docs') {
    const kind = args.kind ?? 'llms';
    const relPath = DOC_KIND_TO_FILE[kind];
    if (!relPath) {
      throw new Error(`Invalid doc kind "${kind}". Expected one of: llms, skill, types.`);
    }
    const text = readFileSync(resolve(ROOT, relPath), 'utf8');
    return textResult(text);
  }

  if (name === 'build_and_verify') {
    const forge = await getForge();
    const entry = await executeBuild(forge, args);
    const cacheKey = args.buildId || 'latest';
    buildCache.set(cacheKey, entry);
    buildCache.set('latest', entry);

    const content = [{ type: 'text', text: JSON.stringify(entry.json, null, 2) }];
    if (args.includeBlueprintPng !== false) {
      if (typeof forge.renderBlueprintPNG !== 'function') {
        throw new Error('forge.renderBlueprintPNG is not available in this SDK build');
      }
      const pngOpts = args.colorBy ? { colorBy: args.colorBy } : {};
      const pngBytes = forge.renderBlueprintPNG(entry.report, pngOpts);
      content.push({
        type: 'image',
        data: Buffer.from(pngBytes).toString('base64'),
        mimeType: 'image/png',
      });
    }
    return { content };
  }

  if (name === 'diff_builds') {
    const before = args.beforeReport ?? (args.beforeId ? getCachedBuild(args.beforeId).json : null);
    if (!before) {
      throw new Error('Provide "beforeReport" or a cached "beforeId".');
    }
    const after = args.afterReport ?? getCachedBuild(args.afterId || 'latest').json;
    const diff = diffReports(before, after);
    return jsonResult(diff);
  }

  if (name === 'check_interference') {
    const hasCode = typeof args.code === 'string' && args.code.length > 0;
    const hasPath = typeof args.scriptPath === 'string' && args.scriptPath.length > 0;
    const forge = (hasCode || hasPath) ? await getForge() : null;
    const entry = hasCode || hasPath
      ? await executeBuild(forge, args)
      : getCachedBuild(args.buildId);
    const solids = extractSolids(entry.report);
    const tolMm = args.tolMm ?? 0.15;
    const interferences = [];

    for (let i = 0; i < solids.length; i++) {
      const solidA = solids[i];
      if (typeof solidA.intersects !== 'function') {
        throw new Error('Solid.prototype.intersects is not available in this SDK build');
      }
      for (let j = i + 1; j < solids.length; j++) {
        const solidB = solids[j];
        const res = solidA.intersects(solidB, tolMm);
        if (res && res.collides) {
          interferences.push({
            partA: solidA.name || `part_${i}`,
            partB: solidB.name || `part_${j}`,
            ...res,
          });
        }
      }
    }

    return jsonResult({
      ok: interferences.length === 0,
      interferenceCount: interferences.length,
      interferences,
    });
  }

  if (name === 'export_artifacts') {
    if (typeof args.outDir !== 'string' || args.outDir.trim().length === 0) {
      throw new Error('Missing required string argument "outDir".');
    }
    const forge = await getForge();
    const entry = await resolveBuildInput(forge, args);
    const report = entry.report;
    const absOutDir = resolve(process.cwd(), args.outDir);
    mkdirSync(absOutDir, { recursive: true });

    const slug = String(args.name || report.domain || 'model').replace(/[^a-z0-9_-]/gi, '_') || 'model';
    const filesWritten = [];

    if (args.stl) {
      const stl = typeof report.toSTL === 'function'
        ? report.toSTL()
        : (report.exportParts?.length
            ? (report.exportParts.length === 1 ? report.exportParts[0] : forge.Solid.merge(report.exportParts)).toBinarySTL()
            : null);
      if (stl && stl.byteLength > 0) {
        const p = resolve(absOutDir, `${slug}.stl`);
        writeFileSync(p, stl);
        filesWritten.push(p);
      }
    }

    if (args.threeMf) {
      const mf = typeof report.to3MF === 'function'
        ? report.to3MF()
        : (report.exportParts?.length ? export3MF(report.exportParts, report.title || slug) : null);
      if (mf && (mf.byteLength ?? mf.length ?? 0) > 0) {
        const p = resolve(absOutDir, `${slug}.3mf`);
        writeFileSync(p, mf);
        filesWritten.push(p);
      }
    }

    if (args.blueprintSvg) {
      const svg = typeof report.toBlueprintSVG === 'function'
        ? report.toBlueprintSVG()
        : renderBlueprintSVG(report);
      if (typeof svg === 'string' && svg.length > 0) {
        const p = resolve(absOutDir, `${slug}.blueprint.svg`);
        writeFileSync(p, svg, 'utf8');
        filesWritten.push(p);
      }
    }

    if (args.dxf) {
      let dxfStr;
      if (typeof report.toDXF === 'function') {
        dxfStr = report.toDXF();
      } else if (typeof forge.exportDXF === 'function') {
        const dxfSource = Array.isArray(report.sheets)
          ? report
          : (report.sheetNest || report.nest || report.crossSections || report.exportParts || report);
        dxfStr = forge.exportDXF(dxfSource);
      } else {
        throw new Error('forge.exportDXF is not available in this SDK build');
      }
      if (typeof dxfStr === 'string' && dxfStr.length > 0) {
        const p = resolve(absOutDir, `${slug}.dxf`);
        writeFileSync(p, dxfStr, 'utf8');
        filesWritten.push(p);
      }
    }

    if (args.json) {
      const p = resolve(absOutDir, `${slug}.report.json`);
      writeFileSync(p, JSON.stringify(entry.json, null, 2), 'utf8');
      filesWritten.push(p);
    }

    let printBedSummary;
    if (args.printBed) {
      if (typeof forge.packForPrintBed !== 'function') {
        throw new Error('forge.packForPrintBed is not available in this SDK build');
      }
      const solids = extractSolids(report);
      const bedOpts = {};
      if (args.bedW !== undefined) bedOpts.bedW = args.bedW;
      if (args.bedD !== undefined) bedOpts.bedD = args.bedD;
      const bed = forge.packForPrintBed(solids, bedOpts);

      const bed3mf = bed.to3MF();
      if (bed3mf && (bed3mf.byteLength ?? bed3mf.length ?? 0) > 0) {
        const p = resolve(absOutDir, `${slug}_bed.3mf`);
        writeFileSync(p, bed3mf);
        filesWritten.push(p);
      }
      const bedStl = bed.toSTL();
      if (bedStl && (bedStl.byteLength ?? bedStl.length ?? 0) > 0) {
        const p = resolve(absOutDir, `${slug}_bed.stl`);
        writeFileSync(p, bedStl);
        filesWritten.push(p);
      }
      printBedSummary = {
        bedW: bed.bedW,
        bedD: bed.bedD,
        platesUsed: bed.platesUsed,
        fitsSinglePlate: bed.fitsSinglePlate,
        partCount: bed.parts?.length ?? solids.length,
        placements: bed.placements || [],
      };
    }

    const out = { ok: true, filesWritten };
    if (printBedSummary !== undefined) out.printBedSummary = printBedSummary;
    return jsonResult(out);
  }

  throw new Error(`Unknown tool: ${name}`);
}

function sendJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendResult(id, result) {
  sendJson({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message, data) {
  const error = data === undefined ? { code, message } : { code, message, data };
  sendJson({ jsonrpc: '2.0', id, error });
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

  // Notifications without an id never receive a response.
  if (!hasId) {
    if (method && method !== 'notifications/initialized') {
      console.error(`[blood-forge-mcp] ignored notification: ${method}`);
    }
    return;
  }

  if (typeof method !== 'string') {
    sendError(id, -32600, 'Invalid Request: missing method');
    return;
  }

  try {
    if (method === 'initialize') {
      sendResult(id, {
        protocolVersion: params.protocolVersion || DEFAULT_PROTOCOL_VERSION,
        capabilities: { tools: {}, resources: {} },
        serverInfo: SERVER_INFO,
      });
      return;
    }

    if (method === 'notifications/initialized') {
      return;
    }

    if (method === 'ping') {
      sendResult(id, {});
      return;
    }

    if (method === 'resources/list') {
      sendResult(id, {
        resources: RESOURCES.map(({ uri, name, description, mimeType }) => ({
          uri,
          name,
          description,
          mimeType,
        })),
      });
      return;
    }

    if (method === 'resources/read') {
      const uri = params.uri;
      const res = RESOURCES.find((r) => r.uri === uri);
      if (!res) {
        sendError(id, -32002, `Resource not found: ${String(uri ?? '')}`);
        return;
      }
      const text = readFileSync(resolve(ROOT, res.file), 'utf8');
      sendResult(id, {
        contents: [{ uri: res.uri, mimeType: res.mimeType, text }],
      });
      return;
    }

    if (method === 'tools/list') {
      sendResult(id, { tools: TOOLS });
      return;
    }

    if (method === 'tools/call') {
      const toolName = params.name;
      if (typeof toolName !== 'string' || !toolName) {
        sendResult(id, {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'Missing tool name' }) }],
          isError: true,
        });
        return;
      }
      try {
        const result = await callTool(toolName, params.arguments);
        sendResult(id, result);
      } catch (err) {
        sendResult(id, {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err?.message || String(err) }) }],
          isError: true,
        });
      }
      return;
    }

    sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    sendError(id, -32603, err?.message || String(err));
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

// Serialize message handling so pipelined requests observe prior cache writes and complete before exit.
let queue = Promise.resolve();

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err?.message || String(err)}`);
    return;
  }
  queue = queue.then(() => handleMessage(msg)).catch((err) => {
    console.error('[blood-forge-mcp] unhandled error:', err);
  });
});

rl.on('close', () => {
  queue.then(() => {
    process.exitCode = 0;
  });
});

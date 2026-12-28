#!/usr/bin/env node
// Zero-dependency repeatable cross-model live-LLM MCP cold-start eval harness for blood-forge.
// Supports OpenAI-compatible, Anthropic Messages, Gemini generateContent, local Ollama, and offline --replay.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { VERSION } from '../sdk/version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MCP_BIN = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const REQUIRED_3MF_ENTRIES = [
  '[Content_Types].xml',
  '_rels/.rels',
  '3D/3dmodel.model',
  'Metadata/model_settings.config',
  'Metadata/Slic3r_PE_model.config',
  'Metadata/slice_info.config',
];

function estimateTokens(val) {
  const s = typeof val === 'string' ? val : JSON.stringify(val ?? '');
  return Math.ceil(s.length / 4);
}

// ---------------------------------------------------------------------------
// Minimal zero-dep ZIP reader (Central Directory + DEFLATE/STORE) for .3mf checks
// ---------------------------------------------------------------------------
function readZipEntries(buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = data.readUInt16LE(eocd + 10);
  let ptr = data.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (ptr + 46 > data.length || data.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = data.readUInt16LE(ptr + 10);
    const compSize = data.readUInt32LE(ptr + 20);
    const nameLen = data.readUInt16LE(ptr + 28);
    const extraLen = data.readUInt16LE(ptr + 30);
    const commentLen = data.readUInt16LE(ptr + 32);
    const lfhOff = data.readUInt32LE(ptr + 42);
    const name = data.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;
    if (lfhOff + 30 <= data.length && data.readUInt32LE(lfhOff) === 0x04034b50) {
      const ln = data.readUInt16LE(lfhOff + 26);
      const le = data.readUInt16LE(lfhOff + 28);
      const rawStart = lfhOff + 30 + ln + le;
      const comp = data.subarray(rawStart, rawStart + compSize);
      const content = method === 0 ? comp : (method === 8 ? inflateRawSync(comp) : null);
      entries.set(name, content);
    } else {
      entries.set(name, null);
    }
  }
  return entries;
}

function check3mfFile(path) {
  if (!existsSync(path)) return { ok: false, error: `missing ${path}` };
  const buf = readFileSync(path);
  if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
    return { ok: false, error: `invalid ZIP magic in ${path}` };
  }
  const entries = readZipEntries(buf);
  if (!entries) return { ok: false, error: `missing EOCD in ${path}` };
  const missing = REQUIRED_3MF_ENTRIES.filter((n) => !entries.has(n));
  if (missing.length > 0) return { ok: false, error: `missing 3MF XML(s): ${missing.join(', ')}` };
  const msBuf = entries.get('Metadata/model_settings.config');
  const msXml = msBuf ? msBuf.toString('utf8') : '';
  const plateMatches = msXml.match(/<plate>/g) || [];
  return { ok: true, entryCount: entries.size, plates: plateMatches.length, bytes: buf.length };
}

function checkPngFile(path) {
  if (!existsSync(path)) return { ok: false, error: `missing ${path}` };
  const buf = readFileSync(path);
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return { ok: false, error: `invalid PNG header in ${path}` };
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!(width > 0 && height > 0)) return { ok: false, error: `zero PNG dimensions in ${path}` };
  return { ok: true, width, height, bytes: buf.length };
}

function checkShopMd(path) {
  if (!existsSync(path)) return { ok: false, error: `missing ${path}` };
  const md = readFileSync(path, 'utf8');
  if (!md.trim() || !md.includes('# ') || (!md.includes('## Bill of Materials') && !md.includes('## Engineering Metrics'))) {
    return { ok: false, error: `incomplete README_SHOP.md at ${path}` };
  }
  return { ok: true, bytes: md.length, text: md };
}

function parseDxfCutWidth(dxfText) {
  const lines = dxfText.split(/\r?\n/);
  const widths = [];
  let inPoly = false, inVertex = false, layer = '';
  let xs = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && val === 'POLYLINE') {
      inPoly = true; inVertex = false; layer = ''; xs = [];
    } else if (inPoly && code === '8' && !layer) layer = val;
    else if (inPoly && code === '0' && val === 'VERTEX') inVertex = true;
    else if (inPoly && inVertex && code === '10') xs.push(Number(val));
    else if (inPoly && code === '0' && val === 'SEQEND') {
      if (layer === 'CUT' && xs.length >= 3) widths.push(Math.max(...xs) - Math.min(...xs));
      inPoly = false; inVertex = false;
    }
  }
  return widths;
}

// ---------------------------------------------------------------------------
// 7 Real-World Cold-Start Scenarios + Mid-Flight Change Requests
// ---------------------------------------------------------------------------
export const EVAL_SCENARIOS = [
  {
    id: '01_pi5_enclosure',
    slug: 'pi5_enclosure',
    builder: 'enclosure',
    initialPrompt: 'Design a 3D-printed Raspberry Pi 5 enclosure (98 x 68 x 34 mm, rounded corners 6 mm, M2.5 corner bosses, recessed PETG lid, mounting ears, USB-C/HDMI cutouts on front, fan hole on top).',
    changePrompt: 'Add 1.5 mm edgeChamfer, set bodyColor "#1e293b" and lidColor "#f97316", slice with wallLoops=4 and infillPct=25, and export a full shop packet with 3MF, slice JSON, and layer PNG.',
    replaySteps: (outDir) => [
      { tool: 'design', args: { buildId: 'enc_v1', includeBlueprintPng: false, spec: { kind: 'enclosure', title: 'Pi 5 Case', length: 98, width: 68, height: 34, cornerR: 6, bossScrew: 'M2.5', lidType: 'recessed', mountingEars: true, cutouts: [{ face: 'front', type: 'roundedRect', x: -16, y: 8, w: 10, h: 4.2, r: 1.5 }, { face: 'top', type: 'circle', x: 0, y: 0, r: 14 }] } } },
      { tool: 'patch_design', args: { buildId: 'enc_v1', newBuildId: 'enc_v2', includeBlueprintPng: false, patch: { edgeChamfer: 1.5, bodyColor: '#1e293b', lidColor: '#f97316' } } },
      { tool: 'export_artifacts', args: { buildId: 'enc_v2', outDir, name: 'pi5_enclosure', packet: true, wallLoops: 4, infillPct: 25, sliceJson: true, layerPng: true } },
    ],
    grade: ({ outDir, report, slug }) => {
      const checks = [];
      checks.push(['bodyEdgesModified > 0', (report.metrics?.bodyEdgesModified ?? 0) > 0, report.metrics?.bodyEdgesModified]);
      checks.push(['lidEdgesModified > 0', (report.metrics?.lidEdgesModified ?? 0) > 0, report.metrics?.lidEdgesModified]);
      const slPath = join(outDir, `${slug}.slice.json`);
      const sl = existsSync(slPath) ? JSON.parse(readFileSync(slPath, 'utf8')) : null;
      checks.push(['slice.wallLoops === 4', sl?.wallLoops === 4, sl?.wallLoops]);
      checks.push(['layer PNG valid', checkPngFile(join(outDir, `${slug}.layer.png`)).ok, slPath]);
      return checks;
    },
  },
  {
    id: '02_garage_bench',
    slug: 'garage_bench',
    builder: 'workbench',
    initialPrompt: 'Design a heavy-duty garage workbench (5 ft long, 24 in deep, 34 in high, 400 lbf load, 100 lbf racking).',
    changePrompt: 'Optimize it to fit on a single 4x8 plywood sheet with SF >= 2.0, export a full shop packet including a 3.2 mm kerf-compensated DXF.',
    replaySteps: (outDir) => [
      { tool: 'design', args: { buildId: 'wb_v1', includeBlueprintPng: false, spec: { kind: 'workbench', title: 'Garage Workbench', length: '5 ft', depth: '24 in', height: '34 in', load: '400 lbf', racking: '100 lbf' } } },
      { tool: 'optimize_design', args: { buildId: 'wb_v1', newBuildId: 'wb_v2', includeBlueprintPng: false, goals: { maxSheets: 1, minSafetyFactor: 2.0 }, objective: 'waste', direction: 'min' } },
      { tool: 'export_artifacts', args: { buildId: 'wb_v2', outDir, name: 'garage_bench', packet: true, dxf: true, kerf: 3.2 } },
    ],
    grade: ({ outDir, report, slug }) => {
      const checks = [];
      checks.push(['sheetsNeeded === 1', report.metrics?.sheetsNeeded === 1, report.metrics?.sheetsNeeded]);
      const secCount = Object.keys(report.cutListsBySection || {}).length;
      checks.push(['cutListsBySection split (>=2)', secCount >= 2, secCount]);
      const dxfPath = join(outDir, `${slug}.dxf`);
      const dxfOk = existsSync(dxfPath);
      const dxf = dxfOk ? readFileSync(dxfPath, 'utf8') : '';
      checks.push(['DXF AC1009 valid', dxf.includes('AC1009') && dxf.includes('$INSUNITS'), dxfPath]);
      const sheetW0 = report.sheetNestSheets?.[0]?.placements?.[0]?.width ?? 0;
      const cutWidths = dxfOk ? parseDxfCutWidth(dxf) : [];
      const kerfApplied = sheetW0 > 0 && cutWidths.some((w) => Math.abs((w - sheetW0) - 3.2) < 0.25);
      checks.push(['DXF kerf +3.2mm applied', kerfApplied, { sheetW0, sampleCutW: cutWidths[0] }]);
      return checks;
    },
  },
  {
    id: '03_tractor_trailer',
    slug: 'tractor_trailer',
    builder: 'trailer',
    initialPrompt: 'Design an 8 ft x 5 ft welded steel utility trailer rated for 2500 lb payload.',
    changePrompt: 'Optimize frame mass with WASM sweep targeting SF >= 2.5, minJointSF >= 2.0, and tongue weight in [11, 13]%, then export the full shop packet.',
    replaySteps: (outDir) => [
      { tool: 'design', args: { buildId: 'tr_v1', includeBlueprintPng: false, spec: { kind: 'trailer', title: 'Tractor Utility Trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2500 lb' } } },
      { tool: 'optimize_design', args: { buildId: 'tr_v1', newBuildId: 'tr_v2', includeBlueprintPng: false, goals: { minSafetyFactor: 2.5, minJointSF: 2.0, tongueWeightRange: [11, 13] }, objective: 'mass', direction: 'min' } },
      { tool: 'export_artifacts', args: { buildId: 'tr_v2', outDir, name: 'tractor_trailer', packet: true } },
    ],
    grade: ({ report, meta }) => {
      const checks = [];
      const tw = report.metrics?.tongueWeightPct ?? 0;
      checks.push(['tongueWeightPct in [11,13]', tw >= 11 && tw <= 13, tw]);
      checks.push(['safetyFactor >= 2.5', (report.metrics?.safetyFactor ?? 0) >= 2.5, report.metrics?.safetyFactor]);
      checks.push(['minJointSF >= 2.0', (report.metrics?.minJointSF ?? 0) >= 2.0, report.metrics?.minJointSF]);
      checks.push(['usedWasmSweep === true', meta.usedWasmSweep === true, meta.usedWasmSweep]);
      return checks;
    },
  },
  {
    id: '04_cedar_planter',
    slug: 'cedar_planter',
    builder: 'planter',
    initialPrompt: 'Build a 4 ft x 20 in x 18 in western red cedar raised planter box.',
    changePrompt: 'Raise it to 22 in tall and upgrade side slats to lumber_2x6, verify 0 interferences, split cut-lists per section, and export the shop packet.',
    replaySteps: (outDir) => [
      { tool: 'design', args: { buildId: 'pl_v1', includeBlueprintPng: false, spec: { kind: 'planter', title: 'Cedar Planter', length: '4 ft', width: '20 in', height: '18 in', slatSection: 'lumber_1x6' } } },
      { tool: 'patch_design', args: { buildId: 'pl_v1', newBuildId: 'pl_v2', includeBlueprintPng: false, patch: { height: '22 in', slatSection: 'lumber_2x6' } } },
      { tool: 'export_artifacts', args: { buildId: 'pl_v2', outDir, name: 'cedar_planter', packet: true } },
    ],
    grade: ({ report, shopMd }) => {
      const checks = [];
      const secCount = Object.keys(report.cutListsBySection || {}).length;
      checks.push(['cutListsBySection split (>=3)', secCount >= 3, secCount]);
      checks.push(['3" screws in BOM', (report.bom || []).some((b) => String(b.item).includes('3"')) || shopMd.includes('3" Stainless Deck Screws'), report.bom?.map((b) => b.item)]);
      return checks;
    },
  },
  {
    id: '05_garden_fountain',
    slug: 'garden_fountain',
    builder: 'fountain',
    initialPrompt: 'Create a cast-concrete garden fountain (basinRadius "8 in", wallThick "1 in", draftDeg 2, include pedestal and split mold).',
    changePrompt: 'Optimize it to <= 15 kg cured weight with zeroUndercuts: true and draftDeg >= 3, then export the shop packet with mold_draft blueprint PNG.',
    replaySteps: (outDir) => [
      { tool: 'design', args: { buildId: 'ft_v1', includeBlueprintPng: false, spec: { kind: 'fountain', title: 'Garden Fountain', basinRadius: '8 in', wallThick: '1 in', draftDeg: 2, includePedestal: true, includeMold: true } } },
      { tool: 'optimize_design', args: { buildId: 'ft_v1', newBuildId: 'ft_v2', includeBlueprintPng: false, goals: { maxWeightKg: 15, zeroUndercuts: true }, objective: 'mass', direction: 'min' } },
      { tool: 'export_artifacts', args: { buildId: 'ft_v2', outDir, name: 'garden_fountain', packet: true, colorBy: 'mold_draft' } },
    ],
    grade: ({ report }) => {
      const checks = [];
      checks.push(['undercutTris === 0', report.dfm?.undercutTris === 0, report.dfm?.undercutTris]);
      checks.push(['curedWeightKg <= 15', (report.metrics?.curedWeightKg ?? 999) <= 15, report.metrics?.curedWeightKg]);
      checks.push(['appliedDraftDeg >= 3', (report.metrics?.appliedDraftDeg ?? 0) >= 3, report.metrics?.appliedDraftDeg]);
      return checks;
    },
  },
  {
    id: '06_hoist_gantry',
    slug: 'hoist_gantry',
    builder: 'frame',
    initialPrompt: 'Build a welded steel hoist gantry (2400 mm span, 2000 mm tall, fixed bases) with Lift (-8 kN mid-beam) and Sway (+2.5 kN at TL) load cases under LC1_Lift and LC2_Lift_Plus_Sway, checking fillet weld knee joints.',
    changePrompt: 'Ensure yield SF >= 2.0 and knee weld joint SF >= 2.0 across ALL load combinations, then export the full shop packet with colorBy="fea".',
    replaySteps: (outDir) => [
      {
        tool: 'design',
        args: {
          buildId: 'gt_v1',
          includeBlueprintPng: false,
          spec: {
            kind: 'frame', title: 'Steel Hoist Gantry',
            nodes: { BL: [0, 0, 0], BR: [2400, 0, 0], TL: [0, 2000, 0], TR: [2400, 2000, 0] },
            supports: { BL: 'fixed', BR: 'fixed' },
            section: 'shs_2x2x0120',
            members: [
              { name: 'col_L', ni: 'BL', nj: 'TL' },
              { name: 'col_R', ni: 'BR', nj: 'TR' },
              { name: 'beam', ni: 'TL', nj: 'TR' },
            ],
            loads: [
              { kind: 'memberPoint', target: 'beam', dir: 'FY', mag: -8000, x: 1200, caseName: 'Lift' },
              { kind: 'nodal', target: 'TL', dir: 'FX', mag: 2500, caseName: 'Sway' },
            ],
            combos: [
              { name: 'LC1_Lift', factors: { Lift: 1.0, Sway: 0.0 } },
              { name: 'LC2_Lift_Plus_Sway', factors: { Lift: 0.85, Sway: 1.0 } },
            ],
            joints: [
              { label: 'weld_col_L_knee', type: 'weld', member: 'col_L', end: 'j', legMm: 6.0, weldGrade: 'er70s6', pattern: 'all_around' },
              { label: 'weld_col_R_knee', type: 'weld', member: 'col_R', end: 'j', legMm: 6.0, weldGrade: 'er70s6', pattern: 'all_around' },
            ],
            minSafetyFactor: 2.0,
            minJointSF: 2.0,
          },
        },
      },
      { tool: 'patch_design', args: { buildId: 'gt_v1', newBuildId: 'gt_v2', includeBlueprintPng: false, patch: { section: 'rhs_2x4x0120' } } },
      { tool: 'export_artifacts', args: { buildId: 'gt_v2', outDir, name: 'hoist_gantry', packet: true, colorBy: 'fea' } },
    ],
    grade: ({ report }) => {
      const checks = [];
      checks.push(['feaEnvelopes present', Boolean(report.feaEnvelopes?.combos?.length >= 2), report.feaEnvelopes?.combos?.length]);
      checks.push(['feaJoints governingJointCombo set', Boolean(report.feaJoints?.summary?.governingJointCombo), report.feaJoints?.summary?.governingJointCombo]);
      checks.push(['safetyFactor >= 2.0', (report.metrics?.safetyFactor ?? 0) >= 2.0, report.metrics?.safetyFactor]);
      checks.push(['minJointSF >= 2.0', (report.metrics?.minJointSF ?? 0) >= 2.0, report.metrics?.minJointSF]);
      return checks;
    },
  },
  {
    id: '07_dual_bracket',
    slug: 'dual_bracket',
    builder: 'assembly',
    initialPrompt: 'Design a 3D-printed dual-plate assembly with a chamfered open-top shelled cup with a clean central bolt through-hole on plate 1 and a separate filleted cover bracket on plate 2.',
    changePrompt: 'Verify watertight 0 open edges and export a full shop packet including a 2-plate printBed 3MF.',
    replaySteps: (outDir) => [
      {
        tool: 'design',
        args: {
          buildId: 'db_v1',
          includeBlueprintPng: false,
          spec: {
            kind: 'assembly', title: 'Dual Bracket Assembly', domain: '3d_print',
            parts: [
              { name: 'bolt_hole', shape: 'cylinder', h: 30, rBot: 4, rTop: 4, centered: true, toolOnly: true },
              { name: 'cup', shape: 'box', sx: 40, sy: 18, sz: 30, chamfer: 1.5, shell: { thickness: 2, openFaces: ['top'] }, subtract: 'bolt_hole', restOnFloor: true, extruder: 1, plate: 1, material: 'pla' },
              { name: 'cover', shape: 'box', sx: 40, sy: 6, sz: 30, fillet: { radius: 1.2, segments: 3, edgeFilter: 'top' }, placeOnTopOf: 'cup', extruder: 2, plate: 2, material: 'petg' },
            ],
          },
        },
      },
      { tool: 'export_artifacts', args: { buildId: 'db_v1', outDir, name: 'dual_bracket', packet: true, printBed: true } },
    ],
    grade: ({ outDir, report, slug }) => {
      const checks = [];
      checks.push(['watertight openEdges === 0', report.metrics?.openEdges === 0 && report.metrics?.watertight === true, report.metrics]);
      const bedCheck = check3mfFile(join(outDir, `${slug}_bed.3mf`));
      checks.push(['bed.3mf has 2 plates', bedCheck.ok && bedCheck.plates === 2, bedCheck]);
      return checks;
    },
  },
];

// ---------------------------------------------------------------------------
// Stdio JSON-RPC 2.0 MCP Client
// ---------------------------------------------------------------------------
class McpClient {
  constructor() {
    this.proc = spawn(process.execPath, [MCP_BIN], {
      cwd: ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.nextId = 1;
    this.pending = new Map();
    const rl = createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        }
      } catch {
        // ignore non-JSON noise
      }
    });
    this.stderr = '';
    this.proc.stderr.on('data', (d) => { this.stderr += d.toString('utf8'); });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async init() {
    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'blood-forge-eval-harness', version: VERSION },
    });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const toolsRes = await this.request('tools/list', {});
    return toolsRes.tools || [];
  }

  async callTool(name, args) {
    const res = await this.request('tools/call', { name, arguments: args });
    const textParts = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text);
    const joined = textParts.join('\n');
    let parsed = null;
    try { parsed = JSON.parse(joined); } catch { /* keep text */ }
    return { isError: Boolean(res.isError), text: joined, json: parsed, rawContent: res.content || [] };
  }

  async close() {
    try { this.proc.stdin.end(); } catch { /* noop */ }
    await new Promise((r) => {
      const t = setTimeout(() => { try { this.proc.kill('SIGTERM'); } catch { /* noop */ } r(); }, 800);
      this.proc.once('exit', () => { clearTimeout(t); r(); });
    });
  }
}

// ---------------------------------------------------------------------------
// Provider Adapters (OpenAI-compatible / Ollama, Anthropic, Gemini)
// ---------------------------------------------------------------------------
function resolveProviderConfig(opts = {}) {
  const provider = String(opts.provider || process.env.EVAL_PROVIDER || 'replay').toLowerCase();
  const model = opts.model || process.env.EVAL_MODEL || (
    provider === 'anthropic' ? 'claude-sonnet-4-20250514'
      : provider === 'gemini' ? 'gemini-2.5-flash'
        : provider === 'ollama' ? 'qwen2.5-coder:14b'
          : provider === 'replay' ? 'scripted-replay-v1'
            : 'gpt-4.1-mini'
  );
  const envKey = provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY
    : provider === 'gemini' ? process.env.GEMINI_API_KEY
      : process.env.OPENAI_API_KEY;
  const apiKey = opts.apiKey || process.env.EVAL_API_KEY || envKey || '';
  const baseUrl = opts.baseUrl || process.env.EVAL_BASE_URL || (
    provider === 'anthropic' ? 'https://api.anthropic.com/v1'
      : provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta'
        : provider === 'ollama' ? 'http://127.0.0.1:11434/v1'
          : 'https://api.openai.com/v1'
  );
  return { provider, model, apiKey, baseUrl: baseUrl.replace(/\/+$/, '') };
}

async function callLiveProvider(cfg, tools, systemPrompt, messages) {
  if (cfg.provider === 'openai' || cfg.provider === 'ollama') {
    const headers = { 'content-type': 'application/json' };
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    const oaiTools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: cfg.model, messages: [{ role: 'system', content: systemPrompt }, ...messages], tools: oaiTools, temperature: 0 }),
    });
    if (!res.ok) throw new Error(`${cfg.provider} HTTP ${res.status}: ${await res.text()}`);
    const body = await res.json();
    const msg = body.choices?.[0]?.message || {};
    const toolCalls = (msg.tool_calls || []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: JSON.parse(tc.function.arguments || '{}'),
    }));
    return {
      assistantText: msg.content || '',
      toolCalls,
      rawAssistantMsg: msg,
      inTokens: body.usage?.prompt_tokens ?? estimateTokens(messages),
      outTokens: body.usage?.completion_tokens ?? estimateTokens(msg),
    };
  }
  if (cfg.provider === 'anthropic') {
    const anthTools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const res = await fetch(`${cfg.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model: cfg.model, max_tokens: 2048, system: systemPrompt, tools: anthTools, messages, temperature: 0 }),
    });
    if (!res.ok) throw new Error(`anthropic HTTP ${res.status}: ${await res.text()}`);
    const body = await res.json();
    const blocks = body.content || [];
    const toolCalls = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input || {} }));
    const assistantText = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    return {
      assistantText,
      toolCalls,
      rawAssistantMsg: { role: 'assistant', content: blocks },
      inTokens: body.usage?.input_tokens ?? estimateTokens(messages),
      outTokens: body.usage?.output_tokens ?? estimateTokens(blocks),
    };
  }
  if (cfg.provider === 'gemini') {
    const gemTools = [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema })) }];
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: m.parts || [{ text: String(m.content || '') }],
    }));
    const url = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': cfg.apiKey,
      },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents, tools: gemTools, generationConfig: { temperature: 0 } }),
    });
    if (!res.ok) throw new Error(`gemini HTTP ${res.status}: ${await res.text()}`);
    const body = await res.json();
    const parts = body.candidates?.[0]?.content?.parts || [];
    const toolCalls = parts.filter((p) => p.functionCall).map((p, idx) => ({ id: `gem_${idx}`, name: p.functionCall.name, args: p.functionCall.args || {} }));
    const assistantText = parts.filter((p) => p.text).map((p) => p.text).join('\n');
    return {
      assistantText,
      toolCalls,
      rawAssistantMsg: { role: 'assistant', parts },
      inTokens: body.usageMetadata?.promptTokenCount ?? estimateTokens(messages),
      outTokens: body.usageMetadata?.candidatesTokenCount ?? estimateTokens(parts),
    };
  }
  throw new Error(`Unsupported provider "${cfg.provider}". Expected openai | anthropic | gemini | ollama | replay.`);
}

// ---------------------------------------------------------------------------
// Scenario Grader & Runner
// ---------------------------------------------------------------------------
function gradeScenarioArtifacts(scenario, outDir, meta) {
  const slug = scenario.slug;
  const repPath = join(outDir, `${slug}.report.json`);
  const mfPath = join(outDir, `${slug}.3mf`);
  const pngPath = join(outDir, `${slug}.blueprint.png`);
  const mdPath = join(outDir, 'README_SHOP.md');
  const checks = [];

  if (!existsSync(repPath)) {
    return { pass: false, checks: [['report.json exists', false, repPath]], report: null };
  }
  const report = JSON.parse(readFileSync(repPath, 'utf8'));
  checks.push(['report.ok === true', report.ok === true, report.warnings || []]);
  checks.push(['watertight === true', report.metrics?.watertight === true, report.metrics?.openEdges]);
  checks.push(['openEdges === 0', (report.metrics?.openEdges ?? -1) === 0, report.metrics?.openEdges]);
  checks.push(['interferences === 0', (report.interferences?.length ?? 0) === 0, report.interferences?.length]);
  checks.push(['detachedParts === 0', (report.detachedParts?.length ?? 0) === 0, report.detachedParts?.length]);

  const mfRes = check3mfFile(mfPath);
  checks.push(['3MF valid (6 XMLs)', mfRes.ok, mfRes]);

  const pngRes = checkPngFile(pngPath);
  checks.push(['blueprint PNG valid', pngRes.ok, pngRes]);

  const mdRes = checkShopMd(mdPath);
  checks.push(['README_SHOP.md valid', mdRes.ok, mdRes.ok ? mdRes.bytes : mdRes.error]);

  const domChecks = scenario.grade({ outDir, report, slug, shopMd: mdRes.text || '', meta });
  for (const dc of domChecks) checks.push(dc);

  return {
    pass: checks.every((c) => c[1] === true),
    checks: checks.map(([name, pass, detail]) => ({ name, pass, detail })),
    report,
  };
}

function renderMarkdownReport(summary) {
  const lines = [
    `# blood-forge Cold-Start Eval Report`,
    '',
    `- **Provider:** \`${summary.provider}\``,
    `- **Model:** \`${summary.model}\``,
    `- **Timestamp:** ${summary.timestamp}`,
    `- **Pass Rate:** ${summary.passed}/${summary.total} (${(summary.passRate * 100).toFixed(1)}%)`,
    `- **Total Turns:** ${summary.totalTurns} | **In Tokens:** ${summary.totalInTokens} | **Out Tokens:** ${summary.totalOutTokens} (${summary.tokenAccounting})`,
    `- **Elapsed:** ${summary.elapsedMs} ms`,
    '',
    '| Scenario | Builder | Pass | Turns | In Tok | Out Tok | Latency (ms) | Failed Checks |',
    '| --- | --- | :---: | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const r of summary.results) {
    const fails = r.checks.filter((c) => !c.pass).map((c) => c.name).join(', ') || '—';
    lines.push(`| \`${r.id}\` | \`${r.builder}\` | ${r.pass ? 'PASS' : 'FAIL'} | ${r.turns} | ${r.inTokens} | ${r.outTokens} | ${r.elapsedMs} | ${fails} |`);
  }
  return `${lines.join('\n')}\n`;
}

export async function runLlmColdstartEval(opts = {}) {
  const cfg = resolveProviderConfig(opts);
  const maxTurns = Math.max(2, Math.round(Number(opts.maxTurns ?? 12)));
  const filter = opts.cases && opts.cases !== 'all'
    ? new Set(String(opts.cases).split(',').map((s) => s.trim()).filter(Boolean))
    : null;
  const scenarios = filter ? EVAL_SCENARIOS.filter((s) => filter.has(s.id) || filter.has(s.builder)) : EVAL_SCENARIOS;
  const workRoot = opts.outDir ? resolve(opts.outDir) : mkdtempSync(join(tmpdir(), 'bf-llm-eval-'));
  const cleanupWork = !opts.outDir;
  mkdirSync(workRoot, { recursive: true });

  const tAll = Date.now();
  const mcp = new McpClient();
  const results = [];
  try {
    const tools = await mcp.init();
    for (const sc of scenarios) {
      const scDir = join(workRoot, sc.id);
      mkdirSync(scDir, { recursive: true });
      const t0 = Date.now();
      let turns = 0, inTokens = 0, outTokens = 0;
      const meta = { usedWasmSweep: false, toolCalls: [] };
      let error = null;

      try {
        if (cfg.provider === 'replay') {
          const steps = sc.replaySteps(scDir);
          for (const step of steps) {
            turns++;
            inTokens += estimateTokens(step.args);
            const res = await mcp.callTool(step.tool, step.args);
            outTokens += estimateTokens(res.text);
            meta.toolCalls.push({ tool: step.tool, isError: res.isError });
            if (step.tool === 'optimize_design' && res.json?.sweepStats?.usedWasmSweep) {
              meta.usedWasmSweep = true;
            }
            if (res.isError) throw new Error(`MCP tool ${step.tool} returned error: ${res.text}`);
          }
        } else {
          if (cfg.provider !== 'ollama' && !cfg.apiKey) {
            throw new Error(`Missing API key for provider "${cfg.provider}" (set EVAL_API_KEY or provider env var).`);
          }
          const sys = `You are a blind CAD/engineering agent using blood-forge MCP tools. Do NOT assume internal source details; discover via get_docs/get_catalog if needed. Always finish by calling export_artifacts with outDir="${scDir}", name="${sc.slug}", packet=true and any requested flags.`;
          const messages = [{ role: 'user', content: `${sc.initialPrompt}\n\nAfter completing the initial design, immediately apply this change request:\n${sc.changePrompt}` }];
          while (turns < maxTurns) {
            turns++;
            const reply = await callLiveProvider(cfg, tools, sys, messages);
            inTokens += reply.inTokens;
            outTokens += reply.outTokens;
            if (cfg.provider === 'openai' || cfg.provider === 'ollama') {
              messages.push(reply.rawAssistantMsg);
            } else {
              messages.push(reply.rawAssistantMsg);
            }
            if (reply.toolCalls.length === 0) break;
            for (const tc of reply.toolCalls) {
              const res = await mcp.callTool(tc.name, tc.args);
              meta.toolCalls.push({ tool: tc.name, isError: res.isError });
              if (tc.name === 'optimize_design' && res.json?.sweepStats?.usedWasmSweep) {
                meta.usedWasmSweep = true;
              }
              if (cfg.provider === 'openai' || cfg.provider === 'ollama') {
                messages.push({ role: 'tool', tool_call_id: tc.id, content: res.text.slice(0, 12000) });
              } else if (cfg.provider === 'anthropic') {
                messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: tc.id, content: res.text.slice(0, 12000), is_error: res.isError }] });
              } else {
                messages.push({ role: 'user', parts: [{ functionResponse: { name: tc.name, response: { output: res.text.slice(0, 12000) } } }] });
              }
            }
          }
        }
      } catch (err) {
        error = String(err?.message || err);
      }

      const graded = error ? { pass: false, checks: [{ name: 'execution', pass: false, detail: error }] } : gradeScenarioArtifacts(sc, scDir, meta);
      results.push({
        id: sc.id,
        builder: sc.builder,
        pass: graded.pass,
        turns,
        inTokens,
        outTokens,
        elapsedMs: Date.now() - t0,
        toolCalls: meta.toolCalls,
        checks: graded.checks,
      });
    }
  } finally {
    await mcp.close();
    if (cleanupWork) rmSync(workRoot, { recursive: true, force: true });
  }

  const passed = results.filter((r) => r.pass).length;
  const summary = {
    provider: cfg.provider,
    model: cfg.model,
    timestamp: new Date().toISOString(),
    tokenAccounting: cfg.provider === 'replay' ? 'estimated_chars_div_4' : 'api_usage',
    total: results.length,
    passed,
    passRate: results.length > 0 ? passed / results.length : 0,
    totalTurns: results.reduce((a, r) => a + r.turns, 0),
    totalInTokens: results.reduce((a, r) => a + r.inTokens, 0),
    totalOutTokens: results.reduce((a, r) => a + r.outTokens, 0),
    elapsedMs: Date.now() - tAll,
    results,
  };
  summary.markdown = renderMarkdownReport(summary);
  if (opts.out) writeFileSync(resolve(opts.out), JSON.stringify(summary, null, 2), 'utf8');
  if (opts.markdown) writeFileSync(resolve(opts.markdown), summary.markdown, 'utf8');
  return summary;
}

// CLI entrypoint
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const valOf = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
  };
  const provider = args.includes('--replay') ? 'replay' : (valOf('--provider') || process.env.EVAL_PROVIDER || 'replay');
  const summary = await runLlmColdstartEval({
    provider,
    model: valOf('--model'),
    cases: valOf('--cases') || 'all',
    maxTurns: valOf('--max-turns') ? Number(valOf('--max-turns')) : 12,
    out: valOf('--out'),
    markdown: valOf('--markdown'),
  });
  if (args.includes('--json')) {
    const { markdown: _md, ...jsonOnly } = summary;
    console.log(JSON.stringify(jsonOnly, null, 2));
  } else {
    console.log(summary.markdown);
  }
  process.exit(summary.passed === summary.total ? 0 : 1);
}

#!/usr/bin/env node
// Zero-dependency automated blind-agent MCP benchmark for blood-forge.
// Communicates strictly via stdio newline-delimited JSON-RPC 2.0 (no SDK imports).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MCP_BIN = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const CORE_DISCOVERY_KEYS = new Set([
  'initialize',
  'tools/list',
  'resources/read:builders.json',
  'tools/call:get_catalog',
]);

function utf8Bytes(str) {
  return Buffer.byteLength(str, 'utf8');
}

function estTokens(bytes) {
  return Math.ceil(bytes / 4);
}

function padRight(str, width) {
  const s = String(str);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function padLeft(str, width) {
  const s = String(str);
  return s.length >= width ? s : ' '.repeat(width - s.length) + s;
}

export class McpBenchClient {
  constructor({ cwd = ROOT, env = process.env } = {}) {
    this.proc = spawn(process.execPath, [MCP_BIN], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
    this.proc.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString('utf8');
    });
    this.proc.on('exit', (code, signal) => {
      for (const { reject } of this.pending.values()) {
        reject(new Error(`MCP server exited unexpectedly (code=${code}, signal=${signal})\nstderr: ${this.stderr}`));
      }
      this.pending.clear();
    });
    this.rl = readline.createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch (err) {
        const error = new Error(`Non-JSON line written to MCP stdout: ${trimmed}\nstderr: ${this.stderr}`);
        for (const { reject } of this.pending.values()) reject(error);
        this.pending.clear();
        return;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        const respBytes = utf8Bytes(line);
        if (msg.error) {
          entry.reject(new Error(`RPC error ${msg.error.code}: ${msg.error.message}`));
        } else {
          entry.resolve({
            result: msg.result,
            reqBytes: entry.reqBytes,
            respBytes,
            reqTokens: estTokens(entry.reqBytes),
            respTokens: estTokens(respBytes),
            elapsedMs: Number((performance.now() - entry.t0).toFixed(2)),
          });
        }
      }
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const reqBytes = utf8Bytes(payload);
    const t0 = performance.now();
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej, reqBytes, t0 });
      this.proc.stdin.write(`${payload}\n`);
    });
  }

  notify(method, params = {}) {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async close() {
    if (this.proc.exitCode === null && !this.proc.killed) {
      this.proc.stdin.end();
      await new Promise((res) => {
        const timer = setTimeout(() => {
          this.proc.kill('SIGKILL');
          res();
        }, 3000);
        this.proc.once('exit', () => {
          clearTimeout(timer);
          res();
        });
      });
    }
    this.rl.close();
  }
}

function measureContentStats(result) {
  let jsonText = '';
  let pngBytes = 0;
  if (Array.isArray(result?.content)) {
    for (const item of result.content) {
      if (item.type === 'text' && typeof item.text === 'string') {
        jsonText += item.text;
      } else if (item.type === 'image' && typeof item.data === 'string') {
        pngBytes += Buffer.from(item.data, 'base64').byteLength;
      }
    }
  } else if (Array.isArray(result?.contents)) {
    for (const item of result.contents) {
      if (typeof item.text === 'string') jsonText += item.text;
    }
  } else {
    jsonText = JSON.stringify(result);
  }
  const respJsonBytes = utf8Bytes(jsonText);
  return {
    jsonText,
    respJsonBytes,
    respJsonTokens: estTokens(respJsonBytes),
    pngBytes,
  };
}

function parseToolJson(callResp) {
  if (callResp.result?.isError) {
    throw new Error(`MCP tool error: ${callResp.result.content?.[0]?.text || 'unknown error'}`);
  }
  const stats = measureContentStats(callResp.result);
  const parsed = JSON.parse(stats.jsonText);
  return { parsed, stats };
}

function buildScenarios() {
  return [
    {
      builder: 'enclosure',
      spec: {
        kind: 'enclosure',
        title: 'Dual-Material Sensor Enclosure',
        length: '4.5 in',
        width: '3 in',
        height: '1.5 in',
        wall: 2.6,
        cornerR: 5,
        edgeChamfer: 1,
        material: 'pla',
        lidMaterial: 'petg',
        bosses: 'corners',
        bossScrew: 'M3',
        cutouts: [
          { face: 'front', type: 'roundedRect', x: 0, y: 8, w: 12, h: 6, r: 1.5 },
        ],
      },
      check: (r) => r.ok === true && r.metrics?.printPartsWatertight === true,
    },
    {
      builder: 'workbench',
      spec: {
        kind: 'workbench',
        title: 'Shop Workbench 5x2',
        length: '5 ft',
        depth: '2 ft',
        height: '34 in',
        load: '400 lbf',
        racking: '100 lbf',
      },
      check: (r) => r.ok === true
        && Number(r.feaSummary?.minSafetyFactor) >= 2.0
        && Number(r.sheetNestSummary?.sheetsUsed) <= 2,
    },
    {
      builder: 'trailer',
      spec: {
        kind: 'trailer',
        title: 'Utility Trailer 8x5',
        deckLength: '8 ft',
        deckWidth: '5 ft',
        payload: '2000 lb',
        axleOffsetPct: 63,
      },
      check: (r) => r.ok === true
        && Number(r.feaSummary?.minSafetyFactor) >= 2.0
        && Number(r.feaBuckling?.summary?.minBucklingSF) >= 2.0
        && r.balance?.inSafeBand === true,
    },
    {
      builder: 'planter',
      spec: {
        kind: 'planter',
        title: 'Cedar Raised Planter',
        length: '4 ft',
        width: '18 in',
        height: '18 in',
        material: 'cedar_western_red',
      },
      check: (r) => r.ok === true && Number(r.feaSummary?.minSafetyFactor) >= 2.0,
    },
    {
      builder: 'fountain',
      spec: {
        kind: 'fountain',
        title: 'Cast Garden Fountain',
        basinRadius: '8 in',
        basinHeight: '7 in',
        draftDeg: '8 deg',
        moldMode: 'boolean',
      },
      check: (r) => r.ok === true,
    },
    {
      builder: 'frame',
      spec: {
        kind: 'frame',
        title: 'Steel Gantry Frame',
        nodes: {
          A: [0, 0, 0],
          B: [0, 2200, 0],
          C: [2400, 2200, 0],
          D: [2400, 0, 0],
        },
        supports: { A: 'fixed', D: 'fixed' },
        material: 'steel_a500b',
        section: 'rhs_2x4x0120',
        members: [
          { name: 'col_L', ni: 'A', nj: 'B', effectiveLengthK: 1.0 },
          { name: 'beam', ni: 'B', nj: 'C' },
          { name: 'col_R', ni: 'C', nj: 'D', effectiveLengthK: 1.0 },
        ],
        loads: [
          { kind: 'nodal', target: 'B', dir: 'FY', mag: '-600 lbf', caseName: 'Dead' },
          { kind: 'nodal', target: 'C', dir: 'FY', mag: '-600 lbf', caseName: 'Dead' },
          { kind: 'memberDist', target: 'beam', dir: 'FY', w1: -0.8, w2: -0.8, caseName: 'Live' },
          { kind: 'nodal', target: 'B', dir: 'FX', mag: '200 lbf', caseName: 'Wind' },
        ],
        combos: [
          { name: '1.4D', factors: { Dead: 1.4, Live: 0, Wind: 0 } },
          { name: '1.2D+1.6L', factors: { Dead: 1.2, Live: 1.6, Wind: 0 } },
          { name: '1.2D+1.0L+1.0W', factors: { Dead: 1.2, Live: 1.0, Wind: 1.0 } },
        ],
        joints: [
          { label: 'base_L_weld', type: 'weld', member: 'col_L', end: 'i', legMm: 6.0, weldGrade: 'er70s6', pattern: 'all_around' },
          { label: 'base_R_weld', type: 'weld', member: 'col_R', end: 'j', legMm: 6.0, weldGrade: 'er70s6', pattern: 'all_around' },
        ],
        minSafetyFactor: 2.0,
        minBucklingSF: 2.0,
        minJointSF: 2.0,
      },
      check: (r) => r.ok === true
        && Number(r.feaSummary?.minSafetyFactor) >= 2.0
        && Number(r.feaBuckling?.summary?.minBucklingSF) >= 2.0
        && Number(r.feaJoints?.summary?.minJointSF) >= 2.0,
    },
    {
      builder: 'assembly',
      spec: {
        kind: 'assembly',
        title: 'Dual-Extruder Housing Assembly',
        domain: '3d_print',
        strictInterference: true,
        parts: [
          {
            name: 'housing',
            shape: 'box',
            sx: '3.5 in',
            sy: '1.2 in',
            sz: '2.5 in',
            material: 'pla',
            chamfer: 1.5,
            shell: { thickness: 2.4, openFaces: ['top'] },
            restOnFloor: 0,
            extruder: 1,
            plate: 1,
            wallLoops: 4,
          },
          {
            name: 'lid',
            shape: 'box',
            sx: '3.5 in',
            sy: 6,
            sz: '2.5 in',
            material: 'petg',
            fillet: { radius: 1.2, segments: 3 },
            placeOnTopOf: 'housing',
            extruder: 2,
            plate: 2,
            wallLoops: 4,
          },
        ],
      },
      check: (r) => r.ok === true
        && Array.isArray(r.interferences) && r.interferences.length === 0
        && Array.isArray(r.detachedParts) && r.detachedParts.length === 0,
    },
  ];
}

function verifySchemaCoverage(scenarios, buildersSchema) {
  const buildersMap = buildersSchema?.builders || {};
  const undocumentedKeys = [];
  for (const sc of scenarios) {
    const schemaEntry = buildersMap[sc.builder];
    if (!schemaEntry || !schemaEntry.params) {
      undocumentedKeys.push({ builder: sc.builder, key: '<builder missing>' });
      continue;
    }
    const allowed = new Set(Object.keys(schemaEntry.params));
    for (const key of Object.keys(sc.spec)) {
      if (key === 'kind') continue;
      if (!allowed.has(key)) {
        undocumentedKeys.push({ builder: sc.builder, key });
      }
    }
  }
  return {
    schemaCoverageOk: undocumentedKeys.length === 0,
    undocumentedKeys,
  };
}

export async function runMcpBenchmark() {
  const benchStart = performance.now();
  const client = new McpBenchClient();
  const tmpDir = mkdtempSync(resolve(tmpdir(), 'bf-mcp-bench-'));

  try {
    // 1. Cold-start discovery
    const discoveryCalls = [
      { key: 'initialize', method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'mcp-bench', version: '1.0.0' } } },
      { key: 'tools/list', method: 'tools/list', params: {} },
      { key: 'resources/list', method: 'resources/list', params: {} },
      { key: 'resources/read:builders.json', method: 'resources/read', params: { uri: 'blood-forge://builders.json' } },
      { key: 'resources/read:llms.txt', method: 'resources/read', params: { uri: 'blood-forge://llms.txt' } },
      { key: 'resources/read:SKILL.md', method: 'resources/read', params: { uri: 'blood-forge://SKILL.md' } },
      { key: 'tools/call:get_catalog', method: 'tools/call', params: { name: 'get_catalog', arguments: {} } },
      { key: 'prompts/get:design-physical-object', method: 'prompts/get', params: { name: 'design-physical-object', arguments: { goal: 'Build a watertight dual-material electronics enclosure' } } },
    ];

    const discovery = [];
    let serverVersion = null;
    let buildersSchema = null;

    for (const step of discoveryCalls) {
      const resp = await client.request(step.method, step.params);
      if (step.key === 'initialize') {
        serverVersion = resp.result?.serverInfo?.version ?? null;
        client.notify('notifications/initialized');
      }
      const contentStats = measureContentStats(resp.result);
      if (step.key === 'resources/read:builders.json') {
        buildersSchema = JSON.parse(contentStats.jsonText);
      }
      discovery.push({
        step: step.key,
        reqBytes: resp.reqBytes,
        respWireBytes: resp.respBytes,
        respBytes: contentStats.respJsonBytes,
        reqTokens: resp.reqTokens,
        respTokens: contentStats.respJsonTokens,
        elapsedMs: resp.elapsedMs,
        core: CORE_DISCOVERY_KEYS.has(step.key),
      });
    }

    const coldStartCoreBytes = discovery.filter((d) => d.core).reduce((s, d) => s + d.respBytes, 0);
    const coldStartFullBytes = discovery.reduce((s, d) => s + d.respBytes, 0);
    const coldStartCoreTokens = discovery.filter((d) => d.core).reduce((s, d) => s + d.respTokens, 0);
    const coldStartFullTokens = discovery.reduce((s, d) => s + d.respTokens, 0);

    // 2. Schema-verified blind-agent first-try pass rate across all 7 builders
    const scenarios = buildScenarios();
    const { schemaCoverageOk, undocumentedKeys } = verifySchemaCoverage(scenarios, buildersSchema);
    const builderResults = [];

    for (const sc of scenarios) {
      const resp = await client.request('tools/call', {
        name: 'design',
        arguments: {
          spec: sc.spec,
          buildId: `bench_${sc.builder}`,
          includeBlueprintPng: true,
          detail: 'fast',
        },
      });
      let firstTryPass = false;
      let respJsonTokens = 0;
      let respJsonBytes = 0;
      let pngBytes = 0;
      let warningsCount = 0;
      let interferences = 0;
      let detachedParts = 0;
      let error = null;

      try {
        const { parsed, stats } = parseToolJson(resp);
        respJsonBytes = stats.respJsonBytes;
        respJsonTokens = stats.respJsonTokens;
        pngBytes = stats.pngBytes;
        warningsCount = Array.isArray(parsed.warnings) ? parsed.warnings.length : 0;
        interferences = Array.isArray(parsed.interferences) ? parsed.interferences.length : 0;
        detachedParts = Array.isArray(parsed.detachedParts) ? parsed.detachedParts.length : 0;
        firstTryPass = Boolean(sc.check(parsed)) && pngBytes > 0;
      } catch (err) {
        error = err?.message || String(err);
      }

      builderResults.push({
        builder: sc.builder,
        firstTryPass,
        reqBytes: resp.reqBytes,
        reqTokens: resp.reqTokens,
        respJsonBytes,
        respJsonTokens,
        pngBytes,
        elapsedMs: resp.elapsedMs,
        warningsCount,
        interferences,
        detachedParts,
        ...(error ? { error } : {}),
      });
    }

    const buildersCovered = builderResults.length;
    const firstTryPassed = builderResults.filter((b) => b.firstTryPass).length;
    const firstTryPassRate = buildersCovered > 0 ? firstTryPassed / buildersCovered : 0;
    const maxTurnJsonTokens = Math.max(0, ...builderResults.map((b) => b.respJsonTokens));

    // 3. Closed-loop repair benchmark (3 broken specs -> 1-step MCP repair)
    const repairResults = [];
    let repairTokens = 0;

    // 3a. Low-draft fountain -> patch_design({ draftDeg: 8 })
    {
      const badResp = await client.request('tools/call', {
        name: 'design',
        arguments: {
          spec: {
            kind: 'fountain',
            title: 'Low-Draft Fountain',
            basinRadius: '8 in',
            basinHeight: '7 in',
            draftDeg: 1,
            moldMode: 'revolve',
          },
          buildId: 'repair_fountain_bad',
          includeBlueprintPng: false,
        },
      });
      const bad = parseToolJson(badResp);
      const fixResp = await client.request('tools/call', {
        name: 'patch_design',
        arguments: {
          buildId: 'repair_fountain_bad',
          newBuildId: 'repair_fountain_ok',
          patch: { draftDeg: 8 },
          includeBlueprintPng: false,
        },
      });
      const fix = parseToolJson(fixResp);
      const tokens = badResp.reqTokens + bad.stats.respJsonTokens + fixResp.reqTokens + fix.stats.respJsonTokens;
      repairTokens += tokens;
      repairResults.push({
        scenario: 'fountain_low_draft',
        tool: 'patch_design',
        beforeOk: bad.parsed.ok === true,
        afterOk: fix.parsed.ok === true,
        pass: bad.parsed.ok === false && fix.parsed.ok === true,
        repairTokens: tokens,
        elapsedMs: Number((badResp.elapsedMs + fixResp.elapsedMs).toFixed(2)),
      });
    }

    // 3b. Out-of-balance/weak trailer (axleOffsetPct: 55 is the documented key in builders.json) -> optimize_design
    {
      const badResp = await client.request('tools/call', {
        name: 'design',
        arguments: {
          spec: {
            kind: 'trailer',
            title: 'Weak Unbalanced Trailer',
            deckLength: '8 ft',
            deckWidth: '5 ft',
            payload: '2800 lb',
            railSection: 'shs_1_5x1_5x0120',
            axleOffsetPct: 55,
          },
          buildId: 'repair_trailer_bad',
          includeBlueprintPng: false,
        },
      });
      const bad = parseToolJson(badResp);
      const fixResp = await client.request('tools/call', {
        name: 'optimize_design',
        arguments: {
          buildId: 'repair_trailer_bad',
          newBuildId: 'repair_trailer_ok',
          goals: { minSafetyFactor: 1.5, tongueWeightRange: [10, 15] },
          objective: 'mass',
          includeBlueprintPng: false,
        },
      });
      const fix = parseToolJson(fixResp);
      const tokens = badResp.reqTokens + bad.stats.respJsonTokens + fixResp.reqTokens + fix.stats.respJsonTokens;
      repairTokens += tokens;
      const afterOk = fix.parsed.ok === true && fix.parsed.report?.ok === true;
      repairResults.push({
        scenario: 'trailer_weak_unbalanced',
        tool: 'optimize_design',
        beforeOk: bad.parsed.ok === true,
        afterOk,
        pass: bad.parsed.ok === false && afterOk,
        repairTokens: tokens,
        elapsedMs: Number((badResp.elapsedMs + fixResp.elapsedMs).toFixed(2)),
      });
    }

    // 3c. Floating assembly cap -> patch_design (placeOnTopOf) + export_artifacts packet
    {
      const badResp = await client.request('tools/call', {
        name: 'design',
        arguments: {
          spec: {
            kind: 'assembly',
            title: 'Floating Cap Assembly',
            domain: '3d_print',
            parts: [
              { name: 'housing', shape: 'box', sx: 60, sy: 24, sz: 44, material: 'pla', restOnFloor: 0, extruder: 1, plate: 1 },
              { name: 'cap', shape: 'box', sx: 60, sy: 6, sz: 44, material: 'petg', translate: [0, 40, 0], extruder: 2, plate: 1 },
            ],
          },
          buildId: 'repair_assembly_bad',
          includeBlueprintPng: false,
        },
      });
      const bad = parseToolJson(badResp);
      const fixResp = await client.request('tools/call', {
        name: 'patch_design',
        arguments: {
          buildId: 'repair_assembly_bad',
          newBuildId: 'repair_assembly_ok',
          patch: {
            removeParts: ['cap'],
            addParts: [
              { name: 'cap', shape: 'box', sx: 60, sy: 6, sz: 44, material: 'petg', placeOnTopOf: 'housing', extruder: 2, plate: 1 },
            ],
          },
          includeBlueprintPng: false,
        },
      });
      const fix = parseToolJson(fixResp);
      const expResp = await client.request('tools/call', {
        name: 'export_artifacts',
        arguments: {
          buildId: 'repair_assembly_ok',
          outDir: tmpDir,
          name: 'repaired_assembly',
          packet: true,
          slicer: 'all',
        },
      });
      const exp = parseToolJson(expResp);
      const threeMfPath = resolve(tmpDir, 'repaired_assembly.3mf');
      const shopMdPath = resolve(tmpDir, 'README_SHOP.md');
      const artifactsOk = exp.parsed.ok === true
        && existsSync(threeMfPath) && statSync(threeMfPath).size > 0
        && existsSync(shopMdPath) && statSync(shopMdPath).size > 0;
      const tokens = badResp.reqTokens + bad.stats.respJsonTokens
        + fixResp.reqTokens + fix.stats.respJsonTokens
        + expResp.reqTokens + exp.stats.respJsonTokens;
      repairTokens += tokens;
      const afterOk = fix.parsed.ok === true
        && Array.isArray(fix.parsed.detachedParts) && fix.parsed.detachedParts.length === 0
        && Array.isArray(fix.parsed.interferences) && fix.parsed.interferences.length === 0;
      repairResults.push({
        scenario: 'assembly_floating_cap',
        tool: 'patch_design+export_artifacts',
        beforeOk: bad.parsed.ok === true,
        afterOk,
        artifactsOk,
        pass: bad.parsed.ok === false && afterOk && artifactsOk,
        repairTokens: tokens,
        elapsedMs: Number((badResp.elapsedMs + fixResp.elapsedMs + expResp.elapsedMs).toFixed(2)),
      });
    }

    const repairPassed = repairResults.filter((r) => r.pass).length;
    const repairPassRate = repairResults.length > 0 ? repairPassed / repairResults.length : 0;
    const totalElapsedMs = Number((performance.now() - benchStart).toFixed(2));

    return {
      serverVersion,
      buildersCovered,
      schemaCoverageOk,
      undocumentedKeys,
      coldStartCoreBytes,
      coldStartFullBytes,
      coldStartCoreTokens,
      coldStartFullTokens,
      firstTryPassRate,
      firstTryPassed,
      maxTurnJsonTokens,
      repairPassRate,
      repairPassed,
      repairTotal: repairResults.length,
      repairTokens,
      totalElapsedMs,
      discovery,
      builders: builderResults,
      repairs: repairResults,
    };
  } finally {
    await client.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function formatTable(report) {
  const lines = [];
  lines.push(`blood-forge MCP Blind-Agent Benchmark (v${report.serverVersion})`);
  lines.push('='.repeat(78));
  lines.push(
    `Core cold-start: ${report.coldStartCoreTokens} tok (${report.coldStartCoreBytes} B) | `
    + `Full cold-start: ${report.coldStartFullTokens} tok (${report.coldStartFullBytes} B)`,
  );
  lines.push(
    `Schema coverage: ${report.schemaCoverageOk ? 'PASS' : 'FAIL'} | `
    + `First-try: ${report.firstTryPassed}/${report.buildersCovered} (${(report.firstTryPassRate * 100).toFixed(0)}%) | `
    + `Repair: ${report.repairPassed}/${report.repairTotal} (${(report.repairPassRate * 100).toFixed(0)}%) | `
    + `Total: ${report.totalElapsedMs.toFixed(0)} ms`,
  );
  lines.push('');

  lines.push('Discovery:');
  lines.push(`  ${padRight('Step', 36)} ${padLeft('Bytes', 7)} ${padLeft('Tokens', 7)} ${padLeft('ms', 7)}  Tier`);
  for (const d of report.discovery) {
    lines.push(
      `  ${padRight(d.step, 36)} ${padLeft(d.respBytes, 7)} ${padLeft(d.respTokens, 7)} ${padLeft(d.elapsedMs.toFixed(1), 7)}  ${d.core ? 'core' : 'full'}`,
    );
  }
  lines.push('');

  lines.push('Builders (first-try design with 4-view PNG, detail=fast):');
  lines.push(
    `  ${padRight('Builder', 11)} ${padRight('Pass', 5)} ${padLeft('ReqTok', 7)} ${padLeft('JsonTok', 8)} ${padLeft('PNG_B', 8)} ${padLeft('ms', 7)} ${padLeft('Warn', 5)} ${padLeft('Intf', 5)} ${padLeft('Det', 4)}`,
  );
  for (const b of report.builders) {
    lines.push(
      `  ${padRight(b.builder, 11)} ${padRight(b.firstTryPass ? 'PASS' : 'FAIL', 5)} ${padLeft(b.reqTokens, 7)} ${padLeft(b.respJsonTokens, 8)} ${padLeft(b.pngBytes, 8)} ${padLeft(b.elapsedMs.toFixed(1), 7)} ${padLeft(b.warningsCount, 5)} ${padLeft(b.interferences, 5)} ${padLeft(b.detachedParts, 4)}`,
    );
    if (b.error) lines.push(`    ERROR: ${b.error}`);
  }
  lines.push(`  Max turn JSON tokens: ${report.maxTurnJsonTokens}`);
  lines.push('');

  lines.push('Closed-Loop Repairs (1-step MCP repair):');
  lines.push(`  ${padRight('Scenario', 25)} ${padRight('Tool', 29)} ${padRight('Pass', 5)} ${padLeft('Tokens', 7)} ${padLeft('ms', 7)}`);
  for (const r of report.repairs) {
    lines.push(
      `  ${padRight(r.scenario, 25)} ${padRight(r.tool, 29)} ${padRight(r.pass ? 'PASS' : 'FAIL', 5)} ${padLeft(r.repairTokens, 7)} ${padLeft(r.elapsedMs.toFixed(1), 7)}`,
    );
  }
  lines.push(`  Total repair tokens: ${report.repairTokens}`);

  if (report.undocumentedKeys.length > 0) {
    lines.push('');
    lines.push(`Undocumented spec keys: ${JSON.stringify(report.undocumentedKeys)}`);
  }
  return lines.join('\n');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const asJson = process.argv.includes('--json');
  runMcpBenchmark()
    .then((report) => {
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else console.log(formatTable(report));
      if (!report.schemaCoverageOk || report.firstTryPassRate < 1 || report.repairPassRate < 1) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(err?.stack || String(err));
      process.exitCode = 1;
    });
}

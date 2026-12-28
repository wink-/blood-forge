import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createForge } from '../sdk/index.mjs';
import { VERSION } from '../sdk/version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forge = await createForge();
const { units } = forge;
const close = (a, b, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} !≈ ${b} (tol=${tol})`);

function assertValidRgbPng(bytes, expectedW = 1200, expectedH = 800) {
  const buf = Buffer.from(bytes);
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let off = 8, ihdr = null, sawIend = false;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), bitDepth: data[8], colorType: data[9] };
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') { sawIend = true; break; }
    off += 12 + len;
  }
  assert.ok(ihdr && sawIend);
  assert.equal(ihdr.width, expectedW);
  assert.equal(ihdr.height, expectedH);
  assert.equal(ihdr.bitDepth, 8);
  assert.equal(ihdr.colorType, 2);
  const inflated = inflateSync(Buffer.concat(idat));
  assert.equal(inflated.length, expectedH * (expectedW * 3 + 1));
  const colors = new Set();
  for (let y = 0; y < expectedH && colors.size <= 25; y++) {
    const rowOff = y * (expectedW * 3 + 1) + 1;
    for (let x = 0; x < expectedW; x++) {
      const o = rowOff + x * 3;
      colors.add((inflated[o] << 16) | (inflated[o + 1] << 8) | inflated[o + 2]);
      if (colors.size > 25) break;
    }
  }
  assert.ok(colors.size > 25, `Expected labeled shaded PNG colors > 25, got ${colors.size}`);
}

console.log('Testing blood-forge v0.5.0 Agent-Native Platform...');

// 1. Unit parser
close(units.parseLengthMm("5' 6\""), 1676.4);
close(units.parseLengthMm('5ft 6in'), 1676.4);
close(units.parseLengthMm('3/4 in'), 19.05);
close(units.parseLengthMm('1 1/2"'), 38.1);
close(units.parseLengthMm('2.5 m'), 2500);
close(units.parseLengthMm('12 cm'), 120);
close(units.parseLengthMm(42), 42);
close(units.parseMassKg('3000 lb'), 1360.78, 0.1);
close(units.parseMassKg('500 g'), 0.5);
close(units.parseForceN('400 lbf'), 1779.29, 0.1);
close(units.parseForceN('1.8 kN'), 1800);
close(units.parseAngleDeg('45 deg'), 45);
close(units.parseAngleDeg('0.785398 rad'), 45, 0.05);
assert.throws(() => units.parseLengthMm('42 furlongs'), /Unknown length unit/);
console.log('  PASS  1. Natural physical unit parser (metric, imperial, fractions, feet+inches)');

// 2. All 7 declarative builders + zero interference + Shop Markdown + Codemode round-trip
const specs = [
  {
    kind: 'enclosure',
    title: 'Pi 5 Case',
    length: 95,
    width: 65,
    height: 32,
    bossScrew: 'M2.5',
    mountingEars: true,
    cutouts: [
      { face: 'front', type: 'roundedRect', x: -16, y: 8, w: 10, h: 4.2, r: 1.5 },
      { face: 'front', type: 'roundedRect', x: 6, y: 8, w: 7.5, h: 3.8, r: 1.2 },
      { face: 'left', type: 'slot', x: 0, y: 15, len: 22, width: 3 },
      { face: 'top', type: 'circle', x: 0, y: 0, r: 14 },
    ],
  },
  { kind: 'workbench', title: 'Imperial Bench', length: '5 ft', depth: '24 in', height: '34 in', load: '400 lbf', racking: '100 lbf' },
  { kind: 'trailer', title: '5x8 Trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2500 lb', axleOffsetPct: 63 },
  { kind: 'planter', title: 'Cedar Planter', length: '4 ft', width: '20 in', height: '19 in' },
  { kind: 'fountain', title: 'Garden Fountain', basinRadius: '8.5 in', basinHeight: '7 in', draftDeg: 6 },
  {
    kind: 'frame',
    title: 'Steel Gantry',
    nodes: { BL: [0, 0, 0], BR: [2000, 0, 0], TL: [0, 1500, 0], TR: [2000, 1500, 0] },
    supports: { BL: 'fixed', BR: 'fixed' },
    members: [
      { name: 'col_L', ni: 'BL', nj: 'TL' },
      { name: 'col_R', ni: 'BR', nj: 'TR' },
      { name: 'beam', ni: 'TL', nj: 'TR' },
    ],
    loads: [{ kind: 'memberPoint', target: 'beam', dir: 'FY', mag: '-500 lbf', x: 1000 }],
  },
  {
    kind: 'assembly',
    domain: '3d_print',
    title: 'Bracket Pair',
    strictInterference: true,
    parts: [
      { name: 'base', shape: 'box', sx: 80, sy: 6, sz: 40, restOnFloor: 0 },
      { name: 'rib', shape: 'wallWithCutouts', w: 60, h: 30, t: 6, cutouts: [{ type: 'circle', x: 0, y: 15, r: 6 }], placeOnTopOf: 'base' },
    ],
  },
];

for (const sp of specs) {
  const rep = forge.design(sp);
  assert.equal(rep.ok, true, `Builder "${sp.kind}" failed: ${rep.warnings.join('; ')}`);
  assert.equal(rep.interferences.length, 0, `Builder "${sp.kind}" had interferences: ${JSON.stringify(rep.interferences)}`);
  const md = rep.toShopMarkdown();
  assert.ok(md.includes('Shop Build Packet') && md.includes('Engineering Metrics'), `${sp.kind} shop markdown`);
  const cm = rep.toCodemode();
  assert.ok(cm.includes('export async function build') && cm.includes('forge.design'), `${sp.kind} codemode`);
  const compiled = await forge.compileCodemodeScript(cm, forge);
  const roundTrip = await compiled.build(forge, compiled.meta.defaults);
  assert.equal(roundTrip.ok, true, `Builder "${sp.kind}" codemode round-trip failed`);
}
console.log('  PASS  2. All 7 declarative builders (0 interference + Shop Markdown + Codemode round-trip)');

// 3. Constraint optimizer — all 4 scenarios
const optTrailer = await forge.optimize(
  { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '3000 lb', railSection: 'shs_1_5x1_5x0120', crossSection: 'shs_1_5x1_5x0120', axleOffsetPct: 55 },
  { constraints: { minSafetyFactor: 2.5, tongueWeightRange: [11, 13] }, objective: 'mass', direction: 'min' },
);
assert.equal(optTrailer.metAllConstraints, true, `Trailer optimize failed: ${optTrailer.explanation}`);
assert.ok(optTrailer.bestReport.fea.summary.minSafetyFactor >= 2.5);
assert.ok(optTrailer.bestReport.balance.tongueWeightPct >= 11 && optTrailer.bestReport.balance.tongueWeightPct <= 13);
console.log(`  PASS  3a. Optimizer trailer (${optTrailer.iterations} evals, ${optTrailer.elapsedMs} ms, rail=${optTrailer.bestSpec.railSection}, mass=${optTrailer.bestReport.metrics.frameMassKg} kg, SF=${optTrailer.bestReport.metrics.safetyFactor}, TW=${optTrailer.bestReport.metrics.tongueWeightPct}%)`);

const optBench = await forge.optimize(
  { kind: 'workbench', length: 1524, depth: 610, height: 865, load: 1800, racking: 450 },
  { constraints: { maxSheets: 1, minSafetyFactor: 2.0 }, objective: 'waste', direction: 'min', maxEvaluations: 60 },
);
assert.equal(optBench.metAllConstraints, true, `Workbench 1-sheet optimize failed: ${optBench.explanation}`);
assert.equal(optBench.bestReport.sheetNest.sheetsUsed, 1);
console.log(`  PASS  3b. Optimizer workbench 1-sheet (${optBench.iterations} evals, ${optBench.elapsedMs} ms, ${optBench.bestSpec.length}×${optBench.bestSpec.depth} mm, 1 sheet)`);

const optFountain = await forge.optimize(
  { kind: 'fountain', basinRadius: 210, basinHeight: 175, draftDeg: 1 },
  { constraints: { maxWeightKg: 18 }, objective: 'mass', direction: 'min' },
);
assert.equal(optFountain.metAllConstraints, true, `Fountain optimize failed: ${optFountain.explanation}`);
assert.ok(optFountain.bestSpec.draftDeg >= 3 && optFountain.bestReport.metrics.curedWeightKg <= 18);
console.log(`  PASS  3c. Optimizer fountain repair (${optFountain.bestSpec.draftDeg}° draft, ${optFountain.bestReport.metrics.curedWeightKg} kg)`);

const optCode = await forge.optimize(
  {
    code: `export async function build(f, p) {
      const b = f.Solid.box(p.w, 20, 20).restOnFloor();
      return f.assembly('Sweep').add(b).verify('3d_print');
    }`,
    baseParams: { w: 20 },
  },
  { search: { w: [20, 30, 40] }, objective: 'volume', direction: 'max' },
);
assert.equal(optCode.metAllConstraints, true);
assert.equal(optCode.bestParams.w, 40);
console.log('  PASS  3d. Optimizer custom codemode sweep');

// 4. Labeled bitmap-text PNG blueprints (all + single zoomed iso view)
const trailerRep = optTrailer.bestReport;
assertValidRgbPng(forge.renderBlueprintPNG(trailerRep, { view: 'all' }), 1200, 800);
assertValidRgbPng(forge.renderBlueprintPNG(trailerRep, { view: 'iso' }), 1200, 800);
console.log('  PASS  4. Labeled bitmap-text PNG blueprints (view=all & view=iso)');

// 5. Full MCP v0.5 stateful session + shop packet + CLI round-trip
const tmp = mkdtempSync(resolve(tmpdir(), 'bf-v05-'));
const proc = spawn(process.execPath, [resolve(ROOT, 'bin/blood-forge-mcp.mjs')], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
let nextId = 1;
const pending = new Map();
const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
  }
});
const rpc = (method, params = {}) => new Promise((res, rej) => {
  const id = nextId++;
  pending.set(id, { res, rej });
  proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
});

try {
  const init = await rpc('initialize', { protocolVersion: '2024-11-05' });
  assert.equal(init.serverInfo.version, VERSION);
  assert.ok(init.capabilities.prompts);

  const prList = await rpc('prompts/list');
  assert.ok(prList.prompts.some((p) => p.name === 'design-physical-object'));
  const prGet = await rpc('prompts/get', { name: 'design-physical-object', arguments: { goal: 'Pi 5 enclosure' } });
  assert.ok(prGet.messages[0].content.text.includes('Pi 5 enclosure'));

  const resRead = await rpc('resources/read', { uri: 'blood-forge://builders.json' });
  const schemaJson = JSON.parse(resRead.contents[0].text);
  assert.ok(schemaJson.builders.enclosure && schemaJson.builders.trailer);

  const d1 = await rpc('tools/call', { name: 'design', arguments: { spec: specs[0], buildId: 'pi_v1' } });
  assert.equal(JSON.parse(d1.content[0].text).ok, true);
  assertValidRgbPng(Buffer.from(d1.content[1].data, 'base64'), 1200, 800);

  const d2 = await rpc('tools/call', {
    name: 'patch_design',
    arguments: {
      buildId: 'pi_v1',
      newBuildId: 'pi_v2',
      patch: { length: 105, addCutouts: [{ face: 'back', type: 'circle', x: 0, y: 12, r: 4 }] },
    },
  });
  const d2Json = JSON.parse(d2.content[0].text);
  assert.equal(d2Json.ok, true);
  assert.ok(d2Json.diff.partsMoved.length > 0);
  assert.equal(d2Json.diff.interferenceDelta.afterCount, 0);

  const optMcp = await rpc('tools/call', {
    name: 'optimize_design',
    arguments: {
      spec: { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2800 lb', railSection: 'shs_1_5x1_5x0120' },
      goals: { minSafetyFactor: 2.2, tongueWeightRange: [11, 14] },
      objective: 'mass',
      newBuildId: 'trailer_opt',
      includeBlueprintPng: true,
    },
  });
  assert.equal(JSON.parse(optMcp.content[0].text).metAllConstraints, true);
  assertValidRgbPng(Buffer.from(optMcp.content[1].data, 'base64'), 1200, 800);

  const inspCm = await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'pi_v2', section: 'codemode' } });
  assert.ok(inspCm.content[0].text.includes('export async function build'));
  const inspMd = await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'pi_v2', section: 'shopMarkdown' } });
  assert.ok(inspMd.content[0].text.includes('Shop Build Packet'));
  const inspPart = await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'pi_v2', section: 'part', partName: 'enclosure_walls' } });
  assert.equal(JSON.parse(inspPart.content[0].text).part.name, 'enclosure_walls');
  const inspView = await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'trailer_opt', section: 'view', view: 'iso' } });
  assertValidRgbPng(Buffer.from(inspView.content[0].data, 'base64'), 1200, 800);

  const pktDir = resolve(tmp, 'pi_packet');
  const pkt = await rpc('tools/call', { name: 'export_artifacts', arguments: { buildId: 'pi_v2', outDir: pktDir, name: 'pi5', packet: true } });
  const pktJson = JSON.parse(pkt.content[0].text);
  assert.equal(pktJson.ok, true);
  for (const f of ['README_SHOP.md', 'pi5.report.json', 'pi5.blueprint.svg', 'pi5.blueprint.png', 'pi5.stl', 'pi5.3mf', 'pi5.codemode.mjs', 'pi5_bed.3mf', 'pi5_bed.stl']) {
    assert.ok(existsSync(resolve(pktDir, f)), `Missing packet file ${f}`);
  }
  // Ejected codemode script runs cleanly via CLI
  const cmCli = JSON.parse(execFileSync('node', [resolve(ROOT, 'bin/blood-forge.mjs'), 'run', resolve(pktDir, 'pi5.codemode.mjs')], { encoding: 'utf8' }));
  assert.equal(cmCli.ok, true);

  // CLI builders & design --optimize --packet
  const buildersOut = JSON.parse(execFileSync('node', [resolve(ROOT, 'bin/blood-forge.mjs'), 'builders'], { encoding: 'utf8' }));
  assert.ok(buildersOut.builders.enclosure && buildersOut.builders.workbench);
  const cliSpecPath = resolve(tmp, 'bench.json');
  writeFileSync(cliSpecPath, JSON.stringify({ kind: 'workbench', length: 1524, depth: 610 }));
  const cliOutDir = resolve(tmp, 'bench_pkt');
  const cliRes = JSON.parse(execFileSync('node', [
    resolve(ROOT, 'bin/blood-forge.mjs'), 'design',
    '--spec', cliSpecPath,
    '--optimize', JSON.stringify({ constraints: { maxSheets: 1, minSafetyFactor: 2.0 }, objective: 'waste', maxEvaluations: 60 }),
    '--out-dir', cliOutDir, '--out-name', 'bench', '--packet',
  ], { encoding: 'utf8' }));
  assert.equal(cliRes.optimization.metAllConstraints, true);
  assert.ok(existsSync(resolve(cliOutDir, 'bench.dxf')));
  assert.ok(existsSync(resolve(cliOutDir, 'bench.sheet-nest.svg')));
  assert.ok(existsSync(resolve(cliOutDir, 'README_SHOP.md')));
  assert.equal(pktJson.printBedSummary?.partCount, 2, 'MCP enclosure packet should pack 2 merged printable bodies');

  const inspCut = await rpc('tools/call', { name: 'inspect_build', arguments: { buildId: 'trailer_opt', section: 'cutlist' } });
  const inspCutJson = JSON.parse(inspCut.content[0].text);
  assert.ok(inspCutJson.bySection && Object.keys(inspCutJson.bySection).length >= 1, 'inspect_build cutlist should return bySection for trailer');

  // Dogfood regression checks
  const encRep = forge.design(specs[0]);
  assert.equal(encRep.printParts?.length, 2, 'Enclosure should merge into 2 printable bodies');
  assert.deepEqual(encRep.printParts.map((p) => p.name), ['enclosure_body', 'enclosure_lid_assembly']);
  const encBed = encRep.toPrintBed();
  assert.equal(encBed.fitsSinglePlate, true);
  assert.equal(encBed.parts.length, 2);
  for (const pl of encBed.placements) {
    for (const k of ['x', 'z', 'width', 'depth', 'height']) {
      const s = String(pl[k]);
      const dec = s.includes('.') ? s.split('.')[1].length : 0;
      assert.ok(dec <= 2, `print_bed placement ${k}=${s} has >2 decimal places`);
    }
  }
  assert.equal(encRep.metrics.cornerRApplied, 6, 'v0.7.0 3D boolean CSG preserves cornerR=6 with side cutouts');
  const encBodyReport = encRep.printParts[0].validate();
  assert.equal(encBodyReport.isManifold, true, 'Boolean-unioned enclosure_body must be strictly manifold');
  assert.equal(encBodyReport.components, 1, 'Boolean-unioned enclosure_body must be a single component');
  assert.ok(encRep.metrics.bodyMassG > 0 && encRep.metrics.lidMassG > 0, 'Enclosure should split body and lid mass');
  assert.ok(encRep.bom.some((b) => b.item.includes('Body')) && encRep.bom.some((b) => b.item.includes('Lid')), 'BOM should separate body and lid filament');
  const earL = encRep.parts.find((p) => p.solid.name === 'mount_ear_l')?.solid;
  assert.ok(earL && earL.color[2] > earL.color[1], `mount_ear_l should be body-blue, got [${earL?.color}]`);

  // Optimized trailer checks: real miter angle, steelVolumeCm3, catalog IDs in feaHotspots, continuous per-section sticks, exact codemode SF
  assert.equal(trailerRep.metrics.tongueMiterDeg, 34, '5x8 trailer with 1150mm tongue should have 34 deg A-frame miter');
  assert.ok(trailerRep.metrics.steelVolumeCm3 > 0, 'Trailer must report steelVolumeCm3 excluding tires/rims');
  assert.ok(trailerRep.feaHotspots.length > 0);
  const hsSec = trailerRep.feaHotspots[0].section;
  assert.ok(hsSec !== 'RAIL' && hsSec !== 'CROSS' && Boolean(forge.Catalog.sections[hsSec]), `Expected real catalog section ID in feaHotspots, got ${hsSec}`);
  assert.ok(trailerRep.cutListsBySection && Object.keys(trailerRep.cutListsBySection).length >= 1, 'Trailer must emit cutListsBySection');
  const allLabels = [];
  for (const st of trailerRep.cutList.sticks) {
    assert.ok(st.section, 'Trailer cut-list stick must tag section');
    assert.ok(st.cuts.every((c) => c.section === st.section), `Stick #${st.stick} mixed sections`);
    for (const c of st.cuts) allLabels.push(c.label);
  }
  assert.ok(allLabels.includes('rail_L') && allLabels.includes('rail_R'), 'Trailer cut-list must use continuous rail_L/rail_R');
  const trCm = trailerRep.toCodemode();
  const trCompiled = await forge.compileCodemodeScript(trCm, forge);
  const trRoundTrip = await trCompiled.build(forge, trCompiled.meta.defaults);
  assert.equal(trRoundTrip.metrics.safetyFactor, trailerRep.metrics.safetyFactor, 'Trailer codemode round-trip must preserve exact safetyFactor');

  // Optimizer goals alias, searchUsed, and stride sampling across oversized grid
  const optStride = await forge.optimize(
    {
      code: `export async function build(f, p) {
        const b = f.Solid.box(p.w, 20, 20).restOnFloor();
        return f.assembly('Stride').add(b).verify('3d_print');
      }`,
      baseParams: { w: 20 },
    },
    { goals: { ok: true }, search: { w: [20, 25, 30, 35, 40, 45, 50, 55, 60] }, objective: 'volume', direction: 'max', maxEvaluations: 5 },
  );
  assert.equal(optStride.metAllConstraints, true);
  assert.ok(optStride.searchUsed && Array.isArray(optStride.searchUsed.w), 'Optimizer must return searchUsed');
  assert.equal(optStride.bestParams.w, 60, `Stride-sampling should reach final grid candidate 60, got ${optStride.bestParams.w}`);

  // CLI builders <kind>, design --optimize with "goals" alias, and --json without --out-dir leaves CWD clean
  const encSchemaOut = JSON.parse(execFileSync('node', [resolve(ROOT, 'bin/blood-forge.mjs'), 'builders', 'enclosure'], { encoding: 'utf8' }));
  assert.equal(encSchemaOut.kind, 'enclosure');
  assert.ok(encSchemaOut.params?.cutouts?.note && encSchemaOut.params?.bosses?.note);

  const cliGoalsRes = JSON.parse(execFileSync('node', [
    resolve(ROOT, 'bin/blood-forge.mjs'), 'design',
    '--spec', cliSpecPath,
    '--optimize', JSON.stringify({ goals: { maxSheets: 1, minSafetyFactor: 2.0 }, objective: 'waste', maxEvaluations: 60 }),
    '--json',
  ], { cwd: tmp, encoding: 'utf8' }));
  assert.equal(cliGoalsRes.optimization.metAllConstraints, true);
  assert.ok(Array.isArray(cliGoalsRes.optimization.topCandidates) && cliGoalsRes.optimization.topCandidates.length > 0);
  assert.ok(cliGoalsRes.optimization.searchUsed);

  const cleanDir = resolve(tmp, 'clean_cwd');
  writeFileSync(resolve(tmp, 'clean_enc.json'), JSON.stringify({ kind: 'enclosure', title: 'No Stray File', length: 90, width: 60, height: 30 }));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(cleanDir, { recursive: true });
  execFileSync('node', [resolve(ROOT, 'bin/blood-forge.mjs'), 'design', '--spec', resolve(tmp, 'clean_enc.json'), '--json'], { cwd: cleanDir, encoding: 'utf8' });
  assert.deepEqual(readdirSync(cleanDir), [], 'CLI design --json without --out-dir must not write stray files to CWD');

  // v0.6.1 MCP inspect_build vision options (back, sectionPct, overhang, detail=fast, orbit+part)
  const vBackCut = await rpc('tools/call', {
    name: 'inspect_build',
    arguments: { buildId: 'pi_v2', section: 'view', view: 'back', sectionPct: 55, colorBy: 'overhang', detail: 'fast' },
  });
  assertValidRgbPng(Buffer.from(vBackCut.content[0].data, 'base64'), 960, 640);
  const vOrbitPart = await rpc('tools/call', {
    name: 'inspect_build',
    arguments: { buildId: 'pi_v2', section: 'view', yawDeg: -135, pitchDeg: 28, colorBy: 'part', edges: false },
  });
  assertValidRgbPng(Buffer.from(vOrbitPart.content[0].data, 'base64'), 1200, 800);

  // v0.6.1 CLI render flags
  const cliViewDir = resolve(tmp, 'cli_view');
  execFileSync('node', [
    resolve(ROOT, 'bin/blood-forge.mjs'), 'design',
    '--spec', resolve(tmp, 'clean_enc.json'),
    '--view', 'back', '--section-pct', '55', '--color-by', 'part', '--detail', 'fast', '--no-edges',
    '--out-dir', cliViewDir, '--out-name', 'enc_v', '--png',
  ], { encoding: 'utf8' });
  const cliPng = readFileSync(resolve(cliViewDir, 'enc_v.blueprint.png'));
  assertValidRgbPng(cliPng, 960, 640);

  console.log('  PASS  5. MCP v0.6.1 session, vision options, dogfood regressions, shop packet & CLI round-trip');
} finally {
  proc.stdin.end();
  await new Promise((res) => proc.once('exit', res));
  rl.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log('\nALL v0.5.0 AGENT PLATFORM CHECKS PASSED!');

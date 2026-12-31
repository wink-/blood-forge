// Phase 3 verification suite: starter stdlib components (`clevis-bracket`,
// `caster-wheel`, `nema-stepper`), corner-fuzz verifier, layered local library,
// `blood-forge lib` CLI, 15-tool stdio MCP agent loop, and stdlib showcase PNG.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  createForge,
  defineComponent,
  computeHardwareBomRollup,
  clevisBracketComponent,
  casterWheelComponent,
  nemaStepperComponent,
  gasStrutComponent,
  hydraulicCylinderComponent,
  mahiong100nGasStrutPreset,
  verifyComponent,
  formatVerifyFailures,
  Port,
} from '../sdk/index.mjs';
import { createComponentLibrary } from '../sdk/library.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI_BIN = resolve(ROOT, 'bin/blood-forge.mjs');
const MCP_BIN = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const ARTIFACT_DIR = resolve(ROOT, '.blood');
const SHOWCASE_PNG_PATH = join(ARTIFACT_DIR, 'phase3_stdlib_components.png');

function assertWatertight(solid, label) {
  const rep = solid.validate();
  assert.equal(rep.isManifold, true, `${label} is not manifold: ${JSON.stringify(rep)}`);
  assert.equal(rep.openEdges, 0, `${label} openEdges=${rep.openEdges}`);
  assert.equal(rep.nonManifoldEdges, 0, `${label} nonManifoldEdges=${rep.nonManifoldEdges}`);
  assert.ok(rep.volumeMm3 > 0, `${label} volume must be > 0, got ${rep.volumeMm3}`);
  return rep;
}

function assertLinearRgb(parts, label) {
  for (const part of parts) {
    const c = part.color;
    assert.ok(Array.isArray(c) && c.length === 3, `${label}.${part.name} color must be linear RGB [r,g,b], got ${JSON.stringify(c)}`);
    for (let i = 0; i < 3; i++) {
      assert.equal(typeof c[i], 'number', `${label}.${part.name} color[${i}] must be number`);
      assert.ok(Number.isFinite(c[i]) && c[i] >= 0 && c[i] <= 1, `${label}.${part.name} color[${i}]=${c[i]} out of [0..1]`);
    }
  }
}

function assertPngValid(bytes, label) {
  assert.ok(bytes instanceof Uint8Array || Buffer.isBuffer(bytes), `${label} must be Uint8Array/Buffer`);
  assert.ok(bytes.length > 2000, `${label} PNG too small: ${bytes.length} bytes`);
  assert.deepEqual(
    Array.from(bytes.slice(0, 8)),
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    `${label} missing PNG signature`,
  );
}

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function runCli(args, cwd = ROOT) {
  try {
    const stdout = execFileSync(process.execPath, [CLI_BIN, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ? String(err.stdout) : '',
      stderr: err.stderr ? String(err.stderr) : '',
    };
  }
}

class McpClient {
  constructor() {
    this.proc = spawn(process.execPath, [MCP_BIN], {
      cwd: ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
    this.proc.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString('utf8');
    });
    this.rl = readline.createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.rl.on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        throw new Error(`Non-JSON line written to MCP stdout: ${line}\nstderr: ${this.stderr}`);
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(`RPC error ${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
      }
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  notify(method, params = {}) {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async close() {
    this.proc.stdin.end();
    await new Promise((res) => this.proc.once('exit', res));
    this.rl.close();
  }
}

function makeBrokenSource(id = 'bad-slider') {
  return `import { defineComponent, Frame3D, Port } from 'blood-forge/component';

export default defineComponent({
  id: '${id}',
  version: '1.0.0',
  title: 'Intentionally Broken Slider',
  params: {
    length: { type: 'length', default: '30 mm', min: '20 mm', max: '60 mm', label: 'Slider Position' },
  },
  build(forge, p) {
    const stopper = forge.Solid.box(10, 10, 10, true, { name: 'stopper', color: [0.6, 0.2, 0.2] })
      .translate(60, 5, 0);
    const lug = forge.Solid.box(8, 8, 8, true, { name: 'lug', color: [0.2, 0.5, 0.8] })
      .translate(p.length, 5, 0);
    return {
      parts: [stopper, lug],
      ports: {
        base: new Port('base', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }),
      },
      metrics: { lengthMm: p.length },
    };
  },
});
`;
}

function makeValidCollarSource(id = 'flange-collar', title = 'Custom Flange Collar') {
  return `import { defineComponent, Frame3D, Port } from 'blood-forge/component';

export default defineComponent({
  id: '${id}',
  version: '1.0.0',
  title: '${title}',
  domain: 'mechanical',
  role: 'part',
  tags: ['collar', 'flange', 'spacer', 'custom'],
  sourcing: { kind: 'fabricated', notes: 'Machined flange collar.' },
  params: {
    boreDia: { type: 'length', default: '12 mm', min: '6 mm', max: '24 mm', label: 'Bore Diameter' },
    outerDia: { type: 'length', default: '32 mm', min: (p) => p.boreDia + 8, max: '64 mm', label: 'Outer Diameter' },
    height: { type: 'length', default: '16 mm', min: '6 mm', max: '40 mm', label: 'Height' },
  },
  build(forge, p) {
    const { CrossSection } = forge;
    const ring = CrossSection.circle(p.outerDia * 0.5, 28).subtract(CrossSection.circle(p.boreDia * 0.5, 24));
    const body = Frame3D.XZ(0).extrude(ring, p.height, {
      meta: { name: 'collar_body', material: '6061-T6 Aluminum', color: [0.74, 0.78, 0.82], metalness: 0.88, roughness: 0.28 },
    });
    return {
      parts: [body],
      ports: {
        bottom_face: new Port('bottom_face', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }),
        top_face: new Port('top_face', Frame3D.fromOriginNormal([0, p.height, 0], [0, 1, 0], [1, 0, 0]), { kind: 'face' }),
        bore_axis: new Port('bore_axis', Frame3D.fromOriginNormal([0, p.height * 0.5, 0], [0, 1, 0], [1, 0, 0]), { kind: 'shaft', dia: p.boreDia }),
      },
      metrics: { boreDiaMm: p.boreDia, outerDiaMm: p.outerDia, heightMm: p.height },
    };
  },
});
`;
}

function makeCasterPresetObject(id = 'shop-4in-swivel-caster') {
  return {
    id,
    component: 'caster-wheel',
    title: 'Shop 4" Locking Swivel Caster (4-Pack)',
    params: {
      wheelDia: '100 mm',
      wheelWidth: '32 mm',
      overallHeight: '128 mm',
      swivel: true,
      brake: true,
      treadMaterial: 'polyurethane',
      loadRatingLb: 350,
    },
    sourcing: {
      kind: 'cots',
      vendor: 'McMaster-Carr',
      brand: 'ShopCast',
      sku: '2409T42',
      url: 'https://www.mcmaster.com/2409T42/',
      packQty: 4,
      priceUsd: 39.96,
      pricePer: 'pack',
      loadRatingLb: 350,
    },
    tags: ['caster', 'locking', '4in', 'shop'],
    notes: 'Custom verified COTS caster preset.',
  };
}

mkdirSync(ARTIFACT_DIR, { recursive: true });
const forge = await createForge();
const origRegistry = forge.components;

console.log('Testing Phase 3 Library (starter components, corner-fuzz verifier, layered library, CLI lib, 15-tool MCP, showcase PNG)...');

// 1. Starter components: clevis-bracket, caster-wheel, nema-stepper
{
  // 1a. clevis-bracket
  assert.equal(clevisBracketComponent.role, 'part');
  assert.equal(clevisBracketComponent.sourcing.kind, 'fabricated');
  const cb = clevisBracketComponent.build(forge, {});
  assert.equal(cb.parts.length, 3);
  for (const part of cb.parts) assertWatertight(part, `clevis-bracket.${part.name}`);
  assertLinearRgb(cb.parts, 'clevis-bracket');
  for (const key of ['pinShearSF', 'earBearingSF', 'earTearoutSF', 'weldThroatSF', 'weldLegMm', 'governingSF', 'massKg']) {
    assert.equal(typeof cb.metrics[key], 'number', `clevis-bracket missing numeric metric ${key}`);
    assert.ok(Number.isFinite(cb.metrics[key]) && cb.metrics[key] > 0, `clevis-bracket metric ${key}=${cb.metrics[key]}`);
  }
  assert.equal(cb.polyNest.length, 2, 'clevis-bracket polyNest has base_plate + ear_plate definitions');
  const polyTotalQty = cb.polyNest.reduce((acc, e) => acc + e.qty, 0);
  assert.equal(polyTotalQty, 3, `Expected 3 total nested plates (1 base + 2 ears), got ${polyTotalQty}`);
  assert.deepEqual(cb.polyNest.map((e) => [e.label, e.qty]), [['base_plate', 1], ['ear_plate', 2]]);
  const pinPort = cb.getPort('pin_axis');
  const mountPort = cb.getPort('mount_face');
  assert.ok(pinPort instanceof Port && mountPort instanceof Port);
  assert.deepEqual(pinPort.frame.zAxis.map((v) => +v.toFixed(4)), [0, 0, 1]);
  assert.deepEqual(mountPort.frame.zAxis.map((v) => +v.toFixed(4)), [0, -1, 0]);
  assert.equal(mountPort.origin[1], 0);
  const cb4 = clevisBracketComponent.build(forge, { holeCount: 4, material: 'stainless_304' });
  assert.equal(cb4.getPort('mount_face').meta.holeCount, 4);
  for (const part of cb4.parts) assertWatertight(part, `clevis-bracket-4h.${part.name}`);

  // 1b. caster-wheel
  const cwSwivel = casterWheelComponent.build(forge, { swivel: true, brake: false });
  const cwRigid = casterWheelComponent.build(forge, { swivel: false, brake: false });
  const cwBrake = casterWheelComponent.build(forge, { swivel: true, brake: true, overallHeight: '132 mm' });
  for (const [label, inst] of [['caster-swivel', cwSwivel], ['caster-rigid', cwRigid], ['caster-brake', cwBrake]]) {
    for (const part of inst.parts) assertWatertight(part, `${label}.${part.name}`);
    assertLinearRgb(inst.parts, label);
  }
  assert.equal(cwSwivel.keepouts.length, 1);
  assert.equal(cwSwivel.keepouts[0].name, 'swivel_clearance');
  assert.equal(cwSwivel.keepouts[0].role, 'keepout');
  assertWatertight(cwSwivel.keepouts[0], 'caster-wheel.swivel_clearance');
  assert.equal(cwRigid.keepouts.length, 0, 'rigid caster must not have swivel keep-out');
  assert.ok(!cwSwivel.parts.some((p) => p.name === 'brake_pedal'));
  assert.ok(cwBrake.parts.some((p) => p.name === 'brake_pedal'), 'brake: true must add brake_pedal');
  const floorPort = cwBrake.getPort('floor_contact');
  const topPort = cwBrake.getPort('mount_plate');
  assert.equal(floorPort.origin[1], 0);
  assert.equal(floorPort.kind, 'face');
  assert.equal(floorPort.meta.subtype, 'contact');
  assert.equal(topPort.origin[1], 132);

  // 1c. nema-stepper
  const nemaExpected = {
    nema17: { flange: 42.3, boltSquare: 31.0, pilotDia: 22.0, boltDia: 3.0 },
    nema23: { flange: 57.2, boltSquare: 47.14, pilotDia: 38.1, boltDia: 5.2 },
    nema34: { flange: 86.0, boltSquare: 69.6, pilotDia: 73.0, boltDia: 6.5 },
  };
  for (const [size, exp] of Object.entries(nemaExpected)) {
    const inst = nemaStepperComponent.build(forge, { size, dFlat: true, rearShaft: true, connectorDir: '+Z' });
    for (const part of inst.parts) assertWatertight(part, `${size}.${part.name}`);
    assertLinearRgb(inst.parts, size);
    const fm = inst.getPort('face_mount');
    assert.equal(fm.meta.flangeMm, exp.flange);
    assert.equal(fm.meta.boltSquareMm, exp.boltSquare);
    assert.equal(fm.meta.pilotDiaMm, exp.pilotDia);
    assert.equal(fm.meta.boltDiaMm, exp.boltDia);
    assert.equal(inst.metrics.flangeMm, exp.flange);
    assert.equal(inst.metrics.boltSquareMm, exp.boltSquare);
    assert.equal(inst.metrics.pilotDiaMm, exp.pilotDia);
    assert.ok(inst.parts.some((p) => p.name === 'rear_shaft'), `${size} missing rear_shaft`);
    assert.ok(inst.parts.some((p) => p.name === 'connector_block'), `${size} missing connector_block`);
    const ko = inst.keepouts.find((k) => k.name === 'connector_clearance');
    assert.ok(ko && ko.role === 'keepout', `${size} missing connector_clearance keep-out`);
    assertWatertight(ko, `${size}.connector_clearance`);
    const koSize = ko.bbox().size;
    assert.ok(Math.abs(koSize[2] - 24) < 0.05, `${size} +Z keepout depth=${koSize[2]}, expected 24 mm`);
    const connPort = inst.getPort('connector');
    assert.equal(connPort.kind, 'generic');
    assert.equal(connPort.meta.subtype, 'connector');
    assert.deepEqual(connPort.frame.zAxis.map((v) => +v.toFixed(4)), [0, 0, 1]);
  }
  const nFlat = nemaStepperComponent.build(forge, { size: 'nema17', dFlat: true, rearShaft: false });
  const nRound = nemaStepperComponent.build(forge, { size: 'nema17', dFlat: false, rearShaft: false });
  assert.ok(!nFlat.parts.some((p) => p.name === 'rear_shaft'));
  const flatVol = nFlat.parts.find((p) => p.name === 'output_shaft').validate().volumeMm3;
  const roundVol = nRound.parts.find((p) => p.name === 'output_shaft').validate().volumeMm3;
  assert.ok(flatVol < roundVol, `Expected D-flat shaft volume (${flatVol}) < round shaft volume (${roundVol})`);

  console.log('  PASS  1. Starter components (clevis-bracket, caster-wheel, nema-stepper 17/23/34): watertight, linear RGB, ports, keep-outs & metrics');
}

// 2. Corner-fuzz verifier (verifyComponent / formatVerifyFailures)
{
  const targets = [
    ['gas-strut', gasStrutComponent, {}],
    ['hydraulic-cylinder', hydraulicCylinderComponent, {}],
    ['clevis-bracket', clevisBracketComponent, {}],
    ['caster-wheel', casterWheelComponent, {}],
    ['nema-stepper', nemaStepperComponent, {}],
    [
      'mahiong-100n-10in-gas-strut',
      mahiong100nGasStrutPreset,
      { overrides: [{ baseMount: 'ball_stud' }, { baseMount: 'clevis' }, { rodMount: 'clevis' }] },
    ],
  ];
  const timings = [];
  for (const [label, def, opts] of targets) {
    const res = verifyComponent(forge, def, opts);
    assert.equal(res.ok, true, `${label} failed corner-fuzz:\n${formatVerifyFailures(res)}`);
    assert.equal(res.verified, true);
    assert.equal(res.failedCases, 0);
    assert.equal(res.failures.length, 0);
    assert.ok(res.elapsedMs < 2500, `${label} took ${res.elapsedMs} ms (>= 2500 ms limit)`);
    timings.push(`${label}=${res.passedCases}/${res.casesRun}(${res.elapsedMs}ms)`);
  }

  // Negative test: hardcoded magic number collides when length hits max
  const brokenDef = defineComponent({
    id: 'broken-magic-slider',
    version: '1.0.0',
    title: 'Broken Magic Slider',
    params: {
      length: { type: 'length', default: '30 mm', min: '20 mm', max: '60 mm', label: 'Length' },
    },
    build(fg, p) {
      const stopper = fg.Solid.box(10, 10, 10, true, { name: 'stopper', color: [0.6, 0.2, 0.2] }).translate(60, 5, 0);
      const lug = fg.Solid.box(8, 8, 8, true, { name: 'lug', color: [0.2, 0.5, 0.8] }).translate(p.length, 5, 0);
      return {
        parts: [stopper, lug],
        ports: { base: new Port('base', fg.Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }) },
      };
    },
  });
  const badVer = verifyComponent(forge, brokenDef);
  assert.equal(badVer.ok, false, 'Expected broken component to fail verifyComponent');
  assert.equal(badVer.verified, false);
  const hit = badVer.failures.find((f) => f.caseName === 'length=max' && f.kind === 'internal_interference');
  assert.ok(hit, `Expected length=max internal_interference failure, got ${JSON.stringify(badVer.failures)}`);
  assert.ok(
    hit.part && hit.part.includes('stopper') && hit.part.includes('lug'),
    `Expected colliding part names in hit.part: ${JSON.stringify(hit)}`,
  );
  const formatted = formatVerifyFailures(badVer);
  assert.ok(formatted.includes('length=max') && formatted.includes('internal_interference') && formatted.includes('stopper') && formatted.includes('lug'));

  console.log(`  PASS  2. Corner-fuzz verifier: 6/6 built-ins passed [${timings.join(', ')}]; broken slider caught at length=max`);
}

// 3. Layered local library (project > global > builtin)
{
  const tmpRoot = mkdtempSync(join(tmpdir(), 'bf-p3-lib-'));
  const projectDir = join(tmpRoot, 'project', 'components');
  const globalDir = join(tmpRoot, 'global', 'components');
  try {
    const lib = createComponentLibrary({ projectDir, globalDir });

    // 3a. Broken .bf.mjs rejected (not written)
    const badSrc = makeBrokenSource('bad-slider');
    const rej = lib.saveComponent(forge, badSrc, { scope: 'project' });
    assert.equal(rej.ok, false);
    assert.equal(rej.saved, false);
    assert.equal(rej.verified, false);
    assert.equal(existsSync(join(projectDir, 'bad-slider.bf.mjs')), false, 'Rejected component must not be written');
    assert.equal(existsSync(join(projectDir, 'bad-slider.meta.json')), false, 'Rejected meta must not be written');
    assert.ok(rej.message.includes('length=max'));

    // 3b. Broken .bf.mjs with draft: true written as unverified draft
    const draftRes = lib.saveComponent(forge, badSrc, { scope: 'project', draft: true });
    assert.equal(draftRes.ok, true);
    assert.equal(draftRes.saved, true);
    assert.equal(draftRes.draft, true);
    assert.equal(draftRes.verified, false);
    assert.equal(existsSync(join(projectDir, 'bad-slider.bf.mjs')), true);
    const draftMeta = JSON.parse(readFileSync(join(projectDir, 'bad-slider.meta.json'), 'utf8'));
    assert.equal(draftMeta.draft, true);
    assert.equal(draftMeta.verified, false);

    // 3c. Fix & save valid custom flange-collar -> verified + matching sha256 & portsSummary
    const collarProjectSrc = makeValidCollarSource('flange-collar', 'Project Flange Collar');
    const collarGlobalSrc = makeValidCollarSource('flange-collar', 'Global Flange Collar');
    const saveGlobal = lib.saveComponent(forge, collarGlobalSrc, { scope: 'global' });
    assert.equal(saveGlobal.ok, true);
    assert.equal(saveGlobal.saved, true);
    assert.equal(saveGlobal.verified, true);
    assert.equal(lib.inspect('flange-collar', forge).manifest.title, 'Global Flange Collar');
    assert.equal(lib.inspect('flange-collar', forge).scope, 'global');

    const saveProj = lib.saveComponent(forge, collarProjectSrc, { scope: 'project' });
    assert.equal(saveProj.ok, true);
    assert.equal(saveProj.saved, true);
    assert.equal(saveProj.verified, true);
    const sidecar = JSON.parse(readFileSync(saveProj.metaFile, 'utf8'));
    assert.equal(sidecar.sha256, sha256Hex(collarProjectSrc));
    assert.equal(sidecar.verified, true);
    assert.equal(sidecar.draft, false);
    assert.ok(sidecar.portsSummary && sidecar.portsSummary.bottom_face && sidecar.portsSummary.top_face && sidecar.portsSummary.bore_axis);

    // 3d. Layer precedence: project > global > builtin
    assert.equal(lib.inspect('flange-collar', forge).scope, 'project');
    assert.equal(lib.inspect('flange-collar', forge).manifest.title, 'Project Flange Collar');
    const overrideBuiltinGlobal = makeValidCollarSource('clevis-bracket', 'Global Clevis Override');
    assert.equal(lib.saveComponent(forge, overrideBuiltinGlobal, { scope: 'global' }).ok, true);
    assert.equal(lib.inspect('clevis-bracket', forge).scope, 'global');
    assert.equal(lib.inspect('clevis-bracket', forge).manifest.title, 'Global Clevis Override');
    const overrideBuiltinProj = makeValidCollarSource('clevis-bracket', 'Project Clevis Override');
    assert.equal(lib.saveComponent(forge, overrideBuiltinProj, { scope: 'project' }).ok, true);
    assert.equal(lib.inspect('clevis-bracket', forge).scope, 'project');
    assert.equal(lib.inspect('clevis-bracket', forge).manifest.title, 'Project Clevis Override');

    // 3e. Save custom COTS .part.json preset + hardware BOM rollup
    const presetObj = makeCasterPresetObject('shop-4in-swivel-caster');
    const savePre = lib.savePreset(forge, presetObj, { scope: 'project' });
    assert.equal(savePre.ok, true);
    assert.equal(savePre.saved, true);
    assert.equal(savePre.verified, true);
    assert.equal(savePre.file, join(projectDir, 'catalog', 'shop-4in-swivel-caster.part.json'));
    assert.equal(existsSync(savePre.file), true);
    assert.equal(existsSync(savePre.metaFile), true);
    const builtPreset = lib.build(forge, 'shop-4in-swivel-caster', {});
    assert.equal(builtPreset.report.ok, true);
    assert.equal(builtPreset.report.hardwareBom.items[0].sku, '2409T42');
    assert.equal(builtPreset.report.hardwareBom.totalUsd, 39.96);
    const rollup5 = computeHardwareBomRollup(Array.from({ length: 5 }, () => ({
      id: 'shop-4in-swivel-caster',
      presetId: 'shop-4in-swivel-caster',
      title: presetObj.title,
      qty: 1,
      sourcing: presetObj.sourcing,
    })));
    assert.equal(rollup5.items[0].neededQty, 5);
    assert.equal(rollup5.items[0].packsToBuy, 2);
    assert.equal(rollup5.totalUsd, 79.92);

    // 3f. forge.components = lib.asRegistry() resolves custom saved flange-collar in declarative + codemode
    forge.components = lib.asRegistry();
    const declCompRep = forge.design({
      kind: 'assembly',
      title: 'Declarative Custom Component (components[])',
      components: [
        { use: 'flange-collar', as: 'collar_a', params: { boreDia: '10 mm', outerDia: '30 mm', height: '14 mm' }, allowFloating: true },
      ],
    });
    assert.equal(declCompRep.ok, true, `Declarative components[] failed: ${JSON.stringify(declCompRep.warnings)}`);
    assert.equal(declCompRep.components[0].as, 'collar_a');

    const declPartsRep = forge.design({
      kind: 'assembly',
      title: 'Declarative Custom Component (parts[])',
      parts: [
        { use: 'flange-collar', as: 'collar_b', params: { height: '20 mm' }, allowFloating: true },
      ],
    });
    assert.equal(declPartsRep.ok, true, `Declarative parts[] failed: ${JSON.stringify(declPartsRep.warnings)}`);
    assert.equal(declPartsRep.components[0].as, 'collar_b');

    const codeAsm = forge.assembly('Codemode Custom Component');
    codeAsm.addComponent('flange-collar', { outerDia: '40 mm' }, { as: 'collar_c', allowFloating: true });
    const codeRep = codeAsm.verify();
    assert.equal(codeRep.ok, true, `Codemode addComponent failed: ${JSON.stringify(codeRep.warnings)}`);
    assert.ok(codeRep.ports['collar_c.top_face']);

    console.log('  PASS  3. Layered library (project > global > builtin): reject/draft/save/sha256/portsSummary/preset BOM/declarative & codemode');
  } finally {
    forge.components = origRegistry;
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// 4. CLI `blood-forge lib` end-to-end
{
  const tmpRoot = mkdtempSync(join(tmpdir(), 'bf-p3-cli-'));
  const projDir = join(tmpRoot, 'components');
  const outDir = join(tmpRoot, 'out');
  const badFile = join(tmpRoot, 'bad-slider.bf.mjs');
  const goodFile = join(tmpRoot, 'flange-collar.bf.mjs');
  const presetFile = join(tmpRoot, 'shop-4in-swivel-caster.part.json');
  try {
    writeFileSync(badFile, makeBrokenSource('cli-bad-slider'), 'utf8');
    writeFileSync(goodFile, makeValidCollarSource('cli-flange-collar', 'CLI Flange Collar'), 'utf8');
    writeFileSync(presetFile, JSON.stringify(makeCasterPresetObject('cli-swivel-caster'), null, 2), 'utf8');

    const listRes = runCli(['lib', 'list', '--project-dir', projDir]);
    assert.equal(listRes.status, 0, listRes.stderr || listRes.stdout);
    const listJson = JSON.parse(listRes.stdout);
    assert.ok(listJson.ok && listJson.count >= 6, `Expected >=6 builtins, got ${listJson.count}`);

    const searchRes = runCli(['lib', 'search', 'nema', '--project-dir', projDir]);
    assert.equal(searchRes.status, 0);
    assert.ok(JSON.parse(searchRes.stdout).items.some((i) => i.id === 'nema-stepper'));

    const inspRes = runCli(['lib', 'inspect', 'clevis-bracket', '--project-dir', projDir]);
    assert.equal(inspRes.status, 0);
    assert.ok(JSON.parse(inspRes.stdout).ports.pin_axis);

    const verRes = runCli(['lib', 'verify', 'clevis-bracket', '--project-dir', projDir]);
    assert.equal(verRes.status, 0);
    assert.equal(JSON.parse(verRes.stdout).ok, true);

    const saveBad = runCli(['lib', 'save', badFile, '--project-dir', projDir]);
    assert.equal(saveBad.status, 1, 'Expected broken lib save to exit 1');
    assert.equal(JSON.parse(saveBad.stdout).saved, false);
    assert.equal(existsSync(join(projDir, 'cli-bad-slider.bf.mjs')), false);

    const saveGood = runCli(['lib', 'save', goodFile, '--project-dir', projDir]);
    assert.equal(saveGood.status, 0, saveGood.stdout);
    assert.equal(JSON.parse(saveGood.stdout).verified, true);

    const impRes = runCli(['lib', 'import', presetFile, '--project-dir', projDir]);
    assert.equal(impRes.status, 0, impRes.stdout);
    assert.equal(JSON.parse(impRes.stdout).saved, true);

    const buildRes = runCli([
      'lib', 'build', 'cli-swivel-caster',
      '--params', JSON.stringify({ swivelAngleDeg: 25 }),
      '--packet', '--show-ports',
      '--units', 'in_frac',
      '--out-dir', outDir,
      '--out-name', 'caster_pkt',
      '--project-dir', projDir,
    ]);
    assert.equal(buildRes.status, 0, buildRes.stderr || buildRes.stdout);
    const shopPath = join(outDir, 'README_SHOP.md');
    assert.ok(existsSync(shopPath), 'CLI lib build --packet missing README_SHOP.md');
    const shopMd = readFileSync(shopPath, 'utf8');
    assert.ok(shopMd.includes('## Hardware & Purchased Parts BOM'), 'README_SHOP.md missing Hardware BOM header');
    assert.ok(shopMd.includes('2409T42') && shopMd.includes('$39.96'), 'README_SHOP.md missing SKU/price');
    const pngPath = join(outDir, 'caster_pkt.blueprint.png');
    assert.ok(existsSync(pngPath), 'CLI lib build --packet missing caster_pkt.blueprint.png');
    assertPngValid(readFileSync(pngPath), 'caster_pkt.blueprint.png');

    console.log('  PASS  4. CLI `blood-forge lib` e2e: list/search/inspect/verify/save(reject+ok)/import/build --packet --show-ports');
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// 5. Stdio MCP server (15 tools + full Phase 3 agent loop)
{
  const client = new McpClient();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'bf-p3-mcp-'));
  const projDir = join(tmpRoot, 'components');
  const expDir = join(tmpRoot, 'exports');
  try {
    await client.request('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'p3-test', version: '1.0' } });
    client.notify('notifications/initialized');

    const toolList = await client.request('tools/list');
    const names = toolList.tools.map((t) => t.name);
    assert.equal(names.length, 15, `Expected exactly 15 MCP tools, got ${names.length}: ${names.join(', ')}`);
    for (const req of ['search_components', 'inspect_component', 'save_component', 'save_preset', 'build_component']) {
      assert.ok(names.includes(req), `Missing MCP tool ${req}`);
    }

    // search_components
    const searchRes = await client.request('tools/call', {
      name: 'search_components',
      arguments: { query: 'nema', projectDir: projDir },
    });
    assert.ok(JSON.parse(searchRes.content[0].text).items.some((i) => i.id === 'nema-stepper'));

    // inspect_component with live preview PNG
    const inspRes = await client.request('tools/call', {
      name: 'inspect_component',
      arguments: { id: 'clevis-bracket', projectDir: projDir, includePreviewPng: true },
    });
    assert.equal(inspRes.content.length, 2);
    assert.ok(JSON.parse(inspRes.content[0].text).ports.pin_axis);
    assert.equal(inspRes.content[1].type, 'image');
    assertPngValid(Buffer.from(inspRes.content[1].data, 'base64'), 'mcp.inspect_component');

    // save_component: broken rejected as structured JSON (NOT isError)
    const badSave = await client.request('tools/call', {
      name: 'save_component',
      arguments: { source: makeBrokenSource('mcp-bad-slider'), projectDir: projDir },
    });
    assert.ok(!badSave.isError, 'save_component rejection must return structured JSON without isError');
    const badSaveJson = JSON.parse(badSave.content[0].text);
    assert.equal(badSaveJson.ok, false);
    assert.equal(badSaveJson.saved, false);
    assert.equal(existsSync(join(projDir, 'mcp-bad-slider.bf.mjs')), false);

    // save_component: fixed valid saved & verified
    const goodSave = await client.request('tools/call', {
      name: 'save_component',
      arguments: { source: makeValidCollarSource('mcp-flange-collar', 'MCP Flange Collar'), projectDir: projDir },
    });
    assert.ok(!goodSave.isError);
    const goodSaveJson = JSON.parse(goodSave.content[0].text);
    assert.equal(goodSaveJson.ok, true);
    assert.equal(goodSaveJson.saved, true);
    assert.equal(goodSaveJson.verified, true);

    // The server's working directory has no copy of this component. Each descendant
    // must resolve it through the original build's library, even across other calls.
    const call = async (name, args) => {
      const res = await client.request('tools/call', { name, arguments: { ...args, includeBlueprintPng: false } });
      assert.ok(!res.isError, `${name}: ${res.content[0].text}`);
      return JSON.parse(res.content[0].text);
    };
    const spec = {
      kind: 'assembly', vars: { h: 16 },
      components: [{ use: 'mcp-flange-collar', as: 'ring', params: { height: '$h' } }],
    };
    const initial = await call('design', { spec, projectDir: projDir, buildId: 'ring1', goals: { zeroInterference: true } });
    assert.equal(initial.review.readyToShip, true);
    const patched = await call('patch_design', { buildId: 'ring1', newBuildId: 'ring2', patch: { vars: { h: 18 } } });
    assert.equal(patched.ports['ring.top_face'].frame.origin[1], 18);
    const optimized = await call('optimize_design', {
      buildId: 'ring2', newBuildId: 'ring3', search: { 'vars.h': [10, 18] }, objective: 'volume',
    });
    assert.equal(optimized.report.ports['ring.top_face'].frame.origin[1], 10);
    const last = await call('patch_design', { buildId: 'ring3', patch: { title: 'Final collar' } });
    assert.equal(last.review.readyToShip, true);
    assert.equal(last.ports['ring.top_face'].frame.origin[1], 10);
    const other = await client.request('tools/call', {
      name: 'design', arguments: { spec, projectDir: join(tmpRoot, 'empty'), includeBlueprintPng: false },
    });
    assert.ok(other.isError && other.content[0].text.includes('mcp-flange-collar'), 'Library leaked into an unrelated design');

    // save_preset
    const preSave = await client.request('tools/call', {
      name: 'save_preset',
      arguments: { preset: makeCasterPresetObject('mcp-swivel-caster'), projectDir: projDir },
    });
    assert.ok(!preSave.isError);
    assert.equal(JSON.parse(preSave.content[0].text).saved, true);

    // build_component (cached buildId + inline PNG)
    const builtRes = await client.request('tools/call', {
      name: 'build_component',
      arguments: {
        id: 'mcp-swivel-caster',
        params: { swivelAngleDeg: 15 },
        buildId: 'mcp_caster_v1',
        projectDir: projDir,
        includeBlueprintPng: true,
      },
    });
    assert.ok(!builtRes.isError);
    assert.equal(builtRes.content.length, 2);
    const builtJson = JSON.parse(builtRes.content[0].text);
    assert.equal(builtJson.buildId, 'mcp_caster_v1');
    assert.equal(builtJson.ok, true);
    assertPngValid(Buffer.from(builtRes.content[1].data, 'base64'), 'mcp.build_component');

    // inspect_build + export_artifacts on cached buildId
    const inspBuild = await client.request('tools/call', {
      name: 'inspect_build',
      arguments: { buildId: 'mcp_caster_v1', section: 'shopMarkdown', units: 'in_frac' },
    });
    assert.ok(!inspBuild.isError);
    assert.ok(inspBuild.content[0].text.includes('## Hardware & Purchased Parts BOM'));

    const expRes = await client.request('tools/call', {
      name: 'export_artifacts',
      arguments: { buildId: 'mcp_caster_v1', outDir: expDir, name: 'mcp_caster', packet: true },
    });
    assert.ok(!expRes.isError);
    assert.equal(JSON.parse(expRes.content[0].text).ok, true);
    assert.ok(existsSync(join(expDir, 'README_SHOP.md')));
    assert.ok(existsSync(join(expDir, 'mcp_caster.blueprint.png')));

    console.log('  PASS  5. Stdio MCP server: 15 tools, search/inspect/save(reject+ok)/save_preset/build_component/inspect_build/export_artifacts');
  } finally {
    await client.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// 6. Visual Showcase PNG: all 5 built-in stdlib components side-by-side on Y = 0
{
  const showcaseAsm = forge.assembly('Blood-Forge Phase 3 Stdlib Components');
  // Spaced cleanly along X (including all keep-outs & port labels) with every component base resting on Y = 0.
  showcaseAsm.addComponent('hydraulic-cylinder', { stroke: '4 in' }, {
    as: 'hyd_cyl',
    at: [-310, 18.1, 0],
    allowFloating: true,
  });
  showcaseAsm.addComponent('mahiong-100n-10in-gas-strut', {}, {
    as: 'gas_strut',
    at: [-95, 20, 0],
    allowFloating: true,
  });
  showcaseAsm.addComponent('clevis-bracket', {}, {
    as: 'clevis',
    at: [15, 0, 0],
    allowFloating: true,
  });
  showcaseAsm.addComponent('caster-wheel', { brake: true }, {
    as: 'caster',
    at: [200, 0, 0],
    allowFloating: true,
  });
  showcaseAsm.addComponent('nema-stepper', {}, {
    as: 'stepper',
    at: [370, 40, 0],
    allowFloating: true,
  });

  const rep = showcaseAsm.verify();
  assert.equal(rep.ok, true, `Showcase assembly failed verify(): ${JSON.stringify({ warnings: rep.warnings, interferences: rep.interferences })}`);
  assert.equal(rep.interferences.length, 0, `Showcase interferences: ${JSON.stringify(rep.interferences)}`);

  const png = rep.toBlueprintPNG({
    view: 'iso',
    showPorts: true,
    colorBy: 'material',
    title: 'Phase 3 Stdlib — 5 Built-in Components (Ports)',
    width: 1400,
    height: 800,
  });
  assertPngValid(png, 'phase3_stdlib_components.png');
  writeFileSync(SHOWCASE_PNG_PATH, png);
  assert.ok(existsSync(SHOWCASE_PNG_PATH));

  console.log(`  PASS  6. Showcase PNG: 5 built-in components side-by-side (ok=true, 0 interferences), ${png.length} B -> ${SHOWCASE_PNG_PATH}`);
}

console.log('Phase 3 Library: 6/6 passed');

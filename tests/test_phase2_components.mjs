// Phase 2 parametric components, COTS sourcing, kinematic mounts, port blueprints,
// hardware BOM pack rollups, and real-world showcase verification suite.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  createForge,
  defineComponent,
  definePreset,
  normalizeSourcing,
  computeHardwareBomRollup,
  defaultComponentRegistry,
  gasStrutComponent,
  hydraulicCylinderComponent,
  mahiong100nGasStrutPreset,
  Frame3D,
  Port,
  buildReview,
  renderBlueprintSVG,
  renderBlueprintPNG,
} from '../sdk/index.mjs';

const ARTIFACT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e17797b2-b6c9-4a94-8f77-d6aea7a730d0';
const GAS_STRUT_PNG_PATH = join(ARTIFACT_DIR, 'phase2_gas_strut_ports.png');
const STORAGE_BOX_PNG_PATH = join(ARTIFACT_DIR, 'phase2_storage_box_poses.png');

function assertWatertight(solid, label) {
  const rep = solid.validate();
  assert.equal(rep.isManifold, true, `${label} is not manifold: ${JSON.stringify(rep)}`);
  assert.equal(rep.openEdges, 0, `${label} openEdges=${rep.openEdges}`);
  assert.equal(rep.nonManifoldEdges, 0, `${label} nonManifoldEdges=${rep.nonManifoldEdges}`);
  assert.ok(rep.volumeMm3 > 0, `${label} volume must be > 0, got ${rep.volumeMm3}`);
  return rep;
}

function vecDist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function countDiffBytes(bufA, bufB) {
  const minLen = Math.min(bufA.length, bufB.length);
  let diff = Math.abs(bufA.length - bufB.length);
  for (let i = 0; i < minLen; i++) {
    if (bufA[i] !== bufB[i]) diff++;
  }
  return diff;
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

mkdirSync(ARTIFACT_DIR, { recursive: true });
const forge = await createForge();
const { Solid } = forge;

console.log('Testing Phase 2 Components (parametric defs, COTS presets, kinematic mounts, port blueprints, BOM rollups)...');

// 1. defineComponent fail-closed param resolution
{
  const testDef = defineComponent({
    id: 'test-actuator-stub',
    version: '1.2.3',
    title: 'Test Actuator Stub',
    role: 'cots',
    params: {
      bore: { type: 'length', default: '2-1/2 in', min: '1 in', max: '6 in', label: 'Bore' },
      stroke: { type: 'length', default: '100 mm', min: '20 mm', max: '500 mm', label: 'Stroke' },
      extension: { type: 'length', default: 0, min: 0, max: (p) => p.stroke, label: 'Extension' },
      mount: { type: 'enum', default: 'clevis', options: ['clevis', 'tang'], label: 'Mount' },
      angle: { type: 'angle', default: '45 deg', min: 0, max: '90 deg', label: 'Angle' },
    },
    build(fg, p) {
      return {
        parts: [fg.Solid.box(20, p.stroke, 20, false, { name: 'body' })],
        ports: {
          base: new Port('base', Frame3D.fromOriginNormal([0, 0, 0], [0, 1, 0]), { kind: 'pin', dia: 8 }),
        },
        metrics: { boreMm: p.bore, strokeMm: p.stroke, extensionMm: p.extension },
      };
    },
  });

  const resolvedDefault = testDef.resolveParams({});
  assert.ok(Math.abs(resolvedDefault.bore - 63.5) < 1e-6, `Expected 2-1/2 in = 63.5 mm, got ${resolvedDefault.bore}`);
  assert.equal(resolvedDefault.stroke, 100);
  assert.equal(resolvedDefault.extension, 0);
  assert.equal(resolvedDefault.mount, 'clevis');
  assert.equal(resolvedDefault.angle, 45);

  const resolvedMixed = testDef.resolveParams({
    bore: '3-1/4 in',
    stroke: '6 in',
    extension: '2-1/2 in',
    mount: 'tang',
    angle: '30 deg',
  });
  assert.ok(Math.abs(resolvedMixed.bore - 82.55) < 1e-6, `Expected 3-1/4 in = 82.55 mm, got ${resolvedMixed.bore}`);
  assert.ok(Math.abs(resolvedMixed.stroke - 152.4) < 1e-6, `Expected 6 in = 152.4 mm, got ${resolvedMixed.stroke}`);
  assert.ok(Math.abs(resolvedMixed.extension - 63.5) < 1e-6, `Expected 2-1/2 in = 63.5 mm, got ${resolvedMixed.extension}`);
  assert.equal(resolvedMixed.mount, 'tang');

  // Unknown key rejection
  assert.throws(() => testDef.resolveParams({ typoKey: 42 }), /Unknown parameter "typoKey"/);
  // Static out-of-range rejection
  assert.throws(() => testDef.resolveParams({ bore: '0.5 in' }), /below minimum/);
  assert.throws(() => testDef.resolveParams({ bore: '8 in' }), /exceeds maximum/);
  // Dependent max: (p) => p.stroke rejection
  assert.throws(() => testDef.resolveParams({ stroke: '80 mm', extension: '85 mm' }), /exceeds maximum/);
  // Invalid enum rejection
  assert.throws(() => testDef.resolveParams({ mount: 'ball_joint' }), /must be one of/);

  // describe() must be strictly JSON-serializable (no functions)
  const desc = testDef.describe();
  const roundTripped = JSON.parse(JSON.stringify(desc));
  assert.equal(roundTripped.id, 'test-actuator-stub');
  assert.equal(roundTripped.params.extension.max, 'dynamic');
  assert.deepEqual(roundTripped.params.mount.options, ['clevis', 'tang']);
  assert.equal(roundTripped.params.bore.type, 'length');

  // Sanity check normalizeSourcing & definePreset helper exports
  const src = normalizeSourcing({
    kind: 'cots',
    vendor: 'Amazon',
    sku: 'TESTSKU',
    packQty: 4,
    priceUsd: 12.5,
    pricePer: 'pack',
  });
  assert.equal(src.packQty, 4);
  assert.equal(src.pricePer, 'pack');
  const stubPreset = definePreset({
    id: 'test-actuator-preset',
    component: testDef,
    title: 'Test Preset',
    params: { bore: '2-1/2 in', stroke: '120 mm' },
    sourcing: src,
  });
  assert.equal(stubPreset.resolveParams().stroke, 120);

  console.log('  PASS  1. defineComponent fail-closed param resolution, hyphenated fractions, dependent max & describe() JSON');
}

// 2. Real Amazon preset mahiong-100n-10in-gas-strut (ASIN: B0BQ6SY47F)
let gasStrutPortsReport = null;
{
  assert.ok(defaultComponentRegistry.has('gas-strut'));
  assert.ok(defaultComponentRegistry.has('mahiong-100n-10in-gas-strut'));
  assert.equal(defaultComponentRegistry.get('mahiong-100n-10in-gas-strut'), mahiong100nGasStrutPreset);
  assert.equal(defaultComponentRegistry.get('gas-strut'), gasStrutComponent);

  const strut = mahiong100nGasStrutPreset.build(forge, { extension: '82 mm' });
  assert.equal(strut.sourcing.asin, 'B0BQ6SY47F');
  assert.equal(strut.sourcing.sku, 'B0BQ6SY47F');
  assert.equal(strut.sourcing.packQty, 10);
  assert.equal(strut.sourcing.priceUsd, 18.99);
  assert.equal(strut.sourcing.pricePer, 'pack');
  assert.ok(strut.sourcing.includedHardware.includes('50× 16 mm'), `Unexpected includedHardware: ${strut.sourcing.includedHardware}`);
  assert.equal(strut.metrics.extendedLenMm, 248);
  assert.equal(strut.metrics.barrelLenMm, 120);
  assert.equal(strut.metrics.strokeMm, 82);
  assert.equal(strut.metrics.compressedLenMm, 166);
  assert.equal(strut.metrics.forceN, 100);
  assert.ok(strut.metrics.rodBucklingSF > 1, `Expected rodBucklingSF > 1, got ${strut.metrics.rodBucklingSF}`);

  // All 7 real parts must be watertight manifolds with 0 open edges
  assert.equal(strut.parts.length, 7, `Expected 7 gas strut real parts, got ${strut.parts.length}`);
  for (const part of strut.parts) {
    assertWatertight(part, `mahiong-100n-10in-gas-strut.${part.name}`);
  }

  // 4 valid ports
  const portNames = Object.keys(strut.ports);
  assert.deepEqual(portNames.sort(), ['base_mount', 'base_pivot', 'rod_mount', 'rod_pivot']);
  for (const pn of portNames) {
    const port = strut.getPort(pn);
    assert.ok(port instanceof Port);
    assert.equal(port.origin.length, 3);
    assert.ok(port.origin.every(Number.isFinite));
  }

  // Zero-LLM parametric rebuild at 0 / 41 / 82 mm extension
  for (const [extMm, expectedLen] of [[0, 166], [41, 207], [82, 248]]) {
    const inst = mahiong100nGasStrutPreset.build(forge, { extension: extMm });
    assert.equal(inst.metrics.currentLenMm, expectedLen, `Expected len=${expectedLen} at ext=${extMm}`);
    const spanDist = vecDist(inst.getPort('base_pivot').origin, inst.getPort('rod_pivot').origin);
    assert.ok(Math.abs(spanDist - expectedLen) < 1e-4, `Port span mismatch at ext=${extMm}: ${spanDist} vs ${expectedLen}`);
    for (const part of inst.parts) {
      assertWatertight(part, `gas_strut@${extMm}.${part.name}`);
    }
  }

  // Showcase PNG via toAssembly() -> verify() -> toBlueprintPNG({ view: 'all', showPorts: true, ... })
  // Note: pass ports explicitly in case component.toAssembly() sets asm.ports directly without asm.addPort().
  const strutAsm = strut.toAssembly(forge, 'MAHIONG 100N 10in Gas Strut (B0BQ6SY47F)');
  gasStrutPortsReport = strutAsm.verify();
  assert.equal(gasStrutPortsReport.ok, true, `Strut assembly failed: ${JSON.stringify(gasStrutPortsReport.warnings)}`);
  const strutPng = gasStrutPortsReport.toBlueprintPNG({
    view: 'all',
    showPorts: true,
    ports: Object.keys(gasStrutPortsReport.ports || {}).length > 0 ? gasStrutPortsReport.ports : strut.ports,
    title: 'MAHIONG 100N 10in Gas Strut (B0BQ6SY47F) — Ports',
    colorBy: 'material',
    width: 1200,
    height: 800,
  });
  assertPngValid(strutPng, 'phase2_gas_strut_ports.png');
  writeFileSync(GAS_STRUT_PNG_PATH, strutPng);
  assert.ok(existsSync(GAS_STRUT_PNG_PATH));

  console.log(`  PASS  2. mahiong-100n-10in-gas-strut (B0BQ6SY47F): 7 watertight parts, 248/120/82/166 mm, 100 N, SF=${strut.metrics.rodBucklingSF}, PNG=${strutPng.length} B`);
}

// 3. hydraulic-cylinder: watertight manifolds, push/pull forces, buckling/pin SF, hose keep-outs, zero-LLM resize
{
  const cyl2 = hydraulicCylinderComponent.build(forge, { bore: '2 in', rodDia: '1 in', stroke: '12 in', pressurePsi: 2500 });
  const cyl3 = hydraulicCylinderComponent.build(forge, { bore: '3 in', rodDia: '1.5 in', stroke: '18 in', pressurePsi: 2500 });

  assert.equal(cyl2.parts.length, 8);
  assert.equal(cyl3.parts.length, 8);
  for (const part of cyl2.parts) assertWatertight(part, `hyd_2x12.${part.name}`);
  for (const part of cyl3.parts) assertWatertight(part, `hyd_3x18.${part.name}`);

  // Exact textbook hydraulic cylinder push/pull forces at 2500 psi
  // 2" bore: A_push = pi*1^2 = 3.14159 in^2 -> 7853.98 lb; A_pull = pi*(1^2 - 0.5^2) = 2.35619 -> 5890.49 lb
  assert.ok(Math.abs(cyl2.metrics.pushForceLb - 7853.98) < 0.2, `2x12 pushForceLb=${cyl2.metrics.pushForceLb}`);
  assert.ok(Math.abs(cyl2.metrics.pullForceLb - 5890.49) < 0.2, `2x12 pullForceLb=${cyl2.metrics.pullForceLb}`);
  // 3" bore: A_push = pi*1.5^2 = 7.06858 in^2 -> 17671.46 lb; A_pull = pi*(1.5^2 - 0.75^2) = 5.30144 -> 13253.59 lb
  assert.ok(Math.abs(cyl3.metrics.pushForceLb - 17671.46) < 0.3, `3x18 pushForceLb=${cyl3.metrics.pushForceLb}`);
  assert.ok(Math.abs(cyl3.metrics.pullForceLb - 13253.59) < 0.3, `3x18 pullForceLb=${cyl3.metrics.pullForceLb}`);
  assert.ok(cyl3.metrics.pushForceLb > cyl2.metrics.pushForceLb * 2.2);

  assert.ok(cyl2.metrics.rodBucklingSF > 1.5, `Expected 2x12 rodBucklingSF > 1.5, got ${cyl2.metrics.rodBucklingSF}`);
  assert.ok(cyl2.metrics.pinShearSF > 1.5, `Expected 2x12 pinShearSF > 1.5, got ${cyl2.metrics.pinShearSF}`);
  assert.ok(cyl3.metrics.rodBucklingSF > 1.5, `Expected 3x18 rodBucklingSF > 1.5, got ${cyl3.metrics.rodBucklingSF}`);
  assert.ok(cyl3.metrics.pinShearSF > 1.5, `Expected 3x18 pinShearSF > 1.5, got ${cyl3.metrics.pinShearSF}`);

  // Hose keep-outs present and marked role === 'keepout'
  assert.equal(cyl2.keepouts.length, 2);
  assert.deepEqual(cyl2.keepouts.map((k) => k.name).sort(), ['hose_keepout_a', 'hose_keepout_b']);
  assert.ok(cyl2.keepouts.every((k) => k.role === 'keepout'));

  // Zero-LLM resize (2"x12" -> 3"x18") grows closedLenMm and extendedLenMm cleanly
  assert.ok(cyl3.metrics.closedLenMm > cyl2.metrics.closedLenMm);
  assert.ok(cyl3.metrics.extendedLenMm > cyl2.metrics.extendedLenMm);
  assert.ok(Math.abs(cyl2.metrics.strokeMm - 304.8) < 0.1);
  assert.ok(Math.abs(cyl3.metrics.strokeMm - 457.2) < 0.1);
  assert.deepEqual(Object.keys(cyl2.ports).sort(), ['base_pin', 'fluid_port_a', 'fluid_port_b', 'rod_pin']);

  console.log(`  PASS  3. hydraulic-cylinder 2"×12" (${cyl2.metrics.pushForceLb} lb, buckSF=${cyl2.metrics.rodBucklingSF}, pinSF=${cyl2.metrics.pinShearSF}) -> 3"×18" (${cyl3.metrics.pushForceLb} lb)`);
}

// 4. 1-port rigid mate (mount: { base_mount: ... }, flip, spinDeg, offset, < 1e-4 mm alignment error)
{
  const plate = Solid.box(120, 12, 120, false, { name: 'mount_plate', material: 'Steel', color: '#475569' })
    .translate(-60, 0, -60);
  const targetOrigin = [15, 12, -10];
  const offset = [0, 0, 5]; // +5 mm along target frame zAxis (+Y)
  const asm = forge.assembly('1-Port Rigid Mate Check');
  asm.add(plate);
  asm.addPort('plate_socket', { origin: targetOrigin, normal: [0, 1, 0], xHint: [1, 0, 0], kind: 'bolt_pattern', dia: 5 });
  asm.addComponent('mahiong-100n-10in-gas-strut', { extension: 0 }, {
    as: 'strut_rigid',
    mount: {
      base_mount: {
        port: 'plate_socket',
        flip: true,
        spinDeg: 90,
        offset,
      },
    },
    allowOverlap: true, // check exact mate math even before bracket standoff offset
  });
  const rep = asm.verify();
  const mountedPort = asm.getPort('strut_rigid.base_mount');
  assert.ok(mountedPort, 'Expected mounted strut_rigid.base_mount port');
  // Target origin shifted by +5 mm along flipped plate_socket local zAxis ([0,-1,0]) -> [15, 7, -10]
  const expectedOrigin = [15, 7, -10];
  const errOrigin = vecDist(mountedPort.origin, expectedOrigin);
  assert.ok(errOrigin < 1e-4, `1-port mate origin error ${errOrigin} mm >= 1e-4 mm`);
  // flip: true flips target normal [0, 1, 0] -> [0, -1, 0]; base_mount zAxis aligns to flipped target zAxis
  const zDot = mountedPort.frame.zAxis[1];
  assert.ok(Math.abs(zDot - (-1)) < 1e-4, `Expected flipped zAxis.y ≈ -1, got ${zDot}`);
  // spinDeg: 90 rotates local xAxis from [1,0,0] by 90° around flipped normal [0,-1,0]
  assert.ok(Math.abs(mountedPort.frame.xAxis[0]) < 1e-4, `Expected rotated xAxis.x ≈ 0, got ${mountedPort.frame.xAxis[0]}`);
  assert.ok(Math.abs(Math.abs(mountedPort.frame.xAxis[2]) - 1) < 1e-4, `Expected |xAxis.z| ≈ 1, got ${mountedPort.frame.xAxis[2]}`);
  assert.ok(rep.ports['strut_rigid.base_mount']);

  console.log(`  PASS  4. 1-port rigid mate (flip + spinDeg=90 + offset=5mm): err=${errOrigin.toExponential(2)} mm`);
}

const boxAt = (x0, y0, z0, x1, y1, z1, meta) =>
  Solid.box(x1 - x0, y1 - y0, z1 - z0, true, meta)
    .translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);

// 5. Flip-top wooden storage box driven by TWO mahiong-100n-10in-gas-strut (B0BQ6SY47F) struts
let storageBoxReport = null;
{
  const wallT = 18;
  const outerHalfXW = 256; // inner width ±238; base/lid cleats occupy x=±220..±238(236)
  const outerZ = 160; // depth 320 (-160..+160)
  const floorT = 18;
  const wallTopY = 250;
  const frontLipH = 72; // low cutaway front lip so both struts stay visible closed & open
  const hingeY = 252;
  const hingeZ = -160;
  const pivotX = 206; // 14 mm inboard of cleat faces (±220), bracket sits at ±219.33 (0.67 mm clearance)

  // Linear RGB [0..1] colors so blood_render.wasm renders warm Baltic birch / walnut tones accurately
  const woodMeta = (name, color = [0.58, 0.36, 0.18]) => ({
    name,
    material: 'Baltic Birch Plywood',
    color,
    roughness: 0.72,
    metalness: 0.04,
  });

  const floorW = boxAt(-outerHalfXW, 0, -outerZ, outerHalfXW, floorT, outerZ, woodMeta('box_floor', [0.46, 0.27, 0.13]));
  const backWallW = boxAt(-outerHalfXW, floorT, -outerZ, outerHalfXW, wallTopY, -outerZ + wallT, woodMeta('box_back', [0.56, 0.34, 0.17]));
  const frontWallW = boxAt(-outerHalfXW, floorT, outerZ - wallT, outerHalfXW, floorT + frontLipH, outerZ, woodMeta('box_front_lip', [0.52, 0.31, 0.15]));
  const leftWallW = boxAt(-outerHalfXW, floorT, -outerZ + wallT, -outerHalfXW + wallT, wallTopY, outerZ - wallT, woodMeta('box_wall_left', [0.62, 0.39, 0.20]));
  // Low rear-stepped right sidewall keeps full structural side while exposing the right gas strut in iso view
  const rightWallW = boxAt(outerHalfXW - wallT, floorT, -outerZ + wallT, outerHalfXW, floorT + frontLipH, outerZ - wallT, woodMeta('box_wall_right', [0.62, 0.39, 0.20]));
  const leftBaseBlock = boxAt(-238, floorT, -18, -220, floorT + 126, 58, woodMeta('base_cleat_l', [0.40, 0.22, 0.10]));
  const rightBaseBlock = boxAt(220, floorT, -18, 238, floorT + 126, 58, woodMeta('base_cleat_r', [0.40, 0.22, 0.10]));
  const lidW = boxAt(-outerHalfXW, 253, -outerZ, outerHalfXW, 271, outerZ, woodMeta('lid_panel', [0.74, 0.50, 0.26]));
  const leftLidCleat = boxAt(-236, 210, -123, -220, 253, -87, woodMeta('lid_cleat_l', [0.40, 0.22, 0.10]));
  const rightLidCleat = boxAt(220, 210, -123, 236, 253, -87, woodMeta('lid_cleat_r', [0.40, 0.22, 0.10]));

  const boxAsm = forge.assembly('Flip-Top Storage Box — Dual MAHIONG 100N Gas Struts (B0BQ6SY47F)');
  boxAsm.addMany([
    floorW,
    backWallW,
    frontWallW,
    leftWallW,
    rightWallW,
    leftBaseBlock,
    rightBaseBlock,
    lidW,
    leftLidCleat,
    rightLidCleat,
  ]);

  // Anchor coordinates (minL=171.2 mm >= 166, maxL=241.0 mm <= 248 over 0..80 deg)
  boxAsm.addPort('base_anchor_l', { origin: [-pivotX, 110, 20], normal: [1, 0, 0], xHint: [0, 0, -1], kind: 'pin', dia: 5.4, part: 'base_cleat_l' });
  boxAsm.addPort('lid_anchor_l', { origin: [-pivotX, hingeY - 25, hingeZ + 55], normal: [1, 0, 0], xHint: [0, 0, -1], kind: 'pin', dia: 5.4, part: 'lid_cleat_l' });
  boxAsm.addPort('base_anchor_r', { origin: [pivotX, 110, 20], normal: [-1, 0, 0], xHint: [0, 0, 1], kind: 'pin', dia: 5.4, part: 'base_cleat_r' });
  boxAsm.addPort('lid_anchor_r', { origin: [pivotX, hingeY - 25, hingeZ + 55], normal: [-1, 0, 0], xHint: [0, 0, 1], kind: 'pin', dia: 5.4, part: 'lid_cleat_r' });

  boxAsm.addComponent('mahiong-100n-10in-gas-strut', {}, {
    as: 'strut_l',
    mount: { base_pivot: 'base_anchor_l', rod_pivot: 'lid_anchor_l' },
    upHint: [1, 0, 0],
    allowFloating: true, // pin/bracket faces keep crisp 0.67 mm visual clearance from cleats
  });
  boxAsm.addComponent('mahiong-100n-10in-gas-strut', {}, {
    as: 'strut_r',
    mount: { base_pivot: 'base_anchor_r', rod_pivot: 'lid_anchor_r' },
    upHint: [-1, 0, 0],
    allowFloating: true,
  });

  boxAsm.withPoses({
    open: {
      sweepSteps: 8,
      transforms: {
        lid_panel: { pivot: [0, hingeY, hingeZ], rotate: [-80, 0, 0] },
        lid_cleat_l: { parent: 'lid_panel' },
        lid_cleat_r: { parent: 'lid_panel' },
      },
    },
  });

  storageBoxReport = boxAsm.verify();
  assert.equal(storageBoxReport.ok, true, `Storage box failed: ${JSON.stringify({ warnings: storageBoxReport.warnings, interferences: storageBoxReport.interferences, strokeViolations: storageBoxReport.strokeViolations, poseOpen: storageBoxReport.poseSummary?.open })}`);
  assert.equal(storageBoxReport.interferences.length, 0, `Expected 0 base interferences: ${JSON.stringify(storageBoxReport.interferences)}`);
  assert.equal(storageBoxReport.poseSummary.open.interferenceCount, 0, `Expected 0 open interferences: ${JSON.stringify(storageBoxReport.poseSummary.open.interferences)}`);
  assert.equal(storageBoxReport.poseSummary.open.sweepInterferenceCount, 0, `Expected 0 sweep interferences: ${JSON.stringify(storageBoxReport.poseSummary.open.sweepInterferences)}`);
  assert.equal(storageBoxReport.strokeViolations ?? undefined, undefined, `Unexpected stroke violations: ${JSON.stringify(storageBoxReport.strokeViolations)}`);
  assert.equal(storageBoxReport.metrics.strokeViolationCount ?? 0, 0);

  // Verify bracket orientations point cleanly outward into their respective cleats
  const lMountZ = storageBoxReport.ports['strut_l.base_mount'].frame.zAxis;
  const rMountZ = storageBoxReport.ports['strut_r.base_mount'].frame.zAxis;
  assert.ok(lMountZ[0] < -0.95, `Expected left strut bracket facing -X, got ${JSON.stringify(lMountZ)}`);
  assert.ok(rMountZ[0] > 0.95, `Expected right strut bracket facing +X, got ${JSON.stringify(rMountZ)}`);

  // Hardware BOM pack rollup: 2 needed -> 1 pack of 10 = $18.99
  assert.equal(storageBoxReport.hardwareBom.items.length, 1);
  const bomItem = storageBoxReport.hardwareBom.items[0];
  assert.equal(bomItem.asin, 'B0BQ6SY47F');
  assert.equal(bomItem.neededQty, 2);
  assert.equal(bomItem.packQty, 10);
  assert.equal(bomItem.packsToBuy, 1);
  assert.equal(bomItem.lineTotalUsd, 18.99);
  assert.equal(storageBoxReport.hardwareBom.totalUsd, 18.99);

  // README_SHOP.md contains Hardware & Purchased Parts BOM, clickable Amazon link, and $18.99 subtotal
  const shopMd = storageBoxReport.toShopMarkdown({ units: 'in_frac' });
  assert.ok(shopMd.includes('## Hardware & Purchased Parts BOM'), 'README_SHOP.md missing Hardware BOM header');
  assert.ok(shopMd.includes('https://www.amazon.com/dp/B0BQ6SY47F'), 'README_SHOP.md missing Amazon ASIN link');
  assert.ok(shopMd.includes('$18.99'), 'README_SHOP.md missing $18.99 subtotal');

  // Render pose comparison PNG
  const comparePng = storageBoxReport.toPoseComparePNG({
    poseA: 'base',
    poseB: 'open',
    units: 'in_frac',
    colorBy: 'material',
    width: 1200,
    height: 700,
  });
  assertPngValid(comparePng, 'phase2_storage_box_poses.png');
  writeFileSync(STORAGE_BOX_PNG_PATH, comparePng);
  assert.ok(existsSync(STORAGE_BOX_PNG_PATH));

  console.log(`  PASS  5. Flip-top storage box (2× B0BQ6SY47F, 0°→80°, sweepSteps=8): ok=true, 0 collisions, 0 stroke violations, 2 ea → 1 pack ($18.99), PNG=${comparePng.length} B`);
}

// 6. Tilting dump bed driven by TWO hydraulic-cylinder components + over-stroke negative test
{
  const buildDumpBed = (tiltDeg, cylParams = { bore: '2 in', rodDia: '1 in', stroke: '12 in', pressurePsi: 2500 }, verifyOpts = {}) => {
    const steelDark = { material: 'Steel', color: [0.20, 0.25, 0.33], roughness: 0.45, metalness: 0.6 };
    const bedOrange = { material: 'Painted Steel', color: [0.85, 0.26, 0.04], roughness: 0.42, metalness: 0.35 };
    const hingeY = 260;
    const hingeZ = -900;

    // Two longitudinal chassis rails at x=±240, y=60..140, z=-920..+920 (clears cylinders at x=±390)
    const railL = boxAt(-270, 60, -920, -210, 140, 920, { name: 'rail_l', ...steelDark });
    const railR = boxAt(210, 60, -920, 270, 140, 920, { name: 'rail_r', ...steelDark });
    const crossRear = boxAt(-210, 60, -900, 210, 140, -840, { name: 'cross_rear', ...steelDark });
    const crossFront = boxAt(-210, 60, 840, 210, 140, 900, { name: 'cross_front', ...steelDark });
    // Outrigger cylinder base lugs at x=±270..±430, y=80..120, z=-860..-780
    const lugL = boxAt(-430, 80, -860, -270, 120, -780, { name: 'base_lug_l', ...steelDark });
    const lugR = boxAt(270, 80, -860, 430, 120, -780, { name: 'base_lug_r', ...steelDark });

    // Dump bed raised slightly at y=280..320 (20 mm above hingeY=260, far above chassis y=140)
    const bedDeck = boxAt(-530, 280, -900, 530, 320, 900, { name: 'bed_deck', ...bedOrange });
    const bedWallL = boxAt(-530, 320, -900, -500, 580, 900, { name: 'bed_wall_l', ...bedOrange });
    const bedWallR = boxAt(500, 320, -900, 530, 580, 900, { name: 'bed_wall_r', ...bedOrange });
    const bedLugL = boxAt(-410, 240, -400, -370, 280, -320, { name: 'bed_lug_l', ...steelDark });
    const bedLugR = boxAt(370, 240, -400, 410, 280, -320, { name: 'bed_lug_r', ...steelDark });

    const asm = forge.assembly(`Dump Bed ${tiltDeg}°`);
    asm.addMany([
      railL, railR, crossRear, crossFront, lugL, lugR,
      bedDeck, bedWallL, bedWallR, bedLugL, bedLugR,
    ], { allowFloating: true });

    // Pin centers sit clear of lug faces so clevis ears never clip lug boxes.
    asm.addPort('chassis_pin_l', { origin: [-390, 100, -740], axis: [1, 0, 0], kind: 'pin', dia: 19.05, part: 'base_lug_l' });
    asm.addPort('bed_pin_l', { origin: [-390, 200, -280], axis: [1, 0, 0], kind: 'pin', dia: 19.05, part: 'bed_lug_l' });
    asm.addPort('chassis_pin_r', { origin: [390, 100, -740], axis: [1, 0, 0], kind: 'pin', dia: 19.05, part: 'base_lug_r' });
    asm.addPort('bed_pin_r', { origin: [390, 200, -280], axis: [1, 0, 0], kind: 'pin', dia: 19.05, part: 'bed_lug_r' });

    asm.addComponent('hydraulic-cylinder', cylParams, {
      as: 'cyl_l',
      mount: { base_pin: 'chassis_pin_l', rod_pin: 'bed_pin_l' },
      upHint: [-1, 0, 0], // hose ports point outward (-X) away from chassis rails!
      allowFloating: true,
    });
    asm.addComponent('hydraulic-cylinder', cylParams, {
      as: 'cyl_r',
      mount: { base_pin: 'chassis_pin_r', rod_pin: 'bed_pin_r' },
      upHint: [1, 0, 0], // hose ports point outward (+X) away from chassis rails!
      allowFloating: true,
    });

    asm.withPoses({
      dump: {
        sweepSteps: 8,
        transforms: {
          bed_deck: { pivot: [0, hingeY, hingeZ], rotate: [-tiltDeg, 0, 0] },
          bed_wall_l: { parent: 'bed_deck' },
          bed_wall_r: { parent: 'bed_deck' },
          bed_lug_l: { parent: 'bed_deck' },
          bed_lug_r: { parent: 'bed_deck' },
        },
      },
    });
    return asm.verify('generic', verifyOpts);
  };

  // Positive test: 0° -> 45°, sweepSteps=8, ok=true, 0 stroke violations, 0 collisions
  const dumpOk = buildDumpBed(45);
  assert.equal(dumpOk.ok, true, `Dump bed failed: ${JSON.stringify({ warnings: dumpOk.warnings, interferences: dumpOk.interferences, dump: dumpOk.poseSummary?.dump })}`);
  assert.equal(dumpOk.interferences.length, 0, `Dump bed base interferences: ${JSON.stringify(dumpOk.interferences)}`);
  assert.equal(dumpOk.poseSummary.dump.interferenceCount, 0, `Dump bed pose interferences: ${JSON.stringify(dumpOk.poseSummary.dump.interferences)}`);
  assert.equal(dumpOk.poseSummary.dump.sweepInterferenceCount, 0, `Dump bed sweep interferences: ${JSON.stringify(dumpOk.poseSummary.dump.sweepInterferences)}`);
  assert.equal(dumpOk.metrics.strokeViolationCount ?? 0, 0);

  // Negative over-stroke test: tilt to 85° (exceeds 756.82 mm extendedLen)
  const dumpOver = buildDumpBed(85, undefined, { strictInterference: true });
  const poseViolations = dumpOver.poseSummary?.dump?.strokeViolations || [];
  assert.ok(poseViolations.length > 0, `Expected strokeViolations > 0 at 85°, got ${JSON.stringify(dumpOver.poseSummary?.dump)}`);
  assert.ok((dumpOver.metrics.strokeViolationCount || 0) > 0, `Expected metrics.strokeViolationCount > 0, got ${dumpOver.metrics.strokeViolationCount}`);
  assert.equal(dumpOver.ok, false, 'Expected dumpOver.ok === false with strictInterference on over-stroke');
  const dumpOverDefault = buildDumpBed(85);
  const rev = buildReview(dumpOverDefault, { zeroInterference: true });
  assert.equal(rev.readyToShip, false, 'Expected buildReview(dumpOver, { zeroInterference: true }).readyToShip === false');

  console.log(`  PASS  6. Tilting dump bed (2× hydraulic-cylinder, 0°→45°, sweepSteps=8): ok=true, 0 collisions; over-stroke 85° flagged (${poseViolations.length} violations, readyToShip=false)`);
}

// 7. Declarative assembly spec via forge.design() with ports + { use: 'mahiong-100n-10in-gas-strut', ... }
{
  const declRep = forge.design({
    kind: 'assembly',
    title: 'Declarative Strut Bracket Spec',
    ports: [
      { name: 'bracket_base', origin: [0, 20, 0], normal: [0, 1, 0], xHint: [1, 0, 0], kind: 'pin', dia: 5.4 },
      { name: 'bracket_top', origin: [0, 210, 0], normal: [0, 1, 0], xHint: [1, 0, 0], kind: 'pin', dia: 5.4 },
    ],
    parts: [
      {
        name: 'anchor_plate_bot',
        shape: 'box',
        size: [80, 12, 40],
        translate: [0, 0, -26],
        material: 'Steel',
        allowFloating: true,
      },
      {
        name: 'anchor_plate_top',
        shape: 'box',
        size: [80, 12, 40],
        translate: [0, 204, -26],
        material: 'Steel',
        allowFloating: true,
      },
      {
        use: 'mahiong-100n-10in-gas-strut',
        as: 'strut_1',
        mount: { base_pivot: 'bracket_base', rod_pivot: 'bracket_top' },
        allowFloating: true,
      },
    ],
  });
  assert.equal(declRep.ok, true, `Declarative assembly failed: ${JSON.stringify(declRep.warnings)}`);
  assert.equal(declRep.components.length, 1);
  assert.equal(declRep.components[0].as, 'strut_1');
  assert.equal(declRep.components[0].presetId, 'mahiong-100n-10in-gas-strut');
  assert.ok(declRep.ports.bracket_base);
  assert.ok(declRep.ports.bracket_top);
  assert.ok(declRep.ports['strut_1.base_pivot']);
  assert.ok(declRep.ports['strut_1.rod_pivot']);
  assert.equal(declRep.hardwareBom.items.length, 1);
  assert.equal(declRep.hardwareBom.items[0].asin, 'B0BQ6SY47F');
  assert.equal(declRep.hardwareBom.items[0].neededQty, 1);
  assert.equal(declRep.hardwareBom.totalUsd, 18.99);

  console.log('  PASS  7. Declarative forge.design({ kind: "assembly", ports, parts: [{ use: "mahiong-100n-10in-gas-strut", ... }] }) verified');
}

// 8. Blueprint showPorts: true SVG & PNG (and default byte-identical to showPorts: false)
{
  const svgDefault = renderBlueprintSVG(storageBoxReport, { view: 'iso', title: 'Ports Test' });
  const svgOff = renderBlueprintSVG(storageBoxReport, { view: 'iso', showPorts: false, title: 'Ports Test' });
  const svgOn = renderBlueprintSVG(storageBoxReport, { view: 'iso', showPorts: true, title: 'Ports Test' });
  assert.equal(svgDefault, svgOff, 'Default SVG must be byte-identical to showPorts: false');
  assert.ok(!svgOff.includes('class="bf-ports"'), 'showPorts: false must not emit bf-ports layer');
  assert.ok(svgOn.includes('class="bf-ports"'), 'showPorts: true must emit <g class="bf-ports">');
  assert.ok(svgOn.includes('BASE_ANCHOR_L') || svgOn.includes('base_anchor_l'), 'showPorts: true SVG must include port labels');

  const pngDefault = renderBlueprintPNG(storageBoxReport, { view: 'iso', width: 640, height: 420, detail: 'fast', title: 'Ports Test' });
  const pngOff = renderBlueprintPNG(storageBoxReport, { view: 'iso', showPorts: false, width: 640, height: 420, detail: 'fast', title: 'Ports Test' });
  const pngOn = renderBlueprintPNG(storageBoxReport, { view: 'iso', showPorts: true, width: 640, height: 420, detail: 'fast', title: 'Ports Test' });
  assert.equal(countDiffBytes(pngDefault, pngOff), 0, 'Default PNG must be byte-identical to showPorts: false');
  const diffBytes = countDiffBytes(pngOn, pngOff);
  assert.ok(diffBytes > 0, `Expected showPorts: true PNG to differ from showPorts: false, got diffBytes=${diffBytes}`);

  console.log(`  PASS  8. Blueprint showPorts: SVG bf-ports + labels, PNG diffBytes=${diffBytes} (default byte-identical to false)`);
}

// 9. Component-composed assembly exports .3mf, .glb + scene.manifest.json, and README_SHOP.md cleanly
{
  const tmpDir = mkdtempSync(join(tmpdir(), 'bf-p2-export-'));
  try {
    const mfBytes = storageBoxReport.to3MF();
    assert.ok(mfBytes.length > 1000, `.3mf too small: ${mfBytes.length}`);
    assert.equal(mfBytes[0], 0x50);
    assert.equal(mfBytes[1], 0x4b); // ZIP PK header
    writeFileSync(join(tmpDir, 'box.3mf'), mfBytes);

    const glbBytes = storageBoxReport.toGLB();
    assert.ok(glbBytes.length > 1000, `.glb too small: ${glbBytes.length}`);
    assert.equal(Buffer.from(glbBytes.slice(0, 4)).toString('ascii'), 'glTF');
    writeFileSync(join(tmpDir, 'box.glb'), glbBytes);

    const manifest = storageBoxReport.toSceneManifest();
    assert.ok(manifest && typeof manifest === 'object');
    assert.equal(manifest.schema_version, 1);
    assert.ok(Array.isArray(manifest.parts) && manifest.parts.length >= 24, `Expected >=24 manifest parts, got ${manifest.parts?.length}`);
    assert.ok(manifest.poses && manifest.poses.open, 'Expected manifest.poses.open');
    const manifestJson = JSON.stringify(manifest, null, 2);
    writeFileSync(join(tmpDir, 'scene.manifest.json'), manifestJson);
    assert.equal(JSON.parse(readFileSync(join(tmpDir, 'scene.manifest.json'), 'utf8')).parts.length, manifest.parts.length);

    const shopMd = storageBoxReport.toShopMarkdown({ units: 'in_frac' });
    writeFileSync(join(tmpDir, 'README_SHOP.md'), shopMd);
    const readShop = readFileSync(join(tmpDir, 'README_SHOP.md'), 'utf8');
    assert.ok(readShop.includes('## Hardware & Purchased Parts BOM'));
    assert.ok(readShop.includes('https://www.amazon.com/dp/B0BQ6SY47F'));

    // Also confirm computeHardwareBomRollup handles multi-pack math (11 needed -> 2 packs of 10 = $37.98)
    const multiRoll = computeHardwareBomRollup(Array.from({ length: 11 }, () => ({
      id: 'mahiong-100n-10in-gas-strut',
      presetId: 'mahiong-100n-10in-gas-strut',
      title: mahiong100nGasStrutPreset.title,
      qty: 1,
      sourcing: mahiong100nGasStrutPreset.sourcing,
    })));
    assert.equal(multiRoll.items[0].neededQty, 11);
    assert.equal(multiRoll.items[0].packsToBuy, 2);
    assert.equal(multiRoll.totalUsd, 37.98);

    console.log(`  PASS  9. Exports: .3mf=${mfBytes.length} B, .glb=${glbBytes.length} B, manifest=${manifest.parts.length} parts, README_SHOP.md=${shopMd.length} B, multi-pack 11→2=$37.98`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Kernel budget summary for parity
{
  const specs = ['dist/blood_poly.wasm', 'dist/blood_stiff.wasm', 'dist/blood_render.wasm'];
  const gzKb = specs.reduce((acc, rel) => acc + gzipSync(readFileSync(resolve(dirname('.'), rel)), { level: 9 }).length, 0) / 1024;
  console.log(`Phase 2 Components: 9/9 passed (WASM combined=${gzKb.toFixed(1)} KB gz9)`);
}

// Phase 4 verification suite: Contract 2 scene.manifest.json parity across
// standalone components, multi-component posed assemblies, non-component builds,
// 3-stage library lifecycle (flat DOF + CLI lib build + fresh composition),
// stdio MCP regressions, and bundled Worker MCP export_inline().
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createForge, mahiong100nGasStrutPreset, renderShopMarkdown, units, verifyComponent } from '../sdk/index.mjs';
import { createComponentLibrary } from '../sdk/library.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = resolve(ROOT, 'bin/blood-forge.mjs');
const MCP = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const WORKER_BUNDLE_SCRIPT = resolve(ROOT, 'scripts/bundle_worker_mcp.mjs');
const WORKER_DIST = resolve(ROOT, 'workers/mcp/dist');

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function validateGlbHeaderAndNodes(bytes, label) {
  assert.ok(bytes instanceof Uint8Array, `${label}: GLB must be Uint8Array`);
  assert.ok(bytes.byteLength >= 28, `${label}: GLB too small (${bytes.byteLength})`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(dv.getUint32(0, true), 0x46546C67, `${label}: bad GLB magic`);
  assert.equal(dv.getUint32(4, true), 2, `${label}: GLB version must be 2`);
  assert.equal(dv.getUint32(8, true), bytes.byteLength, `${label}: GLB byteLength mismatch`);

  const jsonLen = dv.getUint32(12, true);
  assert.equal(dv.getUint32(16, true), 0x4E4F534A, `${label}: chunk 0 must be JSON`);
  assert.equal(jsonLen % 4, 0, `${label}: JSON chunk length must be 4-byte aligned`);
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonLen;
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(jsonStart, jsonEnd)));

  const binLen = dv.getUint32(jsonEnd, true);
  assert.equal(dv.getUint32(jsonEnd + 4, true), 0x004E4942, `${label}: chunk 1 must be BIN`);
  assert.equal(binLen % 4, 0, `${label}: BIN chunk length must be 4-byte aligned`);
  assert.equal(jsonEnd + 8 + binLen, bytes.byteLength, `${label}: BIN chunk must end at EOF`);

  assert.equal(doc.asset?.version, '2.0', `${label}: asset.version must be "2.0"`);
  const nodeNames = (doc.nodes || []).filter((n) => n.mesh !== undefined).map((n) => n.name);
  assert.ok(nodeNames.length > 0, `${label}: expected >= 1 mesh node`);
  assert.equal(new Set(nodeNames).size, nodeNames.length, `${label}: GLB mesh node names must be unique`);
  return { doc, nodeNames };
}

function assertContract2Core(manifest, glbBytes, parsed, label) {
  assert.equal(manifest.schema_version, 1, `${label}: schema_version`);
  assert.equal(manifest.origin_convention, 'floor_center_y_up_m', `${label}: origin_convention`);
  assert.equal(manifest.glb_sha256, sha256Hex(glbBytes), `${label}: glb_sha256 mismatch`);
  assert.deepEqual(
    manifest.parts.map((p) => p.part_id),
    parsed.nodeNames,
    `${label}: manifest part_ids must match GLB mesh node names 1-to-1`,
  );
  assert.ok(Array.isArray(manifest.components), `${label}: components must be array`);
  assert.ok(manifest.ports && typeof manifest.ports === 'object' && !Array.isArray(manifest.ports), `${label}: ports must be object`);
  assert.ok(manifest.sourcing && Array.isArray(manifest.sourcing.items), `${label}: sourcing.items must be array`);
  assert.ok(Array.isArray(manifest.keepouts), `${label}: keepouts must be array`);

  const keepoutSet = new Set(manifest.keepouts.map((k) => k.part_id));
  for (const name of parsed.nodeNames) {
    assert.equal(keepoutSet.has(name), false, `${label}: keepout "${name}" must not appear in GLB mesh nodes`);
  }

  const [ox, oy, oz] = manifest.origin_offset_mm;
  for (const [pName, port] of Object.entries(manifest.ports)) {
    const expM = [
      (port.origin_mm[0] - ox) * 0.001,
      (port.origin_mm[1] - oy) * 0.001,
      (port.origin_mm[2] - oz) * 0.001,
    ];
    for (let i = 0; i < 3; i++) {
      assert.ok(
        Math.abs(port.origin_m[i] - expM[i]) <= 1e-5,
        `${label}: port ${pName} origin_m[${i}]=${port.origin_m[i]} vs expected ${expM[i]}`,
      );
    }
    const aLen = Math.hypot(port.axis_unit[0], port.axis_unit[1], port.axis_unit[2]);
    assert.ok(Math.abs(aLen - 1.0) <= 1e-4, `${label}: port ${pName} axis_unit len=${aLen}`);
  }
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function runCli(args, cwd = ROOT) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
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
    this.proc = spawn(process.execPath, [MCP], {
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
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rej(new Error(`MCP timeout waiting for ${method}\nstderr: ${this.stderr}`));
      }, 20000);
      this.pending.set(id, {
        resolve: (val) => { clearTimeout(timer); res(val); },
        reject: (err) => { clearTimeout(timer); rej(err); },
      });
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

console.log('Testing Phase 4 Contract 2 scene manifest, lifecycle, stdio MCP, and Worker MCP...');
const forge = await createForge();
const { Solid } = forge;
const origRegistry = forge.components;

// 1. Standalone mahiong-100n-10in-gas-strut.build(forge).toAssembly(forge).verify().toSceneManifest()
{
  const rep = mahiong100nGasStrutPreset.build(forge).toAssembly(forge).verify();
  assert.equal(rep.ok, true, `Standalone gas strut verify failed: ${JSON.stringify(rep.warnings)}`);
  const glb = rep.toGLB();
  const parsed = validateGlbHeaderAndNodes(glb, 't1-gas-strut');
  const manifest = rep.toSceneManifest({ glbBytes: glb });
  assertContract2Core(manifest, glb, parsed, 't1-gas-strut');

  assert.equal(manifest.components.length, 1);
  const comp = manifest.components[0];
  assert.equal(comp.preset_id, 'mahiong-100n-10in-gas-strut');
  assert.equal(comp.component_id, 'gas-strut');
  assert.equal(comp.sourcing?.asin, 'B0BQ6SY47F');
  assert.ok(comp.dof?.extension, 'expected dof.extension on gas strut');
  assert.equal(comp.part_ids.length, 7);
  assert.ok(comp.keepout_ids.includes('body_keepout'), `expected body_keepout in keepout_ids: ${JSON.stringify(comp.keepout_ids)}`);

  for (const part of manifest.parts) {
    assert.ok(typeof part.component_alias === 'string' && part.component_alias.length > 0, `missing component_alias on ${part.part_id}`);
    assert.equal(part.component_id, 'gas-strut');
    assert.equal(part.preset_id, 'mahiong-100n-10in-gas-strut');
  }

  for (const pn of ['base_pivot', 'rod_pivot', 'base_mount', 'rod_mount']) {
    assert.ok(manifest.ports[pn], `missing port ${pn}`);
  }

  assert.equal(manifest.sourcing.items.length, 1);
  const sItem = manifest.sourcing.items[0];
  assert.equal(sItem.pack_qty, 10);
  assert.equal(sItem.unit_price_usd, 18.99);
  assert.equal(sItem.sku, 'B0BQ6SY47F');
  assert.equal(sItem.line_total_usd, 18.99);
  assert.equal(manifest.sourcing.total_usd, 18.99);

  assert.ok(manifest.keepouts.some((k) => k.part_id === 'body_keepout'), 'expected body_keepout in manifest.keepouts');
  assert.equal(parsed.nodeNames.includes('body_keepout'), false, 'body_keepout must be excluded from GLB nodes');

  console.log(`  PASS  1. Standalone mahiong-100n-10in-gas-strut (7 parts, 4 ports, keepout excluded, $18.99/10-pack, ${glb.byteLength} B)`);
}

// 2. Multi-component posed assembly (box + 2× gas-strut + caster-wheel + nema-stepper + clevis-bracket)
{
  const boxAt = (x0, y0, z0, x1, y1, z1, meta) =>
    Solid.box(x1 - x0, y1 - y0, z1 - z0, true, meta)
      .translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);

  const wallT = 18;
  const outerHalfXW = 256;
  const outerZ = 160;
  const floorT = 18;
  const wallTopY = 250;
  const frontLipH = 72;
  const hingeY = 252;
  const hingeZ = -160;
  const pivotX = 206;
  const woodMeta = (name, color = [0.58, 0.36, 0.18]) => ({
    name,
    material: 'Baltic Birch Plywood',
    color,
    roughness: 0.72,
    metalness: 0.04,
  });

  const asm = forge.assembly('Contract 2 Multi-Component Posed Assembly');
  asm.addMany([
    boxAt(-outerHalfXW, 0, -outerZ, outerHalfXW, floorT, outerZ, woodMeta('box_floor', [0.46, 0.27, 0.13])),
    boxAt(-outerHalfXW, floorT, -outerZ, outerHalfXW, wallTopY, -outerZ + wallT, woodMeta('box_back', [0.56, 0.34, 0.17])),
    boxAt(-outerHalfXW, floorT, outerZ - wallT, outerHalfXW, floorT + frontLipH, outerZ, woodMeta('box_front_lip', [0.52, 0.31, 0.15])),
    boxAt(-outerHalfXW, floorT, -outerZ + wallT, -outerHalfXW + wallT, wallTopY, outerZ - wallT, woodMeta('box_wall_left', [0.62, 0.39, 0.20])),
    boxAt(outerHalfXW - wallT, floorT, -outerZ + wallT, outerHalfXW, floorT + frontLipH, outerZ - wallT, woodMeta('box_wall_right', [0.62, 0.39, 0.20])),
    boxAt(-238, floorT, -18, -220, floorT + 126, 58, woodMeta('base_cleat_l', [0.40, 0.22, 0.10])),
    boxAt(220, floorT, -18, 238, floorT + 126, 58, woodMeta('base_cleat_r', [0.40, 0.22, 0.10])),
    boxAt(-outerHalfXW, 253, -outerZ, outerHalfXW, 271, outerZ, woodMeta('lid_panel', [0.74, 0.50, 0.26])),
    boxAt(-236, 210, -123, -220, 253, -87, woodMeta('lid_cleat_l', [0.40, 0.22, 0.10])),
    boxAt(220, 210, -123, 236, 253, -87, woodMeta('lid_cleat_r', [0.40, 0.22, 0.10])),
  ]);

  asm.addPort('base_anchor_l', { origin: [-pivotX, 110, 20], normal: [1, 0, 0], xHint: [0, 0, -1], kind: 'pin', dia: 5.4, part: 'base_cleat_l' });
  asm.addPort('lid_anchor_l', { origin: [-pivotX, hingeY - 25, hingeZ + 55], normal: [1, 0, 0], xHint: [0, 0, -1], kind: 'pin', dia: 5.4, part: 'lid_cleat_l' });
  asm.addPort('base_anchor_r', { origin: [pivotX, 110, 20], normal: [-1, 0, 0], xHint: [0, 0, 1], kind: 'pin', dia: 5.4, part: 'base_cleat_r' });
  asm.addPort('lid_anchor_r', { origin: [pivotX, hingeY - 25, hingeZ + 55], normal: [-1, 0, 0], xHint: [0, 0, 1], kind: 'pin', dia: 5.4, part: 'lid_cleat_r' });
  asm.addPort('caster_pad', { origin: [380, 0, 0], normal: [0, -1, 0], xHint: [1, 0, 0], kind: 'face' });
  asm.addPort('stepper_pad', { origin: [560, 40, 0], normal: [0, 1, 0], xHint: [1, 0, 0], kind: 'bolt_pattern' });
  asm.addPort('clevis_pad', { origin: [-380, 0, 0], normal: [0, -1, 0], xHint: [1, 0, 0], kind: 'bolt_pattern' });

  asm.addComponent('mahiong-100n-10in-gas-strut', {}, {
    as: 'strut_l',
    mount: { base_pivot: 'base_anchor_l', rod_pivot: 'lid_anchor_l' },
    upHint: [1, 0, 0],
    allowFloating: true,
  });
  asm.addComponent('mahiong-100n-10in-gas-strut', {}, {
    as: 'strut_r',
    mount: { base_pivot: 'base_anchor_r', rod_pivot: 'lid_anchor_r' },
    upHint: [-1, 0, 0],
    allowFloating: true,
  });
  asm.addComponent('caster-wheel', { swivel: true, brake: true }, {
    as: 'caster_1',
    mount: { floor_contact: 'caster_pad' },
    allowFloating: true,
  });
  asm.addComponent('nema-stepper', { size: 'nema17', connectorDir: '+Z' }, {
    as: 'stepper_1',
    mount: { face_mount: 'stepper_pad' },
    allowFloating: true,
  });
  asm.addComponent('clevis-bracket', {}, {
    as: 'clevis_1',
    mount: { mount_face: 'clevis_pad' },
    allowFloating: true,
  });

  asm.withPoses({
    open: {
      sweepSteps: 8,
      transforms: {
        lid_panel: { pivot: [0, hingeY, hingeZ], rotate: [-80, 0, 0] },
        lid_cleat_l: { parent: 'lid_panel' },
        lid_cleat_r: { parent: 'lid_panel' },
      },
    },
  });

  const rep = asm.verify();
  assert.equal(rep.ok, true, `Multi-component assembly failed: ${JSON.stringify({ warnings: rep.warnings, interferences: rep.interferences, strokeViolations: rep.strokeViolations })}`);
  assert.equal(rep.interferences.length, 0);

  const baseGlb = rep.toGLB();
  const baseParsed = validateGlbHeaderAndNodes(baseGlb, 't2-base');
  const baseMan = rep.toSceneManifest({ glbBytes: baseGlb });
  assertContract2Core(baseMan, baseGlb, baseParsed, 't2-base');

  assert.equal(baseMan.components.length, 5);
  assert.deepEqual(
    baseMan.components.map((c) => c.alias).sort(),
    ['caster_1', 'clevis_1', 'stepper_1', 'strut_l', 'strut_r'],
  );

  const aliasesOnParts = new Set(baseMan.parts.map((p) => p.component_alias).filter(Boolean));
  assert.equal(aliasesOnParts.size, 5, `expected 5 distinct component_alias tags, got ${[...aliasesOnParts].join(', ')}`);
  assert.equal(baseMan.parts.find((p) => p.part_id === 'box_floor').component_alias, null);

  // Multi-SKU sourcing rollup: 2× B0BQ6SY47F -> 1 pack of 10 ($18.99), plus clevis-bracket fabricated entry.
  const strutBom = baseMan.sourcing.items.find((i) => i.sku === 'B0BQ6SY47F');
  assert.ok(strutBom, `missing B0BQ6SY47F in sourcing.items: ${JSON.stringify(baseMan.sourcing.items)}`);
  assert.equal(strutBom.needed_qty, 2);
  assert.equal(strutBom.pack_qty, 10);
  assert.equal(strutBom.packs_to_buy, 1);
  assert.equal(strutBom.unit_price_usd, 18.99);
  assert.equal(strutBom.line_total_usd, 18.99);
  assert.equal(baseMan.sourcing.total_usd, 18.99);
  assert.ok(baseMan.sourcing.items.some((i) => i.id === 'clevis-bracket'), 'expected fabricated clevis-bracket sourcing item');

  const keepoutIds = baseMan.keepouts.map((k) => k.part_id);
  for (const needle of ['body_keepout', 'swivel_clearance', 'connector_clearance']) {
    assert.ok(keepoutIds.some((id) => id.includes(needle)), `expected keepout matching "${needle}" in ${JSON.stringify(keepoutIds)}`);
    assert.ok(baseParsed.nodeNames.every((id) => !id.includes(needle)), `keepout "${needle}" leaked into GLB nodes`);
  }

  // Posed manifest matches posed GLB and shifts ports + keepouts cleanly.
  const posedGlb = rep.toGLB({ pose: 'open' });
  const posedParsed = validateGlbHeaderAndNodes(posedGlb, 't2-open');
  const posedMan = rep.toSceneManifest({ glbBytes: posedGlb, pose: 'open' });
  assertContract2Core(posedMan, posedGlb, posedParsed, 't2-open');
  assert.notEqual(posedMan.glb_sha256, baseMan.glb_sha256, 'posed GLB hash must differ from base');

  const rodShiftMm = dist3(baseMan.ports['strut_l.rod_pivot'].origin_mm, posedMan.ports['strut_l.rod_pivot'].origin_mm);
  assert.ok(rodShiftMm > 20, `expected strut_l.rod_pivot to shift > 20 mm in open pose, got ${rodShiftMm}`);

  const baseKo = baseMan.keepouts.find((k) => k.part_id === 'strut_l.body_keepout');
  const openKo = posedMan.keepouts.find((k) => k.part_id === 'strut_l.body_keepout');
  assert.ok(baseKo && openKo, 'expected strut_l.body_keepout in both base and open manifests');
  const worldCent = (ko, offMm) => ko.centroid_m.map((v, i) => v + offMm[i] * 0.001);
  const koShiftM = dist3(worldCent(baseKo, baseMan.origin_offset_mm), worldCent(openKo, posedMan.origin_offset_mm));
  assert.ok(koShiftM > 0.01, `expected strut_l.body_keepout centroid to shift > 0.01 m in open pose, got ${koShiftM}`);

  console.log(`  PASS  2. Multi-component posed assembly (5 components, multi-SKU BOM, 4 keepouts excluded, rodShift=${rodShiftMm.toFixed(1)} mm, koShift=${(koShiftM * 1000).toFixed(1)} mm)`);
}

// 3. Non-component build (planter) backward compatibility
{
  const rep = forge.design({ kind: 'planter', length: '36 in', width: '16 in', height: '28 in', slatRows: 4 });
  const glb = rep.toGLB();
  const parsed = validateGlbHeaderAndNodes(glb, 't3-planter');
  const man = rep.toSceneManifest({ glbBytes: glb });
  assertContract2Core(man, glb, parsed, 't3-planter');

  assert.deepEqual(man.components, []);
  assert.deepEqual(man.ports, {});
  assert.deepEqual(man.sourcing, { items: [], total_usd: 0, total_items: 0 });
  assert.deepEqual(man.keepouts, []);
  for (const part of man.parts) {
    assert.equal(part.component_alias, null);
    assert.equal(part.component_id, null);
    assert.equal(part.preset_id, null);
  }
  console.log(`  PASS  3. Non-component planter backward compatibility (${man.parts.length} parts, empty Contract 2 tables)`);
}

// 4. Automated 3-stage library lifecycle in isolated mkdtempSync
{
  const tmpRoot = mkdtempSync(join(tmpdir(), 'bf-p4-life-'));
  const projDir = join(tmpRoot, 'components');
  const outDir = join(tmpRoot, 'out');
  const slidingStopSrc = `import { defineComponent, Frame3D, Port } from 'blood-forge/component';

export default defineComponent({
  id: 'sliding-stop',
  version: '1.0.0',
  title: 'Sliding Rail Stop',
  domain: 'mechanical',
  role: 'part',
  tags: ['stop', 'rail', 'prismatic', 'phase4'],
  dof: { kind: 'prismatic', param: 'offsetPct', min: 0, max: 100, fromPort: 'rail_origin', toPort: 'stop_face' },
  params: {
    offsetPct: { type: 'number', default: 0, min: 0, max: 100, label: 'Offset Percent' },
    railLen: { type: 'length', default: '140 mm', min: '120 mm', max: '200 mm', label: 'Rail Length' },
  },
  build(forge, p) {
    const travel = Math.max(40, p.railLen - 40);
    const stopX = 20 + (p.offsetPct / 100) * travel;
    const rail = forge.Solid.box(p.railLen, 10, 30, true, {
      name: 'rail',
      material: '6061-T6 Aluminum',
      color: [0.72, 0.76, 0.80],
      metalness: 0.85,
      roughness: 0.28,
    }).translate(p.railLen * 0.5, 5, 0);
    const carriage = forge.Solid.box(18, 14, 24, true, {
      name: 'carriage',
      material: 'Anodized Steel',
      color: [0.20, 0.45, 0.78],
      metalness: 0.65,
      roughness: 0.32,
    }).translate(stopX, 17, 0);
    const keepout = forge.Solid.box(18, 18, 24, true, {
      name: 'stop_clearance',
      role: 'keepout',
      color: [0.22, 0.74, 0.97],
      roughness: 0.6,
      metalness: 0.1,
    }).translate(stopX, 33, 0);
    return {
      parts: [rail, carriage],
      keepouts: [keepout],
      ports: {
        rail_origin: new Port('rail_origin', Frame3D.fromOriginNormal([0, 17, 0], [1, 0, 0], [0, 1, 0]), { kind: 'face' }),
        stop_face: new Port('stop_face', Frame3D.fromOriginNormal([stopX, 17, 0], [1, 0, 0], [0, 1, 0]), { kind: 'face' }),
        base_mount: new Port('base_mount', Frame3D.fromOriginNormal([p.railLen * 0.5, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }),
      },
      metrics: { stopXMm: stopX, offsetPct: p.offsetPct },
    };
  },
});
`;
  const presetObj = {
    id: 'shop-sliding-stop-140',
    component: 'sliding-stop',
    title: 'Shop Sliding Rail Stop 140mm',
    params: { railLen: '140 mm', offsetPct: 0 },
    sourcing: {
      kind: 'cots',
      vendor: 'ShopParts',
      brand: 'BenchStop',
      sku: 'BS-STOP-140',
      packQty: 2,
      priceUsd: 24.50,
      pricePer: 'pack',
    },
    tags: ['stop', 'rail', 'shop'],
  };

  try {
    // Stage 1: Save flat-DOF component (must test offsetPct=50% mid-DOF corner) + COTS preset
    const lib1 = createComponentLibrary({ projectDir: projDir });
    const savedComp = lib1.saveComponent(forge, slidingStopSrc, { scope: 'project' });
    assert.equal(savedComp.ok, true, savedComp.message);
    assert.equal(savedComp.verified, true);
    assert.ok(
      savedComp.verification.testedCorners.includes('offsetPct=50%'),
      `expected offsetPct=50% in testedCorners, got ${JSON.stringify(savedComp.verification.testedCorners)}`,
    );
    const savedPre = lib1.savePreset(forge, presetObj, { scope: 'project' });
    assert.equal(savedPre.ok, true, savedPre.message);
    assert.equal(savedPre.verified, true);

    // Stage 2: Zero-LLM CLI `lib build` with --offsetPct 100 --glb --scene-manifest
    const cliRes = runCli([
      'lib', 'build', 'shop-sliding-stop-140',
      '--project-dir', projDir,
      '--offsetPct', '100',
      '--glb',
      '--scene-manifest',
      '--out-dir', outDir,
      '--out-name', 'stage2',
    ]);
    assert.equal(cliRes.status, 0, cliRes.stderr || cliRes.stdout);
    const s2GlbPath = join(outDir, 'stage2.glb');
    const s2ManPath = join(outDir, 'stage2.scene-manifest.json');
    assert.ok(existsSync(s2GlbPath) && existsSync(s2ManPath), 'Stage 2 must emit stage2.glb and stage2.scene-manifest.json');
    const s2Glb = new Uint8Array(readFileSync(s2GlbPath));
    const s2Man = JSON.parse(readFileSync(s2ManPath, 'utf8'));
    assertContract2Core(s2Man, s2Glb, validateGlbHeaderAndNodes(s2Glb, 't4-stage2'), 't4-stage2');
    assert.equal(s2Man.components.length, 1);
    assert.equal(s2Man.components[0].preset_id, 'shop-sliding-stop-140');
    assert.equal(s2Man.components[0].params.offsetPct, 100);
    assert.equal(s2Man.ports.stop_face.origin_mm[0], 120, 'expected offsetPct=100 to shift stop_face to x=120 mm');
    assert.equal(s2Man.sourcing.items[0].sku, 'BS-STOP-140');
    assert.equal(s2Man.sourcing.total_usd, 24.50);
    assert.ok(s2Man.keepouts.some((k) => k.part_id === 'stop_clearance'));

    // Stage 3: Fresh library instance composes saved preset into assembly with Contract 2 manifest + GLB + Hardware BOM
    const lib2 = createComponentLibrary({ projectDir: projDir });
    forge.components = lib2.asRegistry();
    const asm = forge.assembly('Stage 3 Composed Stop Assembly');
    asm.add(Solid.box(200, 12, 80, true, { name: 'bench_plate', material: 'Steel', color: [0.35, 0.38, 0.42] }).translate(0, -6, 0));
    asm.addPort('top_l', { origin: [0, 0, 0], normal: [0, 1, 0], xHint: [1, 0, 0], kind: 'face' });
    asm.addComponent('shop-sliding-stop-140', { offsetPct: 50 }, {
      as: 'stop_1',
      mount: { base_mount: { port: 'top_l', flip: true } },
    });
    const s3Rep = asm.verify();
    assert.equal(s3Rep.ok, true, `Stage 3 failed: ${JSON.stringify(s3Rep.warnings)}`);
    const s3Glb = s3Rep.toGLB();
    const s3Man = s3Rep.toSceneManifest({ glbBytes: s3Glb });
    assertContract2Core(s3Man, s3Glb, validateGlbHeaderAndNodes(s3Glb, 't4-stage3'), 't4-stage3');
    assert.equal(s3Man.components.length, 1);
    assert.equal(s3Man.components[0].preset_id, 'shop-sliding-stop-140');
    assert.equal(s3Man.sourcing.items[0].sku, 'BS-STOP-140');
    assert.equal(s3Man.sourcing.items[0].pack_qty, 2);
    assert.equal(s3Man.sourcing.total_usd, 24.50);
    assert.ok(s3Man.ports['stop_1.stop_face']);
    assert.ok(s3Man.keepouts.some((k) => k.part_id === 'stop_1.stop_clearance'));
    const s3Shop = s3Rep.toShopMarkdown();
    assert.ok(s3Shop.includes('## Hardware & Purchased Parts BOM') && s3Shop.includes('BS-STOP-140'));

    console.log('  PASS  4. 3-stage library lifecycle (flat DOF offsetPct=50% fuzz -> CLI lib build -> fresh assembly compose + BOM)');
  } finally {
    forge.components = origRegistry;
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// 5. Stdio MCP regression checks (inspect_component params, check_interference fallback, build_component -> export_artifacts)
{
  const client = new McpClient();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'bf-p4-mcp-'));
  try {
    await client.request('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'p4-test', version: '1.0' } });
    client.notify('notifications/initialized');

    // 5a. inspect_component({ id: 'nema-stepper', params: { size: 'nema23' } })
    const inspRes = await client.request('tools/call', {
      name: 'inspect_component',
      arguments: { id: 'nema-stepper', params: { size: 'nema23' } },
    });
    assert.ok(!inspRes.isError, `inspect_component error: ${JSON.stringify(inspRes)}`);
    const inspJson = JSON.parse(inspRes.content[0].text);
    assert.equal(inspJson.metrics.flangeMm, 57.2);
    assert.equal(inspJson.ports.face_mount.dia, 38.1);

    // 5b. build_and_verify with mounted mahiong-100n-10in-gas-strut -> check_interference returns ok: true, interferenceCount: 0
    const bvRes = await client.request('tools/call', {
      name: 'build_and_verify',
      arguments: {
        buildId: 'p4_strut_asm',
        includeBlueprintPng: false,
        code: `
export async function build(forge) {
  const asm = forge.assembly('MCP Strut Interference Check');
  asm.addComponent('mahiong-100n-10in-gas-strut', { extension: 40 }, { as: 'gs', allowFloating: true });
  return asm.verify();
}`,
      },
    });
    assert.ok(!bvRes.isError, `build_and_verify error: ${JSON.stringify(bvRes)}`);
    const ciRes = await client.request('tools/call', {
      name: 'check_interference',
      arguments: { buildId: 'p4_strut_asm' },
    });
    assert.ok(!ciRes.isError, `check_interference error: ${JSON.stringify(ciRes)}`);
    const ciJson = JSON.parse(ciRes.content[0].text);
    assert.equal(ciJson.ok, true, `expected ok:true, got ${JSON.stringify(ciJson)}`);
    assert.equal(ciJson.interferenceCount, 0, `expected 0 interferences, got ${JSON.stringify(ciJson)}`);

    // Stroke limits apply even when no meshes intersect. Include both stops,
    // a valid mid-stroke span, and an assembly that also defines a named pose.
    for (const span of [160, 166, 207, 248, 260]) {
      const buildId = `span_${span}`;
      const spec = {
        kind: 'assembly',
        ports: [
          { name: 'a', origin: [0, 0, 0], normal: [0, 0, 1] },
          { name: 'b', origin: [0, span, 0], normal: [0, 0, 1] },
        ],
        components: [{ use: 'mahiong-100n-10in-gas-strut', as: 'lift', mount: { base_pivot: 'a', rod_pivot: 'b' } }],
        ...(span === 260 ? { poses: { hold: { transforms: {} } } } : {}),
      };
      const design = await client.request('tools/call', {
        name: 'design', arguments: { spec, buildId, goals: { zeroInterference: true }, includeBlueprintPng: false },
      });
      assert.ok(!design.isError, design.content[0].text);
      const report = JSON.parse(design.content[0].text);
      const checked = await client.request('tools/call', { name: 'check_interference', arguments: { buildId } });
      assert.ok(!checked.isError, checked.content[0].text);
      const check = JSON.parse(checked.content[0].text);
      assert.equal(check.interferenceCount, 0);
      assert.equal(check.ok, span >= 166 && span <= 248, `Incorrect result for ${span} mm`);
      assert.equal(check.ok, report.review.readyToShip);
      assert.deepEqual(check.strokeViolations, report.strokeViolations);
      if (!check.ok) {
        assert.equal(check.strokeViolations[0].kind, span < 166 ? 'bottom_out' : 'over_stroke');
        assert.equal(check.strokeViolationCount, 1 + (check.poses?.hold.strokeViolations?.length ?? 0));
      }
      if (spec.poses) {
        const replay = await client.request('tools/call', { name: 'check_interference', arguments: { buildId, tolMm: 0.01 } });
        const tight = JSON.parse(replay.content[0].text);
        assert.equal(tight.ok, false);
        assert.equal(tight.interferenceCount, 0);
        assert.equal(tight.strokeViolationCount, check.strokeViolationCount);
        assert.deepEqual(tight.poses.hold.strokeViolations, check.poses.hold.strokeViolations);
      }
    }

    // 5c. build_component -> export_artifacts({ glb: true, sceneManifest: true })
    const bcRes = await client.request('tools/call', {
      name: 'build_component',
      arguments: { id: 'mahiong-100n-10in-gas-strut', buildId: 'p4_bc', includeBlueprintPng: false },
    });
    assert.ok(!bcRes.isError, `build_component error: ${JSON.stringify(bcRes)}`);
    const expRes = await client.request('tools/call', {
      name: 'export_artifacts',
      arguments: { buildId: 'p4_bc', outDir: tmpRoot, name: 'mcp_strut', glb: true, sceneManifest: true },
    });
    assert.ok(!expRes.isError, `export_artifacts error: ${JSON.stringify(expRes)}`);
    const mcpGlb = new Uint8Array(readFileSync(join(tmpRoot, 'mcp_strut.glb')));
    const mcpMan = JSON.parse(readFileSync(join(tmpRoot, 'mcp_strut.scene-manifest.json'), 'utf8'));
    assertContract2Core(mcpMan, mcpGlb, validateGlbHeaderAndNodes(mcpGlb, 't5-mcp'), 't5-mcp');
    assert.equal(mcpMan.components.length, 1);
    assert.equal(mcpMan.components[0].preset_id, 'mahiong-100n-10in-gas-strut');
    assert.equal(mcpMan.sourcing.items[0].sku, 'B0BQ6SY47F');
    assert.ok(mcpMan.ports.base_pivot && mcpMan.ports.rod_pivot);
    assert.ok(mcpMan.keepouts.some((k) => k.part_id === 'body_keepout'));

    console.log('  PASS  5. Stdio MCP regressions (nema23 inspect, gas-strut check_interference=0, build_component -> Contract 2 export)');
  } finally {
    await client.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// 6. Worker MCP export_inline({ glb: true, sceneManifest: true }) with declarative component assembly
{
  const tmpRoot = mkdtempSync(join(tmpdir(), 'bf-p4-worker-'));
  try {
    execFileSync(process.execPath, [WORKER_BUNDLE_SCRIPT], { cwd: ROOT, stdio: 'pipe' });
    const workerSrc = readFileSync(resolve(WORKER_DIST, 'worker.mjs'), 'utf8');
    const patchedWorkerSrc = workerSrc.replace(
      /^import\s+(polyWasm|stiffWasm|renderWasm)\s+from\s+'\.\/(blood_(?:poly|stiff|render)\.wasm)';$/gm,
      (_, ident, file) => `const ${ident} = new WebAssembly.Module(__bfReadFileSync(${JSON.stringify(resolve(WORKER_DIST, file))}));`,
    );
    const workerEntry = join(tmpRoot, 'worker_p4.test.mjs');
    writeFileSync(workerEntry, `import { readFileSync as __bfReadFileSync } from 'node:fs';\n${patchedWorkerSrc}`, 'utf8');
    const { default: workerHandler } = await import(pathToFileURL(workerEntry).href);

    const listResp = await workerHandler.fetch(new Request('https://blood-forge-mcp.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }));
    const listBody = await listResp.json();
    assert.equal(listBody.result.tools.length, 8, `Worker MCP must expose exactly 8 tools, got ${listBody.result.tools.length}`);

    const expResp = await workerHandler.fetch(new Request('https://blood-forge-mcp.example/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'export_inline',
          arguments: {
            spec: {
              kind: 'assembly',
              title: 'Worker Contract 2 Strut Check',
              components: [
                { use: 'mahiong-100n-10in-gas-strut', as: 'gs_1', params: { extension: 41 }, allowFloating: true },
              ],
            },
            glb: true,
            sceneManifest: true,
          },
        },
      }),
    }));
    const expBody = await expResp.json();
    assert.ok(!expBody.result?.isError, `Worker export_inline error: ${JSON.stringify(expBody)}`);
    const payload = JSON.parse(expBody.result.content[0].text);
    assert.ok(payload.artifacts?.glbBase64?.length > 100, 'Worker must return glbBase64');
    assert.ok(payload.artifacts?.sceneManifest, 'Worker must return sceneManifest');
    const wGlb = new Uint8Array(Buffer.from(payload.artifacts.glbBase64, 'base64'));
    const wMan = payload.artifacts.sceneManifest;
    assertContract2Core(wMan, wGlb, validateGlbHeaderAndNodes(wGlb, 't6-worker'), 't6-worker');
    assert.equal(wMan.components.length, 1);
    assert.equal(wMan.components[0].preset_id, 'mahiong-100n-10in-gas-strut');
    assert.equal(wMan.sourcing.items[0].sku, 'B0BQ6SY47F');
    assert.equal(wMan.sourcing.total_usd, 18.99);
    assert.ok(wMan.ports['gs_1.base_pivot'] && wMan.ports['gs_1.rod_pivot']);
    assert.ok(wMan.keepouts.some((k) => k.part_id === 'gs_1.body_keepout'));

    console.log(`  PASS  6. Worker MCP export_inline (8 tools, Contract 2 strut assembly, ${wGlb.byteLength} B)`);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// 7. Polish regressions: builtin portsSummary, readable builtin source, mixed cross-corners, SVG port declutter, pose-compare footer
{
  const lib = createComponentLibrary();
  const builtins = lib.list({ scope: 'builtin' });
  const expectedIds = ['gas-strut', 'hydraulic-cylinder', 'clevis-bracket', 'caster-wheel', 'nema-stepper', 'mahiong-100n-10in-gas-strut'];
  for (const id of expectedIds) {
    const rec = builtins.find((b) => b.id === id);
    assert.ok(rec, `builtin ${id} missing from lib.list()`);
    assert.ok(rec.portsSummary && Object.keys(rec.portsSummary).length > 0, `builtin ${id} missing portsSummary`);
  }
  const clevInsp = lib.inspect('clevis-bracket');
  assert.ok(typeof clevInsp.source === 'string' && clevInsp.source.includes('defineComponent'), 'builtin inspect must return readable source');
  assert.ok(clevInsp.file && clevInsp.sha256, 'builtin inspect must include file and sha256');

  for (const id of expectedIds) {
    const v = verifyComponent(forge, id);
    assert.equal(v.ok, true, `verifyComponent(${id}) failed: ${JSON.stringify(v.failures)}`);
    if (id === 'clevis-bracket' || id === 'caster-wheel' || id === 'nema-stepper') {
      assert.ok(v.testedCorners.includes('cross_alt_a') && v.testedCorners.includes('cross_alt_b'), `${id} should fuzz cross_alt_a/b`);
    }
  }

  // Co-located port labels collapse cleanly in renderBlueprintSVG with zero overlapping pills per panel.
  const asm = forge.assembly('Port Declutter Check');
  asm.add(forge.Solid.box(100, 20, 100, true, { name: 'deck' }).translate(0, 10, 0));
  asm.addPort('deck_mount', { origin: [0, 20, 0], normal: [0, 1, 0], kind: 'bolt_pattern' });
  asm.addPort('mate_mount', { origin: [0, 20, 0], normal: [0, 1, 0], kind: 'face' });
  const rep = asm.verify();
  const svg = rep.toBlueprintSVG({ view: 'all', showPorts: true, units: 'in_frac' });
  assert.ok(svg.includes('class="bf-ports"'), 'SVG must include bf-ports group');
  assert.ok(svg.includes('(+1)'), `SVG should collapse co-located ports with (+1) badge`);
  // Byte-identical when showPorts is omitted vs false
  assert.equal(rep.toBlueprintSVG({ view: 'all' }), rep.toBlueprintSVG({ view: 'all', showPorts: false }));

  // renderPoseComparePNG runs cleanly with combined sweep/linkage summary footer.
  const pAsm = forge.assembly('Pose Compare Footer Check');
  pAsm.add(forge.Solid.box(200, 20, 200, true, { name: 'base' }).translate(0, 10, 0));
  pAsm.add(forge.Solid.box(160, 16, 160, true, { name: 'lid' }).translate(0, 28, 0));
  pAsm.addPort('b_piv', { origin: [-60, 20, 0], axis: [0, 0, 1], kind: 'pin' });
  pAsm.addPort('l_piv', { origin: [-60, 36, 0], axis: [0, 0, 1], kind: 'pin', part: 'lid' });
  pAsm.withPoses({
    open: { lid: { rotateZ: -45, pivot: [-80, 20, 0] }, sweepSteps: 6 },
    closed: { lid: { rotateZ: 0, pivot: [-80, 20, 0] }, sweepSteps: 6 },
  });
  const pRep = pAsm.verify();
  const pcPng = pRep.toPoseComparePNG({ poseA: 'open', poseB: 'closed', units: 'in_frac' });
  assert.ok(pcPng instanceof Uint8Array && pcPng.byteLength > 1000, 'pose compare PNG should be non-trivial');

  console.log('  PASS  7. Polish regressions (builtin portsSummary, readable source, cross_alt_a/b, SVG port declutter, pose-compare)');
}

// 8. Catalog expansion, NDS wood/pocket-screw physics, shop docs, units & Solid.pocketHole
{
  const { Catalog, Solid } = forge;
  assert.equal(Catalog.sections.lumber_2x8.b, 38.1);
  assert.equal(Catalog.sections.lumber_2x8.h, 184.15);
  assert.equal(Catalog.sections.lumber_2x12.b, 38.1);
  assert.equal(Catalog.sections.lumber_2x12.h, 285.75);
  assert.equal(Catalog.sections.lumber_6x6.b, 139.7);
  assert.equal(Catalog.sections.lumber_6x6.h, 139.7);
  for (const sec of ['lumber_1x3', 'lumber_1x8', 'lumber_1x10', 'lumber_1x12', 'lumber_2x3', 'lumber_2x8', 'lumber_2x10', 'lumber_2x12', 'lumber_4x6', 'lumber_6x6']) {
    assert.ok(Catalog.sections[sec]?.a > 0, `missing section ${sec}`);
  }
  for (const mat of ['spf_pine', 'white_oak', 'maple_hard', 'mdf']) {
    assert.ok(Catalog.materials[mat]?.e > 0, `missing material ${mat}`);
  }
  for (const fId of ['m10', 'm12', 'sae_5_16', 'sae_3_8', 'sae_1_2', 'pocket_screw_coarse', 'pocket_screw_fine', 'deck_screw_8', 'deck_screw_10']) {
    assert.ok(Catalog.fasteners[fId]?.nominalMm > 0, `missing fastener ${fId}`);
  }
  assert.equal(Catalog.fasteners.pocket_screw_coarse.pocketAngleDeg, 15);
  assert.equal(Catalog.fasteners.pocket_screw_fine.threadType, 'fine');

  // 8a. NDS 12.2B withdrawal, Yield Limit Z, 0.55x/0.65x pocket derate, combined T+V+15° coupling
  const fm = new forge.FrameModel();
  fm.addMaterial('spf_pine');
  fm.addMaterial('white_oak');
  fm.addMaterial('mdf');
  fm.addMaterial('cedar_western_red');
  fm.addMaterial('baltic_birch_ply');
  fm.addSection('lumber_2x4');
  fm.addNode('A', 0, 0, 0);
  fm.defSupport('A', true, true, true, true, true, true);
  fm.addNode('B', 0, 500, 0);
  fm.addMember('rail', 'A', 'B', 'spf_pine', 'lumber_2x4');
  fm.addMember('oak', 'A', 'B', 'white_oak', 'lumber_2x4');
  fm.addMember('mdf_m', 'A', 'B', 'mdf', 'lumber_2x4');
  fm.addMember('cedar_m', 'A', 'B', 'cedar_western_red', 'lumber_2x4');
  fm.addMember('ply_m', 'A', 'B', 'baltic_birch_ply', 'lumber_2x4');

  const jcLight = fm.checkJoints(null, [
    { label: 'ws_ref', type: 'wood_screw', member: 'rail', diaMm: 4.17, embedMm: 25, count: 2, forces: [-100, 0, 0, 0, 0, 0] },
    { label: 'ps_light', type: 'pocket_screw', member: 'rail', diaMm: 4.17, embedMm: 25, count: 2, forces: [-100, 0, 0, 0, 0, 0] },
  ]);
  const wsRef = jcLight.joints.find((j) => j.label === 'ws_ref');
  const psLight = jcLight.joints.find((j) => j.label === 'ps_light');
  assert.equal(psLight.type, 'pocket_screw');
  assert.equal(psLight.woodSg, 0.42);
  assert.deepEqual(psLight.pocketDerate, { withdrawal: 0.55, bearing: 0.65 });
  assert.ok(Math.abs(psLight.withdrawalCapN / wsRef.withdrawalCapN - 0.55) < 0.01, `expected 0.55x withdrawal, got ${psLight.withdrawalCapN}/${wsRef.withdrawalCapN}`);
  assert.ok(Math.abs(psLight.bearingCapN / wsRef.bearingCapN - 0.65) < 0.01, `expected 0.65x bearing, got ${psLight.bearingCapN}/${wsRef.bearingCapN}`);
  // NDS 12.2B wood screw check: 2 * 2850 * 0.42^2 * (4.17/25.4) * (25/25.4) * 4.44822 = ~721.8 N
  assert.ok(wsRef.withdrawalCapN > 680 && wsRef.withdrawalCapN < 760, `expected NDS 12.2B withdrawal ~722 N, got ${wsRef.withdrawalCapN}`);
  // NDS Yield Limit Z lateral capacity must be realistic (much lower than raw dowel crushing ~4395 N)
  assert.ok(wsRef.bearingCapN < 1800, `expected Yield Limit Z < 1800 N, got ${wsRef.bearingCapN}`);
  assert.equal(jcLight.warnings.length, 0, `light cabinet pocket screw should not warn, got ${JSON.stringify(jcLight.warnings)}`);

  // 8b. Moment prying (with and without spacingMm) + combined T+V+15° coupling + stale auxStressMpa cleared
  const jcMom = fm.checkJoints(null, [
    { label: 'ps_mom_sp0', type: 'pocket_screw', member: 'rail', diaMm: 4.17, embedMm: 31.75, count: 2, spacingMm: 0, forces: [0, 0, 0, 0, 0, 80000] },
    { label: 'ps_mom_sp50', type: 'pocket_screw', member: 'rail', diaMm: 4.17, embedMm: 31.75, count: 2, spacingMm: 50, forces: [0, 0, 0, 0, 0, 80000] },
    { label: 'ps_t_only', type: 'pocket_screw', member: 'rail', diaMm: 4.17, embedMm: 25, count: 2, forces: [-250, 0, 0, 0, 0, 0] },
    { label: 'ps_t_and_v', type: 'pocket_screw', member: 'rail', diaMm: 4.17, embedMm: 25, count: 2, forces: [-250, 200, 0, 0, 0, 0] },
  ]);
  const jMom0 = jcMom.joints.find((j) => j.label === 'ps_mom_sp0');
  const jMom50 = jcMom.joints.find((j) => j.label === 'ps_mom_sp50');
  const jTOnly = jcMom.joints.find((j) => j.label === 'ps_t_only');
  const jTAndV = jcMom.joints.find((j) => j.label === 'ps_t_and_v');
  assert.ok(jMom0.mode.startsWith('wood_') && jMom0.safetyFactor < 0.5, `moment w/ spacingMm=0 must fail wood prying, got ${JSON.stringify(jMom0)}`);
  assert.ok(jMom50.mode.startsWith('wood_') && jMom50.safetyFactor < 0.5, `moment w/ spacingMm=50 must fail wood prying, got ${JSON.stringify(jMom50)}`);
  assert.equal(jMom50.auxStressMpa, 0, 'wood governing check must clear stale auxStressMpa');
  assert.ok(jTAndV.safetyFactor < jTOnly.safetyFactor, `combined T+V+15° (${jTAndV.safetyFactor}) must be lower SF than T-only (${jTOnly.safetyFactor})`);
  assert.equal(jTAndV.mode, 'wood_combined');
  assert.ok(jcMom.warnings.some((w) => w.includes('non-structural angled joinery')));

  // 8c. Hard rule: NO pocket screws in MDF (even at zero load / minJointSF=0), straight wood_screw MDF derate kept, blow-through, fastener lookup, thread mismatch & exterior cedar warnings
  const jcMdfHard = fm.checkJoints(null, [
    { label: 'mdf_pocket_zero', type: 'pocket_screw', member: 'mdf_m', diaMm: 4.17, embedMm: 22, count: 2, forces: [0, 0, 0, 0, 0, 0] },
    { label: 'mdf_fine_pocket', fastener: 'pocket_screw_fine', member: 'mdf_m', count: 2, forces: [-50, 0, 0, 0, 0, 0] },
  ]);
  assert.equal(jcMdfHard.ok, false, 'MDF pocket-screw checkJoints must return ok: false');
  assert.equal(jcMdfHard.prohibitedCount, 2);
  assert.equal(jcMdfHard.summary.minJointSF, 0);
  const jMdfPocket = jcMdfHard.joints.find((j) => j.label === 'mdf_pocket_zero');
  assert.equal(jMdfPocket.prohibited, true);
  assert.equal(jMdfPocket.mode, 'prohibited_mdf');
  assert.equal(jMdfPocket.withdrawalCapN, 0);
  assert.equal(jMdfPocket.bearingCapN, 0);
  assert.equal(jMdfPocket.safetyFactor, 0);
  assert.ok(jcMdfHard.warnings.some((w) => w.includes('PROHIBITED: Pocket-hole joint "mdf_pocket_zero"')));
  assert.ok(!jcMdfHard.warnings.some((w) => w.includes('use pocket_screw_coarse')), 'Prohibited MDF pocket_screw_fine must not tell user to switch to pocket_screw_coarse');
  assert.ok(!jcMdfHard.warnings.some((w) => w.includes('derated 0.55×')), 'Prohibited MDF pocket joint must not emit generic 0.55x derate warning');

  const jcCtx = fm.checkJoints(null, [
    { label: 'mdf_ws', type: 'wood_screw', member: 'mdf_m', diaMm: 4.17, embedMm: 22, count: 2, forces: [-100, 0, 0, 0, 0, 0] },
    { label: 'cedar_ws', type: 'wood_screw', member: 'cedar_m', diaMm: 4.17, embedMm: 22, count: 2, forces: [-100, 0, 0, 0, 0, 0] },
    { label: 'pine_ws', type: 'wood_screw', member: 'rail', diaMm: 4.17, embedMm: 22, count: 2, forces: [-100, 0, 0, 0, 0, 0] },
    { label: 'cedar_j', type: 'pocket_screw', member: 'cedar_m', diaMm: 4.17, embedMm: 22, count: 2, forces: [-100, 0, 0, 0, 0, 0] },
    { label: 'thin_ok', type: 'pocket_screw', member: 'ply_m', stockThickMm: 12.7, embedMm: 12.7, count: 2, forces: [-150, 50, 0, 0, 0, 0] },
    { label: 'thin_blow', type: 'pocket_screw', member: 'ply_m', stockThickMm: 12.7, embedMm: 25, count: 2, forces: [-150, 50, 0, 0, 0, 0] },
    { label: 'f_inferred_fine', fastener: 'pocket_screw_fine', member: 'rail', count: 2, forces: [-80, 0, 0, 0, 0, 0] },
    { label: 'f_coarse_oak', fastener: 'pocket_screw_coarse', member: 'oak', count: 2, forces: [-80, 0, 0, 0, 0, 0] },
  ]);
  const jMdfWs = jcCtx.joints.find((j) => j.label === 'mdf_ws');
  const jCedarWs = jcCtx.joints.find((j) => j.label === 'cedar_ws');
  const jPineWs = jcCtx.joints.find((j) => j.label === 'pine_ws');
  const jThinOk = jcCtx.joints.find((j) => j.label === 'thin_ok');
  const jThinBlow = jcCtx.joints.find((j) => j.label === 'thin_blow');
  const jFine = jcCtx.joints.find((j) => j.label === 'f_inferred_fine');
  assert.equal(jcCtx.ok, true, 'Non-MDF pocket screws and straight MDF wood_screw should stay ok: true');
  assert.deepEqual(jMdfWs.compositeDerate, { material: 'mdf', withdrawal: 0.30, bearing: 0.40 });
  assert.ok(jMdfWs.withdrawalCapN < jCedarWs.withdrawalCapN && jCedarWs.withdrawalCapN < jPineWs.withdrawalCapN, `expected straight MDF (${jMdfWs.withdrawalCapN}) < cedar (${jCedarWs.withdrawalCapN}) < pine (${jPineWs.withdrawalCapN})`);
  assert.equal(jThinBlow.effectiveEmbedMm, 12.7);
  assert.equal(jThinBlow.withdrawalCapN, jThinOk.withdrawalCapN, 'blow-through must clamp capacity to stock thickness');
  assert.equal(jFine.type, 'pocket_screw');
  assert.equal(jFine.diaMm, 3.81);
  assert.equal(jFine.fastener, 'pocket_screw_fine');
  assert.ok(jcCtx.warnings.some((w) => w.includes('blow through')));
  assert.ok(jcCtx.warnings.some((w) => w.includes('exterior/wet wood')));
  assert.ok(jcCtx.warnings.some((w) => w.includes('pocket_screw_fine in softwood')));
  assert.ok(jcCtx.warnings.some((w) => w.includes('pocket_screw_coarse in hardwood')));

  // Declarative frame in MDF with pocket_screw must fail even with minJointSF: 0
  const mdfFrame = forge.design({
    kind: 'frame',
    title: 'MDF Pocket Frame',
    material: 'mdf',
    section: 'lumber_1x4',
    nodes: { A: [0, 0, 0], B: [0, 400, 0], C: [500, 400, 0], D: [500, 0, 0] },
    supports: { A: 'fixed', D: 'fixed' },
    members: [
      { name: 'leg_L', ni: 'A', nj: 'B' },
      { name: 'rail', ni: 'B', nj: 'C' },
      { name: 'leg_R', ni: 'C', nj: 'D' },
    ],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -5 }],
    joints: [{ label: 'rail_pocket', type: 'pocket_screw', member: 'rail', end: 'i', count: 2 }],
    minJointSF: 0,
  });
  assert.equal(mdfFrame.ok, false, 'MDF pocket-screw frame must fail even when minJointSF=0');
  assert.equal(mdfFrame.feaJoints.ok, false);
  assert.ok(mdfFrame.hints.some((h) => /MDF/i.test(h) && /pocket/i.test(h)));
  const mdfMd = renderShopMarkdown(mdfFrame, null, { units: 'in_frac' });
  assert.ok(mdfMd.includes('PROHIBITED (MDF)') && mdfMd.includes('| PROHIBITED | 0.00 |'));

  // 8d. Workbench spf_pine material + pocket-screw failure + non-bolt hint + BOM + README_SHOP Spec & footnote
  const wbTrap = forge.design({
    kind: 'workbench',
    title: 'SPF Pocket Trap',
    length: '6 ft',
    depth: '2 ft',
    material: 'spf_pine',
    load: '300 lbf',
    racking: '100 lbf',
    joints: [
      { label: 'leg_apron_FL', type: 'pocket_screw', member: 'AF1', end: 'i', count: 2, embedMm: '1 in', spacingMm: 50 },
      { label: 'leg_apron_FR', type: 'pocket_screw', member: 'AF2', end: 'j', count: 2, embedMm: '1 in', spacingMm: 50 },
    ],
    minJointSF: 2.0,
  });
  assert.equal(wbTrap.ok, false, 'Heavy pocket-screw workbench must fail');
  assert.ok(wbTrap.feaJoints.summary.minJointSF < 1.0, `expected minJointSF < 1.0, got ${wbTrap.feaJoints.summary.minJointSF}`);
  assert.ok(wbTrap.hints.some((h) => h.includes('Pocket-hole joint') && !h.includes('Increase bolt')), `expected pocket-hole hint, got ${JSON.stringify(wbTrap.hints)}`);
  assert.ok(wbTrap.bom.some((b) => /SPF/i.test(b.item)), `expected SPF in BOM: ${JSON.stringify(wbTrap.bom)}`);
  assert.ok(wbTrap.bom.some((b) => /Pocket Screws/i.test(b.item)) && !wbTrap.bom.some((b) => /Carriage Bolts/i.test(b.item)), `expected pocket screws replacing carriage bolts in BOM: ${JSON.stringify(wbTrap.bom)}`);
  const wbMd = renderShopMarkdown(wbTrap, null, { units: 'in_frac' });
  assert.ok(wbMd.includes('Wood/Pocket Fasteners'));
  assert.ok(wbMd.includes('pocket, embed') && !wbMd.includes('| `leg_apron_FL` | pocket_screw | wood_withdrawal | — |'));
  assert.ok(wbMd.includes('NDS Table 12.2B') && wbMd.includes('0.55×'));

  // 8e. Hyphenated negative mixed fractions + primitive zero-dim guards + Solid.pocketHole watertight subtraction
  assert.ok(Math.abs(units.parseLengthMm('-14-5/8 in') - (-14.625 * 25.4)) < 1e-6);
  assert.ok(Math.abs(units.parseLengthMm("5' 6-1/2\"") - ((5 * 12 + 6.5) * 25.4)) < 1e-6);
  assert.throws(() => Solid.heatSetBoss('pocket_screw_coarse', 12), /insertOdMm/i);
  assert.throws(() => Solid.hexNutPocket('pocket_screw_coarse'), /hexNutAfMm/i);
  assert.throws(() => Solid.countersinkHole('pocket_screw_coarse', 19.05), /flat washer head/i);
  const rail = Solid.box(200, 63.5, 19.05);
  const cutter = Solid.pocketHole('pocket_screw_coarse', 19.05).rotateX(90).translate(-96, 0, 0);
  const drilled = rail.subtract(cutter).validate();
  assert.equal(drilled.isManifold, true);
  assert.equal(drilled.openEdges, 0);
  assert.ok(drilled.volumeMm3 < rail.validate().volumeMm3 - 100);

  // 8f. P0/P1/P2 torture regressions: mixed materials, non-wood bans, fail-closed member lookup, conflicting type/fastener, string stockThickMm, multi-combo review, wood-mode zero/compression, count=1 torsion, integer count, spacingMm cap, thin-section blow-through, and workbench BOM
  const makeMixL = (matA, secA, matB, secB) => {
    const mfm = new forge.FrameModel();
    mfm.addNode('A', 0, 0, 0).addNode('J', 600, 0, 0).addNode('B', 600, 600, 0);
    mfm.defSupport('A', true, true, true, true, true, true);
    mfm.defSupport('B', true, true, true, true, true, true);
    mfm.addMaterial(matA).addMaterial(matB);
    mfm.addSection(secA).addSection(secB);
    mfm.addMember('rail', 'A', 'J', matA, secA);
    mfm.addMember('mate', 'J', 'B', matB, secB);
    mfm.addNodalLoad('J', 'FY', -200, 'Live');
    return { mfm, sr: mfm.solve({ Live: 1.0 }, 5) };
  };
  const pineMdf = makeMixL('spf_pine', 'lumber_1x3', 'mdf', 'lumber_2x4');
  const jcPM = pineMdf.mfm.checkJoints(pineMdf.sr, [{ label: 'p2m', type: 'pocket_screw', fastener: 'pocket_screw_coarse', member: 'rail', end: 'j', count: 2 }]);
  assert.equal(jcPM.ok, false);
  assert.equal(jcPM.joints[0].mode, 'prohibited_mdf');
  assert.equal(jcPM.joints[0].prohibited, true);
  assert.ok(jcPM.warnings.some((w) => w.includes('mate (mdf)')));

  const oakCedar = makeMixL('white_oak', 'lumber_1x3', 'cedar_western_red', 'lumber_2x4');
  const jcOC = oakCedar.mfm.checkJoints(oakCedar.sr, [{ label: 'o2c', type: 'pocket_screw', fastener: 'pocket_screw_fine', member: 'rail', end: 'j', count: 2 }]);
  assert.equal(jcOC.joints[0].woodSg, 0.36);
  assert.ok(jcOC.warnings.some((w) => /exterior|wet wood/i.test(w) && w.includes('cedar')));

  const oakPine = makeMixL('white_oak', 'lumber_1x3', 'spf_pine', 'lumber_2x4');
  const jcOP = oakPine.mfm.checkJoints(oakPine.sr, [{ label: 'o2p', type: 'pocket_screw', fastener: 'pocket_screw_fine', member: 'rail', end: 'j', count: 2 }]);
  assert.equal(jcOP.joints[0].woodSg, 0.42);

  for (const nwMat of ['steel_a500b', 'pla', 'concrete_4000']) {
    const nw = makeMixL(nwMat, 'shs_2x2x0120', nwMat, 'shs_2x2x0120');
    const jPs = nw.mfm.checkJoints(nw.sr, [{ label: `ps_${nwMat}`, type: 'pocket_screw', member: 'rail', end: 'i', count: 2 }]);
    const jWs = nw.mfm.checkJoints(nw.sr, [{ label: `ws_${nwMat}`, type: 'wood_screw', member: 'rail', end: 'i', count: 2 }]);
    assert.equal(jPs.ok, false);
    assert.equal(jPs.joints[0].mode, 'prohibited_non_wood');
    assert.equal(jPs.joints[0].safetyFactor, 0);
    assert.equal(jWs.ok, false);
    assert.equal(jWs.joints[0].mode, 'prohibited_non_wood');
  }
  const nwFrame = forge.design({
    kind: 'frame',
    title: 'Steel Pocket Prohibited',
    material: 'steel_a500b',
    section: 'shs_2x2x0120',
    nodes: { A: [0, 0, 0], B: [500, 0, 0] },
    supports: { A: 'fixed' },
    members: [{ name: 'beam', ni: 'A', nj: 'B' }],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -50 }],
    joints: [{ label: 'b_pocket', type: 'pocket_screw', member: 'beam', end: 'i', count: 2 }],
    minJointSF: 0,
  });
  assert.equal(nwFrame.ok, false);
  assert.equal(nwFrame.feaJoints.joints[0].mode, 'prohibited_non_wood');
  assert.ok(nwFrame.hints.some((h) => /non-wood/i.test(h)));
  const nwMd = renderShopMarkdown(nwFrame, null, { units: 'in_frac' });
  assert.ok(nwMd.includes('PROHIBITED (NON-WOOD)') && nwMd.includes('prohibited_non_wood'));

  assert.throws(
    () => fm.checkJoints(null, [{ label: 'typo', type: 'pocket_screw', member: 'does_not_exist', end: 'i' }]),
    /unknown member "does_not_exist".*Available members:.*rail/,
  );
  assert.throws(
    () => fm.checkJoints(null, [{ label: 'frac_cnt', type: 'pocket_screw', count: 1.5, forces: [0, 100, 0, 0, 0, 0], woodSg: 0.5 }]),
    /integer >= 1/,
  );

  const jcConflict = fm.checkJoints(null, [{ label: 'conf', type: 'wood_screw', fastener: 'pocket_screw_coarse', member: 'mdf_m', count: 2, forces: [-50, 0, 0, 0, 0, 0] }]);
  assert.equal(jcConflict.ok, false);
  assert.equal(jcConflict.joints[0].type, 'pocket_screw');
  assert.equal(jcConflict.joints[0].mode, 'prohibited_mdf');
  assert.ok(jcConflict.warnings.some((w) => w.includes('enforcing "pocket_screw"')));

  assert.ok(Math.abs(Solid.pocketHole('pocket_screw_coarse', '1-1/2 in').validate().volumeMm3 - Solid.pocketHole('pocket_screw_coarse', 38.1).validate().volumeMm3) < 1);

  const mcMdf = forge.design({
    kind: 'frame',
    title: 'Multi-Combo MDF',
    material: 'mdf',
    section: { b: 18, h: 200, t: 0 },
    nodes: { A: [0, 0, 0], B: [600, 0, 0], C: [600, 500, 0], D: [0, 500, 0] },
    supports: { A: 'fixed', B: 'fixed' },
    members: [
      { name: 'leg_L', ni: 'A', nj: 'D' },
      { name: 'leg_R', ni: 'B', nj: 'C' },
      { name: 'shelf', ni: 'D', nj: 'C' },
    ],
    loads: [{ kind: 'memberDist', target: 'shelf', dir: 'FY', w1: -0.2, w2: -0.2, caseName: 'Live' }],
    combos: [
      { name: 'Light', factors: { Live: 0.2 } },
      { name: 'Heavy', factors: { Live: 1.5 } },
    ],
    joints: [{ label: 'shelf_L', type: 'pocket_screw', fastener: 'pocket_screw_coarse', member: 'shelf', end: 'i', count: 2 }],
    minJointSF: 0,
  });
  assert.equal(mcMdf.ok, false);
  assert.equal(mcMdf.feaJoints.prohibitedCount, 1);
  const mcRev = forge.buildReview(mcMdf, { minJointSF: 0 });
  assert.equal(mcRev.readyToShip, false);
  assert.equal(mcRev.goalChecks.find((c) => c.name === 'minJointSF')?.pass, false);
  assert.ok(mcRev.blockers?.some((b) => b.includes('prohibited_mdf')));
  assert.ok(/MDF|pocket/i.test(mcRev.nextAction));

  const jZeroComp = fm.checkJoints(null, [
    { label: 'z', type: 'pocket_screw', woodSg: 0.62, forces: [0, 0, 0, 0, 0, 0] },
    { label: 'c', type: 'pocket_screw', woodSg: 0.42, forces: [2000, 0, 0, 0, 0, 0] },
    { label: 't1', type: 'pocket_screw', woodSg: 0.42, count: 1, forces: [0, 0, 0, 50000, 0, 0] },
    { label: 'sp_cap', type: 'pocket_screw', woodSg: 0.42, spacingMm: 5000, forces: [0, 0, 0, 0, 0, 50000] },
  ]);
  assert.ok(jZeroComp.joints[0].mode.startsWith('wood_'));
  assert.ok(jZeroComp.joints[1].mode.startsWith('wood_'));
  assert.ok(jZeroComp.joints[2].safetyFactor < 1 && jZeroComp.warnings.some((w) => w.includes('count=1') && w.includes('torsion')));
  assert.ok(jZeroComp.joints[3].safetyFactor < 1.5 && jZeroComp.warnings.some((w) => w.includes('capped at 300 mm')));

  const thinFm = new forge.FrameModel();
  thinFm.addNode('A', 0, 0, 0).addNode('B', 400, 0, 0);
  thinFm.defSupport('A', true, true, true, true, true, true);
  thinFm.addMaterial('baltic_birch_ply');
  thinFm.addSection('thin_12_7', { b: 12.7, h: 100, t: 0 });
  thinFm.addMember('thin', 'A', 'B', 'baltic_birch_ply', 'thin_12_7');
  thinFm.addNodalLoad('B', 'FY', -50, 'Live');
  const thinSr = thinFm.solve({ Live: 1.0 }, 2);
  const jcThinNoStock = thinFm.checkJoints(thinSr, [{ label: 'thin_auto', type: 'pocket_screw', member: 'thin', end: 'i', embedMm: 30 }]);
  assert.equal(jcThinNoStock.joints[0].effectiveEmbedMm, 12.7);
  assert.ok(jcThinNoStock.warnings.some((w) => w.includes('blow through') && w.includes('inferred from member section')));

  const wbMdf = forge.design({
    kind: 'workbench',
    title: 'MDF WB',
    material: 'mdf',
    joints: [{ label: 'apron_FL', type: 'pocket_screw', fastener: 'pocket_screw_coarse', member: 'AF1', end: 'i', count: 2 }],
  });
  assert.equal(wbMdf.ok, false);
  assert.ok(wbMdf.bom.some((b) => /PROHIBITED: Pocket screws/i.test(b.item) && b.qty === '0'));

  const wbOakFine = forge.design({
    kind: 'workbench',
    title: 'Oak Fine WB',
    material: 'white_oak',
    joints: [{ label: 'apron_FL', type: 'pocket_screw', fastener: 'pocket_screw_fine', member: 'AF1', end: 'i', count: 4 }],
  });
  assert.ok(wbOakFine.bom.some((b) => /#7.*Fine Pocket Screws/i.test(b.item)));

  console.log('  PASS  8. Catalog, NDS pocket/wood physics, P0/P1/P2 torture regressions, MDF/non-wood bans, shop docs & Solid.pocketHole');
}

console.log('Phase 4 Contract 2: 8/8 passed');

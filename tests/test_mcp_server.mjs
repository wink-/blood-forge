import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { VERSION } from '../sdk/version.mjs';
import { createForge } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MCP_BIN = resolve(ROOT, 'bin/blood-forge-mcp.mjs');

function assertValidRgbPng(bytes, expectedW, expectedH) {
  const buf = Buffer.from(bytes);
  assert.ok(buf.length > 32, 'PNG non-empty');
  assert.deepEqual(Array.from(buf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature');
  let off = 8;
  let ihdr = null;
  const idat = [];
  let sawIend = false;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    assert.ok(off + 12 + len <= buf.length, `Truncated PNG chunk ${type}`);
    if (type === 'IHDR') {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
      };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    off += 12 + len;
  }
  assert.ok(ihdr && sawIend, 'PNG missing IHDR or IEND');
  assert.equal(ihdr.width, expectedW);
  assert.equal(ihdr.height, expectedH);
  assert.equal(ihdr.bitDepth, 8);
  assert.equal(ihdr.colorType, 2);
  const inflated = inflateSync(Buffer.concat(idat));
  const rowStride = expectedW * 3 + 1;
  assert.equal(inflated.length, expectedH * rowStride);
  const colors = new Set();
  for (let y = 0; y < expectedH && colors.size <= 20; y++) {
    const rowOff = y * rowStride + 1;
    for (let x = 0; x < expectedW; x++) {
      const o = rowOff + x * 3;
      colors.add((inflated[o] << 16) | (inflated[o + 1] << 8) | inflated[o + 2]);
      if (colors.size > 20) break;
    }
  }
  assert.ok(colors.size > 20, `Expected varied shaded RGB colors, got ${colors.size}`);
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
    this.proc.stderr.on('data', (chunk) => { this.stderr += chunk.toString('utf8'); });
    this.rl = readline.createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.rl.on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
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

console.log('Testing zero-dep stdio MCP server...');
const client = new McpClient();
const tmp = mkdtempSync(resolve(tmpdir(), 'bf-mcp-'));

try {
  // 1. Initialize + notification + ping
  const init = await client.request('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '1.0' } });
  assert.equal(init.serverInfo.name, 'blood-forge');
  assert.equal(init.serverInfo.version, VERSION);
  assert.ok(init.capabilities.tools && init.capabilities.resources);
  client.notify('notifications/initialized');
  const ping = await client.request('ping');
  assert.deepEqual(ping, {});
  console.log('  PASS  initialize / notifications/initialized / ping');

  // 2. Resources
  const resList = await client.request('resources/list');
  const uris = resList.resources.map((r) => r.uri);
  assert.ok(uris.includes('blood-forge://llms.txt'));
  assert.ok(uris.includes('blood-forge://SKILL.md'));
  assert.ok(uris.includes('blood-forge://types.d.ts'));
  const llms = await client.request('resources/read', { uri: 'blood-forge://llms.txt' });
  assert.ok(llms.contents[0].text.includes('blood-forge'));
  console.log('  PASS  resources/list & resources/read');

  // 3. Tools list
  const toolList = await client.request('tools/list');
  const toolNames = toolList.tools.map((t) => t.name);
  for (const name of ['get_catalog', 'get_docs', 'build_and_verify', 'diff_builds', 'check_interference', 'export_artifacts']) {
    assert.ok(toolNames.includes(name), `Missing MCP tool ${name}`);
  }
  console.log('  PASS  tools/list (6 tools)');

  // 4. get_catalog & get_docs
  const cat = await client.request('tools/call', { name: 'get_catalog', arguments: {} });
  const catJson = JSON.parse(cat.content[0].text);
  assert.ok(catJson.materials.steel_a500b && catJson.sections.rhs_2x3x0120);
  const docs = await client.request('tools/call', { name: 'get_docs', arguments: { kind: 'types' } });
  assert.ok(docs.content[0].text.includes('nestSheets'));
  console.log('  PASS  get_catalog & get_docs');

  // 5. build_and_verify on workshop bench + verify returned PNG with Pillow
  const benchCall = await client.request('tools/call', {
    name: 'build_and_verify',
    arguments: { scriptPath: 'examples/04_workshop_bench.mjs', buildId: 'bench_v1', includeBlueprintPng: true },
  });
  assert.equal(benchCall.content.length, 2);
  const benchJson = JSON.parse(benchCall.content[0].text);
  assert.equal(benchJson.ok, true);
  assert.ok(benchJson.metrics.sheets4x8Needed >= 2);
  const imgItem = benchCall.content[1];
  assert.equal(imgItem.type, 'image');
  assert.equal(imgItem.mimeType, 'image/png');
  assertValidRgbPng(Buffer.from(imgItem.data, 'base64'), 1200, 800);
  console.log('  PASS  build_and_verify (workshop bench + 1200x800 PNG)');

  // 6. Inline codemode with noisy console.log (must be redirected to stderr)
  const benchV2Call = await client.request('tools/call', {
    name: 'build_and_verify',
    arguments: {
      scriptPath: 'examples/04_workshop_bench.mjs',
      params: { length: 1800 },
      buildId: 'bench_v2',
      includeBlueprintPng: false,
    },
  });
  assert.equal(benchV2Call.content.length, 1);
  const noisy = await client.request('tools/call', {
    name: 'build_and_verify',
    arguments: {
      code: `
        export async function build(forge) {
          console.log("STDOUT_TRAP_SHOULD_GO_TO_STDERR");
          const a = forge.Solid.box(40, 20, 40, true, { name: 'a' }).restOnFloor(0);
          const b = forge.Solid.box(30, 15, 30, true, { name: 'b' }).placeOnTopOf(a);
          return forge.assembly('Clean Pair').add(a).add(b).verify('3d_print');
        }
      `,
      buildId: 'clean_pair',
      includeBlueprintPng: false,
    },
  });
  assert.equal(JSON.parse(noisy.content[0].text).ok, true);
  assert.ok(client.stderr.includes('STDOUT_TRAP_SHOULD_GO_TO_STDERR'), 'console.log redirected to stderr');
  console.log('  PASS  console.log redirected cleanly to stderr');

  // 7. diff_builds
  const diffRes = await client.request('tools/call', {
    name: 'diff_builds',
    arguments: { beforeId: 'bench_v1', afterId: 'bench_v2' },
  });
  const diffJson = JSON.parse(diffRes.content[0].text);
  assert.ok(diffJson.partsMoved.length > 0 || Object.keys(diffJson.metricsDelta).length > 0);
  console.log('  PASS  diff_builds');

  // 8. check_interference (clean vs overlapping)
  const cleanInter = await client.request('tools/call', {
    name: 'check_interference',
    arguments: { buildId: 'clean_pair' },
  });
  assert.equal(JSON.parse(cleanInter.content[0].text).ok, true);

  const badInter = await client.request('tools/call', {
    name: 'check_interference',
    arguments: {
      code: `
        export async function build(forge) {
          const a = forge.Solid.box(40, 40, 40, true, { name: 'boxA' });
          const b = forge.Solid.box(40, 40, 40, true, { name: 'boxB' }).translate(18, 0, 0);
          return forge.assembly('Bad Pair').add(a).add(b).verify('generic');
        }
      `,
    },
  });
  const badInterJson = JSON.parse(badInter.content[0].text);
  assert.equal(badInterJson.ok, false);
  assert.equal(badInterJson.interferenceCount, 1);
  console.log('  PASS  check_interference (clean & overlapping)');

  // 9. export_artifacts (bench DXF/STL/3MF/SVG/JSON + plastic enclosure print-bed 3MF/STL!)
  const expDir = resolve(tmp, 'exports');
  const expBench = await client.request('tools/call', {
    name: 'export_artifacts',
    arguments: {
      buildId: 'bench_v1',
      outDir: expDir,
      name: 'bench',
      stl: true,
      threeMf: true,
      blueprintSvg: true,
      dxf: true,
      json: true,
    },
  });
  assert.equal(JSON.parse(expBench.content[0].text).ok, true);
  for (const fname of ['bench.stl', 'bench.3mf', 'bench.blueprint.svg', 'bench.dxf', 'bench.report.json']) {
    const p = resolve(expDir, fname);
    assert.ok(existsSync(p), `Missing exported artifact ${fname}`);
    assert.ok(readFileSync(p).byteLength > 0, `Empty artifact ${fname}`);
  }

  const expEnc = await client.request('tools/call', {
    name: 'export_artifacts',
    arguments: {
      scriptPath: 'examples/01_plastic_enclosure.mjs',
      outDir: expDir,
      name: 'enclosure',
      printBed: true,
    },
  });
  const encJson = JSON.parse(expEnc.content[0].text);
  assert.equal(encJson.ok, true);
  assert.ok(encJson.printBedSummary && encJson.printBedSummary.platesUsed >= 1);
  for (const fname of ['enclosure_bed.3mf', 'enclosure_bed.stl']) {
    const p = resolve(expDir, fname);
    assert.ok(existsSync(p), `Missing exported artifact ${fname}`);
    assert.ok(readFileSync(p).byteLength > 0, `Empty artifact ${fname}`);
  }
  console.log('  PASS  export_artifacts (7 files written across bench & enclosure)');

  const forge = await createForge();

  // A stacked pair is 8 mm assembled and 5 mm packed. Exercise both layouts
  // on the same cached build, including a split across two small plates.
  {
    const spec = {
      kind: 'assembly', domain: '3d_print', title: 'Stack',
      parts: [
        { name: 'base', shape: 'box', sx: 50, sy: 5, sz: 50, translate: [0, 2.5, 0] },
        { name: 'lid', shape: 'box', sx: 50, sy: 3, sz: 50, translate: [0, 6.5, 0] },
      ],
    };
    const buildId = 'stack';
    const design = await client.request('tools/call', {
      name: 'design', arguments: { buildId, spec, includeBlueprintPng: false, goals: { maxFilamentG: 100, maxPlates: 1, fitsSinglePrintPlate: true } },
    });
    assert.ok(!design.isError, design.content[0].text);
    const model = forge.design(spec);
    const opts = { layerHeightMm: 0.25, layerIndex: 2 };
    for (const size of [150, 70, null]) {
      const name = size ? 'bed' + size : 'assembly';
      const layout = size ? { bedW: size, bedD: size } : {};
      const exp = await client.request('tools/call', {
        name: 'export_artifacts', arguments: {
          buildId, outDir: expDir, name, ...opts, ...layout, printBed: !!size,
          sliceJson: true, json: true, layerSvg: true, layerPng: true, shopMarkdown: true,
        },
      });
      assert.ok(!exp.isError, exp.content[0].text);
      const file = (suffix) => readFileSync(resolve(expDir, name + suffix));
      const slice = JSON.parse(file('.slice.json'));
      assert.equal(slice.source, size ? 'printBed' : 'assembly');
      assert.equal(slice.layerCount, size ? 20 : 32);
      assert.equal(slice.heightMm, size ? 5 : 8);
      const packet = JSON.parse(file('.report.json'));
      assert.deepEqual(packet.slice, slice);
      assert.equal(packet.review.readyToShip, size !== 70);
      assert.equal(packet.review.goalChecks.find(c => c.name === 'maxPlates').actual, size === 70 ? 2 : 1);
      assert.equal(packet.review.goalChecks.find(c => c.name === 'fitsSinglePrintPlate').actual, size !== 70);
      assert.equal(packet.review.goalChecks.find(c => c.name === 'maxFilamentG').actual, slice.massG.total);
      const shop = readFileSync(resolve(expDir, 'README_SHOP.md'), 'utf8');
      assert.ok(shop.includes(`**Layers:** ${slice.layerCount} @ 0.25 mm`));
      if (size) {
        const bed = model.toPrintBed(layout);
        const preview = { title: spec.title, ...opts };
        const ref = bed.slice(opts);
        assert.deepEqual(file('_bed.stl'), Buffer.from(bed.toSTL()));
        assert.equal(file('.layer.svg').toString(), ref.toLayerSVG(preview));
        assert.deepEqual(file('.layer.png'), Buffer.from(ref.toLayerPNG(preview)));
        assert.deepEqual(slice.plates.map((p) => p.layerCount), size === 70 ? [20, 12] : [20]);
        if (size === 70) {
          for (const [i, plate] of slice.plates.entries()) {
            const prefix = '_bed_p' + plate.plate;
            const single = JSON.parse(file(prefix + '.slice.json'));
            assert.equal(single.layerCount, plate.layerCount);
            assert.equal(single.massG.total, plate.massG);
            assert.deepEqual(single.parts.map((p) => p.name), plate.parts);
            const local = bed.slice({ ...opts, plateIdx: i });
            assert.ok(local.sliceLayer(opts).bbox.maxX <= size);
            assert.equal(file(prefix + '.layer.svg').toString(), local.toLayerSVG({ ...preview, title: 'Stack - Plate ' + (i + 1) }));
            assert.ok(file(prefix + '.layer.png').length > 0);
          }
        }
      }
    }
    console.log('  PASS  packed, multi-plate and assembly slices from one cached design');
  }
  async function call(name, args) {
    const response = await client.request('tools/call', { name, arguments: args });
    assert.ok(!response.isError, response.content[0].text);
    return JSON.parse(response.content[0].text);
  }
  const cube = {
    kind: 'assembly', domain: '3d_print',
    parts: [{ name: 'cube', shape: 'box', sx: 60, sy: 60, sz: 60 }],
  };
  const initial = await call('design', {
    buildId: 'cube', spec: cube, goals: { maxFilamentG: 100 }, includeBlueprintPng: false,
  });
  assert.equal(initial.review.readyToShip, true);
  await call('inspect_build', { buildId: 'cube', section: 'slice', infillPct: 75 });
  const options = {
    buildId: 'cube', outDir: tmp, name: 'cube', printBed: true, sliceJson: true,
    json: true, sceneManifest: true, shopMarkdown: true, blueprintSvg: true,
  };
  const read = file => readFileSync(resolve(tmp, file), 'utf8');
  for (const infillPct of [undefined, 100, undefined]) {
    const result = await call('export_artifacts', { ...options, infillPct });
    assert.equal(result.ok, true);
    const report = JSON.parse(read('cube.report.json'));
    const slice = JSON.parse(read('cube.slice.json'));
    const ready = infillPct !== 100;
    assert.deepEqual(result.review, report.review);
    assert.equal(result.review.readyToShip, ready);
    assert.equal(slice.massG.total <= 100, ready);
    assert.equal(report.review.goalChecks.find(c => c.name === 'maxFilamentG').actual, slice.massG.total);
    assert.equal(JSON.parse(read('cube.scene-manifest.json')).ready_to_ship, ready);
    assert.equal(read('cube.blueprint.svg').includes('NEEDS CHANGES'), !ready);
    assert.ok(read('README_SHOP.md').includes(`Ready to Ship:** ${ready ? 'YES' : 'NO'}`));
  }
  const strict = await call('export_artifacts', { ...options, infillPct: 100, requireReady: true });
  assert.equal(strict.ok, false);
  assert.deepEqual(strict.filesWritten, []);
  assert.equal(JSON.parse(read('cube.report.json')).review.readyToShip, true);
  const implicit = await call('export_artifacts', {
    buildId: 'cube', outDir: tmp, name: 'dense', infillPct: 100, json: true, threeMf: true,
  });
  assert.equal(implicit.review.readyToShip, false, '3MF settings matter even without sliceJson');
  const failed = await call('export_artifacts', { ...options, packet: true, bedW: 30, bedD: 30 });
  assert.equal(failed.printBedSummary.skipped, true);
  assert.equal(failed.review.readyToShip, false);
  assert.equal(JSON.parse(read('cube.scene-manifest.json')).ready_to_ship, false);
  assert.deepEqual((await call('inspect_build', { buildId: 'cube', section: 'summary' })).review, initial.review);
  assert.deepEqual(await call('inspect_build', { buildId: 'cube', section: 'review' }), initial.review);
  console.log('  PASS  Export-specific review, diagnostic writes, strict mode and cache isolation');

  const slider = y => ({
    kind: 'assembly',
    parts: [
      { name: 'stop', shape: 'box', sx: 20, sy: 20, sz: 20 },
      { name: 'slide', shape: 'box', sx: 20, sy: 20, sz: 20, translate: [-39, y, 3] },
    ],
    poses: { past: { sweepSteps: 4, transforms: { slide: { translate: [80, 0, 0] } } } },
  });
  for (const [y, cachedTol] of [[19.9, 0.15], [19.9, 0.01], [21, 0.15], [19, 0.01]]) {
    const spec = { ...slider(y), interferenceTolMm: cachedTol };
    await call('design', { buildId: 'slide', spec, includeBlueprintPng: false });
    for (const requested of [cachedTol === 0.15 ? 0.01 : 0.15, undefined]) {
      const tolMm = requested ?? cachedTol;
      const fresh = forge.design({ ...spec, interferenceTolMm: tolMm }).poses.past;
      const args = { buildId: 'slide', tolMm: requested };
      const all = await call('check_interference', args);
      const one = await call('check_interference', { ...args, pose: 'past' });
      assert.equal(all.tolMm, tolMm);
      assert.equal(one.tolMm, tolMm);
      assert.equal(one.sweepSteps, 4);
      assert.equal(one.interferenceCount, 0, 'Endpoint should be clear');
      assert.equal(all.ok, y >= 20 - tolMm);
      assert.equal(one.ok, all.ok);
      assert.deepEqual(one.sweepInterferences, fresh.sweepInterferences);
      assert.deepEqual(all.poses.past.sweepInterferences, fresh.sweepInterferences);
      if (y === 19.9 && tolMm === 0.01) {
        assert.equal(one.sweepInterferences[0].hitSteps, 2);
        assert.equal(one.sweepInterferences[0].firstT, 0.25);
      }
    }
  }
  await assert.rejects(call('check_interference', { buildId: 'slide', tolMm: -1 }), /tolMm/);
  console.log('  PASS  Custom tolerance applies to all sampled poses in both orders');

  const quiet = { includeBlueprintPng: false };
  const overlapping = slider(0);
  delete overlapping.poses;
  overlapping.checkInterference = true;
  overlapping.parts[1].translate = [15, 0, 0];
  await call('design', {
    ...quiet, buildId: 'brief', spec: overlapping, goals: { ok: true, zeroInterference: true },
  });
  const waived = await call('patch_design', {
    ...quiet, buildId: 'brief', newBuildId: 'waived', patch: {}, goals: { zeroInterference: false },
  });
  assert.equal(waived.review.status, 'READY');
  assert.equal(waived.review.originalBrief.status, 'NEEDS_CHANGES');
  assert.deepEqual(waived.diff.thresholdChanged, ['zeroInterference']);
  assert.equal(waived.diff.goalChanges[0].kind, 'disabled');
  assert.deepEqual(await call('inspect_build', { section: 'review', buildId: 'waived' }), waived.review);
  const cleared = await call('patch_design', {
    ...quiet, buildId: 'waived', newBuildId: 'cleared', patch: {}, replaceGoals: true, goals: {},
  });
  assert.deepEqual(cleared.review.goals, {});
  assert.equal(cleared.review.briefRevision, 3);
  assert.deepEqual(cleared.review.originalBrief.failedGoals, ['zeroInterference']);
  const exported = await call('export_artifacts', {
    buildId: 'cleared', outDir: tmp, name: 'cleared', json: true, shopMarkdown: true,
  });
  assert.equal(exported.review.originalBrief.status, 'NEEDS_CHANGES');
  assert.match(read('README_SHOP.md'), /Original brief.*NEEDS_CHANGES/);
  console.log('  PASS  Waivers and removed goals survive inspection and export');

  const projectDir = resolve(tmp, 'pin-components');
  const saveShoe = (width, maxCases) => call('save_component', { projectDir, maxCases, source: `
    import { defineComponent } from 'blood-forge';
    export default defineComponent({
      id: 'fixture-shoe', version: '1.0.0', title: 'Fixture shoe',
      params: { width: { type: 'length', default: ${width}, min: 104, max: 164 } },
      build({ Solid }, { width }) {
        return { parts: [Solid.box(width, 14, 170).withMeta({ name: 'plate' })], ports: {} };
      },
    });` });
  const saveStock = params => call('save_preset', {
    projectDir, preset: { id: 'stock-shoe', title: 'Stock', component: 'fixture-shoe', params },
  });
  assert.equal((await saveShoe(120, 1)).verified, false);
  assert.equal((await saveShoe(120)).verified, true);
  assert.equal((await saveStock({})).verified, true);
  const shoeSpec = { kind: 'assembly', components: [{ use: 'stock-shoe', as: 'shoe' }] };
  const original = await call('design', {
    ...quiet, buildId: 'v1-shoe', projectDir, spec: shoeSpec, goals: { ok: true },
  });
  const shoe = original.components[0];
  assert.equal(shoe.params.width, 120);
  assert.deepEqual(shoe.sources.map(s => s.id), ['stock-shoe', 'fixture-shoe']);
  for (const source of shoe.sources) {
    assert.equal(source.scope, 'project');
    assert.match(source.sha256, /^[0-9a-f]{64}$/);
  }
  assert.equal((await saveShoe(150)).verified, true);
  const retitle = (buildId, newBuildId, componentMode) => call('patch_design', {
    ...quiet, buildId, newBuildId, patch: { title: 'Title only' }, componentMode,
  });
  const fresh = await retitle('v1-shoe', 'fresh-shoe');
  assert.equal(fresh.components[0].params.width, 150);
  assert.match(fresh.warnings.join(' '), /fixture-shoe.*source changed/);
  assert.equal(fresh.diff.componentChanges.length, 1);
  assert.deepEqual(fresh.diff.componentChanges[0].before, shoe.sources[1]);
  assert.deepEqual(fresh.diff.componentChanges[0].after, fresh.components[0].sources[1]);
  assert.equal((await saveStock({ width: 140 })).verified, true);
  const changedSearch = await call('optimize_design', {
    buildId: 'v1-shoe', newBuildId: 'with-warning', goals: { zeroWarnings: true }, maxEvaluations: 1,
  });
  assert.equal(changedSearch.ok, false);
  assert.equal(changedSearch.review.readyToShip, false);
  assert.equal(changedSearch.componentChanges.length, 2);
  assert.ok(changedSearch.constraintChecks.some(c => c.name === 'zeroWarnings' && !c.pass));
  const pinned = await retitle('v1-shoe', 'pinned-shoe', 'pinned');
  assert.deepEqual(pinned.components[0], shoe);
  assert.equal(pinned.metrics.dimensionsMm, original.metrics.dimensionsMm);
  assert.equal(pinned.diff.componentChanges, undefined);
  const sameShoe = await call('optimize_design', { buildId: 'pinned-shoe', newBuildId: 'optimized-shoe', maxEvaluations: 1 });
  assert.equal(sameShoe.report.components[0].params.width, 120);
  const refresh = await retitle('optimized-shoe', 'v2-shoe', 'live');
  assert.equal(refresh.components[0].params.width, 140);
  assert.deepEqual(refresh.diff.componentChanges.map(c => c.kind), ['preset', 'component']);
  const replay = await call('build_and_verify', {
    ...quiet, prevBuildId: 'pinned-shoe', buildId: 'script-shoe',
    code: `export async function build(f) { return f.design(${JSON.stringify(shoeSpec)}); }`,
  });
  assert.deepEqual(replay.components[0], shoe);
  assert.ok(!JSON.stringify(replay).includes(projectDir));
  console.log('  PASS  Live and pinned component and preset sources across patches, search and codemode');

  const recovered = await call('optimize_design', {
    code: `export async function build(f, { size = 10 }) {
      if (size < 10) throw new Error('Support cannot fit this size');
      return f.assembly('Support').add(f.Solid.box(size, 5, size)).verify('3d_print');
    }`,
    objective: 'volume', direction: 'max', search: { size: [7, 9, 11] }, maxEvaluations: 4,
  });
  assert.equal(recovered.bestParams.size, 11);
  assert.equal(recovered.searchFailures.groups[0].count, 2);
  assert.equal(recovered.searchFailures.groups[0].patch.size, 7);
  console.log('  PASS  Optimizer returns repair examples with the best valid design');

  console.log('\nALL MCP server checks PASSED');
} finally {
  await client.close();
  rmSync(tmp, { recursive: true, force: true });
}

/**
 * v0.17.2 root-cause regression suite covering all 6 P0s and key RC1-RC5 fixes
 * from the blood-forge 0.17.1 dogfood report.
 *
 * Run with:
 *   npm run test:v0172
 *   node tests/test_v0172_root_causes.mjs
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createForge, VERSION } from '../sdk/index.mjs';
import { BUILDER_SCHEMAS, buildDesign, patchSpec } from '../sdk/builders.mjs';
import { buildReview, optimizeDesign } from '../sdk/optimize.mjs';
import { createComponentLibrary } from '../sdk/library.mjs';
import { sliceSolid } from '../sdk/slicer.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(HERE, '..');
const CLI = join(ROOT, 'bin', 'blood-forge.mjs');

function makeTempDir(prefix = 'blood-forge-v0172-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function runCli(args, { cwd = ROOT, env = process.env } = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
  });
  let json = null;
  const trimmed = (res.stdout || '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      json = JSON.parse(trimmed);
    } catch {
      json = null;
    }
  }
  return { status: res.status ?? -1, stdout: res.stdout || '', stderr: res.stderr || '', json };
}

function parseStlBounds(buf) {
  const isBinary = buf.length >= 84 && 84 + buf.readUInt32LE(80) * 50 === buf.length;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const push = (x, y, z) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  };
  if (isBinary) {
    const triCount = buf.readUInt32LE(80);
    for (let i = 0; i < triCount; i++) {
      const base = 84 + i * 50 + 12;
      for (let v = 0; v < 3; v++) {
        const o = base + v * 12;
        push(buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8));
      }
    }
  } else {
    const txt = buf.toString('utf8');
    const re = /vertex\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/g;
    let m;
    while ((m = re.exec(txt)) !== null) {
      push(Number(m[1]), Number(m[2]), Number(m[3]));
    }
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

function decodePngCornerRgb(pngBytes) {
  const buf = Buffer.from(pngBytes);
  let off = 8;
  let width = 0, height = 0, colorType = 6;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = colorType === 2 ? 3 : 4;
  const stride = width * bpp;
  assert.ok(width > 10 && height > 10, `Unexpected PNG dimensions ${width}x${height}`);
  const recon = Buffer.alloc(9 * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < 9; y++) {
    const f = raw[y * (1 + stride)];
    const srcOff = y * (1 + stride) + 1;
    const dstOff = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[srcOff + i];
      const a = i >= bpp ? recon[dstOff + i - bpp] : 0;
      const b = y > 0 ? recon[dstOff - stride + i] : 0;
      const c = (y > 0 && i >= bpp) ? recon[dstOff - stride + i - bpp] : 0;
      let val = x;
      if (f === 1) val = (x + a) & 0xff;
      else if (f === 2) val = (x + b) & 0xff;
      else if (f === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (f === 4) val = (x + paeth(a, b, c)) & 0xff;
      recon[dstOff + i] = val;
    }
  }
  const idx = 8 * stride + 8 * bpp;
  return [recon[idx], recon[idx + 1], recon[idx + 2]];
}

const hasDiag = (report, code, sev) =>
  (report?.diagnostics || []).some((d) => d.code === code && (!sev || d.severity === sev));

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

const forge = await createForge();

// =============================================================================
// RC1 — Keys, units, and strict references
// =============================================================================

test('RC1-1 [P0 W2-2]: cylinder honors od/id and box rejects unconsumed od', () => {
  const cyl = buildDesign(forge, {
    kind: 'assembly',
    domain: '3d_print',
    parts: [
      { name: 'bore', shape: 'cylinder', od: 102.3, height: 60, restOnFloor: 0 },
    ],
  });
  assert.equal(cyl.ok, true, JSON.stringify(cyl.diagnostics));
  const sz = cyl.partsSummary.find((p) => p.name === 'bore').size;
  assert.ok(Math.abs(sz[0] - 102.3) < 0.6 && Math.abs(sz[2] - 102.3) < 0.6, `Expected Ø102.3, got ${JSON.stringify(sz)}`);
  assert.ok(Math.abs(sz[1] - 60) < 0.2, `Expected height 60, got ${JSON.stringify(sz)}`);

  const hollow = buildDesign(forge, {
    kind: 'assembly',
    domain: '3d_print',
    parts: [
      { name: 'sleeve', shape: 'cylinder', od: 50, id: 30, height: 40, restOnFloor: 0 },
    ],
  });
  assert.equal(hollow.ok, true, JSON.stringify(hollow.diagnostics));
  const volCm3 = hollow.partsSummary.find((p) => p.name === 'sleeve').volumeCm3;
  const expectedCm3 = (Math.PI * (25 * 25 - 15 * 15) * 40) / 1000;
  assert.ok(Math.abs(volCm3 - expectedCm3) / expectedCm3 < 0.08, `Expected hollow vol ~${expectedCm3.toFixed(2)} cm3, got ${volCm3}`);

  const badBox = buildDesign(forge, {
    kind: 'assembly',
    domain: '3d_print',
    parts: [
      { name: 'blk', shape: 'box', sx: 40, sy: 20, sz: 20, od: 102.3, restOnFloor: 0 },
    ],
  });
  assert.equal(badBox.ok, false, 'Unconsumed od on box should fail closed');
  assert.ok(hasDiag(badBox, 'INPUT_UNCONSUMED_PARAM', 'blocker'), JSON.stringify(badBox.diagnostics));
});

test('RC1-2 [P0 W1-7]: beam honors w/h as solid section (t=0 default)', () => {
  const res = buildDesign(forge, {
    kind: 'assembly',
    domain: 'woodworking',
    parts: [
      { name: 'stud', shape: 'beam', p0: [0, 0, 0], p1: [500, 0, 0], w: 38.1, h: 88.9 },
    ],
  });
  assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
  const part = res.partsSummary.find((p) => p.name === 'stud');
  assert.ok(part, 'stud part missing');
  const dims = [...part.size].sort((a, b) => a - b);
  assert.ok(Math.abs(dims[0] - 38.1) < 0.5, `Expected width 38.1 mm, got ${JSON.stringify(part.size)}`);
  assert.ok(Math.abs(dims[1] - 88.9) < 0.5, `Expected height 88.9 mm, got ${JSON.stringify(part.size)}`);
  assert.ok(Math.abs(dims[2] - 500) < 0.5, `Expected length 500 mm, got ${JSON.stringify(part.size)}`);
  const expectedVolCm3 = (500 * 38.1 * 88.9) / 1000;
  assert.ok(Math.abs(part.volumeCm3 - expectedVolCm3) / expectedVolCm3 < 0.05, `Expected solid vol ~${expectedVolCm3.toFixed(1)}, got ${part.volumeCm3}`);
});

test('RC1-3 [W1-9, W1-14]: memberDist and nodeMoment parse human unit strings', () => {
  const res = buildDesign(forge, {
    kind: 'frame',
    title: 'Unit-String Loads Frame',
    nodes: {
      A: [0, 0, 0],
      B: ['48 in', 0, 0],
    },
    supports: {
      A: 'fixed',
      B: 'pinned',
    },
    material: 'douglas_fir',
    section: 'lumber_2x4',
    members: [
      { name: 'beam1', ni: 'A', nj: 'B' },
    ],
    loads: [
      { kind: 'memberDist', target: 'beam1', dir: 'FY', w1: '-1 lbf/in', w2: '-1 lbf/in' },
      { kind: 'nodal', target: 'B', dir: 'MZ', mag: '100 lbf*in' },
    ],
  });
  assert.ok(res.fea?.summary, 'Expected FEA summary');
  assert.ok(Number.isFinite(res.fea.summary.minSafetyFactor) && res.fea.summary.minSafetyFactor > 0, `Bad SF: ${res.fea.summary.minSafetyFactor}`);
  assert.ok(Number.isFinite(res.fea.summary.maxDisp) && res.fea.summary.maxDisp > 0, `Bad disp: ${res.fea.summary.maxDisp}`);
});

test('RC1-4 [P0 W5-18]: unbound raw 2-port kinematic mount emits POSE_STATIC_LINK; bound tracks', () => {
  const mkSpec = (rodTarget) => ({
    kind: 'assembly',
    domain: 'woodworking',
    parts: [
      { name: 'base', shape: 'box', sx: 400, sy: 20, sz: 300, restOnFloor: 0 },
      { name: 'lid', shape: 'box', sx: 400, sy: 18, sz: 300, placeOnTopOf: 'base', gap: 1, role: 'kinematic' },
    ],
    components: [
      {
        use: 'gas-strut',
        as: 'strut_l',
        params: { extendedLen: 260, barrelLen: 150, stroke: 80, rodDia: 8, barrelDia: 18 },
        mount: {
          base_pivot: { origin: [-190, 60, 0], normal: [1, 0, 0] },
          rod_pivot: rodTarget,
        },
      },
    ],
    poses: {
      closed: { transforms: { lid: { rotate: [0, 0, 0], pivot: [-200, 20, 0] } } },
      open: { transforms: { lid: { rotate: [60, 0, 0], pivot: [-200, 20, 0] } } },
    },
  });

  const unbound = buildDesign(forge, mkSpec({ origin: [-190, 30, 120], normal: [1, 0, 0] }));
  assert.equal(unbound.ok, false, 'Unbound static 2-port strut must fail closed');
  assert.ok(hasDiag(unbound, 'POSE_STATIC_LINK', 'blocker'), JSON.stringify(unbound.diagnostics));

  const bound = buildDesign(forge, mkSpec({ part: 'lid', offset: [-190, 0, 120], normal: [1, 0, 0] }));
  assert.ok(!hasDiag(bound, 'POSE_STATIC_LINK'), 'Bound anchor should not trigger POSE_STATIC_LINK');
  assert.ok(bound.poseCheck || bound.poses || bound.components, 'Expected pose/component metadata on bound build');
});

test('RC1-5 [S1-2, S1-4, S6-1, W5-3, W5-16, W2-3, S6-9, W5-7, W5-17]: strict refs, printable, noop CSG, caps, vars, revolve', () => {
  const dir = makeTempDir();
  try {
    // S1-2: --pose on a spec with NO poses fails with INPUT_UNKNOWN_POSE
    const simpleSpecPath = join(dir, 'simple.json');
    writeFileSync(simpleSpecPath, JSON.stringify({
      kind: 'assembly',
      domain: '3d_print',
      parts: [{ name: 'p', shape: 'box', sx: 40, sy: 20, sz: 20, restOnFloor: 0 }],
    }));
    const rPose = runCli(['design', '--spec', simpleSpecPath, '--pose', 'missing_pose', '--out-dir', dir, '--out-name', 'sp']);
    assert.notEqual(rPose.status, 0);
    assert.match(rPose.stderr + rPose.stdout, /INPUT_UNKNOWN_POSE|missing_pose/);

    // S1-4 / S6-1: dangling placeOnTopOf, feaMember, trackBetween.rodPart throw
    assert.throws(
      () => buildDesign(forge, {
        kind: 'assembly',
        domain: '3d_print',
        parts: [{ name: 'top', shape: 'box', sx: 20, sy: 10, sz: 20, placeOnTopOf: 'missing' }],
      }),
      /missing/i,
    );
    assert.throws(
      () => buildDesign(forge, {
        kind: 'assembly',
        domain: 'woodworking',
        parts: [{ name: 'p', shape: 'box', sx: 40, sy: 20, sz: 20, feaMember: 'missing_mem' }],
        fea: {
          nodes: { A: [0, 0, 0], B: [400, 0, 0] },
          supports: { A: 'fixed', B: 'pinned' },
          material: 'douglas_fir',
          section: 'lumber_2x4',
          members: [{ name: 'm1', ni: 'A', nj: 'B' }],
        },
      }),
      /missing_mem/i,
    );
    assert.throws(
      () => buildDesign(forge, {
        kind: 'assembly',
        domain: 'woodworking',
        parts: [{ name: 'p', shape: 'box', sx: 40, sy: 20, sz: 20, restOnFloor: 0 }],
        poses: {
          open: {
            transforms: {
              p: { trackBetween: { a: 'p', b: [100, 100, 0], rodPart: 'ghost_rod' } },
            },
          },
        },
      }),
      /ghost_rod/i,
    );

    // W5-3: printable: false excludes purchased hardware from 3MF/STL/print-bed/slice
    const mixSpecPath = join(dir, 'mix.json');
    writeFileSync(mixSpecPath, JSON.stringify({
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'printed_mount', shape: 'box', sx: 40, sy: 20, sz: 40, restOnFloor: 0 },
        { name: 'steel_rail', shape: 'box', sx: 300, sy: 10, sz: 10, placeOnTopOf: 'printed_mount', printable: false },
      ],
    }));
    const rMix = runCli(['design', '--spec', mixSpecPath, '--out-dir', dir, '--out-name', 'mix', '--stl', '--3mf', '--print-bed', '--slice']);
    assert.equal(rMix.status, 0, rMix.stderr + rMix.stdout);
    const bedStlBounds = parseStlBounds(readFileSync(join(dir, 'mix_bed.stl')));
    assert.ok(bedStlBounds.size[0] < 100 && bedStlBounds.size[1] < 100, `Non-printable 300mm rail leaked into _bed.stl: ${JSON.stringify(bedStlBounds.size)}`);
    const rawStlBounds = parseStlBounds(readFileSync(join(dir, 'mix.stl')));
    assert.ok(rawStlBounds.size[0] < 100 && rawStlBounds.size[1] < 100, `Non-printable 300mm rail leaked into .stl: ${JSON.stringify(rawStlBounds.size)}`);

    // W5-16 & W2-3: out-of-bounds wallWithCutouts cutout & no-op subtract emit GEOM_NOOP_BOOLEAN
    const noopWall = buildDesign(forge, {
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'w', shape: 'wallWithCutouts', w: 80, h: 40, t: 4, cutouts: [{ type: 'circle', x: 0, y: 500, r: 5 }], restOnFloor: 0 },
      ],
    });
    assert.ok(hasDiag(noopWall, 'GEOM_NOOP_BOOLEAN', 'warning'), JSON.stringify(noopWall.diagnostics));

    const noopSub = buildDesign(forge, {
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'blk', shape: 'box', sx: 40, sy: 20, sz: 20, restOnFloor: 0 },
        { name: 'far_hole', shape: 'cylinder', d: 8, height: 10, translate: [200, 0, 0], toolOnly: true },
        { name: 'out', shape: 'boolean', op: 'subtract', base: 'blk', tools: ['far_hole'] },
      ],
    });
    assert.ok(hasDiag(noopSub, 'GEOM_NOOP_BOOLEAN', 'warning'), JSON.stringify(noopSub.diagnostics));

    // S6-9: absurd dimension fails immediately (< 2s) with INPUT_INVALID_PARAM
    const t0 = Date.now();
    assert.throws(
      () => buildDesign(forge, { kind: 'planter', width: 1000000 }),
      (e) => e.code === 'INPUT_INVALID_PARAM' || /maximum supported bound|50000/i.test(e.message),
    );
    assert.ok(Date.now() - t0 < 2000, 'Plausibility bound took too long');

    // W5-7 & W5-17: -$var negation and unit strings in revolve rings
    const vr = buildDesign(forge, {
      kind: 'assembly',
      domain: '3d_print',
      vars: { halfW: '25 mm' },
      parts: [
        { name: 'p', shape: 'box', sx: 20, sy: 20, sz: 20, translate: ['-$halfW', 10, 0], restOnFloor: 0, allowFloating: true },
        { name: 'cup', shape: 'revolve', rings: [[0, 0], ['1 in', 0], ['1 in', '1 in'], [0, '1 in']], segs: 24, translate: [60, 0, 0], restOnFloor: 0, allowFloating: true },
      ],
    });
    assert.equal(vr.ok, true, JSON.stringify(vr.diagnostics));
    const pBox = vr.partsSummary.find((p) => p.name === 'p');
    assert.ok(Math.abs(pBox.center[0] - (-25)) < 0.2, `Expected -$halfW => -25, got ${pBox.center[0]}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// =============================================================================
// RC3 — Goals N/A gating & slicer <-> print-bed orientation parity
// =============================================================================

test('RC3-1 [P0 W2-1]: upright L-bracket slice, goalChecks, README, and _bed.stl share one orientation', () => {
  const dir = makeTempDir();
  try {
    const specPath = join(dir, 'lbr.json');
    const goalsPath = join(dir, 'goals.json');
    writeFileSync(specPath, JSON.stringify({
      kind: 'assembly',
      domain: '3d_print',
      title: 'Upright L-Bracket',
      parts: [
        { name: 'upright', shape: 'box', sx: 10, sy: 80, sz: 45, restOnFloor: 0 },
        { name: 'foot', shape: 'box', sx: 45, sy: 10, sz: 45, translate: [17.5, 5, 0], restOnFloor: 0, unionWith: 'upright' },
      ],
    }));
    writeFileSync(goalsPath, JSON.stringify({ maxPrintTimeMin: 200, maxFilamentG: 100 }));
    const res = runCli(['design', '--spec', specPath, '--goals', goalsPath, '--packet', '--out-dir', dir, '--out-name', 'lbr']);
    assert.equal(res.status, 0, res.stderr + res.stdout);
    const report = JSON.parse(readFileSync(join(dir, 'lbr.report.json'), 'utf8'));
    const slice = report.slice || JSON.parse(readFileSync(join(dir, 'lbr.slice.json'), 'utf8'));
    const tGoal = report.review.goalChecks.find((c) => c.name === 'maxPrintTimeMin');
    const gGoal = report.review.goalChecks.find((c) => c.name === 'maxFilamentG');
    const readme = readFileSync(join(dir, 'README_SHOP.md'), 'utf8');
    assert.ok(tGoal && gGoal, 'Missing slice goal checks');
    const sliceTime = slice.timeMin?.total;
    const sliceFil = slice.massG?.total;
    const sliceSup = slice.massG?.support;
    assert.ok(Number.isFinite(sliceTime) && Number.isFinite(sliceFil), `Unexpected slice shape: ${JSON.stringify(slice)}`);
    assert.ok(Math.abs(tGoal.actual - sliceTime) < 0.15, `Goal time ${tGoal.actual} != slice time ${sliceTime}`);
    assert.ok(Math.abs(gGoal.actual - sliceFil) < 0.15, `Goal filament ${gGoal.actual} != slice filament ${sliceFil}`);
    assert.equal(sliceSup, 0, `Expected 0 g support on flat-packed L-bracket, got ${sliceSup}`);
    assert.ok(readme.includes(sliceTime.toFixed(1)) || readme.includes(sliceTime.toFixed(2)) || readme.includes(String(Math.round(sliceTime))), 'README missing aligned print time');
    const bedBounds = parseStlBounds(readFileSync(join(dir, 'lbr_bed.stl')));
    assert.ok(bedBounds.size[2] <= 50, `Expected flat _bed.stl Z height <= 50 mm, got ${JSON.stringify(bedBounds.size)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('RC3-2 [W5-6, W4-4, S1-9]: minTippingSF (zero demand / planter) and maxSheets (frame) return N/A', () => {
  const zeroBuilt = buildDesign(forge, {
    kind: 'assembly',
    domain: 'woodworking',
    parts: [{ name: 'stand', shape: 'box', sx: 400, sy: 600, sz: 400, restOnFloor: 0 }],
    stability: { tippingForceN: 0 },
  });
  const zRev = buildReview(zeroBuilt, { minTippingSF: 2.0 });
  const zCheck = zRev.goalChecks.find((c) => c.name === 'minTippingSF');
  assert.equal(zCheck.status, 'NA');
  assert.equal(zCheck.applicable, false);
  assert.ok(zRev.naGoals.includes('minTippingSF'));
  assert.equal(zRev.readyToShip, false);

  const planterBuilt = buildDesign(forge, { kind: 'planter' });
  const pRev = buildReview(planterBuilt, { minTippingSF: 2.0 });
  const pCheck = pRev.goalChecks.find((c) => c.name === 'minTippingSF');
  assert.equal(pCheck.status, 'NA', `Planter minTippingSF should be NA, got ${JSON.stringify(pCheck)}`);
  assert.ok(planterBuilt.ok);

  const frameBuilt = buildDesign(forge, {
    kind: 'frame',
    nodes: { A: [0, 0, 0], B: [1000, 0, 0] },
    supports: { A: 'fixed', B: 'pinned' },
    material: 'douglas_fir',
    section: 'lumber_2x4',
    members: [{ name: 'm1', ni: 'A', nj: 'B' }],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -100 }],
  });
  const sRev = buildReview(frameBuilt, { maxSheets: 2 });
  const sCheck = sRev.goalChecks.find((c) => c.name === 'maxSheets');
  assert.equal(sCheck.status, 'NA', `Frame maxSheets should be NA, got ${JSON.stringify(sCheck)}`);
});

test('RC3-3 [W2-6, W2-7, W4-7, S6-3]: printOrient inverse-Euler downDir, autoOriented false, maxEvaluations 0, deflection blocker', async () => {
  const built = buildDesign(forge, {
    kind: 'assembly',
    domain: '3d_print',
    parts: [
      { name: 'post', shape: 'box', sx: 20, sy: 60, sz: 20, restOnFloor: 0, printOrient: [90, 0, 0] },
    ],
  });
  const sliced = sliceSolid(forge, built);
  const sp = sliced.parts[0];
  assert.equal(sliced.autoOriented, false);
  const dd = sp.oriented?.downDir || [];
  assert.ok(Math.abs(dd[2]) > 0.9 && Math.abs(dd[1]) < 0.1, `Expected inverse-Euler downDir along Z, got ${JSON.stringify(dd)}`);

  await assert.rejects(
    () => optimizeDesign(forge, {
      kind: 'assembly',
      domain: '3d_print',
      parts: [{ name: 'b', shape: 'box', sx: 40, sy: 20, sz: 20, restOnFloor: 0 }],
    }, { goals: { maxFilamentG: 50 }, search: { 'parts.0.sx': [30, 50] }, maxEvaluations: 0 }),
    (e) => e.code === 'INPUT_INVALID_PARAM',
  );

  // Severe deflection (> 3x L/180) escalates to blocker
  const flexy = buildDesign(forge, {
    kind: 'frame',
    nodes: { A: [0, 0, 0], B: [2000, 0, 0] },
    supports: { A: 'fixed' },
    material: 'douglas_fir',
    section: 'lumber_1x2',
    members: [{ name: 'cant', ni: 'A', nj: 'B' }],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -500 }],
  });
  assert.equal(flexy.ok, false, 'Extreme cantilever deflection (> 3x L/180) must block ok');
  assert.ok((flexy.diagnostics || []).some((d) => d.severity === 'blocker' && /deflect/i.test(d.message)), JSON.stringify(flexy.diagnostics));
});

// =============================================================================
// RC2 — Unified connectivity graph
// =============================================================================

test('RC2-1 [P0 W4-12]: coincident duplicate FEA nodes emit FEA_COINCIDENT_NODES blocker', () => {
  const res = buildDesign(forge, {
    kind: 'frame',
    title: 'Duplicate Node Repro',
    nodes: {
      A: [0, 0, 0],
      B: [1828.8, 0, 0],
      B2: [1828.8, 0, 0],
      C: [3657.6, 0, 0],
      B_bot: [1828.8, -1000, 0],
    },
    supports: { A: 'pinned', C: 'pinned', B_bot: 'fixed' },
    material: 'douglas_fir',
    section: 'lumber_2x4',
    members: [
      { name: 'beam_l', ni: 'A', nj: 'B' },
      { name: 'beam_r', ni: 'B', nj: 'C' },
      { name: 'post_m', ni: 'B_bot', nj: 'B2' },
    ],
    loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -500 }],
  });
  assert.equal(res.ok, false, 'Coincident nodes must block ok');
  assert.ok(hasDiag(res, 'FEA_COINCIDENT_NODES', 'blocker'), JSON.stringify(res.diagnostics));
});

test('RC2-2 [W1-8, W5-15, W4-13]: floating component, detached cluster, deck interference, kinematic clearance', () => {
  // W1-8: floating component
  const floatComp = buildDesign(forge, {
    kind: 'assembly',
    domain: 'woodworking',
    parts: [{ name: 'floor_plate', shape: 'box', sx: 200, sy: 20, sz: 200, restOnFloor: 0 }],
    components: [
      {
        use: 'caster-wheel',
        as: 'float_caster',
        params: { wheelDia: 75 },
        mount: { mount_plate: { origin: [0, 300, 0], normal: [0, 1, 0] } },
      },
    ],
  });
  assert.equal(floatComp.ok, false);
  assert.ok(hasDiag(floatComp, 'GEOM_FLOATING_COMPONENT', 'blocker'), JSON.stringify(floatComp.diagnostics));

  // W5-15: two internally connected clusters separated by 25 mm
  const twoClusters = buildDesign(forge, {
    kind: 'assembly',
    domain: 'woodworking',
    parts: [
      { name: 'a1', shape: 'box', sx: 100, sy: 20, sz: 100, restOnFloor: 0 },
      { name: 'a2', shape: 'box', sx: 60, sy: 20, sz: 60, placeOnTopOf: 'a1' },
      { name: 'b1', shape: 'box', sx: 100, sy: 20, sz: 100, translate: [0, 75, 0] },
      { name: 'b2', shape: 'box', sx: 60, sy: 20, sz: 60, placeOnTopOf: 'b1' },
    ],
  });
  assert.equal(twoClusters.ok, false, 'Detached connected cluster must fail');
  assert.ok(hasDiag(twoClusters, 'GEOM_FLOATING_PART', 'blocker') || (twoClusters.detachedParts || []).length > 0, JSON.stringify(twoClusters.diagnostics));

  // W4-13: frame deck_plate overlapping rafters caught; default sloped roof clears
  const badDeck = buildDesign(forge, {
    kind: 'frame',
    nodes: { A: [0, 0, 0], B: [1000, 0, 0], C: [1000, 0, 1000], D: [0, 0, 1000] },
    supports: { A: 'fixed', B: 'fixed', C: 'fixed', D: 'fixed' },
    material: 'douglas_fir',
    section: 'lumber_2x4',
    members: [
      { name: 'r1', ni: 'A', nj: 'B' },
      { name: 'r2', ni: 'B', nj: 'C' },
      { name: 'r3', ni: 'C', nj: 'D' },
      { name: 'r4', ni: 'D', nj: 'A' },
    ],
    deck: { thickness: 19, yRef: 'centerline' },
  });
  assert.ok((badDeck.interferences || []).length > 0 || hasDiag(badDeck, 'GEOM_INTERFERENCE'), 'Deck centerline inside rafters should flag interference');

  const slopedOk = buildDesign(forge, {
    kind: 'frame',
    nodes: { A: [0, 0, 0], B: [1200, 0, 0], C: [1200, 300, 1200], D: [0, 300, 1200] },
    supports: { A: 'fixed', B: 'fixed', C: 'fixed', D: 'fixed' },
    material: 'douglas_fir',
    section: 'lumber_2x4',
    members: [
      { name: 'r1', ni: 'A', nj: 'B' },
      { name: 'r2', ni: 'B', nj: 'C' },
      { name: 'r3', ni: 'C', nj: 'D' },
      { name: 'r4', ni: 'D', nj: 'A' },
    ],
    deck: { thickness: 19, pitch: '3:12' },
  });
  assert.equal((slopedOk.interferences || []).length, 0, `Sloped roof deck should clear: ${JSON.stringify(slopedOk.interferences)}`);

  // Kinematic role permits 6 mm clearance gap without allowFloating
  const kin = buildDesign(forge, {
    kind: 'assembly',
    domain: '3d_print',
    parts: [
      { name: 'base', shape: 'box', sx: 80, sy: 10, sz: 80, restOnFloor: 0 },
      { name: 'lid', shape: 'box', sx: 80, sy: 8, sz: 80, placeOnTopOf: 'base', gap: 6, role: 'kinematic' },
    ],
  });
  assert.equal(kin.ok, true, JSON.stringify(kin.diagnostics));
});

// =============================================================================
// RC4 — Unified patchSpec, topo sort, CLI/MCP/library/blueprint polish
// =============================================================================

test('RC4-1 [P0 W5-1]: patchSpec removeParts/removeComponents fails closed and swaps component alias cleanly', () => {
  const base = {
    kind: 'assembly',
    domain: 'woodworking',
    parts: [{ name: 'plate', shape: 'box', sx: 300, sy: 20, sz: 300, restOnFloor: 0 }],
    components: [
      {
        use: 'caster-wheel',
        as: 'c1',
        params: { wheelDia: 100 },
        mount: { mount_plate: { part: 'plate', normal: [0, -1, 0], offset: [0, -10, 0] } },
      },
    ],
  };

  assert.throws(() => patchSpec(base, { removeParts: ['nope'] }), (e) => e.code === 'INPUT_UNKNOWN_PART' || /nope/i.test(e.message));
  assert.throws(() => patchSpec(base, { removeComponents: ['nope'] }), (e) => e.code === 'INPUT_UNKNOWN_PART' || /nope/i.test(e.message));

  const swapped = patchSpec(base, {
    removeParts: ['c1'],
    addComponents: [
      {
        use: 'caster-wheel',
        as: 'c1',
        params: { wheelDia: 75 },
        mount: { mount_plate: { part: 'plate', normal: [0, -1, 0], offset: [0, -10, 0] } },
      },
    ],
  });
  assert.equal(swapped.components.length, 1, 'Expected single c1 after remove+re-add');
  assert.equal(swapped.components[0].params.wheelDia, 75);
  assert.ok(swapped.__patchSummary, 'Expected __patchSummary metadata');
});

test('RC4-2 [W5-11, W5-20, W4-14, W3-2, W5-2, W1-5, W2-4]: assembly FEA routing, addCutouts, unknown key hint, topo sort & cycle', () => {
  const asm = {
    kind: 'assembly',
    domain: 'woodworking',
    parts: [
      { name: 'panel', shape: 'wallWithCutouts', w: 120, h: 60, t: 6, cutouts: [], restOnFloor: 0 },
    ],
    fea: {
      nodes: { A: [0, 0, 0], B: [600, 0, 0] },
      supports: { A: 'fixed', B: 'pinned' },
      material: 'douglas_fir',
      section: 'lumber_2x4',
      members: [{ name: 'm1', ni: 'A', nj: 'B' }],
      loads: [{ kind: 'nodal', target: 'B', dir: 'FY', mag: -100 }],
    },
  };
  const patched = patchSpec(asm, {
    updateMembers: { m1: { section: 'lumber_2x6' } },
    updateLoads: { 0: { mag: -250 } },
    addJoints: [{ a: 'm1', kind: 'bolt' }],
    addCutouts: [{ type: 'circle', x: 0, y: 30, r: 8 }],
  });
  assert.equal(patched.fea.members[0].section, 'lumber_2x6');
  assert.equal(patched.fea.loads[0].mag, -250);
  assert.equal(patched.fea.joints.length, 1);
  assert.equal(patched.parts[0].cutouts.length, 1);

  assert.throws(
    () => patchSpec(asm, { updateBom: [] }),
    (e) => e.code === 'INPUT_INVALID_PARAM' && /did you mean|Unknown patch key/i.test(e.message),
  );

  // Forward-referenced boolean cutter builds via topo sort
  const fwd = buildDesign(forge, {
    kind: 'assembly',
    domain: '3d_print',
    parts: [
      { name: 'drilled', shape: 'boolean', op: 'subtract', base: 'plate', tools: ['hole'] },
      { name: 'plate', shape: 'box', sx: 60, sy: 10, sz: 40, restOnFloor: 0 },
      { name: 'hole', shape: 'cylinder', d: 10, height: 20, translate: [0, -5, 0], toolOnly: true },
    ],
  });
  assert.equal(fwd.ok, true, JSON.stringify(fwd.diagnostics));

  // Dependency cycle fails with INPUT_INVALID_PARAM
  assert.throws(
    () => buildDesign(forge, {
      kind: 'assembly',
      domain: '3d_print',
      parts: [
        { name: 'a', shape: 'boolean', op: 'union', base: 'b', tools: ['c'] },
        { name: 'b', shape: 'boolean', op: 'union', base: 'a', tools: ['c'] },
        { name: 'c', shape: 'box', sx: 10, sy: 10, sz: 10, toolOnly: true },
      ],
    }),
    (e) => e.code === 'INPUT_INVALID_PARAM' && /cyclic|cycle/i.test(e.message),
  );
});

test('RC4-3 [S6-11, W5-10, S1-8, W5-4, S1-12, S1-13, S6-5, S0-B, W3-5, W4-1, W4-2, S4-1]: CLI/lib/blueprint polish', () => {
  const dir = makeTempDir();
  try {
    // S6-11: --write-spec writes even when --goals fails
    const specPath = join(dir, 's.json');
    const outSpecPath = join(dir, 'written.json');
    const goalsPath = join(dir, 'g.json');
    writeFileSync(specPath, JSON.stringify({
      kind: 'assembly',
      domain: '3d_print',
      parts: [{ name: 'b', shape: 'box', sx: 40, sy: 20, sz: 20, restOnFloor: 0 }],
    }));
    writeFileSync(goalsPath, JSON.stringify({ maxFilamentG: 0.01 }));
    const ws = runCli(['design', '--spec', specPath, '--goals', goalsPath, '--write-spec', outSpecPath]);
    assert.equal(ws.status, 1);
    assert.ok(existsSync(outSpecPath), '--write-spec must write even when --goals fails');

    // W5-10 & S1-8: CLI lib inspect omits source and masks builtin path; --include-source restores source
    const li = runCli(['lib', 'inspect', 'clevis-bracket']);
    assert.equal(li.status, 0, li.stderr);
    assert.equal(li.json.file, 'builtin:clevis-bracket');
    assert.equal(li.json.source, undefined);
    const liSrc = runCli(['lib', 'inspect', 'clevis-bracket', '--include-source']);
    assert.equal(liSrc.status, 0);
    assert.ok(typeof liSrc.json.source === 'string' && liSrc.json.source.length > 50);

    // S6-5: unknown component typo suggests nema-stepper
    const typo = runCli(['lib', 'inspect', 'nema-steper']);
    assert.notEqual(typo.status, 0);
    assert.match(typo.stderr + typo.stdout, /nema-stepper/);

    // W5-4: gas-strut dynamic bound error cites barrelLen - 8
    const lib = createComponentLibrary({ projectDir: dir });
    assert.throws(
      () => lib.build(forge, 'gas-strut', { barrelLen: 120, stroke: 120 }),
      /barrelLen\s*-\s*8/i,
    );

    // S1-12 & S1-13: tampered component reports tampered: true, keeps portsSummary, warns on build
    const compSrc = `import { defineComponent, Port, Frame3D } from 'blood-forge/component';
export default defineComponent({
  id: 'test-peg',
  version: '1.0.0',
  title: 'Test Peg',
  domain: 'mechanical',
  category: 'custom',
  params: { h: { type: 'length', default: 20, min: 5, max: 60 } },
  build(forge, p) {
    const peg = forge.Solid.box(10, p.h, 10, true, { name: 'peg', material: 'Steel', color: [0.6, 0.65, 0.7] }).translate(0, p.h * 0.5, 0);
    return {
      parts: [peg],
      ports: {
        base: new Port('base', Frame3D.fromOriginNormal([0, 0, 0], [0, -1, 0], [1, 0, 0]), { kind: 'face' }),
        top: new Port('top', Frame3D.fromOriginNormal([0, p.h, 0], [0, 1, 0], [1, 0, 0]), { kind: 'face' }),
      },
      fixedParts: ['peg'],
    };
  },
});
`;
    const saveRes = lib.saveComponent(forge, compSrc, { scope: 'project', overwrite: true });
    assert.equal(saveRes.verified, true, JSON.stringify(saveRes.message || saveRes));
    writeFileSync(saveRes.file, readFileSync(saveRes.file, 'utf8') + '\n// tampered\n', 'utf8');
    const projLib = createComponentLibrary({ projectDir: dir });
    const listed = projLib.list({ scope: 'project' }).find((r) => r.id === 'test-peg');
    assert.equal(listed.tampered, true);
    assert.equal(listed.verified, false);
    assert.ok(listed.portsSummary && Object.keys(listed.portsSummary).length >= 2, 'portsSummary must be preserved on tampered component');
    const inspTampered = projLib.inspect('test-peg');
    assert.equal(inspTampered.tampered, true);
    const builtTampered = projLib.build(forge, 'test-peg');
    assert.ok((builtTampered.report?.warnings || []).some((w) => /unverified|modified/i.test(w)), JSON.stringify(builtTampered.report?.warnings));

    // S0-B: --version --json and catalog expose kernel versions
    const ver = runCli(['--version', '--json']);
    assert.equal(ver.status, 0);
    assert.equal(ver.json.version, VERSION);
    assert.ok(ver.json.versions && ver.json.versions.poly && ver.json.versions.stiff && ver.json.versions.render);
    const cat = runCli(['catalog']);
    assert.equal(cat.status, 0);
    assert.ok(cat.json.versions && cat.json.versions.poly);

    // W3-5 & W4-1: light theme SVG/PNG + long title
    const bAsm = buildDesign(forge, {
      kind: 'assembly',
      domain: '3d_print',
      parts: [{ name: 'blk', shape: 'box', sx: 60, sy: 20, sz: 40, restOnFloor: 0 }],
    });
    const longTitle = 'A'.repeat(110) + ' Bracket Assembly Verification Title';
    const svgLight = bAsm.toBlueprintSVG({ theme: 'light', title: longTitle });
    assert.match(svgLight, /#f8fafc|#ffffff|#f1f5f9/i);
    const pngLight = bAsm.toBlueprintPNG({ theme: 'light', title: longTitle, width: 640, height: 480 });
    const [r, g, b] = decodePngCornerRgb(pngLight);
    assert.ok(r > 200 && g > 200 && b > 200, `Expected light PNG background, got rgb(${r},${g},${b})`);

    // W4-2: diff handles UTF-16LE BOM and CP1252-mojibake report
    const repObj = { ok: true, title: '2×4 Frame', metrics: { sf: 2.5 }, diagnostics: [] };
    const u16Path = join(dir, 'r16.json');
    const cpPath = join(dir, 'rcp.json');
    const u16Buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(repObj), 'utf16le')]);
    writeFileSync(u16Path, u16Buf);
    writeFileSync(cpPath, JSON.stringify({ ...repObj, title: '2Ã—4 Frame' }), 'utf8');
    const df = runCli(['diff', u16Path, cpPath]);
    assert.equal(df.status, 0, df.stderr + df.stdout);

    // S4-1: PowerShell stripped-quote hint
    const psErr = runCli(['design', '--spec', '{kind:frame}']);
    assert.notEqual(psErr.status, 0);
    assert.match(psErr.stderr + psErr.stdout, /PowerShell|file path/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// =============================================================================
// RC5 — BUILDER_SCHEMAS conventions, patchOps, and all 13 shapes
// =============================================================================

test('RC5-1: BUILDER_SCHEMAS exposes conventions, patchOps, and all 13 assembly shapes', () => {
  assert.ok(BUILDER_SCHEMAS.conventions?.printOrient, 'Missing conventions.printOrient');
  assert.match(BUILDER_SCHEMAS.conventions.printOrient, /Euler/i);
  assert.ok(Array.isArray(BUILDER_SCHEMAS.patchOps?.ops) && BUILDER_SCHEMAS.patchOps.ops.includes('removeComponents'));
  const expectedShapes = [
    'box', 'cylinder', 'sphere', 'extrude', 'revolve',
    'wallWithCutouts', 'counterbore', 'countersink', 'heatSetBoss',
    'hexNutPocket', 'pocketHole', 'beam', 'boolean',
  ];
  const shapes = BUILDER_SCHEMAS.builders.assembly.shapes;
  assert.ok(shapes, 'Missing BUILDER_SCHEMAS.builders.assembly.shapes');
  for (const s of expectedShapes) {
    assert.ok(shapes[s], `Missing shape schema for ${s}`);
    assert.ok(shapes[s].params && shapes[s].anchor && shapes[s].axis && shapes[s].example, `Incomplete schema for ${s}`);
  }
});

// Run all tests sequentially
let passed = 0;
for (const t of tests) {
  await t.fn();
  passed++;
  console.log(`PASS ${t.name}`);
}
console.log(`\nv0.17.2 root-cause regression suite: ${passed}/${tests.length} passed.`);

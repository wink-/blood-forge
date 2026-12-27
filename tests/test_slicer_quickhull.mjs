// 6-part verification suite for Item #3: Blood-native 2.5D Mesh Slicer + Quickhull 3D Auto-Orientation
// in zero-import `blood_poly.wasm` v102 (`v0.8.0`).
//   1. Quickhull 3D manifoldness, exact volume & vertex containment (cube, enclosure, tilted L-bracket, sphere, torus)
//   2. Multi-axis autoOrient + packForPrintBed (upside-down tray, sideways L-bracket, 37°/22° tilted bracket, inverted cone, upright enclosure)
//   3. 2.5D slicer volume/mass/time conservation, infill monotonicity, BVH support drop & rounded enclosure speed (<150 ms)
//   4. Thin-wall < nozzleWidth detection (0.30 mm wall, 2.6 mm enclosure clean, 0.25 mm fin on 20 mm block)
//   5. Headless layer SVG & Blood-native PNG preview (valid XML, zero infill inside cavity, distinct skin vs sparse PNGs)
//   6. MCP v0.8.0 inspect_build(slice/layer) + export_artifacts, CLI --slice/--layer-svg/--layer-png, heap <16 MB, 0 imports, 21 exports
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../sdk/version.mjs';
import { createForge } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forge = await createForge();
const { Solid, CrossSection } = forge;

assert.ok(forge.versions.poly >= 102, `Expected blood_poly version >= 102, got ${forge.versions.poly}`);
const polyBytes = readFileSync(resolve(ROOT, 'dist/blood_poly.wasm'));
const polyMod = new WebAssembly.Module(polyBytes);
assert.equal(WebAssembly.Module.imports(polyMod).length, 0, 'blood_poly.wasm must have 0 imports');
assert.ok(WebAssembly.Module.exports(polyMod).length >= 21, 'blood_poly.wasm must have >= 21 exports');

console.log('Testing Item #3: 2.5D Mesh Slicer + Quickhull 3D Auto-Orientation (blood_poly.wasm v102 / v0.8.0)...');

function assertHullValid(solid, label, { minVol = 0, expectVol = null, tolPct = 2.0 } = {}) {
  const hull = solid.convexHull();
  const r = hull.validate();
  assert.equal(r.isManifold, true, `${label}: hull not manifold (open=${r.openEdges}, nonm=${r.nonManifoldEdges}, vol=${r.volumeMm3})`);
  assert.equal(r.openEdges, 0, `${label}: openEdges=${r.openEdges}`);
  assert.equal(r.nonManifoldEdges, 0, `${label}: nonManifoldEdges=${r.nonManifoldEdges}`);
  assert.ok(r.volumeMm3 > minVol, `${label}: hull volume ${r.volumeMm3} <= ${minVol}`);
  if (expectVol !== null) {
    const err = Math.abs(r.volumeMm3 - expectVol) / Math.max(1e-6, expectVol) * 100;
    assert.ok(err <= tolPct, `${label}: hull vol ${r.volumeMm3.toFixed(1)} vs ${expectVol.toFixed(1)} (${err.toFixed(2)}% > ${tolPct}%)`);
  }
  // Verify every input vertex lies inside or on the hull faces (dot(n, p - v0) <= eps).
  const hv = hull.verts;
  const ht = hull.tris;
  const bb = solid.bbox();
  const diag = Math.hypot(bb.size[0], bb.size[1], bb.size[2]);
  const eps = Math.max(1e-3, diag * 1e-4);
  const faces = [];
  for (let t = 0; t < ht.length; t += 3) {
    const a = ht[t] * 3, b = ht[t + 1] * 3, c = ht[t + 2] * 3;
    const e1x = hv[b] - hv[a], e1y = hv[b + 1] - hv[a + 1], e1z = hv[b + 2] - hv[a + 2];
    const e2x = hv[c] - hv[a], e2y = hv[c + 1] - hv[a + 1], e2z = hv[c + 2] - hv[a + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-12) continue;
    const ux = nx / nl, uy = ny / nl, uz = nz / nl;
    faces.push([ux, uy, uz, ux * hv[a] + uy * hv[a + 1] + uz * hv[a + 2]]);
  }
  let maxOut = -Infinity;
  for (let i = 0; i < solid.verts.length; i += 3) {
    const x = solid.verts[i], y = solid.verts[i + 1], z = solid.verts[i + 2];
    let worst = -Infinity;
    for (let f = 0; f < faces.length; f++) {
      const fc = faces[f];
      const d = fc[0] * x + fc[1] * y + fc[2] * z - fc[3];
      if (d > worst) worst = d;
    }
    if (worst > maxOut) maxOut = worst;
  }
  assert.ok(maxOut <= eps, `${label}: vertex protrudes outside hull by ${maxOut.toFixed(4)} mm (eps=${eps.toFixed(4)})`);
  return hull;
}

function makeTray(w = 60, d = 40, h = 22, wall = 4) {
  const floor = Solid.box(w, wall, d, false).centerXZ();
  const ring = CrossSection.rect(w, d, true).subtract(CrossSection.rect(w - 2 * wall, d - 2 * wall, true));
  const walls = ring.extrude(h - wall).translate(0, wall, 0);
  return floor.union(walls, { name: 'open_tray', material: 'pla' });
}

function makeLBracket() {
  const lProf = CrossSection.from([[0, 0], [50, 0], [50, 10], [10, 10], [10, 40], [0, 40]]);
  return lProf.extrude(16).withMeta({ name: 'l_bracket', material: 'pla' });
}

// ---------------------------------------------------------------------------
// 1. Quickhull 3D manifoldness, volume & vertex containment
// ---------------------------------------------------------------------------
{
  const cube = Solid.box(40, 30, 20, true, { name: 'cube' });
  assertHullValid(cube, 'cube', { expectVol: 24000, tolPct: 0.1 });

  const enc = forge.design({
    kind: 'enclosure',
    length: 90,
    width: 60,
    height: 28,
    cornerR: 8,
    cutouts: [{ face: 'front', type: 'circle', x: 0, y: 12, r: 4 }],
  });
  const encBody = enc.printParts.find((p) => p.name === 'enclosure_body');
  assertHullValid(encBody, 'enclosure_body', { minVol: encBody.validate().volumeMm3 });

  const lbTilted = makeLBracket().rotateX(37).rotateZ(22);
  const lbVol = lbTilted.validate().volumeMm3;
  assertHullValid(lbTilted, 'l_bracket_tilted', { minVol: lbVol });

  const sph = Solid.sphere(15, 24, 14, { name: 'sph' });
  assertHullValid(sph, 'sphere', { expectVol: sph.validate().volumeMm3, tolPct: 2.0 });

  const torus = CrossSection.circle(5, 14).translate(15, 0).revolve(24, 360).withMeta({ name: 'torus' });
  assertHullValid(torus, 'torus', { minVol: torus.validate().volumeMm3 * 1.5 });
  console.log('  PASS  1. Quickhull 3D manifoldness, volume & vertex containment (cube, enclosure, L-bracket, sphere, torus)');
}

// ---------------------------------------------------------------------------
// 2. Multi-axis autoOrient + packForPrintBed
// ---------------------------------------------------------------------------
{
  const trayInv = makeTray().rotateX(180).restOnFloor(10);
  const oTray = trayInv.autoOrient();
  assert.ok(oTray.tiltDeg > 170, `Inverted tray expected ~180° flip, got ${oTray.tiltDeg}`);
  assert.equal(oTray.flipped, true);
  assert.ok(oTray.overhangAreaMm2 < 1.0, `Expected ~0 overhang after orient, got ${oTray.overhangAreaMm2}`);
  assert.ok(oTray.supportSavedPct > 99, `Expected >99% support saved, got ${oTray.supportSavedPct}%`);

  const lbSide = makeLBracket().rotateX(90).restOnFloor(0);
  const oLbSide = lbSide.autoOrient();
  assert.ok(oLbSide.tiltDeg > 80 && oLbSide.tiltDeg < 100, `Sideways L-bracket expected ~90° rotation, got ${oLbSide.tiltDeg}`);
  assert.ok(oLbSide.overhangAreaMm2 < 1.0, `Expected ~0 overhang on oriented sideways L-bracket, got ${oLbSide.overhangAreaMm2}`);

  const lbTilted = makeLBracket().rotateX(37).rotateZ(22).restOnFloor(0);
  const oLbTilt = lbTilted.autoOrient();
  assert.ok(oLbTilt.tiltDeg > 10, `Tilted L-bracket must rotate back to flat face (got ${oLbTilt.tiltDeg}°)`);
  assert.equal(oLbTilt.solid.analyzeOverhangs(45, 0.5).flaggedAreaMm2 < 1.0, true, 'Tilted L-bracket must have 0 overhang after autoOrient');

  const coneInv = Solid.cylinder(30, 18, 2, 32, false, { name: 'cone' }).rotateX(180).restOnFloor(0);
  const oCone = coneInv.autoOrient();
  assert.ok(oCone.tiltDeg > 170, `Inverted cone expected ~180° flip, got ${oCone.tiltDeg}`);
  assert.ok(oCone.overhangAreaMm2 < 1.0, `Inverted cone must sit on wide base with 0 overhang (got ${oCone.overhangAreaMm2})`);

  const enc = forge.design({ kind: 'enclosure', length: 80, width: 55, height: 26, cornerR: 6 });
  const body = enc.printParts.find((p) => p.name === 'enclosure_body');
  const oBody = body.autoOrient();
  assert.equal(oBody.tiltDeg, 0, `Upright enclosure should stay at 0°, got ${oBody.tiltDeg}°`);
  assert.equal(oBody.rotated, false);

  const bed = forge.packForPrintBed([trayInv, lbTilted], { bedW: 250, bedD: 210 });
  assert.equal(bed.fitsSinglePlate, true);
  assert.ok(bed.placements[0].orientation && bed.placements[0].orientation.candidatesEvaluated >= 6);
  const bedSlice = bed.slice({ infillPct: 15, layerHeightMm: 0.3 });
  assert.ok(bedSlice.massG.total > 0 && bedSlice.layerCount > 0, 'bed.slice() must return valid slice report');
  console.log(`  PASS  2. Multi-axis autoOrient + packForPrintBed (tray=${oTray.tiltDeg}°, L-tilt=${oLbTilt.tiltDeg}°, cone=${oCone.tiltDeg}°, enc=${oBody.tiltDeg}°, bed=${bedSlice.massG.total}g)`);
}

// ---------------------------------------------------------------------------
// 3. 2.5D slicer volume/mass/time conservation, monotonicity, BVH support & speed
// ---------------------------------------------------------------------------
{
  const cube = Solid.box(40, 40, 40, false, { name: 'cube', material: 'pla' });
  const s100 = cube.slice({ infillPct: 100, layerHeightMm: 0.2, wallLoops: 2, topLayers: 4, bottomLayers: 4 });
  const s50 = cube.slice({ infillPct: 50, layerHeightMm: 0.2, wallLoops: 2, topLayers: 4, bottomLayers: 4 });
  const s15 = cube.slice({ infillPct: 15, layerHeightMm: 0.2, wallLoops: 2, topLayers: 4, bottomLayers: 4 });
  const errPct = Math.abs(s100.massG.total - 79.36) / 79.36 * 100;
  assert.ok(errPct < 3.0, `100% infill 40mm PLA cube expected ~79.36g, got ${s100.massG.total}g (${errPct.toFixed(2)}% err)`);
  assert.ok(s15.massG.total < s50.massG.total && s50.massG.total < s100.massG.total, 'Mass must scale monotonically with infillPct');
  assert.ok(s15.timeMin.total < s50.timeMin.total && s50.timeMin.total < s100.timeMin.total, 'Time must scale monotonically with infillPct');

  const sFast = cube.slice({ infillPct: 15, layerHeightMm: 0.3 });
  const sFine = cube.slice({ infillPct: 15, layerHeightMm: 0.12 });
  assert.ok(sFast.timeMin.total < sFine.timeMin.total, `0.30mm (${sFast.timeMin.total}m) must be faster than 0.12mm (${sFine.timeMin.total}m)`);

  const trayInv = makeTray().rotateX(180).restOnFloor(0);
  const sBad = trayInv.slice({ layerHeightMm: 0.4, autoOrient: false });
  const sFixed = trayInv.slice({ layerHeightMm: 0.4, autoOrient: true });
  assert.ok(sBad.massG.support > 0.5, `Inverted tray should require BVH supports (got ${sBad.massG.support}g)`);
  assert.equal(sFixed.massG.support, 0, `Auto-oriented tray should require 0g supports (got ${sFixed.massG.support}g)`);

  const enc = forge.design({
    kind: 'enclosure',
    length: 95,
    width: 65,
    height: 30,
    wall: 2.6,
    cornerR: 8,
    cutouts: [{ face: 'front', type: 'roundedRect', x: 0, y: 12, w: 12, h: 6, r: 2 }],
  });
  const t0 = performance.now();
  const sEnc = enc.slice({ layerHeightMm: 0.2, infillPct: 15 });
  const encMs = performance.now() - t0;
  assert.ok(encMs < 150, `Rounded enclosure slice took ${encMs.toFixed(1)} ms (budget < 150 ms)`);
  assert.ok(sEnc.massG.total > 10 && sEnc.timeMin.total > 5, `Unexpected enclosure slice metrics: ${JSON.stringify(sEnc.massG)}`);
  console.log(`  PASS  3. Slicer conservation (100%=${s100.massG.total}g, err=${errPct.toFixed(2)}%), support (${sBad.massG.support}g→0g) & enc=${encMs.toFixed(1)} ms`);
}

// ---------------------------------------------------------------------------
// 4. Thin-wall < nozzleWidth warnings
// ---------------------------------------------------------------------------
{
  const thinPlate = Solid.box(0.30, 10, 20, false, { name: 'thin_plate', material: 'pla' });
  const sw = thinPlate.slice({ nozzleWidthMm: 0.4, layerHeightMm: 0.5 });
  assert.ok(sw.thinWallLayerCount > 0, '0.30 mm wall must trigger thin-wall warning under 0.40 mm nozzle');
  assert.ok(sw.minWallThicknessMm > 0.25 && sw.minWallThicknessMm < 0.35, `Expected ~0.30 mm min wall, got ${sw.minWallThicknessMm}`);
  assert.equal(sw.ok, false);
  const sc = thinPlate.slice({ nozzleWidthMm: 0.25, layerHeightMm: 0.5 });
  assert.equal(sc.thinWallLayerCount, 0, '0.30 mm wall should pass under 0.25 mm nozzle');

  const enc = forge.design({ kind: 'enclosure', length: 85, width: 60, height: 26, wall: 2.6, cornerR: 6 });
  const sEnc = enc.slice({ nozzleWidthMm: 0.4, layerHeightMm: 0.4 });
  assert.equal(sEnc.thinWallLayerCount, 0, `2.6 mm enclosure must have 0 thin-wall warnings (got ${sEnc.thinWallLayerCount}, min=${sEnc.minWallThicknessMm})`);

  // 0.25 mm fin protruding from a centered 20 mm solid block
  const blockWithFin = Solid.box(20, 12, 20, true)
    .union(Solid.box(5.0, 12, 0.25, true).translate(11.5, 0, 0), { name: 'finned_block', material: 'pla' })
    .restOnFloor(0);
  const sFin = blockWithFin.slice({ nozzleWidthMm: 0.4, layerHeightMm: 0.6 });
  assert.ok(sFin.thinWallLayerCount > 0, '0.25 mm fin on 20 mm block must be caught locally');
  assert.ok(sFin.minWallThicknessMm < 0.35, `Expected fin minWall < 0.35 mm, got ${sFin.minWallThicknessMm}`);
  console.log(`  PASS  4. Thin-wall detection (0.30mm flagged@0.4 / clean@0.25, enc clean=${sEnc.minWallThicknessMm}mm, 0.25mm fin caught=${sFin.minWallThicknessMm}mm)`);
}

// ---------------------------------------------------------------------------
// 5. Headless layer SVG & Blood-native PNG preview
// ---------------------------------------------------------------------------
{
  const hollow = CrossSection.rect(40, 40, true).subtract(CrossSection.rect(20, 20, true)).extrude(12).withMeta({ name: 'hollow_box' });
  const midLayer = hollow.sliceLayer({ layerPct: 50, infillPct: 20, infillPattern: 'grid', wallLoops: 2, nozzleWidthMm: 0.4 });
  assert.equal(midLayer.outerRingCount, 1);
  assert.equal(midLayer.holeRingCount, 1);
  assert.equal(midLayer.wallLoopCount, 2);
  assert.ok(midLayer.infillLengthMm > 0);
  // Ensure zero infill segments inside the central cavity.
  for (const s of midLayer.segments) {
    if (s.kind === 0) {
      const mx = 0.5 * (s.x0 + s.x1), mz = 0.5 * (s.z0 + s.z1);
      assert.ok(!(Math.abs(mx) < 9 && Math.abs(mz) < 9), `Infill leaked into cavity at (${mx}, ${mz})`);
    }
  }

  const svg = midLayer.toSVG({ title: 'Hollow Box Layer' });
  assert.ok(svg.startsWith('<?xml') && svg.includes('<svg') && svg.includes('</svg>'), 'SVG must be well-formed XML');
  assert.ok(svg.includes('evenodd') && svg.includes('#f59e0b') && svg.includes('#38bdf8'), 'SVG must contain fill, infill, and contour paths');

  const pngMid = midLayer.toPNG({ width: 960, height: 720, title: 'Mid Layer' });
  assert.ok(pngMid[0] === 0x89 && pngMid[1] === 0x50 && pngMid[2] === 0x4e && pngMid[3] === 0x47, 'Valid PNG signature');
  assert.ok(pngMid.length > 4000, `Expected non-blank PNG > 4 KB, got ${pngMid.length} B`);
  const floorPng = hollow.sliceLayer({ layerIndex: 0, bottomLayers: 4, infillPct: 20, layerHeightMm: 0.2 }).toPNG({ width: 960, height: 720, title: 'Floor Skin' });
  assert.notEqual(Buffer.compare(Buffer.from(pngMid), Buffer.from(floorPng)), 0, 'Solid floor skin PNG must differ from sparse mid-layer PNG');
  console.log(`  PASS  5. Layer SVG (${(svg.length / 1024).toFixed(1)} KB) & Blood-native PNG (mid=${(pngMid.length / 1024).toFixed(1)} KB, skin=${(floorPng.length / 1024).toFixed(1)} KB, 0 cavity leaks)`);
}

// ---------------------------------------------------------------------------
// 6. MCP v0.8.0 + CLI + memory/determinism guards
// ---------------------------------------------------------------------------
{
  const tmpDir = mkdtempSync(resolve(tmpdir(), 'bf-item3-'));
  try {
    // CLI check
    const specJson = JSON.stringify({ kind: 'enclosure', length: 80, width: 55, height: 24, wall: 2.6, cornerR: 6 });
    const cliOut = execFileSync(process.execPath, [
      resolve(ROOT, 'bin/blood-forge.mjs'),
      'design', '--spec', specJson,
      '--out-dir', tmpDir, '--out-name', 'enc',
      '--slice', '--layer-svg', '--layer-png', '--layer-pct', '50', '--infill', '20', '--nozzle', '0.4',
    ], { cwd: ROOT, encoding: 'utf8' });
    const cliRep = JSON.parse(cliOut);
    assert.ok(cliRep.slice && cliRep.slice.massG.total > 0, 'CLI --slice must include slice summary');
    assert.ok(existsSync(resolve(tmpDir, 'enc.slice.json')));
    assert.ok(existsSync(resolve(tmpDir, 'enc.layer.svg')));
    const cliPng = readFileSync(resolve(tmpDir, 'enc.layer.png'));
    assert.equal(cliPng[0], 0x89);

    // MCP v0.8.0 stdio check
    const proc = spawn(process.execPath, [resolve(ROOT, 'bin/blood-forge-mcp.mjs')], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    const responses = new Map();
    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined) responses.set(msg.id, msg);
      }
    });
    const send = (id, method, params = {}) => new Promise((res, rej) => {
      const deadline = Date.now() + 15000;
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      const timer = setInterval(() => {
        if (responses.has(id)) {
          clearInterval(timer);
          const r = responses.get(id);
          responses.delete(id);
          if (r.error) rej(new Error(JSON.stringify(r.error)));
          else res(r.result);
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          rej(new Error(`MCP timeout for ${method}`));
        }
      }, 15);
    });

    try {
      const init = await send(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test-item3', version: '1.0' } });
      assert.equal(init.serverInfo.version, VERSION);
      await send(2, 'tools/call', { name: 'design', arguments: { spec: JSON.parse(specJson), buildId: 's1', includeBlueprintPng: false } });
      const slRes = await send(3, 'tools/call', { name: 'inspect_build', arguments: { buildId: 's1', section: 'slice', infillPct: 20, layerHeightMm: 0.3 } });
      assert.equal(slRes.content.length, 2, 'inspect_build slice returns JSON + PNG');
      const slJson = JSON.parse(slRes.content[0].text);
      assert.ok(slJson.massG.total > 0 && slRes.content[1].mimeType === 'image/png');

      const lySvg = await send(4, 'tools/call', { name: 'inspect_build', arguments: { buildId: 's1', section: 'layer', layerPct: 50, format: 'svg' } });
      assert.ok(lySvg.content[0].text.includes('<svg'));

      const exp = await send(5, 'tools/call', { name: 'export_artifacts', arguments: { buildId: 's1', outDir: resolve(tmpDir, 'mcp'), name: 'encm', sliceJson: true, layerSvg: true, layerPng: true } });
      const expJson = JSON.parse(exp.content[0].text);
      assert.equal(expJson.filesWritten.length, 3);
    } finally {
      proc.kill();
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  const heapMb = forge.poly.memory.buffer.byteLength / (1024 * 1024);
  assert.ok(heapMb < 16, `blood_poly WASM heap ${heapMb.toFixed(2)} MB >= 16 MB`);
  console.log(`  PASS  6. MCP v0.8.0 + CLI + heap=${heapMb.toFixed(2)} MB < 16 MB (0 imports, 21 exports, poly v102)`);
}

console.log('\nALL 6 ITEM #3 (2.5D SLICER + QUICKHULL 3D) CHECKS PASSED!');

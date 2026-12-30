import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createForge, exportGLB, buildSceneManifest } from '../sdk/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = resolve(ROOT, 'bin/blood-forge.mjs');
const MCP = resolve(ROOT, 'bin/blood-forge-mcp.mjs');
const WORKER_BUNDLE_SCRIPT = resolve(ROOT, 'scripts/bundle_worker_mcp.mjs');
const WORKER_DIST = resolve(ROOT, 'workers/mcp/dist');

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Strict GLB 2.0 + Bloodshot `gltf3d.blood` conformance validator.
function validateGlbForBloodshot(bytes, label) {
  assert.ok(bytes instanceof Uint8Array, `${label}: GLB must be Uint8Array`);
  assert.ok(bytes.byteLength >= 28, `${label}: GLB too small (${bytes.byteLength})`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  assert.equal(dv.getUint32(0, true), 0x46546C67, `${label}: bad GLB magic`);
  assert.equal(dv.getUint32(4, true), 2, `${label}: GLB version must be 2`);
  assert.equal(dv.getUint32(8, true), bytes.byteLength, `${label}: GLB total length mismatch`);

  // Chunk 0: JSON
  const jsonLen = dv.getUint32(12, true);
  assert.equal(dv.getUint32(16, true), 0x4E4F534A, `${label}: chunk 0 must be JSON`);
  assert.equal(jsonLen % 4, 0, `${label}: JSON chunk length must be 4-byte aligned`);
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonLen;
  assert.ok(jsonEnd + 8 <= bytes.byteLength, `${label}: JSON chunk out of bounds`);
  const jsonBytes = bytes.subarray(jsonStart, jsonEnd);
  const jsonText = new TextDecoder().decode(jsonBytes);
  const doc = JSON.parse(jsonText);

  // Verify trailing JSON padding bytes are 0x20 spaces (not null/garbage).
  const trimmedLen = jsonText.trimEnd().length;
  for (let i = trimmedLen; i < jsonLen; i++) {
    assert.equal(jsonBytes[i], 0x20, `${label}: JSON padding byte ${i} must be 0x20`);
  }

  // Chunk 1: BIN
  const binLen = dv.getUint32(jsonEnd, true);
  assert.equal(dv.getUint32(jsonEnd + 4, true), 0x004E4942, `${label}: chunk 1 must be BIN`);
  assert.equal(binLen % 4, 0, `${label}: BIN chunk length must be 4-byte aligned`);
  const binStart = jsonEnd + 8;
  assert.equal(binStart + binLen, bytes.byteLength, `${label}: BIN chunk must end exactly at EOF`);
  const binBytes = bytes.subarray(binStart, binStart + binLen);

  // Asset & Buffer checks matching `gltf3d.blood` parse_glb_document
  assert.equal(doc.asset?.version, '2.0', `${label}: asset.version must be "2.0"`);
  assert.equal(doc.extensionsRequired?.length ?? 0, 0, `${label}: no extensionsRequired`);
  assert.equal(doc.buffers?.length, 1, `${label}: must have exactly 1 buffer`);
  assert.equal(doc.buffers[0].uri, undefined, `${label}: embedded buffer must omit uri`);
  const bufLen = doc.buffers[0].byteLength;
  assert.ok(bufLen > 0 && bufLen <= binLen && (binLen - bufLen) <= 3, `${label}: invalid BIN byteLength (${bufLen} vs chunk ${binLen})`);
  for (let i = bufLen; i < binLen; i++) {
    assert.equal(binBytes[i], 0x00, `${label}: BIN padding byte ${i} must be 0x00`);
  }

  // Materials validation
  assert.ok(Array.isArray(doc.materials) && doc.materials.length > 0, `${label}: must define >= 1 material`);
  for (const [mi, mat] of doc.materials.entries()) {
    const pbr = mat.pbrMetallicRoughness;
    assert.ok(pbr, `${label}: material[${mi}] missing pbrMetallicRoughness`);
    assert.equal(pbr.baseColorFactor?.length, 4, `${label}: material[${mi}] baseColorFactor len`);
    for (const c of pbr.baseColorFactor) {
      assert.ok(Number.isFinite(c) && c >= 0 && c <= 1, `${label}: material[${mi}] baseColor out of [0,1]: ${c}`);
    }
    assert.ok(pbr.metallicFactor >= 0 && pbr.metallicFactor <= 1, `${label}: material[${mi}] metallicFactor`);
    assert.ok(pbr.roughnessFactor >= 0 && pbr.roughnessFactor <= 1, `${label}: material[${mi}] roughnessFactor`);
  }

  // BufferViews & Accessors validation matching `gltf3d.blood` glb_stream
  const binDv = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength);
  for (const [vi, bv] of doc.bufferViews.entries()) {
    assert.equal(bv.buffer, 0, `${label}: bufferView[${vi}].buffer`);
    assert.ok(bv.byteOffset >= 0 && bv.byteLength > 0 && bv.byteOffset + bv.byteLength <= bufLen, `${label}: bufferView[${vi}] bounds`);
    assert.equal(bv.byteOffset % 4, 0, `${label}: bufferView[${vi}] 4B alignment`);
    assert.equal(bv.byteStride ?? 0, 0, `${label}: bufferView[${vi}] byteStride must be 0/omitted`);
  }

  const readAccessorValues = (accId, expectedType) => {
    const a = doc.accessors[accId];
    assert.ok(a, `${label}: accessor[${accId}] missing`);
    assert.equal(a.sparse, undefined, `${label}: accessor[${accId}] must not be sparse`);
    assert.equal(a.type, expectedType, `${label}: accessor[${accId}] type`);
    const bv = doc.bufferViews[a.bufferView];
    const ct = a.componentType;
    const isScalar = expectedType === 'SCALAR';
    const elemBytes = ct === 5121 ? 1 : ct === 5123 ? 2 : 4;
    const comps = isScalar ? 1 : expectedType === 'VEC2' ? 2 : 3;
    const aOff = a.byteOffset ?? 0;
    assert.equal((bv.byteOffset + aOff) % elemBytes, 0, `${label}: accessor[${accId}] alignment`);
    assert.equal(aOff % elemBytes, 0, `${label}: accessor[${accId}] offset alignment`);
    assert.ok(a.count > 0 && a.count <= 16_777_216, `${label}: accessor[${accId}] count`);
    if (isScalar) {
      assert.ok(ct === 5121 || ct === 5123 || ct === 5125, `${label}: index componentType ${ct}`);
      assert.ok(!a.normalized, `${label}: indices must not be normalized`);
      assert.equal(a.count % 3, 0, `${label}: index count must be divisible by 3`);
    } else {
      assert.equal(ct, 5126, `${label}: attribute componentType must be FLOAT`);
    }
    const start = bv.byteOffset + aOff;
    const totalBytes = a.count * comps * elemBytes;
    assert.ok(aOff + totalBytes <= bv.byteLength, `${label}: accessor[${accId}] exceeds bufferView`);
    const out = new Array(a.count * comps);
    for (let i = 0; i < a.count * comps; i++) {
      const p = start + i * elemBytes;
      if (ct === 5126) {
        const f = binDv.getFloat32(p, true);
        assert.ok(Number.isFinite(f), `${label}: accessor[${accId}] non-finite float`);
        out[i] = f;
      } else if (ct === 5125) {
        out[i] = binDv.getUint32(p, true);
      } else if (ct === 5123) {
        out[i] = binDv.getUint16(p, true);
      } else {
        out[i] = binDv.getUint8(p);
      }
    }
    return { accessor: a, values: out };
  };

  // Validate default scene node hierarchy & reconstruct world bounds
  const sceneIdx = doc.scene ?? 0;
  assert.ok(sceneIdx < doc.scenes.length, `${label}: missing default scene`);
  const seenNodes = new Set();
  const nodeNames = [];
  let minX = Infinity; let minY = Infinity; let minZ = Infinity;
  let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
  let totalVerts = 0;
  let totalTris = 0;

  const visit = (nodeIdx, parentT) => {
    assert.ok(nodeIdx >= 0 && nodeIdx < doc.nodes.length, `${label}: node index out of range`);
    assert.ok(!seenNodes.has(nodeIdx), `${label}: duplicate/cyclic node ${nodeIdx}`);
    seenNodes.add(nodeIdx);
    const node = doc.nodes[nodeIdx];
    const t = node.translation ?? [0, 0, 0];
    assert.equal(t.length, 3, `${label}: node translation length`);
    assert.ok(t.every(Number.isFinite), `${label}: node translation finite`);
    assert.equal(node.rotation, undefined, `${label}: root part node expects identity rotation`);
    assert.equal(node.scale, undefined, `${label}: root part node expects unit scale`);
    assert.equal(node.matrix, undefined, `${label}: root part node expects TRS, not matrix`);
    const wt = [parentT[0] + t[0], parentT[1] + t[1], parentT[2] + t[2]];

    if (node.mesh !== undefined) {
      nodeNames.push(node.name);
      const mesh = doc.meshes[node.mesh];
      assert.ok(mesh && mesh.primitives.length > 0, `${label}: mesh[${node.mesh}] missing`);
      for (const prim of mesh.primitives) {
        assert.equal(prim.mode, 4, `${label}: primitive mode must be TRIANGLES (4)`);
        assert.ok(prim.material >= 0 && prim.material < doc.materials.length, `${label}: primitive material range`);
        const pos = readAccessorValues(prim.attributes.POSITION, 'VEC3');
        const nrm = readAccessorValues(prim.attributes.NORMAL, 'VEC3');
        const uv = readAccessorValues(prim.attributes.TEXCOORD_0, 'VEC2');
        const idx = readAccessorValues(prim.indices, 'SCALAR');
        const vCount = pos.accessor.count;
        assert.equal(nrm.accessor.count, vCount, `${label}: NORMAL count == POSITION count`);
        assert.equal(uv.accessor.count, vCount, `${label}: TEXCOORD_0 count == POSITION count`);

        // Verify exact POSITION accessor min/max
        assert.equal(pos.accessor.min?.length, 3, `${label}: POSITION min required`);
        assert.equal(pos.accessor.max?.length, 3, `${label}: POSITION max required`);
        const pMin = [Infinity, Infinity, Infinity];
        const pMax = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < vCount; i++) {
          const px = pos.values[i * 3];
          const py = pos.values[i * 3 + 1];
          const pz = pos.values[i * 3 + 2];
          if (px < pMin[0]) pMin[0] = px; if (px > pMax[0]) pMax[0] = px;
          if (py < pMin[1]) pMin[1] = py; if (py > pMax[1]) pMax[1] = py;
          if (pz < pMin[2]) pMin[2] = pz; if (pz > pMax[2]) pMax[2] = pz;
          const wx = px + wt[0];
          const wy = py + wt[1];
          const wz = pz + wt[2];
          if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
          if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;

          const nx = nrm.values[i * 3];
          const ny = nrm.values[i * 3 + 1];
          const nz = nrm.values[i * 3 + 2];
          const nLen = Math.hypot(nx, ny, nz);
          assert.ok(Math.abs(nLen - 1.0) < 1e-3, `${label}: non-unit normal len=${nLen}`);
        }
        for (let a = 0; a < 3; a++) {
          assert.ok(Math.abs(pos.accessor.min[a] - pMin[a]) < 1e-6, `${label}: POSITION min[${a}] mismatch`);
          assert.ok(Math.abs(pos.accessor.max[a] - pMax[a]) < 1e-6, `${label}: POSITION max[${a}] mismatch`);
        }
        for (const k of idx.values) {
          assert.ok(k >= 0 && k < vCount, `${label}: index ${k} out of range [0, ${vCount})`);
        }
        totalVerts += vCount;
        totalTris += idx.values.length / 3;
      }
    }
    for (const child of node.children ?? []) visit(child, wt);
  };

  for (const rootIdx of doc.scenes[sceneIdx].nodes) {
    visit(rootIdx, [0, 0, 0]);
  }
  assert.ok(nodeNames.length > 0, `${label}: must emit >= 1 mesh node`);
  assert.equal(new Set(nodeNames).size, nodeNames.length, `${label}: node names must be unique`);

  return {
    doc,
    nodeNames,
    totalVerts,
    totalTris,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
  };
}

function assertCenteredFloorMeters(parsed, report, label, tolM = 1e-3) {
  const { min, max } = parsed.bounds;
  assert.ok(Math.abs(min[1]) < 1e-4, `${label}: minY must be floor-seated at 0 (got ${min[1]})`);
  assert.ok(Math.abs((min[0] + max[0]) * 0.5) < 1e-4, `${label}: X must be centered (got ${(min[0] + max[0]) * 0.5})`);
  assert.ok(Math.abs((min[2] + max[2]) * 0.5) < 1e-4, `${label}: Z must be centered (got ${(min[2] + max[2]) * 0.5})`);
  if (Array.isArray(report.envelopeMm) && report.envelopeMm.length === 3 && !report.printParts?.length) {
    const sx = max[0] - min[0];
    const sy = max[1] - min[1];
    const sz = max[2] - min[2];
    const [ex, ey, ez] = report.envelopeMm.map((v) => v * 0.001);
    assert.ok(Math.abs(sx - ex) < tolM, `${label}: sx=${sx} vs env=${ex}`);
    assert.ok(Math.abs(sy - ey) < tolM, `${label}: sy=${sy} vs env=${ey}`);
    assert.ok(Math.abs(sz - ez) < tolM, `${label}: sz=${sz} vs env=${ez}`);
  }
}

function assertManifestMatchesGlb(manifest, parsed, glbBytes, label) {
  assert.equal(manifest.schema_version, 1, `${label}: schema_version`);
  assert.equal(manifest.origin_convention, 'floor_center_y_up_m', `${label}: origin_convention`);
  assert.equal(manifest.glb_sha256, sha256Hex(glbBytes), `${label}: glb_sha256 mismatch`);
  assert.deepEqual(
    manifest.parts.map((p) => p.part_id),
    parsed.nodeNames,
    `${label}: manifest part_ids must match GLB node names 1-to-1`,
  );
  assert.ok(Array.isArray(manifest.parity_scores), `${label}: parity_scores array`);
  for (const part of manifest.parts) {
    const len = Math.hypot(part.insert_axis_unit[0], part.insert_axis_unit[1], part.insert_axis_unit[2]);
    assert.ok(Math.abs(len - 1.0) < 1e-3, `${label}: ${part.part_id} insert_axis_unit len=${len}`);
    assert.ok(part.explode_dist_m > 0, `${label}: ${part.part_id} explode_dist_m > 0`);
  }
}

console.log('Testing GLB 2.0 & Contract 2 scene manifest exporter...');
const forge = await createForge();

// 1. Planter (in_frac units, cut_ref fractional inches, includeProxies for wet_soil_bed)
{
  const spec = { kind: 'planter', length: '36 in', width: '16 in', height: '28 in', slatRows: 4 };
  const rep = forge.design(spec);
  const glb = rep.toGLB();
  const parsed = validateGlbForBloodshot(glb, 'planter');
  assertCenteredFloorMeters(parsed, rep, 'planter', 0.002);
  const manifest = rep.toSceneManifest({ glbBytes: glb, units: 'in_frac', fractionDenom: 16 });
  assertManifestMatchesGlb(manifest, parsed, glb, 'planter');
  assert.equal(manifest.units_display.units, 'in_frac');
  const withCut = manifest.parts.filter((p) => p.cut_ref !== null);
  assert.ok(withCut.length > 0, 'planter: expected cut_ref links on structural parts');
  assert.ok(withCut.some((p) => p.cut_ref.display.includes('"')), 'planter: cut_ref.display must use fractional inches');
  assert.ok(manifest.parts.every((p) => p.part_id !== 'wet_soil_bed'), 'planter: default omits wet_soil_bed proxy');

  const glbProxy = rep.toGLB({ includeProxies: true });
  const parsedProxy = validateGlbForBloodshot(glbProxy, 'planter+proxies');
  const manProxy = rep.toSceneManifest({ glbBytes: glbProxy, includeProxies: true });
  assertManifestMatchesGlb(manProxy, parsedProxy, glbProxy, 'planter+proxies');
  const soil = manProxy.parts.find((p) => p.part_id === 'wet_soil_bed');
  assert.ok(soil && soil.role === 'proxy', 'planter+proxies: wet_soil_bed must be role=proxy');
  console.log(`  PASS  planter (${parsed.nodeNames.length} nodes, ${withCut.length} cut refs, proxy opt-in, ${glb.byteLength} B)`);
}

// 2. Enclosure (printParts default = 2 watertight shells vs usePrintParts: false)
{
  const rep = forge.design({ kind: 'enclosure', length: 120, width: 80, height: 40, wall: 2.5, cornerR: 4 });
  const glbPrint = rep.toGLB();
  const parsedPrint = validateGlbForBloodshot(glbPrint, 'enclosure-print');
  assert.equal(parsedPrint.nodeNames.length, 2, 'enclosure default should export 2 printParts');
  assertCenteredFloorMeters(parsedPrint, rep, 'enclosure-print');
  const manPrint = rep.toSceneManifest({ glbBytes: glbPrint });
  assertManifestMatchesGlb(manPrint, parsedPrint, glbPrint, 'enclosure-print');

  const glbRaw = rep.toGLB({ usePrintParts: false });
  const parsedRaw = validateGlbForBloodshot(glbRaw, 'enclosure-raw');
  assert.ok(parsedRaw.nodeNames.length > 2, 'enclosure usePrintParts:false should export individual parts');
  console.log(`  PASS  enclosure (printParts=${parsedPrint.nodeNames.length}, raw=${parsedRaw.nodeNames.length})`);
}

// 3. Workbench, Frame (fea_peak_ratio), Trailer, Fountain (smooth crease normals)
{
  const wb = forge.design({ kind: 'workbench', length: '60 in', width: '28 in', height: '36 in' });
  const wbGlb = wb.toGLB();
  const wbParsed = validateGlbForBloodshot(wbGlb, 'workbench');
  const wbMan = wb.toSceneManifest({ glbBytes: wbGlb });
  assertManifestMatchesGlb(wbMan, wbParsed, wbGlb, 'workbench');
  assert.ok(wbMan.parts.some((p) => p.cut_ref !== null || p.bom_ref !== null), 'workbench: cut_ref or bom_ref expected');

  const tr = forge.design({ kind: 'trailer', bedLen: '8 ft', bedWidth: '5 ft', capacity: '3000 lb' });
  const trGlb = tr.toGLB();
  const trParsed = validateGlbForBloodshot(trGlb, 'trailer');
  const trMan = tr.toSceneManifest({ glbBytes: trGlb });
  assertManifestMatchesGlb(trMan, trParsed, trGlb, 'trailer');

  const ft = forge.design({ kind: 'fountain', basinRadius: 200, basinHeight: 160, draftDeg: 3 });
  const ftGlb = ft.toGLB();
  const ftParsed = validateGlbForBloodshot(ftGlb, 'fountain');
  const ftMan = ft.toSceneManifest({ glbBytes: ftGlb });
  assertManifestMatchesGlb(ftMan, ftParsed, ftGlb, 'fountain');
  assert.ok(ftParsed.totalVerts < ftParsed.totalTris * 3, `fountain: smooth normals should share verts (${ftParsed.totalVerts} < ${ftParsed.totalTris * 3})`);

  const fr = forge.design({
    kind: 'frame',
    title: 'Test Portal Frame',
    nodes: { A: [0, 0, 0], B: [0, 1000, 0], C: [1000, 1000, 0], D: [1000, 0, 0] },
    supports: { A: 'fixed', D: 'fixed' },
    members: [
      { name: 'col_l', ni: 'A', nj: 'B', section: 'shs_2x2x0120' },
      { name: 'beam', ni: 'B', nj: 'C', section: 'shs_2x2x0120' },
      { name: 'col_r', ni: 'C', nj: 'D', section: 'shs_2x2x0120' },
    ],
    loads: [{ kind: 'memberPoint', target: 'beam', dir: 'FY', mag: -1000, x: 500 }],
  });
  const frGlb = fr.toGLB();
  const frParsed = validateGlbForBloodshot(frGlb, 'frame');
  const frMan = fr.toSceneManifest({ glbBytes: frGlb });
  assertManifestMatchesGlb(frMan, frParsed, frGlb, 'frame');
  assert.ok(frMan.parts.some((p) => p.fea_peak_ratio !== null && p.fea_peak_ratio > 0), 'frame: expected fea_peak_ratio populated');
  console.log(`  PASS  workbench (${wbParsed.nodeNames.length}), trailer (${trParsed.nodeNames.length}), fountain (${ftParsed.nodeNames.length}, smooth ${ftParsed.totalVerts}/${ftParsed.totalTris * 3}), frame (${frParsed.nodeNames.length})`);
}

// 4. Assembly with poses, keepout exclusion, duplicate part name dedup, and feaMember link
{
  const rep = forge.design({
    kind: 'assembly',
    title: 'Posed Mechanism',
    parts: [
      { name: 'dup_part', shape: 'box', sx: 120, sy: 20, sz: 80, translate: [0, 10, 0], material: 'steel_a500b' },
      { name: 'dup_part', shape: 'box', sx: 20, sy: 100, sz: 20, translate: [0, 70, 0], material: 'al_6061_t6', feaMember: 'M1' },
      { name: 'dup_part', shape: 'box', sx: 20, sy: 60, sz: 20, translate: [40, 50, 0], material: 'al_6061_t6' },
      { name: 'no_go_zone', shape: 'box', sx: 40, sy: 40, sz: 40, translate: [0, 140, 0], role: 'keepout' },
    ],
    fea: {
      nodes: { N0: [0, 0, 0], N1: [0, 120, 0] },
      supports: { N0: 'fixed' },
      members: [{ name: 'M1', ni: 'N0', nj: 'N1', section: 'shs_1x1x0083', material: 'al_6061_t6' }],
      loads: [{ kind: 'nodal', target: 'N1', dir: 'FX', mag: 100 }],
    },
    poses: {
      raised: { dup_part: { translate: [0, 40, 0] } },
    },
  });
  // Direct Solid exportGLB / buildSceneManifest also works
  const standaloneBox = forge.Solid.box(50, 50, 50, true, { name: 'solo_cube', material: 'PLA' }).translate(0, 25, 0);
  const soloGlb = exportGLB(standaloneBox);
  const soloParsed = validateGlbForBloodshot(soloGlb, 'solo');
  const soloMan = buildSceneManifest(standaloneBox, { glbBytes: soloGlb });
  assertManifestMatchesGlb(soloMan, soloParsed, soloGlb, 'solo');

  const glb = rep.toGLB();
  const parsed = validateGlbForBloodshot(glb, 'assembly-posed');
  assert.deepEqual(parsed.nodeNames, ['dup_part', 'dup_part_2', 'dup_part_3'], 'duplicate names must be deduplicated uniquely & keepout excluded');
  const man = rep.toSceneManifest({ glbBytes: glb });
  assertManifestMatchesGlb(man, parsed, glb, 'assembly-posed');
  assert.ok(man.poses.raised?.parts?.length === 3, 'pose entry expected with 3 real parts');
  const armPose = man.poses.raised.parts.find((p) => p.part_id === 'dup_part_2');
  assert.ok(armPose && Math.abs(armPose.delta_translation_m[1] - 0.04) < 1e-4, `raised arm delta Y should be +0.04m, got ${armPose?.delta_translation_m?.[1]}`);

  const posedGlb = rep.toGLB({ pose: 'raised' });
  const posedParsed = validateGlbForBloodshot(posedGlb, 'assembly-pose-raised');
  assert.equal(posedParsed.nodeNames.length, 3);
  console.log('  PASS  assembly (keepout excluded, unique dedup, pose delta +0.04m, standalone Solid)');
}

// 5. CLI --glb --scene-manifest --include-proxies
const tmpDir = mkdtempSync(join(tmpdir(), 'bf-glb-cli-'));
try {
  const specPath = join(tmpDir, 'planter.json');
  writeFileSync(specPath, JSON.stringify({ kind: 'planter', length: '36 in', width: '16 in', height: '28 in', slatRows: 4 }));
  const cliOut = execFileSync(process.execPath, [
    CLI, 'design',
    '--spec', specPath,
    '--units', 'in_frac',
    '--glb',
    '--scene-manifest',
    '--include-proxies',
    '--out-dir', tmpDir,
    '--out-name', 'cedar',
  ], { cwd: ROOT, encoding: 'utf8' });
  const cliJson = JSON.parse(cliOut);
  assert.ok(cliJson.filesWritten.some((f) => f.endsWith('cedar.glb')), 'CLI must write cedar.glb');
  assert.ok(cliJson.filesWritten.some((f) => f.endsWith('cedar.scene-manifest.json')), 'CLI must write cedar.scene-manifest.json');
  const diskGlb = new Uint8Array(readFileSync(join(tmpDir, 'cedar.glb')));
  const diskMan = JSON.parse(readFileSync(join(tmpDir, 'cedar.scene-manifest.json'), 'utf8'));
  const diskParsed = validateGlbForBloodshot(diskGlb, 'cli');
  assertManifestMatchesGlb(diskMan, diskParsed, diskGlb, 'cli');
  assert.equal(diskMan.glb_path, 'cedar.glb');
  assert.equal(diskMan.report_path, 'cedar.report.json');
  assert.ok(diskMan.parts.some((p) => p.part_id === 'wet_soil_bed'), 'CLI --include-proxies must include wet_soil_bed');
  console.log(`  PASS  CLI --glb --scene-manifest --include-proxies (${diskGlb.byteLength} B)`);

  // 6. Local stdio MCP export_artifacts({ glb: true, sceneManifest: true })
  const mcpDir = join(tmpDir, 'mcp_out');
  const child = spawn(process.execPath, [MCP], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;
  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.id && pending.has(msg.id)) {
      const fn = pending.get(msg.id);
      pending.delete(msg.id);
      fn(msg);
    }
  });
  const callMcp = (method, params) => new Promise((res, rej) => {
    const id = nextId++;
    const timer = setTimeout(() => rej(new Error(`MCP timeout: ${method}`)), 15000);
    pending.set(id, (msg) => { clearTimeout(timer); res(msg); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  try {
    await callMcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-glb', version: '1.0' } });
    const dRes = await callMcp('tools/call', {
      name: 'design',
      arguments: { buildId: 'p1', spec: { kind: 'planter', length: '36 in', width: '16 in', height: '28 in' }, includeBlueprintPng: false },
    });
    assert.ok(!dRes.result?.isError, `MCP design error: ${JSON.stringify(dRes)}`);
    const eRes = await callMcp('tools/call', {
      name: 'export_artifacts',
      arguments: { buildId: 'p1', outDir: mcpDir, name: 'mcp_planter', glb: true, sceneManifest: true, units: 'in_frac' },
    });
    assert.ok(!eRes.result?.isError, `MCP export_artifacts error: ${JSON.stringify(eRes)}`);
    const eJson = JSON.parse(eRes.result.content[0].text);
    assert.ok(eJson.filesWritten.some((f) => f.endsWith('mcp_planter.glb')), 'MCP must write .glb');
    assert.ok(eJson.filesWritten.some((f) => f.endsWith('mcp_planter.scene-manifest.json')), 'MCP must write .scene-manifest.json');
    const mcpGlb = new Uint8Array(readFileSync(join(mcpDir, 'mcp_planter.glb')));
    const mcpMan = JSON.parse(readFileSync(join(mcpDir, 'mcp_planter.scene-manifest.json'), 'utf8'));
    assertManifestMatchesGlb(mcpMan, validateGlbForBloodshot(mcpGlb, 'mcp'), mcpGlb, 'mcp');
    console.log(`  PASS  Local MCP export_artifacts ({ glb, sceneManifest }) (${mcpGlb.byteLength} B)`);
  } finally {
    child.kill();
    rl.close();
  }

  // 7. Remote Worker MCP bundled export_inline({ glb: true, sceneManifest: true })
  execFileSync(process.execPath, [WORKER_BUNDLE_SCRIPT], { cwd: ROOT, stdio: 'pipe' });
  const workerSrc = readFileSync(resolve(WORKER_DIST, 'worker.mjs'), 'utf8');
  const patchedWorkerSrc = workerSrc.replace(
    /^import\s+(polyWasm|stiffWasm|renderWasm)\s+from\s+'\.\/(blood_(?:poly|stiff|render)\.wasm)';$/gm,
    (_, ident, file) => `const ${ident} = new WebAssembly.Module(__bfReadFileSync(${JSON.stringify(resolve(WORKER_DIST, file))}));`,
  );
  const workerEntry = join(tmpDir, 'worker_glb.test.mjs');
  writeFileSync(workerEntry, `import { readFileSync as __bfReadFileSync } from 'node:fs';\n${patchedWorkerSrc}`, 'utf8');
  const { default: workerHandler } = await import(pathToFileURL(workerEntry).href);
  const wResp = await workerHandler.fetch(new Request('https://blood-forge-mcp.example/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'export_inline',
        arguments: {
          spec: { kind: 'planter', length: '36 in', width: '16 in', height: '28 in' },
          glb: true,
          sceneManifest: true,
          units: 'in_frac',
        },
      },
    }),
  }));
  const wBody = await wResp.json();
  assert.ok(!wBody.result?.isError, `Worker export_inline error: ${JSON.stringify(wBody)}`);
  const wPayload = JSON.parse(wBody.result.content[0].text);
  assert.ok(wPayload.artifacts?.glbBase64?.length > 100, 'Worker must return glbBase64');
  assert.ok(wPayload.artifacts?.sceneManifest, 'Worker must return sceneManifest');
  const wGlb = new Uint8Array(Buffer.from(wPayload.artifacts.glbBase64, 'base64'));
  assertManifestMatchesGlb(wPayload.artifacts.sceneManifest, validateGlbForBloodshot(wGlb, 'worker'), wGlb, 'worker');
  console.log(`  PASS  Worker MCP export_inline ({ glb, sceneManifest }) (${wGlb.byteLength} B)`);
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

console.log('\nALL GLB 2.0 & scene manifest tests PASSED');

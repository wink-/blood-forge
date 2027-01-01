// Blood Forge Studio v2 — End-to-End Interactive Build Companion & Video Engine
// Zero external dependencies, zero CDN requests, offline single-file safe.
// Features:
//   - Per-part WebGPU + WebGL2 PBR/wood-grain renderer with CAD crease outlines
//   - Dynamic 60 FPS fly-ins, hinged door swings, removable top lift, bowl drops, explode
//   - Animated dashed fastener trajectories & translucent amber spacer blocks
//   - Exact raycast Click-to-Trace (3D <-> Part Key <-> Cut-List <-> Step Card)
//   - Page-2 Pre-Flight & BOM dashboard with localStorage checklists
//   - Embedded 1D Cut-List SVG, 2D Sheet-Nest SVG & 1:1 printable Template SVG
//   - Deterministic Video Timeline + Broadcast Lower-Third HUD + one-click MediaRecorder export
//   - Live Blood WASM Customize drawer + Shop Packet exports (.STL, .3MF, .GLB, manifest, MD)

const _sv2_WGSL_SOLID = `
struct FrameUni {
  viewProj: mat4x4<f32>,
  eyePos: vec4<f32>,
  clipCfg: vec4<f32>, // x: clipZ, y: clipZOn, z: clipY, w: clipYOn
  lightA: vec4<f32>,
  lightB: vec4<f32>,
}
struct PartUni {
  modelMat: mat4x4<f32>,
  tintMode: vec4<f32>, // rgb: tint/highlight color, w: mixAmt (0=built, >0 highlight)
  extra: vec4<f32>,    // x: alpha, y: grainCode (0 none, 1 x, 2 y, 3 z), z: dimMul, w: selected
}
@group(0) @binding(0) var<uniform> uFrame: FrameUni;
@group(1) @binding(0) var<uniform> uPart: PartUni;

struct VIn {
  @location(0) pos: vec3<f32>,
  @location(1) nrm: vec3<f32>,
  @location(2) col: vec3<f32>,
  @location(3) matInfo: vec4<f32>, // x: rough, y: metal, z: grainCode
}
struct VOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) wPos: vec3<f32>,
  @location(1) wNrm: vec3<f32>,
  @location(2) lPos: vec3<f32>,
  @location(3) baseCol: vec3<f32>,
  @location(4) matInfo: vec4<f32>,
}

@vertex
fn vsMain(vi: VIn) -> VOut {
  var vo: VOut;
  let wp = uPart.modelMat * vec4<f32>(vi.pos, 1.0);
  vo.clipPos = uFrame.viewProj * wp;
  vo.wPos = wp.xyz;
  vo.wNrm = (uPart.modelMat * vec4<f32>(vi.nrm, 0.0)).xyz;
  vo.lPos = vi.pos;
  vo.baseCol = vi.col;
  vo.matInfo = vi.matInfo;
  return vo;
}

@fragment
fn fsMain(fi: VOut, @builtin(front_facing) isFront: bool) -> @location(0) vec4<f32> {
  if (uFrame.clipCfg.y > 0.5 && fi.wPos.z > uFrame.clipCfg.x) { discard; }
  if (uFrame.clipCfg.w > 0.5 && fi.wPos.y > uFrame.clipCfg.z) { discard; }

  var nV = normalize(fi.wNrm);
  if (!isFront) { nV = -nV; }
  let vV = normalize(uFrame.eyePos.xyz - fi.wPos);
  let lA = normalize(uFrame.lightA.xyz);
  let lB = normalize(uFrame.lightB.xyz);

  var albedo = fi.baseCol;
  // Subtle procedural wood grain along part's grainAxis (local coords)
  let gCode = i32(fi.matInfo.z + 0.5);
  if (gCode > 0) {
    var crossCoord = fi.lPos.x + fi.lPos.z * 0.65;
    var alongCoord = fi.lPos.y;
    if (gCode == 1) { crossCoord = fi.lPos.y + fi.lPos.z * 0.85; alongCoord = fi.lPos.x; }
    else if (gCode == 3) { crossCoord = fi.lPos.y + fi.lPos.x * 0.85; alongCoord = fi.lPos.z; }
    let ring = sin(crossCoord * 0.24 + sin(alongCoord * 0.015) * 2.2) * 0.5 + 0.5;
    let fine = sin(crossCoord * 0.95 + alongCoord * 0.008) * 0.5 + 0.5;
    let gMod = 0.90 + ring * 0.14 + fine * 0.05;
    albedo = albedo * gMod;
  }

  let ndlA = max(dot(nV, lA), 0.0);
  let ndlB = max(dot(nV, lB), 0.0);
  let hemi = 0.5 + 0.5 * nV.y;
  let rough = clamp(fi.matInfo.x, 0.1, 0.98);
  let metal = clamp(fi.matInfo.y, 0.0, 1.0);
  let hA = normalize(lA + vV);
  let shin = mix(84.0, 10.0, rough * rough);
  let spec = pow(max(dot(nV, hA), 0.0), shin) * mix(0.20, 0.92, metal) * (1.0 - rough * 0.6);
  let fres = pow(1.0 - max(dot(nV, vV), 0.0), 3.0) * 0.16;

  var lit = albedo * (0.28 + 0.16 * hemi + ndlA * 0.72 + ndlB * 0.28) + vec3<f32>(spec * 0.95 + fres * mix(0.18, 0.85, metal));
  lit = lit * uPart.extra.z;
  if (!isFront) { lit = lit * 0.78; }
  if (uPart.tintMode.w > 0.001) {
    lit = mix(lit, uPart.tintMode.rgb, clamp(uPart.tintMode.w, 0.0, 0.90));
  }
  if (uPart.extra.w > 0.5) {
    lit = mix(lit, vec3<f32>(0.22, 0.74, 0.97), 0.16 + fres * 1.4);
  }
  let gamma = pow(max(lit, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(gamma, uPart.extra.x);
}
`;

const _sv2_WGSL_LINE = `
struct FrameUni {
  viewProj: mat4x4<f32>,
  eyePos: vec4<f32>,
  clipCfg: vec4<f32>,
  lightA: vec4<f32>,
  lightB: vec4<f32>,
}
struct LineUni {
  modelMat: mat4x4<f32>,
  overrideCol: vec4<f32>, // w > 0 => override vertex colors
}
@group(0) @binding(0) var<uniform> uFrame: FrameUni;
@group(1) @binding(0) var<uniform> uLine: LineUni;

struct LIn {
  @location(0) pos: vec3<f32>,
  @location(1) col: vec3<f32>,
}
struct LOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) wPos: vec3<f32>,
  @location(1) col: vec3<f32>,
}

@vertex
fn vsLine(li: LIn) -> LOut {
  var lo: LOut;
  let wp = uLine.modelMat * vec4<f32>(li.pos, 1.0);
  lo.clipPos = uFrame.viewProj * wp;
  lo.wPos = wp.xyz;
  lo.col = select(li.col, uLine.overrideCol.rgb, uLine.overrideCol.w > 0.5);
  return lo;
}

@fragment
fn fsLine(lo: LOut) -> @location(0) vec4<f32> {
  if (uFrame.clipCfg.y > 0.5 && lo.wPos.z > uFrame.clipCfg.x) { discard; }
  if (uFrame.clipCfg.w > 0.5 && lo.wPos.y > uFrame.clipCfg.z) { discard; }
  return vec4<f32>(lo.col, 1.0);
}
`;

// Column-major 4x4 helpers (prefixed _sv2_ to avoid collisions)
function _sv2_mat4Id() {
  const m = new Float32Array(16);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  return m;
}

function _sv2_mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function _sv2_mat4Trans(x, y, z) {
  const m = _sv2_mat4Id();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

function _sv2_mat4RotX(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = _sv2_mat4Id();
  m[5] = c; m[6] = s;
  m[9] = -s; m[10] = c;
  return m;
}

function _sv2_mat4RotY(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = _sv2_mat4Id();
  m[0] = c; m[2] = -s;
  m[8] = s; m[10] = c;
  return m;
}

function _sv2_mat4RotZ(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = _sv2_mat4Id();
  m[0] = c; m[1] = s;
  m[4] = -s; m[5] = c;
  return m;
}

function _sv2_mat4Persp(fovy, aspect, near, far) {
  const f = 1.0 / Math.tan(fovy * 0.5);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = far / (near - far);
  m[11] = -1;
  m[14] = (far * near) / (near - far);
  return m;
}

function _sv2_mat4LookAt(eye, focus, up = [0, 1, 0]) {
  let zx = eye[0] - focus[0], zy = eye[1] - focus[1], zz = eye[2] - focus[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const m = new Float32Array(16);
  m[0] = xx; m[4] = xy; m[8] = xz; m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[1] = yx; m[5] = yy; m[9] = yz; m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[2] = zx; m[6] = zy; m[10] = zz; m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

function _sv2_mat4InvRigid(m) {
  // Inverse of rigid transform (rotation + translation)
  const o = new Float32Array(16);
  o[0] = m[0]; o[1] = m[4]; o[2] = m[8];
  o[4] = m[1]; o[5] = m[5]; o[6] = m[9];
  o[8] = m[2]; o[9] = m[6]; o[10] = m[10];
  const tx = m[12], ty = m[13], tz = m[14];
  o[12] = -(o[0] * tx + o[4] * ty + o[8] * tz);
  o[13] = -(o[1] * tx + o[5] * ty + o[9] * tz);
  o[14] = -(o[2] * tx + o[6] * ty + o[10] * tz);
  o[15] = 1;
  return o;
}

function _sv2_transformPt(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

function _sv2_transformDir(m, d) {
  return [
    m[0] * d[0] + m[4] * d[1] + m[8] * d[2],
    m[1] * d[0] + m[5] * d[1] + m[9] * d[2],
    m[2] * d[0] + m[6] * d[1] + m[10] * d[2],
  ];
}

function _sv2_grainCode(axis) {
  if (axis === 'x') return 1;
  if (axis === 'y') return 2;
  if (axis === 'z') return 3;
  return 0;
}

function _sv2_esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function _sv2_download(bytes, filename, mime = 'application/octet-stream') {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Packs a Blood Forge Solid into interleaved GPU vertex buffer + sharp crease CAD edges.
 */
function _sv2_packPart(solid, grainAxis) {
  const v = solid.verts;
  const t = solid.tris;
  const nTri = (t.length / 3) | 0;
  const col = solid.color || [0.7, 0.52, 0.32];
  const rough = solid.roughness ?? 0.72;
  const metal = solid.metalness ?? 0.0;
  const gCode = solid.role === 'cots' ? 0 : _sv2_grainCode(grainAxis);

  const verts = new Float32Array(nTri * 3 * 13);
  const faceN = new Float32Array(nTri * 3);

  for (let i = 0; i < nTri; i++) {
    const i0 = t[i * 3] * 3;
    const i1 = t[i * 3 + 1] * 3;
    const i2 = t[i * 3 + 2] * 3;
    const ax = v[i0], ay = v[i0 + 1], az = v[i0 + 2];
    const bx = v[i1], by = v[i1 + 1], bz = v[i1 + 2];
    const cx = v[i2], cy = v[i2 + 1], cz = v[i2 + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    faceN[i * 3] = nx; faceN[i * 3 + 1] = ny; faceN[i * 3 + 2] = nz;

    const base = i * 39;
    const pts = [[ax, ay, az], [bx, by, bz], [cx, cy, cz]];
    for (let k = 0; k < 3; k++) {
      const o = base + k * 13;
      verts[o] = pts[k][0]; verts[o + 1] = pts[k][1]; verts[o + 2] = pts[k][2];
      verts[o + 3] = nx; verts[o + 4] = ny; verts[o + 5] = nz;
      verts[o + 6] = col[0]; verts[o + 7] = col[1]; verts[o + 8] = col[2];
      verts[o + 9] = rough; verts[o + 10] = metal; verts[o + 11] = gCode; verts[o + 12] = 0;
    }
  }

  // Extract crease/boundary edges (normal angle > 22 deg) using spatial vertex hash so split vertices match
  const qKey = (idx) => `${Math.round(v[idx * 3] * 100)},${Math.round(v[idx * 3 + 1] * 100)},${Math.round(v[idx * 3 + 2] * 100)}`;
  const edgeMap = new Map();
  for (let i = 0; i < nTri; i++) {
    const tri = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const ka = qKey(a);
      const kb = qKey(b);
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      let rec = edgeMap.get(key);
      if (!rec) {
        edgeMap.set(key, { a, b, f0: i, f1: -1 });
      } else if (rec.f1 === -1) {
        rec.f1 = i;
      }
    }
  }
  const cosThresh = Math.cos((22 * Math.PI) / 180);
  const edgePts = [];
  for (const rec of edgeMap.values()) {
    let keep = rec.f1 === -1;
    if (!keep) {
      const n0 = rec.f0 * 3;
      const n1 = rec.f1 * 3;
      const dot = faceN[n0] * faceN[n1] + faceN[n0 + 1] * faceN[n1 + 1] + faceN[n0 + 2] * faceN[n1 + 2];
      keep = dot < cosThresh;
    }
    if (keep) {
      edgePts.push(
        v[rec.a * 3], v[rec.a * 3 + 1], v[rec.a * 3 + 2], 0.08, 0.09, 0.11,
        v[rec.b * 3], v[rec.b * 3 + 1], v[rec.b * 3 + 2], 0.08, 0.09, 0.11,
      );
    }
  }
  const edges = new Float32Array(edgePts);
  const bb = solid.bbox();
  return {
    name: solid.name,
    role: solid.role || 'part',
    solid,
    verts,
    vertCount: nTri * 3,
    edges,
    edgeVertCount: (edges.length / 6) | 0,
    bbox: bb,
  };
}

function _sv2_buildGridLines(extentMm = 680, stepMm = 63.5, isLight = false) {
  const arr = [];
  const col = isLight ? [0.76, 0.79, 0.84] : [0.16, 0.21, 0.28];
  const axisColX = isLight ? [0.78, 0.35, 0.30] : [0.42, 0.20, 0.20];
  const axisColZ = isLight ? [0.22, 0.48, 0.72] : [0.18, 0.34, 0.50];
  const n = Math.ceil(extentMm / stepMm);
  for (let i = -n; i <= n; i++) {
    const p = i * stepMm;
    const isZero = i === 0;
    const cX = isZero ? axisColX : col;
    const cZ = isZero ? axisColZ : col;
    arr.push(-n * stepMm, -0.4, p, ...cX, n * stepMm, -0.4, p, ...cX);
    arr.push(p, -0.4, -n * stepMm, ...cZ, p, -0.4, n * stepMm, ...cZ);
  }
  return new Float32Array(arr);
}

function _sv2_hexToRgb(hex) {
  const s = String(hex || '#38bdf8').replace('#', '');
  const n = parseInt(s.length === 3 ? s.split('').map((c) => c + c).join('') : s, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function _sv2_pushBoxWire(out, center, size, colRgb) {
  const hx = size[0] * 0.5, hy = size[1] * 0.5, hz = size[2] * 0.5;
  const cx = center[0], cy = center[1], cz = center[2];
  const p = [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
    [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz],
    [cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz],
    [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
  ];
  const idx = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  for (const [a, b] of idx) {
    out.push(...p[a], ...colRgb, ...p[b], ...colRgb);
  }
}

function _sv2_pushDashedTraj(out, from, to, progress, colRgb) {
  const pr = Math.max(0.05, Math.min(1, progress));
  const segs = 9;
  const head = [
    from[0] + (to[0] - from[0]) * pr,
    from[1] + (to[1] - from[1]) * pr,
    from[2] + (to[2] - from[2]) * pr,
  ];
  for (let i = 0; i < segs; i += 2) {
    const t0 = Math.min(pr, i / segs);
    const t1 = Math.min(pr, (i + 1) / segs);
    if (t1 <= t0) break;
    out.push(
      from[0] + (to[0] - from[0]) * t0, from[1] + (to[1] - from[1]) * t0, from[2] + (to[2] - from[2]) * t0, ...colRgb,
      from[0] + (to[0] - from[0]) * t1, from[1] + (to[1] - from[1]) * t1, from[2] + (to[2] - from[2]) * t1, ...colRgb,
    );
  }
  // Tiny diamond arrowhead at tip
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  const s = 4.5;
  out.push(head[0], head[1], head[2], ...colRgb, head[0] - ux * s * 1.8 + uy * s, head[1] - uy * s * 1.8 - ux * s, head[2] - uz * s * 1.8, ...colRgb);
  out.push(head[0], head[1], head[2], ...colRgb, head[0] - ux * s * 1.8 - uy * s, head[1] - uy * s * 1.8 + ux * s, head[2] - uz * s * 1.8, ...colRgb);
}

/**
 * Dual WebGPU + WebGL2 per-part renderer. Uploads geometry once per rebuild;
 * zero buffer rebuilds during 60 FPS animation/video playback.
 */
async function _sv2_createRenderer(canvas, onWarn) {
  if (typeof navigator !== 'undefined' && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('No WebGPU adapter');
      const device = await adapter.requestDevice();
      device.addEventListener('uncapturederror', (ev) => onWarn(ev.error?.message || String(ev)));
      const ctx = canvas.getContext('webgpu');
      if (!ctx) throw new Error('No WebGPU canvas context');
      const format = navigator.gpu.getPreferredCanvasFormat();
      ctx.configure({ device, format, alphaMode: 'opaque' });

      device.pushErrorScope('validation');
      const sMod = device.createShaderModule({ label: 'sv2_solid', code: _sv2_WGSL_SOLID });
      const lMod = device.createShaderModule({ label: 'sv2_line', code: _sv2_WGSL_LINE });
      const frameBuf = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

      const frameBgl = device.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
      });
      const partBgl = device.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
      });
      const solidPipe = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [frameBgl, partBgl] }),
        vertex: {
          module: sMod, entryPoint: 'vsMain',
          buffers: [{
            arrayStride: 52,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x3' },
              { shaderLocation: 3, offset: 36, format: 'float32x4' },
            ],
          }],
        },
        fragment: { module: sMod, entryPoint: 'fsMain', targets: [{ format }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      });
      const linePipe = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [frameBgl, partBgl] }),
        vertex: {
          module: lMod, entryPoint: 'vsLine',
          buffers: [{
            arrayStride: 24,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
            ],
          }],
        },
        fragment: { module: lMod, entryPoint: 'fsLine', targets: [{ format }] },
        primitive: { topology: 'line-list' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
      });
      const frameBg = device.createBindGroup({ layout: frameBgl, entries: [{ binding: 0, resource: { buffer: frameBuf } }] });
      const err = await device.popErrorScope();
      if (err) throw new Error(err.message);

      let partObjs = [];
      let dynBuf = device.createBuffer({ size: 240000, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      let dynUniBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      let dynUniBg = device.createBindGroup({ layout: partBgl, entries: [{ binding: 0, resource: { buffer: dynUniBuf } }] });
      let depthTex = null;

      return {
        backend: 'WebGPU',
        uploadParts(packedParts) {
          for (const po of partObjs) {
            po.vBuf?.destroy();
            po.eBuf?.destroy();
            po.uBuf?.destroy();
            po.lBuf?.destroy();
          }
          partObjs = packedParts.map((pp) => {
            const vBuf = device.createBuffer({ size: Math.max(64, pp.verts.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
            device.queue.writeBuffer(vBuf, 0, pp.verts);
            const eBuf = pp.edgeVertCount > 0
              ? device.createBuffer({ size: Math.max(64, pp.edges.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST })
              : null;
            if (eBuf) device.queue.writeBuffer(eBuf, 0, pp.edges);
            const uBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            const lBuf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            return {
              name: pp.name,
              vertCount: pp.vertCount,
              edgeVertCount: pp.edgeVertCount,
              vBuf,
              eBuf,
              uBuf,
              lBuf,
              uBg: device.createBindGroup({ layout: partBgl, entries: [{ binding: 0, resource: { buffer: uBuf } }] }),
              lBg: device.createBindGroup({ layout: partBgl, entries: [{ binding: 0, resource: { buffer: lBuf } }] }),
            };
          });
        },
        drawScene({ frameUni, drawList, dynLines, clearRgb, onAfterSubmit }) {
          const curTex = ctx.getCurrentTexture();
          if (!depthTex || depthTex.width !== curTex.width || depthTex.height !== curTex.height) {
            depthTex?.destroy();
            depthTex = device.createTexture({
              size: [Math.max(1, curTex.width), Math.max(1, curTex.height)],
              format: 'depth24plus',
              usage: GPUTextureUsage.RENDER_ATTACHMENT,
            });
          }
          device.queue.writeBuffer(frameBuf, 0, frameUni);
          const partUniTmp = new Float32Array(24);
          const lineUniTmp = new Float32Array(20);

          const dynCount = dynLines ? (dynLines.length / 6) | 0 : 0;
          if (dynCount > 0) {
            if (dynLines.byteLength > dynBuf.size) {
              dynBuf.destroy();
              dynBuf = device.createBuffer({ size: Math.ceil(dynLines.byteLength * 1.5), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
            }
            device.queue.writeBuffer(dynBuf, 0, dynLines);
            lineUniTmp.set(_sv2_mat4Id(), 0);
            lineUniTmp[16] = 0; lineUniTmp[17] = 0; lineUniTmp[18] = 0; lineUniTmp[19] = 0;
            device.queue.writeBuffer(dynUniBuf, 0, lineUniTmp);
          }

          const byName = new Map(partObjs.map((p) => [p.name, p]));
          for (const d of drawList) {
            const po = byName.get(d.name);
            if (!po) continue;
            partUniTmp.set(d.modelMat, 0);
            partUniTmp[16] = d.tint[0]; partUniTmp[17] = d.tint[1]; partUniTmp[18] = d.tint[2]; partUniTmp[19] = d.tintMix;
            partUniTmp[20] = 1.0; partUniTmp[21] = 0; partUniTmp[22] = d.dimMul; partUniTmp[23] = d.selected ? 1.0 : 0.0;
            device.queue.writeBuffer(po.uBuf, 0, partUniTmp);

            lineUniTmp.set(d.modelMat, 0);
            lineUniTmp[16] = d.edgeCol[0]; lineUniTmp[17] = d.edgeCol[1]; lineUniTmp[18] = d.edgeCol[2]; lineUniTmp[19] = 1.0;
            device.queue.writeBuffer(po.lBuf, 0, lineUniTmp);
          }

          const enc = device.createCommandEncoder();
          const pass = enc.beginRenderPass({
            colorAttachments: [{
              view: curTex.createView(),
              clearValue: { r: clearRgb[0], g: clearRgb[1], b: clearRgb[2], a: 1.0 },
              loadOp: 'clear', storeOp: 'store',
            }],
            depthStencilAttachment: {
              view: depthTex.createView(),
              depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store',
            },
          });

          pass.setPipeline(solidPipe);
          pass.setBindGroup(0, frameBg);
          for (const d of drawList) {
            if (d.wireOnly) continue;
            const po = byName.get(d.name);
            if (!po || po.vertCount === 0) continue;
            pass.setBindGroup(1, po.uBg);
            pass.setVertexBuffer(0, po.vBuf);
            pass.draw(po.vertCount);
          }

          pass.setPipeline(linePipe);
          pass.setBindGroup(0, frameBg);
          for (const d of drawList) {
            const po = byName.get(d.name);
            if (!po || !po.eBuf || po.edgeVertCount === 0) continue;
            pass.setBindGroup(1, po.lBg);
            pass.setVertexBuffer(0, po.eBuf);
            pass.draw(po.edgeVertCount);
          }
          if (dynCount > 0) {
            pass.setBindGroup(1, dynUniBg);
            pass.setVertexBuffer(0, dynBuf);
            pass.draw(dynCount);
          }
          pass.end();
          device.queue.submit([enc.finish()]);
          if (onAfterSubmit) onAfterSubmit();
        },
      };
    } catch (e) {
      onWarn(`WebGPU unavailable (${e.message}), using WebGL2 renderer.`);
    }
  }

  // Full-featured WebGL2 fallback with per-part matrices, wood grain, edges, and clipping
  const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error('Neither WebGPU nor WebGL2 is available in this browser.');
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  };
  const sProg = gl.createProgram();
  gl.attachShader(sProg, compile(gl.VERTEX_SHADER, `#version 300 es
    layout(location=0) in vec3 pos; layout(location=1) in vec3 nrm; layout(location=2) in vec3 col; layout(location=3) in vec4 mr;
    uniform mat4 vp; uniform mat4 mm;
    out vec3 vW; out vec3 vL; out vec3 vN; out vec3 vC; out vec4 vM;
    void main(){ vec4 wp = mm * vec4(pos,1.0); vW=wp.xyz; vL=pos; vN=(mm*vec4(nrm,0.0)).xyz; vC=col; vM=mr; gl_Position=vp*wp; }`));
  gl.attachShader(sProg, compile(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    in vec3 vW; in vec3 vL; in vec3 vN; in vec3 vC; in vec4 vM;
    uniform vec4 eyePos; uniform vec4 clipCfg; uniform vec4 tint; uniform vec4 extra;
    uniform vec4 lightA; uniform vec4 lightB;
    out vec4 o;
    void main(){
      if(clipCfg.y>0.5 && vW.z>clipCfg.x) discard;
      if(clipCfg.w>0.5 && vW.y>clipCfg.z) discard;
      vec3 n = normalize(vN); if(!gl_FrontFacing) n = -n;
      vec3 v = normalize(eyePos.xyz - vW);
      vec3 la = normalize(lightA.xyz); vec3 lb = normalize(lightB.xyz);
      vec3 a = vC;
      int gc = int(vM.z + 0.5);
      if(gc > 0){
        float cc = (gc==1) ? vL.y+vL.z*0.85 : (gc==3 ? vL.y+vL.x*0.85 : vL.x+vL.z*0.65);
        float ac = (gc==1) ? vL.x : (gc==3 ? vL.z : vL.y);
        float ring = sin(cc*0.24 + sin(ac*0.015)*2.2)*0.5+0.5;
        a *= (0.90 + ring*0.14);
      }
      float ndlA = max(dot(n,la),0.0); float ndlB = max(dot(n,lb),0.0);
      float hemi = 0.5+0.5*n.y; float rough = clamp(vM.x,0.1,0.98); float metal = clamp(vM.y,0.0,1.0);
      vec3 h = normalize(la+v);
      float spec = pow(max(dot(n,h),0.0), mix(84.0,10.0,rough*rough)) * mix(0.20,0.92,metal)*(1.0-rough*0.6);
      float fres = pow(1.0-max(dot(n,v),0.0),3.0)*0.16;
      vec3 lit = a*(0.28+0.16*hemi+ndlA*0.72+ndlB*0.28) + vec3(spec*0.95 + fres*mix(0.18,0.85,metal));
      lit *= extra.z; if(!gl_FrontFacing) lit *= 0.78;
      if(tint.w > 0.001) lit = mix(lit, tint.rgb, clamp(tint.w,0.0,0.90));
      if(extra.w > 0.5) lit = mix(lit, vec3(0.22,0.74,0.97), 0.16+fres*1.4);
      o = vec4(pow(max(lit,vec3(0.0)), vec3(1.0/2.2)), 1.0);
    }`));
  gl.linkProgram(sProg);

  const lProg = gl.createProgram();
  gl.attachShader(lProg, compile(gl.VERTEX_SHADER, `#version 300 es
    layout(location=0) in vec3 pos; layout(location=1) in vec3 col;
    uniform mat4 vp; uniform mat4 mm; uniform vec4 oc;
    out vec3 vW; out vec3 vC;
    void main(){ vec4 wp = mm*vec4(pos,1.0); vW=wp.xyz; vC = oc.w>0.5 ? oc.rgb : col; gl_Position=vp*wp; }`));
  gl.attachShader(lProg, compile(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float; in vec3 vW; in vec3 vC; uniform vec4 clipCfg; out vec4 o;
    void main(){ if(clipCfg.y>0.5 && vW.z>clipCfg.x) discard; if(clipCfg.w>0.5 && vW.y>clipCfg.z) discard; o=vec4(vC,1.0); }`));
  gl.linkProgram(lProg);

  let partObjs = [];
  const dynBuf = gl.createBuffer();

  return {
    backend: 'WebGL2',
    uploadParts(packedParts) {
      for (const p of partObjs) {
        gl.deleteBuffer(p.vBuf);
        if (p.eBuf) gl.deleteBuffer(p.eBuf);
      }
      partObjs = packedParts.map((pp) => {
        const vBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vBuf);
        gl.bufferData(gl.ARRAY_BUFFER, pp.verts, gl.STATIC_DRAW);
        let eBuf = null;
        if (pp.edgeVertCount > 0) {
          eBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, eBuf);
          gl.bufferData(gl.ARRAY_BUFFER, pp.edges, gl.STATIC_DRAW);
        }
        return { name: pp.name, vertCount: pp.vertCount, edgeVertCount: pp.edgeVertCount, vBuf, eBuf };
      });
    },
    drawScene({ frameUni, drawList, dynLines, clearRgb, onAfterSubmit }) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.clearColor(clearRgb[0], clearRgb[1], clearRgb[2], 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const vp = frameUni.subarray(0, 16);
      const eye = frameUni.subarray(16, 20);
      const clip = frameUni.subarray(20, 24);
      const lA = frameUni.subarray(24, 28);
      const lB = frameUni.subarray(28, 32);
      const byName = new Map(partObjs.map((p) => [p.name, p]));

      gl.useProgram(sProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(sProg, 'vp'), false, vp);
      gl.uniform4fv(gl.getUniformLocation(sProg, 'eyePos'), eye);
      gl.uniform4fv(gl.getUniformLocation(sProg, 'clipCfg'), clip);
      gl.uniform4fv(gl.getUniformLocation(sProg, 'lightA'), lA);
      gl.uniform4fv(gl.getUniformLocation(sProg, 'lightB'), lB);

      const uMM = gl.getUniformLocation(sProg, 'mm');
      const uTint = gl.getUniformLocation(sProg, 'tint');
      const uExtra = gl.getUniformLocation(sProg, 'extra');
      for (const d of drawList) {
        if (d.wireOnly) continue;
        const po = byName.get(d.name);
        if (!po || po.vertCount === 0) continue;
        gl.uniformMatrix4fv(uMM, false, d.modelMat);
        gl.uniform4f(uTint, d.tint[0], d.tint[1], d.tint[2], d.tintMix);
        gl.uniform4f(uExtra, 1.0, 0, d.dimMul, d.selected ? 1.0 : 0.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, po.vBuf);
        for (const [loc, sz, off] of [[0, 3, 0], [1, 3, 12], [2, 3, 24], [3, 4, 36]]) {
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 52, off);
        }
        gl.drawArrays(gl.TRIANGLES, 0, po.vertCount);
      }

      gl.depthFunc(gl.LEQUAL);
      gl.useProgram(lProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(lProg, 'vp'), false, vp);
      gl.uniform4fv(gl.getUniformLocation(lProg, 'clipCfg'), clip);
      const lMM = gl.getUniformLocation(lProg, 'mm');
      const lOC = gl.getUniformLocation(lProg, 'oc');
      for (const d of drawList) {
        const po = byName.get(d.name);
        if (!po || !po.eBuf || po.edgeVertCount === 0) continue;
        gl.uniformMatrix4fv(lMM, false, d.modelMat);
        gl.uniform4f(lOC, d.edgeCol[0], d.edgeCol[1], d.edgeCol[2], 1.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, po.eBuf);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
        gl.disableVertexAttribArray(2); gl.disableVertexAttribArray(3);
        gl.drawArrays(gl.LINES, 0, po.edgeVertCount);
      }
      if (dynLines && dynLines.length >= 6) {
        gl.uniformMatrix4fv(lMM, false, _sv2_mat4Id());
        gl.uniform4f(lOC, 0, 0, 0, 0.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
        gl.bufferData(gl.ARRAY_BUFFER, dynLines, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
        gl.drawArrays(gl.LINES, 0, (dynLines.length / 6) | 0);
      }
      if (onAfterSubmit) onAfterSubmit();
    },
  };
}

/**
 * Draws the crisp lower-third broadcast HUD onto a 2D canvas context
 * for both live Video-tab preview and exported MP4/WebM video frames.
 */
function _sv2_drawBroadcastHud(ctx, W, H, hud, globalProgress, isLight) {
  ctx.clearRect(0, 0, W, H);
  if (!hud) return;

  const pad = Math.round(W * 0.025);
  const scale = Math.max(0.75, W / 1280);
  const fs = (n) => Math.round(n * scale);

  // Subtle top-right watermark chip
  ctx.save();
  const wmText = 'BLOOD FORGE STUDIO v2';
  ctx.font = `700 ${fs(12)}px ui-monospace, SFMono-Regular, monospace`;
  const wmW = ctx.measureText(wmText).width + fs(20);
  ctx.fillStyle = isLight ? 'rgba(255,255,255,0.86)' : 'rgba(11,15,23,0.78)';
  ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.16)' : 'rgba(148,163,184,0.28)';
  ctx.lineWidth = 1;
  _sv2_roundRect(ctx, W - pad - wmW, pad, wmW, fs(26), fs(6));
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = isLight ? '#0f172a' : '#e2e8f0';
  ctx.textBaseline = 'middle';
  ctx.fillText(wmText, W - pad - wmW + fs(10), pad + fs(13));

  // Bottom lower-third gradient backing
  const grad = ctx.createLinearGradient(0, H * 0.62, 0, H);
  if (isLight) {
    grad.addColorStop(0, 'rgba(241,245,249,0)');
    grad.addColorStop(0.55, 'rgba(241,245,249,0.78)');
    grad.addColorStop(1, 'rgba(241,245,249,0.96)');
  } else {
    grad.addColorStop(0, 'rgba(9,13,20,0)');
    grad.addColorStop(0.55, 'rgba(9,13,20,0.78)');
    grad.addColorStop(1, 'rgba(9,13,20,0.96)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, H * 0.62, W, H * 0.38);

  const isClosing = hud.mode === 'closing';
  const closingStatus = hud.status || 'pass';
  const cardBorderCol = isClosing
    ? (closingStatus === 'fail' ? 'rgba(239,68,68,0.68)' : (closingStatus === 'warn' ? 'rgba(245,158,11,0.62)' : (isLight ? 'rgba(22,163,74,0.36)' : 'rgba(34,197,94,0.42)')))
    : (isLight ? 'rgba(15,23,42,0.14)' : 'rgba(56,189,248,0.28)');
  const accentCol = isClosing
    ? (closingStatus === 'fail' ? '#ef4444' : (closingStatus === 'warn' ? '#f59e0b' : '#22c55e'))
    : (hud.mode === 'action' ? '#22d3ee' : '#f59e0b');
  const badgeCol = isClosing
    ? (closingStatus === 'fail'
      ? (isLight ? '#dc2626' : '#fb7185')
      : (closingStatus === 'warn' ? (isLight ? '#b45309' : '#fbbf24') : '#16a34a'))
    : (isLight ? '#b45309' : '#fbbf24');

  const cardH = hud.tip || hud.safety ? fs(134) : fs(106);
  const cardY = H - pad - cardH - fs(12);
  const cardW = W - pad * 2;
  ctx.fillStyle = isLight ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,36,0.88)';
  ctx.strokeStyle = cardBorderCol;
  ctx.lineWidth = Math.max(isClosing && closingStatus !== 'pass' ? 2 : 1, scale);
  _sv2_roundRect(ctx, pad, cardY, cardW, cardH, fs(12));
  ctx.fill(); ctx.stroke();

  // Accent bar on left
  ctx.fillStyle = accentCol;
  _sv2_roundRect(ctx, pad, cardY, fs(6), cardH, fs(3));
  ctx.fill();

  let tx = pad + fs(22);
  let ty = cardY + fs(22);

  // Badge line
  ctx.font = `700 ${fs(12)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillStyle = badgeCol;
  ctx.fillText(String(hud.badge || '').toUpperCase(), tx, ty);

  // Title line
  ty += fs(28);
  ctx.font = `800 ${fs(hud.mode === 'hero' ? 30 : 23)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
  ctx.fillText(_sv2_clipText(ctx, hud.title || '', cardW - fs(44)), tx, ty);

  // Subtitle line
  ty += fs(24);
  ctx.font = `500 ${fs(14)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
  ctx.fillText(_sv2_clipText(ctx, hud.subtitle || '', cardW - fs(44)), tx, ty);

  // Fastener / part chips line
  if (hud.fastenerLine || (hud.activePartChips && hud.activePartChips.length)) {
    ty += fs(22);
    ctx.font = `600 ${fs(12.5)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillStyle = isClosing && closingStatus === 'warn'
      ? (isLight ? '#92400e' : '#fcd34d')
      : (isClosing && closingStatus === 'fail' ? (isLight ? '#b91c1c' : '#fda4af') : (isLight ? '#0369a1' : '#38bdf8'));
    const infoLine = hud.fastenerLine || hud.activePartChips.slice(0, 3).join('  ·  ');
    ctx.fillText(_sv2_clipText(ctx, infoLine, cardW - fs(44)), tx, ty);
  }

  // Tip or Safety/Warning line
  if (hud.safety || hud.tip) {
    ty += fs(21);
    const isSaf = Boolean(hud.safety);
    const isWarnLbl = hud.safetyLabel === 'WARNING';
    ctx.font = `600 ${fs(12)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = isSaf
      ? (isWarnLbl ? (isLight ? '#b45309' : '#fbbf24') : (isLight ? '#be123c' : '#fb7185'))
      : (isLight ? '#92400e' : '#fcd34d');
    const prefix = isSaf ? `${hud.safetyLabel || 'SAFETY'}: ` : 'TIP: ';
    ctx.fillText(_sv2_clipText(ctx, prefix + (hud.safety || hud.tip), cardW - fs(44)), tx, ty);
  }

  // Bottom progress bar
  const barY = H - pad - fs(6);
  ctx.fillStyle = isLight ? 'rgba(15,23,42,0.14)' : 'rgba(148,163,184,0.25)';
  _sv2_roundRect(ctx, pad, barY, cardW, fs(5), fs(2.5));
  ctx.fill();
  ctx.fillStyle = '#f59e0b';
  _sv2_roundRect(ctx, pad, barY, Math.max(fs(6), cardW * Math.max(0, Math.min(1, globalProgress))), fs(5), fs(2.5));
  ctx.fill();

  ctx.restore();
}

function _sv2_roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function _sv2_clipText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out.length > 4 && ctx.measureText(out + '…').width > maxW) {
    out = out.slice(0, -1);
  }
  return out + '…';
}

function _sv2_raycastTriangle(ro, rd, v0, v1, v2) {
  const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
  const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
  const px = rd[1] * e2z - rd[2] * e2y;
  const py = rd[2] * e2x - rd[0] * e2z;
  const pz = rd[0] * e2y - rd[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-8) return null;
  const inv = 1 / det;
  const tx = ro[0] - v0[0], ty = ro[1] - v0[1], tz = ro[2] - v0[2];
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return null;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (rd[0] * qx + rd[1] * qy + rd[2] * qz) * inv;
  if (v < 0 || u + v > 1) return null;
  const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return dist > 0.001 ? dist : null;
}

function _sv2_raycastAabb(ro, rd, min, max) {
  let tmin = -Infinity, tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(rd[i]) < 1e-8) {
      if (ro[i] < min[i] || ro[i] > max[i]) return false;
    } else {
      const o = 1 / rd[i];
      let t1 = (min[i] - ro[i]) * o;
      let t2 = (max[i] - ro[i]) * o;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
  }
  return tmax >= 0;
}

function _sv2_mat4InvGeneral(m) {
  // General 4x4 inverse for ray unprojection
  const inv = new Float32Array(16);
  inv[0] = m[5]*m[10]*m[15]-m[5]*m[11]*m[14]-m[9]*m[6]*m[15]+m[9]*m[7]*m[14]+m[13]*m[6]*m[11]-m[13]*m[7]*m[10];
  inv[4] = -m[4]*m[10]*m[15]+m[4]*m[11]*m[14]+m[8]*m[6]*m[15]-m[8]*m[7]*m[14]-m[12]*m[6]*m[11]+m[12]*m[7]*m[10];
  inv[8] = m[4]*m[9]*m[15]-m[4]*m[11]*m[13]-m[8]*m[5]*m[15]+m[8]*m[7]*m[13]+m[12]*m[5]*m[11]-m[12]*m[7]*m[9];
  inv[12] = -m[4]*m[9]*m[14]+m[4]*m[10]*m[13]+m[8]*m[5]*m[14]-m[8]*m[6]*m[13]-m[12]*m[5]*m[10]+m[12]*m[6]*m[9];
  inv[1] = -m[1]*m[10]*m[15]+m[1]*m[11]*m[14]+m[9]*m[2]*m[15]-m[9]*m[3]*m[14]-m[13]*m[2]*m[11]+m[13]*m[3]*m[10];
  inv[5] = m[0]*m[10]*m[15]-m[0]*m[11]*m[14]-m[8]*m[2]*m[15]+m[8]*m[3]*m[14]+m[12]*m[2]*m[11]-m[12]*m[3]*m[10];
  inv[9] = -m[0]*m[9]*m[15]+m[0]*m[11]*m[13]+m[8]*m[1]*m[15]-m[8]*m[3]*m[13]-m[12]*m[1]*m[11]+m[12]*m[3]*m[9];
  inv[13] = m[0]*m[9]*m[14]-m[0]*m[10]*m[13]-m[8]*m[1]*m[14]+m[8]*m[2]*m[13]+m[12]*m[1]*m[10]-m[12]*m[2]*m[9];
  inv[2] = m[1]*m[6]*m[15]-m[1]*m[7]*m[14]-m[5]*m[2]*m[15]+m[5]*m[3]*m[14]+m[13]*m[2]*m[7]-m[13]*m[3]*m[6];
  inv[6] = -m[0]*m[6]*m[15]+m[0]*m[7]*m[14]+m[4]*m[2]*m[15]-m[4]*m[3]*m[14]-m[12]*m[2]*m[7]+m[12]*m[3]*m[6];
  inv[10] = m[0]*m[5]*m[15]-m[0]*m[7]*m[13]-m[4]*m[1]*m[15]+m[4]*m[3]*m[13]+m[12]*m[1]*m[7]-m[12]*m[3]*m[5];
  inv[14] = -m[0]*m[5]*m[14]+m[0]*m[6]*m[13]+m[4]*m[1]*m[14]-m[4]*m[2]*m[13]-m[12]*m[1]*m[6]+m[12]*m[2]*m[5];
  inv[3] = -m[1]*m[6]*m[11]+m[1]*m[7]*m[10]+m[5]*m[2]*m[11]-m[5]*m[3]*m[10]-m[9]*m[2]*m[7]+m[9]*m[3]*m[6];
  inv[7] = m[0]*m[6]*m[11]-m[0]*m[7]*m[10]-m[4]*m[2]*m[11]+m[4]*m[3]*m[10]+m[8]*m[2]*m[7]-m[8]*m[3]*m[6];
  inv[11] = -m[0]*m[5]*m[11]+m[0]*m[7]*m[9]+m[4]*m[1]*m[11]-m[4]*m[3]*m[9]-m[8]*m[1]*m[7]+m[8]*m[3]*m[5];
  inv[15] = m[0]*m[5]*m[10]-m[0]*m[6]*m[9]-m[4]*m[1]*m[10]+m[4]*m[2]*m[9]+m[8]*m[1]*m[6]-m[8]*m[2]*m[5];
  let det = m[0]*inv[0]+m[1]*inv[4]+m[2]*inv[8]+m[3]*inv[12];
  if (Math.abs(det) < 1e-12) return null;
  det = 1 / det;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}

function _sv2_feaHeatColor(util) {
  const u = Math.max(0, Math.min(1, Number(util) || 0));
  const stops = [
    [0.0, [0.14, 0.39, 0.92]],  // calm blue
    [0.25, [0.06, 0.72, 0.85]], // cyan
    [0.50, [0.13, 0.78, 0.38]], // green
    [0.75, [0.96, 0.62, 0.05]], // amber
    [1.0, [0.92, 0.20, 0.26]],  // crimson
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (u <= t1) {
      const f = (u - t0) / Math.max(1e-6, t1 - t0);
      return [
        c0[0] + (c1[0] - c0[0]) * f,
        c0[1] + (c1[1] - c0[1]) * f,
        c0[2] + (c1[2] - c0[2]) * f,
      ];
    }
  }
  return stops[stops.length - 1][1];
}

function _sv2_computePartModelMat(pp, { explodePct = 0, extent = 600, centerY = 200, heightMm = 400, extraOff = null, actTrans = null, rotInfo = null } = {}) {
  let tx = (extraOff ? extraOff[0] : 0) + (actTrans ? actTrans[0] : 0);
  let ty = (extraOff ? extraOff[1] : 0) + (actTrans ? actTrans[1] : 0);
  let tz = (extraOff ? extraOff[2] : 0) + (actTrans ? actTrans[2] : 0);
  if (explodePct > 0.001) {
    const cx = (pp.bbox.min[0] + pp.bbox.max[0]) * 0.5;
    const cy = (pp.bbox.min[1] + pp.bbox.max[1]) * 0.5;
    const cz = (pp.bbox.min[2] + pp.bbox.max[2]) * 0.5;
    const topLiftBoost = cy > heightMm * 0.85 ? extent * 0.14 * explodePct : 0;
    tx += cx * explodePct * 0.45;
    ty += (cy - centerY) * explodePct * 0.62 + topLiftBoost;
    tz += cz * explodePct * 0.72;
  }
  if (rotInfo && Math.abs(rotInfo.angleDeg) > 0.05) {
    const ang = (rotInfo.angleDeg * Math.PI) / 180;
    const toPivot = _sv2_mat4Trans(-rotInfo.pivot[0], -rotInfo.pivot[1], -rotInfo.pivot[2]);
    const rot = rotInfo.axis === 'x'
      ? _sv2_mat4RotX(ang)
      : (rotInfo.axis === 'z' ? _sv2_mat4RotZ(ang) : _sv2_mat4RotY(ang));
    const back = _sv2_mat4Trans(rotInfo.pivot[0] + tx, rotInfo.pivot[1] + ty, rotInfo.pivot[2] + tz);
    return _sv2_mat4Mul(back, _sv2_mat4Mul(rot, toPivot));
  }
  if (tx || ty || tz) {
    return _sv2_mat4Trans(tx, ty, tz);
  }
  return _sv2_mat4Id();
}

function _sv2_bboxCorners(bb) {
  const [x0, y0, z0] = bb.min;
  const [x1, y1, z1] = bb.max;
  return [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
}

function _sv2_computeAutoFramedCamera(items, { yawDeg = 34, pitchDeg = 22, aspect = 1.5, fillFracX = 0.80, fillFracY = 0.80, yShiftFrac = 0, near = 8 } = {}) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const corners = [];
  for (const it of items) {
    for (const c of _sv2_bboxCorners(it.packed.bbox)) {
      const wc = _sv2_transformPt(it.modelMat, c);
      corners.push(wc);
      if (wc[0] < minX) minX = wc[0];
      if (wc[1] < minY) minY = wc[1];
      if (wc[2] < minZ) minZ = wc[2];
      if (wc[0] > maxX) maxX = wc[0];
      if (wc[1] > maxY) maxY = wc[1];
      if (wc[2] > maxZ) maxZ = wc[2];
    }
  }
  if (!corners.length || !Number.isFinite(minX)) return null;
  const center = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
  const yr = (yawDeg * Math.PI) / 180;
  const pr = (pitchDeg * Math.PI) / 180;
  const zAxis = [Math.cos(pr) * Math.sin(yr), Math.sin(pr), Math.cos(pr) * Math.cos(yr)];
  // right = normalize(cross([0,1,0], zAxis)) = [zAxis.z, 0, -zAxis.x] / len
  let rx = zAxis[2], ry = 0, rz = -zAxis[0];
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  const up = [
    zAxis[1] * rz - zAxis[2] * ry,
    zAxis[2] * rx - zAxis[0] * rz,
    zAxis[0] * ry - zAxis[1] * rx,
  ];
  const fy = 1.0 / Math.tan((38 * Math.PI) / 360);
  const fx = fy / Math.max(0.25, aspect);
  let reqDist = near + 80;
  for (const p of corners) {
    const dx = p[0] - center[0];
    const dy = p[1] - center[1];
    const dz = p[2] - center[2];
    const vx = dx * rx + dy * ry + dz * rz;
    const vy = dx * up[0] + dy * up[1] + dz * up[2];
    const vz = dx * zAxis[0] + dy * zAxis[1] + dz * zAxis[2];
    const dX = vz + (fx * Math.abs(vx)) / Math.max(0.15, fillFracX);
    const dY = vz + (fy * Math.abs(vy)) / Math.max(0.15, fillFracY);
    const dN = vz + near + 40;
    reqDist = Math.max(reqDist, dX, dY, dN);
  }
  const target = [
    center[0] - up[0] * (yShiftFrac * reqDist / fy),
    center[1] - up[1] * (yShiftFrac * reqDist / fy),
    center[2] - up[2] * (yShiftFrac * reqDist / fy),
  ];
  return { target, dist: reqDist, center };
}

function _sv2_loadCompletedSteps(raw) {
  const m = new Map();
  if (Array.isArray(raw)) {
    for (const id of raw) {
      if (typeof id === 'string') m.set(id, { signature: null, summary: '' });
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, entry] of Object.entries(raw)) {
      if (entry && typeof entry === 'object') {
        m.set(id, { signature: entry.signature || null, summary: String(entry.summary || '') });
      } else {
        m.set(id, { signature: null, summary: '' });
      }
    }
  }
  return m;
}

function _sv2_loadInvalidatedSteps(raw) {
  const m = new Map();
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [id, entry] of Object.entries(raw)) {
      if (entry && typeof entry === 'object') {
        m.set(id, {
          stepNumber: Number(entry.stepNumber) || 1,
          title: String(entry.title || id),
          prevSummary: String(entry.prevSummary || ''),
          nextSummary: String(entry.nextSummary || ''),
        });
      }
    }
  }
  return m;
}

export async function mountStudioV2({ forge, recipes, recipe, initialRecipeId, wasmInfo }) {
  const recipeList = Array.isArray(recipes) && recipes.length ? recipes : (recipe ? [recipe] : []);
  if (!recipeList.length) throw new Error('mountStudioV2 requires at least one recipe.');
  const recipeMap = new Map(recipeList.map((rc) => [rc.meta.id, rc]));
  const root = document.getElementById('app');

  const GLOBAL_KEY = 'bf_studio_v2_global_v2';
  let gSaved = {};
  try { gSaved = JSON.parse(localStorage.getItem(GLOBAL_KEY) || '{}') || {}; } catch { gSaved = {}; }
  let hashProjectId = '';
  if (typeof location !== 'undefined' && location.hash) {
    try { hashProjectId = new URLSearchParams(location.hash.replace(/^#/, '')).get('project') || ''; } catch { hashProjectId = ''; }
  }
  const startId = (initialRecipeId && recipeMap.has(initialRecipeId))
    ? initialRecipeId
    : ((hashProjectId && recipeMap.has(hashProjectId))
        ? hashProjectId
        : ((gSaved.activeRecipeId && recipeMap.has(gSaved.activeRecipeId)) ? gSaved.activeRecipeId : recipeList[0].meta.id));
  let activeRecipe = recipeMap.get(startId);

  const loadProjSaved = (id) => {
    try { return JSON.parse(localStorage.getItem(`bf_studio_v2_${id}_v2`) || '{}') || {}; } catch { return {}; }
  };
  let saved = loadProjSaved(activeRecipe.meta.id);

  const state = {
    activeRecipeId: activeRecipe.meta.id,
    params: { ...activeRecipe.meta.defaults, ...(saved.params || {}) },
    tab: 'guide', // guide | preflight | cuts | video
    theme: gSaved.theme || saved.theme || 'dark',
    stepIdx: 0, // 0..steps.length-1
    stepAnimStart: performance.now(),
    completedSteps: _sv2_loadCompletedSteps(saved.completedSteps),
    invalidatedSteps: _sv2_loadInvalidatedSteps(saved.invalidatedSteps),
    checkedItems: new Set(Array.isArray(saved.checkedItems) ? saved.checkedItems : []),
    checkedItemsMeta: new Map(
      saved.checkedItemsMeta && typeof saved.checkedItemsMeta === 'object'
        ? Object.entries(saved.checkedItemsMeta)
        : [],
    ),
    invalidatedChecks: new Set(Array.isArray(saved.invalidatedChecks) ? saved.invalidatedChecks : []),
    selectedPartKey: null,
    selectedCutLabel: null,
    futureMode: 'ghost', // ghost | hide
    colorMode: 'pbr', // pbr | fea
    explodePct: 0,
    preExplodeCam: null,
    camAnim: null,
    actionStates: {},
    actionValues: {},
    activeTryScene: null,
    cutawayOn: false,
    finishTab: 'recommended',
    customizeOpen: false,
    videoPlaying: false,
    videoTimeSec: 0,
    videoSpeed: 1.0,
    videoLastTick: 0,
    recording: false,
    cam: { yawDeg: 34, pitchDeg: 22, dist: 1200, target: [0, 190, 0] },
    res: null,
    resRecipeId: null,
    timeline: null,
    packedParts: [],
    lastRebuildMs: 0,
    lastDrawList: [],
    lastFrameVP: _sv2_mat4Id(),
    lastCamEye: [0, 0, 0],
  };

  const persist = () => {
    try {
      localStorage.setItem(GLOBAL_KEY, JSON.stringify({
        activeRecipeId: state.activeRecipeId,
        theme: state.theme,
      }));
      localStorage.setItem(`bf_studio_v2_${state.activeRecipeId}_v2`, JSON.stringify({
        params: state.params,
        completedSteps: Object.fromEntries(state.completedSteps),
        invalidatedSteps: Object.fromEntries(state.invalidatedSteps),
        checkedItems: [...state.checkedItems],
        checkedItemsMeta: Object.fromEntries(state.checkedItemsMeta),
        invalidatedChecks: [...state.invalidatedChecks],
      }));
    } catch { /* ignore storage quota */ }
  };

  const css = `
    * { box-sizing: border-box; }
    body, html { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }
    .sv2 {
      --bg: #0a0f17; --surface: #111826; --surface2: #182234; --line: #263349;
      --ink: #ecf2fa; --muted: #93a3bc; --accent: #f59e0b; --accent2: #38bdf8;
      --ok: #22c55e; --bad: #fb7185; --panel-shadow: 0 10px 30px rgba(0,0,0,0.35);
      width: 100vw; height: 100vh; height: 100dvh; display: flex; flex-direction: column;
      background: var(--bg); color: var(--ink); font-size: 13px;
    }
    .sv2.light {
      --bg: #f1f5f9; --surface: #ffffff; --surface2: #e2e8f0; --line: #cbd5e1;
      --ink: #0f172a; --muted: #475569; --accent: #d97706; --accent2: #0284c7;
      --ok: #16a34a; --bad: #be123c; --panel-shadow: 0 8px 24px rgba(15,23,42,0.10);
    }
    .sv2-hdr {
      display: flex; align-items: center; gap: 10px; padding: 8px 14px;
      background: var(--surface); border-bottom: 1px solid var(--line); flex-wrap: wrap; min-height: 50px;
    }
    .sv2-brand { display: flex; flex-direction: column; min-width: 180px; }
    .sv2-brand b { font-size: 15px; letter-spacing: -0.01em; }
    .sv2-brand span { font-size: 11px; color: var(--muted); }
    .sv2-pill {
      font: 600 11px/1 ui-monospace, SFMono-Regular, monospace;
      padding: 5px 8px; border-radius: 999px; border: 1px solid var(--line);
      background: var(--surface2); color: var(--ink); white-space: nowrap;
    }
    .sv2-pill.ok { border-color: rgba(34,197,94,0.45); color: var(--ok); background: rgba(34,197,94,0.10); }
    .sv2-pill.warn { border-color: rgba(245,158,11,0.55); color: var(--accent); background: rgba(245,158,11,0.12); }
    .sv2-proj-sel {
      background: var(--surface2); color: var(--ink); border: 1px solid var(--line);
      border-radius: 7px; padding: 5px 8px; font-size: 12.5px; font-weight: 700; cursor: pointer;
      max-width: 240px;
    }
    .sv2-proj-sel:hover, .sv2-proj-sel:focus { border-color: var(--accent); outline: none; }
    .sv2-fea-leg {
      position: absolute; bottom: 12px; right: 12px; width: 226px; max-width: calc(100% - 24px);
      background: rgba(17,24,38,0.90); backdrop-filter: blur(6px); border: 1px solid var(--line);
      border-radius: 9px; padding: 8px 10px; font-size: 10.5px; color: var(--ink);
      box-shadow: var(--panel-shadow); display: flex; flex-direction: column; gap: 5px; pointer-events: none;
    }
    .sv2.light .sv2-fea-leg { background: rgba(255,255,255,0.92); }
    .sv2-fea-bar {
      height: 8px; border-radius: 99px;
      background: linear-gradient(90deg, #2463eb 0%, #0fb8d9 25%, #21c761 50%, #f59e0d 75%, #eb3342 100%);
    }
    .sv2-fea-lbls { display: flex; justify-content: space-between; font: 700 9.5px ui-monospace, monospace; color: var(--muted); }
    .sv2-fea-stats { font: 600 10px/1.35 ui-monospace, monospace; color: var(--ink); display: flex; justify-content: space-between; gap: 6px; }
    .sv2-tabs { display: flex; gap: 4px; margin-left: auto; overflow-x: auto; }
    .sv2-tab {
      border: 1px solid transparent; background: transparent; color: var(--muted);
      padding: 6px 11px; border-radius: 7px; font-weight: 600; font-size: 12px; cursor: pointer; white-space: nowrap;
    }
    .sv2-tab:hover { color: var(--ink); background: var(--surface2); }
    .sv2-tab.active { color: #0b0f17; background: var(--accent); border-color: var(--accent); }
    .sv2.light .sv2-tab.active { color: #ffffff; }
    .sv2-btn {
      border: 1px solid var(--line); background: var(--surface2); color: var(--ink);
      padding: 6px 10px; border-radius: 7px; font-size: 12px; font-weight: 600; cursor: pointer;
      display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
    }
    .sv2-btn:hover { border-color: var(--accent2); }
    .sv2-btn.pri { background: var(--accent); color: #0b0f17; border-color: var(--accent); }
    .sv2.light .sv2-btn.pri { color: #fff; }
    .sv2-btn.on { background: rgba(56,189,248,0.18); border-color: var(--accent2); color: var(--accent2); }
    .sv2-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .sv2-main { flex: 1; display: flex; min-height: 0; position: relative; overflow: hidden; }
    .sv2-viewport-wrap {
      flex: 1; min-width: 0; position: relative; display: flex; flex-direction: column;
      background: var(--bg);
    }
    .sv2-canvas-box { flex: 1; position: relative; min-height: 0; overflow: hidden; }
    canvas.sv2-gl { width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; }
    canvas.sv2-gl:active { cursor: grabbing; }
    canvas.sv2-hud { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .sv2-vtools {
      position: absolute; top: 10px; left: 10px; display: flex; flex-wrap: wrap; gap: 5px; max-width: calc(100% - 20px);
    }
    .sv2-vtools .sv2-btn { padding: 4px 8px; font-size: 11px; background: rgba(17,24,38,0.82); backdrop-filter: blur(6px); }
    .sv2.light .sv2-vtools .sv2-btn { background: rgba(255,255,255,0.88); }
    .sv2-vtools .sv2-btn.on { background: rgba(56,189,248,0.24); border-color: var(--accent2); color: var(--accent2); }
    .sv2-part-pill {
      position: absolute; bottom: 12px; left: 12px; right: 12px; max-width: 560px;
      background: var(--surface); border: 1px solid var(--accent2); border-radius: 10px;
      padding: 9px 12px; box-shadow: var(--panel-shadow); display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
    }
    .sv2-part-pill .key {
      background: var(--accent2); color: #0b0f17; font: 800 13px/1 ui-monospace, monospace;
      padding: 6px 8px; border-radius: 6px;
    }
    .sv2-side {
      width: 400px; max-width: 42vw; background: var(--surface); border-left: 1px solid var(--line);
      display: flex; flex-direction: column; min-height: 0; overflow-y: auto; padding: 14px; gap: 12px;
    }
    .sv2-step-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .sv2-phase { font: 700 11px/1 ui-monospace, monospace; padding: 4px 7px; border-radius: 5px; color: #0b0f17; }
    .sv2-step-title { font-size: 18px; font-weight: 800; line-height: 1.25; margin: 2px 0 0; }
    .sv2-step-sum { color: var(--muted); font-size: 13px; line-height: 1.45; margin: 0; }
    .sv2-chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .sv2-chip {
      border: 1px solid var(--line); background: var(--surface2); color: var(--ink);
      padding: 4px 8px; border-radius: 6px; font-size: 11.5px; cursor: pointer; font-weight: 600;
    }
    .sv2-chip:hover, .sv2-chip.sel { border-color: var(--accent2); color: var(--accent2); }
    .sv2-ol { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 7px; line-height: 1.45; }
    .sv2-callout { border-radius: 8px; padding: 9px 11px; font-size: 12px; line-height: 1.45; border: 1px solid; }
    .sv2-callout.tip, .sv2-callout.warn { background: rgba(245,158,11,0.12); border-color: rgba(245,158,11,0.45); color: #fcd34d; }
    .sv2.light .sv2-callout.tip, .sv2.light .sv2-callout.warn { color: #92400e; }
    .sv2-callout.saf { background: rgba(244,63,94,0.11); border-color: rgba(244,63,94,0.38); color: #fda4af; }
    .sv2.light .sv2-callout.saf { color: #9f1239; }
    .sv2-callout ul { margin: 5px 0 0; padding-left: 18px; }
    .sv2-stale-links { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
    .sv2-kv { display: flex; flex-direction: column; gap: 5px; padding: 9px 11px; background: var(--surface2); border-radius: 8px; font-size: 12px; }
    .sv2-kv b { color: var(--muted); font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; }
    .sv2-film {
      display: flex; align-items: center; gap: 5px; padding: 7px 10px;
      background: var(--surface); border-top: 1px solid var(--line); overflow-x: auto; flex-shrink: 0;
    }
    .sv2-fbtn {
      flex-shrink: 0; border: 1px solid var(--line); background: var(--surface2); color: var(--muted);
      border-radius: 6px; padding: 5px 8px; cursor: pointer; font: 700 11px/1 ui-monospace, monospace;
      display: flex; align-items: center; gap: 4px;
    }
    .sv2-fbtn.active { border-color: var(--accent); background: rgba(245,158,11,0.16); color: var(--ink); }
    .sv2-fbtn.done { border-color: rgba(34,197,94,0.5); color: var(--ok); }
    .sv2-fbtn.stale { border-color: rgba(245,158,11,0.75); color: var(--accent); background: rgba(245,158,11,0.10); }
    .sv2-badge-upd {
      display: inline-block; margin-left: 5px; padding: 1px 5px; border-radius: 4px;
      font: 700 9.5px/1.2 ui-monospace, monospace; color: var(--accent);
      background: rgba(245,158,11,0.15); border: 1px solid rgba(245,158,11,0.45);
    }
    .sv2-page { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; min-height: 0; }
    .sv2-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 14px; }
    .sv2-card {
      background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 14px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .sv2-card h3 { margin: 0; font-size: 13.5px; font-weight: 800; display: flex; justify-content: space-between; align-items: center; }
    .sv2-chk { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; cursor: pointer; font-size: 12.5px; line-height: 1.35; }
    .sv2-chk input { margin-top: 2px; accent-color: var(--ok); }
    .sv2-chk.checked span { text-decoration: line-through; opacity: 0.58; }
    table.sv2-tbl { width: 100%; border-collapse: collapse; font-size: 12px; }
    table.sv2-tbl th, table.sv2-tbl td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
    table.sv2-tbl th { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; }
    table.sv2-tbl tr.click { cursor: pointer; }
    table.sv2-tbl tr.click:hover { background: var(--surface2); }
    table.sv2-tbl tr.sel { background: rgba(56,189,248,0.16); }
    .sv2-svg-box { width: 100%; overflow-x: auto; background: #0f1623; border: 1px solid var(--line); border-radius: 8px; padding: 8px; }
    .sv2-svg-box svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
    .sv2-svg-box.paper { background: #fff; }
    .sv2-video-bar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px;
      background: var(--surface); border-top: 1px solid var(--line);
    }
    .sv2-scrub { flex: 1; min-width: 180px; accent-color: var(--accent); cursor: pointer; }
    .sv2-drawer {
      position: absolute; top: 0; right: 0; bottom: 0; width: 344px; max-width: 94vw;
      background: var(--surface); border-left: 1px solid var(--line); box-shadow: var(--panel-shadow);
      padding: 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; z-index: 30;
    }
    .sv2-slrow { display: flex; flex-direction: column; gap: 5px; font-size: 12px; }
    .sv2-slrow label { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-weight: 600; }
    .sv2-dim-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .sv2-dim-in {
      width: 108px; flex-shrink: 0; background: var(--surface2); color: var(--ink);
      border: 1px solid var(--line); border-radius: 6px; padding: 4px 7px;
      font: 600 11.5px ui-monospace, SFMono-Regular, monospace; text-align: right;
    }
    .sv2-dim-in:focus { outline: none; border-color: var(--accent2); }
    .sv2-dim-in:is(:user-invalid, .user-invalid-fallback) { border-color: #fb7185; background: rgba(244,63,94,0.12); }
    .sv2-dim-in:is(:user-valid, .user-valid-fallback) { border-color: rgba(34,197,94,0.55); }
    .sv2-err-msg { display: none; font-size: 11px; color: #fda4af; line-height: 1.3; }
    .sv2.light .sv2-err-msg { color: #be123c; }
    .sv2-slrow:has(.sv2-dim-in:is(:user-invalid, .user-invalid-fallback)) .sv2-err-msg { display: block; }
    .sv2-err-msg.show { display: block; }
    .sv2-stock-hdr {
      margin-top: 4px; padding-top: 10px; border-top: 1px solid var(--line);
      font: 800 10.5px/1 ui-monospace, monospace; letter-spacing: 0.06em; color: var(--accent); text-transform: uppercase;
    }
    .sv2-presets { display: flex; flex-wrap: wrap; gap: 4px; }
    .sv2-preset-chip {
      border: 1px solid var(--line); background: var(--surface2); color: var(--muted);
      border-radius: 5px; padding: 2px 6px; font: 600 10.5px ui-monospace, monospace; cursor: pointer;
    }
    .sv2-preset-chip:hover { color: var(--ink); border-color: var(--accent2); }
    .sv2-preset-chip.active { color: #0b0f17; background: var(--accent2); border-color: var(--accent2); }
    .sv2-slrow input[type=range] { width: 100%; accent-color: var(--accent); }
    .sv2-slrow select { background: var(--surface2); color: var(--ink); border: 1px solid var(--line); border-radius: 6px; padding: 6px 8px; font-size: 12px; }
    .sv2-exports { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 14px; background: var(--surface2); border-top: 1px solid var(--line); align-items: center; }
    .sv2-chapters { display: flex; flex-direction: column; gap: 4px; }
    .sv2-chbtn {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      background: var(--surface2); border: 1px solid var(--line); color: var(--ink);
      padding: 6px 8px; border-radius: 6px; cursor: pointer; font-size: 11.5px; text-align: left;
    }
    .sv2-chbtn.active { border-color: var(--accent); background: rgba(245,158,11,0.16); }
    .sv2-hidden { display: none !important; }
    .visually-hidden:where(:not(:focus-within, :active)) {
      position: absolute !important; clip-path: inset(50%) !important; overflow: hidden !important;
      width: 1px !important; height: 1px !important; margin: -1px !important; padding: 0 !important;
      border: 0 !important; white-space: nowrap !important;
    }
    @media (max-width: 860px) {
      .sv2-main { flex-direction: column; }
      .sv2-side { width: 100%; max-width: none; border-left: none; border-top: 1px solid var(--line); max-height: 44vh; }
    }
    @media (max-width: 640px) {
      .sv2-hdr { padding: 6px 10px; gap: 6px; min-height: 0; }
      .sv2-brand { min-width: 0; }
      .sv2-brand span, #sv2Dims { display: none; }
      .sv2-proj-sel { max-width: 185px; font-size: 11.5px; padding: 4px 6px; }
      .sv2-tabs { width: 100%; order: 10; margin-left: 0; gap: 3px; padding-bottom: 2px; }
      .sv2-tab { padding: 5px 6px; font-size: 10.5px; }
      .sv2-vtools { top: 6px; left: 6px; gap: 4px; }
      .sv2-vtools .sv2-btn { padding: 4px 6px; font-size: 10.5px; }
      .sv2-side { max-height: 42dvh; padding: 10px 12px; -webkit-overflow-scrolling: touch; }
      .sv2-part-pill { bottom: 8px; left: 8px; right: 8px; padding: 7px 10px; gap: 6px; }
      .sv2-fea-leg { bottom: 8px; right: 8px; width: 190px; padding: 6px 8px; }
      .sv2-vp-hint { display: none; }
    }
    .sv2-hlink {
      border: 1px solid var(--line); background: var(--surface2); color: var(--accent2);
      padding: 6px 9px; border-radius: 7px; font-size: 11.5px; font-weight: 600;
      text-decoration: none; display: inline-flex; align-items: center; white-space: nowrap;
    }
    .sv2-hlink:hover { border-color: var(--accent2); }
    .sv2-vp-hint {
      position: absolute; bottom: 12px; left: 12px; pointer-events: none;
      background: rgba(17,24,38,0.68); color: var(--muted); border: 1px solid var(--line);
      border-radius: 999px; padding: 4px 10px; font-size: 11px; white-space: nowrap;
    }
    .sv2.light .sv2-vp-hint { background: rgba(255,255,255,0.84); }
    .sv2-pop {
      inset: auto; position: fixed; top: 52px; right: 14px; min-width: 215px;
      background: var(--surface); color: var(--ink); border: 1px solid var(--line);
      border-radius: 10px; padding: 6px; box-shadow: var(--panel-shadow); z-index: 45;
    }
    .sv2-pop:not(:is(:popover-open, .\\:popover-open)) { display: none; }
    .sv2-pop:is(:popover-open, .\\:popover-open) { display: flex; flex-direction: column; gap: 2px; }
    .sv2-pop button {
      border: none; background: transparent; color: var(--ink); text-align: left;
      padding: 7px 10px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer;
      display: flex; justify-content: space-between; align-items: center;
    }
    .sv2-pop button:hover:not(:disabled) { background: var(--surface2); color: var(--accent2); }
    .sv2-pop button:disabled { opacity: 0.4; cursor: not-allowed; }
    .sv2-pop hr { border: none; border-top: 1px solid var(--line); margin: 4px 2px; }
    .sv2-toast {
      position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%) translateY(16px);
      background: var(--surface); color: var(--ink); border: 1px solid var(--accent2);
      border-radius: 999px; padding: 7px 14px; font-size: 12px; font-weight: 600;
      box-shadow: var(--panel-shadow); opacity: 0; pointer-events: none;
      transition: opacity 0.18s, transform 0.18s; z-index: 60;
    }
    .sv2-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    dialog.sv2-dlg {
      margin: auto; max-width: 580px; width: calc(100vw - 28px); max-height: calc(100dvh - 36px);
      background: var(--surface); color: var(--ink); border: 1px solid var(--line);
      border-radius: 12px; padding: 0; box-shadow: 0 24px 60px rgba(0,0,0,0.55); overflow: hidden;
    }
    dialog.sv2-dlg[open] { display: flex; flex-direction: column; }
    dialog.sv2-dlg:modal { overscroll-behavior: contain; }
    dialog.sv2-dlg::backdrop { background: rgba(4,8,14,0.68); overflow: hidden; overscroll-behavior: contain; }
    .sv2-dlg-hdr {
      display: flex; justify-content: space-between; align-items: center;
      padding: 14px 16px; border-bottom: 1px solid var(--line); background: var(--surface2);
    }
    .sv2-dlg-hdr h1 { margin: 0; font-size: 15.5px; font-weight: 800; }
    .sv2-dlg-body { padding: 14px 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
    .sv2-dlg-lbl { font: 700 10.5px ui-monospace, monospace; letter-spacing: 0.05em; text-transform: uppercase; color: var(--muted); }
    .sv2-code-row { display: flex; gap: 6px; align-items: stretch; }
    .sv2-code-row pre {
      flex: 1; margin: 0; background: var(--bg); border: 1px solid var(--line); border-radius: 7px;
      padding: 8px 10px; font: 11px/1.45 ui-monospace, Menlo, monospace; color: var(--accent2);
      white-space: pre-wrap; word-break: break-word; max-height: 160px; overflow: auto;
    }
    .sv2-dlg-pills { display: flex; flex-wrap: wrap; gap: 5px; }
    .sv2-dlg-links { display: flex; flex-wrap: wrap; gap: 10px; font-size: 12px; padding-top: 6px; border-top: 1px solid var(--line); }
    .sv2-dlg-links a { color: var(--accent2); text-decoration: none; }
    .sv2-dlg-links a:hover { text-decoration: underline; }
    .sv2 button:focus-visible, .sv2 a:focus-visible, .sv2 select:focus-visible { outline: 2px solid var(--accent2); outline-offset: 1px; }
  `;

  const styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  const sv2Path = (typeof location !== 'undefined' && location.pathname) ? location.pathname : '';
  const sv2Host = (typeof location !== 'undefined' && location.hostname) ? location.hostname : '';
  const isCloudRunSv2 = sv2Host.endsWith('.cloud.run') || sv2Path === '/studio-v2';
  const sv2StartHref = isCloudRunSv2 ? '/start' : '../start.html';
  const sv2V1Href = isCloudRunSv2 ? '/studio' : '../';
  const sv2DocPrefix = isCloudRunSv2 ? '/' : '../';

  const projSelectHtml = recipeList.length > 1
    ? `<select class="sv2-proj-sel" id="sv2ProjSel" aria-label="Select project">
        ${recipeList.map((rc) => `<option value="${_sv2_esc(rc.meta.id)}" ${rc.meta.id === state.activeRecipeId ? 'selected' : ''}>${_sv2_esc(rc.meta.icon || '📐')} ${_sv2_esc(rc.meta.shortTitle || rc.meta.title)}</option>`).join('')}
       </select>`
    : `<b id="sv2BrandTitle">${_sv2_esc(activeRecipe.meta.icon || '📐')} ${_sv2_esc(activeRecipe.meta.title)}</b>`;

  root.innerHTML = `
    <div class="sv2 ${state.theme === 'light' ? 'light' : ''}" id="sv2Root">
      <header class="sv2-hdr">
        <div class="sv2-brand">
          ${projSelectHtml}
          <span id="sv2Sub">Studio v2 · Blood WASM (${_sv2_esc(wasmInfo)})</span>
        </div>
        <span class="sv2-pill" id="sv2Dims">—</span>
        <span class="sv2-pill ok" id="sv2Ver">Verifying…</span>
        <nav class="sv2-tabs" aria-label="Studio views">
          <button type="button" class="sv2-tab active" data-tab="guide">Build Guide</button>
          <button type="button" class="sv2-tab" data-tab="try">Try It</button>
          <button type="button" class="sv2-tab" data-tab="preflight">Pre-Flight &amp; BOM</button>
          <button type="button" class="sv2-tab" data-tab="cuts">Cuts &amp; Templates</button>
          <button type="button" class="sv2-tab" data-tab="video">Video &amp; Export</button>
        </nav>
        <a class="sv2-hlink" href="${sv2StartHref}" title="Quick-Start Hub &amp; Prompt Builder">Start</a>
        <a class="sv2-hlink" href="${sv2V1Href}" title="Open 3D WebGPU Sandbox (Studio v1)">Sandbox (v1)</a>
        <button type="button" class="sv2-btn" id="sv2AgentBtn" title="Connect your AI agent or copy this project prompt">AI Agent</button>
        <button type="button" class="sv2-btn" id="sv2QuickExpBtn" popovertarget="sv2QuickExpMenu" aria-expanded="false">↓ Export</button>
        <button type="button" class="sv2-btn" id="sv2CustBtn">⚙ Customize</button>
        <button type="button" class="sv2-btn" id="sv2ThemeBtn" title="Toggle Light/Dark theme" aria-label="Toggle Light/Dark theme">◐</button>
      </header>
      <div class="sv2-pop" id="sv2QuickExpMenu" popover="auto" aria-label="Quick exports">
        <button type="button" data-qexp="packet_print">🖨 Print Shop Packet</button>
        <button type="button" data-qexp="packet_html">Shop Packet (.html)</button>
        <button type="button" data-qexp="md">README_SHOP.md</button>
        <hr />
        <button type="button" data-qexp="dxf" id="menuDxfBtn">.DXF (Sheet Nest)</button>
        <button type="button" data-qexp="stl">.STL (3D Mesh)</button>
        <button type="button" data-qexp="3mf">.3MF (Slicer)</button>
        <button type="button" data-qexp="glb">.GLB (glTF 2.0)</button>
        <button type="button" data-qexp="manifest">scene.manifest.json</button>
        <button type="button" data-qexp="tpl" id="menuTplBtn">1:1 Template SVG</button>
      </div>

      <div class="sv2-main">
        <!-- Live 3D viewport shared between Guide and Video tabs -->
        <div class="sv2-viewport-wrap" id="sv2ViewWrap">
          <div class="sv2-canvas-box">
            <canvas class="sv2-gl" id="sv2Gl"></canvas>
            <canvas class="sv2-hud" id="sv2Hud"></canvas>
            <div class="sv2-vtools" id="sv2Vtools">
              <button type="button" class="sv2-btn" id="tExplode">Explode</button>
              <span id="sv2ActionBtns" style="display:inline-flex;gap:4px;flex-wrap:wrap"></span>
              <button type="button" class="sv2-btn" id="tFea">FEA Stress</button>
              <button type="button" class="sv2-btn" id="tFuture">Future: Ghost</button>
              <button type="button" class="sv2-btn" id="tCut">Cutaway</button>
              <button type="button" class="sv2-btn" id="tReset">Reset</button>
            </div>
            <div class="sv2-fea-leg sv2-hidden" id="sv2FeaLeg"></div>
            <div class="sv2-vp-hint" id="sv2VpHint" aria-hidden="true">Drag to orbit · Scroll to zoom · Click any part to trace · ←/→ steps</div>
            <div class="sv2-part-pill sv2-hidden" id="sv2PartPill"></div>
          </div>
          <!-- Video bar shown on video tab -->
          <div class="sv2-video-bar sv2-hidden" id="sv2VideoBar">
            <button type="button" class="sv2-btn pri" id="vPlayBtn">▶ Play</button>
            <span id="vTimeLbl" style="font:600 12px ui-monospace,monospace;min-width:88px">0:00 / 0:00</span>
            <input type="range" class="sv2-scrub" id="vScrub" min="0" max="100" step="0.05" value="0" />
            <select id="vSpeed" class="sv2-btn" style="padding:5px 7px">
              <option value="1">1×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2×</option>
            </select>
            <button type="button" class="sv2-btn pri" id="vRecBtn">● Record &amp; Download Video</button>
          </div>
          <div class="sv2-exports sv2-hidden" id="sv2ExportStrip">
            <b style="font-size:11.5px;color:var(--muted);margin-right:4px">SHOP PACKET:</b>
            <button type="button" class="sv2-btn pri" data-exp="packet_print">🖨 Print Shop Packet</button>
            <button type="button" class="sv2-btn" data-exp="packet_html">Shop Packet (.html)</button>
            <button type="button" class="sv2-btn" data-exp="dxf" id="expDxfBtn">.DXF</button>
            <button type="button" class="sv2-btn" data-exp="stl">.STL</button>
            <button type="button" class="sv2-btn" data-exp="3mf">.3MF</button>
            <button type="button" class="sv2-btn" data-exp="glb">.GLB</button>
            <button type="button" class="sv2-btn" data-exp="manifest">scene.manifest.json</button>
            <button type="button" class="sv2-btn" data-exp="md">README_SHOP.md</button>
            <button type="button" class="sv2-btn" data-exp="tpl" id="expTplBtn">1:1 Template SVG</button>
          </div>
        </div>

        <!-- Right side panel for Guide & Video chapters -->
        <aside class="sv2-side" id="sv2Side"></aside>

        <!-- Full-width tab pages -->
        <div class="sv2-page sv2-hidden" id="sv2Preflight"></div>
        <div class="sv2-page sv2-hidden" id="sv2Cuts"></div>

        <!-- Slide-over live parametric Customize drawer -->
        <div class="sv2-drawer sv2-hidden" id="sv2Drawer">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <b style="font-size:15px">Live Parametric Sizing</b>
            <div style="display:flex;gap:5px">
              <button type="button" class="sv2-btn" id="dReset" title="Reset parameters to defaults">Reset Defaults</button>
              <button type="button" class="sv2-btn" id="dClose" aria-label="Close customize drawer">✕</button>
            </div>
          </div>
          <p id="sv2CustIntro" style="margin:0;color:var(--muted);font-size:12px;line-height:1.4"></p>
          <div id="sv2CustControls" style="display:flex;flex-direction:column;gap:12px"></div>
          <div class="sv2-kv" id="dv_liveStats"></div>
        </div>
      </div>

      <footer class="sv2-film" id="sv2Film"></footer>
      <div id="sv2Announcer" class="visually-hidden" aria-live="polite"></div>
      <div id="sv2Toast" class="sv2-toast" aria-live="polite"></div>
      <dialog class="sv2-dlg" id="sv2AgentDialog" closedby="any" aria-labelledby="sv2AgentTitle">
        <div class="sv2-dlg-hdr">
          <h1 id="sv2AgentTitle">Use This Project with Your AI Agent</h1>
          <form method="dialog"><button type="submit" class="sv2-btn" aria-label="Close dialog">Close ✕</button></form>
        </div>
        <div class="sv2-dlg-body">
          <div style="display:flex;flex-direction:column;gap:6px">
            <div class="sv2-dlg-lbl">Fastest Setup (Paste Into Any Agent)</div>
            <div class="sv2-code-row">
              <pre id="sv2InstallPrompt">Read https://wink-.github.io/blood-forge/install.md and install blood-forge for me.</pre>
              <button type="button" class="sv2-btn pri" id="sv2CopyInstallBtn" autofocus>Copy</button>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px">
            <div class="sv2-dlg-lbl">MCP Config Snippet</div>
            <div class="sv2-dlg-pills" id="sv2HostPills">
              <button type="button" class="sv2-btn on" data-host="agy">Antigravity</button>
              <button type="button" class="sv2-btn" data-host="claude">Claude Code</button>
              <button type="button" class="sv2-btn" data-host="cursor">Cursor / Windsurf</button>
              <button type="button" class="sv2-btn" data-host="win_cmd">Windows cmd /c</button>
              <button type="button" class="sv2-btn" data-host="remote">Remote HTTP ($0)</button>
            </div>
            <div class="sv2-code-row">
              <pre id="sv2HostSnippet"></pre>
              <button type="button" class="sv2-btn" id="sv2CopyHostBtn">Copy</button>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px">
            <div class="sv2-dlg-lbl">Hand Off Current Project</div>
            <button type="button" class="sv2-btn pri" id="sv2CopyProjPromptBtn">Copy Prompt With Customized Dimensions</button>
          </div>
          <div class="sv2-dlg-links">
            <a href="${sv2StartHref}">Start Hub &amp; Prompt Builder</a>
            <a href="${sv2V1Href}">Sandbox (v1)</a>
            <a href="${sv2DocPrefix}install.md" target="_blank" rel="noopener">install.md</a>
            <a href="${sv2DocPrefix}llms.txt" target="_blank" rel="noopener">llms.txt</a>
            <a href="https://github.com/wink-/blood-forge" target="_blank" rel="noopener">GitHub</a>
          </div>
        </div>
      </dialog>
    </div>
  `;

  const elRoot = document.getElementById('sv2Root');
  const glCanvas = document.getElementById('sv2Gl');
  const hudCanvas = document.getElementById('sv2Hud');
  const hudCtx = hudCanvas.getContext('2d');
  const viewWrap = document.getElementById('sv2ViewWrap');
  const sideEl = document.getElementById('sv2Side');
  const preflightEl = document.getElementById('sv2Preflight');
  const cutsEl = document.getElementById('sv2Cuts');
  const filmEl = document.getElementById('sv2Film');
  const drawerEl = document.getElementById('sv2Drawer');
  const partPillEl = document.getElementById('sv2PartPill');
  const vpHintEl = document.getElementById('sv2VpHint');
  const feaLegEl = document.getElementById('sv2FeaLeg');
  const actionBtnsEl = document.getElementById('sv2ActionBtns');
  const vtoolsEl = document.getElementById('sv2Vtools');
  const videoBarEl = document.getElementById('sv2VideoBar');
  const exportStripEl = document.getElementById('sv2ExportStrip');
  const expTplBtn = document.getElementById('expTplBtn');
  const expDxfBtn = document.getElementById('expDxfBtn');
  const menuDxfBtn = document.getElementById('menuDxfBtn');
  const menuTplBtn = document.getElementById('menuTplBtn');
  const quickExpMenu = document.getElementById('sv2QuickExpMenu');
  const quickExpBtn = document.getElementById('sv2QuickExpBtn');
  const toastEl = document.getElementById('sv2Toast');
  const vScrub = document.getElementById('vScrub');
  const vTimeLbl = document.getElementById('vTimeLbl');
  const vPlayBtn = document.getElementById('vPlayBtn');
  const vRecBtn = document.getElementById('vRecBtn');
  const projSelEl = document.getElementById('sv2ProjSel');

  // Offscreen 1280x720 composite canvas for crisp video recording
  const compCanvas = document.createElement('canvas');
  compCanvas.width = 1280;
  compCanvas.height = 720;
  const compCtx = compCanvas.getContext('2d');

  let warnMsg = '';
  const renderer = await _sv2_createRenderer(glCanvas, (m) => { warnMsg = m; console.warn('[Studio v2]', m); });

  const resizeCanvas = () => {
    if (state.recording) {
      if (glCanvas.width !== 1280 || glCanvas.height !== 720) {
        glCanvas.width = 1280; glCanvas.height = 720;
        hudCanvas.width = 1280; hudCanvas.height = 720;
      }
      return;
    }
    const box = glCanvas.parentElement;
    const rect = box.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (glCanvas.width !== w || glCanvas.height !== h) {
      glCanvas.width = w; glCanvas.height = h;
      hudCanvas.width = w; hudCanvas.height = h;
    }
  };
  new ResizeObserver(resizeCanvas).observe(glCanvas.parentElement);

  const fmtSec = (s) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  };

  function focusCameraOnStep(step) {
    if (!step?.camera) return;
    const baseDist = state.res?.camera?.dist || 1100;
    state.cam = {
      yawDeg: step.camera.yawDeg,
      pitchDeg: step.camera.pitchDeg,
      dist: baseDist * (step.camera.distScale || 1),
      target: [...step.camera.focus],
    };
  }

  function focusCameraOnPartKey(key) {
    const pInfo = state.res?.buildPlan?.partDirectory?.[key];
    if (!pInfo) return;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const sName of pInfo.solidNames) {
      const pp = state.packedParts.find((p) => p.name === sName);
      if (!pp) continue;
      minX = Math.min(minX, pp.bbox.min[0]); minY = Math.min(minY, pp.bbox.min[1]); minZ = Math.min(minZ, pp.bbox.min[2]);
      maxX = Math.max(maxX, pp.bbox.max[0]); maxY = Math.max(maxY, pp.bbox.max[1]); maxZ = Math.max(maxZ, pp.bbox.max[2]);
    }
    if (!Number.isFinite(minX)) return;
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
    const extent = Math.max(state.res?.overallDimsMm?.width || 600, state.res?.overallDimsMm?.depth || 400, state.res?.overallDimsMm?.height || 400);
    state.cam.target = [cx, cy, cz];
    state.cam.dist = Math.max(380, Math.min(Math.max(3200, extent * 3.2), diag * 2.15));
  }

  function renderActionButtons() {
    const actions = state.res?.actions || [];
    actionBtnsEl.innerHTML = actions.map((a) => {
      if (a.kind === 'slider') {
        const v = Number.isFinite(Number(state.actionValues[a.id])) ? Number(state.actionValues[a.id]) : (Number(a.defaultValue) || 0);
        const pct = Math.round(Math.max(0, Math.min(1, v)) * 100);
        return `<label class="sv2-btn" style="display:inline-flex;align-items:center;gap:6px;padding:3px 8px"><span>${_sv2_esc(a.label)}</span><input type="range" min="0" max="100" value="${pct}" data-act-slider="${_sv2_esc(a.id)}" style="width:74px" ${a.enabled === false ? 'disabled' : ''}></label>`;
      }
      const on = Boolean(state.actionStates[a.id]);
      return `<button class="sv2-btn ${on ? 'on' : ''}" data-act="${_sv2_esc(a.id)}" ${a.enabled === false ? 'disabled' : ''}>${_sv2_esc(a.label)}</button>`;
    }).join('');
    actionBtnsEl.querySelectorAll('input[data-act-slider]').forEach((inp) => {
      inp.oninput = () => {
        const id = inp.dataset.actSlider;
        const val = Math.max(0, Math.min(1, Number(inp.value) / 100));
        state.actionValues[id] = val;
        state.activeTryScene = null;
        if (state.tab === 'try') renderSide();
        renderFrameNow(performance.now());
      };
    });
    actionBtnsEl.querySelectorAll('button[data-act]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.act;
        state.actionStates[id] = !state.actionStates[id];
        state.actionValues[id] = state.actionStates[id] ? 1 : 0;
        updateHeader();
      };
    });
  }

  function renderFeaLegend() {
    const r = state.res;
    const show = state.colorMode === 'fea' && Boolean(r?.fea) && state.tab === 'guide';
    feaLegEl.classList.toggle('sv2-hidden', !show);
    if (!show) return;
    const lg = r.feaLegend || {};
    const deflLine = lg.l360LimitMm
      ? `Defl ${(lg.maxDispMm ?? 0).toFixed(2)}/${lg.l360LimitMm.toFixed(2)}mm`
      : `Defl ${(lg.maxDispMm ?? 0).toFixed(2)}mm`;
    feaLegEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <b style="font-size:10.5px;letter-spacing:0.03em">FEA UTILIZATION</b>
        <span style="font:700 10px ui-monospace,monospace;color:${lg.statusOk !== false ? 'var(--ok)' : 'var(--accent)'}">${lg.statusOk !== false ? 'PASS' : 'CHECK'}</span>
      </div>
      <div class="sv2-fea-bar"></div>
      <div class="sv2-fea-lbls"><span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%+</span></div>
      <div class="sv2-fea-stats">
        <span>σ ${(lg.maxVmMpa ?? 0).toFixed(2)} MPa</span>
        <span>${deflLine}</span>
      </div>
      <div class="sv2-fea-stats" style="color:var(--muted)">
        <span>Frame SF ${(lg.minSF ?? 0).toFixed(1)}×</span>
        <span>Joint SF ${(lg.jointSF ?? 0).toFixed(1)}×</span>
      </div>
    `;
  }

  const announcerEl = document.getElementById('sv2Announcer');
  let _announceTimer = null;
  function _sv2_announce(msg) {
    if (!announcerEl) return;
    clearTimeout(_announceTimer);
    if (!msg) {
      announcerEl.textContent = '';
      return;
    }
    _announceTimer = setTimeout(() => {
      announcerEl.textContent = '';
      requestAnimationFrame(() => { announcerEl.textContent = msg; });
    }, 500);
  }

  const _sv2_supportsUserInvalid = (() => {
    try { return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('selector(:user-invalid)'); }
    catch { return false; }
  })();

  function syncFieldAria(el, errMsg, announce = false) {
    if (!el) return;
    const msg = String(errMsg || '');
    const errId = el.dataset.errId || '';
    const errEl = errId ? document.getElementById(errId) : null;
    if (typeof el.setCustomValidity === 'function') el.setCustomValidity(msg);
    const described = new Set((el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    if (msg) {
      el.setAttribute('aria-invalid', 'true');
      if (errId) described.add(errId);
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.add('show');
      }
      if (!_sv2_supportsUserInvalid) {
        el.classList.add('user-invalid-fallback');
        el.classList.remove('user-valid-fallback');
      }
      if (announce) _sv2_announce(msg);
    } else {
      el.removeAttribute('aria-invalid');
      if (errId) described.delete(errId);
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.remove('show');
      }
      if (!_sv2_supportsUserInvalid) {
        el.classList.remove('user-invalid-fallback');
        el.classList.add('user-valid-fallback');
      }
    }
    if (described.size) el.setAttribute('aria-describedby', [...described].join(' '));
    else el.removeAttribute('aria-describedby');
  }

  function verifiedBuild(r) {
    return r?.buildPlan?.verification?.ok === true && r.headerMeta?.verifyOk !== false;
  }

  function renderVerificationBanner(bp) {
    const ver = bp?.verification;
    if (!ver || ver.hasResult === false) return '<div class="sv2-callout warn" role="alert">Unverified build. Review before building.</div>';
    if (ver.ok === true && !ver.warnings?.length) return '';
    const sev = ver.severity || (ver.ok ? 'pass' : 'warn');
    const cls = sev === 'fail' ? 'saf' : 'warn';
    const title = sev === 'fail'
      ? 'Verification Failed — Do Not Cut or Build As-Is'
      : 'Review Structural / Geometry Warnings Before Building';
    const list = Array.isArray(ver.warnings) && ver.warnings.length
      ? `<ul>${ver.warnings.map((w) => `<li>${_sv2_esc(w)}</li>`).join('')}</ul>`
      : '';
    return `<div class="sv2-callout ${cls}" role="alert"><b>${_sv2_esc(title)}</b>${list}</div>`;
  }

  function generatePrintableShopPacketHtml() {
    if (!state.res) return '';
    let previewDataUrl = '';
    try {
      if ((state.tab === 'guide' || state.tab === 'video') && glCanvas.width >= 32 && glCanvas.height >= 32) {
        renderFrameNow(performance.now());
      }
      if (glCanvas.width >= 32 && glCanvas.height >= 32) {
        previewDataUrl = glCanvas.toDataURL('image/png');
      }
    } catch { previewDataUrl = ''; }
    return renderPrintableShopPacketHtml(state.res, {
      previewDataUrl,
      units: state.params.units || 'in_frac',
      fractionDenom: 32,
    });
  }

  function openPrintableShopPacket() {
    const html = generatePrintableShopPacketHtml();
    if (!html) return;
    let opened = false;
    try {
      const w = window.open('', '_blank');
      if (w && w.document) {
        w.document.open();
        w.document.write(html);
        w.document.close();
        opened = true;
      }
    } catch { opened = false; }
    if (opened) return;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(() => {
        try { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); } catch { /* ignore */ }
        setTimeout(() => { iframe.remove(); }, 60000);
      }, 250);
    } else {
      iframe.remove();
    }
  }

  function formatLenForInput(valIn) {
    const n = Number(valIn);
    if (!Number.isFinite(n)) return '';
    if (state.params.units === 'mm') return `${(n * 25.4).toFixed(1)} mm`;
    return formatInchesFrac(n * 25.4, 32);
  }

  async function rebuild(keepCam = false) {
    const t0 = performance.now();
    const hadPrevRes = Boolean(state.res && state.resRecipeId === state.activeRecipeId);
    const res = await activeRecipe.build(forge, state.params);
    state.lastRebuildMs = performance.now() - t0;
    state.res = res;
    state.resRecipeId = state.activeRecipeId;
    state.timeline = buildTimeline(res.buildPlan, { focus: res.camera.target });
    state.packedParts = res.allParts.map((s) => _sv2_packPart(s, res.grainAxes[s.name] || 'none'));
    renderer.uploadParts(state.packedParts);

    const stepById = new Map(res.buildPlan.steps.map((s) => [s.id, s]));
    const shopByKey = new Map(res.buildPlan.shoppingList.map((s) => [`shop_${s.id}`, s]));

    // Hydrate legacy null signatures on first load and reconcile changes on rebuilds.
    for (const [id, entry] of [...state.completedSteps.entries()]) {
      const st = stepById.get(id);
      if (!st) {
        state.completedSteps.delete(id);
        continue;
      }
      if (!entry || !entry.signature) {
        state.completedSteps.set(id, { signature: st.signature, summary: st.partSnapshot || '' });
      } else if (hadPrevRes && entry.signature !== st.signature) {
        state.completedSteps.delete(id);
        state.invalidatedSteps.set(id, {
          stepNumber: st.number,
          title: st.title,
          prevSummary: entry.summary || 'previous dimensions',
          nextSummary: st.partSnapshot || 'updated dimensions',
        });
      }
    }
    for (const [id, inv] of [...state.invalidatedSteps.entries()]) {
      const st = stepById.get(id);
      if (!st) {
        state.invalidatedSteps.delete(id);
      } else {
        state.invalidatedSteps.set(id, { ...inv, stepNumber: st.number, title: st.title });
      }
    }
    for (const cid of [...state.checkedItems]) {
      if (!cid.startsWith('shop_')) continue;
      const item = shopByKey.get(cid);
      if (!item) {
        state.checkedItems.delete(cid);
        state.checkedItemsMeta.delete(cid);
        continue;
      }
      const prevSig = state.checkedItemsMeta.get(cid);
      if (!prevSig) {
        state.checkedItemsMeta.set(cid, item.signature);
      } else if (hadPrevRes && prevSig !== item.signature) {
        state.checkedItems.delete(cid);
        state.checkedItemsMeta.delete(cid);
        state.invalidatedChecks.add(cid);
      }
    }
    for (const cid of [...state.invalidatedChecks]) {
      if (!shopByKey.has(cid)) state.invalidatedChecks.delete(cid);
    }

    if (state.stepIdx >= res.buildPlan.steps.length) state.stepIdx = res.buildPlan.steps.length - 1;
    if (!keepCam) {
      state.preExplodeCam = null;
      state.camAnim = null;
      focusCameraOnStep(res.buildPlan.steps[state.stepIdx]);
    } else if (state.explodePct > 0.05) {
      const framed = computeExplodeCam(state.explodePct, state.cam.yawDeg, state.cam.pitchDeg);
      if (framed) {
        state.cam.dist = framed.dist;
        state.cam.target = framed.target;
      }
    }
    if (state.selectedPartKey && !res.buildPlan.partDirectory[state.selectedPartKey]) {
      state.selectedPartKey = null;
    }
    if (!res.fea && state.colorMode === 'fea') state.colorMode = 'pbr';
    state.videoTimeSec = Math.min(state.videoTimeSec, state.timeline.totalSec);
    vScrub.max = String(state.timeline.totalSec);
    document.title = `${activeRecipe.meta.title} — Blood Forge Studio v2`;
    updateHeader();
    renderCustomizeDrawer();
    renderSide();
    renderFilmstrip();
    renderPreflight();
    renderCuts();
    renderPartPill();
    persist();
  }

  async function switchProject(id) {
    if (!recipeMap.has(id) || id === state.activeRecipeId) return;
    activeRecipe = recipeMap.get(id);
    const ps = loadProjSaved(id);
    state.activeRecipeId = id;
    state.params = { ...activeRecipe.meta.defaults, ...(ps.params || {}) };
    state.stepIdx = 0;
    state.stepAnimStart = performance.now();
    state.completedSteps = _sv2_loadCompletedSteps(ps.completedSteps);
    state.invalidatedSteps = _sv2_loadInvalidatedSteps(ps.invalidatedSteps);
    state.checkedItems = new Set(Array.isArray(ps.checkedItems) ? ps.checkedItems : []);
    state.checkedItemsMeta = new Map(
      ps.checkedItemsMeta && typeof ps.checkedItemsMeta === 'object'
        ? Object.entries(ps.checkedItemsMeta)
        : [],
    );
    state.invalidatedChecks = new Set(Array.isArray(ps.invalidatedChecks) ? ps.invalidatedChecks : []);
    state.selectedPartKey = null;
    state.selectedCutLabel = null;
    state.explodePct = 0;
    state.preExplodeCam = null;
    state.camAnim = null;
    state.resRecipeId = null;
    state.actionStates = {};
    state.actionValues = {};
    state.activeTryScene = null;
    state.colorMode = 'pbr';
    state.cutawayOn = false;
    state.videoPlaying = false;
    state.videoTimeSec = 0;
    vPlayBtn.textContent = '▶ Play';
    if (projSelEl) projSelEl.value = id;
    await rebuild(false);
    if (state.tab === 'video') seekTimeline(0);
  }

  function updateHeader() {
    const r = state.res;
    if (!r) return;
    const hm = r.headerMeta || {};
    const subLbl = hm.subLabel || r.species?.shortLabel || activeRecipe.meta.shortTitle || '';
    document.getElementById('sv2Sub').textContent = `Studio v2 · ${renderer.backend} · ${subLbl} · ${r.buildPlan.steps.length} steps`;
    document.getElementById('sv2Dims').textContent = r.buildPlan.project.dimsSummary;
    const verEl = document.getElementById('sv2Ver');
    verEl.textContent = verifiedBuild(r) ? (hm.verifyBadge || 'Verification passed') : r.buildPlan.verificationBadge || 'Review required';
    verEl.classList.toggle('ok', verifiedBuild(r));
    verEl.classList.toggle('warn', !verifiedBuild(r));
    document.querySelectorAll('.sv2-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
    document.getElementById('tExplode').classList.toggle('on', state.explodePct > 0.05);
    const tFeaBtn = document.getElementById('tFea');
    tFeaBtn.disabled = !r.fea;
    tFeaBtn.classList.toggle('on', state.colorMode === 'fea');
    renderActionButtons();
    renderFeaLegend();
    expTplBtn.classList.toggle('sv2-hidden', !r.templateSvg);
    const hasSheetDxf = Boolean(r.sheetNest);
    if (expDxfBtn) expDxfBtn.classList.toggle('sv2-hidden', !hasSheetDxf);
    if (menuDxfBtn) menuDxfBtn.disabled = !hasSheetDxf;
    if (menuTplBtn) menuTplBtn.disabled = !r.templateSvg;
    if (vpHintEl) vpHintEl.classList.toggle('sv2-hidden', state.tab === 'video' || Boolean(state.selectedPartKey));
    document.getElementById('tFuture').textContent = `Future: ${state.futureMode === 'ghost' ? 'Ghost' : 'Hide'}`;
    document.getElementById('tCut').classList.toggle('on', state.cutawayOn);
  }

  function renderPartPill() {
    const key = state.selectedPartKey;
    const p = key ? state.res?.buildPlan?.partDirectory?.[key] : null;
    if (!p || state.tab === 'video') {
      partPillEl.classList.add('sv2-hidden');
      if (vpHintEl) vpHintEl.classList.toggle('sv2-hidden', state.tab === 'video');
      return;
    }
    partPillEl.classList.remove('sv2-hidden');
    if (vpHintEl) vpHintEl.classList.add('sv2-hidden');
    const stepJump = p.steps?.length ? p.steps[0] : 1;
    partPillEl.innerHTML = `
      <span class="key">${_sv2_esc(p.key)}</span>
      <div style="flex:1;min-width:160px">
        <div style="font-weight:700;font-size:12.5px">${_sv2_esc(p.name)} <span style="color:var(--muted);font-weight:500">(×${p.qty})</span></div>
        <div style="font:500 11px ui-monospace,monospace;color:var(--muted)">${_sv2_esc(p.dimsLabel)} · ${_sv2_esc(p.material)} · Grain: ${p.grainAxis.toUpperCase()} · ${_sv2_esc(p.jointFixity)}</div>
      </div>
      ${p.cutLabels.length ? `<button class="sv2-btn" id="ppCutBtn">Cut-List</button>` : ''}
      <button class="sv2-btn" id="ppStepBtn">Step ${stepJump}</button>
      <button class="sv2-btn" id="ppCloseBtn">✕</button>
    `;
    document.getElementById('ppCloseBtn').onclick = () => { state.selectedPartKey = null; renderPartPill(); renderSide(); renderCuts(); };
    document.getElementById('ppStepBtn').onclick = () => goToStep(stepJump);
    const cb = document.getElementById('ppCutBtn');
    if (cb) cb.onclick = () => { state.selectedCutLabel = p.cutLabels[0]; setTab('cuts'); };
  }

  function _sv2_applyTryScene(sceneId) {
    const scenes = state.res?.tryIt?.scenes || [];
    const sc = scenes.find((s) => s.id === sceneId);
    if (!sc) return false;
    state.activeTryScene = sc.id;
    if (sc.actionValues && typeof sc.actionValues === 'object') {
      for (const [k, v] of Object.entries(sc.actionValues)) {
        state.actionValues[k] = Math.max(0, Math.min(1, Number(v) || 0));
      }
    }
    if (sc.camera && typeof sc.camera === 'object') {
      const c = sc.camera;
      animateCameraTo({
        yawDeg: Number.isFinite(c.yawDeg) ? c.yawDeg : state.cam.yawDeg,
        pitchDeg: Number.isFinite(c.pitchDeg) ? c.pitchDeg : state.cam.pitchDeg,
        dist: Number.isFinite(c.dist) ? c.dist : state.cam.dist,
        target: Array.isArray(c.target) && c.target.length === 3 ? c.target.map(Number) : [...state.cam.target],
      }, 280);
    }
    renderActionButtons();
    if (state.tab === 'try') renderSide();
    renderFrameNow(performance.now());
    return true;
  }

  function currentActionValues(actions) {
    const values = {};
    for (const a of actions) {
      if (a.kind === 'slider') {
        const value = Number(state.actionValues[a.id]);
        values[a.id] = Number.isFinite(value) ? value : (Number(a.defaultValue) || 0);
      } else {
        values[a.id] = state.actionStates[a.id] ? 1 : (Number(state.actionValues[a.id]) || 0);
      }
    }
    return values;
  }

  function renderSide() {
    const r = state.res;
    if (!r) return;
    if (state.tab === 'try') {
      const bp = r.buildPlan;
      const actions = r.actions || [];
      const curVals = currentActionValues(actions);
      const scenes = r.tryIt?.scenes || [];
      const readouts = typeof r.tryIt?.getReadouts === 'function' ? r.tryIt.getReadouts(curVals) : [];
      const renderReadoutItems = (list) => list.map((ro) => `<div style="background:rgba(255,255,255,0.03);padding:6px;border-radius:6px;border:1px solid var(--border)"><div style="color:var(--muted);font-size:10px">${_sv2_esc(ro.label)}</div><b data-try-readout>${_sv2_esc(ro.value)}</b></div>`).join('');
      const notes = Array.isArray(r.tryIt?.notes) ? r.tryIt.notes : [];
      const inputChecks = Array.isArray(bp?.inputChecks) ? bp.inputChecks : [];
      sideEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center">
          <b style="font-size:14px">Try It — Live Mechanism</b>
          <span class="sv2-pill ${verifiedBuild(r) ? 'ok' : 'warn'}">${verifiedBuild(r) ? 'PASS' : 'CHECK'}</span>
        </div>
        ${scenes.length ? `
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0">
            ${scenes.map((sc) => `<button type="button" class="sv2-btn ${state.activeTryScene === sc.id ? 'on' : ''}" data-try-scene="${_sv2_esc(sc.id)}">${_sv2_esc(sc.label)}</button>`).join('')}
          </div>
        ` : ''}
        <div class="sv2-card" style="padding:10px">
          <h3 style="margin:0 0 8px;font-size:12px">Controls</h3>
          ${actions.length ? actions.map((a) => {
            if (a.kind === 'slider') {
              const v = curVals[a.id] ?? 0;
              const pct = Math.round(v * 100);
              const valLabel = typeof a.formatValue === 'function' ? a.formatValue(v) : `${pct}%`;
              return `<div style="margin-bottom:8px">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px"><span>${_sv2_esc(a.label)}</span><b id="tryVal_${_sv2_esc(a.id)}">${_sv2_esc(valLabel)}</b></div>
                <input type="range" min="0" max="100" value="${pct}" data-try-slider="${_sv2_esc(a.id)}" style="width:100%" ${a.enabled === false ? 'disabled' : ''}>
              </div>`;
            }
            const on = Boolean(state.actionStates[a.id]);
            return `<button type="button" class="sv2-btn ${on ? 'on' : ''}" data-try-toggle="${_sv2_esc(a.id)}" style="margin:0 6px 6px 0" ${a.enabled === false ? 'disabled' : ''}>${_sv2_esc(a.label)}</button>`;
          }).join('') : '<div style="font-size:12px;color:var(--muted)">No interactive mechanism controls defined for this project.</div>'}
        </div>
        ${readouts.length ? `
          <div class="sv2-card" style="padding:10px">
            <h3 style="margin:0 0 6px;font-size:12px">Live Readouts</h3>
            <div data-try-readouts style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11.5px">
              ${renderReadoutItems(readouts)}
            </div>
          </div>
        ` : ''}
        ${inputChecks.length ? `
          <div class="sv2-card" style="padding:10px">
            <h3 style="margin:0 0 6px;font-size:12px">Parameter Validity Guardrails</h3>
            <div style="display:flex;flex-direction:column;gap:4px;font-size:11px">
              ${inputChecks.map((ic) => `<div style="display:flex;justify-content:space-between;gap:6px"><span style="color:var(--muted)">${_sv2_esc(ic.expr)}</span><b style="color:${ic.ok === true ? 'var(--ok)' : (ic.ok === false ? 'var(--accent)' : 'var(--muted)')}">${ic.ok === true ? 'OK' : (ic.ok === false ? 'OUT' : 'INFO')}</b></div>`).join('')}
            </div>
          </div>
        ` : ''}
        ${notes.length ? `
          <div class="sv2-card" style="padding:10px">
            <h3 style="margin:0 0 6px;font-size:12px">Engineering &amp; Safety Notes</h3>
            <ul style="margin:0;padding-left:16px;font-size:11.5px;color:var(--muted);line-height:1.45">
              ${notes.map((n) => `<li>${_sv2_esc(n)}</li>`).join('')}
            </ul>
          </div>
        ` : ''}
      `;
      sideEl.querySelectorAll('button[data-try-scene]').forEach((btn) => {
        btn.onclick = () => _sv2_applyTryScene(btn.dataset.tryScene);
      });
      sideEl.querySelectorAll('input[data-try-slider]').forEach((inp) => {
        inp.oninput = () => {
          const id = inp.dataset.trySlider;
          const val = Math.max(0, Math.min(1, Number(inp.value) / 100));
          state.actionValues[id] = val;
          state.activeTryScene = null;
          sideEl.querySelectorAll('[data-try-scene]').forEach((btn) => btn.classList.remove('on'));
          const act = actions.find((a) => a.id === id);
          const lbl = document.getElementById(`tryVal_${id}`);
          if (lbl && act) lbl.textContent = typeof act.formatValue === 'function' ? act.formatValue(val) : `${Math.round(val * 100)}%`;
          // Keep the active range input mounted for keyboard focus and continuous dragging.
          const updated = r.tryIt?.getReadouts?.(currentActionValues(actions)) || [];
          const readoutGrid = sideEl.querySelector('[data-try-readouts]');
          if (readoutGrid) readoutGrid.innerHTML = renderReadoutItems(updated);
          renderActionButtons();
          renderFrameNow(performance.now());
        };
      });
      sideEl.querySelectorAll('button[data-try-toggle]').forEach((btn) => {
        btn.onclick = () => {
          const id = btn.dataset.tryToggle;
          state.actionStates[id] = !state.actionStates[id];
          state.actionValues[id] = state.actionStates[id] ? 1 : 0;
          updateHeader();
          renderSide();
          renderFrameNow(performance.now());
        };
      });
      return;
    }
    if (state.tab === 'video') {
      const sample = sampleTimeline(state.timeline, state.videoTimeSec);
      const verOk = verifiedBuild(r);
      const closingDesc = verOk ? 'verified closing card.' : 'review-warnings closing card.';
      sideEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center">
          <b style="font-size:14px">Video Storyboard</b>
          <span style="font:600 11px ui-monospace,monospace;color:var(--muted)">${fmtSec(state.timeline.totalSec)} total</span>
        </div>
        <p style="margin:0;color:var(--muted);font-size:12px;line-height:1.4">
          Deterministic 1280×720 choreography driven straight from the live BuildPlan — hero orbit, explode, ${r.buildPlan.steps.length} steps, live mechanism check &amp; ${closingDesc}
        </p>
        ${!verOk ? renderVerificationBanner(r.buildPlan) : ''}
        <div class="sv2-chapters">
          ${state.timeline.chapters.map((ch) => `
            <button class="sv2-chbtn ${ch.index === sample.chapterIndex ? 'active' : ''}" data-t="${ch.startSec + 0.05}">
              <span style="display:flex;align-items:center;gap:6px">
                <span style="width:8px;height:8px;border-radius:99px;background:${ch.color};display:inline-block"></span>
                <span>${_sv2_esc(ch.label)}</span>
              </span>
              <span style="font:600 10.5px ui-monospace,monospace;color:var(--muted)">${fmtSec(ch.startSec)}</span>
            </button>
          `).join('')}
        </div>
      `;
      sideEl.querySelectorAll('.sv2-chbtn').forEach((btn) => {
        btn.onclick = () => seekTimeline(Number(btn.dataset.t));
      });
      return;
    }

    const bp = r.buildPlan;
    const st = bp.steps[state.stepIdx];
    const done = state.completedSteps.has(st.id);
    const curInv = state.invalidatedSteps.get(st.id);
    const staleList = [...state.invalidatedSteps.entries()]
      .sort((a, b) => (a[1].stepNumber || 0) - (b[1].stepNumber || 0));
    const staleBanner = staleList.length
      ? `<div class="sv2-callout warn" role="status">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
            <b>${staleList.length} completed step${staleList.length === 1 ? '' : 's'} invalidated by updated dimensions</b>
            <button class="sv2-btn" id="sv2DismissStale" style="padding:2px 7px;font-size:10.5px">Dismiss</button>
          </div>
          <div class="sv2-stale-links">
            ${staleList.map(([, v]) => `<button class="sv2-chip" data-jump-step="${v.stepNumber}">↻ Step ${v.stepNumber}</button>`).join('')}
          </div>
        </div>`
      : '';
    const stepStaleCallout = curInv
      ? `<div class="sv2-callout warn"><b>Re-verify this step:</b> part specs changed (${_sv2_esc(curInv.prevSummary)} → ${_sv2_esc(curInv.nextSummary)}).</div>`
      : '';
    sideEl.innerHTML = `
      ${staleBanner}
      <div class="sv2-step-hdr">
        <span class="sv2-phase" style="background:${st.phaseColor}">STEP ${st.number} OF ${bp.steps.length} · ${_sv2_esc(st.phaseLabel.toUpperCase())}</span>
        <span style="font:600 11px ui-monospace,monospace;color:var(--muted)">${state.completedSteps.size}/${bp.steps.length} done</span>
      </div>
      <h2 class="sv2-step-title">${_sv2_esc(st.title)}</h2>
      <p class="sv2-step-sum">${_sv2_esc(st.summary)}</p>
      ${stepStaleCallout}
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="sv2-btn" id="sPrev" ${state.stepIdx === 0 ? 'disabled' : ''}>← Prev</button>
        <button class="sv2-btn pri" id="sNext" ${state.stepIdx >= bp.steps.length - 1 ? 'disabled' : ''}>Next →</button>
        <button class="sv2-btn" id="sReplay">↺ Replay</button>
        <button class="sv2-btn ${done ? 'on' : ''}" id="sDone">${done ? '✓ Done' : 'Mark Done'}</button>
      </div>
      <div class="sv2-kv">
        <b>Active Parts (click to highlight & trace)</b>
        <div class="sv2-chips">
          ${st.activePartKeys.map((pk) => {
            const p = bp.partDirectory[pk];
            return `<button class="sv2-chip ${state.selectedPartKey === pk ? 'sel' : ''}" data-pk="${pk}">[${pk}] ${_sv2_esc(p?.name || pk)}</button>`;
          }).join('')}
        </div>
      </div>
      <ol class="sv2-ol">
        ${st.instructions.map((line) => `<li>${_sv2_esc(line)}</li>`).join('')}
      </ol>
      ${st.fastenersUsed.length ? `<div class="sv2-kv"><b>Fasteners</b>${st.fastenersUsed.map((f) => `<div><b>${f.qty}×</b> ${_sv2_esc(f.spec)} <span style="color:var(--muted)">(${_sv2_esc(f.joint || '')})</span></div>`).join('')}</div>` : ''}
      ${st.toolsUsed.length ? `<div class="sv2-kv"><b>Tools for This Step</b><div>${st.toolsUsed.map(_sv2_esc).join(' · ')}</div></div>` : ''}
      ${st.tip ? `<div class="sv2-callout tip"><b>Woodworker’s Tip:</b> ${_sv2_esc(st.tip)}</div>` : ''}
      ${st.safety ? `<div class="sv2-callout saf"><b>Safety:</b> ${_sv2_esc(st.safety)}</div>` : ''}
    `;
    document.getElementById('sPrev').onclick = () => goToStep(state.stepIdx);
    document.getElementById('sNext').onclick = () => goToStep(state.stepIdx + 2);
    document.getElementById('sReplay').onclick = () => { state.stepAnimStart = performance.now(); };
    document.getElementById('sDone').onclick = () => {
      if (state.completedSteps.has(st.id)) {
        state.completedSteps.delete(st.id);
      } else {
        state.completedSteps.set(st.id, { signature: st.signature, summary: st.partSnapshot || '' });
        state.invalidatedSteps.delete(st.id);
      }
      persist();
      renderSide();
      renderFilmstrip();
    };
    const dismissBtn = document.getElementById('sv2DismissStale');
    if (dismissBtn) {
      dismissBtn.onclick = () => {
        state.invalidatedSteps.clear();
        persist();
        renderSide();
        renderFilmstrip();
      };
    }
    sideEl.querySelectorAll('button[data-jump-step]').forEach((btn) => {
      btn.onclick = () => goToStep(Number(btn.dataset.jumpStep));
    });
    sideEl.querySelectorAll('.sv2-chip[data-pk]').forEach((chip) => {
      chip.onclick = () => selectPart(chip.dataset.pk);
    });
  }

  function renderFilmstrip() {
    const bp = state.res?.buildPlan;
    if (!bp) return;
    filmEl.innerHTML = bp.steps.map((st, idx) => {
      const isDone = state.completedSteps.has(st.id);
      const isStale = state.invalidatedSteps.has(st.id);
      const cls = ['sv2-fbtn'];
      if (idx === state.stepIdx && state.tab === 'guide') cls.push('active');
      if (isDone) cls.push('done');
      else if (isStale) cls.push('stale');
      const glyph = isDone ? '✓' : (isStale ? '↻' : '');
      const tipSuffix = isStale ? ' (Specs changed — re-verify)' : '';
      return `<button class="${cls.join(' ')}" data-idx="${idx}" title="${_sv2_esc(st.title + tipSuffix)}">
        <span style="width:7px;height:7px;border-radius:99px;background:${st.phaseColor}"></span>
        <span>${st.number}${glyph}</span>
      </button>`;
    }).join('');
    filmEl.querySelectorAll('.sv2-fbtn').forEach((b) => {
      b.onclick = () => {
        if (state.tab !== 'guide') setTab('guide');
        goToStep(Number(b.dataset.idx) + 1);
      };
    });
  }

  function renderPreflight() {
    const r = state.res;
    if (!r) return;
    const bp = r.buildPlan;
    const shopSigMap = new Map(bp.shoppingList.map((s) => [`shop_${s.id}`, s.signature]));
    const chk = (id, label, sub = '') => {
      const on = state.checkedItems.has(id);
      const isUpd = state.invalidatedChecks.has(id);
      return `<label class="sv2-chk ${on ? 'checked' : ''}"><input type="checkbox" data-cid="${_sv2_esc(id)}" ${on ? 'checked' : ''}><span>${_sv2_esc(label)}${sub ? ` <small style="color:var(--muted)">(${_sv2_esc(sub)})</small>` : ''}${isUpd ? '<span class="sv2-badge-upd">Updated</span>' : ''}</span></label>`;
    };
    const totalShop = bp.shoppingList.reduce((a, b) => a + (b.estUsd || 0), 0);
    const unifiedShop = r.shoppingList || bp.unifiedShopping || null;
    const hasUnifiedShop = Boolean(unifiedShop && ((unifiedShop.hardware?.length || 0) + (unifiedShop.filament?.length || 0) + (unifiedShop.consumables?.length || 0) > 0));
    const shopCardHtml = hasUnifiedShop
      ? `
        <div class="sv2-card">
          <h3>Shopping List${totalShop ? ` <span style="color:var(--accent)">~$${totalShop}</span>` : ''}</h3>
          ${unifiedShop.hardware?.length ? `<div style="font-size:11px;font-weight:700;color:var(--muted);margin:4px 0">Purchased Hardware</div>${unifiedShop.hardware.map((h, i) => chk(`hw_${i}_${h.key}`, h.line)).join('')}` : ''}
          ${unifiedShop.filament?.length ? `<div style="font-size:11px;font-weight:700;color:var(--muted);margin:8px 0 4px">Filament (${unifiedShop.totalFilamentOz} oz / ${unifiedShop.totalFilamentG} g)</div>${unifiedShop.filament.map((f, i) => chk(`fil_${i}_${f.material}_${f.color}`, f.line, f.massSource === 'sliced' ? 'sliced' : 'est.')).join('')}` : ''}
          ${unifiedShop.consumables?.length ? `<div style="font-size:11px;font-weight:700;color:var(--muted);margin:8px 0 4px">Consumables &amp; Extras</div>${unifiedShop.consumables.map((c, i) => chk(`con_${i}_${c.name}`, c.line)).join('')}` : ''}
        </div>`
      : `
        <div class="sv2-card">
          <h3>Shopping List (Store Units) <span style="color:var(--accent)">~$${totalShop}</span></h3>
          ${bp.shoppingList.map((s) => chk(`shop_${s.id}`, `${s.qty} — ${s.item}`, `Parts ${s.partKeys}${s.estUsd ? ` · ~$${s.estUsd}` : ''}`)).join('')}
        </div>`;
    preflightEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <div>
          <h2 style="margin:0;font-size:20px">Pre-Flight Dashboard & Bill of Materials</h2>
          <div style="color:var(--muted);font-size:12.5px">${_sv2_esc(bp.project.fitToItemNote)} · Est. ${bp.project.estBuildHours} · Est. $${totalShop}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="sv2-pill ${verifiedBuild(r) ? 'ok' : 'warn'}">${_sv2_esc(r.headerMeta?.preflightBadge || r.buildPlan.verificationBadge || 'Unverified')}</span>
          <button class="sv2-btn pri" id="pfPrintBtn">🖨 Print Shop Packet</button>
        </div>
      </div>
      ${renderVerificationBanner(bp)}
      <div class="sv2-grid">
        ${shopCardHtml}
        <div class="sv2-card">
          <h3>Fasteners Mapped to Joints</h3>
          <table class="sv2-tbl">
            <thead><tr><th>Qty</th><th>Fastener</th><th>Joint</th></tr></thead>
            <tbody>
              ${bp.fastenersByJoint.map((f) => `<tr><td><b>${f.qty}×</b></td><td>${_sv2_esc(f.spec)}</td><td>${_sv2_esc(f.joint)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="sv2-card">
          <h3>Tools Required</h3>
          <b style="font-size:11px;color:var(--muted)">HAND TOOLS</b>
          ${bp.tools.hand.map((t, i) => chk(`th_${i}`, t)).join('')}
          <b style="font-size:11px;color:var(--muted);margin-top:6px">POWER TOOLS</b>
          ${bp.tools.power.map((t, i) => chk(`tp_${i}`, t)).join('')}
          <b style="font-size:11px;color:var(--muted);margin-top:6px">BITS & CONSUMABLES</b>
          ${bp.tools.bitsAndConsumables.map((t, i) => chk(`tb_${i}`, t)).join('')}
        </div>
        <div class="sv2-card">
          <h3>Shop Jigs & Spacer Blocks</h3>
          ${bp.jigsAndSpacers.map((j, i) => chk(`jg_${i}`, j.name, `${j.usedIn} — ${j.purpose}`)).join('')}
          <h3 style="margin-top:10px">Wood Finishing Schedule</h3>
          <div style="display:flex;gap:6px">
            <button class="sv2-btn ${state.finishTab === 'recommended' ? 'on' : ''}" id="finRec">Recommended</button>
            <button class="sv2-btn ${state.finishTab === 'alternate' ? 'on' : ''}" id="finAlt">Alternate (Low-Odor)</button>
          </div>
          <ol class="sv2-ol" style="font-size:12px">
            ${(bp.finishing[state.finishTab] || []).map((l) => `<li>${_sv2_esc(l)}</li>`).join('')}
          </ol>
          ${bp.finishing.safetyWarnings.map((w) => `<div class="sv2-callout saf">${_sv2_esc(w)}</div>`).join('')}
        </div>
      </div>
    `;
    document.getElementById('pfPrintBtn').onclick = () => openPrintableShopPacket();
    preflightEl.querySelectorAll('input[data-cid]').forEach((inp) => {
      inp.onchange = () => {
        const cid = inp.dataset.cid;
        if (inp.checked) {
          state.checkedItems.add(cid);
          if (shopSigMap.has(cid)) state.checkedItemsMeta.set(cid, shopSigMap.get(cid));
          state.invalidatedChecks.delete(cid);
          inp.closest('.sv2-chk')?.querySelector('.sv2-badge-upd')?.remove();
        } else {
          state.checkedItems.delete(cid);
          state.checkedItemsMeta.delete(cid);
        }
        inp.closest('.sv2-chk').classList.toggle('checked', inp.checked);
        persist();
      };
    });
    document.getElementById('finRec').onclick = () => { state.finishTab = 'recommended'; renderPreflight(); };
    document.getElementById('finAlt').onclick = () => { state.finishTab = 'alternate'; renderPreflight(); };
  }

  function renderCuts() {
    const r = state.res;
    if (!r) return;
    const bp = r.buildPlan;
    const cm = r.cutsMeta || {};
    const groups = {};
    for (const p of Object.values(bp.partDirectory)) {
      if (!groups[p.group]) groups[p.group] = [];
      groups[p.group].push(p);
    }
    const tblRows = Object.entries(groups).map(([grp, list]) => `
      <tr><td colspan="6" style="background:var(--surface2);font-weight:800;font-size:11px;text-transform:uppercase;color:var(--accent)">${_sv2_esc(grp)}</td></tr>
      ${list.map((p) => `
        <tr class="click ${state.selectedPartKey === p.key ? 'sel' : ''}" data-pk="${p.key}">
          <td><b style="color:var(--accent2)">[${p.key}]</b></td>
          <td><b>${_sv2_esc(p.name)}</b></td>
          <td>${p.qty}</td>
          <td style="font-family:ui-monospace,monospace">${_sv2_esc(p.dimsLabel)}</td>
          <td>${_sv2_esc(p.material)} · ${p.grainAxis.toUpperCase()}</td>
          <td style="color:var(--muted)">${_sv2_esc(p.notes)}</td>
        </tr>
      `).join('')}
    `).join('');

    const hasTpl = Boolean(r.templateSvg);
    const tplFile = cm.templateFilename || `${activeRecipe.meta.id}-template-1to1.svg`;
    cutsEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <div>
          <h2 style="margin:0;font-size:20px">${_sv2_esc(cm.title || 'Cutting List & Board Maps')}</h2>
          <div style="color:var(--muted);font-size:12.5px">${_sv2_esc(cm.subtitle || 'Click any part row to highlight it in 3D · 1/8" kerf · 1" end trim')}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="sv2-btn pri" id="ctPrintPacketBtn">🖨 Print Shop Packet</button>
          ${hasTpl ? `<button class="sv2-btn" id="dlTplBtn">↓ Download 1:1 Template SVG</button>
          <button class="sv2-btn" id="prTplBtn">Print Template</button>` : ''}
        </div>
      </div>
      ${renderVerificationBanner(bp)}
      <div class="sv2-card">
        <h3>Master Cutting List (Grouped by Sub-Assembly)</h3>
        <div style="overflow-x:auto">
          <table class="sv2-tbl">
            <thead><tr><th>Key</th><th>Part</th><th>Qty</th><th>T × W × L</th><th>Stock · Grain</th><th>Joinery / Note</th></tr></thead>
            <tbody>${tblRows}</tbody>
          </table>
        </div>
      </div>
      <div class="sv2-grid">
        <div class="sv2-card">
          <h3>${_sv2_esc(cm.lumberCardTitle || '1D Lumber Cut-List Map')}</h3>
          <div class="sv2-svg-box">${r.cutListSvg}</div>
        </div>
        <div class="sv2-card">
          <h3>${_sv2_esc(cm.sheetCardTitle || '2D Sheet-Goods Nest')}</h3>
          <div class="sv2-svg-box">${r.sheetNestSvg}</div>
        </div>
      </div>
      ${hasTpl ? `<div class="sv2-card">
        <h3>${_sv2_esc(cm.templateCardTitle || '1:1 Printable Calibration Template')}</h3>
        <div class="sv2-svg-box paper">${r.templateSvg}</div>
      </div>` : ''}
    `;
    document.getElementById('ctPrintPacketBtn').onclick = () => openPrintableShopPacket();
    cutsEl.querySelectorAll('tr[data-pk]').forEach((tr) => {
      tr.onclick = () => {
        selectPart(tr.dataset.pk);
        setTab('guide');
      };
    });
    if (hasTpl) {
      document.getElementById('dlTplBtn').onclick = () => _sv2_download(r.templateSvg, tplFile, 'image/svg+xml');
      document.getElementById('prTplBtn').onclick = () => {
        const w = window.open('', '_blank');
        if (w) { w.document.write(r.templateSvg); w.document.close(); setTimeout(() => w.print(), 250); }
      };
    }
  }

  let custBoundRecipeId = null;
  function renderCustomizeDrawer() {
    const r = state.res;
    if (!r) return;
    document.getElementById('sv2CustIntro').textContent = activeRecipe.meta.customizeIntro
      || 'Adjust parameters to re-solve the live Blood WASM geometry, FEA checks, cut-lists & templates.';
    const ctrlWrap = document.getElementById('sv2CustControls');
    const controls = activeRecipe.meta.controls || [];

    if (custBoundRecipeId !== state.activeRecipeId) {
      custBoundRecipeId = state.activeRecipeId;
      let stockHeaderShown = false;
      ctrlWrap.innerHTML = controls.map((c) => {
        const hdr = (c.group === 'stock' && !stockHeaderShown)
          ? (stockHeaderShown = true, '<div class="sv2-stock-hdr">Actual Stock Thickness</div>')
          : '';
        if (c.type === 'length') {
          const presetsHtml = Array.isArray(c.presets) && c.presets.length
            ? `<div class="sv2-presets">${c.presets.map((p) => `<button type="button" class="sv2-preset-chip" data-pkey="${_sv2_esc(c.key)}" data-pval="${_sv2_esc(p)}">${_sv2_esc(p)}</button>`).join('')}</div>`
            : '';
          return `${hdr}<div class="sv2-slrow">
            <div class="sv2-dim-head">
              <label for="dt_${_sv2_esc(c.key)}">${_sv2_esc(c.label)}</label>
              <input type="text" class="sv2-dim-in" id="dt_${_sv2_esc(c.key)}" data-err-id="de_${_sv2_esc(c.key)}" inputmode="text" autocomplete="off" spellcheck="false" />
            </div>
            <input type="range" id="ds_${_sv2_esc(c.key)}" min="${c.min}" max="${c.max}" step="${c.step}" aria-label="${_sv2_esc(c.label)} slider" />
            ${presetsHtml}
            <div class="sv2-err-msg" id="de_${_sv2_esc(c.key)}"></div>
            ${c.noteKey ? `<small id="dn_${_sv2_esc(c.noteKey)}" style="color:var(--muted);font-size:11px"></small>` : ''}
          </div>`;
        }
        if (c.type === 'number_range') {
          return `${hdr}<div class="sv2-slrow">
            <div class="sv2-dim-head">
              <label for="dt_${_sv2_esc(c.key)}">${_sv2_esc(c.label)}</label>
              <input type="text" class="sv2-dim-in" id="dt_${_sv2_esc(c.key)}" data-err-id="de_${_sv2_esc(c.key)}" inputmode="decimal" autocomplete="off" />
            </div>
            <input type="range" id="ds_${_sv2_esc(c.key)}" min="${c.min}" max="${c.max}" step="${c.step}" aria-label="${_sv2_esc(c.label)} slider" />
            <div class="sv2-err-msg" id="de_${_sv2_esc(c.key)}"></div>
            ${c.noteKey ? `<small id="dn_${_sv2_esc(c.noteKey)}" style="color:var(--muted);font-size:11px"></small>` : ''}
          </div>`;
        }
        if (c.type === 'range') {
          return `${hdr}<div class="sv2-slrow">
            <label><span>${_sv2_esc(c.label)}</span><span id="dv_${_sv2_esc(c.key)}"></span></label>
            <input type="range" id="ds_${_sv2_esc(c.key)}" min="${c.min}" max="${c.max}" step="${c.step}" />
          </div>`;
        }
        if (c.type === 'checkbox') {
          return `${hdr}<div class="sv2-slrow">
            <label style="align-items:center"><span>${_sv2_esc(c.label)}</span><input type="checkbox" id="ds_${_sv2_esc(c.key)}" /></label>
            ${c.noteKey ? `<small id="dn_${_sv2_esc(c.noteKey)}" style="color:var(--muted);font-size:11px"></small>` : ''}
          </div>`;
        }
        if (c.type === 'select') {
          return `${hdr}<div class="sv2-slrow">
            <label><span>${_sv2_esc(c.label)}</span></label>
            <select id="ds_${_sv2_esc(c.key)}">
              ${(c.options || []).map((o) => `<option value="${_sv2_esc(o.value)}">${_sv2_esc(o.label)}</option>`).join('')}
            </select>
            ${c.noteKey ? `<small id="dn_${_sv2_esc(c.noteKey)}" style="color:var(--muted);font-size:11px"></small>` : ''}
          </div>`;
        }
        return '';
      }).join('');

      for (const c of controls) {
        const el = document.getElementById(`ds_${c.key}`);
        const txtEl = document.getElementById(`dt_${c.key}`);
        if (c.type === 'length' && txtEl && el) {
          const commitLen = (announce = true) => {
            const raw = txtEl.value;
            let inches;
            try {
              const defUnit = state.params.units === 'mm' ? 'mm' : 'in';
              inches = parseLengthInches(raw, defUnit);
            } catch (err) {
              syncFieldAria(txtEl, err?.message || `Enter a valid measurement (e.g. 10 3/32" or 18 mm).`, announce);
              return;
            }
            if (inches < c.min - 1e-6 || inches > c.max + 1e-6) {
              const rangeMsg = state.params.units === 'mm'
                ? `Enter ${(c.min * 25.4).toFixed(1)}–${(c.max * 25.4).toFixed(1)} mm.`
                : `Enter ${formatInchesFrac(c.min * 25.4, 32)} to ${formatInchesFrac(c.max * 25.4, 32)}.`;
              syncFieldAria(txtEl, rangeMsg, announce);
              return;
            }
            const clamped = Math.max(c.min, Math.min(c.max, inches));
            syncFieldAria(txtEl, '', false);
            el.value = String(clamped);
            txtEl.value = formatLenForInput(clamped);
            if (Math.abs(clamped - Number(state.params[c.key] ?? NaN)) > 1e-6) {
              scheduleRebuild({ [c.key]: clamped });
            }
          };
          el.oninput = () => {
            const v = Number(el.value);
            syncFieldAria(txtEl, '', false);
            txtEl.value = formatLenForInput(v);
            scheduleRebuild({ [c.key]: v });
          };
          txtEl.oninput = () => {
            if (txtEl.getAttribute('aria-invalid') === 'true') {
              try {
                const defUnit = state.params.units === 'mm' ? 'mm' : 'in';
                const inches = parseLengthInches(txtEl.value, defUnit);
                if (inches >= c.min - 1e-6 && inches <= c.max + 1e-6) syncFieldAria(txtEl, '', false);
              } catch { /* wait for blur/Enter */ }
            }
          };
          txtEl.onkeydown = (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitLen(true);
            }
          };
          txtEl.onblur = () => commitLen(true);
        } else if (c.type === 'number_range' && txtEl && el) {
          const commitNum = (announce = true) => {
            const stripped = txtEl.value.replace(new RegExp(`${(c.suffix || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '').trim();
            const n = Number(stripped);
            if (!stripped || !Number.isFinite(n)) {
              syncFieldAria(txtEl, `Enter a number between ${c.min} and ${c.max}${c.suffix || ''}.`, announce);
              return;
            }
            if (n < c.min || n > c.max) {
              syncFieldAria(txtEl, `Enter ${c.min}–${c.max}${c.suffix || ''}.`, announce);
              return;
            }
            syncFieldAria(txtEl, '', false);
            el.value = String(n);
            txtEl.value = `${n}${c.suffix || ''}`;
            if (Math.abs(n - Number(state.params[c.key] ?? NaN)) > 1e-6) {
              scheduleRebuild({ [c.key]: n });
            }
          };
          el.oninput = () => {
            const v = Number(el.value);
            syncFieldAria(txtEl, '', false);
            txtEl.value = `${v}${c.suffix || ''}`;
            scheduleRebuild({ [c.key]: v });
          };
          txtEl.oninput = () => {
            if (txtEl.getAttribute('aria-invalid') === 'true') {
              const stripped = txtEl.value.replace(new RegExp(`${(c.suffix || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '').trim();
              const n = Number(stripped);
              if (stripped && Number.isFinite(n) && n >= c.min && n <= c.max) syncFieldAria(txtEl, '', false);
            }
          };
          txtEl.onkeydown = (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitNum(true);
            }
          };
          txtEl.onblur = () => commitNum(true);
        } else if (c.type === 'range' && el) {
          el.oninput = () => {
            const valEl = document.getElementById(`dv_${c.key}`);
            if (valEl) valEl.textContent = `${el.value}${c.suffix || ''}`;
            scheduleRebuild({ [c.key]: Number(el.value) });
          };
        } else if (c.type === 'checkbox' && el) {
          el.onchange = (e) => scheduleRebuild({ [c.key]: e.target.checked });
        } else if (c.type === 'select' && el) {
          el.onchange = (e) => scheduleRebuild({ [c.key]: e.target.value });
        }
      }

      ctrlWrap.querySelectorAll('.sv2-preset-chip').forEach((chip) => {
        chip.onclick = () => {
          const key = chip.dataset.pkey;
          const pval = chip.dataset.pval;
          const ctrl = controls.find((x) => x.key === key);
          if (!ctrl) return;
          try {
            const inches = parseLengthInches(pval, 'in');
            const clamped = Math.max(ctrl.min, Math.min(ctrl.max, inches));
            const txtEl = document.getElementById(`dt_${key}`);
            const rngEl = document.getElementById(`ds_${key}`);
            if (txtEl) {
              syncFieldAria(txtEl, '', false);
              txtEl.value = formatLenForInput(clamped);
            }
            if (rngEl) rngEl.value = String(clamped);
            scheduleRebuild({ [key]: clamped });
          } catch { /* ignore bad preset */ }
        };
      });
    }

    for (const c of controls) {
      const el = document.getElementById(`ds_${c.key}`);
      const txtEl = document.getElementById(`dt_${c.key}`);
      if (c.type === 'length') {
        const curVal = Number(state.params[c.key] ?? c.min);
        if (el) el.value = String(curVal);
        if (txtEl && !(document.activeElement === txtEl && txtEl.getAttribute('aria-invalid') === 'true')) {
          txtEl.value = formatLenForInput(curVal);
        }
        ctrlWrap.querySelectorAll(`.sv2-preset-chip[data-pkey="${c.key}"]`).forEach((chip) => {
          try {
            const pIn = parseLengthInches(chip.dataset.pval, 'in');
            chip.classList.toggle('active', Math.abs(pIn - curVal) < 0.002);
          } catch { chip.classList.remove('active'); }
        });
      } else if (c.type === 'number_range') {
        const curVal = state.params[c.key] ?? c.min;
        if (el) el.value = String(curVal);
        if (txtEl && !(document.activeElement === txtEl && txtEl.getAttribute('aria-invalid') === 'true')) {
          txtEl.value = `${curVal}${c.suffix || ''}`;
        }
      } else if (c.type === 'range' && el) {
        el.value = state.params[c.key] ?? '';
        const valEl = document.getElementById(`dv_${c.key}`);
        if (valEl) valEl.textContent = `${el.value}${c.suffix || ''}`;
      } else if (c.type === 'checkbox' && el) {
        el.checked = Boolean(state.params[c.key]);
      } else if (c.type === 'select' && el) {
        el.value = state.params[c.key] ?? '';
      }
      if (c.noteKey) {
        const noteEl = document.getElementById(`dn_${c.noteKey}`);
        if (noteEl) noteEl.textContent = (r.controlNotes && r.controlNotes[c.noteKey]) || '';
      }
    }

    const statsRows = Array.isArray(r.liveStats) && r.liveStats.length
      ? r.liveStats.map((s) => `<div>${_sv2_esc(s.label)}: <b>${_sv2_esc(s.value)}</b></div>`).join('')
      : `<div>Overall: <b>${_sv2_esc(r.buildPlan.project.dimsSummary)}</b></div>
         <div>Clashes: <b>${r.interferences.length}</b> · OK: <b>${r.ok ? 'YES' : 'NO'}</b></div>`;
    document.getElementById('dv_liveStats').innerHTML = `
      <b>Live Blood WASM Solve (${state.lastRebuildMs.toFixed(0)} ms)</b>
      ${statsRows}
    `;
  }

  function setTab(tab) {
    state.tab = tab;
    if (tab !== 'video') state.videoPlaying = false;
    vPlayBtn.textContent = state.videoPlaying ? '⏸ Pause' : '▶ Play';
    const is3d = tab === 'guide' || tab === 'try' || tab === 'video';
    viewWrap.classList.toggle('sv2-hidden', !is3d);
    sideEl.classList.toggle('sv2-hidden', !is3d);
    filmEl.classList.toggle('sv2-hidden', tab !== 'guide');
    preflightEl.classList.toggle('sv2-hidden', tab !== 'preflight');
    cutsEl.classList.toggle('sv2-hidden', tab !== 'cuts');
    vtoolsEl.classList.toggle('sv2-hidden', tab === 'video');
    videoBarEl.classList.toggle('sv2-hidden', tab !== 'video');
    exportStripEl.classList.toggle('sv2-hidden', tab !== 'video');
    updateHeader();
    renderSide();
    renderFilmstrip();
    renderPartPill();
    if (tab === 'video') seekTimeline(state.videoTimeSec);
    if (is3d) setTimeout(resizeCanvas, 0);
  }

  function goToStep(stepNum) {
    const bp = state.res?.buildPlan;
    if (!bp) return;
    const idx = Math.max(0, Math.min(bp.steps.length - 1, stepNum - 1));
    state.stepIdx = idx;
    state.stepAnimStart = performance.now();
    focusCameraOnStep(bp.steps[idx]);
    renderSide();
    renderFilmstrip();
  }

  function selectPart(partKey) {
    state.selectedPartKey = state.selectedPartKey === partKey ? null : partKey;
    if (state.selectedPartKey) focusCameraOnPartKey(state.selectedPartKey);
    renderPartPill();
    renderSide();
    renderCuts();
  }

  function seekTimeline(tSec) {
    if (!state.timeline) return;
    state.videoTimeSec = Math.max(0, Math.min(state.timeline.totalSec, Number(tSec) || 0));
    vScrub.value = String(state.videoTimeSec);
    vTimeLbl.textContent = `${fmtSec(state.videoTimeSec)} / ${fmtSec(state.timeline.totalSec)}`;
    renderFrameNow(performance.now());
  }

  const getModelExtent = () => {
    const d = state.res?.overallDimsMm;
    return Math.max(400, d?.width || 600, d?.depth || 400, d?.height || 400);
  };
  const clampDist = (dist) => {
    const ext = getModelExtent();
    return Math.max(Math.min(280, ext * 0.32), Math.min(Math.max(5200, ext * 6.5), dist));
  };

  function computeExplodeCam(explodePct, yawDeg, pitchDeg, opts = {}) {
    const r = state.res;
    if (!r || !state.packedParts.length) return null;
    const extent = getModelExtent();
    const heightMm = r.overallDimsMm.height;
    const centerY = heightMm * 0.5;
    const aspect = opts.aspect || (glCanvas.width / Math.max(1, glCanvas.height)) || 1.5;
    const fillFracX = opts.fillFracX ?? 0.80;
    const fillFracY = opts.fillFracY ?? 0.78;
    const yShiftFrac = opts.yShiftFrac ?? 0;
    const activeStepObj = r.buildPlan.steps[state.stepIdx];
    const visSet = opts.visibleSet || new Set(activeStepObj?.builtSolids || r.buildPlan.allSolids);
    const items = [];
    for (const pp of state.packedParts) {
      const isVisible = visSet.has(pp.name);
      const isGhost = !isVisible && state.tab !== 'video' && state.futureMode === 'ghost';
      if (!isVisible && !isGhost) continue;
      items.push({
        packed: pp,
        modelMat: _sv2_computePartModelMat(pp, { explodePct, extent, centerY, heightMm }),
      });
    }
    const framed = _sv2_computeAutoFramedCamera(items, { yawDeg, pitchDeg, aspect, fillFracX, fillFracY, yShiftFrac });
    if (!framed) return null;
    return { target: framed.target, dist: clampDist(framed.dist), center: framed.center };
  }

  function animateCameraTo(targetCam, durationMs = 280) {
    if (!targetCam) return;
    state.camAnim = {
      from: {
        yawDeg: state.cam.yawDeg,
        pitchDeg: state.cam.pitchDeg,
        dist: state.cam.dist,
        target: [...state.cam.target],
      },
      to: {
        yawDeg: targetCam.yawDeg ?? state.cam.yawDeg,
        pitchDeg: targetCam.pitchDeg ?? state.cam.pitchDeg,
        dist: clampDist(targetCam.dist ?? state.cam.dist),
        target: [...(targetCam.target || state.cam.target)],
      },
      startMs: performance.now(),
      durMs: Math.max(1, durationMs),
    };
  }

  // Computes per-frame model matrix + styling + dynamic lines & renders frame synchronously
  function renderFrameNow(nowMs) {
    const r = state.res;
    if (!r || !state.timeline) return;
    resizeCanvas();
    const isLight = state.theme === 'light';
    const clearRgb = isLight ? [0.94, 0.96, 0.98] : [0.04, 0.06, 0.095];

    const W = glCanvas.width;
    const H = glCanvas.height;
    const aspect = W / Math.max(1, H);
    const bp = r.buildPlan;
    const isVideo = state.tab === 'video';
    const extent = getModelExtent();

    if (!isVideo && state.camAnim) {
      const a = state.camAnim;
      const t = Math.max(0, Math.min(1, (nowMs - a.startMs) / a.durMs));
      const e = 1 - Math.pow(1 - t, 3);
      state.cam.yawDeg = a.from.yawDeg + (a.to.yawDeg - a.from.yawDeg) * e;
      state.cam.pitchDeg = a.from.pitchDeg + (a.to.pitchDeg - a.from.pitchDeg) * e;
      state.cam.dist = a.from.dist + (a.to.dist - a.from.dist) * e;
      state.cam.target = [
        a.from.target[0] + (a.to.target[0] - a.from.target[0]) * e,
        a.from.target[1] + (a.to.target[1] - a.from.target[1]) * e,
        a.from.target[2] + (a.to.target[2] - a.from.target[2]) * e,
      ];
      if (t >= 1) state.camAnim = null;
    }

    let visibleSet, activeSet, partOffsets, actionVals = {};
    let explodePct = 0, trajProgress = 0, showSpacers = false, cutawayFront = false, hudData = null;
    let camYaw = state.cam.yawDeg, camPitch = state.cam.pitchDeg, camDist = state.cam.dist, camTarget = state.cam.target;
    let activeStepObj = null;
    let videoSample = null;

    if (isVideo) {
      videoSample = sampleTimeline(state.timeline, state.videoTimeSec);
      visibleSet = videoSample.visibleSolids;
      activeSet = videoSample.activeSolids;
      partOffsets = videoSample.partOffsets;
      actionVals = videoSample.actionValues || {};
      explodePct = videoSample.explodePct;
      trajProgress = videoSample.trajectoryProgress;
      showSpacers = videoSample.showSpacers;
      cutawayFront = videoSample.cutawayFront;
      hudData = videoSample.hud;
      activeStepObj = videoSample.chapter.kind === 'step' ? videoSample.chapter.step : null;
      camYaw = videoSample.camera.yawDeg;
      camPitch = videoSample.camera.pitchDeg;
      camDist = r.camera.dist * videoSample.camera.distScale;
      camTarget = [...videoSample.camera.focus];
    } else if (state.tab === 'try') {
      activeStepObj = bp.steps[state.stepIdx];
      visibleSet = new Set(bp.allSolids);
      activeSet = new Set();
      partOffsets = new Map();
      trajProgress = 0;
      showSpacers = false;
      explodePct = state.explodePct;
      for (const a of (r.actions || [])) {
        if (a.kind === 'slider') {
          actionVals[a.id] = Number.isFinite(Number(state.actionValues[a.id])) ? Number(state.actionValues[a.id]) : (Number(a.defaultValue) || 0);
        } else if (state.actionStates[a.id]) {
          actionVals[a.id] = 1;
        } else if (Number.isFinite(Number(state.actionValues[a.id]))) {
          actionVals[a.id] = Number(state.actionValues[a.id]);
        }
      }
      cutawayFront = state.cutawayOn;
    } else {
      activeStepObj = bp.steps[state.stepIdx];
      visibleSet = new Set(activeStepObj.builtSolids);
      activeSet = new Set(activeStepObj.activeSolids);
      partOffsets = new Map();
      const elapsed = (nowMs - state.stepAnimStart) / 1000;
      const flyT = Math.min(1, elapsed / 0.72);
      const ease = 1 - Math.pow(1 - flyT, 3);
      for (const sName of activeSet) {
        const vec = activeStepObj.approachVectors[sName];
        if (vec && ease < 1) {
          partOffsets.set(sName, [vec[0] * (1 - ease), vec[1] * (1 - ease), vec[2] * (1 - ease)]);
        }
      }
      trajProgress = Math.max(0.25, Math.min(1, (elapsed - 0.15) / 0.85));
      showSpacers = activeStepObj.spacerGuides.length > 0;
      explodePct = state.explodePct;
      for (const a of (r.actions || [])) {
        if (a.kind === 'slider') {
          actionVals[a.id] = Number.isFinite(Number(state.actionValues[a.id])) ? Number(state.actionValues[a.id]) : (Number(a.defaultValue) || 0);
        } else if (state.actionStates[a.id]) {
          actionVals[a.id] = 1;
        }
      }
      if (activeStepObj.testActionId && !actionVals[activeStepObj.testActionId] && elapsed > 0.7 && elapsed < 2.2) {
        actionVals[activeStepObj.testActionId] = Math.sin(((elapsed - 0.7) / 1.5) * Math.PI) * 0.72;
      }
      cutawayFront = state.cutawayOn || activeStepObj.cutawayFront;
    }

    // Group center for explode & FEA member lookup
    const heightMm = r.overallDimsMm.height;
    const centerY = heightMm * 0.5;
    const selSolids = new Set(state.selectedPartKey ? (bp.partDirectory[state.selectedPartKey]?.solidNames || []) : []);
    const showFea = !isVideo && state.colorMode === 'fea' && Boolean(r.fea);
    const memberUtil = new Map();
    if (showFea && Array.isArray(r.fea.members)) {
      for (const m of r.fea.members) memberUtil.set(m.name, Number(m.utilization) || 0);
    }

    // Collect active mechanism transforms per solid
    const solidRotMap = new Map();
    const solidTransMap = new Map();
    for (const a of (r.actions || [])) {
      const val = Number(actionVals[a.id] || 0);
      if (val <= 0.001 || a.enabled === false) continue;
      for (const tr of (a.transforms || [])) {
        if (tr.kind === 'translate' && Array.isArray(tr.delta)) {
          for (const sn of (tr.solids || [])) {
            const cur = solidTransMap.get(sn) || [0, 0, 0];
            solidTransMap.set(sn, [cur[0] + tr.delta[0] * val, cur[1] + tr.delta[1] * val, cur[2] + tr.delta[2] * val]);
          }
        } else if ((tr.kind === 'rotateX' || tr.kind === 'rotateY' || tr.kind === 'rotateZ') && Array.isArray(tr.pivot)) {
          const axis = tr.kind === 'rotateX' ? 'x' : (tr.kind === 'rotateZ' ? 'z' : 'y');
          for (const sn of (tr.solids || [])) {
            solidRotMap.set(sn, { axis, pivot: tr.pivot, angleDeg: (Number(tr.angleDeg) || 0) * val });
          }
        }
      }
    }

    const drawList = [];
    for (const pp of state.packedParts) {
      const isVisible = visibleSet.has(pp.name);
      const isGhost = !isVisible && !isVideo && state.futureMode === 'ghost';
      if (!isVisible && !isGhost) continue;

      const mm = _sv2_computePartModelMat(pp, {
        explodePct,
        extent,
        centerY,
        heightMm,
        extraOff: partOffsets.get(pp.name) || null,
        actTrans: solidTransMap.get(pp.name) || null,
        rotInfo: solidRotMap.get(pp.name) || null,
      });

      const isActive = activeSet.has(pp.name);
      const isSel = selSolids.has(pp.name);
      const edgeCol = isSel
        ? [0.22, 0.74, 0.97]
        : (isGhost
          ? (isLight ? [0.68, 0.72, 0.78] : [0.24, 0.31, 0.42])
          : (isActive && !showFea ? [0.98, 0.75, 0.14] : [0.09, 0.08, 0.07]));
      let tint = isActive ? [0.98, 0.70, 0.22] : [0, 0, 0];
      let tintMix = isActive ? 0.14 : 0.0;
      if (showFea && !isGhost) {
        const mapped = r.feaPartMap?.[pp.name];
        if (Array.isArray(mapped) && mapped.length) {
          let peakU = 0;
          for (const mId of mapped) peakU = Math.max(peakU, memberUtil.get(mId) || 0);
          tint = _sv2_feaHeatColor(peakU);
          tintMix = 0.84;
        } else {
          tint = [0.28, 0.34, 0.42];
          tintMix = 0.72;
        }
      }
      const dimMul = showFea ? 1.05 : (isActive ? 1.08 : (isVisible ? 0.92 : 0.5));

      drawList.push({
        name: pp.name,
        packed: pp,
        modelMat: mm,
        tint,
        tintMix,
        edgeCol,
        dimMul,
        selected: isSel,
        wireOnly: isGhost,
      });
    }
    state.lastDrawList = drawList;

    // Auto-frame Video explode_overview so exploded parts clear the lower-third HUD card & stay in frame
    if (isVideo && videoSample?.chapter?.kind === 'explode_overview' && explodePct > 0.001) {
      const solidItems = drawList.filter((d) => !d.wireOnly);
      const framed = _sv2_computeAutoFramedCamera(solidItems, {
        yawDeg: camYaw,
        pitchDeg: camPitch,
        aspect,
        fillFracX: 0.78,
        fillFracY: 0.62,
        yShiftFrac: 0.21,
      });
      if (framed) {
        const blend = Math.min(1, explodePct / 0.25);
        camDist = Math.max(camDist, framed.dist);
        camTarget = [
          camTarget[0] + (framed.target[0] - camTarget[0]) * blend,
          camTarget[1] + (framed.target[1] - camTarget[1]) * blend,
          camTarget[2] + (framed.target[2] - camTarget[2]) * blend,
        ];
      }
    }

    // Camera matrix with extent-scaled far plane
    const yr = (camYaw * Math.PI) / 180;
    const pr = (camPitch * Math.PI) / 180;
    const eye = [
      camTarget[0] + camDist * Math.cos(pr) * Math.sin(yr),
      camTarget[1] + camDist * Math.sin(pr),
      camTarget[2] + camDist * Math.cos(pr) * Math.cos(yr),
    ];
    const vp = _sv2_mat4Mul(_sv2_mat4Persp((38 * Math.PI) / 180, aspect, 8, Math.max(9000, extent * 12)), _sv2_mat4LookAt(eye, camTarget));
    state.lastFrameVP = vp;
    state.lastCamEye = eye;

    const frameUni = new Float32Array(32);
    frameUni.set(vp, 0);
    frameUni[16] = eye[0]; frameUni[17] = eye[1]; frameUni[18] = eye[2]; frameUni[19] = 1;
    frameUni[20] = r.overallDimsMm.depth * 0.5 - 60;
    frameUni[21] = cutawayFront ? 1.0 : 0.0;
    frameUni[22] = 0; frameUni[23] = 0;
    frameUni[24] = 0.55; frameUni[25] = 0.85; frameUni[26] = 0.62; frameUni[27] = 0;
    frameUni[28] = -0.62; frameUni[29] = 0.35; frameUni[30] = -0.58; frameUni[31] = 0;

    // Build dynamic lines: auto-scaled floor grid + animated dashed trajectories + spacer block wireframes
    const gridStep = extent > 1100 ? 152.4 : 63.5;
    const gridHalf = Math.max(680, Math.ceil((extent * 0.95) / gridStep) * gridStep);
    const dynArr = Array.from(_sv2_buildGridLines(gridHalf, gridStep, isLight));
    if (activeStepObj && activeStepObj.trajectories.length && trajProgress > 0.01) {
      for (const tr of activeStepObj.trajectories) {
        _sv2_pushDashedTraj(dynArr, tr.from, tr.to, trajProgress, _sv2_hexToRgb(tr.color));
      }
    }
    if (activeStepObj && showSpacers && activeStepObj.spacerGuides.length) {
      for (const sg of activeStepObj.spacerGuides) {
        _sv2_pushBoxWire(dynArr, sg.pos, sg.size, [0.98, 0.75, 0.14]);
      }
    }

    renderer.drawScene({
      frameUni,
      drawList,
      dynLines: new Float32Array(dynArr),
      clearRgb,
      onAfterSubmit: () => {
        if (isVideo) {
          _sv2_drawBroadcastHud(hudCtx, W, H, hudData, state.videoTimeSec / Math.max(0.01, state.timeline.totalSec), isLight);
          if (state.recording) {
            compCtx.drawImage(glCanvas, 0, 0, compCanvas.width, compCanvas.height);
            compCtx.drawImage(hudCanvas, 0, 0, compCanvas.width, compCanvas.height);
          }
        } else {
          hudCtx.clearRect(0, 0, W, H);
        }
      },
    });
  }

  // Orbit + Pinch-to-Zoom + Click-to-Trace raycasting
  const activePtrs = new Map();
  let dragging = false, movedPx = 0, lx = 0, ly = 0, pinchPrevDist = 0, didPinch = false;
  const _sv2_pinchDist = () => {
    const pts = [...activePtrs.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  };
  glCanvas.addEventListener('pointerdown', (e) => {
    state.camAnim = null;
    activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { glCanvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (activePtrs.size === 1) {
      dragging = true; movedPx = 0; didPinch = false; lx = e.clientX; ly = e.clientY;
    } else if (activePtrs.size === 2) {
      pinchPrevDist = _sv2_pinchDist();
      didPinch = true;
      dragging = false;
    }
  });
  glCanvas.addEventListener('pointermove', (e) => {
    if (!activePtrs.has(e.pointerId)) return;
    activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePtrs.size === 2 && state.tab !== 'video') {
      const d = _sv2_pinchDist();
      if (pinchPrevDist > 0 && d > 0) {
        state.cam.dist = clampDist(state.cam.dist * (pinchPrevDist / Math.max(1, d)));
      }
      pinchPrevDist = d;
      return;
    }
    if (activePtrs.size !== 1 || !dragging) return;
    const dx = e.clientX - lx, dy = e.clientY - ly;
    movedPx += Math.hypot(dx, dy);
    lx = e.clientX; ly = e.clientY;
    if (state.tab === 'video') return;
    state.cam.yawDeg -= dx * 0.45;
    state.cam.pitchDeg = Math.max(-25, Math.min(82, state.cam.pitchDeg + dy * 0.38));
  });
  const _sv2_endPointer = (e, allowTap) => {
    activePtrs.delete(e.pointerId);
    if (activePtrs.size === 0) {
      dragging = false;
      pinchPrevDist = 0;
    }
    if (allowTap && !didPinch && movedPx < 8 && state.tab !== 'video') {
      // Exact raycast Click-to-Trace
      const rect = glCanvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = 1 - ((e.clientY - rect.top) / rect.height) * 2;
      const invVP = _sv2_mat4InvGeneral(state.lastFrameVP);
      if (!invVP) return;
      const unproj = (z) => {
        const x = invVP[0] * ndcX + invVP[4] * ndcY + invVP[8] * z + invVP[12];
        const y = invVP[1] * ndcX + invVP[5] * ndcY + invVP[9] * z + invVP[13];
        const zz = invVP[2] * ndcX + invVP[6] * ndcY + invVP[10] * z + invVP[14];
        const w = invVP[3] * ndcX + invVP[7] * ndcY + invVP[11] * z + invVP[15];
        return [x / w, y / w, zz / w];
      };
      const near = unproj(-1);
      const far = unproj(1);
      const rdx = far[0] - near[0], rdy = far[1] - near[1], rdz = far[2] - near[2];
      const rl = Math.hypot(rdx, rdy, rdz) || 1;
      const rdW = [rdx / rl, rdy / rl, rdz / rl];
      let bestDist = Infinity, bestSolid = null;
      for (const d of state.lastDrawList) {
        if (d.wireOnly) continue;
        const invM = _sv2_mat4InvGeneral(d.modelMat) || _sv2_mat4InvRigid(d.modelMat);
        const ro = _sv2_transformPt(invM, near);
        const rd = _sv2_transformDir(invM, rdW);
        if (!_sv2_raycastAabb(ro, rd, d.packed.bbox.min, d.packed.bbox.max)) continue;
        const v = d.packed.solid.verts;
        const t = d.packed.solid.tris;
        for (let i = 0; i < t.length; i += 3) {
          const i0 = t[i] * 3, i1 = t[i + 1] * 3, i2 = t[i + 2] * 3;
          const dist = _sv2_raycastTriangle(ro, rd, [v[i0], v[i0 + 1], v[i0 + 2]], [v[i1], v[i1 + 1], v[i1 + 2]], [v[i2], v[i2 + 1], v[i2 + 2]]);
          if (dist !== null && dist < bestDist) { bestDist = dist; bestSolid = d.name; }
        }
      }
      if (bestSolid) {
        const pInfo = state.res.buildPlan.getPartBySolid(bestSolid);
        if (pInfo) selectPart(pInfo.key);
      } else {
        state.selectedPartKey = null;
        renderPartPill();
        renderSide();
      }
    }
  };
  glCanvas.addEventListener('pointerup', (e) => _sv2_endPointer(e, true));
  glCanvas.addEventListener('pointercancel', (e) => _sv2_endPointer(e, false));
  glCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (state.tab === 'video') return;
    state.camAnim = null;
    state.cam.dist = clampDist(state.cam.dist * (1 + Math.sign(e.deltaY) * 0.09));
  }, { passive: false });

  // Wire buttons
  if (projSelEl) projSelEl.onchange = (e) => switchProject(e.target.value);
  document.querySelectorAll('.sv2-tab').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });
  document.getElementById('sv2ThemeBtn').onclick = () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    elRoot.classList.toggle('light', state.theme === 'light');
    persist();
  };
  document.getElementById('sv2CustBtn').onclick = () => drawerEl.classList.toggle('sv2-hidden');
  const _sv2_mainEl = document.querySelector('.sv2-main');
  let _sv2_toastTimer = null;
  const _sv2_toast = (msg) => {
    if (toastEl) {
      toastEl.textContent = String(msg || '');
      toastEl.classList.add('show');
      clearTimeout(_sv2_toastTimer);
      _sv2_toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
    }
    _sv2_announce(msg);
  };
  document.getElementById('dClose').onclick = () => drawerEl.classList.add('sv2-hidden');
  const dResetBtn = document.getElementById('dReset');
  if (dResetBtn) {
    dResetBtn.onclick = async () => {
      state.params = { ...activeRecipe.meta.defaults };
      custBoundRecipeId = null;
      await rebuild(true);
      _sv2_toast('Parameters reset to defaults');
    };
  }
  if (_sv2_mainEl) {
    _sv2_mainEl.addEventListener('pointerdown', (e) => {
      if (drawerEl.classList.contains('sv2-hidden')) return;
      if (drawerEl.contains(e.target)) return;
      if (e.target.closest?.('#sv2CustBtn')) return;
      drawerEl.classList.add('sv2-hidden');
    });
  }
  const sv2KeyHandler = (e) => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    const dlgOpen = document.getElementById('sv2AgentDialog')?.hasAttribute('open');
    if (dlgOpen) return;
    if (e.key === 'Escape' && !drawerEl.classList.contains('sv2-hidden')) {
      drawerEl.classList.add('sv2-hidden');
      return;
    }
    if (state.tab === 'guide' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const total = state.res?.buildPlan?.steps?.length || 0;
      if (e.key === 'ArrowRight' && total > 0) {
        e.preventDefault();
        goToStep(Math.min(total, state.stepIdx + 2));
      } else if (e.key === 'ArrowLeft' && total > 0) {
        e.preventDefault();
        goToStep(Math.max(1, state.stepIdx));
      } else if (e.key === 'e' || e.key === 'E') {
        document.getElementById('tExplode')?.click();
      }
    }
  };
  document.addEventListener('keydown', sv2KeyHandler);
  document.getElementById('tExplode').onclick = () => {
    if (state.explodePct > 0.1) {
      state.explodePct = 0;
      const restore = state.preExplodeCam;
      state.preExplodeCam = null;
      if (restore) {
        animateCameraTo(restore, 260);
      } else {
        const st = state.res?.buildPlan?.steps?.[state.stepIdx];
        if (st?.camera) {
          const baseDist = state.res?.camera?.dist || 1100;
          animateCameraTo({
            yawDeg: st.camera.yawDeg,
            pitchDeg: st.camera.pitchDeg,
            dist: baseDist * (st.camera.distScale || 1),
            target: [...st.camera.focus],
          }, 260);
        }
      }
    } else {
      state.preExplodeCam = {
        yawDeg: state.cam.yawDeg,
        pitchDeg: state.cam.pitchDeg,
        dist: state.cam.dist,
        target: [...state.cam.target],
      };
      state.explodePct = 0.85;
      const framed = computeExplodeCam(state.explodePct, state.cam.yawDeg, state.cam.pitchDeg);
      if (framed) {
        animateCameraTo({
          yawDeg: state.cam.yawDeg,
          pitchDeg: state.cam.pitchDeg,
          dist: framed.dist,
          target: framed.target,
        }, 280);
      }
    }
    updateHeader();
  };
  document.getElementById('tFea').onclick = () => {
    if (!state.res?.fea) return;
    state.colorMode = state.colorMode === 'fea' ? 'pbr' : 'fea';
    updateHeader();
  };
  document.getElementById('tFuture').onclick = () => { state.futureMode = state.futureMode === 'ghost' ? 'hide' : 'ghost'; updateHeader(); };
  document.getElementById('tCut').onclick = () => { state.cutawayOn = !state.cutawayOn; updateHeader(); };
  document.getElementById('tReset').onclick = () => {
    state.explodePct = 0; state.preExplodeCam = null; state.camAnim = null;
    state.actionStates = {}; state.cutawayOn = false;
    focusCameraOnStep(state.res.buildPlan.steps[state.stepIdx]);
    updateHeader();
  };

  // Customize controls are bound dynamically in renderCustomizeDrawer(); keep debounced rebuild helper
  let rebuildTimer = null;
  const scheduleRebuild = (patch) => {
    Object.assign(state.params, patch);
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => rebuild(true), 60);
  };

  // Video controls
  vPlayBtn.onclick = () => {
    if (!state.timeline) return;
    if (state.videoTimeSec >= state.timeline.totalSec - 0.05) state.videoTimeSec = 0;
    state.videoPlaying = !state.videoPlaying;
    state.videoLastTick = performance.now();
    vPlayBtn.textContent = state.videoPlaying ? '⏸ Pause' : '▶ Play';
  };
  vScrub.oninput = () => seekTimeline(Number(vScrub.value));
  document.getElementById('vSpeed').onchange = (e) => { state.videoSpeed = Number(e.target.value) || 1; };

  function pickRecorderMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    for (const m of ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4']) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* ignore */ }
    }
    return '';
  }

  async function recordVideoPass(maxDurationMs = 0) {
    if (typeof MediaRecorder === 'undefined' || !compCanvas.captureStream) {
      throw new Error('MediaRecorder / captureStream unavailable in this browser.');
    }
    const prevTab = state.tab;
    setTab('video');
    state.videoTimeSec = 0;
    state.videoPlaying = false;
    state.recording = true;
    resizeCanvas();
    renderFrameNow(performance.now());
    vRecBtn.disabled = true;

    const mime = pickRecorderMime();
    const stream = compCanvas.captureStream(30);
    const track = stream.getVideoTracks()[0];
    let recorder;
    try {
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 3500000 } : undefined);
    } catch {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    }
    const chunks = [];
    recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };

    const donePromise = new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || mime || 'video/webm' });
        resolve({ blob, mimeType: blob.type, bytes: blob.size });
      };
    });
    recorder.start(120);

    const startWall = performance.now();
    const targetDurMs = maxDurationMs > 0 ? maxDurationMs : (state.timeline.totalSec * 1000) / Math.max(1, state.videoSpeed);
    let framesRendered = 0;
    await new Promise((resolve) => {
      const step = () => {
        const elapsed = performance.now() - startWall;
        const pct = Math.min(1, elapsed / targetDurMs);
        state.videoTimeSec = Math.min(state.timeline.totalSec, (maxDurationMs > 0 ? (elapsed / 1000) : pct * state.timeline.totalSec));
        vScrub.value = String(state.videoTimeSec);
        vTimeLbl.textContent = `${fmtSec(state.videoTimeSec)} / ${fmtSec(state.timeline.totalSec)}`;
        vRecBtn.textContent = `● Recording ${Math.round(pct * 100)}%`;
        renderFrameNow(performance.now());
        if (track && typeof track.requestFrame === 'function') track.requestFrame();
        framesRendered++;
        if ((elapsed >= targetDurMs && framesRendered >= 10) || elapsed >= targetDurMs + 3000) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    await new Promise((r) => setTimeout(r, 80));
    if (recorder.state === 'recording') {
      recorder.stop();
    }
    const out = await donePromise;
    state.recording = false;
    resizeCanvas();
    vRecBtn.disabled = false;
    vRecBtn.textContent = '● Record & Download Video';
    if (maxDurationMs > 0 && prevTab !== 'video') setTab(prevTab);
    return out;
  }

  vRecBtn.onclick = async () => {
    try {
      const { blob, mimeType } = await recordVideoPass(0);
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const slug = activeRecipe.meta.id.replace(/_/g, '-');
      _sv2_download(blob, `${slug}-build-guide.${ext}`, mimeType);
    } catch (e) {
      alert(`Video export failed: ${e.message}`);
    }
  };

  // Shared shop packet export handler (supports both quick Export popover and Video & Export strip)
  const runExport = (kind) => {
    const r = state.res;
    if (!r) return;
    const slug = activeRecipe.meta.id.replace(/_/g, '-');
    if (kind === 'packet_print') {
      openPrintableShopPacket();
      _sv2_toast('Opened printable Shop Packet');
    } else if (kind === 'packet_html') {
      _sv2_download(generatePrintableShopPacketHtml(), `${slug}-shop-packet.html`, 'text/html');
      _sv2_toast(`Downloaded ${slug}-shop-packet.html`);
    } else if (kind === 'dxf') {
      if (!r.sheetNest) { _sv2_toast('No 2D sheet cuts in this project'); return; }
      const dxfUnits = state.params.units === 'mm' ? 'mm' : 'in';
      const dxf = typeof r.toDXF === 'function' ? r.toDXF({ dxfUnits }) : forge.exportDXF(r.sheetNest, { dxfUnits });
      if (!dxf) { _sv2_toast('DXF unavailable for this build'); return; }
      _sv2_download(dxf, `${slug}.dxf`, 'application/dxf');
      _sv2_toast(`Downloaded ${slug}.dxf (${dxfUnits})`);
    } else if (kind === 'stl') {
      _sv2_download(r.toSTL(), `${slug}.stl`, 'model/stl');
      _sv2_toast(`Downloaded ${slug}.stl`);
    } else if (kind === '3mf') {
      const opts = { title: activeRecipe.meta.title };
      const bytes = r.printBed?.to3MF?.(opts) ?? r.to3MF?.(opts) ?? forge.export3MF(r.exportParts, opts);
      _sv2_download(bytes, `${slug}.3mf`, 'model/3mf');
      _sv2_toast(`Downloaded ${slug}.3mf`);
    } else if (kind === 'glb') {
      _sv2_download(forge.exportGLB(r), `${slug}.glb`, 'model/gltf-binary');
      _sv2_toast(`Downloaded ${slug}.glb`);
    } else if (kind === 'manifest') {
      const glb = forge.exportGLB(r);
      const manifest = forge.buildSceneManifest(r, { glbBytes: glb });
      _sv2_download(JSON.stringify(manifest, null, 2), 'scene.manifest.json', 'application/json');
      _sv2_toast('Downloaded scene.manifest.json');
    } else if (kind === 'md') {
      _sv2_download(forge.renderShopMarkdown(r, null, { units: state.params.units }), 'README_SHOP.md', 'text/markdown');
      _sv2_toast('Downloaded README_SHOP.md');
    } else if (kind === 'tpl' && r.templateSvg) {
      const fn = r.cutsMeta?.templateFilename || `${slug}-template-1to1.svg`;
      _sv2_download(r.templateSvg, fn, 'image/svg+xml');
      _sv2_toast(`Downloaded ${fn}`);
    }
  };
  exportStripEl.querySelectorAll('button[data-exp]').forEach((btn) => {
    btn.onclick = () => runExport(btn.dataset.exp);
  });
  if (quickExpMenu && quickExpBtn) {
    quickExpMenu.querySelectorAll('button[data-qexp]').forEach((btn) => {
      btn.onclick = () => {
        if (typeof quickExpMenu.hidePopover === 'function') {
          try { quickExpMenu.hidePopover(); } catch { /* ignore */ }
        } else {
          quickExpMenu.classList.remove(':popover-open');
          quickExpBtn.setAttribute('aria-expanded', 'false');
        }
        runExport(btn.dataset.qexp);
      };
    });
    if (Object.hasOwn(HTMLElement.prototype, 'popover')) {
      quickExpMenu.addEventListener('toggle', () => {
        quickExpBtn.setAttribute('aria-expanded', quickExpMenu.matches(':popover-open') ? 'true' : 'false');
      });
    } else {
      quickExpBtn.onclick = (e) => {
        e.stopPropagation();
        const open = quickExpMenu.classList.toggle(':popover-open');
        quickExpBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      };
      document.addEventListener('click', (e) => {
        if (!quickExpMenu.contains(e.target) && e.target !== quickExpBtn) {
          quickExpMenu.classList.remove(':popover-open');
          quickExpBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }
  }

  // Native AI Agent dialog
  const sv2AgentSnippets = {
    agy: 'agy mcp add blood-forge -- npx -y blood-forge mcp',
    claude: 'claude mcp add blood-forge -- npx -y blood-forge mcp',
    cursor: '{\n  "mcpServers": {\n    "blood-forge": {\n      "command": "npx",\n      "args": ["-y", "blood-forge", "mcp"]\n    }\n  }\n}',
    win_cmd: '{\n  "mcpServers": {\n    "blood-forge": {\n      "command": "cmd",\n      "args": ["/c", "npx", "-y", "blood-forge", "mcp"]\n    }\n  }\n}',
    remote: '{\n  "mcpServers": {\n    "blood-forge": {\n      "url": "https://blood-forge-mcp.cloud.run/mcp"\n    }\n  }\n}',
  };
  const sv2AgentDlg = document.getElementById('sv2AgentDialog');
  const sv2HostSnippet = document.getElementById('sv2HostSnippet');
  const sv2AgentBtn = document.getElementById('sv2AgentBtn');
  if (sv2AgentDlg && sv2HostSnippet && sv2AgentBtn) {
    sv2HostSnippet.textContent = sv2AgentSnippets.agy;
    sv2AgentBtn.onclick = () => {
      if (typeof sv2AgentDlg.showModal === 'function') sv2AgentDlg.showModal();
      else sv2AgentDlg.setAttribute('open', '');
    };
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outsideDlg = (e, dlg) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOut = false;
      sv2AgentDlg.addEventListener('pointerdown', (e) => { pressedOut = outsideDlg(e, sv2AgentDlg); });
      sv2AgentDlg.addEventListener('pointerup', (e) => { if (pressedOut && outsideDlg(e, sv2AgentDlg)) sv2AgentDlg.close(); });
    }
    sv2AgentDlg.querySelectorAll('#sv2HostPills button[data-host]').forEach((btn) => {
      btn.onclick = () => {
        sv2AgentDlg.querySelectorAll('#sv2HostPills button').forEach((b) => b.classList.toggle('on', b === btn));
        sv2HostSnippet.textContent = sv2AgentSnippets[btn.dataset.host] || '';
      };
    });
    const copySv2 = async (txt, msg) => {
      try { await navigator.clipboard?.writeText(txt); _sv2_toast(msg); } catch { _sv2_toast('Copy unavailable — select text manually'); }
    };
    document.getElementById('sv2CopyInstallBtn').onclick = () => copySv2(document.getElementById('sv2InstallPrompt').textContent, 'Copied install prompt');
    document.getElementById('sv2CopyHostBtn').onclick = () => copySv2(sv2HostSnippet.textContent, 'Copied MCP config');
    document.getElementById('sv2CopyProjPromptBtn').onclick = () => {
      const r = state.res;
      const dims = r?.buildPlan?.project?.dimsSummary || '';
      const paramStr = Object.entries(state.params || {}).map(([k, v]) => `${k}=${v}`).join(', ');
      const prompt = `Using blood-forge, design and verify "${activeRecipe.meta.title}"${dims ? ` (${dims})` : ''} with parameters: ${paramStr}. Verify zero clashes, check FEA/joints/cut-lists until readyToShip is true, and export a full shop packet (--packet) to ./out.`;
      copySv2(prompt, 'Copied customized project prompt');
    };
  }

  // Main animation loop
  let rafId = 0;
  let lastChIdx = -1;
  const loop = (now) => {
    if (state.tab === 'video' && state.videoPlaying && state.timeline && !state.recording) {
      const dt = Math.min(0.1, (now - (state.videoLastTick || now)) / 1000);
      state.videoLastTick = now;
      state.videoTimeSec += dt * state.videoSpeed;
      if (state.videoTimeSec >= state.timeline.totalSec) {
        state.videoTimeSec = state.timeline.totalSec;
        state.videoPlaying = false;
        vPlayBtn.textContent = '▶ Play';
      }
      vScrub.value = String(state.videoTimeSec);
      vTimeLbl.textContent = `${fmtSec(state.videoTimeSec)} / ${fmtSec(state.timeline.totalSec)}`;
      const curCh = sampleTimeline(state.timeline, state.videoTimeSec).chapterIndex;
      if (curCh !== lastChIdx) { lastChIdx = curCh; renderSide(); }
    }
    if ((state.tab === 'guide' || state.tab === 'video') && !state.recording) {
      renderFrameNow(now);
    }
    rafId = requestAnimationFrame(loop);
  };

  await rebuild(false);
  rafId = requestAnimationFrame(loop);

  // Public automation/test hook
  window.__STUDIO_V2_API__ = {
    getState() {
      const r = state.res;
      return {
        backend: renderer.backend,
        projectId: state.activeRecipeId,
        colorMode: state.colorMode,
        feaOk: r?.fea?.ok ?? null,
        actionStates: { ...state.actionStates },
        actionValues: { ...state.actionValues },
        activeTryScene: state.activeTryScene,
        tab: state.tab,
        stepNumber: state.stepIdx + 1,
        totalSteps: r?.buildPlan?.steps?.length || 0,
        selectedPartKey: state.selectedPartKey,
        params: { ...r?.params },
        interferences: r?.interferences?.length ?? -1,
        ok: Boolean(r?.ok),
        explodePct: state.explodePct,
        pocketScrewType: r?.feaSummary?.pocketScrewType,
        pocketJointSF: r?.feaSummary?.pocketJointSF,
        lastRebuildMs: state.lastRebuildMs,
        timelineSec: state.timeline?.totalSec || 0,
        videoTimeSec: state.videoTimeSec,
        warnMsg,
      };
    },
    getProjects() {
      return recipeList.map((r) => ({ id: r.meta.id, title: r.meta.title, shortTitle: r.meta.shortTitle || r.meta.title }));
    },
    async setProject(id) {
      await switchProject(id);
      renderFrameNow(performance.now());
      return this.getState();
    },
    setColorMode(mode) {
      state.colorMode = (mode === 'fea' && state.res?.fea) ? 'fea' : 'pbr';
      updateHeader();
      renderFrameNow(performance.now());
      return this.getState();
    },
    toggleAction(id, val) {
      state.actionStates[id] = val === undefined ? !state.actionStates[id] : Boolean(val);
      state.actionValues[id] = state.actionStates[id] ? 1 : 0;
      updateHeader();
      renderFrameNow(performance.now());
      return this.getState();
    },
    setActionValue(id, val) {
      const clamped = Math.max(0, Math.min(1, Number(val) || 0));
      state.activeTryScene = null;
      state.actionValues[id] = clamped;
      state.actionStates[id] = clamped > 0.5;
      renderActionButtons();
      if (state.tab === 'try') renderSide();
      renderFrameNow(performance.now());
      return this.getState();
    },
    setTryScene(sceneId) {
      _sv2_applyTryScene(sceneId);
      return this.getState();
    },
    setExplode(pct, { animate = false } = {}) {
      const p = Math.max(0, Math.min(1, Number(pct) || 0));
      state.camAnim = null;
      if (p > 0.05) {
        if (!state.preExplodeCam) {
          state.preExplodeCam = {
            yawDeg: state.cam.yawDeg,
            pitchDeg: state.cam.pitchDeg,
            dist: state.cam.dist,
            target: [...state.cam.target],
          };
        }
        state.explodePct = p;
        const framed = computeExplodeCam(state.explodePct, state.cam.yawDeg, state.cam.pitchDeg);
        if (framed) {
          if (animate) animateCameraTo({ yawDeg: state.cam.yawDeg, pitchDeg: state.cam.pitchDeg, dist: framed.dist, target: framed.target }, 280);
          else { state.cam.dist = framed.dist; state.cam.target = framed.target; }
        }
      } else {
        state.explodePct = 0;
        const restore = state.preExplodeCam;
        state.preExplodeCam = null;
        if (restore) {
          if (animate) animateCameraTo(restore, 260);
          else state.cam = { ...restore, target: [...restore.target] };
        }
      }
      updateHeader();
      renderFrameNow(performance.now());
      return this.getCamera();
    },
    getCamera() {
      return {
        yawDeg: state.cam.yawDeg,
        pitchDeg: state.cam.pitchDeg,
        dist: state.cam.dist,
        target: [...state.cam.target],
        explodePct: state.explodePct,
      };
    },
    getProjectedBounds() {
      const vp = state.lastFrameVP;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let count = 0;
      let allInFront = true;
      for (const d of state.lastDrawList) {
        if (d.wireOnly) continue;
        count++;
        for (const c of _sv2_bboxCorners(d.packed.bbox)) {
          const wc = _sv2_transformPt(d.modelMat, c);
          const x = vp[0] * wc[0] + vp[4] * wc[1] + vp[8] * wc[2] + vp[12];
          const y = vp[1] * wc[0] + vp[5] * wc[1] + vp[9] * wc[2] + vp[13];
          const w = vp[3] * wc[0] + vp[7] * wc[1] + vp[11] * wc[2] + vp[15];
          if (w <= 0.001) { allInFront = false; continue; }
          const nx = x / w;
          const ny = y / w;
          if (nx < minX) minX = nx;
          if (nx > maxX) maxX = nx;
          if (ny < minY) minY = ny;
          if (ny > maxY) maxY = ny;
        }
      }
      const allInFrame = count > 0 && allInFront && minX >= -0.99 && maxX <= 0.99 && minY >= -0.99 && maxY <= 0.99;
      return { minX, maxX, minY, maxY, allInFrame, count };
    },
    markStepDone(stepIdOrNum, done = true) {
      const steps = state.res?.buildPlan?.steps || [];
      const st = typeof stepIdOrNum === 'number'
        ? steps.find((s) => s.number === stepIdOrNum)
        : steps.find((s) => s.id === stepIdOrNum);
      if (st) {
        if (done) {
          state.completedSteps.set(st.id, { signature: st.signature, summary: st.partSnapshot || '' });
          state.invalidatedSteps.delete(st.id);
        } else {
          state.completedSteps.delete(st.id);
        }
        persist();
        renderSide();
        renderFilmstrip();
      }
      return this.getProgress();
    },
    getProgress() {
      return {
        completed: [...state.completedSteps.keys()],
        invalidated: Object.fromEntries(state.invalidatedSteps),
        checkedItems: [...state.checkedItems],
        invalidatedChecks: [...state.invalidatedChecks],
      };
    },
    getVerification() {
      return {
        ok: Boolean(state.res?.ok),
        headerVerifyOk: verifiedBuild(state.res),
        headerVerifyBadge: state.res?.headerMeta?.verifyBadge || '',
        verification: state.res?.buildPlan?.verification || null,
        warnings: state.res?.warnings || [],
      };
    },
    getPrintableShopPacketHtml() {
      return generatePrintableShopPacketHtml();
    },
    async setParams(patch) {
      Object.assign(state.params, patch);
      await rebuild(true);
      renderFrameNow(performance.now());
      return this.getState();
    },
    setTab(tab) {
      setTab(tab);
      if (tab === 'guide' || tab === 'video') renderFrameNow(performance.now());
      return this.getState();
    },
    goToStep(num) {
      if (state.tab !== 'guide') setTab('guide');
      state.camAnim = null;
      goToStep(num);
      state.stepAnimStart = performance.now() - 2000; // jump straight to landed + trajectories visible
      renderFrameNow(performance.now());
      return this.getState();
    },
    selectPart(key) {
      state.camAnim = null;
      state.selectedPartKey = key;
      if (key) focusCameraOnPartKey(key);
      renderPartPill(); renderSide(); renderCuts();
      renderFrameNow(performance.now());
      return this.getState();
    },
    seekTimeline(tSec) {
      if (state.tab !== 'video') setTab('video');
      seekTimeline(tSec);
      renderSide();
      return this.getState();
    },
    captureCompositeDataUrl() {
      renderFrameNow(performance.now());
      const tmp = document.createElement('canvas');
      tmp.width = Math.max(1, glCanvas.width);
      tmp.height = Math.max(1, glCanvas.height);
      const tCtx = tmp.getContext('2d');
      tCtx.drawImage(glCanvas, 0, 0, tmp.width, tmp.height);
      if (state.tab === 'video') tCtx.drawImage(hudCanvas, 0, 0, tmp.width, tmp.height);
      return tmp.toDataURL('image/png');
    },
    async recordClip(durationMs = 1600) {
      const out = await recordVideoPass(durationMs);
      return { ok: out.bytes > 0, mimeType: out.mimeType, bytes: out.bytes };
    },
    toggleCustomize(open) {
      drawerEl.classList.toggle('sv2-hidden', open === undefined ? undefined : !open);
    },
    destroy() {
      document.removeEventListener('keydown', sv2KeyHandler);
      cancelAnimationFrame(rafId);
    },
  };
}

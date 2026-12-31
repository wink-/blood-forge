// blood-forge All-in-WebGPU CAD & 3D Structural FEA Studio
// Supports 5 live GPU visual modes: PBR Solid, Section Cut, Overhang DFM, Mold Draft DFM, FEA Stress & Deflection.
// Zero external dependencies; works standalone with embedded base64 WASM or served over HTTP.

const WGSL_SOLID_SHADER = `
struct Uniforms {
  viewProj: mat4x4<f32>,
  eyePos: vec4<f32>,
  clipParams: vec4<f32>,   // x: clipY world value, y: clipEnabled (0/1), z: visualMode (0=pbr,1=section,2=overhang,3=draft,4=fea), w: time
  lightDirA: vec4<f32>,
  lightDirB: vec4<f32>,
}

@group(0) @binding(0) var<uniform> u: Uniforms;

struct VertIn {
  @location(0) pos: vec3<f32>,
  @location(1) nrm: vec3<f32>,
  @location(2) col: vec3<f32>,
  @location(3) matRisk: vec4<f32>, // x: roughness, y: metalness, z: dfmRisk, w: feaUtil
}

struct VertOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNrm: vec3<f32>,
  @location(2) baseCol: vec3<f32>,
  @location(3) matRisk: vec4<f32>,
}

@vertex
fn vsMain(vi: VertIn) -> VertOut {
  var vo: VertOut;
  vo.clipPos = u.viewProj * vec4<f32>(vi.pos, 1.0);
  vo.worldPos = vi.pos;
  vo.worldNrm = vi.nrm;
  vo.baseCol = vi.col;
  vo.matRisk = vi.matRisk;
  return vo;
}

fn riskRamp(val: f32, isDraft: f32) -> vec3<f32> {
  let t = clamp(val, 0.0, 1.0);
  let safeCol = vec3<f32>(0.10, 0.72, 0.45);
  let warnCol = vec3<f32>(0.96, 0.66, 0.12);
  let badCol = mix(vec3<f32>(0.94, 0.18, 0.22), vec3<f32>(0.88, 0.14, 0.78), isDraft);
  if (t < 0.5) {
    return mix(safeCol, warnCol, t * 2.0);
  }
  return mix(warnCol, badCol, (t - 0.5) * 2.0);
}

fn feaRamp(utilVal: f32) -> vec3<f32> {
  let t = clamp(utilVal, 0.0, 1.0);
  let c0 = vec3<f32>(0.12, 0.36, 0.92);
  let c1 = vec3<f32>(0.08, 0.80, 0.86);
  let c2 = vec3<f32>(0.22, 0.86, 0.36);
  let c3 = vec3<f32>(0.98, 0.78, 0.12);
  let c4 = vec3<f32>(0.94, 0.16, 0.18);
  if (t < 0.25) { return mix(c0, c1, t * 4.0); }
  if (t < 0.50) { return mix(c1, c2, (t - 0.25) * 4.0); }
  if (t < 0.75) { return mix(c2, c3, (t - 0.50) * 4.0); }
  return mix(c3, c4, (t - 0.75) * 4.0);
}

@fragment
fn fsMain(fi: VertOut, @builtin(front_facing) isFront: bool) -> @location(0) vec4<f32> {
  let modeIdx = u.clipParams.z;
  if (u.clipParams.y > 0.5 && fi.worldPos.y > u.clipParams.x) {
    discard;
  }

  var nVec = normalize(fi.worldNrm);
  if (!isFront) {
    nVec = -nVec;
  }
  let vVec = normalize(u.eyePos.xyz - fi.worldPos);
  let lA = normalize(u.lightDirA.xyz);
  let lB = normalize(u.lightDirB.xyz);

  var albedo = fi.baseCol;
  var rough = clamp(fi.matRisk.x, 0.08, 0.98);
  var metal = clamp(fi.matRisk.y, 0.0, 1.0);

  if (!isFront && u.clipParams.y > 0.5) {
    // Highlight section-cut interior walls cleanly in warm forge amber-slate
    albedo = vec3<f32>(0.96, 0.52, 0.18);
    rough = 0.65;
    metal = 0.0;
  } else if (modeIdx > 1.5 && modeIdx < 2.5) {
    // Overhang DFM heatmap
    albedo = riskRamp(fi.matRisk.z, 0.0);
    rough = 0.42;
    metal = 0.05;
  } else if (modeIdx > 2.5 && modeIdx < 3.5) {
    // Mold draft & undercut DFM heatmap
    albedo = riskRamp(fi.matRisk.z, 1.0);
    rough = 0.42;
    metal = 0.05;
  } else if (modeIdx > 3.5) {
    // FEA von Mises stress colormap (negative util means non-structural ghost part)
    if (fi.matRisk.w >= 0.0) {
      albedo = feaRamp(fi.matRisk.w);
      rough = 0.32;
      metal = 0.12;
    } else {
      albedo = vec3<f32>(0.09, 0.11, 0.15);
      rough = 0.82;
      metal = 0.05;
    }
  }

  let ndlA = max(dot(nVec, lA), 0.0);
  let ndlB = max(dot(nVec, lB), 0.0);
  let hemi = 0.5 + 0.5 * nVec.y;

  let hA = normalize(lA + vVec);
  let shininess = mix(96.0, 8.0, rough * rough);
  let specA = pow(max(dot(nVec, hA), 0.0), shininess) * mix(0.28, 0.85, metal) * (1.0 - rough * 0.65);

  let hB = normalize(lB + vVec);
  let specB = pow(max(dot(nVec, hB), 0.0), shininess * 0.6) * 0.18 * (1.0 - rough * 0.5);

  let linAlbedo = pow(max(albedo, vec3<f32>(0.0)), vec3<f32>(2.2));
  let rimPow = pow(1.0 - max(dot(nVec, vVec), 0.0), 3.0) * 0.14;
  let amb = mix(vec3<f32>(0.08, 0.10, 0.14), vec3<f32>(0.24, 0.28, 0.35), hemi);

  let diffCol = linAlbedo * (1.0 - metal * 0.55);
  let specCol = mix(vec3<f32>(1.0, 0.99, 0.96), linAlbedo, metal);

  var lit = diffCol * (amb + ndlA * vec3<f32>(0.98, 0.95, 0.90) * 1.55 + ndlB * vec3<f32>(0.48, 0.62, 0.84) * 0.72)
          + specCol * (specA + specB)
          + vec3<f32>(0.36, 0.62, 0.92) * rimPow;

  // Section cut edge highlight band
  if (u.clipParams.y > 0.5 && abs(fi.worldPos.y - u.clipParams.x) < u.clipParams.w) {
    lit = mix(lit, vec3<f32>(1.0, 0.72, 0.22), 0.65);
  }

  // ACES-like filmic tone map + gamma
  let mapped = lit / (lit + vec3<f32>(0.65));
  let srgb = pow(max(mapped, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
`;

const WGSL_LINE_SHADER = `
struct Uniforms {
  viewProj: mat4x4<f32>,
  eyePos: vec4<f32>,
  clipParams: vec4<f32>,
  lightDirA: vec4<f32>,
  lightDirB: vec4<f32>,
}

@group(0) @binding(0) var<uniform> u: Uniforms;

struct LineIn {
  @location(0) pos: vec3<f32>,
  @location(1) col: vec3<f32>,
}

struct LineOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) col: vec3<f32>,
}

@vertex
fn vsLine(li: LineIn) -> LineOut {
  var lo: LineOut;
  lo.clipPos = u.viewProj * vec4<f32>(li.pos, 1.0);
  lo.col = li.col;
  return lo;
}

@fragment
fn fsLine(li: LineOut) -> @location(0) vec4<f32> {
  return vec4<f32>(li.col, 1.0);
}
`;

export const WGSL_SHADERS = { solid: WGSL_SOLID_SHADER, line: WGSL_LINE_SHADER };

// Compact 4x4 matrix math (column-major Float32Array for WebGPU).
function mat4Perspective(fovy, aspect, near, far) {
  const f = 1.0 / Math.tan(fovy * 0.5);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = far / (near - far);
  m[11] = -1;
  m[14] = (far * near) / (near - far);
  return m;
}

function mat4LookAt(eye, focus, up = [0, 1, 0]) {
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
  m[0] = xx; m[4] = xy; m[8] = xz;  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[1] = yx; m[5] = yy; m[9] = yz;  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[2] = zx; m[6] = zy; m[10] = zz; m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

// Geometry/normal/FEA-beam/ground-grid packing now runs zero-copy inside blood_render.wasm (forge.packStudioScene).

async function createRenderer(canvas, onGpuError) {
  if (typeof navigator !== 'undefined' && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('No WebGPU adapter');
      const device = await adapter.requestDevice();
      device.addEventListener('uncapturederror', (ev) => onGpuError(ev.error?.message || String(ev)));
      const ctx = canvas.getContext('webgpu');
      const format = navigator.gpu.getPreferredCanvasFormat();
      ctx.configure({ device, format, alphaMode: 'opaque' });

      device.pushErrorScope('validation');
      const solidMod = device.createShaderModule({ label: 'bf_solid_mod', code: WGSL_SOLID_SHADER });
      const lineMod = device.createShaderModule({ label: 'bf_line_mod', code: WGSL_LINE_SHADER });
      const uniBuf = device.createBuffer({ label: 'bf_uni', size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

      const solidPipe = device.createRenderPipeline({
        label: 'bf_solid_pipe',
        layout: 'auto',
        vertex: {
          module: solidMod,
          entryPoint: 'vsMain',
          buffers: [{
            arrayStride: 13 * 4,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x3' },
              { shaderLocation: 3, offset: 36, format: 'float32x4' },
            ],
          }],
        },
        fragment: { module: solidMod, entryPoint: 'fsMain', targets: [{ format }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      });

      const linePipe = device.createRenderPipeline({
        label: 'bf_line_pipe',
        layout: 'auto',
        vertex: {
          module: lineMod,
          entryPoint: 'vsLine',
          buffers: [{
            arrayStride: 6 * 4,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
            ],
          }],
        },
        fragment: { module: lineMod, entryPoint: 'fsLine', targets: [{ format }] },
        primitive: { topology: 'line-list' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
      });

      const solidBind = device.createBindGroup({
        layout: solidPipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: uniBuf } }],
      });
      const lineBind = device.createBindGroup({
        layout: linePipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: uniBuf } }],
      });

      const err = await device.popErrorScope();
      if (err) throw new Error(`WebGPU init validation error: ${err.message}`);

      let solidBuf = null;
      let solidCount = 0;
      let lineBuf = null;
      let lineCount = 0;
      let depthTex = null;

      return {
        backend: 'WebGPU',
        upload(meshData) {
          if (solidBuf) solidBuf.destroy();
          if (lineBuf) lineBuf.destroy();
          solidCount = meshData.vertCount;
          lineCount = meshData.lineVertCount;
          if (solidCount > 0) {
            solidBuf = device.createBuffer({ label: 'bf_solid_vb', size: Math.max(64, meshData.verts.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
            device.queue.writeBuffer(solidBuf, 0, meshData.verts);
          } else {
            solidBuf = null;
          }
          if (lineCount > 0) {
            lineBuf = device.createBuffer({ label: 'bf_line_vb', size: Math.max(64, meshData.lines.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
            device.queue.writeBuffer(lineBuf, 0, meshData.lines);
          } else {
            lineBuf = null;
          }
        },
        render(uniF32) {
          const curTex = ctx.getCurrentTexture();
          if (!depthTex || depthTex.width !== curTex.width || depthTex.height !== curTex.height) {
            if (depthTex) depthTex.destroy();
            depthTex = device.createTexture({
              label: 'bf_depth',
              size: [Math.max(1, curTex.width), Math.max(1, curTex.height)],
              format: 'depth24plus',
              usage: GPUTextureUsage.RENDER_ATTACHMENT,
            });
          }
          device.queue.writeBuffer(uniBuf, 0, uniF32);
          const enc = device.createCommandEncoder();
          const pass = enc.beginRenderPass({
            colorAttachments: [{
              view: curTex.createView(),
              clearValue: { r: 0.048, g: 0.062, b: 0.092, a: 1.0 },
              loadOp: 'clear',
              storeOp: 'store',
            }],
            depthStencilAttachment: {
              view: depthTex.createView(),
              depthClearValue: 1.0,
              depthLoadOp: 'clear',
              depthStoreOp: 'store',
            },
          });
          if (lineBuf && lineCount > 0) {
            pass.setPipeline(linePipe);
            pass.setBindGroup(0, lineBind);
            pass.setVertexBuffer(0, lineBuf);
            pass.draw(lineCount);
          }
          if (solidBuf && solidCount > 0) {
            pass.setPipeline(solidPipe);
            pass.setBindGroup(0, solidBind);
            pass.setVertexBuffer(0, solidBuf);
            pass.draw(solidCount);
          }
          pass.end();
          device.queue.submit([enc.finish()]);
        },
      };
    } catch (e) {
      onGpuError(`WebGPU fallback: ${e.message}`);
    }
  }

  // Minimal WebGL2 fallback only when navigator.gpu is unavailable
  const gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl) throw new Error('Neither WebGPU nor WebGL2 available');
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, `#version 300 es
    layout(location=0) in vec3 pos; layout(location=1) in vec3 nrm; layout(location=2) in vec3 col; layout(location=3) in vec4 mr;
    uniform mat4 vp; out vec3 vN; out vec3 vC; out vec4 vM; out vec3 vP;
    void main(){ vP=pos; vN=nrm; vC=col; vM=mr; gl_Position=vp*vec4(pos,1.0); }`));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float; in vec3 vN; in vec3 vC; in vec4 vM; in vec3 vP; uniform vec4 cp; out vec4 o;
    void main(){ if(cp.y>0.5 && vP.y>cp.x) discard; vec3 n=normalize(vN); float l=max(dot(n,normalize(vec3(0.5,0.8,0.6))),0.0);
    vec3 c=vC*(0.28+l*0.85); if(cp.z>3.5 && vM.w>=0.0) c=mix(vec3(0.1,0.4,0.9),vec3(0.95,0.2,0.15),clamp(vM.w,0.0,1.0));
    o=vec4(pow(max(c,0.0),vec3(1.0/2.2)),1.0); }`));
  gl.linkProgram(prog);
  const vbo = gl.createBuffer();
  let count = 0;
  return {
    backend: 'WebGL2',
    upload(m) {
      count = m.vertCount;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, m.verts, gl.STATIC_DRAW);
    },
    render(u) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0.048, 0.062, 0.092, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(prog);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'vp'), false, u.subarray(0, 16));
      gl.uniform4fv(gl.getUniformLocation(prog, 'cp'), u.subarray(20, 24));
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      for (const [loc, sz, off] of [[0, 3, 0], [1, 3, 12], [2, 3, 24], [3, 4, 36]]) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 52, off);
      }
      gl.drawArrays(gl.TRIANGLES, 0, count);
    },
  };
}

function downloadBlob(bytes, filename, mime = 'application/octet-stream') {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function mountStudio({ forge, recipes, wasmInfo }) {
  const root = document.getElementById('app');
  const style = document.createElement('style');
  const locPath = (typeof location !== 'undefined' && location.pathname) ? location.pathname : '';
  const isCloudRunStudio = /^\/studio\/?$/.test(locPath);
  const startHref = isCloudRunStudio ? '/start' : './start.html';
  const studioV2Href = isCloudRunStudio ? '/studio-v2' : './studio-v2/';
  const docPrefix = isCloudRunStudio ? '/' : './';

  style.textContent = `
    :root { --bg:#0b0e14; --panel:#111620; --panel2:#161d2a; --line:#232c3d; --ink:#e8eef7; --muted:#8c9ab0; --cyan:#38bdf8; --amber:#f97316; --ok:#22c55e; --bad:#ef4444; color-scheme: dark; }
    * { box-sizing:border-box; margin:0; padding:0; }
    html,body,#app { height:100%; width:100%; background:var(--bg); color:var(--ink); font:12px/1.4 ui-sans-serif,system-ui,-apple-system,sans-serif; overflow:hidden; }
    .shell { display:grid; grid-template-rows:46px 1fr; height:100vh; height:100dvh; width:100%; max-width:100vw; overflow:hidden; }
    .topbar { display:flex; align-items:center; justify-content:space-between; padding:0 10px; background:#0d121b; border-bottom:1px solid var(--line); gap:8px; min-width:0; overflow:hidden; }
    .brand { display:flex; align-items:center; gap:7px; font-weight:700; letter-spacing:0.04em; font-size:12.5px; white-space:nowrap; flex-shrink:0; text-decoration:none; color:var(--ink); }
    .brand-dot { width:10px; height:10px; border-radius:2px; background:linear-gradient(135deg,var(--amber),var(--cyan)); }
    .recipes { display:flex; gap:4px; flex:1 1 auto; min-width:0; overflow-x:auto; scrollbar-width:none; }
    .recipes::-webkit-scrollbar { display:none; }
    .rbtn { background:var(--panel2); border:1px solid var(--line); color:var(--muted); padding:5px 8px; border-radius:5px; cursor:pointer; font-size:10.5px; font-weight:600; white-space:nowrap; transition:all .15s; flex-shrink:0; }
    .rbtn:hover { color:var(--ink); border-color:#3a4a66; }
    .rbtn.active { background:rgba(56,189,248,0.14); border-color:var(--cyan); color:#fff; }
    .badges { display:flex; gap:5px; align-items:center; white-space:nowrap; flex-shrink:0; }
    .badge { font:600 9.5px/1 ui-monospace,monospace; padding:4px 6px; border-radius:4px; border:1px solid var(--line); background:var(--panel); color:var(--muted); text-decoration:none; display:inline-flex; align-items:center; gap:4px; cursor:pointer; }
    .badge:hover { color:var(--ink); border-color:#3a4a66; }
    .badge.gpu { color:#4ade80; border-color:rgba(34,197,94,.4); background:rgba(34,197,94,.08); cursor:default; }
    .badge.agent { color:#041019; background:var(--cyan); border-color:var(--cyan); font-family:ui-sans-serif,system-ui,sans-serif; font-weight:700; font-size:10px; padding:5px 8px; }
    .badge.agent:hover { filter:brightness(1.08); color:#041019; }
    .badge.link { color:var(--cyan); font-family:ui-sans-serif,system-ui,sans-serif; font-weight:600; font-size:10px; padding:5px 7px; }
    .docs-pop { inset:auto; position:fixed; top:50px; right:12px; background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:6px; min-width:190px; box-shadow:0 12px 32px rgba(0,0,0,0.55); color:var(--ink); z-index:40; }
    .docs-pop:not(:is(:popover-open, .\\:popover-open)) { display:none; }
    .docs-pop:is(:popover-open, .\\:popover-open) { display:flex; flex-direction:column; gap:2px; }
    .docs-pop a { color:var(--ink); text-decoration:none; padding:6px 9px; border-radius:5px; font-size:11.5px; display:flex; justify-content:space-between; align-items:center; }
    .docs-pop a:hover { background:var(--panel2); color:var(--cyan); }
    .docs-pop a small { color:var(--muted); font-size:10px; }
    .workspace { display:grid; grid-template-columns:270px 1fr 320px; min-height:0; min-width:0; height:100%; overflow:hidden; }
    .side { background:var(--panel); border-right:1px solid var(--line); display:flex; flex-direction:column; min-height:0; overflow:hidden; }
    .side.right { border-right:none; border-left:1px solid var(--line); }
    .sec { padding:10px 12px; border-bottom:1px solid var(--line); }
    .sec-title { font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.08em; color:var(--muted); margin-bottom:7px; display:flex; justify-content:space-between; align-items:center; gap:6px; }
    .mini-btn { background:var(--panel2); color:var(--muted); border:1px solid var(--line); border-radius:4px; padding:2px 6px; font-size:9.5px; font-weight:600; cursor:pointer; text-transform:none; letter-spacing:0; }
    .mini-btn:hover:not(:disabled) { color:var(--ink); border-color:var(--cyan); }
    .mini-btn:disabled { opacity:.42; cursor:not-allowed; }
    .slider-row { margin-bottom:7px; }
    .slider-lbl { display:flex; justify-content:space-between; font-size:11px; color:#c8d4e6; margin-bottom:2px; }
    .slider-lbl span:last-child { font-family:ui-monospace,monospace; color:var(--cyan); }
    input[type=range] { width:100%; accent-color:var(--cyan); height:14px; cursor:pointer; }
    .code-wrap { flex:1; display:flex; flex-direction:column; min-height:0; padding:10px 12px; gap:6px; }
    .code-wrap.collapsed { flex:0 0 auto; }
    .code-wrap.collapsed .code-body { display:none; }
    .code-body { flex:1; display:flex; flex-direction:column; min-height:0; gap:6px; }
    textarea.code { flex:1; width:100%; min-height:110px; background:#080b10; color:#b8d4f5; border:1px solid var(--line); border-radius:5px; padding:8px; font:10.5px/1.45 ui-monospace,Menlo,monospace; resize:none; outline:none; }
    textarea.code:focus { border-color:var(--cyan); }
    .btn { background:var(--cyan); color:#041019; border:none; border-radius:5px; padding:6px 10px; font-weight:700; font-size:11px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:4px; }
    .btn:hover:not(:disabled) { filter:brightness(1.08); }
    .btn:disabled { opacity:.38; cursor:not-allowed; filter:none; }
    .btn.sec-b { background:var(--panel2); color:var(--ink); border:1px solid var(--line); }
    .btn.amber { background:var(--amber); color:#150800; }
    .viewport { position:relative; background:#0c1018; overflow:hidden; min-width:0; min-height:0; }
    canvas#gl { width:100%; height:100%; display:block; cursor:grab; touch-action:none; }
    canvas#gl:active { cursor:grabbing; }
    .hud-top { position:absolute; top:10px; left:10px; right:10px; display:flex; justify-content:space-between; align-items:flex-start; pointer-events:none; gap:8px; flex-wrap:wrap; }
    .modes { display:flex; gap:3px; background:rgba(13,18,27,0.88); backdrop-filter:blur(6px); padding:3px; border:1px solid var(--line); border-radius:6px; pointer-events:auto; flex-wrap:wrap; }
    .mbtn { background:transparent; border:1px solid transparent; color:var(--muted); padding:4px 7px; border-radius:4px; cursor:pointer; font-size:10px; font-weight:600; white-space:nowrap; }
    .mbtn:hover { color:var(--ink); }
    .mbtn.active { background:rgba(249,115,22,0.18); border-color:var(--amber); color:#fff; }
    .hud-title { background:rgba(13,18,27,0.82); border:1px solid var(--line); border-radius:6px; padding:5px 9px; text-align:right; max-width:300px; }
    .hud-title b { font-size:12px; display:block; text-wrap:balance; }
    .hud-title small { color:var(--muted); font-size:10px; }
    .hud-bot { position:absolute; bottom:10px; left:10px; right:10px; display:flex; justify-content:space-between; align-items:flex-end; pointer-events:none; gap:8px; flex-wrap:wrap; }
    .hud-ctl { background:rgba(13,18,27,0.88); border:1px solid var(--line); border-radius:6px; padding:6px 10px; pointer-events:auto; display:flex; align-items:center; gap:8px; font-size:10.5px; }
    .cam-bar { display:flex; align-items:center; gap:4px; pointer-events:auto; background:rgba(13,18,27,0.84); border:1px solid var(--line); border-radius:6px; padding:3px; }
    .cam-btn { background:transparent; border:1px solid transparent; color:var(--muted); border-radius:4px; padding:3px 6px; font-size:10px; font-weight:600; cursor:pointer; }
    .cam-btn:hover { color:var(--ink); background:var(--panel2); }
    .vp-hint { position:absolute; bottom:44px; left:50%; transform:translateX(-50%); background:rgba(13,18,27,0.62); color:var(--muted); border:1px solid rgba(35,44,61,0.7); border-radius:999px; padding:3px 10px; font-size:9.5px; pointer-events:none; white-space:nowrap; }
    .legend { display:flex; align-items:center; gap:6px; }
    .bar-grad { width:92px; height:8px; border-radius:3px; }
    .tabs { display:flex; border-bottom:1px solid var(--line); background:#0d121b; }
    .tab { position:relative; flex:1; padding:8px 4px; text-align:center; background:none; border:none; color:var(--muted); cursor:pointer; font-size:11px; font-weight:600; }
    .tab:hover { color:var(--ink); }
    .tab[aria-selected="true"], .tab.active { color:#fff; }
    .tab[aria-selected="true"]::after, .tab.active::after { content:""; position:absolute; inset:auto 0 0; border-block-end:2px solid var(--cyan); }
    .tab-body { flex:1; overflow-y:auto; padding:10px 12px; min-height:0; }
    .kv { display:grid; grid-template-columns:1fr auto; gap:4px 8px; padding:3px 0; border-bottom:1px solid rgba(35,44,61,0.55); font-size:11px; }
    .kv .k { color:var(--muted); }
    .kv .v { font-family:ui-monospace,monospace; color:var(--ink); font-weight:600; }
    .kv .v.ok { color:#4ade80; }
    .kv .v.warn { color:#fbbf24; }
    .kv .v.bad { color:#f87171; }
    .pill-status { display:inline-flex; align-items:center; gap:5px; padding:3px 8px; border-radius:99px; font-weight:700; font-size:10.5px; margin-bottom:8px; }
    .pill-status.ok { background:rgba(34,197,94,0.14); color:#4ade80; border:1px solid rgba(34,197,94,0.4); }
    .pill-status.warn { background:rgba(245,158,11,0.14); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); }
    .pill-status.bad { background:rgba(239,68,68,0.14); color:#f87171; border:1px solid rgba(239,68,68,0.4); }
    .gauge { margin:8px 0; }
    .gauge-track { position:relative; height:12px; background:#090c12; border:1px solid var(--line); border-radius:4px; overflow:hidden; }
    .gauge-safe { position:absolute; top:0; bottom:0; left:40%; width:20%; background:rgba(34,197,94,0.28); border-left:1px solid #22c55e; border-right:1px solid #22c55e; }
    .gauge-pin { position:absolute; top:0; bottom:0; width:3px; background:#fff; }
    pre.json { background:#080b10; border:1px solid var(--line); border-radius:5px; padding:8px; font:10px/1.4 ui-monospace,monospace; color:#9bd1ff; white-space:pre-wrap; word-break:break-word; }
    .exp-wrap { display:flex; flex-direction:column; gap:5px; padding:8px 10px; border-top:1px solid var(--line); background:#0d121b; }
    .exp-row { display:grid; grid-template-columns:repeat(4,1fr); gap:5px; }
    .exp-row .btn { padding:5px 4px; font-size:10px; }
    .bom-item { padding:5px 0; border-bottom:1px solid rgba(35,44,61,0.5); }
    .bom-item b { display:flex; justify-content:space-between; font-size:11px; }
    .bom-item small { color:var(--muted); font-size:10px; }
    .warn-box { background:rgba(249,115,22,0.12); border:1px solid rgba(249,115,22,0.45); color:#fdba74; padding:6px 8px; border-radius:5px; margin-top:8px; font-size:10.5px; }
    .diag-box { background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.5); color:#fca5a5; padding:7px 9px; border-radius:5px; margin-top:8px; font-size:10.5px; line-height:1.4; }
    .hint-box { background:rgba(56,189,248,0.10); border:1px solid rgba(56,189,248,0.4); color:#bae6fd; padding:6px 8px; border-radius:5px; margin-top:6px; font-size:10.5px; line-height:1.4; }
    .bf-toast { position:fixed; bottom:18px; left:50%; transform:translateX(-50%) translateY(16px); background:#111826; color:#e8eef7; border:1px solid var(--cyan); border-radius:999px; padding:7px 14px; font-size:11.5px; font-weight:600; box-shadow:0 10px 28px rgba(0,0,0,0.45); opacity:0; pointer-events:none; transition:opacity .18s, transform .18s; z-index:60; }
    .bf-toast.show { opacity:1; transform:translateX(-50%) translateY(0); }
    dialog.bf-dlg { margin:auto; max-width:580px; width:calc(100vw - 28px); max-height:calc(100dvh - 36px); background:var(--panel); color:var(--ink); border:1px solid var(--line); border-radius:12px; padding:0; box-shadow:0 24px 60px rgba(0,0,0,0.65); overflow:hidden; }
    dialog.bf-dlg[open] { display:flex; flex-direction:column; }
    dialog.bf-dlg:modal { overscroll-behavior:contain; }
    dialog.bf-dlg::backdrop { background:rgba(4,8,14,0.72); overflow:hidden; overscroll-behavior:contain; }
    .bf-dlg-hdr { display:flex; justify-content:space-between; align-items:center; padding:14px 16px; border-bottom:1px solid var(--line); background:#0d121b; }
    .bf-dlg-hdr h1 { font-size:15px; font-weight:800; margin:0; }
    .bf-dlg-body { padding:14px 16px; overflow-y:auto; display:flex; flex-direction:column; gap:12px; }
    .bf-dlg-sec { display:flex; flex-direction:column; gap:6px; }
    .bf-dlg-sec label, .bf-dlg-lbl { font-size:10.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); }
    .bf-code-row { display:flex; gap:6px; align-items:stretch; }
    .bf-code-row pre { flex:1; background:#080b10; border:1px solid var(--line); border-radius:6px; padding:8px 10px; font:10.5px/1.45 ui-monospace,Menlo,monospace; color:#bae6fd; white-space:pre-wrap; word-break:break-word; max-height:170px; overflow:auto; }
    .bf-dlg-pills { display:flex; flex-wrap:wrap; gap:4px; }
    .bf-dlg-links { display:flex; flex-wrap:wrap; gap:10px; font-size:11px; padding-top:4px; border-top:1px solid var(--line); }
    .bf-dlg-links a { color:var(--cyan); text-decoration:none; }
    .bf-dlg-links a:hover { text-decoration:underline; }
    button:focus-visible, a:focus-visible, textarea:focus-visible, input:focus-visible { outline:2px solid var(--cyan); outline-offset:1px; }
    @media (max-width: 960px) {
      html,body,#app { overflow:auto; height:auto; min-height:100%; }
      .shell { grid-template-rows:auto 1fr; height:auto; min-height:100dvh; overflow:visible; }
      .topbar { flex-wrap:wrap; padding:6px 10px; }
      .badges .wasm-badge { display:none; }
      .workspace { display:flex; flex-direction:column; height:auto; overflow:visible; }
      .viewport { order:1; height:52vh; min-height:320px; }
      .side.left { order:2; border-right:none; border-top:1px solid var(--line); max-height:none; }
      .side.right { order:3; border-left:none; border-top:1px solid var(--line); max-height:none; }
      .vp-hint { display:none; }
    }
  `;
  document.head.appendChild(style);

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <a class="brand" href="${startHref}" title="Blood Forge Quick-Start Hub"><span class="brand-dot"></span>BLOOD FORGE <span style="color:var(--muted);font-weight:500">v${esc(forge.version || '')}</span></a>
        <div class="recipes" id="recipeBar"></div>
        <div class="badges">
          <a class="badge link" href="${studioV2Href}" title="Step-by-step interactive 3D build guides">Build Guides (v2)</a>
          <button type="button" class="badge agent" id="agentHelpBtn">Use with AI Agent</button>
          <button type="button" class="badge" id="docsMenuBtn" popovertarget="docsMenu" aria-expanded="false">Docs ▾</button>
          <span class="badge gpu" id="gpuBadge">GPU: init...</span>
          <span class="badge wasm-badge">${esc(wasmInfo)}</span>
        </div>
      </header>
      <nav id="docsMenu" class="docs-pop" popover="auto" aria-label="Documentation links">
        <a href="${startHref}">Quick-Start Hub <small>Projects &amp; prompts</small></a>
        <a href="${docPrefix}install.md" target="_blank" rel="noopener">install.md <small>Setup guide</small></a>
        <a href="${docPrefix}llms.txt" target="_blank" rel="noopener">llms.txt <small>Agent reference</small></a>
        <a href="${docPrefix}SKILL.md" target="_blank" rel="noopener">SKILL.md <small>Workflow skill</small></a>
        <a href="${docPrefix}builders.json" target="_blank" rel="noopener">builders.json <small>Schemas</small></a>
        <a href="https://github.com/wink-/blood-forge" target="_blank" rel="noopener">GitHub <small>Source</small></a>
      </nav>
      <div class="workspace">
        <div class="side left">
          <div class="sec">
            <div class="sec-title">
              <span>Parameters</span>
              <span style="display:flex;align-items:center;gap:6px">
                <span id="runTime" style="font-family:ui-monospace,monospace">—</span>
                <button type="button" class="mini-btn" id="resetParamsBtn" title="Reset sliders to recipe defaults">Reset</button>
              </span>
            </div>
            <div id="sliderBox"></div>
          </div>
          <div class="code-wrap" id="codeWrap">
            <div class="sec-title" style="margin:0">
              <span>Codemode Script (JS → Blood WASM)</span>
              <button type="button" class="mini-btn" id="toggleCodeBtn" aria-expanded="true">Collapse</button>
            </div>
            <div class="code-body">
              <textarea class="code" id="codeBox" spellcheck="false" aria-label="Codemode JavaScript editor"></textarea>
              <div style="display:flex;gap:6px">
                <button type="button" class="btn" id="runBtn" style="flex:1">Run in Blood WASM</button>
                <button type="button" class="btn sec-b" id="resetCodeBtn">Reset</button>
              </div>
              <div id="codeErr" role="alert" style="color:#f87171;font-size:10px;display:none"></div>
            </div>
          </div>
        </div>
        <div class="viewport">
          <canvas id="gl"></canvas>
          <div class="hud-top">
            <div class="modes" id="modeBar">
              <button type="button" class="mbtn" data-mode="pbr">PBR Solid</button>
              <button type="button" class="mbtn" data-mode="section">Section Cut</button>
              <button type="button" class="mbtn" data-mode="overhang">Overhang DFM</button>
              <button type="button" class="mbtn" data-mode="mold_draft">Mold Draft DFM</button>
              <button type="button" class="mbtn" data-mode="fea">FEA Stress</button>
            </div>
            <div class="hud-title">
              <b id="hudTitle">Blood Forge</b>
              <small id="hudSub">Select a build</small>
            </div>
          </div>
          <div class="vp-hint" aria-hidden="true">Drag orbit · Right-drag pan · Scroll zoom · Double-click reset</div>
          <div class="hud-bot">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <div class="cam-bar" role="group" aria-label="Camera presets">
                <button type="button" class="cam-btn" data-cam="iso" title="Isometric view">Iso</button>
                <button type="button" class="cam-btn" data-cam="front" title="Front view">Front</button>
                <button type="button" class="cam-btn" data-cam="top" title="Top view">Top</button>
                <button type="button" class="cam-btn" data-cam="reset" title="Reset camera">Reset</button>
              </div>
              <div class="hud-ctl" id="modeCtl" style="display:none"></div>
            </div>
            <div class="hud-ctl legend" id="legendBox" style="display:none"></div>
          </div>
        </div>
        <div class="side right">
          <div class="tabs" role="tablist" aria-label="Inspector views">
            <button type="button" class="tab active" role="tab" id="tab-analysis" aria-selected="true" data-tab="analysis">Analysis</button>
            <button type="button" class="tab" role="tab" id="tab-cutlist" aria-selected="false" data-tab="cutlist">Cut-List &amp; BOM</button>
            <button type="button" class="tab" role="tab" id="tab-json" aria-selected="false" data-tab="json">Agent JSON</button>
          </div>
          <div class="tab-body" id="tabBody" role="tabpanel" aria-labelledby="tab-analysis"></div>
          <div class="exp-wrap">
            <div class="exp-row">
              <button type="button" class="btn sec-b" id="dlStl" title="Download watertight binary STL">STL</button>
              <button type="button" class="btn amber" id="dl3mf" title="Download multi-material slicer 3MF">3MF</button>
              <button type="button" class="btn sec-b" id="dlDxf" title="Download 2D R12 DXF sheet layout">DXF</button>
              <button type="button" class="btn sec-b" id="dlSvg" title="Download orthographic blueprint SVG">SVG</button>
            </div>
            <div class="exp-row">
              <button type="button" class="btn sec-b" id="dlShopMd" title="Download README_SHOP.md build packet">Shop .md</button>
              <button type="button" class="btn sec-b" id="dlGlb" title="Download glTF 2.0 binary GLB">GLB</button>
              <button type="button" class="btn sec-b" id="dlPng" title="Download Blood-rasterized blueprint PNG">PNG</button>
              <button type="button" class="btn sec-b" id="dlManifest" title="Download Contract 2 scene.manifest.json">Manifest</button>
            </div>
          </div>
        </div>
      </div>
    </div>
    <dialog class="bf-dlg" id="agentDialog" closedby="any" aria-labelledby="agentDialogTitle">
      <div class="bf-dlg-hdr">
        <h1 id="agentDialogTitle">Use blood-forge with Your AI Agent</h1>
        <form method="dialog"><button type="submit" class="mini-btn" aria-label="Close dialog">Close ✕</button></form>
      </div>
      <div class="bf-dlg-body">
        <div class="bf-dlg-sec">
          <div class="bf-dlg-lbl">Fastest Setup (Paste Into Any Agent)</div>
          <div class="bf-code-row">
            <pre id="agentInstallPrompt">Read https://wink-.github.io/blood-forge/install.md and install blood-forge for me.</pre>
            <button type="button" class="btn" id="copyInstallPromptBtn" autofocus>Copy</button>
          </div>
        </div>
        <div class="bf-dlg-sec">
          <div class="bf-dlg-lbl">MCP Config Snippet</div>
          <div class="bf-dlg-pills" id="agentHostPills">
            <button type="button" class="rbtn active" data-host="agy">Antigravity</button>
            <button type="button" class="rbtn" data-host="claude">Claude Code</button>
            <button type="button" class="rbtn" data-host="cursor">Cursor / Windsurf</button>
            <button type="button" class="rbtn" data-host="codex">Codex</button>
            <button type="button" class="rbtn" data-host="win_cmd">Windows cmd /c</button>
            <button type="button" class="rbtn" data-host="remote">Remote HTTP ($0)</button>
          </div>
          <div class="bf-code-row">
            <pre id="agentHostSnippet"></pre>
            <button type="button" class="btn sec-b" id="copyHostSnippetBtn">Copy</button>
          </div>
        </div>
        <div class="bf-dlg-sec">
          <div class="bf-dlg-lbl">Hand Off This Build</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn amber" id="copyBuildPromptBtn">Copy Prompt With Current Sliders</button>
            <button type="button" class="btn sec-b" id="copyBuildSpecBtn">Copy Spec JSON</button>
          </div>
        </div>
        <div class="bf-dlg-links">
          <a href="${startHref}">Open Start Hub &amp; Prompt Builder</a>
          <a href="${docPrefix}install.md" target="_blank" rel="noopener">install.md</a>
          <a href="${docPrefix}llms.txt" target="_blank" rel="noopener">llms.txt</a>
          <a href="${docPrefix}SKILL.md" target="_blank" rel="noopener">SKILL.md</a>
          <a href="https://github.com/wink-/blood-forge" target="_blank" rel="noopener">GitHub</a>
        </div>
      </div>
    </dialog>
    <div id="bfToast" class="bf-toast" aria-live="polite"></div>
  `;

  const state = {
    backend: 'init',
    gpuErrors: [],
    consoleErrors: [],
    activeRecipe: recipes[0].meta.id,
    activeMode: recipes[0].meta.defaultMode || 'pbr',
    activeTab: 'analysis',
    params: {},
    lastMetaDefaults: null,
    reviewGoals: null,
    lastMetaSlidersJson: '',
    clipPct: 68,
    feaExag: 18,
    cam: { yaw: 0.65, pitch: 0.42, dist: 350, target: [0, 20, 0] },
    res: null,
    meshData: null,
    lastRunMs: 0,
    lastMetrics: null,
  };
  window.__BLOOD_FORGE_STATE__ = state;

  const canvas = document.getElementById('gl');
  const renderer = await createRenderer(canvas, (msg) => {
    state.gpuErrors.push(msg);
    console.error('[GPU]', msg);
  });
  state.backend = renderer.backend;
  document.getElementById('gpuBadge').textContent = `${renderer.backend} Ready`;

  const recipeMap = new Map(recipes.map((r) => [r.meta.id, r]));
  const recipeBar = document.getElementById('recipeBar');
  for (const r of recipes) {
    const b = document.createElement('button');
    b.className = 'rbtn';
    b.dataset.recipe = r.meta.id;
    b.textContent = r.meta.title;
    b.onclick = () => selectRecipe(r.meta.id);
    recipeBar.appendChild(b);
  }

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(2, Math.floor(rect.width * dpr));
    const h = Math.max(2, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  window.addEventListener('resize', resizeCanvas);

  const toastEl = document.getElementById('bfToast');
  let _toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = String(msg || '');
    toastEl.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  function resetCameraToActive() {
    if (state.res?.camera) {
      state.cam = { ...state.res.camera, target: [...state.res.camera.target] };
    } else {
      state.cam = { yaw: 0.65, pitch: 0.42, dist: 350, target: [0, 20, 0] };
    }
    renderFrame();
  }

  // Orbit / pan / zoom controls
  let dragMode = null, lx = 0, ly = 0;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    dragMode = (e.button === 1 || e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
    lx = e.clientX; ly = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragMode) return;
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    if (dragMode === 'pan') {
      const { yaw, pitch, dist } = state.cam;
      const scale = Math.max(0.15, dist * 0.0014);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const right = [-sy, 0, cy];
      const up = [-sp * cy, cp, -sp * sy];
      state.cam.target = [
        state.cam.target[0] - right[0] * dx * scale + up[0] * dy * scale,
        state.cam.target[1] - right[1] * dx * scale + up[1] * dy * scale,
        state.cam.target[2] - right[2] * dx * scale + up[2] * dy * scale,
      ];
    } else {
      state.cam.yaw -= dx * 0.008;
      state.cam.pitch = Math.max(-1.2, Math.min(1.45, state.cam.pitch + dy * 0.008));
    }
    renderFrame();
  });
  canvas.addEventListener('pointerup', () => { dragMode = null; });
  canvas.addEventListener('pointercancel', () => { dragMode = null; });
  canvas.addEventListener('dblclick', () => {
    resetCameraToActive();
    showToast('Camera reset');
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.cam.dist = Math.max(40, Math.min(Math.max(16000, state.cam.dist * 3), state.cam.dist * (e.deltaY > 0 ? 1.12 : 0.89)));
    renderFrame();
  }, { passive: false });

  function renderFrame() {
    resizeCanvas();
    if (!state.meshData) return;
    const aspect = canvas.width / Math.max(1, canvas.height);
    const { yaw, pitch, dist, target } = state.cam;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const eye = [target[0] + dist * cp * cy, target[1] + dist * sp, target[2] + dist * cp * sy];
    const view = mat4LookAt(eye, target);
    const proj = mat4Perspective(42 * Math.PI / 180, aspect, Math.max(1, dist * 0.02), Math.max(8000, dist * 12));
    const vp = mat4Mul(proj, view);

    const b = state.meshData.bounds;
    const clipY = b.minY + (b.maxY - b.minY) * (state.clipPct / 100);
    const modeMap = { pbr: 0, section: 1, overhang: 2, mold_draft: 3, fea: 4 };
    const u = new Float32Array(32);
    u.set(vp, 0);
    u.set([eye[0], eye[1], eye[2], 1.0], 16);
    u.set([clipY, state.activeMode === 'section' ? 1 : 0, modeMap[state.activeMode] ?? 0, Math.max(1.5, b.span * 0.008)], 20);
    u.set([0.55, 0.82, 0.60, 0.0], 24);
    u.set([-0.68, 0.35, -0.52, 0.0], 28);
    renderer.render(u);
  }

  function computeDefaultFeaExag(res) {
    const maxDisp = res?.fea?.ok ? Number(res.fea.summary?.maxDisp || 0) : 0;
    if (!(maxDisp > 1e-6)) return 18;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of (res.partsSummary || [])) {
      if (p.min) { minX = Math.min(minX, p.min[0]); minY = Math.min(minY, p.min[1]); minZ = Math.min(minZ, p.min[2]); }
      if (p.max) { maxX = Math.max(maxX, p.max[0]); maxY = Math.max(maxY, p.max[1]); maxZ = Math.max(maxZ, p.max[2]); }
    }
    const maxDim = Number.isFinite(minX)
      ? Math.max(maxX - minX, maxY - minY, maxZ - minZ, 100)
      : Math.max(res.camera?.dist ? res.camera.dist * 0.5 : 1000, 100);
    const spanY = Number.isFinite(minY) ? Math.max(maxY - minY, 100) : maxDim;
    const visualBudget = Math.min(maxDim * 0.12, spanY * 0.30);
    return Math.max(1, Math.min(18, Math.floor(visualBudget / maxDisp)));
  }

  function rebuildMesh() {
    if (!state.res) return;
    const packed = forge.packStudioScene(state.res, state.activeMode, state.feaExag);
    renderer.upload(packed);
    state.meshData = {
      vertCount: packed.vertCount,
      lineVertCount: packed.lineVertCount,
      bounds: packed.bounds,
      zeroCopy: packed.zeroCopy,
    };
    updateHudControls();
    renderFrame();
  }

  function updateHudControls() {
    document.querySelectorAll('.mbtn').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.activeMode));
    const ctl = document.getElementById('modeCtl');
    const leg = document.getElementById('legendBox');
    ctl.style.display = 'none';
    leg.style.display = 'none';

    if (state.activeMode === 'section') {
      ctl.style.display = 'flex';
      ctl.innerHTML = `<span>Cut Plane Y</span><input type="range" id="clipRng" min="12" max="100" step="1" value="${state.clipPct}" style="width:130px"><span style="color:var(--cyan);font-family:monospace">${state.clipPct}%</span>`;
      ctl.querySelector('#clipRng').oninput = (e) => {
        state.clipPct = Number(e.target.value);
        ctl.querySelector('span:last-child').textContent = `${state.clipPct}%`;
        renderFrame();
      };
    } else if (state.activeMode === 'fea') {
      if (state.res?.fea?.ok) {
        ctl.style.display = 'flex';
        ctl.innerHTML = `<span>Deflection Scale</span><input type="range" id="exagRng" min="0" max="45" step="1" value="${state.feaExag}" style="width:120px"><span style="color:var(--cyan);font-family:monospace">${state.feaExag}×</span>`;
        ctl.querySelector('#exagRng').oninput = (e) => {
          state.feaExag = Number(e.target.value);
          ctl.querySelector('span:last-child').textContent = `${state.feaExag}×`;
          rebuildMesh();
        };
        leg.style.display = 'flex';
        leg.innerHTML = `<span>Low Stress</span><div class="bar-grad" style="background:linear-gradient(90deg,#1f5ceb,#14ccdb,#38db5c,#fac71f,#f0292e)"></div><span>Peak / Yield</span>`;
      } else {
        ctl.style.display = 'flex';
        ctl.innerHTML = `<span style="color:var(--muted)">No FEA frame model in this recipe (try Cedar Planter, Bench, or Trailer)</span>`;
      }
    } else if (state.activeMode === 'overhang') {
      leg.style.display = 'flex';
      leg.innerHTML = `<span>Safe ≤45°</span><div class="bar-grad" style="background:linear-gradient(90deg,#1ab873,#f5a81f,#f02e38)"></div><span>>55° Support</span>`;
    } else if (state.activeMode === 'mold_draft') {
      leg.style.display = 'flex';
      leg.innerHTML = `<span>Draft ≥3°</span><div class="bar-grad" style="background:linear-gradient(90deg,#1ab873,#f5a81f,#e024c7)"></div><span>Undercut</span>`;
    }
  }

  function serializeStudioReport(r) {
    if (!r) return null;
    if (typeof r.toJSON === 'function') return { ...r.toJSON(), review: r.review };
    return {
      ok: r.ok,
      review: r.review,
      domain: r.domain,
      title: r.title,
      metrics: r.metrics,
      partsSummary: r.partsSummary || null,
      detachedParts: r.detachedParts || [],
      interferences: r.interferences || [],
      dfm: r.dfm,
      feaOk: r.fea ? r.fea.ok : null,
      feaDiagnostic: r.fea && !r.fea.ok ? r.fea.diagnostic : null,
      feaSummary: r.fea?.ok ? r.fea.summary : null,
      feaHotspots: r.fea?.ok ? (r.fea.hotspots || []) : [],
      feaBuckling: r.feaBuckling ? { summary: r.feaBuckling.summary, hotspots: r.feaBuckling.hotspots } : (r.fea?.buckling ? { summary: r.fea.buckling.summary, hotspots: r.fea.buckling.hotspots } : null),
      feaJoints: r.feaJoints || r.fea?.joints || null,
      feaEnvelopes: r.feaEnvelopes ? { summary: r.feaEnvelopes.summary, governingStressCombo: r.feaEnvelopes.governingStressCombo, governingDispCombo: r.feaEnvelopes.governingDispCombo, governingBucklingCombo: r.feaEnvelopes.governingBucklingCombo, combos: r.feaEnvelopes.combos } : (r.fea?.envelopes ? { summary: r.fea.envelopes.summary, governingStressCombo: r.fea.envelopes.governingStressCombo, governingDispCombo: r.fea.envelopes.governingDispCombo, governingBucklingCombo: r.fea.envelopes.governingBucklingCombo, combos: r.fea.envelopes.combos } : null),
      feaWarnings: r.fea?.warnings || [],
      balance: r.balance || null,
      cutListSummary: r.cutList ? { stockLen: r.cutList.stockLen, kerf: r.cutList.kerf, sticksUsed: r.cutList.sticksUsed, wastePct: Number(r.cutList.wastePct.toFixed(2)) } : null,
      sheetNestSummary: r.sheetNest
        ? { sheetW: r.sheetNest.sheetW, sheetH: r.sheetNest.sheetH, kerf: r.sheetNest.kerf, margin: r.sheetNest.margin, sheetsUsed: r.sheetNest.sheetsUsed, wastePct: Number(r.sheetNest.wastePct.toFixed(2)), ...(r.sheetNest.packingMode ? { packingMode: r.sheetNest.packingMode } : {}) }
        : null,
      sheetNestSheets: r.sheetNest?.sheets
        ? r.sheetNest.sheets.map((sh) => ({
            sheet: sh.sheet,
            wastePct: Number(sh.wastePct.toFixed(2)),
            placements: (sh.placements || []).map((p) => ({ label: p.label, x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)), width: p.width, height: p.height, rotated: p.rotated, ...(p.rotDeg ? { rotDeg: p.rotDeg } : {}) })),
          }))
        : null,
      bom: r.bom || [],
      warnings: r.warnings || [],
      hints: r.hints || [],
    };
  }

  const METRIC_LABELS = {
    watertight: 'Watertight',
    safetyFactor: 'Safety Factor',
    minBucklingSF: 'Buckling SF',
    minJointSF: 'Joint SF',
    minTippingSF: 'Tipping SF',
    tongueWeightPct: 'Tongue Weight %',
    maxVmStressMpa: 'Max Stress (MPa)',
    maxDeflectionMm: 'Max Deflection (mm)',
    volumeCm3: 'Volume (cm³)',
    estimatedMassG: 'Estimated Mass (g)',
    massKg: 'Mass (kg)',
    totalMassKg: 'Total Mass (kg)',
    woodWeightKg: 'Wood Weight (kg)',
    totalLoadedWeightKg: 'Loaded Weight (kg)',
    steelVolumeCm3: 'Steel Volume (cm³)',
    sheetsUsed: 'Sheets Used',
    sticksUsed: 'Sticks Used',
    wastePct: 'Waste %',
    bedW: 'Bed Width (mm)',
    bedD: 'Bed Depth (mm)',
    fitsSinglePrintPlate: 'Fits Single Plate',
    partCount: 'Parts',
    triCount: 'Triangles',
    appliedDraftDeg: 'Applied Draft (°)',
    cavityDepthMm: 'Cavity Depth (mm)',
    totalHeightMm: 'Total Height (mm)',
    deckSlopeDeg: 'Deck Slope (°)',
  };

  function humanizeKey(k) {
    if (METRIC_LABELS[k]) return METRIC_LABELS[k];
    return String(k)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function formatMetricVal(v) {
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'number' && Number.isFinite(v)) {
      return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2)));
    }
    if (Array.isArray(v)) return v.map(formatMetricVal).join(' × ');
    return String(v);
  }

  function updateExportButtonStates() {
    const r = state.res;
    const hasDxf = Boolean(r && (typeof r.toDXF === 'function' ? Boolean(r.sheetNest) : Boolean(r.sheetNest)));
    const has3d = Boolean(r && (r.exportParts?.length || r.printParts?.length || typeof r.toSTL === 'function'));
    const dxfBtn = document.getElementById('dlDxf');
    if (dxfBtn) {
      dxfBtn.disabled = !hasDxf;
      dxfBtn.title = hasDxf ? 'Download 2D R12 DXF sheet layout' : 'No 2D sheet cuts in this build — try Workshop Bench';
    }
    const stlBtn = document.getElementById('dlStl');
    if (stlBtn) stlBtn.disabled = !has3d;
    const mfBtn = document.getElementById('dl3mf');
    if (mfBtn) mfBtn.disabled = !has3d;
    const glbBtn = document.getElementById('dlGlb');
    if (glbBtn) glbBtn.disabled = !has3d;
    const manBtn = document.getElementById('dlManifest');
    if (manBtn) manBtn.disabled = !r;
    const mdBtn = document.getElementById('dlShopMd');
    if (mdBtn) mdBtn.disabled = !r;
    const svgBtn = document.getElementById('dlSvg');
    if (svgBtn) svgBtn.disabled = !r;
    const pngBtn = document.getElementById('dlPng');
    if (pngBtn) pngBtn.disabled = !r;
  }

  function renderInspector() {
    document.querySelectorAll('.tab').forEach((t) => {
      const active = t.dataset.tab === state.activeTab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const body = document.getElementById('tabBody');
    body.setAttribute('aria-labelledby', `tab-${state.activeTab}`);
    updateExportButtonStates();
    const r = state.res;
    if (!r) { body.innerHTML = ''; return; }

    if (state.activeTab === 'analysis') {
      const mRows = Object.entries(r.metrics || {}).map(([k, v]) => {
        let cls = '';
        if (k === 'watertight' || k === 'fitsSinglePrintPlate') cls = v ? 'ok' : 'bad';
        if (k === 'safetyFactor' || k === 'minBucklingSF') cls = v >= 2 ? 'ok' : (v >= 1.5 ? 'warn' : 'bad');
        if (k === 'minJointSF') cls = v >= 1.5 ? 'ok' : (v >= 1.0 ? 'warn' : 'bad');
        if (k === 'tongueWeightPct') cls = (v >= 10 && v <= 15) ? 'ok' : 'bad';
        return `<div class="kv"><span class="k" title="${esc(k)}">${esc(humanizeKey(k))}</span><span class="v ${cls}">${esc(formatMetricVal(v))}</span></div>`;
      }).join('');
      const dfmHtml = r.dfm ? `<div class="sec-title" style="margin-top:12px">DFM Check</div>${Object.entries(r.dfm).filter(([, v]) => typeof v !== 'object' || v === null).map(([k, v]) => `<div class="kv"><span class="k" title="${esc(k)}">${esc(humanizeKey(k))}</span><span class="v">${esc(formatMetricVal(v))}</span></div>`).join('')}` : '';
      let balHtml = '';
      if (r.balance) {
        const pinLeft = Math.max(0, Math.min(100, (r.balance.tongueWeightPct / 25) * 100));
        balHtml = `<div class="sec-title" style="margin-top:12px"><span>Trailer Tongue Weight</span><span style="color:${r.balance.inSafeBand ? '#4ade80' : '#f87171'}">${r.balance.tongueWeightPct.toFixed(1)}%</span></div>
          <div class="gauge"><div class="gauge-track"><div class="gauge-safe"></div><div class="gauge-pin" style="left:${pinLeft}%"></div></div>
          <div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--muted);margin-top:2px"><span>0%</span><span>Safe 10–15%</span><span>25%</span></div></div>`;
      }
      let envHtml = '';
      const envObj = r.feaEnvelopes || r.fea?.envelopes;
      if (envObj?.summary) {
        envHtml = `<div class="sec-title" style="margin-top:12px"><span>Load Envelopes</span><span style="color:var(--cyan)">${esc(String(envObj.combos?.length ?? 0))} combos</span></div>`
          + `<div class="kv"><span class="k" title="governingStressCombo">Governing Stress</span><span class="v">${esc(String(envObj.governingStressCombo || ''))}</span></div>`
          + `<div class="kv"><span class="k" title="governingBucklingCombo">Governing Buckling</span><span class="v">${esc(String(envObj.governingBucklingCombo || ''))}</span></div>`
          + `<div class="kv"><span class="k" title="governingDispCombo">Governing Deflection</span><span class="v">${esc(String(envObj.governingDispCombo || ''))}</span></div>`;
      }
      let jointHtml = '';
      const jointObj = r.feaJoints || r.fea?.joints;
      if (jointObj?.joints?.length) {
        jointHtml = `<div class="sec-title" style="margin-top:12px"><span>Joint Checks</span><span style="color:${jointObj.summary.minJointSF >= 1.5 ? '#4ade80' : (jointObj.summary.minJointSF >= 1.0 ? '#fbbf24' : '#f87171')}">SF ${jointObj.summary.minJointSF.toFixed(2)}</span></div>`
          + jointObj.joints.map((j) => `<div class="kv"><span class="k">${esc(j.label)} (${esc(j.mode)})</span><span class="v ${j.safetyFactor >= 1.5 ? 'ok' : (j.safetyFactor >= 1.0 ? 'warn' : 'bad')}">${j.safetyFactor.toFixed(2)}</span></div>`).join('');
      }
      let interHtml = '';
      if (Array.isArray(r.interferences) && r.interferences.length > 0) {
        interHtml = `<div class="sec-title" style="margin-top:12px"><span>3D Interference</span><span style="color:#f87171">${r.interferences.length} pair(s)</span></div>`
          + r.interferences.map((it) => `<div class="diag-box"><b>${esc(it.partA)} × ${esc(it.partB)}</b><div>${it.contained ? 'Contained solid overlap' : `${it.intersectingTris} crossing tri pairs`}</div></div>`).join('');
      }
      let diagHtml = '';
      if (r.fea && !r.fea.ok && r.fea.diagnostic) {
        const d = r.fea.diagnostic;
        const target = [d.node, d.dof, d.member, d.section].filter(Boolean).join('.');
        diagHtml = `<div class="diag-box"><b>FEA ${esc(d.kind)}${target ? ` · ${esc(target)}` : ''}</b><div style="margin-top:3px">${esc(d.hint || '')}</div></div>`;
      }
      const warnHtml = (r.warnings || []).map((w) => `<div class="warn-box">${esc(w)}</div>`).join('');
      const hintHtml = (r.hints || []).map((h) => `<div class="hint-box"><b>Hint:</b> ${esc(h)}</div>`).join('');
      const nInter = Array.isArray(r.interferences) ? r.interferences.length : 0;
      const needsChanges = r.review?.readyToShip === false;
      const pillCls = !r.ok ? 'bad' : (needsChanges || nInter > 0 ? 'warn' : 'ok');
      const pillLabel = !r.ok
        ? (r.fea && !r.fea.ok ? `✕ FEA ${r.fea.status}` : '⚠ CHECK WARNINGS')
        : needsChanges ? '⚠ NEEDS CHANGES'
        : (nInter > 0 ? `⚠ PASS · ${nInter} OVERLAP${nInter === 1 ? '' : 'S'}` : '✓ PASS · WATERTIGHT');
      body.innerHTML = `<div class="pill-status ${pillCls}">${esc(pillLabel)}</div>${mRows}${balHtml}${envHtml}${jointHtml}${dfmHtml}${interHtml}${diagHtml}${warnHtml}${hintHtml}`;
    } else if (state.activeTab === 'cutlist') {
      let html = '';
      if (r.cutList) {
        const clSvg = (typeof r.toCutListSVG === 'function' ? r.toCutListSVG({ width: 560 }) : forge.renderCutListSVG(r, { width: 560 }))
          .replace('<svg ', '<svg style="width:100%;height:auto;display:block;border-radius:4px;border:1px solid var(--line)" ');
        html += `<div class="sec-title"><span>Stock Nesting (${r.cutList.sticksUsed} sticks · ${r.cutList.wastePct.toFixed(1)}% waste)</span><button type="button" class="mini-btn" id="dlCutSvg">↓ Cut-List SVG</button></div><div style="margin-bottom:8px">${clSvg}</div>`;
      } else {
        html += `<div style="color:var(--muted);margin-bottom:10px">No 1D lumber/tube stock cuts required for this build.</div>`;
      }
      if (r.sheetNest && Array.isArray(r.sheetNest.sheets) && r.sheetNest.sheets.length > 0) {
        const snSvg = (typeof r.toSheetNestSVG === 'function' ? r.toSheetNestSVG({ width: 560, columns: 1 }) : forge.renderSheetNestSVG(r.sheetNest, { width: 560, columns: 1 }))
          .replace('<svg ', '<svg style="width:100%;height:auto;display:block;border-radius:4px;border:1px solid var(--line)" ');
        html += `<div class="sec-title" style="margin-top:12px"><span>Sheet Nesting (${r.sheetNest.sheetsUsed} sheet${r.sheetNest.sheetsUsed === 1 ? '' : 's'} · ${r.sheetNest.wastePct.toFixed(1)}% waste)</span><button type="button" class="mini-btn" id="dlNestSvg">↓ Sheet-Nest SVG</button></div><div style="margin-bottom:8px">${snSvg}</div>`;
      }
      html += `<div class="sec-title" style="margin-top:12px">Bill of Materials</div>`;
      for (const b of (r.bom || [])) {
        html += `<div class="bom-item"><b><span>${esc(b.item)}</span><span style="color:var(--cyan)">${esc(b.qty)}</span></b><small>${esc(b.note || '')}</small></div>`;
      }
      body.innerHTML = html;
      const dlCut = body.querySelector('#dlCutSvg');
      if (dlCut) dlCut.onclick = () => {
        const svg = getCutListSVG();
        if (!svg) return;
        downloadBlob(new TextEncoder().encode(svg), `${state.activeRecipe}.cut-list.svg`, 'image/svg+xml');
        showToast(`Downloaded ${state.activeRecipe}.cut-list.svg`);
      };
      const dlNest = body.querySelector('#dlNestSvg');
      if (dlNest) dlNest.onclick = () => {
        const svg = getSheetNestSVG();
        if (!svg) return;
        downloadBlob(new TextEncoder().encode(svg), `${state.activeRecipe}.sheet-nest.svg`, 'image/svg+xml');
        showToast(`Downloaded ${state.activeRecipe}.sheet-nest.svg`);
      };
    } else {
      const text = JSON.stringify(serializeStudioReport(r), null, 2);
      body.innerHTML = `<button type="button" class="btn sec-b" id="copyJson" style="width:100%;margin-bottom:7px">Copy Agent JSON</button><pre class="json">${esc(text)}</pre>`;
      body.querySelector('#copyJson').onclick = () => {
        navigator.clipboard?.writeText(text);
        showToast('Copied Agent JSON');
      };
    }
  }

  function renderSliders(metaObj) {
    const box = document.getElementById('sliderBox');
    box.innerHTML = '';
    const sliders = metaObj?.sliders || [];
    for (const s of sliders) {
      const row = document.createElement('div');
      row.className = 'slider-row';
      const val = state.params[s.key] ?? s.min ?? 0;
      row.innerHTML = `<div class="slider-lbl"><span>${esc(s.label)}</span><span id="sv_${esc(s.key)}">${val}</span></div><input type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${val}">`;
      const inp = row.querySelector('input');
      inp.oninput = () => {
        state.params[s.key] = Number(inp.value);
        row.querySelector(`#sv_${s.key}`).textContent = inp.value;
        runActiveCode();
      };
      box.appendChild(row);
    }
  }

  async function runActiveCode(resetCam = false, overrideParams = null, applyDefaultMode = false, previous = null) {
    const errEl = document.getElementById('codeErr');
    errEl.style.display = 'none';
    const src = document.getElementById('codeBox').value;
    const t0 = performance.now();
    try {
      const compiled = await forge.compileCodemodeScript(src, forge, overrideParams || state.params);
      const parsedMeta = compiled.meta;

      if (parsedMeta) {
        if (parsedMeta.title) document.getElementById('hudTitle').textContent = parsedMeta.title;
        if (parsedMeta.subtitle) document.getElementById('hudSub').textContent = parsedMeta.subtitle;
        if (parsedMeta.defaults && typeof parsedMeta.defaults === 'object') {
          if (overrideParams && typeof overrideParams === 'object') {
            state.params = { ...parsedMeta.defaults, ...overrideParams };
          } else if (!state.lastMetaDefaults) {
            state.params = { ...parsedMeta.defaults };
          } else {
            const nextParams = { ...state.params };
            for (const [k, v] of Object.entries(parsedMeta.defaults)) {
              if (!(k in state.lastMetaDefaults) || state.lastMetaDefaults[k] !== v) {
                nextParams[k] = v;
              }
            }
            for (const k of Object.keys(nextParams)) {
              if (!(k in parsedMeta.defaults)) delete nextParams[k];
            }
            state.params = nextParams;
          }
          state.lastMetaDefaults = { ...parsedMeta.defaults };
        } else if (overrideParams && typeof overrideParams === 'object') {
          state.params = { ...overrideParams };
        } else if (!state.lastMetaDefaults) {
          state.params = {};
        }
        const slidersJson = JSON.stringify(parsedMeta.sliders || []);
        if (slidersJson !== state.lastMetaSlidersJson) {
          state.lastMetaSlidersJson = slidersJson;
          renderSliders(parsedMeta);
        } else {
          // Keep displayed slider numeric values synced if defaults changed in code.
          for (const s of (parsedMeta.sliders || [])) {
            const lbl = document.getElementById(`sv_${s.key}`);
            if (lbl && state.params[s.key] !== undefined) {
              lbl.textContent = state.params[s.key];
              const inp = lbl.closest('.slider-row')?.querySelector('input');
              if (inp) inp.value = state.params[s.key];
            }
          }
        }
      } else if (overrideParams && typeof overrideParams === 'object') {
        state.params = { ...overrideParams };
      } else if (!state.lastMetaDefaults) {
        state.params = {};
        state.lastMetaSlidersJson = '[]';
        renderSliders({ sliders: [] });
      }

      const res = typeof compiled.build === 'function'
        ? await compiled.build(forge, state.params)
        : compiled.directResult;
      if (!res || typeof res !== 'object') {
        throw new Error('Codemode script did not return a build report object.');
      }

      if (state.reviewGoals || !res.review) res.review = forge.buildReview(res, state.reviewGoals, previous);
      if (!parsedMeta?.title && res.title) {
        document.getElementById('hudTitle').textContent = res.title;
      }
      if (!parsedMeta?.subtitle && (!parsedMeta || parsedMeta.title)) {
        document.getElementById('hudSub').textContent = res.subtitle || (res.domain ? `${res.domain} · Codemode` : 'Codemode Build');
      }
      if (applyDefaultMode) {
        state.activeMode = parsedMeta?.defaultMode || res.defaultMode || 'pbr';
        state.activeRecipe = parsedMeta?.id || res.domain || 'custom_build';
        document.querySelectorAll('.rbtn').forEach((b) => b.classList.toggle('active', b.dataset.recipe === state.activeRecipe));
      }

      const ms = performance.now() - t0;
      state.res = res;
      state.lastRunMs = Number(ms.toFixed(1));
      state.lastMetrics = res.metrics || null;
      document.getElementById('runTime').textContent = `${state.lastRunMs} ms`;
      if (resetCam) {
        if (res.camera) state.cam = { ...res.camera, target: [...res.camera.target] };
        state.feaExag = computeDefaultFeaExag(res);
      }
      rebuildMesh();
      renderInspector();
      return { ok: Boolean(res.ok), error: null, runMs: state.lastRunMs, report: serializeStudioReport(res) };
    } catch (e) {
      const msg = e?.message || String(e);
      errEl.textContent = msg;
      errEl.style.display = 'block';
      state.consoleErrors.push(msg);
      return { ok: false, error: msg, runMs: Number((performance.now() - t0).toFixed(1)), report: null };
    }
  }

  async function selectRecipe(id, overrideMode = null) {
    const rec = recipeMap.get(id);
    if (!rec) return { ok: false, error: `Unknown recipe "${id}"` };
    state.activeRecipe = id;
    state.params = { ...rec.meta.defaults };
    state.reviewGoals = null;
    state.lastMetaDefaults = { ...rec.meta.defaults };
    state.lastMetaSlidersJson = JSON.stringify(rec.meta.sliders || []);
    state.activeMode = overrideMode || rec.meta.defaultMode || 'pbr';
    document.querySelectorAll('.rbtn').forEach((b) => b.classList.toggle('active', b.dataset.recipe === id));
    document.getElementById('hudTitle').textContent = rec.meta.title;
    document.getElementById('hudSub').textContent = rec.meta.subtitle;
    document.getElementById('codeBox').value = rec.source || `// Live Codemode build(forge, params)\nasync function build(forge, params) { return await presetBuild(forge, params); }`;
    renderSliders(rec.meta);
    return await runActiveCode(true);
  }

  function exportSTLBytes() {
    if (!state.res) return new Uint8Array(0);
    if (typeof state.res.toSTL === 'function') return state.res.toSTL();
    if (!state.res.exportParts?.length) return new Uint8Array(0);
    const merged = state.res.exportParts.length === 1 ? state.res.exportParts[0] : forge.Solid.merge(state.res.exportParts);
    return merged.toBinarySTL();
  }

  function export3MFBytes(opts) {
    if (!state.res) return new Uint8Array(0);
    if (typeof state.res.to3MF === 'function') return state.res.to3MF(opts);
    if (!state.res.exportParts?.length) return new Uint8Array(0);
    const arg = typeof opts === 'string'
      ? opts
      : (opts && typeof opts === 'object' ? { title: state.res.title || state.activeRecipe, ...opts } : (state.res.title || state.activeRecipe));
    return forge.export3MF(state.res.exportParts, arg);
  }

  function exportGLBBytes(opts = {}) {
    if (!state.res) return new Uint8Array(0);
    if (typeof state.res.toGLB === 'function') return state.res.toGLB(opts);
    return forge.exportGLB(state.res, opts);
  }

  function getSceneManifestObj(opts = {}) {
    if (!state.res) return null;
    if (typeof state.res.toSceneManifest === 'function') return state.res.toSceneManifest(opts);
    return forge.buildSceneManifest(state.res, opts);
  }

  function getBlueprintSVG(opts = {}) {
    if (!state.res) return '';
    if (typeof state.res.toBlueprintSVG === 'function') return state.res.toBlueprintSVG(opts);
    return forge.renderBlueprintSVG(state.res, opts);
  }

  function getBlueprintPNG(opts = {}) {
    if (!state.res) return new Uint8Array(0);
    if (typeof state.res.toBlueprintPNG === 'function') return state.res.toBlueprintPNG(opts);
    return forge.renderBlueprintPNG(state.res, opts);
  }

  function getSheetNestSVG(opts = {}) {
    if (!state.res) return '';
    if (typeof state.res.toSheetNestSVG === 'function') return state.res.toSheetNestSVG(opts);
    if (state.res.sheetNest) return forge.renderSheetNestSVG(state.res.sheetNest, opts);
    return '';
  }

  function getCutListSVG(opts = {}) {
    if (!state.res) return '';
    if (typeof state.res.toCutListSVG === 'function') return state.res.toCutListSVG(opts);
    if (state.res.cutList) return forge.renderCutListSVG(state.res, opts);
    return '';
  }

  function exportDXFText(opts = {}) {
    if (!state.res) return '';
    if (typeof state.res.toDXF === 'function') return state.res.toDXF(opts);
    if (state.res.sheetNest) return forge.exportDXF(state.res.sheetNest, opts);
    return '';
  }

  document.querySelectorAll('.mbtn').forEach((b) => {
    b.onclick = () => {
      state.activeMode = b.dataset.mode;
      rebuildMesh();
    };
  });
  document.querySelectorAll('.cam-btn').forEach((b) => {
    b.onclick = () => {
      const preset = b.dataset.cam;
      if (preset === 'reset') { resetCameraToActive(); showToast('Camera reset'); return; }
      const baseDist = state.res?.camera?.dist || state.cam.dist || 350;
      const baseTarget = state.res?.camera?.target ? [...state.res.camera.target] : [...state.cam.target];
      if (preset === 'iso') state.cam = { yaw: 0.65, pitch: 0.42, dist: baseDist, target: baseTarget };
      else if (preset === 'front') state.cam = { yaw: 1.5708, pitch: 0.04, dist: baseDist, target: baseTarget };
      else if (preset === 'top') state.cam = { yaw: 1.5708, pitch: 1.44, dist: baseDist * 1.05, target: baseTarget };
      renderFrame();
    };
  });
  const tabEls = [...document.querySelectorAll('.tab')];
  tabEls.forEach((t, idx) => {
    t.onclick = () => {
      state.activeTab = t.dataset.tab;
      renderInspector();
    };
    t.onkeydown = (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = tabEls[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabEls.length) % tabEls.length];
      next.focus();
      state.activeTab = next.dataset.tab;
      renderInspector();
    };
  });
  document.getElementById('runBtn').onclick = () => runActiveCode(false);
  const resetActiveRecipe = () => {
    const rec = recipeMap.get(state.activeRecipe);
    if (!rec) return;
    document.getElementById('codeBox').value = rec.source;
    state.params = { ...rec.meta.defaults };
    state.reviewGoals = null;
    state.lastMetaDefaults = { ...rec.meta.defaults };
    state.lastMetaSlidersJson = JSON.stringify(rec.meta.sliders || []);
    renderSliders(rec.meta);
    runActiveCode(true);
    showToast('Reset to recipe defaults');
  };
  document.getElementById('resetCodeBtn').onclick = resetActiveRecipe;
  document.getElementById('resetParamsBtn').onclick = () => {
    const rec = recipeMap.get(state.activeRecipe);
    if (!rec) return;
    state.params = { ...rec.meta.defaults };
    renderSliders(rec.meta);
    runActiveCode(false);
    showToast('Sliders reset');
  };
  const codeWrapEl = document.getElementById('codeWrap');
  const toggleCodeBtn = document.getElementById('toggleCodeBtn');
  toggleCodeBtn.onclick = () => {
    const collapsed = codeWrapEl.classList.toggle('collapsed');
    toggleCodeBtn.textContent = collapsed ? 'Expand' : 'Collapse';
    toggleCodeBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  };
  document.getElementById('dlStl').onclick = () => {
    const bytes = exportSTLBytes();
    if (!bytes.byteLength) return;
    downloadBlob(bytes, `${state.activeRecipe}.stl`, 'model/stl');
    showToast(`Downloaded ${state.activeRecipe}.stl`);
  };
  document.getElementById('dlSvg').onclick = () => {
    const svg = getBlueprintSVG();
    if (!svg) return;
    downloadBlob(new TextEncoder().encode(svg), `${state.activeRecipe}.blueprint.svg`, 'image/svg+xml');
    showToast(`Downloaded ${state.activeRecipe}.blueprint.svg`);
  };
  document.getElementById('dlDxf').onclick = () => {
    const dxf = exportDXFText();
    if (!dxf) { showToast('No 2D sheet cuts in this build'); return; }
    downloadBlob(new TextEncoder().encode(dxf), `${state.activeRecipe}.dxf`, 'application/dxf');
    showToast(`Downloaded ${state.activeRecipe}.dxf`);
  };
  document.getElementById('dl3mf').onclick = () => {
    const bytes = export3MFBytes();
    if (!bytes.byteLength) return;
    downloadBlob(bytes, `${state.activeRecipe}.3mf`, 'model/3mf');
    showToast(`Downloaded ${state.activeRecipe}.3mf`);
  };
  document.getElementById('dlShopMd').onclick = () => {
    if (!state.res) return;
    const md = state.res?.toShopMarkdown ? state.res.toShopMarkdown() : forge.renderShopMarkdown(state.res, state.res.spec || null);
    if (!md) return;
    downloadBlob(new TextEncoder().encode(md), 'README_SHOP.md', 'text/markdown');
    showToast('Downloaded README_SHOP.md');
  };
  document.getElementById('dlGlb').onclick = () => {
    const bytes = exportGLBBytes();
    if (!bytes.byteLength) return;
    downloadBlob(bytes, `${state.activeRecipe}.glb`, 'model/gltf-binary');
    showToast(`Downloaded ${state.activeRecipe}.glb`);
  };
  document.getElementById('dlPng').onclick = () => {
    const bytes = getBlueprintPNG();
    if (!bytes.byteLength) return;
    downloadBlob(bytes, `${state.activeRecipe}.blueprint.png`, 'image/png');
    showToast(`Downloaded ${state.activeRecipe}.blueprint.png`);
  };
  document.getElementById('dlManifest').onclick = () => {
    if (!state.res) return;
    const glb = exportGLBBytes();
    const manifest = getSceneManifestObj(glb.byteLength ? { glbBytes: glb } : {});
    if (!manifest) return;
    downloadBlob(new TextEncoder().encode(JSON.stringify(manifest, null, 2)), 'scene.manifest.json', 'application/json');
    showToast('Downloaded scene.manifest.json');
  };

  // Native Docs popover fallback for older browsers without Popover API
  const docsMenuEl = document.getElementById('docsMenu');
  const docsMenuBtn = document.getElementById('docsMenuBtn');
  if (docsMenuEl && docsMenuBtn) {
    if (Object.hasOwn(HTMLElement.prototype, 'popover')) {
      docsMenuEl.addEventListener('toggle', () => {
        docsMenuBtn.setAttribute('aria-expanded', docsMenuEl.matches(':popover-open') ? 'true' : 'false');
      });
    } else {
      docsMenuBtn.onclick = (e) => {
        e.stopPropagation();
        const open = docsMenuEl.classList.toggle(':popover-open');
        docsMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      };
      document.addEventListener('click', (e) => {
        if (!docsMenuEl.contains(e.target) && e.target !== docsMenuBtn) {
          docsMenuEl.classList.remove(':popover-open');
          docsMenuBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }
  }

  // Native AI Agent dialog
  const AGENT_SNIPPETS = {
    agy: 'agy mcp add blood-forge -- npx -y blood-forge mcp',
    claude: 'claude mcp add blood-forge -- npx -y blood-forge mcp',
    cursor: '{\n  "mcpServers": {\n    "blood-forge": {\n      "command": "npx",\n      "args": ["-y", "blood-forge", "mcp"]\n    }\n  }\n}',
    codex: '[mcp_servers.blood-forge]\ncommand = "npx"\nargs = ["-y", "blood-forge", "mcp"]',
    win_cmd: '{\n  "mcpServers": {\n    "blood-forge": {\n      "command": "cmd",\n      "args": ["/c", "npx", "-y", "blood-forge", "mcp"]\n    }\n  }\n}',
    remote: '{\n  "mcpServers": {\n    "blood-forge": {\n      "url": "https://blood-forge-mcp.cloud.run/mcp"\n    }\n  }\n}',
  };
  const agentDialog = document.getElementById('agentDialog');
  const agentHostSnippet = document.getElementById('agentHostSnippet');
  if (agentDialog && agentHostSnippet) {
    agentHostSnippet.textContent = AGENT_SNIPPETS.agy;
    document.getElementById('agentHelpBtn').onclick = () => {
      if (typeof agentDialog.showModal === 'function') agentDialog.showModal();
      else agentDialog.setAttribute('open', '');
    };
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e, dlg) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      agentDialog.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e, agentDialog); });
      agentDialog.addEventListener('pointerup', (e) => { if (pressedOutside && isOutside(e, agentDialog)) agentDialog.close(); });
    }
    agentDialog.querySelectorAll('#agentHostPills button[data-host]').forEach((btn) => {
      btn.onclick = () => {
        agentDialog.querySelectorAll('#agentHostPills button').forEach((b) => b.classList.toggle('active', b === btn));
        agentHostSnippet.textContent = AGENT_SNIPPETS[btn.dataset.host] || '';
      };
    });
    const copyWithMsg = async (txt, msg) => {
      try { await navigator.clipboard?.writeText(txt); showToast(msg); } catch { showToast('Copy unavailable — select text manually'); }
    };
    document.getElementById('copyInstallPromptBtn').onclick = () => copyWithMsg(document.getElementById('agentInstallPrompt').textContent, 'Copied install prompt');
    document.getElementById('copyHostSnippetBtn').onclick = () => copyWithMsg(agentHostSnippet.textContent, 'Copied MCP config');
    document.getElementById('copyBuildPromptBtn').onclick = () => {
      const rec = recipeMap.get(state.activeRecipe);
      const paramStr = Object.entries(state.params || {}).map(([k, v]) => `${k}=${v}`).join(', ');
      const prompt = `Using blood-forge, build and verify "${state.res?.title || rec?.meta?.title || state.activeRecipe}" (${paramStr || 'default parameters'}). Check interferences, FEA/DFM, and warnings until readyToShip is true, then export a full shop packet (--packet) to ./out.`;
      copyWithMsg(prompt, 'Copied build prompt');
    };
    const copySpecBtn = document.getElementById('copyBuildSpecBtn');
    copySpecBtn.onclick = () => {
      const spec = state.res?.spec || { kind: state.activeRecipe, params: state.params };
      copyWithMsg(JSON.stringify(spec, null, 2), state.res?.spec ? 'Copied spec JSON' : 'Copied parameter JSON');
    };
  }

  const api = {
    selectRecipe,
    async setCode(source, opts = {}) {
      state.reviewGoals = opts.goals ?? null;
      document.getElementById('codeBox').value = String(source ?? '');
      if (opts.resetMeta !== false) {
        state.lastMetaDefaults = null;
        state.lastMetaSlidersJson = '';
        state.params = opts.params && typeof opts.params === 'object' ? { ...opts.params } : {};
      }
      if (opts.mode) state.activeMode = opts.mode;
      return await runActiveCode(opts.resetCam !== false, opts.params || null, !opts.mode && opts.resetMeta !== false, opts.previousReview);
    },
    getCode() {
      return document.getElementById('codeBox').value;
    },
    setParam(k, v) {
      state.params[k] = v;
      const lbl = document.getElementById(`sv_${k}`);
      if (lbl) {
        lbl.textContent = v;
        const inp = lbl.closest('.slider-row')?.querySelector('input');
        if (inp) inp.value = v;
      }
      return runActiveCode(false);
    },
    setParams(patch = {}) {
      Object.assign(state.params, patch);
      for (const [k, v] of Object.entries(patch)) {
        const lbl = document.getElementById(`sv_${k}`);
        if (lbl) {
          lbl.textContent = v;
          const inp = lbl.closest('.slider-row')?.querySelector('input');
          if (inp) inp.value = v;
        }
      }
      return runActiveCode(false);
    },
    getReport() {
      return serializeStudioReport(state.res);
    },
    getBlueprintSVG,
    getBlueprintPNG,
    getSheetNestSVG,
    getCutListSVG,
    exportDXF: exportDXFText,
    nestPolygons: forge.nestPolygons,
    exportSTL: exportSTLBytes,
    export3MF: export3MFBytes,
    exportGLB: exportGLBBytes,
    getSceneManifest: getSceneManifestObj,
    async design(spec, opts = {}) {
      const code = forge.specToCodemode(spec);
      return await api.setCode(code, opts);
    },
    async patchDesign(patch, opts = {}) {
      const curSpec = state.res?.spec;
      if (!curSpec) return { ok: false, error: 'Active build was not created from a declarative spec.' };
      const next = forge.patchSpec(curSpec, patch || {});
      return await api.design(next, { goals: state.reviewGoals, ...opts, previousReview: state.res?.review });
    },
    async optimizeDesign(specOrNull, goalSpec = {}, opts = {}) {
      const target = specOrNull || state.res?.spec;
      if (!target) return { ok: false, error: 'Provide a declarative spec or run design() first.' };
      const previousReview = specOrNull ? null : state.res?.review;
      const goals = goalSpec.goals ?? goalSpec.constraints ?? previousReview?.goals;
      const opt = await forge.optimize(target, goals && !goalSpec.constraints ? { ...goalSpec, goals } : goalSpec);
      if (opt.bestSpec) {
        const res = await api.design(opt.bestSpec, { goals, ...opts, previousReview });
        return { ...res, optimization: { ok: opt.ok, metAllConstraints: opt.metAllConstraints, iterations: opt.iterations, elapsedMs: opt.elapsedMs, searchBudget: opt.searchBudget, searchFailures: opt.searchFailures, score: opt.score, explanation: opt.explanation, constraintChecks: opt.constraintChecks, bestSpec: opt.bestSpec, diffFromStart: opt.diffFromStart } };
      }
      return { ok: opt.ok, error: null, optimization: opt };
    },
    ejectCodemode() {
      return state.res?.toCodemode ? state.res.toCodemode() : api.getCode();
    },
    getShopMarkdown() {
      return state.res?.toShopMarkdown ? state.res.toShopMarkdown() : (state.res ? forge.renderShopMarkdown(state.res, state.res.spec || null) : '');
    },
    slice(opts = {}) {
      if (!state.res) return null;
      const sr = typeof state.res.slice === 'function' ? state.res.slice(opts) : forge.slice(state.res, opts);
      const { sliceLayer: _sl, toLayerSVG: _svg, toLayerPNG: _png, ...json } = sr;
      return json;
    },
    getSliceLayerSVG(opts = {}) {
      if (!state.res) return '';
      const sr = typeof state.res.slice === 'function' ? state.res.slice(opts) : forge.slice(state.res, opts);
      return sr.toLayerSVG({ title: state.res.title, ...opts });
    },
    getSliceLayerPNG(opts = {}) {
      if (!state.res) return new Uint8Array(0);
      const sr = typeof state.res.slice === 'function' ? state.res.slice(opts) : forge.slice(state.res, opts);
      return sr.toLayerPNG({ title: state.res.title, ...opts });
    },
    getVersions: () => forge.versions,
    getCatalog() {
      const sections = {};
      for (const [k, v] of Object.entries(forge.Catalog.sections)) {
        if (k !== 'customRect') sections[k] = v;
      }
      return {
        version: forge.version,
        versions: forge.versions,
        units: forge.Catalog.units || 'mm / N / MPa / kg',
        materials: forge.Catalog.materials,
        sections,
        welds: forge.Catalog.welds || {},
        bolts: forge.Catalog.bolts || {},
        fasteners: forge.Catalog.fasteners || {},
      };
    },
    listRecipes() {
      return recipes.map((r) => ({ id: r.meta.id, title: r.meta.title, domain: r.meta.domain, defaults: r.meta.defaults }));
    },
    setMode(m) { state.activeMode = m; rebuildMesh(); },
    setTab(t) { state.activeTab = t; renderInspector(); },
    setCamera(c) { Object.assign(state.cam, c); renderFrame(); },
    run() { return runActiveCode(false); },
    resetCode() {
      const rec = recipeMap.get(state.activeRecipe);
      if (!rec) return { ok: false, error: `No preset source for "${state.activeRecipe}"` };
      document.getElementById('codeBox').value = rec.source;
      state.params = { ...rec.meta.defaults };
      state.reviewGoals = null;
      state.lastMetaDefaults = { ...rec.meta.defaults };
      state.lastMetaSlidersJson = JSON.stringify(rec.meta.sliders || []);
      renderSliders(rec.meta);
      return runActiveCode(true);
    },
  };
  window.__BLOOD_FORGE_API__ = api;

  window.addEventListener('message', async (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object' || msg.source !== 'blood-forge-agent') return;
    const replyTarget = (ev.source && typeof ev.source.postMessage === 'function') ? ev.source : window;
    const { id, action, payload } = msg;
    try {
      let data = null;
      if (action === 'selectRecipe') data = await api.selectRecipe(payload?.id, payload?.mode);
      else if (action === 'setCode') data = await api.setCode(payload?.source, payload?.opts || {});
      else if (action === 'design') data = await api.design(payload?.spec || payload, payload?.opts || {});
      else if (action === 'patchDesign') data = await api.patchDesign(payload?.patch || payload, payload?.opts || {});
      else if (action === 'optimizeDesign') data = await api.optimizeDesign(payload?.spec || null, payload?.goalSpec || payload, payload?.opts || {});
      else if (action === 'ejectCodemode') data = api.ejectCodemode();
      else if (action === 'getShopMarkdown') data = api.getShopMarkdown();
      else if (action === 'slice') data = api.slice(payload || {});
      else if (action === 'getSliceLayerSVG') data = api.getSliceLayerSVG(payload || {});
      else if (action === 'getSliceLayerPNG') data = Array.from(api.getSliceLayerPNG(payload || {}));
      else if (action === 'getCode') data = api.getCode();
      else if (action === 'setParam') data = await api.setParam(payload?.key, payload?.value);
      else if (action === 'setParams') data = await api.setParams(payload || {});
      else if (action === 'getReport') data = api.getReport();
      else if (action === 'getBlueprintSVG') data = api.getBlueprintSVG(payload || {});
      else if (action === 'getBlueprintPNG') data = Array.from(api.getBlueprintPNG(payload || {}));
      else if (action === 'getSheetNestSVG') data = api.getSheetNestSVG(payload || {});
      else if (action === 'getCutListSVG') data = api.getCutListSVG(payload || {});
      else if (action === 'exportDXF') data = api.exportDXF(payload || {});
      else if (action === 'nestPolygons') data = api.nestPolygons(payload?.items || [], payload?.sheetW, payload?.sheetH, payload?.opts || {});
      else if (action === 'exportSTL') data = Array.from(api.exportSTL());
      else if (action === 'export3MF') data = Array.from(api.export3MF(payload?.opts || payload));
      else if (action === 'exportGLB') data = Array.from(api.exportGLB(payload?.opts || payload));
      else if (action === 'getSceneManifest') data = api.getSceneManifest(payload?.opts || payload);
      else if (action === 'getVersions') data = api.getVersions();
      else if (action === 'getCatalog') data = api.getCatalog();
      else if (action === 'listRecipes') data = api.listRecipes();
      else if (action === 'setMode') { api.setMode(payload?.mode); data = { mode: state.activeMode }; }
      else if (action === 'setTab') { api.setTab(payload?.tab); data = { tab: state.activeTab }; }
      else if (action === 'setCamera') { api.setCamera(payload || {}); data = { cam: state.cam }; }
      else if (action === 'run') data = await api.run();
      else if (action === 'resetCode') data = await api.resetCode();
      else throw new Error(`Unknown agent RPC action "${action}"`);
      replyTarget.postMessage({ source: 'blood-forge-studio', id, ok: true, data, error: null }, '*');
    } catch (err) {
      replyTarget.postMessage({ source: 'blood-forge-studio', id, ok: false, data: null, error: String(err?.message || err) }, '*');
    }
  });

  let bootRecipeId = recipes[0].meta.id;
  let bootMode = null;
  if (typeof location !== 'undefined' && location.hash) {
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    const hRec = hashParams.get('recipe');
    const hMode = hashParams.get('mode');
    if (hRec && recipeMap.has(hRec)) bootRecipeId = hRec;
    if (hMode && ['pbr', 'section', 'overhang', 'mold_draft', 'fea'].includes(hMode)) bootMode = hMode;
  }
  await selectRecipe(bootRecipeId, bootMode);
}

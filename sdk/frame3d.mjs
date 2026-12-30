// Right-handed 3D coordinate frames, affine 4x4 matrix math, CAD workplane helpers,
// named connection ports, and 3D corner filleting for blood-forge.
// Zero-dependency ESM module; all private helpers/constants use the `_f3` prefix
// for pack_studio.mjs and Worker single-file concatenation safety.
//
// Matrix convention (row-major 16-float array, `m[row * 4 + col]`):
//   [ m[0],  m[1],  m[2],  m[3],     // x' = m[0]*x + m[1]*y + m[2]*z + m[3]
//     m[4],  m[5],  m[6],  m[7],     // y' = m[4]*x + m[5]*y + m[6]*z + m[7]
//     m[8],  m[9],  m[10], m[11],    // z' = m[8]*x + m[9]*y + m[10]*z + m[11]
//     m[12], m[13], m[14], m[15] ]   // [0, 0, 0, 1] for affine transforms
// Frame basis columns: col 0 = xAxis, col 1 = yAxis, col 2 = zAxis, col 3 = origin.
// Right-handed invariant: xAxis × yAxis = zAxis, |xAxis| = |yAxis| = |zAxis| = 1.

import { parseLengthMm } from './units.mjs';

const _f3Eps = 1e-12;
const _f3Deg2Rad = Math.PI / 180;
const _f3PortKinds = new Set(['pin', 'bolt_pattern', 'shaft', 'pipe', 'face', 'generic']);
const _f3FaceNormals = Object.freeze({
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  front: [0, 0, 1],
  back: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
});

function _f3Zero(n) {
  return n === 0 ? 0 : n;
}

function _f3Len(v, required = false) {
  if (v === undefined || v === null || v === '') {
    if (required) {
      throw new Error(`Expected a finite length value, got ${String(v)}.`);
    }
    return 0;
  }
  const input = typeof v === 'string'
    ? v.trim().replace(/^([+-]?\d+)-(\d+\s*\/\s*\d+)/, '$1 $2')
    : v;
  const out = parseLengthMm(input, NaN);
  if (!Number.isFinite(out)) {
    throw new Error(`Invalid length value: ${String(v)}.`);
  }
  return _f3Zero(out);
}

function _f3AngleDeg(deg, label = 'angle') {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) {
    throw new Error(`Invalid ${label} (expected finite degrees), got ${String(deg)}.`);
  }
  return deg;
}

function _f3IsVecLike(v) {
  return (Array.isArray(v) || ArrayBuffer.isView(v)) && v.length === 3;
}

function _f3NumVec3(v, label = 'vector') {
  if (!_f3IsVecLike(v)) {
    throw new Error(`Expected ${label} to be a 3-element array, got ${String(v)}.`);
  }
  const x = v[0];
  const y = v[1];
  const z = v[2];
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number'
      || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new Error(`Invalid ${label}: all 3 components must be finite numbers.`);
  }
  return [_f3Zero(x), _f3Zero(y), _f3Zero(z)];
}

function _f3PointVec3(v, label = 'point') {
  if (!_f3IsVecLike(v)) {
    throw new Error(`Expected ${label} to be a 3-element array, got ${String(v)}.`);
  }
  return [_f3Len(v[0], true), _f3Len(v[1], true), _f3Len(v[2], true)];
}

function _f3FreezeVec(v) {
  return Object.freeze([_f3Zero(v[0]), _f3Zero(v[1]), _f3Zero(v[2])]);
}

function _f3Dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function _f3Cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function _f3Mag(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

function _f3Add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function _f3Sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function _f3Scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function _f3Normalize(v, label = 'vector') {
  const arr = _f3NumVec3(v, label);
  const len = _f3Mag(arr);
  if (!(len > _f3Eps)) {
    throw new Error(`Cannot normalize zero-length ${label}.`);
  }
  return [_f3Zero(arr[0] / len), _f3Zero(arr[1] / len), _f3Zero(arr[2] / len)];
}

function _f3CheckMat4(m, label = 'mat4') {
  if (!(Array.isArray(m) || ArrayBuffer.isView(m)) || m.length !== 16) {
    throw new Error(`Expected ${label} to be a 16-element array.`);
  }
  for (let i = 0; i < 16; i++) {
    if (typeof m[i] !== 'number' || !Number.isFinite(m[i])) {
      throw new Error(`Invalid ${label}[${i}]: expected finite number.`);
    }
  }
}

function _f3BuildBasis(zRaw, xHintRaw = null) {
  const z = _f3Normalize(zRaw, 'normal');
  let x = null;
  if (xHintRaw !== null && xHintRaw !== undefined) {
    const xh = _f3NumVec3(xHintRaw, 'xHint');
    const proj = _f3Sub(xh, _f3Scale(z, _f3Dot(xh, z)));
    if (_f3Mag(proj) > 1e-6 * Math.max(1, _f3Mag(xh))) {
      x = _f3Normalize(proj, 'xAxis');
    }
  }
  if (x === null) {
    const ref = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : (z[0] >= 0 ? [0, 0, -1] : [0, 0, 1]);
    const proj = _f3Sub(ref, _f3Scale(z, _f3Dot(ref, z)));
    x = _f3Normalize(proj, 'xAxis');
  }
  const y = _f3Normalize(_f3Cross(z, x), 'yAxis');
  const xOrtho = _f3Normalize(_f3Cross(y, z), 'xAxis');
  return { xAxis: xOrtho, yAxis: y, zAxis: z };
}

function _f3CoerceFrame(frame, label = 'frame') {
  if (frame instanceof Frame3D) return frame;
  if (!frame || typeof frame !== 'object') {
    throw new Error(`Expected ${label} to be a Frame3D or plain frame object.`);
  }
  if (frame.origin !== undefined && frame.xAxis !== undefined && frame.yAxis !== undefined) {
    return new Frame3D(frame.origin, frame.xAxis, frame.yAxis, frame.zAxis ?? null);
  }
  if (frame.origin !== undefined && frame.normal !== undefined) {
    return Frame3D.fromOriginNormal(frame.origin, frame.normal, frame.xHint ?? null);
  }
  throw new Error(`Invalid ${label}: provide a Frame3D, { origin, xAxis, yAxis[, zAxis] }, or { origin, normal }.`);
}

function _f3MatFromColumns(x, y, z, o) {
  return [
    _f3Zero(x[0]), _f3Zero(y[0]), _f3Zero(z[0]), _f3Zero(o[0]),
    _f3Zero(x[1]), _f3Zero(y[1]), _f3Zero(z[1]), _f3Zero(o[1]),
    _f3Zero(x[2]), _f3Zero(y[2]), _f3Zero(z[2]), _f3Zero(o[2]),
    0, 0, 0, 1,
  ];
}

function _f3ClonePlain(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map((item) => _f3ClonePlain(item));
  if (ArrayBuffer.isView(obj)) return Array.from(obj);
  const out = {};
  for (const key of Object.keys(obj)) {
    out[key] = _f3ClonePlain(obj[key]);
  }
  return out;
}

function _f3SolidBboxDiag(solid) {
  if (!solid || !solid.verts || solid.verts.length < 3) {
    throw new Error('Solid has no vertices.');
  }
  const v = solid.verts;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    throw new Error('Solid vertices contain non-finite coordinates.');
  }
  return Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
}

function _f3TransformSolid(solid, m) {
  if (!solid || typeof solid !== 'object') {
    throw new Error('Expected a Solid instance.');
  }
  if (typeof solid.transform === 'function') {
    return solid.transform(m);
  }
  if (!solid.verts || !solid.tris) {
    throw new Error('Expected a Solid with transform(mat4) or verts/tris arrays.');
  }
  const srcV = solid.verts;
  const v = srcV instanceof Float64Array ? srcV.slice() : Float64Array.from(srcV);
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    v[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
    v[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    v[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  const srcT = solid.tris;
  const t = srcT instanceof Uint32Array ? srcT.slice() : Uint32Array.from(srcT);
  if (mat4Det3(m) < 0) {
    for (let i = 0; i < t.length; i += 3) {
      const tmp = t[i + 1];
      t[i + 1] = t[i + 2];
      t[i + 2] = tmp;
    }
  }
  return new solid.constructor(v, t, solid);
}

function _f3PortWithFrame(port, nextFrame) {
  const opts = {
    kind: port.kind,
    meta: port.meta,
  };
  if (port.dia !== undefined) opts.dia = port.dia;
  if (port.thread !== undefined) opts.thread = port.thread;
  if (port.clearLen !== undefined) opts.clearLen = port.clearLen;
  return new Port(port.name, nextFrame, opts);
}

function _f3PushUniquePt(out, pt, tol = 1e-9) {
  if (out.length > 0) {
    const prev = out[out.length - 1];
    if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1], pt[2] - prev[2]) <= tol) {
      return;
    }
  }
  out.push([_f3Zero(pt[0]), _f3Zero(pt[1]), _f3Zero(pt[2])]);
}

// ---------------------------------------------------------------------------
// Row-major 4x4 affine matrix helpers
// ---------------------------------------------------------------------------

/**
 * Builds a row-major 4x4 affine matrix (`m[r*4+c]`) from a Frame3D or plain
 * `{ origin, xAxis, yAxis, zAxis }` object. Basis vectors occupy columns 0..2
 * and origin occupies column 3.
 * @param {Frame3D|{origin:number[],xAxis:number[],yAxis:number[],zAxis:number[]}} frame
 * @returns {number[]} 16-element row-major matrix
 */
export function mat4FromFrame(frame) {
  const f = _f3CoerceFrame(frame);
  return _f3MatFromColumns(f.xAxis, f.yAxis, f.zAxis, f.origin);
}

/**
 * Multiplies two row-major 4x4 matrices (`a * b`).
 * Applying the result to point `p` equals `mat4TransformPoint(a, mat4TransformPoint(b, p))`.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number[]} 16-element row-major matrix
 */
export function mat4Mul(a, b) {
  _f3CheckMat4(a, 'a');
  _f3CheckMat4(b, 'b');
  const out = new Array(16);
  for (let r = 0; r < 4; r++) {
    const r4 = r * 4;
    const a0 = a[r4], a1 = a[r4 + 1], a2 = a[r4 + 2], a3 = a[r4 + 3];
    for (let c = 0; c < 4; c++) {
      out[r4 + c] = _f3Zero(
        a0 * b[c] + a1 * b[4 + c] + a2 * b[8 + c] + a3 * b[12 + c],
      );
    }
  }
  return out;
}

/**
 * Determinant of the upper-left 3x3 submatrix of a row-major 4x4 matrix.
 * Positive values preserve right-handed orientation; negative values reflect.
 * @param {number[]} m
 * @returns {number}
 */
export function mat4Det3(m) {
  _f3CheckMat4(m, 'm');
  return _f3Zero(
    m[0] * (m[5] * m[10] - m[6] * m[9])
    - m[1] * (m[4] * m[10] - m[6] * m[8])
    + m[2] * (m[4] * m[9] - m[5] * m[8]),
  );
}

/**
 * Inverts a general affine row-major 4x4 matrix (row 3 must be `[0, 0, 0, 1]`).
 * Throws if the matrix is projective or singular.
 * @param {number[]} m
 * @returns {number[]} 16-element row-major inverse matrix
 */
export function mat4Invert(m) {
  _f3CheckMat4(m, 'm');
  if (Math.abs(m[12]) > 1e-9 || Math.abs(m[13]) > 1e-9
      || Math.abs(m[14]) > 1e-9 || Math.abs(m[15] - 1) > 1e-9) {
    throw new Error('mat4Invert requires an affine matrix with bottom row [0, 0, 0, 1].');
  }
  const c00 = m[5] * m[10] - m[6] * m[9];
  const c01 = m[6] * m[8] - m[4] * m[10];
  const c02 = m[4] * m[9] - m[5] * m[8];
  const det = m[0] * c00 + m[1] * c01 + m[2] * c02;
  const maxAbs = Math.max(
    Math.abs(m[0]), Math.abs(m[1]), Math.abs(m[2]),
    Math.abs(m[4]), Math.abs(m[5]), Math.abs(m[6]),
    Math.abs(m[8]), Math.abs(m[9]), Math.abs(m[10]),
  );
  const thresh = 1e-12 * maxAbs * maxAbs * maxAbs;
  if (!(maxAbs > 0) || !Number.isFinite(det) || Math.abs(det) <= thresh) {
    throw new Error('mat4Invert: matrix is singular and cannot be inverted.');
  }
  const invDet = 1 / det;
  const i00 = c00 * invDet;
  const i01 = (m[2] * m[9] - m[1] * m[10]) * invDet;
  const i02 = (m[1] * m[6] - m[2] * m[5]) * invDet;
  const i10 = c01 * invDet;
  const i11 = (m[0] * m[10] - m[2] * m[8]) * invDet;
  const i12 = (m[2] * m[4] - m[0] * m[6]) * invDet;
  const i20 = c02 * invDet;
  const i21 = (m[1] * m[8] - m[0] * m[9]) * invDet;
  const i22 = (m[0] * m[5] - m[1] * m[4]) * invDet;
  const tx = m[3], ty = m[7], tz = m[11];
  return [
    _f3Zero(i00), _f3Zero(i01), _f3Zero(i02), _f3Zero(-(i00 * tx + i01 * ty + i02 * tz)),
    _f3Zero(i10), _f3Zero(i11), _f3Zero(i12), _f3Zero(-(i10 * tx + i11 * ty + i12 * tz)),
    _f3Zero(i20), _f3Zero(i21), _f3Zero(i22), _f3Zero(-(i20 * tx + i21 * ty + i22 * tz)),
    0, 0, 0, 1,
  ];
}

/**
 * Transforms a 3D point `[x, y, z]` (numbers in mm or unit strings) by row-major `m`.
 * `x' = m[0]*x + m[1]*y + m[2]*z + m[3]`, etc.
 * @param {number[]} m
 * @param {Array<number|string>} p
 * @returns {number[]} `[x', y', z']`
 */
export function mat4TransformPoint(m, p) {
  _f3CheckMat4(m, 'm');
  const pt = _f3PointVec3(p, 'point');
  return [
    _f3Zero(m[0] * pt[0] + m[1] * pt[1] + m[2] * pt[2] + m[3]),
    _f3Zero(m[4] * pt[0] + m[5] * pt[1] + m[6] * pt[2] + m[7]),
    _f3Zero(m[8] * pt[0] + m[9] * pt[1] + m[10] * pt[2] + m[11]),
  ];
}

/**
 * Transforms a 3D direction vector `[x, y, z]` by the upper-left 3x3 of row-major `m`
 * (ignoring translation column `m[3], m[7], m[11]`).
 * @param {number[]} m
 * @param {number[]} d
 * @returns {number[]} `[x', y', z']`
 */
export function mat4TransformDir(m, d) {
  _f3CheckMat4(m, 'm');
  const dir = _f3NumVec3(d, 'direction');
  return [
    _f3Zero(m[0] * dir[0] + m[1] * dir[1] + m[2] * dir[2]),
    _f3Zero(m[4] * dir[0] + m[5] * dir[1] + m[6] * dir[2]),
    _f3Zero(m[8] * dir[0] + m[9] * dir[1] + m[10] * dir[2]),
  ];
}

/**
 * Builds a row-major 4x4 translation matrix. Arguments accept mm numbers or unit strings.
 * @param {number|string} [tx=0]
 * @param {number|string} [ty=0]
 * @param {number|string} [tz=0]
 * @returns {number[]} 16-element row-major matrix
 */
export function mat4Translation(tx = 0, ty = 0, tz = 0) {
  return [
    1, 0, 0, _f3Len(tx),
    0, 1, 0, _f3Len(ty),
    0, 0, 1, _f3Len(tz),
    0, 0, 0, 1,
  ];
}

/**
 * Builds a row-major 4x4 rotation matrix for a right-handed rotation of `deg` degrees
 * around `axis` (Rodrigues' formula).
 * @param {number[]} axis
 * @param {number} deg
 * @returns {number[]} 16-element row-major matrix
 */
export function mat4RotationAxisAngle(axis, deg) {
  const u = _f3Normalize(axis, 'axis');
  const rad = _f3AngleDeg(deg, 'deg') * _f3Deg2Rad;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const t = 1 - c;
  const x = u[0], y = u[1], z = u[2];
  return [
    _f3Zero(t * x * x + c),     _f3Zero(t * x * y - s * z), _f3Zero(t * x * z + s * y), 0,
    _f3Zero(t * x * y + s * z), _f3Zero(t * y * y + c),     _f3Zero(t * y * z - s * x), 0,
    _f3Zero(t * x * z - s * y), _f3Zero(t * y * z + s * x), _f3Zero(t * z * z + c),     0,
    0, 0, 0, 1,
  ];
}

// ---------------------------------------------------------------------------
// Frame3D / Workplane
// ---------------------------------------------------------------------------

/**
 * Immutable right-handed orthonormal 3D coordinate frame / CAD workplane.
 * Strictly enforces unit-length axes and `xAxis × yAxis = zAxis`.
 */
export class Frame3D {
  constructor(origin = [0, 0, 0], xAxis = [1, 0, 0], yAxis = [0, 1, 0], zAxis = null) {
    const o = _f3PointVec3(origin, 'origin');
    const xRaw = _f3Normalize(xAxis, 'xAxis');
    const yIn = _f3Normalize(yAxis, 'yAxis');
    const yProj = _f3Sub(yIn, _f3Scale(xRaw, _f3Dot(yIn, xRaw)));
    if (_f3Mag(yProj) <= 1e-6) {
      throw new Error('Frame3D: xAxis and yAxis must not be collinear.');
    }
    if (zAxis !== null && zAxis !== undefined) {
      const zIn = _f3Normalize(zAxis, 'zAxis');
      if (Math.abs(_f3Dot(xRaw, yIn)) > 0.05
          || Math.abs(_f3Dot(xRaw, zIn)) > 0.05
          || Math.abs(_f3Dot(yIn, zIn)) > 0.05) {
        throw new Error('Frame3D: xAxis, yAxis, and zAxis must be mutually orthogonal.');
      }
      const crossXY = _f3Cross(xRaw, yIn);
      if (_f3Dot(crossXY, zIn) < 0.9) {
        throw new Error('Frame3D: basis must be right-handed (xAxis × yAxis = zAxis).');
      }
    }
    const y = _f3Normalize(yProj, 'yAxis');
    const z = _f3Normalize(_f3Cross(xRaw, y), 'zAxis');
    this.origin = _f3FreezeVec(o);
    this.xAxis = _f3FreezeVec(xRaw);
    this.yAxis = _f3FreezeVec(y);
    this.zAxis = _f3FreezeVec(z);
    Object.freeze(this);
  }

  /** World Y-up identity frame at `[0, 0, 0]`. */
  static world() {
    return new Frame3D([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
  }

  /** XY plane offset along `+Z`: `x=[1,0,0], y=[0,1,0], z=[0,0,1]`. */
  static XY(z = 0) {
    return new Frame3D([0, 0, _f3Len(z)], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
  }

  /**
   * Y-up XZ top plane offset along `+Y`, matching `CrossSection.extrude` directly:
   * `x=[1,0,0], y=[0,0,-1], z=[0,1,0]`.
   */
  static XZ(y = 0) {
    return new Frame3D([0, _f3Len(y), 0], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
  }

  /** YZ plane offset along `+X`: `x=[0,0,-1], y=[0,1,0], z=[1,0,0]`. */
  static YZ(x = 0) {
    return new Frame3D([_f3Len(x), 0, 0], [0, 0, -1], [0, 1, 0], [1, 0, 0]);
  }

  /** Constructs a right-handed frame from `origin`, `normal` (`zAxis`), and optional `xHint`. */
  static fromOriginNormal(origin, normal, xHint = null) {
    const o = _f3PointVec3(origin, 'origin');
    const basis = _f3BuildBasis(normal, xHint);
    return new Frame3D(o, basis.xAxis, basis.yAxis, basis.zAxis);
  }

  /**
   * Builds a frame centered on the extreme face of `solid` along `face`
   * (`'top'|'bottom'|'front'|'back'|'right'|'left'|'+x'|'-x'|'+y'|'-y'|'+z'|'-z'|[nx,ny,nz]`),
   * with `zAxis` pointing outward.
   */
  static fromFace(solid, face = 'top') {
    const diag = _f3SolidBboxDiag(solid);
    let normal;
    if (typeof face === 'string') {
      const key = face.trim().toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(_f3FaceNormals, key)) {
        throw new Error(
          `Unknown face "${face}". Use one of: ${Object.keys(_f3FaceNormals).join(', ')}, or [nx, ny, nz].`,
        );
      }
      normal = _f3FaceNormals[key];
    } else if (_f3IsVecLike(face)) {
      normal = _f3Normalize(face, 'face normal');
    } else {
      throw new Error(`Invalid face specifier "${String(face)}". Expected a face name or [nx, ny, nz].`);
    }
    const v = solid.verts;
    const nx = normal[0], ny = normal[1], nz = normal[2];
    let maxProj = -Infinity;
    for (let i = 0; i < v.length; i += 3) {
      const p = v[i] * nx + v[i + 1] * ny + v[i + 2] * nz;
      if (p > maxProj) maxProj = p;
    }
    const tol = Math.max(1e-3, 1e-4 * diag);
    const cutoff = maxProj - tol;
    let sx = 0, sy = 0, sz = 0, count = 0;
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      if (x * nx + y * ny + z * nz >= cutoff) {
        sx += x;
        sy += y;
        sz += z;
        count++;
      }
    }
    if (count === 0) {
      throw new Error('Frame3D.fromFace: failed to locate extreme face vertices.');
    }
    return Frame3D.fromOriginNormal([sx / count, sy / count, sz / count], normal);
  }

  /** Constructs a frame at `origin` whose `zAxis` points toward `target`. */
  static lookAt(origin, target, upHint = [0, 1, 0]) {
    const o = _f3PointVec3(origin, 'origin');
    const t = _f3PointVec3(target, 'target');
    const diff = _f3Sub(t, o);
    if (!(_f3Mag(diff) > _f3Eps)) {
      throw new Error('Frame3D.lookAt: origin and target must not coincide.');
    }
    const z = _f3Normalize(diff, 'lookAt direction');
    const up = _f3NumVec3(upHint, 'upHint');
    let xRaw = _f3Cross(up, z);
    if (_f3Mag(xRaw) <= 1e-6 * Math.max(1, _f3Mag(up))) {
      const altUp = Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [0, 0, -1];
      xRaw = _f3Cross(altUp, z);
    }
    const x = _f3Normalize(xRaw, 'xAxis');
    const y = _f3Normalize(_f3Cross(z, x), 'yAxis');
    return new Frame3D(o, x, y, z);
  }

  /** Extracts translation and right-handed orthonormalized basis from a row-major 4x4 matrix. */
  static fromMatrix4(m) {
    _f3CheckMat4(m, 'm');
    const det = mat4Det3(m);
    if (!(det > 1e-12)) {
      throw new Error('Frame3D.fromMatrix4: matrix must be non-singular and right-handed (det > 0).');
    }
    const origin = [m[3], m[7], m[11]];
    const x = _f3Normalize([m[0], m[4], m[8]], 'xAxis');
    const yRaw = _f3Normalize([m[1], m[5], m[9]], 'yAxis');
    const yProj = _f3Sub(yRaw, _f3Scale(x, _f3Dot(yRaw, x)));
    const y = _f3Normalize(yProj, 'yAxis');
    const z = _f3Normalize(_f3Cross(x, y), 'zAxis');
    return new Frame3D(origin, x, y, z);
  }

  /** Returns the row-major 4x4 affine transform matrix mapping local -> world. */
  toMatrix4() {
    return _f3MatFromColumns(this.xAxis, this.yAxis, this.zAxis, this.origin);
  }

  /** Returns `[ox, oy, oz, ux, uy, uz, vx, vy, vz, tx, ty, tz]` for `poly_loft_3d`. */
  toFlat12() {
    return [
      this.origin[0], this.origin[1], this.origin[2],
      this.xAxis[0], this.xAxis[1], this.xAxis[2],
      this.yAxis[0], this.yAxis[1], this.yAxis[2],
      this.zAxis[0], this.zAxis[1], this.zAxis[2],
    ];
  }

  /** Translates the frame origin in world coordinates. */
  translate(dx = 0, dy = 0, dz = 0) {
    const o = [
      this.origin[0] + _f3Len(dx),
      this.origin[1] + _f3Len(dy),
      this.origin[2] + _f3Len(dz),
    ];
    return new Frame3D(o, this.xAxis, this.yAxis, this.zAxis);
  }

  /** Translates the frame origin in local frame coordinates (`lx*xAxis + ly*yAxis + lz*zAxis`). */
  offset(lx = 0, ly = 0, lz = 0) {
    const sx = _f3Len(lx);
    const sy = _f3Len(ly);
    const sz = _f3Len(lz);
    const o = [
      this.origin[0] + sx * this.xAxis[0] + sy * this.yAxis[0] + sz * this.zAxis[0],
      this.origin[1] + sx * this.xAxis[1] + sy * this.yAxis[1] + sz * this.zAxis[1],
      this.origin[2] + sx * this.xAxis[2] + sy * this.yAxis[2] + sz * this.zAxis[2],
    ];
    return new Frame3D(o, this.xAxis, this.yAxis, this.zAxis);
  }

  /** Rotates frame axes around local `xAxis` by `deg` degrees (preserves origin). */
  rotateLocalX(deg) {
    return this.rotateAroundAxis(this.xAxis, deg);
  }

  /** Rotates frame axes around local `yAxis` by `deg` degrees (preserves origin). */
  rotateLocalY(deg) {
    return this.rotateAroundAxis(this.yAxis, deg);
  }

  /** Rotates frame axes around local `zAxis` by `deg` degrees (preserves origin). */
  rotateLocalZ(deg) {
    return this.rotateAroundAxis(this.zAxis, deg);
  }

  /** Rotates frame axes around a world-space `axis` by `deg` degrees (preserves origin). */
  rotateAroundAxis(axis, deg) {
    const r = mat4RotationAxisAngle(axis, deg);
    const x = _f3Normalize(mat4TransformDir(r, this.xAxis), 'xAxis');
    const y = _f3Normalize(mat4TransformDir(r, this.yAxis), 'yAxis');
    const z = _f3Normalize(_f3Cross(x, y), 'zAxis');
    return new Frame3D(this.origin, x, y, z);
  }

  /** Flips the frame by negating `yAxis` and `zAxis`, preserving `xAxis` and right-handedness. */
  flip() {
    return new Frame3D(
      this.origin,
      this.xAxis,
      _f3Scale(this.yAxis, -1),
      _f3Scale(this.zAxis, -1),
    );
  }

  /** Maps a local point `[x, y, z]` (mm or unit strings) to world coordinates. */
  pointToWorld(p) {
    return mat4TransformPoint(this.toMatrix4(), p);
  }

  /** Maps a world point `[x, y, z]` (mm or unit strings) into local frame coordinates. */
  pointToLocal(p) {
    const pt = _f3PointVec3(p, 'point');
    const d = _f3Sub(pt, this.origin);
    return [
      _f3Zero(_f3Dot(d, this.xAxis)),
      _f3Zero(_f3Dot(d, this.yAxis)),
      _f3Zero(_f3Dot(d, this.zAxis)),
    ];
  }

  /** Maps a local direction vector to world coordinates (no translation). */
  dirToWorld(d) {
    return mat4TransformDir(this.toMatrix4(), d);
  }

  /** Maps a world direction vector into local frame coordinates (no translation). */
  dirToLocal(d) {
    const dir = _f3NumVec3(d, 'direction');
    return [
      _f3Zero(_f3Dot(dir, this.xAxis)),
      _f3Zero(_f3Dot(dir, this.yAxis)),
      _f3Zero(_f3Dot(dir, this.zAxis)),
    ];
  }

  /** Evaluates `childFrame` relative to `this` frame. */
  compose(childFrame) {
    const child = _f3CoerceFrame(childFrame, 'childFrame');
    return Frame3D.fromMatrix4(mat4Mul(this.toMatrix4(), child.toMatrix4()));
  }

  /** Returns the inverse frame transforming world coordinates into `this` frame. */
  inverse() {
    return Frame3D.fromMatrix4(mat4Invert(this.toMatrix4()));
  }

  /**
   * Returns the row-major 4x4 matrix mapping geometry authored in `this` frame
   * onto `targetFrame`: `target.toMatrix4() * invert(this.toMatrix4())`.
   */
  transformTo(targetFrame) {
    const target = _f3CoerceFrame(targetFrame, 'targetFrame');
    return mat4Mul(target.toMatrix4(), mat4Invert(this.toMatrix4()));
  }

  /** Returns a plain JSON-serializable snapshot `{ origin, xAxis, yAxis, zAxis }`. */
  toJSON() {
    return {
      origin: [this.origin[0], this.origin[1], this.origin[2]],
      xAxis: [this.xAxis[0], this.xAxis[1], this.xAxis[2]],
      yAxis: [this.yAxis[0], this.yAxis[1], this.yAxis[2]],
      zAxis: [this.zAxis[0], this.zAxis[1], this.zAxis[2]],
    };
  }

  /** Places a Y-up `Solid` directly into this frame using `solid.transform(m)` (with vertex fallback). */
  place(solid) {
    return _f3TransformSolid(solid, this.toMatrix4());
  }

  /**
   * Extrudes a 2D `CrossSection` along `+zAxis` (or `-zAxis` if `height < 0`).
   * Maps 2D `(px, py)` onto `(xAxis, yAxis)` and `CrossSection.extrude`'s `+Y` onto `zAxis`
   * via the right-handed matrix `[xAxis, zAxis, -yAxis, startOrigin]`.
   */
  extrude(cs, height, opts = {}) {
    if (!cs || typeof cs.extrude !== 'function') {
      throw new Error('Frame3D.extrude requires a CrossSection with an extrude() method.');
    }
    const h = _f3Len(height, true);
    if (!(Math.abs(h) > _f3Eps)) {
      throw new Error(`Frame3D.extrude height must be non-zero (got ${String(height)}).`);
    }
    const raw = cs.extrude(Math.abs(h), opts);
    const startOrigin = h >= 0 ? this.origin : _f3Add(this.origin, _f3Scale(this.zAxis, h));
    const mat = _f3MatFromColumns(this.xAxis, this.zAxis, _f3Scale(this.yAxis, -1), startOrigin);
    const placed = _f3TransformSolid(raw, mat);
    if (opts && opts.meta && typeof placed.withMeta === 'function') {
      return placed.withMeta(opts.meta);
    }
    return placed;
  }

  /** Revolves a 2D `CrossSection` around local Y and places the resulting solid in this frame. */
  revolve(cs, segs = 32, deg = 360, opts = {}) {
    if (!cs || typeof cs.revolve !== 'function') {
      throw new Error('Frame3D.revolve requires a CrossSection with a revolve() method.');
    }
    const raw = cs.revolve(segs, deg);
    const placed = this.place(raw);
    if (opts && opts.meta && typeof placed.withMeta === 'function') {
      return placed.withMeta(opts.meta);
    }
    return placed;
  }

  /**
   * Drills a hole into `targetSolid` starting at `origin + overshoot*zAxis` and
   * cutting along `-zAxis` to depth `depth` (mm, unit string, or `'through'`).
   * Supports `opts.isDiameter`, `opts.segs`, `opts.overshoot`, `opts.teardrop`,
   * `opts.overhangDeg`, `opts.CrossSection`, and `opts.counterbore: { radius, depth }`.
   */
  drill(targetSolid, radiusOrDia, depth, opts = {}) {
    if (!targetSolid || typeof targetSolid.subtract !== 'function') {
      throw new Error('Frame3D.drill requires a Solid with a subtract() method.');
    }
    const rawDim = _f3Len(radiusOrDia, true);
    const r = opts.isDiameter ? rawDim * 0.5 : rawDim;
    if (!(r > _f3Eps)) {
      throw new Error(`Frame3D.drill radius must be > 0 (got ${String(radiusOrDia)}).`);
    }
    const overshoot = opts.overshoot !== undefined ? _f3Len(opts.overshoot, true) : 0.2;
    if (!(overshoot >= 0)) {
      throw new Error(`Frame3D.drill overshoot must be >= 0 (got ${String(opts.overshoot)}).`);
    }
    const segs = opts.segs || 24;
    let d;
    if (typeof depth === 'string' && depth.trim().toLowerCase() === 'through') {
      let diag;
      if (typeof targetSolid.bbox === 'function') {
        const bb = targetSolid.bbox();
        diag = bb && bb.size ? Math.hypot(bb.size[0], bb.size[1], bb.size[2]) : _f3SolidBboxDiag(targetSolid);
      } else {
        diag = _f3SolidBboxDiag(targetSolid);
      }
      d = diag + 2;
    } else {
      d = _f3Len(depth, true);
      if (!(d > _f3Eps)) {
        throw new Error(`Frame3D.drill depth must be > 0 or "through" (got ${String(depth)}).`);
      }
    }

    const totalLen = d + overshoot;
    const startOrigin = _f3Add(this.origin, _f3Scale(this.zAxis, overshoot));
    const negX = _f3Scale(this.xAxis, -1);
    const negY = _f3Scale(this.yAxis, -1);
    const negZ = _f3Scale(this.zAxis, -1);
    // Right-handed matrix mapping +Y (extrude/cylinder axis) -> -zAxis and 2D +py -> +yAxis.
    // det([-xAxis, -zAxis, -yAxis]) = +1.
    const holeMat = _f3MatFromColumns(negX, negZ, negY, startOrigin);

    const csCtor = opts.CrossSection || (typeof CrossSection === 'function' ? CrossSection : null);
    let cutter;
    if (opts.teardrop && csCtor && typeof csCtor.teardrop === 'function') {
      const profile = csCtor.teardrop(r, opts.overhangDeg ?? 45, segs);
      cutter = _f3TransformSolid(profile.extrude(totalLen), holeMat);
    } else {
      const cylFn = targetSolid.constructor && targetSolid.constructor.cylinder;
      if (typeof cylFn !== 'function') {
        throw new Error('Frame3D.drill requires targetSolid.constructor.cylinder().');
      }
      cutter = _f3TransformSolid(cylFn.call(targetSolid.constructor, totalLen, r, r, segs, false), holeMat);
    }

    let out = targetSolid.subtract(cutter);
    if (opts.counterbore && typeof opts.counterbore === 'object') {
      const cb = opts.counterbore;
      const cbRaw = cb.radius !== undefined ? _f3Len(cb.radius, true) : (cb.dia !== undefined ? _f3Len(cb.dia, true) * 0.5 : NaN);
      const cbR = cb.radius !== undefined && cb.isDiameter ? cbRaw * 0.5 : cbRaw;
      const cbDepth = _f3Len(cb.depth, true);
      if (!(cbR > _f3Eps) || !(cbDepth > _f3Eps)) {
        throw new Error('Frame3D.drill counterbore requires positive radius/dia and depth.');
      }
      const cylFn = targetSolid.constructor && targetSolid.constructor.cylinder;
      if (typeof cylFn !== 'function') {
        throw new Error('Frame3D.drill counterbore requires targetSolid.constructor.cylinder().');
      }
      const cbSegs = cb.segs || segs;
      const cbCutter = _f3TransformSolid(
        cylFn.call(targetSolid.constructor, cbDepth + overshoot, cbR, cbR, cbSegs, false),
        holeMat,
      );
      out = out.subtract(cbCutter);
    }
    if (opts.meta && typeof out.withMeta === 'function') {
      return out.withMeta(opts.meta);
    }
    return out;
  }

  /** Creates a named `Port` attached to this frame. */
  port(name, opts = {}) {
    return new Port(name, this, opts);
  }
}

export const Workplane = Frame3D;

// ---------------------------------------------------------------------------
// Port
// ---------------------------------------------------------------------------

/**
 * Immutable named mechanical/connection port anchored to a `Frame3D`.
 */
export class Port {
  constructor(name, frame, opts = {}) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('Port name must be a non-empty string.');
    }
    const kind = opts.kind ?? 'generic';
    if (!_f3PortKinds.has(kind)) {
      throw new Error(`Invalid Port kind "${String(kind)}". Valid kinds: ${Array.from(_f3PortKinds).join(', ')}.`);
    }
    this.name = name.trim();
    this.frame = _f3CoerceFrame(frame, 'Port frame');
    this.kind = kind;
    if (opts.dia !== undefined && opts.dia !== null && opts.dia !== '') {
      const dia = _f3Len(opts.dia, true);
      if (!(dia > 0)) {
        throw new Error(`Port dia must be > 0 (got ${String(opts.dia)}).`);
      }
      this.dia = dia;
    } else {
      this.dia = undefined;
    }
    this.thread = (opts.thread !== undefined && opts.thread !== null && opts.thread !== '')
      ? String(opts.thread).trim()
      : undefined;
    if (opts.clearLen !== undefined && opts.clearLen !== null && opts.clearLen !== '') {
      const clearLen = _f3Len(opts.clearLen, true);
      if (!(clearLen >= 0)) {
        throw new Error(`Port clearLen must be >= 0 (got ${String(opts.clearLen)}).`);
      }
      this.clearLen = clearLen;
    } else {
      this.clearLen = undefined;
    }
    this.meta = Object.freeze(_f3ClonePlain(opts.meta && typeof opts.meta === 'object' ? opts.meta : {}));
    Object.freeze(this);
  }

  get origin() { return this.frame.origin; }
  get xAxis() { return this.frame.xAxis; }
  get normal() { return this.frame.yAxis; }
  get axis() { return this.frame.zAxis; }

  /** Transforms this port by a row-major 4x4 affine matrix. */
  transform(mat4) {
    return _f3PortWithFrame(this, Frame3D.fromMatrix4(mat4Mul(mat4, this.frame.toMatrix4())));
  }

  /** Translates this port in world coordinates. */
  translate(dx = 0, dy = 0, dz = 0) {
    return _f3PortWithFrame(this, this.frame.translate(dx, dy, dz));
  }

  /** Rotates this port around its local X axis by `deg` degrees. */
  rotateX(deg) {
    return _f3PortWithFrame(this, this.frame.rotateLocalX(deg));
  }

  /** Rotates this port around its local Y axis by `deg` degrees. */
  rotateY(deg) {
    return _f3PortWithFrame(this, this.frame.rotateLocalY(deg));
  }

  /** Rotates this port around its local Z axis by `deg` degrees. */
  rotateZ(deg) {
    return _f3PortWithFrame(this, this.frame.rotateLocalZ(deg));
  }

  /** Returns a copy with flipped frame (`yAxis` and `zAxis` negated, `xAxis` preserved). */
  flipped() {
    return _f3PortWithFrame(this, this.frame.flip());
  }

  /** Returns a plain JSON-serializable snapshot of this port. */
  toJSON() {
    const out = {
      name: this.name,
      kind: this.kind,
      frame: this.frame.toJSON(),
    };
    if (this.dia !== undefined) out.dia = this.dia;
    if (this.thread !== undefined) out.thread = this.thread;
    if (this.clearLen !== undefined) out.clearLen = this.clearLen;
    if (Object.keys(this.meta).length > 0) out.meta = _f3ClonePlain(this.meta);
    return out;
  }
}

// ---------------------------------------------------------------------------
// 3D polyline corner filleting
// ---------------------------------------------------------------------------

/**
 * Rounds corners of a 3D polyline using circular arcs clamped to `0.48 * min(lenPrev, lenNext)`
 * so adjacent arcs never overlap or reverse. Returns `[[x, y, z], ...]` ready for sweep paths.
 * @param {Array<Array<number|string>>} points
 * @param {number|string|Array<number|string>} radius Scalar or per-vertex fillet radius
 * @param {number} [segs=8] Arc segments per rounded corner
 * @param {{closed?:boolean}} [opts={}]
 * @returns {number[][]}
 */
export function pathFillet3D(points, radius, segs = 8, opts = {}) {
  if (!Array.isArray(points)) {
    throw new Error('pathFillet3D: points must be an array of [x, y, z] coordinates.');
  }
  const closed = Boolean(opts && opts.closed);
  const nSegs = Math.max(1, Math.round(Number(segs) || 8));
  const isArrRadius = Array.isArray(radius);
  const scalarRadius = isArrRadius ? 0 : _f3Len(radius, false);
  if (!isArrRadius && scalarRadius < 0) {
    throw new Error(`pathFillet3D: radius must be >= 0 (got ${String(radius)}).`);
  }

  const pts = [];
  const radii = [];
  for (let i = 0; i < points.length; i++) {
    const p = _f3PointVec3(points[i], `points[${i}]`);
    const r = isArrRadius ? _f3Len(radius[i], false) : scalarRadius;
    if (r < 0) {
      throw new Error(`pathFillet3D: radius[${i}] must be >= 0 (got ${String(radius[i])}).`);
    }
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) <= 1e-9) {
        continue;
      }
    }
    pts.push(p);
    radii.push(r);
  }
  if (closed && pts.length > 1) {
    const first = pts[0];
    while (pts.length > 1) {
      const last = pts[pts.length - 1];
      if (Math.hypot(last[0] - first[0], last[1] - first[1], last[2] - first[2]) <= 1e-9) {
        pts.pop();
        radii.pop();
      } else {
        break;
      }
    }
  }

  const n = pts.length;
  if (n < 3) {
    return pts.map((p) => [p[0], p[1], p[2]]);
  }

  const out = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      _f3PushUniquePt(out, pts[i]);
      continue;
    }
    const pPrev = pts[(i - 1 + n) % n];
    const pCurr = pts[i];
    const pNext = pts[(i + 1) % n];
    const vIn = _f3Sub(pCurr, pPrev);
    const vOut = _f3Sub(pNext, pCurr);
    const lenPrev = _f3Mag(vIn);
    const lenNext = _f3Mag(vOut);
    const rReq = radii[i];
    if (lenPrev <= 1e-9 || lenNext <= 1e-9 || rReq <= 1e-9) {
      _f3PushUniquePt(out, pCurr);
      continue;
    }
    const uIn = _f3Scale(vIn, 1 / lenPrev);
    const uOut = _f3Scale(vOut, 1 / lenNext);
    const cosTurn = Math.max(-1, Math.min(1, _f3Dot(uIn, uOut)));
    const turnAngle = Math.acos(cosTurn);
    if (turnAngle < 1e-4 || Math.abs(Math.PI - turnAngle) < 1e-4) {
      _f3PushUniquePt(out, pCurr);
      continue;
    }
    const tanHalf = Math.tan(turnAngle * 0.5);
    const d = Math.min(rReq * tanHalf, 0.48 * Math.min(lenPrev, lenNext));
    const rEff = d / tanHalf;
    if (d <= 1e-9 || rEff <= 1e-9) {
      _f3PushUniquePt(out, pCurr);
      continue;
    }
    const tStart = _f3Sub(pCurr, _f3Scale(uIn, d));
    const tEnd = _f3Add(pCurr, _f3Scale(uOut, d));
    const bis = _f3Normalize(_f3Add(_f3Scale(uIn, -1), uOut), 'corner bisector');
    const center = _f3Add(pCurr, _f3Scale(bis, rEff / Math.cos(turnAngle * 0.5)));
    const e1 = _f3Normalize(_f3Sub(tStart, center), 'arc start radial');
    const e2 = _f3Normalize(_f3Sub(tEnd, center), 'arc end radial');
    const e2Proj = _f3Sub(e2, _f3Scale(e1, _f3Dot(e2, e1)));
    const e2Perp = _f3Normalize(e2Proj, 'arc tangent radial');

    for (let k = 0; k <= nSegs; k++) {
      const theta = (turnAngle * k) / nSegs;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      _f3PushUniquePt(out, [
        center[0] + rEff * (c * e1[0] + s * e2Perp[0]),
        center[1] + rEff * (c * e1[1] + s * e2Perp[1]),
        center[2] + rEff * (c * e1[2] + s * e2Perp[2]),
      ]);
    }
  }
  if (closed && out.length > 1) {
    const first = out[0];
    while (out.length > 1) {
      const last = out[out.length - 1];
      if (Math.hypot(last[0] - first[0], last[1] - first[1], last[2] - first[2]) <= 1e-9) {
        out.pop();
      } else {
        break;
      }
    }
  }
  return out;
}

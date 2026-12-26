// Codemode JS API wrapping the zero-import Blood `blood_stiff.wasm` 3D DSM FEA kernel
// + engineering materials & sections catalog (mm / N / MPa / kg/mm^3 units).
import { withArena } from './wasm_loader.mjs';
import { renderSheetNestSVG } from './sheet_nest.mjs';
import { exportDXF } from './export_dxf.mjs';

const NODAL_DIR = { FX: 0, FY: 1, FZ: 2, MX: 3, MY: 4, MZ: 5 };
const PT_DIR = { Fx: 0, Fy: 1, Fz: 2, Mx: 3, My: 4, Mz: 5, FX: 6, FY: 7, FZ: 8, MX: 9, MY: 10, MZ: 11 };
const DIST_DIR = { Fx: 0, Fy: 1, Fz: 2, FX: 3, FY: 4, FZ: 5 };

function rectTube(b, h, t) {
  const hollow = t > 0 && 2 * t < b && 2 * t < h;
  const bi = hollow ? b - 2 * t : 0;
  const hi = hollow ? h - 2 * t : 0;
  const a = b * h - bi * hi;
  const iz = (b * h ** 3 - bi * hi ** 3) / 12;
  const iy = (h * b ** 3 - hi * bi ** 3) / 12;
  const sz = iz / (h * 0.5);
  const sy = iy / (b * 0.5);
  // Bredt-Batho closed thin-wall torsion constant J for hollow box, else Saint-Venant solid rect.
  let j;
  if (t > 0 && bi > 0 && hi > 0) {
    const bm = b - t, hm = h - t;
    const am = bm * hm;
    j = (4 * am * am) / (2 * (bm + hm) / t);
  } else {
    const d1 = Math.max(b, h), d2 = Math.min(b, h);
    j = d1 * d2 ** 3 * (1 / 3 - 0.21 * (d2 / d1) * (1 - (d2 ** 4) / (12 * d1 ** 4)));
  }
  return { name: t > 0 ? `RHS ${b}x${h}x${t}` : `Solid ${b}x${h}`, b, h, t, a, iy, iz, j, sy, sz, ct: Math.max(b, h) * 0.5 };
}

export const Catalog = {
  materials: {
    // Units: E (MPa = N/mm^2), G (MPa), rho (kg/mm^3), fy (MPa)
    steel_a500b: { name: 'ASTM A500 Gr B Steel', e: 200000, g: 77200, rho: 7.85e-6, fy: 317, color: [0.36, 0.40, 0.46], metalness: 0.85, roughness: 0.34 },
    steel_a36: { name: 'ASTM A36 Steel', e: 200000, g: 77200, rho: 7.85e-6, fy: 250, color: [0.40, 0.43, 0.48], metalness: 0.82, roughness: 0.38 },
    al_6061_t6: { name: '6061-T6 Aluminum', e: 68900, g: 26000, rho: 2.70e-6, fy: 276, color: [0.76, 0.79, 0.82], metalness: 0.90, roughness: 0.25 },
    cedar_western_red: { name: 'Western Red Cedar', e: 7700, g: 550, rho: 0.37e-6, fy: 20.0, color: [0.66, 0.40, 0.24], metalness: 0.0, roughness: 0.78 },
    douglas_fir: { name: 'Douglas Fir (#2)', e: 11000, g: 700, rho: 0.53e-6, fy: 25.0, color: [0.76, 0.57, 0.35], metalness: 0.0, roughness: 0.72 },
    baltic_birch_ply: { name: 'Baltic Birch Plywood', e: 9500, g: 650, rho: 0.68e-6, fy: 28.0, color: [0.85, 0.74, 0.55], metalness: 0.0, roughness: 0.60 },
    pla: { name: 'PLA (3D Printed)', e: 3200, g: 1180, rho: 1.24e-6, fy: 45.0, color: [0.22, 0.60, 0.88], metalness: 0.0, roughness: 0.36 },
    petg: { name: 'PETG (3D Printed)', e: 2100, g: 760, rho: 1.27e-6, fy: 38.0, color: [0.16, 0.72, 0.58], metalness: 0.0, roughness: 0.30 },
    concrete_4000: { name: 'Cast Concrete (4000 psi)', e: 24800, g: 10300, rho: 2.35e-6, fy: 27.6, color: [0.69, 0.68, 0.64], metalness: 0.0, roughness: 0.88 },
    silicone_mold: { name: 'Mold Shell (Fiberglass/Silicone)', e: 8000, g: 3000, rho: 1.50e-6, fy: 50.0, color: [0.92, 0.44, 0.20], metalness: 0.0, roughness: 0.48 },
  },
  sections: {
    // Structural tubing (exact mm)
    rhs_2x3x0120: rectTube(50.8, 76.2, 3.05),
    shs_2x2x0120: rectTube(50.8, 50.8, 3.05),
    rhs_2x4x0120: rectTube(50.8, 101.6, 3.05),
    shs_1_5x1_5x0120: rectTube(38.1, 38.1, 3.05),
    // Dimensional lumber (actual dressed mm)
    lumber_1x4: rectTube(19.05, 88.9, 0),
    lumber_1x6: rectTube(19.05, 139.7, 0),
    lumber_2x4: rectTube(38.1, 88.9, 0),
    lumber_2x6: rectTube(38.1, 139.7, 0),
    lumber_4x4: rectTube(88.9, 88.9, 0),
    customRect: rectTube,
  },
};

export function createStiffApi(ex) {
  class FrameModel {
    constructor() {
      this.nodes = [];
      this.nodeMap = new Map();
      this.materials = [];
      this.matMap = new Map();
      this.sections = [];
      this.secMap = new Map();
      this.members = [];
      this.memberMap = new Map();
      this.nodalLoads = [];
      this.ptLoads = [];
      this.distLoads = [];
      this.cases = new Map([['Default', 0]]);
    }
    _caseId(name = 'Default') {
      if (!this.cases.has(name)) this.cases.set(name, this.cases.size);
      return this.cases.get(name);
    }
    addNode(name, x, y, z) {
      if (this.nodeMap.has(name)) {
        throw new Error(`Duplicate node "${name}". Choose a unique node ID.`);
      }
      const idx = this.nodes.length;
      this.nodes.push({ name, x, y, z, sup: [0, 0, 0, 0, 0, 0] });
      this.nodeMap.set(name, idx);
      return this;
    }
    defSupport(name, dx, dy, dz, rx = false, ry = false, rz = false) {
      const idx = this.nodeMap.get(name);
      if (idx === undefined) throw new Error(`Unknown node "${name}"`);
      this.nodes[idx].sup = [dx ? 1 : 0, dy ? 1 : 0, dz ? 1 : 0, rx ? 1 : 0, ry ? 1 : 0, rz ? 1 : 0];
      return this;
    }
    addMaterial(name, props) {
      const mat = typeof props === 'string' ? Catalog.materials[props] : props;
      if (!mat) {
        const valid = Object.keys(Catalog.materials).join(', ');
        throw new Error(`Unknown material "${props}". Valid materials: ${valid}`);
      }
      const idx = this.materials.length;
      this.materials.push({ name, e: mat.e, g: mat.g, rho: mat.rho ?? 0, fy: mat.fy ?? 0 });
      this.matMap.set(name, idx);
      return this;
    }
    setMaterial(name, props) {
      const idx = this.matMap.get(name);
      if (idx === undefined) throw new Error(`Unknown material alias "${name}". Call addMaterial('${name}', ...) first.`);
      const mat = typeof props === 'string' ? Catalog.materials[props] : props;
      if (!mat) {
        const valid = Object.keys(Catalog.materials).join(', ');
        throw new Error(`Unknown material "${props}". Valid materials: ${valid}`);
      }
      this.materials[idx] = { name, e: mat.e, g: mat.g, rho: mat.rho ?? 0, fy: mat.fy ?? 0 };
      return this;
    }
    addSection(name, props) {
      const sec = typeof props === 'string' ? Catalog.sections[props] : props;
      if (!sec || typeof sec !== 'object') {
        const valid = Object.keys(Catalog.sections).filter((k) => k !== 'customRect').join(', ');
        throw new Error(`Unknown section "${props}". Valid sections: ${valid} (or Catalog.sections.customRect(b, h, t))`);
      }
      const idx = this.sections.length;
      this.sections.push({
        name, a: sec.a, iy: sec.iy, iz: sec.iz, j: sec.j,
        sy: sec.sy ?? 1, sz: sec.sz ?? 1, ct: sec.ct ?? 1,
        b: sec.b ?? 0, h: sec.h ?? 0, t: sec.t ?? 0,
      });
      this.secMap.set(name, idx);
      return this;
    }
    setSection(name, props) {
      const idx = this.secMap.get(name);
      if (idx === undefined) throw new Error(`Unknown section alias "${name}". Call addSection('${name}', ...) first.`);
      const sec = typeof props === 'string' ? Catalog.sections[props] : props;
      if (!sec || typeof sec !== 'object') {
        const valid = Object.keys(Catalog.sections).filter((k) => k !== 'customRect').join(', ');
        throw new Error(`Unknown section "${props}". Valid sections: ${valid} (or Catalog.sections.customRect(b, h, t))`);
      }
      this.sections[idx] = {
        name, a: sec.a, iy: sec.iy, iz: sec.iz, j: sec.j,
        sy: sec.sy ?? 1, sz: sec.sz ?? 1, ct: sec.ct ?? 1,
        b: sec.b ?? 0, h: sec.h ?? 0, t: sec.t ?? 0,
      };
      return this;
    }
    addMember(name, niName, njName, matName, secName, rotationDeg = 0, releases = null) {
      if (this.memberMap.has(name)) {
        throw new Error(`Duplicate member "${name}". Choose a unique member ID.`);
      }
      const ni = this.nodeMap.get(niName);
      const nj = this.nodeMap.get(njName);
      const mi = this.matMap.get(matName);
      const si = this.secMap.get(secName);
      if (ni === undefined || nj === undefined || mi === undefined || si === undefined) {
        throw new Error(`Invalid member "${name}" refs (${niName}, ${njName}, ${matName}, ${secName})`);
      }
      if (releases && (!Array.isArray(releases) || releases.length !== 12)) {
        throw new Error(`Member "${name}" releases must be an array of 12 booleans (got length ${releases?.length}).`);
      }
      const rel = releases ? releases.map((v) => (v ? 1 : 0)) : new Array(12).fill(0);
      const idx = this.members.length;
      this.members.push({ name, niName, njName, ni, nj, matIdx: mi, secIdx: si, rotationDeg, releases: rel });
      this.memberMap.set(name, idx);
      return this;
    }
    setMemberSection(memberName, secName) {
      const mi = this.memberMap.get(memberName);
      if (mi === undefined) throw new Error(`Unknown member "${memberName}"`);
      const si = this.secMap.get(secName);
      if (si === undefined) throw new Error(`Unknown section alias "${secName}". Call addSection('${secName}', ...) first.`);
      this.members[mi].secIdx = si;
      return this;
    }
    defReleases(name, r) {
      const idx = this.memberMap.get(name);
      if (idx === undefined) throw new Error(`Unknown member "${name}"`);
      if (!Array.isArray(r) || r.length !== 12) {
        throw new Error(`defReleases("${name}", r) requires an array of 12 booleans (got length ${r?.length}).`);
      }
      this.members[idx].releases = r.map((v) => (v ? 1 : 0));
      return this;
    }
    addNodalLoad(nodeName, dir, mag, caseName = 'Default') {
      const ni = this.nodeMap.get(nodeName);
      const d = NODAL_DIR[dir];
      if (ni === undefined || d === undefined) throw new Error(`Invalid nodal load (${nodeName}, ${dir}). Valid dirs: ${Object.keys(NODAL_DIR).join(', ')}`);
      this.nodalLoads.push({ ni, dir: d, mag, caseId: this._caseId(caseName) });
      return this;
    }
    addMemberPtLoad(memName, dir, mag, x, caseName = 'Default') {
      const mi = this.memberMap.get(memName);
      const d = PT_DIR[dir];
      if (mi === undefined || d === undefined) throw new Error(`Invalid pt load (${memName}, ${dir}). Valid dirs: ${Object.keys(PT_DIR).join(', ')}`);
      this.ptLoads.push({ mi, dir: d, mag, x, caseId: this._caseId(caseName) });
      return this;
    }
    addMemberDistLoad(memName, dir, w1, w2, x1 = 0, x2 = null, caseName = 'Default') {
      const mi = this.memberMap.get(memName);
      const d = DIST_DIR[dir];
      if (mi === undefined || d === undefined) throw new Error(`Invalid dist load (${memName}, ${dir}). Valid dirs: ${Object.keys(DIST_DIR).join(', ')}`);
      const m = this.members[mi];
      const ni = this.nodes[m.ni], nj = this.nodes[m.nj];
      const L = Math.hypot(nj.x - ni.x, nj.y - ni.y, nj.z - ni.z);
      this.distLoads.push({ mi, dir: d, w1, w2, x1, x2: x2 === null ? L : x2, caseId: this._caseId(caseName) });
      return this;
    }
    solve(comboFactors = { Default: 1.0 }, nStations = 11) {
      const nn = this.nodes.length;
      const nm = this.members.length;
      if (nn < 2 || nm < 1) {
        return {
          ok: false, status: 'INVALID', statusCode: 2,
          diagnostic: {
            kind: 'INVALID_MODEL',
            hint: `Model needs at least 2 nodes and 1 member (found ${nn} nodes, ${nm} members).`,
          },
        };
      }
      const totalRestraints = this.nodes.reduce((acc, n) => acc + n.sup.reduce((a, b) => a + b, 0), 0);
      if (totalRestraints === 0) {
        return {
          ok: false, status: 'UNSTABLE', statusCode: 1,
          diagnostic: {
            kind: 'NO_SUPPORTS',
            node: this.nodes[0].name,
            dof: 'DX',
            hint: `No supports defined on any node. Call defSupport('${this.nodes[0].name}', true, true, true, ...) to restrain rigid-body motion.`,
          },
        };
      }
      const nodesArr = new Float64Array(nn * 9);
      this.nodes.forEach((n, i) => {
        nodesArr.set([n.x, n.y, n.z, ...n.sup], i * 9);
      });
      const matsArr = new Float64Array(this.materials.length * 4);
      this.materials.forEach((m, i) => matsArr.set([m.e, m.g, m.rho, m.fy], i * 4));
      const secsArr = new Float64Array(this.sections.length * 7);
      this.sections.forEach((s, i) => secsArr.set([s.a, s.iy, s.iz, s.j, s.sy, s.sz, s.ct], i * 7));
      const memsArr = new Float64Array(nm * 17);
      this.members.forEach((m, i) => {
        memsArr.set([m.ni, m.nj, m.matIdx, m.secIdx, m.rotationDeg, ...m.releases], i * 17);
      });
      const nlArr = new Float64Array(this.nodalLoads.length * 4);
      this.nodalLoads.forEach((l, i) => nlArr.set([l.ni, l.dir, l.mag, l.caseId], i * 4));
      const plArr = new Float64Array(this.ptLoads.length * 5);
      this.ptLoads.forEach((l, i) => plArr.set([l.mi, l.dir, l.mag, l.x, l.caseId], i * 5));
      const dlArr = new Float64Array(this.distLoads.length * 7);
      this.distLoads.forEach((l, i) => dlArr.set([l.mi, l.dir, l.w1, l.w2, l.x1, l.x2, l.caseId], i * 7));
      const facArr = new Float64Array(Math.max(1, this.cases.size));
      const solveWarnings = [];
      for (const [cname, factor] of Object.entries(comboFactors || {})) {
        if (factor !== 0 && !this.cases.has(cname)) {
          const defined = Array.from(this.cases.keys()).join(', ');
          solveWarnings.push(`Load combo references unknown load case "${cname}" (factor=${factor}). Defined cases: ${defined}.`);
        }
      }
      const loadedCaseIds = new Set([
        ...this.nodalLoads.map((l) => l.caseId),
        ...this.ptLoads.map((l) => l.caseId),
        ...this.distLoads.map((l) => l.caseId),
      ]);
      let activeLoadedFactorSum = 0;
      for (const [cname, cid] of this.cases.entries()) {
        const fac = comboFactors?.[cname] ?? 0;
        facArr[cid] = fac;
        if (loadedCaseIds.has(cid)) activeLoadedFactorSum += Math.abs(fac);
      }
      if (loadedCaseIds.size > 0 && activeLoadedFactorSum === 0) {
        const loadedNames = Array.from(this.cases.entries())
          .filter(([, cid]) => loadedCaseIds.has(cid))
          .map(([cname]) => cname)
          .join(', ');
        solveWarnings.push(`Model defines loads in case(s) [${loadedNames}], but active comboFactors apply 0 load. Check case names in solve(comboFactors).`);
      }

      return withArena(ex, (a) => {
        const nIn = a.f64In(nodesArr);
        const mIn = a.f64In(matsArr);
        const sIn = a.f64In(secsArr);
        const eIn = a.f64In(memsArr);
        const nlIn = a.f64In(nlArr);
        const plIn = a.f64In(plArr);
        const dlIn = a.f64In(dlArr);
        const fIn = a.f64In(facArr);
        const outD = a.f64Out(nn * 6);
        const outR = a.f64Out(nn * 6);
        const outF = a.f64Out(nm * 12);
        const outSt = a.f64Out(nm * nStations * 12);
        const outSum = a.f64Out(4);
        const status = ex.stiff_solve_frame(
          nIn.ptr, nIn.len, mIn.ptr, mIn.len, sIn.ptr, sIn.len, eIn.ptr, eIn.len,
          nlIn.ptr, nlIn.len, plIn.ptr, plIn.len, dlIn.ptr, dlIn.len, fIn.ptr, fIn.len,
          nStations >>> 0,
          outD.ptr, outD.len, outR.ptr, outR.len, outF.ptr, outF.len, outSt.ptr, outSt.len, outSum.ptr, outSum.len,
        ) >>> 0;
        const sum = outSum.read();
        if (status !== 0) {
          const failKind = Math.round(sum[0]);
          const failIdx = Math.round(sum[1]);
          const failDof = Math.round(sum[2]);
          const failVal = sum[3];
          const dofNames = ['DX', 'DY', 'DZ', 'RX', 'RY', 'RZ'];
          let diagnostic = { kind: status === 1 ? 'UNSTABLE' : 'INVALID', hint: 'Inspect supports, member connectivity, and section properties.' };
          if (failKind === 1) {
            const nodeName = this.nodes[failIdx]?.name ?? `#${failIdx}`;
            const dof = dofNames[failDof] ?? `#${failDof}`;
            diagnostic = {
              kind: 'SINGULAR_DOF',
              node: nodeName,
              dof,
              pivot: failVal,
              hint: `Node "${nodeName}" is unrestrained or part of a mechanism in ${dof} (pivot=${failVal.toExponential(2)}). Add support via defSupport('${nodeName}', ...) or brace connected members.`,
            };
          } else if (failKind === 2) {
            const memName = this.members[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'SINGULAR_MEMBER_RELEASE',
              member: memName,
              hint: `Member "${memName}" has unstable end releases (e.g., torsion or axial released at both ends).`,
            };
          } else if (failKind === 3) {
            const memName = this.members[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'ZERO_LENGTH_MEMBER',
              member: memName,
              hint: `Member "${memName}" connects coincident nodes (length ≈ 0).`,
            };
          } else if (failKind === 4) {
            const secName = this.sections[failIdx]?.name ?? `#${failIdx}`;
            diagnostic = {
              kind: 'DEGENERATE_SECTION',
              section: secName,
              hint: `Section "${secName}" has zero or non-positive A, Iy, Iz, or J. Use a valid Catalog section or customRect(b, h, t) with b>0, h>0.`,
            };
          }
          return { ok: false, status: status === 1 ? 'UNSTABLE' : 'INVALID', statusCode: status, diagnostic, warnings: solveWarnings };
        }
        const disp = outD.read();
        const rxn = outR.read();
        const endForces = outF.read();
        const stRaw = outSt.read();

        const nodeResults = {};
        this.nodes.forEach((n, i) => {
          const b = i * 6;
          nodeResults[n.name] = {
            disp: { DX: disp[b], DY: disp[b + 1], DZ: disp[b + 2], RX: disp[b + 3], RY: disp[b + 4], RZ: disp[b + 5] },
            rxn: { FX: rxn[b], FY: rxn[b + 1], FZ: rxn[b + 2], MX: rxn[b + 3], MY: rxn[b + 4], MZ: rxn[b + 5] },
          };
        });

        const memberResults = this.members.map((m, mi) => {
          const mat = this.materials[m.matIdx];
          const sec = this.sections[m.secIdx];
          const stations = [];
          let peakVm = 0;
          let peakDisp = 0;
          for (let k = 0; k < nStations; k++) {
            const ob = (mi * nStations + k) * 12;
            const vm = stRaw[ob + 11];
            const dmag = Math.hypot(stRaw[ob + 3], stRaw[ob + 4], stRaw[ob + 5]);
            if (vm > peakVm) peakVm = vm;
            if (dmag > peakDisp) peakDisp = dmag;
            stations.push({
              pos: [stRaw[ob], stRaw[ob + 1], stRaw[ob + 2]],
              disp: [stRaw[ob + 3], stRaw[ob + 4], stRaw[ob + 5]],
              axial: stRaw[ob + 6],
              vy: stRaw[ob + 7],
              vz: stRaw[ob + 8],
              my: stRaw[ob + 9],
              mz: stRaw[ob + 10],
              vmStress: vm,
              utilization: mat.fy > 0 ? vm / mat.fy : 0,
            });
          }
          const fb = mi * 12;
          return {
            name: m.name,
            ni: m.niName,
            nj: m.njName,
            section: sec.name,
            material: mat.name,
            fy: mat.fy,
            sectionDims: [sec.b, sec.h, sec.t],
            endForces: Array.from(endForces.slice(fb, fb + 12)),
            peakVmStress: peakVm,
            peakUtilization: mat.fy > 0 ? peakVm / mat.fy : 0,
            peakDisp,
            stations,
          };
        });

        const hotspots = [...memberResults]
          .sort((a, b) => b.peakUtilization - a.peakUtilization)
          .slice(0, 3)
          .map((m) => ({
            name: m.name,
            section: m.section,
            material: m.material,
            peakVmStress: Number(m.peakVmStress.toFixed(2)),
            safetyFactor: m.peakVmStress > 1e-9 && m.fy > 0 ? Number((m.fy / m.peakVmStress).toFixed(2)) : 999,
            peakUtilization: Number(m.peakUtilization.toFixed(3)),
            peakDisp: Number(m.peakDisp.toFixed(2)),
          }));

        return {
          ok: true,
          status: 'OK',
          statusCode: 0,
          warnings: solveWarnings,
          hotspots,
          summary: {
            maxDisp: sum[0],
            maxVmStress: sum[1],
            minSafetyFactor: sum[2],
            totalMassKg: sum[3],
          },
          nodes: nodeResults,
          members: memberResults,
        };
      });
    }
  }

  const optimizeCutList = (items, stockLen, kerf = 3.2) => {
    if (!(Number.isFinite(stockLen) && stockLen > 0)) {
      throw new Error(`optimizeCutList stockLen must be > 0 (got ${stockLen}).`);
    }
    if (!(Number.isFinite(kerf) && kerf >= 0)) {
      throw new Error(`optimizeCutList kerf must be >= 0 (got ${kerf}).`);
    }
    const lens = items.map((x, i) => {
      const len = typeof x === 'number' ? x : x.length;
      const lbl = typeof x === 'number' ? `Part ${i + 1}` : (x.label || `Part ${i + 1}`);
      if (!(Number.isFinite(len) && len > 0)) {
        throw new Error(`optimizeCutList item "${lbl}" has invalid length ${len} (must be > 0).`);
      }
      if (len > stockLen) {
        throw new Error(`optimizeCutList item "${lbl}" (length=${len} mm) exceeds stockLen=${stockLen} mm. Split the member or use longer stock.`);
      }
      return len;
    });
    if (lens.length === 0) {
      return { stockLen, kerf, sticksUsed: 0, totalStockLen: 0, totalUsedLen: 0, wastePct: 0, sticks: [] };
    }
    return withArena(ex, (a) => {
      const cIn = a.f64In(lens);
      const sticks = a.u32Out(lens.length);
      const sum = a.f64Out(4);
      const ok = ex.stiff_optimize_cutlist(cIn.ptr, cIn.len, stockLen, kerf, sticks.ptr, sticks.len, sum.ptr, sum.len) >>> 0;
      if (!ok) throw new Error('optimizeCutList failed (check cut lengths <= stockLen)');
      const sIdx = sticks.read();
      const s = sum.read();
      const numSticks = Math.round(s[0]);
      const packed = Array.from({ length: numSticks }, (_, i) => ({ stick: i + 1, stockLen, cuts: [], used: 0, kerfLoss: 0, rem: stockLen }));
      items.forEach((item, i) => {
        const entry = typeof item === 'number' ? { label: `Part ${i + 1}`, length: item, miterStart: 0, miterEnd: 0 } : item;
        const bin = packed[sIdx[i]];
        const kCost = bin.cuts.length === 0 ? 0 : kerf;
        bin.cuts.push(entry);
        bin.used += entry.length;
        bin.kerfLoss += kCost;
        bin.rem = Math.max(0, stockLen - bin.used - bin.kerfLoss);
      });
      return {
        stockLen,
        kerf,
        sticksUsed: numSticks,
        totalStockLen: s[1],
        totalUsedLen: s[2],
        wastePct: s[3],
        sticks: packed,
      };
    });
  };

  const analyzeTrailerBalance = (components, hitchX, axleX) => {
    if (!(Math.abs(axleX - hitchX) > 1e-6)) {
      throw new Error(`analyzeTrailerBalance requires distinct hitchX (${hitchX}) and axleX (${axleX}).`);
    }
    const masses = components.map((c) => c.massKg);
    const totalMass = masses.reduce((a, b) => a + b, 0);
    if (!(Number.isFinite(totalMass) && totalMass > 0)) {
      throw new Error(`analyzeTrailerBalance requires positive total mass (got ${totalMass}).`);
    }
    const xs = components.map((c) => c.x);
    return withArena(ex, (a) => {
      const mIn = a.f64In(masses);
      const xIn = a.f64In(xs);
      const sum = a.f64Out(6);
      const ok = ex.stiff_trailer_balance(mIn.ptr, mIn.len, xIn.ptr, xIn.len, hitchX, axleX, sum.ptr, sum.len) >>> 0;
      if (!ok) throw new Error('analyzeTrailerBalance failed');
      const s = sum.read();
      return {
        totalMassKg: s[0],
        cgX: s[1],
        hitchLoadKg: s[2],
        axleLoadKg: s[3],
        tongueWeightPct: s[4],
        inSafeBand: s[5] === 1,
        hitchX,
        axleX,
      };
    });
  };

  const nestSheets = (items, sheetW, sheetH, opts = {}) => {
    if (!(Number.isFinite(sheetW) && sheetW > 0 && Number.isFinite(sheetH) && sheetH > 0)) {
      throw new Error(`nestSheets requires positive sheetW and sheetH (got ${sheetW}, ${sheetH}).`);
    }
    const kerf = opts.kerf ?? 3.2;
    const margin = opts.margin ?? 5;
    const defaultAllowRotate = opts.allowRotate !== false;
    if (!(Number.isFinite(kerf) && kerf >= 0)) throw new Error(`nestSheets kerf must be >= 0 (got ${kerf}).`);
    if (!(Number.isFinite(margin) && margin >= 0)) throw new Error(`nestSheets margin must be >= 0 (got ${margin}).`);
    if (sheetW <= 2 * margin || sheetH <= 2 * margin) {
      throw new Error(`nestSheets usable sheet size must be positive after margin=${margin} (sheet=${sheetW}x${sheetH}).`);
    }

    const expanded = [];
    for (let i = 0; i < (items || []).length; i++) {
      const it = items[i];
      const w = Number(it.width ?? it.w);
      const h = Number(it.height ?? it.h);
      const lbl = it.label ?? it.name ?? `Part ${i + 1}`;
      const qty = Math.max(1, Math.round(it.qty ?? 1));
      const allowRot = it.allowRotate ?? defaultAllowRotate;
      if (!(Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0)) {
        throw new Error(`nestSheets item "${lbl}" requires positive width and height (got ${w}, ${h}).`);
      }
      const fitsNormal = w <= sheetW - 2 * margin + 1e-6 && h <= sheetH - 2 * margin + 1e-6;
      const fitsRot = allowRot && h <= sheetW - 2 * margin + 1e-6 && w <= sheetH - 2 * margin + 1e-6;
      if (!fitsNormal && !fitsRot) {
        throw new Error(`nestSheets item "${lbl}" (${w}x${h} mm) does not fit inside usable sheet ${sheetW - 2 * margin}x${sheetH - 2 * margin} mm.`);
      }
      for (let q = 0; q < qty; q++) {
        expanded.push({
          label: qty > 1 ? `${lbl} #${q + 1}` : lbl,
          origWidth: w,
          origHeight: h,
          allowRotate: Boolean(allowRot),
          material: it.material,
        });
      }
    }

    if (expanded.length === 0) {
      const emptyRes = {
        sheetW, sheetH, kerf, margin,
        sheetsUsed: 0, totalSheetAreaMm2: 0, totalPartsAreaMm2: 0, wastePct: 0,
        sheets: [],
        placements: [],
        toSVG(o = {}) { return renderSheetNestSVG(emptyRes, o); },
        toDXF(o = {}) { return exportDXF(emptyRes, o); },
      };
      return emptyRes;
    }

    const whArr = new Float64Array(expanded.length * 3);
    expanded.forEach((p, i) => {
      whArr[i * 3] = p.origWidth;
      whArr[i * 3 + 1] = p.origHeight;
      whArr[i * 3 + 2] = p.allowRotate ? 1 : 0;
    });

    return withArena(ex, (a) => {
      const inWh = a.f64In(whArr);
      const outPlaced = a.f64Out(expanded.length * 6);
      const outSum = a.f64Out(4);
      const ok = ex.stiff_nest_sheets_2d(inWh.ptr, inWh.len, sheetW, sheetH, kerf, margin, outPlaced.ptr, outPlaced.len, outSum.ptr, outSum.len) >>> 0;
      if (!ok) throw new Error('nestSheets failed (check part dimensions against usable sheet size).');
      const pl = outPlaced.read();
      const s = outSum.read();
      const sheetsUsed = Math.round(s[0]);
      const sheets = Array.from({ length: sheetsUsed }, (_, idx) => ({
        sheet: idx + 1,
        sheetW,
        sheetH,
        margin,
        kerf,
        usedAreaMm2: 0,
        wastePct: 0,
        placements: [],
      }));
      const placements = [];
      for (let i = 0; i < expanded.length; i++) {
        const b = i * 6;
        const sIdx = Math.round(pl[b]);
        const entry = {
          index: i,
          sheet: sIdx,
          label: expanded[i].label,
          material: expanded[i].material,
          x: pl[b + 1],
          y: pl[b + 2],
          width: pl[b + 3],
          height: pl[b + 4],
          rotated: pl[b + 5] > 0.5,
        };
        placements.push(entry);
        sheets[sIdx].placements.push(entry);
        sheets[sIdx].usedAreaMm2 += entry.width * entry.height;
      }
      const sheetArea = sheetW * sheetH;
      for (const sh of sheets) {
        sh.wastePct = sheetArea > 0 ? ((sheetArea - sh.usedAreaMm2) / sheetArea) * 100 : 0;
      }
      const result = {
        sheetW,
        sheetH,
        kerf,
        margin,
        sheetsUsed,
        totalSheetAreaMm2: s[1],
        totalPartsAreaMm2: s[2],
        wastePct: s[3],
        sheets,
        placements,
        toSVG(o = {}) { return renderSheetNestSVG(result, o); },
        toDXF(o = {}) { return exportDXF(result, o); },
      };
      return result;
    });
  };

  return {
    version: ex.stiff_version() >>> 0,
    Catalog,
    FrameModel,
    optimizeCutList,
    nestSheets,
    analyzeTrailerBalance,
  };
}

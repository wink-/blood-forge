// blood-forge codemode TypeScript declarations.
// Unified coordinate convention: right-handed Y-up (+Y vertical up), default recipe units: mm / N / MPa / kg.

export interface MaterialProps {
  name: string;
  e: number;
  g: number;
  rho: number;
  fy: number;
  color?: [number, number, number];
  metalness?: number;
  roughness?: number;
}

export interface SectionProps {
  name: string;
  b: number;
  h: number;
  t: number;
  a: number;
  iy: number;
  iz: number;
  j: number;
  sy: number;
  sz: number;
  ct: number;
}

export interface MeshReport {
  vertCount: number;
  triCount: number;
  edgeCount: number;
  openEdges: number;
  nonManifoldEdges: number;
  components: number;
  euler: number;
  genus: number;
  isManifold: boolean;
  volumeMm3: number;
  volumeCm3: number;
  volumeLiters: number;
  surfaceAreaMm2: number;
  centerOfMass: [number, number, number];
  bbox: { min: [number, number, number]; max: [number, number, number] };
}

export interface DfmReport {
  mode: 'overhang' | 'mold_draft';
  flaggedTris: number;
  flaggedAreaMm2: number;
  worstAngleDeg?: number;
  severeTris?: number;
  minFoundDeg?: number;
  undercutTris?: number;
  vertRisk: Float32Array;
}

export interface CrossSection {
  readonly xy: Float64Array;
  readonly offsets: Uint32Array;
  translate(tx: number, ty: number): CrossSection;
  rotate(deg: number): CrossSection;
  offset(delta: number, joinType?: 'miter' | 'round' | 'bevel', miterLimit?: number, arcSegs?: number): CrossSection;
  boolean(op: 'union' | 'difference' | 'intersection', other: CrossSection | number[][]): CrossSection;
  union(other: CrossSection | number[][]): CrossSection;
  subtract(other: CrossSection | number[][]): CrossSection;
  intersect(other: CrossSection | number[][]): CrossSection;
  extrude(height: number, opts?: { divisions?: number; twistDeg?: number; scaleX?: number; scaleY?: number }): Solid;
  revolve(segs?: number, deg?: number): Solid;
}

export interface Solid {
  readonly verts: Float64Array;
  readonly tris: Uint32Array;
  readonly name: string;
  readonly color: [number, number, number];
  readonly roughness: number;
  readonly metalness: number;
  readonly material: string;
  withMeta(meta: Partial<{ name: string; color: [number, number, number]; roughness: number; metalness: number; material: string }>): Solid;
  translate(tx: number, ty: number, tz: number): Solid;
  rotateX(deg: number): Solid;
  rotateY(deg: number): Solid;
  rotateZ(deg: number): Solid;
  scale(sx: number, sy?: number, sz?: number): Solid;
  validate(): MeshReport;
  analyzeOverhangs(maxOverhangDeg?: number, bedYTol?: number): DfmReport;
  analyzeMoldDraft(pullDir?: [number, number, number], minDraftDeg?: number): DfmReport;
  toBinarySTL(): Uint8Array;
}

export interface FrameSolveResult {
  ok: boolean;
  status: 'OK' | 'UNSTABLE' | 'INVALID';
  statusCode: number;
  summary?: { maxDisp: number; maxVmStress: number; minSafetyFactor: number; totalMassKg: number };
  nodes?: Record<string, {
    disp: { DX: number; DY: number; DZ: number; RX: number; RY: number; RZ: number };
    rxn: { FX: number; FY: number; FZ: number; MX: number; MY: number; MZ: number };
  }>;
  members?: Array<{
    name: string;
    ni: string;
    nj: string;
    section: string;
    material: string;
    fy: number;
    sectionDims: [number, number, number];
    endForces: number[];
    peakVmStress: number;
    peakUtilization: number;
    peakDisp: number;
    stations: Array<{
      pos: [number, number, number];
      disp: [number, number, number];
      axial: number;
      vy: number;
      vz: number;
      my: number;
      mz: number;
      vmStress: number;
      utilization: number;
    }>;
  }>;
}

export interface CutItem {
  label: string;
  length: number;
  miterStart?: number;
  miterEnd?: number;
  section?: string;
}

export interface CutListResult {
  stockLen: number;
  kerf: number;
  sticksUsed: number;
  totalStockLen: number;
  totalUsedLen: number;
  wastePct: number;
  sticks: Array<{
    stick: number;
    stockLen: number;
    cuts: CutItem[];
    used: number;
    kerfLoss: number;
    rem: number;
  }>;
}

export interface TrailerBalanceResult {
  totalMassKg: number;
  cgX: number;
  hitchLoadKg: number;
  axleLoadKg: number;
  tongueWeightPct: number;
  inSafeBand: boolean;
  hitchX: number;
  axleX: number;
}

export interface Forge {
  versions: { poly: number; stiff: number };
  earcut(coords: ArrayLike<number>, holes?: ArrayLike<number> | null, dim?: number): number[];
  deviation(coords: ArrayLike<number>, holes: ArrayLike<number> | null, dim: number, tris: ArrayLike<number>): number;
  CrossSection: {
    from(rings: number[][] | number[][][] | { xy: ArrayLike<number>; offsets: ArrayLike<number> }): CrossSection;
    rect(w: number, h: number, centered?: boolean): CrossSection;
    circle(r: number, segs?: number): CrossSection;
    roundedRect(w: number, h: number, r: number, arcSegs?: number, centered?: boolean): CrossSection;
    slot(len: number, width: number, arcSegs?: number): CrossSection;
  };
  Solid: {
    box(sx: number, sy: number, sz: number, centered?: boolean, meta?: Record<string, unknown>): Solid;
    cylinder(height: number, rBot: number, rTop?: number, segs?: number, centered?: boolean, meta?: Record<string, unknown>): Solid;
    sphere(radius: number, segs?: number, stacks?: number, meta?: Record<string, unknown>): Solid;
    miteredPrism(w: number, h: number, wallT: number, length: number, startDeg?: number, endDeg?: number, meta?: Record<string, unknown>): Solid;
    beamBetween(p0: [number, number, number], p1: [number, number, number], w: number, h: number, wallT?: number, startDeg?: number, endDeg?: number, meta?: Record<string, unknown>): Solid;
    merge(solids: Solid[], meta?: Record<string, unknown>): Solid;
  };
  FrameModel: new () => {
    addNode(name: string, x: number, y: number, z: number): unknown;
    defSupport(name: string, dx: boolean, dy: boolean, dz: boolean, rx?: boolean, ry?: boolean, rz?: boolean): unknown;
    addMaterial(name: string, props: string | MaterialProps): unknown;
    addSection(name: string, props: string | SectionProps): unknown;
    addMember(name: string, ni: string, nj: string, mat: string, sec: string, rotationDeg?: number, releases?: boolean[] | null): unknown;
    defReleases(name: string, r: boolean[]): unknown;
    addNodalLoad(node: string, dir: 'FX' | 'FY' | 'FZ' | 'MX' | 'MY' | 'MZ', mag: number, caseName?: string): unknown;
    addMemberPtLoad(member: string, dir: string, mag: number, x: number, caseName?: string): unknown;
    addMemberDistLoad(member: string, dir: string, w1: number, w2: number, x1?: number, x2?: number | null, caseName?: string): unknown;
    solve(comboFactors?: Record<string, number>, nStations?: number): FrameSolveResult;
  };
  Catalog: {
    materials: Record<string, MaterialProps>;
    sections: Record<string, SectionProps> & { customRect(b: number, h: number, t: number): SectionProps };
  };
  optimizeCutList(items: Array<number | CutItem>, stockLen: number, kerf?: number): CutListResult;
  analyzeTrailerBalance(components: Array<{ name?: string; massKg: number; x: number }>, hitchX: number, axleX: number): TrailerBalanceResult;
  export3MF(parts: Solid | Solid[], title?: string): Uint8Array;
}

export function createForge(opts?: {
  polyWasm?: BufferSource | WebAssembly.Module | string;
  stiffWasm?: BufferSource | WebAssembly.Module | string;
}): Promise<Forge>;

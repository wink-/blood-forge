/**
 * blood-forge codemode TypeScript declarations (agent-native physical-world CAD + 3D FEA).
 *
 * Coordinate System (right-handed Y-up):
 * - `+Y` is vertical up (3D-print build axis & default mold lift axis).
 * - Default recipe units: millimeters (`mm`), Newtons (`N`), MPa (`N/mm²`), kilograms (`kg`).
 * - `CrossSection.extrude(h)`: maps 2D `(x, y)` to 3D `(x, yHeight, -y2d)` spanning `Y ∈ [0, h]`.
 * - `CrossSection.revolve(segs, deg)`: lathes profile `(x = radius >= 0, y = height)` around `+Y`.
 * - Both 2D `CrossSection` and watertight coplanar-safe 3D `Solid` booleans (`union`/`subtract`/`intersect`) run in zero-import `blood_poly.wasm`.
 * - Quickhull 3D auto-orientation (`solid.autoOrient()` / `packForPrintBed`), 2.5D mesh slicing (`solid.slice()`, `solid.sliceLayer()`, `report.slice()`), kerf/dogbone relief (`kerfCompensate`, `addDogbones`), 3D footprint projection (`footprint2D`), irregular polygon-with-holes nesting (`nestPolygons`), R12 DXF emission (`writeDXF2D`), 3D path sweeping (`sweep`), multi-station lofting (`loft`), gear, rack and helix generation, and batched collision detection also run in `blood_poly.wasm` v106.
 * - Euler buckling (`checkBuckling`), weld throat & bolt shear/tension/bearing checks (`checkJoints`), multi-combo LU load envelopes (`solveEnvelopes`), batch parametric sweep (`sweep`), wood joint capacities, stability, spring loads and holding torque run in `blood_stiff.wasm` v102.
 * - GLB mesh preparation, blueprint callout visibility and keepout wire geometry run in `blood_render.wasm` v103.
 * - Prefer `solid.restOnFloor()`, `.centerXZ()`, `.placeOnTopOf()`, `.align()` instead of manual offsets.
 */

export type MaterialId =
  | 'steel_a500b'
  | 'steel_a36'
  | 'steel_4140'
  | 'al_6061_t6'
  | 'cedar_western_red'
  | 'spf_pine'
  | 'douglas_fir'
  | 'pressure_treated'
  | 'baltic_birch_ply'
  | 'white_oak'
  | 'maple_hard'
  | 'mdf'
  | 'pla'
  | 'petg'
  | 'asa'
  | 'abs'
  | 'tpu'
  | 'concrete_4000'
  | 'silicone_mold';

export type SectionId =
  | 'rhs_2x3x0120'
  | 'shs_2x2x0120'
  | 'rhs_2x4x0120'
  | 'shs_1x1x0083'
  | 'shs_1_25x1_25x0083'
  | 'shs_1_5x1_5x0083'
  | 'shs_1_5x1_5x0120'
  | 'shs_2x2x0188'
  | 'shs_2x2x0250'
  | 'shs_3x3x0188'
  | 'shs_4x4x0250'
  | 'rhs_2x6x0188'
  | 'rhs_3x5x0188'
  | 'solid_2x2'
  | 'cedar_picket'
  | 'lumber_1x2'
  | 'lumber_1x3'
  | 'lumber_1x4'
  | 'lumber_1x6'
  | 'lumber_1x8'
  | 'lumber_1x10'
  | 'lumber_1x12'
  | 'lumber_2x2'
  | 'lumber_2x3'
  | 'lumber_2x4'
  | 'lumber_2x6'
  | 'lumber_2x8'
  | 'lumber_2x10'
  | 'lumber_2x12'
  | 'lumber_4x4'
  | 'lumber_4x6'
  | 'lumber_6x6';

export type FastenerId =
  | 'm2' | 'm2_5' | 'm3' | 'm4' | 'm5' | 'm6' | 'm8' | 'm10' | 'm12'
  | 'sae_4' | 'sae_6' | 'sae_8' | 'sae_10' | 'sae_1_4' | 'sae_5_16' | 'sae_3_8' | 'sae_1_2'
  | 'pocket_screw_coarse' | 'pocket_screw_fine' | 'deck_screw_8' | 'deck_screw_10';

export interface FastenerSpec {
  name: string;
  nominalMm: number;
  clearanceMm: number;
  closeClearanceMm: number;
  tapDrillMm: number;
  headDiaMm: number;
  headHeightMm: number;
  cskDiaMm: number;
  cskAngleDeg: number;
  hexNutAfMm: number;
  hexNutThickMm: number;
  insertOdMm: number;
  insertDepthMm: number;
  pocketAngleDeg?: number;
  pocketBoreMm?: number;
  pocketPilotMm?: number;
  threadType?: 'coarse' | 'fine' | string;
  drive?: string;
  lengthByStockMm?: Record<string, number>;
  note?: string;
}

export type UnitDisplayMode = 'mm' | 'in_frac' | 'both';

export interface UnitFormatOptions {
  units?: UnitDisplayMode;
  fractionDenom?: 8 | 16 | 32 | 64 | number;
  decimalsMm?: number;
  compact?: boolean;
}

export interface CutListOptions {
  endTrim?: LengthInput;
  endTrimBySection?: Record<string, LengthInput>;
}

export interface CutListSvgOptions {
  title?: string;
  width?: number;
  showInches?: boolean;
  groupBySection?: boolean;
  theme?: 'dark' | 'light';
  units?: UnitDisplayMode;
  fractionDenom?: 8 | 16 | 32 | 64 | number;
}

export interface SheetNestSvgOptions {
  title?: string;
  width?: number;
  columns?: number;
  maxSheetHeight?: number;
  theme?: 'dark' | 'light';
  units?: UnitDisplayMode;
  fractionDenom?: 8 | 16 | 32 | 64 | number;
}

export interface ShopMarkdownOptions {
  units?: UnitDisplayMode;
  fractionDenom?: 8 | 16 | 32 | 64 | number;
}

export type NodalLoadDir = 'FX' | 'FY' | 'FZ' | 'MX' | 'MY' | 'MZ';
export type MemberPtLoadDir = 'Fx' | 'Fy' | 'Fz' | 'Mx' | 'My' | 'Mz' | 'FX' | 'FY' | 'FZ' | 'MX' | 'MY' | 'MZ';
export type MemberDistLoadDir = 'Fx' | 'Fy' | 'Fz' | 'FX' | 'FY' | 'FZ';
export type DomainKind = '3d_print' | 'cast_cement' | 'wood' | 'wood_frame' | 'steel_frame' | 'generic';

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

export interface BoundingBox {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
}

export interface AlignSpec {
  minX?: number; maxX?: number; centerX?: number;
  minY?: number; maxY?: number; centerY?: number;
  minZ?: number; maxZ?: number; centerZ?: number;
}

export type WallCutout =
  | { type: 'rect'; x: number; y: number; w: number; h: number; rotDeg?: number }
  | { type: 'roundedRect'; x: number; y: number; w: number; h: number; r?: number; rotDeg?: number; segs?: number }
  | { type: 'circle'; x: number; y: number; r: number; segs?: number }
  | { type: 'teardrop'; x: number; y: number; r: number; overhangDeg?: number; rotDeg?: number; segs?: number }
  | { type: 'slot'; x: number; y: number; len: number; width: number; rotDeg?: number; segs?: number };

export type SolidRole = 'part' | 'keepout' | 'reference';

export interface SolidMeta {
  name?: string;
  color?: [number, number, number];
  roughness?: number;
  metalness?: number;
  material?: string;
  role?: SolidRole;
  feaMember?: string | string[];
  feaMembers?: string[];
  pullAxis?: [number, number, number];
  printOrient?: 'auto' | [number, number, number];
  explodeDir?: [number, number, number];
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
  pullAxis?: [number, number, number];
  printOrient?: 'auto' | [number, number, number];
  vertRisk: Float32Array;
}

export interface KerfCompensateOptions {
  /** Cutter radius in mm for CNC internal corner relief (dogbone/T-bone). */
  toolRadius?: number;
  /** Internal corner relief mode (`'none' | 'dogbone' | 'tbone_x' | 'tbone_y'`). */
  dogbone?: 'none' | 'dogbone' | 'tbone_x' | 'tbone_y';
  joinType?: 'miter' | 'round' | 'bevel';
  miterLimit?: number;
  arcSegs?: number;
}

export interface CrossSection {
  readonly xy: Float64Array;
  readonly offsets: Uint32Array;
  translate(tx: number, ty: number): CrossSection;
  rotate(deg: number): CrossSection;
  /** Positive delta expands outward; negative shrinks inward. */
  offset(delta: number, joinType?: 'miter' | 'round' | 'bevel', miterLimit?: number, arcSegs?: number): CrossSection;
  /** Winding-safe CNC/laser kerf compensation (+kerf/2 outer, -kerf/2 hole) + optional internal-corner dogbone/T-bone reliefs in blood_poly.wasm. */
  kerfCompensate(kerf?: number, opts?: KerfCompensateOptions): CrossSection;
  /** Adds CNC dogbone or T-bone internal corner reliefs for a round bit of radius `toolRadius`. */
  addDogbones(toolRadius: number, mode?: 'dogbone' | 'tbone_x' | 'tbone_y', opts?: Omit<KerfCompensateOptions, 'toolRadius' | 'dogbone'>): CrossSection;
  /** Applies selective CNC dogbone or T-bone reliefs (`kerfCompensate(0, { toolRadius, dogbone: mode, ...opts })`). */
  applyDogbones(toolRadius: number, mode?: 'dogbone' | 'tbone_x' | 'tbone_y', opts?: Omit<KerfCompensateOptions, 'toolRadius' | 'dogbone'>): CrossSection;
  boolean(op: 'union' | 'difference' | 'intersection', other: CrossSection | number[][]): CrossSection;
  union(other: CrossSection | number[][]): CrossSection;
  subtract(other: CrossSection | number[][]): CrossSection;
  intersect(other: CrossSection | number[][]): CrossSection;
  /** Extrudes along +Y so result spans Y ∈ [0, height]. */
  extrude(height: number, opts?: { divisions?: number; twistDeg?: number; scaleX?: number; scaleY?: number }): Solid;
  /** Revolves 2D profile (x = radius >= 0, y = height) around +Y. */
  revolve(segs?: number, deg?: number): Solid;
  /** Sweeps this 2D profile along a 3D polyline path using Bishop parallel transport frames in blood_poly.wasm v106. */
  sweep(pathPoints: Array<[LengthInput, LengthInput, LengthInput]>, opts?: SweepOptions): Solid;
  /** Creates `count` copies translated by `i * [dx, dy]` (unions overlapping copies, preserves disjoint rings). */
  linearPattern(count: number, dx: LengthInput, dy?: LengthInput): CrossSection;
  /** Creates `count` copies arrayed around `opts.center` (default `[0, 0]`) at `radius`. */
  circularPattern(count: number, radius?: LengthInput, startDeg?: number, spanDeg?: number, opts?: { center?: [LengthInput, LengthInput]; rotate?: boolean }): CrossSection;
  /** Mirrors this 2D profile across `'x'|'yz'` or `'y'|'xz'`, reversing ring order to preserve CCW outer / CW hole winding. */
  mirror(axis?: 'x' | 'y' | 'xz' | 'yz'): CrossSection;
  isEmpty(): boolean;
  bbox(): { min: [number, number]; max: [number, number]; size: [number, number]; center: [number, number] };
  /** Exports 2D contours as 1:1 mm AutoCAD R12 (AC1009) DXF. */
  toDXF(opts?: DxfExportOptions): string;
  /** Exports 2D contours as 1:1 mm hairline laser/CNC SVG. */
  toSVG(opts?: DxfExportOptions): string;
}

export type FaceName = 'top' | 'bottom' | 'front' | 'back' | 'right' | 'left' | '+x' | '-x' | '+y' | '-y' | '+z' | '-z';
export type MirrorPlane = 'x' | 'y' | 'z' | 'yz' | 'xz' | 'xy' | { normal: [number, number, number]; origin?: [LengthInput, LengthInput, LengthInput] };
export type PortKind = 'pin' | 'bolt_pattern' | 'shaft' | 'pipe' | 'face' | 'generic';

export interface Frame3DLike {
  origin: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number];
  xAxis: [number, number, number] | readonly [number, number, number];
  yAxis: [number, number, number] | readonly [number, number, number];
  zAxis?: [number, number, number] | readonly [number, number, number];
}

export interface SweepOptions {
  closed?: boolean;
  twistDeg?: number;
  scaleX?: number;
  scaleY?: number;
  miterLimit?: number;
  bendRadius?: LengthInput;
  bendSegs?: number;
  meta?: SolidMeta;
}

export interface LoftStation {
  section: CrossSection | number[][] | number[][][] | { xy: ArrayLike<number>; offsets: ArrayLike<number> };
  frame?: Frame3D | Frame3DLike | { origin: [LengthInput, LengthInput, LengthInput]; normal: [number, number, number]; xHint?: [number, number, number] };
  /** Convenience XY plane offset along +Z (`Frame3D.XY(z)`). */
  z?: LengthInput;
  /** Convenience Y-up XZ horizontal plane offset along +Y (`Frame3D.XZ(y)`). */
  y?: LengthInput;
  origin?: [LengthInput, LengthInput, LengthInput];
  normal?: [number, number, number];
  xHint?: [number, number, number];
  translate?: [LengthInput, LengthInput];
  rotateDeg?: number;
  scale?: number | [number, number];
}

export interface LoftOptions {
  closed?: boolean;
  samplesPerRing?: number;
  samples?: number;
  meta?: SolidMeta;
}

export interface LinearPatternOptions {
  asArray?: boolean;
  meta?: SolidMeta;
}

export interface CircularPatternOptions {
  radius?: LengthInput;
  axis?: 'x' | 'y' | 'z' | [number, number, number];
  center?: [LengthInput, LengthInput, LengthInput];
  startDeg?: number;
  spanDeg?: number;
  rotate?: boolean;
  asArray?: boolean;
  meta?: SolidMeta;
}

export interface PortOptions {
  kind?: PortKind;
  dia?: LengthInput;
  thread?: string;
  clearLen?: LengthInput;
  meta?: Record<string, unknown>;
}

export interface FrameDrillOptions {
  isDiameter?: boolean;
  segs?: number;
  overshoot?: LengthInput;
  teardrop?: boolean;
  overhangDeg?: number;
  CrossSection?: Forge['CrossSection'];
  counterbore?: { radius?: LengthInput; dia?: LengthInput; isDiameter?: boolean; depth: LengthInput; segs?: number };
  meta?: SolidMeta;
}

export interface Frame3DJSON {
  origin: [number, number, number];
  xAxis: [number, number, number];
  yAxis: [number, number, number];
  zAxis: [number, number, number];
}

export interface PortJSON {
  name: string;
  kind: PortKind;
  frame: Frame3DJSON;
  dia?: number;
  thread?: string;
  clearLen?: number;
  meta?: Record<string, unknown>;
}

export declare class Frame3D {
  readonly origin: readonly [number, number, number];
  readonly xAxis: readonly [number, number, number];
  readonly yAxis: readonly [number, number, number];
  readonly zAxis: readonly [number, number, number];
  constructor(
    origin?: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number],
    xAxis?: [number, number, number] | readonly [number, number, number],
    yAxis?: [number, number, number] | readonly [number, number, number],
    zAxis?: [number, number, number] | readonly [number, number, number] | null,
  );
  static world(): Frame3D;
  static XY(z?: LengthInput): Frame3D;
  static XZ(y?: LengthInput): Frame3D;
  static YZ(x?: LengthInput): Frame3D;
  static fromOriginNormal(
    origin: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number],
    normal: [number, number, number] | readonly [number, number, number],
    xHint?: [number, number, number] | readonly [number, number, number] | null,
  ): Frame3D;
  static fromFace(solid: Solid, face?: FaceName | [number, number, number]): Frame3D;
  static lookAt(
    origin: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number],
    target: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number],
    upHint?: [number, number, number] | readonly [number, number, number],
  ): Frame3D;
  static fromMatrix4(m: ArrayLike<number>): Frame3D;
  toMatrix4(): number[];
  toFlat12(): number[];
  translate(dx?: LengthInput, dy?: LengthInput, dz?: LengthInput): Frame3D;
  offset(lx?: LengthInput, ly?: LengthInput, lz?: LengthInput): Frame3D;
  rotateLocalX(deg: number): Frame3D;
  rotateLocalY(deg: number): Frame3D;
  rotateLocalZ(deg: number): Frame3D;
  rotateAroundAxis(axis: [number, number, number] | readonly [number, number, number], deg: number): Frame3D;
  flip(): Frame3D;
  pointToWorld(p: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number]): [number, number, number];
  pointToLocal(p: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number]): [number, number, number];
  dirToWorld(d: [number, number, number] | readonly [number, number, number]): [number, number, number];
  dirToLocal(d: [number, number, number] | readonly [number, number, number]): [number, number, number];
  compose(childFrame: Frame3D | Frame3DLike | { origin: [LengthInput, LengthInput, LengthInput]; normal: [number, number, number]; xHint?: [number, number, number] }): Frame3D;
  inverse(): Frame3D;
  transformTo(targetFrame: Frame3D | Frame3DLike | { origin: [LengthInput, LengthInput, LengthInput]; normal: [number, number, number]; xHint?: [number, number, number] }): number[];
  toJSON(): Frame3DJSON;
  place(solid: Solid): Solid;
  extrude(cs: CrossSection, height: LengthInput, opts?: { divisions?: number; twistDeg?: number; scaleX?: number; scaleY?: number; meta?: SolidMeta }): Solid;
  revolve(cs: CrossSection, segs?: number, deg?: number, opts?: { meta?: SolidMeta }): Solid;
  drill(targetSolid: Solid, radiusOrDia: LengthInput, depth: LengthInput | 'through', opts?: FrameDrillOptions): Solid;
  port(name: string, opts?: PortOptions): Port;
}

export const Workplane: typeof Frame3D;

export declare class Port {
  readonly name: string;
  readonly frame: Frame3D;
  readonly kind: PortKind;
  readonly dia: number | undefined;
  readonly thread: string | undefined;
  readonly clearLen: number | undefined;
  readonly meta: Readonly<Record<string, unknown>>;
  constructor(
    name: string,
    frame: Frame3D | Frame3DLike | { origin: [LengthInput, LengthInput, LengthInput]; normal: [number, number, number]; xHint?: [number, number, number] },
    opts?: PortOptions,
  );
  get origin(): readonly [number, number, number];
  get xAxis(): readonly [number, number, number];
  get normal(): readonly [number, number, number];
  get axis(): readonly [number, number, number];
  transform(mat4: ArrayLike<number>): Port;
  translate(dx?: LengthInput, dy?: LengthInput, dz?: LengthInput): Port;
  rotateX(deg: number): Port;
  rotateY(deg: number): Port;
  rotateZ(deg: number): Port;
  flipped(): Port;
  toJSON(): PortJSON;
}

export function pathFillet3D(
  points: Array<[LengthInput, LengthInput, LengthInput]>,
  radius: LengthInput | Array<LengthInput>,
  segs?: number,
  opts?: { closed?: boolean },
): Array<[number, number, number]>;

export type ComponentRole = 'part' | 'cots' | 'hardware' | 'hybrid';
export type SourcingKind = 'cots' | 'fabricated' | 'hybrid';
export type ComponentParamType = 'length' | 'angle' | 'number' | 'int' | 'enum' | 'boolean' | 'string';

export interface SourcingSpec {
  kind?: SourcingKind;
  vendor?: string | null;
  brand?: string | null;
  sku?: string | null;
  asin?: string | null;
  url?: string | null;
  packQty?: number;
  priceUsd?: number | null;
  pricePer?: 'each' | 'pack';
  weightEachG?: number | null;
  loadRatingN?: number | null;
  loadRatingLb?: number | null;
  includedHardware?: string | null;
  altSources?: ReadonlyArray<Record<string, unknown>>;
  verifiedDate?: string | null;
  notes?: string | null;
}

export interface HardwareBomItem {
  key: string;
  id: string | null;
  presetId: string | null;
  title: string;
  neededQty: number;
  packQty: number;
  pricePer: 'each' | 'pack';
  packsToBuy: number;
  unitPriceUsd: number | null;
  lineTotalUsd: number | null;
  buySummary: string;
  vendor: string | null;
  brand: string | null;
  sku: string | null;
  asin: string | null;
  url: string | null;
  includedHardware: string | null;
  note: string | null;
}

export interface HardwareBomRollup {
  items: HardwareBomItem[];
  totalUsd: number;
  totalItems: number;
}

export interface ComponentParamDef {
  type: ComponentParamType;
  nullable?: boolean;
  default?: unknown | ((params: Readonly<Record<string, unknown>>) => unknown);
  min?: number | LengthInput | AngleInput | ((params: Readonly<Record<string, unknown>>) => number | LengthInput | AngleInput);
  max?: number | LengthInput | AngleInput | ((params: Readonly<Record<string, unknown>>) => number | LengthInput | AngleInput);
  step?: number;
  options?: ReadonlyArray<string | number | boolean>;
  label?: string;
  description?: string;
}

export interface ComponentDofDef {
  kind?: string;
  param?: string;
  axis?: [number, number, number];
  min?: number;
  max?: number;
  minLen?: number;
  maxLen?: number;
  stroke?: number;
  ports?: [string, string];
  [key: string]: unknown;
}

export interface ComponentBuildOutput {
  id?: string;
  title?: string;
  role?: ComponentRole;
  parts?: Solid[];
  keepouts?: Solid[];
  ports?: Record<string, Port | { name?: string; frame: Frame3D | Frame3DLike; kind?: PortKind; dia?: LengthInput; thread?: string; clearLen?: LengthInput; meta?: Record<string, unknown> }>;
  dof?: ComponentDofDef;
  fea?: unknown;
  joints?: Array<Record<string, unknown>>;
  bom?: Array<Record<string, unknown>>;
  cutList?: Array<Record<string, unknown>>;
  polyNest?: Array<Record<string, unknown>>;
  metrics?: Record<string, unknown>;
  warnings?: string[];
  hints?: string[];
  fixedParts?: string[];
  movingParts?: string[];
  internalPairs?: Array<[string, string]>;
}

export interface ComponentInstance {
  readonly id: string;
  readonly componentId: string;
  readonly presetId: string | null;
  readonly title: string;
  readonly role: ComponentRole;
  readonly params: Readonly<Record<string, unknown>>;
  readonly parts: ReadonlyArray<Solid>;
  readonly keepouts: ReadonlyArray<Solid>;
  readonly ports: Readonly<Record<string, Port>>;
  readonly dof: ComponentDofDef;
  readonly fea: unknown;
  readonly joints: Array<Record<string, unknown>>;
  readonly bom: Array<Record<string, unknown>>;
  readonly sourcing: Readonly<SourcingSpec> | null;
  readonly cutList: Array<Record<string, unknown>>;
  readonly polyNest: Array<Record<string, unknown>>;
  readonly metrics: Record<string, unknown>;
  readonly warnings: string[];
  readonly hints: string[];
  readonly fixedParts: ReadonlyArray<string>;
  readonly movingParts: ReadonlyArray<string>;
  readonly internalPairs: ReadonlyArray<readonly [string, string]>;
  readonly worldMatrix: ReadonlyArray<number>;
  transform(mat4: ArrayLike<number>): ComponentInstance;
  getPort(name: string): Port;
  alignPort(portName: string, targetPortOrFrame: Port | Frame3D | Frame3DLike): ComponentInstance;
  toAssembly(forge: Forge, asmTitle?: string): AssemblyBuilder;
  toJSON(): Record<string, unknown>;
}

export interface ComponentDef {
  readonly kind: 'component';
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly description: string;
  readonly domain: string;
  readonly role: ComponentRole;
  readonly tags: ReadonlyArray<string>;
  readonly sourcing: Readonly<SourcingSpec> | null;
  readonly dof: ComponentDofDef;
  resolveParams(raw?: Record<string, unknown>): Readonly<Record<string, unknown>>;
  describe(): Record<string, unknown>;
  build(
    forge: Forge,
    rawParams?: Record<string, unknown>,
    buildOpts?: { presetId?: string | null; title?: string; sourcing?: SourcingSpec | null },
  ): ComponentInstance;
}

export interface PresetDef {
  readonly kind: 'preset';
  readonly id: string;
  readonly component: string;
  readonly title: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly sourcing: Readonly<SourcingSpec> | null;
  readonly tags: ReadonlyArray<string>;
  readonly notes: string | null;
  resolveParams(overrides?: Record<string, unknown>, registry?: ComponentRegistry): Readonly<Record<string, unknown>>;
  describe(registry?: ComponentRegistry): Record<string, unknown>;
  build(
    forge: Forge,
    overrides?: Record<string, unknown>,
    registryOrOpts?: ComponentRegistry | { registry?: ComponentRegistry; title?: string; sourcing?: SourcingSpec | null },
  ): ComponentInstance;
}

export interface ComponentSource {
  id: string;
  kind: 'component' | 'preset';
  scope: 'project' | 'global' | 'builtin' | 'file' | 'memory';
  sha256: string | null;
}

export interface ComponentRegistry {
  sourcesFor?(ref: string): ComponentSource[];
  registerComponent(def: ComponentDef): ComponentDef;
  registerPreset(preset: PresetDef): PresetDef;
  get(id: string): ComponentDef | PresetDef | undefined;
  has(id: string): boolean;
  ids(): string[];
  list(): Array<Record<string, unknown>>;
  resolve(ref: string | ComponentDef | PresetDef | ComponentInstance): ComponentDef | PresetDef | ComponentInstance;
}

export interface AssemblyPortSpec {
  name: string;
  origin?: [LengthInput, LengthInput, LengthInput] | Frame3D;
  axis?: [number, number, number];
  normal?: [number, number, number];
  xHint?: [number, number, number];
  part?: string;
  kind?: PortKind;
  dia?: LengthInput;
  thread?: string;
  clearLen?: LengthInput;
  meta?: Record<string, unknown>;
}

export type AssemblyComponentMountTarget =
  | string
  | Port
  | Frame3D
  | Frame3DLike
  | [LengthInput, LengthInput, LengthInput]
  | readonly [number, number, number]
  | {
      port: string | Port | Frame3D | Frame3DLike | [LengthInput, LengthInput, LengthInput] | readonly [number, number, number];
      flip?: boolean;
      spinDeg?: AngleInput;
      offset?: LengthInput | [LengthInput, LengthInput, LengthInput];
    }
  | {
      part: string;
      point?: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number];
      offset?: LengthInput | [LengthInput, LengthInput, LengthInput];
      local?: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number];
      axis?: [number, number, number];
      normal?: [number, number, number];
      xHint?: [number, number, number];
      flip?: boolean;
      spinDeg?: AngleInput;
    }
  | {
      origin: [LengthInput, LengthInput, LengthInput] | readonly [number, number, number];
      xAxis?: [number, number, number] | readonly [number, number, number];
      yAxis?: [number, number, number] | readonly [number, number, number];
      zAxis?: [number, number, number] | readonly [number, number, number];
      axis?: [number, number, number];
      normal?: [number, number, number];
      xHint?: [number, number, number];
      flip?: boolean;
      spinDeg?: AngleInput;
      offset?: LengthInput | [LengthInput, LengthInput, LengthInput];
    };

export interface AssemblyComponentSpec {
  use: string;
  as?: string;
  params?: Record<string, unknown>;
  at?: string | Port | Frame3D | Frame3DLike | [LengthInput, LengthInput, LengthInput] | { origin: [LengthInput, LengthInput, LengthInput]; axis?: [number, number, number]; normal?: [number, number, number]; xHint?: [number, number, number] };
  mount?: string | Record<string, AssemblyComponentMountTarget>;
  flip?: boolean;
  spinDeg?: AngleInput;
  offset?: LengthInput | [LengthInput, LengthInput, LengthInput];
  upHint?: [number, number, number];
  allowFloating?: boolean;
  [key: string]: unknown;
}

export interface InterferenceResult {
  collides: boolean;
  intersectingTris: number;
  contained: boolean;
  samplePoint: [number, number, number];
  maxPenetration: number;
}

export interface AssemblyInterference {
  partA: string;
  partB: string;
  intersectingTris: number;
  contained: boolean;
  samplePoint: [number, number, number];
  maxPenetration: number;
}

export interface SheetNestItem {
  label?: string;
  name?: string;
  width?: LengthInput;
  height?: LengthInput;
  w?: LengthInput;
  h?: LengthInput;
  qty?: number;
  count?: number;
  allowRotate?: boolean;
  material?: string;
  note?: string;
}

export interface PolygonNestItem {
  label?: string;
  name?: string;
  layer?: string;
  material?: string;
  note?: string;
  crossSection?: CrossSection | number[][] | number[][][] | { xy: ArrayLike<number>; offsets: ArrayLike<number> };
  rings?: number[][] | number[][][];
  outer?: number[][] | number[][][];
  polygon?: number[][] | number[][][];
  profile?: number[][] | number[][][];
  holes?: number[][] | number[][][];
  xy?: ArrayLike<number>;
  offsets?: ArrayLike<number>;
  width?: LengthInput;
  height?: LengthInput;
  w?: LengthInput;
  h?: LengthInput;
  qty?: number;
  count?: number;
  rotationSteps?: number;
  allowRotate?: boolean;
}

export interface PolyNestOptions {
  kerf?: LengthInput;
  margin?: LengthInput;
  rotationSteps?: number;
  allowHoles?: boolean;
  allowRotate?: boolean;
  title?: string;
}

export interface SheetNestPlacement {
  index: number;
  sheet: number;
  label: string;
  material?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotated: boolean;
  rotDeg?: number;
  contours?: CrossSection;
}

export interface PolygonNestPlacement extends SheetNestPlacement {
  layer: string;
  tx: number;
  ty: number;
  rotDeg: number;
  areaMm2: number;
  contours: CrossSection;
}

export interface SheetNestResult {
  sheetW: number;
  sheetH: number;
  kerf: number;
  margin: number;
  packingMode?: 'rect' | 'polygon';
  sheetsUsed: number;
  totalSheetAreaMm2: number;
  totalPartsAreaMm2: number;
  wastePct: number;
  sheets: Array<{
    sheet: number;
    sheetW: number;
    sheetH: number;
    margin: number;
    kerf: number;
    usedAreaMm2: number;
    wastePct: number;
    placements: SheetNestPlacement[];
  }>;
  placements: SheetNestPlacement[];
  toSVG(opts?: { title?: string; width?: number; columns?: number; maxSheetHeight?: number }): string;
  toDXF(opts?: DxfExportOptions): string;
  toCutSVG?(opts?: DxfExportOptions): string;
}

export interface PolygonNestResult extends SheetNestResult {
  packingMode: 'polygon';
  bboxAreaSumMm2: number;
  efficiencyGainPct: number;
  placements: PolygonNestPlacement[];
  toCutSVG(opts?: DxfExportOptions): string;
}

export interface DxfExportOptions {
  layer?: string;
  label?: string;
  spacing?: number;
  sheetGap?: number;
  alignBottom?: boolean;
  textHeight?: number;
  kerf?: number;
  toolRadius?: number;
  dogbone?: 'none' | 'dogbone' | 'tbone_x' | 'tbone_y';
  joinType?: 'miter' | 'round' | 'bevel';
  miterLimit?: number;
  arcSegs?: number;
  dxfUnits?: 'mm' | 'in';
  poly?: Forge['poly'];
}

export interface DxfClearanceResult {
  ok: boolean;
  nestSpacingMm?: number;
  dxfKerfMm?: number;
  clearGapMm?: number;
  toolDiameterMm?: number;
  minRecommendedGapMm?: number;
  warning: string | null;
}

export interface AutoOrientResult {
  solid: Solid;
  matrix: number[];
  downDir: [number, number, number];
  tiltDeg: number;
  rotated: boolean;
  flipped: boolean;
  bedContactAreaMm2: number;
  overhangAreaMm2: number;
  supportVolumeMm3: number;
  printHeightMm: number;
  score: number;
  candidatesEvaluated: number;
  hullFacets: number;
  hullVerts: number;
  uprightOverhangAreaMm2: number;
  uprightSupportVolumeMm3: number;
  uprightBedContactAreaMm2: number;
  supportSavedPct: number;
}

export interface SliceOptions {
  layerHeightMm?: number;
  nozzleWidthMm?: number;
  lineWidthMm?: number;
  wallLoops?: number;
  topLayers?: number;
  bottomLayers?: number;
  infillPct?: number;
  infillPattern?: 'rectilinear' | 'grid';
  filamentDiameterMm?: number;
  densityGCm3?: number;
  overhangDeg?: number;
  supportDensityPct?: number;
  printSpeedMmS?: number;
  autoOrient?: boolean;
  title?: string;
}

export interface SliceLayerOptions extends SliceOptions {
  layerY?: number;
  layerZ?: number;
  y?: number;
  z?: number;
  layerIndex?: number;
  layerPct?: number;
  hatchAngleDeg?: number;
  isSolidSkin?: boolean;
  partName?: string;
  partIndex?: number;
  mergeParts?: boolean;
  width?: number;
  height?: number;
}

export interface SliceLayerResult {
  partName: string;
  yMm: number;
  layerIndex: number;
  layerCount: number;
  nozzleWidthMm: number;
  lineWidthMm: number;
  wallLoops: number;
  infillPct: number;
  infillPattern: 'rectilinear' | 'grid';
  hatchAngleDeg: number;
  isSolidSkin: boolean;
  areaMm2: number;
  perimeterMm: number;
  outerRingCount: number;
  holeRingCount: number;
  wallLoopCount: number;
  infillLengthMm: number;
  skinLengthMm: number;
  thinWallHits: number;
  minWallThicknessMm: number | null;
  bbox: { minX: number; maxX: number; minZ: number; maxZ: number };
  rings: Array<{ kind: number; points: Array<[number, number]> }>;
  segments: Array<{ x0: number; z0: number; x1: number; z1: number; kind: number }>;
  toSVG(opts?: SliceLayerOptions): string;
  toPNG(opts?: SliceLayerOptions): Uint8Array;
}

export interface SliceReport {
  /** Geometry used by the CLI or MCP slice export. */
  source?: 'printBed' | 'assembly';
  ok: boolean;
  layerCount: number;
  layerHeightMm: number;
  nozzleWidthMm: number;
  lineWidthMm: number;
  wallLoops: number;
  topLayers: number;
  bottomLayers: number;
  infillPct: number;
  infillPattern: 'rectilinear' | 'grid';
  filamentDiameterMm: number;
  overhangDeg: number;
  supportDensityPct: number;
  printSpeedMmS: number;
  autoOriented: boolean;
  heightMm: number;
  minY: number;
  maxY: number;
  volumeMm3: { part: number; walls: number; skin: number; infill: number; support: number; total: number };
  massG: { total: number; walls: number; skin: number; infill: number; support: number };
  filamentLengthM: number;
  timeMin: { total: number; walls: number; skin: number; infill: number; support: number; overhead: number };
  supportProjectedAreaMm2: number;
  minWallThicknessMm: number | null;
  thinWallLayerCount: number;
  thinWallSegmentCount: number;
  thinWallLayers: Array<{ part?: string; partIndex?: number; layerIndex: number; yMm: number; minWallMm: number; sampleXZ: [number, number]; hits: number }>;
  warnings: string[];
  hints: string[];
  parts: Array<Record<string, unknown>>;
  plates?: Array<{ plate: number; parts: string[]; layerCount: number; heightMm: number; massG: number; timeMin: number; filamentLengthM: number }>;
  sliceLayer(opts?: SliceLayerOptions): SliceLayerResult | null;
  toLayerSVG(opts?: SliceLayerOptions): string;
  toLayerPNG(opts?: SliceLayerOptions): Uint8Array;
}

export interface PrintBedOptions {
  bedW?: number;
  bedD?: number;
  spacing?: number;
  margin?: number;
  autoOrient?: boolean;
  allowRotate?: boolean;
  packingMode?: 'polygon' | 'rect';
  gridRes?: number;
  rotationSteps?: number;
  allowHoles?: boolean;
  maxOverhangDeg?: number;
  bedYTol?: number;
  respectPlates?: boolean;
  title?: string;
}

export interface PrintBedPlacement {
  plate: number;
  plateIndex: number;
  plateNumber: number;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotated: boolean;
  rotDeg?: number;
  flipped: boolean;
  orientation?: {
    downDir: [number, number, number];
    tiltDeg: number;
    bedContactAreaMm2: number;
    overhangAreaMm2: number;
    supportVolumeMm3: number;
    supportSavedPct: number;
    hullFacets: number;
    candidatesEvaluated: number;
  };
  name: string;
}

export interface PrintBedResult {
  bedW: number;
  bedD: number;
  spacing: number;
  margin: number;
  packingMode?: 'polygon' | 'rect';
  platesUsed: number;
  fitsSinglePlate: boolean;
  parts: Solid[];
  placements: PrintBedPlacement[];
  nest: SheetNestResult;
  toNestSVG?(opts?: { title?: string; width?: number; columns?: number; maxSheetHeight?: number }): string;
  toDXF?(opts?: DxfExportOptions): string;
  toSTL(plateIdx?: number): Uint8Array;
  to3MF(plateIdxOrOpts?: number | Export3MFOptions): Uint8Array;
  /** Preserve packed orientations. plateIdx selects one zero-based plate in local coordinates. */
  slice(opts?: SliceOptions & { plateIdx?: number }): SliceReport;
}

export type SolidBooleanOp = 'union' | 'subtract' | 'difference' | 'intersect' | 'intersection';
export type EdgeFilterMode = 'all' | 'convex' | 'concave' | 'top' | 'bottom' | 'vertical' | 'horizontal';
export type SlicerPreset = 'all' | 'bambu' | 'prusa' | 'orca' | 'core';

export interface SlicerPartMeta {
  name?: string;
  color?: string | [number, number, number] | [number, number, number, number];
  material?: string;
  filamentType?: string;
  extruder?: number;
  plate?: number;
  wallLoops?: number;
  infillPct?: number;
  support?: boolean;
  /** When `false`, excludes this part from 3MF/STL/print-bed/slice exports while keeping it in renders and BOM. */
  printable?: boolean;
  /** Euler rotation in degrees `[rxDeg, ryDeg, rzDeg]` applied before slicing/bed packing, or `'auto'` (NOT a direction vector). */
  printOrient?: 'auto' | [number, number, number];
  transform?: number[];
  triColors?: Array<number | string | [number, number, number] | [number, number, number, number]> | Int32Array | Uint32Array;
  metadata?: Record<string, string | number | boolean>;
}

export interface ModifierInfo {
  kind: 'chamfer' | 'fillet' | 'shell';
  requestedDistance?: number;
  appliedDistance?: number;
  segments?: number;
  edgeFilter?: EdgeFilterMode | string;
  edgesModified?: number;
  requestedThickness?: number;
  appliedThickness?: number;
  outward?: boolean;
  openFacesRemoved?: number;
  clamped: boolean;
}

export interface ChamferOptions {
  segments?: number;
  minAngleDeg?: number;
  edgeFilter?: EdgeFilterMode;
  clamp?: boolean;
  meta?: SolidMeta;
}

export interface ShellOptions {
  openFaces?: string | Array<string | [number, number, number]>;
  openDirs?: Array<[number, number, number]>;
  outward?: boolean;
  miterLimit?: number;
  clamp?: boolean;
  meta?: SolidMeta;
}

export interface PlateDefinition {
  id?: number;
  name?: string;
  bedW?: number;
  bedD?: number;
}

export interface Export3MFPartDescriptor extends SlicerPartMeta {
  solid: Solid;
}

export interface Export3MFOptions {
  title?: string;
  designer?: string;
  description?: string;
  plates?: PlateDefinition[];
  bedW?: number;
  bedD?: number;
  slicer?: SlicerPreset;
  defaultWallLoops?: number;
  defaultInfillPct?: number;
  metadata?: Record<string, string | number | boolean>;
  coordsAlreadyZUp?: boolean;
}

export interface ExportGLBOptions {
  title?: string;
  domain?: string;
  centerFloor?: boolean;
  usePrintParts?: boolean;
  includeProxies?: boolean;
  pose?: string;
  creaseAngleDeg?: number;
}

export interface SceneManifestCutRef {
  section: string;
  stick: number;
  label: string;
  length_mm: number;
  miter_start_deg: number;
  miter_end_deg: number;
  display: string;
}

export interface SceneManifestPart {
  part_id: string;
  label: string;
  group: string;
  role: string;
  component_alias: string | null;
  component_id: string | null;
  preset_id: string | null;
  material_tag: string;
  material_name: string;
  aabb_m: { min: [number, number, number]; max: [number, number, number] };
  centroid_m: [number, number, number];
  size_m: [number, number, number];
  insert_axis_unit: [number, number, number];
  explode_dist_m: number;
  cut_ref: SceneManifestCutRef | null;
  bom_ref: string | null;
  fea_peak_ratio: number | null;
}

export interface SceneManifestSourcingItem {
  key: string;
  id: string | null;
  preset_id: string | null;
  title: string;
  needed_qty: number;
  pack_qty: number;
  price_per: string;
  packs_to_buy: number;
  unit_price_usd: number | null;
  line_total_usd: number | null;
  buy_summary: string;
  vendor: string | null;
  brand: string | null;
  sku: string | null;
  asin: string | null;
  url: string | null;
  included_hardware: string | null;
  note: string | null;
}

export interface SceneManifestComponentSourcing {
  kind: string;
  vendor: string | null;
  brand: string | null;
  sku: string | null;
  asin: string | null;
  url: string | null;
  pack_qty: number;
  price_usd: number | null;
  price_per: string;
  weight_each_g: number | null;
  load_rating_n: number | null;
  load_rating_lb: number | null;
  included_hardware: string | null;
  alt_sources: Array<Record<string, unknown>>;
  verified_date: string | null;
  notes: string | null;
}

export interface SceneManifestComponent {
  alias: string;
  id: string;
  component_id: string;
  preset_id: string | null;
  title: string;
  role: string;
  params: Record<string, unknown>;
  part_ids: string[];
  keepout_ids: string[];
  port_names: string[];
  dof: Record<string, unknown>;
  metrics: Record<string, unknown>;
  mount: unknown | null;
  sourcing: SceneManifestComponentSourcing | null;
}

export interface SceneManifestPort {
  name: string;
  kind: string;
  origin_m: [number, number, number];
  origin_mm: [number, number, number];
  axis_unit: [number, number, number];
  x_axis_unit: [number, number, number];
  y_axis_unit: [number, number, number];
  dia_m: number | null;
  dia_mm: number | null;
  thread: string | null;
  clear_len_m: number | null;
  component_alias: string | null;
  meta: Record<string, unknown>;
}

export interface SceneManifestKeepout {
  part_id: string;
  label: string;
  component_alias: string | null;
  aabb_m: { min: [number, number, number]; max: [number, number, number] };
  centroid_m: [number, number, number];
  size_m: [number, number, number];
}

export interface SceneManifestOptions extends ExportGLBOptions {
  glbBytes?: Uint8Array | ArrayBuffer;
  glbPath?: string;
  reportPath?: string;
  units?: 'mm' | 'in_frac' | 'both';
  fractionDenom?: number;
  artifacts?: {
    cut_list_svg?: string | null;
    sheet_nest_svg?: string | null;
    shop_md?: string | null;
    threemf?: string | null;
    dxf?: string | null;
  };
}

export interface SceneManifest {
  schema_version: 1;
  generator: string;
  generator_version: string;
  origin_convention: 'floor_center_y_up_m' | 'world_y_up_m';
  title: string;
  domain: string;
  glb_path: string;
  glb_sha256: string;
  report_path: string;
  ready_to_ship: boolean;
  units_display: { units: 'mm' | 'in_frac' | 'both'; fraction_denom: number };
  origin_offset_mm: [number, number, number];
  envelope_m: { min: [number, number, number]; max: [number, number, number] };
  materials: Array<{
    tag: string;
    label: string;
    base_color_linear: [number, number, number, number];
    roughness: number;
    metallic: number;
  }>;
  parts: SceneManifestPart[];
  components: SceneManifestComponent[];
  ports: Record<string, SceneManifestPort>;
  sourcing: {
    items: SceneManifestSourcingItem[];
    total_usd: number;
    total_items: number;
  };
  keepouts: SceneManifestKeepout[];
  poses: Record<string, {
    parts: Array<{
      part_id: string;
      delta_translation_m: [number, number, number];
      centroid_m: [number, number, number];
      aabb_m: { min: [number, number, number]; max: [number, number, number] };
    }>;
  }>;
  parity_scores: Array<Record<string, unknown>>;
  artifacts: {
    cut_list_svg: string | null;
    sheet_nest_svg: string | null;
    shop_md: string | null;
    threemf: string | null;
    dxf: string | null;
  };
}

export interface Solid {
  readonly verts: Float64Array;
  readonly tris: Uint32Array;
  readonly name: string;
  readonly color: [number, number, number];
  readonly roughness: number;
  readonly metalness: number;
  readonly material: string;
  readonly role?: SolidRole;
  readonly pullAxis?: [number, number, number];
  readonly printOrient?: 'auto' | [number, number, number];
  readonly explodeDir?: [number, number, number];
  readonly slicerMeta?: SlicerPartMeta;
  readonly feaMembers?: string[];
  readonly modifierInfo?: ModifierInfo;
  readonly modifierHistory?: Array<ModifierInfo | { kind: 'boolean'; op: 'subtract' | 'union' | 'intersect'; tools: string[] }>;
  withMeta(meta: SolidMeta & { slicerMeta?: SlicerPartMeta | null }): Solid;
  withSlicerMeta(slicerMeta: SlicerPartMeta | null): Solid;
  isEmpty(): boolean;
  bbox(): BoundingBox;
  /** Translates vertically so min.y equals `y` (default 0). */
  restOnFloor(y?: number): Solid;
  /** Centers horizontally in XZ at `(x, z)` keeping Y unchanged. */
  centerXZ(x?: number, z?: number): Solid;
  /** Translates vertically so min.y rests on `other.bbox().max[1] + gap`. */
  placeOnTopOf(other: Solid, gap?: number): Solid;
  /** Declarative single-call alignment along X, Y, and/or Z. */
  align(spec: AlignSpec): Solid;
  translate(tx: number, ty: number, tz: number): Solid;
  rotateX(deg: number): Solid;
  rotateY(deg: number): Solid;
  rotateZ(deg: number): Solid;
  scale(sx: number, sy?: number, sz?: number): Solid;
  transform3x3(mat9: ArrayLike<number>): Solid;
  /** Transforms vertices by a row-major 4x4 affine matrix (`m[r*4+c]`), flipping winding when `det3(m) < 0`. */
  transform(mat4: ArrayLike<number>): Solid;
  /** Mirrors across `'x'|'yz'`, `'y'|'xz'`, `'z'|'xy'`, or `{ normal, origin? }`, flipping winding to keep manifold outward normals. */
  mirror(plane?: MirrorPlane): Solid;
  /** Repeats this solid `count` times with `[dx, dy, dz]` step (returns `Solid[]` when `opts.asArray === true`). */
  linearPattern(count: number, step: [LengthInput, LengthInput, LengthInput], opts: LinearPatternOptions & { asArray: true }): Solid[];
  linearPattern(count: number, step: [LengthInput, LengthInput, LengthInput], opts?: LinearPatternOptions & { asArray?: false }): Solid;
  linearPattern(count: number, step: [LengthInput, LengthInput, LengthInput], opts?: LinearPatternOptions): Solid | Solid[];
  /** Repeats this solid `count` times around `opts.axis` and `opts.center` (returns `Solid[]` when `opts.asArray === true`). */
  circularPattern(count: number, opts: CircularPatternOptions & { asArray: true }): Solid[];
  circularPattern(count: number, opts?: CircularPatternOptions & { asArray?: false }): Solid;
  circularPattern(count: number, opts?: CircularPatternOptions): Solid | Solid[];
  /** Returns a `Frame3D` centered on the extreme face of this solid along `face` with outward `zAxis`. */
  faceFrame(face?: FaceName | [number, number, number]): Frame3D;
  /** Watertight, coplanar-safe 3D Solid Boolean CSG in zero-import blood_poly.wasm. */
  boolean(op: SolidBooleanOp | 0 | 1 | 2, other: Solid, meta?: SolidMeta | null): Solid;
  union(other: Solid, meta?: SolidMeta | null): Solid;
  subtract(other: Solid, meta?: SolidMeta | null): Solid;
  intersect(other: Solid, meta?: SolidMeta | null): Solid;
  /** Watertight 3D edge chamfer (segments=1) or circular fillet (segments>=2) in blood_poly.wasm v104. */
  chamfer(distance: number, opts?: ChamferOptions): Solid;
  /** Smooth rational circular 3D edge fillet (default segments=4) in blood_poly.wasm v104. */
  fillet(radius: number, opts?: ChamferOptions): Solid;
  /** Rank-aware QEF mitered hollow shelling (closed, open-face, inward, outward) in blood_poly.wasm v104. */
  shell(thickness: number, opts?: ShellOptions): Solid;
  /** Closed outward-CCW 3D convex hull via Blood-native Quickhull. */
  convexHull(meta?: SolidMeta | null): Solid;
  /** Projects 3D mesh onto XZ plane as a conservative 2D CrossSection footprint (with holes/concavities). */
  footprint2D(gridRes?: number): CrossSection;
  /** Extracts a 2D CrossSection (saved `_profile2D` for straight extrudes, or mid-height slice recovering boolean holes). */
  extractProfile2D(opts?: { axis?: 'x' | 'y' | 'z'; forceSlice?: boolean }): CrossSection;
  /** Multi-axis Quickhull resting-facet print auto-orientation minimizing supports & overhangs. */
  autoOrient(opts?: { maxOverhangDeg?: number; bedYTol?: number }): AutoOrientResult;
  /** Full 2.5D horizontal mesh slicer estimating walls, skins, sparse infill, supports, mass & time. */
  slice(opts?: SliceOptions): SliceReport;
  /** Extract single horizontal layer Y toolpaths (contours, wall loops, hatch, thin-wall hits). */
  sliceLayer(opts?: SliceLayerOptions): SliceLayerResult;
  validate(): MeshReport;
  analyzeOverhangs(maxOverhangDeg?: number, bedYTol?: number): DfmReport;
  analyzeMoldDraft(pullDir?: [number, number, number], minDraftDeg?: number): DfmReport;
  /** Exact 3D BVH + strict-interior Möller 1997 interference & containment check. */
  intersects(other: Solid, tol?: number): InterferenceResult;
  toBinarySTL(): Uint8Array;
}

export interface FrameDiagnostic {
  kind: 'SINGULAR_DOF' | 'SINGULAR_MEMBER_RELEASE' | 'ZERO_LENGTH_MEMBER' | 'DEGENERATE_SECTION' | 'NO_SUPPORTS' | 'INVALID_MODEL' | 'UNSTABLE' | 'INVALID';
  node?: string;
  dof?: NodalLoadDir;
  member?: string;
  section?: string;
  pivot?: number;
  hint: string;
}

export interface FrameHotspot {
  name: string;
  section: string;
  material: string;
  peakVmStress: number;
  safetyFactor: number;
  peakUtilization: number;
  peakDisp: number;
  governingCombo?: string | null;
}

export type WeldGradeId = 'er70s6' | 'e7018' | 'e6011' | 'er4043';
export type BoltGradeId = 'grade_5' | 'grade_8' | 'a325' | 'a307' | 'class_8_8' | 'class_10_9';

export interface WeldProps {
  name: string;
  fExx: number;
  defaultLegMm: number;
}

export interface BoltProps {
  name: string;
  fUb: number;
  threadsInShear: boolean;
}

export type EffectiveLengthKSpec = number | { k?: number; ky?: number; kz?: number };

export interface BucklingMemberResult {
  name: string;
  governingCombo?: string | null;
  pCompN: number;
  pCrN: number;
  kEff: number;
  ky?: number;
  kz?: number;
  slenderness: number;
  bucklingSF: number;
  utilization: number;
  critAxis: 'y' | 'z';
}

export interface BucklingReport {
  summary: {
    minBucklingSF: number;
    governingMember: string | null;
    governingCombo?: string | null;
    maxSlenderness: number;
    compressedMembers: number;
  };
  members?: BucklingMemberResult[];
  hotspots: Array<{
    name: string;
    kEff: number;
    ky?: number;
    kz?: number;
    slenderness: number;
    pCompN: number;
    pCrN: number;
    bucklingSF: number;
    utilization: number;
    critAxis?: 'y' | 'z';
    governingCombo?: string | null;
  }>;
}

export interface JointSpec {
  label?: string;
  name?: string;
  type?: 'weld' | 'bolt' | 'pin' | 'clevis' | 'shear_pin' | 'wood_screw' | 'lag_bolt' | 'pocket_screw' | 'pocket_hole';
  fastener?: FastenerId | string;
  stockThickMm?: LengthInput;
  member?: string;
  end?: 'i' | 'j';
  /** Required without a solved member. Overrides its end forces when supplied. */
  forces?: [number, number, number, number, number, number];
  /** Catalog ID (case-insensitive). Omit or pass null for custom strength via fExx. */
  weldGrade?: WeldGradeId | string | null;
  legMm?: LengthInput;
  fExx?: number;
  pattern?: 'all_around' | 'two_parallel' | 'single';
  connectedMember?: string | string[];
  matingWallMm?: LengthInput;
  b?: LengthInput;
  h?: LengthInput;
  length?: LengthInput;
  grade?: BoltGradeId | string;
  diaMm?: LengthInput;
  count?: number;
  nBolts?: number;
  shearPlanes?: number;
  fUb?: number;
  threadsInShear?: boolean;
  axialInShear?: boolean;
  clevis?: boolean;
  plateThickMm?: LengthInput;
  plateFu?: number;
  spacingMm?: LengthInput;
  woodCheck?: boolean;
  embedMm?: LengthInput;
  woodSg?: number;
}

export interface JointCheckItem {
  label: string;
  type: 'weld' | 'bolt' | 'pin' | 'wood_screw' | 'lag_bolt' | 'pocket_screw' | string;
  demandMpa: number;
  capacityMpa: number;
  utilization: number;
  safetyFactor: number;
  mode: 'weld_throat' | 'bolt_shear' | 'bolt_tension' | 'bolt_combined' | 'bolt_bearing' | 'pin_shear' | 'pin_bearing' | 'wood_withdrawal' | 'wood_bearing' | 'wood_combined' | 'prohibited_mdf' | 'prohibited_non_wood' | string;
  auxStressMpa?: number;
  fastener?: string;
  effectiveEmbedMm?: number;
  compositeDerate?: { material: string; withdrawal: number; bearing: number };
  pocketDerate?: { withdrawal: number; bearing: number };
  prohibited?: boolean;
  prohibitedReason?: string;
  throatMm?: number;
  legMm?: number;
  pattern?: string;
  weldGrade?: string | null;
  /** Filler strength used for the weld check, in MPa. */
  fExx?: number;
  memberWallMm?: number;
  minConnectedWallMm?: number;
  wallWarning?: string;
  capacityBasis?: string;
  bearingStressMpa?: number;
  shearStressMpa?: number;
  diaMm?: number;
  count?: number;
  grade?: string | null;
  axialInShear?: boolean;
  shearPlanes?: number;
  plateThickMm?: number;
  withdrawalCapN?: number;
  bearingCapN?: number;
  woodSg?: number;
  embedMm?: number;
  governingCombo?: string;
}

export interface JointCheckReport {
  ok: boolean;
  prohibitedCount?: number;
  summary: {
    minJointSF: number;
    maxUtilization: number;
    governingJoint: string | null;
    governingJointCombo?: string;
  };
  joints: JointCheckItem[];
  warnings?: string[];
}

export interface FeaConfig {
  combos: Array<{ name: string; factors: Record<string, number> }>;
  explicitKCount: number;
  kEffValues: number[];
  jointCount: number;
}

export interface LoadComboDef {
  name: string;
  factors: Record<string, number>;
}

export interface EnvelopeComboSummary {
  name: string;
  maxDisp: number;
  maxVmStress: number;
  minSafetyFactor: number;
  minBucklingSF: number;
  governingStressMember: string | null;
  /** Null when no member is compressed. A compressed member can have a capped SF of 999. */
  governingBucklingMember: string | null;
}

export interface EnvelopeMemberResult {
  name: string;
  peakVmStress: number;
  minSafetyFactor: number;
  governingStressCombo: string | null;
  maxDisp: number;
  maxCompAxial: number;
  maxTensAxial: number;
  pCrN: number;
  minBucklingSF: number;
  governingBucklingCombo: string | null;
  maxShear: number;
  maxMoment: number;
  kEff: number;
  endForces: number[];
}

export interface EnvelopeReport {
  ok: boolean;
  status: 'OK' | 'UNSTABLE' | 'INVALID';
  statusCode?: number;
  diagnostic?: FrameDiagnostic;
  summary?: {
    maxDisp: number;
    maxVmStress: number;
    minSafetyFactor: number;
    totalMassKg: number;
    minBucklingSF: number;
    governingStressCombo: string | null;
    governingDispCombo: string | null;
    governingBucklingCombo: string | null;
  };
  governingStressCombo?: string | null;
  governingDispCombo?: string | null;
  governingBucklingCombo?: string | null;
  combos?: EnvelopeComboSummary[];
  members?: EnvelopeMemberResult[];
}

export interface SweepVariant {
  secIdx?: number[];
  memberSections?: Record<string, number | string>;
  nodeXYZ?: number[];
  nodes?: Record<string, [number, number, number]>;
  distW?: number[];
  loadScale?: number;
  balance?: { hitchX: number; axleX: number; payloadKg: number; payloadX: number; extraAxleKg?: number };
}

export interface SweepResult {
  ok: boolean;
  statusCode: number;
  maxDisp: number;
  maxVmStress: number;
  minSafetyFactor: number;
  totalMassKg: number;
  minBucklingSF: number;
  governingComboIdx: number;
  tongueWeightPct: number;
}

export interface FrameSolveResult {
  ok: boolean;
  status: 'OK' | 'UNSTABLE' | 'INVALID';
  statusCode: number;
  /** Present when ok === false; pinpoints exact offending node/DOF/member/section + fix hint. */
  diagnostic?: FrameDiagnostic;
  warnings?: string[];
  hotspots?: FrameHotspot[];
  buckling?: BucklingReport | null;
  joints?: JointCheckReport | null;
  envelopes?: EnvelopeReport | null;
  summary?: { maxDisp: number; maxVmStress: number; minSafetyFactor: number; totalMassKg: number; minBucklingSF?: number; governingBucklingMember?: string | null; governingStressCombo?: string | null };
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

export interface InlineSectionSpec {
  name?: string;
  b: LengthInput;
  h: LengthInput;
  t?: LengthInput;
  a?: number;
  iy?: number;
  iz?: number;
  j?: number;
  sy?: number;
  sz?: number;
  ct?: number;
}

export interface FrameModel {
  addNode(name: string, x: number, y: number, z: number): this;
  defSupport(name: string, dx: boolean, dy: boolean, dz: boolean, rx?: boolean, ry?: boolean, rz?: boolean): this;
  /** Accepts either `(alias, MaterialId | MaterialProps)` or 1-arg catalog shorthand `addMaterial('steel_a500b')`. */
  addMaterial(name: MaterialId | string, props?: MaterialId | MaterialProps): this;
  setMaterial(name: string, props: MaterialId | MaterialProps): this;
  /** Accepts `(alias, SectionId | SectionProps | InlineSectionSpec)` or 1-arg catalog shorthand `addSection('rhs_2x4x0120')`. */
  addSection(name: SectionId | string, props?: SectionId | SectionProps | InlineSectionSpec): this;
  setSection(name: string, props: SectionId | SectionProps | InlineSectionSpec): this;
  addMember(name: string, ni: string, nj: string, mat: string, sec: string, rotationDeg?: number, releases?: boolean[] | null, effectiveLengthK?: EffectiveLengthKSpec, effectiveLengthKy?: number, effectiveLengthKz?: number): this;
  setMemberSection(memberName: string, secName: string): this;
  setMemberK(memberName: string, k: EffectiveLengthKSpec): this;
  setMemberEffectiveK(memberName: string, kSpec: EffectiveLengthKSpec): this;
  defReleases(name: string, r: boolean[]): this;
  addNodalLoad(node: string, dir: NodalLoadDir, mag: number, caseName?: string): this;
  addMemberPtLoad(member: string, dir: MemberPtLoadDir, mag: number, x: number, caseName?: string): this;
  addMemberDistLoad(member: string, dir: MemberDistLoadDir, w1: number, w2: number, x1?: number, x2?: number | null, caseName?: string): this;
  solve(comboFactors?: Record<string, number>, nStations?: number): FrameSolveResult;
  checkBuckling(solveRes: FrameSolveResult): BucklingReport | null;
  checkJoints(solveRes: FrameSolveResult, jointSpecs?: JointSpec[]): JointCheckReport;
  solveEnvelopes(combos: LoadComboDef[] | Record<string, Record<string, number>>, nStations?: number): EnvelopeReport;
  sweep(variants: SweepVariant[], opts?: { combos?: LoadComboDef[] | Record<string, Record<string, number> | number>; useSentinelX2?: boolean }): SweepResult[];
}

export interface CutItem {
  label?: string;
  name?: string;
  length?: LengthInput;
  len?: LengthInput;
  qty?: number;
  count?: number;
  miterStart?: number;
  miterEnd?: number;
  section?: string;
  material?: string;
  note?: string;
}

export interface CutListResult {
  stockLen: number;
  kerf: number;
  endTrim?: number;
  isCenterline?: boolean;
  sticksUsed: number;
  totalStockLen: number;
  totalUsedLen: number;
  wastePct: number;
  sticks: Array<{
    stick: number;
    section?: string;
    stockLen: number;
    endTrim?: number;
    cuts: CutItem[];
    used: number;
    kerfLoss: number;
    rem: number;
  }>;
}

export type PoseAnchor =
  | string
  | [LengthInput, LengthInput, LengthInput]
  | { part?: string; point?: [LengthInput, LengthInput, LengthInput]; local?: [LengthInput, LengthInput, LengthInput] };

export interface TrackBetweenSpec {
  a: PoseAnchor;
  b: PoseAnchor;
  anchorEnd?: 'a' | 'b' | 'both' | string;
  mode?: 'rigid' | 'telescope' | 'stretch' | string;
  rodPart?: string;
  minLen?: LengthInput;
  maxLen?: LengthInput;
  offsetA?: LengthInput;
  offsetB?: LengthInput;
  applyToBase?: boolean;
}

export interface AssemblyPosePartOverride {
  pivot?: [number, number, number] | 'center';
  rotate?: [AngleInput, AngleInput, AngleInput];
  translate?: [LengthInput, LengthInput, LengthInput];
  tRange?: [number, number];
  stage?: number;
  parent?: string;
  visible?: boolean;
  hidden?: boolean;
  trackBetween?: TrackBetweenSpec;
}

export interface AssemblyPoseSpecObject {
  sweepSteps?: number;
  stages?: number;
  transforms?: Record<string, AssemblyPosePartOverride>;
  [partName: string]: AssemblyPosePartOverride | number | Record<string, AssemblyPosePartOverride> | undefined;
}

export type AssemblyPoseConfig = Record<string, AssemblyPosePartOverride> | AssemblyPoseSpecObject;

export interface SweepInterferenceEntry {
  partA: string;
  partB: string;
  firstT: number;
  worstT: number;
  maxPenetration: number;
  hitSteps: number;
  samplePoint: [number, number, number];
}

export interface PoseLinkageResult {
  part: string;
  rodPart?: string;
  mode: string;
  anchorEnd: string;
  baseLenMm: number;
  endLenMm: number;
  /** Minimum across the base, intermediate samples and endpoint. */
  minObservedMm: number;
  /** Maximum across the base, intermediate samples and endpoint. */
  maxObservedMm: number;
  inRange?: boolean;
  minLenMm?: number;
  maxLenMm?: number;
}

export interface StrokeViolationEntry {
  part: string;
  rodPart?: string;
  kind: 'bottom_out' | 'over_stroke' | string;
  actualLen: number;
  limitLen: number;
  atT: number;
}

export interface AssemblyPoseSummary {
  ok: boolean;
  tolMm: number;
  interferenceCount: number;
  interferences: AssemblyInterference[];
  dimensionsMm: string;
  sizeMm?: [number, number, number];
  sweepSteps?: number;
  sweepInterferenceCount?: number;
  sweepInterferences?: SweepInterferenceEntry[];
  linkages?: PoseLinkageResult[];
  strokeViolations?: StrokeViolationEntry[];
}

export interface AssemblyPoseEntry extends AssemblyPoseSummary {
  parts: Solid[];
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

export interface BomItem {
  item: string;
  qty: string;
  note?: string;
}

export interface PartSummary {
  name: string;
  material: string;
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
  volumeCm3: number;
  watertight: boolean;
  openEdges: number;
  role?: SolidRole;
  exportable?: boolean;
}

export interface DetachedPart {
  part: string;
  nearestPart: string;
  gapMm: number;
}

export interface GoalEvaluationOptions {
  sliceOpts?: SliceOptions;
  bedOpts?: Pick<PrintBedOptions, 'bedW' | 'bedD'>;
  dxfOpts?: DxfExportOptions;
}

export interface GoalCheck {
  name: string;
  pass: boolean;
  /** Inapplicable checks pass by construction. Missing evidence never passes. */
  outcome: 'pass' | 'fail' | 'missing' | 'inapplicable';
  targetChanged?: boolean;
  status?: 'PASS' | 'FAIL' | 'NA';
  applicable?: boolean;
  naReason?: string | null;
  actual: unknown;
  target: unknown;
  hint: string | null;
}

export interface GoalEvalResult {
  goals: NonNullable<OptimizeGoalSpec['constraints']>;
  metAllGoals: boolean;
  passedCount: number;
  totalCount: number;
  failedGoals: string[];
  naGoals?: string[];
  checks: GoalCheck[];
}

export interface RecommendedView {
  view?: BlueprintView;
  section?: string;
  sectionPct?: number;
  layerY?: number;
  colorBy?: BlueprintColorBy;
  reason: string;
}

export interface GoalsFlipped {
  passed: string[];
  regressed: string[];
  stillFailing: string[];
  thresholdChanged?: string[];
}

export type DiagnosticSeverity = 'input_error' | 'blocker' | 'warning' | 'info';
export type DiagnosticDomain = 'input' | 'geometry' | 'pose' | 'fea' | 'joint' | 'dfm' | 'balance' | 'runtime';

export interface DiagnosticCatalogEntry {
  readonly code: string;
  readonly domain: DiagnosticDomain;
  readonly defaultSeverity: DiagnosticSeverity;
  readonly defaultFix: string;
}

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  domain: DiagnosticDomain;
  message: string;
  target?: string;
  actual?: unknown;
  expected?: unknown;
  fix?: string;
  validOptions?: string[];
  meta?: Record<string, unknown>;
}

export interface DiagnosticDiffEntry {
  code: string;
  severity: DiagnosticSeverity;
  domain: DiagnosticDomain;
  target?: string;
  message: string;
}

export interface ForgeErrorPayload {
  ok: false;
  error: string;
  code: string;
  severity: DiagnosticSeverity;
  domain: DiagnosticDomain;
  target?: string;
  actual?: unknown;
  expected?: unknown;
  fix?: string;
  validOptions?: string[];
  meta?: Record<string, unknown>;
}

export interface BriefChange {
  name: string;
  kind: 'added' | 'changed' | 'removed' | 'disabled';
  before: unknown;
  after: unknown;
  unit?: string;
}

export interface BuildReview {
  briefRevision: number;
  thresholdChanged: string[];
  goalChanges?: BriefChange[];
  exemptions?: Record<string, unknown>;
  originalBrief?: {
    goals: BuildReview['goals'];
    exemptions?: Record<string, unknown>;
    changes: BriefChange[];
    status: BuildReview['status'] | 'UNVERIFIED';
    readyToShip: boolean;
    failedGoals: string[];
    reason?: string;
  };
  readyToShip: boolean;
  status: 'READY' | 'NEEDS_CHANGES' | 'FAILED_BUILD';
  warningCount: number;
  goals: NonNullable<OptimizeGoalSpec['constraints']>;
  metAllGoals: boolean;
  passedGoals: number;
  totalGoals: number;
  failedGoals: string[];
  goalChecks: GoalCheck[];
  goalsFlipped: GoalsFlipped | null;
  recommendedViews: RecommendedView[];
  blockers?: string[];
  blockerCodes?: string[];
  diagnosticCounts?: { blocker: number; warning: number; info: number };
  nextAction: string;
}

export interface SliceDelta {
  beforeMassG: number | null;
  afterMassG: number | null;
  deltaMassG: number | null;
  beforeSupportG: number | null;
  afterSupportG: number | null;
  deltaSupportG: number | null;
  beforeTimeMin: number | null;
  afterTimeMin: number | null;
  deltaTimeMin: number | null;
  beforeThinWallLayers: number | null;
  afterThinWallLayers: number | null;
  deltaThinWallLayers: number | null;
}

export interface DxfExportMeta {
  kerf: number;
  toolRadius: number;
  dogbone: 'none' | 'dogbone' | 'tbone_x' | 'tbone_y' | string;
  clearGapMm?: number;
  minRecommendedGapMm?: number;
  ok: boolean;
}

export interface ReportDiff {
  okChanged: boolean;
  beforeOk: boolean;
  afterOk: boolean;
  metricsDelta: Record<string, { before: string | number | boolean | null; after: string | number | boolean | null; delta: number | null }>;
  partsAdded: string[];
  partsRemoved: string[];
  partsMoved: Array<{ name: string; centerShiftMm: number; sizeShiftMm: number; volumeDeltaCm3: number }>;
  slicerMetaDelta: Array<{ name: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>;
  feaDelta: {
    beforeMaxVm: number | null; afterMaxVm: number | null; deltaMaxVm: number | null;
    beforeSF: number | null; afterSF: number | null; deltaSF: number | null;
    beforeMaxDisp: number | null; afterMaxDisp: number | null; deltaMaxDisp: number | null;
    beforeBucklingSF?: number | null; afterBucklingSF?: number | null; deltaBucklingSF?: number | null;
    beforeJointSF?: number | null; afterJointSF?: number | null; deltaJointSF?: number | null;
  } | null;
  feaConfigDelta: {
    combosChanged: boolean;
    beforeCombos?: Array<{ name: string; factors: Record<string, number> }> | null;
    afterCombos?: Array<{ name: string; factors: Record<string, number> }> | null;
    kEffChanged: boolean;
    beforeKEffValues?: number[] | null;
    afterKEffValues?: number[] | null;
    beforeExplicitKCount?: number | null;
    afterExplicitKCount?: number | null;
    jointsChanged: boolean;
    beforeJointCount?: number;
    afterJointCount?: number;
    jointsAdded?: string[];
    jointsRemoved?: string[];
    jointsModified?: Array<{ label: string; before: Record<string, unknown>; after: Record<string, unknown> }>;
  } | null;
  balanceDelta: {
    beforeTonguePct: number | null; afterTonguePct: number | null; deltaTonguePct: number | null;
    beforeInSafeBand: boolean | null; afterInSafeBand: boolean | null;
  } | null;
  cutListDelta: {
    beforeSticks: number | null; afterSticks: number | null; deltaSticks: number | null;
    beforeWastePct: number | null; afterWastePct: number | null; deltaWastePct: number | null;
  } | null;
  sheetNestDelta: {
    beforeSheets: number | null; afterSheets: number | null; deltaSheets: number | null;
    beforeWastePct: number | null; afterWastePct: number | null; deltaWastePct: number | null;
  } | null;
  sliceDelta: SliceDelta | null;
  thresholdChanged: string[];
  goalChanges?: BriefChange[];
  componentChanges?: Array<{
    as: string;
    kind: 'component' | 'preset';
    before: ComponentSource | null;
    after: ComponentSource | null;
  }>;
  goalsFlipped: GoalsFlipped | null;
  interferenceDelta: {
    beforeCount: number; afterCount: number; deltaCount: number;
  };
  warningsAdded: string[];
  warningsResolved: string[];
  diagnosticsAdded: DiagnosticDiffEntry[];
  diagnosticsResolved: DiagnosticDiffEntry[];
}

export interface AssemblyThresholds {
  minSafetyFactor?: number;
  minBucklingSF?: number;
  minJointSF?: number;
  maxOverhangDeg?: number;
  minDraftDeg?: number;
  pullDir?: [number, number, number];
  checkOverhang?: boolean;
  checkDraft?: boolean;
  allowFloatingParts?: boolean;
  floatingTolMm?: number;
  checkInterference?: boolean;
  strictInterference?: boolean;
  interferenceTolMm?: number;
}

export interface StabilityLoadSpec {
  name?: string;
  label?: string;
  massKg?: MassInput;
  mass?: MassInput;
  pos?: [LengthInput, LengthInput, LengthInput];
}

export interface StabilitySpec {
  /** Measured or sliced masses by solid name in kg, replacing volume estimates for stability. */
  partMassKg?: Record<string, MassInput>;
  loads?: StabilityLoadSpec[];
  tippingForceN?: ForceInput;
  tippingForce?: ForceInput;
  heightY?: LengthInput;
  height?: LengthInput;
  directions?: Array<[number, number]>;
  minTippingSF?: number;
}

export interface StabilityReport {
  ok: boolean;
  totalMassKg: number;
  cgMm: [number, number, number];
  supportPolygonXZ: Array<[number, number]>;
  minTippingSF: number;
  governingDirection: [number, number];
  minTippingSFTarget: number;
  tippingForceN: number;
  heightYMm: number;
  cases: Array<{
    direction: [number, number];
    edgeDistMm: number;
    restoringMomentNmm: number;
    overturningMomentNmm: number;
    tippingSF: number;
  }>;
}

export interface PrintOrientedSummary {
  flaggedPartsChecked: number;
  minOverhangAreaMm2: number;
  suggestions: Array<{
    part: string;
    tiltDeg: number;
    supportSavedPct: number;
    overhangAreaMm2: number;
  }>;
}

export interface AssemblyReport {
  componentChanges?: ReportDiff['componentChanges'];
  ok: boolean;
  domain: string;
  title: string;
  defaultMode: 'pbr' | 'mold_draft' | 'fea';
  parts: Array<{ solid: Solid; overhangRisk: Float32Array; draftRisk: Float32Array }>;
  exportParts: Solid[];
  partReports: Array<MeshReport & { name: string; dfm?: DfmReport }>;
  partsSummary: PartSummary[];
  detachedParts: DetachedPart[];
  interferences: AssemblyInterference[];
  interferenceChecked: boolean;
  interferenceTolMm: number;
  /** Re-evaluate the verified geometry without changing the original report. */
  measureBaseInterferences(tolMm?: number): AssemblyInterference[];
  measurePoseInterferences(name: string, tolMm?: number): AssemblyPoseSummary;
  metrics: {
    sweepInterferences?: number;
    poseInterferences?: number;
    strokeViolationCount?: number;
    minTippingSF?: number;
    deckSlopeDeg?: number;
    pedestalMode?: string;
    pedestalHeightMm?: number;
    totalHeightMm?: number;
    postMaterial?: string;
    [key: string]: string | number | boolean | undefined;
  };
  dfm: (Record<string, unknown> & { printOrientedSummary?: PrintOrientedSummary }) | null;
  fea: FrameSolveResult | null;
  feaHotspots: FrameHotspot[];
  feaBuckling?: BucklingReport | null;
  feaJoints?: JointCheckReport | null;
  feaEnvelopes?: EnvelopeReport | null;
  feaConfig?: FeaConfig | null;
  feaWarnings: string[];
  balance: TrailerBalanceResult | null;
  stability?: StabilityReport | null;
  cutList: CutListResult | null;
  cutListsBySection?: Record<string, CutListResult>;
  printParts?: Solid[];
  sheetNest: SheetNestResult | null;
  bom: BomItem[];
  ports?: Record<string, PortJSON>;
  components?: Array<Record<string, unknown> & { sources?: ComponentSource[] }>;
  component?: (Record<string, unknown> & { sources?: ComponentSource[] }) | null;
  exemptions?: Record<string, unknown>;
  hardwareBom?: HardwareBomRollup | null;
  poses?: Record<string, AssemblyPoseEntry>;
  poseSummary?: Record<string, AssemblyPoseSummary>;
  envelopeMm?: [number, number, number];
  diagnostics: Diagnostic[];
  warnings: string[];
  hints: string[];
  camera: { yaw: number; pitch: number; dist: number; target: [number, number, number] };
  toJSON(): Record<string, unknown>;
  toSTL(): Uint8Array;
  to3MF(titleOrOpts?: string | Export3MFOptions): Uint8Array;
  /** Export canonical +Y-up SI-meter glTF 2.0 binary (.glb) with 1-to-1 part node names. */
  toGLB(opts?: ExportGLBOptions): Uint8Array;
  /** Build Contract 2 scene manifest linking GLB nodes to cuts, BOM, FEA, poses, and explode vectors. */
  toSceneManifest(opts?: SceneManifestOptions): SceneManifest;
  /** Blood-rasterized 4-view dimensioned orthographic + isometric SVG blueprint (no browser needed). */
  toBlueprintSVG(opts?: BlueprintSvgOptions): string;
  /** Blood-rasterized composite PNG blueprint (zero-dep RGB PNG bytes). */
  toBlueprintPNG(opts?: BlueprintPngOptions): Uint8Array;
  /** Blood-rasterized side-by-side pose comparison PNG (defaults to Base vs first terminal non-intermediate pose; CLI `--pose-a` / `--pose-b`). */
  toPoseComparePNG?(opts?: PoseCompareOptions): Uint8Array;
  /** Dimensioned SVG cutting map for sheetNest (empty string if none). */
  toSheetNestSVG(opts?: SheetNestSvgOptions): string;
  toCutListSVG(opts?: CutListSvgOptions): string;
  /** AutoCAD R12 DXF for sheetNest (empty string if none). */
  toDXF(opts?: DxfExportOptions): string;
  /** 1:1 mm hairline laser/CNC cut SVG for sheetNest/polyNest (empty string if none). */
  toCutSVG?(opts?: DxfExportOptions): string;
  /** Auto-orient and polygon- or MaxRects-pack exportable parts onto 3D printer build plate(s). */
  toPrintBed(opts?: PrintBedOptions): PrintBedResult;
  /** Ready-to-fabricate shop build packet Markdown (`README_SHOP.md`). */
  toShopMarkdown(opts?: ShopMarkdownOptions): string;
  /** 2.5D mesh slice report (prefers merged printParts when present). */
  slice(opts?: SliceOptions): SliceReport;
  /** Headless 2.5D layer preview SVG. */
  toLayerSVG(opts?: SliceLayerOptions): string;
  /** Blood-rasterized 2.5D layer preview PNG. */
  toLayerPNG(opts?: SliceLayerOptions): Uint8Array;
  /** Ejected runnable ESM codemode script (present on declarative builds). */
  toCodemode?(): string;
  /** Normalized declarative design spec (present on declarative builds). */
  spec?: DesignSpec;
  /** Optional closed-loop goal acceptance review (present when goals are evaluated). */
  review?: BuildReview | null;
  /** Optional DXF toolpath metadata populated during DXF export / clearance checking. */
  dxfExportMeta?: DxfExportMeta | null;
}

export type LengthInput = number | string;
export type MassInput = number | string;
export type ForceInput = number | string;
export type AngleInput = number | string;

export interface BuilderSchemaEntry {
  description: string;
  params: Record<string, { type: string; default: unknown; note?: string }>;
  example: Record<string, unknown>;
}

export interface EnclosureBossSpec {
  x: LengthInput;
  z: LengthInput;
  h?: LengthInput;
  screw?: 'M2' | 'M2.5' | 'M3' | 'M4' | 'M5' | 'M6' | string;
  insert?: boolean;
}

export interface EnclosureSpec {
  kind: 'enclosure';
  title?: string;
  length?: LengthInput;
  width?: LengthInput;
  height?: LengthInput;
  wall?: LengthInput;
  floor?: LengthInput;
  cornerR?: LengthInput;
  edgeChamfer?: LengthInput;
  edgeFillet?: LengthInput;
  material?: MaterialId | string;
  bodyColor?: [number, number, number] | string;
  lidMaterial?: MaterialId | string;
  lidColor?: [number, number, number] | string;
  lidType?: 'recessed' | 'flat' | 'none';
  lidThickness?: LengthInput;
  lidClearance?: LengthInput;
  lidGap?: LengthInput;
  mountingEars?: boolean;
  earHoleDia?: LengthInput;
  bosses?: 'corners' | false | Array<{ x: LengthInput; z: LengthInput; h?: LengthInput; insert?: boolean }>;
  pcbBosses?: EnclosureBossSpec[];
  bossGussets?: boolean;
  bossScrew?: 'M2' | 'M2.5' | 'M3' | 'M4' | 'M5' | 'M6' | string;
  bossInsert?: boolean;
  bossMode?: 'standoff' | 'lid';
  lidCounterbore?: boolean;
  cutouts?: Array<Record<string, unknown>>;
  bedW?: LengthInput;
  bedD?: LengthInput;
  strictInterference?: boolean;
  [key: string]: unknown;
}

export interface WorkbenchSpec {
  kind: 'workbench';
  title?: string;
  length?: LengthInput;
  depth?: LengthInput;
  height?: LengthInput;
  load?: ForceInput;
  racking?: ForceInput;
  topPlies?: number;
  plyThickness?: LengthInput;
  legSection?: SectionId | string;
  apronSection?: SectionId | string;
  material?: MaterialId | string;
  lowerShelf?: boolean;
  shelfHeight?: LengthInput;
  effectiveLengthK?: number;
  bracing?: 'none' | 'knee';
  lumberStockLen?: LengthInput;
  sheetW?: LengthInput;
  sheetH?: LengthInput;
  kerf?: LengthInput;
  endTrim?: LengthInput;
  sheetGap?: LengthInput | null;
  sheetMargin?: LengthInput;
  combos?: LoadComboDef[] | Record<string, number | Record<string, number>>;
  joints?: JointSpec[];
  minSafetyFactor?: number;
  minBucklingSF?: number;
  minJointSF?: number;
  enforceL360?: boolean;
  strictInterference?: boolean;
  [key: string]: unknown;
}

export interface TrailerSpec {
  kind: 'trailer';
  title?: string;
  deckLength?: LengthInput;
  deckWidth?: LengthInput;
  tongueLength?: LengthInput;
  axleOffsetPct?: number;
  payload?: MassInput;
  frontPayload?: MassInput;
  frontPayloadX?: LengthInput;
  brakeG?: number;
  swayG?: number;
  dynFactor?: number;
  railSection?: SectionId | string;
  crossSection?: SectionId | string;
  material?: MaterialId | string;
  tireDiameter?: LengthInput;
  tireWidth?: LengthInput;
  fenders?: boolean;
  steelStockLen?: LengthInput;
  kerf?: LengthInput;
  endTrim?: LengthInput;
  combos?: LoadComboDef[] | Record<string, number | Record<string, number>>;
  joints?: JointSpec[];
  minSafetyFactor?: number;
  minBucklingSF?: number;
  minJointSF?: number;
  targetTongueMinPct?: number;
  targetTongueMaxPct?: number;
  [key: string]: unknown;
}

export interface PlanterSpec {
  kind: 'planter';
  title?: string;
  length?: LengthInput;
  width?: LengthInput;
  height?: LengthInput;
  interiorDepth?: LengthInput | null;
  soilDepth?: LengthInput | null;
  legClearance?: LengthInput;
  material?: MaterialId | string;
  postMaterial?: MaterialId | string;
  postSection?: SectionId | string;
  slatSection?: SectionId | string;
  slatGap?: LengthInput;
  capSection?: SectionId | 'none' | string;
  capJoinery?: 'miter' | 'butt';
  drainSection?: SectionId | string;
  stockLen?: LengthInput;
  kerf?: LengthInput;
  endTrim?: LengthInput;
  endTrimBySection?: Record<string, LengthInput>;
  joints?: JointSpec[];
  minSafetyFactor?: number;
  minBucklingSF?: number;
  minJointSF?: number;
  [key: string]: unknown;
}

export interface FountainSpec {
  kind: 'fountain';
  title?: string;
  basinRadius?: LengthInput;
  basinHeight?: LengthInput;
  wallThick?: LengthInput;
  draftDeg?: AngleInput;
  minDraftDeg?: AngleInput;
  includePedestal?: boolean;
  pedestalMode?: 'elevated' | 'base';
  pedestalHeight?: LengthInput;
  pedestalBottomRadius?: LengthInput;
  pedestalTopRadius?: LengthInput;
  includeMold?: boolean;
  moldMode?: 'revolve' | 'boolean';
  moldGap?: LengthInput;
  [key: string]: unknown;
}

export interface FrameDeckSpec {
  thickness: LengthInput;
  material?: MaterialId | string;
  xMin?: LengthInput;
  xMax?: LengthInput;
  zMin?: LengthInput;
  zMax?: LengthInput;
  y?: LengthInput;
  /** How `y`/`yFront`/`yBack`/`yLeft`/`yRight` are anchored (`'centerline'` default, `'bottom'`, or `'top'`). */
  yRef?: 'centerline' | 'bottom' | 'top';
  slopeDeg?: AngleInput;
  pitch?: number | string;
  slopeAxis?: 'x' | 'z';
  axis?: 'x' | 'z';
  yFront?: LengthInput;
  yBack?: LengthInput;
  yLeft?: LengthInput;
  yRight?: LengthInput;
}

export interface FrameMemberSpec {
  name: string;
  ni: string;
  nj: string;
  material?: MaterialId | string;
  section?: SectionId | InlineSectionSpec | string;
  rotationDeg?: AngleInput;
  releases?: boolean[] | null;
  effectiveLengthK?: EffectiveLengthKSpec;
  effectiveLengthKy?: number;
  effectiveLengthKz?: number;
  miterStart?: AngleInput;
  miterEnd?: AngleInput;
  caseName?: string;
}

export interface FrameSpec {
  kind: 'frame';
  title?: string;
  /** Optional explicit domain; auto-infers `'wood_frame'` when all members use wood materials, else `'steel_frame'`. */
  domain?: DomainKind | string;
  nodes?: Record<string, [LengthInput, LengthInput, LengthInput]>;
  supports?: Record<string, 'fixed' | 'pinned' | 'roller_y' | 'roller_yz' | boolean[]>;
  material?: MaterialId | string;
  section?: SectionId | InlineSectionSpec | string;
  sections?: Record<string, SectionProps | InlineSectionSpec>;
  members?: FrameMemberSpec[];
  continuousGroups?: string[][];
  mergeCollinearCuts?: boolean;
  loads?: Array<Record<string, unknown>>;
  addSelfWeight?: boolean;
  combo?: Record<string, number>;
  combos?: LoadComboDef[] | Record<string, Record<string, number>>;
  joints?: JointSpec[];
  stockLen?: LengthInput;
  stockLenBySection?: Record<string, LengthInput>;
  deck?: FrameDeckSpec;
  kerf?: LengthInput;
  endTrim?: LengthInput;
  endTrimBySection?: Record<string, LengthInput>;
  minSafetyFactor?: number;
  minBucklingSF?: number;
  minJointSF?: number;
  maxDeflectionRatio?: number;
  maxDeflectionMm?: LengthInput | null;
  [key: string]: unknown;
}

export interface AssemblyPartSpec {
  name?: string;
  shape?: 'box' | 'cylinder' | 'sphere' | 'extrude' | 'revolve' | 'wallWithCutouts' | 'beam' | 'boolean' | 'counterbore' | 'countersink' | 'heatSetBoss' | 'hexNutPocket' | 'pocketHole';
  w?: LengthInput;
  h?: LengthInput;
  d?: LengthInput;
  r?: LengthInput;
  height?: LengthInput;
  depth?: LengthInput;
  segs?: number;
  /** For `extrude`, accepts `'circle' | 'teardrop' | 'roundedRect'` or ring arrays; for `revolve`, serves as an alias for `rings` (`[[r, y], ...]`). */
  profile?: 'circle' | 'teardrop' | 'roundedRect' | number[][] | number[][][] | { xy: ArrayLike<number>; offsets: ArrayLike<number> };
  /** For `revolve`, required (unless `profile` is provided) as `[[r, y], ...]` lathe ring pairs (>= 3 finite points). */
  rings?: number[][] | number[][][];
  material?: MaterialId | string;
  color?: [number, number, number] | string;
  roughness?: number;
  metalness?: number;
  feaMember?: string | string[];
  feaMembers?: string[];
  toolOnly?: boolean;
  op?: SolidBooleanOp;
  base?: string;
  tools?: string | string[];
  a?: string;
  b?: string;
  subtract?: string | string[];
  unionWith?: string | string[];
  intersectWith?: string | string[];
  fastener?: FastenerId | string;
  overhangDeg?: AngleInput;
  headDepth?: LengthInput;
  wallThick?: LengthInput;
  boreDepth?: LengthInput;
  through?: boolean;
  blind?: boolean;
  rotDeg?: AngleInput;
  af?: LengthInput;
  extraTop?: LengthInput;
  extraBot?: LengthInput;
  od?: LengthInput;
  id?: LengthInput;
  chamfer?: LengthInput | boolean | (ChamferOptions & { distance?: LengthInput; d?: LengthInput });
  fillet?: LengthInput | boolean | (ChamferOptions & { radius?: LengthInput; distance?: LengthInput; r?: LengthInput });
  shell?: LengthInput | boolean | (ShellOptions & { thickness?: LengthInput; t?: LengthInput });
  extruder?: number;
  plate?: number;
  wallLoops?: number;
  infillPct?: number;
  support?: boolean;
  filamentType?: string;
  slicerMeta?: SlicerPartMeta;
  restOnFloor?: boolean | LengthInput;
  placeOnTopOf?: string;
  gap?: LengthInput;
  align?: Record<string, LengthInput>;
  /** Must be an `[rx, ry, rz]` degree array (object forms throw). */
  rotate?: [AngleInput, AngleInput, AngleInput];
  /** Must be an `[x, y, z]` length array (object forms throw). */
  translate?: [LengthInput, LengthInput, LengthInput];
  /** Solid role (`'kinematic'` / `'moving'` allow 12 mm clearance gaps without `allowFloating`). */
  role?: SolidRole;
  pullAxis?: [number, number, number];
  /** Manual print orientation in Euler degrees `[rxDeg, ryDeg, rzDeg]` (NOT a direction vector), or `'auto'`. */
  printOrient?: 'auto' | [number, number, number];
  /** Set `false` to exclude COTS/hardware parts from 3MF, STL, print-bed packing, and slicing. */
  printable?: boolean;
  explodeDir?: [number, number, number];
  sectionGroup?: string;
  dogbone?: boolean | 'dogbone' | 'tbone_x' | 'tbone_y' | { mode?: 'dogbone' | 'tbone_x' | 'tbone_y'; toolRadius?: LengthInput; radius?: LengthInput };
  toolRadius?: LengthInput;
  allowFloating?: boolean;
  allowOverlap?: boolean;
  exportable?: boolean;
  [key: string]: unknown;
}

export interface AssemblyFeaSpec {
  nodes?: Record<string, [LengthInput, LengthInput, LengthInput]>;
  supports?: Record<string, 'fixed' | 'pinned' | 'roller_y' | 'roller_yz' | boolean[]>;
  material?: MaterialId | string;
  section?: SectionId | InlineSectionSpec | string;
  sections?: Record<string, SectionProps | InlineSectionSpec>;
  members?: FrameMemberSpec[];
  loads?: Array<Record<string, unknown>>;
  addSelfWeight?: boolean;
  combo?: Record<string, number>;
  combos?: LoadComboDef[] | Record<string, Record<string, number>>;
  joints?: JointSpec[];
  minSafetyFactor?: number;
  minBucklingSF?: number;
  minJointSF?: number;
  maxDeflectionRatio?: number;
  maxDeflectionMm?: LengthInput | null;
}

export interface AssemblyCutListSpec {
  items?: Array<number | string | CutItem>;
  fromBeams?: boolean;
  stockLen: LengthInput;
  stockLenBySection?: Record<string, LengthInput>;
  kerf?: LengthInput;
  endTrim?: LengthInput;
  endTrimBySection?: Record<string, LengthInput>;
}

export interface AssemblyTrailerBalanceSpec {
  components?: Array<{ name?: string; label?: string; massKg?: MassInput; mass?: MassInput; x: LengthInput }>;
  masses?: Array<{ name?: string; label?: string; massKg?: MassInput; mass?: MassInput; x: LengthInput }>;
  hitchX: LengthInput;
  axleX: LengthInput;
}

export interface AssemblySpec {
  kind: 'assembly';
  title?: string;
  domain?: DomainKind | string;
  vars?: Record<string, unknown>;
  sectionGroups?: Record<string, SectionId | InlineSectionSpec | string>;
  ports?: AssemblyPortSpec[];
  components?: AssemblyComponentSpec[];
  parts?: AssemblyPartSpec[];
  fea?: AssemblyFeaSpec | null;
  trailerBalance?: AssemblyTrailerBalanceSpec | null;
  stability?: StabilitySpec | null;
  poseSweepSteps?: number;
  poses?: Record<string, AssemblyPoseConfig> | null;
  cutList?: AssemblyCutListSpec | null;
  sheetNest?: { items: SheetNestItem[]; sheetW: LengthInput; sheetH: LengthInput; kerf?: LengthInput; sheetGap?: LengthInput; margin?: LengthInput; allowRotate?: boolean } | null;
  polyNest?: { items?: PolygonNestItem[]; fromParts?: boolean | string[]; qty?: number; qtyByPart?: Record<string, number>; sheetW: LengthInput; sheetH: LengthInput; kerf?: LengthInput; sheetGap?: LengthInput; margin?: LengthInput; rotationSteps?: number; allowHoles?: boolean } | null;
  bom?: BomItem[];
  checkInterference?: boolean;
  strictInterference?: boolean;
  interferenceTolMm?: number;
  checkDraft?: boolean;
  [key: string]: unknown;
}

export type DesignSpec =
  | EnclosureSpec
  | WorkbenchSpec
  | TrailerSpec
  | PlanterSpec
  | FountainSpec
  | FrameSpec
  | AssemblySpec;

export interface OptimizeGoalSpec {
  constraints?: {
    ok?: boolean;
    minSafetyFactor?: number;
    minBucklingSF?: number;
    minJointSF?: number;
    minTippingSF?: number;
    maxDeflectionMm?: LengthInput;
    tongueWeightRange?: [number, number];
    maxSheets?: number;
    maxSticks?: number;
    maxWeightKg?: MassInput;
    /** Solid estimated mass in grams or mass unit string (metrics.estimatedMassG). For sliced filament mass use maxFilamentG. */
    maxMassG?: MassInput;
    /** Sliced filament mass in grams or mass unit string (lazily invokes report.slice({ autoOrient: true })). */
    maxFilamentG?: MassInput;
    zeroInterference?: boolean;
    zeroUndercuts?: boolean;
    zeroShallowDraft?: boolean;
    minDraftDeg?: number;
    fitsSinglePrintPlate?: boolean;
    bedW?: LengthInput;
    bedD?: LengthInput;
    zeroWarnings?: boolean;
    zeroThinWalls?: boolean;
    maxPrintTimeMin?: number;
    maxCutWastePct?: number;
    maxSheetWastePct?: number;
    maxPlates?: number;
    dxfClearance?: boolean | { toolRadius: number; kerf?: number };
  };
  /** Alias for constraints. */
  goals?: OptimizeGoalSpec['constraints'];
  objective?: 'mass' | 'filament' | 'waste' | 'sheets' | 'sticks' | 'deflection' | 'volume' | 'safetyFactor' | string;
  direction?: 'min' | 'max';
  search?: Record<string, unknown[] | { min: number; max: number; step?: number; steps?: number }>;
  /** Parameter names (incl. dotted paths like `sectionGroups.legs`) to hold fixed during optimization search. */
  lock?: string | string[];
  /** Optional title override applied to the optimized design spec and report. */
  title?: string;
  maxEvaluations?: number;
  /** Use Blood WASM batch sweep acceleration for trailer/workbench/frame specs (default true). */
  useWasmSweep?: boolean;
}

export interface OptimizeResult {
  ok: boolean;
  metAllConstraints: boolean;
  iterations: number;
  elapsedMs: number;
  searchBudget: { limit: number; exhausted: boolean; omittedCandidates: number };
  searchFailures?: {
    count: number;
    omitted: number;
    groups: Array<{
      code: string;
      path: string;
      count: number;
      message: string;
      patch?: Record<string, unknown>;
      patchPreview?: string;
    }>;
  };
  sweepStats?: { usedWasmSweep: boolean; sweepEvaluated: number; fullBuilds: number; sweepMs: number };
  objective: string;
  direction: 'min' | 'max';
  score: number | null;
  searchUsed: unknown;
  bestSpec: DesignSpec | null;
  bestParams: Record<string, unknown>;
  changedParams: Record<string, { from: unknown; to: unknown }>;
  warnings: string[];
  bestReport: AssemblyReport;
  startReport: AssemblyReport;
  diffFromStart: ReportDiff;
  constraintChecks: GoalCheck[];
  topCandidates: Array<{ patch: Record<string, unknown>; score: number | null; metAllConstraints: boolean; failedConstraints: string[] }>;
  explanation: string;
}

export interface AssemblyAddOptions {
  name?: string;
  role?: SolidRole;
  exportable?: boolean;
  dfm?: boolean;
  allowFloating?: boolean;
  allowOverlap?: boolean;
  material?: string;
  color?: [number, number, number];
  roughness?: number;
  metalness?: number;
  feaMember?: string | string[];
  feaMembers?: string[];
  pullAxis?: [number, number, number];
  printOrient?: 'auto' | [number, number, number];
  explodeDir?: [number, number, number];
}

export interface AssemblyBuilder {
  add(solid: Solid, opts?: AssemblyAddOptions): this;
  addMany(solids: Solid[], opts?: { role?: SolidRole; exportable?: boolean; dfm?: boolean; allowFloating?: boolean; allowOverlap?: boolean }): this;
  withFrame(fm: FrameModel, comboFactors?: Record<string, number> | Record<string, Record<string, number>> | LoadComboDef[], nStations?: number): this;
  withJoints(jointSpecs: JointSpec[]): this;
  withPoses(posesSpec: Record<string, AssemblyPoseConfig>, poseOpts?: { sweepSteps?: number; baseTrackBetween?: TrackBetweenSpec | TrackBetweenSpec[] | Record<string, TrackBetweenSpec> }): this;
  withStability(spec?: StabilitySpec): this;
  withCutList(items: Array<number | string | CutItem>, stockLen: LengthInput, kerf?: LengthInput, opts?: CutListOptions): this;
  withSheetNest(items: SheetNestItem[], sheetW: LengthInput, sheetH: LengthInput, opts?: { kerf?: LengthInput; margin?: LengthInput; allowRotate?: boolean }): this;
  withPolyNest(items: PolygonNestItem[], sheetW: LengthInput, sheetH: LengthInput, polyOpts?: PolyNestOptions): this;
  withTrailerBalance(components: Array<{ name?: string; massKg: number; x: number }>, hitchX: number, axleX: number): this;
  withBom(items: BomItem[]): this;
  exemptPair(partA: string, partB: string): this;
  addPort(
    name: string,
    specOrPort?: Port | Frame3D | Frame3DLike | Omit<AssemblyPortSpec, 'name'>,
  ): this;
  getPort(name: string): Port;
  addComponent(
    ref: string | ComponentDef | PresetDef | ComponentInstance,
    params?: Record<string, unknown>,
    opts?: Omit<AssemblyComponentSpec, 'use' | 'params'>,
  ): this;
  withComponentMeta(meta: Record<string, unknown> | null): AssemblyBuilder;
  verify(domain?: DomainKind | string, thresholds?: AssemblyThresholds): AssemblyReport;
}

export type BlueprintView = 'all' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso' | 'iso_back';
export type BlueprintColorBy = 'material' | 'fea' | 'overhang' | 'mold_draft' | 'part';

export interface BlueprintSvgOptions {
  width?: number;
  height?: number;
  title?: string;
  colorBy?: BlueprintColorBy;
  edges?: boolean;
  detail?: 'fast' | 'high';
  yawDeg?: number;
  pitchDeg?: number;
  sectionY?: number;
  sectionPct?: number;
  explode?: number;
  explodePct?: number;
  callouts?: boolean;
  showPorts?: boolean;
  units?: UnitDisplayMode;
  fractionDenom?: 8 | 16 | 32 | 64 | number;
  pose?: string;
  theme?: 'dark' | 'light';
}

export interface BlueprintPngOptions extends BlueprintSvgOptions {
  view?: BlueprintView;
}

/** Options for side-by-side pose comparison PNG (CLI: `--pose-a` / `--pose-b`; MCP `export_artifacts`: `poseA` / `poseB`). */
export interface PoseCompareOptions {
  /** Left pose name or `'base'` (CLI: `--pose-a`). */
  poseA?: string;
  /** Right pose name (defaults to first terminal non-intermediate pose, skipping `mid`/`_45`; CLI: `--pose-b`). */
  poseB?: string;
  view?: BlueprintView;
  units?: UnitDisplayMode;
  fractionDenom?: 8 | 16 | 32 | 64 | number;
  detail?: 'fast' | 'high';
  colorBy?: BlueprintColorBy;
  edges?: boolean;
  width?: number;
  height?: number;
  title?: string;
  domain?: string;
  theme?: 'dark' | 'light';
  yawDeg?: number;
  pitchDeg?: number;
  sectionY?: number;
  sectionPct?: number;
}

export interface RenderApi {
  version: number;
  readonly memory: WebAssembly.Memory;
  crc32(data: Uint8Array | string): number;
  adler32(data: Uint8Array | string): number;
  deflateRaw(data: Uint8Array | string): Uint8Array;
  zlibCompress(data: Uint8Array | string): Uint8Array;
  encodePngRgb(rgb: Uint8Array, width: number, height: number): Uint8Array;
  renderCanvasPng(width: number, height: number, ops: number[] | Int32Array, textStr?: string): Uint8Array;
  zipPack(entries: Array<{ name: string; data: Uint8Array | string }>): Uint8Array;
  pack3MF(payload: Record<string, unknown>): Uint8Array;
  packStudioScene(recipeRes: AssemblyReport, visualMode: string, feaExag?: number, opts?: { copy?: boolean }): {
    verts: Float32Array;
    vertCount: number;
    lines: Float32Array;
    lineVertCount: number;
    zeroCopy: boolean;
    bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; span: number };
  };
}

export interface Forge {
  version: string;
  versions: { poly: number; stiff: number; render: number };
  units: {
    parseLengthMm(val: LengthInput, fallback?: number): number;
    parseMassKg(val: MassInput, fallback?: number): number;
    parseForceN(val: ForceInput, fallback?: number): number;
    parseAngleDeg(val: AngleInput, fallback?: number): number;
    formatInchesFrac(mm: number, denom?: number): string;
    formatLength(mm: number, opts?: UnitFormatOptions): string;
    formatDimPair(w: number, h: number, opts?: UnitFormatOptions): string;
    formatMmImperial(mm: number): string;
  };
  DIAGNOSTIC_CATALOG: Readonly<Record<string, DiagnosticCatalogEntry>>;
  ForgeError: typeof ForgeError;
  createDiagnostic: typeof createDiagnostic;
  serializeForgeError: typeof serializeForgeError;
  BUILDER_SCHEMAS: { version: string; unitsNote: string; builders: Record<string, BuilderSchemaEntry> };
  earcut(coords: ArrayLike<number>, holes?: ArrayLike<number> | null, dim?: number): number[];
  deviation(coords: ArrayLike<number>, holes: ArrayLike<number> | null, dim: number, tris: ArrayLike<number>): number;
  CrossSection: {
    from(rings: number[][] | number[][][] | { xy: ArrayLike<number>; offsets: ArrayLike<number> }): CrossSection;
    rect(w: number, h: number, centered?: boolean): CrossSection;
    circle(r: number, segs?: number): CrossSection;
    roundedRect(w: number, h: number, r: number, arcSegs?: number, centered?: boolean): CrossSection;
    slot(len: number, width: number, arcSegs?: number): CrossSection;
    teardrop(r: number, overhangDeg?: number, segs?: number): CrossSection;
  };
  Solid: {
    /** Default centered=true (spans [-sx/2..+sx/2, -sy/2..+sy/2, -sz/2..+sz/2]). Use .restOnFloor() to sit on Y=0. */
    box(sx: number, sy: number, sz: number, centered?: boolean, meta?: SolidMeta): Solid;
    /** Default centered=false (sits on Y ∈ [0, height]). */
    cylinder(height: number, rBot: number, rTop?: number, segs?: number, centered?: boolean, meta?: SolidMeta): Solid;
    sphere(radius: number, segs?: number, stacks?: number, meta?: SolidMeta): Solid;
    miteredPrism(w: number, h: number, wallT: number, length: number, startDeg?: number, endDeg?: number, meta?: SolidMeta): Solid;
    counterboreHole(fastenerOrOpts: FastenerId | string | Partial<FastenerSpec>, depth: number, opts?: { shaftDia?: number; headDia?: number; headDepth?: number; extraTop?: number; extraBot?: number; segs?: number }, meta?: SolidMeta): Solid;
    countersinkHole(fastenerOrOpts: FastenerId | string | Partial<FastenerSpec>, depth: number, opts?: { shaftDia?: number; cskDia?: number; cskAngleDeg?: number; extraTop?: number; extraBot?: number; segs?: number }, meta?: SolidMeta): Solid;
    heatSetBoss(fastenerOrOpts: FastenerId | string | Partial<FastenerSpec>, height: number, opts?: { od?: number; id?: number; wallThick?: number; boreDepth?: number; through?: boolean; segs?: number }, meta?: SolidMeta): Solid;
    pocketHole(fastenerOrOpts?: FastenerId | string | Partial<FastenerSpec>, stockThickMm?: number | string, opts?: { pilotDia?: number | string; boreDia?: number | string; angleDeg?: number; pilotLen?: number | string; boreLen?: number | string; extraBot?: number | string; tilt?: boolean; segs?: number }, meta?: SolidMeta): Solid;
    hexNutPocket(fastenerOrOpts: FastenerId | string | Partial<FastenerSpec>, depth?: number, opts?: { af?: number; rotDeg?: number; blind?: boolean; ceilingConeDeg?: number; clearanceDia?: number }, meta?: SolidMeta): Solid;
    beamBetween(p0: [number, number, number], p1: [number, number, number], w: number, h: number, wallT?: number, startDeg?: number, endDeg?: number, meta?: SolidMeta, rotationDeg?: number): Solid;
    /** Vertical wall in XY (Y ∈ [0, height], Z ∈ [-t/2, +t/2]) with arbitrary 2D through-cutouts. */
    wallWithCutouts(width: number, height: number, thickness: number, cutouts?: WallCutout[], meta?: SolidMeta): Solid;
    merge(solids: Solid[], meta?: SolidMeta): Solid;
    /** Balanced pairwise 3D boolean union of solids into watertight manifold shell(s). */
    unionAll(solids: Solid[], meta?: SolidMeta): Solid;
    /** Sequentially subtracts cutter solids from base, skipping AABB-disjoint cutters. */
    subtractAll(base: Solid, cutters: Solid[], meta?: SolidMeta | null): Solid;
    /** Sweeps a 2D CrossSection or raw ring array along a 3D polyline path in blood_poly.wasm v106. */
    sweep(cs: CrossSection | number[][] | number[][][] | { xy: ArrayLike<number>; offsets: ArrayLike<number> }, pathPoints: Array<[LengthInput, LengthInput, LengthInput]>, opts?: SweepOptions): Solid;
    /** Lofts across K >= 2 (K >= 3 if closed) positioned 2D stations in blood_poly.wasm v106. */
    loft(stations: LoftStation[], opts?: LoftOptions): Solid;
  };
  Frame3D: typeof Frame3D;
  Workplane: typeof Frame3D;
  Port: typeof Port;
  pathFillet3D: typeof pathFillet3D;
  defineComponent: typeof defineComponent;
  definePreset: typeof definePreset;
  components: ComponentRegistry;
  verifyComponent(
    compOrPreset: string | ComponentDef | PresetDef,
    opts?: ComponentVerifyOptions,
  ): ComponentVerifyResult;
  computeHardwareBomRollup: typeof computeHardwareBomRollup;
  normalizeSourcing: typeof normalizeSourcing;
  FrameModel: new () => FrameModel;
  Catalog: {
    materials: Record<MaterialId, MaterialProps>;
    sections: Record<SectionId, SectionProps> & { customRect(b: number, h: number, t: number): SectionProps };
    welds: Record<WeldGradeId, WeldProps>;
    bolts: Record<BoltGradeId, BoltProps>;
    fasteners: Record<FastenerId, FastenerSpec>;
  };
  poly: {
    version: number;
    readonly memory: WebAssembly.Memory;
    earcut: Forge['earcut'];
    deviation: Forge['deviation'];
    CrossSection: Forge['CrossSection'];
    Solid: Forge['Solid'];
    Frame3D: typeof Frame3D;
    Workplane: typeof Frame3D;
    Port: typeof Port;
    pathFillet3D: typeof pathFillet3D;
    buildInvoluteGearProfile: typeof buildInvoluteGearProfile;
    buildGearRackProfile: typeof buildGearRackProfile;
    /** All frames before the endpoint test moving pairs only. Pair keys use a NUL separator. */
    interferenceBatch(frames: Array<{
      entries: Array<{ solid: Solid; name?: string; role?: string; moved?: boolean; allowOverlap?: boolean }>;
      sleevePairs?: Set<string>;
    }>, excludedPairs?: Set<string> | null, tolMm?: number): AssemblyInterference[][];
    /** Emits AutoCAD R12 DXF. Each sheetRect tuple is `[x, y, width, height]` in mm. */
    writeDXF2D(polylines: Array<{ layer?: string; pts: Array<[number, number]> }>, sheetRects?: Array<[number, number, number, number]>): string;
    nestPolygons(items: PolygonNestItem[], sheetW: LengthInput, sheetH: LengthInput, opts?: PolyNestOptions): PolygonNestResult;
  };
  stiff: {
    version: number;
    readonly memory: WebAssembly.Memory;
    FrameModel: Forge['FrameModel'];
    optimizeCutList: Forge['optimizeCutList'];
    nestSheets: Forge['nestSheets'];
    analyzeTrailerBalance: Forge['analyzeTrailerBalance'];
  };
  buildInvoluteGearProfile: typeof buildInvoluteGearProfile;
  buildGearRackProfile: typeof buildGearRackProfile;
  render: RenderApi;
  packStudioScene: RenderApi['packStudioScene'];
  /** Factory function returning an `AssemblyBuilder` (call `forge.assembly(title)`, NOT `new forge.Assembly()`). */
  assembly(title?: string, opts?: { bom?: BomItem[] }): AssemblyBuilder;
  optimizeCutList(items: Array<number | string | CutItem>, stockLen: LengthInput, kerf?: LengthInput, opts?: CutListOptions): CutListResult;
  /** 2D MaxRects BSSF sheet-goods nesting with kerf, edge margins, and grain-lock rotation flags. */
  nestSheets(items: SheetNestItem[], sheetW: LengthInput, sheetH: LengthInput, opts?: { kerf?: LengthInput; margin?: LengthInput; allowRotate?: boolean }): SheetNestResult;
  /** Blood-native irregular polygon-with-holes nesting with multi-angle rotation and hole packing (accepts `rings`/`outer`/`polygon`/`profile` [+ `holes`], `crossSection`, `w`/`h`, unit strings, `qty`/`count`; throws on invalid items). */
  nestPolygons(items: PolygonNestItem[], sheetW: LengthInput, sheetH: LengthInput, opts?: PolyNestOptions): PolygonNestResult;
  analyzeTrailerBalance(components: Array<{ name?: string; massKg: number; x: number }>, hitchX: number, axleX: number): TrailerBalanceResult;
  export3MF(parts: Solid | Export3MFPartDescriptor | Array<Solid | Export3MFPartDescriptor>, titleOrOpts?: string | Export3MFOptions): Uint8Array;
  exportGLB(input: AssemblyReport | Solid | Array<Solid | { solid: Solid; name?: string; role?: string }>, opts?: ExportGLBOptions): Uint8Array;
  buildSceneManifest(input: AssemblyReport | Solid | Array<Solid | { solid: Solid; name?: string; role?: string }>, opts?: SceneManifestOptions): SceneManifest;
  exportDXF(source: CrossSection | SheetNestResult | Array<CrossSection | { name?: string; crossSection: CrossSection; layer?: string }>, opts?: DxfExportOptions): string;
  checkDxfClearance(sheetNest: SheetNestResult, opts?: DxfExportOptions): DxfClearanceResult;
  exportCutSVG(source: CrossSection | SheetNestResult | Array<CrossSection | { name?: string; crossSection: CrossSection; layer?: string }>, opts?: DxfExportOptions): string;
  renderSheetNestSVG(nest: SheetNestResult, opts?: SheetNestSvgOptions): string;
  renderCutListSVG(input: AssemblyReport | CutListResult | { cutList?: CutListResult; cutListsBySection?: Record<string, CutListResult>; title?: string }, opts?: CutListSvgOptions): string;
  renderBlueprintSVG(input: AssemblyReport | { parts?: Array<{ solid: Solid } | Solid>; title?: string; domain?: string; ok?: boolean }, opts?: BlueprintSvgOptions): string;
  renderBlueprintPNG(input: AssemblyReport | { parts?: Array<{ solid: Solid } | Solid>; title?: string; domain?: string; ok?: boolean }, opts?: BlueprintPngOptions): Uint8Array;
  renderPoseComparePNG(input: AssemblyReport | { poses?: Record<string, AssemblyPoseEntry>; title?: string; domain?: string }, opts?: PoseCompareOptions): Uint8Array;
  renderShopMarkdown(report: AssemblyReport | Record<string, unknown>, spec?: DesignSpec | null, opts?: ShopMarkdownOptions): string;
  slice(target: Solid | Solid[] | AssemblyReport | PrintBedResult, opts?: SliceOptions): SliceReport;
  renderSliceLayerSVG(layerData: SliceLayerResult, opts?: SliceLayerOptions): string;
  renderSliceLayerPNG(layerData: SliceLayerResult, opts?: SliceLayerOptions): Uint8Array;
  packForPrintBed(parts: Solid | Array<Solid | { solid: Solid; name?: string }>, opts?: PrintBedOptions): PrintBedResult;
  /** Declarative human-unit builder (enclosure | workbench | trailer | planter | fountain | frame | assembly). */
  design(spec: DesignSpec): AssemblyReport;
  patchSpec(baseSpec: DesignSpec, patch: Record<string, unknown>): DesignSpec;
  specToCodemode(spec: DesignSpec): string;
  /** Goal-driven WASM constraint auto-solver. */
  optimize(target: DesignSpec | { code: string; baseParams?: Record<string, unknown> } | ((params: Record<string, unknown>) => Promise<AssemblyReport>), goalSpec?: OptimizeGoalSpec, evalOpts?: { previousReport?: AssemblyReport | Record<string, unknown> | null; sliceOpts?: Record<string, unknown>; dxfOpts?: Record<string, unknown>; bedOpts?: Record<string, unknown> }): Promise<OptimizeResult>;
  validateGoals(rawGoals: OptimizeGoalSpec['constraints'] | { goals?: OptimizeGoalSpec['constraints']; constraints?: OptimizeGoalSpec['constraints'] }): NonNullable<OptimizeGoalSpec['constraints']>;
  evaluateGoals(report: AssemblyReport | Record<string, unknown>, rawGoals?: OptimizeGoalSpec['constraints'] | { goals?: OptimizeGoalSpec['constraints']; constraints?: OptimizeGoalSpec['constraints'] } | null, opts?: GoalEvaluationOptions): GoalEvalResult;
  recommendViews(report: AssemblyReport | Record<string, unknown>): RecommendedView[];
  buildReview(report: AssemblyReport | Record<string, unknown>, rawGoals?: OptimizeGoalSpec['constraints'] | { goals?: OptimizeGoalSpec['constraints']; constraints?: OptimizeGoalSpec['constraints'] } | null, prevReportOrReview?: AssemblyReport | BuildReview | GoalEvalResult | Record<string, unknown> | null, opts?: GoalEvaluationOptions): BuildReview;
  normalizeCodemodeScript(source: string): string;
  compileCodemodeScript(source: string, forge: Forge, params?: Record<string, unknown>): Promise<{ meta: Record<string, unknown> | null; build: ((forge: Forge, params?: Record<string, unknown>) => Promise<AssemblyReport>) | null; directResult: unknown }>;
  diffReports(before: AssemblyReport | Record<string, unknown>, after: AssemblyReport | Record<string, unknown>): ReportDiff;
}

export function createForge(opts?: {
  polyWasm?: BufferSource | WebAssembly.Module | string;
  stiffWasm?: BufferSource | WebAssembly.Module | string;
  renderWasm?: BufferSource | WebAssembly.Module | string;
}): Promise<Forge>;

export function createRenderApi(exports: WebAssembly.Exports): RenderApi;

export const VERSION: string;
export const units: Forge['units'];
export function formatInchesFrac(mm: number, denom?: number): string;
export function formatLength(mm: number, opts?: UnitFormatOptions): string;
export function formatDimPair(w: number, h: number, opts?: UnitFormatOptions): string;
export const BUILDER_SCHEMAS: Forge['BUILDER_SCHEMAS'];
export function buildDesign(forge: Forge, spec: DesignSpec): AssemblyReport;
export function patchSpec(baseSpec: DesignSpec, patch: Record<string, unknown>): DesignSpec;
export function specToCodemode(spec: DesignSpec): string;
export function optimizeDesign(forge: Forge, target: DesignSpec | { code: string; baseParams?: Record<string, unknown> } | ((params: Record<string, unknown>) => Promise<AssemblyReport>), goalSpec?: OptimizeGoalSpec, evalOpts?: { previousReport?: AssemblyReport | Record<string, unknown> | null; sliceOpts?: Record<string, unknown>; dxfOpts?: Record<string, unknown>; bedOpts?: Record<string, unknown> }): Promise<OptimizeResult>;
export function validateGoals(rawGoals: OptimizeGoalSpec['constraints'] | { goals?: OptimizeGoalSpec['constraints']; constraints?: OptimizeGoalSpec['constraints'] }): NonNullable<OptimizeGoalSpec['constraints']>;
export function evaluateGoals(report: AssemblyReport | Record<string, unknown>, rawGoals?: OptimizeGoalSpec['constraints'] | { goals?: OptimizeGoalSpec['constraints']; constraints?: OptimizeGoalSpec['constraints'] } | null, opts?: GoalEvaluationOptions): GoalEvalResult;
export function recommendViews(report: AssemblyReport | Record<string, unknown>): RecommendedView[];
export function buildReview(report: AssemblyReport | Record<string, unknown>, rawGoals?: OptimizeGoalSpec['constraints'] | { goals?: OptimizeGoalSpec['constraints']; constraints?: OptimizeGoalSpec['constraints'] } | null, prevReportOrReview?: AssemblyReport | BuildReview | GoalEvalResult | Record<string, unknown> | null, opts?: GoalEvaluationOptions): BuildReview;
export function renderShopMarkdown(report: AssemblyReport | Record<string, unknown>, spec?: DesignSpec | null, opts?: ShopMarkdownOptions): string;
export function sliceSolid(forge: Forge, target: Solid | Solid[] | AssemblyReport | PrintBedResult, opts?: SliceOptions): SliceReport;
export function renderSliceLayerSVG(layerData: SliceLayerResult, opts?: SliceLayerOptions): string;
export function renderSliceLayerPNG(layerData: SliceLayerResult, opts?: SliceLayerOptions, renderApi?: RenderApi | null): Uint8Array;

export function checkDxfClearance(sheetNest: SheetNestResult, dxfOpts?: DxfExportOptions): DxfClearanceResult;

export function exportDXF(
  source: CrossSection | SheetNestResult | Array<CrossSection | { name?: string; crossSection: CrossSection; layer?: string }>,
  opts?: DxfExportOptions,
  polyApi?: Forge['poly'] | null,
): string;

export function exportCutSVG(
  source: CrossSection | SheetNestResult | Array<CrossSection | { name?: string; crossSection: CrossSection; layer?: string }>,
  opts?: DxfExportOptions,
  polyApi?: Forge['poly'] | null,
): string;

export function renderSheetNestSVG(
  nest: SheetNestResult,
  opts?: SheetNestSvgOptions,
): string;

export function renderCutListSVG(
  input: AssemblyReport | CutListResult | { cutList?: CutListResult; cutListsBySection?: Record<string, CutListResult>; title?: string },
  opts?: CutListSvgOptions,
): string;

export function renderBlueprintSVG(
  input: AssemblyReport | { parts?: Array<{ solid: Solid } | Solid>; title?: string; domain?: string; ok?: boolean },
  opts?: BlueprintSvgOptions,
): string;

export function renderBlueprintPNG(
  input: AssemblyReport | { parts?: Array<{ solid: Solid } | Solid>; title?: string; domain?: string; ok?: boolean },
  opts?: BlueprintPngOptions,
): Uint8Array;

export function renderPoseComparePNG(
  input: AssemblyReport | { poses?: Record<string, AssemblyPoseEntry>; title?: string; domain?: string },
  opts?: PoseCompareOptions,
  renderApi?: RenderApi | null,
  polyApi?: Forge['poly'] | null,
): Uint8Array;

export function packForPrintBed(
  forge: Forge,
  parts: Solid | Array<Solid | { solid: Solid; name?: string }>,
  opts?: PrintBedOptions,
): PrintBedResult;

export function normalizeCodemodeScript(source: string): string;

export function compileCodemodeScript(
  source: string,
  forge: Forge,
  params?: Record<string, unknown>,
): Promise<{ meta: Record<string, unknown> | null; build: ((forge: Forge, params?: Record<string, unknown>) => Promise<AssemblyReport>) | null; directResult: unknown }>;

export function diffReports(
  before: AssemblyReport | Record<string, unknown>,
  after: AssemblyReport | Record<string, unknown>,
): ReportDiff;

export function exportGLB(
  input: AssemblyReport | Solid | Array<Solid | { solid: Solid; name?: string; role?: string }>,
  opts?: ExportGLBOptions,
): Uint8Array;

export function buildSceneManifest(
  input: AssemblyReport | Solid | Array<Solid | { solid: Solid; name?: string; role?: string }>,
  opts?: SceneManifestOptions,
): SceneManifest;

export interface ComponentDefSpec {
  id: string;
  version?: string;
  title?: string;
  description?: string;
  domain?: DomainKind | string;
  role?: ComponentRole;
  tags?: string[];
  sourcing?: SourcingSpec | null;
  dof?: ComponentDofDef;
  params?: Record<string, ComponentParamDef>;
  build(
    forge: Forge,
    params: Readonly<Record<string, unknown>>,
    ctx: { componentId: string; presetId: string | null; sourcing: Readonly<SourcingSpec> | null },
  ): ComponentBuildOutput;
}

export interface PresetDefSpec {
  id: string;
  component: string | ComponentDef;
  title?: string;
  params?: Record<string, unknown>;
  sourcing?: SourcingSpec | null;
  tags?: string[];
  notes?: string | null;
}

export interface ComponentVerifyFailure {
  caseName: string;
  kind: 'build_error' | 'part_invalid' | 'keepout_invalid' | 'internal_interference' | 'port_invalid' | 'dof_invalid';
  part: string | null;
  params: Record<string, unknown>;
  overrides: Record<string, unknown>;
  message: string;
  maxPenetrationMm?: number;
  contained?: boolean;
}

export interface ComponentVerifyOptions {
  registry?: ComponentRegistry;
  maxCases?: number;
  tolMm?: number;
  overrides?: Array<Record<string, unknown>>;
  /** Previous partial result from this forge and definition in the same process. */
  resume?: ComponentVerifyResult;
}

export interface ComponentVerifyResult {
  /** All executed cases passed. Check complete for coverage. */
  ok: boolean;
  generatedCases: number;
  omittedCases: number;
  complete: boolean;
  nextCase: number | null;
  verified: boolean;
  componentId: string | null;
  presetId: string | null;
  casesRun: number;
  passedCases: number;
  failedCases: number;
  skippedCases: number;
  elapsedMs: number;
  testedCorners: string[];
  failures: ComponentVerifyFailure[];
  warnings: string[];
  summary: string;
}

export function verifyComponent(
  forge: Forge,
  compOrPreset: string | ComponentDef | PresetDef,
  opts?: ComponentVerifyOptions,
): ComponentVerifyResult;

export function formatVerifyFailures(result: ComponentVerifyResult | null | undefined): string;

export function normalizeSourcing(raw: SourcingSpec | null | undefined): Readonly<SourcingSpec> | null;
export function computeHardwareBomRollup(entries?: Array<Record<string, unknown>>): HardwareBomRollup;
export function defineComponent(spec: ComponentDefSpec): ComponentDef;
export function definePreset(presetSpec: PresetDefSpec): PresetDef;
export function createComponentRegistry(): ComponentRegistry;
export const defaultComponentRegistry: ComponentRegistry;
export const gasStrutComponent: ComponentDef;
export const hydraulicCylinderComponent: ComponentDef;
export const clevisBracketComponent: ComponentDef;
export const casterWheelComponent: ComponentDef;
export const nemaStepperComponent: ComponentDef;
export const mahiong100nGasStrutPreset: PresetDef;

export const DIAGNOSTIC_CATALOG: Readonly<Record<string, DiagnosticCatalogEntry>>;
export declare class ForgeError extends Error {
  code: string;
  severity: DiagnosticSeverity;
  domain: DiagnosticDomain;
  target?: string;
  actual?: unknown;
  expected?: unknown;
  validOptions?: string[];
  fix?: string;
  meta?: Record<string, unknown>;
  constructor(
    code: string,
    message: string,
    opts?: {
      severity?: DiagnosticSeverity;
      domain?: DiagnosticDomain;
      target?: string;
      actual?: unknown;
      expected?: unknown;
      validOptions?: string[];
      fix?: string | null;
      meta?: Record<string, unknown>;
    },
  );
  toJSON(): ForgeErrorPayload;
}
export function createDiagnostic(
  code: string,
  opts?: {
    severity?: DiagnosticSeverity;
    domain?: DiagnosticDomain;
    message?: string;
    target?: string;
    actual?: unknown;
    expected?: unknown;
    fix?: string | null;
    validOptions?: string[];
    meta?: Record<string, unknown>;
  },
): Diagnostic;
export function pushDiagnostic(
  diagnostics: Diagnostic[] | null | undefined,
  diag: Diagnostic,
  warnings?: string[] | null,
  hints?: string[] | null,
): Diagnostic;
export function appendReportDiagnostic(
  report: { diagnostics?: Diagnostic[]; warnings?: string[]; hints?: string[] } | null | undefined,
  code: string,
  opts?: {
    severity?: DiagnosticSeverity;
    domain?: DiagnosticDomain;
    message?: string;
    target?: string;
    actual?: unknown;
    expected?: unknown;
    fix?: string | null;
    validOptions?: string[];
    meta?: Record<string, unknown>;
  },
): Diagnostic;
export function serializeForgeError(err: unknown, opts?: { fallbackHint?: string }): ForgeErrorPayload;

// v0.18.0: Unified Build-It Shopping List, BuildPlan, Mechanical Primitives & Standard Hardware
export interface ShoppingListResult {
  hardware: Array<{ key: string; label: string; qty: number; designation: string | null; buySummary: string; vendor: string | null; sku: string | null; url: string | null; estUsd: number | null; line: string }>;
  filament: Array<{ material: string; color: string; massG: number; massOz: number; filamentM?: number; massSource: 'sliced' | 'mixed' | 'solid_est'; parts: string[]; line: string }>;
  consumables: Array<{ name: string; qty: number; note: string; estUsd?: number; line: string }>;
  tools: { hand: string[]; power: string[]; bitsAndConsumables: string[]; all: string[] };
  lines: string[];
  totalUsd: number;
  totalFilamentG: number;
  totalFilamentOz: number;
}
export function computeShoppingList(report: unknown, opts?: Record<string, unknown>): ShoppingListResult;
export function normalizeAssemblyBuildPlan(report: unknown, rawPlan: Record<string, unknown>, opts?: Record<string, unknown>): Record<string, unknown> | null;
export function createBuildPlan(spec: Record<string, unknown>): Record<string, unknown>;
export function buildTimeline(buildPlan: Record<string, unknown>, opts?: Record<string, unknown>): Record<string, unknown>;
export function sampleTimeline(timeline: Record<string, unknown>, tSec: number): Record<string, unknown>;
export function renderPrintableShopPacketHtml(res: unknown, opts?: Record<string, unknown>): string;
export function buildInvoluteGearProfile(opts?: Record<string, unknown>): { rings: number[][][]; gearMeta: Record<string, unknown> };
export function buildGearRackProfile(opts?: Record<string, unknown>): { rings: number[][][]; rackMeta: Record<string, unknown> };
export function createSpurGearSolid(polyApi: unknown, opts?: Record<string, unknown>): Solid;
export function createGearRackSolid(polyApi: unknown, opts?: Record<string, unknown>): Solid;
export function createHelicalSpringSolid(polyApi: unknown, opts?: Record<string, unknown>): Solid;
export const hexBoltComponent: ComponentDef;
export const hexNutComponent: ComponentDef;
export const flatWasherComponent: ComponentDef;
export const shaftCollarComponent: ComponentDef;
export const guideRodComponent: ComponentDef;
export const rubberFootComponent: ComponentDef;

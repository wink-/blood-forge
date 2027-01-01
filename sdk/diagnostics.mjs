// Standardized diagnostic catalog and structured ForgeError envelope for blood-forge.
// All private helpers use the `_dg` prefix for safe concatenation in studio/worker/cloudrun bundles.

function _dgEntry(code, domain, defaultSeverity, defaultFix) {
  return Object.freeze({ code, domain, defaultSeverity, defaultFix });
}

export const DIAGNOSTIC_CATALOG = Object.freeze({
  // input
  INPUT_INVALID_SPEC: _dgEntry('INPUT_INVALID_SPEC', 'input', 'input_error', 'Provide a valid spec object with a "kind" field.'),
  INPUT_UNKNOWN_BUILDER: _dgEntry('INPUT_UNKNOWN_BUILDER', 'input', 'input_error', 'Use one of the supported builder kinds listed in validOptions (run `blood-forge builders`).'),
  INPUT_UNKNOWN_MATERIAL: _dgEntry('INPUT_UNKNOWN_MATERIAL', 'input', 'input_error', 'Use a valid MaterialId key from Catalog.materials (run `blood-forge catalog`).'),
  INPUT_UNKNOWN_SECTION: _dgEntry('INPUT_UNKNOWN_SECTION', 'input', 'input_error', 'Use a valid SectionId key from Catalog.sections or Catalog.sections.customRect(b, h, t).'),
  INPUT_UNKNOWN_FASTENER: _dgEntry('INPUT_UNKNOWN_FASTENER', 'input', 'input_error', 'Use a valid fastener ID from Catalog.fasteners.'),
  INPUT_UNKNOWN_MEMBER: _dgEntry('INPUT_UNKNOWN_MEMBER', 'input', 'input_error', 'Reference an existing member name from the FrameModel (see validOptions).'),
  INPUT_UNKNOWN_NODE: _dgEntry('INPUT_UNKNOWN_NODE', 'input', 'input_error', 'Reference an existing node ID added to the FrameModel.'),
  INPUT_UNKNOWN_PART: _dgEntry('INPUT_UNKNOWN_PART', 'input', 'input_error', 'Reference an earlier part name defined in parts[] before using it in booleans or polyNest.'),
  INPUT_UNKNOWN_POSE: _dgEntry('INPUT_UNKNOWN_POSE', 'input', 'input_error', 'Use one of the defined pose names in report.poses (or "base"/"default").'),
  INPUT_UNIT_PARSE: _dgEntry('INPUT_UNIT_PARSE', 'input', 'input_error', 'Pass a finite number or a supported unit string (e.g. "36 in", "1-1/2 in", "400 lbf", "45 deg").'),
  INPUT_INVALID_PARAM: _dgEntry('INPUT_INVALID_PARAM', 'input', 'input_error', 'Check parameter type, bounds, and required fields against the API schema.'),
  INPUT_UNKNOWN_PARAM: _dgEntry('INPUT_UNKNOWN_PARAM', 'input', 'warning', 'Remove or rename the unknown parameter to match the builder schema.'),
  INPUT_UNCONSUMED_PARAM: _dgEntry('INPUT_UNCONSUMED_PARAM', 'input', 'blocker', 'Remove the unconsumed parameter or use a key supported by this shape/builder (see blood-forge builders <kind>).'),
  INPUT_SYNTAX_ERROR: _dgEntry('INPUT_SYNTAX_ERROR', 'input', 'input_error', 'Check JSON or JavaScript syntax and retry.'),

  // geometry
  GEOM_EMPTY_ASSEMBLY: _dgEntry('GEOM_EMPTY_ASSEMBLY', 'geometry', 'warning', 'Add at least one Solid via .add(solid) or .addMany([...]) before calling .verify().'),
  GEOM_EMPTY_SOLID: _dgEntry('GEOM_EMPTY_SOLID', 'geometry', 'blocker', 'Check operand alignment/overlap so boolean subtract/intersect or profile offset leaves positive volume.'),
  GEOM_NON_MANIFOLD: _dgEntry('GEOM_NON_MANIFOLD', 'geometry', 'blocker', 'Ensure input profiles are closed non-self-intersecting loops and avoid degenerate modifiers.'),
  GEOM_FLOATING_PART: _dgEntry('GEOM_FLOATING_PART', 'geometry', 'blocker', 'Seat the floating part with .placeOnTopOf()/.align(), or pass { allowFloating: true } if intentional.'),
  GEOM_FLOATING_COMPONENT: _dgEntry('GEOM_FLOATING_COMPONENT', 'geometry', 'blocker', 'Seat the component onto a host part port/surface within contact tolerance, or mark allowFloating: true only if intentionally standalone.'),
  GEOM_INTERFERENCE: _dgEntry('GEOM_INTERFERENCE', 'geometry', 'warning', 'Separate overlapping parts or pass { allowOverlap: true } for intentional press/joinery overlap.'),
  GEOM_NOOP_BOOLEAN: _dgEntry('GEOM_NOOP_BOOLEAN', 'geometry', 'warning', 'Verify cutter/tool translate, rotate, and anchor coordinates so the boolean tool actually intersects the target solid.'),
  GEOM_MODIFIER_DEGRADED: _dgEntry('GEOM_MODIFIER_DEGRADED', 'geometry', 'warning', 'Reduce chamfer/fillet/shell size, adjust edgeFilter/minAngleDeg, or apply the modifier to a simpler primitive.'),
  GEOM_DESIGN_CLEARANCE: _dgEntry('GEOM_DESIGN_CLEARANCE', 'geometry', 'warning', 'Adjust dimensions, offsets, or section sizes to restore physical clearance.'),

  // pose
  POSE_COLLISION: _dgEntry('POSE_COLLISION', 'pose', 'warning', 'Adjust pivot, rotate, translate, or part clearance in the failing pose (or set allowOverlap: true for intentional contact).'),
  POSE_SWEEP_COLLISION: _dgEntry('POSE_SWEEP_COLLISION', 'pose', 'warning', 'Clear mid-travel interference by adjusting pivot, path, clearance, or staging motion.'),
  POSE_STROKE_LIMIT: _dgEntry('POSE_STROKE_LIMIT', 'pose', 'warning', 'Adjust anchor positions, travel angle, or minLen/maxLen stroke limits (or choose a matching component preset).'),
  POSE_STATIC_LINK: _dgEntry('POSE_STATIC_LINK', 'pose', 'blocker', 'Bind at least one anchor of the 2-port kinematic mount to a posed part ({ part: "<movingPart>", ... } or a part-bound port) instead of static world coordinates.'),
  POSE_LOW_HOLD_MARGIN: _dgEntry('POSE_LOW_HOLD_MARGIN', 'pose', 'warning', 'Increase friction drag torque (spring preload, friction ring radius, or coefficient) or reduce backdrive load/pitch radius so holdSF >= minHoldSF.'),

  // fea
  FEA_SOLVE_FAILED: _dgEntry('FEA_SOLVE_FAILED', 'fea', 'blocker', 'Check supports, member connectivity, and section stiffness properties.'),
  FEA_COINCIDENT_NODES: _dgEntry('FEA_COINCIDENT_NODES', 'fea', 'blocker', 'Merge coincident FEA nodes (< 1 mm apart) to a single shared node name so connected members transfer loads.'),
  FEA_ORPHAN_NODE: _dgEntry('FEA_ORPHAN_NODE', 'fea', 'warning', 'Connect the orphan node with a member or remove it from fea.nodes.'),
  FEA_DISCONNECTED_GRAPH: _dgEntry('FEA_DISCONNECTED_GRAPH', 'fea', 'blocker', 'Connect every FEA subgraph to a supported node or add supports to each independent structural frame.'),
  FEA_ZERO_LOAD: _dgEntry('FEA_ZERO_LOAD', 'fea', 'blocker', 'Match comboFactors keys in withFrame(fm, comboFactors) to the load case names passed to add*Load().'),
  FEA_OMITTED_LOAD_CASE: _dgEntry('FEA_OMITTED_LOAD_CASE', 'fea', 'warning', 'Include all loaded case names (e.g. "Dead": 1.0 or 1.2 when addSelfWeight is true) in combo/combos.'),
  FEA_SWAY_COLUMN_K: _dgEntry('FEA_SWAY_COLUMN_K', 'fea', 'warning', 'Set explicit effectiveLengthK (e.g. 1.5-2.0) on unbraced sway columns or add diagonal/knee bracing.'),
  FEA_LOW_SF: _dgEntry('FEA_LOW_SF', 'fea', 'blocker', 'Upsize the highest-utilization member section or add bracing to reduce bending span.'),
  FEA_LOW_BUCKLING_SF: _dgEntry('FEA_LOW_BUCKLING_SF', 'fea', 'blocker', 'Reduce unbraced length, add lateral bracing, or upsize weak-axis stiffness (Iy/Iz).'),
  FEA_DEFLECTION_LIMIT: _dgEntry('FEA_DEFLECTION_LIMIT', 'fea', 'warning', 'Increase bending stiffness (deeper section, knee braces, or shorter span) to reduce deflection.'),
  FEA_UNMAPPED_HOTSPOT: _dgEntry('FEA_UNMAPPED_HOTSPOT', 'fea', 'info', 'Attach .withMeta({ feaMember: "..." }) or { feaMembers: [...] } so FEA colors map onto assembly solids.'),

  // joint
  JOINT_PROHIBITED_MDF: _dgEntry('JOINT_PROHIBITED_MDF', 'joint', 'blocker', 'Do not use pocket screws in MDF — switch panels to baltic_birch_ply or solid wood, or use dadoes, cleats, or straight wood/confirmat screws.'),
  JOINT_PROHIBITED_NON_WOOD: _dgEntry('JOINT_PROHIBITED_NON_WOOD', 'joint', 'blocker', 'Do not use wood/pocket screws in non-wood materials — use type: "bolt", "weld", "pin", or material-appropriate inserts/anchors.'),
  JOINT_LOW_SF: _dgEntry('JOINT_LOW_SF', 'joint', 'blocker', 'Increase fastener size, count, embedment, grade, weld leg, or bracing to raise joint safety factor.'),
  JOINT_BLOW_THROUGH: _dgEntry('JOINT_BLOW_THROUGH', 'joint', 'warning', 'Reduce embedMm below stockThickMm/plateThickMm (e.g. ~85% of mating stock thickness) or use thicker stock.'),
  JOINT_WELD_EXCEEDS_WALL: _dgEntry('JOINT_WELD_EXCEEDS_WALL', 'joint', 'warning', 'Cap fillet weld legMm <= member wall thickness (e.g. 3.0 mm on 0.120" wall, 4.76 mm on 0.188" wall) or upsize the HSS section.'),
  JOINT_PIN_COMPRESSION: _dgEntry('JOINT_PIN_COMPRESSION', 'joint', 'warning', 'Use type: "pin" (or axialInShear: true on bolt joints) for clevis/pinned struts carrying axial load in shear.'),
  JOINT_FASTENER_MISMATCH: _dgEntry('JOINT_FASTENER_MISMATCH', 'joint', 'warning', 'Use pocket_screw_fine (#7 fine) in hardwood and pocket_screw_coarse (#8 coarse) in softwood or plywood.'),
  JOINT_EXTERIOR_POCKET: _dgEntry('JOINT_EXTERIOR_POCKET', 'joint', 'warning', 'Use coated deck_screw, lag_bolt, or through-bolts for exterior/wet wood joinery.'),
  JOINT_NON_STRUCTURAL_POCKET: _dgEntry('JOINT_NON_STRUCTURAL_POCKET', 'joint', 'warning', 'Upgrade primary or moment-resisting pocket_screw joints to straight wood_screw, lag_bolt, through-bolts, mortise/tenon, or add cleats/diagonal bracing.'),
  JOINT_SINGLE_SCREW_TORSION: _dgEntry('JOINT_SINGLE_SCREW_TORSION', 'joint', 'warning', 'Use count >= 2 spaced fasteners or a keyed joint to resist torsion.'),
  JOINT_TYPE_CONFLICT: _dgEntry('JOINT_TYPE_CONFLICT', 'joint', 'warning', 'Match joint "type" to the selected "fastener" preset so derates and rules apply explicitly.'),
  JOINT_SPACING_CAPPED: _dgEntry('JOINT_SPACING_CAPPED', 'joint', 'warning', 'Pass "member" to derive section-bounded lever arms or keep spacingMm <= 300 mm.'),
  JOINT_NON_WOOD_OVERRIDE: _dgEntry('JOINT_NON_WOOD_OVERRIDE', 'joint', 'warning', 'Verify fastener compatibility when overriding woodSg on a non-wood material.'),

  // dfm
  DFM_OVERHANG: _dgEntry('DFM_OVERHANG', 'dfm', 'warning', 'Add chamfers, split the part, or rotate the print orientation to eliminate severe overhangs.'),
  DFM_UNDERCUT: _dgEntry('DFM_UNDERCUT', 'dfm', 'warning', 'Increase draft taper or split the casting mold into additional parting halves.'),
  DFM_SHALLOW_DRAFT: _dgEntry('DFM_SHALLOW_DRAFT', 'dfm', 'warning', 'Increase draftDeg (typically 5-8 deg for sand/concrete casting) to prevent demolding tear-out.'),
  DFM_DXF_CLEARANCE: _dgEntry('DFM_DXF_CLEARANCE', 'dfm', 'warning', 'Increase sheetGap/kerf or reduce toolDiameterMm so nested parts have >= toolDiameter clearance.'),
  SLICE_THIN_WALLS: _dgEntry('SLICE_THIN_WALLS', 'dfm', 'blocker', 'Thicken thin walls to at least 2 × nozzleWidthMm (typically >= 0.8–1.2 mm) or reduce nozzleWidthMm.'),
  DFM_GEAR_UNDERCUT: _dgEntry('DFM_GEAR_UNDERCUT', 'dfm', 'warning', 'Increase pinion tooth count (e.g. >= 17T at 20 deg pressure angle) or apply positive profile shift to eliminate undercut roots.'),
  DFM_PINCH_HAZARD: _dgEntry('DFM_PINCH_HAZARD', 'dfm', 'info', 'Add a protective shroud/guard around the exposed gear-rack mesh or note the pinch hazard in the assembly guide.'),
  DFM_SPRING_COIL_BIND: _dgEntry('DFM_SPRING_COIL_BIND', 'dfm', 'blocker', 'Increase spring free length, reduce active coils/wire diameter, or shorten travel so compressedLenMm > solidHeightMm.'),

  // balance
  BALANCE_TONGUE_WEIGHT: _dgEntry('BALANCE_TONGUE_WEIGHT', 'balance', 'blocker', 'Shift axle position rearward to raise tongue weight, or forward to lower tongue weight.'),
  BALANCE_LOW_TIPPING_SF: _dgEntry('BALANCE_LOW_TIPPING_SF', 'balance', 'blocker', 'Widen the floor footprint, lower the center of gravity, add ballast, or reduce lateral tipping force height.'),
  BALANCE_LOW_SLIDING_SF: _dgEntry('BALANCE_LOW_SLIDING_SF', 'balance', 'blocker', 'Add base ballast weight, increase foot friction (e.g. adhesive rubber bumpers), or reduce horizontal operating/crank force.'),

  // runtime
  WASM_KERNEL_TRAP: _dgEntry('WASM_KERNEL_TRAP', 'runtime', 'input_error', 'A Blood WASM kernel trapped on degenerate or extreme geometry. Check modifier parameters and watertight inputs.'),
  RUNTIME_ERROR: _dgEntry('RUNTIME_ERROR', 'runtime', 'input_error', 'Run `npx -y blood-forge docs`, `builders`, or `types` for exact API conventions.'),
});

function _dgCleanValidOptions(validOptions) {
  if (!Array.isArray(validOptions) || validOptions.length === 0) return undefined;
  return validOptions.slice(0, 24);
}

function _dgHasMeta(meta) {
  return Boolean(meta && typeof meta === 'object' && Object.keys(meta).length > 0);
}

export function createDiagnostic(code, opts = {}) {
  const rawCode = typeof code === 'string' && code ? code : 'RUNTIME_ERROR';
  const entry = DIAGNOSTIC_CATALOG[rawCode] || {
    code: rawCode,
    domain: opts.domain || 'runtime',
    defaultSeverity: opts.severity || 'warning',
    defaultFix: undefined,
  };
  const fix = opts.fix !== undefined ? opts.fix : entry.defaultFix;
  const validOptions = _dgCleanValidOptions(opts.validOptions);
  const out = {
    code: entry.code,
    severity: opts.severity || entry.defaultSeverity,
    domain: opts.domain || entry.domain,
    message: String(opts.message || ''),
  };
  if (opts.target !== undefined && opts.target !== null && opts.target !== '') out.target = String(opts.target);
  if (opts.actual !== undefined) out.actual = opts.actual;
  if (opts.expected !== undefined) out.expected = opts.expected;
  if (fix) out.fix = String(fix);
  if (validOptions) out.validOptions = validOptions;
  if (_dgHasMeta(opts.meta)) out.meta = { ...opts.meta };
  return out;
}

export function pushDiagnostic(diagnostics, diag, warnings = null, hints = null) {
  if (!diag || typeof diag !== 'object') return diag;
  const targetKey = diag.target !== undefined && diag.target !== null ? String(diag.target) : '';
  const list = Array.isArray(diagnostics) ? diagnostics : null;
  if (list) {
    const existing = list.find((d) => d && d.code === diag.code && String(d.target ?? '') === targetKey && d.message === diag.message);
    if (existing) {
      if (_dgHasMeta(diag.meta)) {
        existing.meta = existing.meta ? { ...existing.meta, ...diag.meta } : { ...diag.meta };
      }
      if (diag.fix && !existing.fix) existing.fix = diag.fix;
    } else {
      list.push(diag);
    }
  }
  if ((diag.severity === 'blocker' || diag.severity === 'warning') && Array.isArray(warnings)) {
    if (diag.message && !warnings.includes(diag.message)) warnings.push(diag.message);
  }
  if (Array.isArray(hints)) {
    const hintText = diag.fix || (diag.severity === 'info' ? diag.message : '');
    if (hintText && !hints.includes(hintText)) hints.push(hintText);
  }
  return diag;
}

export function appendReportDiagnostic(report, code, opts = {}) {
  const diag = createDiagnostic(code, opts);
  if (!report || typeof report !== 'object') return diag;
  if (!Array.isArray(report.diagnostics)) report.diagnostics = [];
  if (!Array.isArray(report.warnings)) report.warnings = [];
  if (!Array.isArray(report.hints)) report.hints = [];
  return pushDiagnostic(report.diagnostics, diag, report.warnings, report.hints);
}

export class ForgeError extends Error {
  constructor(code, message, opts = {}) {
    const rawCode = typeof code === 'string' && code ? code : 'RUNTIME_ERROR';
    const entry = DIAGNOSTIC_CATALOG[rawCode] || {
      code: rawCode,
      domain: opts.domain || 'runtime',
      defaultSeverity: opts.severity || 'input_error',
      defaultFix: undefined,
    };
    super(String(message || ''));
    this.name = 'ForgeError';
    this.code = entry.code;
    this.severity = opts.severity || 'input_error';
    this.domain = opts.domain || entry.domain;
    if (opts.target !== undefined && opts.target !== null && opts.target !== '') this.target = String(opts.target);
    if (opts.actual !== undefined) this.actual = opts.actual;
    if (opts.expected !== undefined) this.expected = opts.expected;
    const vo = _dgCleanValidOptions(opts.validOptions);
    if (vo) this.validOptions = vo;
    const fix = opts.fix !== undefined ? opts.fix : entry.defaultFix;
    if (fix) this.fix = String(fix);
    if (_dgHasMeta(opts.meta)) this.meta = { ...opts.meta };
  }

  toJSON() {
    const out = {
      ok: false,
      error: this.message,
      code: this.code,
      severity: this.severity,
      domain: this.domain,
    };
    if (this.target !== undefined) out.target = this.target;
    if (this.actual !== undefined) out.actual = this.actual;
    if (this.expected !== undefined) out.expected = this.expected;
    if (this.validOptions) out.validOptions = this.validOptions;
    if (this.fix) out.fix = this.fix;
    if (_dgHasMeta(this.meta)) out.meta = { ...this.meta };
    return out;
  }
}

function _dgClassifyRawError(err, msg) {
  if ((typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.RuntimeError) || err?.name === 'RuntimeError' || /unreachable|RuntimeError|\bwasm\b|out of bounds/i.test(msg)) {
    return 'WASM_KERNEL_TRAP';
  }
  if (err?.name === 'SyntaxError' || /SyntaxError|Unexpected token|JSON/i.test(msg)) {
    return 'INPUT_SYNTAX_ERROR';
  }
  if (msg.includes('Unknown material')) return 'INPUT_UNKNOWN_MATERIAL';
  if (msg.includes('Unknown section')) return 'INPUT_UNKNOWN_SECTION';
  if (msg.includes('Unknown builder')) return 'INPUT_UNKNOWN_BUILDER';
  if (msg.includes('Unknown fastener')) return 'INPUT_UNKNOWN_FASTENER';
  if (msg.includes('Unknown member') || msg.includes('unknown member') || msg.includes('unknown connectedMember')) return 'INPUT_UNKNOWN_MEMBER';
  if (msg.includes('Unknown node') || msg.includes('unknown node')) return 'INPUT_UNKNOWN_NODE';
  if (msg.includes('unknown part') || msg.includes('unknown base/a part') || msg.includes('unknown tool/b part')) return 'INPUT_UNKNOWN_PART';
  if (msg.includes('empty CrossSection') || msg.includes('exceeds stockLen') || msg.includes('Invalid optimize') || msg.includes('Unknown optimize') || msg.includes('Unknown goal') || msg.includes('Goals must be') || msg.includes('Goal wrapper')) return 'INPUT_INVALID_PARAM';
  return 'RUNTIME_ERROR';
}

export function serializeForgeError(err, opts = {}) {
  const msg = String(err?.message ?? err ?? 'Unknown error');
  if (err instanceof ForgeError || (err && typeof err.code === 'string' && DIAGNOSTIC_CATALOG[err.code])) {
    const entry = DIAGNOSTIC_CATALOG[err.code] || DIAGNOSTIC_CATALOG.RUNTIME_ERROR;
    const out = {
      ok: false,
      error: msg,
      code: err.code,
      severity: err.severity || 'input_error',
      domain: err.domain || entry.domain,
    };
    if (err.target !== undefined && err.target !== null && err.target !== '') out.target = String(err.target);
    if (err.actual !== undefined) out.actual = err.actual;
    if (err.expected !== undefined) out.expected = err.expected;
    const vo = _dgCleanValidOptions(err.validOptions);
    if (vo) out.validOptions = vo;
    const fix = err.fix || opts.fallbackHint || entry.defaultFix;
    if (fix) out.fix = String(fix);
    if (_dgHasMeta(err.meta)) out.meta = { ...err.meta };
    return out;
  }
  const code = _dgClassifyRawError(err, msg);
  const entry = DIAGNOSTIC_CATALOG[code] || DIAGNOSTIC_CATALOG.RUNTIME_ERROR;
  const fix = opts.fallbackHint || entry.defaultFix;
  const out = {
    ok: false,
    error: msg,
    code: entry.code,
    severity: 'input_error',
    domain: entry.domain,
  };
  if (err?.target !== undefined && err?.target !== null && err?.target !== '') out.target = String(err.target);
  const vo = _dgCleanValidOptions(err?.validOptions);
  if (vo) out.validOptions = vo;
  if (fix) out.fix = String(fix);
  return out;
}

// Shared by review, optimization and the SDK renderers, including serialized reports.
export function verificationEvidence(report) {
  let poseCnt = 0;
  let strokeCnt = 0;
  const hasPoseMetric = Number.isFinite(report?.metrics?.poseInterferences);
  const hasStrokeMetric = Number.isFinite(report?.metrics?.strokeViolationCount);
  if (hasPoseMetric) poseCnt = Math.max(0, report.metrics.poseInterferences);
  if (hasStrokeMetric) strokeCnt = Math.max(0, report.metrics.strokeViolationCount);
  const poses = report?.poseSummary ?? report?.poses;
  if (poses && typeof poses === 'object') {
    let sumPose = 0;
    let sumStroke = report.strokeViolations?.length || 0;
    for (const p of Object.values(poses)) {
      if (!p || typeof p !== 'object') continue;
      const ic = Number.isFinite(p.interferenceCount) ? p.interferenceCount : (Array.isArray(p.interferences) ? p.interferences.length : 0);
      const sc = Number.isFinite(p.sweepInterferenceCount) ? p.sweepInterferenceCount : (Array.isArray(p.sweepInterferences) ? p.sweepInterferences.length : 0);
      sumPose += Math.max(0, ic) + Math.max(0, sc);
      sumStroke += Array.isArray(p.strokeViolations) ? p.strokeViolations.length : 0;
    }
    poseCnt = Math.max(poseCnt, sumPose);
    strokeCnt = Math.max(strokeCnt, sumStroke);
  }
  const baseCnt = Array.isArray(report?.interferences) ? report.interferences.length : 0;
  strokeCnt = Math.max(strokeCnt, report?.strokeViolations?.length || 0);
  const joints = report?.feaJoints?.joints ?? report?.fea?.joints?.joints;
  const prohibitedJoints = Array.isArray(joints) ? joints.filter((j) => j?.prohibited) : [];
  const blockers = Array.isArray(report?.diagnostics) ? report.diagnostics.filter((d) => d?.severity === 'blocker') : [];
  // Base contact is advisory unless strictInterference or a goal requires clearance.
  const blocked = Boolean(blockers.length || prohibitedJoints.length || poseCnt || strokeCnt);
  return { baseCnt, poseCnt, strokeCnt, prohibitedJoints, blockers, blocked };
}

export function reportReadyToShip(report) {
  return report?.ok === true && !verificationEvidence(report).blocked
    && (!report.review || report.review.readyToShip === true);
}


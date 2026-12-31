// Reusable BuildPlan & deterministic assembly video timeline spine (zero-dep, browser & Node safe).

export const STEP_PHASES = Object.freeze([
  'buy_cots',
  'mill_cut',
  'machine_joinery',
  'dry_fit',
  'subassembly',
  'pre_finish',
  'carcase',
  'hardware',
  'finish',
  'final_assembly',
]);

export const PHASE_META = Object.freeze({
  buy_cots: { label: 'Buy & Verify', color: '#38bdf8', short: 'BUY' },
  mill_cut: { label: 'Mill & Cut', color: '#f59e0b', short: 'CUT' },
  machine_joinery: { label: 'Joinery & Prep', color: '#fb923c', short: 'PREP' },
  dry_fit: { label: 'Dry Fit', color: '#a78bfa', short: 'FIT' },
  subassembly: { label: 'Sub-Assembly', color: '#34d399', short: 'SUB' },
  pre_finish: { label: 'Pre-Finish', color: '#f472b6', short: 'SND' },
  carcase: { label: 'Carcase', color: '#10b981', short: 'BOX' },
  hardware: { label: 'Hardware', color: '#facc15', short: 'HDW' },
  finish: { label: 'Finish & Cure', color: '#e879f9', short: 'FIN' },
  final_assembly: { label: 'Final Assembly', color: '#22d3ee', short: 'END' },
});

const PHASE_SET = new Set(STEP_PHASES);

function easeOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - (1 - u) * (1 - u) * (1 - u);
}

function easeInOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngleDeg(a, b, t) {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

/**
 * Validates and normalizes a BuildPlan specification.
 * Keeps steps, part keys (A..Z), joint-mapped fasteners, COTS sourcing,
 * tools, finishing schedules, and deterministic camera/approach data in sync.
 */
export function createBuildPlan(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new Error('createBuildPlan requires a specification object.');
  }
  const project = spec.project && typeof spec.project === 'object' ? { ...spec.project } : {};
  const partDirectoryRaw = spec.partDirectory && typeof spec.partDirectory === 'object' ? spec.partDirectory : {};
  const partDirectory = {};
  const solidToPartKey = {};

  for (const [key, entry] of Object.entries(partDirectoryRaw)) {
    const solidNames = Array.isArray(entry.solidNames) ? [...entry.solidNames] : [];
    partDirectory[key] = {
      key,
      name: String(entry.name || key),
      group: String(entry.group || 'Parts'),
      qty: Number(entry.qty ?? Math.max(1, solidNames.length)),
      dimsMm: entry.dimsMm ? { ...entry.dimsMm } : null,
      dimsLabel: entry.dimsLabel ? String(entry.dimsLabel) : '',
      material: String(entry.material || 'Solid Wood'),
      grainAxis: entry.grainAxis || 'none',
      jointFixity: entry.jointFixity || 'glued',
      solidNames,
      stockSourceId: entry.stockSourceId || null,
      cutLabels: Array.isArray(entry.cutLabels) ? [...entry.cutLabels] : [],
      notes: entry.notes ? String(entry.notes) : '',
    };
    for (const sName of solidNames) {
      solidToPartKey[sName] = key;
    }
  }

  const rawSteps = Array.isArray(spec.steps) ? spec.steps : [];
  if (rawSteps.length === 0) {
    throw new Error('createBuildPlan requires at least one step.');
  }

  const cumulativeBuilt = new Set();
  const steps = rawSteps.map((s, idx) => {
    const phase = s.phase || 'final_assembly';
    if (!PHASE_SET.has(phase)) {
      throw new Error(`Step ${idx + 1} has invalid phase "${phase}". Valid: ${STEP_PHASES.join(', ')}`);
    }
    const activePartKeys = Array.isArray(s.activePartKeys) ? [...s.activePartKeys] : [];
    for (const pk of activePartKeys) {
      if (!partDirectory[pk]) {
        throw new Error(`Step ${idx + 1} references unknown activePartKey "${pk}".`);
      }
    }

    const activeSolids = Array.isArray(s.activeSolids)
      ? [...s.activeSolids]
      : activePartKeys.flatMap((pk) => partDirectory[pk].solidNames);

    const hiddenSolids = new Set(Array.isArray(s.hiddenSolids) ? s.hiddenSolids : []);
    let builtSolids;
    if (Array.isArray(s.builtSolids)) {
      builtSolids = [...new Set(s.builtSolids)].filter((name) => !hiddenSolids.has(name));
      cumulativeBuilt.clear();
      for (const name of builtSolids) cumulativeBuilt.add(name);
      for (const name of activeSolids) {
        if (!hiddenSolids.has(name)) cumulativeBuilt.add(name);
      }
    } else {
      for (const name of activeSolids) {
        if (!hiddenSolids.has(name)) cumulativeBuilt.add(name);
      }
      builtSolids = [...cumulativeBuilt].filter((name) => !hiddenSolids.has(name));
    }

    const cam = s.camera && typeof s.camera === 'object' ? s.camera : {};
    const approachVectors = {};
    if (s.approachVectors && typeof s.approachVectors === 'object') {
      for (const [k, v] of Object.entries(s.approachVectors)) {
        if (Array.isArray(v) && v.length === 3) {
          approachVectors[k] = [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
        }
      }
    }

    return {
      number: idx + 1,
      id: s.id || `step_${idx + 1}`,
      title: String(s.title || `Step ${idx + 1}`),
      phase,
      phaseLabel: PHASE_META[phase].label,
      phaseColor: PHASE_META[phase].color,
      summary: String(s.summary || ''),
      instructions: Array.isArray(s.instructions) ? s.instructions.map(String) : [],
      activePartKeys,
      activeSolids,
      builtSolids,
      hiddenSolids: [...hiddenSolids],
      approachVectors,
      trajectories: Array.isArray(s.trajectories) ? s.trajectories.map((tr) => ({ ...tr })) : [],
      spacerGuides: Array.isArray(s.spacerGuides) ? s.spacerGuides.map((sg) => ({ ...sg })) : [],
      toolsUsed: Array.isArray(s.toolsUsed) ? s.toolsUsed.map(String) : [],
      fastenersUsed: Array.isArray(s.fastenersUsed) ? s.fastenersUsed.map((f) => (typeof f === 'string' ? f : { ...f })) : [],
      tip: s.tip ? String(s.tip) : null,
      safety: s.safety ? String(s.safety) : null,
      fastenerLine: s.fastenerLine ? String(s.fastenerLine) : null,
      testDoorSwing: Boolean(s.testDoorSwing),
      testActionId: s.testActionId || (s.testDoorSwing ? 'doors' : null),
      flipUpsideDown: Boolean(s.flipUpsideDown),
      cutawayFront: Boolean(s.cutawayFront),
      showExplodePct: Number.isFinite(s.showExplodePct) ? s.showExplodePct : 0,
      videoDurationSec: Number.isFinite(s.videoDurationSec) && s.videoDurationSec > 0 ? s.videoDurationSec : 2.8,
      camera: {
        yawDeg: Number.isFinite(cam.yawDeg) ? cam.yawDeg : 38,
        pitchDeg: Number.isFinite(cam.pitchDeg) ? cam.pitchDeg : 24,
        distScale: Number.isFinite(cam.distScale) ? cam.distScale : 1.0,
        focus: Array.isArray(cam.focus) && cam.focus.length === 3 ? cam.focus.map(Number) : [0, 0, 0],
      },
    };
  });

  // Back-reference which steps use each part key (for Click-to-Trace -> Jump to Step)
  for (const part of Object.values(partDirectory)) {
    part.steps = [];
  }
  for (const step of steps) {
    for (const pk of step.activePartKeys) {
      if (partDirectory[pk] && !partDirectory[pk].steps.includes(step.number)) {
        partDirectory[pk].steps.push(step.number);
      }
    }
  }

  const tools = spec.tools || { hand: [], power: [], bitsAndConsumables: [] };
  const shoppingList = Array.isArray(spec.shoppingList) ? spec.shoppingList.map((i) => ({ ...i })) : [];
  const fastenersByJoint = Array.isArray(spec.fastenersByJoint) ? spec.fastenersByJoint.map((f) => ({ ...f })) : [];
  const jigsAndSpacers = Array.isArray(spec.jigsAndSpacers) ? spec.jigsAndSpacers.map((j) => ({ ...j })) : [];
  const finishing = spec.finishing || { recommended: [], alternate: [], safetyWarnings: [] };
  const rawActionDemo = spec.actionDemoMeta && typeof spec.actionDemoMeta === 'object' ? spec.actionDemoMeta : null;
  const actionDemoMeta = rawActionDemo ? {
    title: String(rawActionDemo.title || 'Interactive Mechanism Check'),
    subtitle: String(rawActionDemo.subtitle || 'Clearance verified across full motion range.'),
    fastenerLine: String(rawActionDemo.fastenerLine || 'Clearance verified across full motion range'),
    sequence: Array.isArray(rawActionDemo.sequence)
      ? rawActionDemo.sequence.map((q) => ({
        actionId: String(q.actionId),
        startT: Number.isFinite(q.startT) ? q.startT : 0,
        endT: Number.isFinite(q.endT) ? q.endT : 1,
        peak: Number.isFinite(q.peak) ? q.peak : 1,
      }))
      : [],
  } : null;

  const plan = {
    project,
    tools: {
      hand: Array.isArray(tools.hand) ? [...tools.hand] : [],
      power: Array.isArray(tools.power) ? [...tools.power] : [],
      bitsAndConsumables: Array.isArray(tools.bitsAndConsumables) ? [...tools.bitsAndConsumables] : [],
    },
    shoppingList,
    fastenersByJoint,
    jigsAndSpacers,
    finishing,
    partDirectory,
    solidToPartKey,
    steps,
    allSolids: Array.isArray(spec.allSolids) ? [...spec.allSolids] : Object.keys(solidToPartKey),
    hasDoors: Boolean(spec.hasDoors),
    explodeSubtitle: spec.explodeSubtitle ? String(spec.explodeSubtitle) : `${Object.keys(partDirectory).length} part groups · Exploded assembly view`,
    closingNote: spec.closingNote ? String(spec.closingNote) : 'Interactive cuts, 1:1 templates & BOM ready in Studio v2',
    actionDemoMeta,
    verificationBadge: spec.verificationBadge ? String(spec.verificationBadge) : 'Verified Watertight · 0 Clashes',
    getPartBySolid(solidName) {
      const k = solidToPartKey[solidName];
      return k ? partDirectory[k] : null;
    },
    getPart(key) {
      return partDirectory[key] || null;
    },
  };
  return plan;
}

/**
 * Generates deterministic video storyboard chapters from a BuildPlan:
 *   1. hero_reveal (4.5s)
 *   2. explode_overview (4.0s)
 *   3. step chapters (step.videoDurationSec || 2.8s each)
 *   4. action_demo (5.5s)
 *   5. closing_verified (3.5s)
 */
export function buildTimeline(buildPlan, opts = {}) {
  const hMm = buildPlan.project?.overallDimsMm?.height || 400;
  const liftY = Math.max(42, Math.round(hMm * 0.12));
  const stepLiftY = Math.max(55, Math.round(hMm * 0.14));
  const defaultFocus = opts.focus || [0, hMm * 0.48, 0];
  const heroDur = Number.isFinite(opts.heroDurationSec) ? opts.heroDurationSec : 4.5;
  const explodeDur = Number.isFinite(opts.explodeDurationSec) ? opts.explodeDurationSec : 4.0;
  const actionDur = Number.isFinite(opts.actionDurationSec) ? opts.actionDurationSec : 5.5;
  const closingDur = Number.isFinite(opts.closingDurationSec) ? opts.closingDurationSec : 3.5;

  const chapters = [];
  let cursor = 0;

  const pushChapter = (ch) => {
    const startSec = cursor;
    const endSec = cursor + ch.durationSec;
    chapters.push({ ...ch, index: chapters.length, startSec, endSec });
    cursor = endSec;
  };

  const videoFocus = [defaultFocus[0], defaultFocus[1] - liftY, defaultFocus[2]];

  pushChapter({
    id: 'hero_reveal',
    kind: 'hero_reveal',
    title: buildPlan.project?.title || 'Project Overview',
    label: 'Hero Reveal',
    color: '#f59e0b',
    durationSec: heroDur,
    camera: { yawDeg: 32, pitchDeg: 22, distScale: 1.12, focus: videoFocus },
  });

  pushChapter({
    id: 'explode_overview',
    kind: 'explode_overview',
    title: 'Exploded Overview',
    label: 'Explode View',
    color: '#38bdf8',
    durationSec: explodeDur,
    camera: { yawDeg: 40, pitchDeg: 26, distScale: 1.44, focus: videoFocus },
  });

  for (const step of buildPlan.steps) {
    const sFocus = step.camera?.focus || defaultFocus;
    pushChapter({
      id: step.id,
      kind: 'step',
      stepNumber: step.number,
      step,
      title: `Step ${step.number}: ${step.title}`,
      label: `${step.number}. ${step.title}`,
      color: step.phaseColor,
      durationSec: step.videoDurationSec || 2.8,
      camera: {
        ...step.camera,
        distScale: (step.camera?.distScale || 1) * 1.18,
        focus: [sFocus[0], sFocus[1] - stepLiftY, sFocus[2]],
      },
    });
  }

  pushChapter({
    id: 'action_demo',
    kind: 'action_demo',
    title: buildPlan.actionDemoMeta?.title || 'Interactive Mechanism Check',
    label: 'Action Demo',
    color: '#22d3ee',
    durationSec: actionDur,
    camera: { yawDeg: 28, pitchDeg: 24, distScale: 1.24, focus: videoFocus },
  });

  pushChapter({
    id: 'closing_verified',
    kind: 'closing_verified',
    title: buildPlan.project?.title || 'Ready to Build',
    label: 'Verified Spec',
    color: '#22c55e',
    durationSec: closingDur,
    camera: { yawDeg: 34, pitchDeg: 21, distScale: 1.14, focus: videoFocus },
  });

  return {
    totalSec: cursor,
    chapters,
    allSolids: [...buildPlan.allSolids],
    buildPlan,
  };
}

/**
 * Pure deterministic frame sampler for any timestamp tSec in [0, timeline.totalSec].
 */
export function sampleTimeline(timeline, rawTSec) {
  const totalSec = timeline.totalSec || 1;
  const tSec = Math.max(0, Math.min(totalSec, Number.isFinite(rawTSec) ? rawTSec : 0));
  const chapters = timeline.chapters;
  let chapter = chapters[chapters.length - 1];
  for (let i = 0; i < chapters.length; i++) {
    if (tSec <= chapters[i].endSec || i === chapters.length - 1) {
      chapter = chapters[i];
      break;
    }
  }
  const prevChapter = chapter.index > 0 ? chapters[chapter.index - 1] : chapter;
  const chapterT = Math.max(0, Math.min(1, (tSec - chapter.startSec) / Math.max(0.001, chapter.durationSec)));
  const camBlend = chapter.index === 0 ? 1 : easeInOutCubic(Math.min(1, chapterT / 0.34));

  const bp = timeline.buildPlan;
  const visibleSolids = new Set();
  const activeSolids = new Set();
  const ghostSolids = new Set();
  const partOffsets = new Map();
  const actionValues = {};

  let doorAngleDeg = 0;
  let topLiftMm = 0;
  let bowlDropMm = 0;
  let explodePct = 0;
  let trajectoryProgress = 0;
  let showSpacers = false;
  let flipUpsideDown = false;
  let cutawayFront = false;
  let hud;

  let camera = {
    yawDeg: lerpAngleDeg(prevChapter.camera.yawDeg, chapter.camera.yawDeg, camBlend),
    pitchDeg: lerp(prevChapter.camera.pitchDeg, chapter.camera.pitchDeg, camBlend),
    distScale: lerp(prevChapter.camera.distScale, chapter.camera.distScale, camBlend),
    focus: [
      lerp(prevChapter.camera.focus[0], chapter.camera.focus[0], camBlend),
      lerp(prevChapter.camera.focus[1], chapter.camera.focus[1], camBlend),
      lerp(prevChapter.camera.focus[2], chapter.camera.focus[2], camBlend),
    ],
  };

  const showAll = () => {
    for (const s of timeline.allSolids) visibleSolids.add(s);
  };

  if (chapter.kind === 'hero_reveal') {
    showAll();
    camera.yawDeg = chapter.camera.yawDeg + chapterT * 360;
    hud = {
      mode: 'hero',
      badge: `${bp.project?.skillLevel || 'PROJECT'} · ${bp.project?.estBuildHours || '~4–6 hrs'} · ${bp.project?.estCostUsd ? `$${bp.project.estCostUsd} est.` : ''}`.replace(/\s*·\s*$/, ''),
      title: bp.project?.title || 'Blood Forge Build',
      subtitle: `${bp.project?.dimsSummary || ''}  ·  ${bp.project?.speciesLabel || ''}`.trim(),
      stepNumber: 0,
      totalSteps: bp.steps.length,
      activePartChips: [],
      fastenerLine: bp.project?.fitToItemNote || '',
      tip: null,
      safety: null,
    };
  } else if (chapter.kind === 'explode_overview') {
    showAll();
    const tri = chapterT < 0.42
      ? easeOutCubic(chapterT / 0.42)
      : chapterT < 0.68
        ? 1
        : 1 - easeInOutCubic((chapterT - 0.68) / 0.32);
    explodePct = tri * 0.85;
    camera.yawDeg = lerp(chapter.camera.yawDeg - 8, chapter.camera.yawDeg + 14, chapterT);
    const totalParts = Object.keys(bp.partDirectory).length;
    hud = {
      mode: 'explode',
      badge: `PARTS & SUB-ASSEMBLIES · ${totalParts} PART TYPES`,
      title: 'Exploded Overview',
      subtitle: bp.explodeSubtitle || `${totalParts} part groups · Exploded assembly view`,
      stepNumber: 0,
      totalSteps: bp.steps.length,
      activePartChips: Object.values(bp.partDirectory).slice(0, 8).map((p) => `${p.key}: ${p.name}`),
      fastenerLine: `${bp.steps.length} guided shop steps · Zero guesswork dimensions`,
      tip: null,
      safety: null,
    };
  } else if (chapter.kind === 'step') {
    const st = chapter.step;
    const builtSet = new Set(st.builtSolids);
    const activeSet = new Set(st.activeSolids);
    for (const s of builtSet) visibleSolids.add(s);
    for (const s of activeSet) {
      visibleSolids.add(s);
      activeSolids.add(s);
    }
    const flyEase = easeOutCubic(Math.min(1, chapterT / 0.48));
    for (const sName of activeSet) {
      const vec = st.approachVectors[sName];
      if (vec) {
        const rem = 1 - flyEase;
        partOffsets.set(sName, [vec[0] * rem, vec[1] * rem, vec[2] * rem]);
      }
    }
    // Subtle orbit drift keeps every step visually alive
    camera.yawDeg += (chapterT - 0.5) * 6;
    trajectoryProgress = chapterT < 0.36 ? 0 : Math.min(1, (chapterT - 0.36) / 0.48);
    showSpacers = st.spacerGuides.length > 0 && chapterT > 0.2;
    flipUpsideDown = st.flipUpsideDown;
    cutawayFront = st.cutawayFront;
    explodePct = st.showExplodePct || 0;
    if (st.testActionId && chapterT > 0.48) {
      const actT = (chapterT - 0.48) / 0.52;
      actionValues[st.testActionId] = Math.sin(actT * Math.PI) * 0.78;
      if (st.testActionId === 'doors' && bp.hasDoors) {
        doorAngleDeg = actionValues.doors * 96;
      }
    }

    const chips = st.activePartKeys.map((pk) => {
      const info = bp.partDirectory[pk];
      return info ? `${info.key} ${info.name}${info.dimsLabel ? ` (${info.dimsLabel})` : ''}` : pk;
    });
    hud = {
      mode: 'step',
      badge: `STEP ${st.number} / ${bp.steps.length} · ${st.phaseLabel.toUpperCase()}`,
      title: st.title,
      subtitle: st.summary,
      stepNumber: st.number,
      totalSteps: bp.steps.length,
      activePartChips: chips,
      fastenerLine: st.fastenerLine || (st.fastenersUsed.length ? st.fastenersUsed.map((f) => (typeof f === 'string' ? f : `${f.qty}× ${f.spec}`)).join(' · ') : ''),
      tip: st.tip,
      safety: st.safety,
    };
  } else if (chapter.kind === 'action_demo') {
    showAll();
    camera.yawDeg = lerp(24, -22, easeInOutCubic(chapterT));
    const seq = bp.actionDemoMeta?.sequence || [];
    if (seq.length > 0) {
      for (const item of seq) {
        if (chapterT < item.startT || chapterT > item.endT) continue;
        const span = Math.max(0.001, item.endT - item.startT);
        const lt = (chapterT - item.startT) / span;
        const env = lt < 0.35
          ? easeOutCubic(lt / 0.35)
          : lt < 0.65
            ? 1
            : 1 - easeInOutCubic((lt - 0.65) / 0.35);
        actionValues[item.actionId] = Math.max(actionValues[item.actionId] || 0, env * (item.peak ?? 1));
      }
      if (actionValues.doors) doorAngleDeg = actionValues.doors * 102;
      if (actionValues.lift_top) {
        topLiftMm = actionValues.lift_top * 140;
        bowlDropMm = actionValues.lift_top * 95;
      }
    } else if (bp.hasDoors) {
      if (chapterT < 0.52) {
        const v = Math.sin(Math.min(1, chapterT / 0.52) * Math.PI);
        actionValues.doors = v;
        doorAngleDeg = v * 102;
      }
      if (chapterT > 0.36) {
        const lt = (chapterT - 0.36) / 0.64;
        const env = lt < 0.4 ? easeOutCubic(lt / 0.4) : lt < 0.68 ? 1 : 1 - easeInOutCubic((lt - 0.68) / 0.32);
        actionValues.lift_top = env;
        topLiftMm = env * 140;
        bowlDropMm = env * 95;
      }
    } else {
      const env = chapterT < 0.38 ? easeOutCubic(chapterT / 0.38) : chapterT < 0.68 ? 1 : 1 - easeInOutCubic((chapterT - 0.68) / 0.32);
      actionValues.lift_top = env;
      topLiftMm = env * 140;
      bowlDropMm = env * 95;
    }
    hud = {
      mode: 'action',
      badge: 'LIVE MECHANISM CHECK',
      title: bp.actionDemoMeta?.title || 'Interactive Mechanism Check',
      subtitle: bp.actionDemoMeta?.subtitle || 'Clearance verified across full motion range.',
      stepNumber: bp.steps.length,
      totalSteps: bp.steps.length,
      activePartChips: [],
      fastenerLine: bp.actionDemoMeta?.fastenerLine || 'Clearance verified across full motion range',
      tip: null,
      safety: null,
    };
  } else {
    showAll();
    camera.yawDeg = chapter.camera.yawDeg + chapterT * 24;
    hud = {
      mode: 'closing',
      badge: 'BLOOD FORGE VERIFIED BUILD PACKET',
      title: bp.project?.title || 'Ready for the Shop',
      subtitle: bp.verificationBadge,
      stepNumber: bp.steps.length,
      totalSteps: bp.steps.length,
      activePartChips: [
        `${bp.project?.dimsSummary || ''}`,
        `${bp.project?.speciesLabel || ''}`,
        `${bp.steps.length} Steps`,
      ].filter(Boolean),
      fastenerLine: bp.closingNote || 'Interactive cuts, 1:1 templates & BOM ready in Studio v2',
      tip: null,
      safety: null,
    };
  }

  return {
    tSec,
    totalSec,
    globalProgress: totalSec > 0 ? tSec / totalSec : 0,
    chapterIndex: chapter.index,
    chapter,
    chapterT,
    camera,
    visibleSolids,
    activeSolids,
    ghostSolids,
    partOffsets,
    actionValues,
    doorAngleDeg,
    topLiftMm,
    bowlDropMm,
    explodePct,
    trajectoryProgress,
    showSpacers,
    flipUpsideDown,
    cutawayFront,
    hud,
  };
}

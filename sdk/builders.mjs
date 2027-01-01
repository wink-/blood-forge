// Declarative human-unit physical-world builders + patcher + codemode ejector.
// All private helpers use the `_bd` prefix for pack_studio.mjs concatenation safety.
import { parseLengthMm, parseMassKg, parseForceN, parseDistributedLoadNPerMm, parseMomentNmm, parseAngleDeg, formatCompared } from './units.mjs';
import { renderShopMarkdown } from './packet.mjs';
import { VERSION } from './version.mjs';
import { ForgeError, appendReportDiagnostic } from './diagnostics.mjs';

export const BUILDER_SCHEMAS = {
  version: VERSION,
  unitsNote: 'Lengths: mm or "60 in", "5\' 6\\"", "3/4 in". Masses: kg or "3000 lb". Forces: N or "400 lbf". Angles: deg or "0.2 rad".',
  conventions: {
    axes: 'Right-handed Y-up (+Y) in specs/reports/GLB/poses; STL/3MF auto-convert to Z-up.',
    printOrient: 'Euler deg [rx,ry,rz] or "auto" (NOT a direction vector).',
    transforms: 'Order: primitive -> rotate [rx,ry,rz] about local origin (X,Y,Z; box center, cyl/hexNut/revolve start) -> chamfer/fillet/shell -> restOnFloor/placeOnTopOf/align/translate -> booleans.',
    mount1Port: 'Aligns port normals parallel; pass flip:true for outward-normal "sit on top" mates.',
    mountTargetObj: '{part,offset?,normal?} defaults to part center, normal [0,1,0]; offset is [dx,dy,dz].',
    variables: 'vars supports exact "$name" and negated "-$name".',
    portKinds: ['pin', 'bolt_pattern', 'shaft', 'face', 'pipe', 'generic'],
    nonPrintable: 'printable:false (or exportable:false) excludes hardware from 3MF/STL/bed/slice.',
    sheetNestAllowRotate: 'Default true; false locks grain.',
  },
  patchOps: {
    order: 'deep-merge -> updateLoads/updateCutouts -> removes -> adds -> named updates',
    ops: [
      'addParts', 'updateParts', 'removeParts',
      'addComponents', 'updateComponents', 'removeComponents',
      'addCutouts', 'updateCutouts', 'removeCutoutIndex',
      'addNodes', 'updateNodes', 'removeNodes',
      'addMembers', 'updateMembers', 'removeMembers',
      'addJoints', 'updateJoints', 'removeJoints',
      'addLoads', 'updateLoads', 'removeLoads',
    ],
    notes: 'Unknown keys throw with hint. Assembly FEA ops route to fea.*; cutout ops take {part:...}, [{part,...}], or single wallWithCutouts; *Parts match component aliases; removes fail closed.',
  },
  builders: {
    enclosure: {
      description: '3D-printed enclosure: cutouts, bosses, lid, ears, bed check, chamfer/fillet, dual-extruder printParts.',
      params: {
        title: { type: 'string', default: 'Electronics Enclosure' },
        length: { type: 'length', default: 110 },
        width: { type: 'length', default: 76 },
        height: { type: 'length', default: 36, note: 'Body only; outer H = height + lidThickness + lidGap.' },
        wall: { type: 'length', default: 2.6 },
        floor: { type: 'length', default: 'max(2.4, wall)' },
        cornerR: { type: 'length', default: 6, note: '3D CSG fillet (0 = square walls).' },
        edgeChamfer: { type: 'length', default: 0 },
        edgeFillet: { type: 'length', default: 0 },
        material: { type: 'MaterialId', default: 'pla' },
        bodyColor: { type: '[r,g,b] | "#rrggbb"', default: 'material.color' },
        lidMaterial: { type: 'MaterialId', default: 'petg' },
        lidColor: { type: '[r,g,b] | "#rrggbb"', default: 'lidMaterial.color' },
        lidType: { type: "'recessed' | 'flat' | 'none'", default: 'recessed' },
        lidThickness: { type: 'length', default: 3.0 },
        lidClearance: { type: 'length', default: 0.35 },
        lidGap: { type: 'length', default: 0 },
        mountingEars: { type: 'boolean', default: false },
        earHoleDia: { type: 'length', default: 4.4 },
        bosses: { type: "'corners' | false | Array<{x,z,h?,insert?}>", default: 'corners', note: 'Or exact PCB [{x,z,h?,insert?}].' },
        pcbBosses: { type: 'Array<{x,z,h?,screw?,insert?}>', default: [], note: 'Separate internal PCB standoffs.' },
        bossGussets: { type: 'boolean', default: false, note: 'Corner boss gusset ribs.' },
        bossScrew: { type: "'M2' | 'M2.5' | 'M3' | 'M4' | 'M5' | 'M6'", default: 'M3' },
        bossInsert: { type: 'boolean', default: false, note: 'Brass heat-set insert bosses.' },
        bossMode: { type: "'standoff' | 'lid'", default: 'standoff', note: "'lid' reaches Y=H w/ lid holes." },
        lidCounterbore: { type: 'boolean', default: false, note: 'Counterbore lid holes (bossMode=lid).' },
        cutouts: { type: "Array<{face:'front'|'back'|'left'|'right'|'top'|'bottom',type:'rect'|'roundedRect'|'circle'|'slot'|'teardrop',x,y,w?,h?,r?,len?,width?,rotDeg?,overhangDeg?}>", default: [], note: 'front=+Z,back=-Z,left=-X,right=+X,top=+Y,bottom=-Y; side x=0 center, y=0 floor top.' },
        bedW: { type: 'length', default: 250 },
        bedD: { type: 'length', default: 210 },
        strictInterference: { type: 'boolean', default: true },
      },
      example: {
        kind: 'enclosure',
        title: 'Pi 5 Case',
        length: 95,
        width: 65,
        height: 32,
        bossScrew: 'M2.5',
        mountingEars: true,
        cutouts: [
          { face: 'front', type: 'roundedRect', x: -16, y: 8, w: 10, h: 4.2, r: 1.5 },
          { face: 'front', type: 'roundedRect', x: 6, y: 8, w: 7.5, h: 3.8, r: 1.2 },
          { face: 'left', type: 'slot', x: 0, y: 15, len: 22, width: 3 },
          { face: 'top', type: 'circle', x: 0, y: 0, r: 14 },
        ],
      },
    },
    workbench: {
      description: 'Timber workbench: 4x4/2x4 frame, laminated top/shelf, 3D FEA, cut-lists, 2D sheet nest.',
      params: {
        title: { type: 'string', default: 'Workshop Bench' },
        length: { type: 'length', default: 1524 },
        depth: { type: 'length', default: 610 },
        height: { type: 'length', default: 865 },
        load: { type: 'force', default: 1800 },
        racking: { type: 'force', default: 450 },
        topPlies: { type: 'number', default: 2 },
        plyThickness: { type: 'length', default: 19.05 },
        legSection: { type: 'SectionId', default: 'lumber_4x4' },
        apronSection: { type: 'SectionId', default: 'lumber_2x4' },
        material: { type: 'MaterialId', default: 'douglas_fir' },
        lowerShelf: { type: 'boolean', default: true },
        shelfHeight: { type: 'length', default: 200 },
        effectiveLengthK: { type: 'number', default: null, note: 'Buckling K for L1b..L4b.' },
        bracing: { type: "'none' | 'knee'", default: 'none', note: "'knee' adds 4 diagonal braces." },
        lumberStockLen: { type: 'length', default: 2438 },
        sheetW: { type: 'length', default: 2440 },
        sheetH: { type: 'length', default: 1220 },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0 },
        sheetGap: { type: 'length', default: null, note: 'Overrides sheet nest kerf.' },
        sheetMargin: { type: 'length', default: 6 },
        combos: { type: 'Array<{name,factors}> | Record<string,number|Record<string,number>>', default: '{Live:1,Rack:1}' },
        joints: { type: 'Array<JointSpec>', default: '2 bolt checks', note: 'L1a..L4b,AF1/2,AB1/2,AL/AR,CM,SF/SB,SL/SR,KB_*.' },
        minSafetyFactor: { type: 'number', default: 2.0 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
        enforceL360: { type: 'boolean', default: true },
        strictInterference: { type: 'boolean', default: true },
      },
      example: { kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in', load: '400 lbf', racking: '100 lbf' },
    },
    trailer: {
      description: 'Welded HSS steel utility trailer: tongue, running gear, FEA, CG balance, 20 ft cut-list.',
      params: {
        title: { type: 'string', default: 'Welded Trailer FEA' },
        deckLength: { type: 'length', default: 2438 },
        deckWidth: { type: 'length', default: 1524 },
        tongueLength: { type: 'length', default: 1150 },
        axleOffsetPct: { type: 'number', default: 63 },
        payload: { type: 'mass', default: 1134 },
        frontPayload: { type: 'mass', default: 0, note: 'Tongue cargo mass.' },
        frontPayloadX: { type: 'length', default: '-tongueLength * 0.45', note: 'Hitch=-tongueLength, deck front=0.' },
        brakeG: { type: 'number', default: 0, note: 'Longitudinal FX brake g.' },
        swayG: { type: 'number', default: 0, note: 'Lateral FZ sway g.' },
        dynFactor: { type: 'number', default: 1.5 },
        railSection: { type: 'SectionId', default: 'rhs_2x3x0120' },
        crossSection: { type: 'SectionId', default: 'shs_2x2x0120' },
        material: { type: 'MaterialId', default: 'steel_a500b' },
        tireDiameter: { type: 'length', default: '530 (<500 kg) | 650' },
        tireWidth: { type: 'length', default: '145 (<500 kg) | 175' },
        fenders: { type: 'boolean', default: false, note: '3-panel welded fenders.' },
        steelStockLen: { type: 'length', default: 6096 },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0 },
        combos: { type: 'Array<{name,factors}> | Record<string,Record<string,number>>', default: '{Dead:1,Payload:dynFactor}' },
        joints: { type: 'Array<JointSpec>', default: '3 fillet welds' },
        minSafetyFactor: { type: 'number', default: 1.5 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
        targetTongueMinPct: { type: 'number', default: 10 },
        targetTongueMaxPct: { type: 'number', default: 15 },
      },
      example: { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '3000 lb', axleOffsetPct: 63 },
    },
    planter: {
      description: 'Raised lumber planter: slats, cleats, drain floor, top cap, wet-soil FEA, cut-list.',
      params: {
        title: { type: 'string', default: 'Cedar Planter Box' },
        length: { type: 'length', default: 1200, note: 'Frame (+28mm w/ cap).' },
        width: { type: 'length', default: 500, note: 'Frame (+28mm w/ cap).' },
        height: { type: 'length', default: 480, note: 'Overall; omit if interiorDepth set.' },
        interiorDepth: { type: 'length', default: null, note: 'Cavity depth above floor.' },
        soilDepth: { type: 'length', default: null, note: 'Wet soil depth (<= cavity).' },
        legClearance: { type: 'length', default: 40 },
        material: { type: 'MaterialId', default: 'cedar_western_red' },
        postMaterial: { type: 'MaterialId', default: 'material' },
        postSection: { type: 'SectionId', default: 'lumber_4x4' },
        slatSection: { type: 'SectionId', default: 'lumber_1x6' },
        slatGap: { type: 'length', default: 3 },
        capSection: { type: 'SectionId | "none"', default: 'lumber_2x4' },
        capJoinery: { type: "'miter' | 'butt'", default: 'miter' },
        drainSection: { type: 'SectionId', default: 'lumber_1x4' },
        stockLen: { type: 'length', default: 2438 },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0 },
        endTrimBySection: { type: 'Record<string,length>', default: null },
        joints: { type: 'Array<JointSpec>', default: '2 screw checks' },
        minSafetyFactor: { type: 'number', default: 1.5 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
      },
      example: { kind: 'planter', length: '4 ft', width: '20 in', height: '19 in' },
    },
    fountain: {
      description: 'Cast-concrete fountain basin, optional pedestal, 2-part mold w/ pullAxis & draft DFM.',
      params: {
        title: { type: 'string', default: 'Cement Fountain + Mold' },
        basinRadius: { type: 'length', default: 210 },
        basinHeight: { type: 'length', default: 175 },
        wallThick: { type: 'length', default: 28 },
        draftDeg: { type: 'angle', default: 6 },
        minDraftDeg: { type: 'angle', default: 3 },
        includePedestal: { type: 'boolean', default: true },
        pedestalMode: { type: "'base' | 'elevated'", default: 'base' },
        pedestalHeight: { type: 'length', default: null },
        pedestalBottomRadius: { type: 'length', default: null },
        pedestalTopRadius: { type: 'length', default: null },
        includeMold: { type: 'boolean', default: true },
        moldMode: { type: "'revolve' | 'boolean'", default: 'revolve', note: 'pullAxis: ±Z revolve, ±X boolean.' },
        moldGap: { type: 'length', default: 70 },
      },
      example: { kind: 'fountain', basinRadius: '8.5 in', basinHeight: '7 in', draftDeg: 6 },
    },
    frame: {
      description: '3D structural frame: beams, optional flat/sloped deck, FEA + Ky/Kz buckling, cut-lists w/ miters.',
      params: {
        title: { type: 'string', default: 'Structural Frame' },
        domain: { type: 'DomainKind', default: 'auto (wood_frame/steel_frame)' },
        nodes: { type: 'Record<string,[x,y,z]>', default: {} },
        supports: { type: "Record<string,'fixed'|'pinned'|'roller_y'|'roller_yz'|boolean[6]>", default: {} },
        material: { type: 'MaterialId', default: 'steel_a500b' },
        section: { type: 'SectionId | {b,h,t?}', default: 'rhs_2x3x0120' },
        sections: { type: 'Record<string,{b,h,t?}|SectionProps>', default: null },
        members: { type: 'Array<{name,ni,nj,material?,section?,rotationDeg?,releases?,effectiveLengthK?,effectiveLengthKy?,effectiveLengthKz?,miterStart?,miterEnd?}>', default: [], note: 'rot=0: h vertical in XY. K: num or {k,ky,kz}.' },
        continuousGroups: { type: 'string[][]', default: null },
        mergeCollinearCuts: { type: 'boolean', default: false },
        loads: {
          type: "Array<{kind:'nodal'|'memberPoint'|'memberDist',target,dir,mag?|w1?,w2?,x?,x1?,x2?,caseName?}>",
          default: [],
          note: 'Units OK: "lbf/in", "lb/ft", "lbf*in". Ex: {kind:"memberDist",target:"beam",dir:"FY",w1:"-1 lbf/in",w2:"-1 lbf/in"}.',
        },
        addSelfWeight: { type: 'boolean', default: false, note: 'caseName "Dead".' },
        combo: { type: 'Record<string,number>', default: { Default: 1.0 } },
        combos: { type: 'Array<{name,factors}> | Record<string,Record<string,number>>', default: null },
        joints: { type: 'Array<{label?,type?:"weld"|"bolt"|"pin"|"wood_screw"|"lag_bolt"|"pocket_screw"|"pocket_hole",fastener?,stockThickMm?,member,end?:"i"|"j",forces?,legMm?,weldGrade?,fExx?,pattern?,connectedMember?,matingWallMm?,b?,h?,length?,diaMm?,count?,shearPlanes?,grade?,fUb?,threadsInShear?,axialInShear?,plateThickMm?,plateFu?,spacingMm?,embedMm?,woodSg?,woodCheck?}>', default: null },
        stockLen: { type: 'length', default: 6096 },
        stockLenBySection: { type: 'Record<string,length>', default: null },
        deck: { type: "{thickness,material?,xMin?,xMax?,zMin?,zMax?,y?,yRef?:'centerline'|'bottom'|'top',slopeDeg?,slopeAxis?,pitch?,yFront?,yBack?,yLeft?,yRight?}", default: null, note: 'yRef default centerline if y* set; bottom seats underside.' },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0 },
        endTrimBySection: { type: 'Record<string,length>', default: null },
        minSafetyFactor: { type: 'number', default: 1.5 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
        maxDeflectionRatio: { type: 'number', default: 180, note: 'L/180; >3x blocks.' },
        maxDeflectionMm: { type: 'length', default: null },
      },
      example: {
        kind: 'frame',
        title: 'Steel Gantry',
        nodes: { BL: [0, 0, 0], BR: [2000, 0, 0], TL: [0, 1500, 0], TR: [2000, 1500, 0] },
        supports: { BL: 'fixed', BR: 'fixed' },
        members: [
          { name: 'col_L', ni: 'BL', nj: 'TL' },
          { name: 'col_R', ni: 'BR', nj: 'TR' },
          { name: 'beam', ni: 'TL', nj: 'TR' },
        ],
        loads: [{ kind: 'memberPoint', target: 'beam', dir: 'FY', mag: '-500 lbf', x: 1000 }],
      },
    },
    assembly: {
      description: 'Multi-part CAD: $vars, 16 shapes, topo-sort, ports/components, mechanisms, FEA, poses, cut/nest, balance/stability, buildPlan.',
      params: {
        title: { type: 'string', default: 'Custom Assembly' },
        domain: { type: 'DomainKind', default: 'generic' },
        vars: { type: 'Record<string,any>', default: null },
        sectionGroups: { type: 'Record<string,SectionId|{b,h,t?}>', default: null },
        ports: { type: 'Array<{name,origin,axis?,normal?,xHint?,part?,kind?,dia?,thread?,clearLen?,meta?}>', default: [] },
        components: { type: 'Array<{use,as?,params?,at?,mount?,flip?,spinDeg?,offset?,upHint?,allowFloating?}>', default: [] },
        parts: { type: 'Array<{name,shape,sectionGroup?,printable?,bought?,designation?,colorName?,buyGroup?,buyLabel?,qty?,sourcing?,note?,role?,...}|{use,as?,params?,at?,mount?,flip?,spinDeg?,offset?,upHint?,allowFloating?}>', default: [], note: 'Topo-sorted on placeOnTopOf/booleans. See assembly.shapes.' },
        fea: { type: '{nodes,supports,material?,section?,sections?,members,loads?,addSelfWeight?,combo?,combos?,joints?,minSafetyFactor?,minBucklingSF?,minJointSF?,maxDeflectionMm?,maxDeflectionRatio?}', default: null, note: 'Unit loads OK; coincident nodes emit FEA_COINCIDENT_NODES.' },
        poseSweepSteps: { type: 'number', default: 0 },
        poses: { type: 'Record<string,PoseCfg>', default: null, note: 'Part map or {sweepSteps?,stages?,transforms:{p:{pivot?,rotate?,translate?,tRange?,stage?,parent?,coupledTo?,visible?,hidden?,trackBetween?:{a,b,anchorEnd?,mode?,rodPart?,minLen?,maxLen?,offsetA?,offsetB?,applyToBase?}}}}.' },
        cutList: { type: '{items?,fromBeams?,stockLen,stockLenBySection?,kerf?,endTrim?,endTrimBySection?}', default: null },
        sheetNest: { type: '{items,sheetW,sheetH,kerf?,sheetGap?,margin?,allowRotate?}', default: null },
        polyNest: { type: '{items?,fromParts?,qty?,qtyByPart?,sheetW,sheetH,kerf?,sheetGap?,margin?,rotationSteps?,allowHoles?}', default: null },
        trailerBalance: { type: '{components?|masses?,hitchX,axleX}', default: null },
        stability: { type: '{partMassKg?,loads?,tippingForceN?|tippingForce?,heightY?|height?,directions?,minTippingSF?,footFrictionMu?,slidingForceN?|operatingForceN?,crankTorqueNm?,crankRadiusMm?,minSlidingSF?}', default: null, note: 'partMassKg replaces solid mass by part name. Loads add external mass. Needs tippingForceN>0 for minTippingSF; footFrictionMu enables minSlidingSF.' },
        mechanismHold: { type: '{loadMassKg,pitchRadiusMm,frictionTorqueNm?,springForceN?,frictionMu?,frictionRadiusMm?,slickFactor?,minHoldSF?,strict?}', default: null },
        consumables: { type: 'Array<string|{name,qty?,note?,estUsd?}>', default: null },
        tools: { type: 'Array<string>|{hand?,power?,bitsAndConsumables?}', default: null },
        inputs: { type: 'Array<string|{param,min?,max?,label?,unit?}>', default: null },
        buildPlan: { type: '{title?,about?,consumables?,buy?,tools?,inputs?,scenes?,steps:[{title,note|summary?,phase?,show?,add?,parts?,approachVectors?,toolAction?,testActionId?,camera?}]}', default: null },
        bom: { type: 'Array<{item,qty,note?}>', default: [] },
        checkInterference: { type: 'boolean', default: true },
        interferenceTolMm: { type: 'number', default: 0.15, min: 0 },
        checkDraft: { type: 'boolean', default: false, note: 'Also measure mold draft alongside overhang.' },
        strictInterference: { type: 'boolean', default: false },
      },
      shapes: {
        box: { params: 'sx|w,sy|h,sz|d,centered?(true)', anchor: 'center (or corner if centered:false)', axis: 'X=w,Y=h,Z=d', example: { name: 'base', shape: 'box', sx: 80, sy: 10, sz: 40, restOnFloor: 0 } },
        cylinder: { params: 'h|height,r|radius|od|d,rBot?,rTop?,id?,segs?,centered?(false)', anchor: 'bottom center y=0', axis: '+Y', example: { name: 'sleeve', shape: 'cylinder', od: 50, id: 32, height: 40, restOnFloor: 0 } },
        sphere: { params: 'r|radius|od|d,segs?,stacks?', anchor: 'center', axis: 'isotropic', example: { name: 'knob', shape: 'sphere', d: 24, translate: [0, 12, 0] } },
        extrude: { params: 'profile(circle|teardrop|roundedRect|pts),rings?,r?,w?,h?,overhangDeg?,segs?,dogbone?,toolRadius?,height|depth', anchor: 'y=0 plane', axis: '+Y; 2D (x,y)->(X,-Z)', example: { name: 'plate', shape: 'extrude', profile: 'roundedRect', w: 60, h: 40, r: 6, height: 8, restOnFloor: 0 } },
        revolve: { params: 'rings|profile([[r,y],...] units OK),segs?,deg?', anchor: 'r=0 on Y', axis: '+Y lathe', example: { name: 'bowl', shape: 'revolve', rings: [[0, 0], [30, 0], [35, 25], [28, 25], [24, 6], [0, 6]], segs: 32 } },
        wallWithCutouts: { params: 'w|width,h|height,t|thickness,cutouts:[{type,x,y,w?,h?,r?,len?,width?,rotDeg?,overhangDeg?}]', anchor: 'x centered, y from bottom, Z centered', axis: 'XY plane, thick Z', example: { name: 'wall', shape: 'wallWithCutouts', w: 80, h: 40, t: 4, cutouts: [{ type: 'circle', x: 0, y: 20, r: 6 }] } },
        counterbore: { params: 'fastener,depth|height|h,headDepth?,extraTop?,extraBot?,segs?', anchor: 'y=0 start', axis: '+Y (tool)', example: { name: 'cb_m5', shape: 'counterbore', fastener: 'm5', depth: 12, toolOnly: true } },
        countersink: { params: 'fastener,depth|height|h,extraTop?,extraBot?,segs?', anchor: 'y=0 start', axis: '+Y (tool)', example: { name: 'cs_m4', shape: 'countersink', fastener: 'm4', depth: 10, toolOnly: true } },
        heatSetBoss: { params: 'fastener,height|h|depth,od?,id?,wallThick?,boreDepth?,through?,segs?', anchor: 'y=0 base', axis: '+Y', example: { name: 'boss_m3', shape: 'heatSetBoss', fastener: 'm3', height: 8, restOnFloor: 0 } },
        hexNutPocket: { params: 'fastener,depth|height|h?,af?,rotDeg?,ceilingConeDeg?,clearanceDia?,blind?', anchor: 'y=0 start', axis: '+Y (tool)', example: { name: 'nut_m3', shape: 'hexNutPocket', fastener: 'm3', depth: 3.2, blind: false, toolOnly: true } },
        pocketHole: { params: 'fastener,stockThickMm|thickness|t|depth,pilotDia?,boreDia?,pilotLen?,boreLen?,angleDeg?,extraBot?,tilt?,segs?', anchor: 'entry @ origin, 15°', axis: '15° tilt (tool)', example: { name: 'ph_1', shape: 'pocketHole', fastener: 'pocket_screw_coarse', stockThickMm: '3/4 in', toolOnly: true } },
        beam: { params: 'p0,p1,section?|b|w|width?,h|height?,t|thickness?(0 solid),rotationDeg?', anchor: 'centerline p0->p1', axis: '+X along p1-p0', example: { name: 'rail', shape: 'beam', p0: [0, 0, 0], p1: [500, 0, 0], section: 'shs_1_5x1_5x0120' } },
        boolean: { params: 'op(union|subtract|intersect),base|a,tools|b', anchor: 'base world coords', axis: 'Y-up (topo-sorted)', example: { name: 'drilled', shape: 'boolean', op: 'subtract', base: 'plate', tools: ['hole_1'] } },
        spurGear: { params: 'teeth,moduleMm|dp,pressureAngleDeg?(20),width|h,boreD?,keyway?,backlashMm?,profileShift?,axis?(y),centered?(false)', anchor: 'center y=0', axis: '+Y (or x/z)', example: { name: 'pinion', shape: 'spurGear', teeth: 18, dp: 12, width: 12, boreD: 6.8 } },
        gearRack: { params: 'teeth|length,moduleMm|dp,pressureAngleDeg?(20),width|h,backingH?,backlashMm?,plainStartMm?,plainEndMm?,centered?(true)', anchor: 'pitch line z=0', axis: 'len +X, width +Y, teeth -Z', example: { name: 'rack', shape: 'gearRack', teeth: 16, dp: 12, width: 10 } },
        helicalSpring: { params: 'od,wireD,freeLen,activeCoils?,totalCoils?,compressedLen?,shearModulusGpa?,centered?(false)', anchor: 'bottom center y=0', axis: '+Y', example: { name: 'spring', shape: 'helicalSpring', od: 12.7, wireD: 1.15, freeLen: 19.05, activeCoils: 5 } },
      },
      example: {
        kind: 'assembly',
        domain: '3d_print',
        title: 'Bracket Pair',
        parts: [
          { name: 'base', shape: 'box', sx: 80, sy: 6, sz: 40, restOnFloor: 0 },
          { name: 'rib', shape: 'wallWithCutouts', w: 60, h: 30, t: 6, cutouts: [{ type: 'circle', x: 0, y: 15, r: 6 }], placeOnTopOf: 'base' },
        ],
      },
    },
  },
};

function _bdClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function _bdNumLen(v, def) {
  return parseLengthMm(v, def);
}

function _bdPosLen(raw, key, fallback, { maxMm = 50000, nullable = false } = {}) {
  if (raw === undefined) return fallback;
  if (raw === null) {
    if (nullable) return null;
    throw new ForgeError('INPUT_INVALID_PARAM', `Parameter "${key}" cannot be null.`, { target: key });
  }
  const v = parseLengthMm(raw, NaN);
  if (!Number.isFinite(v) || v <= 0) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Parameter "${key}" must be > 0 mm (got ${JSON.stringify(raw)}).`, { target: key });
  }
  if (v > maxMm) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Parameter "${key}" (${v.toFixed(1)} mm) exceeds maximum supported bound (${maxMm} mm / ${maxMm / 1000} m). Check units.`, { target: key });
  }
  return v;
}

function _bdAssertArray(raw, key) {
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Parameter "${key}" must be an array (got ${typeof raw}).`, { target: key });
  }
}

function _bdSuggestKey(key, validKeys) {
  const lk = String(key || '').toLowerCase();
  let best = null;
  let bestD = Infinity;
  for (const vk of validKeys) {
    const lvk = vk.toLowerCase();
    const d = _bdLevenshtein(lk, lvk);
    if (d <= 4 && d < bestD) { bestD = d; best = vk; }
  }
  return best;
}

function _bdRound(n, dp = 2) {
  return Number.isFinite(n) ? Number(n.toFixed(dp)) : n;
}

function _bdParseColor(col, fallback) {
  if (typeof col === 'string') {
    const hex = col.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
      ];
    }
    return fallback;
  }
  if (Array.isArray(col) && col.length >= 3) {
    const r = Number(col[0]);
    const g = Number(col[1]);
    const b = Number(col[2]);
    if ([r, g, b].every(Number.isFinite)) {
      const scale = (r > 1 || g > 1 || b > 1) ? 1 / 255 : 1;
      return [
        Math.max(0, Math.min(1, r * scale)),
        Math.max(0, Math.min(1, g * scale)),
        Math.max(0, Math.min(1, b * scale)),
      ];
    }
  }
  return fallback;
}

function _bdOptimizeCutListsBySection(forge, cuts, stockLen, kerf, stockLenBySection = null, cutOpts = {}) {
  const globalEndTrim = Math.max(0, _bdNumLen(cutOpts?.endTrim, 0));
  const rawTrimBySec = _bdIsPlainObj(cutOpts?.endTrimBySection) ? cutOpts.endTrimBySection : null;
  const normTrimBySec = rawTrimBySec ? {} : null;
  const bySec = new Map();
  for (const c of cuts) {
    const secId = c.section || 'default';
    if (!bySec.has(secId)) bySec.set(secId, []);
    bySec.get(secId).push(c);
  }
  const cutListsBySection = {};
  const combinedSticks = [];
  let totalSticks = 0;
  let totalStockLen = 0;
  let totalUsedLen = 0;
  for (const [secId, items] of bySec.entries()) {
    const rawSecLen = _bdIsPlainObj(stockLenBySection) ? stockLenBySection[secId] : undefined;
    const secStockLen = rawSecLen !== undefined && rawSecLen !== null ? _bdNumLen(rawSecLen, stockLen) : stockLen;
    const rawSecTrim = rawTrimBySec && Object.prototype.hasOwnProperty.call(rawTrimBySec, secId)
      ? rawTrimBySec[secId]
      : undefined;
    const secEndTrim = rawSecTrim !== undefined && rawSecTrim !== null && rawSecTrim !== ''
      ? Math.max(0, _bdNumLen(rawSecTrim, globalEndTrim))
      : globalEndTrim;
    if (normTrimBySec) normTrimBySec[secId] = _bdRound(secEndTrim, 3);
    const optArg = secEndTrim > 0 ? { endTrim: secEndTrim } : {};
    const cl = forge.optimizeCutList(items, secStockLen, kerf, optArg);
    cutListsBySection[secId] = cl;
    totalSticks += cl.sticksUsed;
    totalStockLen += cl.totalStockLen;
    totalUsedLen += cl.totalUsedLen;
    for (const st of cl.sticks) {
      combinedSticks.push({
        ...st,
        stick: combinedSticks.length + 1,
        section: secId,
      });
    }
  }
  const wastePct = totalStockLen > 0 ? ((totalStockLen - totalUsedLen) / totalStockLen) * 100 : 0;
  return {
    cutListsBySection,
    cutList: {
      stockLen,
      kerf,
      ...(globalEndTrim > 0 ? { endTrim: globalEndTrim } : {}),
      ...(normTrimBySec && Object.keys(normTrimBySec).length > 0 ? { endTrimBySection: normTrimBySec } : {}),
      sticksUsed: totalSticks,
      totalStockLen,
      totalUsedLen,
      wastePct,
      sticks: combinedSticks,
    },
  };
}

function _bdLevenshtein(a, b) {
  const m = a.length, n = b.length;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

function _bdIsPlainObj(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function _bdDeepMerge(base, partial) {
  const out = _bdClone(_bdIsPlainObj(base) ? base : {});
  if (!_bdIsPlainObj(partial)) return out;
  for (const [k, v] of Object.entries(partial)) {
    if (_bdIsPlainObj(v) && _bdIsPlainObj(out[k])) {
      out[k] = _bdDeepMerge(out[k], v);
    } else {
      out[k] = _bdClone(v);
    }
  }
  return out;
}

function _bdApplyNamedUpdates(arr, updates, keyField, kindLabel) {
  const entries = [];
  if (Array.isArray(updates)) {
    for (const item of updates) {
      if (!_bdIsPlainObj(item) || item[keyField] === undefined || item[keyField] === null || item[keyField] === '') {
        throw new Error(`patchSpec: update ${kindLabel} array entry must be an object with "${keyField}".`);
      }
      entries.push([String(item[keyField]), item]);
    }
  } else if (_bdIsPlainObj(updates)) {
    for (const [k, v] of Object.entries(updates)) {
      if (!_bdIsPlainObj(v)) {
        throw new Error(`patchSpec: update for ${kindLabel} "${k}" must be a plain object.`);
      }
      entries.push([k, v]);
    }
  } else {
    return arr;
  }
  if (entries.length === 0) return arr;
  const list = Array.isArray(arr) ? arr.slice() : [];
  for (const [targetKey, partial] of entries) {
    const idx = list.findIndex((it) => it && it[keyField] === targetKey);
    if (idx === -1) {
      const avail = list.map((it) => it?.[keyField]).filter((x) => x !== undefined && x !== null);
      throw new Error(`patchSpec: ${kindLabel} "${targetKey}" not found. Available ${kindLabel}s: ${avail.length ? avail.join(', ') : '(none)'}.`);
    }
    list[idx] = _bdDeepMerge(list[idx], partial);
  }
  return list;
}

function _bdApplyIndexedUpdates(arr, updates, kindLabel) {
  const entries = [];
  if (Array.isArray(updates)) {
    for (const item of updates) {
      if (!_bdIsPlainObj(item)) {
        throw new Error(`patchSpec: update ${kindLabel} array entry must be a plain object with integer "index".`);
      }
      const { index: rawIdx, ...rest } = item;
      entries.push([rawIdx, rest, rawIdx]);
    }
  } else if (_bdIsPlainObj(updates)) {
    for (const [k, v] of Object.entries(updates)) {
      if (!_bdIsPlainObj(v)) {
        throw new Error(`patchSpec: update for ${kindLabel} index "${k}" must be a plain object.`);
      }
      const parsed = /^(?:0|[1-9]\d*)$/.test(k) ? Number(k) : NaN;
      const { index: _omitIdx, ...rest } = v;
      entries.push([parsed, rest, Number.isInteger(parsed) ? parsed : k]);
    }
  } else {
    return arr;
  }
  if (entries.length === 0) return arr;
  const list = Array.isArray(arr) ? arr.slice() : [];
  for (const [rawIdx, partial, displayIdx] of entries) {
    const idx = typeof rawIdx === 'number' && Number.isInteger(rawIdx) ? rawIdx : -1;
    if (idx < 0 || idx >= list.length) {
      const range = list.length > 0 ? `0..${list.length - 1}` : 'none (empty array)';
      throw new Error(`patchSpec: invalid ${kindLabel} index ${String(displayIdx)} (valid range: ${range}).`);
    }
    list[idx] = _bdDeepMerge(list[idx], partial);
  }
  return list;
}

function _bdWarnUnknownKeys(kind, rawSpec, report) {
  const schema = BUILDER_SCHEMAS.builders[kind];
  if (!schema || !report || !rawSpec || typeof rawSpec !== 'object') return;
  const validKeys = Object.keys(schema.params || {});
  const allowed = new Set([
    ...validKeys,
    'kind', 'id', 'loadN', 'rackingN', 'payloadKg',
    'addCutouts', 'removeCutoutIndex', 'updateCutouts',
    'addParts', 'removeParts', 'updateParts',
    'addComponents', 'removeComponents', 'updateComponents',
    'addNodes', 'updateNodes', 'removeNodes',
    'addMembers', 'removeMembers', 'updateMembers',
    'addJoints', 'removeJoints', 'updateJoints',
    'addLoads', 'removeLoads', 'updateLoads',
  ]);
  for (const key of Object.keys(rawSpec)) {
    if (allowed.has(key)) continue;
    const lk = key.toLowerCase();
    let bestKey = null;
    let bestDist = Infinity;
    for (const vk of validKeys) {
      const lvk = vk.toLowerCase();
      if (lvk.includes(lk) || lk.includes(lvk)) {
        const d = Math.abs(lvk.length - lk.length) * 0.5;
        if (d < bestDist) { bestDist = d; bestKey = vk; }
      } else {
        const d = _bdLevenshtein(lk, lvk);
        if (d <= 4 && d < bestDist) { bestDist = d; bestKey = vk; }
      }
    }
    if (bestKey) {
      appendReportDiagnostic(report, 'INPUT_UNKNOWN_PARAM', {
        target: key,
        expected: bestKey,
        message: `Unknown "${kind}" parameter "${key}" was ignored (did you mean "${bestKey}"?).`,
        fix: `Replace unknown parameter "${key}" with "${bestKey}", or inspect BUILDER_SCHEMAS.builders.${kind}.params.`,
      });
    } else {
      appendReportDiagnostic(report, 'INPUT_UNKNOWN_PARAM', {
        target: key,
        message: `Unknown "${kind}" parameter "${key}" was ignored.`,
        fix: `Check valid parameters for "${kind}" via BUILDER_SCHEMAS.builders.${kind}.params (blood-forge builders ${kind}).`,
      });
    }
  }
}

function _bdAttachHelpers(report, normSpec, forge = null) {
  report.spec = _bdClone(normSpec);
  report.toCodemode = () => specToCodemode(normSpec);
  report.toShopMarkdown = (mdOpts = {}) => renderShopMarkdown(report, normSpec, mdOpts);
  if (forge) report.toPoseComparePNG = (o = {}) => forge.renderPoseComparePNG(report, o);
  return report;
}

function _bdFeaTarget(specObj, createIfMissing = false) {
  if (String(specObj?.kind || '').toLowerCase() === 'assembly') {
    if (!_bdIsPlainObj(specObj.fea)) {
      if (!createIfMissing) return null;
      specObj.fea = {};
    }
    return specObj.fea;
  }
  return specObj;
}

function _bdJointKeyMatches(j, key) {
  if (!j || typeof j !== 'object') return false;
  if (j.label !== undefined && String(j.label) === key) return true;
  if (j.name !== undefined && String(j.name) === key) return true;
  if (j.member !== undefined && `${j.member}_${j.end || 'i'}` === key) return true;
  return false;
}

function _bdJointDisplayKeys(list) {
  return (Array.isArray(list) ? list : []).map((j, i) => {
    if (!j || typeof j !== 'object') return String(i);
    if (j.label) return String(j.label);
    if (j.name) return String(j.name);
    if (j.member) return `${j.member}_${j.end || 'i'}`;
    return String(i);
  });
}

function _bdFindUniqueWallPart(parts) {
  const walls = (Array.isArray(parts) ? parts : []).filter((it) => it && it.shape === 'wallWithCutouts');
  return walls;
}

function _bdResolvePartCutoutTarget(out, partName, opName) {
  const parts = Array.isArray(out.parts) ? out.parts : [];
  const idx = parts.findIndex((it) => it && it.name === partName);
  if (idx === -1) {
    const avail = parts.map((it) => it?.name).filter(Boolean);
    throw new ForgeError('INPUT_UNKNOWN_PART', `patchSpec: ${opName} references unknown part "${partName}". Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: partName, validOptions: avail });
  }
  return parts[idx];
}

function _bdApplyIndexedUpdatesStrict(arr, updates, kindLabel) {
  const entries = [];
  if (Array.isArray(updates)) {
    for (const item of updates) {
      if (!_bdIsPlainObj(item)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: update ${kindLabel} array entry must be a plain object with integer "index".`, { target: kindLabel });
      }
      const { index: rawIdx, ...rest } = item;
      entries.push([rawIdx, rest, rawIdx]);
    }
  } else if (_bdIsPlainObj(updates)) {
    for (const [k, v] of Object.entries(updates)) {
      if (!_bdIsPlainObj(v)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: update for ${kindLabel} index "${k}" must be a plain object.`, { target: kindLabel });
      }
      const parsed = /^(?:0|[1-9]\d*)$/.test(k) ? Number(k) : NaN;
      const { index: _omitIdx, ...rest } = v;
      entries.push([parsed, rest, Number.isInteger(parsed) ? parsed : k]);
    }
  } else {
    return { list: arr, count: 0 };
  }
  if (entries.length === 0) return { list: arr, count: 0 };
  const list = Array.isArray(arr) ? arr.slice() : [];
  let count = 0;
  for (const [rawIdx, partial, displayIdx] of entries) {
    const idx = typeof rawIdx === 'number' && Number.isInteger(rawIdx) ? rawIdx : -1;
    if (idx < 0 || idx >= list.length) {
      const range = list.length > 0 ? `0..${list.length - 1}` : 'none (empty array)';
      throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: invalid ${kindLabel} index ${String(displayIdx)} (valid range: ${range}).`, { target: kindLabel });
    }
    list[idx] = _bdDeepMerge(list[idx], partial);
    count++;
  }
  return { list, count };
}

function _bdApplyLoadUpdates(loadsArr, updates) {
  const list = Array.isArray(loadsArr) ? loadsArr.slice() : [];
  if (updates === undefined || updates === null) return { list, count: 0 };
  let count = 0;
  const matchLoadIdx = (matcher, desc) => {
    const hits = [];
    for (let i = 0; i < list.length; i++) {
      const ld = list[i];
      if (!ld || typeof ld !== 'object') continue;
      if (matcher.target !== undefined && ld.target !== matcher.target) continue;
      if (matcher.caseName !== undefined && ld.caseName !== matcher.caseName) continue;
      hits.push(i);
    }
    if (hits.length === 0) {
      const avail = list.map((ld, i) => `${i}:${ld?.target ?? '?'}${ld?.caseName ? `[${ld.caseName}]` : ''}`);
      throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: updateLoads selector ${desc} matched 0 loads. Available loads: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: 'updateLoads', validOptions: avail });
    }
    return hits;
  };

  if (Array.isArray(updates)) {
    for (const item of updates) {
      if (!_bdIsPlainObj(item)) {
        throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: updateLoads array entry must be a plain object.', { target: 'updateLoads' });
      }
      if (Object.prototype.hasOwnProperty.call(item, 'index')) {
        const idx = typeof item.index === 'number' && Number.isInteger(item.index) ? item.index : -1;
        if (idx < 0 || idx >= list.length) {
          const range = list.length > 0 ? `0..${list.length - 1}` : 'none (empty array)';
          throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: invalid load index ${String(item.index)} (valid range: ${range}).`, { target: 'updateLoads' });
        }
        const { index: _omit, ...rest } = item;
        list[idx] = _bdDeepMerge(list[idx], rest);
        count++;
      } else if (_bdIsPlainObj(item.match) && (item.match.target !== undefined || item.match.caseName !== undefined)) {
        const { match, ...rest } = item;
        const hits = matchLoadIdx(match, JSON.stringify(match));
        for (const idx of hits) {
          list[idx] = _bdDeepMerge(list[idx], rest);
          count++;
        }
      } else if (item.target !== undefined) {
        const matcher = { target: item.target, ...(item.caseName !== undefined ? { caseName: item.caseName } : {}) };
        const hits = matchLoadIdx(matcher, JSON.stringify(matcher));
        for (const idx of hits) {
          list[idx] = _bdDeepMerge(list[idx], item);
          count++;
        }
      } else {
        throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: invalid load index undefined (expected integer "index", "match: { target, caseName? }", or "target").', { target: 'updateLoads' });
      }
    }
  } else if (_bdIsPlainObj(updates)) {
    for (const [k, v] of Object.entries(updates)) {
      if (!_bdIsPlainObj(v)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: update for load index "${k}" must be a plain object.`, { target: 'updateLoads' });
      }
      const parsed = /^(?:0|[1-9]\d*)$/.test(k) ? Number(k) : NaN;
      if (!Number.isInteger(parsed) || parsed < 0 || parsed >= list.length) {
        const range = list.length > 0 ? `0..${list.length - 1}` : 'none (empty array)';
        throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: invalid load index ${k} (valid range: ${range}).`, { target: 'updateLoads' });
      }
      const { index: _omit, ...rest } = v;
      list[parsed] = _bdDeepMerge(list[parsed], rest);
      count++;
    }
  }
  return { list, count };
}

export function patchSpec(baseSpec, patch = {}) {
  const out = _bdClone(baseSpec || {});
  const p = patch && typeof patch === 'object' ? patch : {};
  const specialKeys = new Set([
    'addCutouts', 'removeCutoutIndex', 'updateCutouts',
    'addParts', 'removeParts', 'updateParts',
    'addComponents', 'removeComponents', 'updateComponents',
    'addNodes', 'updateNodes', 'removeNodes',
    'addMembers', 'removeMembers', 'updateMembers',
    'addJoints', 'removeJoints', 'updateJoints',
    'addLoads', 'removeLoads', 'updateLoads',
  ]);
  const kind = String(out.kind || '').toLowerCase();
  const isAssembly = kind === 'assembly';
  const schemaEntry = BUILDER_SCHEMAS.builders[kind] || null;
  const validOverrideKeys = new Set([
    ...Object.keys(schemaEntry?.params || {}),
    ...Object.keys(out),
    'kind', 'id', 'loadN', 'rackingN', 'payloadKg',
  ]);

  // Reject unknown patch keys loudly (including typos like updatePart / updateBom / removeComponent).
  for (const k of Object.keys(p)) {
    if (specialKeys.has(k)) continue;
    const isUnknown = schemaEntry
      ? !validOverrideKeys.has(k)
      : /^(add|remove|update)[A-Z]/.test(k);
    if (isUnknown) {
      const sug = _bdSuggestKey(k, [...specialKeys, ...validOverrideKeys]);
      throw new ForgeError(
        'INPUT_INVALID_PARAM',
        `patchSpec: unknown patch key "${k}"${sug ? ` (did you mean "${sug}"?)` : ''}.`,
        { target: k, validOptions: [...specialKeys] },
      );
    }
  }

  const summary = { kind: kind || null, overrides: [], added: {}, updated: {}, removed: {}, totalChanges: 0 };
  const bump = (bucket, key, n = 1) => {
    if (!n) return;
    summary[bucket][key] = (summary[bucket][key] || 0) + n;
    summary.totalChanges += n;
  };

  // Step 1: non-special deep-merge overrides.
  for (const [k, v] of Object.entries(p)) {
    if (specialKeys.has(k)) continue;
    if (_bdIsPlainObj(v) && _bdIsPlainObj(out[k])) {
      out[k] = _bdDeepMerge(out[k], v);
    } else {
      out[k] = _bdClone(v);
    }
    summary.overrides.push(k);
    summary.totalChanges += 1;
  }

  // Step 2: indexed updates BEFORE index-shifting removes.
  if (p.updateLoads !== undefined && p.updateLoads !== null) {
    const feaTarget = _bdFeaTarget(out, false);
    if (!feaTarget || !Array.isArray(feaTarget.loads)) {
      throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: updateLoads found no loads array on spec (on assembly specs loads live under fea.loads).', { target: 'updateLoads' });
    }
    const upd = _bdApplyLoadUpdates(feaTarget.loads, p.updateLoads);
    feaTarget.loads = upd.list;
    bump('updated', 'loads', upd.count);
  }
  if (p.updateCutouts !== undefined && p.updateCutouts !== null) {
    if (isAssembly) {
      if (_bdIsPlainObj(p.updateCutouts)) {
        const keys = Object.keys(p.updateCutouts);
        const allDigits = keys.length > 0 && keys.every((k) => /^(?:0|[1-9]\d*)$/.test(k));
        if (allDigits) {
          const walls = _bdFindUniqueWallPart(out.parts);
          if (walls.length !== 1) {
            throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: updateCutouts index map on assembly requires exactly 1 wallWithCutouts part (found ${walls.length}). Pass { "<partName>": { 0: { ... } } } instead.`, { target: 'updateCutouts' });
          }
          const upd = _bdApplyIndexedUpdatesStrict(walls[0].cutouts, p.updateCutouts, `cutout on "${walls[0].name}"`);
          walls[0].cutouts = upd.list;
          bump('updated', 'cutouts', upd.count);
        } else {
          for (const [partName, subUpd] of Object.entries(p.updateCutouts)) {
            const part = _bdResolvePartCutoutTarget(out, partName, 'updateCutouts');
            const upd = _bdApplyIndexedUpdatesStrict(part.cutouts, subUpd, `cutout on "${partName}"`);
            part.cutouts = upd.list;
            bump('updated', 'cutouts', upd.count);
          }
        }
      } else if (Array.isArray(p.updateCutouts)) {
        const hasPartField = p.updateCutouts.some((it) => _bdIsPlainObj(it) && it.part !== undefined);
        if (hasPartField) {
          for (const item of p.updateCutouts) {
            if (!_bdIsPlainObj(item) || typeof item.part !== 'string') {
              throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: updateCutouts array entry on assembly must include "part" and "index".', { target: 'updateCutouts' });
            }
            const { part: partName, index: rawIdx, ...rest } = item;
            const part = _bdResolvePartCutoutTarget(out, partName, 'updateCutouts');
            const upd = _bdApplyIndexedUpdatesStrict(part.cutouts, [{ index: rawIdx, ...rest }], `cutout on "${partName}"`);
            part.cutouts = upd.list;
            bump('updated', 'cutouts', upd.count);
          }
        } else {
          const walls = _bdFindUniqueWallPart(out.parts);
          if (walls.length !== 1) {
            throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: updateCutouts on assembly requires "part" on entries or exactly 1 wallWithCutouts part (found ${walls.length}).`, { target: 'updateCutouts' });
          }
          const upd = _bdApplyIndexedUpdatesStrict(walls[0].cutouts, p.updateCutouts, `cutout on "${walls[0].name}"`);
          walls[0].cutouts = upd.list;
          bump('updated', 'cutouts', upd.count);
        }
      }
    } else {
      const upd = _bdApplyIndexedUpdatesStrict(out.cutouts, p.updateCutouts, 'cutout');
      out.cutouts = upd.list;
      bump('updated', 'cutouts', upd.count);
    }
  }

  // Step 3: fail-closed removes (before adds so replace-same-name/alias in one patch works).
  if (p.removeCutoutIndex !== undefined && p.removeCutoutIndex !== null) {
    const removeIdxFromList = (list, rawIndices, label) => {
      const arr = Array.isArray(list) ? list : [];
      const idxs = Array.isArray(rawIndices) ? rawIndices : [rawIndices];
      const rm = new Set();
      for (const ri of idxs) {
        if (typeof ri !== 'number' || !Number.isInteger(ri) || ri < 0 || ri >= arr.length) {
          const range = arr.length > 0 ? `0..${arr.length - 1}` : 'none (empty array)';
          throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: invalid ${label} index ${String(ri)} (valid range: ${range}).`, { target: 'removeCutoutIndex' });
        }
        rm.add(ri);
      }
      return { next: arr.filter((_, i) => !rm.has(i)), count: rm.size };
    };
    if (isAssembly && _bdIsPlainObj(p.removeCutoutIndex)) {
      for (const [partName, rawIdx] of Object.entries(p.removeCutoutIndex)) {
        const part = _bdResolvePartCutoutTarget(out, partName, 'removeCutoutIndex');
        const r = removeIdxFromList(part.cutouts, rawIdx, `cutout on "${partName}"`);
        part.cutouts = r.next;
        bump('removed', 'cutouts', r.count);
      }
    } else if (isAssembly) {
      const walls = _bdFindUniqueWallPart(out.parts);
      if (walls.length !== 1) {
        throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: removeCutoutIndex on assembly requires { "<partName>": index } or exactly 1 wallWithCutouts part (found ${walls.length}).`, { target: 'removeCutoutIndex' });
      }
      const r = removeIdxFromList(walls[0].cutouts, p.removeCutoutIndex, `cutout on "${walls[0].name}"`);
      walls[0].cutouts = r.next;
      bump('removed', 'cutouts', r.count);
    } else {
      const r = removeIdxFromList(out.cutouts, p.removeCutoutIndex, 'cutout');
      out.cutouts = r.next;
      bump('removed', 'cutouts', r.count);
    }
  }
  if (Array.isArray(p.removeLoads) && p.removeLoads.length > 0) {
    const feaTarget = _bdFeaTarget(out, false);
    const loads = feaTarget && Array.isArray(feaTarget.loads) ? feaTarget.loads : [];
    const rm = new Set();
    for (const ri of p.removeLoads) {
      if (!feaTarget || typeof ri !== 'number' || !Number.isInteger(ri) || ri < 0 || ri >= loads.length) {
        const range = loads.length > 0 ? `0..${loads.length - 1}` : 'none (empty array)';
        throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: invalid load index ${String(ri)} (valid range: ${range}).`, { target: 'removeLoads' });
      }
      rm.add(ri);
    }
    feaTarget.loads = loads.filter((_, i) => !rm.has(i));
    bump('removed', 'loads', rm.size);
  }
  if (Array.isArray(p.removeComponents) && p.removeComponents.length > 0) {
    const comps = Array.isArray(out.components) ? out.components.slice() : [];
    const parts = Array.isArray(out.parts) ? out.parts.slice() : [];
    for (const t of p.removeComponents) {
      const key = String(t);
      const nextComps = comps.filter((c) => !(c && (c.as === key || c.name === key)));
      const nextParts = parts.filter((it) => !(it && typeof it.use === 'string' && (it.as === key || it.name === key)));
      const removedHere = (comps.length - nextComps.length) + (parts.length - nextParts.length);
      if (removedHere === 0) {
        const avail = [
          ...comps.map((c) => c?.as || c?.name || c?.use).filter(Boolean),
          ...parts.filter((it) => it && typeof it.use === 'string').map((it) => it.as || it.name || it.use).filter(Boolean),
        ];
        throw new ForgeError(
          'INPUT_UNKNOWN_PART',
          `patchSpec: component "${key}" not found. Available components: ${avail.length ? avail.join(', ') : '(none)'}.`,
          { target: key, validOptions: avail },
        );
      }
      comps.length = 0; comps.push(...nextComps);
      parts.length = 0; parts.push(...nextParts);
      bump('removed', 'components', removedHere);
    }
    if (Array.isArray(out.components)) out.components = comps;
    if (Array.isArray(out.parts)) out.parts = parts;
  }
  if (Array.isArray(p.removeParts) && p.removeParts.length > 0) {
    const parts = Array.isArray(out.parts) ? out.parts.slice() : [];
    const comps = Array.isArray(out.components) ? out.components.slice() : [];
    for (const t of p.removeParts) {
      const key = String(t);
      const nextParts = parts.filter((it) => !(it && (it.name === key || (typeof it.use === 'string' && it.as === key))));
      let removedHere = parts.length - nextParts.length;
      let nextComps = comps;
      if (removedHere === 0 && comps.length > 0) {
        nextComps = comps.filter((c) => !(c && (c.as === key || c.name === key)));
        removedHere = comps.length - nextComps.length;
      }
      if (removedHere === 0) {
        const avail = [
          ...parts.map((it) => it?.name || (typeof it?.use === 'string' ? it.as : null)).filter(Boolean),
          ...comps.map((c) => c?.as || c?.name).filter(Boolean),
        ];
        throw new ForgeError(
          'INPUT_UNKNOWN_PART',
          `patchSpec: part "${key}" not found. Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`,
          { target: key, validOptions: avail },
        );
      }
      parts.length = 0; parts.push(...nextParts);
      if (nextComps !== comps) { comps.length = 0; comps.push(...nextComps); }
      bump('removed', 'parts', removedHere);
    }
    if (Array.isArray(out.parts)) out.parts = parts;
    if (Array.isArray(out.components)) out.components = comps;
  }
  if (Array.isArray(p.removeMembers) && p.removeMembers.length > 0) {
    const feaTarget = _bdFeaTarget(out, false);
    const members = feaTarget && Array.isArray(feaTarget.members) ? feaTarget.members.slice() : [];
    for (const t of p.removeMembers) {
      const key = String(t);
      const next = members.filter((m) => !(m && m.name === key));
      if (!feaTarget || next.length === members.length) {
        const avail = members.map((m) => m?.name).filter(Boolean);
        throw new ForgeError(
          'INPUT_UNKNOWN_PART',
          `patchSpec: member "${key}" not found. Available members: ${avail.length ? avail.join(', ') : '(none)'}.`,
          { target: key, validOptions: avail },
        );
      }
      members.length = 0; members.push(...next);
      bump('removed', 'members', 1);
    }
    feaTarget.members = members;
  }
  if (Array.isArray(p.removeJoints) && p.removeJoints.length > 0) {
    const feaTarget = _bdFeaTarget(out, false);
    const joints = feaTarget && Array.isArray(feaTarget.joints) ? feaTarget.joints.slice() : [];
    const rmIdx = new Set();
    for (const t of p.removeJoints) {
      let idx = -1;
      if (typeof t === 'number' && Number.isInteger(t) && t >= 0 && t < joints.length) {
        idx = t;
      } else {
        const key = String(t);
        idx = joints.findIndex((j) => _bdJointKeyMatches(j, key));
      }
      if (!feaTarget || idx === -1) {
        const avail = _bdJointDisplayKeys(joints);
        throw new ForgeError(
          'INPUT_UNKNOWN_PART',
          `patchSpec: joint "${String(t)}" not found. Available joints: ${avail.length ? avail.join(', ') : '(none)'}.`,
          { target: String(t), validOptions: avail },
        );
      }
      rmIdx.add(idx);
    }
    feaTarget.joints = joints.filter((_, i) => !rmIdx.has(i));
    bump('removed', 'joints', rmIdx.size);
  }
  if (Array.isArray(p.removeNodes) && p.removeNodes.length > 0) {
    const feaTarget = _bdFeaTarget(out, false);
    for (const nodeName of p.removeNodes) {
      if (!feaTarget || !_bdIsPlainObj(feaTarget.nodes) || !Object.prototype.hasOwnProperty.call(feaTarget.nodes, nodeName)) {
        const avail = feaTarget && _bdIsPlainObj(feaTarget.nodes) ? Object.keys(feaTarget.nodes) : [];
        throw new ForgeError(
          'INPUT_UNKNOWN_PART',
          `patchSpec: node "${nodeName}" not found. Available nodes: ${avail.length ? avail.join(', ') : '(none)'}.`,
          { target: nodeName, validOptions: avail },
        );
      }
      delete feaTarget.nodes[nodeName];
      if (_bdIsPlainObj(feaTarget.supports)) delete feaTarget.supports[nodeName];
      bump('removed', 'nodes', 1);
    }
  }

  // Step 4: adds (after removes so replace-same-name/alias in one patch works).
  if (p.addNodes !== undefined && p.addNodes !== null) {
    const feaTarget = _bdFeaTarget(out, true);
    if (!_bdIsPlainObj(feaTarget.nodes)) feaTarget.nodes = {};
    if (_bdIsPlainObj(p.addNodes)) {
      for (const [nName, pos] of Object.entries(p.addNodes)) {
        feaTarget.nodes[nName] = _bdClone(pos);
        bump('added', 'nodes', 1);
      }
    } else if (Array.isArray(p.addNodes)) {
      for (const item of p.addNodes) {
        if (!_bdIsPlainObj(item) || !item.name) {
          throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: addNodes array entry must be { name, pos }.', { target: 'addNodes' });
        }
        feaTarget.nodes[String(item.name)] = _bdClone(item.pos ?? item.coords ?? item.point);
        bump('added', 'nodes', 1);
      }
    } else {
      throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: addNodes must be an object { nodeName: [x,y,z] } or array [{ name, pos }].', { target: 'addNodes' });
    }
  }
  if (Array.isArray(p.addCutouts) && p.addCutouts.length > 0) {
    if (isAssembly) {
      const hasPartField = p.addCutouts.some((it) => _bdIsPlainObj(it) && it.part !== undefined);
      if (hasPartField) {
        for (const item of p.addCutouts) {
          if (!_bdIsPlainObj(item) || typeof item.part !== 'string') {
            throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: addCutouts array entry on assembly must include "part".', { target: 'addCutouts' });
          }
          const { part: partName, ...cutoutObj } = item;
          const part = _bdResolvePartCutoutTarget(out, partName, 'addCutouts');
          part.cutouts = [...(Array.isArray(part.cutouts) ? part.cutouts : []), _bdClone(cutoutObj)];
          bump('added', 'cutouts', 1);
        }
      } else {
        const walls = _bdFindUniqueWallPart(out.parts);
        if (walls.length !== 1) {
          throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: addCutouts on assembly requires { "<partName>": [...] }, { part: "<partName>", ... }, or exactly 1 wallWithCutouts part (found ${walls.length}).`, { target: 'addCutouts' });
        }
        walls[0].cutouts = [...(Array.isArray(walls[0].cutouts) ? walls[0].cutouts : []), ..._bdClone(p.addCutouts)];
        bump('added', 'cutouts', p.addCutouts.length);
      }
    } else {
      out.cutouts = [...(Array.isArray(out.cutouts) ? out.cutouts : []), ..._bdClone(p.addCutouts)];
      bump('added', 'cutouts', p.addCutouts.length);
    }
  } else if (_bdIsPlainObj(p.addCutouts) && isAssembly) {
    for (const [partName, rawCuts] of Object.entries(p.addCutouts)) {
      const part = _bdResolvePartCutoutTarget(out, partName, 'addCutouts');
      const addList = Array.isArray(rawCuts) ? rawCuts : [rawCuts];
      part.cutouts = [...(Array.isArray(part.cutouts) ? part.cutouts : []), ..._bdClone(addList)];
      bump('added', 'cutouts', addList.length);
    }
  }
  if (Array.isArray(p.addParts) && p.addParts.length > 0) {
    out.parts = [...(Array.isArray(out.parts) ? out.parts : []), ..._bdClone(p.addParts)];
    bump('added', 'parts', p.addParts.length);
  }
  if (Array.isArray(p.addComponents) && p.addComponents.length > 0) {
    out.components = [...(Array.isArray(out.components) ? out.components : []), ..._bdClone(p.addComponents)];
    bump('added', 'components', p.addComponents.length);
  }
  if (Array.isArray(p.addMembers) && p.addMembers.length > 0) {
    const feaTarget = _bdFeaTarget(out, true);
    feaTarget.members = [...(Array.isArray(feaTarget.members) ? feaTarget.members : []), ..._bdClone(p.addMembers)];
    bump('added', 'members', p.addMembers.length);
  }
  if (Array.isArray(p.addJoints) && p.addJoints.length > 0) {
    const feaTarget = _bdFeaTarget(out, true);
    feaTarget.joints = [...(Array.isArray(feaTarget.joints) ? feaTarget.joints : []), ..._bdClone(p.addJoints)];
    bump('added', 'joints', p.addJoints.length);
  }
  if (Array.isArray(p.addLoads) && p.addLoads.length > 0) {
    const feaTarget = _bdFeaTarget(out, true);
    feaTarget.loads = [...(Array.isArray(feaTarget.loads) ? feaTarget.loads : []), ..._bdClone(p.addLoads)];
    bump('added', 'loads', p.addLoads.length);
  }

  // Step 5: named updates (after adds so updating newly-added or existing named items works cleanly).
  if (p.updateNodes !== undefined && p.updateNodes !== null) {
    const feaTarget = _bdFeaTarget(out, false);
    const nodes = feaTarget && _bdIsPlainObj(feaTarget.nodes) ? feaTarget.nodes : null;
    const entries = [];
    if (_bdIsPlainObj(p.updateNodes)) {
      for (const [nName, pos] of Object.entries(p.updateNodes)) entries.push([nName, pos]);
    } else if (Array.isArray(p.updateNodes)) {
      for (const item of p.updateNodes) {
        if (!_bdIsPlainObj(item) || !item.name) {
          throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: updateNodes array entry must be { name, pos }.', { target: 'updateNodes' });
        }
        entries.push([String(item.name), item.pos ?? item.coords ?? item.point]);
      }
    }
    for (const [nName, pos] of entries) {
      if (!nodes || !Object.prototype.hasOwnProperty.call(nodes, nName)) {
        const avail = nodes ? Object.keys(nodes) : [];
        throw new ForgeError('INPUT_UNKNOWN_PART', `patchSpec: node "${nName}" not found. Available nodes: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: nName, validOptions: avail });
      }
      nodes[nName] = _bdClone(pos);
      bump('updated', 'nodes', 1);
    }
  }
  if (p.updateComponents !== undefined && p.updateComponents !== null) {
    const entries = [];
    if (Array.isArray(p.updateComponents)) {
      for (const item of p.updateComponents) {
        const key = item?.as ?? item?.name;
        if (!_bdIsPlainObj(item) || !key) {
          throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: updateComponents array entry must be an object with "as" or "name".', { target: 'updateComponents' });
        }
        entries.push([String(key), item]);
      }
    } else if (_bdIsPlainObj(p.updateComponents)) {
      for (const [k, v] of Object.entries(p.updateComponents)) {
        if (!_bdIsPlainObj(v)) {
          throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: update for component "${k}" must be a plain object.`, { target: 'updateComponents' });
        }
        entries.push([k, v]);
      }
    }
    const comps = Array.isArray(out.components) ? out.components.slice() : [];
    const parts = Array.isArray(out.parts) ? out.parts.slice() : [];
    for (const [key, partial] of entries) {
      const cIdx = comps.findIndex((c) => c && (c.as === key || c.name === key));
      if (cIdx !== -1) {
        comps[cIdx] = _bdDeepMerge(comps[cIdx], partial);
        bump('updated', 'components', 1);
        continue;
      }
      const pIdx = parts.findIndex((it) => it && typeof it.use === 'string' && (it.as === key || it.name === key));
      if (pIdx !== -1) {
        parts[pIdx] = _bdDeepMerge(parts[pIdx], partial);
        bump('updated', 'components', 1);
        continue;
      }
      const avail = [
        ...comps.map((c) => c?.as || c?.name || c?.use).filter(Boolean),
        ...parts.filter((it) => it && typeof it.use === 'string').map((it) => it.as || it.name || it.use).filter(Boolean),
      ];
      throw new ForgeError('INPUT_UNKNOWN_PART', `patchSpec: component "${key}" not found. Available components: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: key, validOptions: avail });
    }
    if (Array.isArray(out.components)) out.components = comps;
    if (Array.isArray(out.parts)) out.parts = parts;
  }
  if (p.updateParts !== undefined && p.updateParts !== null) {
    const entries = [];
    if (Array.isArray(p.updateParts)) {
      for (const item of p.updateParts) {
        const key = item?.name ?? item?.as;
        if (!_bdIsPlainObj(item) || key === undefined || key === null || key === '') {
          throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: update part array entry must be an object with "name" (or "as").', { target: 'updateParts' });
        }
        entries.push([String(key), item]);
      }
    } else if (_bdIsPlainObj(p.updateParts)) {
      for (const [k, v] of Object.entries(p.updateParts)) {
        if (!_bdIsPlainObj(v)) {
          throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: update for part "${k}" must be a plain object.`, { target: 'updateParts' });
        }
        entries.push([k, v]);
      }
    }
    const parts = Array.isArray(out.parts) ? out.parts.slice() : [];
    const comps = Array.isArray(out.components) ? out.components.slice() : [];
    for (const [key, partial] of entries) {
      const pIdx = parts.findIndex((it) => it && (it.name === key || (typeof it.use === 'string' && it.as === key)));
      if (pIdx !== -1) {
        parts[pIdx] = _bdDeepMerge(parts[pIdx], partial);
        bump('updated', 'parts', 1);
        continue;
      }
      const cIdx = comps.findIndex((c) => c && (c.as === key || c.name === key));
      if (cIdx !== -1) {
        comps[cIdx] = _bdDeepMerge(comps[cIdx], partial);
        bump('updated', 'components', 1);
        continue;
      }
      const avail = [
        ...parts.map((it) => it?.name || (typeof it?.use === 'string' ? it.as : null)).filter(Boolean),
        ...comps.map((c) => c?.as || c?.name).filter(Boolean),
      ];
      throw new ForgeError(
        'INPUT_UNKNOWN_PART',
        `patchSpec: part "${key}" not found. Available parts: ${avail.length ? avail.join(', ') : '(none)'}.`,
        { target: key, validOptions: avail },
      );
    }
    if (Array.isArray(out.parts)) out.parts = parts;
    if (Array.isArray(out.components)) out.components = comps;
  }
  if (p.updateMembers !== undefined && p.updateMembers !== null) {
    const feaTarget = _bdFeaTarget(out, false);
    const members = feaTarget && Array.isArray(feaTarget.members) ? feaTarget.members.slice() : [];
    const entries = [];
    if (Array.isArray(p.updateMembers)) {
      for (const item of p.updateMembers) {
        if (!_bdIsPlainObj(item)) {
          throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: update member array entry must be a plain object with "name" or "index".', { target: 'updateMembers' });
        }
        const key = item.name !== undefined ? String(item.name) : item.index;
        entries.push([key, item]);
      }
    } else if (_bdIsPlainObj(p.updateMembers)) {
      for (const [k, v] of Object.entries(p.updateMembers)) {
        if (!_bdIsPlainObj(v)) {
          throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: update for member "${k}" must be a plain object.`, { target: 'updateMembers' });
        }
        entries.push([k, v]);
      }
    }
    for (const [key, partial] of entries) {
      let idx = -1;
      if (typeof key === 'number' && Number.isInteger(key) && key >= 0 && key < members.length) {
        idx = key;
      } else {
        idx = members.findIndex((m) => m && m.name === String(key));
        if (idx === -1 && /^(?:0|[1-9]\d*)$/.test(String(key))) {
          const ni = Number(key);
          if (ni >= 0 && ni < members.length) idx = ni;
        }
      }
      if (!feaTarget || idx === -1) {
        const avail = members.map((m) => m?.name).filter(Boolean);
        throw new ForgeError(
          'INPUT_UNKNOWN_PART',
          `patchSpec: member "${String(key)}" not found. Available members: ${avail.length ? avail.join(', ') : '(none)'}.`,
          { target: String(key), validOptions: avail },
        );
      }
      const cleanPartial = { ...partial };
      if (!Object.prototype.hasOwnProperty.call(members[idx], 'index')) delete cleanPartial.index;
      members[idx] = _bdDeepMerge(members[idx], cleanPartial);
      bump('updated', 'members', 1);
    }
    feaTarget.members = members;
  }
  if (p.updateJoints !== undefined && p.updateJoints !== null) {
    const feaTarget = _bdFeaTarget(out, false);
    const joints = feaTarget && Array.isArray(feaTarget.joints) ? feaTarget.joints.slice() : [];
    const entries = [];
    if (Array.isArray(p.updateJoints)) {
      for (const item of p.updateJoints) {
        if (!_bdIsPlainObj(item)) {
          throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: update joint array entry must be a plain object.', { target: 'updateJoints' });
        }
        const rawKey = item.label ?? item.name ?? item.index;
        if (rawKey === undefined || rawKey === null || rawKey === '') {
          throw new ForgeError('INPUT_INVALID_PARAM', 'patchSpec: update joint array entry must have "label", "name", or integer "index".', { target: 'updateJoints' });
        }
        entries.push([rawKey, item]);
      }
    } else if (_bdIsPlainObj(p.updateJoints)) {
      for (const [k, v] of Object.entries(p.updateJoints)) {
        if (!_bdIsPlainObj(v)) {
          throw new ForgeError('INPUT_INVALID_PARAM', `patchSpec: update for joint "${k}" must be a plain object.`, { target: 'updateJoints' });
        }
        entries.push([k, v]);
      }
    }
    for (const [rawKey, partial] of entries) {
      let idx = -1;
      if (typeof rawKey === 'number' && Number.isInteger(rawKey) && rawKey >= 0 && rawKey < joints.length) {
        idx = rawKey;
      } else {
        const keyStr = String(rawKey);
        idx = joints.findIndex((j) => _bdJointKeyMatches(j, keyStr));
        if (idx === -1 && /^(?:0|[1-9]\d*)$/.test(keyStr)) {
          const ni = Number(keyStr);
          if (ni >= 0 && ni < joints.length) idx = ni;
        }
      }
      if (!feaTarget || idx === -1) {
        const avail = _bdJointDisplayKeys(joints);
        throw new ForgeError(
          'INPUT_UNKNOWN_PART',
          `patchSpec: joint "${String(rawKey)}" not found. Available joints: ${avail.length ? avail.join(', ') : '(none)'}.`,
          { target: String(rawKey), validOptions: avail },
        );
      }
      const { index: _omitIdx, ...rest } = partial;
      joints[idx] = _bdDeepMerge(joints[idx], rest);
      bump('updated', 'joints', 1);
    }
    feaTarget.joints = joints;
  }

  Object.defineProperty(out, '__patchSummary', {
    value: summary,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return out;
}

function _bdFitSliders(defaults, sliders) {
  for (const s of sliders) {
    const v = Number(defaults[s.key]);
    if (!Number.isFinite(v)) continue;
    const step = Number(s.step) > 0 ? Number(s.step) : 1;
    if (v < s.min) s.min = Math.max(0, Math.floor((v * 0.6) / step) * step);
    if (v > s.max) s.max = Math.ceil((v * 1.4) / step) * step;
  }
  return { defaults, sliders };
}

function _bdDefaultSlidersForSpec(spec) {
  const k = spec.kind;
  if (k === 'enclosure') {
    const L = _bdRound(parseLengthMm(spec.length, 110), 3);
    const W = _bdRound(parseLengthMm(spec.width, 76), 3);
    const H = _bdRound(parseLengthMm(spec.height, 36), 3);
    const w = _bdRound(parseLengthMm(spec.wall, 2.6), 3);
    const gap = _bdRound(parseLengthMm(spec.lidGap, 0), 3);
    return _bdFitSliders(
      { length: L, width: W, height: H, wall: w, lidGap: gap },
      [
        { key: 'length', label: 'Length (mm)', min: Math.max(40, Math.floor(L - 50)), max: Math.max(180, Math.ceil(L + 60)), step: 2 },
        { key: 'width', label: 'Width (mm)', min: Math.max(30, Math.floor(W - 40)), max: Math.max(140, Math.ceil(W + 50)), step: 2 },
        { key: 'height', label: 'Height (mm)', min: Math.max(16, Math.floor(H - 18)), max: Math.max(80, Math.ceil(H + 40)), step: 2 },
        { key: 'wall', label: 'Wall (mm)', min: 1.6, max: 5.0, step: 0.2 },
        { key: 'lidGap', label: 'Explode Lid (mm)', min: 0, max: 45, step: 1 },
      ],
    );
  }
  if (k === 'workbench') {
    const L = _bdRound(parseLengthMm(spec.length, 1524), 2);
    const D = _bdRound(parseLengthMm(spec.depth, 610), 2);
    const H = _bdRound(parseLengthMm(spec.height, 865), 2);
    const load = _bdRound(parseForceN(spec.load ?? spec.loadN, 1800), 2);
    return _bdFitSliders(
      { length: L, depth: D, height: H, load },
      [
        { key: 'length', label: 'Length (mm)', min: 1100, max: 2400, step: 20 },
        { key: 'depth', label: 'Depth (mm)', min: 480, max: 900, step: 10 },
        { key: 'height', label: 'Height (mm)', min: 720, max: 1000, step: 15 },
        { key: 'load', label: 'Bench Load (N)', min: 400, max: 6000, step: 100 },
      ],
    );
  }
  if (k === 'trailer') {
    const payload = _bdRound(parseMassKg(spec.payload ?? spec.payloadKg, 1134), 2);
    const axleOffsetPct = _bdRound(Number(spec.axleOffsetPct ?? 63), 2);
    const tongueLength = _bdRound(parseLengthMm(spec.tongueLength, 1150), 2);
    return _bdFitSliders(
      { payload, axleOffsetPct, tongueLength },
      [
        { key: 'payload', label: 'Payload (kg)', min: 300, max: 2200, step: 50 },
        { key: 'axleOffsetPct', label: 'Axle Position (%)', min: 50, max: 72, step: 0.5 },
        { key: 'tongueLength', label: 'Tongue Len (mm)', min: 850, max: 1600, step: 50 },
      ],
    );
  }
  if (k === 'planter') {
    const useInterior = spec.interiorDepth !== undefined && spec.interiorDepth !== null && (spec.height === undefined || spec.height === null);
    const hasSoil = spec.soilDepth !== undefined && spec.soilDepth !== null;
    const defaults = {
      length: _bdRound(parseLengthMm(spec.length, 1200), 2),
      width: _bdRound(parseLengthMm(spec.width, 500), 2),
    };
    const sliders = [
      { key: 'length', label: 'Length (mm)', min: 700, max: 2200, step: 50 },
      { key: 'width', label: 'Width (mm)', min: 340, max: 800, step: 20 },
    ];
    if (useInterior) {
      defaults.interiorDepth = _bdRound(parseLengthMm(spec.interiorDepth, 400), 2);
      sliders.push({ key: 'interiorDepth', label: 'Interior Depth (mm)', min: 200, max: 650, step: 10 });
    } else {
      defaults.height = _bdRound(parseLengthMm(spec.height, 480), 2);
      sliders.push({ key: 'height', label: 'Height (mm)', min: 300, max: 700, step: 20 });
    }
    if (hasSoil) {
      defaults.soilDepth = _bdRound(parseLengthMm(spec.soilDepth, 350), 2);
      sliders.push({ key: 'soilDepth', label: 'Soil Depth (mm)', min: 100, max: 600, step: 10 });
    }
    return _bdFitSliders(defaults, sliders);
  }
  if (k === 'fountain') {
    return _bdFitSliders(
      {
        basinRadius: _bdRound(parseLengthMm(spec.basinRadius, 210), 2),
        basinHeight: _bdRound(parseLengthMm(spec.basinHeight, 175), 2),
        draftDeg: _bdRound(parseAngleDeg(spec.draftDeg, 6), 2),
        moldGap: _bdRound(parseLengthMm(spec.moldGap, 70), 2),
      },
      [
        { key: 'basinRadius', label: 'Basin Radius (mm)', min: 130, max: 320, step: 5 },
        { key: 'basinHeight', label: 'Basin Height (mm)', min: 110, max: 260, step: 5 },
        { key: 'draftDeg', label: 'Draft Angle (°)', min: 1, max: 14, step: 1 },
        { key: 'moldGap', label: 'Explode Mold (mm)', min: 0, max: 150, step: 5 },
      ],
    );
  }
  return { defaults: {}, sliders: [] };
}

export function specToCodemode(spec) {
  const s = _bdClone(spec || { kind: 'enclosure' });
  const id = String(s.id || s.kind || 'custom_design').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  const title = s.title || (BUILDER_SCHEMAS.builders[s.kind]?.description ? s.kind : 'Custom Design');
  const { defaults, sliders } = _bdDefaultSlidersForSpec(s);
  const metaObj = {
    id,
    title,
    subtitle: `Declarative ${s.kind} · Blood WASM`,
    domain: s.kind,
    defaults,
    sliders,
  };
  const expKw = 'exp' + 'ort';
  return [
    `// Generated by blood-forge v${VERSION} specToCodemode()`,
    '// Edit parameters via sliders or directly customize the declarative spec below.',
    `${expKw} const meta = ${JSON.stringify(metaObj, null, 2)};`,
    '',
    `const BASE_SPEC = ${JSON.stringify(s, null, 2)};`,
    '',
    `${expKw} async function build(forge, params = {}) {`,
    '  const merged = { ...BASE_SPEC, ...meta.defaults, ...params };',
    '  return forge.design(merged);',
    '}',
    '',
  ].join('\n');
}

function _bdParseCutout(c) {
  const out = { type: c.type || 'rect', x: _bdNumLen(c.x, 0), y: _bdNumLen(c.y, 0) };
  if (c.face) out.face = String(c.face).toLowerCase();
  if (c.w !== undefined) out.w = _bdNumLen(c.w, 10);
  if (c.h !== undefined) out.h = _bdNumLen(c.h, 10);
  if (c.r !== undefined) out.r = _bdNumLen(c.r, 2);
  if (c.len !== undefined) out.len = _bdNumLen(c.len, 14);
  if (c.width !== undefined) out.width = _bdNumLen(c.width, 3);
  if (c.rotDeg !== undefined) out.rotDeg = parseAngleDeg(c.rotDeg, 0);
  if (c.segs !== undefined) out.segs = Math.round(Number(c.segs));
  if (c.overhangDeg !== undefined) out.overhangDeg = parseAngleDeg(c.overhangDeg, 45);
  return out;
}

function _bdCutoutCrossSection(CrossSection, c) {
  let cs;
  if (c.type === 'circle') cs = CrossSection.circle(c.r ?? 5, c.segs || 24);
  else if (c.type === 'teardrop') cs = CrossSection.teardrop(c.r ?? 5, c.overhangDeg ?? 45, c.segs || 24);
  else if (c.type === 'roundedRect') cs = CrossSection.roundedRect(c.w ?? 10, c.h ?? 6, c.r ?? Math.min(c.w ?? 10, c.h ?? 6) * 0.25, c.segs || 6, true);
  else if (c.type === 'slot') cs = CrossSection.slot(c.len ?? c.w ?? 14, c.width ?? c.h ?? 3, c.segs || 8);
  else cs = CrossSection.rect(c.w ?? 10, c.h ?? 6, true);
  if (c.rotDeg) cs = cs.rotate(c.rotDeg);
  return cs.translate(c.x || 0, c.y || 0);
}

function _bdBuildEnclosure(forge, raw) {
  const { CrossSection, Solid, Catalog } = forge;
  const L = _bdPosLen(raw.length, 'length', 110);
  const W = _bdPosLen(raw.width, 'width', 76);
  const H = _bdPosLen(raw.height, 'height', 36);
  const t = Math.max(1.0, _bdPosLen(raw.wall, 'wall', 2.6, { maxMm: 500 }));
  const floorT = Math.max(1.2, _bdPosLen(raw.floor, 'floor', Math.max(2.4, t), { maxMm: 500 }));
  const R = Math.max(0, Math.min(_bdNumLen(raw.cornerR, 6), Math.min(L, W) * 0.28));
  const matId = raw.material || 'pla';
  const lidMatId = raw.lidMaterial || 'petg';
  const mat = Catalog.materials[matId] || Catalog.materials.pla;
  const lidMat = Catalog.materials[lidMatId] || Catalog.materials.petg;
  const bodyCol = _bdParseColor(raw.bodyColor, mat.color);
  const lidCol = _bdParseColor(raw.lidColor, lidMat.color);
  const lidType = raw.lidType || 'recessed';
  const lidThick = Math.max(1.2, _bdPosLen(raw.lidThickness, 'lidThickness', 3.0, { maxMm: 500 }));
  const lidClear = Math.max(0.1, _bdNumLen(raw.lidClearance, 0.35));
  const lidGap = Math.max(0, _bdNumLen(raw.lidGap, 0));
  const mountingEars = Boolean(raw.mountingEars);
  const earHoleDia = Math.max(2.0, _bdPosLen(raw.earHoleDia, 'earHoleDia', 4.4, { maxMm: 500 }));
  const bossScrew = String(raw.bossScrew || 'M3').toUpperCase();
  const bossInsert = Boolean(raw.bossInsert);
  const bossGussets = Boolean(raw.bossGussets);
  const bossMode = String(raw.bossMode || 'standoff').toLowerCase() === 'lid' ? 'lid' : 'standoff';
  const lidCounterbore = Boolean(raw.lidCounterbore);
  const resolveBossFastener = (screwRaw, useInsert) => {
    const screw = String(screwRaw || 'M3').toUpperCase();
    const fKey = screw.toLowerCase().replace(/\./g, '_');
    const f = Catalog.fasteners?.[fKey] || Catalog.fasteners?.m3 || { nominalMm: 3, clearanceMm: 3.4, headDiaMm: 5.8, headHeightMm: 3.2, tapDrillMm: 2.5, insertOdMm: 4.6 };
    const dims = useInsert
      ? { od: f.insertOdMm + 3.6, id: f.insertOdMm }
      : (screw === 'M2.5'
        ? { od: 6.4, id: 2.1 }
        : (screw === 'M3'
          ? { od: 8.0, id: 2.9 }
          : (screw === 'M4'
            ? { od: 10.0, id: 3.7 }
            : { od: Math.max(f.tapDrillMm + 3.6, f.nominalMm * 2.5), id: f.tapDrillMm })));
    return { screw, f, dims };
  };
  const { f: bossF, dims: bossDims } = resolveBossFastener(bossScrew, bossInsert);
  _bdAssertArray(raw.pcbBosses, 'pcbBosses');
  const rawPcbBosses = Array.isArray(raw.pcbBosses) ? raw.pcbBosses : [];
  const bedW = _bdPosLen(raw.bedW, 'bedW', 250, { maxMm: 5000 });
  const bedD = _bdPosLen(raw.bedD, 'bedD', 210, { maxMm: 5000 });
  const strictInterference = raw.strictInterference !== false;
  _bdAssertArray(raw.cutouts, 'cutouts');
  const cutouts = Array.isArray(raw.cutouts) ? raw.cutouts.map(_bdParseCutout) : [];

  const title = raw.title || 'Electronics Enclosure';
  const validFaces = new Set(['front', 'back', 'left', 'right', 'top', 'bottom']);
  const unknownCutoutFaces = [];
  for (const c of cutouts) {
    if (c.face !== undefined && !validFaces.has(c.face)) unknownCutoutFaces.push(c.face);
  }
  const frontCuts = cutouts.filter((c) => (c.face || 'front') === 'front');
  const backCuts = cutouts.filter((c) => c.face === 'back');
  const leftCuts = cutouts.filter((c) => c.face === 'left');
  const rightCuts = cutouts.filter((c) => c.face === 'right');
  const topCuts = cutouts.filter((c) => c.face === 'top');
  const bottomCuts = cutouts.filter((c) => c.face === 'bottom');
  const hasSideCutouts = frontCuts.length + backCuts.length + leftCuts.length + rightCuts.length > 0;

  const wallH = Math.max(4, H - floorT);
  const useFourWalls = hasSideCutouts && R <= 1e-4;
  const mkEncRect = (w, h, r) => (r > 1e-4
    ? CrossSection.roundedRect(w, h, Math.min(r, Math.min(w, h) * 0.45), 6, true)
    : CrossSection.rect(w, h, true));
  const outerCS = mkEncRect(L, W, R);
  const innerCS = (L - 2 * t > 2 && W - 2 * t > 2)
    ? mkEncRect(L - 2 * t, W - 2 * t, Math.max(0, R - t))
    : new CrossSection([], []);
  if (innerCS.isEmpty()) {
    throw new Error(`Enclosure wall thickness (${t} mm) collapses interior of ${L}×${W} mm shell.`);
  }

  const edgeChamfer = Math.max(0, _bdNumLen(raw.edgeChamfer, 0));
  const edgeFillet = Math.max(0, _bdNumLen(raw.edgeFillet, 0));
  const applyEncEdgeMod = (solid, edgeFilter) => {
    if (edgeFillet > 1e-6 && typeof solid.fillet === 'function') {
      let mod = solid.fillet(edgeFillet, { segments: 3, edgeFilter });
      if ((mod.modifierInfo?.edgesModified ?? 0) === 0) {
        mod = solid.fillet(edgeFillet, { segments: 3, edgeFilter, minAngleDeg: 5 });
      }
      if ((mod.modifierInfo?.edgesModified ?? 0) === 0 && typeof solid.chamfer === 'function') {
        mod = solid.chamfer(edgeFillet, { edgeFilter });
      }
      return mod;
    }
    if (edgeChamfer > 1e-6 && typeof solid.chamfer === 'function') {
      return solid.chamfer(edgeChamfer, { edgeFilter });
    }
    return solid;
  };

  const asm = forge.assembly(title);
  const bodySolids = [];
  const lidSolids = [];
  let bodyModInfo = null;
  let floorProfile = outerCS;
  for (const bc of bottomCuts) {
    // Mirror topCuts convention: extrude maps 2D (x, y) -> 3D (x, h, -y), so invert y to align with world +Z
    const hole = _bdCutoutCrossSection(CrossSection, { ...bc, y: -(bc.y || 0) });
    floorProfile = floorProfile.subtract(hole);
  }
  if (floorProfile.isEmpty()) {
    throw new Error('Enclosure bottom cutouts remove the entire floor.');
  }
  let floor = floorProfile.extrude(floorT).restOnFloor(0).withMeta({
    name: 'enclosure_floor', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name,
  });
  if (edgeFillet > 1e-6 || edgeChamfer > 1e-6) {
    floor = applyEncEdgeMod(floor, 'bottom');
    bodyModInfo = floor.modifierInfo || null;
  }
  asm.add(floor);
  bodySolids.push(floor);

  if (useFourWalls) {
    // Explicit square-corner fast path: flush 4-wall construction supporting cutouts on any vertical face.
    const frontWall = Solid.wallWithCutouts(L, wallH, t, frontCuts, {
      name: 'front_wall', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name,
    }).placeOnTopOf(floor).align({ maxZ: W * 0.5, centerX: 0 });
    const backWall = Solid.wallWithCutouts(L, wallH, t, backCuts, {
      name: 'back_wall', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name,
    }).placeOnTopOf(floor).align({ minZ: -W * 0.5, centerX: 0 });
    const sideSpan = Math.max(4, W - 2 * t);
    const leftWall = Solid.wallWithCutouts(sideSpan, wallH, t, leftCuts, {
      name: 'left_wall', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name,
    }).rotateY(90).placeOnTopOf(floor).align({ minX: -L * 0.5, centerZ: 0 });
    const rightWall = Solid.wallWithCutouts(sideSpan, wallH, t, rightCuts, {
      name: 'right_wall', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name,
    }).rotateY(90).placeOnTopOf(floor).align({ maxX: L * 0.5, centerZ: 0 });
    asm.addMany([frontWall, backWall, leftWall, rightWall]);
    bodySolids.push(frontWall, backWall, leftWall, rightWall);
  } else {
    let walls = outerCS.subtract(innerCS).extrude(wallH).placeOnTopOf(floor).withMeta({
      name: 'enclosure_walls', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name,
    });
    if (hasSideCutouts) {
      const padOut = 2.0;
      const padIn = Math.min(t + 2.0, Math.min(L, W) * 0.25);
      const punchDepth = t + padOut + padIn;
      const punches = [];
      for (const c of frontCuts) {
        punches.push(_bdCutoutCrossSection(CrossSection, c).extrude(punchDepth).rotateX(90).translate(0, floorT, W * 0.5 - t - padIn));
      }
      for (const c of backCuts) {
        punches.push(_bdCutoutCrossSection(CrossSection, c).extrude(punchDepth).rotateX(90).translate(0, floorT, -W * 0.5 - padOut));
      }
      for (const c of leftCuts) {
        punches.push(_bdCutoutCrossSection(CrossSection, c).extrude(punchDepth).rotateX(90).rotateY(90).translate(-L * 0.5 - padOut, floorT, 0));
      }
      for (const c of rightCuts) {
        punches.push(_bdCutoutCrossSection(CrossSection, c).extrude(punchDepth).rotateX(90).rotateY(90).translate(L * 0.5 - t - padIn, floorT, 0));
      }
      walls = Solid.subtractAll(walls, punches, {
        name: 'enclosure_walls', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name,
      });
    }
    asm.add(walls);
    bodySolids.push(walls);
  }

  // Internal standoff bosses (or full-height lid-screw bosses when bossMode === 'lid').
  const lipThick = 1.8;
  const lipDrop = 2.4;
  const bossSpec = raw.bosses === undefined ? 'corners' : raw.bosses;
  let bossPositions = [];
  if (bossSpec === 'corners') {
    const safeInset = t + (lidType === 'recessed' ? (lidClear + lipThick + 1.5) : 1.0) + bossDims.od * 0.5 + Math.max(0, (R - t) * 0.3);
    const bx = Math.max(0, L * 0.5 - safeInset);
    const bz = Math.max(0, W * 0.5 - safeInset);
    if (bx > bossDims.od * 0.5 && bz > bossDims.od * 0.5) {
      bossPositions = [[-bx, -bz], [bx, -bz], [bx, bz], [-bx, bz]];
    }
  } else if (Array.isArray(bossSpec)) {
    bossPositions = bossSpec.map((b) => [
      _bdNumLen(b.x, 0),
      _bdNumLen(b.z, 0),
      b.h !== undefined ? _bdNumLen(b.h, undefined) : undefined,
      b.insert !== undefined ? Boolean(b.insert) : bossInsert,
    ]);
  }
  const anyBossInsert = bossPositions.some((bp) => bp[3] ?? bossInsert);
  const defaultBossH = bossMode === 'lid'
    ? wallH
    : Math.max(3, wallH - (lidType === 'recessed' ? (lipDrop + 1.2) : 0.6));
  const allBossesFullHeight = bossPositions.length > 0 && bossPositions.every((bp) => (bp[2] ?? defaultBossH) >= wallH - 0.5);
  if (bossPositions.length > 0) {
    const bossCS = CrossSection.circle(bossDims.od * 0.5, 20).subtract(CrossSection.circle(bossDims.id * 0.5, 16));
    const ribT = Math.max(1.6, Math.min(2.4, t * 0.8));
    const maxRibH = wallH - (lidType === 'recessed' ? (lipDrop + 0.6) : 0);
    const xInner = L * 0.5 - t;
    const zInner = W * 0.5 - t;
    bossPositions.forEach((bp, idx) => {
      const x = bp[0], z = bp[1], bh = bp[2] ?? defaultBossH;
      const useInsert = bp[3] ?? bossInsert;
      const boss = (useInsert
        ? Solid.heatSetBoss(bossScrew, bh)
        : bossCS.extrude(bh)
      ).translate(x, floorT, z).withMeta({
        name: `boss_${bossScrew}_${idx + 1}`, color: [0.16, 0.49, 0.76], roughness: 0.32, metalness: 0.05, material: mat.name,
      });
      asm.add(boss);
      bodySolids.push(boss);

      if (bossGussets) {
        const ribH = Math.max(2, Math.min(bh, maxRibH));
        const sx = x >= 0 ? 1 : -1;
        const sz = z >= 0 ? 1 : -1;
        const bossSegs = useInsert ? 28 : 20;
        const bossOuterCS = CrossSection.circle(bossDims.od * 0.5 + 0.05, bossSegs).translate(x, -z);
        const printInnerCS = mkEncRect(L - 0.4, W - 0.4, Math.max(0, R - 0.2));
        const gapX = xInner - Math.abs(x);
        const gapZ = zInner - Math.abs(z);
        if (gapX > bossDims.od * 0.3 && gapX <= bossDims.od * 2.5) {
          const rxLen = gapX + 0.5;
          const ribXCS = CrossSection.rect(rxLen, ribT, true)
            .translate(sx * (Math.abs(x) + rxLen * 0.5), -z)
            .intersect(innerCS)
            .subtract(bossOuterCS);
          if (!ribXCS.isEmpty()) {
            const ribX = ribXCS.extrude(ribH).translate(0, floorT, 0).withMeta({
              name: `boss_gusset_${idx + 1}_x`, color: [0.16, 0.49, 0.76], roughness: 0.34, metalness: 0.04, material: mat.name,
            });
            asm.add(ribX);
            const prLenX = gapX + 0.8;
            const ribXPrintCS = CrossSection.rect(prLenX, ribT, true)
              .translate(sx * (Math.abs(x) + prLenX * 0.5 - 0.3), -z)
              .intersect(printInnerCS);
            if (!ribXPrintCS.isEmpty()) {
              bodySolids.push(ribXPrintCS.extrude(ribH).translate(0, floorT, 0).withMeta({
                name: `boss_gusset_${idx + 1}_x`, color: [0.16, 0.49, 0.76], roughness: 0.34, metalness: 0.04, material: mat.name,
              }));
            } else {
              bodySolids.push(ribX);
            }
          }
        }
        if (gapZ > bossDims.od * 0.3 && gapZ <= bossDims.od * 2.5) {
          const rzLen = gapZ + 0.5;
          const ribZCS = CrossSection.rect(ribT, rzLen, true)
            .translate(x, -sz * (Math.abs(z) + rzLen * 0.5))
            .intersect(innerCS)
            .subtract(bossOuterCS);
          if (!ribZCS.isEmpty()) {
            const ribZ = ribZCS.extrude(ribH).translate(0, floorT, 0).withMeta({
              name: `boss_gusset_${idx + 1}_z`, color: [0.16, 0.49, 0.76], roughness: 0.34, metalness: 0.04, material: mat.name,
            });
            asm.add(ribZ);
            const prLenZ = gapZ + 0.8;
            const ribZPrintCS = CrossSection.rect(ribT, prLenZ, true)
              .translate(x, -sz * (Math.abs(z) + prLenZ * 0.5 - 0.3))
              .intersect(printInnerCS);
            if (!ribZPrintCS.isEmpty()) {
              bodySolids.push(ribZPrintCS.extrude(ribH).translate(0, floorT, 0).withMeta({
                name: `boss_gusset_${idx + 1}_z`, color: [0.16, 0.49, 0.76], roughness: 0.34, metalness: 0.04, material: mat.name,
              }));
            } else {
              bodySolids.push(ribZ);
            }
          }
        }
      }
    });
  }

  // Optional internal PCB standoffs rendered separately from lid-screw bosses.
  const pcbBossEntries = rawPcbBosses.map((pb) => {
    const useInsert = pb.insert !== undefined ? Boolean(pb.insert) : false;
    const resolved = resolveBossFastener(pb.screw || bossScrew, useInsert);
    const defaultPcbH = Math.max(2, Math.min(8, wallH - (lidType === 'recessed' ? (lipDrop + 2.0) : 1.0)));
    const ph = Math.max(2, pb.h !== undefined ? _bdNumLen(pb.h, defaultPcbH) : defaultPcbH);
    return {
      x: _bdNumLen(pb.x, 0),
      z: _bdNumLen(pb.z, 0),
      h: ph,
      screw: resolved.screw,
      dims: resolved.dims,
      insert: useInsert,
    };
  });
  pcbBossEntries.forEach((pb, idx) => {
    const pcbSolid = (pb.insert
      ? Solid.heatSetBoss(pb.screw, pb.h)
      : CrossSection.circle(pb.dims.od * 0.5, 20).subtract(CrossSection.circle(pb.dims.id * 0.5, 16)).extrude(pb.h)
    ).translate(pb.x, floorT, pb.z).withMeta({
      name: `pcb_boss_${pb.screw}_${idx + 1}`, color: [0.22, 0.58, 0.64], roughness: 0.32, metalness: 0.05, material: mat.name,
    });
    asm.add(pcbSolid);
    bodySolids.push(pcbSolid);
  });

  // Optional mounting ears flush against ±X exterior flat span on Y=0 (zero overlap), body-material colored.
  const earW = 16;
  const earD = Math.min(20, Math.max(10, Math.min(W * 0.35, W - 2 * R > 10 ? W - 2 * R : W * 0.35)));
  if (mountingEars) {
    const earR = Math.min(4, earD * 0.25);
    const earShape = CrossSection.roundedRect(earW, earD, earR, 4, true)
      .subtract(CrossSection.circle(earHoleDia * 0.5, 16));
    const earThick = Math.max(2.4, Math.min(4.0, floorT));
    const earColor = Array.isArray(bodyCol)
      ? bodyCol.map((c) => Math.max(0.05, _bdRound(c * 0.85, 3)))
      : [0.20, 0.50, 0.74];
    const earMetaL = { name: 'mount_ear_l', color: earColor, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name };
    const earMetaR = { name: 'mount_ear_r', color: earColor, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name };
    let earL = earShape.extrude(earThick).restOnFloor(0).align({ maxX: -L * 0.5, centerZ: 0 }).withMeta(earMetaL);
    let earR_ = earShape.extrude(earThick).restOnFloor(0).align({ minX: L * 0.5, centerZ: 0 }).withMeta(earMetaR);
    // Fill bottom bevel void so mounting ears remain solidly connected to the floor on layer 1.
    if (edgeChamfer > 1e-6 || edgeFillet > 1e-6) {
      const edgeModD = Math.max(edgeChamfer, edgeFillet);
      const rootInset = Math.min(t, edgeModD + 0.4);
      const bridgeH = Math.min(earThick, floorT, edgeModD + 0.5);
      const bridgeZ = Math.max(4, Math.min(earD - 2 * earR, W - 2 * R - 1));
      if (rootInset > 0.05 && bridgeH > 0.05 && bridgeZ > 2) {
        const bridgeBoxL = Solid.box(rootInset + 1.0, bridgeH, bridgeZ, true).restOnFloor(0).align({ minX: -L * 0.5 - 1.0, centerZ: 0 });
        const bridgeL = bridgeBoxL.subtract(floor);
        if (!bridgeL.isEmpty()) earL = earL.union(bridgeL).withMeta(earMetaL);
        const bridgeBoxR = Solid.box(rootInset + 1.0, bridgeH, bridgeZ, true).restOnFloor(0).align({ maxX: L * 0.5 + 1.0, centerZ: 0 });
        const bridgeR = bridgeBoxR.subtract(floor);
        if (!bridgeR.isEmpty()) earR_ = earR_.union(bridgeR).withMeta(earMetaR);
      }
    }
    asm.addMany([earL, earR_]);
    bodySolids.push(earL, earR_);
  }

  // Optional lid (recessed lip or flat) with top-face cutouts (and aligned screw holes in bossMode: 'lid').
  let lidModInfo = null;
  let lidProfile = outerCS;
  for (const tc of topCuts) {
    // Note: extrude maps 2D (x, y) -> 3D (x, h, -y), so invert y to align with world +Z
    const hole = _bdCutoutCrossSection(CrossSection, { ...tc, y: -(tc.y || 0) });
    lidProfile = lidProfile.subtract(hole);
  }
  const lidScrewClearDia = bossF.clearanceMm ?? (bossF.nominalMm + 0.4);
  if (bossMode === 'lid' && lidType !== 'none' && bossPositions.length > 0) {
    for (const bp of bossPositions) {
      const bx = bp[0], bz = bp[1];
      const alreadyCut = topCuts.some((tc) => Math.hypot((tc.x || 0) - bx, (tc.y || 0) - bz) <= 2.0);
      if (!alreadyCut) {
        lidProfile = lidProfile.subtract(CrossSection.circle(lidScrewClearDia * 0.5, 20).translate(bx, -bz));
      }
    }
  }
  if (lidType !== 'none' && !lidProfile.isEmpty()) {
    let lidTop = lidProfile.extrude(lidThick).translate(0, H + lidGap, 0).withMeta({
      name: 'enclosure_lid', color: lidCol, roughness: lidMat.roughness ?? 0.32, metalness: lidMat.metalness ?? 0.04, material: lidMat.name,
    });
    if (edgeFillet > 1e-6 || edgeChamfer > 1e-6) {
      lidTop = applyEncEdgeMod(lidTop, 'top');
      lidModInfo = lidTop.modifierInfo || null;
    }
    if (bossMode === 'lid' && lidCounterbore && lidThick >= 2.0 && bossPositions.length > 0) {
      const cbR = (bossF.headDiaMm ?? (bossF.nominalMm * 1.9)) * 0.5;
      const cbDepth = Math.min(bossF.headHeightMm ?? 2.0, Math.max(0.8, lidThick - 1.0));
      const cbTools = bossPositions.map((bp) => Solid.cylinder(cbDepth + 0.6, cbR, cbR, 20, false).translate(bp[0], H + lidGap + lidThick - cbDepth, bp[1]));
      lidTop = Solid.subtractAll(lidTop, cbTools, {
        name: 'enclosure_lid', color: lidCol, roughness: lidMat.roughness ?? 0.32, metalness: lidMat.metalness ?? 0.04, material: lidMat.name,
        ...(lidModInfo ? { modifierInfo: lidModInfo } : {}),
      });
    }
    asm.add(lidTop, { allowFloating: lidGap > 0 });
    lidSolids.push(lidTop);
    if (lidType === 'recessed') {
      const lipOutW = L - 2 * (t + lidClear);
      const lipOutD = W - 2 * (t + lidClear);
      const lipInW = lipOutW - 2 * lipThick;
      const lipInD = lipOutD - 2 * lipThick;
      const lipOuter = (lipOutW > 2 && lipOutD > 2)
        ? mkEncRect(lipOutW, lipOutD, Math.max(0, R - t - lidClear))
        : new CrossSection([], []);
      const lipInner = (lipInW > 2 && lipInD > 2)
        ? mkEncRect(lipInW, lipInD, Math.max(0, R - t - lidClear - lipThick))
        : new CrossSection([], []);
      if (!lipOuter.isEmpty() && !lipInner.isEmpty()) {
        const lidLip = lipOuter.subtract(lipInner).extrude(lipDrop).translate(0, H + lidGap - lipDrop, 0).withMeta({
          name: 'lid_seal_lip', color: [0.12, 0.58, 0.48], roughness: 0.36, metalness: 0.04, material: lidMat.name,
        });
        asm.add(lidLip, { allowFloating: lidGap > 0 });
        lidSolids.push(lidLip);
      }
    }
  }

  const bodyFootW = L + (mountingEars ? earW * 2 : 0);
  let fitsSinglePrintPlate = false;
  try {
    const bedItems = [{ label: 'body', width: bodyFootW, height: W }];
    if (lidType !== 'none') bedItems.push({ label: 'lid', width: L, height: W });
    const nest = forge.nestSheets(bedItems, bedW, bedD, { kerf: 8, margin: 5, allowRotate: true });
    fitsSinglePrintPlate = nest.sheetsUsed <= 1;
  } catch {
    fitsSinglePrintPlate = false;
  }

  const bom = [
    { item: `${mat.name} Filament — Body (1.75 mm)`, qty: 'See est. mass', note: `Wall ${t} mm, floor ${floorT} mm` },
  ];
  if (lidType !== 'none') {
    bom.push({ item: `${lidMat.name} Filament — Lid (${lidType}, 1.75 mm)`, qty: 'See est. mass', note: `${lidThick} mm thick, ${lidClear} mm clearance` });
  }
  if (bossPositions.length > 0) {
    if (bossMode === 'lid') {
      const cbTxt = (lidCounterbore && lidThick >= 2.0) ? ' + counterbores' : '';
      bom.push(anyBossInsert
        ? { item: `${bossScrew} Brass Heat-Set Inserts & Machine Screws (Lid Fasteners)`, qty: `${bossPositions.length}`, note: `Full-height lid bosses (ID ${bossDims.id} mm) with Ø${lidScrewClearDia} mm lid holes${cbTxt}` }
        : { item: `${bossScrew} Self-Tapping Screws (Lid Fasteners)`, qty: `${bossPositions.length}`, note: `Full-height lid bosses (ID ${bossDims.id} mm) with Ø${lidScrewClearDia} mm lid holes${cbTxt}` });
    } else {
      const stopNote = allBossesFullHeight ? '' : ', stop below lid lip';
      bom.push(anyBossInsert
        ? { item: `${bossScrew} Brass Heat-Set Inserts & Machine Screws (PCB Standoffs)`, qty: `${bossPositions.length}`, note: `Internal heat-set bosses (ID ${bossDims.id} mm)${stopNote}` }
        : { item: `${bossScrew} × 6–8 mm Self-Tapping Screws (PCB Standoffs)`, qty: `${bossPositions.length}`, note: `Internal bosses (ID ${bossDims.id} mm)${stopNote}` });
    }
  }
  if (pcbBossEntries.length > 0) {
    const pcbGroups = new Map();
    for (const pb of pcbBossEntries) {
      const k = `${pb.screw}|${pb.insert ? 'ins' : 'tap'}|${pb.dims.id}`;
      if (!pcbGroups.has(k)) pcbGroups.set(k, { screw: pb.screw, insert: pb.insert, id: pb.dims.id, count: 0 });
      pcbGroups.get(k).count += 1;
    }
    for (const grp of pcbGroups.values()) {
      bom.push(grp.insert
        ? { item: `${grp.screw} Brass Heat-Set Inserts & Machine Screws (PCB Standoffs)`, qty: `${grp.count}`, note: `Internal heat-set PCB standoffs (ID ${grp.id} mm)` }
        : { item: `${grp.screw} × 6–8 mm Self-Tapping Screws (PCB Standoffs)`, qty: `${grp.count}`, note: `Internal PCB standoffs (ID ${grp.id} mm)` });
    }
  }
  if (mountingEars) {
    bom.push({ item: `Mounting Hardware (Ø${earHoleDia} mm ears)`, qty: '2', note: 'Flush base flange ears' });
  }
  asm.withBom(bom);

  const report = asm.verify('3d_print', { checkInterference: true, strictInterference });
  const bodyVolCm3 = bodySolids.reduce((acc, s) => acc + s.validate().volumeCm3, 0);
  const lidVolCm3 = lidSolids.reduce((acc, s) => acc + s.validate().volumeCm3, 0);
  const bodyDensityGCm3 = (mat.rho || 1.24e-6) * 1e6;
  const lidDensityGCm3 = (lidMat.rho || 1.27e-6) * 1e6;
  const bodyMassG = bodyVolCm3 * bodyDensityGCm3;
  const lidMassG = lidVolCm3 * lidDensityGCm3;
  const massG = bodyMassG + lidMassG;
  const filAreaMm2 = Math.PI * 0.875 * 0.875;
  const bodyFilM = ((bodyVolCm3 * 1000) / filAreaMm2) / 1000;
  const lidFilM = ((lidVolCm3 * 1000) / filAreaMm2) / 1000;
  const filM = bodyFilM + lidFilM;
  const appliedCornerR = R;

  report.metrics.wallMm = _bdRound(t, 2);
  report.metrics.cornerRApplied = _bdRound(appliedCornerR, 2);
  report.metrics.printPartsBooleanUnioned = true;
  report.metrics.bodyMassG = _bdRound(bodyMassG, 1);
  report.metrics.lidMassG = _bdRound(lidMassG, 1);
  report.metrics.estimatedMassG = _bdRound(massG, 1);
  report.metrics.filamentMeters175 = _bdRound(filM, 2);
  report.metrics.bedW = _bdRound(bedW, 1);
  report.metrics.bedD = _bdRound(bedD, 1);
  report.metrics.fitsSinglePrintPlate = fitsSinglePrintPlate;
  report.bom[0].qty = `${bodyMassG.toFixed(0)} g (${bodyFilM.toFixed(1)} m)`;
  if (lidType !== 'none' && report.bom[1]) {
    report.bom[1].qty = `${lidMassG.toFixed(0)} g (${lidFilM.toFixed(1)} m)`;
  }

  let bodyPrint = Solid.unionAll(bodySolids, { name: 'enclosure_body', color: bodyCol, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.04, material: mat.name });
  if (bodyModInfo) bodyPrint = bodyPrint.withMeta({ modifierInfo: bodyModInfo });
  if (typeof bodyPrint.withSlicerMeta === 'function') {
    bodyPrint = bodyPrint.withSlicerMeta({ extruder: 1 });
  }
  report.printParts = [bodyPrint];

  if (lidSolids.length > 0) {
    let lidPrint = Solid.unionAll(lidSolids, { name: 'enclosure_lid_assembly', color: lidCol, roughness: lidMat.roughness ?? 0.32, metalness: lidMat.metalness ?? 0.04, material: lidMat.name });
    if (lidModInfo) lidPrint = lidPrint.withMeta({ modifierInfo: lidModInfo });
    if (typeof lidPrint.withSlicerMeta === 'function') {
      lidPrint = lidPrint.withSlicerMeta({ extruder: matId === lidMatId ? 1 : 2 });
    }
    report.printParts.push(lidPrint);
  }
  let allPrintOk = true;
  for (const pp of report.printParts) {
    const pv = pp.validate();
    if (!pv.isManifold) {
      allPrintOk = false;
      appendReportDiagnostic(report, 'GEOM_NON_MANIFOLD', {
        target: pp.name,
        actual: { openEdges: pv.openEdges, nonManifoldEdges: pv.nonManifoldEdges },
        expected: 'watertight (0 open, 0 non-manifold)',
        message: `Print shell "${pp.name}" is not watertight (openEdges=${pv.openEdges}, nonManifold=${pv.nonManifoldEdges}).`,
      });
      report.ok = false;
    }
  }
  report.metrics.printPartsWatertight = allPrintOk;
  if (edgeChamfer > 0) report.metrics.edgeChamferMm = _bdRound(edgeChamfer, 2);
  if (edgeFillet > 0) report.metrics.edgeFilletMm = _bdRound(edgeFillet, 2);
  if (bodyModInfo) report.metrics.bodyEdgesModified = bodyModInfo.edgesModified;
  if (lidModInfo) report.metrics.lidEdgesModified = lidModInfo.edgesModified;
  const minEdgeSpan = lidType !== 'none' ? Math.min(floorT, lidThick) : floorT;
  if (edgeChamfer > 0 && edgeFillet <= 1e-6 && minEdgeSpan - edgeChamfer <= 0.35 + 1e-9) {
    appendReportDiagnostic(report, 'GEOM_MODIFIER_DEGRADED', {
      target: 'edgeChamfer',
      actual: _bdRound(edgeChamfer, 3),
      expected: `< ${_bdRound(minEdgeSpan - 0.35, 3)} mm`,
      message: `edgeChamfer (${_bdRound(edgeChamfer, 3)} mm) leaves <= 0.35 mm vertical land on ${_bdRound(minEdgeSpan, 3)} mm floor/lid — consider reducing edgeChamfer.`,
    });
  }

  if (unknownCutoutFaces.length > 0) {
    const uniq = [...new Set(unknownCutoutFaces)];
    appendReportDiagnostic(report, 'INPUT_UNKNOWN_PARAM', {
      target: 'cutouts[].face',
      actual: uniq,
      validOptions: ['front', 'back', 'left', 'right', 'top', 'bottom'],
      message: `Unknown cutout face(s) [${uniq.join(', ')}] ignored. Valid faces: front, back, left, right, top, bottom.`,
      fix: 'Use cutouts[].face in ["front", "back", "left", "right", "top", "bottom"].',
    });
  }
  if (pcbBossEntries.length > 0) report.metrics.pcbBossCount = pcbBossEntries.length;
  const normSpec = {
    kind: 'enclosure',
    title,
    length: _bdRound(L, 3),
    width: _bdRound(W, 3),
    height: _bdRound(H, 3),
    wall: _bdRound(t, 3),
    floor: _bdRound(floorT, 3),
    cornerR: _bdRound(appliedCornerR, 3),
    ...(edgeChamfer > 0 ? { edgeChamfer: _bdRound(edgeChamfer, 3) } : {}),
    ...(edgeFillet > 0 ? { edgeFillet: _bdRound(edgeFillet, 3) } : {}),
    material: matId,
    ...(raw.bodyColor !== undefined ? { bodyColor: raw.bodyColor } : {}),
    lidMaterial: lidMatId,
    ...(raw.lidColor !== undefined ? { lidColor: raw.lidColor } : {}),
    lidType,
    lidThickness: _bdRound(lidThick, 3),
    lidClearance: _bdRound(lidClear, 3),
    lidGap: _bdRound(lidGap, 3),
    mountingEars,
    earHoleDia: _bdRound(earHoleDia, 3),
    bosses: bossSpec,
    ...(pcbBossEntries.length > 0 ? {
      pcbBosses: pcbBossEntries.map((pb) => ({
        x: _bdRound(pb.x, 3),
        z: _bdRound(pb.z, 3),
        h: _bdRound(pb.h, 3),
        screw: pb.screw,
        ...(pb.insert ? { insert: true } : {}),
      })),
    } : {}),
    ...(bossGussets ? { bossGussets: true } : {}),
    bossScrew,
    ...(bossInsert ? { bossInsert: true } : {}),
    ...(bossMode === 'lid' ? { bossMode: 'lid' } : {}),
    ...(lidCounterbore ? { lidCounterbore: true } : {}),
    cutouts,
    bedW: _bdRound(bedW, 1),
    bedD: _bdRound(bedD, 1),
    strictInterference,
  };
  return _bdAttachHelpers(report, normSpec);
}

function _bdBuildWorkbench(forge, raw) {
  const { CrossSection, Solid, FrameModel, Catalog } = forge;
  const L = _bdPosLen(raw.length, 'length', 1524);
  const D = _bdPosLen(raw.depth, 'depth', 610);
  const H = _bdPosLen(raw.height, 'height', 865);
  const loadN = parseForceN(raw.load ?? raw.loadN, 1800);
  const rackN = parseForceN(raw.racking ?? raw.rackingN, 450);
  const topPlies = Math.max(1, Math.round(Number(raw.topPlies ?? 2)));
  const plyT = _bdPosLen(raw.plyThickness, 'plyThickness', 19.05, { maxMm: 500 });
  const legSecId = raw.legSection || 'lumber_4x4';
  const apronSecId = raw.apronSection || 'lumber_2x4';
  const legSec = Catalog.sections[legSecId] || Catalog.sections.lumber_4x4;
  const apronSec = Catalog.sections[apronSecId] || Catalog.sections.lumber_2x4;
  const lowerShelf = raw.lowerShelf !== false;
  const shelfY = _bdNumLen(raw.shelfHeight, 200);
  const legK = raw.effectiveLengthK !== undefined && raw.effectiveLengthK !== null && Number.isFinite(Number(raw.effectiveLengthK)) && Number(raw.effectiveLengthK) > 0
    ? Number(raw.effectiveLengthK)
    : 0;
  const bracing = String(raw.bracing || 'none').toLowerCase() === 'knee' ? 'knee' : 'none';
  const lumberStockLen = _bdPosLen(raw.lumberStockLen, 'lumberStockLen', 2438);
  const sheetW = _bdPosLen(raw.sheetW, 'sheetW', 2440);
  const sheetH = _bdPosLen(raw.sheetH, 'sheetH', 1220);
  const kerf = _bdNumLen(raw.kerf, 3.2);
  const endTrim = Math.max(0, _bdNumLen(raw.endTrim, 0));
  const sheetSpacing = Math.max(kerf, _bdNumLen(raw.sheetGap, 0));
  const sheetMargin = _bdNumLen(raw.sheetMargin, 6);
  const minSF = Number(raw.minSafetyFactor ?? 2.0);
  const enforceL360 = raw.enforceL360 !== false;
  const strictInterference = raw.strictInterference !== false;
  const title = raw.title || 'Workshop Bench';

  const wbMatKey = (raw.material && Catalog.materials[raw.material]) ? raw.material : 'douglas_fir';
  const fir = Catalog.materials[wbMatKey];
  const wbMatLabel = fir.name || wbMatKey;
  const birch = Catalog.materials.baltic_birch_ply;
  const topT = topPlies * plyT;
  const legW = Math.max(legSec.b, legSec.h);
  const legD = Math.min(legSec.b, legSec.h);
  const apronH = Math.max(apronSec.b, apronSec.h);
  const apronT = Math.min(apronSec.b, apronSec.h);
  const overhang = 55;
  const fx = Math.max(legW + 40, L * 0.5 - overhang - legW * 0.5);
  const fz = Math.max(legD + 40, D * 0.5 - overhang - legD * 0.5);
  const legH = Math.max(200, H - topT);
  const upperY = legH - apronH * 0.5;
  const toeKickHeightMm = Math.max(0, shelfY - apronH * 0.5);
  const lowerApronTopY = shelfY + apronH * 0.5;
  const shelfTopY = lowerApronTopY + (lowerShelf ? plyT : 0);
  const upperApronBotY = upperY - apronH * 0.5;
  const shelfClearHeightMm = Math.max(0, upperApronBotY - shelfTopY);

  const asm = forge.assembly(title);
  const cuts = [];

  // 4 Legs (flush on Y=0 up to underside of benchtop)
  const legCoords = [[-fx, -fz], [fx, -fz], [fx, fz], [-fx, fz]];
  legCoords.forEach(([x, z], i) => {
    asm.add(Solid.box(legW, legH, legD, true, {
      name: `leg_${i + 1}`, color: fir.color, roughness: 0.74, metalness: 0.0, material: wbMatLabel,
    }).translate(x, legH * 0.5, z));
    cuts.push({ label: `Leg #${i + 1}`, length: _bdRound(legH, 1), miterStart: 0, miterEnd: 0, section: legSecId });
  });

  // Strictly flush, non-overlapping upper & lower rails between leg inner faces
  const longSpan = Math.max(40, fx * 2 - legW);
  const shortSpan = Math.max(40, fz * 2 - legD);
  for (const [label, y] of [['upper', upperY], ['lower', shelfY]]) {
    for (const s of [-1, 1]) {
      asm.add(Solid.box(longSpan, apronH, apronT, true, {
        name: `apron_${label}_${s > 0 ? 'f' : 'b'}`, color: fir.color, roughness: 0.72, metalness: 0.0, material: wbMatLabel,
      }).translate(0, y, s * fz));
      cuts.push({ label: `Apron ${label} long`, length: _bdRound(longSpan, 1), miterStart: 0, miterEnd: 0, section: apronSecId });

      asm.add(Solid.box(apronT, apronH, shortSpan, true, {
        name: `stretch_${label}_${s > 0 ? 'r' : 'l'}`, color: fir.color, roughness: 0.72, metalness: 0.0, material: wbMatLabel,
      }).translate(s * fx, y, 0));
      cuts.push({ label: `Apron ${label} end`, length: _bdRound(shortSpan, 1), miterStart: 0, miterEnd: 0, section: apronSecId });
    }
  }

  // Center cross-bearers fitting flush between front & back upper aprons
  const bearerLen = Math.max(40, fz * 2 - apronT);
  for (const cx of [-fx * 0.33, fx * 0.33]) {
    asm.add(Solid.box(apronT, apronH, bearerLen, true, {
      name: `cross_bearer_${cx < 0 ? 'l' : 'r'}`, color: fir.color, roughness: 0.74, metalness: 0.0, material: wbMatLabel,
    }).translate(cx, upperY, 0));
    cuts.push({ label: 'Cross Bearer', length: _bdRound(bearerLen, 1), miterStart: 0, miterEnd: 0, section: apronSecId });
  }

  // Optional 4 diagonal knee braces in front/back XY planes clipped cleanly between leg faces, shelf/lower apron top, and upper apron underside
  if (bracing === 'knee' && shelfClearHeightMm > 80 && longSpan > 120) {
    const braceRun = Math.min(longSpan * 0.45, Math.max(shelfClearHeightMm * 0.78, 120));
    const xLegClear = fx - legW * 0.5;
    const extLen = apronH * 1.5;
    for (const sz of [-1, 1]) {
      const clipBox = Solid.box(longSpan, shelfClearHeightMm, apronT, true)
        .translate(0, (shelfTopY + upperApronBotY) * 0.5, sz * fz);
      for (const sx of [-1, 1]) {
        const pBot = [sx * (xLegClear - braceRun), shelfTopY, sz * fz];
        const pTop = [sx * xLegClear, upperApronBotY, sz * fz];
        const dx = pTop[0] - pBot[0];
        const dy = pTop[1] - pBot[1];
        const dLen = Math.hypot(dx, dy);
        if (dLen <= 1e-3) continue;
        const ux = dx / dLen;
        const uy = dy / dLen;
        const p0Ext = [pBot[0] - ux * extLen, pBot[1] - uy * extLen, sz * fz];
        const p1Ext = [pTop[0] + ux * extLen, pTop[1] + uy * extLen, sz * fz];
        const bName = `knee_brace_${sz > 0 ? 'f' : 'b'}_${sx < 0 ? 'l' : 'r'}`;
        const rawBrace = Solid.beamBetween(p0Ext, p1Ext, apronT, apronH, 0, 0, 0, {
          name: bName, color: fir.color, roughness: 0.74, metalness: 0.0, material: wbMatLabel,
        }, 0);
        const brace = rawBrace.intersect(clipBox).withMeta({
          name: bName, color: fir.color, roughness: 0.74, metalness: 0.0, material: wbMatLabel,
        });
        if (!brace.isEmpty()) {
          let minDot = Infinity;
          let maxDot = -Infinity;
          for (let vi = 0; vi < brace.verts.length; vi += 3) {
            const dot = brace.verts[vi] * ux + brace.verts[vi + 1] * uy;
            if (dot < minDot) minDot = dot;
            if (dot > maxDot) maxDot = dot;
          }
          const exactLen = Number.isFinite(maxDot - minDot) && maxDot > minDot ? (maxDot - minDot) : dLen;
          const miterShelfDeg = Math.acos(Math.min(1, Math.abs(ux))) * (180 / Math.PI);
          const miterLegDeg = Math.acos(Math.min(1, Math.abs(uy))) * (180 / Math.PI);
          asm.add(brace);
          cuts.push({
            label: `Knee Brace ${sz > 0 ? 'F' : 'B'}${sx < 0 ? 'L' : 'R'}`,
            length: _bdRound(exactLen, 1),
            miterStart: _bdRound(miterShelfDeg, 1),
            miterEnd: _bdRound(miterLegDeg, 1),
            section: apronSecId,
          });
        }
      }
    }
  }

  // Laminated Baltic Birch top resting flush on leg tops
  asm.add(Solid.box(L, topT, D, true, {
    name: 'birch_benchtop', color: birch.color, roughness: 0.58, metalness: 0.0, material: 'Baltic Birch Ply',
  }).translate(0, legH + topT * 0.5, 0));

  const topLabel = topPlies === 1 ? 'Benchtop' : 'Benchtop Lam';
  const sheetItems = [{ label: topLabel, width: L, height: D, qty: topPlies }];
  let shelfProfile = null;
  let shelfNotchNote = '';
  if (lowerShelf) {
    // Corner-notched shelf bearing flush on all four lower aprons/stretchers with 0.5 mm leg clearance per side
    const blank = CrossSection.rect(fx * 2 + apronT, fz * 2 + apronT);
    const clearance = CrossSection.rect(legW + 1, legD + 1);
    shelfProfile = blank;
    for (const [x, z] of legCoords) {
      shelfProfile = shelfProfile.subtract(clearance.translate(x, -z));
    }
    if (shelfProfile.isEmpty()) {
      shelfProfile = CrossSection.rect(longSpan, Math.max(60, fz * 2 - legD));
    } else {
      // Only the portion of the leg clearance inside the blank is cut away.
      const [nw, nd] = blank.intersect(clearance.translate(fx, fz)).bbox().size;
      shelfNotchNote = ` (shelf corners notched ${_bdRound(nw, 2)}×${_bdRound(nd, 2)} mm)`;
    }
    asm.add(shelfProfile.extrude(plyT).translate(0, lowerApronTopY, 0).withMeta({
      name: 'birch_lower_shelf', color: [0.81, 0.70, 0.52], roughness: 0.62, metalness: 0.0, material: 'Baltic Birch Ply',
    }));
    const [width, height] = shelfProfile.bbox().size;
    sheetItems.push({ label: 'Lower Shelf', width, height, qty: 1 });
  }

  // 3D FEA frame model
  const fm = new FrameModel();
  const nodes = [
    ['BL0', -fx, 0, -fz], ['BR0', fx, 0, -fz], ['FR0', fx, 0, fz], ['FL0', -fx, 0, fz],
    ['BL1', -fx, shelfY, -fz], ['BR1', fx, shelfY, -fz], ['FR1', fx, shelfY, fz], ['FL1', -fx, shelfY, fz],
    ['BL2', -fx, upperY, -fz], ['BR2', fx, upperY, -fz], ['FR2', fx, upperY, fz], ['FL2', -fx, upperY, fz],
    ['MB2', 0, upperY, -fz], ['MF2', 0, upperY, fz],
  ];
  for (const [id, x, y, z] of nodes) fm.addNode(id, x, y, z);
  fm.defSupport('BL0', true, true, true, false, false, false);
  fm.defSupport('BR0', true, true, true, false, false, false);
  fm.defSupport('FR0', true, true, true, false, false, false);
  fm.defSupport('FL0', true, true, true, false, false, false);
  fm.addMaterial(wbMatKey, wbMatKey);
  fm.addSection(legSecId, legSecId);
  if (apronSecId !== legSecId) fm.addSection(apronSecId, apronSecId);
  fm.addMember('L1a', 'BL0', 'BL1', wbMatKey, legSecId).addMember('L1b', 'BL1', 'BL2', wbMatKey, legSecId, 0, null, legK);
  fm.addMember('L2a', 'BR0', 'BR1', wbMatKey, legSecId).addMember('L2b', 'BR1', 'BR2', wbMatKey, legSecId, 0, null, legK);
  fm.addMember('L3a', 'FR0', 'FR1', wbMatKey, legSecId).addMember('L3b', 'FR1', 'FR2', wbMatKey, legSecId, 0, null, legK);
  fm.addMember('L4a', 'FL0', 'FL1', wbMatKey, legSecId).addMember('L4b', 'FL1', 'FL2', wbMatKey, legSecId, 0, null, legK);
  if (bracing === 'knee') {
    const dyBrace = Math.max(40, upperY - shelfY);
    const feaRun = Math.min(fx - 20, Math.max(dyBrace * 0.75, 160));
    if (fx - feaRun > 30) {
      fm.addNode('SB_L', -fx + feaRun, shelfY, -fz).addNode('SB_R', fx - feaRun, shelfY, -fz);
      fm.addNode('SF_L', -fx + feaRun, shelfY, fz).addNode('SF_R', fx - feaRun, shelfY, fz);
      fm.addMember('SB1', 'BL1', 'SB_L', wbMatKey, apronSecId).addMember('SB2', 'SB_L', 'SB_R', wbMatKey, apronSecId).addMember('SB3', 'SB_R', 'BR1', wbMatKey, apronSecId);
      fm.addMember('SF1', 'FL1', 'SF_L', wbMatKey, apronSecId).addMember('SF2', 'SF_L', 'SF_R', wbMatKey, apronSecId).addMember('SF3', 'SF_R', 'FR1', wbMatKey, apronSecId);
      fm.addMember('KB_BL', 'BL2', 'SB_L', wbMatKey, apronSecId).addMember('KB_BR', 'BR2', 'SB_R', wbMatKey, apronSecId);
      fm.addMember('KB_FL', 'FL2', 'SF_L', wbMatKey, apronSecId).addMember('KB_FR', 'FR2', 'SF_R', wbMatKey, apronSecId);
    } else {
      fm.addNode('SB_M', 0, shelfY, -fz).addNode('SF_M', 0, shelfY, fz);
      fm.addMember('SB1', 'BL1', 'SB_M', wbMatKey, apronSecId).addMember('SB2', 'SB_M', 'BR1', wbMatKey, apronSecId);
      fm.addMember('SF1', 'FL1', 'SF_M', wbMatKey, apronSecId).addMember('SF2', 'SF_M', 'FR1', wbMatKey, apronSecId);
      fm.addMember('KB_BL', 'BL2', 'SB_M', wbMatKey, apronSecId).addMember('KB_BR', 'BR2', 'SB_M', wbMatKey, apronSecId);
      fm.addMember('KB_FL', 'FL2', 'SF_M', wbMatKey, apronSecId).addMember('KB_FR', 'FR2', 'SF_M', wbMatKey, apronSecId);
    }
  } else {
    fm.addMember('SB', 'BL1', 'BR1', wbMatKey, apronSecId).addMember('SF', 'FL1', 'FR1', wbMatKey, apronSecId);
  }
  fm.addMember('SL', 'BL1', 'FL1', wbMatKey, apronSecId).addMember('SR', 'BR1', 'FR1', wbMatKey, apronSecId);
  fm.addMember('AB1', 'BL2', 'MB2', wbMatKey, apronSecId).addMember('AB2', 'MB2', 'BR2', wbMatKey, apronSecId);
  fm.addMember('AF1', 'FL2', 'MF2', wbMatKey, apronSecId).addMember('AF2', 'MF2', 'FR2', wbMatKey, apronSecId);
  fm.addMember('AL', 'BL2', 'FL2', wbMatKey, apronSecId).addMember('AR', 'BR2', 'FR2', wbMatKey, apronSecId);
  fm.addMember('CM', 'MB2', 'MF2', wbMatKey, apronSecId);
  const wTop = -(loadN * 0.45) / (fx * 2);
  fm.addMemberDistLoad('AB1', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AB2', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AF1', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addMemberDistLoad('AF2', 'FY', wTop, wTop, 0, null, 'Live');
  fm.addNodalLoad('MF2', 'FY', -loadN * 0.10, 'Live');
  fm.addNodalLoad('FL2', 'FX', rackN * 0.5, 'Rack');
  fm.addNodalLoad('BL2', 'FX', rackN * 0.5, 'Rack');

  asm.withFrame(fm, raw.combos || { Live: 1.0, Rack: 1.0 }, 11);
  const wbJoints = Array.isArray(raw.joints) ? raw.joints : [
    { label: 'leg_apron_FL', type: 'bolt', member: 'AF1', end: 'i', diaMm: 9.525, count: 2, shearPlanes: 1, grade: 'a307', plateThickMm: 38.1, plateFu: 35, spacingMm: 50 },
    { label: 'leg_apron_BL', type: 'bolt', member: 'AB1', end: 'i', diaMm: 9.525, count: 2, shearPlanes: 1, grade: 'a307', plateThickMm: 38.1, plateFu: 35, spacingMm: 50 },
  ];
  asm.withJoints(wbJoints);
  asm.withSheetNest(sheetItems, sheetW, sheetH, { kerf: sheetSpacing, margin: sheetMargin });

  const report = asm.verify('wood', {
    minSafetyFactor: minSF,
    minBucklingSF: raw.minBucklingSF ?? minSF,
    minJointSF: raw.minJointSF ?? 1.0,
    checkInterference: true,
    strictInterference,
  });
  if (shelfProfile) {
    // Rectangular nesting preserves expanded input order. Use its placement for
    // the same profile that was extruded, including on a rotated sheet.
    const shelf = report.sheetNest.placements[topPlies];
    const profile = shelf.rotated ? shelfProfile.rotate(90) : shelfProfile;
    const [minX, minY] = profile.bbox().min;
    shelf.contours = profile.translate(shelf.x - minX, shelf.y - minY);
  }
  const wbCuts = _bdOptimizeCutListsBySection(forge, cuts, lumberStockLen, kerf, null, endTrim > 0 ? { endTrim } : {});
  report.cutListsBySection = wbCuts.cutListsBySection;
  report.cutList = wbCuts.cutList;
  report.metrics.sticksNeeded = wbCuts.cutList.sticksUsed;
  report.metrics.stockLenMm = _bdRound(lumberStockLen, 1);
  report.metrics.cutWastePct = _bdRound(wbCuts.cutList.wastePct, 2);

  const limitDefl = (fx * 2) / 360;
  report.metrics.loadN = _bdRound(loadN, 0);
  report.metrics.rackingN = _bdRound(rackN, 0);
  report.metrics.l360LimitMm = _bdRound(limitDefl, 2);
  report.metrics.shelfClearHeightMm = _bdRound(shelfClearHeightMm, 1);
  report.metrics.toeKickHeightMm = _bdRound(toeKickHeightMm, 1);
  if (Math.abs(lumberStockLen - 2438) <= 10) {
    report.metrics.boards8ftNeeded = wbCuts.cutList.sticksUsed;
  }
  const wbSheetsUsed = report.sheetNest ? report.sheetNest.sheetsUsed : 0;
  report.metrics.sheetsNeeded = wbSheetsUsed;
  if (Math.abs(sheetW - 2440) <= 20 && Math.abs(sheetH - 1220) <= 20) {
    report.metrics.sheets4x8Needed = wbSheetsUsed;
  }
  if (report.fea?.ok && report.fea.summary.maxDisp > limitDefl) {
    const actual = report.fea.summary.maxDisp;
    const limitText = formatCompared(limitDefl, actual);
    appendReportDiagnostic(report, 'FEA_DEFLECTION_LIMIT', {
      severity: enforceL360 ? 'blocker' : 'warning',
      actual,
      expected: `<= ${limitText} mm`,
      message: `Max deflection ${formatCompared(actual, limitDefl)} mm exceeds L/360 (${limitText} mm) — deepen apronSection to lumber_2x6.`,
      fix: 'Set apronSection: "lumber_2x6" or reduce length.',
    });
    if (enforceL360) report.ok = false;
  }
  const wbLumberBom = Object.entries(wbCuts.cutListsBySection).map(([secId, cl]) => ({
    item: `${wbMatLabel} — ${secId} (${Math.round(lumberStockLen)} mm stock)`,
    qty: `${cl.sticksUsed} stick(s)`,
    note: `${cl.wastePct.toFixed(1)}% waste @ ${kerf} mm kerf`,
  }));
  const screwQty = (lowerShelf ? 40 : 28) + (bracing === 'knee' ? 16 : 0);
  const boltLenIn = (legD + apronT) <= 85 ? '3-1/2"' : '5"';
  const hasPocketJoints = Array.isArray(raw.joints) && raw.joints.some((j) => j && (
    String(j.type || '').toLowerCase() === 'pocket_screw'
    || String(j.type || '').toLowerCase() === 'pocket_hole'
    || (typeof j.fastener === 'string' && j.fastener.startsWith('pocket_screw'))
  ));
  const hasProhibitedJoint = Boolean(report.fea?.joints?.joints?.some((j) => j.prohibited));
  const usesFinePocket = Array.isArray(raw.joints) && raw.joints.some((j) => j && String(j.fastener || '') === 'pocket_screw_fine');
  const primaryJointBom = (hasPocketJoints && hasProhibitedJoint)
    ? { item: 'PROHIBITED: Pocket screws disallowed for this material (switch to Baltic birch / solid wood or 3/8" carriage bolts)', qty: '0', note: 'Blocked by Joint Checks — resolve prohibited joint before purchasing' }
    : hasPocketJoints
      ? { item: usesFinePocket ? '#7 × 2-1/2" Fine Pocket Screws (SQ2)' : '#8 × 2-1/2" Coarse Pocket Screws (SQ2)', qty: `${Math.max(32, wbJoints.reduce((s, j) => s + Number(j?.count || 2), 0))}`, note: 'Leg-to-apron pocket-hole joinery (non-structural; see Joint Checks warnings)' }
      : { item: `3/8" × ${boltLenIn} Carriage Bolts + Nuts + Washers`, qty: '16', note: 'Leg-to-apron racking joints' };
  report.bom = [
    ...wbLumberBom,
    { item: `Baltic Birch Plywood (${plyT.toFixed(0)} mm ${Math.round(sheetW)}×${Math.round(sheetH)})`, qty: `${report.sheetNest.sheetsUsed} sheet(s)`, note: `${topPlies}-ply top${lowerShelf ? ' + shelf' : ''} (${report.sheetNest.wastePct.toFixed(1)}% waste)${shelfNotchNote}` },
    primaryJointBom,
    { item: '#9 × 2-1/2" Structural Wood Screws', qty: `${screwQty}`, note: `Top, ${lowerShelf ? 'lower shelf, ' : ''}cross-bearers${bracing === 'knee' ? ' & knee braces' : ''}` },
    { item: 'Wood Glue (Titebond III)', qty: '16 oz', note: topPlies === 1 ? 'Joinery' : 'Top lamination + joinery' },
  ];

  const normSpec = {
    kind: 'workbench',
    title,
    length: _bdRound(L, 1),
    depth: _bdRound(D, 1),
    height: _bdRound(H, 1),
    load: _bdRound(loadN, 1),
    racking: _bdRound(rackN, 1),
    topPlies,
    plyThickness: _bdRound(plyT, 2),
    legSection: legSecId,
    apronSection: apronSecId,
    ...(raw.material !== undefined ? { material: wbMatKey } : {}),
    lowerShelf,
    shelfHeight: _bdRound(shelfY, 1),
    ...(legK > 0 ? { effectiveLengthK: legK } : {}),
    ...(bracing !== 'none' ? { bracing } : {}),
    lumberStockLen: _bdRound(lumberStockLen, 1),
    sheetW: _bdRound(sheetW, 1),
    sheetH: _bdRound(sheetH, 1),
    kerf: _bdRound(kerf, 3),
    ...(endTrim > 0 ? { endTrim: _bdRound(endTrim, 3) } : {}),
    ...(raw.sheetGap !== undefined && raw.sheetGap !== null ? { sheetGap: _bdRound(sheetSpacing, 2) } : {}),
    sheetMargin: _bdRound(sheetMargin, 1),
    ...(raw.combos !== undefined ? { combos: raw.combos } : {}),
    ...(raw.joints !== undefined ? { joints: raw.joints } : {}),
    minSafetyFactor: minSF,
    ...(raw.minBucklingSF !== undefined ? { minBucklingSF: raw.minBucklingSF } : {}),
    ...(raw.minJointSF !== undefined ? { minJointSF: raw.minJointSF } : {}),
    enforceL360,
    strictInterference,
  };
  return _bdAttachHelpers(report, normSpec);
}

function _bdTrailerWeldBom(joints, weldCatalog = null) {
  const supplies = {
    er70s6: 'ER70S-6 MIG Wire',
    er4043: 'ER4043 Aluminum MIG Wire',
    e6011: 'E6011 Stick Electrodes',
    e7018: 'E7018 Stick Electrodes',
  };
  const patterns = { all_around: 'Full perimeter', two_parallel: 'Two parallel', single: 'Single' };
  const groups = new Map();
  for (const joint of joints) {
    if (joint.type !== 'weld') continue;
    const catFexx = weldCatalog?.[joint.weldGrade]?.fExx;
    const matchesCatalog = Boolean(supplies[joint.weldGrade])
      && (catFexx === undefined || !Number.isFinite(joint.fExx) || Math.abs(joint.fExx - catFexx) <= 1e-6);
    const item = matchesCatalog ? supplies[joint.weldGrade] : `Weld filler (FEXX ${joint.fExx} MPa)`;
    if (!groups.has(item)) groups.set(item, new Set());
    groups.get(item).add(patterns[joint.pattern] ?? joint.pattern);
  }
  // The stock wire diameter and quantity estimate apply only to the default recipe.
  return Array.from(groups, ([item, styles]) => ({
    item,
    qty: 'As required',
    note: `${[...styles].join(', ')} fillet welds`,
  }));
}

function _bdBuildTrailer(forge, raw) {
  const { CrossSection, Solid, FrameModel, Catalog } = forge;
  const L = _bdPosLen(raw.deckLength, 'deckLength', 2438);
  const W = _bdPosLen(raw.deckWidth, 'deckWidth', 1524);
  const tongueL = _bdPosLen(raw.tongueLength, 'tongueLength', 1150);
  const axleOffsetPct = Number(raw.axleOffsetPct ?? 63);
  const payloadKg = parseMassKg(raw.payload ?? raw.payloadKg, 1134);
  const frontPayloadKg = Math.max(0, parseMassKg(raw.frontPayload, 0));
  const frontPayloadX = _bdNumLen(raw.frontPayloadX, -tongueL * 0.45);
  const brakeG = Math.max(0, Number(raw.brakeG ?? 0) || 0);
  const swayG = Math.max(0, Number(raw.swayG ?? 0) || 0);
  const dynFactor = Number(raw.dynFactor ?? 1.5);
  const railSecId = raw.railSection || 'rhs_2x3x0120';
  const crossSecId = raw.crossSection || 'shs_2x2x0120';
  const matId = raw.material || 'steel_a500b';
  const steelStockLen = _bdPosLen(raw.steelStockLen, 'steelStockLen', 6096);
  const kerf = _bdNumLen(raw.kerf, 3.2);
  const endTrim = Math.max(0, _bdNumLen(raw.endTrim, 0));
  const minSF = Number(raw.minSafetyFactor ?? 1.5);
  const tMin = Number(raw.targetTongueMinPct ?? 10);
  const tMax = Number(raw.targetTongueMaxPct ?? 15);
  const title = raw.title || 'Welded Trailer FEA';

  const steel = Catalog.materials[matId] || Catalog.materials.steel_a500b;
  const railSec = Catalog.sections[railSecId] || Catalog.sections.rhs_2x3x0120;
  const crossSec = Catalog.sections[crossSecId] || Catalog.sections.shs_2x2x0120;
  const isLightGear = payloadKg < 500;
  const hasTireDia = raw.tireDiameter !== undefined && raw.tireDiameter !== null && raw.tireDiameter !== '';
  const hasTireWidth = raw.tireWidth !== undefined && raw.tireWidth !== null && raw.tireWidth !== '';
  const tireDiameter = hasTireDia ? _bdNumLen(raw.tireDiameter, isLightGear ? 530 : 650) : (isLightGear ? 530 : 650);
  if (!(Number.isFinite(tireDiameter) && tireDiameter > 0)) {
    throw new Error(`Trailer tireDiameter must be > 0 (got ${raw.tireDiameter}).`);
  }
  const tireW = hasTireWidth ? _bdNumLen(raw.tireWidth, isLightGear ? 145 : 175) : (isLightGear ? 145 : 175);
  if (!(Number.isFinite(tireW) && tireW > 0)) {
    throw new Error(`Trailer tireWidth must be > 0 (got ${raw.tireWidth}).`);
  }
  const hasFenders = raw.fenders === true;
  const tireR = tireDiameter * 0.5;
  const defaultRimR = isLightGear ? 165 : 190;
  const rimR = hasTireDia ? Math.max(20, Math.min(defaultRimR, tireR * 0.62)) : defaultRimR;
  const axleR = isLightGear ? 24 : 32;
  const axleGearMassKg = isLightGear ? 32 : 48;
  const axleBomLabel = isLightGear
    ? '2000 lb Light-Duty Idler Axle + 13" Wheels'
    : '3500 lb Idler Axle + Hubs + Wheels';
  const mountH = 60;
  const yAxle = tireR;
  const yFrame = yAxle + axleR + mountH + railSec.h * 0.5;
  const hw = W * 0.5;
  const wheelZ = hw + railSec.b * 0.5 + 55 + tireW * 0.5;
  const tireClearanceMm = (wheelZ - tireW * 0.5) - (hw + railSec.b * 0.5);
  const axleX = (L * axleOffsetPct) / 100;
  const hitchX = -tongueL;

  const fm = new FrameModel();
  const stationsX = [0, L * 0.25, L * 0.5, axleX, L * 0.75, L].sort((a, b) => a - b);
  const xs = [];
  for (const x of stationsX) {
    if (xs.length === 0 || Math.abs(x - xs[xs.length - 1]) > 40) xs.push(x);
  }
  const axleIdx = xs.reduce((best, x, i) => (Math.abs(x - axleX) < Math.abs(xs[best] - axleX) ? i : best), 0);
  const actualAxleX = xs[axleIdx];

  fm.addNode('HITCH', hitchX, yFrame, 0);
  xs.forEach((x, i) => {
    fm.addNode(`L${i}`, x, yFrame, -hw);
    fm.addNode(`R${i}`, x, yFrame, hw);
  });
  fm.defSupport('HITCH', true, true, true, false, false, false);
  fm.defSupport(`L${axleIdx}`, false, true, true, false, false, false);
  fm.defSupport(`R${axleIdx}`, false, true, false, false, false, false);

  fm.addMaterial(matId, matId);
  fm.addSection(railSecId, railSecId);
  if (crossSecId !== railSecId) fm.addSection(crossSecId, crossSecId);

  const asm = forge.assembly(title);
  const shopCutsBySec = new Map();
  const pushCut = (secId, item) => {
    if (!shopCutsBySec.has(secId)) shopCutsBySec.set(secId, []);
    shopCutsBySec.get(secId).push(item);
  };
  const massItems = [];
  let frameMassKg = 0;
  let steelVolumeCm3 = 0;

  const addTube = (name, nA, nB, pA, pB, secId, secObj, col, miterS = 0, miterE = 0, includeInCutList = true) => {
    fm.addMember(name, nA, nB, matId, secId);
    asm.add(Solid.beamBetween(pA, pB, secObj.b, secObj.h, secObj.t, miterS, miterE, {
      name, color: col, roughness: steel.roughness ?? 0.34, metalness: steel.metalness ?? 0.85, material: steel.name,
    }), { allowOverlap: true });
    const len = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
    const volMm3 = secObj.a * len;
    const mKg = volMm3 * steel.rho;
    steelVolumeCm3 += volMm3 / 1000;
    frameMassKg += mKg;
    if (includeInCutList) {
      pushCut(secId, { label: name, length: _bdRound(len, 1), miterStart: miterS, miterEnd: miterE, section: secId });
    }
    massItems.push({ name, massKg: mKg, x: (pA[0] + pB[0]) * 0.5 });
  };

  for (let i = 0; i < xs.length - 1; i++) {
    addTube(`rail_L_${i}`, `L${i}`, `L${i + 1}`, [xs[i], yFrame, -hw], [xs[i + 1], yFrame, -hw], railSecId, railSec, steel.color, 0, 0, false);
    addTube(`rail_R_${i}`, `R${i}`, `R${i + 1}`, [xs[i], yFrame, hw], [xs[i + 1], yFrame, hw], railSecId, railSec, steel.color, 0, 0, false);
  }
  // Shop fabrication cuts use continuous full-length side rails rather than FEA-station segments.
  pushCut(railSecId, { label: 'rail_L', length: _bdRound(L, 1), miterStart: 0, miterEnd: 0, section: railSecId });
  pushCut(railSecId, { label: 'rail_R', length: _bdRound(L, 1), miterStart: 0, miterEnd: 0, section: railSecId });

  const innerSpan = Math.max(40, W - railSec.b);
  const zCrossHalf = innerSpan * 0.5;
  for (let i = 0; i < xs.length; i++) {
    const isEnd = i === 0 || i === xs.length - 1;
    const crossSecKey = isEnd ? railSecId : crossSecId;
    const crossSecObj = isEnd ? railSec : crossSec;
    const xSolid = i === 0 ? railSec.b * 0.5 : (i === xs.length - 1 ? L - railSec.b * 0.5 : xs[i]);
    const yCross = yFrame + (railSec.h - crossSecObj.h) * 0.5;
    addTube(`cross_${i}`, `L${i}`, `R${i}`, [xSolid, yCross, -zCrossHalf], [xSolid, yCross, zCrossHalf], crossSecKey, crossSecObj, [0.42, 0.46, 0.52]);
  }
  const tongueAng = Math.round((Math.atan2(hw, tongueL) * 180) / Math.PI);
  addTube('tongue_L', 'HITCH', 'L0', [hitchX, yFrame, 0], [0, yFrame, -hw], railSecId, railSec, [0.30, 0.35, 0.42], tongueAng, -tongueAng);
  addTube('tongue_R', 'HITCH', 'R0', [hitchX, yFrame, 0], [0, yFrame, hw], railSecId, railSec, [0.30, 0.35, 0.42], -tongueAng, tongueAng);

  // Payload-scaled hollow running gear (tires flush on Y=0, guaranteed >= 50 mm rail clearance, zero-gap hanger mounts)
  const axleInnerR = Math.max(8, axleR - 5);
  const axleLen = wheelZ * 2;
  const axleTube = CrossSection.circle(axleR, 24)
    .subtract(CrossSection.circle(axleInnerR, 24))
    .extrude(axleLen)
    .translate(0, -axleLen * 0.5, 0)
    .rotateX(90)
    .translate(actualAxleX, yAxle, 0)
    .withMeta({ name: 'axle_beam', color: [0.16, 0.17, 0.19], roughness: 0.45, metalness: 0.8, material: 'Steel Axle' });
  const tireCS = CrossSection.circle(tireR, 32).subtract(CrossSection.circle(rimR, 24));
  const rimW = Math.max(40, tireW - 16);
  const rimRad = Math.max(20, rimR - 0.5);
  const mountLenX = Math.max(80, axleR * 3.2);
  asm.add(axleTube, { allowOverlap: true });
  asm.add(Solid.box(mountLenX, mountH, railSec.b, true, { name: 'axle_mount_L', color: [0.24, 0.27, 0.31], roughness: 0.4, metalness: 0.82, material: steel.name }).translate(actualAxleX, yAxle + axleR + mountH * 0.5, -hw));
  asm.add(Solid.box(mountLenX, mountH, railSec.b, true, { name: 'axle_mount_R', color: [0.24, 0.27, 0.31], roughness: 0.4, metalness: 0.82, material: steel.name }).translate(actualAxleX, yAxle + axleR + mountH * 0.5, hw));
  asm.add(tireCS.extrude(tireW).translate(0, -tireW * 0.5, 0).rotateX(90).translate(actualAxleX, yAxle, -wheelZ).withMeta({ name: 'tire_left', color: [0.1, 0.1, 0.11], roughness: 0.88, metalness: 0.05, material: 'Rubber' }), { allowOverlap: true });
  asm.add(tireCS.extrude(tireW).translate(0, -tireW * 0.5, 0).rotateX(90).translate(actualAxleX, yAxle, wheelZ).withMeta({ name: 'tire_right', color: [0.1, 0.1, 0.11], roughness: 0.88, metalness: 0.05, material: 'Rubber' }), { allowOverlap: true });
  asm.add(Solid.cylinder(rimW, rimRad, rimRad, 24, true, { name: 'rim_left', color: [0.75, 0.78, 0.82], roughness: 0.25, metalness: 0.9, material: 'Steel Rim' }).rotateX(90).translate(actualAxleX, yAxle, -wheelZ), { allowOverlap: true });
  asm.add(Solid.cylinder(rimW, rimRad, rimRad, 24, true, { name: 'rim_right', color: [0.75, 0.78, 0.82], roughness: 0.25, metalness: 0.9, material: 'Steel Rim' }).rotateX(90).translate(actualAxleX, yAxle, wheelZ), { allowOverlap: true });
  asm.add(Solid.box(160, 82, 92, true, { name: 'hitch_coupler', color: [0.85, 0.28, 0.14], roughness: 0.36, metalness: 0.45, material: 'Painted Steel' }).translate(hitchX - 30, yFrame + 12, 0), { allowOverlap: true });

  // Optional 3-panel welded steel fenders clearing tire by >= 55 mm vertically & radially, connected to side rails.
  let fenderMassKg = 0;
  if (hasFenders) {
    const fClear = 55;
    const rClear = tireR + fClear;
    const fT = 3.2;
    const fW = tireW + 24; // 12 mm lateral overhang past each tire sidewall; leaves >= 43 mm gap to side rail
    const sin60 = Math.sin(Math.PI / 3);
    const cos60 = 0.5;
    const xBend = (rClear * cos60) / sin60;
    const seamGap = 0.6;
    const topLen = Math.max(40, (xBend - seamGap) * 2);
    const ySkirtBot = Math.min(yFrame - railSec.h * 0.5, yAxle + Math.max(25, tireR * 0.15));
    const skirtLen = Math.max(40, (yAxle + rClear - ySkirtBot) / sin60 - seamGap);
    const railOuterZ = hw + railSec.b * 0.5;
    const fenderInnerZ = wheelZ - fW * 0.5;
    const brkW = Math.max(6, fenderInnerZ - railOuterZ - 0.6);
    const brkZ = railOuterZ + 0.3 + brkW * 0.5;
    const brkLenX = 20;
    const brkT = 8;
    const dyBrk = yFrame - yAxle;
    const xInBrk = (rClear - cos60 * dyBrk) / sin60;
    const fCol = [0.22, 0.25, 0.29];
    const fMetaBase = { color: fCol, roughness: steel.roughness ?? 0.36, metalness: steel.metalness ?? 0.84, material: steel.name };
    const skirtMidOff = seamGap + skirtLen * 0.5;
    for (const [side, sfx] of [[-1, 'L'], [1, 'R']]) {
      const zc = side * wheelZ;
      asm.add(Solid.box(topLen, fT, fW, true, { name: `fender_top_${sfx}`, ...fMetaBase }).translate(actualAxleX, yAxle + rClear + fT * 0.5, zc));
      const rearCx = actualAxleX + xBend + cos60 * skirtMidOff + sin60 * (fT * 0.5);
      const rearCy = yAxle + rClear - sin60 * skirtMidOff + cos60 * (fT * 0.5);
      asm.add(Solid.box(skirtLen, fT, fW, true, { name: `fender_rear_${sfx}`, ...fMetaBase }).rotateZ(-60).translate(rearCx, rearCy, zc));
      const frontCx = actualAxleX - xBend - cos60 * skirtMidOff - sin60 * (fT * 0.5);
      const frontCy = rearCy;
      asm.add(Solid.box(skirtLen, fT, fW, true, { name: `fender_front_${sfx}`, ...fMetaBase }).rotateZ(60).translate(frontCx, frontCy, zc));
      const fBrkRearX = Math.min(L - brkLenX * 0.5 - 2, actualAxleX + xInBrk + 6);
      const fBrkFrontX = Math.max(brkLenX * 0.5 + 2, actualAxleX - xInBrk - 6);
      asm.add(Solid.box(brkLenX, brkT, brkW, true, { name: `fender_mount_rear_${sfx}`, ...fMetaBase }).translate(fBrkRearX, yFrame, side * brkZ));
      asm.add(Solid.box(brkLenX, brkT, brkW, true, { name: `fender_mount_front_${sfx}`, ...fMetaBase }).translate(fBrkFrontX, yFrame, side * brkZ));
      const fVolMm3 = (topLen + 2 * skirtLen) * fT * fW + 2 * (brkLenX * brkT * brkW);
      fenderMassKg += fVolMm3 * steel.rho;
    }
    massItems.push({ name: 'fenders', massKg: fenderMassKg, x: actualAxleX });
  }

  // Non-overlapping visual tongue cargo box when frontPayload > 0 (excluded from structural steel mass/export).
  if (frontPayloadKg > 0 && tongueL >= 120) {
    const yRailTop = yFrame + railSec.h * 0.5;
    const availTongueX = Math.max(100, tongueL - 65);
    const boxLen = Math.max(100, Math.min(360, availTongueX * 0.48));
    const minBoxCx = hitchX + 55 + boxLen * 0.5;
    const maxBoxCx = -10 - boxLen * 0.5;
    const boxCx = maxBoxCx >= minBoxCx
      ? Math.max(minBoxCx, Math.min(maxBoxCx, frontPayloadX))
      : (hitchX + tongueL * 0.55);
    const railSpanAtBox = hw * 2 * Math.max(0.15, (boxCx - hitchX) / Math.max(1, tongueL));
    const boxW = Math.min(W, Math.max(200, railSpanAtBox + railSec.b * 0.5));
    const boxH = Math.max(120, Math.min(360, 140 + Math.sqrt(frontPayloadKg) * 18));
    asm.add(Solid.box(boxLen, boxH, boxW, true, {
      name: 'front_payload_box',
      color: [0.32, 0.34, 0.38],
      roughness: 0.48,
      metalness: 0.35,
      material: 'Cargo Box',
    }).translate(boxCx, yRailTop + 0.2 + boxH * 0.5, 0), { exportable: false, allowOverlap: false });
  }

  const payloadWeightN = payloadKg * 9.81;
  const wAvg = -(payloadWeightN * 0.5) / L;
  const wSelf = -railSec.a * steel.rho * 9.81;
  for (let i = 0; i < xs.length - 1; i++) {
    fm.addMemberDistLoad(`rail_L_${i}`, 'FY', wAvg, wAvg, 0, null, 'Payload');
    fm.addMemberDistLoad(`rail_R_${i}`, 'FY', wAvg, wAvg, 0, null, 'Payload');
    fm.addMemberDistLoad(`rail_L_${i}`, 'FY', wSelf, wSelf, 0, null, 'Dead');
    fm.addMemberDistLoad(`rail_R_${i}`, 'FY', wSelf, wSelf, 0, null, 'Dead');
    if (brakeG > 0) {
      const wBrake = -(payloadWeightN * brakeG * 0.5) / L;
      fm.addMemberDistLoad(`rail_L_${i}`, 'FX', wBrake, wBrake, 0, null, 'Brake');
      fm.addMemberDistLoad(`rail_R_${i}`, 'FX', wBrake, wBrake, 0, null, 'Brake');
    }
    if (swayG > 0) {
      const wSway = (payloadWeightN * swayG * 0.5) / L;
      fm.addMemberDistLoad(`rail_L_${i}`, 'FZ', wSway, wSway, 0, null, 'Sway');
      fm.addMemberDistLoad(`rail_R_${i}`, 'FZ', wSway, wSway, 0, null, 'Sway');
    }
  }
  if (frontPayloadKg > 0) {
    const frontPayloadN = frontPayloadKg * 9.81;
    const tongueMemberLen = Math.hypot(tongueL, hw);
    const frac = Math.max(0.05, Math.min(0.95, (frontPayloadX - hitchX) / Math.max(1, tongueL)));
    const xTongue = frac * tongueMemberLen;
    fm.addMemberPtLoad('tongue_L', 'FY', -frontPayloadN * 0.5, xTongue, 'Payload');
    fm.addMemberPtLoad('tongue_R', 'FY', -frontPayloadN * 0.5, xTongue, 'Payload');
    if (brakeG > 0) {
      fm.addMemberPtLoad('tongue_L', 'FX', -frontPayloadN * brakeG * 0.5, xTongue, 'Brake');
      fm.addMemberPtLoad('tongue_R', 'FX', -frontPayloadN * brakeG * 0.5, xTongue, 'Brake');
    }
    if (swayG > 0) {
      fm.addMemberPtLoad('tongue_L', 'FZ', frontPayloadN * swayG * 0.5, xTongue, 'Sway');
      fm.addMemberPtLoad('tongue_R', 'FZ', frontPayloadN * swayG * 0.5, xTongue, 'Sway');
    }
  }

  massItems.push({ name: 'axle_and_wheels', massKg: axleGearMassKg, x: actualAxleX });
  massItems.push({ name: 'payload', massKg: payloadKg, x: L * 0.5 });
  if (frontPayloadKg > 0) {
    massItems.push({ name: 'front_payload', massKg: frontPayloadKg, x: frontPayloadX });
  }

  const hasHoriz = brakeG > 0 || swayG > 0;
  const trCombos = raw.combos || (hasHoriz
    ? [
        { name: 'Gravity', factors: { Dead: 1.0, Payload: dynFactor } },
        ...(brakeG > 0 ? [{ name: 'Brake', factors: { Dead: 1.0, Payload: 1.0, Brake: 1.0 } }] : []),
        ...(swayG > 0 ? [{ name: 'Sway', factors: { Dead: 1.0, Payload: 1.0, Sway: 1.0 } }] : []),
        ...(brakeG > 0 && swayG > 0 ? [
          { name: 'Brake+Sway', factors: { Dead: 1.0, Payload: 1.0, Brake: 1.0, Sway: 1.0 } },
          { name: 'Bump_Brake_Sway', factors: { Dead: 1.0, Payload: dynFactor, Brake: 1.0, Sway: 1.0 } },
        ] : []),
      ]
    : { Dead: 1.0, Payload: dynFactor });
  asm.withFrame(fm, trCombos, 11);
  const trLegMm = railSec.t > 0 ? Number(Math.min(4.8, railSec.t).toFixed(2)) : 4.8;
  const trJoints = Array.isArray(raw.joints) ? raw.joints : [
    { label: 'tongue_L_weld', type: 'weld', member: 'tongue_L', end: 'j', legMm: trLegMm, weldGrade: 'er70s6', pattern: 'all_around', b: railSec.b, h: railSec.h },
    { label: 'tongue_R_weld', type: 'weld', member: 'tongue_R', end: 'j', legMm: trLegMm, weldGrade: 'er70s6', pattern: 'all_around', b: railSec.b, h: railSec.h },
    { label: 'cross_front_weld', type: 'weld', member: 'cross_0', end: 'i', legMm: trLegMm, weldGrade: 'er70s6', pattern: 'all_around', b: railSec.b, h: railSec.h },
  ];
  asm.withJoints(trJoints);
  asm.withTrailerBalance(massItems, hitchX, actualAxleX);

  const report = asm.verify('steel_frame', {
    minSafetyFactor: minSF,
    minBucklingSF: raw.minBucklingSF ?? minSF,
    minJointSF: raw.minJointSF ?? 1.0,
  });
  if (frontPayloadKg > 0 && raw.frontPayloadX !== undefined && (frontPayloadX < hitchX || frontPayloadX > L)) {
    appendReportDiagnostic(report, 'GEOM_DESIGN_CLEARANCE', {
      target: 'frontPayloadX',
      actual: _bdRound(frontPayloadX, 1),
      expected: `[${_bdRound(hitchX, 1)}, ${_bdRound(L, 1)}] mm`,
      message: `frontPayloadX (${_bdRound(frontPayloadX, 1)} mm) is outside trailer bounds [${_bdRound(hitchX, 1)}, ${_bdRound(L, 1)}] mm.`,
    });
  }

  // Optimize 1D tube cut-lists strictly per HSS section so distinct profiles never share a stock stick.
  const cutListsBySection = {};
  const combinedSticks = [];
  let totalSticks = 0;
  let totalStockLen = 0;
  let totalUsedLen = 0;
  const trCutOpts = endTrim > 0 ? { endTrim } : {};
  for (const [secId, items] of shopCutsBySec.entries()) {
    const cl = forge.optimizeCutList(items, steelStockLen, kerf, trCutOpts);
    cutListsBySection[secId] = cl;
    totalSticks += cl.sticksUsed;
    totalStockLen += cl.totalStockLen;
    totalUsedLen += cl.totalUsedLen;
    for (const st of cl.sticks) {
      combinedSticks.push({
        ...st,
        stick: combinedSticks.length + 1,
        section: secId,
      });
    }
  }
  const combinedWastePct = totalStockLen > 0 ? ((totalStockLen - totalUsedLen) / totalStockLen) * 100 : 0;
  report.cutListsBySection = cutListsBySection;
  report.cutList = {
    stockLen: steelStockLen,
    kerf,
    ...(endTrim > 0 ? { endTrim } : {}),
    sticksUsed: totalSticks,
    totalStockLen,
    totalUsedLen,
    wastePct: combinedWastePct,
    sticks: combinedSticks,
  };
  report.metrics.sticksNeeded = totalSticks;
  report.metrics.stockLenMm = _bdRound(steelStockLen, 1);
  report.metrics.cutWastePct = _bdRound(combinedWastePct, 2);

  if (tireClearanceMm < 25) {
    appendReportDiagnostic(report, 'GEOM_DESIGN_CLEARANCE', {
      target: 'tireClearanceMm',
      actual: Number(tireClearanceMm.toFixed(1)),
      expected: '>= 25 mm',
      message: `Tire-to-frame clearance ${tireClearanceMm.toFixed(1)} mm is below 25 mm minimum.`,
    });
  }
  const inCustomBand = report.balance.tongueWeightPct >= tMin && report.balance.tongueWeightPct <= tMax;
  if (!inCustomBand && report.balance.inSafeBand) {
    appendReportDiagnostic(report, 'BALANCE_TONGUE_WEIGHT', {
      severity: 'blocker',
      actual: Number(report.balance.tongueWeightPct.toFixed(1)),
      expected: `[${tMin}, ${tMax}]%`,
      message: `Tongue weight ${report.balance.tongueWeightPct.toFixed(1)}% is outside target [${tMin}, ${tMax}]% band.`,
    });
    report.ok = false;
  }
  report.metrics.deckMm = `${Math.round(L)} × ${Math.round(W)} (+${Math.round(tongueL)} tongue)`;
  report.metrics.frameMassKg = _bdRound(frameMassKg, 2);
  report.metrics.totalEmptyKg = _bdRound(frameMassKg + axleGearMassKg + fenderMassKg, 2);
  report.metrics.tireClearanceMm = _bdRound(tireClearanceMm, 1);
  if (hasTireDia) report.metrics.tireDiameterMm = _bdRound(tireDiameter, 1);
  if (hasTireWidth) report.metrics.tireWidthMm = _bdRound(tireW, 1);
  if (hasFenders) {
    report.metrics.fenders = true;
    report.metrics.fenderMassKg = _bdRound(fenderMassKg, 2);
  }
  report.metrics.steelVolumeCm3 = _bdRound(steelVolumeCm3, 1);
  report.metrics.payloadKg = _bdRound(payloadKg, 1);
  if (frontPayloadKg > 0) {
    report.metrics.frontPayloadKg = _bdRound(frontPayloadKg, 1);
    report.metrics.frontPayloadXMm = _bdRound(frontPayloadX, 1);
  }
  if (brakeG > 0) report.metrics.brakeG = brakeG;
  if (swayG > 0) report.metrics.swayG = swayG;
  report.metrics.axleOffsetPct = _bdRound(axleOffsetPct, 2);
  report.metrics.tongueMiterDeg = tongueAng;
  report.metrics.railSection = railSecId;
  report.metrics.crossSection = crossSecId;
  report.metrics.yieldMpa = steel.fy;
  if (Math.abs(steelStockLen - 6096) <= 10) {
    report.metrics.sticks20ftNeeded = totalSticks;
  }

  const steelBom = Object.entries(cutListsBySection).map(([secId, cl]) => ({
    item: `${steel.name} — ${secId} (${Math.round(steelStockLen / 304.8)} ft stock)`,
    qty: `${cl.sticksUsed} stick(s)`,
    note: `${cl.wastePct.toFixed(1)}% waste @ ${kerf} mm kerf`,
  }));
  const weldBom = Array.isArray(raw.joints)
    ? _bdTrailerWeldBom(report.feaJoints?.joints ?? [], Catalog.welds)
    : [{ item: 'ER70S-6 MIG Wire (.035")', qty: '2 lb', note: 'Full perimeter fillet welds' }];
  report.bom = [
    ...steelBom,
    { item: axleBomLabel, qty: '1 kit', note: `Axle load ${report.balance.axleLoadKg.toFixed(0)} kg (${axleGearMassKg} kg gear)` },
    ...(hasFenders ? [{ item: 'Welded Steel Trailer Fenders (3-panel + brackets)', qty: '1 pair', note: `11-ga (~${fenderMassKg.toFixed(1)} kg), 55 mm tire clearance` }] : []),
    { item: '2" Class III A-Frame Coupler + Chains', qty: '1 set', note: `Hitch ${report.balance.hitchLoadKg.toFixed(0)} kg (${report.balance.tongueWeightPct.toFixed(1)}%)` },
    ...weldBom,
  ];

  const normSpec = {
    kind: 'trailer',
    title,
    deckLength: _bdRound(L, 1),
    deckWidth: _bdRound(W, 1),
    tongueLength: _bdRound(tongueL, 1),
    axleOffsetPct: _bdRound(axleOffsetPct, 2),
    payload: _bdRound(payloadKg, 1),
    ...(frontPayloadKg > 0 ? { frontPayload: _bdRound(frontPayloadKg, 1), frontPayloadX: _bdRound(frontPayloadX, 1) } : {}),
    ...(brakeG > 0 ? { brakeG } : {}),
    ...(swayG > 0 ? { swayG } : {}),
    dynFactor,
    railSection: railSecId,
    crossSection: crossSecId,
    material: matId,
    ...(hasTireDia ? { tireDiameter: _bdRound(tireDiameter, 1) } : {}),
    ...(hasTireWidth ? { tireWidth: _bdRound(tireW, 1) } : {}),
    ...(hasFenders ? { fenders: true } : {}),
    steelStockLen: _bdRound(steelStockLen, 1),
    kerf: _bdRound(kerf, 3),
    ...(endTrim > 0 ? { endTrim: _bdRound(endTrim, 3) } : {}),
    ...(raw.combos !== undefined ? { combos: raw.combos } : {}),
    ...(raw.joints !== undefined ? { joints: raw.joints } : {}),
    minSafetyFactor: minSF,
    ...(raw.minBucklingSF !== undefined ? { minBucklingSF: raw.minBucklingSF } : {}),
    ...(raw.minJointSF !== undefined ? { minJointSF: raw.minJointSF } : {}),
    targetTongueMinPct: tMin,
    targetTongueMaxPct: tMax,
  };
  return _bdAttachHelpers(report, normSpec);
}

function _bdBuildPlanter(forge, raw) {
  const { CrossSection, Solid, FrameModel, Catalog } = forge;
  const L = _bdPosLen(raw.length, 'length', 1200);
  const W = _bdPosLen(raw.width, 'width', 500);
  const matId = raw.material || 'cedar_western_red';
  const postMatId = raw.postMaterial || matId;
  const postSecId = raw.postSection || 'lumber_4x4';
  const slatSecId = raw.slatSection || 'lumber_1x6';
  const hasCap = raw.capSection !== 'none' && raw.capSection !== null && raw.capSection !== false;
  const capSecId = hasCap ? (raw.capSection || 'lumber_2x4') : 'none';
  const capJoinery = String(raw.capJoinery || 'miter').toLowerCase() === 'butt' ? 'butt' : 'miter';
  const drainSecId = raw.drainSection || 'lumber_1x4';
  if (!Catalog.sections[drainSecId]) {
    const sug = _bdSuggestKey(drainSecId, Object.keys(Catalog.sections));
    throw new ForgeError('INPUT_UNKNOWN_SECTION', `Unknown planter drainSection "${drainSecId}"${sug ? ` (did you mean "${sug}"?)` : ''}.`, { target: drainSecId, validOptions: Object.keys(Catalog.sections) });
  }
  const stockLen = _bdPosLen(raw.stockLen, 'stockLen', 2438);
  const kerf = _bdNumLen(raw.kerf, 3.2);
  const endTrim = Math.max(0, _bdNumLen(raw.endTrim, 0));
  const endTrimBySection = _bdIsPlainObj(raw.endTrimBySection) ? raw.endTrimBySection : null;
  const minSF = Number(raw.minSafetyFactor ?? 1.5);
  const title = raw.title || 'Cedar Planter Box';

  const cedar = Catalog.materials[matId] || Catalog.materials.cedar_western_red;
  const postMat = Catalog.materials[postMatId] || cedar;
  const hasSeparatePostMat = postMatId !== matId;
  const postCol = hasSeparatePostMat ? postMat.color : [0.58, 0.34, 0.19];
  const postSec = Catalog.sections[postSecId] || Catalog.sections.lumber_4x4;
  const slatSec = Catalog.sections[slatSecId] || Catalog.sections.lumber_1x6;
  const capSec = hasCap ? (Catalog.sections[capSecId] || Catalog.sections.lumber_2x4) : null;
  const drainSec = Catalog.sections[drainSecId];
  const postThick = Math.min(postSec.b, postSec.h);
  const postWide = Math.max(postSec.b, postSec.h);
  const isRectPost = Math.abs(postSec.b - postSec.h) > 1e-3;
  const slatT = Math.min(slatSec.b, slatSec.h);
  const slatH = Math.max(slatSec.b, slatSec.h);
  const capW = hasCap ? Math.max(capSec.b, capSec.h) : 0;
  const capT = hasCap ? Math.min(capSec.b, capSec.h) : 0;
  const drainT = Math.min(drainSec.b, drainSec.h);
  const drainW = Math.max(drainSec.b, drainSec.h);

  const legClearance = Math.max(0, _bdNumLen(raw.legClearance, 40));
  const cleatT = drainT;
  const floorBottomY = legClearance + cleatT;
  const floorTopY = floorBottomY + drainT;
  const reqInterior = raw.interiorDepth !== undefined && raw.interiorDepth !== null ? _bdPosLen(raw.interiorDepth, 'interiorDepth', null, { nullable: true }) : null;
  const hasExplicitH = raw.height !== undefined && raw.height !== null;
  const H = (reqInterior !== null && !hasExplicitH) ? (floorTopY + reqInterior) : _bdPosLen(raw.height, 'height', 480);

  const availH = Math.max(40, H - capT - legClearance);
  const hasSlatGap = raw.slatGap !== undefined && raw.slatGap !== null;
  const reveal = hasSlatGap ? Math.max(0, _bdNumLen(raw.slatGap, 3)) : 3;
  const slatRows = hasSlatGap
    ? Math.max(1, Math.ceil((availH + reveal) / (slatH + reveal)))
    : Math.max(2, Math.ceil(availH / (slatH + 4)));
  if (slatRows > 200) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Planter height (${H.toFixed(1)} mm) would generate ${slatRows} slat rows (max 200). Check units.`, { target: 'height' });
  }
  const sh = Math.max(10, Math.min(slatH, (availH - reveal * (slatRows - 1)) / slatRows));
  const pitch = slatRows > 1 ? (availH - sh) / (slatRows - 1) : availH;

  const interiorL = Math.max(60, L - 2 * slatT);
  const interiorW = Math.max(60, W - 2 * slatT);
  const estDrainCount = Math.floor((interiorW + 2) / (Math.min(drainW, Math.max(20, interiorW - 4)) + 4));
  if (estDrainCount > 500) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Planter width (${W.toFixed(1)} mm) would generate ${estDrainCount} drainage slats (max 500). Check units.`, { target: 'width' });
  }
  let postX, postZ, hx, hz, xPostInner, zPostInner, longSlatLen, shortSlatLen, postAlongZ;
  if (!isRectPost) {
    postX = postWide;
    postZ = postWide;
    hx = L * 0.5 - postX * 0.5;
    hz = W * 0.5 - postZ * 0.5;
    xPostInner = L * 0.5 - postX;
    zPostInner = W * 0.5 - postZ;
    longSlatLen = Math.max(50, L - 2 * postX);
    shortSlatLen = Math.max(50, W - 2 * postZ);
    postAlongZ = true;
  } else {
    postAlongZ = (interiorW - 2 * postWide) >= 40;
    postX = postAlongZ ? postThick : postWide;
    postZ = postAlongZ ? postWide : postThick;
    hx = L * 0.5 - slatT - postX * 0.5;
    hz = W * 0.5 - slatT - postZ * 0.5;
    xPostInner = L * 0.5 - slatT - postX;
    zPostInner = W * 0.5 - slatT - postZ;
    longSlatLen = L;
    shortSlatLen = interiorW;
  }

  const asm = forge.assembly(title);
  const cuts = [];
  const ph = H - capT;
  const postCoords = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]];
  postCoords.forEach(([x, z], idx) => {
    asm.add(Solid.box(postX, ph, postZ, true, {
      name: `post_${idx + 1}`,
      color: postCol,
      roughness: hasSeparatePostMat ? (postMat.roughness ?? 0.8) : 0.8,
      metalness: hasSeparatePostMat ? (postMat.metalness ?? 0.0) : 0.0,
      material: hasSeparatePostMat ? postMat.name : cedar.name,
      feaMembers: [`P${idx + 1}a`, `P${idx + 1}b`],
    }).translate(x, ph * 0.5, z));
    cuts.push({ label: `Post #${idx + 1}`, length: Math.round(ph), section: postSecId, ...(hasSeparatePostMat ? { material: postMatId } : {}) });
  });
  for (let r = 0; r < slatRows; r++) {
    const yc = legClearance + r * pitch + sh * 0.5;
    for (const side of [-1, 1]) {
      asm.add(Solid.box(longSlatLen, sh, slatT, true, {
        name: `slat_long_r${r + 1}_${side > 0 ? 'f' : 'b'}`,
        color: cedar.color,
        roughness: 0.78,
        metalness: 0.0,
        material: cedar.name,
        ...(r === 0 ? { feaMember: side > 0 ? 'DF' : 'DB' } : {}),
      }).translate(0, yc, side * (W * 0.5 - slatT * 0.5)));
      cuts.push({ label: `Long Slat R${r + 1}`, length: Math.round(longSlatLen), section: slatSecId });
      asm.add(Solid.box(slatT, sh, shortSlatLen, true, {
        name: `slat_end_r${r + 1}_${side > 0 ? 'r' : 'l'}`,
        color: [0.62, 0.37, 0.22],
        roughness: 0.78,
        metalness: 0.0,
        material: cedar.name,
        ...(r === 0 ? { feaMember: side > 0 ? 'DR' : 'DL' } : {}),
      }).translate(side * (L * 0.5 - slatT * 0.5), yc, 0));
      cuts.push({ label: `End Slat R${r + 1}`, length: Math.round(shortSlatLen), section: slatSecId });
    }
  }

  let actualDrainW;
  let nDeck;
  let deckZSpan = 0;
  let drainSideVoidMm = 0;
  if (!isRectPost || postAlongZ) {
    const cleatLen = interiorW;
    const cleatSpanX = Math.max(50, 2 * xPostInner);
    const actualCleatW = Math.min(drainW, Math.max(20, (cleatSpanX - 10) * 0.5));
    asm.add(Solid.box(actualCleatW, cleatT, cleatLen, true, { name: 'floor_cleat_l', color: [0.48, 0.28, 0.16], roughness: 0.85, metalness: 0.0, material: cedar.name }).translate(-xPostInner + actualCleatW * 0.5, legClearance + cleatT * 0.5, 0));
    asm.add(Solid.box(actualCleatW, cleatT, cleatLen, true, { name: 'floor_cleat_r', color: [0.48, 0.28, 0.16], roughness: 0.85, metalness: 0.0, material: cedar.name }).translate(xPostInner - actualCleatW * 0.5, legClearance + cleatT * 0.5, 0));
    cuts.push({ label: 'Floor Cleat (Left)', length: Math.round(cleatLen), section: drainSecId });
    cuts.push({ label: 'Floor Cleat (Right)', length: Math.round(cleatLen), section: drainSecId });

    actualDrainW = Math.min(drainW, Math.max(20, interiorW - 4));
    nDeck = Math.max(1, Math.floor((interiorW + 2) / (actualDrainW + 4)));
    deckZSpan = nDeck > 1 ? Math.max(0, interiorW - actualDrainW - 8) : 0;
    const drainCoveredZ = nDeck > 1 ? deckZSpan + actualDrainW : actualDrainW;
    drainSideVoidMm = Math.max(0, (interiorW - drainCoveredZ) * 0.5);
    for (let i = 0; i < nDeck; i++) {
      const z = nDeck === 1 ? 0 : (-deckZSpan * 0.5 + (deckZSpan * i) / (nDeck - 1));
      const clearsPostsZ = Math.abs(z) + actualDrainW * 0.5 <= zPostInner - 0.5;
      const dLen = clearsPostsZ ? interiorL : Math.max(50, 2 * xPostInner);
      asm.add(Solid.box(dLen, drainT, actualDrainW, true, { name: `drain_slat_${i + 1}`, color: [0.54, 0.32, 0.18], roughness: 0.85, metalness: 0.0, material: cedar.name }).translate(0, floorBottomY + drainT * 0.5, z));
      cuts.push({ label: `Drainage Slat ${i + 1}`, length: Math.round(dLen), section: drainSecId });
    }
  } else {
    const floorClearW = Math.max(40, interiorW - 2 * postZ);
    const actualCleatW = Math.min(drainW, Math.max(20, (interiorL - 10) * 0.5));
    asm.add(Solid.box(actualCleatW, cleatT, floorClearW, true, { name: 'floor_cleat_l', color: [0.48, 0.28, 0.16], roughness: 0.85, metalness: 0.0, material: cedar.name }).translate(-(L * 0.5 - slatT - actualCleatW * 0.5), legClearance + cleatT * 0.5, 0));
    asm.add(Solid.box(actualCleatW, cleatT, floorClearW, true, { name: 'floor_cleat_r', color: [0.48, 0.28, 0.16], roughness: 0.85, metalness: 0.0, material: cedar.name }).translate((L * 0.5 - slatT - actualCleatW * 0.5), legClearance + cleatT * 0.5, 0));
    cuts.push({ label: 'Floor Cleat (Left)', length: Math.round(floorClearW), section: drainSecId });
    cuts.push({ label: 'Floor Cleat (Right)', length: Math.round(floorClearW), section: drainSecId });

    actualDrainW = Math.min(drainW, Math.max(20, floorClearW - 4));
    nDeck = Math.max(1, Math.floor((floorClearW + 2) / (actualDrainW + 4)));
    if (nDeck === 1 && floorClearW - actualDrainW > 60) {
      nDeck = 2;
      actualDrainW = Math.max(20, (floorClearW - 10) * 0.5);
    }
    deckZSpan = nDeck > 1 ? Math.max(0, floorClearW - actualDrainW - 4) : 0;
    const drainCoveredZ = nDeck > 1 ? deckZSpan + actualDrainW : actualDrainW;
    drainSideVoidMm = Math.max(0, (interiorW - drainCoveredZ) * 0.5);
    for (let i = 0; i < nDeck; i++) {
      const z = nDeck === 1 ? 0 : (-deckZSpan * 0.5 + (deckZSpan * i) / (nDeck - 1));
      asm.add(Solid.box(interiorL, drainT, actualDrainW, true, { name: `drain_slat_${i + 1}`, color: [0.54, 0.32, 0.18], roughness: 0.85, metalness: 0.0, material: cedar.name }).translate(0, floorBottomY + drainT * 0.5, z));
      cuts.push({ label: `Drainage Slat ${i + 1}`, length: Math.round(interiorL), section: drainSecId });
    }
  }

  if (hasCap && capJoinery === 'miter') {
    const capLong = L + 28 - capW;
    const capShort = W + 28 - capW;
    const zCapOff = W * 0.5 + 14 - capW * 0.5;
    const xCapOff = L * 0.5 + 14 - capW * 0.5;
    asm.add(Solid.miteredPrism(capW, capT, 0, capLong, -45, 45, { name: 'cap_long_f', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).translate(0, H - capT * 0.5, zCapOff), { allowOverlap: true });
    asm.add(Solid.miteredPrism(capW, capT, 0, capLong, 45, -45, { name: 'cap_long_b', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).translate(0, H - capT * 0.5, -zCapOff), { allowOverlap: true });
    asm.add(Solid.miteredPrism(capW, capT, 0, capShort, -45, 45, { name: 'cap_short_r', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).rotateY(90).translate(xCapOff, H - capT * 0.5, 0), { allowOverlap: true });
    asm.add(Solid.miteredPrism(capW, capT, 0, capShort, 45, -45, { name: 'cap_short_l', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).rotateY(90).translate(-xCapOff, H - capT * 0.5, 0), { allowOverlap: true });
    for (let i = 0; i < 2; i++) {
      cuts.push({ label: 'Top Rail (Long)', length: Math.round(L + 28), miterStart: 45, miterEnd: 45, section: capSecId });
      cuts.push({ label: 'Top Rail (End)', length: Math.round(W + 28), miterStart: 45, miterEnd: 45, section: capSecId });
    }
  } else if (hasCap && capJoinery === 'butt') {
    const zCapOff = W * 0.5 + 14 - capW * 0.5;
    const xCapOff = L * 0.5 + 14 - capW * 0.5;
    const capLongButt = L + 28;
    const capShortButt = W + 28 - 2 * capW;
    asm.add(Solid.box(capLongButt, capT, capW, true, { name: 'cap_long_f', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).translate(0, H - capT * 0.5, zCapOff));
    asm.add(Solid.box(capLongButt, capT, capW, true, { name: 'cap_long_b', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).translate(0, H - capT * 0.5, -zCapOff));
    if (capShortButt > 2) {
      asm.add(Solid.box(capW, capT, capShortButt, true, { name: 'cap_short_r', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).translate(xCapOff, H - capT * 0.5, 0));
      asm.add(Solid.box(capW, capT, capShortButt, true, { name: 'cap_short_l', color: [0.72, 0.45, 0.26], roughness: 0.7, metalness: 0.0, material: cedar.name }).translate(-xCapOff, H - capT * 0.5, 0));
    }
    for (let i = 0; i < 2; i++) {
      cuts.push({ label: 'Top Rail (Long)', length: Math.round(capLongButt), miterStart: 0, miterEnd: 0, section: capSecId });
      cuts.push({ label: 'Top Rail (End)', length: Math.round(Math.max(20, capShortButt)), miterStart: 0, miterEnd: 0, section: capSecId });
    }
  }

  const cavityDepthMm = Math.max(0, H - floorTopY);
  const defaultSoilH = Math.max(80, H - capT - (floorTopY + 29));
  const reqSoilH = raw.soilDepth !== undefined && raw.soilDepth !== null ? _bdNumLen(raw.soilDepth, null) : null;
  const soilH = reqSoilH !== null ? Math.max(10, reqSoilH) : defaultSoilH;
  const soilL = Math.max(100, L - 2 * slatT - 4);
  const soilW = Math.max(100, W - 2 * slatT - 4);
  let soilCS = CrossSection.rect(soilL, soilW, true);
  for (const [x, z] of postCoords) {
    soilCS = soilCS.subtract(CrossSection.rect(postX + 4, postZ + 4, true).translate(x, z));
  }
  const soilSolid = !soilCS.isEmpty()
    ? soilCS.extrude(soilH).translate(0, floorTopY, 0).withMeta({ name: 'wet_soil_bed', color: [0.24, 0.17, 0.12], roughness: 0.96, metalness: 0.0, material: 'Wet Soil' })
    : Solid.box(soilL, soilH, soilW, true, { name: 'wet_soil_bed', color: [0.24, 0.17, 0.12], roughness: 0.96, metalness: 0.0, material: 'Wet Soil' }).translate(0, floorTopY + soilH * 0.5, 0);
  const soilVerify = soilSolid.validate();
  const soilVolLiters = soilVerify.volumeLiters > 0 ? soilVerify.volumeLiters : (soilL * soilW * soilH) / 1e6;
  const soilMassKg = soilVolLiters * 1.35;
  const soilWeightN = soilMassKg * 9.81;
  const soilOverflows = reqSoilH !== null && soilH > cavityDepthMm + 1e-3;
  asm.add(soilSolid, { exportable: false, allowOverlap: soilOverflows });

  const fm = new FrameModel();
  const botRailY = Math.max(20, floorBottomY + drainT * 0.5);
  const topRailSecId = hasCap ? capSecId : slatSecId;
  const topY = hasCap ? (H - capT * 0.5) : Math.max(botRailY + 20, H - sh * 0.5);
  fm.addNode('BL0', -hx, 0, -hz).defSupport('BL0', true, true, true, false, false, false);
  fm.addNode('BR0', hx, 0, -hz).defSupport('BR0', false, true, true, false, false, false);
  fm.addNode('FR0', hx, 0, hz).defSupport('FR0', false, true, false, false, false, false);
  fm.addNode('FL0', -hx, 0, hz).defSupport('FL0', true, true, false, false, false, false);
  fm.addNode('BL1', -hx, botRailY, -hz).addNode('BR1', hx, botRailY, -hz).addNode('FR1', hx, botRailY, hz).addNode('FL1', -hx, botRailY, hz);
  fm.addNode('BL2', -hx, topY, -hz).addNode('BR2', hx, topY, -hz).addNode('FR2', hx, topY, hz).addNode('FL2', -hx, topY, hz);
  fm.addMaterial(matId, matId);
  if (hasSeparatePostMat) fm.addMaterial(postMatId, postMatId);
  fm.addSection(postSecId, postSecId);
  if (slatSecId !== postSecId) fm.addSection(slatSecId, slatSecId);
  if (topRailSecId !== postSecId && topRailSecId !== slatSecId) fm.addSection(topRailSecId, topRailSecId);
  fm.addMember('P1a', 'BL0', 'BL1', postMatId, postSecId).addMember('P1b', 'BL1', 'BL2', postMatId, postSecId);
  fm.addMember('P2a', 'BR0', 'BR1', postMatId, postSecId).addMember('P2b', 'BR1', 'BR2', postMatId, postSecId);
  fm.addMember('P3a', 'FR0', 'FR1', postMatId, postSecId).addMember('P3b', 'FR1', 'FR2', postMatId, postSecId);
  fm.addMember('P4a', 'FL0', 'FL1', postMatId, postSecId).addMember('P4b', 'FL1', 'FL2', postMatId, postSecId);
  fm.addMember('DB', 'BL1', 'BR1', matId, slatSecId).addMember('DF', 'FL1', 'FR1', matId, slatSecId);
  fm.addMember('DL', 'BL1', 'FL1', matId, slatSecId).addMember('DR', 'BR1', 'FR1', matId, slatSecId);
  fm.addMember('TB', 'BL2', 'BR2', matId, topRailSecId).addMember('TF', 'FL2', 'FR2', matId, topRailSecId);
  fm.addMember('TL', 'BL2', 'FL2', matId, topRailSecId).addMember('TR', 'BR2', 'FR2', matId, topRailSecId);
  const wSoil = -(soilWeightN * 0.5) / Math.max(100, 2 * hx);
  const wLat = 0.45 * 1350e-9 * 9.81 * (soilH * soilH * 0.5);
  fm.addMemberDistLoad('DB', 'FY', wSoil, wSoil, 0, null, 'Soil');
  fm.addMemberDistLoad('DF', 'FY', wSoil, wSoil, 0, null, 'Soil');
  fm.addMemberDistLoad('DB', 'FZ', -wLat, -wLat, 0, null, 'Soil');
  fm.addMemberDistLoad('DF', 'FZ', wLat, wLat, 0, null, 'Soil');

  asm.withFrame(fm, { Soil: 1.4 }, 9);
  const plJoints = Array.isArray(raw.joints) ? raw.joints : [
    { label: 'rail_post_DF', type: 'bolt', member: 'DF', end: 'i', diaMm: 4.83, count: 2, shearPlanes: 1, fUb: 515, threadsInShear: true, plateThickMm: slatT, plateFu: cedar.fy * 1.4, spacingMm: 80 },
    { label: 'rail_post_DB', type: 'bolt', member: 'DB', end: 'i', diaMm: 4.83, count: 2, shearPlanes: 1, fUb: 515, threadsInShear: true, plateThickMm: slatT, plateFu: cedar.fy * 1.4, spacingMm: 80 },
  ];
  asm.withJoints(plJoints);
  const report = asm.verify('wood', {
    minSafetyFactor: minSF,
    minBucklingSF: raw.minBucklingSF ?? minSF,
    minJointSF: raw.minJointSF ?? 1.0,
    checkInterference: true,
  });
  if (hasExplicitH && reqInterior !== null && Math.abs(cavityDepthMm - reqInterior) > 1.0) {
    appendReportDiagnostic(report, 'GEOM_DESIGN_CLEARANCE', {
      target: 'interiorDepth',
      actual: Number(cavityDepthMm.toFixed(1)),
      expected: Number(reqInterior.toFixed(1)),
      message: `Explicit height (${H.toFixed(1)} mm) yields cavity depth ${cavityDepthMm.toFixed(1)} mm instead of requested interiorDepth (${reqInterior.toFixed(1)} mm).`,
      fix: 'Omit height when passing interiorDepth so overall height auto-sizes from floorTopY + interiorDepth.',
    });
  }
  if (soilOverflows) {
    appendReportDiagnostic(report, 'GEOM_DESIGN_CLEARANCE', {
      severity: 'blocker',
      target: 'soilDepth',
      actual: Number(soilH.toFixed(1)),
      expected: `<= ${cavityDepthMm.toFixed(1)} mm`,
      message: `Requested soilDepth (${soilH.toFixed(1)} mm) exceeds planting cavity depth (${cavityDepthMm.toFixed(1)} mm).`,
      fix: 'Pass interiorDepth, set legClearance: 0, or increase height so the planting cavity contains soilDepth.',
    });
    report.ok = false;
  }
  const topOpeningW = hasCap ? Math.max(0, W + 28 - 2 * capW) : interiorW;
  if (hasCap && (topOpeningW < Math.min(150, interiorW * 0.65) || topOpeningW < interiorW * 0.5)) {
    const narrowerCaps = ['lumber_2x4', 'lumber_1x4', 'lumber_2x2', 'lumber_1x2'].filter((id) => {
      const sec = Catalog.sections[id];
      return id !== capSecId && sec && Math.max(sec.b, sec.h) < capW - 1;
    });
    const switchTxt = narrowerCaps.length > 0
      ? `Switch capSection to a narrower profile (${narrowerCaps.map((id) => `"${id}"`).join(' or ')}), `
      : '';
    appendReportDiagnostic(report, 'GEOM_DESIGN_CLEARANCE', {
      severity: topOpeningW <= 0 ? 'blocker' : 'warning',
      target: 'capSection',
      actual: Number(topOpeningW.toFixed(1)),
      expected: `>= ${Math.round(Math.min(150, interiorW * 0.65))} mm opening`,
      message: `Top cap "${capSecId}" (${capW.toFixed(1)} mm wide) leaves only ${topOpeningW.toFixed(1)} mm (${Math.round((topOpeningW / interiorW) * 100)}% of interior width) clear planting opening.`,
      fix: `${switchTxt}pass capSection: "none", or increase planter width for practical planting access.`,
    });
    if (topOpeningW <= 0) report.ok = false;
  }
  if (drainSideVoidMm > 28) {
    appendReportDiagnostic(report, 'GEOM_DESIGN_CLEARANCE', {
      target: 'drainSection',
      actual: Number(drainSideVoidMm.toFixed(1)),
      expected: '<= 28 mm side strip',
      message: `Drainage slats leave ${drainSideVoidMm.toFixed(1)} mm open side strips along each long wall — soil may sag through liner.`,
      fix: 'Use a narrower drainSection (e.g. "lumber_1x2" or "lumber_1x4"), adjust planter width, or change postSection so multiple drainage slats cover the floor.',
    });
  }
  const plCutOpts = {
    ...(endTrim > 0 ? { endTrim } : {}),
    ...(endTrimBySection ? { endTrimBySection } : {}),
  };
  const plCuts = _bdOptimizeCutListsBySection(forge, cuts, stockLen, kerf, null, plCutOpts);
  report.cutListsBySection = plCuts.cutListsBySection;
  report.cutList = plCuts.cutList;
  const woodMassKg = hasSeparatePostMat
    ? report.exportParts.reduce((acc, s) => {
        const isPost = typeof s.name === 'string' && s.name.startsWith('post_');
        const rho = isPost ? (postMat.rho || 0.59e-6) : (cedar.rho || 0.37e-6);
        return acc + s.validate().volumeMm3 * rho;
      }, 0)
    : report.exportParts.reduce((acc, s) => acc + s.validate().volumeMm3, 0) * (cedar.rho || 3.7e-7);
  report.metrics.sticksNeeded = plCuts.cutList.sticksUsed;
  report.metrics.stockLenMm = _bdRound(stockLen, 1);
  report.metrics.cutWastePct = _bdRound(plCuts.cutList.wastePct, 2);
  report.metrics.interiorDepthMm = _bdRound(cavityDepthMm, 1);
  report.metrics.soilDepthMm = _bdRound(soilH, 1);
  report.metrics.floorTopYMm = _bdRound(floorTopY, 1);
  report.metrics.legClearanceMm = _bdRound(legClearance, 1);
  report.metrics.topOpeningWidthMm = _bdRound(topOpeningW, 1);
  report.metrics.drainSideVoidMm = _bdRound(drainSideVoidMm, 1);
  report.metrics.soilVolumeLiters = _bdRound(soilVolLiters, 1);
  report.metrics.wetSoilWeightKg = _bdRound(soilMassKg, 1);
  report.metrics.woodWeightKg = _bdRound(woodMassKg, 1);
  report.metrics.totalLoadedWeightKg = _bdRound(woodMassKg + soilMassKg, 1);
  if (hasSeparatePostMat) report.metrics.postMaterial = postMatId;
  if (Math.abs(stockLen - 2438) <= 10) {
    report.metrics.boards8ftNeeded = plCuts.cutList.sticksUsed;
  }
  const slatRipped = sh < slatH - 0.5;
  if (slatRipped) report.metrics.slatRipHeightMm = _bdRound(sh, 1);
  const drainRipped = actualDrainW < drainW - 0.5;
  if (drainRipped) report.metrics.drainRipWidthMm = _bdRound(actualDrainW, 1);
  const maxEmbedMm = slatT + (isRectPost ? Math.min(postX, postZ) : postWide);
  const screwLenIn = maxEmbedMm < 36 ? '1-1/4"' : (maxEmbedMm < 52 ? '1-5/8"' : (slatT >= 30 ? '3"' : '2.5"'));
  const plLumberBom = Object.entries(plCuts.cutListsBySection).map(([secId, cl]) => {
    const ripParts = [];
    if (secId === slatSecId && slatRipped) ripParts.push(`rip slats from ${slatH.toFixed(1)} to ${sh.toFixed(1)} mm`);
    if (secId === drainSecId && drainRipped) ripParts.push(`rip drain slats from ${drainW.toFixed(1)} to ${actualDrainW.toFixed(1)} mm`);
    const ripNote = ripParts.length ? `; ${ripParts.join('; ')}` : '';
    const secMatLabel = (hasSeparatePostMat && secId === postSecId)
      ? (postSecId === slatSecId || postSecId === capSecId || postSecId === drainSecId
          ? `${postMat.name} (posts) + ${cedar.name}`
          : postMat.name)
      : cedar.name;
    return {
      item: `${secMatLabel} — ${secId} (${Math.round(stockLen)} mm stock)`,
      qty: `${cl.sticksUsed} board(s)`,
      note: `${cl.wastePct.toFixed(1)}% waste @ ${kerf} mm kerf${ripNote}`,
    };
  });
  report.bom = [
    ...plLumberBom,
    { item: `#10 × ${screwLenIn} Stainless Deck Screws`, qty: `${slatRows * 16 + nDeck * 4 + 8}`, note: 'Cedar-safe 304/316 SS (incl. floor cleats)' },
    { item: 'Landscape Fabric Liner', qty: `${(((L * W) + 2 * (L + W) * soilH) / 1e6).toFixed(2)} m²`, note: 'Breathable soil liner' },
    { item: 'Potting Soil Mix', qty: `${soilVolLiters.toFixed(0)} L`, note: `~${soilMassKg.toFixed(0)} kg wet` },
  ];

  const normSpec = {
    kind: 'planter',
    title,
    length: _bdRound(L, 1),
    width: _bdRound(W, 1),
    ...(reqInterior !== null && !hasExplicitH ? { interiorDepth: _bdRound(reqInterior, 1) } : { height: _bdRound(H, 1) }),
    ...(reqSoilH !== null ? { soilDepth: _bdRound(soilH, 1) } : {}),
    legClearance: _bdRound(legClearance, 1),
    material: matId,
    ...(hasSeparatePostMat ? { postMaterial: postMatId } : {}),
    postSection: postSecId,
    slatSection: slatSecId,
    ...(hasSlatGap ? { slatGap: _bdRound(reveal, 2) } : {}),
    capSection: capSecId,
    ...(capJoinery !== 'miter' ? { capJoinery } : {}),
    ...(drainSecId !== 'lumber_1x4' ? { drainSection: drainSecId } : {}),
    stockLen: _bdRound(stockLen, 1),
    kerf: _bdRound(kerf, 3),
    ...(endTrim > 0 ? { endTrim: _bdRound(endTrim, 3) } : {}),
    ...(endTrimBySection ? { endTrimBySection: _bdClone(endTrimBySection) } : {}),
    ...(raw.joints !== undefined ? { joints: raw.joints } : {}),
    minSafetyFactor: minSF,
    ...(raw.minBucklingSF !== undefined ? { minBucklingSF: raw.minBucklingSF } : {}),
    ...(raw.minJointSF !== undefined ? { minJointSF: raw.minJointSF } : {}),
  };
  return _bdAttachHelpers(report, normSpec);
}

function _bdBuildFountain(forge, raw) {
  const { CrossSection, Solid, Catalog } = forge;
  const R = _bdPosLen(raw.basinRadius, 'basinRadius', 210);
  const H = _bdPosLen(raw.basinHeight, 'basinHeight', 175);
  const tw = _bdPosLen(raw.wallThick, 'wallThick', 28, { maxMm: 5000 });
  const draftDeg = parseAngleDeg(raw.draftDeg, 6);
  const draftRad = (draftDeg * Math.PI) / 180;
  const hasPedH = raw.pedestalHeight !== undefined && raw.pedestalHeight !== null && raw.pedestalHeight !== '';
  const hasPedBotR = raw.pedestalBottomRadius !== undefined && raw.pedestalBottomRadius !== null && raw.pedestalBottomRadius !== '';
  const hasPedTopR = raw.pedestalTopRadius !== undefined && raw.pedestalTopRadius !== null && raw.pedestalTopRadius !== '';
  const isElevatedPed = String(raw.pedestalMode || '').toLowerCase() === 'elevated' || hasPedH;
  const includePedestal = raw.includePedestal !== false;
  const includeMold = raw.includeMold !== false;
  const moldMode = String(raw.moldMode || 'revolve').toLowerCase() === 'boolean' ? 'boolean' : 'revolve';
  const moldGap = Math.max(0, _bdNumLen(raw.moldGap, 70));
  const title = raw.title || 'Cement Fountain + Mold';

  const concrete = Catalog.materials.concrete_4000;
  const moldMat = Catalog.materials.silicone_mold;
  const effDraftRad = draftRad > 0 ? Math.atan(Math.tan(draftRad) / Math.cos(Math.PI / 40)) + 1e-4 : 0;
  const flare = Math.tan(effDraftRad) * H;
  const rBase = R;
  const rTop = Math.max(tw + 28, R - flare);
  const inH = Math.max(10, H - (tw + 12));
  const rInBot = Math.max(24, rTop - tw - Math.tan(effDraftRad) * inH);

  let pedH = 0;
  let rPedBot = 0;
  let rPedTop = 0;
  const asm = forge.assembly(title);
  let concreteLiters = 0;

  if (isElevatedPed) {
    pedH = Math.max(40, _bdNumLen(raw.pedestalHeight, Math.max(250, H * 2)));
    const defaultBotR = Math.max(90, Math.min(rBase * 0.9, R * 0.72));
    if (hasPedBotR && hasPedTopR) {
      rPedBot = Math.max(24, _bdNumLen(raw.pedestalBottomRadius, defaultBotR));
      rPedTop = Math.max(24, _bdNumLen(raw.pedestalTopRadius, Math.max(45, rPedBot - Math.tan(effDraftRad) * pedH)));
    } else if (hasPedTopR) {
      rPedTop = Math.max(24, _bdNumLen(raw.pedestalTopRadius, Math.max(45, defaultBotR - Math.tan(effDraftRad) * pedH)));
      rPedBot = Math.max(rPedTop, rPedTop + Math.tan(effDraftRad) * pedH);
    } else {
      rPedBot = Math.max(24, _bdNumLen(raw.pedestalBottomRadius, defaultBotR));
      rPedTop = Math.max(24, rPedBot - Math.tan(effDraftRad) * pedH);
    }
    const elevPedProfile = [
      [0, 0], [rPedBot, 0], [rPedTop, pedH], [0, pedH],
    ];
    const elevPed = CrossSection.from(elevPedProfile).revolve(48, 360).withMeta({
      name: 'fountain_pedestal_base', color: [0.64, 0.63, 0.59], roughness: 0.88, metalness: 0.0, material: concrete.name,
    });
    asm.add(elevPed);
    concreteLiters += elevPed.validate().volumeLiters;
  }

  const basinY = isElevatedPed ? pedH : 0;
  const basinProfile = [
    [0, 0], [rBase, 0], [rTop, H], [rTop - tw, H], [rInBot, tw + 12], [0, tw + 12],
  ];
  let basin = CrossSection.from(basinProfile).revolve(48, 360).withMeta({
    name: 'cast_concrete_basin', color: concrete.color, roughness: 0.9, metalness: 0.0, material: concrete.name,
  });
  if (basinY > 0) basin = basin.translate(0, basinY, 0);

  asm.add(basin);
  concreteLiters += basin.validate().volumeLiters;

  if (!isElevatedPed && includePedestal) {
    const pedTopY = H * 1.46;
    const pedBotY = tw + 10;
    const tierPedH = Math.max(20, pedTopY - pedBotY);
    const rPedBase = Math.max(36, Math.min(rInBot - 10, R * 0.38));
    const rTierPedTop = Math.max(22, rPedBase - Math.tan(effDraftRad) * tierPedH);
    const cupBotY = H * 1.24;
    const cupH = Math.max(8, pedTopY - cupBotY);
    const rCupBot = Math.max(8, (rTierPedTop - 10) - Math.tan(effDraftRad) * cupH);
    const pedProfile = [
      [0, pedBotY], [rPedBase, pedBotY], [rTierPedTop, pedTopY], [rTierPedTop - 10, pedTopY], [rCupBot, cupBotY], [0, cupBotY],
    ];
    const ped = CrossSection.from(pedProfile).revolve(40, 360).withMeta({
      name: 'fountain_pedestal_tier', color: [0.64, 0.63, 0.59], roughness: 0.86, metalness: 0.0, material: concrete.name,
    });
    asm.add(ped);
    concreteLiters += ped.validate().volumeLiters;
  }

  const floorTopY = tw + 12;
  const cavityDepthMm = Math.max(0, H - floorTopY);
  const waterR = Math.max(20, rTop - tw - 14);
  if (cavityDepthMm >= 12) {
    const waterY = basinY + Math.max(floorTopY + 1, H - Math.min(22, Math.max(6, cavityDepthMm * 0.3)));
    asm.add(Solid.cylinder(4, waterR, waterR, 40, false, {
      name: 'water_surface', color: [0.16, 0.58, 0.72], roughness: 0.08, metalness: 0.15, material: 'Water',
    }).translate(0, waterY, 0), { exportable: false, dfm: false });
  }

  let moldHalfLiters = 0;
  if (includeMold) {
    let moldLeft;
    let moldRight;
    const leftPull = moldMode === 'boolean' ? [-1, 0, 0] : [0, 0, -1];
    const rightPull = moldMode === 'boolean' ? [1, 0, 0] : [0, 0, 1];
    if (moldMode === 'boolean') {
      const flaskR = rBase + 24;
      const flask = Solid.cylinder(H, flaskR, flaskR, 48, false);
      // Extend outerHull past Y=0/H to eliminate coplanar cap slivers when subtracting from flask.
      const extY = 2.0;
      const slope = H > 1e-6 ? (rBase - rTop) / H : 0;
      const rBotExt = rBase + slope * extY;
      const rTopExt = Math.max(4, rTop - slope * extY);
      const outerHull = CrossSection.from([
        [0, -extY], [rBotExt, -extY], [rTopExt, H + extY], [0, H + extY],
      ]).revolve(48, 360);
      const cavityShell = flask.subtract(outerHull);
      const halfSpan = flaskR * 2.6;
      const halfDepth = flaskR * 1.3;
      const leftBox = Solid.box(halfDepth, H + 4, halfSpan, true).translate(-halfDepth * 0.5 - 0.5, H * 0.5, 0);
      const rightBox = Solid.box(halfDepth, H + 4, halfSpan, true).translate(halfDepth * 0.5 + 0.5, H * 0.5, 0);
      moldLeft = cavityShell.intersect(leftBox).translate(-moldGap, basinY, 0).withMeta({
        name: 'mold_half_left', color: moldMat.color, roughness: 0.45, metalness: 0.04, material: 'Mold Shell', pullAxis: leftPull,
      });
      moldRight = cavityShell.intersect(rightBox).translate(moldGap, basinY, 0).withMeta({
        name: 'mold_half_right', color: [0.95, 0.56, 0.24], roughness: 0.45, metalness: 0.04, material: 'Mold Shell', pullAxis: rightPull,
      });
    } else {
      const moldWall = 18;
      const moldProf = [
        [rBase, 0], [rBase + moldWall + 22, 0], [rTop + moldWall + 24, H], [rTop, H],
      ];
      moldLeft = CrossSection.from(moldProf).revolve(28, 174).rotateY(3).translate(0, basinY, -moldGap).withMeta({
        name: 'mold_half_left', color: moldMat.color, roughness: 0.45, metalness: 0.04, material: 'Mold Shell', pullAxis: leftPull,
      });
      moldRight = CrossSection.from(moldProf).revolve(28, 174).rotateY(183).translate(0, basinY, moldGap).withMeta({
        name: 'mold_half_right', color: [0.95, 0.56, 0.24], roughness: 0.45, metalness: 0.04, material: 'Mold Shell', pullAxis: rightPull,
      });
    }
    moldHalfLiters = moldLeft.validate().volumeLiters;
    // Lateral split-mold halves release along ±X (boolean) or ±Z (revolve) rather than vertical +Y pull axis.
    asm.add(moldLeft, { allowFloating: moldGap > 0 || basinY > 0, dfm: false, pullAxis: leftPull });
    asm.add(moldRight, { allowFloating: moldGap > 0 || basinY > 0, dfm: false, pullAxis: rightPull });
  }

  const curedKg = concreteLiters * 2.35;
  const bags60lb = Math.ceil(curedKg / 27.2);
  asm.withBom([
    { item: '4000 psi Concrete Mix (60 lb bags)', qty: `${bags60lb}`, note: `${concreteLiters.toFixed(1)} L / ${curedKg.toFixed(1)} kg cured` },
    ...(includeMold ? [{ item: moldMode === 'boolean' ? 'Mold Shell (2 halves, 3D boolean cavity)' : 'Mold Shell (2 halves, 174° each / 6° parting gap)', qty: '1 set', note: `${draftDeg.toFixed(1)}° release draft` }] : []),
    ...(!isElevatedPed && includePedestal ? [{ item: 'Submersible Fountain Pump (180 GPH)', qty: '1', note: 'Ø24 mm center conduit' }] : []),
    { item: 'Silicone Mold Release Spray', qty: '1 can', note: 'Apply 2 coats before pour' },
  ]);

  const minDraftDeg = Math.max(0.5, parseAngleDeg(raw.minDraftDeg, 3.0));
  const report = asm.verify('cast_cement', { minDraftDeg });
  if (draftDeg < minDraftDeg) {
    appendReportDiagnostic(report, 'DFM_SHALLOW_DRAFT', {
      severity: 'blocker',
      target: 'draftDeg',
      actual: Number(draftDeg.toFixed(1)),
      expected: `>= ${minDraftDeg.toFixed(1)} deg`,
      message: `Draft angle ${draftDeg.toFixed(1)}° < ${minDraftDeg.toFixed(1)}° risks concrete demolding tear-out.`,
      fix: `Increase draftDeg to >= ${minDraftDeg.toFixed(1)}° (typically 5–8° for sand/concrete casting).`,
    });
    report.ok = false;
  }
  if (cavityDepthMm < 18) {
    appendReportDiagnostic(report, 'GEOM_DESIGN_CLEARANCE', {
      severity: cavityDepthMm < 12 ? 'blocker' : 'warning',
      target: 'cavityDepthMm',
      actual: Number(cavityDepthMm.toFixed(1)),
      expected: '>= 18 mm',
      message: `Basin cavity depth (${cavityDepthMm.toFixed(1)} mm = basinHeight ${H.toFixed(1)} - floor ${floorTopY.toFixed(1)}) is too shallow to hold water cleanly.`,
      fix: 'Increase basinHeight or reduce wallThick so basinHeight - (wallThick + 12) >= 20 mm.',
    });
    if (cavityDepthMm < 12) report.ok = false;
  }
  report.metrics.basinRadiusMm = _bdRound(R, 1);
  report.metrics.basinHeightMm = _bdRound(H, 1);
  report.metrics.wallThickMm = _bdRound(tw, 1);
  report.metrics.cavityDepthMm = _bdRound(cavityDepthMm, 1);
  report.metrics.basinDiameterMm = _bdRound(R * 2, 0);
  report.metrics.totalHeightMm = _bdRound(isElevatedPed ? (pedH + H) : (includePedestal ? H * 1.46 : H), 0);
  if (isElevatedPed) {
    report.metrics.pedestalMode = 'elevated';
    report.metrics.pedestalHeightMm = _bdRound(pedH, 1);
    report.metrics.pedestalBottomRadiusMm = _bdRound(rPedBot, 1);
    report.metrics.pedestalTopRadiusMm = _bdRound(rPedTop, 1);
  }
  report.metrics.concreteLiters = _bdRound(concreteLiters, 2);
  report.metrics.curedWeightKg = _bdRound(curedKg, 1);
  report.metrics.moldHalfLiters = _bdRound(moldHalfLiters, 2);
  report.metrics.premix60lbBags = bags60lb;
  report.metrics.appliedDraftDeg = _bdRound(draftDeg, 1);
  report.metrics.moldMode = moldMode;

  const normSpec = {
    kind: 'fountain',
    title,
    basinRadius: _bdRound(R, 1),
    basinHeight: _bdRound(H, 1),
    wallThick: _bdRound(tw, 1),
    draftDeg: _bdRound(draftDeg, 1),
    ...(raw.minDraftDeg !== undefined ? { minDraftDeg: _bdRound(minDraftDeg, 1) } : {}),
    includePedestal,
    ...(isElevatedPed || raw.pedestalMode !== undefined ? { pedestalMode: isElevatedPed ? 'elevated' : 'base' } : {}),
    ...(isElevatedPed ? {
      pedestalHeight: _bdRound(pedH, 1),
      pedestalBottomRadius: _bdRound(rPedBot, 1),
      pedestalTopRadius: _bdRound(rPedTop, 1),
    } : {}),
    includeMold,
    moldMode,
    moldGap: _bdRound(moldGap, 1),
  };
  return _bdAttachHelpers(report, normSpec);
}

function _bdSupportBools(sup) {
  if (Array.isArray(sup)) return sup.map(Boolean);
  const k = String(sup || 'pinned').toLowerCase();
  if (k === 'fixed') return [true, true, true, true, true, true];
  if (k === 'roller_y') return [false, true, false, false, false, false];
  if (k === 'roller_yz') return [false, true, true, false, false, false];
  return [true, true, true, false, false, false];
}

const _BD_WOOD_MATERIALS = new Set(['douglas_fir', 'cedar_western_red', 'baltic_birch_ply', 'pressure_treated', 'spf_pine', 'white_oak', 'maple_hard', 'mdf']);

function _bdBuildCustomSection(Catalog, obj, label) {
  if (!_bdIsPlainObj(obj)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Invalid custom section ${label}: expected { b, h, t? }.`, { target: label });
  }
  if (Number.isFinite(obj.a) && obj.a > 0 && Number.isFinite(obj.iy) && Number.isFinite(obj.iz) && Number.isFinite(obj.j)) {
    return {
      ...obj,
      name: obj.name || `Custom ${label}`,
      b: Number(obj.b ?? 0),
      h: Number(obj.h ?? 0),
      t: Number(obj.t ?? 0),
    };
  }
  const b = _bdNumLen(obj.b ?? obj.width ?? obj.w, NaN);
  const h = _bdNumLen(obj.h ?? obj.height ?? obj.d, NaN);
  const rawT = obj.t ?? obj.thickness;
  const t = rawT !== undefined && rawT !== null && rawT !== '' ? _bdNumLen(rawT, 0) : 0;
  if (!(Number.isFinite(b) && b > 0 && Number.isFinite(h) && h > 0)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Invalid custom section ${label}: requires positive "b" and "h" (got b=${obj.b}, h=${obj.h}).`, { target: label });
  }
  if (!(Number.isFinite(t) && t >= 0)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Invalid custom section ${label}: wall thickness "t" must be >= 0 (got ${obj.t}).`, { target: label });
  }
  if (t > 0 && (2 * t >= b || 2 * t >= h)) {
    throw new ForgeError('INPUT_INVALID_PARAM', `Invalid hollow custom section ${label}: 2*t (${2 * t}) must be < min(b, h) (${Math.min(b, h)}).`, { target: label });
  }
  return Catalog.sections.customRect(b, h, t);
}

function _bdPopulateFrameModel(forge, fm, cfg) {
  const { Catalog } = forge;
  const defMatId = cfg.material || 'steel_a500b';
  const combo = cfg.combo && typeof cfg.combo === 'object' ? { ...cfg.combo } : { Default: 1.0 };

  const nodeCoords = {};
  let minNX = Infinity, minNY = Infinity, minNZ = Infinity;
  let maxNX = -Infinity, maxNY = -Infinity, maxNZ = -Infinity;
  for (const [id, pt] of Object.entries(cfg.nodes || {})) {
    const c = [_bdNumLen(pt[0], 0), _bdNumLen(pt[1], 0), _bdNumLen(pt[2], 0)];
    nodeCoords[id] = c;
    fm.addNode(id, c[0], c[1], c[2]);
    if (c[0] < minNX) minNX = c[0]; if (c[0] > maxNX) maxNX = c[0];
    if (c[1] < minNY) minNY = c[1]; if (c[1] > maxNY) maxNY = c[1];
    if (c[2] < minNZ) minNZ = c[2]; if (c[2] > maxNZ) maxNZ = c[2];
  }
  for (const [id, sup] of Object.entries(cfg.supports || {})) {
    const s = _bdSupportBools(sup);
    fm.defSupport(id, s[0], s[1], s[2], s[3], s[4], s[5]);
  }

  const resolvedSections = new Map();
  const addedSecKeys = new Set();
  const registerSection = (key, secObj) => {
    resolvedSections.set(key, secObj);
    if (!addedSecKeys.has(key)) {
      fm.addSection(key, secObj);
      addedSecKeys.add(key);
    }
  };
  if (_bdIsPlainObj(cfg.sections)) {
    for (const [secKey, secDef] of Object.entries(cfg.sections)) {
      const secObj = typeof secDef === 'string'
        ? Catalog.sections[secDef]
        : _bdBuildCustomSection(Catalog, secDef, `"${secKey}"`);
      if (!secObj || typeof secObj !== 'object') {
        fm.addSection(secKey, secDef);
      } else {
        registerSection(secKey, secObj);
      }
    }
  }
  const resolveSecKey = (secInput, label) => {
    if (secInput === undefined || secInput === null || secInput === '') return null;
    if (_bdIsPlainObj(secInput)) {
      const secObj = _bdBuildCustomSection(Catalog, secInput, label);
      const key = secObj.name;
      registerSection(key, secObj);
      return key;
    }
    const key = String(secInput);
    if (!resolvedSections.has(key)) {
      if (key !== 'customRect' && Catalog.sections[key]) {
        registerSection(key, Catalog.sections[key]);
      } else if (!addedSecKeys.has(key)) {
        fm.addSection(key, key);
        addedSecKeys.add(key);
      }
    }
    return key;
  };

  const defSecId = resolveSecKey(cfg.section, 'default "section"') || resolveSecKey('rhs_2x3x0120', 'default "section"');

  const matIds = new Set([defMatId]);
  const members = Array.isArray(cfg.members) ? cfg.members : [];
  for (const m of members) {
    if (m.material) matIds.add(m.material);
  }
  for (const id of matIds) fm.addMaterial(id, id);

  const memberSecKeys = [];
  let maxMemberLen = 0;
  for (const m of members) {
    const matKey = m.material || defMatId;
    const secKey = resolveSecKey(m.section, `on member "${m.name}"`) || defSecId;
    memberSecKeys.push(secKey);
    const mat = Catalog.materials[matKey] || Catalog.materials.steel_a500b;
    const sec = resolvedSections.get(secKey) || Catalog.sections[secKey] || Catalog.sections.rhs_2x3x0120;
    const pA = nodeCoords[m.ni];
    const pB = nodeCoords[m.nj];
    if (!pA || !pB) throw new ForgeError('INPUT_UNKNOWN_NODE', `Frame member "${m.name}" references unknown node (${m.ni}, ${m.nj}).`, { target: m.name, validOptions: Object.keys(nodeCoords) });
    const rotDeg = parseAngleDeg(m.rotationDeg, 0);
    let effK = 0;
    let effKy = 0;
    let effKz = 0;
    if (_bdIsPlainObj(m.effectiveLengthK)) {
      effK = Number(m.effectiveLengthK.k ?? 0) || 0;
      effKy = Number(m.effectiveLengthK.ky ?? 0) || 0;
      effKz = Number(m.effectiveLengthK.kz ?? 0) || 0;
    } else {
      effK = Number(m.effectiveLengthK ?? 0) || 0;
    }
    if (m.effectiveLengthKy !== undefined && m.effectiveLengthKy !== null) effKy = Number(m.effectiveLengthKy) || 0;
    if (m.effectiveLengthKz !== undefined && m.effectiveLengthKz !== null) effKz = Number(m.effectiveLengthKz) || 0;
    if (effKy > 0 || effKz > 0) {
      fm.addMember(m.name, m.ni, m.nj, matKey, secKey, rotDeg, m.releases || null, effK, effKy, effKz);
    } else {
      fm.addMember(m.name, m.ni, m.nj, matKey, secKey, rotDeg, m.releases || null, effK);
    }
    const len = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
    if (len > maxMemberLen) maxMemberLen = len;
    if (cfg.addSelfWeight) {
      const selfCase = m.caseName || 'Dead';
      if (!combo[selfCase] && cfg.combo === undefined && cfg.combos === undefined) combo[selfCase] = 1.0;
      const wSelf = -sec.a * mat.rho * 9.81;
      fm.addMemberDistLoad(m.name, 'FY', wSelf, wSelf, 0, null, selfCase);
    }
  }

  _bdAssertArray(cfg.loads, 'loads');
  for (const ld of (cfg.loads || [])) {
    const caseName = ld.caseName || 'Default';
    if (!combo[caseName] && cfg.combo === undefined && cfg.combos === undefined) combo[caseName] = 1.0;
    const ldDir = String(ld.dir || '');
    const isMom = /^m[xyz]$/i.test(ldDir);
    if (ld.kind === 'nodal') {
      fm.addNodalLoad(ld.target, ld.dir, isMom ? parseMomentNmm(ld.mag, 0) : parseForceN(ld.mag, 0), caseName);
    } else if (ld.kind === 'memberPoint') {
      fm.addMemberPtLoad(ld.target, ld.dir, isMom ? parseMomentNmm(ld.mag, 0) : parseForceN(ld.mag, 0), _bdNumLen(ld.x, 0), caseName);
    } else if (ld.kind === 'memberDist') {
      const w1 = parseDistributedLoadNPerMm(ld.w1, 0);
      const w2 = ld.w2 !== undefined && ld.w2 !== null ? parseDistributedLoadNPerMm(ld.w2, w1) : w1;
      fm.addMemberDistLoad(ld.target, ld.dir, w1, w2, _bdNumLen(ld.x1, 0), ld.x2 !== undefined && ld.x2 !== null ? _bdNumLen(ld.x2, 0) : null, caseName);
    }
  }

  const refSpanMm = Math.max(
    Number.isFinite(minNX) ? Math.max(maxNX - minNX, maxNY - minNY, maxNZ - minNZ) : 0,
    maxMemberLen,
    100,
  );
  return { nodeCoords, members, memberSecKeys, resolvedSections, defMatId, defSecId, combo, minNX, maxNX, minNY, maxNY, minNZ, maxNZ, maxMemberLen, refSpanMm };
}

function _bdApplyDeflectionCheck(report, cfg, refSpanMm) {
  const hasExplicitMm = cfg.maxDeflectionMm !== undefined && cfg.maxDeflectionMm !== null;
  const hasExplicitRatio = cfg.maxDeflectionRatio !== undefined && cfg.maxDeflectionRatio !== null;
  const hasExplicitDefl = hasExplicitMm || hasExplicitRatio;
  const deflRatio = Math.max(10, Number(cfg.maxDeflectionRatio ?? 180));
  const deflLimitMm = hasExplicitMm ? _bdNumLen(cfg.maxDeflectionMm, refSpanMm / deflRatio) : (refSpanMm / deflRatio);
  if (report.fea?.ok) {
    const actual = report.fea.summary.maxDisp;
    const actualText = formatCompared(actual, deflLimitMm);
    const limitText = formatCompared(deflLimitMm, actual);
    report.metrics.deflectionLimitMm = Number(limitText);
    report.metrics.maxDeflectionMm = Number(actualText);
    if (actual > deflLimitMm) {
      const severeExceed = !hasExplicitDefl && actual > deflLimitMm * 3;
      const isBlocker = hasExplicitDefl || severeExceed;
      appendReportDiagnostic(report, 'FEA_DEFLECTION_LIMIT', {
        severity: isBlocker ? 'blocker' : 'warning',
        actual,
        expected: `<= ${limitText} mm`,
        message: `Max deflection ${actualText} mm exceeds ${hasExplicitMm ? 'limit' : `L/${deflRatio} serviceability guideline`} (${limitText} mm, span ${Math.round(refSpanMm)} mm)${severeExceed ? ` by >3× (${(actual / deflLimitMm).toFixed(1)}×)` : ''}.`,
        fix: 'Increase bending stiffness (deeper section, add knee braces/guys, or shorten cantilever span) to reduce deflection.',
      });
      if (isBlocker) report.ok = false;
    }
  }
  return { hasExplicitMm, hasExplicitRatio, deflRatio, deflLimitMm };
}

function _bdOrderMemberChain(groupItems) {
  const byNode = new Map();
  for (let i = 0; i < groupItems.length; i++) {
    const it = groupItems[i];
    if (!byNode.has(it.ni)) byNode.set(it.ni, []);
    byNode.get(it.ni).push({ idx: i, end: 'i', other: it.nj });
    if (!byNode.has(it.nj)) byNode.set(it.nj, []);
    byNode.get(it.nj).push({ idx: i, end: 'j', other: it.ni });
  }
  const deg1 = [];
  let validChain = true;
  for (const [nid, edges] of byNode.entries()) {
    if (edges.length > 2) { validChain = false; break; }
    if (edges.length === 1) deg1.push(nid);
  }
  if (!validChain || deg1.length !== 2) {
    return {
      ordered: groupItems,
      miterStart: groupItems[0].miterStart,
      miterEnd: groupItems[groupItems.length - 1].miterEnd,
      connected: false,
    };
  }
  let curNode = deg1.includes(groupItems[0].ni)
    ? groupItems[0].ni
    : (deg1.includes(groupItems[0].nj) ? groupItems[0].nj : deg1[0]);
  const used = new Set();
  const oriented = [];
  while (oriented.length < groupItems.length) {
    const edges = (byNode.get(curNode) || []).filter((e) => !used.has(e.idx));
    if (edges.length === 0) break;
    const step = edges[0];
    used.add(step.idx);
    const it = groupItems[step.idx];
    oriented.push({
      item: it,
      startEnd: step.end,
      endEnd: step.end === 'i' ? 'j' : 'i',
    });
    curNode = step.other;
  }
  if (oriented.length !== groupItems.length) {
    return {
      ordered: groupItems,
      miterStart: groupItems[0].miterStart,
      miterEnd: groupItems[groupItems.length - 1].miterEnd,
      connected: false,
    };
  }
  const first = oriented[0];
  const last = oriented[oriented.length - 1];
  return {
    ordered: oriented.map((o) => o.item),
    miterStart: first.startEnd === 'i' ? first.item.miterStart : first.item.miterEnd,
    miterEnd: last.endEnd === 'i' ? last.item.miterStart : last.item.miterEnd,
    connected: true,
  };
}

function _bdBuildFrame(forge, raw) {
  const { Solid, FrameModel, Catalog } = forge;
  const title = raw.title || 'Structural Frame';
  const stockLen = _bdNumLen(raw.stockLen, 6096);
  const stockLenBySection = _bdIsPlainObj(raw.stockLenBySection) ? raw.stockLenBySection : null;
  const kerf = _bdNumLen(raw.kerf, 3.2);
  const endTrim = Math.max(0, _bdNumLen(raw.endTrim, 0));
  const endTrimBySection = _bdIsPlainObj(raw.endTrimBySection) ? raw.endTrimBySection : null;
  const minSF = Number(raw.minSafetyFactor ?? 1.5);

  const fm = new FrameModel();
  const pop = _bdPopulateFrameModel(forge, fm, raw);
  const { nodeCoords, members, memberSecKeys, resolvedSections, defMatId, defSecId, combo, minNX, maxNX, minNY, maxNY, minNZ, maxNZ, refSpanMm } = pop;
  const allMemberMats = members.length > 0 ? members.map((m) => m.material || defMatId) : [defMatId];
  const frameDomain = raw.domain || (allMemberMats.every((mk) => _BD_WOOD_MATERIALS.has(mk)) ? 'wood_frame' : 'steel_frame');

  const asm = forge.assembly(title);
  const memberRecords = [];
  const mergeWarnings = [];
  let frameMassKg = 0;

  const adjByNode = new Map();
  for (const m of members) {
    const pA = nodeCoords[m.ni];
    const pB = nodeCoords[m.nj];
    if (!pA || !pB) continue;
    const dx = pB[0] - pA[0];
    const dy = pB[1] - pA[1];
    const dz = pB[2] - pA[2];
    const len = Math.hypot(dx, dy, dz);
    if (len <= 1e-6) continue;
    const u = [dx / len, dy / len, dz / len];
    if (!adjByNode.has(m.ni)) adjByNode.set(m.ni, []);
    adjByNode.get(m.ni).push({ name: m.name, u });
    if (!adjByNode.has(m.nj)) adjByNode.set(m.nj, []);
    adjByNode.get(m.nj).push({ name: m.name, u: [-u[0], -u[1], -u[2]] });
  }
  const autoMiterAtNode = (nodeId, uSelf, dx, dy, dz, len) => {
    const maxSelfAxis = Math.max(Math.abs(uSelf[0]), Math.abs(uSelf[1]), Math.abs(uSelf[2]));
    if (maxSelfAxis >= 0.99996) return 0; // axis-aligned (<0.5 deg off X/Y/Z): straight square cut
    const peers = adjByNode.get(nodeId) || [];
    const pickBest = (list) => {
      if (list.length === 0) return null;
      list.sort((a, b) => b.dotAbs - a.dotAbs);
      return list[0];
    };
    const cands = [];
    for (const peer of peers) {
      const dotAbs = Math.abs(uSelf[0] * peer.u[0] + uSelf[1] * peer.u[1] + uSelf[2] * peer.u[2]);
      if (dotAbs <= 0.05 || dotAbs >= 0.999) continue;
      const isOrtho = Math.max(Math.abs(peer.u[0]), Math.abs(peer.u[1]), Math.abs(peer.u[2])) > 0.99;
      const crossY = Math.abs(uSelf[2] * peer.u[0] - uSelf[0] * peer.u[2]);
      const isVertCoplanar = crossY < 0.08;
      const deg = Math.asin(Math.min(1, dotAbs)) * (180 / Math.PI);
      cands.push({ dotAbs, isOrtho, isVertCoplanar, deg });
    }
    const chosen =
      pickBest(cands.filter((c) => c.isOrtho && c.isVertCoplanar && c.deg <= 65)) ||
      pickBest(cands.filter((c) => c.isVertCoplanar && c.deg <= 65)) ||
      pickBest(cands.filter((c) => c.isOrtho && c.deg <= 65)) ||
      pickBest(cands.filter((c) => c.deg <= 65)) ||
      pickBest(cands.filter((c) => c.isOrtho && c.isVertCoplanar)) ||
      pickBest(cands.filter((c) => c.isVertCoplanar)) ||
      pickBest(cands.filter((c) => c.isOrtho)) ||
      pickBest(cands);
    if (chosen) {
      return chosen.deg >= 0.5 ? _bdRound(chosen.deg, 1) : 0;
    }
    if (len > 1e-6) {
      const maxAxisComp = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / len;
      const deg = Math.acos(Math.min(1, Math.max(0, maxAxisComp))) * (180 / Math.PI);
      return deg >= 0.5 ? _bdRound(deg, 1) : 0;
    }
    return 0;
  };

  for (let mi = 0; mi < members.length; mi++) {
    const m = members[mi];
    const matKey = m.material || defMatId;
    const secKey = memberSecKeys[mi] || defSecId;
    const mat = Catalog.materials[matKey] || Catalog.materials.steel_a500b;
    const sec = resolvedSections.get(secKey) || Catalog.sections[secKey] || Catalog.sections.rhs_2x3x0120;
    const pA = nodeCoords[m.ni];
    const pB = nodeCoords[m.nj];
    const rotDeg = parseAngleDeg(m.rotationDeg, 0);
    asm.add(Solid.beamBetween(pA, pB, sec.b, sec.h, sec.t, 0, 0, {
      name: m.name, color: mat.color, roughness: mat.roughness ?? 0.34, metalness: mat.metalness ?? 0.85, material: mat.name,
    }, rotDeg));
    const dx = pB[0] - pA[0];
    const dy = pB[1] - pA[1];
    const dz = pB[2] - pA[2];
    const len = Math.hypot(dx, dy, dz);
    frameMassKg += sec.a * len * mat.rho;
    const uSelf = len > 1e-6 ? [dx / len, dy / len, dz / len] : [1, 0, 0];
    const miterStart = m.miterStart !== undefined && m.miterStart !== null
      ? parseAngleDeg(m.miterStart, 0)
      : autoMiterAtNode(m.ni, uSelf, dx, dy, dz, len);
    const miterEnd = m.miterEnd !== undefined && m.miterEnd !== null
      ? parseAngleDeg(m.miterEnd, 0)
      : autoMiterAtNode(m.nj, [-uSelf[0], -uSelf[1], -uSelf[2]], dx, dy, dz, len);
    memberRecords.push({ name: m.name, ni: m.ni, nj: m.nj, matKey, secKey, len, u: uSelf, miterStart, miterEnd });
  }
  // Pairwise exemptions ONLY for members that share a node (welded/bolted joint overlap).
  for (let i = 0; i < memberRecords.length; i++) {
    for (let j = i + 1; j < memberRecords.length; j++) {
      const a = memberRecords[i];
      const b = memberRecords[j];
      if (a.ni === b.ni || a.ni === b.nj || a.nj === b.ni || a.nj === b.nj) {
        asm.exemptPair(a.name, b.name);
      }
    }
  }

  // Merge explicit continuousGroups and optional collinear degree-2 chains into continuous shop cuts.
  const cuts = [];
  const consumedMembers = new Set();
  const recByName = new Map(memberRecords.map((r) => [r.name, r]));
  const rawGroups = Array.isArray(raw.continuousGroups) ? raw.continuousGroups : [];
  for (let gi = 0; gi < rawGroups.length; gi++) {
    const grp = rawGroups[gi];
    if (!Array.isArray(grp) || grp.length < 2) continue;
    const items = [];
    let validGrp = true;
    for (const mName of grp) {
      const rec = recByName.get(String(mName));
      if (!rec) {
        mergeWarnings.push(`continuousGroups[${gi}] references unknown member "${mName}" — skipped.`);
        validGrp = false;
        break;
      }
      if (consumedMembers.has(rec.name)) {
        mergeWarnings.push(`continuousGroups[${gi}] references member "${mName}" already used in another group — skipped.`);
        validGrp = false;
        break;
      }
      items.push(rec);
    }
    if (!validGrp) continue;
    const sec0 = items[0].secKey;
    const mat0 = items[0].matKey;
    if (!items.every((it) => it.secKey === sec0)) {
      mergeWarnings.push(`continuousGroups[${gi}] mixes incompatible sections (${[...new Set(items.map((it) => it.secKey))].join(', ')}) — kept separate.`);
      continue;
    }
    if (!items.every((it) => it.matKey === mat0)) {
      mergeWarnings.push(`continuousGroups[${gi}] mixes incompatible materials (${[...new Set(items.map((it) => it.matKey))].join(', ')}) — kept separate.`);
      continue;
    }
    const chain = _bdOrderMemberChain(items);
    if (!chain.connected) {
      mergeWarnings.push(`continuousGroups[${gi}] members [${items.map((it) => it.name).join(', ')}] do not form a simple chain; summed lengths with outer end miters.`);
    }
    const joinedLbl = chain.ordered.map((it) => it.name).join('+');
    const lbl = joinedLbl.length <= 48 ? joinedLbl : `${chain.ordered[0].name}..${chain.ordered[chain.ordered.length - 1].name}`;
    const totalLen = chain.ordered.reduce((acc, it) => acc + it.len, 0);
    cuts.push({
      label: lbl,
      length: _bdRound(totalLen, 1),
      miterStart: chain.miterStart,
      miterEnd: chain.miterEnd,
      section: sec0,
      ...(chain.ordered.length > 1 ? { mergedMembers: chain.ordered.map((it) => it.name) } : {}),
    });
    for (const it of chain.ordered) consumedMembers.add(it.name);
  }

  if (raw.mergeCollinearCuts === true) {
    const remaining = memberRecords.filter((r) => !consumedMembers.has(r.name));
    const remByNode = new Map();
    for (const r of remaining) {
      if (!remByNode.has(r.ni)) remByNode.set(r.ni, []);
      remByNode.get(r.ni).push(r);
      if (!remByNode.has(r.nj)) remByNode.set(r.nj, []);
      remByNode.get(r.nj).push(r);
    }
    const globalDeg = (nid) => (adjByNode.get(nid) || []).length;
    const outwardDir = (rec, nid) => (rec.ni === nid ? rec.u : [-rec.u[0], -rec.u[1], -rec.u[2]]);
    const canPair = (a, b, nid) => {
      if (!a || !b || a === b) return false;
      if (globalDeg(nid) !== 2) return false;
      if (a.secKey !== b.secKey || a.matKey !== b.matKey) return false;
      const ua = outwardDir(a, nid);
      const ub = outwardDir(b, nid);
      const dot = ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2];
      return dot < -0.999;
    };
    for (const seed of remaining) {
      if (consumedMembers.has(seed.name)) continue;
      // Only start from an unmerged chain end or walk both ways to collect the full maximal chain.
      const membersInChain = [seed];
      const visited = new Set([seed.name]);
      const extendFrom = (startNode, prevRec, pushFront) => {
        let curNode = startNode;
        let curRec = prevRec;
        for (;;) {
          if (globalDeg(curNode) !== 2) break;
          const peers = (remByNode.get(curNode) || []).filter((r) => !consumedMembers.has(r.name) && !visited.has(r.name));
          if (peers.length !== 1 || !canPair(curRec, peers[0], curNode)) break;
          const nxt = peers[0];
          visited.add(nxt.name);
          if (pushFront) membersInChain.unshift(nxt);
          else membersInChain.push(nxt);
          curNode = nxt.ni === curNode ? nxt.nj : nxt.ni;
          curRec = nxt;
        }
      };
      extendFrom(seed.ni, seed, true);
      extendFrom(seed.nj, seed, false);
      if (membersInChain.length >= 2) {
        const chain = _bdOrderMemberChain(membersInChain);
        const joinedLbl = chain.ordered.map((it) => it.name).join('+');
        const lbl = joinedLbl.length <= 48 ? joinedLbl : `${chain.ordered[0].name}..${chain.ordered[chain.ordered.length - 1].name}`;
        const totalLen = chain.ordered.reduce((acc, it) => acc + it.len, 0);
        cuts.push({
          label: lbl,
          length: _bdRound(totalLen, 1),
          miterStart: chain.miterStart,
          miterEnd: chain.miterEnd,
          section: seed.secKey,
          mergedMembers: chain.ordered.map((it) => it.name),
        });
        for (const it of chain.ordered) consumedMembers.add(it.name);
      }
    }
  }

  for (const r of memberRecords) {
    if (consumedMembers.has(r.name)) continue;
    cuts.push({ label: r.name, length: _bdRound(r.len, 1), miterStart: r.miterStart, miterEnd: r.miterEnd, section: r.secKey });
  }

  const deckSpec = _bdIsPlainObj(raw.deck) ? raw.deck : null;
  let deckMassKg = 0;
  let deckMatName = null;
  let deckThickMm = 0;
  let deckDimsTxt = null;
  let deckSlopeDegApplied = 0;
  if (deckSpec && Number.isFinite(minNX)) {
    const deckThick = Math.max(1, _bdNumLen(deckSpec.thickness, 19.05));
    const deckMatKey = deckSpec.material || 'baltic_birch_ply';
    const deckMat = Catalog.materials[deckMatKey] || Catalog.materials.baltic_birch_ply;
    const rawYRef = deckSpec.yRef !== undefined && deckSpec.yRef !== null ? String(deckSpec.yRef).toLowerCase() : null;
    if (rawYRef !== null && !['centerline', 'bottom', 'top'].includes(rawYRef)) {
      throw new ForgeError('INPUT_INVALID_PARAM', `frame deck.yRef must be "centerline", "bottom", or "top" (got "${deckSpec.yRef}").`, { target: 'deck.yRef', validOptions: ['centerline', 'bottom', 'top'] });
    }
    const xMin = deckSpec.xMin !== undefined && deckSpec.xMin !== null ? _bdNumLen(deckSpec.xMin, minNX) : minNX;
    const xMax = deckSpec.xMax !== undefined && deckSpec.xMax !== null ? _bdNumLen(deckSpec.xMax, maxNX) : maxNX;
    const zMin = deckSpec.zMin !== undefined && deckSpec.zMin !== null ? _bdNumLen(deckSpec.zMin, minNZ) : minNZ;
    const zMax = deckSpec.zMax !== undefined && deckSpec.zMax !== null ? _bdNumLen(deckSpec.zMax, maxNZ) : maxNZ;
    const dx = Math.max(10, xMax - xMin);
    const dz = Math.max(10, zMax - zMin);
    const cx = (xMin + xMax) * 0.5;
    const cz = (zMin + zMax) * 0.5;

    const hasYFB = (deckSpec.yFront !== undefined && deckSpec.yFront !== null) || (deckSpec.yBack !== undefined && deckSpec.yBack !== null);
    const hasYLR = (deckSpec.yLeft !== undefined && deckSpec.yLeft !== null) || (deckSpec.yRight !== undefined && deckSpec.yRight !== null);
    const hasSlopeDeg = deckSpec.slopeDeg !== undefined && deckSpec.slopeDeg !== null;
    const hasPitch = deckSpec.pitch !== undefined && deckSpec.pitch !== null;
    const parsePitchRatio = (pVal) => {
      if (typeof pVal === 'number' && Number.isFinite(pVal)) return pVal;
      if (typeof pVal === 'string') {
        const m = pVal.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/);
        if (m && Number(m[2]) > 0) return Number(m[1]) / Number(m[2]);
        const n = Number(pVal);
        if (Number.isFinite(n)) return n;
      }
      return 0;
    };

    let slopeAxis = null;
    let slopeRad = 0;
    if (hasYFB) {
      slopeAxis = 'z';
      const yBack = _bdNumLen(deckSpec.yBack, maxNY);
      const yFront = _bdNumLen(deckSpec.yFront, maxNY);
      const nodeAtBack = Object.values(nodeCoords).some((c) => Math.abs(c[2] - minNZ) <= 5 && Math.abs(c[1] - yBack) <= 5);
      const nodeAtFront = Object.values(nodeCoords).some((c) => Math.abs(c[2] - maxNZ) <= 5 && Math.abs(c[1] - yFront) <= 5);
      const useFrameSpan = (deckSpec.zMin !== undefined || deckSpec.zMax !== undefined) && nodeAtBack && nodeAtFront && maxNZ - minNZ > 1;
      const zRef0 = useFrameSpan ? minNZ : zMin;
      const zRef1 = useFrameSpan ? maxNZ : zMax;
      slopeRad = Math.atan2(yFront - yBack, Math.max(1e-3, zRef1 - zRef0));
    } else if (hasYLR) {
      slopeAxis = 'x';
      const yLeft = _bdNumLen(deckSpec.yLeft, maxNY);
      const yRight = _bdNumLen(deckSpec.yRight, maxNY);
      const nodeAtLeft = Object.values(nodeCoords).some((c) => Math.abs(c[0] - minNX) <= 5 && Math.abs(c[1] - yLeft) <= 5);
      const nodeAtRight = Object.values(nodeCoords).some((c) => Math.abs(c[0] - maxNX) <= 5 && Math.abs(c[1] - yRight) <= 5);
      const useFrameSpan = (deckSpec.xMin !== undefined || deckSpec.xMax !== undefined) && nodeAtLeft && nodeAtRight && maxNX - minNX > 1;
      const xRef0 = useFrameSpan ? minNX : xMin;
      const xRef1 = useFrameSpan ? maxNX : xMax;
      slopeRad = Math.atan2(yRight - yLeft, Math.max(1e-3, xRef1 - xRef0));
    } else if (hasSlopeDeg || hasPitch) {
      const rawAxis = String(deckSpec.slopeAxis ?? deckSpec.axis ?? '').toLowerCase();
      slopeRad = hasSlopeDeg ? (parseAngleDeg(deckSpec.slopeDeg, 0) * Math.PI) / 180 : Math.atan(parsePitchRatio(deckSpec.pitch));
      if (rawAxis === 'x' || rawAxis === 'z') {
        slopeAxis = rawAxis;
      } else {
        let bestSloped = null;
        for (const m of members) {
          const pA = nodeCoords[m.ni];
          const pB = nodeCoords[m.nj];
          if (!pA || !pB) continue;
          const mdx = pB[0] - pA[0];
          const mdy = pB[1] - pA[1];
          const mdz = pB[2] - pA[2];
          if (Math.abs(mdy) <= 1 || Math.hypot(mdx, mdz) <= 1) continue;
          const topY = Math.max(pA[1], pB[1]);
          if (!bestSloped || topY > bestSloped.topY) bestSloped = { topY, mdx, mdy, mdz };
        }
        if (bestSloped) {
          slopeAxis = Math.abs(bestSloped.mdx) > Math.abs(bestSloped.mdz) ? 'x' : 'z';
        } else {
          slopeAxis = 'z';
        }
      }
    }
    const isSloped = Boolean(slopeAxis && Math.abs(slopeRad) > 1e-4);
    const hasExplicitY = deckSpec.y !== undefined && deckSpec.y !== null;

    let topHalfH = ((resolvedSections.get(defSecId) || Catalog.sections[defSecId])?.h || 0) * 0.5;
    let maxTopHalf = 0;
    for (let mi = 0; mi < members.length; mi++) {
      const m = members[mi];
      const pA = nodeCoords[m.ni];
      const pB = nodeCoords[m.nj];
      if (!pA || !pB) continue;
      const isHorizTop = Math.abs(pA[1] - maxNY) <= 1 && Math.abs(pB[1] - maxNY) <= 1;
      const isSlopedRafter = isSloped && Math.hypot(pB[0] - pA[0], pB[2] - pA[2]) > 1 && Math.max(pA[1], pB[1]) >= maxNY - 1;
      if (isHorizTop || isSlopedRafter) {
        const secKey = memberSecKeys[mi] || defSecId;
        const sec = resolvedSections.get(secKey) || Catalog.sections[secKey] || Catalog.sections.rhs_2x3x0120;
        const rotDeg = parseAngleDeg(m.rotationDeg, 0);
        const effH = Math.abs(Math.abs(rotDeg) - 90) < 1 ? sec.b : sec.h;
        if (effH * 0.5 > maxTopHalf) maxTopHalf = effH * 0.5;
      }
    }
    if (maxTopHalf > 0) topHalfH = maxTopHalf;

    if (isSloped) {
      const cosA = Math.max(0.087, Math.cos(slopeRad));
      const sinA = Math.sin(slopeRad);
      const tanA = sinA / cosA;
      deckSlopeDegApplied = _bdRound((slopeRad * 180) / Math.PI, 2);
      const isZ = slopeAxis === 'z';
      let minClearPerp = topHalfH;
      if (!hasExplicitY && rawYRef === null) {
        for (let mi = 0; mi < members.length; mi++) {
          const m = members[mi];
          const pA = nodeCoords[m.ni];
          const pB = nodeCoords[m.nj];
          if (!pA || !pB) continue;
          const mdx = Math.abs(pB[0] - pA[0]);
          const mdy = Math.abs(pB[1] - pA[1]);
          const mdz = Math.abs(pB[2] - pA[2]);
          if (mdy > 1) continue;
          // Only horizontal members perpendicular to the slope axis have corners poking into the sloped plane.
          const isHorizPerp = isZ ? mdx > mdz : mdz > mdx;
          if (!isHorizPerp) continue;
          const secKey = memberSecKeys[mi] || defSecId;
          const sec = resolvedSections.get(secKey) || Catalog.sections[secKey] || Catalog.sections.rhs_2x3x0120;
          const rotDeg = parseAngleDeg(m.rotationDeg, 0);
          const swapped = Math.abs(Math.abs(rotDeg) - 90) < 1;
          const effH = swapped ? sec.b : sec.h;
          const effB = swapped ? sec.h : sec.b;
          const cornerPerp = (effH * 0.5) * cosA + (effB * 0.5) * Math.abs(sinA);
          if (cornerPerp > minClearPerp) minClearPerp = cornerPerp;
        }
      }
      let yCenterCL;
      let perpOffset = minClearPerp + deckThick * 0.5;
      if (hasExplicitY) {
        yCenterCL = _bdNumLen(deckSpec.y, maxNY);
        perpOffset = rawYRef === 'top' ? -deckThick * 0.5 : (rawYRef === 'bottom' ? deckThick * 0.5 : topHalfH + deckThick * 0.5);
        if (rawYRef === null) perpOffset = deckThick * 0.5;
      } else if (hasYFB) {
        const yBack = _bdNumLen(deckSpec.yBack, maxNY);
        const yFront = _bdNumLen(deckSpec.yFront, maxNY);
        const nodeAtBack = Object.values(nodeCoords).some((c) => Math.abs(c[2] - minNZ) <= 5 && Math.abs(c[1] - yBack) <= 5);
        const nodeAtFront = Object.values(nodeCoords).some((c) => Math.abs(c[2] - maxNZ) <= 5 && Math.abs(c[1] - yFront) <= 5);
        const useFrameSpan = (deckSpec.zMin !== undefined || deckSpec.zMax !== undefined) && nodeAtBack && nodeAtFront && maxNZ - minNZ > 1;
        const zRef0 = useFrameSpan ? minNZ : zMin;
        const zRef1 = useFrameSpan ? maxNZ : zMax;
        yCenterCL = yBack + ((cz - zRef0) / Math.max(1e-3, zRef1 - zRef0)) * (yFront - yBack);
        const backNodeYs = Object.values(nodeCoords).filter((c) => Math.abs(c[2] - zRef0) <= 5).map((c) => c[1]);
        const maxBackNodeY = backNodeYs.length > 0 ? Math.max(...backNodeYs) : -Infinity;
        if (rawYRef === 'top') perpOffset = -deckThick * 0.5;
        else if (rawYRef === 'bottom') perpOffset = deckThick * 0.5;
        else if (Number.isFinite(maxBackNodeY) && yBack >= maxBackNodeY + topHalfH * 0.5) perpOffset = deckThick * 0.5;
      } else if (hasYLR) {
        const yLeft = _bdNumLen(deckSpec.yLeft, maxNY);
        const yRight = _bdNumLen(deckSpec.yRight, maxNY);
        const nodeAtLeft = Object.values(nodeCoords).some((c) => Math.abs(c[0] - minNX) <= 5 && Math.abs(c[1] - yLeft) <= 5);
        const nodeAtRight = Object.values(nodeCoords).some((c) => Math.abs(c[0] - maxNX) <= 5 && Math.abs(c[1] - yRight) <= 5);
        const useFrameSpan = (deckSpec.xMin !== undefined || deckSpec.xMax !== undefined) && nodeAtLeft && nodeAtRight && maxNX - minNX > 1;
        const xRef0 = useFrameSpan ? minNX : xMin;
        const xRef1 = useFrameSpan ? maxNX : xMax;
        yCenterCL = yLeft + ((cx - xRef0) / Math.max(1e-3, xRef1 - xRef0)) * (yRight - yLeft);
        const leftNodeYs = Object.values(nodeCoords).filter((c) => Math.abs(c[0] - xRef0) <= 5).map((c) => c[1]);
        const maxLeftNodeY = leftNodeYs.length > 0 ? Math.max(...leftNodeYs) : -Infinity;
        if (rawYRef === 'top') perpOffset = -deckThick * 0.5;
        else if (rawYRef === 'bottom') perpOffset = deckThick * 0.5;
        else if (Number.isFinite(maxLeftNodeY) && yLeft >= maxLeftNodeY + topHalfH * 0.5) perpOffset = deckThick * 0.5;
      } else {
        const cRef = isZ ? (minNZ + maxNZ) * 0.5 : (minNX + maxNX) * 0.5;
        let maxPlane0 = -Infinity;
        for (const m of members) {
          const pA = nodeCoords[m.ni];
          const pB = nodeCoords[m.nj];
          if (!pA || !pB) continue;
          if (Math.hypot(pB[0] - pA[0], pB[2] - pA[2]) <= 1) continue;
          for (const p of [pA, pB]) {
            const plane0 = p[1] - ((isZ ? p[2] : p[0]) - cRef) * tanA;
            if (plane0 > maxPlane0) maxPlane0 = plane0;
          }
        }
        if (!Number.isFinite(maxPlane0)) maxPlane0 = maxNY;
        yCenterCL = maxPlane0 + ((isZ ? cz : cx) - cRef) * tanA;
        if (rawYRef === 'top') perpOffset = -deckThick * 0.5;
        else if (rawYRef === 'bottom') perpOffset = deckThick * 0.5;
      }
      const slopeDeg = (slopeRad * 180) / Math.PI;
      const sxBox = isZ ? dx : dx / cosA;
      const szBox = isZ ? dz / cosA : dz;
      let solid = Solid.box(sxBox, deckThick, szBox, true, {
        name: 'deck_plate', color: deckMat.color, roughness: deckMat.roughness ?? 0.62, metalness: deckMat.metalness ?? 0.0, material: deckMat.name,
      });
      if (isZ) {
        // rotateX(-slopeDeg) lifts +Z (front) upward in right-handed Y-up coords; normal = (0, cos, -sin).
        solid = solid.rotateX(-slopeDeg).translate(cx, yCenterCL + perpOffset * cosA, cz - perpOffset * sinA);
      } else {
        // rotateZ(+slopeDeg) lifts +X (right) upward in right-handed Y-up coords; normal = (-sin, cos, 0).
        solid = solid.rotateZ(slopeDeg).translate(cx - perpOffset * sinA, yCenterCL + perpOffset * cosA, cz);
      }
      asm.add(solid);
      deckMassKg = sxBox * deckThick * szBox * (deckMat.rho || 0.68e-6);
      deckMatName = deckMat.name;
      deckThickMm = deckThick;
      deckDimsTxt = `${Math.round(sxBox)}×${Math.round(szBox)} mm (${deckSlopeDegApplied}° slope)`;
    } else {
      const refY = hasExplicitY ? _bdNumLen(deckSpec.y, maxNY + topHalfH) : (maxNY + topHalfH);
      const centerY = rawYRef === 'centerline'
        ? refY
        : (rawYRef === 'top' ? refY - deckThick * 0.5 : refY + deckThick * 0.5);
      asm.add(Solid.box(dx, deckThick, dz, true, {
        name: 'deck_plate', color: deckMat.color, roughness: deckMat.roughness ?? 0.62, metalness: deckMat.metalness ?? 0.0, material: deckMat.name,
      }).translate(cx, centerY, cz));
      deckMassKg = dx * deckThick * dz * (deckMat.rho || 0.68e-6);
      deckMatName = deckMat.name;
      deckThickMm = deckThick;
      deckDimsTxt = `${Math.round(dx)}×${Math.round(dz)} mm`;
    }
  }

  asm.withFrame(fm, raw.combos || combo, 11);
  if (Array.isArray(raw.joints) && raw.joints.length > 0) asm.withJoints(raw.joints);
  const report = asm.verify(frameDomain, {
    minSafetyFactor: minSF,
    minBucklingSF: raw.minBucklingSF ?? minSF,
    minJointSF: raw.minJointSF ?? 1.0,
    checkInterference: true,
  });
  for (const mw of mergeWarnings) {
    appendReportDiagnostic(report, 'GEOM_MODIFIER_DEGRADED', { message: mw });
  }
  const { hasExplicitMm, hasExplicitRatio, deflRatio, deflLimitMm } = _bdApplyDeflectionCheck(report, raw, refSpanMm);
  report.metrics.frameMassKg = _bdRound(frameMassKg, 2);
  if (deckSpec && deckMassKg > 0) {
    report.metrics.deckMassKg = _bdRound(deckMassKg, 2);
    report.metrics.totalDryMassKg = _bdRound(frameMassKg + deckMassKg, 2);
    if (deckSlopeDegApplied !== 0) report.metrics.deckSlopeDeg = deckSlopeDegApplied;
  }
  if (cuts.length > 0) {
    const frCutOpts = {
      ...(endTrim > 0 ? { endTrim } : {}),
      ...(endTrimBySection ? { endTrimBySection } : {}),
    };
    const frCuts = _bdOptimizeCutListsBySection(forge, cuts, stockLen, kerf, stockLenBySection, frCutOpts);
    report.cutListsBySection = frCuts.cutListsBySection;
    report.cutList = frCuts.cutList;
    report.cutList.isCenterline = true;
    report.metrics.sticksNeeded = frCuts.cutList.sticksUsed;
    report.metrics.stockLenMm = _bdRound(stockLen, 1);
    report.metrics.cutWastePct = _bdRound(frCuts.cutList.wastePct, 2);
    const secEntries = Object.entries(frCuts.cutListsBySection);
    report.bom = secEntries.map(([secId, cl]) => ({
      item: `${defMatId} — ${secId} (${Math.round(cl.stockLen)} mm stock)`,
      qty: `${cl.sticksUsed} stick(s)`,
      note: `${cl.wastePct.toFixed(1)}% waste @ ${kerf} mm kerf${secEntries.length === 1 ? `, ${frameMassKg.toFixed(1)} kg` : ''}`,
    }));
  }
  if (deckSpec && deckMassKg > 0) {
    report.bom.push({
      item: `${deckMatName} — Deck Plate (${_bdRound(deckThickMm, 1)} mm)`,
      qty: '1 panel',
      note: `${deckDimsTxt}, ${deckMassKg.toFixed(1)} kg`,
    });
  }
  return _bdAttachHelpers(report, {
    ...raw,
    kind: 'frame',
    title,
    material: defMatId,
    section: defSecId,
    ...(endTrim > 0 ? { endTrim: _bdRound(endTrim, 3) } : {}),
    ...(endTrimBySection ? { endTrimBySection: _bdClone(endTrimBySection) } : {}),
    ...(stockLenBySection ? { stockLenBySection } : {}),
    ...(hasExplicitRatio ? { maxDeflectionRatio: deflRatio } : {}),
    ...(hasExplicitMm ? { maxDeflectionMm: deflLimitMm } : {}),
  });
}

const _bdAssemblyPartKeys = new Set([
  'name', 'shape', 'sectionGroup', 'sx', 'sy', 'sz', 'w', 'h', 'd', 'r', 'rBot', 'rTop', 'radius',
  'segs', 'stacks', 'profile', 'rings', 'height', 'depth', 'width', 'deg', 't', 'thickness',
  'dogbone', 'toolRadius',
  'cutouts', 'section', 'p0', 'p1', 'b', 'rotationDeg', 'rotDeg', 'centered', 'toolOnly', 'op', 'base', 'tools', 'a',
  'fastener', 'overhangDeg', 'headDepth', 'wallThick', 'boreDepth', 'through', 'blind', 'af', 'ceilingConeDeg', 'clearanceDia', 'extraTop', 'extraBot', 'od', 'id',
  'stockThickMm', 'pilotDia', 'boreDia', 'pilotLen', 'boreLen', 'angleDeg', 'tilt',
  'subtract', 'unionWith', 'intersectWith', 'chamfer', 'fillet', 'shell',
  'pullAxis', 'printOrient', 'explodeDir',
  'extruder', 'plate', 'wallLoops', 'infillPct', 'support', 'filamentType', 'slicerMeta', 'printable',
  'bought', 'designation', 'colorName', 'buyGroup', 'buyLabel', 'qty', 'sourcing', 'note',
  'teeth', 'moduleMm', 'dp', 'pressureAngleDeg', 'backlashMm', 'profileShift', 'keyway', 'axis',
  'length', 'backingH', 'plainStartMm', 'plainEndMm', 'wireD', 'freeLen', 'activeCoils', 'totalCoils', 'compressedLen', 'shearModulusGpa', 'segsPerCoil', 'profileSegs',
  'feaMember', 'feaMembers',
  'restOnFloor', 'placeOnTopOf', 'gap', 'align', 'rotate', 'translate',
  'color', 'material', 'roughness', 'metalness', 'role', 'allowFloating', 'allowOverlap', 'exportable', 'dfm',
]);
const _bdAssemblyCommonPartKeys = new Set([
  'name', 'shape', 'sectionGroup', 'color', 'material', 'roughness', 'metalness', 'role',
  'allowFloating', 'allowOverlap', 'exportable', 'printable', 'dfm',
  'pullAxis', 'printOrient', 'explodeDir', 'feaMember', 'feaMembers', 'toolOnly',
  'rotate', 'chamfer', 'fillet', 'shell', 'restOnFloor', 'placeOnTopOf', 'gap', 'align', 'translate',
  'subtract', 'unionWith', 'intersectWith',
  'extruder', 'plate', 'wallLoops', 'infillPct', 'support', 'filamentType', 'slicerMeta',
  'bought', 'designation', 'colorName', 'buyGroup', 'buyLabel', 'qty', 'sourcing', 'note',
]);
const _bdAssemblyShapeKeys = {
  box: new Set(['sx', 'sy', 'sz', 'w', 'h', 'd', 'centered']),
  cylinder: new Set(['h', 'height', 'r', 'radius', 'rBot', 'rTop', 'od', 'd', 'id', 'segs', 'centered']),
  sphere: new Set(['r', 'radius', 'od', 'd', 'segs', 'stacks']),
  extrude: new Set(['profile', 'rings', 'r', 'w', 'h', 'overhangDeg', 'segs', 'dogbone', 'toolRadius', 'height', 'depth']),
  revolve: new Set(['rings', 'profile', 'segs', 'deg']),
  wallWithCutouts: new Set(['w', 'width', 'h', 'height', 't', 'thickness', 'cutouts']),
  counterbore: new Set(['fastener', 'depth', 'height', 'h', 'headDepth', 'extraTop', 'extraBot', 'segs']),
  countersink: new Set(['fastener', 'depth', 'height', 'h', 'extraTop', 'extraBot', 'segs']),
  heatSetBoss: new Set(['fastener', 'height', 'h', 'depth', 'od', 'id', 'wallThick', 'boreDepth', 'through', 'segs']),
  hexNutPocket: new Set(['fastener', 'depth', 'height', 'h', 'af', 'rotDeg', 'rotationDeg', 'ceilingConeDeg', 'clearanceDia', 'blind']),
  pocketHole: new Set(['fastener', 'stockThickMm', 'thickness', 't', 'depth', 'pilotDia', 'boreDia', 'pilotLen', 'boreLen', 'angleDeg', 'extraBot', 'tilt', 'segs']),
  beam: new Set(['section', 'p0', 'p1', 'b', 'w', 'width', 'h', 'height', 't', 'thickness', 'rotationDeg', 'rotDeg']),
  boolean: new Set(['op', 'base', 'a', 'tools', 'b']),
  spurGear: new Set(['teeth', 'moduleMm', 'dp', 'pressureAngleDeg', 'width', 'faceWidth', 'h', 'boreD', 'keyway', 'backlashMm', 'profileShift', 'involuteSteps', 'boreSegs', 'clearanceFactor', 'axis', 'centered']),
  gearRack: new Set(['teeth', 'length', 'moduleMm', 'dp', 'pressureAngleDeg', 'width', 'faceWidth', 'h', 'backingH', 'backlashMm', 'plainStartMm', 'plainEndMm', 'clearanceFactor', 'centered']),
  helicalSpring: new Set(['od', 'wireD', 'freeLen', 'activeCoils', 'totalCoils', 'compressedLen', 'shearModulusGpa', 'segsPerCoil', 'profileSegs', 'centered']),
};
const _bdAssemblyPartAliases = {
  size: 'sx/sy/sz',
  at: 'translate',
  pos: 'translate',
  position: 'translate',
  rot: 'rotate',
  dia: 'd/od/r',
};
const _bdAssemblyCompKeys = new Set([
  'use', 'as', 'name', 'params', 'at', 'mount', 'flip', 'spinDeg', 'offset', 'upHint',
  'role', 'exportable', 'printable', 'allowFloating', 'allowOverlap', 'slicerMeta', 'color', 'material',
]);
const _bdAssemblyPortKeys = new Set([
  'name', 'origin', 'axis', 'normal', 'xAxis', 'xHint', 'part', 'face', 'offset', 'local',
  'kind', 'dia', 'thread', 'clearLen', 'meta', 'flip', 'spinDeg',
]);
const _bdAssemblySlicerMetaKeys = new Set([
  'extruder', 'plate', 'wallLoops', 'infillPct', 'support', 'filamentType', 'printOrient', 'printable',
]);

const _BD_CUT_LIST_ITEM_KEYS = new Set([
  'label', 'name', 'length', 'len', 'qty', 'count', 'section', 'miterStart', 'miterEnd', 'material', 'note',
]);
const _BD_CUT_LIST_ITEM_ALIASES = {
  l: 'length',
  size: 'length',
  quantity: 'qty',
  profile: 'section',
  sec: 'section',
};
const _BD_SHEET_NEST_ITEM_KEYS = new Set([
  'label', 'name', 'w', 'width', 'h', 'height', 'qty', 'count', 'allowRotate', 'material', 'note',
]);
const _BD_SHEET_NEST_ITEM_ALIASES = {
  l: 'h',
  length: 'w',
  quantity: 'qty',
  rotate: 'allowRotate',
};
const _BD_POLY_NEST_ITEM_KEYS = new Set([
  'label', 'name', 'rings', 'outer', 'polygon', 'profile', 'holes', 'crossSection', 'xy', 'offsets',
  'w', 'width', 'h', 'height', 'qty', 'count', 'rotationSteps', 'allowRotate', 'layer', 'material', 'note',
]);
const _BD_POLY_NEST_ITEM_ALIASES = {
  quantity: 'qty',
  rotate: 'allowRotate',
  rotSteps: 'rotationSteps',
  ring: 'rings',
};

function _bdWarnItemKeys(label, item, allowedKeys, aliases, warnings, hints, schemaPath) {
  for (const k of Object.keys(item || {})) {
    if (allowedKeys.has(k)) continue;
    let sug = aliases[k.toLowerCase()] || null;
    if (!sug) {
      let bestD = 99;
      for (const vk of allowedKeys) {
        const dist = _bdLevenshtein(k.toLowerCase(), vk.toLowerCase());
        if (dist <= 3 && dist < bestD) { bestD = dist; sug = vk; }
      }
    }
    if (sug) {
      warnings.push(`Unknown ${label} parameter "${k}" was ignored (did you mean "${sug}"?).`);
      hints.push(`Replace "${k}" on ${label} with "${sug}".`);
    } else {
      warnings.push(`Unknown ${label} parameter "${k}" was ignored.`);
      hints.push(`Check valid fields in ${schemaPath}.`);
    }
  }
}

function _bdParsePositiveQty(rawQty, ctxLabel) {
  if (rawQty === undefined || rawQty === null) return 1;
  const num = (typeof rawQty === 'number' || (typeof rawQty === 'string' && rawQty.trim() !== ''))
    ? Number(rawQty)
    : NaN;
  if (!Number.isInteger(num) || num < 1) {
    throw new Error(`${ctxLabel} qty/count must be a finite integer >= 1 (got ${JSON.stringify(rawQty)}).`);
  }
  return num;
}

function _bdResolveVars(val, vars, depth = 0) {
  if (!vars || depth > 20) return val;
  if (typeof val === 'string') {
    const m = val.match(/^(-?)\$([A-Za-z_][A-Za-z0-9_]*)$/);
    if (m) {
      const neg = m[1] === '-';
      const vName = m[2];
      if (!Object.prototype.hasOwnProperty.call(vars, vName)) {
        const avail = Object.keys(vars);
        throw new ForgeError('INPUT_INVALID_PARAM', `Unknown variable "$${vName}". Available vars: ${avail.length ? avail.join(', ') : '(none)'}.`, { target: `$${vName}`, validOptions: avail });
      }
      const resolved = _bdResolveVars(_bdClone(vars[vName]), vars, depth + 1);
      if (!neg) return resolved;
      if (typeof resolved === 'number' && Number.isFinite(resolved)) return -resolved;
      if (typeof resolved === 'string') {
        const tr = resolved.trim();
        return tr.startsWith('-') ? tr.slice(1).trim() : `-${tr}`;
      }
      throw new ForgeError('INPUT_INVALID_PARAM', `Cannot negate non-numeric variable "$${vName}" (${JSON.stringify(resolved)}).`, { target: `-$${vName}` });
    }
    return val;
  }
  if (Array.isArray(val)) return val.map((item) => _bdResolveVars(item, vars, depth + 1));
  if (_bdIsPlainObj(val)) {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = _bdResolveVars(v, vars, depth + 1);
    return out;
  }
  return val;
}

function _bdBuildAssembly(forge, raw) {
  const { CrossSection, Solid, Catalog } = forge;
  const title = raw.title || 'Custom Assembly';
  const domain = raw.domain || 'generic';
  const varsObj = _bdIsPlainObj(raw.vars) ? raw.vars : null;
  _bdAssertArray(raw.parts, 'parts');
  _bdAssertArray(raw.ports, 'ports');
  _bdAssertArray(raw.components, 'components');
  _bdAssertArray(raw.bom, 'bom');
  const secGroups = _bdIsPlainObj(raw.sectionGroups)
    ? (varsObj ? _bdResolveVars(raw.sectionGroups, varsObj) : _bdClone(raw.sectionGroups))
    : null;
  const resolvedParts = Array.isArray(raw.parts)
    ? (varsObj ? _bdResolveVars(raw.parts, varsObj) : raw.parts.map((pt) => (_bdIsPlainObj(pt) ? { ...pt } : pt)))
    : [];
  const resolvedPorts = Array.isArray(raw.ports)
    ? (varsObj ? _bdResolveVars(raw.ports, varsObj) : raw.ports.map((pt) => (_bdIsPlainObj(pt) ? { ...pt } : pt)))
    : [];
  const resolvedComponents = Array.isArray(raw.components)
    ? (varsObj ? _bdResolveVars(raw.components, varsObj) : raw.components.map((cp) => (_bdIsPlainObj(cp) ? { ...cp } : cp)))
    : [];
  const resolvedFea = _bdIsPlainObj(raw.fea)
    ? (varsObj ? _bdResolveVars(raw.fea, varsObj) : _bdClone(raw.fea))
    : null;
  const resolvedCutList = _bdIsPlainObj(raw.cutList)
    ? (varsObj ? _bdResolveVars(raw.cutList, varsObj) : _bdClone(raw.cutList))
    : null;
  const resolvedSheetNest = _bdIsPlainObj(raw.sheetNest)
    ? (varsObj ? _bdResolveVars(raw.sheetNest, varsObj) : _bdClone(raw.sheetNest))
    : null;
  const resolvedPolyNest = _bdIsPlainObj(raw.polyNest)
    ? (varsObj ? _bdResolveVars(raw.polyNest, varsObj) : _bdClone(raw.polyNest))
    : null;
  const resolvedPoses = _bdIsPlainObj(raw.poses)
    ? (varsObj ? _bdResolveVars(raw.poses, varsObj) : _bdClone(raw.poses))
    : null;
  const resolvedStability = _bdIsPlainObj(raw.stability)
    ? (varsObj ? _bdResolveVars(raw.stability, varsObj) : _bdClone(raw.stability))
    : null;
  const resolvedTrailerBalance = _bdIsPlainObj(raw.trailerBalance)
    ? (varsObj ? _bdResolveVars(raw.trailerBalance, varsObj) : _bdClone(raw.trailerBalance))
    : null;
  const resolvedMechanismHold = _bdIsPlainObj(raw.mechanismHold)
    ? (varsObj ? _bdResolveVars(raw.mechanismHold, varsObj) : _bdClone(raw.mechanismHold))
    : null;
  const resolvedBuildPlan = _bdIsPlainObj(raw.buildPlan)
    ? (varsObj ? _bdResolveVars(raw.buildPlan, varsObj) : _bdClone(raw.buildPlan))
    : null;

  const asm = forge.assembly(title, {
    bom: Array.isArray(raw.bom) ? raw.bom : [],
    ...(Array.isArray(raw.consumables) ? { consumables: raw.consumables } : {}),
    ...(raw.tools !== undefined ? { tools: raw.tools } : {}),
    ...(Array.isArray(raw.inputs) ? { inputs: raw.inputs } : {}),
    ...(resolvedBuildPlan ? { buildPlan: resolvedBuildPlan } : {}),
  });
  const solidMap = new Map();
  const partMetaMap = new Map();
  const beamCuts = [];
  const modWarnings = [];
  const booleanWarnings = [];
  const partKeyWarnings = [];
  const partKeyHints = [];
  const partKeyDiagnostics = [];
  const deferredPartComponents = [];
  const isFlatSheetKit = Boolean(resolvedPolyNest?.items || resolvedPolyNest?.fromParts || resolvedSheetNest?.items);

  const nonCompParts = [];
  for (let i = 0; i < resolvedParts.length; i++) {
    const p = resolvedParts[i];
    if (p && typeof p.use === 'string') {
      deferredPartComponents.push(p);
      continue;
    }
    nonCompParts.push({ part: p, origIdx: i, name: p?.name || `part_${i + 1}` });
  }
  const _bdNameToIdx = new Map();
  for (let idx = 0; idx < nonCompParts.length; idx++) {
    const nm = nonCompParts[idx].name;
    if (nm && !_bdNameToIdx.has(nm)) _bdNameToIdx.set(nm, idx);
  }
  const _bdAdj = Array.from({ length: nonCompParts.length }, () => []);
  const _bdInDeg = new Array(nonCompParts.length).fill(0);
  const _bdEdgeSeen = new Set();
  const _bdAddDep = (curIdx, depRaw) => {
    if (depRaw === undefined || depRaw === null) return;
    const list = Array.isArray(depRaw) ? depRaw : [depRaw];
    for (const d of list) {
      if (typeof d !== 'string' || !d) continue;
      if (!_bdNameToIdx.has(d)) continue;
      const depIdx = _bdNameToIdx.get(d);
      if (depIdx === curIdx) continue;
      const ek = `${depIdx}->${curIdx}`;
      if (_bdEdgeSeen.has(ek)) continue;
      _bdEdgeSeen.add(ek);
      _bdAdj[depIdx].push(curIdx);
      _bdInDeg[curIdx]++;
    }
  };
  for (let idx = 0; idx < nonCompParts.length; idx++) {
    const pt = nonCompParts[idx].part;
    if (!pt || typeof pt !== 'object') continue;
    if (typeof pt.placeOnTopOf === 'string') _bdAddDep(idx, pt.placeOnTopOf);
    if ((pt.shape || 'box') === 'boolean') {
      _bdAddDep(idx, pt.base);
      _bdAddDep(idx, pt.a);
      _bdAddDep(idx, pt.tools);
      _bdAddDep(idx, pt.b);
    }
    _bdAddDep(idx, pt.subtract);
    _bdAddDep(idx, pt.unionWith);
    _bdAddDep(idx, pt.intersectWith);
  }
  const _bdAvailable = [];
  for (let idx = 0; idx < nonCompParts.length; idx++) {
    if (_bdInDeg[idx] === 0) _bdAvailable.push(idx);
  }
  const _bdSortedParts = [];
  while (_bdAvailable.length > 0) {
    _bdAvailable.sort((a, b) => nonCompParts[a].origIdx - nonCompParts[b].origIdx);
    const cur = _bdAvailable.shift();
    _bdSortedParts.push(nonCompParts[cur]);
    for (const nxt of _bdAdj[cur]) {
      _bdInDeg[nxt]--;
      if (_bdInDeg[nxt] === 0) _bdAvailable.push(nxt);
    }
  }
  if (_bdSortedParts.length < nonCompParts.length) {
    const cycleNames = nonCompParts
      .filter((_, idx) => _bdInDeg[idx] > 0)
      .map((it) => it.name);
    throw new ForgeError(
      'INPUT_INVALID_PARAM',
      `Cyclic part dependency detected in assembly parts: ${cycleNames.join(', ')}.`,
      { target: cycleNames[0] },
    );
  }

  for (let i = 0; i < _bdSortedParts.length; i++) {
    const p = _bdSortedParts[i].part;
    const name = _bdSortedParts[i].name;
    const sh = p.shape || 'box';
    const consumed = new Set();
    const markUsed = (k) => { if (p[k] !== undefined) consumed.add(k); return p[k]; };
    if (p.sectionGroup !== undefined && p.sectionGroup !== null && p.sectionGroup !== '') {
      consumed.add('sectionGroup');
      if (secGroups && Object.prototype.hasOwnProperty.call(secGroups, p.sectionGroup)) {
        if (sh === 'beam' && (p.section === undefined || p.section === null)) {
          p.section = _bdClone(secGroups[p.sectionGroup]);
        }
      } else {
        partKeyWarnings.push(`Assembly part "${name}" references unknown sectionGroup "${p.sectionGroup}".`);
        partKeyHints.push(`Define "${p.sectionGroup}" in top-level sectionGroups.`);
      }
    }
    const matObj = p.material && Catalog.materials[p.material] ? Catalog.materials[p.material] : null;
    const meta = {
      name,
      color: _bdParseColor(p.color, matObj?.color || [0.68, 0.72, 0.78]),
      roughness: p.roughness ?? matObj?.roughness ?? 0.45,
      metalness: p.metalness ?? matObj?.metalness ?? 0.08,
      material: matObj?.name || p.material || 'generic',
      ...(p.feaMember !== undefined ? { feaMember: p.feaMember } : {}),
      ...(p.feaMembers !== undefined ? { feaMembers: p.feaMembers } : {}),
      ...(p.role !== undefined ? { role: p.role } : {}),
      ...(p.pullAxis !== undefined ? { pullAxis: p.pullAxis } : {}),
      ...(p.printOrient !== undefined ? { printOrient: p.printOrient } : {}),
      ...(p.explodeDir !== undefined ? { explodeDir: p.explodeDir } : {}),
    };
    let s;
    if (sh === 'box') {
      s = Solid.box(
        _bdPosLen(p.sx ?? p.w, `${name}.sx`, 40),
        _bdPosLen(p.sy ?? p.h, `${name}.sy`, 20),
        _bdPosLen(p.sz ?? p.d, `${name}.sz`, 40),
        p.centered !== false,
        meta,
      );
      ['sx', 'sy', 'sz', 'w', 'h', 'd', 'centered'].forEach(markUsed);
    } else if (sh === 'cylinder') {
      const hasOd = p.od !== undefined && p.od !== null && p.od !== '';
      const hasD = p.d !== undefined && p.d !== null && p.d !== '';
      const baseR = p.rBot !== undefined
        ? _bdPosLen(p.rBot, `${name}.rBot`, 15)
        : (p.r !== undefined
          ? _bdPosLen(p.r, `${name}.r`, 15)
          : (p.radius !== undefined
            ? _bdPosLen(p.radius, `${name}.radius`, 15)
            : (hasOd
              ? _bdPosLen(p.od, `${name}.od`, 30) * 0.5
              : (hasD ? _bdPosLen(p.d, `${name}.d`, 30) * 0.5 : 15))));
      const topR = p.rTop !== undefined ? _bdPosLen(p.rTop, `${name}.rTop`, baseR) : baseR;
      const cylH = _bdPosLen(p.h ?? p.height, `${name}.h`, 40);
      const isCentered = Boolean(p.centered);
      s = Solid.cylinder(cylH, baseR, topR, p.segs || 32, isCentered, meta);
      if (p.id !== undefined && p.id !== null && p.id !== '') {
        const innerR = _bdPosLen(p.id, `${name}.id`, 0) * 0.5;
        if (innerR >= Math.min(baseR, topR)) {
          throw new ForgeError('INPUT_INVALID_PARAM', `Cylinder "${name}" inner diameter id (${(innerR * 2).toFixed(2)} mm) must be < outer diameter (${(Math.min(baseR, topR) * 2).toFixed(2)} mm).`, { target: name });
        }
        const hole = Solid.cylinder(cylH + 0.4, innerR, innerR, p.segs || 32, isCentered);
        s = s.subtract(isCentered ? hole : hole.translate(0, -0.2, 0)).withMeta(meta);
      }
      ['h', 'height', 'r', 'radius', 'rBot', 'rTop', 'od', 'd', 'id', 'segs', 'centered'].forEach(markUsed);
    } else if (sh === 'sphere') {
      const sphR = p.r !== undefined
        ? _bdPosLen(p.r, `${name}.r`, 20)
        : (p.radius !== undefined
          ? _bdPosLen(p.radius, `${name}.radius`, 20)
          : (p.od !== undefined
            ? _bdPosLen(p.od, `${name}.od`, 40) * 0.5
            : (p.d !== undefined ? _bdPosLen(p.d, `${name}.d`, 40) * 0.5 : 20)));
      s = Solid.sphere(sphR, p.segs || 28, p.stacks || 16, meta);
      ['r', 'radius', 'od', 'd', 'segs', 'stacks'].forEach(markUsed);
    } else if (sh === 'extrude') {
      let cs;
      if (p.profile === 'circle') {
        cs = CrossSection.circle(_bdPosLen(p.r, `${name}.r`, 20), p.segs || 32);
      } else if (p.profile === 'teardrop') {
        cs = CrossSection.teardrop(_bdPosLen(p.r, `${name}.r`, 5), parseAngleDeg(p.overhangDeg, 45), p.segs || 24);
      } else if (p.profile === 'roundedRect') {
        cs = CrossSection.roundedRect(_bdPosLen(p.w, `${name}.w`, 60), _bdPosLen(p.h, `${name}.h`, 40), _bdNumLen(p.r, 5), 6, true);
      } else if (Array.isArray(p.profile) || Array.isArray(p.rings)) {
        const src = Array.isArray(p.profile) ? p.profile : p.rings;
        if (src.length === 0) {
          throw new Error(`Assembly part "${name}" (shape: "extrude") received an empty profile/rings array. Pass [[x,y], ...] (>=3 points) or [[[x,y], ...]], or profile: "circle" | "teardrop" | "roundedRect".`);
        }
        const isMultiRing = Array.isArray(src[0]?.[0]);
        const ringList = isMultiRing ? src : [src];
        const parsedRings = ringList.map((ring) => {
          if (!Array.isArray(ring) || ring.length < 3) {
            throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" (shape: "extrude") has invalid profile/rings geometry. Each ring must be an array of at least 3 [x, y] coordinate pairs.`, { target: name });
          }
          return ring.map((pt, pi) => {
            if (!Array.isArray(pt) || pt.length < 2) {
              throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" (shape: "extrude") point[${pi}] must be [x, y].`, { target: name });
            }
            const x = _bdNumLen(pt[0], NaN);
            const y = _bdNumLen(pt[1], NaN);
            if (!Number.isFinite(x) || !Number.isFinite(y)) {
              throw new ForgeError('INPUT_UNIT_PARSE', `Assembly part "${name}" (shape: "extrude") point[${pi}] contains non-finite coordinate (${JSON.stringify(pt)}).`, { target: name });
            }
            return [x, y];
          });
        });
        cs = CrossSection.from(isMultiRing ? parsedRings : parsedRings[0]);
        if (cs.isEmpty()) {
          throw new Error(`Assembly part "${name}" (shape: "extrude") produced an empty CrossSection from profile/rings.`);
        }
      } else if (p.profile && typeof p.profile === 'object' && p.profile.xy && p.profile.offsets) {
        cs = CrossSection.from(p.profile);
      } else {
        throw new Error(`Assembly part "${name}" (shape: "extrude") requires a valid "profile" ("circle" | "teardrop" | "roundedRect" | [[x,y],...] | [[[x,y],...]]) or "rings" ([[x,y],...] | [[[x,y],...]]).`);
      }
      if (p.dogbone !== undefined && p.dogbone !== false && p.dogbone !== null) {
        const dbMode = _bdIsPlainObj(p.dogbone)
          ? String(p.dogbone.mode || 'dogbone')
          : (p.dogbone === true ? 'dogbone' : String(p.dogbone));
        const dbRad = _bdIsPlainObj(p.dogbone)
          ? _bdNumLen(p.dogbone.toolRadius ?? p.dogbone.radius ?? p.toolRadius, 3.175)
          : _bdNumLen(p.toolRadius, 3.175);
        if (dbRad > 0) {
          if (typeof cs.applyDogbones === 'function') {
            cs = cs.applyDogbones(dbRad, dbMode);
          } else if (typeof cs.kerfCompensate === 'function') {
            cs = cs.kerfCompensate(0, { toolRadius: dbRad, dogbone: dbMode });
          }
        }
      }
      s = cs.extrude(_bdPosLen(p.height ?? p.depth, `${name}.height`, 10)).withMeta(meta);
      ['profile', 'rings', 'r', 'w', 'h', 'overhangDeg', 'segs', 'dogbone', 'toolRadius', 'height', 'depth'].forEach(markUsed);
    } else if (sh === 'revolve') {
      const revSrc = p.rings ?? p.profile;
      const isRevObj = Boolean(revSrc && typeof revSrc === 'object' && !Array.isArray(revSrc) && revSrc.xy && revSrc.offsets);
      if (!isRevObj && (!Array.isArray(revSrc) || revSrc.length === 0)) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" (shape: "revolve") requires "rings" (or "profile") as [[r, y], ...].`, { target: name });
      }
      let revInput = revSrc;
      if (Array.isArray(revSrc)) {
        const isMultiRev = Array.isArray(revSrc[0]?.[0]);
        const revRingList = isMultiRev ? revSrc : [revSrc];
        const parsedRevRings = revRingList.map((ring) => {
          if (!Array.isArray(ring) || ring.length < 3) {
            throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" (shape: "revolve") has invalid rings/profile geometry. Each ring must be an array of at least 3 [r, y] coordinate pairs.`, { target: name });
          }
          return ring.map((pt, pi) => {
            if (!Array.isArray(pt) || pt.length < 2) {
              throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" (shape: "revolve") point[${pi}] must be [r, y].`, { target: name });
            }
            const r = _bdNumLen(pt[0], NaN);
            const y = _bdNumLen(pt[1], NaN);
            if (!Number.isFinite(r) || !Number.isFinite(y)) {
              throw new ForgeError('INPUT_UNIT_PARSE', `Assembly part "${name}" (shape: "revolve") point[${pi}] contains non-finite coordinate (${JSON.stringify(pt)}).`, { target: name });
            }
            return [r, y];
          });
        });
        revInput = isMultiRev ? parsedRevRings : parsedRevRings[0];
      }
      const revCs = CrossSection.from(revInput);
      if (revCs.isEmpty()) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" (shape: "revolve") produced an empty CrossSection from rings/profile.`, { target: name });
      }
      s = revCs.revolve(p.segs || 36, parseAngleDeg(p.deg, 360)).withMeta(meta);
      ['rings', 'profile', 'segs', 'deg'].forEach(markUsed);
    } else if (sh === 'wallWithCutouts') {
      _bdAssertArray(p.cutouts, `${name}.cutouts`);
      const cuts = (p.cutouts || []).map(_bdParseCutout);
      const wallW = _bdPosLen(p.w ?? p.width, `${name}.w`, 80);
      const wallH = _bdPosLen(p.h ?? p.height, `${name}.h`, 30);
      const wallT = _bdPosLen(p.t ?? p.thickness, `${name}.t`, 3, { maxMm: 5000 });
      s = Solid.wallWithCutouts(wallW, wallH, wallT, cuts, meta);
      if (Array.isArray(s._noopCutouts) && s._noopCutouts.length > 0) {
        for (const nc of s._noopCutouts) {
          booleanWarnings.push({
            target: name,
            message: `wallWithCutouts "${name}" cutout[${nc.index}] (x=${nc.x}, y=${nc.y}) fell outside wall bounds (x centered [-${(wallW * 0.5).toFixed(1)}, +${(wallW * 0.5).toFixed(1)}], y from bottom [0, ${wallH.toFixed(1)}]) and removed no material.`,
            fix: 'Note wallWithCutouts convention: x is centered at 0, y is measured upward from the bottom edge (0 to h).',
          });
        }
      }
      ['w', 'width', 'h', 'height', 't', 'thickness', 'cutouts'].forEach(markUsed);
    } else if (sh === 'counterbore') {
      s = Solid.counterboreHole(p.fastener || 'm3', _bdPosLen(p.depth ?? p.height ?? p.h, `${name}.depth`, 10), {
        ...(p.headDepth !== undefined ? { headDepth: _bdNumLen(p.headDepth, 3.2) } : {}),
        ...(p.extraTop !== undefined ? { extraTop: _bdNumLen(p.extraTop, 0.5) } : {}),
        ...(p.extraBot !== undefined ? { extraBot: _bdNumLen(p.extraBot, 0.5) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
      ['fastener', 'depth', 'height', 'h', 'headDepth', 'extraTop', 'extraBot', 'segs'].forEach(markUsed);
    } else if (sh === 'countersink') {
      s = Solid.countersinkHole(p.fastener || 'm3', _bdPosLen(p.depth ?? p.height ?? p.h, `${name}.depth`, 10), {
        ...(p.extraTop !== undefined ? { extraTop: _bdNumLen(p.extraTop, 0.5) } : {}),
        ...(p.extraBot !== undefined ? { extraBot: _bdNumLen(p.extraBot, 0.5) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
      ['fastener', 'depth', 'height', 'h', 'extraTop', 'extraBot', 'segs'].forEach(markUsed);
    } else if (sh === 'heatSetBoss') {
      s = Solid.heatSetBoss(p.fastener || 'm3', _bdPosLen(p.height ?? p.h ?? p.depth, `${name}.height`, 8), {
        ...(p.od !== undefined ? { od: _bdNumLen(p.od, 8.2) } : {}),
        ...(p.id !== undefined ? { id: _bdNumLen(p.id, 4.6) } : {}),
        ...(p.wallThick !== undefined ? { wallThick: _bdNumLen(p.wallThick, 1.8) } : {}),
        ...(p.boreDepth !== undefined ? { boreDepth: _bdNumLen(p.boreDepth, 5.7) } : {}),
        ...(p.through !== undefined ? { through: Boolean(p.through) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
      ['fastener', 'height', 'h', 'depth', 'od', 'id', 'wallThick', 'boreDepth', 'through', 'segs'].forEach(markUsed);
    } else if (sh === 'hexNutPocket') {
      s = Solid.hexNutPocket(p.fastener || 'm3', p.depth !== undefined || p.height !== undefined || p.h !== undefined ? _bdPosLen(p.depth ?? p.height ?? p.h, `${name}.depth`, 2.6) : undefined, {
        ...(p.af !== undefined ? { af: _bdNumLen(p.af, 5.7) } : {}),
        ...(p.rotDeg !== undefined || p.rotationDeg !== undefined ? { rotDeg: parseAngleDeg(p.rotDeg ?? p.rotationDeg, 0) } : {}),
        ...(p.ceilingConeDeg !== undefined ? { ceilingConeDeg: parseAngleDeg(p.ceilingConeDeg, 45) } : {}),
        ...(p.clearanceDia !== undefined ? { clearanceDia: _bdNumLen(p.clearanceDia, 3.4) } : {}),
        ...(p.blind !== undefined ? { blind: Boolean(p.blind) } : {}),
      }, meta);
      ['fastener', 'depth', 'height', 'h', 'af', 'rotDeg', 'rotationDeg', 'ceilingConeDeg', 'clearanceDia', 'blind'].forEach(markUsed);
    } else if (sh === 'spurGear') {
      s = Solid.spurGear({
        teeth: p.teeth,
        ...(p.moduleMm !== undefined ? { moduleMm: _bdNumLen(p.moduleMm, 2.0) } : {}),
        ...(p.dp !== undefined ? { dp: p.dp } : {}),
        ...(p.pressureAngleDeg !== undefined ? { pressureAngleDeg: parseAngleDeg(p.pressureAngleDeg, 20) } : {}),
        width: _bdPosLen(p.width ?? p.faceWidth ?? p.h, `${name}.width`, 10),
        ...(p.boreD !== undefined ? { boreD: _bdNumLen(p.boreD, 0) } : {}),
        ...(p.keyway !== undefined ? { keyway: p.keyway } : {}),
        ...(p.backlashMm !== undefined ? { backlashMm: _bdNumLen(p.backlashMm, 0.15) } : {}),
        ...(p.profileShift !== undefined ? { profileShift: Number(p.profileShift) } : {}),
        ...(p.involuteSteps !== undefined ? { involuteSteps: p.involuteSteps } : {}),
        ...(p.boreSegs !== undefined ? { boreSegs: p.boreSegs } : {}),
        ...(p.clearanceFactor !== undefined ? { clearanceFactor: Number(p.clearanceFactor) } : {}),
        ...(p.axis !== undefined ? { axis: p.axis } : {}),
        ...(p.centered !== undefined ? { centered: Boolean(p.centered) } : {}),
        meta,
      });
      ['teeth', 'moduleMm', 'dp', 'pressureAngleDeg', 'width', 'faceWidth', 'h', 'boreD', 'keyway', 'backlashMm', 'profileShift', 'involuteSteps', 'boreSegs', 'clearanceFactor', 'axis', 'centered'].forEach(markUsed);
    } else if (sh === 'gearRack') {
      s = Solid.gearRack({
        ...(p.teeth !== undefined ? { teeth: p.teeth } : {}),
        ...(p.length !== undefined ? { length: _bdNumLen(p.length, 60) } : {}),
        ...(p.moduleMm !== undefined ? { moduleMm: _bdNumLen(p.moduleMm, 2.0) } : {}),
        ...(p.dp !== undefined ? { dp: p.dp } : {}),
        ...(p.pressureAngleDeg !== undefined ? { pressureAngleDeg: parseAngleDeg(p.pressureAngleDeg, 20) } : {}),
        width: _bdPosLen(p.width ?? p.faceWidth ?? p.h, `${name}.width`, 10),
        ...(p.backingH !== undefined ? { backingH: _bdNumLen(p.backingH, 5) } : {}),
        ...(p.backlashMm !== undefined ? { backlashMm: _bdNumLen(p.backlashMm, 0.15) } : {}),
        ...(p.plainStartMm !== undefined ? { plainStartMm: _bdNumLen(p.plainStartMm, 0) } : {}),
        ...(p.plainEndMm !== undefined ? { plainEndMm: _bdNumLen(p.plainEndMm, 0) } : {}),
        ...(p.clearanceFactor !== undefined ? { clearanceFactor: Number(p.clearanceFactor) } : {}),
        ...(p.centered !== undefined ? { centered: Boolean(p.centered) } : {}),
        meta,
      });
      ['teeth', 'length', 'moduleMm', 'dp', 'pressureAngleDeg', 'width', 'faceWidth', 'h', 'backingH', 'backlashMm', 'plainStartMm', 'plainEndMm', 'clearanceFactor', 'centered'].forEach(markUsed);
    } else if (sh === 'helicalSpring') {
      s = Solid.helicalSpring({
        od: _bdPosLen(p.od, `${name}.od`, 12.7),
        wireD: _bdPosLen(p.wireD, `${name}.wireD`, 1.15),
        freeLen: _bdPosLen(p.freeLen, `${name}.freeLen`, 19.05),
        ...(p.activeCoils !== undefined ? { activeCoils: p.activeCoils } : {}),
        ...(p.totalCoils !== undefined ? { totalCoils: p.totalCoils } : {}),
        ...(p.compressedLen !== undefined ? { compressedLen: _bdNumLen(p.compressedLen, 0) } : {}),
        ...(p.shearModulusGpa !== undefined ? { shearModulusGpa: Number(p.shearModulusGpa) } : {}),
        ...(p.segsPerCoil !== undefined ? { segsPerCoil: p.segsPerCoil } : {}),
        ...(p.profileSegs !== undefined ? { profileSegs: p.profileSegs } : {}),
        ...(p.centered !== undefined ? { centered: Boolean(p.centered) } : {}),
        ...(p.bought !== undefined ? { bought: Boolean(p.bought) } : {}),
        ...(p.designation !== undefined ? { designation: p.designation } : {}),
        meta,
      });
      ['od', 'wireD', 'freeLen', 'activeCoils', 'totalCoils', 'compressedLen', 'shearModulusGpa', 'segsPerCoil', 'profileSegs', 'centered'].forEach(markUsed);
    } else if (sh === 'pocketHole') {
      s = Solid.pocketHole(p.fastener || 'pocket_screw_coarse', _bdPosLen(p.stockThickMm ?? p.thickness ?? p.t ?? p.depth, `${name}.stockThickMm`, 19.05), {
        ...(p.pilotDia !== undefined ? { pilotDia: _bdNumLen(p.pilotDia, 4.37) } : {}),
        ...(p.boreDia !== undefined ? { boreDia: _bdNumLen(p.boreDia, 9.525) } : {}),
        ...(p.pilotLen !== undefined ? { pilotLen: _bdNumLen(p.pilotLen, 12.4) } : {}),
        ...(p.boreLen !== undefined ? { boreLen: _bdNumLen(p.boreLen, 53.3) } : {}),
        ...(p.angleDeg !== undefined ? { angleDeg: parseAngleDeg(p.angleDeg, 15) } : {}),
        ...(p.extraBot !== undefined ? { extraBot: _bdNumLen(p.extraBot, 2.0) } : {}),
        ...(p.tilt !== undefined ? { tilt: Boolean(p.tilt) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
      ['fastener', 'stockThickMm', 'thickness', 't', 'depth', 'pilotDia', 'boreDia', 'pilotLen', 'boreLen', 'angleDeg', 'extraBot', 'tilt', 'segs'].forEach(markUsed);
    } else if (sh === 'beam') {
      if (!Array.isArray(p.p0) || p.p0.length !== 3 || !Array.isArray(p.p1) || p.p1.length !== 3) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Beam part "${name}" requires 3-element arrays "p0" and "p1" ([x, y, z]).`, { target: name });
      }
      let secObj = null;
      if (_bdIsPlainObj(p.section)) {
        secObj = _bdBuildCustomSection(Catalog, p.section, `on part "${name}"`);
      } else if (typeof p.section === 'string' && p.section.trim()) {
        const sKey = p.section.trim();
        secObj = Catalog.sections[sKey] || (resolvedFea?.sections && _bdIsPlainObj(resolvedFea.sections[sKey]) ? _bdBuildCustomSection(Catalog, resolvedFea.sections[sKey], `on part "${name}"`) : null);
        if (!secObj) {
          const validSecs = Object.keys(Catalog.sections);
          const sug = _bdSuggestKey(sKey, validSecs);
          throw new ForgeError('INPUT_UNKNOWN_SECTION', `Beam part "${name}" references unknown section "${sKey}"${sug ? ` (did you mean "${sug}"?)` : ''}.`, { target: sKey, validOptions: validSecs });
        }
      }
      const hasExplicitDims = p.b !== undefined || p.w !== undefined || p.width !== undefined || p.h !== undefined || p.height !== undefined;
      const beamB = _bdPosLen(p.b ?? p.w ?? p.width, `${name}.w`, secObj ? secObj.b : 50);
      const beamH = _bdPosLen(p.h ?? p.height, `${name}.h`, secObj ? secObj.h : 50);
      const beamT = p.t !== undefined || p.thickness !== undefined
        ? Math.max(0, _bdNumLen(p.t ?? p.thickness, 0))
        : (secObj ? (secObj.t || 0) : (hasExplicitDims ? 0 : 0));
      const beamSecKey = typeof p.section === 'string'
        ? p.section.trim()
        : (_bdIsPlainObj(p.section) ? (secObj?.name || '') : '');
      const p0 = p.p0.map((v) => _bdNumLen(v, 0));
      const p1 = p.p1.map((v) => _bdNumLen(v, 0));
      s = Solid.beamBetween(p0, p1, beamB, beamH, beamT, 0, 0, meta, parseAngleDeg(p.rotationDeg ?? p.rotDeg, 0));
      const beamLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
      if (beamLen > 1e-6 && p.toolOnly !== true && p.role !== 'keepout') {
        beamCuts.push({
          label: name,
          length: _bdRound(beamLen, 1),
          miterStart: 0,
          miterEnd: 0,
          ...(beamSecKey ? { section: beamSecKey } : {}),
          ...(p.material !== undefined ? { material: p.material } : {}),
        });
      }
      ['section', 'p0', 'p1', 'b', 'w', 'width', 'h', 'height', 't', 'thickness', 'rotationDeg', 'rotDeg'].forEach(markUsed);
    } else if (sh === 'boolean') {
      const op = String(p.op || 'union').toLowerCase();
      const baseName = p.base ?? p.a;
      if (!baseName || !solidMap.has(baseName)) {
        throw new ForgeError('INPUT_UNKNOWN_PART', `Boolean assembly part "${name}" references unknown base/a part "${baseName}".`, { target: name, validOptions: [...solidMap.keys()] });
      }
      const rawTools = p.tools !== undefined ? p.tools : p.b;
      const toolNames = Array.isArray(rawTools) ? rawTools : (rawTools ? [rawTools] : []);
      const toolSolids = toolNames.map((tn) => {
        if (!solidMap.has(tn)) {
          throw new ForgeError('INPUT_UNKNOWN_PART', `Boolean assembly part "${name}" references unknown tool/b part "${tn}".`, { target: name, validOptions: [...solidMap.keys()] });
        }
        return solidMap.get(tn);
      });
      if (toolSolids.length === 0) {
        s = solidMap.get(baseName).withMeta(meta);
      } else if (op === 'union') {
        const baseVal = solidMap.get(baseName).validate();
        s = Solid.unionAll([solidMap.get(baseName), ...toolSolids], meta);
        const afterVal = s.validate();
        if (baseVal.components <= 1 && afterVal.components > 1) {
          booleanWarnings.push({
            target: name,
            message: `Boolean union "${name}" produced ${afterVal.components} disconnected shells (tool(s) ${toolNames.join(', ')} do not touch "${baseName}").`,
          });
        }
      } else if (op === 'subtract' || op === 'difference') {
        const baseVol = solidMap.get(baseName).validate().volumeMm3;
        s = Solid.subtractAll(solidMap.get(baseName), toolSolids, meta);
        const afterVol = s.validate().volumeMm3;
        if (baseVol > 1e-4 && (baseVol - afterVol) <= 1e-4) {
          booleanWarnings.push({
            target: name,
            message: `Boolean subtract "${name}" removed 0 mm³ (tool(s) ${toolNames.join(', ')} do not intersect "${baseName}").`,
          });
        }
      } else if (op === 'intersect' || op === 'intersection') {
        let cur = solidMap.get(baseName);
        for (const ts of toolSolids) cur = cur.intersect(ts);
        s = cur.withMeta(meta);
      } else {
        throw new ForgeError('INPUT_INVALID_PARAM', `Unknown boolean op "${op}" on assembly part "${name}".`, { target: name, validOptions: ['union', 'subtract', 'intersect'] });
      }
      ['op', 'base', 'a', 'tools', 'b'].forEach(markUsed);
    } else {
      throw new ForgeError('INPUT_INVALID_PARAM', `Unknown assembly part shape "${sh}" on part "${name}".`, { target: name });
    }

    if (p.rotate !== undefined && !Array.isArray(p.rotate)) {
      throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" rotate must be a [rx, ry, rz] degree array (got ${typeof p.rotate}).`, { target: name });
    }
    if (Array.isArray(p.rotate)) {
      if (p.rotate[0]) s = s.rotateX(parseAngleDeg(p.rotate[0], 0));
      if (p.rotate[1]) s = s.rotateY(parseAngleDeg(p.rotate[1], 0));
      if (p.rotate[2]) s = s.rotateZ(parseAngleDeg(p.rotate[2], 0));
    }
    if (p.chamfer !== undefined && p.chamfer !== false && p.chamfer !== null && typeof s.chamfer === 'function') {
      const chCfg = typeof p.chamfer === 'object' ? p.chamfer : { distance: p.chamfer };
      const chDist = _bdNumLen(chCfg.distance ?? chCfg.d, 0);
      if (chDist > 1e-6) {
        s = s.chamfer(chDist, chCfg);
        if ((s.modifierInfo?.edgesModified ?? 0) === 0) {
          modWarnings.push(`Part "${name}" chamfer(${chDist}) modified 0 edges${s.modifierInfo?.clamped ? ' (clamped)' : ''}.`);
        }
      }
    }
    if (p.fillet !== undefined && p.fillet !== false && p.fillet !== null && typeof s.fillet === 'function') {
      const fCfg = typeof p.fillet === 'object' ? p.fillet : { radius: p.fillet };
      const fRad = _bdNumLen(fCfg.radius ?? fCfg.distance ?? fCfg.r, 0);
      if (fRad > 1e-6) {
        s = s.fillet(fRad, fCfg);
        if ((s.modifierInfo?.edgesModified ?? 0) === 0) {
          modWarnings.push(`Part "${name}" fillet(${fRad}) modified 0 edges${s.modifierInfo?.clamped ? ' (clamped)' : ''}.`);
        }
      }
    }
    if (p.shell !== undefined && p.shell !== false && p.shell !== null && typeof s.shell === 'function') {
      const shCfg = typeof p.shell === 'object' ? p.shell : { thickness: p.shell };
      const shT = _bdNumLen(shCfg.thickness ?? shCfg.t, 0);
      if (Math.abs(shT) > 1e-6) {
        s = s.shell(shT, shCfg);
        if (Math.abs(s.modifierInfo?.appliedThickness ?? 0) <= 1e-9) {
          modWarnings.push(`Part "${name}" shell(${shT}) applied 0 thickness${s.modifierInfo?.clamped ? ' (clamped)' : ''}.`);
        }
      }
    }
    if (p.restOnFloor !== undefined && p.restOnFloor !== false) {
      s = s.restOnFloor(p.restOnFloor === true ? 0 : _bdNumLen(p.restOnFloor, 0));
    }
    if (p.placeOnTopOf !== undefined && p.placeOnTopOf !== null && p.placeOnTopOf !== '') {
      if (typeof p.placeOnTopOf !== 'string') {
        throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" placeOnTopOf must be a part name string.`, { target: name });
      }
      if (p.placeOnTopOf === name) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" cannot placeOnTopOf itself.`, { target: name });
      }
      if (!solidMap.has(p.placeOnTopOf)) {
        throw new ForgeError('INPUT_UNKNOWN_PART', `Assembly part "${name}" placeOnTopOf references unknown part "${p.placeOnTopOf}". Available parts: ${[...solidMap.keys()].join(', ') || '(none)'}.`, { target: name, validOptions: [...solidMap.keys()] });
      }
      s = s.placeOnTopOf(solidMap.get(p.placeOnTopOf), _bdNumLen(p.gap, 0));
    }
    if (p.align && typeof p.align === 'object') {
      const spec = {};
      for (const [k, v] of Object.entries(p.align)) spec[k] = _bdNumLen(v, 0);
      s = s.align(spec);
    }
    if (p.translate !== undefined && !Array.isArray(p.translate)) {
      throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" translate must be a [x, y, z] array (got ${typeof p.translate}).`, { target: name });
    }
    if (Array.isArray(p.translate)) {
      s = s.translate(_bdNumLen(p.translate[0], 0), _bdNumLen(p.translate[1], 0), _bdNumLen(p.translate[2], 0));
    }
    for (const bk of Object.keys(p)) {
      if (bk === 'subtract' && p.subtract !== undefined) {
        const list = Array.isArray(p.subtract) ? p.subtract : [p.subtract];
        const tools = list.map((tn) => {
          if (typeof tn !== 'string') {
            throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" subtract expects part name string(s) referencing earlier parts (e.g. "bolt_hole"), not an inline object — define the cutter earlier in parts[] with toolOnly: true.`, { target: name });
          }
          if (!solidMap.has(tn)) throw new ForgeError('INPUT_UNKNOWN_PART', `Assembly part "${name}" subtract references unknown part "${tn}".`, { target: name, validOptions: [...solidMap.keys()] });
          return solidMap.get(tn);
        });
        const volBefore = s.validate().volumeMm3;
        const prevMod = s.modifierInfo;
        const prevHist = s.modifierHistory || (prevMod ? [prevMod] : []);
        s = Solid.subtractAll(s, tools, {
          ...meta,
          ...(prevMod ? { modifierInfo: prevMod } : {}),
          modifierHistory: [...prevHist, { kind: 'boolean', op: 'subtract', tools: list }],
        });
        const volAfter = s.validate().volumeMm3;
        if (volBefore > 1e-4 && (volBefore - volAfter) <= 1e-4) {
          booleanWarnings.push({
            target: name,
            message: `Part "${name}" subtract [${list.join(', ')}] removed 0 mm³ (cutter(s) did not intersect "${name}").`,
          });
        }
      } else if (bk === 'unionWith' && p.unionWith !== undefined) {
        const list = Array.isArray(p.unionWith) ? p.unionWith : [p.unionWith];
        const others = list.map((tn) => {
          if (typeof tn !== 'string') {
            throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" unionWith expects part name string(s) referencing earlier parts, not an inline object.`, { target: name });
          }
          if (!solidMap.has(tn)) throw new ForgeError('INPUT_UNKNOWN_PART', `Assembly part "${name}" unionWith references unknown part "${tn}".`, { target: name, validOptions: [...solidMap.keys()] });
          return solidMap.get(tn);
        });
        const valBefore = s.validate();
        const prevMod = s.modifierInfo;
        const prevHist = s.modifierHistory || (prevMod ? [prevMod] : []);
        s = Solid.unionAll([s, ...others], {
          ...meta,
          ...(prevMod ? { modifierInfo: prevMod } : {}),
          modifierHistory: [...prevHist, { kind: 'boolean', op: 'union', tools: list }],
        });
        const valAfter = s.validate();
        if (valBefore.components <= 1 && valAfter.components > 1) {
          booleanWarnings.push({
            target: name,
            message: `Part "${name}" unionWith [${list.join(', ')}] produced ${valAfter.components} disconnected shells.`,
          });
        }
      } else if (bk === 'intersectWith' && p.intersectWith !== undefined) {
        const list = Array.isArray(p.intersectWith) ? p.intersectWith : [p.intersectWith];
        const prevMod = s.modifierInfo;
        const prevHist = s.modifierHistory || (prevMod ? [prevMod] : []);
        for (const tn of list) {
          if (typeof tn !== 'string') {
            throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" intersectWith expects part name string(s) referencing earlier parts, not an inline object.`, { target: name });
          }
          if (!solidMap.has(tn)) throw new ForgeError('INPUT_UNKNOWN_PART', `Assembly part "${name}" intersectWith references unknown part "${tn}".`, { target: name, validOptions: [...solidMap.keys()] });
          s = s.intersect(solidMap.get(tn), { ...meta, ...(prevMod ? { modifierInfo: prevMod } : {}) });
        }
        s = s.withMeta({
          ...(prevMod ? { modifierInfo: prevMod } : {}),
          modifierHistory: [...prevHist, { kind: 'boolean', op: 'intersect', tools: list }],
        });
      }
    }
    const smObj = { ...(p.slicerMeta && typeof p.slicerMeta === 'object' ? p.slicerMeta : {}) };
    if (p.extruder !== undefined) smObj.extruder = p.extruder;
    if (p.plate !== undefined) smObj.plate = p.plate;
    if (p.wallLoops !== undefined) smObj.wallLoops = p.wallLoops;
    if (p.infillPct !== undefined) smObj.infillPct = p.infillPct;
    if (p.support !== undefined) smObj.support = p.support;
    if (p.filamentType !== undefined) smObj.filamentType = p.filamentType;
    if (p.printOrient !== undefined) smObj.printOrient = p.printOrient;
    if (p.printable !== undefined) smObj.printable = p.printable !== false;
    if (Object.keys(smObj).length > 0 && typeof s.withSlicerMeta === 'function') {
      s = s.withSlicerMeta(smObj);
      for (const smk of Object.keys(smObj)) {
        if (!_bdAssemblySlicerMetaKeys.has(smk)) {
          partKeyDiagnostics.push({
            code: 'INPUT_UNKNOWN_PARAM',
            severity: 'blocker',
            target: `${name}.slicerMeta.${smk}`,
            message: `Unknown slicerMeta parameter "${smk}" on part "${name}".`,
            fix: `Valid slicerMeta keys: ${[..._bdAssemblySlicerMetaKeys].join(', ')}.`,
          });
        }
      }
    }
    // Consumed-key accounting: fail closed on any key accepted by schema union but NOT consumed by this shape!
    for (const k of Object.keys(p)) {
      if (p[k] === undefined || consumed.has(k) || _bdAssemblyCommonPartKeys.has(k)) continue;
      if (_bdAssemblyPartKeys.has(k)) {
        const users = Object.entries(_bdAssemblyShapeKeys)
          .filter(([, ks]) => ks.has(k))
          .map(([sn]) => sn);
        const msg = `Assembly part "${name}" (shape: "${sh}") does not consume parameter "${k}"${users.length ? ` (used by: ${users.join(', ')})` : ''}.`;
        partKeyDiagnostics.push({
          code: 'INPUT_UNCONSUMED_PARAM',
          severity: 'blocker',
          target: `${name}.${k}`,
          message: msg,
          fix: `Remove "${k}" from part "${name}" or switch to a shape that consumes it (${users.join(', ') || 'see builders assembly'}).`,
        });
      } else {
        const sug = _bdAssemblyPartAliases[k.toLowerCase()] || _bdSuggestKey(k, [...(_bdAssemblyShapeKeys[sh] || []), ..._bdAssemblyCommonPartKeys]);
        const msg = sug
          ? `Unknown assembly part "${name}" parameter "${k}" was ignored (did you mean "${sug}"?).`
          : `Unknown assembly part "${name}" parameter "${k}" was ignored.`;
        const fix = sug
          ? `Replace "${k}" on assembly part "${name}" with "${sug}".`
          : 'Check valid fields in BUILDER_SCHEMAS.builders.assembly.params.parts.';
        partKeyDiagnostics.push({
          code: 'INPUT_UNKNOWN_PARAM',
          severity: 'blocker',
          target: `${name}.${k}`,
          message: msg,
          fix,
        });
      }
    }
    solidMap.set(name, s);
    const isPrintable = p.printable !== undefined
      ? (p.printable !== false && smObj.printable !== false)
      : (p.bought === true ? false : (s.bought === true ? false : smObj.printable !== false));
    partMetaMap.set(name, {
      toolOnly: p.toolOnly === true,
      role: p.role,
      exportable: p.exportable,
      printable: isPrintable,
    });
    if (p.toolOnly === true) continue;
    const autoSheetFloor = isFlatSheetKit && p.allowFloating === undefined && Math.abs(s.bbox().min[1]) <= 0.5;
    asm.add(s, {
      ...(p.role !== undefined ? { role: p.role } : {}),
      allowFloating: p.allowFloating === true || autoSheetFloor,
      allowOverlap: p.allowOverlap === true,
      ...(p.exportable !== undefined ? { exportable: p.exportable !== false } : {}),
      printable: isPrintable,
      ...(p.bought !== undefined ? { bought: Boolean(p.bought) } : {}),
      ...(p.designation !== undefined ? { designation: String(p.designation) } : {}),
      ...(p.colorName !== undefined ? { colorName: String(p.colorName) } : {}),
      ...(p.buyGroup !== undefined ? { buyGroup: String(p.buyGroup) } : {}),
      ...(p.buyLabel !== undefined ? { buyLabel: String(p.buyLabel) } : {}),
      ...(p.qty !== undefined ? { qty: Number(p.qty) } : {}),
      ...(p.sourcing !== undefined ? { sourcing: p.sourcing } : {}),
      ...(p.note !== undefined ? { note: String(p.note) } : {}),
      ...(p.dfm !== undefined ? { dfm: p.dfm !== false } : {}),
      ...(p.pullAxis !== undefined ? { pullAxis: p.pullAxis } : {}),
      ...(p.printOrient !== undefined ? { printOrient: p.printOrient } : {}),
      ...(p.explodeDir !== undefined ? { explodeDir: p.explodeDir } : {}),
    });
  }

  for (let i = 0; i < resolvedPorts.length; i++) {
    const p = resolvedPorts[i];
    if (!_bdIsPlainObj(p) || typeof p.name !== 'string' || !p.name.trim()) {
      throw new Error(`Assembly ports[${i}] requires a non-empty string "name".`);
    }
    for (const pk of Object.keys(p)) {
      if (p[pk] !== undefined && !_bdAssemblyPortKeys.has(pk)) {
        partKeyDiagnostics.push({
          code: 'INPUT_UNKNOWN_PARAM',
          severity: 'blocker',
          target: `ports[${i}].${pk}`,
          message: `Unknown port parameter "${pk}" on ports[${i}] ("${p.name}").`,
          fix: `Valid port keys: ${[..._bdAssemblyPortKeys].join(', ')}.`,
        });
      }
    }
    const portOpts = { ...p };
    if (Array.isArray(portOpts.origin)) {
      portOpts.origin = portOpts.origin.map((v) => _bdNumLen(v, 0));
    }
    if (portOpts.dia !== undefined && portOpts.dia !== null) {
      portOpts.dia = _bdNumLen(portOpts.dia, 0);
    }
    if (portOpts.clearLen !== undefined && portOpts.clearLen !== null) {
      portOpts.clearLen = _bdNumLen(portOpts.clearLen, 0);
    }
    asm.addPort(p.name, portOpts);
  }

  const allComponentEntries = [...deferredPartComponents, ...resolvedComponents];
  for (let i = 0; i < allComponentEntries.length; i++) {
    const c = allComponentEntries[i];
    if (!_bdIsPlainObj(c) || typeof c.use !== 'string' || !c.use.trim()) {
      throw new Error(`Assembly component entry [${i}] requires a non-empty string "use".`);
    }
    for (const ck of Object.keys(c)) {
      if (c[ck] !== undefined && !_bdAssemblyCompKeys.has(ck)) {
        partKeyDiagnostics.push({
          code: 'INPUT_UNKNOWN_PARAM',
          severity: 'blocker',
          target: `components[${i}].${ck}`,
          message: `Unknown component parameter "${ck}" on component "${c.as || c.use}".`,
          fix: `Valid component entry keys: ${[..._bdAssemblyCompKeys].join(', ')}.`,
        });
      }
    }
    const compOpts = { ...c };
    if (Array.isArray(compOpts.offset)) {
      compOpts.offset = compOpts.offset.map((v) => _bdNumLen(v, 0));
    } else if (typeof compOpts.offset === 'string') {
      compOpts.offset = _bdNumLen(compOpts.offset, 0);
    }
    if (compOpts.spinDeg !== undefined && compOpts.spinDeg !== null) {
      compOpts.spinDeg = parseAngleDeg(compOpts.spinDeg, 0);
    }
    if (Array.isArray(compOpts.at)) {
      compOpts.at = compOpts.at.map((v) => _bdNumLen(v, 0));
    } else if (_bdIsPlainObj(compOpts.at) && Array.isArray(compOpts.at.origin)) {
      compOpts.at = {
        ...compOpts.at,
        origin: compOpts.at.origin.map((v) => _bdNumLen(v, 0)),
      };
    }
    asm.addComponent(c.use, c.params || {}, compOpts);
  }

  let asmCutBySec = null;
  const hasFromBeams = Boolean(resolvedCutList?.fromBeams === true);
  if (resolvedCutList !== undefined && resolvedCutList !== null && (resolvedCutList.items !== undefined || hasFromBeams)) {
    const rawCutItems = resolvedCutList.items !== undefined ? resolvedCutList.items : [];
    if (!Array.isArray(rawCutItems)) {
      throw new Error('Assembly cutList.items must be an array.');
    }
    const normCuts = [];
    let hasCutSection = false;
    for (let i = 0; i < rawCutItems.length; i++) {
      const it = rawCutItems[i];
      if (typeof it === 'number' || typeof it === 'string') {
        const len = _bdNumLen(it, NaN);
        if (!(Number.isFinite(len) && len > 0)) {
          throw new Error(`Assembly cutList.items[${i}] has invalid length ${JSON.stringify(it)} (must be > 0).`);
        }
        normCuts.push({ label: `Part ${i + 1}`, length: len, miterStart: 0, miterEnd: 0 });
      } else if (_bdIsPlainObj(it)) {
        const lbl = it.label ?? it.name ?? `Part ${i + 1}`;
        _bdWarnItemKeys(
          `cutList.items[${i}] ("${lbl}")`,
          it,
          _BD_CUT_LIST_ITEM_KEYS,
          _BD_CUT_LIST_ITEM_ALIASES,
          partKeyWarnings,
          partKeyHints,
          'BUILDER_SCHEMAS.builders.assembly.params.cutList',
        );
        const rawLen = it.length !== undefined ? it.length : it.len;
        if (rawLen === undefined || rawLen === null || rawLen === '') {
          throw new Error(`Assembly cutList.items[${i}] ("${lbl}") is missing a positive "length" (or "len").`);
        }
        const len = _bdNumLen(rawLen, NaN);
        if (!(Number.isFinite(len) && len > 0)) {
          throw new Error(`Assembly cutList.items[${i}] ("${lbl}") has invalid length ${JSON.stringify(rawLen)} (must be > 0).`);
        }
        const rawQty = it.qty !== undefined ? it.qty : it.count;
        const qty = _bdParsePositiveQty(rawQty, `Assembly cutList.items[${i}] ("${lbl}")`);
        const sec = it.section !== undefined && it.section !== null ? String(it.section).trim() : '';
        if (sec) {
          const validSecSet = new Set([
            ...Object.keys(Catalog.sections),
            ...Object.keys(resolvedFea?.sections || {}),
            ...Object.keys(secGroups || {}),
            ...Object.keys(resolvedCutList.stockLenBySection || {}),
          ]);
          if (!validSecSet.has(sec)) {
            const validArr = [...validSecSet];
            const sug = _bdSuggestKey(sec, validArr);
            throw new ForgeError('INPUT_UNKNOWN_SECTION', `Assembly cutList.items[${i}] ("${lbl}") references unknown section "${sec}"${sug ? ` (did you mean "${sug}"?)` : ''}.`, { target: sec, validOptions: validArr });
          }
          hasCutSection = true;
        }
        const miterStart = it.miterStart !== undefined && it.miterStart !== null ? parseAngleDeg(it.miterStart, 0) : 0;
        const miterEnd = it.miterEnd !== undefined && it.miterEnd !== null ? parseAngleDeg(it.miterEnd, 0) : 0;
        for (let q = 0; q < qty; q++) {
          normCuts.push({
            label: lbl,
            length: len,
            miterStart,
            miterEnd,
            ...(sec ? { section: sec } : {}),
            ...(it.material !== undefined ? { material: it.material } : {}),
            ...(it.note !== undefined ? { note: it.note } : {}),
          });
        }
      } else {
        throw new Error(`Assembly cutList.items[${i}] must be a number, length string, or object with "length" (or "len").`);
      }
    }
    if (hasFromBeams) {
      if (beamCuts.length === 0 && normCuts.length === 0) {
        partKeyWarnings.push('Assembly cutList.fromBeams was enabled, but no non-keepout shape:"beam" parts were found.');
      }
      for (const bc of beamCuts) {
        if (bc.section) hasCutSection = true;
        normCuts.push(bc);
      }
    }
    const clStockLen = _bdNumLen(resolvedCutList.stockLen, 2438);
    const clKerf = _bdNumLen(resolvedCutList.kerf, 3.2);
    const clEndTrim = Math.max(0, _bdNumLen(resolvedCutList.endTrim, 0));
    const clStockLenBySec = _bdIsPlainObj(resolvedCutList.stockLenBySection) ? resolvedCutList.stockLenBySection : null;
    const clEndTrimBySec = _bdIsPlainObj(resolvedCutList.endTrimBySection) ? resolvedCutList.endTrimBySection : null;
    const clCutOpts = {
      ...(clEndTrim > 0 ? { endTrim: clEndTrim } : {}),
      ...(clEndTrimBySec ? { endTrimBySection: clEndTrimBySec } : {}),
    };
    if (hasFromBeams || hasCutSection || clStockLenBySec || clEndTrimBySec) {
      if (normCuts.length > 0) {
        asmCutBySec = {
          items: normCuts,
          stockLen: clStockLen,
          kerf: clKerf,
          stockLenBySection: clStockLenBySec,
          cutOpts: clCutOpts,
        };
      }
    } else {
      asm.withCutList(normCuts, clStockLen, clKerf, clCutOpts);
    }
  }
  if (resolvedSheetNest !== undefined && resolvedSheetNest !== null && resolvedSheetNest.items !== undefined) {
    if (!Array.isArray(resolvedSheetNest.items)) {
      throw new Error('Assembly sheetNest.items must be an array.');
    }
    const normSheets = [];
    for (let i = 0; i < resolvedSheetNest.items.length; i++) {
      const it = resolvedSheetNest.items[i];
      if (!_bdIsPlainObj(it)) {
        throw new Error(`Assembly sheetNest.items[${i}] must be an object with "w"/"width" and "h"/"height".`);
      }
      const lbl = it.label ?? it.name ?? `Part ${i + 1}`;
      _bdWarnItemKeys(
        `sheetNest.items[${i}] ("${lbl}")`,
        it,
        _BD_SHEET_NEST_ITEM_KEYS,
        _BD_SHEET_NEST_ITEM_ALIASES,
        partKeyWarnings,
        partKeyHints,
        'BUILDER_SCHEMAS.builders.assembly.params.sheetNest',
      );
      const rawW = it.width !== undefined ? it.width : it.w;
      const rawH = it.height !== undefined ? it.height : it.h;
      if (rawW === undefined || rawW === null || rawW === '') {
        throw new Error(`Assembly sheetNest.items[${i}] ("${lbl}") is missing a positive "w" (or "width").`);
      }
      if (rawH === undefined || rawH === null || rawH === '') {
        throw new Error(`Assembly sheetNest.items[${i}] ("${lbl}") is missing a positive "h" (or "height").`);
      }
      const w = _bdNumLen(rawW, NaN);
      const h = _bdNumLen(rawH, NaN);
      if (!(Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0)) {
        throw new Error(`Assembly sheetNest.items[${i}] ("${lbl}") requires positive "w"/"width" and "h"/"height" (got ${JSON.stringify(rawW)}, ${JSON.stringify(rawH)}).`);
      }
      const rawQty = it.qty !== undefined ? it.qty : it.count;
      const qty = _bdParsePositiveQty(rawQty, `Assembly sheetNest.items[${i}] ("${lbl}")`);
      for (let q = 0; q < qty; q++) {
        normSheets.push({
          label: qty > 1 ? `${lbl} #${q + 1}` : lbl,
          w,
          h,
          qty: 1,
          ...(it.allowRotate !== undefined ? { allowRotate: it.allowRotate } : {}),
          ...(it.material !== undefined ? { material: it.material } : {}),
          ...(it.note !== undefined ? { note: it.note } : {}),
        });
      }
    }
    const snKerf = _bdNumLen(resolvedSheetNest.kerf, 3.2);
    const snGap = Math.max(snKerf, _bdNumLen(resolvedSheetNest.sheetGap, 0));
    asm.withSheetNest(
      normSheets,
      _bdNumLen(resolvedSheetNest.sheetW, 2440),
      _bdNumLen(resolvedSheetNest.sheetH, 1220),
      { kerf: snGap, margin: _bdNumLen(resolvedSheetNest.margin, 6), allowRotate: resolvedSheetNest.allowRotate !== false },
    );
  }

  let normPolyItems = null;
  const rawFromParts = resolvedPolyNest?.fromParts;
  const hasPolyFromParts = rawFromParts === true || Array.isArray(rawFromParts);
  if (resolvedPolyNest !== undefined && resolvedPolyNest !== null && (resolvedPolyNest.items !== undefined || hasPolyFromParts)) {
    normPolyItems = [];
    if (resolvedPolyNest.items !== undefined) {
      if (!Array.isArray(resolvedPolyNest.items)) {
        throw new Error('Assembly polyNest.items must be an array.');
      }
      if (resolvedPolyNest.items.length === 0 && !hasPolyFromParts) {
        partKeyWarnings.push('Assembly polyNest.items is empty; no polygons were nested.');
        partKeyHints.push('Provide at least one polygon item in polyNest.items with rings/outer/polygon/profile, crossSection, or w/h.');
        normPolyItems = null;
      } else {
        for (let i = 0; i < resolvedPolyNest.items.length; i++) {
          const it = resolvedPolyNest.items[i];
          if (!it || typeof it !== 'object') {
            throw new Error(`Assembly polyNest.items[${i}] must be a polygon item object.`);
          }
          if (it instanceof CrossSection) {
            normPolyItems.push(it);
            continue;
          }
          const lbl = it.label ?? it.name ?? `Part ${i + 1}`;
          _bdWarnItemKeys(
            `polyNest.items[${i}] ("${lbl}")`,
            it,
            _BD_POLY_NEST_ITEM_KEYS,
            _BD_POLY_NEST_ITEM_ALIASES,
            partKeyWarnings,
            partKeyHints,
            'BUILDER_SCHEMAS.builders.assembly.params.polyNest',
          );
          const rawQty = it.qty !== undefined ? it.qty : it.count;
          const qty = _bdParsePositiveQty(rawQty, `Assembly polyNest.items[${i}] ("${lbl}")`);
          const hasPolyGeom = Boolean(
            it.rings !== undefined || it.outer !== undefined || it.polygon !== undefined
            || it.profile !== undefined || it.crossSection !== undefined || (it.xy && it.offsets),
          );
          const hasRectGeom = (it.width !== undefined || it.w !== undefined) && (it.height !== undefined || it.h !== undefined);
          if (!hasPolyGeom && !hasRectGeom) {
            throw new Error(`Assembly polyNest.items[${i}] ("${lbl}") is missing polygon geometry (expected rings, outer, polygon, profile, crossSection, xy/offsets, or w/h).`);
          }
          const cloned = { ...it };
          if (it.count !== undefined && it.qty === undefined) cloned.qty = qty;
          if (!hasPolyGeom && hasRectGeom) {
            const pw = _bdNumLen(it.width !== undefined ? it.width : it.w, NaN);
            const ph = _bdNumLen(it.height !== undefined ? it.height : it.h, NaN);
            if (!(Number.isFinite(pw) && pw > 0 && Number.isFinite(ph) && ph > 0)) {
              throw new Error(`Assembly polyNest.items[${i}] ("${lbl}") requires positive w/width and h/height.`);
            }
            cloned.width = pw;
            cloned.height = ph;
          }
          normPolyItems.push(cloned);
        }
      }
    }
    if (hasPolyFromParts && normPolyItems !== null) {
      const qtyByPart = _bdIsPlainObj(resolvedPolyNest.qtyByPart) ? resolvedPolyNest.qtyByPart : {};
      const defaultQty = resolvedPolyNest.qty !== undefined
        ? _bdParsePositiveQty(resolvedPolyNest.qty, 'Assembly polyNest.qty')
        : 1;
      const partNames = rawFromParts === true
        ? [...partMetaMap.keys()].filter((pn) => {
            const pm = partMetaMap.get(pn);
            return pm && !pm.toolOnly && pm.role !== 'keepout' && pm.role !== 'reference' && pm.exportable !== false;
          })
        : rawFromParts.map((pn) => String(pn));
      for (const pn of partNames) {
        if (!solidMap.has(pn)) {
          throw new Error(`Assembly polyNest.fromParts references unknown part "${pn}".`);
        }
        const sol = solidMap.get(pn);
        if (typeof sol.extractProfile2D !== 'function') {
          throw new Error(`Assembly polyNest.fromParts requires Solid.extractProfile2D() for part "${pn}".`);
        }
        const q = Object.prototype.hasOwnProperty.call(qtyByPart, pn)
          ? _bdParsePositiveQty(qtyByPart[pn], `Assembly polyNest.qtyByPart["${pn}"]`)
          : defaultQty;
        const prof = sol.extractProfile2D();
        normPolyItems.push({ label: pn, crossSection: prof, qty: q });
      }
      if (normPolyItems.length === 0) {
        partKeyWarnings.push('Assembly polyNest.fromParts matched 0 nestable parts.');
        partKeyHints.push('Ensure target parts are not toolOnly, keepout, reference, or exportable: false.');
        normPolyItems = null;
      }
    }
  }

  const feaSpec = resolvedFea;
  if (feaSpec && Array.isArray(feaSpec.members) && secGroups) {
    for (const fmMem of feaSpec.members) {
      if (fmMem && fmMem.sectionGroup !== undefined && fmMem.sectionGroup !== null && fmMem.sectionGroup !== '') {
        if (Object.prototype.hasOwnProperty.call(secGroups, fmMem.sectionGroup)) {
          if (fmMem.section === undefined || fmMem.section === null) {
            fmMem.section = _bdClone(secGroups[fmMem.sectionGroup]);
          }
        } else {
          partKeyWarnings.push(`FEA member "${fmMem.name}" references unknown sectionGroup "${fmMem.sectionGroup}".`);
          partKeyHints.push(`Define "${fmMem.sectionGroup}" in top-level sectionGroups.`);
        }
      }
    }
  }
  let feaRefSpanMm = 100;
  let hasFea = false;
  if (feaSpec && forge.FrameModel) {
    const fm = new forge.FrameModel();
    const pop = _bdPopulateFrameModel(forge, fm, feaSpec);
    feaRefSpanMm = pop.refSpanMm;
    asm.withFrame(fm, feaSpec.combos || pop.combo, 11);
    if (Array.isArray(feaSpec.joints) && feaSpec.joints.length > 0) asm.withJoints(feaSpec.joints);
    hasFea = true;
  }

  if (resolvedTrailerBalance) {
    const tb = resolvedTrailerBalance;
    const rawComps = Array.isArray(tb.components) ? tb.components : (Array.isArray(tb.masses) ? tb.masses : []);
    const comps = rawComps.map((c, idx) => ({
      name: c.name || c.label || `mass_${idx + 1}`,
      massKg: parseMassKg(c.massKg ?? c.mass, 0),
      x: _bdNumLen(c.x, 0),
    }));
    const hitchX = _bdNumLen(tb.hitchX, 0);
    const axleX = _bdNumLen(tb.axleX, 0);
    if (typeof asm.withTrailerBalance === 'function') {
      asm.withTrailerBalance(comps, hitchX, axleX);
    }
  }

  if (resolvedStability && typeof asm.withStability === 'function') {
    const st = resolvedStability;
    const stSpec = {};
    if (_bdIsPlainObj(st.partMassKg)) stSpec.partMassKg = st.partMassKg;
    if (Array.isArray(st.loads)) {
      stSpec.loads = st.loads.map((ld, idx) => ({
        name: ld.name || ld.label || `load_${idx + 1}`,
        massKg: parseMassKg(ld.massKg ?? ld.mass, 0),
        pos: Array.isArray(ld.pos)
          ? [_bdNumLen(ld.pos[0], 0), _bdNumLen(ld.pos[1], 0), _bdNumLen(ld.pos[2], 0)]
          : [0, 0, 0],
      }));
    }
    if (st.tippingForceN !== undefined || st.tippingForce !== undefined) {
      stSpec.tippingForceN = parseForceN(st.tippingForceN ?? st.tippingForce, 0);
    }
    if (st.heightY !== undefined || st.height !== undefined) {
      stSpec.heightY = _bdNumLen(st.heightY ?? st.height, 0);
    }
    if (Array.isArray(st.directions)) {
      stSpec.directions = st.directions;
    }
    if (st.minTippingSF !== undefined && st.minTippingSF !== null) {
      stSpec.minTippingSF = Number(st.minTippingSF);
    }
    if (st.footFrictionMu !== undefined && st.footFrictionMu !== null) {
      stSpec.footFrictionMu = Number(st.footFrictionMu);
    }
    if (st.slidingForceN !== undefined || st.operatingForceN !== undefined) {
      stSpec.slidingForceN = parseForceN(st.slidingForceN ?? st.operatingForceN, 0);
    }
    if (st.crankTorqueNm !== undefined && st.crankTorqueNm !== null) {
      stSpec.crankTorqueNm = Number(st.crankTorqueNm);
    }
    if (st.crankRadiusMm !== undefined && st.crankRadiusMm !== null) {
      stSpec.crankRadiusMm = _bdNumLen(st.crankRadiusMm, 0);
    }
    if (st.minSlidingSF !== undefined && st.minSlidingSF !== null) {
      stSpec.minSlidingSF = Number(st.minSlidingSF);
    }
    asm.withStability(stSpec);
  }

  if (resolvedMechanismHold && typeof asm.withMechanismHold === 'function') {
    const mh = resolvedMechanismHold;
    asm.withMechanismHold({
      ...mh,
      ...(mh.loadMassKg !== undefined ? { loadMassKg: parseMassKg(mh.loadMassKg, 0) } : {}),
      ...(mh.pitchRadiusMm !== undefined ? { pitchRadiusMm: _bdNumLen(mh.pitchRadiusMm, 1) } : {}),
      ...(mh.frictionRadiusMm !== undefined ? { frictionRadiusMm: _bdNumLen(mh.frictionRadiusMm, 0) } : {}),
      ...(mh.springForceN !== undefined ? { springForceN: parseForceN(mh.springForceN, 0) } : {}),
    });
  }

  if (resolvedPoses && Object.keys(resolvedPoses).length > 0) {
    const normAnchor = (anc) => {
      if (Array.isArray(anc)) {
        return [_bdNumLen(anc[0], 0), _bdNumLen(anc[1], 0), _bdNumLen(anc[2], 0)];
      }
      if (_bdIsPlainObj(anc)) {
        const out = {};
        if (anc.part !== undefined) out.part = String(anc.part);
        if (Array.isArray(anc.point)) {
          out.point = [_bdNumLen(anc.point[0], 0), _bdNumLen(anc.point[1], 0), _bdNumLen(anc.point[2], 0)];
        }
        if (Array.isArray(anc.local)) {
          out.local = [_bdNumLen(anc.local[0], 0), _bdNumLen(anc.local[1], 0), _bdNumLen(anc.local[2], 0)];
        }
        return out;
      }
      return anc;
    };
    const normPoseOv = (cfg) => {
      const entry = {};
      if (cfg.pivot === 'center') {
        entry.pivot = 'center';
      } else if (Array.isArray(cfg.pivot)) {
        if (cfg.pivot.length !== 3) {
          throw new ForgeError('INPUT_INVALID_PARAM', 'Pose "pivot" must be "center" or a 3-element [x, y, z] array.');
        }
        entry.pivot = [
          _bdNumLen(cfg.pivot[0], 0),
          _bdNumLen(cfg.pivot[1], 0),
          _bdNumLen(cfg.pivot[2], 0),
        ];
      } else if (cfg.pivot !== undefined && cfg.pivot !== null) {
        throw new ForgeError('INPUT_INVALID_PARAM', `Pose "pivot" must be "center" or a 3-element [x, y, z] array (got ${JSON.stringify(cfg.pivot)}).`);
      }
      if (Array.isArray(cfg.rotate)) {
        entry.rotate = [
          parseAngleDeg(cfg.rotate[0], 0),
          parseAngleDeg(cfg.rotate[1], 0),
          parseAngleDeg(cfg.rotate[2], 0),
        ];
      }
      if (Array.isArray(cfg.translate)) {
        entry.translate = [
          _bdNumLen(cfg.translate[0], 0),
          _bdNumLen(cfg.translate[1], 0),
          _bdNumLen(cfg.translate[2], 0),
        ];
      }
      if (Array.isArray(cfg.tRange) && cfg.tRange.length === 2) {
        entry.tRange = [Number(cfg.tRange[0]), Number(cfg.tRange[1])];
      }
      if (cfg.stage !== undefined && cfg.stage !== null) entry.stage = Number(cfg.stage);
      if (cfg.stages !== undefined && cfg.stages !== null) entry.stages = Number(cfg.stages);
      if (cfg.parent !== undefined && cfg.parent !== null && cfg.parent !== '') entry.parent = String(cfg.parent);
      if (_bdIsPlainObj(cfg.coupledTo)) {
        const ct = cfg.coupledTo;
        entry.coupledTo = {
          part: String(ct.part || ''),
          kind: String(ct.kind || 'gear'),
          ...(ct.pitchRadiusMm !== undefined ? { pitchRadiusMm: _bdNumLen(ct.pitchRadiusMm, 0) } : {}),
          ...(ct.ratio !== undefined ? { ratio: Number(ct.ratio) } : {}),
          ...(ct.rotAxis !== undefined ? { rotAxis: String(ct.rotAxis) } : {}),
          ...(ct.moveAxis !== undefined ? { moveAxis: String(ct.moveAxis) } : {}),
          ...(ct.axis !== undefined ? { axis: String(ct.axis) } : {}),
          ...(ct.sign !== undefined ? { sign: Number(ct.sign) } : {}),
          ...(ct.pivot !== undefined ? { pivot: ct.pivot } : {}),
        };
      }
      if (cfg.visible !== undefined) entry.visible = Boolean(cfg.visible);
      if (cfg.hidden !== undefined) entry.hidden = Boolean(cfg.hidden);
      if (_bdIsPlainObj(cfg.trackBetween)) {
        const tb = cfg.trackBetween;
        const normTb = {
          a: normAnchor(tb.a),
          b: normAnchor(tb.b),
        };
        if (tb.anchorEnd !== undefined) normTb.anchorEnd = String(tb.anchorEnd);
        if (tb.mode !== undefined) normTb.mode = String(tb.mode);
        if (tb.rodPart !== undefined && tb.rodPart !== null && tb.rodPart !== '') normTb.rodPart = String(tb.rodPart);
        if (tb.minLen !== undefined && tb.minLen !== null) normTb.minLen = _bdNumLen(tb.minLen, 0);
        if (tb.maxLen !== undefined && tb.maxLen !== null) normTb.maxLen = _bdNumLen(tb.maxLen, 0);
        if (tb.offsetA !== undefined && tb.offsetA !== null) normTb.offsetA = _bdNumLen(tb.offsetA, 0);
        if (tb.offsetB !== undefined && tb.offsetB !== null) normTb.offsetB = _bdNumLen(tb.offsetB, 0);
        if (tb.applyToBase !== undefined) normTb.applyToBase = Boolean(tb.applyToBase);
        entry.trackBetween = normTb;
      }
      return entry;
    };
    const normPoses = {};
    for (const [poseName, overrides] of Object.entries(resolvedPoses)) {
      if (!_bdIsPlainObj(overrides)) continue;
      const normPose = {};
      if (overrides.sweepSteps !== undefined) normPose.sweepSteps = overrides.sweepSteps;
      if (overrides.stages !== undefined && overrides.stages !== null) normPose.stages = Number(overrides.stages);
      if (_bdIsPlainObj(overrides.transforms)) {
        const normTf = {};
        for (const [partName, cfg] of Object.entries(overrides.transforms)) {
          if (!_bdIsPlainObj(cfg)) continue;
          normTf[partName] = normPoseOv(cfg);
        }
        normPose.transforms = normTf;
      } else {
        for (const [partName, cfg] of Object.entries(overrides)) {
          if (partName === 'sweepSteps' || partName === 'transforms' || partName === 'stages') continue;
          if (!_bdIsPlainObj(cfg)) continue;
          normPose[partName] = normPoseOv(cfg);
        }
      }
      normPoses[poseName] = normPose;
    }
    const poseOpts = raw.poseSweepSteps !== undefined ? { sweepSteps: raw.poseSweepSteps } : {};
    if (Object.keys(normPoses).length > 0) asm.withPoses(normPoses, poseOpts);
  }

  const verifyOpts = {
    checkInterference: raw.checkInterference !== false,
    interferenceTolMm: raw.interferenceTolMm,
    checkDraft: raw.checkDraft === true,
    strictInterference: Boolean(raw.strictInterference),
  };
  if (feaSpec) {
    const feaMinSF = Number(feaSpec.minSafetyFactor ?? 1.5);
    verifyOpts.minSafetyFactor = feaMinSF;
    verifyOpts.minBucklingSF = feaSpec.minBucklingSF ?? feaMinSF;
    verifyOpts.minJointSF = feaSpec.minJointSF ?? 1.0;
  }

  const report = asm.verify(domain, verifyOpts);
  if (asmCutBySec) {
    const asmCuts = _bdOptimizeCutListsBySection(
      forge,
      asmCutBySec.items,
      asmCutBySec.stockLen,
      asmCutBySec.kerf,
      asmCutBySec.stockLenBySection,
      asmCutBySec.cutOpts,
    );
    report.cutListsBySection = asmCuts.cutListsBySection;
    report.cutList = asmCuts.cutList;
    report.metrics.sticksNeeded = asmCuts.cutList.sticksUsed;
    report.metrics.stockLenMm = _bdRound(asmCutBySec.stockLen, 1);
    report.metrics.cutWastePct = _bdRound(asmCuts.cutList.wastePct, 2);
  }
  if (hasFea) {
    _bdApplyDeflectionCheck(report, feaSpec, feaRefSpanMm);
  }
  for (const mw of modWarnings) {
    appendReportDiagnostic(report, 'GEOM_MODIFIER_DEGRADED', {
      message: mw,
      fix: 'Reduce chamfer/fillet/shell size, adjust edgeFilter/minAngleDeg, or apply the modifier to a simpler primitive.',
    });
  }
  for (const bw of booleanWarnings) {
    appendReportDiagnostic(report, 'GEOM_NOOP_BOOLEAN', {
      target: bw.target,
      message: bw.message,
      ...(bw.fix ? { fix: bw.fix } : {}),
    });
  }
  for (const pkd of partKeyDiagnostics) {
    appendReportDiagnostic(report, pkd.code, {
      severity: pkd.severity,
      target: pkd.target,
      message: pkd.message,
      ...(pkd.fix ? { fix: pkd.fix } : {}),
    });
    if (pkd.severity === 'blocker') report.ok = false;
  }
  for (let i = 0; i < partKeyWarnings.length; i++) {
    appendReportDiagnostic(report, 'INPUT_UNKNOWN_PARAM', {
      message: partKeyWarnings[i],
      ...(partKeyHints[i] ? { fix: partKeyHints[i] } : {}),
    });
  }
  if (normPolyItems && typeof forge.nestPolygons === 'function') {
    const pnKerf = _bdNumLen(resolvedPolyNest.kerf, 3.2);
    const pnGap = Math.max(pnKerf, _bdNumLen(resolvedPolyNest.sheetGap, 0));
    const pn = forge.nestPolygons(
      normPolyItems,
      _bdNumLen(resolvedPolyNest.sheetW, 2440),
      _bdNumLen(resolvedPolyNest.sheetH, 1220),
      {
        kerf: pnGap,
        margin: _bdNumLen(resolvedPolyNest.margin, 6),
        rotationSteps: resolvedPolyNest.rotationSteps ?? 4,
        allowHoles: resolvedPolyNest.allowHoles ?? true,
      },
    );
    report.sheetNest = pn;
    report.metrics.sheetsNeeded = pn.sheetsUsed;
    report.metrics.sheetWastePct = _bdRound(pn.wastePct, 2);
    report.toSheetNestSVG = (snOpts = {}) => pn.toSVG(snOpts);
    report.toDXF = (dxfOpts = {}) => pn.toDXF(dxfOpts);
  }
  return _bdAttachHelpers(report, { ...raw, kind: 'assembly', title, domain }, forge);
}

export function buildDesign(forge, rawSpec) {
  if (!rawSpec || typeof rawSpec !== 'object') {
    throw new ForgeError('INPUT_INVALID_SPEC', 'forge.design(spec) requires a spec object with a "kind" field (enclosure | workbench | trailer | planter | fountain | frame | assembly).');
  }
  const kind = String(rawSpec.kind || '').toLowerCase();
  let report;
  if (kind === 'enclosure') report = _bdBuildEnclosure(forge, rawSpec);
  else if (kind === 'workbench') report = _bdBuildWorkbench(forge, rawSpec);
  else if (kind === 'trailer') report = _bdBuildTrailer(forge, rawSpec);
  else if (kind === 'planter') report = _bdBuildPlanter(forge, rawSpec);
  else if (kind === 'fountain') report = _bdBuildFountain(forge, rawSpec);
  else if (kind === 'frame') report = _bdBuildFrame(forge, rawSpec);
  else if (kind === 'assembly') report = _bdBuildAssembly(forge, rawSpec);
  else {
    const validKinds = Object.keys(BUILDER_SCHEMAS.builders);
    throw new ForgeError('INPUT_UNKNOWN_BUILDER', `Unknown builder kind "${rawSpec.kind}". Valid kinds: ${validKinds.join(', ')}`, {
      target: String(rawSpec.kind),
      validOptions: validKinds,
    });
  }
  _bdWarnUnknownKeys(kind, rawSpec, report);
  return report;
}

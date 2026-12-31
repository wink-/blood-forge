// Declarative human-unit physical-world builders + patcher + codemode ejector.
// All private helpers use the `_bd` prefix for pack_studio.mjs concatenation safety.
import { parseLengthMm, parseMassKg, parseForceN, parseAngleDeg, formatCompared } from './units.mjs';
import { renderShopMarkdown } from './packet.mjs';
import { VERSION } from './version.mjs';
import { ForgeError, appendReportDiagnostic } from './diagnostics.mjs';

export const BUILDER_SCHEMAS = {
  version: VERSION,
  unitsNote: 'All lengths accept mm numbers or strings like "60 in", "5\' 6\\"", "3/4 in". Masses accept kg or "3000 lb". Forces accept N or "400 lbf". Angles accept deg or "0.2 rad".',
  builders: {
    enclosure: {
      description: '3D-printed electronics enclosure with optional wall/top/bottom cutouts (including rounded corners via 3D boolean CSG), screw bosses, recessed/flat lid, mounting ears, print-bed fit check, optional 3D edgeChamfer/edgeFillet, single-manifold boolean-unioned dual-extruder printParts, and strict 0-interference verification.',
      params: {
        title: { type: 'string', default: 'Electronics Enclosure' },
        length: { type: 'length', default: 110 },
        width: { type: 'length', default: 76 },
        height: { type: 'length', default: 36, note: 'Body height only; total outer height = height + lidThickness + lidGap.' },
        wall: { type: 'length', default: 2.6 },
        floor: { type: 'length', default: 'max(2.4, wall)' },
        cornerR: { type: 'length', default: 6, note: 'Applied with or without side cutouts via 3D boolean CSG (cornerR=0 uses fast square 4-wall construction).' },
        edgeChamfer: { type: 'length', default: 0, note: 'Optional 3D edge chamfer (mm) applied to both display and printParts.' },
        edgeFillet: { type: 'length', default: 0, note: 'Optional 3D edge fillet radius (mm) applied to both display and printParts.' },
        material: { type: 'MaterialId', default: 'pla' },
        bodyColor: { type: '[r,g,b] | "#rrggbb"', default: 'material.color', note: 'Optional body color override (0-1 or 0-255 RGB array, or hex string).' },
        lidMaterial: { type: 'MaterialId', default: 'petg' },
        lidColor: { type: '[r,g,b] | "#rrggbb"', default: 'lidMaterial.color', note: 'Optional lid color override (0-1 or 0-255 RGB array, or hex string).' },
        lidType: { type: "'recessed' | 'flat' | 'none'", default: 'recessed' },
        lidThickness: { type: 'length', default: 3.0 },
        lidClearance: { type: 'length', default: 0.35 },
        lidGap: { type: 'length', default: 0 },
        mountingEars: { type: 'boolean', default: false },
        earHoleDia: { type: 'length', default: 4.4 },
        bosses: { type: "'corners' | false | Array<{x,z,h?,insert?}>", default: 'corners', note: 'Default "corners" builds full-height corner standoffs; pass [{x,z,h?,insert?}] for exact PCB patterns (e.g. Pi 5: 58x49, h:5).' },
        pcbBosses: { type: 'Array<{x,z,h?,screw?,insert?}>', default: [], note: 'Optional internal PCB standoff bosses rendered separately from lid-screw bosses so both corner lid fasteners and PCB standoffs coexist in one enclosure.' },
        bossGussets: { type: 'boolean', default: false, note: 'When true, ties corner bosses to the nearest inner walls with thin vertical gusset ribs trimmed cleanly against inner walls and below recessed lid lips.' },
        bossScrew: { type: "'M2' | 'M2.5' | 'M3' | 'M4' | 'M5' | 'M6'", default: 'M3' },
        bossInsert: { type: 'boolean', default: false, note: 'When true, builds brass heat-set insert bosses via Solid.heatSetBoss(bossScrew, h).' },
        bossMode: { type: "'standoff' | 'lid'", default: 'standoff', note: "'lid' extends bosses flush to lid underside (Y=H), drills aligned top lid clearance holes, and labels BOM as Lid Fasteners." },
        lidCounterbore: { type: 'boolean', default: false, note: 'When bossMode is "lid" and lidThickness >= 2 mm, cuts screw-head counterbore pockets into top of lid.' },
        cutouts: { type: "Array<{face:'front'|'back'|'left'|'right'|'top'|'bottom', type:'rect'|'roundedRect'|'circle'|'slot'|'teardrop', x, y, w?, h?, r?, len?, width?, rotDeg?, overhangDeg?}>", default: [], note: 'Faces: front=+Z, back=-Z, left=-X, right=+X, top=+Y, bottom=-Y. Side faces: x=0 centered, y=0 at floor top. Top/bottom: (x,y)->(X,Z).' },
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
      description: 'Timber workbench with flush non-overlapping 4x4/2x4 framing, laminated plywood top & corner-notched shelf, 3D FEA (L/360 deflection + racking), optional knee bracing, per-section 1D lumber cut-lists, and real 2D sheet-goods nesting.',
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
        material: { type: 'MaterialId', default: 'douglas_fir', note: 'Framing wood (default douglas_fir).' },
        lowerShelf: { type: 'boolean', default: true },
        shelfHeight: { type: 'length', default: 200 },
        effectiveLengthK: { type: 'number', default: null, note: 'Optional explicit buckling effective length factor K (> 0) applied to upper leg segments L1b..L4b.' },
        bracing: { type: "'none' | 'knee'", default: 'none', note: "When 'knee', adds 4 diagonal front/back knee braces (FEA + flush mitered solids + cut-list) to clear sway-column warnings." },
        lumberStockLen: { type: 'length', default: 2438 },
        sheetW: { type: 'length', default: 2440 },
        sheetH: { type: 'length', default: 1220 },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0, note: 'Total end-trim deducted per stock length before packing.' },
        sheetGap: { type: 'length', default: null, note: 'Optional CNC spacing between nested sheet panels (overrides nest kerf without changing lumber cut-list kerf).' },
        sheetMargin: { type: 'length', default: 6 },
        combos: { type: 'Array<{name, factors}> | Record<string, number|Record<string, number>>', default: '{ Live: 1.0, Rack: 1.0 }' },
        joints: { type: 'Array<JointSpec>', default: '2 leg-apron carriage bolt checks', note: 'Members: L1a..L4b, AF1/AF2, AB1/AB2, AL/AR, CM, SF/SB (SF1..3/SB1..3 knee), SL/SR, KB_*.' },
        minSafetyFactor: { type: 'number', default: 2.0 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
        enforceL360: { type: 'boolean', default: true },
        strictInterference: { type: 'boolean', default: true },
      },
      example: { kind: 'workbench', length: '5 ft', depth: '24 in', height: '34 in', load: '400 lbf', racking: '100 lbf' },
    },
    trailer: {
      description: 'Welded HSS steel utility trailer frame with mitered A-frame tongue, payload-scaled running gear, 3D FEA under dynamic road + optional braking/sway loads, real CG & tongue-weight % solver, and per-section 20 ft tube cut-lists.',
      params: {
        title: { type: 'string', default: 'Welded Trailer FEA' },
        deckLength: { type: 'length', default: 2438 },
        deckWidth: { type: 'length', default: 1524 },
        tongueLength: { type: 'length', default: 1150 },
        axleOffsetPct: { type: 'number', default: 63 },
        payload: { type: 'mass', default: 1134 },
        frontPayload: { type: 'mass', default: 0, note: 'Optional tongue-mounted cargo mass (e.g. toolbox/propane) included in both FEA and CG/tongue-weight balance.' },
        frontPayloadX: { type: 'length', default: '-tongueLength * 0.45', note: 'Optional X coordinate of frontPayload (mm; hitch is at -tongueLength, deck front at 0).' },
        brakeG: { type: 'number', default: 0, note: 'Optional longitudinal braking deceleration in g (adds horizontal FX "Brake" load case/combo to exercise tongue compression buckling).' },
        swayG: { type: 'number', default: 0, note: 'Optional lateral cornering/sway acceleration in g (adds horizontal FZ "Sway" load case/combo).' },
        dynFactor: { type: 'number', default: 1.5 },
        railSection: { type: 'SectionId', default: 'rhs_2x3x0120' },
        crossSection: { type: 'SectionId', default: 'shs_2x2x0120' },
        material: { type: 'MaterialId', default: 'steel_a500b' },
        tireDiameter: { type: 'length', default: '530 (<500 kg) | 650', note: 'Optional tire outer diameter override (mm or length string).' },
        tireWidth: { type: 'length', default: '145 (<500 kg) | 175', note: 'Optional tire section width override (mm or length string).' },
        fenders: { type: 'boolean', default: false, note: 'When true, adds non-overlapping 3-panel welded steel fenders + mounting brackets clearing the tires by >= 50 mm vertically and radially.' },
        steelStockLen: { type: 'length', default: 6096 },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0, note: 'Total end-trim deducted per stock length before packing.' },
        combos: { type: 'Array<{name, factors}> | Record<string, number|Record<string, number>>', default: '{ Dead: 1.0, Payload: dynFactor } (adds Brake, Sway, Brake+Sway, Bump_Brake_Sway when brakeG/swayG > 0)' },
        joints: { type: 'Array<JointSpec>', default: '3 fillet weld checks (tongue_L, tongue_R, cross_0)' },
        minSafetyFactor: { type: 'number', default: 1.5 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
        targetTongueMinPct: { type: 'number', default: 10 },
        targetTongueMaxPct: { type: 'number', default: 15 },
      },
      example: { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '3000 lb', axleOffsetPct: 63 },
    },
    planter: {
      description: 'Raised lumber planter box with non-overlapping slats, floor ledger cleats, actual 1×4 drainage slats, mitered 45° top cap rails, wet soil gravity + K0 lateral pressure FEA, default #10 SS screw joint checks, and per-section 1D stock cut-lists.',
      params: {
        title: { type: 'string', default: 'Cedar Planter Box' },
        length: { type: 'length', default: 1200, note: 'Frame footprint; mitered top cap overhangs +14 mm/side (+28 mm overall).' },
        width: { type: 'length', default: 500, note: 'Frame footprint; mitered top cap overhangs +14 mm/side (+28 mm overall).' },
        height: { type: 'length', default: 480, note: 'Overall height (top of cap). Omit when using interiorDepth to auto-size height = floorTopY + interiorDepth.' },
        interiorDepth: { type: 'length', default: null, note: 'Optional planting cavity depth above drainage floor to top rim; when set without height, auto-sizes overall height = floorTopY + interiorDepth.' },
        soilDepth: { type: 'length', default: null, note: 'Optional wet soil depth for gravity + K0 lateral pressure FEA (defaults to cavity minus ~29 mm below cap). Fails ok=false if exceeding planting cavity.' },
        legClearance: { type: 'length', default: 40, note: 'Ground clearance below bottom wall slat and floor ledger cleats (set 0 for low-profile ground-contact box).' },
        material: { type: 'MaterialId', default: 'cedar_western_red' },
        postMaterial: { type: 'MaterialId', default: 'material', note: 'Optional separate material for corner posts (e.g. "pressure_treated" while slats remain "cedar_western_red").' },
        postSection: { type: 'SectionId', default: 'lumber_4x4', note: 'Rectangular posts orient wide face along Z when interiorW - 2*postWide >= 40 mm, else flip wide face along X to preserve drainage floor clearance.' },
        slatSection: { type: 'SectionId', default: 'lumber_1x6', note: 'Auto-selects 2.5" screws (1x) or 3" screws (2x); rips slats to fit height cleanly when needed.' },
        slatGap: { type: 'length', default: 3, note: 'Vertical gap/reveal between horizontal wall slats (mm; 0 for tight edge-to-edge).' },
        capSection: { type: 'SectionId | "none"', default: 'lumber_2x4', note: 'Top cap profile (+14 mm/side overhang, +28 mm overall). Pass "none" to omit top cap rails.' },
        capJoinery: { type: "'miter' | 'butt'", default: 'miter', note: "Use 'butt' for zero-miter 90° circular-saw top cap rails." },
        drainSection: { type: 'SectionId', default: 'lumber_1x4', note: 'Section used for floor ledger cleats and drainage slats (e.g. "cedar_picket", "lumber_1x2" for narrow boxes).' },
        stockLen: { type: 'length', default: 2438 },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0, note: 'Total end-trim deducted per stock length before packing.' },
        endTrimBySection: { type: 'Record<string, length>', default: null, note: 'Optional per-section end-trim overrides (e.g. { lumber_2x4: "1 in", cedar_picket: 0 }).' },
        joints: { type: 'Array<JointSpec>', default: '2 bottom-rail post fastener checks (#10 SS deck screws)' },
        minSafetyFactor: { type: 'number', default: 1.5 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
      },
      example: { kind: 'planter', length: '4 ft', width: '20 in', height: '19 in' },
    },
    fountain: {
      description: 'Cast-concrete revolved garden fountain basin with optional pedestal tier or elevated birdbath pedestal, 2-part split casting mold (revolved or 3D boolean cavity) with per-part pullAxis, and mold-draft / undercut DFM.',
      params: {
        title: { type: 'string', default: 'Cement Fountain + Mold' },
        basinRadius: { type: 'length', default: 210 },
        basinHeight: { type: 'length', default: 175 },
        wallThick: { type: 'length', default: 28 },
        draftDeg: { type: 'angle', default: 6 },
        minDraftDeg: { type: 'angle', default: 3, note: 'Minimum required mold draft angle (deg) for mold_draft DFM check.' },
        includePedestal: { type: 'boolean', default: true },
        pedestalMode: { type: "'base' | 'elevated'", default: 'base', note: "Use 'elevated' (or provide pedestalHeight) to place a tapered pedestal from Y=0 to Y=pedestalHeight under the basin." },
        pedestalHeight: { type: 'length', default: null, note: 'Optional elevated pedestal height; triggers elevated pedestal mode when set.' },
        pedestalBottomRadius: { type: 'length', default: null, note: 'Optional bottom radius of elevated tapered pedestal.' },
        pedestalTopRadius: { type: 'length', default: null, note: 'Optional top radius of elevated tapered pedestal.' },
        includeMold: { type: 'boolean', default: true },
        moldMode: { type: "'revolve' | 'boolean'", default: 'revolve', note: "'boolean' subtracts the filled exterior basin contour from a cylindrical flask and splits left/right. Sets per-part pullAxis (±Z revolve, ±X boolean)." },
        moldGap: { type: 'length', default: 70 },
      },
      example: { kind: 'fountain', basinRadius: '8.5 in', basinHeight: '7 in', draftDeg: 6 },
    },
    frame: {
      description: 'General declarative 3D structural frame with auto-generated watertight beam solids, optional flat or sloped deck plate, FEA solver (incl. dual-axis Ky/Kz buckling), and per-section 1D stock cut-lists with continuousGroups / mergeCollinearCuts and realistic diagonal miter angles.',
      params: {
        title: { type: 'string', default: 'Structural Frame' },
        domain: { type: 'DomainKind', default: 'auto ("wood_frame" if all member materials are wood, else "steel_frame")' },
        nodes: { type: 'Record<string, [x, y, z]>', default: {} },
        supports: { type: "Record<string, 'fixed'|'pinned'|'roller_y'|'roller_yz'|boolean[6]>", default: {} },
        material: { type: 'MaterialId', default: 'steel_a500b' },
        section: { type: 'SectionId | {b, h, t?}', default: 'rhs_2x3x0120' },
        sections: { type: 'Record<string, {b, h, t?} | SectionProps>', default: null, note: 'Optional named custom rectangular/HSS sections converted via Catalog.sections.customRect(b, h, t).' },
        members: { type: 'Array<{name, ni, nj, material?, section?, rotationDeg?, releases?, effectiveLengthK?, effectiveLengthKy?, effectiveLengthKz?, miterStart?, miterEnd?}>', default: [], note: 'rotationDeg=0 puts section height h vertical in the XY bending plane; section accepts a Catalog ID, key in sections, or inline {b,h,t?}. effectiveLengthK accepts a number or {k?, ky?, kz?}. Cut-lists use node-to-node centerlines (isCenterline=true) and auto-compute acute diagonal miter angles preferring vertical-coplanar/orthogonal peers within [0, 65] deg.' },
        continuousGroups: { type: 'string[][]', default: null, note: 'Explicit chains of same-section members merged into single continuous cut items summing lengths with outer end miters.' },
        mergeCollinearCuts: { type: 'boolean', default: false, note: 'When true, auto-merges collinear (|dot| > 0.999) same-section same-material member chains sharing degree-2 nodes into continuous cut items.' },
        loads: { type: "Array<{kind:'nodal'|'memberPoint'|'memberDist', target, dir, mag?|w1?, w2?, x?, x1?, x2?, caseName?}>", default: [] },
        addSelfWeight: { type: 'boolean', default: false, note: 'Applies member gravity distributed loads under caseName "Dead" (or per-member caseName). Include "Dead" in combo/combos factors to activate.' },
        combo: { type: 'Record<string, number>', default: { Default: 1.0 } },
        combos: { type: 'Array<{name, factors}> | Record<string, Record<string, number>>', default: null },
        joints: { type: 'Array<{label?, type?:"weld"|"bolt"|"pin"|"wood_screw"|"lag_bolt"|"pocket_screw"|"pocket_hole", fastener?, stockThickMm?, member, end?:"i"|"j", forces?, legMm?, weldGrade?, fExx?, pattern?:"all_around"|"two_parallel"|"single", connectedMember?, matingWallMm?, b?, h?, length?, diaMm?, count?, shearPlanes?, grade?, fUb?, threadsInShear?, axialInShear?, plateThickMm?, plateFu?, spacingMm?, embedMm?, woodSg?, woodCheck?}>', default: null, note: 'Welds: AWS D1.1 0.6*FEXX. Pins: type:"pin". Wood/pocket: fastener, stockThickMm, NDS withdrawal/Z/prying/15°.' },
        stockLen: { type: 'length', default: 6096 },
        stockLenBySection: { type: 'Record<string, length>', default: null, note: 'Optional per-section stock length overrides (e.g. { shs_2x2x0188: "4 ft" }).' },
        deck: { type: '{thickness, material?, xMin?, xMax?, zMin?, zMax?, y?, slopeDeg?, slopeAxis?, pitch?, yFront?, yBack?, yLeft?, yRight?}', default: null, note: 'Optional solid flat or sloped deck plate resting on top of the frame/rafters (computes sloped length dx/cos or dz/cos and rotates via rotateX/rotateZ; sets allowOverlap when explicit y or sloped).' },
        kerf: { type: 'length', default: 3.2 },
        endTrim: { type: 'length', default: 0, note: 'Total end-trim deducted per stock length before packing.' },
        endTrimBySection: { type: 'Record<string, length>', default: null, note: 'Optional per-section end-trim overrides.' },
        minSafetyFactor: { type: 'number', default: 1.5 },
        minBucklingSF: { type: 'number', default: 'minSafetyFactor' },
        minJointSF: { type: 'number', default: 1.0 },
        maxDeflectionRatio: { type: 'number', default: 180, note: 'Advisory L/180 serviceability guideline; enforced (ok=false) when explicitly provided.' },
        maxDeflectionMm: { type: 'length', default: null, note: 'Optional explicit deflection hard limit in mm.' },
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
      description: 'General declarative multi-part CAD assembly supporting $vars, sectionGroups, boxes, cylinders, spheres, extrusions (incl. teardrop & pre-extrude CNC dogbones), revolves, wallWithCutouts, beams, hardware/fastener primitives, 3D boolean CSG, chamfer/fillet/shell modifiers, slicer/DFM/explode metadata (pullAxis, printOrient, explodeDir), slicer-native 3MF metadata, placement helpers, named ports, reusable parametric/COTS components (via components[] or parts[] {use}), optional fea/poses (multi-stage & parent-child)/cutList (incl. fromBeams)/sheetNest/polyNest (incl. fromParts)/trailerBalance/stability.',
      params: {
        title: { type: 'string', default: 'Custom Assembly' },
        domain: { type: 'DomainKind', default: 'generic' },
        vars: { type: 'Record<string, any>', default: null, note: 'Optional parametric variables; exact string "$varName" anywhere inside parts/ports/components/fea/cutList/sheetNest/polyNest/poses/stability/trailerBalance is recursively substituted.' },
        sectionGroups: { type: 'Record<string, SectionId | {b,h,t?}>', default: null, note: 'Named section groups inherited by parts and FEA members specifying sectionGroup. Also automatically swept by optimizeDesign().' },
        ports: {
          type: 'Array<{name, origin, axis?, normal?, xHint?, part?, kind?, dia?, thread?, clearLen?, meta?}>',
          default: [],
          note: 'Optional named 3D attachment ports registered via asm.addPort(name, spec); origin/dia/clearLen accept mm numbers or length strings.',
        },
        components: {
          type: 'Array<{use, as?, params?, at?, mount?, flip?, spinDeg?, offset?, upHint?, allowFloating?}>',
          default: [],
          note: 'Optional registered parametric/COTS component or preset instances placed via asm.addComponent(use, params, opts).',
        },
        parts: {
          type: 'Array<{name, shape, sectionGroup?, ...} | {use, as?, params?, at?, mount?, flip?, spinDeg?, offset?, upHint?, allowFloating?}>',
          default: [],
          note: 'Entries with {use: "<componentOrPresetId>", ...} delegate to asm.addComponent(). shape:"extrude" extrudes along +Y and supports dogbone ("dogbone"|"tbone_x"|"tbone_y"|{mode,toolRadius}) + toolRadius applied before extrude. shape:"revolve" requires rings (or profile) as [[r,y],...]. sectionGroup inherits from top-level sectionGroups. Forwarded metadata: pullAxis, printOrient, explodeDir. Order: primitive -> rotate -> chamfer/fillet/shell -> placement -> inline booleans -> slicerMeta.',
        },
        fea: {
          type: '{nodes, supports, material?, section?, sections?, members, loads?, addSelfWeight?, combo?, combos?, joints?, minSafetyFactor?, minBucklingSF?, minJointSF?, maxDeflectionMm?, maxDeflectionRatio?}',
          default: null,
          note: 'Optional 3D FEA solved with assembly; members support sectionGroup and effectiveLengthKy/effectiveLengthKz (or effectiveLengthK:{k,ky,kz}). fea.sections defines custom {b,h,t?} profiles.',
        },
        poseSweepSteps: { type: 'number', default: 0, note: 'Default pose sweep steps (0..24).' },
        poses: { type: 'Record<string, PoseCfg>', default: null, note: 'Flat part map or {sweepSteps?, stages?, transforms:{part:{pivot?, rotate?, translate?, tRange?, stage?, stages?, parent?, visible?, hidden?, trackBetween?:{a,b,anchorEnd?,mode?,rodPart?,minLen?,maxLen?,offsetA?,offsetB?,applyToBase?}}}}.' },
        cutList: {
          type: '{items?, fromBeams?, stockLen, stockLenBySection?, kerf?, endTrim?, endTrimBySection?}',
          default: null,
          note: 'items: Array<number | lengthString | {label?, name?, length|len, qty?|count?, section?, miterStart?, miterEnd?, material?, note?}>. fromBeams:true auto-collects non-keepout shape:"beam" parts routed through _bdOptimizeCutListsBySection.',
        },
        sheetNest: {
          type: '{items, sheetW, sheetH, kerf?, sheetGap?, margin?, allowRotate?}',
          default: null,
          note: 'items: Array<{label?, name?, w|width, h|height, qty?|count?, allowRotate?, material?, note?}>. Lengths accept numbers (mm) or unit strings; qty/count must be integer >= 1.',
        },
        polyNest: {
          type: '{items?, fromParts?, qty?, qtyByPart?, sheetW, sheetH, kerf?, sheetGap?, margin?, rotationSteps?, allowHoles?}',
          default: null,
          note: 'fromParts: true or part name array extracts 2D profiles via solid.extractProfile2D() (preserving boolean cutouts & dogbones). items accepts rings/outer/polygon/profile [+ holes], crossSection, xy/offsets, or w/h.',
        },
        trailerBalance: {
          type: '{components?|masses?, hitchX, axleX}',
          default: null,
          note: 'Declarative axle/hitch CG & tongue-weight solver wired to asm.withTrailerBalance(). masses/components accept {name?, massKg|mass, x} with unit strings.',
        },
        stability: {
          type: '{loads?, tippingForceN?|tippingForce?, heightY?|height?, directions?, minTippingSF?}',
          default: null,
          note: 'Declarative CG tipping / stability check wired to asm.withStability(). loads accept {name?, massKg|mass, pos:[x,y,z]}.',
        },
        bom: { type: 'Array<{item, qty, note?}>', default: [] },
        checkInterference: { type: 'boolean', default: true },
        interferenceTolMm: { type: 'number', default: 0.15, min: 0 },
        checkDraft: { type: 'boolean', default: false, note: 'Also measure mold draft outside cast_cement, including alongside print overhangs.' },
        strictInterference: { type: 'boolean', default: false },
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
    'addMembers', 'removeMembers', 'updateMembers',
    'addJoints', 'removeJoints', 'updateJoints',
    'addLoads', 'removeLoads', 'updateLoads',
    'removeNodes',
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

export function patchSpec(baseSpec, patch = {}) {
  const out = _bdClone(baseSpec || {});
  const p = patch && typeof patch === 'object' ? patch : {};
  const specialKeys = new Set([
    'addCutouts', 'removeCutoutIndex', 'updateCutouts',
    'addParts', 'removeParts', 'updateParts',
    'addMembers', 'removeMembers', 'updateMembers',
    'addJoints', 'removeJoints', 'updateJoints',
    'addLoads', 'removeLoads', 'updateLoads',
    'removeNodes',
  ]);

  // Apply order: non-special deep-merge -> updates on existing items -> removes -> adds.
  for (const [k, v] of Object.entries(p)) {
    if (specialKeys.has(k)) continue;
    if (_bdIsPlainObj(v) && _bdIsPlainObj(out[k])) {
      out[k] = _bdDeepMerge(out[k], v);
    } else {
      out[k] = _bdClone(v);
    }
  }

  // Updates on existing items (evaluated before removes/adds so names and indices match baseSpec).
  if (p.updateCutouts !== undefined && p.updateCutouts !== null) {
    const next = _bdApplyIndexedUpdates(out.cutouts, p.updateCutouts, 'cutout');
    if (next !== undefined) out.cutouts = next;
  }
  if (p.updateParts !== undefined && p.updateParts !== null) {
    const next = _bdApplyNamedUpdates(out.parts, p.updateParts, 'name', 'part');
    if (next !== undefined) out.parts = next;
  }
  if (p.updateMembers !== undefined && p.updateMembers !== null) {
    const next = _bdApplyNamedUpdates(out.members, p.updateMembers, 'name', 'member');
    if (next !== undefined) out.members = next;
  }
  if (p.updateJoints !== undefined && p.updateJoints !== null) {
    const next = _bdApplyNamedUpdates(out.joints, p.updateJoints, 'label', 'joint');
    if (next !== undefined) out.joints = next;
  }
  if (p.updateLoads !== undefined && p.updateLoads !== null) {
    const next = _bdApplyIndexedUpdates(out.loads, p.updateLoads, 'load');
    if (next !== undefined) out.loads = next;
  }

  // Removes.
  if (Array.isArray(p.removeCutoutIndex) || typeof p.removeCutoutIndex === 'number') {
    const rm = new Set(Array.isArray(p.removeCutoutIndex) ? p.removeCutoutIndex : [p.removeCutoutIndex]);
    out.cutouts = (Array.isArray(out.cutouts) ? out.cutouts : []).filter((_, i) => !rm.has(i));
  }
  if (Array.isArray(p.removeParts) && p.removeParts.length > 0) {
    const rm = new Set(p.removeParts);
    out.parts = (Array.isArray(out.parts) ? out.parts : []).filter((item) => !rm.has(item?.name));
  }
  if (Array.isArray(p.removeMembers) && p.removeMembers.length > 0 && Array.isArray(out.members)) {
    const rm = new Set(p.removeMembers);
    out.members = out.members.filter((item) => !rm.has(item?.name));
  }
  if (Array.isArray(p.removeJoints) && p.removeJoints.length > 0 && Array.isArray(out.joints)) {
    const rm = new Set(p.removeJoints);
    out.joints = out.joints.filter((item) => !rm.has(item?.label));
  }
  if (Array.isArray(p.removeLoads) && p.removeLoads.length > 0 && Array.isArray(out.loads)) {
    const rm = new Set(p.removeLoads);
    out.loads = out.loads.filter((_, i) => !rm.has(i));
  }
  if (Array.isArray(p.removeNodes) && p.removeNodes.length > 0) {
    for (const nodeName of p.removeNodes) {
      if (_bdIsPlainObj(out.nodes)) delete out.nodes[nodeName];
      if (_bdIsPlainObj(out.supports)) delete out.supports[nodeName];
    }
  }

  // Adds.
  if (Array.isArray(p.addCutouts) && p.addCutouts.length > 0) {
    out.cutouts = [...(Array.isArray(out.cutouts) ? out.cutouts : []), ..._bdClone(p.addCutouts)];
  }
  if (Array.isArray(p.addParts) && p.addParts.length > 0) {
    out.parts = [...(Array.isArray(out.parts) ? out.parts : []), ..._bdClone(p.addParts)];
  }
  if (Array.isArray(p.addMembers) && p.addMembers.length > 0) {
    out.members = [...(Array.isArray(out.members) ? out.members : []), ..._bdClone(p.addMembers)];
  }
  if (Array.isArray(p.addJoints) && p.addJoints.length > 0) {
    out.joints = [...(Array.isArray(out.joints) ? out.joints : []), ..._bdClone(p.addJoints)];
  }
  if (Array.isArray(p.addLoads) && p.addLoads.length > 0) {
    out.loads = [...(Array.isArray(out.loads) ? out.loads : []), ..._bdClone(p.addLoads)];
  }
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
  const L = _bdNumLen(raw.length, 110);
  const W = _bdNumLen(raw.width, 76);
  const H = _bdNumLen(raw.height, 36);
  const t = Math.max(1.0, _bdNumLen(raw.wall, 2.6));
  const floorT = Math.max(1.2, _bdNumLen(raw.floor, Math.max(2.4, t)));
  const R = Math.max(0, Math.min(_bdNumLen(raw.cornerR, 6), Math.min(L, W) * 0.28));
  const matId = raw.material || 'pla';
  const lidMatId = raw.lidMaterial || 'petg';
  const mat = Catalog.materials[matId] || Catalog.materials.pla;
  const lidMat = Catalog.materials[lidMatId] || Catalog.materials.petg;
  const bodyCol = _bdParseColor(raw.bodyColor, mat.color);
  const lidCol = _bdParseColor(raw.lidColor, lidMat.color);
  const lidType = raw.lidType || 'recessed';
  const lidThick = Math.max(1.2, _bdNumLen(raw.lidThickness, 3.0));
  const lidClear = Math.max(0.1, _bdNumLen(raw.lidClearance, 0.35));
  const lidGap = Math.max(0, _bdNumLen(raw.lidGap, 0));
  const mountingEars = Boolean(raw.mountingEars);
  const earHoleDia = Math.max(2.0, _bdNumLen(raw.earHoleDia, 4.4));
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
  const rawPcbBosses = Array.isArray(raw.pcbBosses) ? raw.pcbBosses : [];
  const bedW = _bdNumLen(raw.bedW, 250);
  const bedD = _bdNumLen(raw.bedD, 210);
  const strictInterference = raw.strictInterference !== false;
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
  const L = _bdNumLen(raw.length, 1524);
  const D = _bdNumLen(raw.depth, 610);
  const H = _bdNumLen(raw.height, 865);
  const loadN = parseForceN(raw.load ?? raw.loadN, 1800);
  const rackN = parseForceN(raw.racking ?? raw.rackingN, 450);
  const topPlies = Math.max(1, Math.round(Number(raw.topPlies ?? 2)));
  const plyT = _bdNumLen(raw.plyThickness, 19.05);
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
  const lumberStockLen = _bdNumLen(raw.lumberStockLen, 2438);
  const sheetW = _bdNumLen(raw.sheetW, 2440);
  const sheetH = _bdNumLen(raw.sheetH, 1220);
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

function _bdBuildTrailer(forge, raw) {
  const { CrossSection, Solid, FrameModel, Catalog } = forge;
  const L = _bdNumLen(raw.deckLength, 2438);
  const W = _bdNumLen(raw.deckWidth, 1524);
  const tongueL = _bdNumLen(raw.tongueLength, 1150);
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
  const steelStockLen = _bdNumLen(raw.steelStockLen, 6096);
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
  report.bom = [
    ...steelBom,
    { item: axleBomLabel, qty: '1 kit', note: `Axle load ${report.balance.axleLoadKg.toFixed(0)} kg (${axleGearMassKg} kg gear)` },
    ...(hasFenders ? [{ item: 'Welded Steel Trailer Fenders (3-panel + brackets)', qty: '1 pair', note: `11-ga (~${fenderMassKg.toFixed(1)} kg), 55 mm tire clearance` }] : []),
    { item: '2" Class III A-Frame Coupler + Chains', qty: '1 set', note: `Hitch ${report.balance.hitchLoadKg.toFixed(0)} kg (${report.balance.tongueWeightPct.toFixed(1)}%)` },
    { item: 'ER70S-6 MIG Wire (.035")', qty: '2 lb', note: 'Full perimeter fillet welds' },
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
  const L = _bdNumLen(raw.length, 1200);
  const W = _bdNumLen(raw.width, 500);
  const matId = raw.material || 'cedar_western_red';
  const postMatId = raw.postMaterial || matId;
  const postSecId = raw.postSection || 'lumber_4x4';
  const slatSecId = raw.slatSection || 'lumber_1x6';
  const hasCap = raw.capSection !== 'none' && raw.capSection !== null && raw.capSection !== false;
  const capSecId = hasCap ? (raw.capSection || 'lumber_2x4') : 'none';
  const capJoinery = String(raw.capJoinery || 'miter').toLowerCase() === 'butt' ? 'butt' : 'miter';
  const drainSecId = raw.drainSection || 'lumber_1x4';
  const stockLen = _bdNumLen(raw.stockLen, 2438);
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
  const drainSec = Catalog.sections[drainSecId] || Catalog.sections.lumber_1x4;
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
  const reqInterior = raw.interiorDepth !== undefined && raw.interiorDepth !== null ? _bdNumLen(raw.interiorDepth, null) : null;
  const hasExplicitH = raw.height !== undefined && raw.height !== null;
  const H = (reqInterior !== null && !hasExplicitH) ? (floorTopY + reqInterior) : _bdNumLen(raw.height, 480);

  const availH = Math.max(40, H - capT - legClearance);
  const hasSlatGap = raw.slatGap !== undefined && raw.slatGap !== null;
  const reveal = hasSlatGap ? Math.max(0, _bdNumLen(raw.slatGap, 3)) : 3;
  const slatRows = hasSlatGap
    ? Math.max(1, Math.ceil((availH + reveal) / (slatH + reveal)))
    : Math.max(2, Math.ceil(availH / (slatH + 4)));
  const sh = Math.max(10, Math.min(slatH, (availH - reveal * (slatRows - 1)) / slatRows));
  const pitch = slatRows > 1 ? (availH - sh) / (slatRows - 1) : availH;

  const interiorL = Math.max(60, L - 2 * slatT);
  const interiorW = Math.max(60, W - 2 * slatT);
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
  const R = _bdNumLen(raw.basinRadius, 210);
  const H = _bdNumLen(raw.basinHeight, 175);
  const tw = _bdNumLen(raw.wallThick, 28);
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

  for (const ld of (cfg.loads || [])) {
    const caseName = ld.caseName || 'Default';
    if (!combo[caseName] && cfg.combo === undefined && cfg.combos === undefined) combo[caseName] = 1.0;
    if (ld.kind === 'nodal') {
      fm.addNodalLoad(ld.target, ld.dir, parseForceN(ld.mag, 0), caseName);
    } else if (ld.kind === 'memberPoint') {
      fm.addMemberPtLoad(ld.target, ld.dir, parseForceN(ld.mag, 0), _bdNumLen(ld.x, 0), caseName);
    } else if (ld.kind === 'memberDist') {
      const w1 = Number(ld.w1 ?? 0);
      const w2 = Number(ld.w2 ?? w1);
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
      appendReportDiagnostic(report, 'FEA_DEFLECTION_LIMIT', {
        severity: hasExplicitDefl ? 'blocker' : 'warning',
        actual,
        expected: `<= ${limitText} mm`,
        message: `Max deflection ${actualText} mm exceeds ${hasExplicitMm ? 'limit' : `L/${deflRatio} serviceability guideline`} (${limitText} mm, span ${Math.round(refSpanMm)} mm).`,
        fix: 'Increase bending stiffness (deeper section, add knee braces/guys, or shorten cantilever span) to reduce deflection.',
      });
      if (hasExplicitDefl) report.ok = false;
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
    }, rotDeg), { allowOverlap: true });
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
      let yCenterCL;
      let perpOffset = topHalfH + deckThick * 0.5;
      if (hasExplicitY) {
        yCenterCL = _bdNumLen(deckSpec.y, maxNY);
        perpOffset = deckThick * 0.5;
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
        if (Number.isFinite(maxBackNodeY) && yBack >= maxBackNodeY + topHalfH * 0.5) perpOffset = deckThick * 0.5;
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
        if (Number.isFinite(maxLeftNodeY) && yLeft >= maxLeftNodeY + topHalfH * 0.5) perpOffset = deckThick * 0.5;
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
      asm.add(solid, { allowOverlap: true });
      deckMassKg = sxBox * deckThick * szBox * (deckMat.rho || 0.68e-6);
      deckMatName = deckMat.name;
      deckThickMm = deckThick;
      deckDimsTxt = `${Math.round(sxBox)}×${Math.round(szBox)} mm (${deckSlopeDegApplied}° slope)`;
    } else {
      const deckY = hasExplicitY ? _bdNumLen(deckSpec.y, maxNY + topHalfH) : (maxNY + topHalfH);
      asm.add(Solid.box(dx, deckThick, dz, true, {
        name: 'deck_plate', color: deckMat.color, roughness: deckMat.roughness ?? 0.62, metalness: deckMat.metalness ?? 0.0, material: deckMat.name,
      }).translate(cx, deckY + deckThick * 0.5, cz), { allowOverlap: hasExplicitY });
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
  'extruder', 'plate', 'wallLoops', 'infillPct', 'support', 'filamentType', 'slicerMeta',
  'feaMember', 'feaMembers',
  'restOnFloor', 'placeOnTopOf', 'gap', 'align', 'rotate', 'translate',
  'color', 'material', 'roughness', 'metalness', 'role', 'allowFloating', 'allowOverlap', 'exportable', 'dfm',
]);
const _bdAssemblyPartAliases = {
  size: 'sx/sy/sz',
  at: 'translate',
  pos: 'translate',
  position: 'translate',
  rot: 'rotate',
};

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
    const m = val.match(/^\$([A-Za-z_][A-Za-z0-9_]*)$/);
    if (m && Object.prototype.hasOwnProperty.call(vars, m[1])) {
      return _bdResolveVars(_bdClone(vars[m[1]]), vars, depth + 1);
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

  const asm = forge.assembly(title, { bom: Array.isArray(raw.bom) ? raw.bom : [] });
  const solidMap = new Map();
  const partMetaMap = new Map();
  const beamCuts = [];
  const modWarnings = [];
  const partKeyWarnings = [];
  const partKeyHints = [];
  const deferredPartComponents = [];
  const isFlatSheetKit = Boolean(resolvedPolyNest?.items || resolvedPolyNest?.fromParts || resolvedSheetNest?.items);

  for (let i = 0; i < resolvedParts.length; i++) {
    const p = resolvedParts[i];
    if (p && typeof p.use === 'string') {
      deferredPartComponents.push(p);
      continue;
    }
    const name = p.name || `part_${i + 1}`;
    _bdWarnItemKeys(
      `assembly part "${name}"`,
      p,
      _bdAssemblyPartKeys,
      _bdAssemblyPartAliases,
      partKeyWarnings,
      partKeyHints,
      'BUILDER_SCHEMAS.builders.assembly.params.parts',
    );
    if (p.sectionGroup !== undefined && p.sectionGroup !== null && p.sectionGroup !== '') {
      if (secGroups && Object.prototype.hasOwnProperty.call(secGroups, p.sectionGroup)) {
        if (p.section === undefined || p.section === null) {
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
    const sh = p.shape || 'box';
    if (sh === 'box') {
      s = Solid.box(_bdNumLen(p.sx ?? p.w, 40), _bdNumLen(p.sy ?? p.h, 20), _bdNumLen(p.sz ?? p.d, 40), p.centered !== false, meta);
    } else if (sh === 'cylinder') {
      s = Solid.cylinder(_bdNumLen(p.h ?? p.height, 40), _bdNumLen(p.rBot ?? p.r, 15), _bdNumLen(p.rTop ?? p.rBot ?? p.r, 15), p.segs || 32, Boolean(p.centered), meta);
    } else if (sh === 'sphere') {
      s = Solid.sphere(_bdNumLen(p.r ?? p.radius, 20), p.segs || 28, p.stacks || 16, meta);
    } else if (sh === 'extrude') {
      let cs;
      if (p.profile === 'circle') {
        cs = CrossSection.circle(_bdNumLen(p.r, 20), p.segs || 32);
      } else if (p.profile === 'teardrop') {
        cs = CrossSection.teardrop(_bdNumLen(p.r, 5), parseAngleDeg(p.overhangDeg, 45), p.segs || 24);
      } else if (p.profile === 'roundedRect') {
        cs = CrossSection.roundedRect(_bdNumLen(p.w, 60), _bdNumLen(p.h, 40), _bdNumLen(p.r, 5), 6, true);
      } else if (Array.isArray(p.profile) || Array.isArray(p.rings)) {
        const src = Array.isArray(p.profile) ? p.profile : p.rings;
        if (src.length === 0) {
          throw new Error(`Assembly part "${name}" (shape: "extrude") received an empty profile/rings array. Pass [[x,y], ...] (>=3 points) or [[[x,y], ...]], or profile: "circle" | "teardrop" | "roundedRect".`);
        }
        const isMultiRing = Array.isArray(src[0]?.[0]);
        const ringList = isMultiRing ? src : [src];
        for (const ring of ringList) {
          if (!Array.isArray(ring) || ring.length < 3 || !ring.every((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))) {
            throw new Error(`Assembly part "${name}" (shape: "extrude") has invalid profile/rings geometry. Each ring must be an array of at least 3 finite [x, y] coordinate pairs.`);
          }
        }
        cs = CrossSection.from(src);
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
      s = cs.extrude(_bdNumLen(p.height ?? p.depth, 10)).withMeta(meta);
    } else if (sh === 'revolve') {
      const revSrc = p.rings ?? p.profile;
      const isRevObj = Boolean(revSrc && typeof revSrc === 'object' && !Array.isArray(revSrc) && revSrc.xy && revSrc.offsets);
      if (!isRevObj && (!Array.isArray(revSrc) || revSrc.length === 0)) {
        throw new Error(`Assembly part "${name}" (shape: "revolve") requires "rings" (or "profile") as [[r, y], ...].`);
      }
      if (Array.isArray(revSrc)) {
        const isMultiRev = Array.isArray(revSrc[0]?.[0]);
        const revRingList = isMultiRev ? revSrc : [revSrc];
        for (const ring of revRingList) {
          if (!Array.isArray(ring) || ring.length < 3 || !ring.every((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))) {
            throw new Error(`Assembly part "${name}" (shape: "revolve") has invalid rings/profile geometry. Each ring must be an array of at least 3 finite [r, y] coordinate pairs.`);
          }
        }
      }
      const revCs = CrossSection.from(revSrc);
      if (revCs.isEmpty()) {
        throw new Error(`Assembly part "${name}" (shape: "revolve") produced an empty CrossSection from rings/profile.`);
      }
      s = revCs.revolve(p.segs || 36, parseAngleDeg(p.deg, 360)).withMeta(meta);
    } else if (sh === 'wallWithCutouts') {
      const cuts = (p.cutouts || []).map(_bdParseCutout);
      s = Solid.wallWithCutouts(_bdNumLen(p.w ?? p.width, 80), _bdNumLen(p.h ?? p.height, 30), _bdNumLen(p.t ?? p.thickness, 3), cuts, meta);
    } else if (sh === 'counterbore') {
      s = Solid.counterboreHole(p.fastener || 'm3', _bdNumLen(p.depth ?? p.height ?? p.h, 10), {
        ...(p.headDepth !== undefined ? { headDepth: _bdNumLen(p.headDepth, 3.2) } : {}),
        ...(p.extraTop !== undefined ? { extraTop: _bdNumLen(p.extraTop, 0.5) } : {}),
        ...(p.extraBot !== undefined ? { extraBot: _bdNumLen(p.extraBot, 0.5) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
    } else if (sh === 'countersink') {
      s = Solid.countersinkHole(p.fastener || 'm3', _bdNumLen(p.depth ?? p.height ?? p.h, 10), {
        ...(p.extraTop !== undefined ? { extraTop: _bdNumLen(p.extraTop, 0.5) } : {}),
        ...(p.extraBot !== undefined ? { extraBot: _bdNumLen(p.extraBot, 0.5) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
    } else if (sh === 'heatSetBoss') {
      s = Solid.heatSetBoss(p.fastener || 'm3', _bdNumLen(p.height ?? p.h ?? p.depth, 8), {
        ...(p.od !== undefined ? { od: _bdNumLen(p.od, 8.2) } : {}),
        ...(p.id !== undefined ? { id: _bdNumLen(p.id, 4.6) } : {}),
        ...(p.wallThick !== undefined ? { wallThick: _bdNumLen(p.wallThick, 1.8) } : {}),
        ...(p.boreDepth !== undefined ? { boreDepth: _bdNumLen(p.boreDepth, 5.7) } : {}),
        ...(p.through !== undefined ? { through: Boolean(p.through) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
    } else if (sh === 'hexNutPocket') {
      s = Solid.hexNutPocket(p.fastener || 'm3', p.depth !== undefined || p.height !== undefined || p.h !== undefined ? _bdNumLen(p.depth ?? p.height ?? p.h, 2.6) : undefined, {
        ...(p.af !== undefined ? { af: _bdNumLen(p.af, 5.7) } : {}),
        ...(p.rotDeg !== undefined || p.rotationDeg !== undefined ? { rotDeg: parseAngleDeg(p.rotDeg ?? p.rotationDeg, 0) } : {}),
        ...(p.ceilingConeDeg !== undefined ? { ceilingConeDeg: parseAngleDeg(p.ceilingConeDeg, 45) } : {}),
        ...(p.clearanceDia !== undefined ? { clearanceDia: _bdNumLen(p.clearanceDia, 3.4) } : {}),
        ...(p.blind !== undefined ? { blind: Boolean(p.blind) } : {}),
      }, meta);
    } else if (sh === 'pocketHole') {
      s = Solid.pocketHole(p.fastener || 'pocket_screw_coarse', _bdNumLen(p.stockThickMm ?? p.thickness ?? p.t ?? p.depth, 19.05), {
        ...(p.pilotDia !== undefined ? { pilotDia: _bdNumLen(p.pilotDia, 4.37) } : {}),
        ...(p.boreDia !== undefined ? { boreDia: _bdNumLen(p.boreDia, 9.525) } : {}),
        ...(p.pilotLen !== undefined ? { pilotLen: _bdNumLen(p.pilotLen, 12.4) } : {}),
        ...(p.boreLen !== undefined ? { boreLen: _bdNumLen(p.boreLen, 53.3) } : {}),
        ...(p.angleDeg !== undefined ? { angleDeg: parseAngleDeg(p.angleDeg, 15) } : {}),
        ...(p.extraBot !== undefined ? { extraBot: _bdNumLen(p.extraBot, 2.0) } : {}),
        ...(p.tilt !== undefined ? { tilt: Boolean(p.tilt) } : {}),
        ...(p.segs !== undefined ? { segs: p.segs } : {}),
      }, meta);
    } else if (sh === 'beam') {
      const secObj = _bdIsPlainObj(p.section)
        ? _bdBuildCustomSection(Catalog, p.section, `on part "${name}"`)
        : ((p.section && Catalog.sections[p.section]) || { b: 50, h: 50, t: 3 });
      const beamSecKey = typeof p.section === 'string'
        ? p.section.trim()
        : (_bdIsPlainObj(p.section) ? (secObj.name || '') : '');
      const p0 = p.p0.map((v) => _bdNumLen(v, 0));
      const p1 = p.p1.map((v) => _bdNumLen(v, 0));
      s = Solid.beamBetween(p0, p1, _bdNumLen(p.b, secObj.b), _bdNumLen(p.h, secObj.h), _bdNumLen(p.t, secObj.t), 0, 0, meta, parseAngleDeg(p.rotationDeg, 0));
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
        s = Solid.unionAll([solidMap.get(baseName), ...toolSolids], meta);
      } else if (op === 'subtract' || op === 'difference') {
        s = Solid.subtractAll(solidMap.get(baseName), toolSolids, meta);
      } else if (op === 'intersect' || op === 'intersection') {
        let cur = solidMap.get(baseName);
        for (const ts of toolSolids) cur = cur.intersect(ts);
        s = cur.withMeta(meta);
      } else {
        throw new ForgeError('INPUT_INVALID_PARAM', `Unknown boolean op "${op}" on assembly part "${name}".`, { target: name, validOptions: ['union', 'subtract', 'intersect'] });
      }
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
    if (p.placeOnTopOf && solidMap.has(p.placeOnTopOf)) {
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
        const prevMod = s.modifierInfo;
        const prevHist = s.modifierHistory || (prevMod ? [prevMod] : []);
        s = Solid.subtractAll(s, tools, {
          ...meta,
          ...(prevMod ? { modifierInfo: prevMod } : {}),
          modifierHistory: [...prevHist, { kind: 'boolean', op: 'subtract', tools: list }],
        });
      } else if (bk === 'unionWith' && p.unionWith !== undefined) {
        const list = Array.isArray(p.unionWith) ? p.unionWith : [p.unionWith];
        const others = list.map((tn) => {
          if (typeof tn !== 'string') {
            throw new ForgeError('INPUT_INVALID_PARAM', `Assembly part "${name}" unionWith expects part name string(s) referencing earlier parts, not an inline object.`, { target: name });
          }
          if (!solidMap.has(tn)) throw new ForgeError('INPUT_UNKNOWN_PART', `Assembly part "${name}" unionWith references unknown part "${tn}".`, { target: name, validOptions: [...solidMap.keys()] });
          return solidMap.get(tn);
        });
        const prevMod = s.modifierInfo;
        const prevHist = s.modifierHistory || (prevMod ? [prevMod] : []);
        s = Solid.unionAll([s, ...others], {
          ...meta,
          ...(prevMod ? { modifierInfo: prevMod } : {}),
          modifierHistory: [...prevHist, { kind: 'boolean', op: 'union', tools: list }],
        });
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
    if (Object.keys(smObj).length > 0 && typeof s.withSlicerMeta === 'function') {
      s = s.withSlicerMeta(smObj);
    }
    solidMap.set(name, s);
    partMetaMap.set(name, {
      toolOnly: p.toolOnly === true,
      role: p.role,
      exportable: p.exportable,
    });
    if (p.toolOnly === true) continue;
    const autoSheetFloor = isFlatSheetKit && p.allowFloating === undefined && Math.abs(s.bbox().min[1]) <= 0.5;
    asm.add(s, {
      ...(p.role !== undefined ? { role: p.role } : {}),
      allowFloating: p.allowFloating === true || autoSheetFloor,
      allowOverlap: p.allowOverlap === true,
      ...(p.exportable !== undefined ? { exportable: p.exportable !== false } : {}),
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
        if (sec) hasCutSection = true;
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
    asm.withStability(stSpec);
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
        entry.pivot = [
          _bdNumLen(cfg.pivot[0], 0),
          _bdNumLen(cfg.pivot[1], 0),
          _bdNumLen(cfg.pivot[2], 0),
        ];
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

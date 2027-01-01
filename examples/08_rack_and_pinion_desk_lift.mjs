// Flagship Benchmark Recipe: Rack-and-Pinion Desk Lift (Studio v2 + SDK)
// Demonstrates:
//  - Exact involute spur gear + mating rack + helical compression spring (sdk/mechanisms.mjs)
//  - Standard COTS hardware with store-ready designations (bought: true -> unified Shopping List)
//  - Color-grouped filament rollups computed from real 2.5D WASM slicing (7x7 in bed)
//  - Sliding friction stability check (ballast ON = pass, ballast OFF = BALANCE_LOW_SLIDING_SF)
//  - Mechanism friction-hold / backdrive margin check
//  - Coupled rack-and-pinion kinematics (poses.lifted with coupledTo + sweepSteps)
//  - 13-step animated BuildPlan + interactive Try It continuous slider & demo scenes
import { computeShoppingList, normalizeAssemblyBuildPlan } from '../sdk/build_plan.mjs';

export const meta = {
  id: 'rack_pinion_desk_lift',
  title: 'Rack-and-Pinion Desk Lift',
  shortTitle: 'Desk Lift',
  subtitle: '3D-Printable 12 DP Gear Lift · 3 in Travel · Ballasted Base & Drag Ring',
  defaults: {
    travelIn: 3.0,
    crankRadiusIn: 1.5,
    frameWidthIn: 6.5,
    platformLongIn: 4.0,
    platformDeepIn: 3.0,
    gearTeeth: 16,
    includeBallast: true,
    units: 'in_frac',
  },
  sliders: [
    { key: 'travelIn', label: 'Lift travel (in)', min: 1.0, max: 3.0, step: 0.25 },
    { key: 'crankRadiusIn', label: 'Crank radius (in)', min: 1.25, max: 1.6, step: 0.05 },
    { key: 'frameWidthIn', label: 'Frame width (in)', min: 6.45, max: 6.75, step: 0.05 },
    { key: 'platformLongIn', label: 'Platform length (in)', min: 3.9, max: 5.0, step: 0.1 },
    { key: 'platformDeepIn', label: 'Platform depth (in)', min: 2.5, max: 3.5, step: 0.1 },
    { key: 'gearTeeth', label: 'Pinion teeth (12 DP)', min: 16, max: 20, step: 1 },
  ],
  toggles: [
    { key: 'includeBallast', label: 'Include 3/8 × 2 × 6 in steel ballast bar' },
  ],
  selects: [
    {
      key: 'units',
      label: 'Display Units',
      options: [
        { value: 'in_frac', label: 'Inches (1/16")' },
        { value: 'mm', label: 'Millimeters (mm)' },
        { value: 'both', label: 'Dual (in + mm)' },
      ],
    },
  ],
};

const IN = 25.4;

function _rdlFmt(mm, units) {
  if (units === 'mm') return `${mm.toFixed(1)} mm`;
  const inch = (mm / IN).toFixed(2);
  if (units === 'both') return `${inch}" (${mm.toFixed(1)} mm)`;
  return `${inch}"`;
}

export async function build(forge, rawParams = {}) {
  const { Solid, CrossSection } = forge;
  const travelIn = Math.max(1.0, Math.min(3.0, Number(rawParams.travelIn ?? meta.defaults.travelIn)));
  const crankRadiusIn = Math.max(1.25, Math.min(1.6, Number(rawParams.crankRadiusIn ?? meta.defaults.crankRadiusIn)));
  const frameWidthIn = Math.max(6.45, Math.min(6.75, Number(rawParams.frameWidthIn ?? meta.defaults.frameWidthIn)));
  const platformLongIn = Math.max(3.9, Math.min(5.0, Number(rawParams.platformLongIn ?? meta.defaults.platformLongIn)));
  const platformDeepIn = Math.max(2.5, Math.min(3.5, Number(rawParams.platformDeepIn ?? meta.defaults.platformDeepIn)));
  const gearTeeth = Math.max(16, Math.min(20, Math.round(Number(rawParams.gearTeeth ?? meta.defaults.gearTeeth))));
  const includeBallast = rawParams.includeBallast !== undefined ? Boolean(rawParams.includeBallast) : true;
  const units = rawParams.units || 'in_frac';

  const travelMm = travelIn * IN;
  const crankRMm = crankRadiusIn * IN;
  const frameW = frameWidthIn * IN;
  const frameD = 5 * IN;
  const platW = platformLongIn * IN;
  const platD = platformDeepIn * IN;
  const platT = 12.7; // 1/2 in

  const dp = 12;
  const modMm = IN / dp; // 2.116667 mm
  const gearPitchR = (modMm * gearTeeth) * 0.5;
  const gearBackZ = -6.35;
  const crankZ = 10;
  const gearWidth = crankZ - gearBackZ;
  const rackWidth = 10.16; // 0.4 in
  const footH = 3.175; // 1/8 in rubber bumper
  const baseT = 12.7; // 1/2 in frame base slab
  const baseTopY = footH + baseT; // 15.875 mm
  const rodX = 41.275; // 1-5/8 in from centerline (clears gear & rack cleanly)
  const platBotY = 161.0; // resting platform bottom Y
  const rackBotY = baseTopY + 1.0; // 16.875 mm (cleanly above base)
  const pitch = Math.PI * modMm;
  const rackTeeth = 19;
  // Center a pinion tooth in a rack valley at rest. Keep a full pitch below it at full lift.
  const axleY = rackBotY + 13 * pitch;
  const rackX = gearPitchR + 0.15;
  const rackScrewX = rackX + 5;
  const frictionRadiusMm = 12;
  const footFrictionMu = 0.65;

  // Colors (linear RGB tuned to match ivory / orange / teal palette)
  const colIvory = [0.85, 0.80, 0.69];
  const colOrange = [0.89, 0.14, 0.01];
  const colTeal = [0.02, 0.48, 0.41];
  const colSteel = [0.58, 0.62, 0.66];
  const colDarkSteel = [0.22, 0.24, 0.28];
  const colAlum = [0.76, 0.79, 0.83];
  const colRubber = [0.08, 0.09, 0.11];
  const colBlock = [0.46, 0.49, 0.54];

  const plaIvory = { material: 'pla', color: colIvory, colorName: 'ivory', roughness: 0.48, metalness: 0.02, slicerMeta: { filamentType: 'PLA', wallLoops: 3, infillPct: 20 } };
  const plaOrange = { material: 'pla', color: colOrange, colorName: 'orange', roughness: 0.42, metalness: 0.02, slicerMeta: { filamentType: 'PLA', wallLoops: 4, infillPct: 35 } };
  const plaTeal = { material: 'pla', color: colTeal, colorName: 'teal', roughness: 0.44, metalness: 0.02, slicerMeta: { filamentType: 'PLA', wallLoops: 4, infillPct: 30 } };

  // ── 1. Frame (Ivory PLA, single watertight boolean union) ──
  const baseSlab = Solid.box(frameW, baseT, frameD, true)
    .translate(0, footH + baseT * 0.5, 0);
  // Ballast tray curb rails at front (+Z)
  // Keep the rear edge clear of the guide rods, collars and moving rack.
  const ballastZ = 33;
  const trayRimL = Solid.box(4.0, 5.0, 54.0, true).translate(-78.5, baseTopY + 2.5, ballastZ);
  const trayRimR = Solid.box(4.0, 5.0, 54.0, true).translate(78.5, baseTopY + 2.5, ballastZ);
  const trayRimFront = Solid.box(161.0, 5.0, 3.2, true).translate(0, baseTopY + 2.5, ballastZ + 28.0);
  // Upright column positioned cleanly behind gear plane (Z = -26..-10)
  const uprightZ = -18.0;
  const uprightH = 108.0; // Y = 15.875 .. 123.875
  const upright = Solid.box(70.0, uprightH, 16.0, true)
    .translate(0, baseTopY + uprightH * 0.5, uprightZ);
  // Top horizontal guide bridge linking upright to side sleeves (rear face Z = -26..-10)
  const bridge = Solid.box(frameW * 0.62, 16.0, 16.0, true)
    .translate(0, 108.0, uprightZ);
  // Two guide-rod sleeves connected to bridge via short rear webs (collars sit atop the sleeves at Y=116..123.14 and travel with the rods)
  const sleeveH = 82.0;
  const sleeveY0 = 34.0;
  const sleeveOD = 16.0;
  const sleeveID = 6.9; // sliding clearance for 1/4" (6.35 mm) rod
  const makeSleeve = (sx) => {
    const outer = Solid.cylinder(sleeveH, sleeveOD * 0.5, sleeveOD * 0.5, 24, false).translate(sx, sleeveY0, 0);
    const bore = Solid.cylinder(sleeveH + 4, sleeveID * 0.5, sleeveID * 0.5, 20, false).translate(sx, sleeveY0 - 2, 0);
    const web = Solid.box(12.0, 16.0, 18.0, true).translate(sx, 108.0, -9.0);
    return Solid.unionAll([outer, web]).subtract(bore);
  };
  const sleeveL = makeSleeve(-rodX);
  const sleeveR = makeSleeve(rodX);
  // Side gusset ribs tying upright (X=-35..+35, Z=-26..-10) rearward down to base slab (Z=-57..-26)
  const ribProfile = CrossSection.from([[[0, 0], [30, 0], [0, 74]]]).extrude(6.0).rotateX(90).rotateY(90);
  const ribL = ribProfile.translate(-35.0, baseTopY, -25.0);
  const ribR = ribProfile.translate(29.0, baseTopY, -25.0);
  // Rear rib web tying upright top-sides to bridge
  const frameSolidRaw = Solid.unionAll([
    baseSlab,
    trayRimL,
    trayRimR,
    trayRimFront,
    upright,
    bridge,
    sleeveL,
    sleeveR,
    ribL,
    ribR,
  ]);
  const hexProfile = (af) => {
    const radius = af / (2 * Math.cos(Math.PI / 6));
    return CrossSection.from([Array.from({ length: 6 }, (_, i) => {
      const angle = i * Math.PI / 3;
      return [radius * Math.cos(angle), radius * Math.sin(angle)];
    })]);
  };
  const axialCylinder = (radius, z, length) => Solid.cylinder(length, radius, radius, 32, false)
    .rotateX(90).translate(0, axleY, z);
  // Recess the fixed nut behind an annular drag face on the upright.
  const dragFace = axialCylinder(frictionRadiusMm + 1, -11, 11 + gearBackZ)
    .subtract(axialCylinder(frictionRadiusMm - 1, -12, 8));
  const frame = frameSolidRaw.union(dragFace)
    .subtract(axialCylinder(3.55, -28, 24))
    .subtract(hexProfile(11.5).extrude(12).rotateX(90).translate(0, axleY, -16))
    .withMeta({ name: 'frame', ...plaIvory, printOrient: [0, 0, 0] });

  // ── 2. Pinion Gear (Orange PLA, exact 12 DP involute spur gear) ──
  const gear = Solid.spurGear({
    name: 'gear',
    teeth: gearTeeth,
    dp,
    pressureAngleDeg: 20,
    width: gearWidth,
    boreD: 6.8,
    backlashMm: 0.18,
    axis: 'z',
    centered: true,
  }).translate(0, axleY, gearBackZ + gearWidth / 2).withMeta(plaOrange);

  // ── 3. Crank Arm (Orange PLA, sits cleanly in front of pinion) ──
  const crankT = 8.0;
  const crankOuter = CrossSection.slot(crankRMm + 18, 18.0, 12).translate(-crankRMm * 0.5, 0);
  const crankAxleHole = CrossSection.circle(3.5, 20);
  const crankKnobHole = CrossSection.circle(2.7, 18).translate(-crankRMm, 0);
  const crank = crankOuter
    .subtract(crankAxleHole)
    .subtract(crankKnobHole)
    .extrude(crankT)
    .rotateX(90)
    .translate(0, axleY, crankZ)
    .subtract(axialCylinder(5.2, crankZ - 1, 4.5).translate(-crankRMm, 0, 0))
    .withMeta({ name: 'crank', ...plaOrange });

  // ── 4. Crank Knob (Ivory PLA, cylinder with screw bore) ──
  const knobLen = 25.4;
  const knobZ0 = crankZ + crankT + 0.6;
  const knobOuter = Solid.cylinder(knobLen, 9.5, 9.5, 24, false);
  const knobBore = Solid.cylinder(knobLen + 2, 2.75, 2.75, 18, false).translate(0, -1, 0);
  // rotateX(90) maps +Y -> +Z
  const knob = knobOuter
    .subtract(knobBore)
    .rotateX(90)
    .translate(-crankRMm, axleY, knobZ0)
    .withMeta({ name: 'knob', ...plaIvory });

  // ── 5. Rack (Teal PLA, exact 12 DP mating rack, teeth facing -X toward pinion) ──
  // Default gearRack: length +X, width Y, teeth -Z.
  // rotateX(90) -> length +X, width Z, teeth +Y.
  // rotateZ(90) -> length +Y, width Z, teeth -X, pitch line at X=0.
  const rackRaw = Solid.gearRack({
    name: 'rack',
    teeth: rackTeeth,
    dp,
    pressureAngleDeg: 20,
    width: rackWidth,
    backingH: 5.5,
    backlashMm: 0.18,
    plainEndMm: platBotY - rackBotY - rackTeeth * pitch,
    centered: true,
  });
  // The wider plain end holds a captive #6 nut inserted from the front.
  const rackHead = Solid.box(12, 16, rackWidth, true).translate(rackScrewX, platBotY - 8, 0);
  const nutY = platBotY - 4.6;
  const nutSlot = Solid.box(8.25, 3.1, 11, true).translate(rackScrewX, nutY, 0.8);
  const screwBore = Solid.cylinder(30, 2, 2, 20, false).translate(rackScrewX, platBotY - 12, 0);
  const rack = rackRaw
    .rotateX(90)
    .rotateZ(90)
    .translate(rackX, rackBotY, 0)
    .union(rackHead)
    .subtract(nutSlot)
    .subtract(screwBore)
    .withMeta({ name: 'rack', rackMeta: rackRaw.rackMeta, ...plaTeal });

  // ── 6. Platform (Teal PLA, top plate with 1.5" square block outline rim) ──
  const platBase = Solid.box(platW, platT, platD, true).translate(0, platBotY + platT * 0.5, 0);
  const lipH = 2.4;
  const lipT = 2.5;
  const sqHalf = 19.5; // holds 1.5" (38.1 mm) cube with clearance
  const lipN = Solid.box(sqHalf * 2 + lipT * 2, lipH, lipT, true).translate(0, platBotY + platT + lipH * 0.5, -sqHalf - lipT * 0.5);
  const lipS = Solid.box(sqHalf * 2 + lipT * 2, lipH, lipT, true).translate(0, platBotY + platT + lipH * 0.5, sqHalf + lipT * 0.5);
  const lipE = Solid.box(lipT, lipH, sqHalf * 2, true).translate(sqHalf + lipT * 0.5, platBotY + platT + lipH * 0.5, 0);
  const lipW = Solid.box(lipT, lipH, sqHalf * 2, true).translate(-sqHalf - lipT * 0.5, platBotY + platT + lipH * 0.5, 0);
  const rodSocket = (x) => Solid.cylinder(9, 3.4, 3.4, 24, false).translate(x, platBotY - 1, 0);
  const countersink = Solid.cylinder(2.6, 2, 4.3, 24, false).translate(rackScrewX, platBotY + platT - 2.6, 0);
  const platform = Solid.unionAll([platBase, lipN, lipS, lipE, lipW])
    .subtract(rodSocket(-rodX)).subtract(rodSocket(rodX))
    .subtract(screwBore).subtract(countersink)
    .subtract(Solid.box(10, 4, 10, true).translate(rackScrewX, platBotY + platT + 2, 0))
    .withMeta({ name: 'platform', ...plaTeal });

  // ── 7. Purchased Hardware (exact designations matching the Build-It list) ──
  const rodLen = 6 * IN; // 152.4 mm
  const rodL = Solid.cylinder(rodLen, 3.175, 3.175, 20, false, { name: 'rod_L', material: 'al_6061', color: colAlum, roughness: 0.22, metalness: 0.90 }).translate(-rodX, baseTopY + 0.3, 0);
  const rodR = Solid.cylinder(rodLen, 3.175, 3.175, 20, false, { name: 'rod_R', material: 'al_6061', color: colAlum, roughness: 0.22, metalness: 0.90 }).translate(rodX, baseTopY + 0.3, 0);

  const collarW = (9 / 32) * IN; // 7.14 mm
  const makeCollar = (name, x) => CrossSection.circle(6.35, 20).subtract(CrossSection.circle(3.25, 16)).extrude(collarW).translate(x, sleeveY0 + sleeveH, 0).withMeta({ name, material: 'steel_1018', color: colDarkSteel, roughness: 0.35, metalness: 0.86 });
  const collarL = makeCollar('collar_L', -rodX);
  const collarR = makeCollar('collar_R', rodX);

  const footSpec = { designation: 'Adhesive rubber bumper, 1/2 in diameter x 1/8 in high', buyGroup: 'Rubber foot', buyLabel: 'Rubber foot', bought: true, allowFloating: true };
  const footPositions = [
    [-frameW * 0.4, -frameD * 0.38],
    [frameW * 0.4, -frameD * 0.38],
    [-frameW * 0.4, frameD * 0.38],
    [frameW * 0.4, frameD * 0.38],
  ];

  // Axle bolt, washers, hex nut, compression drag spring, and nylon lock nut
  const washerT = 1.65;
  const axleBolt = Solid.cylinder(3 * IN, 3.175, 3.175, 16, false, { name: 'axle_bolt', material: 'steel_1018', color: colSteel, roughness: 0.28, metalness: 0.88 }).rotateX(90).translate(0, axleY, -26 - washerT);
  const springLength = 14.5;
  const springZ = crankZ + crankT + washerT;
  const springSpec = {
    od: 12.7, wireD: 1.5, activeCoils: 5, totalCoils: 7,
    freeLen: 19.05, compressedLen: springLength,
  };
  const freeSpring = Solid.helicalSpring(springSpec);
  // Sweep the installed length while retaining the free spring's rate and preload.
  const spring = Solid.helicalSpring({
    name: 'spring',
    ...springSpec,
    freeLen: springLength,
    color: colSteel,
  }).withMeta({ springMeta: freeSpring.springMeta, designation: freeSpring.designation }).rotateX(90).translate(0, axleY, springZ);

  const makeWasher = (name, z) => CrossSection.circle(7.94, 20).subtract(CrossSection.circle(3.57, 16)).extrude(washerT).rotateX(90).translate(0, axleY, z).withMeta({ name, material: 'steel_1018', color: colSteel, roughness: 0.26, metalness: 0.90 });
  const makeHexNut = (name, af, boreR, h) => hexProfile(af)
    .subtract(CrossSection.circle(boreR, 20)).extrude(h)
    .withMeta({ name, material: 'steel_1018', color: colSteel, roughness: 0.30, metalness: 0.88 });

  const washerHead = makeWasher('washer_head', -26 - washerT);
  const washerInner = makeWasher('washer_inner', crankZ + crankT);
  const washerOuter = makeWasher('washer_outer', springZ + springLength);
  const axleNut = makeHexNut('axle_nut', 11.11, 3.3, 5.56).rotateX(90).translate(0, axleY, -16);
  const axleLocknut = makeHexNut('axle_locknut', 11.11, 3.3, 7.94)
    .rotateX(90).translate(0, axleY, springZ + springLength + washerT);

  const knobScrew = Solid.cylinder(38.1, 2.4, 2.4, 14, false, { name: 'knob_screw', material: 'steel_1018', color: colSteel, roughness: 0.28, metalness: 0.88 }).rotateX(90).translate(-crankRMm, axleY, crankZ + 3.5);
  const knobNut = makeHexNut('knob_nut', 9.52, 2.55, 6.35)
    .rotateX(90).translate(-crankRMm, axleY, knobZ0 + knobLen);

  const rackScrew = Solid.cylinder(19.05, 1.75, 1.75, 14, false, { name: 'rack_screw', material: 'steel_1018', color: colSteel, roughness: 0.28, metalness: 0.88 }).translate(rackScrewX, platBotY + platT - 19.05, 0);
  const rackNut = makeHexNut('rack_nut', 7.94, 1.85, 2.77)
    .rotateY(30).translate(rackScrewX, nutY - 2.77 / 2, 0);

  const ballastT = 3 * IN / 8;
  const ballast = includeBallast
    ? Solid.box(152.4, ballastT, 50.8, true, { name: 'ballast', material: 'steel_1018', color: colDarkSteel, roughness: 0.42, metalness: 0.85 })
        .translate(0, baseTopY + ballastT / 2 + 0.1, ballastZ)
    : null;

  // Loose 4 oz (113.4 g) test cube resting cleanly inside platform outline
  const testBlock = Solid.box(38.1, 38.1, 38.1, true, { name: 'test_block', material: 'al_6061', color: colBlock, roughness: 0.45, metalness: 0.35 })
    .translate(0, platBotY + platT + 19.05 + 0.2, 0);

  // Assemble with clean physical clearances
  const asm = forge.assembly('Rack-and-Pinion Desk Lift');
  asm.add(frame, { ...plaIvory, allowFloating: true });
  asm.add(gear, { ...plaOrange, allowFloating: true });
  asm.add(crank, { ...plaOrange, allowFloating: true });
  asm.add(knob, { ...plaIvory, allowFloating: true });
  asm.add(rack, { ...plaTeal, allowFloating: true });
  asm.add(platform, { ...plaTeal, allowFloating: true });

  // Bought hardware parts (auto-rolled up into unified Shopping List)
  asm.add(rodL, { bought: true, buyGroup: 'Guide rod', buyLabel: 'Guide rod', designation: '1/4 in diameter x 6 in aluminum rod', allowFloating: true });
  asm.add(rodR, { bought: true, buyGroup: 'Guide rod', buyLabel: 'Guide rod', designation: '1/4 in diameter x 6 in aluminum rod', allowFloating: true });
  asm.add(collarL, { bought: true, buyGroup: 'Shaft collar', buyLabel: 'Shaft collar', designation: '1/4 in bore set-screw shaft collar, 1/2 in OD x 9/32 in wide', allowFloating: true });
  asm.add(collarR, { bought: true, buyGroup: 'Shaft collar', buyLabel: 'Shaft collar', designation: '1/4 in bore set-screw shaft collar, 1/2 in OD x 9/32 in wide', allowFloating: true });
  asm.add(axleBolt, { bought: true, buyGroup: 'Axle bolt', buyLabel: 'Axle bolt', designation: '1/4-20 x 3 in hex tap bolt (fully threaded)', allowFloating: true });
  asm.add(washerHead, { bought: true, buyGroup: 'Axle washer', buyLabel: 'Axle washer', designation: '1/4 in SAE flat washer, 5/8 in OD', allowFloating: true });
  asm.add(washerInner, { bought: true, buyGroup: 'Axle washer', buyLabel: 'Axle washer', designation: '1/4 in SAE flat washer, 5/8 in OD', allowFloating: true });
  asm.add(washerOuter, { bought: true, buyGroup: 'Axle washer', buyLabel: 'Axle washer', designation: '1/4 in SAE flat washer, 5/8 in OD', allowFloating: true });
  asm.add(axleNut, { bought: true, buyGroup: 'Axle nut', buyLabel: 'Axle nut', designation: '1/4-20 hex nut', allowFloating: true });
  asm.add(spring, { bought: true, buyGroup: 'Drag spring', buyLabel: 'Drag spring', designation: freeSpring.designation, allowFloating: true });
  asm.add(axleLocknut, { bought: true, buyGroup: 'Axle lock nut', buyLabel: 'Axle lock nut', designation: '1/4-20 nylon-insert lock nut', allowFloating: true });
  asm.add(knobScrew, { bought: true, buyGroup: 'Knob screw', buyLabel: 'Knob screw', designation: '#10-24 x 1-1/2 in pan-head machine screw', allowFloating: true });
  asm.add(knobNut, { bought: true, buyGroup: 'Knob lock nut', buyLabel: 'Knob lock nut', designation: '#10-24 nylon-insert lock nut', allowFloating: true });
  asm.add(rackScrew, { bought: true, buyGroup: 'Platform screw', buyLabel: 'Platform screw', designation: '#6-32 x 3/4 in flat-head machine screw', allowFloating: true });
  asm.add(rackNut, { bought: true, buyGroup: 'Platform nut', buyLabel: 'Platform nut', designation: '#6-32 hex nut', allowFloating: true });
  if (ballast) {
    asm.add(ballast, { bought: true, buyGroup: 'Base weight', buyLabel: 'Base weight', designation: '3/8 x 2 x 6 in steel flat bar, edges deburred', allowFloating: true });
  }
  footPositions.forEach(([fx, fz], idx) => {
    const f = Solid.cylinder(footH, 6.1, 6.35, 16, false, { name: `foot_${idx + 1}`, material: 'tpu', color: colRubber, roughness: 0.85, metalness: 0.0 }).translate(fx, 0, fz);
    asm.add(f, footSpec);
  });
  asm.add(testBlock, { printable: false, allowFloating: true });

  // Installed PLA excludes removable supports. The test block has a specified weight.
  const sliceSummary = forge.slice([frame, gear, crank, knob, rack, platform], {
    title: meta.title, layerHeightMm: 0.2, nozzleWidthMm: 0.4, infillPct: 25, wallLoops: 3, autoOrient: true,
  });
  const partMassKg = { test_block: 0.1134 };
  for (const part of sliceSummary.parts) {
    partMassKg[part.name] = (part.massG.total - part.massG.support) / 1000;
  }
  const materials = forge.Catalog.materials;
  const steel = [collarL, collarR, axleBolt, washerHead, washerInner, washerOuter, axleNut,
    spring, axleLocknut, knobScrew, knobNut, rackScrew, rackNut];
  if (ballast) steel.push(ballast);
  for (const part of steel) partMassKg[part.name] = part.validate().volumeMm3 * materials.steel_a36.rho;
  for (const rod of [rodL, rodR]) partMassKg[rod.name] = rod.validate().volumeMm3 * materials.al_6061_t6.rho;

  asm.withStability({
    partMassKg,
    tippingForceN: 2.2,
    slidingForceN: 4.2,
    heightY: axleY,
    footFrictionMu,
    minTippingSF: 1.5,
    minSlidingSF: 1.5,
  });

  const movingLiftSolids = ['rack', 'platform', 'rod_L', 'rod_R', 'collar_L', 'collar_R', 'rack_screw', 'rack_nut', 'test_block'];
  asm.withMechanismHold({
    loadMassKg: movingLiftSolids.reduce((sum, name) => sum + partMassKg[name], 0),
    pitchRadiusMm: gearPitchR,
    springForceN: spring.springMeta.forceAtCompressedN,
    frictionMu: 0.18,
    frictionRadiusMm,
    slickFactor: 0.7,
    minHoldSF: 1.3,
    strict: true,
  });

  // Coupled rack-and-pinion poses (crank turns gear -> gear drives rack + platform + rods + block)
  const crankDegForTravel = (travelMm / gearPitchR) * (180 / Math.PI);
  const rotatingCrankSolids = ['gear', 'crank', 'knob', 'knob_screw', 'knob_nut'];
  const rackDrive = { part: 'gear', kind: 'rack', pitchRadiusMm: gearPitchR, rotAxis: 'z', moveAxis: 'y' };
  asm.withPoses({
    lifted: {
      sweepSteps: 8,
      transforms: {
        gear: { pivot: [0, axleY, 0], rotate: [0, 0, crankDegForTravel] },
        ...Object.fromEntries(rotatingCrankSolids.slice(1).map(name => [name, { parent: 'gear' }])),
        ...Object.fromEntries(movingLiftSolids.map(name => [name, { coupledTo: rackDrive }])),
      },
    },
  });

  // Consumables, tools & validity bounds
  const consumables = [
    { name: '5-minute epoxy', qty: 1, note: 'Bond the guide rods and join the crank to the pinion' },
    { name: 'Dry PTFE lubricant', qty: 1, note: 'For the rods and gear teeth only' },
    ...(includeBallast ? [{ name: 'Double-sided mounting tape', qty: 1, note: 'Holds the steel weight in its tray' }] : []),
    { name: '4 oz test block', qty: 1, note: 'About 1.5 in square, to fit the outline on the platform' },
  ];
  const tools = [
    'Two 7/16 in wrenches',
    '3/8 in wrench',
    'No. 2 Phillips screwdriver',
    "Hex key to fit the collars' set screws",
    'Small round file',
    'Ruler',
  ];
  const inputs = [
    { param: 'crankRadiusIn', min: 1.25, max: 1.6, unit: 'in', label: '1.25 in <= crank radius <= 1.6 in' },
    { param: 'frameWidthIn', min: 6.45, max: 6.75, unit: 'in', label: '6.45 in <= frame width <= 6.75 in' },
    { param: 'platformLongIn', min: 3.9, max: 5.0, unit: 'in', label: '3.9 in <= platform length <= 5.0 in' },
    { param: 'platformDeepIn', min: 2.5, max: 3.5, unit: 'in', label: '2.5 in <= platform depth <= 3.5 in' },
    { param: 'travelIn', min: 1.0, max: 3.0, unit: 'in', label: '1.0 in <= lift travel <= 3.0 in' },
    { param: 'gearTeeth', min: 16, max: 20, label: '16 <= pinion teeth <= 20 (12 DP)' },
  ];

  asm.withConsumables(consumables).withTools(tools).withInputs(inputs);

  // Verify assembly
  const report = asm.verify('3d_print', { checkInterference: true, interferenceTolMm: 0.01 });

  // A 3 mm margin accommodates the widest 6.75 inch frame on a 7 inch bed.
  const printBed = report.toPrintBed({ bedW: 177.8, bedD: 177.8, margin: 3, gap: 4, autoOrient: true });

  // Include support material in the shopping list.
  const shoppingList = computeShoppingList(report, { consumables, tools, sliceSummary });

  // 13-step animated BuildPlan
  const steps = [
    { title: 'Smooth the two guide holes', phase: 'prep', show: ['frame'], activeSolids: ['frame'], summary: 'Push a guide rod through each tall sleeve. If it drags, file lightly until it drops through under its own weight.', toolAction: { tool: 'round_file', on: 'frame.rod_bores' }, toolsUsed: ['Small round file'], camera: { yawDeg: 36, pitchDeg: 22, distScale: 1.05, focus: [0, 75, 0] } },
    { title: 'Stick on the four feet', phase: 'prep', add: ['foot_1', 'foot_2', 'foot_3', 'foot_4'], approachVectors: { foot_1: [0, -35, 0], foot_2: [0, -35, 0], foot_3: [0, -35, 0], foot_4: [0, -35, 0] }, summary: 'Turn the frame over. Peel each adhesive rubber bumper and press it near a corner of the base.', camera: { yawDeg: 40, pitchDeg: -14, distScale: 1.1, focus: [0, 10, 0] } },
    { title: 'Bolt the axle to the frame', phase: 'hardware', add: ['axle_bolt', 'washer_head', 'axle_nut'], approachVectors: { axle_bolt: [0, 0, -50], washer_head: [0, 0, -40], axle_nut: [0, 0, 40] }, summary: 'Put a washer on the long 1/4-20 bolt and push it through from the back. Seat the plain nut in the front hex recess and snug the bolt.', toolsUsed: ['Two 7/16 in wrenches'], camera: { yawDeg: 22, pitchDeg: 18, distScale: 0.9, focus: [0, axleY, 0] } },
    { title: 'Screw the rack to the platform', phase: 'subassembly', add: ['rack', 'platform', 'rack_screw', 'rack_nut'], approachVectors: { rack: [0, -40, 0], platform: [0, 45, 0], rack_screw: [0, 55, 0], rack_nut: [0, -25, 0] }, summary: 'Slide the #6-32 nut into the rack end slot. Seat the rack under the platform with teeth facing center, then drive the flat-head screw flush.', toolsUsed: ['No. 2 Phillips screwdriver'], camera: { yawDeg: 48, pitchDeg: 20, distScale: 1.0, focus: [15, 130, 0] } },
    { title: 'Set the collars on the sleeves', phase: 'hardware', add: ['collar_L', 'collar_R'], approachVectors: { collar_L: [0, 30, 0], collar_R: [0, 30, 0] }, summary: 'Place one shaft collar on top of each guide sleeve with set screws facing forward and backed out.', toolsUsed: ['Hex key'], camera: { yawDeg: 25, pitchDeg: 24, distScale: 0.95, focus: [0, sleeveY0 + sleeveH, 0] } },
    { title: 'Glue the rods into the platform', phase: 'subassembly', add: ['rod_L', 'rod_R'], approachVectors: { rod_L: [0, -45, 0], rod_R: [0, -45, 0] }, summary: 'Test fit dry first. Mix 5-minute epoxy, dab inside each socket, press the aluminum rods in fully, and wipe excess.', tip: 'Move straight to the next step while the epoxy is still soft so the sleeves align the rods.', camera: { yawDeg: 35, pitchDeg: 18, distScale: 1.05, focus: [0, 110, 0] } },
    { title: 'Lower the platform into the frame', phase: 'dry_fit', show: ['platform', 'rack', 'rod_L', 'rod_R'], activeSolids: ['platform', 'rack'], approachVectors: { platform: [0, 55, 0], rack: [0, 55, 0] }, summary: 'Feed the rack to the right of the axle with teeth facing left, guiding the rods cleanly through the collars and sleeves. Let epoxy cure.', camera: { yawDeg: 38, pitchDeg: 20, distScale: 1.15, focus: [0, 95, 0] } },
    { title: 'Lock the guide collars', phase: 'hardware', show: ['collar_L', 'collar_R'], activeSolids: ['collar_L', 'collar_R'], summary: 'With the platform resting fully down, slide each collar down onto its sleeve and snug the set screws.', toolsUsed: ['Hex key'], camera: { yawDeg: 20, pitchDeg: 16, distScale: 0.9, focus: [0, sleeveY0 + sleeveH, 0] } },
    { title: 'Install the pinion gear', phase: 'mechanism', add: ['gear'], approachVectors: { gear: [0, 0, 55] }, summary: 'Slide the orange 12 DP pinion onto the axle bolt so its involute teeth mesh cleanly with the teal rack teeth.', safety: 'Open gear mesh creates a pinch hazard — keep fingers clear when cranking.', camera: { yawDeg: 34, pitchDeg: 12, distScale: 0.72, focus: [8, axleY, 0] } },
    { title: 'Mount crank and handle knob', phase: 'mechanism', add: ['crank', 'knob', 'knob_screw', 'knob_nut'], approachVectors: { crank: [0, 0, 45], knob: [0, 0, 65], knob_screw: [0, 0, -25], knob_nut: [0, 0, 75] }, summary: 'Seat the #10-24 screw in the rear crank recess. Epoxy the crank to the pinion face, keeping the axle clear. Let cure, then fit the knob and lock nut with clearance to spin.', toolsUsed: ['No. 2 Phillips screwdriver', '3/8 in wrench'], camera: { yawDeg: 30, pitchDeg: 16, distScale: 0.85, focus: [-20, axleY, 20] } },
    { title: 'Set spring & locknut drag hold', phase: 'calibrate', add: ['washer_inner', 'spring', 'washer_outer', 'axle_locknut'], approachVectors: { washer_inner: [0, 0, 35], spring: [0, 0, 45], washer_outer: [0, 0, 55], axle_locknut: [0, 0, 65] }, summary: `Stack inner washer, compression spring, outer washer, and nylon lock nut. Set the spring length between washers to ${springLength} mm. Verify that the platform holds under load before use.`, toolsUsed: ['Two 7/16 in wrenches'], camera: { yawDeg: 28, pitchDeg: 14, distScale: 0.78, focus: [0, axleY, 22] } },
    { title: 'Tape the ballast weight in the base', phase: 'hardware', ...(ballast ? { add: ['ballast'], approachVectors: { ballast: [0, 45, 0] } } : { show: ['frame'], activeSolids: ['frame'] }), summary: includeBallast ? 'Apply double-sided mounting tape to the deburred steel flat bar and press firmly into the front tray pocket so the lift stays put.' : 'Ballast bar disabled — add the 3/8 x 2 x 6 in steel bar to pass the desk sliding check.', camera: { yawDeg: 40, pitchDeg: 28, distScale: 1.0, focus: [0, 22, 26] } },
    { title: 'Lubricate and test with 4 oz block', phase: 'final_assembly', add: ['test_block'], approachVectors: { test_block: [0, 60, 0] }, testActionId: 'crank_lift', summary: 'Spray dry PTFE lubricant lightly on rods and gear teeth only (never the friction ring). Place the 4 oz block in the square outline and crank full travel.', camera: { yawDeg: 34, pitchDeg: 20, distScale: 1.18, focus: [0, 95, 0] } },
  ];

  const buildPlan = normalizeAssemblyBuildPlan(
    { ...report, params: { travelIn, crankRadiusIn, frameWidthIn, platformLongIn, platformDeepIn, gearTeeth, includeBallast } },
    {
      title: 'Rack-and-Pinion Desk Lift',
      about: 'Print 6 PLA parts, assemble with off-the-shelf SAE hardware, calibrate friction drag, and crank a 4 oz block up 3 inches.',
      consumables,
      tools,
      inputs,
      steps,
    },
    { shoppingList, sliceSummary, params: { travelIn, crankRadiusIn, frameWidthIn, platformLongIn, platformDeepIn, gearTeeth, includeBallast } },
  );

  // Studio v2 interactive Try-It slider + named scenes
  const actions = [
    {
      id: 'crank_lift',
      kind: 'slider',
      label: 'Lift height',
      defaultValue: 0,
      formatValue: (v) => `${(v * travelIn).toFixed(2)}" (${(v * travelMm).toFixed(0)} mm)`,
      transforms: [
        { kind: 'rotateZ', solids: rotatingCrankSolids, pivot: [0, axleY, 0], angleDeg: crankDegForTravel },
        { kind: 'translate', solids: movingLiftSolids, delta: [0, travelMm, 0] },
      ],
    },
  ];

  const gearMeta = gear.gearMeta;
  const springMeta = spring.springMeta;
  const stab = report.stability;
  const mh = report.mechanismHold;
  const tryIt = {
    scenes: [
      { id: 'lift_block', label: 'Lift the block', actionValues: { crank_lift: 0.65 }, camera: { yawDeg: 34, pitchDeg: 20, dist: 380, target: [0, 105, 0] } },
      { id: 'see_gear', label: 'See the gear', actionValues: { crank_lift: 0.25 }, camera: { yawDeg: 18, pitchDeg: 10, dist: 190, target: [10, axleY, 4] } },
    ],
    getReadouts: (vals = {}) => {
      const u = Math.max(0, Math.min(1, Number(vals.crank_lift || 0)));
      return [
        { label: 'Lift Height', value: `${(u * travelIn).toFixed(2)} in (${(u * travelMm).toFixed(1)} mm)` },
        { label: 'Crank Rotation', value: `${(u * crankDegForTravel).toFixed(0)}° (${((u * crankDegForTravel) / 360).toFixed(2)} rev)` },
        { label: 'Sliding SF', value: `${stab?.minSlidingSF ?? '—'}× (${stab?.slidingOk !== false ? 'PASS' : 'SLIDES'})` },
        { label: 'Hold Margin', value: `${mh?.holdSF ?? '—'}× (${mh?.holdSfSlick ?? '—'}× slick)` },
        { label: 'Pinion (12 DP)', value: `${gearTeeth}T · Ø${gearMeta.pitchDiameterMm.toFixed(1)} mm${gearMeta.undercutRisk ? ' (undercut)' : ''}` },
        { label: 'Spring Rate', value: `${springMeta.rateLbPerIn} lb/in (${springMeta.coilBind ? 'BIND' : 'OK'})` },
      ];
    },
    notes: [
      gearMeta.undercutRisk
        ? `12 DP ${gearTeeth}T pinion triggers undercut-root warning (need >= ${gearMeta.minTeethNoUndercut}T at 20° PA). Switch to 18T+ to eliminate undercut.`
        : `${gearTeeth}T 12 DP pinion clears the ${gearMeta.minTeethNoUndercut}T undercut limit.`,
      `Open rack-and-pinion mesh is a pinch hazard — keep fingers clear during operation.`,
      `Holding height relies on spring-loaded friction ring (${mh?.holdSF}× nominal, ${mh?.holdSfSlick}× if parts are slick).`,
      includeBallast
        ? `With ballast the estimated sliding SF is ${stab?.minSlidingSF}× assuming rubber feet at μ = ${footFrictionMu}.`
        : `Without ballast the estimated sliding SF is ${stab?.minSlidingSF}× at μ = ${footFrictionMu}, below the 1.5× target.`,
    ],
  };

  const allParts = report.exportParts || report.parts.map((p) => p.solid || p);
  const grainAxes = {};
  for (const p of allParts) grainAxes[p.name] = 'none';

  // Packet methods close over this report, so attach the same guide and bed Studio uses.
  return Object.assign(report, {
    params: { travelIn, crankRadiusIn, frameWidthIn, platformLongIn, platformDeepIn, gearTeeth, includeBallast, units },
    overallDimsMm: { width: frameW, depth: frameD, height: platBotY + platT + travelMm },
    allParts,
    grainAxes,
    buildPlan,
    shoppingList,
    printBed,
    sliceSummary,
    actions,
    tryIt,
    headerMeta: {
      subLabel: `12 DP ${gearTeeth}T · 7×7" Bed · ${shoppingList.totalFilamentOz} oz PLA`,
      verifyBadge: `${report.ok ? '✓' : '⚠'} ${report.interferences.length} Clashes · Slide ${stab?.minSlidingSF ?? '—'}× · Hold ${mh?.holdSF ?? '—'}×`,
      verifyOk: report.ok,
      preflightBadge: `${shoppingList.hardware.length} hardware · ${shoppingList.filament.length} filament · ${shoppingList.consumables.length} extras`,
    },
    liveStats: [
      { label: 'PLA Filament (sliced)', value: `${shoppingList.totalFilamentOz} oz (${shoppingList.totalFilamentG} g)` },
      { label: 'Print Bed (7×7")', value: `${printBed.platesUsed} plate${printBed.platesUsed === 1 ? '' : 's'} (${printBed.fitsSinglePlate ? 'FITS' : 'MULTI'})` },
      { label: 'Sliding SF', value: `${stab?.minSlidingSF ?? '—'}×` },
      { label: 'Hold Margin', value: `${mh?.holdSF ?? '—'}× (${mh?.holdSfSlick ?? '—'}× slick)` },
      { label: 'Pinion / Rack', value: `12 DP ${gearTeeth}T / ${rackTeeth}T` },
      { label: 'Spring Rate', value: `${springMeta.rateLbPerIn} lb/in` },
    ],
  });
}

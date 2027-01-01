// Built-in component and preset exports registered into defaultComponentRegistry.
// Zero-dependency ESM module; inlines preset data as plain JS (no JSON import attributes)
// and uses the `_ci` prefix for pack_studio.mjs and Worker concatenation safety.

import { definePreset, defaultComponentRegistry } from '../component.mjs';
import { gasStrutComponent } from './gas_strut.mjs';
import { hydraulicCylinderComponent } from './hydraulic_cylinder.mjs';
import { clevisBracketComponent } from './clevis_bracket.mjs';
import { casterWheelComponent } from './caster_wheel.mjs';
import { nemaStepperComponent } from './nema_stepper.mjs';
import {
  hexBoltComponent,
  hexNutComponent,
  flatWasherComponent,
  shaftCollarComponent,
  guideRodComponent,
  rubberFootComponent,
} from './standard_hardware.mjs';

const _ciMahiong100nGasStrutSpec = {
  id: 'mahiong-100n-10in-gas-strut',
  component: 'gas-strut',
  title: 'MAHIONG 100N (22.5 lb) 10" Gas Strut',
  params: {
    extendedLen: '248 mm',
    barrelLen: '120 mm',
    stroke: '82 mm',
    barrelDia: '15 mm',
    rodDia: '6 mm',
    forceN: 100,
    baseMount: 'flat_2slot',
    rodMount: 'round_3hole',
    basePlateLen: '40 mm',
    basePlateW: '15 mm',
    rodPlateDia: '30 mm',
    screwLen: '16 mm',
  },
  sourcing: {
    kind: 'cots',
    vendor: 'Amazon',
    brand: 'MAHIONG',
    sku: 'B0BQ6SY47F',
    asin: 'B0BQ6SY47F',
    url: 'https://www.amazon.com/dp/B0BQ6SY47F',
    packQty: 10,
    priceUsd: 18.99,
    pricePer: 'pack',
    loadRatingN: 100,
    loadRatingLb: 22.5,
    includedHardware: '50× 16 mm (0.63") flat-head screws (5 per strut)',
    verifiedDate: '2026-12-30',
    notes: 'Diagram dims verified (248/120/82 mm, 16 mm screws). barrelDia/rodDia/plate bolt spacing use standard 100N cabinet defaults — tweak with calipers if needed.',
  },
};

export const mahiong100nGasStrutPreset = definePreset(_ciMahiong100nGasStrutSpec);

defaultComponentRegistry.registerComponent(gasStrutComponent);
defaultComponentRegistry.registerComponent(hydraulicCylinderComponent);
defaultComponentRegistry.registerComponent(clevisBracketComponent);
defaultComponentRegistry.registerComponent(casterWheelComponent);
defaultComponentRegistry.registerComponent(nemaStepperComponent);
defaultComponentRegistry.registerComponent(hexBoltComponent);
defaultComponentRegistry.registerComponent(hexNutComponent);
defaultComponentRegistry.registerComponent(flatWasherComponent);
defaultComponentRegistry.registerComponent(shaftCollarComponent);
defaultComponentRegistry.registerComponent(guideRodComponent);
defaultComponentRegistry.registerComponent(rubberFootComponent);
defaultComponentRegistry.registerPreset(mahiong100nGasStrutPreset);

export {
  gasStrutComponent,
  hydraulicCylinderComponent,
  clevisBracketComponent,
  casterWheelComponent,
  nemaStepperComponent,
  hexBoltComponent,
  hexNutComponent,
  flatWasherComponent,
  shaftCollarComponent,
  guideRodComponent,
  rubberFootComponent,
};

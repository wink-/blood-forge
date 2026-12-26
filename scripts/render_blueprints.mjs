// Explicit showcase SVG blueprint generator (keeps `npm test` side-effect free).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createForge, renderBlueprintSVG } from '../sdk/index.mjs';
import * as r1 from '../examples/01_plastic_enclosure.mjs';
import * as r4 from '../examples/04_workshop_bench.mjs';
import * as r5 from '../examples/05_trailer_frame.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forge = await createForge();
mkdirSync(resolve(ROOT, 'docs/assets'), { recursive: true });

const trailerRes = await r5.build(forge);
const trailerSvg = renderBlueprintSVG(trailerRes, { title: '5×8 ft Welded Utility Trailer — FEA Blueprint' });
writeFileSync(resolve(ROOT, 'docs/assets/blueprint-trailer.svg'), trailerSvg, 'utf8');

const encRes = await r1.build(forge);
const encSvg = renderBlueprintSVG(encRes, { title: '3D-Printed Electronics Enclosure — Blueprint' });
writeFileSync(resolve(ROOT, 'docs/assets/blueprint-enclosure.svg'), encSvg, 'utf8');

const benchRes = await r4.build(forge);
const benchNestSvg = benchRes.toSheetNestSVG({ title: 'Workshop Bench — 4×8 ft Baltic Birch Sheet Nesting' });
writeFileSync(resolve(ROOT, 'docs/assets/sheet-nest-bench.svg'), benchNestSvg, 'utf8');

console.log(`Rendered blueprints: trailer=${(trailerSvg.length / 1024).toFixed(1)} KB, enclosure=${(encSvg.length / 1024).toFixed(1)} KB, bench-nest=${(benchNestSvg.length / 1024).toFixed(1)} KB`);

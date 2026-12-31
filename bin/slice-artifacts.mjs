import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Shared by the CLI and stdio MCP. Use the actual export layout, even if a
// previous review or inspect_build already cached an assembly slice.
export function writeSliceArtifacts(forge, report, bed, {
  outDir, slug, filesWritten, sliceOpts, sliceJson, writeJson = true, layerSvg, layerPng, shop,
}) {
  const requested = sliceJson || layerSvg || layerPng;
  if (!requested && !(shop && report.domain === '3d_print')) return;
  const title = report.title || slug;
  const opts = requested ? sliceOpts : { autoOrient: true, ...sliceOpts };
  const result = bed ? bed.slice(opts)
    : typeof report.slice === 'function' ? report.slice(opts) : forge.slice(report, opts);

  function emit(slice, name, label) {
    const { sliceLayer, toLayerSVG, toLayerPNG, ...summary } = slice;
    summary.source = bed ? 'printBed' : 'assembly';
    const write = (suffix, data) => {
      if (!data?.length) return;
      const path = resolve(outDir, name + suffix);
      writeFileSync(path, data);
      filesWritten.push(path);
    };
    if (sliceJson && writeJson) write('.slice.json', JSON.stringify(summary, null, 2));
    const preview = { title: label, ...sliceOpts };
    if (layerSvg) write('.layer.svg', slice.toLayerSVG(preview));
    if (layerPng) write('.layer.png', slice.toLayerPNG(preview));
    return summary;
  }

  const summary = emit(result, slug, title);
  if ((layerSvg || layerPng || (sliceJson && writeJson)) && bed?.platesUsed > 1) {
    for (let i = 0; i < bed.platesUsed; i++) {
      emit(bed.slice({ ...opts, plateIdx: i }), `${slug}_bed_p${i + 1}`, `${title} - Plate ${i + 1}`);
    }
  }
  return summary;
}

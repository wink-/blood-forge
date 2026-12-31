import { resolve } from 'node:path';

import { buildReview } from '../sdk/optimize.mjs';

// Resolve packing, slicing and the verdict before writing anything. The MCP
// caller passes a detached report so a diagnostic export cannot change a build.
export function preparePrintExport(forge, report, {
  parts, packet, printBed, shop, sliceRequested, sliceOpts, bedOpts, dxfOpts, previous, artifactNotes, goals: explicitGoals,
}) {
  const goals = explicitGoals !== undefined ? explicitGoals : report.review?.goals;
  const bedOptions = { title: report.title, ...bedOpts };
  if (goals?.bedW !== undefined) bedOptions.bedW ??= goals.bedW;
  if (goals?.bedD !== undefined) bedOptions.bedD ??= goals.bedD;
  if (sliceOpts?.autoOrient === false && bedOptions.autoOrient === undefined) {
    bedOptions.autoOrient = false;
  }
  let bed, bedSummary;
  if (printBed || (packet && report.domain === '3d_print' && parts.length)) {
    try {
      bed = forge.packForPrintBed(parts, bedOptions);
      if (!bed.platesUsed) throw new Error('No printable parts.');
      const { bedW, bedD, packingMode, platesUsed, fitsSinglePlate, placements } = bed;
      bedSummary = { bedW, bedD, packingMode, platesUsed, fitsSinglePlate, placements, partCount: parts.length };
    } catch (err) {
      if (!packet) throw err;
      bed = undefined;
      const error = String(err?.message || err);
      bedSummary = { ok: false, skipped: true, error };
      const note = `Print bed packing skipped: ${error}`;
      artifactNotes.push(note);
      report.warnings = [...(report.warnings || []), note];
    }
    report.printBed = bedSummary;
  }

  const needsSlice = sliceRequested || (shop && report.domain === '3d_print')
    || goals?.maxFilamentG !== undefined || goals?.maxPrintTimeMin !== undefined || goals?.zeroThinWalls;
  const opts = sliceRequested ? sliceOpts : { autoOrient: true, ...sliceOpts };
  let result, slice;
  if (needsSlice) {
    // report.slice() updates the original report via a closure. Slice the same
    // geometry directly to keep the cached design and last inspection intact.
    result = bed ? bed.slice(opts) : forge.slice(report, { title: report.title, ...opts });
    const { sliceLayer, toLayerSVG, toLayerPNG, ...summary } = result;
    slice = { ...summary, source: bed ? 'printBed' : 'assembly' };
    report.sliceSummary = slice;
  }
  const review = buildReview(report, goals, previous, {
    exportSlice: slice, exportBed: bedSummary, bedOpts, sliceOpts, dxfOpts,
  });
  return { review, bed, bedSummary, slice, result, opts, printBedFailed: Boolean(printBed && bedSummary?.skipped) };
}

export function writeSliceArtifacts(prepared, stageFile, {
  outDir, slug, title, filesWritten, sliceJson, writeJson = true, layerSvg, layerPng,
}) {
  const { bed, result, opts } = prepared;
  if (!result || !(sliceJson || layerSvg || layerPng)) return;
  function emit(slice, name, label) {
    const { sliceLayer, toLayerSVG, toLayerPNG, ...summary } = slice;
    summary.source = bed ? 'printBed' : 'assembly';
    const write = (suffix, data) => {
      if (!data?.length) return;
      const path = resolve(outDir, name + suffix);
      stageFile(path, data);
      filesWritten.push(path);
    };
    if (sliceJson && writeJson) write('.slice.json', JSON.stringify(summary, null, 2));
    const preview = { title: label, ...opts };
    if (layerSvg) write('.layer.svg', slice.toLayerSVG(preview));
    if (layerPng) write('.layer.png', slice.toLayerPNG(preview));
  }

  emit(result, slug, title || slug);
  if ((layerSvg || layerPng || (sliceJson && writeJson)) && bed?.platesUsed > 1) {
    for (let i = 0; i < bed.platesUsed; i++) {
      emit(bed.slice({ ...opts, plateIdx: i }), `${slug}_bed_p${i + 1}`, `${title || slug} - Plate ${i + 1}`);
    }
  }
}

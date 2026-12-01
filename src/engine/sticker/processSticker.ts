import { buildStickerBleedAndMasks } from './maskAndBleed';
import { traceCutContoursMm } from './contourTrace';
import type { ProcessedSticker, StickerProcessOptions, StickerSource } from './types';

export function processStickerSource(
  source: StickerSource,
  opts: StickerProcessOptions
): ProcessedSticker {
  const effectiveOpts: StickerProcessOptions = {
    ...opts,
    heightMm: source.heightMm,
  };

  const bleedOut = buildStickerBleedAndMasks(
    source.rgba,
    source.width,
    source.height,
    effectiveOpts
  );

  const cutContoursMm = traceCutContoursMm(
    bleedOut.cutMask,
    bleedOut.outWidth,
    bleedOut.outHeight,
    bleedOut.mmPerPx,
    effectiveOpts.smoothPx
  );

  return {
    id: source.id,
    name: source.name,
    outWidth: bleedOut.outWidth,
    outHeight: bleedOut.outHeight,
    bleedRgba: bleedOut.bleedRgba,
    origRgba: bleedOut.origRgba,
    bleedMask: bleedOut.bleedMask,
    cutContoursMm,
    stickerWidthMm: bleedOut.stickerWidthMm,
    stickerHeightMm: bleedOut.stickerHeightMm,
    totalWidthMm: bleedOut.totalWidthMm,
    totalHeightMm: bleedOut.totalHeightMm,
    dpi: bleedOut.dpi,
    mmPerPx: bleedOut.mmPerPx,
    bleedPx: bleedOut.bleedPx,
    padPx: bleedOut.padPx,
  };
}

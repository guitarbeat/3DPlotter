import type { StickerProcessOptions } from './types';

const INF = 1e20;

/**
 * 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher, 2012)
 * with exact nearest-site index tracking. Runs in strictly O(n).
 */
function edt1d(
  f: Float64Array,
  srcIdx: Int32Array,
  n: number,
  dOut: Float64Array,
  idxOut: Int32Array,
  v: Int32Array,
  z: Float64Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;

  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (k > 0 && s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    const diff = q - p;
    dOut[q] = diff * diff + f[p];
    idxOut[q] = srcIdx[p];
  }
}

export interface EdtResult {
  /** Squared Euclidean distance (in px^2) from each pixel to nearest foreground pixel */
  distSq: Float32Array;
  /** Linear index (y * width + x) of nearest foreground pixel */
  nearest: Int32Array;
}

/**
 * Exact 2D Euclidean Distance Transform with nearest-pixel index propagation.
 * Foregrounds are pixels where `mask[i] === targetVal`.
 */
export function computeEdt2D(
  mask: Uint8Array,
  width: number,
  height: number,
  targetVal = 1
): EdtResult {
  const size = width * height;
  const distSq = new Float32Array(size);
  const nearest = new Int32Array(size);

  const maxDim = Math.max(width, height);
  const f = new Float64Array(maxDim);
  const sIdx = new Int32Array(maxDim);
  const dOut = new Float64Array(maxDim);
  const iOut = new Int32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  const tempD = new Float32Array(size);
  const tempI = new Int32Array(size);

  // Pass 1: columns
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      if (mask[idx] === targetVal) {
        f[y] = 0;
        sIdx[y] = idx;
      } else {
        f[y] = INF;
        sIdx[y] = -1;
      }
    }
    edt1d(f, sIdx, height, dOut, iOut, v, z);
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      tempD[idx] = dOut[y];
      tempI[idx] = iOut[y];
    }
  }

  // Pass 2: rows
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      f[x] = tempD[rowOff + x];
      sIdx[x] = tempI[rowOff + x];
    }
    edt1d(f, sIdx, width, dOut, iOut, v, z);
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      distSq[idx] = dOut[x];
      nearest[idx] = iOut[x];
    }
  }

  return { distSq, nearest };
}

/** Exact circular dilation using 2D EDT */
export function dilateMask(mask: Uint8Array, w: number, h: number, radiusPx: number): Uint8Array {
  if (radiusPx <= 0) {
    const copy = new Uint8Array(mask.length);
    copy.set(mask);
    return copy;
  }
  const { distSq } = computeEdt2D(mask, w, h, 1);
  const r2 = radiusPx * radiusPx;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    if (distSq[i] <= r2) out[i] = 1;
  }
  return out;
}

/** Exact circular erosion using 2D EDT on background */
export function erodeMask(mask: Uint8Array, w: number, h: number, radiusPx: number): Uint8Array {
  if (radiusPx <= 0) {
    const copy = new Uint8Array(mask.length);
    copy.set(mask);
    return copy;
  }
  const { distSq } = computeEdt2D(mask, w, h, 0);
  const r2 = radiusPx * radiusPx;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    if (mask[i] === 1 && distSq[i] > r2) out[i] = 1;
  }
  return out;
}

/**
 * Flood-fill from the image border on background pixels (0) to find exterior,
 * then mark all non-exterior pixels as foreground (1) to fill interior holes.
 */
export function fillInteriorHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const size = w * h;
  const exterior = new Uint8Array(size);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;

  const pushIfBg = (x: number, y: number) => {
    const idx = y * w + x;
    if (mask[idx] === 0 && exterior[idx] === 0) {
      exterior[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) pushIfBg(x - 1, y);
    if (x + 1 < w) pushIfBg(x + 1, y);
    if (y > 0) pushIfBg(x, y - 1);
    if (y + 1 < h) pushIfBg(x, y + 1);
  }

  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = exterior[i] === 1 ? 0 : 1;
  }
  return out;
}

/** Find tight bounding box of pixels with alpha >= threshold */
export function findOpaqueBounds(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  alphaThreshold: number
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (rgba[rowOff + x * 4 + 3] >= alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return { minX, minY, maxX, maxY };
}

export interface BleedPipelineOutput {
  outWidth: number;
  outHeight: number;
  bleedRgba: Uint8ClampedArray;
  origRgba: Uint8ClampedArray;
  /** Binary mask for the cut contour (after merge, hole fill, and cut inset) */
  cutMask: Uint8Array;
  /** Binary mask for the outer printed bleed boundary */
  bleedMask: Uint8Array;
  stickerWidthMm: number;
  stickerHeightMm: number;
  totalWidthMm: number;
  totalHeightMm: number;
  dpi: number;
  mmPerPx: number;
  bleedPx: number;
  padPx: number;
}

/**
 * Full pixel pipeline for borderless stickers:
 * 1. Tight-crop to artwork alpha bounds
 * 2. Compute physical mmPerPx from finished sticker height
 * 3. Pad canvas by bleed + merge margin
 * 4. Build artwork mask, optionally erode fringe, optionally close gaps (mergeNearby), optionally fill holes
 * 5. Apply cut line inset (shrink cutMask slightly inward so drift cuts color, not white backing)
 * 6. Dilate cutMask outward by bleedPx (or full exterior + hole bleed) and propagate nearest opaque RGB color
 */
export function buildStickerBleedAndMasks(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  opts: StickerProcessOptions
): BleedPipelineOutput {
  const alphaThr = Math.max(1, Math.min(255, Math.round(opts.alphaThreshold)));
  const bounds = findOpaqueBounds(srcRgba, srcW, srcH, alphaThr) ?? {
    minX: 0,
    minY: 0,
    maxX: srcW - 1,
    maxY: srcH - 1,
  };

  const cropW = Math.max(1, bounds.maxX - bounds.minX + 1);
  const cropH = Math.max(1, bounds.maxY - bounds.minY + 1);

  const safeHeightMm = Math.max(5, opts.heightMm);
  const mmPerPx = safeHeightMm / cropH;
  const stickerWidthMm = cropW * mmPerPx;
  const stickerHeightMm = safeHeightMm;
  const dpi = Math.round(25.4 / mmPerPx);

  const bleedPx = Math.max(0, opts.bleedMm / mmPerPx);
  const mergePx = opts.mergeNearby ? Math.max(0, opts.mergeRadiusMm / mmPerPx) : 0;
  const insetPx = Math.max(0, opts.cutInsetMm / mmPerPx);

  // Pad sufficiently so bleed + morphological closing + marching squares never touch image edges
  const padPx = Math.ceil(bleedPx + Math.max(4, mergePx * 0.5) + 4);
  const outWidth = cropW + padPx * 2;
  const outHeight = cropH + padPx * 2;
  const size = outWidth * outHeight;

  const origRgba = new Uint8ClampedArray(size * 4);
  const artMask = new Uint8Array(size);
  // High-confidence opaque color source mask (avoid muddy low-alpha fringe colors)
  const colorSrcMask = new Uint8Array(size);
  const colorAlphaFloor = Math.min(250, Math.max(alphaThr, 200));
  let hasHighAlpha = false;

  for (let y = 0; y < cropH; y++) {
    const sy = bounds.minY + y;
    const dy = y + padPx;
    for (let x = 0; x < cropW; x++) {
      const sx = bounds.minX + x;
      const dx = x + padPx;
      const si = (sy * srcW + sx) * 4;
      const di = (dy * outWidth + dx) * 4;
      const a = srcRgba[si + 3];
      origRgba[di] = srcRgba[si];
      origRgba[di + 1] = srcRgba[si + 1];
      origRgba[di + 2] = srcRgba[si + 2];
      origRgba[di + 3] = a;
      if (a >= alphaThr) {
        artMask[dy * outWidth + dx] = 1;
      }
      if (a >= colorAlphaFloor) {
        colorSrcMask[dy * outWidth + dx] = 1;
        hasHighAlpha = true;
      }
    }
  }

  // Fallback if image is semi-transparent throughout
  const rawColorMask = hasHighAlpha ? colorSrcMask : artMask;
  const erodedColorMask =
    opts.erodePx > 0 ? erodeMask(rawColorMask, outWidth, outHeight, opts.erodePx) : rawColorMask;

  // Verify erosion didn't wipe out thin artwork
  let erodedCount = 0;
  for (let i = 0; i < size; i++) erodedCount += erodedColorMask[i];
  const colorSeedMask = erodedCount > 0 ? erodedColorMask : rawColorMask;

  // Step 1: Shape mask for cutting
  let shapeMask: Uint8Array = artMask;
  if (opts.erodePx > 0) {
    const er = erodeMask(shapeMask, outWidth, outHeight, opts.erodePx * 0.5);
    let cnt = 0;
    for (let i = 0; i < size; i++) cnt += er[i];
    if (cnt > 0) shapeMask = er;
  }

  // Morphological closing to merge nearby disconnected parts (e.g., floating stars, separate letters)
  if (mergePx > 0.25) {
    const dilated = dilateMask(shapeMask, outWidth, outHeight, mergePx);
    shapeMask = erodeMask(dilated, outWidth, outHeight, mergePx);
  }

  // Fill interior holes if requested
  if (opts.fillHoles) {
    shapeMask = fillInteriorHoles(shapeMask, outWidth, outHeight);
  }

  // Cut line inset: shrink cut contour slightly inward so small cutter misalignment stays inside printed color
  let cutMask: Uint8Array = shapeMask;
  if (insetPx > 0.15) {
    const insetMask = erodeMask(shapeMask, outWidth, outHeight, insetPx);
    let cnt = 0;
    for (let i = 0; i < size; i++) cnt += insetMask[i];
    if (cnt > 0) cutMask = insetMask;
  }

  // Bleed mask: dilate shapeMask outward by bleedPx
  // If fillHoles is false and bleedInsideHoles is false, keep interior holes clear of bleed
  let bleedMask: Uint8Array;
  if (bleedPx > 0.05) {
    const rawBleed = dilateMask(shapeMask, outWidth, outHeight, bleedPx);
    if (!opts.fillHoles && !opts.bleedInsideHoles) {
      // Only allow bleed into exterior + original shapeMask (not into interior holes)
      const filledShape = fillInteriorHoles(shapeMask, outWidth, outHeight);
      bleedMask = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        const isInteriorHole = filledShape[i] === 1 && shapeMask[i] === 0;
        if (rawBleed[i] === 1 && !isInteriorHole) {
          bleedMask[i] = 1;
        }
      }
    } else {
      bleedMask = rawBleed;
    }
  } else {
    bleedMask = new Uint8Array(shapeMask.length);
    bleedMask.set(shapeMask);
  }

  // Step 2: Color propagation via exact 2D EDT from colorSeedMask
  const { nearest } = computeEdt2D(colorSeedMask, outWidth, outHeight, 1);
  const bleedRgba = new Uint8ClampedArray(size * 4);

  for (let i = 0; i < size; i++) {
    if (bleedMask[i] === 0) continue;
    const di = i * 4;
    const origA = origRgba[di + 3];
    const srcI = nearest[i];
    if (srcI < 0) continue;
    const si = srcI * 4;

    if (origA >= 250) {
      // Pure opaque original artwork pixel
      bleedRgba[di] = origRgba[di];
      bleedRgba[di + 1] = origRgba[di + 1];
      bleedRgba[di + 2] = origRgba[di + 2];
      bleedRgba[di + 3] = 255;
    } else if (origA > 0) {
      // Smoothly alpha-composite semi-transparent edge pixels over propagated bleed color (eliminates white/gray halo!)
      const a = origA / 255;
      const inv = 1 - a;
      bleedRgba[di] = Math.round(origRgba[di] * a + origRgba[si] * inv);
      bleedRgba[di + 1] = Math.round(origRgba[di + 1] * a + origRgba[si + 1] * inv);
      bleedRgba[di + 2] = Math.round(origRgba[di + 2] * a + origRgba[si + 2] * inv);
      bleedRgba[di + 3] = 255;
    } else {
      // Pure bleed zone pixel: exact nearest opaque edge color
      bleedRgba[di] = origRgba[si];
      bleedRgba[di + 1] = origRgba[si + 1];
      bleedRgba[di + 2] = origRgba[si + 2];
      bleedRgba[di + 3] = 255;
    }
  }

  // Compute exact bleed bounding box in mm
  const bleedBounds = findOpaqueBounds(bleedRgba, outWidth, outHeight, 128);
  const totalWidthMm = bleedBounds
    ? (bleedBounds.maxX - bleedBounds.minX + 1) * mmPerPx
    : stickerWidthMm + opts.bleedMm * 2;
  const totalHeightMm = bleedBounds
    ? (bleedBounds.maxY - bleedBounds.minY + 1) * mmPerPx
    : stickerHeightMm + opts.bleedMm * 2;

  return {
    outWidth,
    outHeight,
    bleedRgba,
    origRgba,
    cutMask,
    bleedMask,
    stickerWidthMm,
    stickerHeightMm,
    totalWidthMm,
    totalHeightMm,
    dpi,
    mmPerPx,
    bleedPx,
    padPx,
  };
}

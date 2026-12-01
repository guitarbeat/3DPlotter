import type { CanvasItem, Contour, MatConfig, Pt, VectorShape } from '../../types/studio';
import { bboxOf, makeItemTransformer, pointInShape } from '../geometry';
import { nextItemId } from '../fonts';
import { dilateMask, erodeMask, fillInteriorHoles } from '../sticker/maskAndBleed';
import { traceCutContoursMm } from '../sticker/contourTrace';
import { computeSheetLayout, type SheetStickerEntry } from '../sticker/sheetNesting';
import type { ProcessedSticker, RotationStep, SheetSettings } from '../sticker/types';

/** Draw a thick pixel segment onto a binary mask (pure JS, works in Node & browser) */
function drawSegmentToMask(
  mask: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radiusPx: number
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 1.5));
  const r = Math.max(0, Math.ceil(radiusPx));
  const r2 = radiusPx * radiusPx + 0.25;

  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = Math.round(x0 + dx * t);
    const cy = Math.round(y0 + dy * t);
    const minY = Math.max(0, cy - r);
    const maxY = Math.min(h - 1, cy + r);
    const minX = Math.max(0, cx - r);
    const maxX = Math.min(w - 1, cx + r);
    for (let y = minY; y <= maxY; y++) {
      const oy = y - cy;
      const oy2 = oy * oy;
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const ox = x - cx;
        if (ox * ox + oy2 <= r2) {
          mask[row + x] = 1;
        }
      }
    }
  }
}

export interface RasterizedItemMask {
  mask: Uint8Array;
  width: number;
  height: number;
  mmPerPx: number;
  /** World-mm origin of mask pixel (0,0) */
  originXMm: number;
  originYMm: number;
  /** Tight world-mm bounds of the item geometry */
  bounds: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * Pure-geometry rasterizer converting any Plotter Studio `CanvasItem` into a binary
 * occupancy mask suitable for the shared Sticker Sheet Generator EDT bleed, contour
 * offset, and 2D bitmask nesting engines.
 */
export function rasterizeCanvasItemToMask(
  item: CanvasItem,
  padMm: number,
  targetMmPerPx = 0.45
): RasterizedItemMask | null {
  const xf = makeItemTransformer(item);
  const worldPolys: { pts: Pt[]; closed: boolean; filled: boolean }[] = [];
  const allPts: Pt[] = [];

  for (const sh of item.shapes) {
    if (sh.fill === 2) continue;
    for (const c of sh.contours) {
      if (c.pts.length < 2) continue;
      const wp = c.pts.map((p) => xf(p));
      for (const p of wp) allPts.push(p);
      worldPolys.push({ pts: wp, closed: c.closed, filled: c.closed && sh.fill === 1 });
    }
  }

  if (allPts.length === 0) return null;
  const bounds = bboxOf(allPts);
  const spanW = Math.max(1, bounds.x1 - bounds.x0);
  const spanH = Math.max(1, bounds.y1 - bounds.y0);

  // Keep mask dimension bounded (~320px max) for instant <15ms EDT & nesting
  const totalW = spanW + padMm * 2;
  const totalH = spanH + padMm * 2;
  const mmPerPx = Math.max(targetMmPerPx, Math.max(totalW, totalH) / 320);

  const width = Math.max(8, Math.ceil(totalW / mmPerPx) + 2);
  const height = Math.max(8, Math.ceil(totalH / mmPerPx) + 2);
  const originXMm = bounds.x0 - padMm - mmPerPx;
  const originYMm = bounds.y0 - padMm - mmPerPx;

  const mask = new Uint8Array(width * height);
  const closedPolys: Pt[][] = [];

  for (const poly of worldPolys) {
    const strokeRadiusPx = Math.max(0.8, 0.4 / mmPerPx);
    for (let i = 1; i < poly.pts.length; i++) {
      const a = poly.pts[i - 1];
      const b = poly.pts[i];
      drawSegmentToMask(
        mask,
        width,
        height,
        (a.x - originXMm) / mmPerPx,
        (a.y - originYMm) / mmPerPx,
        (b.x - originXMm) / mmPerPx,
        (b.y - originYMm) / mmPerPx,
        strokeRadiusPx
      );
    }
    if (poly.closed && poly.pts.length >= 3) {
      const a = poly.pts[poly.pts.length - 1];
      const b = poly.pts[0];
      drawSegmentToMask(
        mask,
        width,
        height,
        (a.x - originXMm) / mmPerPx,
        (a.y - originYMm) / mmPerPx,
        (b.x - originXMm) / mmPerPx,
        (b.y - originYMm) / mmPerPx,
        strokeRadiusPx
      );
      closedPolys.push(poly.pts);
    }
  }

  // Fill closed polygons using shared pointInShape scan
  if (closedPolys.length > 0) {
    for (let y = 0; y < height; y++) {
      const wy = originYMm + (y + 0.5) * mmPerPx;
      if (wy < bounds.y0 - mmPerPx || wy > bounds.y1 + mmPerPx) continue;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        if (mask[row + x] === 1) continue;
        const wx = originXMm + (x + 0.5) * mmPerPx;
        if (wx < bounds.x0 - mmPerPx || wx > bounds.x1 + mmPerPx) continue;
        if (pointInShape(closedPolys, true, wx, wy)) {
          mask[row + x] = 1;
        }
      }
    }
  }

  return { mask, width, height, mmPerPx, originXMm, originYMm, bounds };
}

export interface ContourBorderOptions {
  /** Close gaps between disconnected letters/islands up to 2x mergeRadiusMm */
  mergeNearby?: boolean;
  mergeRadiusMm?: number;
  /** Fill enclosed interior holes */
  fillHoles?: boolean;
  /** Smoothness in mask pixels (2..6) */
  smoothPx?: number;
}

/**
 * Shared Sticker-Engine Contour-Hugging Cut Border for Plotter Studio!
 * Uses exact 2D EDT circular dilation + optional morphological closing + hole filling +
 * Marching Squares tracing from `src/engine/sticker/` to hug concave artwork & text silhouettes
 * instead of a loose convex hull.
 */
export function createContourCutBorderItem(
  source: CanvasItem,
  offsetMm = 3.0,
  opts: ContourBorderOptions = {}
): CanvasItem | null {
  const safeOffset = Math.max(0.5, Math.min(20, offsetMm));
  const mergeNearby = opts.mergeNearby ?? true;
  const mergeRadiusMm = opts.mergeRadiusMm ?? Math.max(1.5, safeOffset * 0.75);
  const fillHoles = opts.fillHoles ?? true;
  const smoothPx = opts.smoothPx ?? 2.5;

  const padMm = safeOffset + (mergeNearby ? mergeRadiusMm : 0) + 3;
  const raster = rasterizeCanvasItemToMask(source, padMm, 0.4);
  if (!raster) return null;

  let mask = raster.mask;
  const offsetPx = safeOffset / raster.mmPerPx;
  mask = dilateMask(mask, raster.width, raster.height, offsetPx);

  if (mergeNearby && mergeRadiusMm > 0.2) {
    const mPx = mergeRadiusMm / raster.mmPerPx;
    const closed = dilateMask(mask, raster.width, raster.height, mPx);
    mask = erodeMask(closed, raster.width, raster.height, mPx);
  }

  if (fillHoles) {
    mask = fillInteriorHoles(mask, raster.width, raster.height);
  }

  const localContoursMm = traceCutContoursMm(
    mask,
    raster.width,
    raster.height,
    raster.mmPerPx,
    smoothPx
  );
  if (localContoursMm.length === 0) return null;

  // Convert mask-local mm back to world mm
  const worldContours = localContoursMm.map((loop) =>
    loop.map((p) => ({ x: p.x + raster.originXMm, y: p.y + raster.originYMm }))
  );

  const flatPts = worldContours.flat();
  const bb = bboxOf(flatPts);
  const w = Math.max(1, bb.x1 - bb.x0);
  const h = Math.max(1, bb.y1 - bb.y0);

  const contours: Contour[] = worldContours.map((loop) => {
    // Strip duplicate closing point for closed: true storage
    const open = loop.length > 3 ? loop.slice(0, -1) : loop;
    return {
      pts: open.map((p) => ({ x: p.x - bb.x0, y: p.y - bb.y0 })),
      closed: true,
    };
  });

  const shape: VectorShape = {
    contours,
    evenOdd: true,
    fill: 0,
    lum: 0,
    stroke: true,
  };

  return {
    id: nextItemId('off'),
    name: `Contour Cut (+${safeOffset.toFixed(1)}mm)`,
    kind: 'offset',
    operation: 'cut',
    visible: true,
    locked: false,
    unitW: w,
    unitH: h,
    x: bb.x0,
    y: bb.y0,
    width: w,
    height: h,
    rotation: 0,
    mirrorX: false,
    mirrorY: false,
    shapes: [shape],
    fillStyle: 'outline',
    hatchAngle: 45,
    hatchSpacing: 1.2,
    hatchCross: false,
    meta: { sourceItemId: source.id, offsetMm: safeOffset },
  };
}

/**
 * Adapter: wrap a Plotter Studio `CanvasItem` into a `ProcessedSticker` occupancy shell
 * so it can be packed directly by the shared Sticker Sheet Generator `computeSheetLayout` engine!
 */
function canvasItemToNestableSticker(item: CanvasItem): ProcessedSticker | null {
  const raster = rasterizeCanvasItemToMask(item, 1.0, 0.55);
  if (!raster) return null;

  // Fill enclosed holes so nesting treats the item as a solid silhouette
  const solidMask = fillInteriorHoles(raster.mask, raster.width, raster.height);

  const tightW = Math.max(1, raster.bounds.x1 - raster.bounds.x0);
  const tightH = Math.max(1, raster.bounds.y1 - raster.bounds.y0);

  return {
    id: item.id,
    name: item.name,
    outWidth: raster.width,
    outHeight: raster.height,
    bleedRgba: new Uint8ClampedArray(0),
    origRgba: new Uint8ClampedArray(0),
    bleedMask: solidMask,
    cutContoursMm: [],
    stickerWidthMm: tightW,
    stickerHeightMm: tightH,
    totalWidthMm: tightW,
    totalHeightMm: tightH,
    dpi: Math.round(25.4 / raster.mmPerPx),
    mmPerPx: raster.mmPerPx,
    bleedPx: 0,
    padPx: 0,
  };
}

function buildMatSheetSettings(
  mat: MatConfig,
  gapMm: number,
  rotationStep: RotationStep,
  arrangement: 'nest' | 'grid' = 'nest'
): SheetSettings {
  return {
    paper: 'x2d',
    arrangement,
    rotationStep,
    orientation: 'portrait',
    marginMm: Math.max(0, mat.margin),
    gapMm: Math.max(0, gapMm),
    sheetDpi: 300,
    includePageOutline: false,
    trimCricutHeight: false,
    customPageWidthMm: mat.sheetW,
    customPageHeightMm: mat.sheetH,
  };
}

/**
 * Auto-Nest copies of a single selected `CanvasItem` onto the X2D cutting mat
 * using the shape-hugging 2D bitmask nesting engine.
 */
export function tileCanvasItemOnMat(
  source: CanvasItem,
  mat: MatConfig,
  options: {
    /** null = Fill Mat, or integer exact quantity */
    copies: number | null;
    gapMm: number;
    rotationStep: RotationStep;
    arrangement?: 'nest' | 'grid';
  }
): { items: CanvasItem[]; rotatedCount: number; gridCapacity: number } {
  // Normalize item at rotation=0 so nesting engine owns the clean rotation delta
  const unrotatedSource: CanvasItem = { ...source, rotation: 0 };
  const nestable = canvasItemToNestableSticker(unrotatedSource);
  if (!nestable) return { items: [], rotatedCount: 0, gridCapacity: 0 };

  const entries: SheetStickerEntry[] = [{ processed: nestable, copies: options.copies }];
  const sheetSettings = buildMatSheetSettings(
    mat,
    options.gapMm,
    options.rotationStep,
    options.arrangement ?? 'nest'
  );

  const layout = computeSheetLayout(entries, sheetSettings);
  if (layout.placements.length === 0) {
    return { items: [], rotatedCount: 0, gridCapacity: layout.gridCapacity };
  }

  // Map page coords (0..mat.sheetW, 0..mat.sheetH) onto actual mat canvas rect
  const matCanvasX = mat.sheetX + (mat.sheetW - layout.pageWidthMm) / 2;
  const matCanvasY = mat.bedY - (mat.sheetY + mat.sheetH) + (mat.sheetH - layout.pageHeightMm) / 2;

  const cloned: CanvasItem[] = layout.placements.map((p, idx) => ({
    ...unrotatedSource,
    id: idx === 0 ? source.id : nextItemId(source.kind),
    name: idx === 0 ? source.name : `${source.name} #${idx + 1}`,
    x: matCanvasX + p.cxMm - unrotatedSource.width / 2,
    y: matCanvasY + p.cyMm - unrotatedSource.height / 2,
    rotation: p.rotationDeg,
    shapes: unrotatedSource.shapes.map((s) => ({
      ...s,
      contours: s.contours.map((c) => ({ ...c, pts: c.pts.map((pt) => ({ ...pt })) })),
    })),
  }));

  return {
    items: cloned,
    rotatedCount: layout.rotatedCount,
    gridCapacity: layout.gridCapacity,
  };
}

/**
 * Shared Engine: Auto-Nest ALL currently visible unlocked layers tightly inside the X2D cutting mat
 * using the exact same shape-hugging 2D bitmask nesting engine as the Sticker Sheet Generator!
 */
export function autoNestAllMatItems(
  items: CanvasItem[],
  mat: MatConfig,
  gapMm = 2.0,
  rotationStep: RotationStep = 90
): { items: CanvasItem[]; movedCount: number; rotatedCount: number } {
  const nestTargets = items.filter((it) => it.visible && !it.locked);
  if (nestTargets.length === 0) return { items, movedCount: 0, rotatedCount: 0 };

  const entries: SheetStickerEntry[] = [];
  const targetById = new Map<string, CanvasItem>();

  for (const it of nestTargets) {
    const normalized: CanvasItem = { ...it, rotation: 0 };
    const nestable = canvasItemToNestableSticker(normalized);
    if (!nestable) continue;
    entries.push({ processed: nestable, copies: 1 });
    targetById.set(it.id, normalized);
  }

  if (entries.length === 0) return { items, movedCount: 0, rotatedCount: 0 };

  const sheetSettings = buildMatSheetSettings(mat, gapMm, rotationStep, 'nest');
  const layout = computeSheetLayout(entries, sheetSettings);
  if (layout.placements.length === 0) return { items, movedCount: 0, rotatedCount: 0 };

  const matCanvasX = mat.sheetX + (mat.sheetW - layout.pageWidthMm) / 2;
  const matCanvasY = mat.bedY - (mat.sheetY + mat.sheetH) + (mat.sheetH - layout.pageHeightMm) / 2;

  const placementById = new Map(layout.placements.map((p) => [p.stickerId, p]));
  let movedCount = 0;

  const updated = items.map((it) => {
    const p = placementById.get(it.id);
    if (!p) return it;
    movedCount++;
    return {
      ...it,
      x: matCanvasX + p.cxMm - it.width / 2,
      y: matCanvasY + p.cyMm - it.height / 2,
      rotation: p.rotationDeg,
    };
  });

  return { items: updated, movedCount, rotatedCount: layout.rotatedCount };
}

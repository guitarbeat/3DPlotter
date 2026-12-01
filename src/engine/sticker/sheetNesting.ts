import {
  PAPER_SPECS,
  type PlacedSticker,
  type ProcessedSticker,
  type RotationStep,
  type SheetLayoutResult,
  type SheetSettings,
} from './types';

interface RotatedBitmask {
  angleDeg: number;
  /** Width & height in grid cells */
  cw: number;
  ch: number;
  /** Offset from top-left cell to sticker's original center in grid cells */
  cxCell: number;
  cyCell: number;
  /** Packed Uint32 bitmask rows (stride = wordsPerRow) */
  wordsPerRow: number;
  rows: Uint32Array;
  /** Tight non-empty row span for faster collision tests */
  areaCells: number;
}

/**
 * Downsample a sticker's bleedMask into a rotated binary occupancy bitmask on a `cellMm` grid,
 * dilated by `halfGapMm` so two placed stickers are guaranteed never closer than `gapMm`.
 */
function buildRotatedBitmask(
  sticker: ProcessedSticker,
  angleDeg: number,
  cellMm: number,
  halfGapMm: number
): RotatedBitmask {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const srcW = sticker.outWidth;
  const srcH = sticker.outHeight;
  const srcCx = srcW / 2;
  const srcCy = srcH / 2;
  const mmPerPx = sticker.mmPerPx;

  // Find tight bounds of bleedMask in source pixels
  let minX = srcW;
  let minY = srcH;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < srcH; y++) {
    const off = y * srcW;
    for (let x = 0; x < srcW; x++) {
      if (sticker.bleedMask[off + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) {
    minX = 0;
    minY = 0;
    maxX = srcW - 1;
    maxY = srcH - 1;
  }

  // Transform the 4 corners of the tight bbox to find rotated extent in mm around sticker center
  const corners = [
    [(minX - srcCx) * mmPerPx, (minY - srcCy) * mmPerPx],
    [(maxX - srcCx) * mmPerPx, (minY - srcCy) * mmPerPx],
    [(maxX - srcCx) * mmPerPx, (maxY - srcCy) * mmPerPx],
    [(minX - srcCx) * mmPerPx, (maxY - srcCy) * mmPerPx],
  ];

  let rMinX = Infinity;
  let rMinY = Infinity;
  let rMaxX = -Infinity;
  let rMaxY = -Infinity;
  for (const [lx, ly] of corners) {
    const rx = lx * cos - ly * sin;
    const ry = lx * sin + ly * cos;
    if (rx < rMinX) rMinX = rx;
    if (rx > rMaxX) rMaxX = rx;
    if (ry < rMinY) rMinY = ry;
    if (ry > rMaxY) rMaxY = ry;
  }

  const padMm = Math.max(0, halfGapMm);
  rMinX -= padMm;
  rMinY -= padMm;
  rMaxX += padMm;
  rMaxY += padMm;

  const cw = Math.max(1, Math.ceil((rMaxX - rMinX) / cellMm));
  const ch = Math.max(1, Math.ceil((rMaxY - rMinY) / cellMm));
  const raw = new Uint8Array(cw * ch);

  // Sample sticker mask into rotated grid (inverse rotation)
  const dilateCells = Math.ceil(padMm / cellMm);
  for (let cy = 0; cy < ch; cy++) {
    const ry = rMinY + (cy + 0.5) * cellMm;
    for (let cx = 0; cx < cw; cx++) {
      const rx = rMinX + (cx + 0.5) * cellMm;
      const lx = (rx * cos + ry * sin) / mmPerPx + srcCx;
      const ly = (-rx * sin + ry * cos) / mmPerPx + srcCy;
      const ix = Math.round(lx);
      const iy = Math.round(ly);
      if (ix >= 0 && ix < srcW && iy >= 0 && iy < srcH && sticker.bleedMask[iy * srcW + ix]) {
        raw[cy * cw + cx] = 1;
      }
    }
  }

  // Dilate by halfGap in grid cells so minimum gap is strictly respected between bleed edges
  let finalMask = raw;
  if (dilateCells > 0) {
    finalMask = new Uint8Array(cw * ch);
    const r2 = (padMm / cellMm + 0.35) ** 2;
    for (let cy = 0; cy < ch; cy++) {
      for (let cx = 0; cx < cw; cx++) {
        if (!raw[cy * cw + cx]) continue;
        const y0 = Math.max(0, cy - dilateCells);
        const y1 = Math.min(ch - 1, cy + dilateCells);
        const x0 = Math.max(0, cx - dilateCells);
        const x1 = Math.min(cw - 1, cx + dilateCells);
        for (let yy = y0; yy <= y1; yy++) {
          const dy = yy - cy;
          const dy2 = dy * dy;
          const rowOff = yy * cw;
          for (let xx = x0; xx <= x1; xx++) {
            const dx = xx - cx;
            if (dx * dx + dy2 <= r2) {
              finalMask[rowOff + xx] = 1;
            }
          }
        }
      }
    }
  }

  // Re-tighten bounding box of finalMask
  let tMinX = cw;
  let tMinY = ch;
  let tMaxX = -1;
  let tMaxY = -1;
  for (let y = 0; y < ch; y++) {
    const off = y * cw;
    for (let x = 0; x < cw; x++) {
      if (finalMask[off + x]) {
        if (x < tMinX) tMinX = x;
        if (x > tMaxX) tMaxX = x;
        if (y < tMinY) tMinY = y;
        if (y > tMaxY) tMaxY = y;
      }
    }
  }

  if (tMaxX < tMinX) {
    tMinX = 0;
    tMinY = 0;
    tMaxX = cw - 1;
    tMaxY = ch - 1;
  }

  const tw = tMaxX - tMinX + 1;
  const th = tMaxY - tMinY + 1;
  const wordsPerRow = Math.ceil(tw / 32);
  const rows = new Uint32Array(th * wordsPerRow);
  let areaCells = 0;

  for (let y = 0; y < th; y++) {
    const srcOff = (y + tMinY) * cw + tMinX;
    const dstOff = y * wordsPerRow;
    for (let x = 0; x < tw; x++) {
      if (finalMask[srcOff + x]) {
        rows[dstOff + (x >>> 5)] |= 1 << (x & 31);
        areaCells++;
      }
    }
  }

  const cxCell = (-rMinX) / cellMm - tMinX;
  const cyCell = (-rMinY) / cellMm - tMinY;

  return { angleDeg, cw: tw, ch: th, cxCell, cyCell, wordsPerRow, rows, areaCells };
}

function getAllowedAngles(step: RotationStep): number[] {
  if (step === 0) return [0];
  if (step === 180) return [0, 180];
  const angles: number[] = [];
  for (let a = 0; a < 360; a += step) angles.push(a);
  return angles;
}

/** Check if bitmask `bm` collides with board occupancy grid at top-left cell (ox, oy) */
function collides(
  board: Uint32Array,
  boardWords: number,
  bm: RotatedBitmask,
  ox: number,
  oy: number
): boolean {
  const wordShift = ox >>> 5;
  const bitShift = ox & 31;
  const invShift = 32 - bitShift;

  for (let y = 0; y < bm.ch; y++) {
    const bRow = (oy + y) * boardWords + wordShift;
    const mRow = y * bm.wordsPerRow;
    if (bitShift === 0) {
      for (let w = 0; w < bm.wordsPerRow; w++) {
        if ((board[bRow + w] & bm.rows[mRow + w]) !== 0) return true;
      }
    } else {
      for (let w = 0; w < bm.wordsPerRow; w++) {
        const mw = bm.rows[mRow + w];
        if (mw === 0) continue;
        if ((board[bRow + w] & (mw << bitShift)) !== 0) return true;
        if (bRow + w + 1 < board.length && (board[bRow + w + 1] & (mw >>> invShift)) !== 0) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Stamp bitmask `bm` onto board occupancy grid at top-left cell (ox, oy) */
function stamp(
  board: Uint32Array,
  boardWords: number,
  bm: RotatedBitmask,
  ox: number,
  oy: number
): void {
  const wordShift = ox >>> 5;
  const bitShift = ox & 31;
  const invShift = 32 - bitShift;

  for (let y = 0; y < bm.ch; y++) {
    const bRow = (oy + y) * boardWords + wordShift;
    const mRow = y * bm.wordsPerRow;
    if (bitShift === 0) {
      for (let w = 0; w < bm.wordsPerRow; w++) {
        board[bRow + w] |= bm.rows[mRow + w];
      }
    } else {
      for (let w = 0; w < bm.wordsPerRow; w++) {
        const mw = bm.rows[mRow + w];
        if (mw === 0) continue;
        board[bRow + w] |= mw << bitShift;
        if (bRow + w + 1 < board.length) {
          board[bRow + w + 1] |= mw >>> invShift;
        }
      }
    }
  }
}

export interface SheetStickerEntry {
  processed: ProcessedSticker;
  /** null = fill sheet; integer >= 0 = exact requested count */
  copies: number | null;
}

/** Simple rectangular grid layout for a single orientation */
function layoutPlainGrid(
  entries: SheetStickerEntry[],
  pageW: number,
  pageH: number,
  marginMm: number,
  gapMm: number
): PlacedSticker[] {
  const usableW = Math.max(0, pageW - marginMm * 2);
  const usableH = Math.max(0, pageH - marginMm * 2);
  if (usableW <= 1 || usableH <= 1 || entries.length === 0) return [];

  // Uniform cell size if all fill or single design, else shelf packing
  const allFixed = entries.every((e) => e.copies !== null);
  const placements: PlacedSticker[] = [];

  if (entries.length === 1) {
    const s = entries[0].processed;
    const w = s.totalWidthMm;
    const h = s.totalHeightMm;
    const cols = Math.floor((usableW + gapMm) / (w + gapMm));
    const rows = Math.floor((usableH + gapMm) / (h + gapMm));
    if (cols <= 0 || rows <= 0) return [];
    const maxCount = entries[0].copies === null ? cols * rows : Math.min(entries[0].copies, cols * rows);
    const totalGridW = cols * w + (cols - 1) * gapMm;
    const totalGridH = rows * h + (rows - 1) * gapMm;
    const startX = marginMm + (usableW - totalGridW) / 2;
    const startY = marginMm + (usableH - totalGridH) / 2;

    for (let i = 0; i < maxCount; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      placements.push({
        stickerId: s.id,
        cxMm: startX + c * (w + gapMm) + w / 2,
        cyMm: startY + r * (h + gapMm) + h / 2,
        rotationDeg: 0,
      });
    }
    return placements;
  }

  // Multi-sticker shelf grid
  const queue: ProcessedSticker[] = [];
  if (allFixed) {
    for (const e of entries) {
      const n = Math.max(0, e.copies ?? 0);
      for (let i = 0; i < n; i++) queue.push(e.processed);
    }
  } else {
    // Place fixed copies first, then round-robin fill entries
    for (const e of entries) {
      if (e.copies !== null) {
        for (let i = 0; i < e.copies; i++) queue.push(e.processed);
      }
    }
    const fillEntries = entries.filter((e) => e.copies === null);
    for (let round = 0; round < 200 && fillEntries.length > 0; round++) {
      for (const e of fillEntries) queue.push(e.processed);
    }
  }

  let curX = marginMm;
  let curY = marginMm;
  let rowH = 0;

  for (const s of queue) {
    const w = s.totalWidthMm;
    const h = s.totalHeightMm;
    if (curX + w > pageW - marginMm + 1e-4) {
      curX = marginMm;
      curY += rowH + gapMm;
      rowH = 0;
    }
    if (curY + h > pageH - marginMm + 1e-4) {
      if (!allFixed) break;
      continue;
    }
    placements.push({
      stickerId: s.id,
      cxMm: curX + w / 2,
      cyMm: curY + h / 2,
      rotationDeg: 0,
    });
    curX += w + gapMm;
    if (h > rowH) rowH = h;
  }

  return placements;
}

/** Shape-hugging 2D polygon/bitmask nesting layout */
function layoutNested(
  entries: SheetStickerEntry[],
  pageW: number,
  pageH: number,
  marginMm: number,
  gapMm: number,
  rotationStep: RotationStep
): PlacedSticker[] {
  const usableW = Math.max(0, pageW - marginMm * 2);
  const usableH = Math.max(0, pageH - marginMm * 2);
  if (usableW <= 1 || usableH <= 1 || entries.length === 0) return [];

  // Choose grid resolution (~1.2 mm for 15 deg, ~0.9 mm for 45/90/180/0 deg) for snappy <40ms runs
  const cellMm = rotationStep === 15 ? 1.4 : rotationStep === 45 ? 1.15 : 0.95;
  const gridW = Math.max(1, Math.floor(usableW / cellMm));
  const gridH = Math.max(1, Math.floor(usableH / cellMm));
  const boardWords = Math.ceil(gridW / 32) + 1;
  const board = new Uint32Array(gridH * boardWords);

  const angles = getAllowedAngles(rotationStep);
  const halfGap = Math.max(0, gapMm * 0.5);

  // Precompute rotated bitmasks for each unique sticker design
  const masksById = new Map<string, RotatedBitmask[]>();
  for (const e of entries) {
    if (!masksById.has(e.processed.id)) {
      masksById.set(
        e.processed.id,
        angles.map((a) => buildRotatedBitmask(e.processed, a, cellMm, halfGap))
      );
    }
  }

  // Track lowest free row per x column to jump quickly past completely full upper rows
  let firstFreeY = 0;
  const placements: PlacedSticker[] = [];

  const placeOne = (stickerId: string): boolean => {
    const variants = masksById.get(stickerId);
    if (!variants) return false;

    let bestScore = Infinity;
    let bestBm: RotatedBitmask | null = null;
    let bestX = -1;
    let bestY = -1;

    // Scan top-to-bottom, left-to-right; pick placement minimizing (bottomEdge * 1.1 + y + 0.15 * x)
    // Early-stop once y exceeds bestScore enough that no better placement is possible
    for (const bm of variants) {
      if (bm.cw > gridW || bm.ch > gridH) continue;
      const maxX = gridW - bm.cw;
      const maxY = gridH - bm.ch;

      let foundForAngle = false;
      for (let y = firstFreeY; y <= maxY && !foundForAngle; y++) {
        // Quick lower bound on score for this y
        const minPossibleScore = y + (y + bm.ch) * 0.35;
        if (minPossibleScore >= bestScore) break;

        const stepX = rotationStep === 15 ? 2 : 1;
        for (let x = 0; x <= maxX; x += stepX) {
          if (!collides(board, boardWords, bm, x, y)) {
            // Refine 1 cell left if stepX === 2
            let rx = x;
            if (stepX > 1 && rx > 0 && !collides(board, boardWords, bm, rx - 1, y)) {
              rx = rx - 1;
            }
            const score = y + (y + bm.ch) * 0.35 + rx * 0.08;
            if (score < bestScore) {
              bestScore = score;
              bestBm = bm;
              bestX = rx;
              bestY = y;
            }
            foundForAngle = true;
            break;
          }
        }
      }
    }

    if (!bestBm || bestX < 0 || bestY < 0) return false;

    stamp(board, boardWords, bestBm, bestX, bestY);

    // Advance firstFreeY while rows are nearly saturated
    while (firstFreeY < gridH) {
      let full = true;
      const rowOff = firstFreeY * boardWords;
      const fullWords = Math.floor(gridW / 32);
      for (let w = 0; w < fullWords; w++) {
        if (board[rowOff + w] !== 0xffffffff) {
          full = false;
          break;
        }
      }
      if (full) firstFreeY++;
      else break;
    }

    placements.push({
      stickerId,
      cxMm: marginMm + (bestX + bestBm.cxCell) * cellMm,
      cyMm: marginMm + (bestY + bestBm.cyCell) * cellMm,
      rotationDeg: bestBm.angleDeg,
    });
    return true;
  };

  // 1. Place all fixed-count stickers (largest area first for tighter packing)
  const fixedList: { id: string; area: number }[] = [];
  for (const e of entries) {
    if (e.copies !== null && e.copies > 0) {
      const area = e.processed.totalWidthMm * e.processed.totalHeightMm;
      for (let i = 0; i < e.copies; i++) {
        fixedList.push({ id: e.processed.id, area });
      }
    }
  }
  fixedList.sort((a, b) => b.area - a.area);
  for (const item of fixedList) {
    placeOne(item.id);
  }

  // 2. Round-robin fill entries until page is packed (capped at 160 stickers for responsiveness)
  const fillIds = entries.filter((e) => e.copies === null).map((e) => e.processed.id);
  if (fillIds.length > 0) {
    const activeFill = new Set(fillIds);
    let safety = 0;
    while (activeFill.size > 0 && placements.length < 160 && safety++ < 200) {
      for (const id of fillIds) {
        if (!activeFill.has(id)) continue;
        const ok = placeOne(id);
        if (!ok) activeFill.delete(id);
        if (placements.length >= 160) break;
      }
    }
  }

  // Center the packed block gently within the printable area for clean visual balance
  if (placements.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const byId = new Map(entries.map((e) => [e.processed.id, e.processed]));
    for (const p of placements) {
      const s = byId.get(p.stickerId);
      if (!s) continue;
      const rad = (p.rotationDeg * Math.PI) / 180;
      const hw = (Math.abs(s.totalWidthMm * Math.cos(rad)) + Math.abs(s.totalHeightMm * Math.sin(rad))) / 2;
      const hh = (Math.abs(s.totalWidthMm * Math.sin(rad)) + Math.abs(s.totalHeightMm * Math.cos(rad))) / 2;
      if (p.cxMm - hw < minX) minX = p.cxMm - hw;
      if (p.cxMm + hw > maxX) maxX = p.cxMm + hw;
      if (p.cyMm - hh < minY) minY = p.cyMm - hh;
      if (p.cyMm + hh > maxY) maxY = p.cyMm + hh;
    }
    const usedW = maxX - minX;
    const usedH = maxY - minY;
    const dx = marginMm + Math.max(0, (usableW - usedW) / 2) - minX;
    const dy = marginMm + Math.max(0, (usableH - usedH) / 2) - minY;
    for (const p of placements) {
      p.cxMm = Math.max(marginMm, Math.min(pageW - marginMm, p.cxMm + dx));
      p.cyMm = Math.max(marginMm, Math.min(pageH - marginMm, p.cyMm + dy));
    }
  }

  return placements;
}

/**
 * Compute full sticker sheet layout (choosing Best Fit portrait/landscape if requested,
 * plus computing plain grid capacity for comparison).
 */
export function computeSheetLayout(
  entries: SheetStickerEntry[],
  settings: SheetSettings
): SheetLayoutResult {
  const spec = PAPER_SPECS[settings.paper];
  const baseW =
    settings.customPageWidthMm && settings.customPageWidthMm > 10
      ? settings.customPageWidthMm
      : spec.widthMm;
  const baseH =
    settings.customPageHeightMm && settings.customPageHeightMm > 10
      ? settings.customPageHeightMm
      : spec.heightMm;

  const portraitDims = { w: baseW, h: baseH, orient: 'portrait' as const };
  const landscapeDims = { w: baseH, h: baseW, orient: 'landscape' as const };

  const candidates =
    baseW === baseH
      ? [portraitDims]
      : settings.orientation === 'portrait'
        ? [portraitDims]
        : settings.orientation === 'landscape'
          ? [landscapeDims]
          : [portraitDims, landscapeDims];

  const runForOrientation = (w: number, h: number) => {
    const grid = layoutPlainGrid(entries, w, h, settings.marginMm, settings.gapMm);
    if (settings.arrangement === 'grid') {
      return { placements: grid, gridCount: grid.length };
    }
    const nested = layoutNested(
      entries,
      w,
      h,
      settings.marginMm,
      settings.gapMm,
      settings.rotationStep
    );
    // If nesting somehow yields fewer than plain grid (e.g. strict rectangular sticker with coarse cell quantization), use grid
    if (nested.length < grid.length) {
      return { placements: grid, gridCount: grid.length };
    }
    return { placements: nested, gridCount: grid.length };
  };

  let best = {
    w: candidates[0].w,
    h: candidates[0].h,
    orient: candidates[0].orient,
    placements: [] as PlacedSticker[],
    gridCount: 0,
  };

  let maxGridCapacity = 0;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const res = runForOrientation(c.w, c.h);
    if (res.gridCount > maxGridCapacity) maxGridCapacity = res.gridCount;
    if (i === 0 || res.placements.length > best.placements.length) {
      best = {
        w: c.w,
        h: c.h,
        orient: c.orient,
        placements: res.placements,
        gridCount: res.gridCount,
      };
    }
  }

  const rotatedCount = best.placements.filter((p) => p.rotationDeg !== 0).length;

  return {
    pageWidthMm: best.w,
    pageHeightMm: best.h,
    orientationUsed: best.orient,
    placements: best.placements,
    rotatedCount,
    gridCapacity: maxGridCapacity,
  };
}

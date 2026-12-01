import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStickerBleedAndMasks,
  computeEdt2D,
  fillInteriorHoles,
} from './maskAndBleed';
import { traceCutContoursMm } from './contourTrace';
import { processStickerSource } from './processSticker';
import { computeSheetLayout } from './sheetNesting';
import {
  buildSheetCutSvg,
  buildSheetPdfBytes,
  buildSingleCutSvg,
  buildX2DItemFromSheet,
} from './exporters';
import type { SheetSettings, StickerProcessOptions, StickerSource } from './types';

function makeSyntheticRingSticker(): StickerSource {
  const w = 120;
  const h = 120;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const cx = 60;
  const cy = 60;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - cx, y - cy);
      if (r <= 44 && r >= 16) {
        const i = (y * w + x) * 4;
        rgba[i] = 40;
        rgba[i + 1] = 180;
        rgba[i + 2] = 90;
        rgba[i + 3] = 255;
      }
    }
  }
  return {
    id: 'ring-1',
    name: 'emerald-ring',
    width: w,
    height: h,
    rgba,
    thumbUrl: '',
    heightMm: 50,
    copies: null,
  };
}

/** Tapered triangular pennant sticker so 180-degree nesting strictly beats rectangular plain grid */
function makeTaperedSticker(): StickerSource {
  const w = 120;
  const h = 160;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 10; y < 150; y++) {
    const t = (y - 10) / 140; // 0 at narrow tip, 1 at wide base
    const halfSpan = 8 + t * 48;
    for (let x = 0; x < w; x++) {
      if (Math.abs(x - 60) <= halfSpan) {
        const i = (y * w + x) * 4;
        rgba[i] = 220;
        rgba[i + 1] = 90;
        rgba[i + 2] = 45;
        rgba[i + 3] = 255;
      }
    }
  }
  return {
    id: 'taper-1',
    name: 'pennant',
    width: w,
    height: h,
    rgba,
    thumbUrl: '',
    heightMm: 60,
    copies: null,
  };
}

const DEFAULT_OPTS: StickerProcessOptions = {
  heightMm: 50,
  bleedMm: 2,
  mergeNearby: false,
  mergeRadiusMm: 2,
  cutInsetMm: 0.2,
  smoothPx: 2.5,
  fillHoles: true,
  bleedInsideHoles: false,
  alphaThreshold: 128,
  erodePx: 1,
};

test('2D Euclidean distance transform computes exact distances and nearest pixel', () => {
  const w = 11;
  const h = 11;
  const mask = new Uint8Array(w * h);
  mask[5 * w + 5] = 1; // single center pixel
  const { distSq, nearest } = computeEdt2D(mask, w, h, 1);

  assert.equal(distSq[5 * w + 5], 0);
  assert.equal(distSq[5 * w + 8], 9); // 3 px right
  assert.equal(distSq[8 * w + 9], 25); // 3 down, 4 right -> 3^2 + 4^2 = 25
  assert.equal(nearest[0], 5 * w + 5);
});

test('fillInteriorHoles fills enclosed center hole while keeping exterior zero', () => {
  const w = 15;
  const h = 15;
  const mask = new Uint8Array(w * h);
  for (let y = 3; y <= 11; y++) {
    for (let x = 3; x <= 11; x++) {
      const isBorder = x === 3 || x === 11 || y === 3 || y === 11;
      if (isBorder) mask[y * w + x] = 1;
    }
  }
  assert.equal(mask[7 * w + 7], 0);
  const filled = fillInteriorHoles(mask, w, h);
  assert.equal(filled[7 * w + 7], 1); // interior hole filled
  assert.equal(filled[0], 0); // exterior remains background
});

test('bleed pipeline extends opaque color past artwork edge and respects fillHoles toggle', () => {
  const ring = makeSyntheticRingSticker();
  const filledOut = buildStickerBleedAndMasks(ring.rgba, ring.width, ring.height, {
    ...DEFAULT_OPTS,
    fillHoles: true,
  });
  const holeOut = buildStickerBleedAndMasks(ring.rgba, ring.width, ring.height, {
    ...DEFAULT_OPTS,
    fillHoles: false,
    bleedInsideHoles: false,
  });

  // Total width with 2mm bleed must be wider than 50mm finished sticker
  assert.ok(filledOut.totalWidthMm > filledOut.stickerWidthMm + 3.0);
  // Center pixel is filled when fillHoles=true, transparent when fillHoles=false & bleedInsideHoles=false
  const cx = Math.floor(filledOut.outWidth / 2);
  const cy = Math.floor(filledOut.outHeight / 2);
  assert.equal(filledOut.bleedRgba[(cy * filledOut.outWidth + cx) * 4 + 3], 255);
  assert.equal(holeOut.bleedRgba[(cy * holeOut.outWidth + cx) * 4 + 3], 0);

  // Contour counts: 1 outer contour when filled, 2 (outer + inner hole) when fillHoles=false
  const filledContours = traceCutContoursMm(
    filledOut.cutMask,
    filledOut.outWidth,
    filledOut.outHeight,
    filledOut.mmPerPx,
    2.5
  );
  const holeContours = traceCutContoursMm(
    holeOut.cutMask,
    holeOut.outWidth,
    holeOut.outHeight,
    holeOut.mmPerPx,
    2.5
  );
  assert.equal(filledContours.length, 1);
  assert.equal(holeContours.length, 2);
});

test('shape-hugging nesting fits strictly more tapered stickers on Letter than plain grid', () => {
  const tapered = makeTaperedSticker();
  const processed = processStickerSource(tapered, {
    ...DEFAULT_OPTS,
    heightMm: 60,
    bleedMm: 2,
  });

  const sheetSettings: SheetSettings = {
    paper: 'letter',
    arrangement: 'nest',
    rotationStep: 180,
    orientation: 'auto',
    marginMm: 6,
    gapMm: 1,
    sheetDpi: 300,
    includePageOutline: true,
    trimCricutHeight: true,
  };

  const nested = computeSheetLayout([{ processed, copies: null }], sheetSettings);
  assert.ok(
    nested.placements.length > nested.gridCapacity,
    `Expected nested (${nested.placements.length}) > plain grid (${nested.gridCapacity})`
  );
  assert.ok(nested.rotatedCount > 0, 'Expected some tapered stickers to be rotated 180°');
});

test('SVG, PDF 1.4, and X2D Studio exporters produce valid physical-dimension outputs', () => {
  const ring = makeSyntheticRingSticker();
  const processed = processStickerSource(ring, DEFAULT_OPTS);

  const singleSvg = buildSingleCutSvg(processed);
  assert.ok(singleSvg.includes('id="cut-lines"'));
  assert.ok(singleSvg.includes('mm"'));

  const settings: SheetSettings = {
    paper: 'a4',
    arrangement: 'grid',
    rotationStep: 90,
    orientation: 'portrait',
    marginMm: 6,
    gapMm: 1,
    sheetDpi: 300,
    includePageOutline: true,
    trimCricutHeight: true,
  };

  const layout = computeSheetLayout([{ processed, copies: 4 }], settings);
  assert.equal(layout.placements.length, 4);

  const map = new Map([[processed.id, processed]]);
  const sheetSvg = buildSheetCutSvg(layout, map, settings);
  assert.ok(sheetSvg.includes('id="page-outline"'));
  assert.ok(sheetSvg.includes('height="292mm"'), 'Expected A4 SVG trimmed to 292mm for Cricut');

  // Verify pure-TS PDF output
  const dummyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdfBytes = buildSheetPdfBytes(dummyJpeg, 100, 100, 210, 297);
  const pdfText = new TextDecoder().decode(pdfBytes);
  assert.ok(pdfText.startsWith('%PDF-1.4'));
  assert.ok(pdfText.includes('/Filter /DCTDecode'));
  assert.ok(pdfText.trimEnd().endsWith('%%EOF'));

  // Verify X2D Craft Studio bridge item
  const x2dItem = buildX2DItemFromSheet(layout, map, 128, 128);
  assert.ok(x2dItem !== null);
  assert.equal(x2dItem.operation, 'cut');
  assert.equal(x2dItem.shapes[0].contours.length, 4);
});

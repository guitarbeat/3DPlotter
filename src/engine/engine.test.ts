import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDragKnife,
  generateScoreDashes,
  orderCutInsideOut,
  orderPathsNearest,
  refinePathOrder2Opt,
  rotateCutStarts,
} from './dragKnife';
import { booleanCombineItems } from './booleanOps';
import { computeSmartSnap } from './snapping';
import { isSupportedImageBuffer, traceImageBufferToSvg } from '../server/traceService';
import { generateContourFill, generateHatchPass, type TransformedFillShape } from './fillEngine';
import fs from 'node:fs';
import {
  createCalibrationTestProject,
  createShapeItem,
  createStarterStickerProject,
  createStickerBorderItem,
  createTextItem,
  layoutRichText,
  rebuildTextItem,
} from './fonts';
import {
  buildSimTimelineFromCompiled,
  compileActiveJobPaths,
  compileOperationPaths,
  generateGCodeBundle,
  getReachableCanvasRect,
  parseBundleToSimTimeline,
} from './gcode';
import {
  computeStickerBorderHull,
  dist,
  isClosedPath,
  polyLength,
  simplifyPath,
} from './geometry';
import { createDefaultMachineSettings } from './presets';
import { parseSvgPathData } from './svgParser';

test('parseSvgPathData parses closed rect path and curves accurately', () => {
  const contours = parseSvgPathData('M 0 0 L 20 0 L 20 10 L 0 10 Z');
  assert.equal(contours.length, 1);
  assert.equal(contours[0].closed, true);
  assert.equal(contours[0].pts.length, 4);

  const arcContours = parseSvgPathData('M 0 10 A 10 10 0 1 1 20 10');
  assert.equal(arcContours.length, 1);
  assert.ok(arcContours[0].pts.length > 6, 'arc should flatten into smooth points');
});

test('rotateCutStarts moves closed contour start to longest edge midpoint', () => {
  // Rectangle 40 wide x 10 tall: longest edges are top (0,0)-(40,0) and bottom (40,10)-(0,10)
  const rect = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 40, y: 10 },
    { x: 0, y: 10 },
    { x: 0, y: 0 },
  ];
  const rotated = rotateCutStarts([rect])[0];
  assert.equal(isClosedPath(rotated), true);
  assert.ok(Math.abs(rotated[0].x - 20) < 1e-6, 'start X should be midpoint 20');
  assert.ok(Math.abs(rotated[0].y - 0) < 1e-6, 'start Y should be on edge y=0');
});

test('orderCutInsideOut cuts inner hole contour before enclosing outer contour', () => {
  const outer = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 50, y: 50 },
    { x: 0, y: 50 },
    { x: 0, y: 0 },
  ];
  const innerHole = [
    { x: 15, y: 15 },
    { x: 35, y: 15 },
    { x: 35, y: 35 },
    { x: 15, y: 35 },
    { x: 15, y: 15 },
  ];
  // Pass outer first to ensure orderCutInsideOut reorders inner first
  const ordered = orderCutInsideOut([outer, innerHole], { x: 0, y: 0 });
  assert.equal(ordered.length, 2);
  // First path should be the smaller inner hole (perimeter 80 vs 200)
  assert.ok(polyLength(ordered[0]) < polyLength(ordered[1]), 'inner hole must be cut first');
});

test('applyDragKnife adds swivel arcs on 90-degree corners and overcut closure', () => {
  const sq = [
    { x: 20, y: 10 },
    { x: 30, y: 10 },
    { x: 30, y: 30 },
    { x: 10, y: 30 },
    { x: 10, y: 10 },
    { x: 20, y: 10 },
  ];
  const compensated = applyDragKnife([sq], {
    bladeOffset: 0.5,
    cornerAngle: 25,
    overcut: 1.0,
    insideOut: true,
  });
  assert.equal(compensated.length, 1);
  // Swivel arcs at 4 corners + lead-in + overcut produce significantly more vertices than 6
  assert.ok(compensated[0].length > 15, `expected swivel arc vertices, got ${compensated[0].length}`);
  assert.ok(polyLength(compensated[0]) > polyLength(sq), 'overcut + lead-in increases total cut length');
});

test('generateScoreDashes splits long line into dashed perforation segments', () => {
  const line = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
  ];
  const dashes = generateScoreDashes([line], 4, 2);
  assert.equal(dashes.length, 5);
  assert.ok(Math.abs(dist(dashes[0][0], dashes[0][1]) - 4) < 1e-6);
});

test('generateHatchPass and generateContourFill produce fill lines respecting white cutouts', () => {
  const outerSquare: TransformedFillShape = {
    polys: [
      [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 40 },
        { x: 0, y: 40 },
      ],
    ],
    evenOdd: false,
    erase: false,
    step: 1,
  };
  const whiteCutout: TransformedFillShape = {
    polys: [
      [
        { x: 15, y: 15 },
        { x: 25, y: 15 },
        { x: 25, y: 25 },
        { x: 15, y: 25 },
      ],
    ],
    evenOdd: false,
    erase: true,
    step: 1,
  };

  const hatchOut: { x: number; y: number }[][] = [];
  generateHatchPass([outerSquare, whiteCutout], 0, 2.0, 0.1, false, hatchOut);
  assert.ok(hatchOut.length >= 18, 'expected parallel hatch segments');
  // Middle scanline around y=19..21 should be split into 2 segments by the white cutout
  const midSegs = hatchOut.filter((seg) => seg[0].y > 18 && seg[0].y < 22);
  assert.ok(midSegs.length >= 2, 'white cutout must split middle hatch lines');

  const contourOut: { x: number; y: number }[][] = [];
  generateContourFill([outerSquare], 3.0, 0.05, contourOut);
  assert.ok(contourOut.length >= 4, 'contour fill should produce concentric inward rings');
});

test('computeStickerBorderHull and createStickerBorderItem expand outward cleanly', () => {
  const txt = createTextItem('X2D', 128, 128, 'draw', 20);
  assert.ok(txt, 'text item should be created');
  const border = createStickerBorderItem(txt, 5.0);
  assert.ok(border, 'sticker border should be generated');
  assert.equal(border.operation, 'cut');
  assert.ok(border.width > txt.width + 8, 'border should be wider than text by ~2*offset');
  assert.ok(border.height > txt.height + 8, 'border should be taller than text by ~2*offset');

  const hull = computeStickerBorderHull(
    [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ],
    3
  );
  assert.equal(isClosedPath(hull), true);
});

test('generateGCodeBundle produces safe single-tool X2D G-code for either Blade or Pen mode', () => {
  const settings = createDefaultMachineSettings();
  const items = createStarterStickerProject(128, 128);

  // Blade mode: Part 1 Homing + Part 2 Blade (single tool only)
  settings.toolMode = 'blade';
  const bladeBundle = generateGCodeBundle(items, settings, 'my_design');
  assert.equal(bladeBundle.hasNozzleReachError, false);
  assert.equal(bladeBundle.parts.length, 2);
  assert.equal(bladeBundle.parts[0].operation, 'homing');
  assert.equal(bladeBundle.parts[1].operation, 'cut');
  assert.match(bladeBundle.parts[0].gcode, /\bG28\b/);
  assert.match(bladeBundle.parts[0].gcode, /G1 Z60\.000/);

  // Pen mode: Part 1 Homing + Part 2 Pen (single tool only)
  settings.toolMode = 'pen';
  const penBundle = generateGCodeBundle(items, settings, 'my_design');
  assert.equal(penBundle.hasNozzleReachError, false);
  assert.equal(penBundle.parts.length, 2);
  assert.equal(penBundle.parts[0].operation, 'homing');
  assert.equal(penBundle.parts[1].operation, 'draw');

  for (const part of [bladeBundle.parts[1], penBundle.parts[1]]) {
    const executable = part.gcode
      .split('\n')
      .map((l) => l.replace(/;.*$/, '').trim())
      .join('\n');
    assert.doesNotMatch(executable, /\bG28\b/);
    assert.doesNotMatch(executable, /\bM104\b|\bM109\b|\bM140\b|\bM190\b/);
    assert.doesNotMatch(executable, /\bE[-+]?\d/);
    assert.match(executable, /\bM204 S\d+/);
    assert.match(part.gcode, /gentle touchdown/);
  }

  const timeline = parseBundleToSimTimeline(penBundle, settings);
  assert.ok(timeline.moves.length > 20, 'timeline should contain parsed G-code moves');
  assert.ok(timeline.totalSec > 1, 'timeline total duration should be positive');
});

test('rich multi-line text preserves pasted newlines, wraps long paragraphs, and supports live formatting', () => {
  const pasted = 'Dear X2D,\n\nLine two with "quotes" & don\'t break!\nThird line here.';
  const base = createTextItem(pasted, 128, 128, 'draw', 6, 1.2, {
    wordWrap: true,
    wrapWidthMm: 140,
    align: 'left',
  });
  assert.ok(base, 'multi-line text item should be created');
  assert.equal(base.meta?.text, pasted, 'pasted newlines and blank lines must be preserved verbatim');
  assert.ok(base.height > 20, 'multi-line text with blank line should span multiple lines vertically');

  const baseCount = base.shapes[0].contours.length;

  // Bold doubles the stroke count for real plotter thickness
  const boldPatch = rebuildTextItem(base, { bold: true });
  assert.ok(boldPatch && boldPatch.shapes);
  assert.equal(boldPatch.shapes[0].contours.length, baseCount * 2);

  // Underline adds one horizontal stroke per non-empty line
  const underlinePatch = rebuildTextItem(base, { underline: true });
  assert.ok(underlinePatch && underlinePatch.shapes);
  assert.ok(underlinePatch.shapes[0].contours.length > baseCount);

  // Editorial Serif adds serif strokes; Mono & Script lay out cleanly
  const serif = layoutRichText('HELLO WORLD', { fontStyle: 'serif', fontSizeMm: 10 });
  const sans = layoutRichText('HELLO WORLD', { fontStyle: 'sans', fontSizeMm: 10 });
  const mono = layoutRichText('IIIII', { fontStyle: 'mono', fontSizeMm: 10 });
  const script = layoutRichText('HELLO', { fontStyle: 'script', fontSizeMm: 10 });
  assert.ok(serif.contours.length > sans.contours.length, 'serif should add serif terminal strokes');
  assert.ok(mono.widthMm > layoutRichText('IIIII', { fontStyle: 'sans', fontSizeMm: 10 }).widthMm, 'mono should use fixed-width cells');
  assert.ok(script.contours.length > 0, 'drafting script should generate strokes');

  // Word wrap wraps a long pasted paragraph cleanly inside wrapWidthMm
  const longPara = 'This is a long pasted paragraph that should automatically wrap across several crisp plotter lines without overflowing the sheet width.';
  const wrapped = layoutRichText(longPara, { wordWrap: true, wrapWidthMm: 90, fontSizeMm: 5 });
  assert.ok(wrapped.lineCount >= 3, `expected >= 3 wrapped lines, got ${wrapped.lineCount}`);
  assert.ok(wrapped.widthMm <= 94, `wrapped width ${wrapped.widthMm} should respect wrapWidthMm`);

  // Compiles cleanly to Pen G-code
  const settings = createDefaultMachineSettings();
  settings.toolMode = 'pen';
  const bundle = generateGCodeBundle([base], settings, 'rich_note');
  assert.equal(bundle.hasNozzleReachError, false);
  assert.equal(bundle.parts.length, 2);
});

test('toolhead offset shifts nozzle coordinates and blocks out-of-bounds reach', () => {
  const settings = createDefaultMachineSettings();
  settings.cutTool.toolOffsetX = -50; // Blade mounted 50mm LEFT of nozzle
  const reach = getReachableCanvasRect(256, 256, settings.cutTool);
  assert.equal(reach.x0, 0);
  assert.equal(reach.x1, 206); // Beyond x=206, nozzle would exceed 256!

  // Place a square near right edge (x = 220..240) -> nozzle needs x = 270..290 -> out of bounds!
  settings.mat.clipToMat = false;
  const sq = createShapeItem('square', 230, 128, 'cut', 20);
  const compiled = compileOperationPaths([sq], 'cut', settings);
  assert.ok(compiled.nozzleOutCount > 0, 'out-of-reach nozzle points must be detected');

  const bundle = generateGCodeBundle([sq], settings, 'oob_test');
  assert.equal(bundle.hasNozzleReachError, true);
});

test('calibration test template generates expected cut + draw layers and simplifies paths', () => {
  const items = createCalibrationTestProject(128, 128);
  assert.ok(items.some((i) => i.operation === 'cut'));
  assert.ok(items.some((i) => i.operation === 'draw'));
  const simplified = simplifyPath(
    [
      { x: 0, y: 0 },
      { x: 5, y: 0.001 },
      { x: 10, y: 0 },
    ],
    0.05
  );
  assert.equal(simplified.length, 2);
});

test('computeSmartSnap aligns dragged item to cutting mat center, mat edges, and other visible items', () => {
  const settings = createDefaultMachineSettings();
  // Default mat: sheetX=28, sheetY=28, sheetW=200, sheetH=200 on 256x256 bed -> center is (128, 128), left=28
  const moving = createShapeItem('square', 100, 100, 'cut', 20);
  const anchor = createShapeItem('square', 70, 80, 'cut', 20); // left=60, cx=70, right=80, top=70, cy=80, bottom=90
  const hidden = createShapeItem('square', 150, 150, 'cut', 20);
  hidden.visible = false;

  // 1. Near mat center (128, 128): candidate top-left = (119.2, 117.1) -> center = (129.2, 127.1), within 2.5mm
  const matCenterSnap = computeSmartSnap(moving, 119.2, 117.1, [anchor, hidden], settings.mat, 2.5);
  assert.equal(matCenterSnap.snappedX, true);
  assert.equal(matCenterSnap.snappedY, true);
  assert.ok(Math.abs(matCenterSnap.x + 10 - 128) < 1e-6, 'item center X should snap to mat center 128');
  assert.ok(Math.abs(matCenterSnap.y + 10 - 128) < 1e-6, 'item center Y should snap to mat center 128');
  assert.ok(matCenterSnap.guides.some((g) => g.source === 'mat' && g.orientation === 'vertical'));
  assert.ok(matCenterSnap.guides.some((g) => g.source === 'mat' && g.orientation === 'horizontal'));

  // 2. Near mat left edge (28) and anchor top edge (70)
  const edgeSnap = computeSmartSnap(moving, 29.4, 71.1, [anchor, hidden], settings.mat, 2.5);
  assert.equal(edgeSnap.snappedX, true);
  assert.equal(edgeSnap.snappedY, true);
  assert.ok(Math.abs(edgeSnap.x - 28) < 1e-6, 'item left should snap to mat left edge 28');
  assert.ok(Math.abs(edgeSnap.y - 70) < 1e-6, 'item top should snap to anchor top edge 70');
  assert.ok(edgeSnap.guides.some((g) => g.source === 'item' && g.orientation === 'horizontal'));

  // 3. Far away from any visible target (near hidden item only) -> should NOT snap
  const noSnap = computeSmartSnap(moving, 141, 141, [anchor, hidden], settings.mat, 2.5);
  assert.equal(noSnap.snappedX, false);
  assert.equal(noSnap.snappedY, false);
  assert.equal(noSnap.guides.length, 0);
});

test('refinePathOrder2Opt reduces air travel on crossed open toolpaths', () => {
  const travelOf = (paths: { x: number; y: number }[][], start: { x: number; y: number }) => {
    let cur = start;
    let total = 0;
    for (const p of paths) {
      total += dist(cur, p[0]);
      cur = p[p.length - 1];
    }
    return total;
  };
  const crossed = [
    [{ x: 0, y: 0 }, { x: 10, y: 0 }],
    [{ x: 100, y: 0 }, { x: 110, y: 0 }],
    [{ x: 20, y: 0 }, { x: 30, y: 0 }],
    [{ x: 80, y: 0 }, { x: 90, y: 0 }],
    [{ x: 40, y: 0 }, { x: 50, y: 0 }],
  ];
  const before = travelOf(crossed, { x: 0, y: 0 });
  const refined = refinePathOrder2Opt(crossed, { x: 0, y: 0 });
  const after = travelOf(refined, { x: 0, y: 0 });
  assert.equal(refined.length, crossed.length);
  assert.ok(after < before, `expected 2-opt travel (${after.toFixed(1)}) < initial (${before.toFixed(1)})`);

  const ordered = orderPathsNearest(crossed, { x: 0, y: 0 });
  assert.ok(travelOf(ordered, { x: 0, y: 0 }) <= before);
});

test('booleanCombineItems performs exact Weld (union) and Subtract (difference) on closed shapes', () => {
  const sqA = createShapeItem('square', 100, 100, 'cut', 30); // x: 85..115, y: 85..115
  const sqB = createShapeItem('square', 115, 100, 'cut', 30); // x: 100..130, y: 85..115

  const welded = booleanCombineItems(sqA, sqB, 'union');
  assert.ok(welded, 'union should succeed');
  assert.equal(welded.shapes[0].contours.length, 1, 'overlapping squares weld into 1 outer contour');
  assert.ok(Math.abs(welded.width - 45) < 0.1, `welded width should be 45mm, got ${welded.width}`);

  const innerPunch = createShapeItem('square', 100, 100, 'cut', 10);
  const punched = booleanCombineItems(sqA, innerPunch, 'difference');
  assert.ok(punched, 'difference should succeed');
  assert.equal(punched.shapes[0].contours.length, 2, 'punched square should have outer contour + inner hole');
});

test('traceImageBufferToSvg validates magic bytes, traces raster via vtracer, and strips white background', () => {
  assert.equal(isSupportedImageBuffer(new Uint8Array([1, 2, 3, 4])), false);
  assert.throws(() => traceImageBufferToSvg(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])));

  // Construct a tiny valid 32x32 24-bit BMP: white background with a 14x14 black square in the center
  const w = 32;
  const h = 32;
  const rowBytes = w * 3; // 96 (already multiple of 4)
  const pixelBytes = rowBytes * h;
  const fileSize = 54 + pixelBytes;
  const bmp = new Uint8Array(fileSize);
  const dv = new DataView(bmp.buffer);
  bmp[0] = 0x42; // 'B'
  bmp[1] = 0x4d; // 'M'
  dv.setUint32(2, fileSize, true);
  dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true); // BITMAPINFOHEADER
  dv.setInt32(18, w, true);
  dv.setInt32(22, h, true);
  dv.setUint16(26, 1, true); // planes
  dv.setUint16(28, 24, true); // 24bpp
  dv.setUint32(34, pixelBytes, true);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = 54 + y * rowBytes + x * 3;
      const inside = x >= 9 && x < 23 && y >= 9 && y < 23;
      const v = inside ? 10 : 255;
      bmp[idx] = v;
      bmp[idx + 1] = v;
      bmp[idx + 2] = v;
    }
  }

  assert.equal(isSupportedImageBuffer(bmp), true);
  const traced = traceImageBufferToSvg(bmp, {
    tracePreset: 'logo_bw',
    hierarchical: 'cutout',
    mode: 'polygon',
    stripBackground: true,
  });
  assert.match(traced.svg, /<svg\b/);
  assert.ok(traced.pathCount >= 1, 'vtracer should emit at least 1 vector path for the black square');
  assert.doesNotMatch(traced.svg, /<script/i);
});

test('single-file homing dwell and optional G2/G3 arc moves emit valid G-code and parse into sim timeline', () => {
  const settings = createDefaultMachineSettings();
  settings.toolMode = 'pen';
  settings.twoFileSplit = false;
  settings.homeAtStart = true;
  settings.homingDwellSec = 25;
  settings.useArcMoves = true;

  const circle = createShapeItem('circle', 128, 128, 'draw', 40);
  const bundle = generateGCodeBundle([circle], settings, 'arc_dwell_test');

  assert.equal(bundle.hasNozzleReachError, false);
  assert.equal(bundle.parts.length, 1);
  const gcode = bundle.parts[0].gcode;
  assert.match(gcode, /\bG28\b/);
  assert.match(gcode, /\bG4 S25\b/);
  assert.match(gcode, /\bG[23]\s+X[-+]?\d+\.\d+\s+Y[-+]?\d+\.\d+\s+I[-+]?\d+\.\d+\s+J[-+]?\d+\.\d+/);

  const timeline = parseBundleToSimTimeline(bundle, settings);
  assert.ok(timeline.moves.length > 10, 'arc segments should expand into simulation moves');
  assert.ok(timeline.totalSec > 25, 'simulation timeline should include 25s homing dwell');
});



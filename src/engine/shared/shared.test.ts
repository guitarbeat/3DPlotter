import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultMachineSettings } from '../presets';
import { createShapeItem, createTextItem } from '../fonts';
import {
  autoNestAllMatItems,
  createContourCutBorderItem,
  tileCanvasItemOnMat,
} from './vectorOps';
import { buildMatItemsSvg } from './downloads';

test('createContourCutBorderItem hugs concave star shape using shared EDT + Marching Squares engine', () => {
  const star = createShapeItem('star', 128, 128, 'draw', 44);
  const border = createContourCutBorderItem(star, 3.0, {
    mergeNearby: true,
    fillHoles: true,
    smoothPx: 2.5,
  });

  assert.ok(border !== null, 'Expected contour cut border to be generated');
  assert.equal(border.operation, 'cut');
  assert.ok(border.width > star.width + 4, `Border width ${border.width} should exceed star width ${star.width}`);
  assert.ok(border.height > star.height + 4, `Border height ${border.height} should exceed star height ${star.height}`);
  assert.ok(border.shapes[0].contours.length >= 1);
  assert.ok(border.shapes[0].contours[0].pts.length >= 16, 'Expected smooth detailed contour around star points');
});

test('tileCanvasItemOnMat nests multiple copies inside X2D cutting mat safe margin', () => {
  const settings = createDefaultMachineSettings();
  const mat = settings.mat;
  const cx = mat.sheetX + mat.sheetW / 2;
  const cy = mat.bedY - (mat.sheetY + mat.sheetH / 2);

  const star = createShapeItem('star', cx, cy, 'cut', 42);
  const res = tileCanvasItemOnMat(star, mat, {
    copies: null,
    gapMm: 2,
    rotationStep: 90,
  });

  assert.ok(res.items.length >= 9, `Expected at least 9 nested 42mm stars on 200x200 mat, got ${res.items.length}`);

  const matLeft = mat.sheetX;
  const matRight = mat.sheetX + mat.sheetW;
  const matTop = mat.bedY - (mat.sheetY + mat.sheetH);
  const matBottom = mat.bedY - mat.sheetY;

  for (const it of res.items) {
    const icx = it.x + it.width / 2;
    const icy = it.y + it.height / 2;
    assert.ok(icx > matLeft && icx < matRight, `Item center X=${icx} outside mat [${matLeft}, ${matRight}]`);
    assert.ok(icy > matTop && icy < matBottom, `Item center Y=${icy} outside mat [${matTop}, ${matBottom}]`);
  }
});

test('tileCanvasItemOnMat respects custom mat sizes in nest mode', () => {
  const settings = createDefaultMachineSettings();
  const customMat = { ...settings.mat, sheetW: 148, sheetH: 105, sheetX: 54, sheetY: 75, margin: 5 };
  const star = createShapeItem('star', 128, 128, 'cut', 34);

  const res = tileCanvasItemOnMat(star, customMat, {
    copies: null,
    gapMm: 2,
    rotationStep: 90,
    arrangement: 'nest',
  });
  assert.ok(res.items.length >= 4, `Expected at least 4 stars nested on A6 mat, got ${res.items.length}`);
});

test('autoNestAllMatItems packs scattered visible layers neatly onto the cutting mat', () => {
  const settings = createDefaultMachineSettings();
  const mat = settings.mat;

  const a = createShapeItem('star', 128, 128, 'cut', 45);
  const b = createShapeItem('heart', 128, 128, 'cut', 45);
  const c = createTextItem('X2D', 128, 128, 'draw', 14);
  assert.ok(c !== null);

  const res = autoNestAllMatItems([a, b, c], mat, 2, 90);
  assert.equal(res.movedCount, 3);
  assert.equal(res.items.length, 3);

  const centers = res.items.map((it) => ({ x: it.x + it.width / 2, y: it.y + it.height / 2 }));
  const d01 = Math.hypot(centers[0].x - centers[1].x, centers[0].y - centers[1].y);
  const d02 = Math.hypot(centers[0].x - centers[2].x, centers[0].y - centers[2].y);
  assert.ok(d01 > 20, `Expected nested shapes to separate (dist=${d01.toFixed(1)}mm)`);
  assert.ok(d02 > 15, `Expected nested text to separate (dist=${d02.toFixed(1)}mm)`);
});

test('buildMatItemsSvg exports pure vector physical-mm SVG with optional page-outline', () => {
  const settings = createDefaultMachineSettings();
  const star = createShapeItem('star', 128, 128, 'cut', 40);

  const svgWithOutline = buildMatItemsSvg([star], settings.mat, true);
  assert.ok(svgWithOutline.includes('width="200mm" height="200mm"'));
  assert.ok(svgWithOutline.includes('id="page-outline"'));
  assert.ok(svgWithOutline.includes('id="cut-lines"'));

  const svgWithoutOutline = buildMatItemsSvg([star], settings.mat, false);
  assert.ok(!svgWithoutOutline.includes('id="page-outline"'));
  assert.ok(svgWithoutOutline.includes('id="cut-lines"'));
});

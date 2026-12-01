import type { CanvasItem, Contour, Pt } from '../types/studio';
import { nextItemId } from './fonts';
import { clamp, simplifyPath } from './geometry';

export interface RasterTraceOptions {
  threshold: number;
  invert: boolean;
  spacingPx: number;
  angleDeg: number;
  crossHatch: boolean;
}

function buildBinaryMask(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  threshold: number,
  invert: boolean
): Uint8Array {
  const data = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    const a = data[idx + 3];
    const lum = a < 10 ? 255 : 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    let fg = lum < threshold;
    if (invert) fg = !fg;
    mask[i] = fg ? 1 : 0;
  }
  return mask;
}

function scanMaskLines(mask: Uint8Array, w: number, h: number, spacing: number): Pt[][] {
  const lines: Pt[][] = [];
  let dir = 1;
  const step = Math.max(2, Math.round(spacing));
  for (let y = Math.floor(step / 2); y < h; y += step) {
    const row = y * w;
    const runs: [number, number][] = [];
    let inRun = false;
    let rs = 0;
    for (let x = 0; x < w; x++) {
      const v = mask[row + x];
      if (v && !inRun) {
        inRun = true;
        rs = x;
      } else if (!v && inRun) {
        inRun = false;
        runs.push([rs, x - 1]);
      }
    }
    if (inRun) runs.push([rs, w - 1]);
    if (dir < 0) runs.reverse();
    for (const [s, e] of runs) {
      if (e - s < 1) continue;
      lines.push(dir > 0 ? [{ x: s, y }, { x: e, y }] : [{ x: e, y }, { x: s, y }]);
    }
    dir *= -1;
  }
  return lines;
}

function rotateAround(p: Pt, cx: number, cy: number, rad: number): Pt {
  const dx = p.x - cx;
  const dy = p.y - cy;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
}

export function traceRasterImageToItem(
  img: HTMLImageElement,
  fileName: string,
  opts: RasterTraceOptions,
  bedCenterX: number,
  bedCenterY: number,
  targetSizeMm = 80
): CanvasItem | null {
  const aspect = img.width / Math.max(1, img.height);
  const maxDim = 320;
  let baseW = aspect >= 1 ? maxDim : Math.round(maxDim * aspect);
  let baseH = aspect >= 1 ? Math.round(maxDim / aspect) : maxDim;
  baseW = clamp(baseW, 24, maxDim);
  baseH = clamp(baseH, 24, maxDim);

  const runPass = (angleDeg: number): Pt[][] => {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const rw = Math.max(4, Math.ceil(baseW * cos + baseH * sin));
    const rh = Math.max(4, Math.ceil(baseW * sin + baseH * cos));
    const c = document.createElement('canvas');
    c.width = rw;
    c.height = rh;
    const ctx = c.getContext('2d');
    if (!ctx) return [];
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, rw, rh);
    ctx.translate(rw / 2, rh / 2);
    ctx.rotate(rad);
    ctx.translate(-baseW / 2, -baseH / 2);
    ctx.drawImage(img, 0, 0, baseW, baseH);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const mask = buildBinaryMask(ctx, rw, rh, opts.threshold, opts.invert);
    const raw = scanMaskLines(mask, rw, rh, opts.spacingPx);
    return raw.map((seg) =>
      simplifyPath(
        seg.map((p) => {
          const u = rotateAround(p, rw / 2, rh / 2, -rad);
          return { x: u.x - rw / 2 + baseW / 2, y: u.y - rh / 2 + baseH / 2 };
        }),
        0.5
      )
    );
  };

  let all = runPass(opts.angleDeg);
  if (opts.crossHatch) all = all.concat(runPass(opts.angleDeg + 90));
  const contours: Contour[] = all
    .filter((seg) => seg.length >= 2)
    .map((pts) => ({ pts, closed: false }));

  if (contours.length === 0) return null;

  const width = aspect >= 1 ? targetSizeMm : targetSizeMm * aspect;
  const height = aspect >= 1 ? targetSizeMm / aspect : targetSizeMm;

  return {
    id: nextItemId('img'),
    name: `Image: ${fileName.replace(/\.[^.]+$/, '').slice(0, 18)}`,
    kind: 'image',
    operation: 'draw',
    visible: true,
    locked: false,
    unitW: baseW,
    unitH: baseH,
    x: bedCenterX - width / 2,
    y: bedCenterY - height / 2,
    width,
    height,
    rotation: 0,
    mirrorX: false,
    mirrorY: false,
    shapes: [{ contours, evenOdd: false, fill: 0, lum: 0, stroke: true }],
    fillStyle: 'outline',
    hatchAngle: opts.angleDeg,
    hatchSpacing: 1.0,
    hatchCross: opts.crossHatch,
  };
}

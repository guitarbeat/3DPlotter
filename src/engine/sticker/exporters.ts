import type { CanvasItem, Contour, Pt, VectorShape } from '../../types/studio';
import { nextItemId } from '../fonts';
import type {
  PlacedSticker,
  ProcessedSticker,
  SheetLayoutResult,
  SheetSettings,
} from './types';

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

function contoursToPathD(contours: Pt[][]): string {
  return contours
    .filter((c) => c.length >= 2)
    .map((c) => {
      const cmds = c.map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(p.x)},${fmt(p.y)}`).join(' ');
      return `${cmds} Z`;
    })
    .join(' ');
}

function transformContourToPage(
  contour: Pt[],
  sticker: ProcessedSticker,
  placement: PlacedSticker
): Pt[] {
  const halfW = (sticker.outWidth * sticker.mmPerPx) / 2;
  const halfH = (sticker.outHeight * sticker.mmPerPx) / 2;
  const rad = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return contour.map((p) => {
    const lx = p.x - halfW;
    const ly = p.y - halfH;
    return {
      x: placement.cxMm + lx * cos - ly * sin,
      y: placement.cyMm + lx * sin + ly * cos,
    };
  });
}

/** Build exact physical-mm SVG for a single sticker's cut lines */
export function buildSingleCutSvg(sticker: ProcessedSticker): string {
  const wMm = sticker.outWidth * sticker.mmPerPx;
  const hMm = sticker.outHeight * sticker.mmPerPx;
  const d = contoursToPathD(sticker.cutContoursMm);

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(wMm)}mm" height="${fmt(hMm)}mm" viewBox="0 0 ${fmt(wMm)} ${fmt(hMm)}">`,
    `  <g id="cut-lines" fill="none" stroke="#DC2626" stroke-width="0.25" stroke-linejoin="round" stroke-linecap="round">`,
    d ? `    <path d="${d}" />` : '',
    `  </g>`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Build exact physical-mm Print + Cut SVG for a single sticker (embedded PNG + cut path) */
export function buildSinglePrintCutSvg(sticker: ProcessedSticker, pngDataUrl: string): string {
  const wMm = sticker.outWidth * sticker.mmPerPx;
  const hMm = sticker.outHeight * sticker.mmPerPx;
  const d = contoursToPathD(sticker.cutContoursMm);

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${fmt(wMm)}mm" height="${fmt(hMm)}mm" viewBox="0 0 ${fmt(wMm)} ${fmt(hMm)}">`,
    `  <g id="print-artwork">`,
    `    <image x="0" y="0" width="${fmt(wMm)}" height="${fmt(hMm)}" href="${pngDataUrl}" preserveAspectRatio="none" />`,
    `  </g>`,
    `  <g id="cut-lines" fill="none" stroke="#DC2626" stroke-width="0.25" stroke-linejoin="round" stroke-linecap="round">`,
    d ? `    <path d="${d}" />` : '',
    `  </g>`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Build exact physical-mm SVG for the full sticker sheet cut lines (with optional page-outline layer) */
export function buildSheetCutSvg(
  layout: SheetLayoutResult,
  stickersById: Map<string, ProcessedSticker>,
  settings: SheetSettings,
  embeddedSheetPngUrl?: string
): string {
  const pageW = layout.pageWidthMm;
  const pageH =
    settings.trimCricutHeight && layout.pageHeightMm > 292
      ? 292
      : layout.pageHeightMm;

  const pathElements: string[] = [];
  for (const placement of layout.placements) {
    const sticker = stickersById.get(placement.stickerId);
    if (!sticker) continue;
    const worldContours = sticker.cutContoursMm.map((c) =>
      transformContourToPage(c, sticker, placement)
    );
    const d = contoursToPathD(worldContours);
    if (d) {
      pathElements.push(`    <path d="${d}" />`);
    }
  }

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${fmt(pageW)}mm" height="${fmt(pageH)}mm" viewBox="0 0 ${fmt(pageW)} ${fmt(pageH)}">`,
  ];

  if (embeddedSheetPngUrl) {
    lines.push(`  <g id="print-sheet">`);
    lines.push(
      `    <image x="0" y="0" width="${fmt(layout.pageWidthMm)}" height="${fmt(layout.pageHeightMm)}" href="${embeddedSheetPngUrl}" preserveAspectRatio="none" />`
    );
    lines.push(`  </g>`);
  }

  if (settings.includePageOutline) {
    lines.push(
      `  <g id="page-outline" fill="none" stroke="#000000" stroke-width="0.25">`,
      `    <rect x="0" y="0" width="${fmt(pageW)}" height="${fmt(pageH)}" />`,
      `  </g>`
    );
  }

  lines.push(
    `  <g id="cut-lines" fill="none" stroke="#DC2626" stroke-width="0.25" stroke-linejoin="round" stroke-linecap="round">`,
    ...pathElements,
    `  </g>`,
    `</svg>`
  );

  return lines.join('\n');
}

/**
 * Pure-TypeScript PDF 1.4 generator embedding a raw JPEG byte buffer onto a single page
 * at exact physical mm dimensions (1 in = 25.4 mm = 72 pt).
 * Zero external dependencies; opens accurately in macOS Preview, Chrome, Adobe Acrobat, and iOS/iPadOS.
 */
export function buildSheetPdfBytes(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
  pageWidthMm: number,
  pageHeightMm: number
): Uint8Array {
  const ptW = Number(((pageWidthMm * 72) / 25.4).toFixed(3));
  const ptH = Number(((pageHeightMm * 72) / 25.4).toFixed(3));

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const offsets: number[] = [0]; // object 0 unused

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    offset += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // 1: Catalog
  offsets.push(offset);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets.push(offset);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // 3: Page
  offsets.push(offset);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // 4: Image XObject (DCTDecode = JPEG)
  offsets.push(offset);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // 5: Content stream drawing image full-bleed to exact MediaBox
  const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
  offsets.push(offset);
  pushStr(
    `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
  );

  const xrefOffset = offset;
  pushStr(`xref\n0 ${offsets.length}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Shared-code bridge: convert a single processed sticker's cut contours directly into
 * a ready-to-cut X2D Craft Studio `CanvasItem` at exact 1:1 physical mm scale.
 */
export function buildX2DItemFromSingleSticker(
  sticker: ProcessedSticker,
  matCenterX: number,
  matCenterY: number
): CanvasItem | null {
  if (sticker.cutContoursMm.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of sticker.cutContoursMm) {
    for (const p of c) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return null;

  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const contours: Contour[] = sticker.cutContoursMm.map((c) => ({
    pts: c.map((p) => ({ x: p.x - minX, y: p.y - minY })),
    closed: true,
  }));

  const shape: VectorShape = {
    contours,
    evenOdd: true,
    fill: 0,
    lum: 0,
    stroke: true,
  };

  return {
    id: nextItemId('svg'),
    name: `${sticker.name} Cut`.slice(0, 28),
    kind: 'svg',
    operation: 'cut',
    visible: true,
    locked: false,
    unitW: w,
    unitH: h,
    x: matCenterX - w / 2,
    y: matCenterY - h / 2,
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
  };
}

/**
 * Shared-code bridge: convert the entire nested sticker sheet cut lines into a single
 * aligned `CanvasItem` placed centered on the X2D cutting mat in Blade mode.
 */
export function buildX2DItemFromSheet(
  layout: SheetLayoutResult,
  stickersById: Map<string, ProcessedSticker>,
  matCenterX: number,
  matCenterY: number
): CanvasItem | null {
  const allContours: Pt[][] = [];
  for (const placement of layout.placements) {
    const sticker = stickersById.get(placement.stickerId);
    if (!sticker) continue;
    for (const c of sticker.cutContoursMm) {
      allContours.push(transformContourToPage(c, sticker, placement));
    }
  }
  if (allContours.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of allContours) {
    for (const p of c) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return null;

  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);

  const shape: VectorShape = {
    contours: allContours.map((c) => ({
      pts: c.map((p) => ({ x: p.x - minX, y: p.y - minY })),
      closed: true,
    })),
    evenOdd: true,
    fill: 0,
    lum: 0,
    stroke: true,
  };

  return {
    id: nextItemId('svg'),
    name: `Sticker Sheet (${layout.placements.length})`,
    kind: 'svg',
    operation: 'cut',
    visible: true,
    locked: false,
    unitW: w,
    unitH: h,
    x: matCenterX - w / 2,
    y: matCenterY - h / 2,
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
  };
}

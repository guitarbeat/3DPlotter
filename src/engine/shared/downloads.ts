import type { CanvasItem, MatConfig } from '../../types/studio';
import { makeItemTransformer } from '../geometry';

/** Trigger a browser file download from any Blob without popup windows */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Trigger a browser download for plain text, G-code, JSON, or SVG */
export function triggerTextDownload(
  content: string,
  filename: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  triggerBlobDownload(new Blob([content], { type: mimeType }), filename);
}

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

/**
 * Physical-millimeter SVG exporter for Plotter Studio mat items.
 */
export function buildMatItemsSvg(
  items: CanvasItem[],
  mat: MatConfig,
  includePageOutline = true
): string {
  const matOriginX = mat.sheetX;
  const matOriginY = mat.bedY - (mat.sheetY + mat.sheetH);
  const w = mat.sheetW;
  const h = mat.sheetH;

  const pathLines: string[] = [];
  for (const item of items) {
    if (!item.visible) continue;
    const xf = makeItemTransformer(item);
    const segs: string[] = [];
    for (const sh of item.shapes) {
      for (const c of sh.contours) {
        if (c.pts.length < 2) continue;
        const cmds = c.pts
          .map((p, i) => {
            const wp = xf(p);
            const lx = wp.x - matOriginX;
            const ly = wp.y - matOriginY;
            return `${i === 0 ? 'M' : 'L'}${fmt(lx)},${fmt(ly)}`;
          })
          .join(' ');
        segs.push(c.closed ? `${cmds} Z` : cmds);
      }
    }
    if (segs.length > 0) {
      pathLines.push(`    <path d="${segs.join(' ')}" />`);
    }
  }

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w)}mm" height="${fmt(h)}mm" viewBox="0 0 ${fmt(w)} ${fmt(h)}">`,
  ];

  if (includePageOutline) {
    lines.push(
      `  <g id="page-outline" fill="none" stroke="#000000" stroke-width="0.25">`,
      `    <rect x="0" y="0" width="${fmt(w)}" height="${fmt(h)}" />`,
      `  </g>`
    );
  }

  lines.push(
    `  <g id="cut-lines" fill="none" stroke="#DC2626" stroke-width="0.25" stroke-linejoin="round" stroke-linecap="round">`,
    ...pathLines,
    `  </g>`,
    `</svg>`
  );

  return lines.join('\n');
}

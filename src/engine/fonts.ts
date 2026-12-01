import type {
  CanvasItem,
  Contour,
  OperationType,
  Pt,
  TextAlign,
  TextFontStyle,
  TextMeta,
} from '../types/studio';
import {
  bboxOf,
  catmullRomSmooth,
  computeStickerBorderHull,
  makeItemTransformer,
} from './geometry';

let idSeq = 1;
export function nextItemId(prefix = 'layer'): string {
  return `${prefix}_${Date.now().toString(36)}_${idSeq++}`;
}

function arcPts(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  steps: number
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    const r = (t * Math.PI) / 180;
    pts.push([cx + rx * Math.cos(r), cy + ry * Math.sin(r)]);
  }
  return pts;
}

interface RawGlyph {
  w: number;
  strokes: { pts: [number, number][]; smooth?: boolean }[];
}

const RAW_GLYPHS: Record<string, RawGlyph> = {
  ' ': { w: 3.5, strokes: [] },
  A: { w: 6, strokes: [{ pts: [[0, 7], [3, 0], [6, 7]] }, { pts: [[1.2, 4.4], [4.8, 4.4]] }] },
  B: {
    w: 5.2,
    strokes: [
      { pts: [[0, 0], [0, 7]] },
      { pts: arcPts(0, 1.75, 3.1, 1.75, -90, 90, 16) },
      { pts: arcPts(0, 5.25, 3.1, 1.75, -90, 90, 16) },
    ],
  },
  C: { w: 6, strokes: [{ pts: arcPts(3, 3.5, 2.8, 3.2, 40, 320, 26) }] },
  D: {
    w: 5.5,
    strokes: [{ pts: [[0, 0], [0, 7]] }, { pts: arcPts(0, 3.5, 4.2, 3.5, -90, 90, 20) }],
  },
  E: {
    w: 5,
    strokes: [{ pts: [[5, 0], [0, 0], [0, 7], [5, 7]] }, { pts: [[0, 3.5], [4, 3.5]] }],
  },
  F: {
    w: 5,
    strokes: [{ pts: [[0, 7], [0, 0], [5, 0]] }, { pts: [[0, 3.5], [4, 3.5]] }],
  },
  G: {
    w: 6,
    strokes: [
      { pts: arcPts(3, 3.5, 2.8, 3.2, 40, 320, 26) },
      { pts: [[5.15, 5.56], [3.2, 5.56], [3.2, 3.9]] },
    ],
  },
  H: {
    w: 6,
    strokes: [
      { pts: [[0, 0], [0, 7]] },
      { pts: [[6, 0], [6, 7]] },
      { pts: [[0, 3.5], [6, 3.5]] },
    ],
  },
  I: { w: 2.2, strokes: [{ pts: [[1.1, 0], [1.1, 7]] }] },
  J: {
    w: 4.5,
    strokes: [{ pts: [[4, 0], [4, 5], ...arcPts(2.3, 5, 1.7, 1.7, 0, 140, 14).slice(1)] }],
  },
  K: {
    w: 5.5,
    strokes: [{ pts: [[0, 0], [0, 7]] }, { pts: [[5.5, 0], [0, 3.7], [5.5, 7]] }],
  },
  L: { w: 4.5, strokes: [{ pts: [[0, 0], [0, 7], [4.5, 7]] }] },
  M: { w: 7, strokes: [{ pts: [[0, 7], [0, 0], [3.5, 4.8], [7, 0], [7, 7]] }] },
  N: { w: 6, strokes: [{ pts: [[0, 7], [0, 0], [6, 7], [6, 0]] }] },
  O: { w: 6, strokes: [{ pts: arcPts(3, 3.5, 3, 3.5, 0, 360, 28) }] },
  P: {
    w: 5,
    strokes: [{ pts: [[0, 7], [0, 0]] }, { pts: arcPts(0, 1.9, 3.3, 1.9, -90, 90, 16) }],
  },
  Q: {
    w: 6,
    strokes: [{ pts: arcPts(3, 3.5, 3, 3.5, 0, 360, 28) }, { pts: [[3.8, 5.2], [6.4, 7.8]] }],
  },
  R: {
    w: 5.5,
    strokes: [
      { pts: [[0, 7], [0, 0]] },
      { pts: arcPts(0, 1.9, 3.3, 1.9, -90, 90, 16) },
      { pts: [[2.2, 3.7], [5.5, 7]] },
    ],
  },
  S: {
    w: 5,
    strokes: [
      {
        pts: [
          [4.8, 1.4],
          [3, 0.2],
          [1, 0.6],
          [0.4, 1.8],
          [1.2, 2.8],
          [3.6, 3.6],
          [4.6, 4.6],
          [4.2, 6],
          [2.4, 6.9],
          [0.3, 6.2],
        ],
        smooth: true,
      },
    ],
  },
  T: { w: 5.5, strokes: [{ pts: [[0, 0], [5.5, 0]] }, { pts: [[2.75, 0], [2.75, 7]] }] },
  U: {
    w: 6,
    strokes: [
      { pts: [[0, 0], [0, 4.8], [1.2, 6.6], [3, 7], [4.8, 6.6], [6, 4.8], [6, 0]], smooth: true },
    ],
  },
  V: { w: 6, strokes: [{ pts: [[0, 0], [3, 7], [6, 0]] }] },
  W: { w: 8, strokes: [{ pts: [[0, 0], [1.8, 7], [4, 2], [6.2, 7], [8, 0]] }] },
  X: { w: 5.5, strokes: [{ pts: [[0, 0], [5.5, 7]] }, { pts: [[5.5, 0], [0, 7]] }] },
  Y: {
    w: 5.5,
    strokes: [{ pts: [[0, 0], [2.75, 3.6], [2.75, 7]] }, { pts: [[5.5, 0], [2.75, 3.6]] }],
  },
  Z: { w: 5.5, strokes: [{ pts: [[0, 0], [5.5, 0], [0, 7], [5.5, 7]] }] },
  '0': { w: 5.5, strokes: [{ pts: arcPts(2.75, 3.5, 2.75, 3.5, 0, 360, 28) }] },
  '1': { w: 3, strokes: [{ pts: [[0.5, 1.4], [1.8, 0], [1.8, 7]] }, { pts: [[0.6, 7], [3, 7]] }] },
  '2': {
    w: 5,
    strokes: [
      { pts: [[0.4, 1.8], [1.4, 0.3], [3.4, 0], [4.6, 1.2], [4.2, 2.8], [0.4, 6.6]], smooth: true },
      { pts: [[0.4, 6.6], [0.2, 7], [4.8, 7]] },
    ],
  },
  '3': {
    w: 5,
    strokes: [
      {
        pts: [
          [0.4, 1],
          [2, 0],
          [3.8, 0.6],
          [4.2, 2],
          [2.6, 3.4],
          [4.4, 4.6],
          [4.2, 6.2],
          [2.2, 7],
          [0.3, 6],
        ],
        smooth: true,
      },
    ],
  },
  '4': {
    w: 5.5,
    strokes: [{ pts: [[3.6, 0], [0, 4.8], [5.2, 4.8]] }, { pts: [[3.6, 0], [3.6, 7]] }],
  },
  '5': {
    w: 5,
    strokes: [
      { pts: [[4.6, 0], [0.6, 0], [0.2, 3.2]] },
      { pts: [[0.2, 3.2], [2.6, 2.8], [4.4, 3.8], [4.4, 6], [2.4, 7], [0.3, 6.2]], smooth: true },
    ],
  },
  '6': {
    w: 5.5,
    strokes: [
      {
        pts: [
          [5, 1],
          [3, 0],
          [1, 1.2],
          [0.2, 3.6],
          [0.6, 6],
          [2.6, 7],
          [4.6, 6.2],
          [5, 4.4],
          [3.6, 3.2],
          [1.2, 3.6],
        ],
        smooth: true,
      },
    ],
  },
  '7': { w: 5, strokes: [{ pts: [[0, 0], [5, 0], [1.6, 7]] }] },
  '8': {
    w: 5,
    strokes: [
      {
        pts: [
          [2.5, 3.4],
          [0.8, 2.6],
          [0.6, 1],
          [2.5, 0],
          [4.4, 1],
          [4.2, 2.6],
          [2.5, 3.4],
          [0.6, 4.4],
          [0.5, 6],
          [2.5, 7],
          [4.5, 6],
          [4.4, 4.4],
          [2.5, 3.4],
        ],
        smooth: true,
      },
    ],
  },
  '9': {
    w: 5.5,
    strokes: [
      {
        pts: [
          [0.5, 6],
          [2.5, 7],
          [4.5, 5.8],
          [4.9, 3.4],
          [4.5, 1],
          [2.5, 0],
          [0.9, 0.8],
          [0.5, 2.6],
          [1.9, 3.8],
          [4.3, 3.4],
        ],
        smooth: true,
      },
    ],
  },
  '.': { w: 2, strokes: [{ pts: [[1, 6.6], [1.3, 6.9], [1, 7.2], [0.7, 6.9], [1, 6.6]] }] },
  ',': { w: 2.5, strokes: [{ pts: [[1.4, 6], [0.7, 7.6]] }] },
  '!': {
    w: 2,
    strokes: [
      { pts: [[1, 0], [1, 4.8]] },
      { pts: [[1, 6.6], [1.25, 6.9], [1, 7.2], [0.75, 6.9], [1, 6.6]] },
    ],
  },
  '?': {
    w: 4.5,
    strokes: [
      { pts: [[0.4, 1.2], [1.4, 0.1], [3.2, 0], [4.1, 1.3], [3.3, 2.8], [2.2, 3.6], [2.2, 4.6]], smooth: true },
      { pts: [[2.1, 6.6], [2.4, 6.9], [2.1, 7.2], [1.8, 6.9], [2.1, 6.6]] },
    ],
  },
  '-': { w: 3.5, strokes: [{ pts: [[0.3, 3.6], [3.2, 3.6]] }] },
  '+': { w: 4.5, strokes: [{ pts: [[0.5, 3.6], [4, 3.6]] }, { pts: [[2.25, 1.8], [2.25, 5.4]] }] },
  '/': { w: 4, strokes: [{ pts: [[3.6, 0.2], [0.4, 6.8]] }] },
  ':': {
    w: 1.8,
    strokes: [
      { pts: [[0.9, 2.2], [1.1, 2.4], [0.9, 2.6], [0.7, 2.4], [0.9, 2.2]] },
      { pts: [[0.9, 5.6], [1.1, 5.8], [0.9, 6], [0.7, 5.8], [0.9, 5.6]] },
    ],
  },
  '&': {
    w: 6,
    strokes: [
      {
        pts: [
          [5.6, 6.8],
          [1.6, 2.4],
          [1.4, 0.9],
          [2.7, 0.1],
          [4.0, 0.9],
          [3.6, 2.3],
          [0.6, 4.7],
          [0.7, 6.4],
          [2.4, 7.0],
          [4.3, 5.9],
          [5.4, 3.8],
        ],
        smooth: true,
      },
    ],
  },
  "'": { w: 1.6, strokes: [{ pts: [[0.9, 0], [0.5, 1.9]] }] },
  '"': {
    w: 3.1,
    strokes: [
      { pts: [[0.8, 0], [0.5, 1.9]] },
      { pts: [[2.3, 0], [2.0, 1.9]] },
    ],
  },
  '(': { w: 2.8, strokes: [{ pts: arcPts(3.2, 3.5, 2.3, 3.7, 125, 235, 12) }] },
  ')': { w: 2.8, strokes: [{ pts: arcPts(-0.4, 3.5, 2.3, 3.7, -55, 55, 12) }] },
  ';': {
    w: 2.2,
    strokes: [
      { pts: [[1.1, 2.2], [1.3, 2.4], [1.1, 2.6], [0.9, 2.4], [1.1, 2.2]] },
      { pts: [[1.3, 5.8], [0.7, 7.5]] },
    ],
  },
  '#': {
    w: 5.8,
    strokes: [
      { pts: [[2.0, 0.5], [1.3, 6.5]] },
      { pts: [[4.5, 0.5], [3.8, 6.5]] },
      { pts: [[0.5, 2.4], [5.4, 2.4]] },
      { pts: [[0.2, 4.6], [5.1, 4.6]] },
    ],
  },
  '$': {
    w: 5.4,
    strokes: [
      {
        pts: [
          [4.8, 1.8],
          [3.2, 0.9],
          [1.2, 1.3],
          [0.8, 2.4],
          [1.8, 3.2],
          [4.0, 3.8],
          [4.8, 4.8],
          [4.2, 5.9],
          [2.4, 6.3],
          [0.6, 5.6],
        ],
        smooth: true,
      },
      { pts: [[2.7, 0], [2.7, 7.2]] },
    ],
  },
  '%': {
    w: 6.2,
    strokes: [
      { pts: [[5.5, 0.4], [0.7, 6.6]] },
      { pts: arcPts(1.5, 1.6, 1.1, 1.1, 0, 360, 14) },
      { pts: arcPts(4.7, 5.4, 1.1, 1.1, 0, 360, 14) },
    ],
  },
  '*': {
    w: 4.4,
    strokes: [
      { pts: [[2.2, 0.6], [2.2, 4.0]] },
      { pts: [[0.6, 1.4], [3.8, 3.2]] },
      { pts: [[3.8, 1.4], [0.6, 3.2]] },
    ],
  },
  '=': {
    w: 4.6,
    strokes: [
      { pts: [[0.4, 2.5], [4.2, 2.5]] },
      { pts: [[0.4, 4.7], [4.2, 4.7]] },
    ],
  },
  '_': { w: 5.2, strokes: [{ pts: [[0, 7.4], [5.2, 7.4]] }] },
  '[': { w: 2.8, strokes: [{ pts: [[2.4, 0], [0.6, 0], [0.6, 7], [2.4, 7]] }] },
  ']': { w: 2.8, strokes: [{ pts: [[0.4, 0], [2.2, 0], [2.2, 7], [0.4, 7]] }] },
};

const GLYPH_FONT: Record<string, { w: number; strokes: Pt[][] }> = {};
for (const [ch, def] of Object.entries(RAW_GLYPHS)) {
  GLYPH_FONT[ch] = {
    w: def.w,
    strokes: def.strokes.map((s) => {
      const pts = s.pts.map(([x, y]) => ({ x, y }));
      return s.smooth ? catmullRomSmooth(pts, 5) : pts;
    }),
  };
}

/** Optional classic horizontal serif strokes for Editorial Serif plotter font */
const SERIF_ADDONS: Record<string, [number, number][][]> = {
  A: [[[-0.5, 7], [1.0, 7]], [[5.0, 7], [6.5, 7]]],
  B: [[[-0.6, 0], [0.6, 0]], [[-0.6, 7], [0.6, 7]]],
  D: [[[-0.6, 0], [0.6, 0]], [[-0.6, 7], [0.6, 7]]],
  E: [[[-0.5, 0], [0.5, 0]], [[-0.5, 7], [0.5, 7]], [[5, 0], [5, 0.9]], [[5, 6.1], [5, 7]]],
  F: [[[-0.5, 0], [0.5, 0]], [[-0.5, 7], [0.9, 7]], [[5, 0], [5, 0.9]]],
  H: [
    [[-0.6, 0], [0.8, 0]],
    [[-0.6, 7], [0.8, 7]],
    [[5.2, 0], [6.6, 0]],
    [[5.2, 7], [6.6, 7]],
  ],
  I: [[[0.1, 0], [2.1, 0]], [[0.1, 7], [2.1, 7]]],
  K: [[[-0.6, 0], [0.8, 0]], [[-0.6, 7], [0.8, 7]]],
  L: [[[-0.6, 0], [0.8, 0]], [[-0.6, 7], [0.6, 7]], [[4.5, 6.1], [4.5, 7]]],
  M: [[[-0.6, 0], [0.7, 0]], [[-0.6, 7], [0.8, 7]], [[6.2, 7], [7.6, 7]]],
  N: [[[-0.6, 7], [0.8, 7]], [[5.2, 0], [6.6, 0]]],
  P: [[[-0.6, 0], [0.6, 0]], [[-0.6, 7], [0.9, 7]]],
  R: [[[-0.6, 0], [0.6, 0]], [[-0.6, 7], [0.9, 7]]],
  T: [[[0, 0], [0, 0.9]], [[5.5, 0], [5.5, 0.9]], [[1.8, 7], [3.7, 7]]],
  U: [[[-0.6, 0], [0.7, 0]], [[5.3, 0], [6.6, 0]]],
  V: [[[-0.6, 0], [0.8, 0]], [[5.2, 0], [6.6, 0]]],
  W: [[[-0.5, 0], [0.8, 0]], [[7.2, 0], [8.5, 0]]],
  X: [[[-0.5, 0], [0.9, 0]], [[4.6, 0], [6.0, 0]], [[-0.5, 7], [0.9, 7]], [[4.6, 7], [6.0, 7]]],
  Y: [[[-0.5, 0], [0.9, 0]], [[4.6, 0], [6.0, 0]], [[1.8, 7], [3.7, 7]]],
  Z: [[[0, 0], [0, 0.9]], [[5.5, 6.1], [5.5, 7]]],
};

export const TEXT_FONT_STYLES: { id: TextFontStyle; label: string }[] = [
  { id: 'sans', label: 'Modern Sans' },
  { id: 'serif', label: 'Editorial Serif' },
  { id: 'mono', label: 'Technical Mono' },
  { id: 'script', label: 'Drafting Script' },
];

export interface RichTextOptions {
  fontStyle?: TextFontStyle;
  align?: TextAlign;
  fontSizeMm?: number;
  spacing?: number;
  /** Line height multiplier relative to cap height (e.g. 1.55) */
  lineHeight?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  wordWrap?: boolean;
  wrapWidthMm?: number;
}

const MONO_CELL_W = 6.2;

function glyphAdvanceUnits(ch: string, fontStyle: TextFontStyle, spacing: number): number {
  if (fontStyle === 'mono') {
    return MONO_CELL_W + Math.max(0.2, spacing * 0.6);
  }
  if (ch === ' ') return 3.5;
  const g = GLYPH_FONT[ch];
  if (!g) return 3.2;
  const serifPad = fontStyle === 'serif' ? 0.35 : 0;
  return Math.max(0.6, g.w + spacing + serifPad);
}

function measureTextLineUnits(line: string, fontStyle: TextFontStyle, spacing: number): number {
  const upper = line.toUpperCase();
  if (upper.length === 0) return 0;
  let w = 0;
  for (let i = 0; i < upper.length; i++) {
    w += glyphAdvanceUnits(upper[i], fontStyle, spacing);
  }
  // Subtract trailing inter-letter spacing for accurate visual alignment
  return Math.max(0, w - (upper[upper.length - 1] === ' ' ? 0 : spacing));
}

/**
 * Wraps multi-line text while preserving every explicit newline and blank line.
 */
export function wrapRichTextLines(
  rawText: string,
  maxUnitsPerLine: number,
  fontStyle: TextFontStyle,
  spacing: number
): string[] {
  const paragraphs = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];

  for (const para of paragraphs) {
    if (para.trim().length === 0) {
      out.push('');
      continue;
    }
    const words = para.split(/(\s+)/).filter((tok) => tok.length > 0);
    let cur = '';
    for (const tok of words) {
      const isSpace = /^\s+$/.test(tok);
      if (isSpace) {
        if (cur.length > 0) cur += ' ';
        continue;
      }
      const candidate = cur ? `${cur}${tok}` : tok;
      if (!cur) {
        if (measureTextLineUnits(tok, fontStyle, spacing) <= maxUnitsPerLine) {
          cur = tok;
        } else {
          // Hard-break an overly long single word/URL so it never overflows
          let chunk = '';
          for (const ch of tok) {
            const next = chunk + ch;
            if (chunk && measureTextLineUnits(next, fontStyle, spacing) > maxUnitsPerLine) {
              out.push(chunk);
              chunk = ch;
            } else {
              chunk = next;
            }
          }
          cur = chunk;
        }
      } else if (measureTextLineUnits(candidate, fontStyle, spacing) <= maxUnitsPerLine) {
        cur = candidate;
      } else {
        out.push(cur.trimEnd());
        cur = tok;
      }
    }
    if (cur.trimEnd().length > 0) out.push(cur.trimEnd());
  }

  return out;
}

export function layoutRichText(
  text: string,
  options: RichTextOptions = {}
): { contours: Contour[]; unitW: number; unitH: number; widthMm: number; heightMm: number; lineCount: number } {
  const fontStyle: TextFontStyle = options.fontStyle ?? 'sans';
  const align: TextAlign = options.align ?? 'left';
  const fontSizeMm = Math.max(2, Math.min(80, options.fontSizeMm ?? 10));
  const spacing = Math.max(0.2, Math.min(6, options.spacing ?? 1.2));
  const lineRatio = Math.max(1.05, Math.min(3.0, options.lineHeight ?? 1.55));
  const bold = Boolean(options.bold);
  const italic = Boolean(options.italic) || fontStyle === 'script';
  const underline = Boolean(options.underline);
  const wordWrap = Boolean(options.wordWrap);
  const wrapWidthMm = Math.max(20, Math.min(240, options.wrapWidthMm ?? 160));

  const scaleMmPerUnit = fontSizeMm / 7;
  const maxUnitsPerLine = wrapWidthMm / scaleMmPerUnit;

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = wordWrap
    ? wrapRichTextLines(normalized, maxUnitsPerLine, fontStyle, spacing)
    : normalized.split('\n');

  const lineWidths = lines.map((l) => measureTextLineUnits(l, fontStyle, spacing));
  const maxLineW = Math.max(1, ...lineWidths);
  const blockW = wordWrap ? Math.max(maxLineW, Math.min(maxUnitsPerLine, maxLineW)) : maxLineW;

  const linePitchUnits = 7 * lineRatio;
  const shear = fontStyle === 'script' ? 0.30 : italic ? 0.24 : 0;
  const boldOffsets = bold ? [0, 0.34] : [0];

  const rawStrokes: Pt[][] = [];

  lines.forEach((line, li) => {
    const upper = line.toUpperCase();
    const lw = lineWidths[li];
    const xStart =
      align === 'center' ? (blockW - lw) / 2 : align === 'right' ? blockW - lw : 0;
    const y0 = li * linePitchUnits;
    let cx = xStart;

    for (let i = 0; i < upper.length; i++) {
      const ch = upper[i];
      const adv = glyphAdvanceUnits(ch, fontStyle, spacing);
      if (ch === ' ') {
        cx += adv;
        continue;
      }
      const g = GLYPH_FONT[ch];
      if (!g) {
        cx += adv;
        continue;
      }

      const monoCenterShift = fontStyle === 'mono' ? Math.max(0, (MONO_CELL_W - g.w) / 2) : 0;
      const baseGlyphStrokes: Pt[][] = [...g.strokes];
      if (fontStyle === 'serif' && SERIF_ADDONS[ch]) {
        for (const addon of SERIF_ADDONS[ch]) {
          baseGlyphStrokes.push(addon.map(([x, y]) => ({ x, y })));
        }
      }

      for (const bOff of boldOffsets) {
        for (const seg of baseGlyphStrokes) {
          if (seg.length < 2) continue;
          rawStrokes.push(
            seg.map((p) => ({
              x: cx + monoCenterShift + p.x + bOff + (7 - p.y) * shear,
              y: y0 + p.y,
            }))
          );
        }
      }

      cx += adv;
    }

    if (underline && lw > 0.2) {
      const uY = y0 + 8.15;
      const x0 = xStart + (7 - 8.15) * shear;
      const x1 = xStart + lw + (7 - 8.15) * shear;
      rawStrokes.push([
        { x: x0, y: uY },
        { x: x1, y: uY },
      ]);
      if (bold) {
        rawStrokes.push([
          { x: x0, y: uY + 0.3 },
          { x: x1, y: uY + 0.3 },
        ]);
      }
    }
  });

  if (rawStrokes.length === 0) {
    return { contours: [], unitW: 10, unitH: 7, widthMm: 10, heightMm: fontSizeMm, lineCount: lines.length };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const seg of rawStrokes) {
    for (const p of seg) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const unitW = Math.max(1, maxX - minX);
  const unitH = Math.max(1, maxY - minY);
  const contours: Contour[] = rawStrokes.map((seg) => ({
    pts: seg.map((p) => ({ x: p.x - minX, y: p.y - minY })),
    closed: false,
  }));

  return {
    contours,
    unitW,
    unitH,
    widthMm: Math.max(2, unitW * scaleMmPerUnit),
    heightMm: Math.max(2, unitH * scaleMmPerUnit),
    lineCount: lines.length,
  };
}

export function layoutSingleStrokeText(
  text: string,
  letterSpacing = 1.2,
  lineHeight = 9.5
): { contours: Contour[]; unitW: number; unitH: number } {
  const res = layoutRichText(text, {
    spacing: letterSpacing,
    lineHeight: lineHeight / 7,
    fontSizeMm: 10,
    wordWrap: false,
  });
  return { contours: res.contours, unitW: res.unitW, unitH: res.unitH };
}

export function createTextItem(
  text: string,
  bedCenterX: number,
  bedCenterY: number,
  operation: OperationType = 'draw',
  targetHeightMm = 10,
  spacing = 1.2,
  options: RichTextOptions = {}
): CanvasItem | null {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!cleaned.trim()) return null;

  const isMultiLine = cleaned.includes('\n') || cleaned.trim().length > 26;
  const resolvedFontSize = options.fontSizeMm ?? (isMultiLine ? Math.min(targetHeightMm, 6.5) : targetHeightMm);
  const resolvedWrap = options.wordWrap ?? isMultiLine;
  const resolvedWrapW = options.wrapWidthMm ?? 160;
  const resolvedAlign: TextAlign = options.align ?? (isMultiLine ? 'left' : 'center');
  const resolvedLineHeight = options.lineHeight ?? 1.55;
  const resolvedFontStyle: TextFontStyle = options.fontStyle ?? 'sans';

  const layout = layoutRichText(cleaned, {
    fontStyle: resolvedFontStyle,
    align: resolvedAlign,
    fontSizeMm: resolvedFontSize,
    spacing,
    lineHeight: resolvedLineHeight,
    bold: options.bold ?? false,
    italic: options.italic ?? false,
    underline: options.underline ?? false,
    wordWrap: resolvedWrap,
    wrapWidthMm: resolvedWrapW,
  });
  if (layout.contours.length === 0) return null;

  // For single-line headers that exceed 180mm wide, softly clamp initial placement width
  let width = layout.widthMm;
  let height = layout.heightMm;
  let finalFontSize = resolvedFontSize;
  if (!resolvedWrap && width > 180) {
    const ratio = 180 / width;
    width = 180;
    height = height * ratio;
    finalFontSize = Number((resolvedFontSize * ratio).toFixed(2));
  }

  const firstNonEmpty = cleaned
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0) ?? 'Text';

  const meta: TextMeta = {
    text: cleaned,
    fontStyle: resolvedFontStyle,
    align: resolvedAlign,
    fontSizeMm: finalFontSize,
    spacing,
    lineHeight: resolvedLineHeight,
    bold: options.bold ?? false,
    italic: options.italic ?? false,
    underline: options.underline ?? false,
    wordWrap: resolvedWrap,
    wrapWidthMm: resolvedWrapW,
  };

  return {
    id: nextItemId('txt'),
    name: `Text: ${firstNonEmpty.slice(0, 22)}`,
    kind: 'text',
    operation,
    visible: true,
    locked: false,
    unitW: layout.unitW,
    unitH: layout.unitH,
    x: bedCenterX - width / 2,
    y: bedCenterY - height / 2,
    width,
    height,
    rotation: 0,
    mirrorX: false,
    mirrorY: false,
    shapes: [{ contours: layout.contours, evenOdd: false, fill: 0, lum: 0, stroke: true }],
    fillStyle: 'outline',
    hatchAngle: 45,
    hatchSpacing: 1.0,
    hatchCross: false,
    meta,
  };
}

/**
 * Rebuilds a text CanvasItem's single-stroke geometry in place when the user edits
 * its text content or rich formatting (font, size, alignment, bold, italic, underline, wrap).
 */
export function rebuildTextItem(
  item: CanvasItem,
  patch: Partial<TextMeta>
): Partial<CanvasItem> | null {
  const prev = item.meta ?? {};
  const nextMeta: TextMeta = {
    text: patch.text !== undefined ? patch.text : (prev.text ?? ''),
    fontStyle: patch.fontStyle ?? prev.fontStyle ?? 'sans',
    align: patch.align ?? prev.align ?? 'left',
    fontSizeMm: patch.fontSizeMm ?? prev.fontSizeMm ?? Math.max(3, Math.min(36, item.height)),
    spacing: patch.spacing ?? prev.spacing ?? 1.2,
    lineHeight:
      patch.lineHeight ??
      (prev.lineHeight && prev.lineHeight > 4 ? Number((prev.lineHeight / 7).toFixed(2)) : prev.lineHeight) ??
      1.55,
    bold: patch.bold !== undefined ? patch.bold : Boolean(prev.bold),
    italic: patch.italic !== undefined ? patch.italic : Boolean(prev.italic),
    underline: patch.underline !== undefined ? patch.underline : Boolean(prev.underline),
    wordWrap: patch.wordWrap !== undefined ? patch.wordWrap : Boolean(prev.wordWrap),
    wrapWidthMm: patch.wrapWidthMm ?? prev.wrapWidthMm ?? 160,
  };

  const layout = layoutRichText(nextMeta.text, nextMeta);
  const firstNonEmpty = nextMeta.text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);

  if (layout.contours.length === 0) {
    return {
      meta: { ...prev, ...nextMeta },
      shapes: [{ contours: [], evenOdd: false, fill: 0, lum: 0, stroke: true }],
    };
  }

  // Anchor smoothly based on alignment so typing or formatting doesn't jump wildly
  const align = nextMeta.align ?? 'left';
  const nextX =
    align === 'center'
      ? item.x + (item.width - layout.widthMm) / 2
      : align === 'right'
        ? item.x + (item.width - layout.widthMm)
        : item.x;

  const autoName =
    item.name.startsWith('Text:') && firstNonEmpty
      ? `Text: ${firstNonEmpty.slice(0, 22)}`
      : item.name;

  return {
    name: autoName,
    unitW: layout.unitW,
    unitH: layout.unitH,
    x: nextX,
    width: layout.widthMm,
    height: layout.heightMm,
    shapes: [{ contours: layout.contours, evenOdd: false, fill: 0, lum: 0, stroke: true }],
    meta: { ...prev, ...nextMeta },
  };
}

// ---------- Craft Shapes Library ----------

export interface ShapeDef {
  key: string;
  label: string;
  closed: boolean;
  build: () => Pt[];
}

function regularPoly(cx: number, cy: number, r: number, sides: number, rotDeg = -90): Pt[] {
  const pts: Pt[] = [];
  const off = (rotDeg * Math.PI) / 180;
  for (let i = 0; i < sides; i++) {
    const a = off + (i * Math.PI * 2) / sides;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

function starPoly(cx: number, cy: number, rOut: number, rIn: number, points = 5): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

function roundedRectPoly(w: number, h: number, r: number): Pt[] {
  const rr = Math.min(r, w / 2, h / 2);
  const pts: Pt[] = [];
  const corner = (cx: number, cy: number, a0: number, a1: number) => {
    for (let i = 0; i <= 8; i++) {
      const a = ((a0 + ((a1 - a0) * i) / 8) * Math.PI) / 180;
      pts.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) });
    }
  };
  corner(w - rr, rr, -90, 0);
  corner(w - rr, h - rr, 0, 90);
  corner(rr, h - rr, 90, 180);
  corner(rr, rr, 180, 270);
  return pts;
}

function heartPoly(): Pt[] {
  const pts: Pt[] = [];
  const steps = 64;
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    pts.push({ x: x + 20, y: y + 18 });
  }
  return pts;
}

function labelTagPoly(): Pt[] {
  // Hang tag / sticker label with tapered left nose
  return [
    { x: 24, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 56 },
    { x: 24, y: 56 },
    { x: 0, y: 28 },
  ];
}

function scallopedBadgePoly(): Pt[] {
  const pts: Pt[] = [];
  const lobes = 12;
  const total = lobes * 10;
  for (let i = 0; i < total; i++) {
    const a = (i / total) * Math.PI * 2;
    const r = 44 + 4.5 * Math.cos(lobes * a);
    pts.push({ x: 50 + r * Math.cos(a), y: 50 + r * Math.sin(a) });
  }
  return pts;
}

export const SHAPE_LIBRARY: ShapeDef[] = [
  {
    key: 'square',
    label: 'Square',
    closed: true,
    build: () => [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ],
  },
  {
    key: 'rounded_rect',
    label: 'Card',
    closed: true,
    build: () => roundedRectPoly(100, 70, 14),
  },
  {
    key: 'circle',
    label: 'Circle',
    closed: true,
    build: () => regularPoly(50, 50, 50, 56, 0),
  },
  {
    key: 'hexagon',
    label: 'Hexagon',
    closed: true,
    build: () => regularPoly(50, 50, 50, 6, -30),
  },
  {
    key: 'star',
    label: 'Star',
    closed: true,
    build: () => starPoly(50, 50, 50, 21, 5),
  },
  {
    key: 'heart',
    label: 'Heart',
    closed: true,
    build: heartPoly,
  },
  {
    key: 'tag',
    label: 'Gift Tag',
    closed: true,
    build: labelTagPoly,
  },
  {
    key: 'badge',
    label: 'Badge',
    closed: true,
    build: scallopedBadgePoly,
  },
  {
    key: 'line',
    label: 'Fold Line',
    closed: false,
    build: () => [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  },
];

export function createShapeItem(
  shapeKey: string,
  bedCenterX: number,
  bedCenterY: number,
  operation: OperationType = 'cut',
  targetSizeMm = 50
): CanvasItem {
  const def = SHAPE_LIBRARY.find((s) => s.key === shapeKey) || SHAPE_LIBRARY[0];
  const raw = def.build();
  const bb = bboxOf(raw);
  const w0 = Math.max(1, bb.x1 - bb.x0);
  const h0 = Math.max(1, bb.y1 - bb.y0);
  const normPts = raw.map((p) => ({ x: p.x - bb.x0, y: p.y - bb.y0 }));

  const isLine = !def.closed;
  const width = isLine ? targetSizeMm : targetSizeMm;
  const height = isLine ? 1 : targetSizeMm * (h0 / w0);

  return {
    id: nextItemId('shp'),
    name: def.label,
    kind: 'shape',
    operation: isLine ? 'score' : operation,
    visible: true,
    locked: false,
    unitW: w0,
    unitH: isLine ? 1 : h0,
    x: bedCenterX - width / 2,
    y: bedCenterY - height / 2,
    width,
    height,
    rotation: 0,
    mirrorX: false,
    mirrorY: false,
    shapes: [
      {
        contours: [{ pts: normPts, closed: def.closed }],
        evenOdd: false,
        fill: def.closed ? 1 : 0,
        lum: 0,
        stroke: true,
      },
    ],
    fillStyle: 'outline',
    hatchAngle: 45,
    hatchSpacing: 1.2,
    hatchCross: false,
    meta: { shapeKey: def.key },
  };
}

/**
 * Cricut-style "Offset / Add Cut Border":
 * Computes a smooth outward rounded hull around a target layer (in world mm)
 * and creates a new Cut layer perfectly aligned behind it.
 */
export function createStickerBorderItem(source: CanvasItem, offsetMm = 4.0): CanvasItem | null {
  const xf = makeItemTransformer(source);
  const allWorldPts: Pt[] = [];
  for (const s of source.shapes) {
    if (s.fill === 2) continue;
    for (const c of s.contours) {
      for (const p of c.pts) {
        allWorldPts.push(xf(p));
      }
    }
  }
  if (allWorldPts.length === 0) return null;
  const hull = computeStickerBorderHull(allWorldPts, offsetMm, 8);
  if (hull.length < 4) return null;
  // Remove closing duplicate for contour storage (closed: true)
  const openLoop = hull.slice(0, -1);
  const bb = bboxOf(openLoop);
  const w = Math.max(1, bb.x1 - bb.x0);
  const h = Math.max(1, bb.y1 - bb.y0);
  const localPts = openLoop.map((p) => ({ x: p.x - bb.x0, y: p.y - bb.y0 }));

  return {
    id: nextItemId('off'),
    name: `Cut Border (${offsetMm.toFixed(1)}mm)`,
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
    shapes: [
      {
        contours: [{ pts: localPts, closed: true }],
        evenOdd: false,
        fill: 0,
        lum: 0,
        stroke: true,
      },
    ],
    fillStyle: 'outline',
    hatchAngle: 45,
    hatchSpacing: 1.2,
    hatchCross: false,
    meta: { sourceItemId: source.id, offsetMm },
  };
}

// ---------- Starter Craft Templates ----------

/** Default rich starter project: Draw + Cut Vinyl Sticker Badge centered on the 200x200 mat */
export function createStarterStickerProject(bedCenterX: number, bedCenterY: number): CanvasItem[] {
  const outer = createShapeItem('rounded_rect', bedCenterX, bedCenterY, 'cut', 124);
  outer.name = 'Outer Badge Border';
  outer.height = 60;
  outer.y = bedCenterY - 30;

  const innerFrame = createShapeItem('rounded_rect', bedCenterX, bedCenterY, 'draw', 114);
  innerFrame.name = 'Inner Accent Frame';
  innerFrame.height = 50;
  innerFrame.y = bedCenterY - 25;

  const title = createTextItem('X2D CRAFT', bedCenterX, bedCenterY - 6, 'draw', 10.5, 1.35);
  const sub = createTextItem('SVG TO G-CODE', bedCenterX, bedCenterY + 10.5, 'draw', 6.4, 1.35);

  const items: CanvasItem[] = [outer, innerFrame];
  if (title) {
    title.name = 'Headline: X2D CRAFT';
    items.push(title);
  }
  if (sub) {
    sub.name = 'Subtitle: SVG TO G-CODE';
    items.push(sub);
  }
  return items;
}

/** Precision X2D Drag-Knife Calibration Test: 20×20mm square + inner 12mm circle + 10×10mm corner check */
export function createCalibrationTestProject(bedCenterX: number, bedCenterY: number): CanvasItem[] {
  const sq20 = createShapeItem('square', bedCenterX - 18, bedCenterY, 'cut', 20);
  sq20.name = 'Test Square (20×20 mm)';

  const circ12 = createShapeItem('circle', bedCenterX - 18, bedCenterY, 'cut', 12);
  circ12.name = 'Inner Circle (12 mm)';

  const tri = createShapeItem('star', bedCenterX + 16, bedCenterY, 'cut', 22);
  tri.name = 'Corner Swivel Star (22 mm)';

  const label = createTextItem('Z-TEST 20MM', bedCenterX, bedCenterY - 22, 'draw', 6.5, 1.3);

  const out = [sq20, circ12, tri];
  if (label) {
    label.name = 'Test Label';
    out.push(label);
  }
  return out;
}

/** Folded A6 Greeting Card: outer Cut perimeter + center Score fold line + Pen greeting text */
export function createGreetingCardProject(bedCenterX: number, bedCenterY: number): CanvasItem[] {
  const card = createShapeItem('square', bedCenterX, bedCenterY, 'cut', 148);
  card.name = 'Card Cut Perimeter (148×105)';
  card.height = 105;
  card.y = bedCenterY - 52.5;

  const fold = createShapeItem('line', bedCenterX, bedCenterY, 'score', 105);
  fold.name = 'Center Fold Score Line';
  fold.rotation = 90;

  const badge = createShapeItem('badge', bedCenterX + 37, bedCenterY - 12, 'draw', 38);
  badge.name = 'Front Cover Crest';
  badge.fillStyle = 'hatch';
  badge.hatchSpacing = 1.6;
  badge.hatchAngle = 45;

  const msg = createTextItem('HELLO', bedCenterX + 37, bedCenterY + 24, 'draw', 9.5, 1.4);

  const items: CanvasItem[] = [card, fold, badge];
  if (msg) {
    msg.name = 'Front Greeting';
    items.push(msg);
  }
  return items;
}



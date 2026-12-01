import type { Pt } from '../../types/studio';

export type LengthUnit = 'mm' | 'in';
export type PreviewBg = 'checker' | 'white' | 'dark';
export type PaperSizeId = 'letter' | 'a4' | 'x2d';
export type ArrangementMode = 'nest' | 'grid';
export type RotationStep = 0 | 180 | 90 | 45 | 15;
export type OrientationMode = 'auto' | 'portrait' | 'landscape';
export type SheetDpi = 300 | 600;

export interface PaperSpec {
  id: PaperSizeId;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const PAPER_SPECS: Record<PaperSizeId, PaperSpec> = {
  letter: { id: 'letter', label: 'Letter (8.5 × 11 in)', widthMm: 215.9, heightMm: 279.4 },
  a4: { id: 'a4', label: 'A4 (210 × 297 mm)', widthMm: 210, heightMm: 297 },
  x2d: { id: 'x2d', label: 'X2D Mat (200 × 200 mm)', widthMm: 200, heightMm: 200 },
};

export interface StickerSource {
  id: string;
  name: string;
  /** Original decoded RGBA pixels */
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Thumbnail data URL for sidebar list */
  thumbUrl: string;
  /** Finished cut height in mm */
  heightMm: number;
  /** null = 'Fill' (auto-fill sheet), or positive integer exact copies */
  copies: number | null;
}

export interface StickerProcessOptions {
  /** Finished cut height in mm (applied to active sticker) */
  heightMm: number;
  /** Bleed extending outside the cut line in mm */
  bleedMm: number;
  /** Merge nearby disconnected artwork parts */
  mergeNearby: boolean;
  /** Radius in mm for morphological closing (closes gaps up to 2x this) */
  mergeRadiusMm: number;
  /** Cut line inset into artwork edge in mm */
  cutInsetMm: number;
  /** Contour smoothing amount in source pixels (2..6) */
  smoothPx: number;
  /** Fill interior holes so they aren't cut out */
  fillHoles: boolean;
  /** Extend bleed color inward into holes when fillHoles is false */
  bleedInsideHoles: boolean;
  /** Alpha threshold 1..255 */
  alphaThreshold: number;
  /** Edge erosion in pixels 0..6 to strip semi-transparent fringe */
  erodePx: number;
}

export interface ProcessedSticker {
  id: string;
  name: string;
  /** Output canvas dimensions in pixels (includes bleed padding) */
  outWidth: number;
  outHeight: number;
  /** Output RGBA with color bleed extended */
  bleedRgba: Uint8ClampedArray;
  /** Original artwork placed at same padded coordinates (for Original Only toggle) */
  origRgba: Uint8ClampedArray;
  /** Binary bleed mask (1 inside printed bleed area) for fast nesting */
  bleedMask: Uint8Array;
  /** Cut paths in local mm coordinates relative to top-left of padded bleed image (0..totalWidthMm, 0..totalHeightMm) */
  cutContoursMm: Pt[][];
  /** Finished cut sticker bounding box in mm */
  stickerWidthMm: number;
  stickerHeightMm: number;
  /** Full bounding box including bleed in mm */
  totalWidthMm: number;
  totalHeightMm: number;
  /** Effective print DPI */
  dpi: number;
  /** Pixel-to-mm scale (mm per pixel) */
  mmPerPx: number;
  /** Bleed in pixels */
  bleedPx: number;
  /** Offset in pixels from padded image origin to cropped artwork origin */
  padPx: number;
}

export interface SheetSettings {
  paper: PaperSizeId;
  arrangement: ArrangementMode;
  rotationStep: RotationStep;
  orientation: OrientationMode;
  marginMm: number;
  gapMm: number;
  sheetDpi: SheetDpi;
  includePageOutline: boolean;
  trimCricutHeight: boolean;
  /** Optional override for custom mat / sheet sizes in Plotter Studio */
  customPageWidthMm?: number;
  customPageHeightMm?: number;
}

export interface PlacedSticker {
  stickerId: string;
  /** Center X on page in mm */
  cxMm: number;
  /** Center Y on page in mm */
  cyMm: number;
  /** Rotation in degrees clockwise */
  rotationDeg: number;
}

export interface SheetLayoutResult {
  pageWidthMm: number;
  pageHeightMm: number;
  orientationUsed: 'portrait' | 'landscape';
  placements: PlacedSticker[];
  rotatedCount: number;
  /** Comparison count for plain grid in best orientation */
  gridCapacity: number;
}

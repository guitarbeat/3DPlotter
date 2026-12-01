import vtracer from '@visioncortex/vtracer';
import type { Options as VTracerOptions } from '@visioncortex/vtracer';

export type TracePresetId = 'logo_bw' | 'adaptive_scan' | 'color_sticker';

export interface ServerTraceRequestOptions {
  tracePreset?: TracePresetId;
  hierarchical?: 'cutout' | 'stacked';
  mode?: 'spline' | 'polygon';
  binaryThreshold?: number;
  filterSpeckle?: number;
  cornerThreshold?: number;
  simplify?: number;
  maxColors?: number;
  stripBackground?: boolean;
}

export interface ServerTraceResult {
  svg: string;
  pathCount: number;
  strippedBackground: boolean;
}

export const MAX_TRACE_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB hard cap

/** Verifies magic bytes for PNG, JPEG, GIF, BMP, or WebP before decoding. */
export function isSupportedImageBuffer(buf: Uint8Array): boolean {
  if (buf.length < 12) return false;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // GIF: GIF87a / GIF89a
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // BMP: BM
  if (buf[0] === 0x42 && buf[1] === 0x4d) return true;
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return true;
  }
  return false;
}

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function hexLuminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * Strips full-canvas light/white background <path> elements emitted by vtracer
 * so drag-knife cutting doesn't accidentally cut the outer rectangular image border.
 */
export function stripFullFrameBackground(svg: string): { svg: string; stripped: boolean } {
  const dimMatch = /<svg[^>]*\bwidth="(\d+(?:\.\d+)?)"[^>]*\bheight="(\d+(?:\.\d+)?)"/i.exec(svg);
  if (!dimMatch) return { svg, stripped: false };
  const svgW = parseFloat(dimMatch[1]);
  const svgH = parseFloat(dimMatch[2]);
  if (!(svgW > 2 && svgH > 2)) return { svg, stripped: false };

  let stripped = false;
  // Match simple full-frame white/near-white background paths (typically first path at translate(0,0))
  const cleaned = svg.replace(/<path\b[^>]*\/>/gi, (tag) => {
    if (stripped) return tag;
    const fillMatch = /\bfill="(#[0-9a-f]{6})"/i.exec(tag);
    if (!fillMatch || hexLuminance(fillMatch[1]) < 0.92) return tag;

    const dMatch = /\bd="([^"]+)"/i.exec(tag);
    if (!dMatch) return tag;
    const d = dMatch[1];

    // Check if path starts at (0,0) and spans nearly full svgW and svgH with minimal segments
    const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    if (nums.length >= 6 && nums.length <= 24) {
      const hasFullW = nums.some((n) => Math.abs(Math.abs(n) - svgW) <= 2.5);
      const hasFullH = nums.some((n) => Math.abs(Math.abs(n) - svgH) <= 2.5);
      if (hasFullW && hasFullH) {
        stripped = true;
        return '';
      }
    }
    return tag;
  });

  return { svg: cleaned, stripped };
}

/** Sanitizes options and vectorizes a validated image buffer via @visioncortex/vtracer. */
export function traceImageBufferToSvg(
  buffer: Uint8Array,
  rawOpts: ServerTraceRequestOptions = {}
): ServerTraceResult {
  if (buffer.length === 0 || buffer.length > MAX_TRACE_IMAGE_BYTES) {
    throw new Error('Image exceeds the 8 MB upload limit or is empty.');
  }
  if (!isSupportedImageBuffer(buffer)) {
    throw new Error('Unsupported image format. Please upload PNG, JPEG, WebP, GIF, or BMP.');
  }

  const preset: TracePresetId =
    rawOpts.tracePreset === 'adaptive_scan' || rawOpts.tracePreset === 'color_sticker'
      ? rawOpts.tracePreset
      : 'logo_bw';

  const mode: 'spline' | 'polygon' = rawOpts.mode === 'polygon' ? 'polygon' : 'spline';
  const hierarchical: 'cutout' | 'stacked' =
    rawOpts.hierarchical === 'stacked' ? 'stacked' : 'cutout';

  const opts: VTracerOptions = {
    mode,
    hierarchical,
    filterSpeckle: Math.round(clampNum(rawOpts.filterSpeckle, 4, 0, 64)),
    cornerThreshold: Math.round(clampNum(rawOpts.cornerThreshold, 60, 15, 120)),
    pathPrecision: 3,
    simplify: clampNum(rawOpts.simplify, 1.2, 0, 4),
    optimize: 1,
  };

  if (preset === 'logo_bw') {
    opts.clustering = 'bw';
    opts.binaryThreshold = Math.round(clampNum(rawOpts.binaryThreshold, 145, 10, 245));
    opts.adaptive = false;
  } else if (preset === 'adaptive_scan') {
    opts.clustering = 'bw';
    opts.adaptive = true;
    opts.adaptiveT = 15;
  } else {
    opts.clustering = 'color-cluster';
    opts.maxColors = Math.round(clampNum(rawOpts.maxColors, 6, 2, 16));
    opts.colorPrecision = 5;
    opts.layerDifference = 20;
  }

  let svg = vtracer.convertBuffer(buffer, opts);

  // Defensive strip of any unexpected script tags (vtracer only emits pure <svg>/<path>)
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');

  let strippedBackground = false;
  if (rawOpts.stripBackground !== false) {
    const res = stripFullFrameBackground(svg);
    svg = res.svg;
    strippedBackground = res.stripped;
  }

  const pathCount = (svg.match(/<path\b/gi) ?? []).length;
  return { svg, pathCount, strippedBackground };
}

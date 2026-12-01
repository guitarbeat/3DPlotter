import type { CanvasItem, Pt } from '../types/studio';

export const JOIN_TOL = 0.02;
const MIN_MITER_DEN = 2.0 / 9.0;

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function dist(a: Pt, b: Pt): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function polyLength(pts: Pt[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    s += dist(pts[i - 1], pts[i]);
  }
  return s;
}

export function isClosedPath(pts: Pt[], eps = 1e-4): boolean {
  return pts.length >= 4 && dist(pts[0], pts[pts.length - 1]) < eps;
}

export function polyArea(pts: Pt[]): number {
  let a = 0;
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    a += pts[i].x * pts[i + 1].y - pts[i + 1].x * pts[i].y;
  }
  return a / 2;
}

export function bboxOf(pts: Pt[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

export function pointInPoly(pt: Pt, poly: Pt[]): boolean {
  let inside = false;
  const n = poly.length;
  if (n < 3) return false;
  const limit = dist(poly[0], poly[n - 1]) < 1e-6 ? n - 1 : n;
  for (let i = 0, j = limit - 1; i < limit; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (
      (a.y > pt.y) !== (b.y > pt.y) &&
      pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInShape(polys: Pt[][], evenOdd: boolean, x: number, y: number): boolean {
  let wind = 0;
  let cross = 0;
  for (let k = 0; k < polys.length; k++) {
    const p = polys[k];
    const n = p.length;
    if (n < 3) continue;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = p[i].y;
      const yj = p[j].y;
      if ((yi > y) !== (yj > y)) {
        const xi = p[i].x + ((y - yi) * (p[j].x - p[i].x)) / (yj - yi);
        if (xi > x) {
          cross++;
          wind += yj > yi ? 1 : -1;
        }
      }
    }
  }
  return evenOdd ? (cross & 1) === 1 : wind !== 0;
}

/** Iterative Douglas-Peucker polyline simplification */
export function simplifyPath(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3 || eps <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    let maxD = 0;
    let maxI = -1;
    const ax = pts[a].x;
    const ay = pts[a].y;
    const dx = pts[b].x - ax;
    const dy = pts[b].y - ay;
    const l2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i].x;
      const py = pts[i].y;
      let d: number;
      if (l2 === 0) {
        d = Math.hypot(px - ax, py - ay);
      } else {
        const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
        d = Math.hypot(ax + t * dx - px, ay + t * dy - py);
      }
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxD > eps && maxI > 0) {
      keep[maxI] = 1;
      stack.push([a, maxI], [maxI, b]);
    }
  }
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

/** Liang-Barsky segment clipping against axis-aligned rectangle */
function clipSeg(
  a: Pt,
  b: Pt,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { pa: Pt; pb: Pt; startKept: boolean; endKept: boolean } | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const P = [-dx, dx, -dy, dy];
  const Q = [a.x - x0, x1 - a.x, a.y - y0, y1 - a.y];
  for (let i = 0; i < 4; i++) {
    if (P[i] === 0) {
      if (Q[i] < 0) return null;
    } else {
      const t = Q[i] / P[i];
      if (P[i] < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return {
    pa: { x: a.x + t0 * dx, y: a.y + t0 * dy },
    pb: { x: a.x + t1 * dx, y: a.y + t1 * dy },
    startKept: t0 === 0,
    endKept: t1 === 1,
  };
}

export function clipPolylineRect(
  pts: Pt[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  out: Pt[][]
): void {
  let cur: Pt[] | null = null;
  for (let i = 1; i < pts.length; i++) {
    const c = clipSeg(pts[i - 1], pts[i], x0, y0, x1, y1);
    if (!c) {
      if (cur && cur.length >= 2) out.push(cur);
      cur = null;
      continue;
    }
    if (!cur) {
      cur = [c.pa];
    } else if (!c.startKept) {
      if (cur.length >= 2) out.push(cur);
      cur = [c.pa];
    }
    cur.push(c.pb);
    if (!c.endKept) {
      if (cur.length >= 2) out.push(cur);
      cur = null;
    }
  }
  if (cur && cur.length >= 2) out.push(cur);
}

export function dedupePts(src: Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < src.length; i++) {
    const q = src[i];
    if (out.length === 0 || dist(out[out.length - 1], q) > 1e-6) {
      out.push(q);
    }
  }
  if (closed && out.length > 1 && dist(out[0], out[out.length - 1]) <= 1e-6) {
    out.pop();
  }
  return out;
}

/** Lateral polyline offset. sgn = +1 left of travel direction, -1 right */
export function offsetPolyline(src: Pt[], closed: boolean, d: number, sgn: number): Pt[] {
  const p = dedupePts(src, closed);
  const n = p.length;
  if (n < 2) return src;
  const ne = closed ? n : n - 1;
  const nx = new Float64Array(ne);
  const ny = new Float64Array(ne);
  for (let i = 0; i < ne; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    nx[i] = sgn * (-dy / len);
    ny[i] = sgn * (dx / len);
  }
  const out: Pt[] = new Array(n);
  for (let j = 0; j < n; j++) {
    const e0 = closed ? (j - 1 + n) % n : j - 1;
    const e1 = j;
    const h0 = closed ? true : e0 >= 0;
    const h1 = closed ? true : e1 < ne;
    let ox: number;
    let oy: number;
    if (h0 && h1) {
      const mx = nx[e0] + nx[e1];
      const my = ny[e0] + ny[e1];
      const den = 1.0 + nx[e0] * nx[e1] + ny[e0] * ny[e1];
      if (den >= MIN_MITER_DEN) {
        ox = mx / den;
        oy = my / den;
      } else {
        const ml = Math.hypot(mx, my);
        if (ml < 1e-9) {
          ox = nx[e0];
          oy = ny[e0];
        } else {
          ox = mx / ml;
          oy = my / ml;
        }
      }
    } else if (h0) {
      ox = nx[e0];
      oy = ny[e0];
    } else {
      ox = nx[e1];
      oy = ny[e1];
    }
    out[j] = { x: p[j].x + d * ox, y: p[j].y + d * oy };
  }
  return out;
}

/** Offset all contours of a filled shape: d > 0 expands outward, d < 0 shrinks inward */
export function offsetShapePolys(polys: Pt[][], evenOdd: boolean, d: number): Pt[][] {
  const res: Pt[][] = [];
  for (let k = 0; k < polys.length; k++) {
    const src = polys[k];
    const p = dedupePts(src, true);
    const n = p.length;
    if (n < 3) {
      res.push(src);
      continue;
    }
    let best = 0;
    let bl = -1;
    for (let i = 0; i < n; i++) {
      const l = dist(p[i], p[(i + 1) % n]);
      if (l > bl) {
        bl = l;
        best = i;
      }
    }
    const a = p[best];
    const b = p[(best + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenE = Math.hypot(dx, dy) || 1;
    const lx = -dy / lenE;
    const ly = dx / lenE;
    const tx = 0.5 * (a.x + b.x) + lx * 0.02;
    const ty = 0.5 * (a.y + b.y) + ly * 0.02;
    const leftInside = pointInShape(polys, evenOdd, tx, ty);
    const sgn = leftInside ? -1 : 1;
    res.push(offsetPolyline(p, true, d, sgn));
  }
  return res;
}

/**
 * Generates a clean Cricut-style outward die-cut sticker border around a set of points.
 * Uses Andrew's monotone-chain convex hull + smooth rounded Minkowski dilation by `padMm`.
 * Guarantees a single continuous, self-intersection-free cut contour even for multi-word text!
 */
export function computeStickerBorderHull(points: Pt[], padMm: number, arcStepsPerCorner = 8): Pt[] {
  if (points.length === 0) return [];
  const pad = Math.max(0.5, padMm);
  const pts = points.slice().sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));

  // Dedupe
  const uniq: Pt[] = [];
  for (const p of pts) {
    const last = uniq[uniq.length - 1];
    if (!last || Math.abs(p.x - last.x) > 1e-6 || Math.abs(p.y - last.y) > 1e-6) {
      uniq.push(p);
    }
  }

  // Degenerate single point -> circle
  if (uniq.length === 1) {
    const c = uniq[0];
    const ring: Pt[] = [];
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      ring.push({ x: c.x + pad * Math.cos(a), y: c.y + pad * Math.sin(a) });
    }
    return ring;
  }

  // Monotone chain convex hull (CCW)
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);

  if (hull.length === 2) {
    // Capsule around a line segment
    const [a, b] = hull;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const out: Pt[] = [];
    for (let i = 0; i <= arcStepsPerCorner * 2; i++) {
      const t = ang + Math.PI / 2 + (i / (arcStepsPerCorner * 2)) * Math.PI;
      out.push({ x: a.x + pad * Math.cos(t), y: a.y + pad * Math.sin(t) });
    }
    for (let i = 0; i <= arcStepsPerCorner * 2; i++) {
      const t = ang - Math.PI / 2 + (i / (arcStepsPerCorner * 2)) * Math.PI;
      out.push({ x: b.x + pad * Math.cos(t), y: b.y + pad * Math.sin(t) });
    }
    out.push({ ...out[0] });
    return out;
  }

  // Exact Minkowski sum of CCW convex polygon with disk of radius `pad`
  const n = hull.length;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const prev = hull[(i - 1 + n) % n];
    const curr = hull[i];
    const next = hull[(i + 1) % n];
    // Outward normals for CCW polygon: right-hand normal of edge (dx, dy) is (dy, -dx)
    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const l1 = Math.hypot(e1x, e1y) || 1;
    const n1x = e1y / l1;
    const n1y = -e1x / l1;

    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const l2 = Math.hypot(e2x, e2y) || 1;
    const n2x = e2y / l2;
    const n2y = -e2x / l2;

    const a1 = Math.atan2(n1y, n1x);
    let a2 = Math.atan2(n2y, n2x);
    let da = a2 - a1;
    while (da < 0) da += Math.PI * 2;
    while (da > Math.PI * 2) da -= Math.PI * 2;

    const steps = Math.max(2, Math.ceil((da / (Math.PI / 2)) * arcStepsPerCorner));
    for (let s = 0; s <= steps; s++) {
      const ang = a1 + (da * s) / steps;
      out.push({ x: curr.x + pad * Math.cos(ang), y: curr.y + pad * Math.sin(ang) });
    }
  }
  if (out.length > 0) out.push({ ...out[0] });
  return out;
}

/** Catmull-Rom spline smoothing for handwriting / smooth font curves */
export function catmullRomSmooth(pts: Pt[], segsPerSpan = 6): Pt[] {
  if (pts.length < 3) return pts.slice();
  const n = pts.length;
  const out: Pt[] = [pts[0]];
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    for (let t = 1; t <= segsPerSpan; t++) {
      const s = t / segsPerSpan;
      const s2 = s * s;
      const s3 = s2 * s;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * s +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * s2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * s3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * s +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * s2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * s3);
      out.push({ x, y });
    }
  }
  return out;
}

/** Canvas item transformation helpers (Canvas coords: X right 0..bedX, Y down 0..bedY where y=0 is back of bed) */
export function itemCenter(item: Pick<CanvasItem, 'x' | 'y' | 'width' | 'height'>): Pt {
  return { x: item.x + item.width / 2, y: item.y + item.height / 2 };
}

export function makeItemTransformer(
  item: Pick<CanvasItem, 'x' | 'y' | 'width' | 'height' | 'unitW' | 'unitH' | 'rotation' | 'mirrorX' | 'mirrorY'>
): (p: Pt) => Pt {
  const sx = item.width / (item.unitW || 1e-6);
  const sy = item.height / (item.unitH || 1e-6);
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  const hw = item.width / 2;
  const hh = item.height / 2;
  const rad = (item.rotation * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  const mx = item.mirrorX ? -1 : 1;
  const my = item.mirrorY ? -1 : 1;

  return (p: Pt): Pt => {
    const dx = (p.x * sx - hw) * mx;
    const dy = (p.y * sy - hh) * my;
    return {
      x: cx + dx * cosR - dy * sinR,
      y: cy + dx * sinR + dy * cosR,
    };
  };
}

export function transformItemLocalToWorld(
  item: Pick<CanvasItem, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  localMm: Pt
): Pt {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  const dx = localMm.x - item.width / 2;
  const dy = localMm.y - item.height / 2;
  const rad = (item.rotation * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  return {
    x: cx + dx * cosR - dy * sinR,
    y: cy + dx * sinR + dy * cosR,
  };
}

export function worldToItemLocal(
  item: Pick<CanvasItem, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  worldPt: Pt
): Pt {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  const rad = (-item.rotation * Math.PI) / 180;
  const dx = worldPt.x - cx;
  const dy = worldPt.y - cy;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  return {
    x: dx * cosR - dy * sinR + item.width / 2,
    y: dx * sinR + dy * cosR + item.height / 2,
  };
}

export function hitTestItem(
  item: Pick<CanvasItem, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  worldPt: Pt,
  padMm = 0
): boolean {
  const lp = worldToItemLocal(item, worldPt);
  return (
    lp.x >= -padMm &&
    lp.x <= item.width + padMm &&
    lp.y >= -padMm &&
    lp.y <= item.height + padMm
  );
}

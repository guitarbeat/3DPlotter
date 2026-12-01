import type { DragKnifeConfig, Pt } from '../types/studio';
import { bboxOf, dist, isClosedPath, pointInPoly, polyArea } from './geometry';

/**
 * Nearest-neighbor path ordering with bidirectional reversal followed by a fast
 * bounded 2-opt + single-path flip refinement pass (reducing air travel moves).
 */
export function orderPathsNearest(paths: Pt[][], start: Pt): Pt[][] {
  const n = paths.length;
  if (n === 0) return [];

  // For very dense plots (e.g., full-script micro-text), avoid O(N^2) nearest-neighbor
  // and keep spatial/reading order with O(N) bidirectional endpoint flipping.
  if (n > 2500) {
    const out: Pt[][] = new Array(n);
    let cx = start.x;
    let cy = start.y;
    for (let i = 0; i < n; i++) {
      const p = paths[i];
      const dxs = p[0].x - cx;
      const dys = p[0].y - cy;
      const dxe = p[p.length - 1].x - cx;
      const dye = p[p.length - 1].y - cy;
      if (dxe * dxe + dye * dye < dxs * dxs + dys * dys) {
        const rev = p.slice().reverse();
        out[i] = rev;
        cx = rev[rev.length - 1].x;
        cy = rev[rev.length - 1].y;
      } else {
        out[i] = p;
        cx = p[p.length - 1].x;
        cy = p[p.length - 1].y;
      }
    }
    return out;
  }

  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  const ex = new Float64Array(n);
  const ey = new Float64Array(n);
  const idx = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const p = paths[i];
    sx[i] = p[0].x;
    sy[i] = p[0].y;
    ex[i] = p[p.length - 1].x;
    ey[i] = p[p.length - 1].y;
    idx[i] = i;
  }
  const out: Pt[][] = [];
  let remaining = n;
  let cx = start.x;
  let cy = start.y;
  while (remaining > 0) {
    let best = 0;
    let bestD2 = Infinity;
    let bestRev = false;
    for (let j = 0; j < remaining; j++) {
      const q = idx[j];
      const dxs = sx[q] - cx;
      const dys = sy[q] - cy;
      const ds = dxs * dxs + dys * dys;
      const dxe = ex[q] - cx;
      const dye = ey[q] - cy;
      const de = dxe * dxe + dye * dye;
      if (ds < bestD2) {
        bestD2 = ds;
        best = j;
        bestRev = false;
      }
      if (de < bestD2) {
        bestD2 = de;
        best = j;
        bestRev = true;
      }
      if (bestD2 === 0) break;
    }
    const pi = idx[best];
    idx[best] = idx[remaining - 1];
    remaining--;
    let pth = paths[pi];
    if (bestRev) pth = pth.slice().reverse();
    out.push(pth);
    cx = pth[pth.length - 1].x;
    cy = pth[pth.length - 1].y;
  }

  // Bounded 2-opt refinement pass (keeps dense plots snappy while cutting travel ~15-30%)
  if (out.length >= 3 && out.length <= 450) {
    return refinePathOrder2Opt(out, start);
  }
  return out;
}

/**
 * 2-opt local search for open-chain toolpath ordering: reverses sub-chains
 * [i..j] (and each path within the reversed sub-chain) whenever air travel decreases.
 */
export function refinePathOrder2Opt(ordered: Pt[][], start: Pt, maxPasses = 4): Pt[][] {
  const n = ordered.length;
  if (n < 3) return ordered;

  // Represent each item by its endpoints + orientation flag to avoid repeated array copies
  const seq = ordered.map((pts) => ({ pts, rev: false }));
  const getS = (k: number): Pt => {
    const item = seq[k];
    return item.rev ? item.pts[item.pts.length - 1] : item.pts[0];
  };
  const getE = (k: number): Pt => {
    const item = seq[k];
    return item.rev ? item.pts[0] : item.pts[item.pts.length - 1];
  };

  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;

    // 1. Single-path direction flip check
    for (let i = 0; i < n; i++) {
      const prevEnd = i === 0 ? start : getE(i - 1);
      const s = getS(i);
      const e = getE(i);
      const nextStart = i + 1 < n ? getS(i + 1) : null;
      const curCost = dist(prevEnd, s) + (nextStart ? dist(e, nextStart) : 0);
      const flipCost = dist(prevEnd, e) + (nextStart ? dist(s, nextStart) : 0);
      if (flipCost + 1e-4 < curCost) {
        seq[i].rev = !seq[i].rev;
        improved = true;
      }
    }

    // 2. Classic 2-opt sub-sequence reversal (with path reversal to preserve continuity)
    for (let i = 0; i < n - 1; i++) {
      const prevEnd = i === 0 ? start : getE(i - 1);
      for (let j = i + 1; j < n; j++) {
        const nextStart = j + 1 < n ? getS(j + 1) : null;
        const curCost = dist(prevEnd, getS(i)) + (nextStart ? dist(getE(j), nextStart) : 0);
        // When reversing [i..j] and flipping each path inside, new start is getE(j) and new end is getS(i)
        const newCost = dist(prevEnd, getE(j)) + (nextStart ? dist(getS(i), nextStart) : 0);
        if (newCost + 1e-4 < curCost) {
          let lo = i;
          let hi = j;
          while (lo <= hi) {
            if (lo === hi) {
              seq[lo].rev = !seq[lo].rev;
            } else {
              const tmp = seq[lo];
              seq[lo] = seq[hi];
              seq[hi] = tmp;
              seq[lo].rev = !seq[lo].rev;
              seq[hi].rev = !seq[hi].rev;
            }
            lo++;
            hi--;
          }
          improved = true;
        }
      }
    }

    if (!improved) break;
  }

  return seq.map((item) => (item.rev ? item.pts.slice().reverse() : item.pts));
}

/**
 * Rotates closed contours so cutting always starts at the midpoint of the longest
 * straight edge (never at a sharp corner), allowing clean drag-knife swivel lead-in.
 */
export function rotateCutStarts(paths: Pt[][]): Pt[][] {
  const out: Pt[][] = [];
  for (let k = 0; k < paths.length; k++) {
    const p = paths[k];
    if (!isClosedPath(p)) {
      out.push(p);
      continue;
    }
    const m = p.length - 1;
    let bi = 0;
    let bl = -1;
    for (let i = 0; i < m; i++) {
      const l = dist(p[i], p[i + 1]);
      if (l > bl) {
        bl = l;
        bi = i;
      }
    }
    const a = p[bi];
    const b = p[bi + 1];
    const mid: Pt = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const np: Pt[] = [mid];
    for (let q = 1; q <= m; q++) {
      np.push(p[(bi + q) % m]);
    }
    np.push({ x: mid.x, y: mid.y });
    out.push(np);
  }
  return out;
}

/**
 * Orders cut contours inside-out (deepest nesting depth first: letter counters / holes
 * cut before enclosing outer perimeter) so vinyl/cardstock pieces stay anchored during cuts.
 */
export function orderCutInsideOut(paths: Pt[][], start: Pt): Pt[][] {
  const n = paths.length;
  if (n === 0) return [];
  const depth = new Int32Array(n);
  let nClosed = 0;
  for (let i = 0; i < n; i++) {
    if (isClosedPath(paths[i])) nClosed++;
  }
  if (nClosed > 0 && nClosed <= 800) {
    const area = new Float64Array(n);
    const bb = new Array<{ x0: number; y0: number; x1: number; y1: number }>(n);
    for (let i = 0; i < n; i++) {
      area[i] = isClosedPath(paths[i]) ? Math.abs(polyArea(paths[i])) : 0;
      bb[i] = bboxOf(paths[i]);
    }
    for (let i = 0; i < n; i++) {
      const pt = paths[i][0];
      for (let j = 0; j < n; j++) {
        if (j === i || !isClosedPath(paths[j]) || area[j] <= area[i]) continue;
        if (pt.x < bb[j].x0 || pt.x > bb[j].x1 || pt.y < bb[j].y0 || pt.y > bb[j].y1) continue;
        if (pointInPoly(pt, paths[j])) depth[i]++;
      }
    }
  }
  let maxD = 0;
  for (let i = 0; i < n; i++) {
    if (depth[i] > maxD) maxD = depth[i];
  }
  const res: Pt[][] = [];
  let cur = start;
  for (let d = maxD; d >= 0; d--) {
    const grp: Pt[][] = [];
    for (let i = 0; i < n; i++) {
      if (depth[i] === d) grp.push(paths[i]);
    }
    if (grp.length === 0) continue;
    const ordered = orderPathsNearest(grp, cur);
    for (let i = 0; i < ordered.length; i++) res.push(ordered[i]);
    const lp = ordered[ordered.length - 1];
    cur = lp[lp.length - 1];
  }
  return res;
}

/**
 * Drag-knife swivel compensation:
 * Because the blade tip trails behind the swivel axis by `bladeOffset` (r):
 *  - On closed paths, adds a straight lead-in before the start midpoint and an overcut past it.
 *  - Shifts the toolhead axis forward by r along the cut direction.
 *  - At corners sharper than `cornerAngle`, inserts a small swivel arc of radius r around the vertex
 *    so the trailing blade pivots cleanly into the new edge without rounding or tearing vinyl.
 */
export function applyDragKnife(paths: Pt[][], cfg: DragKnifeConfig): Pt[][] {
  const r = cfg.bladeOffset || 0;
  if (!(r > 0.01)) return paths;
  const thr = ((cfg.cornerAngle > 0 ? cfg.cornerAngle : 25) * Math.PI) / 180;
  const over = Math.max(0, cfg.overcut || 0);
  const out: Pt[][] = [];

  for (let i = 0; i < paths.length; i++) {
    const src = paths[i];
    const closed = isClosedPath(src);
    const T: Pt[] = [];
    for (let q = 0; q < src.length; q++) {
      if (T.length === 0 || dist(T[T.length - 1], src[q]) > 1e-6) {
        T.push({ x: src[q].x, y: src[q].y });
      } else if (closed && q === src.length - 1) {
        T.push({ x: src[q].x, y: src[q].y });
      }
    }
    if (T.length < 2) {
      out.push(src);
      continue;
    }

    if (closed && T.length >= 4) {
      const S0 = T[0];
      const A = T[T.length - 2];
      const B = T[1];
      const el = dist(S0, B);
      if (el > 1e-6) {
        const ux = (B.x - S0.x) / el;
        const uy = (B.y - S0.y) / el;
        const lead = Math.min(Math.max(2 * r, 1.0), dist(A, S0) * 0.9);
        const ov = Math.min(over, el * 0.9);
        T.unshift({ x: S0.x - ux * lead, y: S0.y - uy * lead });
        if (ov > 0.01) {
          T.push({ x: S0.x + ux * ov, y: S0.y + uy * ov });
        }
      }
    }

    const n = T.length;
    const dirs: Pt[] = [];
    for (let k = 0; k < n - 1; k++) {
      const l = dist(T[k], T[k + 1]) || 1;
      dirs.push({ x: (T[k + 1].x - T[k].x) / l, y: (T[k + 1].y - T[k].y) / l });
    }

    const comp: Pt[] = [
      { x: T[0].x, y: T[0].y },
      { x: T[0].x + r * dirs[0].x, y: T[0].y + r * dirs[0].y },
    ];

    for (let k = 1; k < n - 1; k++) {
      const a = dirs[k - 1];
      const b = dirs[k];
      const cr = a.x * b.y - a.y * b.x;
      const dt = a.x * b.x + a.y * b.y;
      const ang = Math.atan2(Math.abs(cr), dt);
      if (ang > thr) {
        comp.push({ x: T[k].x + r * a.x, y: T[k].y + r * a.y });
        const th0 = Math.atan2(a.y, a.x);
        const dth = Math.atan2(cr, dt);
        const steps = Math.max(1, Math.ceil(Math.abs(dth) / ((20 * Math.PI) / 180)));
        for (let s = 1; s <= steps; s++) {
          const th = th0 + (dth * s) / steps;
          comp.push({ x: T[k].x + r * Math.cos(th), y: T[k].y + r * Math.sin(th) });
        }
      } else {
        const vx = a.x + b.x;
        const vy = a.y + b.y;
        const vl = Math.hypot(vx, vy) || 1;
        comp.push({ x: T[k].x + (r * vx) / vl, y: T[k].y + (r * vy) / vl });
      }
    }

    comp.push({
      x: T[n - 1].x + r * dirs[n - 2].x,
      y: T[n - 1].y + r * dirs[n - 2].y,
    });

    const deduped: Pt[] = [];
    for (let k = 0; k < comp.length; k++) {
      if (deduped.length === 0 || dist(deduped[deduped.length - 1], comp[k]) > 1e-6) {
        deduped.push(comp[k]);
      }
    }
    out.push(deduped);
  }
  return out;
}

/** Splits polylines into perforated dash segments for Score / Fold lines */
export function generateScoreDashes(paths: Pt[][], dashMm = 4.0, gapMm = 2.0): Pt[][] {
  if (dashMm <= 0 || gapMm <= 0) return paths;
  const out: Pt[][] = [];
  for (const poly of paths) {
    if (poly.length < 2) continue;
    let drawing = true;
    let remain = dashMm;
    let curSeg: Pt[] = [{ ...poly[0] }];
    for (let i = 1; i < poly.length; i++) {
      let a = poly[i - 1];
      const b = poly[i];
      let segLen = dist(a, b);
      while (segLen > 1e-6) {
        if (segLen <= remain) {
          if (drawing) curSeg.push({ ...b });
          remain -= segLen;
          segLen = 0;
        } else {
          const t = remain / segLen;
          const mid: Pt = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
          if (drawing) {
            curSeg.push(mid);
            if (curSeg.length >= 2) out.push(curSeg);
            curSeg = [];
          } else {
            curSeg = [mid];
          }
          a = mid;
          segLen -= remain;
          drawing = !drawing;
          remain = drawing ? dashMm : gapMm;
        }
      }
    }
    if (drawing && curSeg.length >= 2) out.push(curSeg);
  }
  return out;
}

import type { Pt } from '../../types/studio';
import { polyArea, simplifyPath } from '../geometry';

/**
 * Extract closed iso-contours from a binary mask using Marching Squares.
 * Returns arrays of closed pixel-space loops (first point === last point).
 */
export function extractMaskContours(mask: Uint8Array, w: number, h: number): Pt[][] {
  // Build directed half-edges on cell boundaries at iso = 0.5
  // Key each half-edge endpoint on a 2x integer grid to avoid float hashing drift
  const adj = new Map<number, number[]>();
  const keyOf = (gx: number, gy: number) => gy * (2 * w + 3) + gx;
  const stride = 2 * w + 3;

  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const k0 = keyOf(x0, y0);
    const k1 = keyOf(x1, y1);
    const list = adj.get(k0);
    if (list) list.push(k1);
    else adj.set(k0, [k1]);
  };

  // Sample pixel corners: cell (x, y) spans pixels (x,y), (x+1,y), (x+1,y+1), (x,y+1)
  // Edge midpoints in 2x grid coordinates:
  // top:    (2x+1, 2y)
  // right:  (2x+2, 2y+1)
  // bottom: (2x+1, 2y+2)
  // left:   (2x,   2y+1)
  for (let y = -1; y < h; y++) {
    for (let x = -1; x < w; x++) {
      const tl = x >= 0 && y >= 0 ? mask[y * w + x] : 0;
      const tr = x + 1 < w && y >= 0 ? mask[y * w + (x + 1)] : 0;
      const br = x + 1 < w && y + 1 < h ? mask[(y + 1) * w + (x + 1)] : 0;
      const bl = x >= 0 && y + 1 < h ? mask[(y + 1) * w + x] : 0;

      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (code === 0 || code === 15) continue;

      const gx = 2 * (x + 1);
      const gy = 2 * (y + 1);
      const topX = gx + 1;
      const topY = gy;
      const rightX = gx + 2;
      const rightY = gy + 1;
      const botX = gx + 1;
      const botY = gy + 2;
      const leftX = gx;
      const leftY = gy + 1;

      // Consistent CCW orientation around foreground (1)
      switch (code) {
        case 1: // bl
          addEdge(leftX, leftY, botX, botY);
          break;
        case 2: // br
          addEdge(botX, botY, rightX, rightY);
          break;
        case 3: // bl + br
          addEdge(leftX, leftY, rightX, rightY);
          break;
        case 4: // tr
          addEdge(rightX, rightY, topX, topY);
          break;
        case 5: // tr + bl (saddle)
          addEdge(leftX, leftY, topX, topY);
          addEdge(rightX, rightY, botX, botY);
          break;
        case 6: // tr + br
          addEdge(botX, botY, topX, topY);
          break;
        case 7: // tr + br + bl
          addEdge(leftX, leftY, topX, topY);
          break;
        case 8: // tl
          addEdge(topX, topY, leftX, leftY);
          break;
        case 9: // tl + bl
          addEdge(topX, topY, botX, botY);
          break;
        case 10: // tl + br (saddle)
          addEdge(topX, topY, rightX, rightY);
          addEdge(botX, botY, leftX, leftY);
          break;
        case 11: // tl + bl + br
          addEdge(topX, topY, rightX, rightY);
          break;
        case 12: // tl + tr
          addEdge(rightX, rightY, leftX, leftY);
          break;
        case 13: // tl + tr + bl
          addEdge(rightX, rightY, botX, botY);
          break;
        case 14: // tl + tr + br
          addEdge(botX, botY, leftX, leftY);
          break;
      }
    }
  }

  const loops: Pt[][] = [];

  for (const [startKey, startNexts] of adj.entries()) {
    while (startNexts.length > 0) {
      const loop: Pt[] = [];
      let cur = startKey;
      let guard = 0;
      const maxSteps = w * h * 4 + 16;

      while (guard++ < maxSteps) {
        const nextList = adj.get(cur);
        if (!nextList || nextList.length === 0) break;
        const nxt = nextList.pop()!;
        const gx = cur % stride;
        const gy = (cur - gx) / stride;
        // Convert 2x padded grid coords back to pixel coords (shifted by -0.5 to align with pixel centers)
        loop.push({ x: gx * 0.5 - 0.5, y: gy * 0.5 - 0.5 });
        cur = nxt;
        if (cur === startKey) {
          loop.push({ ...loop[0] });
          break;
        }
      }

      if (loop.length >= 5) {
        loops.push(loop);
      }
    }
  }

  return loops;
}

/**
 * Closed-loop Chaikin / Laplacian smoothing tailored to remove staircase jaggies
 * while keeping crisp sticker silhouettes.
 */
function smoothClosedLoop(pts: Pt[], iterations: number): Pt[] {
  if (pts.length < 5 || iterations <= 0) return pts;
  // Drop duplicate closing point for ring arithmetic
  let ring = pts.slice(0, -1);

  // Laplacian passes proportional to smoothPx
  for (let iter = 0; iter < iterations; iter++) {
    const n = ring.length;
    const next: Pt[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = ring[(i - 1 + n) % n];
      const curr = ring[i];
      const nxt = ring[(i + 1) % n];
      next[i] = {
        x: 0.25 * prev.x + 0.5 * curr.x + 0.25 * nxt.x,
        y: 0.25 * prev.y + 0.5 * curr.y + 0.25 * nxt.y,
      };
    }
    ring = next;
  }

  ring.push({ ...ring[0] });
  return ring;
}

/**
 * Trace clean cut contours from binary `cutMask`, smooth according to `smoothPx` (2..6),
 * simplify with shared Douglas-Peucker, filter tiny dust specks, and convert to mm.
 */
export function traceCutContoursMm(
  cutMask: Uint8Array,
  w: number,
  h: number,
  mmPerPx: number,
  smoothPx: number
): Pt[][] {
  const rawLoops = extractMaskContours(cutMask, w, h);
  const clampedSmooth = Math.max(1, Math.min(8, smoothPx));
  const smoothIters = Math.max(2, Math.round(clampedSmooth * 2.5));
  const simplifyEpsPx = Math.max(0.35, clampedSmooth * 0.22);
  const minAreaPx2 = 16; // discard tiny 4x4 px noise

  const result: Pt[][] = [];
  for (const loop of rawLoops) {
    const areaPx = Math.abs(polyArea(loop));
    if (areaPx < minAreaPx2) continue;

    const smoothed = smoothClosedLoop(loop, smoothIters);
    const simplified = simplifyPath(smoothed, simplifyEpsPx);
    if (simplified.length < 4) continue;

    const mmLoop = simplified.map((p) => ({
      x: p.x * mmPerPx,
      y: p.y * mmPerPx,
    }));
    // Ensure closed
    const first = mmLoop[0];
    const last = mmLoop[mmLoop.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) > 1e-4) {
      mmLoop.push({ ...first });
    }
    result.push(mmLoop);
  }

  // Sort largest area outer contours first, then smaller/hole contours
  result.sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)));
  return result;
}

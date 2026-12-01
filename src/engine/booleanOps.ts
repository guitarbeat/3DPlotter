import polygonClipping from 'polygon-clipping';
import type { CanvasItem, Contour, Pt, VectorShape } from '../types/studio';
import { nextItemId } from './fonts';
import { bboxOf, makeItemTransformer, polyArea, pointInPoly } from './geometry';

type Ring = [number, number][];
type Poly = Ring[];
type MultiPoly = Poly[];

/** Extracts world-space MultiPolygon geometry from closed shapes of a CanvasItem. */
function itemToMultiPolygon(item: CanvasItem): MultiPoly {
  const xf = makeItemTransformer(item);
  const rawRings: { pts: Pt[]; area: number }[] = [];

  for (const s of item.shapes) {
    if (s.fill === 2) continue;
    for (const c of s.contours) {
      if (!c.closed && s.fill !== 1) continue;
      if (c.pts.length < 3) continue;
      const wPts = c.pts.map((p) => xf(p));
      const area = Math.abs(polyArea(wPts));
      if (area < 0.05) continue;
      rawRings.push({ pts: wPts, area });
    }
  }

  if (rawRings.length === 0) return [];

  // Sort largest area first to associate inner holes with their enclosing outer ring
  rawRings.sort((a, b) => b.area - a.area);
  const polys: { outer: Pt[]; holes: Pt[][] }[] = [];

  for (const ring of rawRings) {
    let parentIdx = -1;
    for (let i = polys.length - 1; i >= 0; i--) {
      if (pointInPoly(ring.pts[0], polys[i].outer)) {
        parentIdx = i;
        break;
      }
    }
    if (parentIdx >= 0) {
      polys[parentIdx].holes.push(ring.pts);
    } else {
      polys.push({ outer: ring.pts, holes: [] });
    }
  }

  const toRing = (pts: Pt[]): Ring => {
    const r: Ring = pts.map((p) => [p.x, p.y]);
    const first = r[0];
    const last = r[r.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      r.push([first[0], first[1]]);
    }
    return r;
  };

  return polys.map((p) => [toRing(p.outer), ...p.holes.map(toRing)]);
}

/**
 * Performs exact polygon boolean operations (`union` / Weld or `difference` / Subtract)
 * between two closed CanvasItems in world mm coordinates, returning a single clean CanvasItem.
 */
export function booleanCombineItems(
  primary: CanvasItem,
  secondary: CanvasItem,
  op: 'union' | 'difference'
): CanvasItem | null {
  const polyA = itemToMultiPolygon(primary);
  const polyB = itemToMultiPolygon(secondary);
  if (polyA.length === 0 || polyB.length === 0) return null;

  let result: MultiPoly;
  try {
    result =
      op === 'union'
        ? (polygonClipping.union(polyA, polyB) as MultiPoly)
        : (polygonClipping.difference(polyA, polyB) as MultiPoly);
  } catch {
    return null;
  }

  if (!result || result.length === 0) return null;

  const allWorldPts: Pt[] = [];
  const contoursWorld: Pt[][] = [];

  for (const poly of result) {
    for (const ring of poly) {
      if (ring.length < 4) continue;
      // Drop duplicated closing vertex since Contour uses `closed: true`
      const open: Pt[] = [];
      for (let i = 0; i < ring.length - 1; i++) {
        const pt = { x: ring[i][0], y: ring[i][1] };
        open.push(pt);
        allWorldPts.push(pt);
      }
      if (open.length >= 3) {
        contoursWorld.push(open);
      }
    }
  }

  if (contoursWorld.length === 0 || allWorldPts.length === 0) return null;

  const bb = bboxOf(allWorldPts);
  const w = Math.max(1, bb.x1 - bb.x0);
  const h = Math.max(1, bb.y1 - bb.y0);

  const contours: Contour[] = contoursWorld.map((pts) => ({
    pts: pts.map((p) => ({ x: p.x - bb.x0, y: p.y - bb.y0 })),
    closed: true,
  }));

  const shape: VectorShape = {
    contours,
    evenOdd: true,
    fill: 1,
    lum: 0,
    stroke: true,
  };

  return {
    id: nextItemId(op === 'union' ? 'wld' : 'sub'),
    name: op === 'union' ? `Welded: ${primary.name.slice(0, 16)}` : `Cutout: ${primary.name.slice(0, 16)}`,
    kind: 'shape',
    operation: primary.operation,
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
    shapes: [shape],
    fillStyle: primary.fillStyle,
    hatchAngle: primary.hatchAngle,
    hatchSpacing: primary.hatchSpacing,
    hatchCross: primary.hatchCross,
  };
}

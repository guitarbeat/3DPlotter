import type { CanvasItem, MatConfig, Pt } from '../types/studio';
import { transformItemLocalToWorld } from './geometry';

export interface WorldBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

export interface SnapGuide {
  orientation: 'vertical' | 'horizontal';
  /** Guide coordinate in canvas mm (X for vertical, Y for horizontal) */
  pos: number;
  /** Start extent along the orthogonal axis (canvas mm) */
  from: number;
  /** End extent along the orthogonal axis (canvas mm) */
  to: number;
  source: 'mat' | 'margin' | 'item';
  label: string;
}

export interface SnapResult {
  x: number;
  y: number;
  snappedX: boolean;
  snappedY: boolean;
  guides: SnapGuide[];
}

/** Computes axis-aligned world-space bounding box of an item (accounting for rotation). */
export function getItemWorldBounds(item: CanvasItem): WorldBounds {
  const corners: Pt[] = [
    { x: 0, y: 0 },
    { x: item.width, y: 0 },
    { x: item.width, y: item.height },
    { x: 0, y: item.height },
  ].map((c) => transformItemLocalToWorld(item, c));

  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const p of corners) {
    if (p.x < left) left = p.x;
    if (p.x > right) right = p.x;
    if (p.y < top) top = p.y;
    if (p.y > bottom) bottom = p.y;
  }
  return {
    left,
    right,
    top,
    bottom,
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    width: right - left,
    height: bottom - top,
  };
}

interface AxisTarget {
  value: number;
  source: 'mat' | 'margin' | 'item';
  label: string;
  /** Orthogonal span [min, max] of the reference target */
  spanMin: number;
  spanMax: number;
  /** Lower number breaks ties in favor of mat center / mat edges */
  priority: number;
}

const MATCH_EPS = 0.02;

/**
 * Magnetically snaps a dragged item's left/center/right and top/center/bottom
 * against cutting mat boundaries, safe margin boundaries, mat centerlines,
 * and other visible items on the mat.
 */
export function computeSmartSnap(
  movingItem: CanvasItem,
  candidateX: number,
  candidateY: number,
  otherItems: CanvasItem[],
  mat: MatConfig,
  thresholdMm = 2.5
): SnapResult {
  if (thresholdMm <= 0) {
    return { x: candidateX, y: candidateY, snappedX: false, snappedY: false, guides: [] };
  }

  // Compute candidate world AABB (handles rotated items cleanly)
  const candItem: CanvasItem = { ...movingItem, x: candidateX, y: candidateY };
  const mb = getItemWorldBounds(candItem);

  // Cutting mat bounds in canvas coordinates (Y increases downward from back)
  const matLeft = mat.sheetX;
  const matRight = mat.sheetX + mat.sheetW;
  const matTop = mat.bedY - (mat.sheetY + mat.sheetH);
  const matBottom = mat.bedY - mat.sheetY;
  const matCx = (matLeft + matRight) / 2;
  const matCy = (matTop + matBottom) / 2;

  const vTargets: AxisTarget[] = [
    { value: matCx, source: 'mat', label: 'Mat Center', spanMin: matTop, spanMax: matBottom, priority: 0 },
    { value: matLeft, source: 'mat', label: 'Mat Edge', spanMin: matTop, spanMax: matBottom, priority: 1 },
    { value: matRight, source: 'mat', label: 'Mat Edge', spanMin: matTop, spanMax: matBottom, priority: 1 },
  ];

  const hTargets: AxisTarget[] = [
    { value: matCy, source: 'mat', label: 'Mat Center', spanMin: matLeft, spanMax: matRight, priority: 0 },
    { value: matTop, source: 'mat', label: 'Mat Edge', spanMin: matLeft, spanMax: matRight, priority: 1 },
    { value: matBottom, source: 'mat', label: 'Mat Edge', spanMin: matLeft, spanMax: matRight, priority: 1 },
  ];

  if (mat.margin > 0 && mat.sheetW > mat.margin * 2 && mat.sheetH > mat.margin * 2) {
    vTargets.push(
      {
        value: matLeft + mat.margin,
        source: 'margin',
        label: 'Safe Margin',
        spanMin: matTop + mat.margin,
        spanMax: matBottom - mat.margin,
        priority: 2,
      },
      {
        value: matRight - mat.margin,
        source: 'margin',
        label: 'Safe Margin',
        spanMin: matTop + mat.margin,
        spanMax: matBottom - mat.margin,
        priority: 2,
      }
    );
    hTargets.push(
      {
        value: matTop + mat.margin,
        source: 'margin',
        label: 'Safe Margin',
        spanMin: matLeft + mat.margin,
        spanMax: matRight - mat.margin,
        priority: 2,
      },
      {
        value: matBottom - mat.margin,
        source: 'margin',
        label: 'Safe Margin',
        spanMin: matLeft + mat.margin,
        spanMax: matRight - mat.margin,
        priority: 2,
      }
    );
  }

  for (const other of otherItems) {
    if (!other.visible || other.id === movingItem.id) continue;
    const ob = getItemWorldBounds(other);
    vTargets.push(
      { value: ob.cx, source: 'item', label: 'Center', spanMin: ob.top, spanMax: ob.bottom, priority: 3 },
      { value: ob.left, source: 'item', label: 'Edge', spanMin: ob.top, spanMax: ob.bottom, priority: 4 },
      { value: ob.right, source: 'item', label: 'Edge', spanMin: ob.top, spanMax: ob.bottom, priority: 4 }
    );
    hTargets.push(
      { value: ob.cy, source: 'item', label: 'Center', spanMin: ob.left, spanMax: ob.right, priority: 3 },
      { value: ob.top, source: 'item', label: 'Edge', spanMin: ob.left, spanMax: ob.right, priority: 4 },
      { value: ob.bottom, source: 'item', label: 'Edge', spanMin: ob.left, spanMax: ob.right, priority: 4 }
    );
  }

  // Find best horizontal translation delta (vertical guide lines)
  const movingXAnchors = [mb.left, mb.cx, mb.right];
  let bestDx = 0;
  let bestXDist = thresholdMm + 1e-6;
  let bestXPrio = Infinity;
  let snappedX = false;

  for (const anchor of movingXAnchors) {
    for (const t of vTargets) {
      const delta = t.value - anchor;
      const d = Math.abs(delta);
      if (d <= thresholdMm) {
        if (d < bestXDist - 0.05 || (Math.abs(d - bestXDist) <= 0.05 && t.priority < bestXPrio)) {
          bestXDist = d;
          bestDx = delta;
          bestXPrio = t.priority;
          snappedX = true;
        }
      }
    }
  }

  // Find best vertical translation delta (horizontal guide lines)
  const movingYAnchors = [mb.top, mb.cy, mb.bottom];
  let bestDy = 0;
  let bestYDist = thresholdMm + 1e-6;
  let bestYPrio = Infinity;
  let snappedY = false;

  for (const anchor of movingYAnchors) {
    for (const t of hTargets) {
      const delta = t.value - anchor;
      const d = Math.abs(delta);
      if (d <= thresholdMm) {
        if (d < bestYDist - 0.05 || (Math.abs(d - bestYDist) <= 0.05 && t.priority < bestYPrio)) {
          bestYDist = d;
          bestDy = delta;
          bestYPrio = t.priority;
          snappedY = true;
        }
      }
    }
  }

  const finalX = candidateX + (snappedX ? bestDx : 0);
  const finalY = candidateY + (snappedY ? bestDy : 0);

  // Re-evaluate snapped bounds to gather all active guide lines (deduplicated per coordinate)
  const snappedBounds: WorldBounds = {
    left: mb.left + (snappedX ? bestDx : 0),
    right: mb.right + (snappedX ? bestDx : 0),
    cx: mb.cx + (snappedX ? bestDx : 0),
    top: mb.top + (snappedY ? bestDy : 0),
    bottom: mb.bottom + (snappedY ? bestDy : 0),
    cy: mb.cy + (snappedY ? bestDy : 0),
    width: mb.width,
    height: mb.height,
  };

  const guides: SnapGuide[] = [];

  if (snappedX) {
    const finalXAnchors = [snappedBounds.left, snappedBounds.cx, snappedBounds.right];
    const seen = new Map<string, SnapGuide>();
    for (const anchor of finalXAnchors) {
      for (const t of vTargets) {
        if (Math.abs(t.value - anchor) <= MATCH_EPS) {
          const key = t.value.toFixed(2);
          const from = Math.min(t.spanMin, snappedBounds.top);
          const to = Math.max(t.spanMax, snappedBounds.bottom);
          const existing = seen.get(key);
          if (!existing) {
            seen.set(key, {
              orientation: 'vertical',
              pos: t.value,
              from,
              to,
              source: t.source,
              label: t.label,
            });
          } else {
            existing.from = Math.min(existing.from, from);
            existing.to = Math.max(existing.to, to);
            if (t.source === 'mat') {
              existing.source = 'mat';
              existing.label = t.label;
            }
          }
        }
      }
    }
    guides.push(...seen.values());
  }

  if (snappedY) {
    const finalYAnchors = [snappedBounds.top, snappedBounds.cy, snappedBounds.bottom];
    const seen = new Map<string, SnapGuide>();
    for (const anchor of finalYAnchors) {
      for (const t of hTargets) {
        if (Math.abs(t.value - anchor) <= MATCH_EPS) {
          const key = t.value.toFixed(2);
          const from = Math.min(t.spanMin, snappedBounds.left);
          const to = Math.max(t.spanMax, snappedBounds.right);
          const existing = seen.get(key);
          if (!existing) {
            seen.set(key, {
              orientation: 'horizontal',
              pos: t.value,
              from,
              to,
              source: t.source,
              label: t.label,
            });
          } else {
            existing.from = Math.min(existing.from, from);
            existing.to = Math.max(existing.to, to);
            if (t.source === 'mat') {
              existing.source = 'mat';
              existing.label = t.label;
            }
          }
        }
      }
    }
    guides.push(...seen.values());
  }

  return { x: finalX, y: finalY, snappedX, snappedY, guides };
}

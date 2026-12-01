import type { Pt } from '../types/studio';
import { offsetShapePolys, pointInShape, polyLength, simplifyPath } from './geometry';

export interface TransformedFillShape {
  polys: Pt[][];
  evenOdd: boolean;
  erase: boolean;
  step: number;
}

interface EdgeTable {
  u1: number[];
  v1: number[];
  u2: number[];
  v2: number[];
  n: number;
  vMin: number;
  vMax: number;
}

function buildEdges(s: TransformedFillShape, ca: number, sa: number): EdgeTable {
  const e: EdgeTable = { u1: [], v1: [], u2: [], v2: [], n: 0, vMin: Infinity, vMax: -Infinity };
  for (let k = 0; k < s.polys.length; k++) {
    const poly = s.polys[k];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const u1 = a.x * ca + a.y * sa;
      const v1 = -a.x * sa + a.y * ca;
      const u2 = b.x * ca + b.y * sa;
      const v2 = -b.x * sa + b.y * ca;
      if (v1 < e.vMin) e.vMin = v1;
      if (v1 > e.vMax) e.vMax = v1;
      if (v2 < e.vMin) e.vMin = v2;
      if (v2 > e.vMax) e.vMax = v2;
      if (v1 === v2) continue;
      e.u1.push(u1);
      e.v1.push(v1);
      e.u2.push(u2);
      e.v2.push(v2);
      e.n++;
    }
  }
  return e;
}

function shapeIntervals(
  e: EdgeTable,
  evenOdd: boolean,
  v: number,
  tmp: [number, number][]
): [number, number][] {
  const out: [number, number][] = [];
  tmp.length = 0;
  for (let i = 0; i < e.n; i++) {
    const v1 = e.v1[i];
    const v2 = e.v2[i];
    if ((v1 <= v) !== (v2 <= v)) {
      const x = e.u1[i] + ((v - v1) * (e.u2[i] - e.u1[i])) / (v2 - v1);
      tmp.push([x, v2 > v1 ? 1 : -1]);
    }
  }
  if (tmp.length < 2) return out;
  tmp.sort((a, b) => a[0] - b[0]);
  let wind = 0;
  let par = 0;
  let startX = 0;
  for (let j = 0; j < tmp.length; j++) {
    const was = evenOdd ? (par & 1) === 1 : wind !== 0;
    if (evenOdd) par++;
    else wind += tmp[j][1];
    const now = evenOdd ? (par & 1) === 1 : wind !== 0;
    if (!was && now) startX = tmp[j][0];
    else if (was && !now && tmp[j][0] > startX) {
      out.push([startX, tmp[j][0]]);
    }
  }
  return out;
}

function unionInto(acc: [number, number][], add: [number, number][]): void {
  if (add.length === 0) return;
  if (acc.length === 0) {
    for (let i = 0; i < add.length; i++) acc.push([add[i][0], add[i][1]]);
    return;
  }
  const all = acc.slice();
  for (let k = 0; k < add.length; k++) all.push([add[k][0], add[k][1]]);
  all.sort((a, b) => a[0] - b[0]);
  acc.length = 0;
  let cur = all[0];
  for (let j = 1; j < all.length; j++) {
    if (all[j][0] <= cur[1]) {
      if (all[j][1] > cur[1]) cur[1] = all[j][1];
    } else {
      acc.push(cur);
      cur = all[j];
    }
  }
  acc.push(cur);
}

function subtractFrom(acc: [number, number][], sub: [number, number][]): void {
  if (acc.length === 0 || sub.length === 0) return;
  for (let i = 0; i < sub.length; i++) {
    const s = sub[i];
    const next: [number, number][] = [];
    for (let j = 0; j < acc.length; j++) {
      const a = acc[j];
      if (s[1] <= a[0] || s[0] >= a[1]) {
        next.push(a);
        continue;
      }
      if (s[0] > a[0]) next.push([a[0], s[0]]);
      if (s[1] < a[1]) next.push([s[1], a[1]]);
    }
    acc.length = 0;
    for (let k = 0; k < next.length; k++) acc.push(next[k]);
    if (acc.length === 0) return;
  }
}

/** Parallel scanline hatching with cutout subtraction, bidirectional boustrophedon traversal, and grayscale stepping */
export function generateHatchPass(
  shapes: TransformedFillShape[],
  angleDeg: number,
  spacing: number,
  inset: number,
  darkestOnly: boolean,
  output: Pt[][]
): void {
  if (spacing <= 0.05) return;
  const a = (angleDeg * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const n = shapes.length;
  const ed: EdgeTable[] = new Array(n);
  let vmin = Infinity;
  let vmax = -Infinity;
  let any = false;
  for (let i = 0; i < n; i++) {
    ed[i] = buildEdges(shapes[i], ca, sa);
    if (!shapes[i].erase && (!darkestOnly || shapes[i].step === 1)) {
      any = true;
      if (ed[i].vMin < vmin) vmin = ed[i].vMin;
      if (ed[i].vMax > vmax) vmax = ed[i].vMax;
    }
  }
  if (!any) return;
  const kMin = Math.floor(vmin / spacing - 0.5);
  const kMax = Math.ceil(vmax / spacing);
  const tmp: [number, number][] = [];
  const acc: [number, number][] = [];
  const minSegLen = 0.05;

  for (let k = kMin; k <= kMax; k++) {
    const v = (k + 0.5) * spacing;
    acc.length = 0;
    for (let si = 0; si < n; si++) {
      const s = shapes[si];
      const e = ed[si];
      if (v < e.vMin || v > e.vMax) continue;
      if (s.erase) {
        if (acc.length === 0) continue;
        subtractFrom(acc, shapeIntervals(e, s.evenOdd, v, tmp));
      } else {
        if (darkestOnly && s.step !== 1) continue;
        const m = ((k % s.step) + s.step) % s.step;
        if (m !== 0) continue;
        unionInto(acc, shapeIntervals(e, s.evenOdd, v, tmp));
      }
    }
    if (acc.length === 0) continue;
    const reverse = (Math.abs(k) % 2) !== 0;
    for (let j = 0; j < acc.length; j++) {
      const seg = acc[reverse ? acc.length - 1 - j : j];
      let ua = seg[0] + inset;
      let ub = seg[1] - inset;
      if (ub - ua < minSegLen) continue;
      if (reverse) {
        const t = ua;
        ua = ub;
        ub = t;
      }
      output.push([
        { x: ua * ca - v * sa, y: ua * sa + v * ca },
        { x: ub * ca - v * sa, y: ub * sa + v * ca },
      ]);
    }
  }
}

/** Spatial grid acceleration for concentric inward contour fill */
class BoundaryGrid {
  cell: number;
  segs: [number, number, number, number][] = [];
  grid = new Map<number, number[]>();

  constructor(cell: number) {
    this.cell = cell;
  }

  static key(cx: number, cy: number): number {
    return cx * 4194304 + cy;
  }

  addPolyline(p: Pt[], closed: boolean): void {
    const n = p.length;
    if (n < 2) return;
    const ne = closed ? n : n - 1;
    for (let i = 0; i < ne; i++) {
      const a = p[i];
      const b = p[(i + 1) % n];
      this.addSegment(a.x, a.y, b.x, b.y, 0);
    }
  }

  addSegment(x1: number, y1: number, x2: number, y2: number, depth: number): void {
    const cell = this.cell;
    const cx0 = Math.floor(Math.min(x1, x2) / cell);
    const cx1 = Math.floor(Math.max(x1, x2) / cell);
    const cy0 = Math.floor(Math.min(y1, y2) / cell);
    const cy1 = Math.floor(Math.max(y1, y2) / cell);
    const cells = (cx1 - cx0 + 1) * (cy1 - cy0 + 1);
    if (cells > 16 && depth < 16) {
      const mx = 0.5 * (x1 + x2);
      const my = 0.5 * (y1 + y2);
      this.addSegment(x1, y1, mx, my, depth + 1);
      this.addSegment(mx, my, x2, y2, depth + 1);
      return;
    }
    const id = this.segs.length;
    this.segs.push([x1, y1, x2, y2]);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const k = BoundaryGrid.key(cx, cy);
        let list = this.grid.get(k);
        if (!list) {
          list = [];
          this.grid.set(k, list);
        }
        list.push(id);
      }
    }
  }

  closer(x: number, y: number, r: number): boolean {
    const cell = this.cell;
    const cx0 = Math.floor((x - r) / cell);
    const cx1 = Math.floor((x + r) / cell);
    const cy0 = Math.floor((y - r) / cell);
    const cy1 = Math.floor((y + r) / cell);
    const r2 = r * r;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const list = this.grid.get(BoundaryGrid.key(cx, cy));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const s = this.segs[list[i]];
          const dx = s[2] - s[0];
          const dy = s[3] - s[1];
          const len2 = dx * dx + dy * dy;
          let t = len2 < 1e-18 ? 0 : ((x - s[0]) * dx + (y - s[1]) * dy) / len2;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const ex = s[0] + t * dx - x;
          const ey = s[1] + t * dy - y;
          if (ex * ex + ey * ey < r2) return true;
        }
      }
    }
    return false;
  }
}

function collectValidPieces(
  loop: Pt[],
  d: number,
  pitch: number,
  black: TransformedFillShape,
  whites: TransformedFillShape[],
  ownWhite: boolean,
  bd: BoundaryGrid,
  all: Pt[][],
  emit: Pt[][] | null
): void {
  const n = loop.length;
  if (n < 3) return;
  const ok = new Uint8Array(n);
  let cnt = 0;
  const r = d * 0.96;
  for (let i = 0; i < n; i++) {
    const v = loop[i];
    let good = true;
    if (ownWhite) good = pointInShape(black.polys, black.evenOdd, v.x, v.y);
    if (good) {
      for (let w = 0; w < whites.length; w++) {
        if (pointInShape(whites[w].polys, whites[w].evenOdd, v.x, v.y)) {
          good = false;
          break;
        }
      }
    }
    if (good && bd.closer(v.x, v.y, r)) good = false;
    ok[i] = good ? 1 : 0;
    if (good) cnt++;
  }
  if (cnt === 0) return;
  if (cnt === n) {
    const closedLoop = loop.slice();
    closedLoop.push({ ...closedLoop[0] });
    all.push(closedLoop);
    if (emit) emit.push(closedLoop);
    return;
  }
  let start = 0;
  while (start < n && ok[start]) start++;
  let run: Pt[] = [];
  for (let s = 1; s <= n; s++) {
    const idx = (start + s) % n;
    if (ok[idx]) {
      run.push(loop[idx]);
    } else {
      if (run.length >= 2 && polyLength(run) >= 1.8 * pitch) {
        all.push(run);
        if (emit) emit.push(run);
      }
      run = [];
    }
  }
}

/** Concentric inward offset contour fill (ideal for smooth pen-plotted lettering & badges) */
export function generateContourFill(
  shapes: TransformedFillShape[],
  spacing: number,
  simplifyEps: number,
  outList: Pt[][]
): void {
  if (spacing <= 0.05) return;
  for (let i = 0; i < shapes.length; i++) {
    const black = shapes[i];
    if (black.erase) continue;
    const whites: TransformedFillShape[] = [];
    for (let j = i + 1; j < shapes.length; j++) {
      if (shapes[j].erase) whites.push(shapes[j]);
    }
    const pitch = spacing * Math.max(1, black.step);
    const cell = Math.max(0.6, pitch * 2.0);
    const bd = new BoundaryGrid(cell);
    for (const poly of black.polys) bd.addPolyline(poly, true);
    for (const w of whites) {
      for (const poly of w.polys) bd.addPolyline(poly, true);
    }

    for (let k = 1; k <= 120; k++) {
      const de = k * pitch;
      const levelPieces: Pt[][] = [];
      const emit: Pt[][] = [];
      const loops = offsetShapePolys(black.polys, black.evenOdd, -de);
      for (const loop of loops) {
        collectValidPieces(loop, de, pitch, black, whites, false, bd, levelPieces, emit);
      }
      for (const w of whites) {
        const wl = offsetShapePolys(w.polys, w.evenOdd, de);
        for (const loop of wl) {
          collectValidPieces(loop, de, pitch, black, whites, true, bd, levelPieces, emit);
        }
      }
      for (const piece of emit) {
        const sp = simplifyPath(piece, simplifyEps);
        if (sp.length >= 2) outList.push(sp);
      }
      if (levelPieces.length === 0) break;
    }
  }
}

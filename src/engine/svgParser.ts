import type { Contour, Pt, VectorShape } from '../types/studio';
import { dist } from './geometry';

const SKIP_TAGS = new Set([
  'defs',
  'clippath',
  'mask',
  'symbol',
  'marker',
  'pattern',
  'style',
  'title',
  'desc',
  'metadata',
  'lineargradient',
  'radialgradient',
  'filter',
  'script',
  'font',
  'font-face',
  'namedview',
  'foreignobject',
]);

class Mat2D {
  constructor(
    public a: number,
    public b: number,
    public c: number,
    public d: number,
    public e: number,
    public f: number
  ) {}

  static identity(): Mat2D {
    return new Mat2D(1, 0, 0, 1, 0, 0);
  }

  static mul(m1: Mat2D, m2: Mat2D): Mat2D {
    return new Mat2D(
      m1.a * m2.a + m1.c * m2.b,
      m1.b * m2.a + m1.d * m2.b,
      m1.a * m2.c + m1.c * m2.d,
      m1.b * m2.c + m1.d * m2.d,
      m1.a * m2.e + m1.c * m2.f + m1.e,
      m1.b * m2.e + m1.d * m2.f + m1.f
    );
  }

  apply(x: number, y: number): Pt {
    return { x: this.a * x + this.c * y + this.e, y: this.b * x + this.d * y + this.f };
  }
}

interface RawSubpath {
  pts: Pt[];
  cubic: boolean[];
  c1: Pt[];
  c2: Pt[];
  closed: boolean;
}

interface RawShape {
  subs: RawSubpath[];
  evenOdd: boolean;
  fill: 0 | 1 | 2;
  lum: number;
  stroke: boolean;
}

class PathBuilder {
  cur: RawSubpath | null = null;
  constructor(private m: Mat2D, private shape: RawShape) {}

  moveTo(x: number, y: number): void {
    this.cur = { pts: [this.m.apply(x, y)], cubic: [], c1: [], c2: [], closed: false };
    this.shape.subs.push(this.cur);
  }

  lineTo(x: number, y: number): void {
    if (!this.cur) this.moveTo(x, y);
    this.cur!.pts.push(this.m.apply(x, y));
    this.cur!.cubic.push(false);
    this.cur!.c1.push({ x: 0, y: 0 });
    this.cur!.c2.push({ x: 0, y: 0 });
  }

  cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    if (!this.cur) this.moveTo(x1, y1);
    this.cur!.pts.push(this.m.apply(x, y));
    this.cur!.cubic.push(true);
    this.cur!.c1.push(this.m.apply(x1, y1));
    this.cur!.c2.push(this.m.apply(x2, y2));
  }

  close(): void {
    if (this.cur) this.cur.closed = true;
    this.cur = null;
  }
}

class PathReader {
  i = 0;
  constructor(private s: string) {}

  skipSep(): void {
    while (this.i < this.s.length && (/\s/.test(this.s[this.i]) || this.s[this.i] === ',')) {
      this.i++;
    }
  }

  atEnd(): boolean {
    this.skipSep();
    return this.i >= this.s.length;
  }

  tryCommand(): string | null {
    this.skipSep();
    if (this.i >= this.s.length) return null;
    const ch = this.s[this.i];
    if ('MmLlHhVvCcSsQqTtAaZz'.includes(ch)) {
      this.i++;
      return ch;
    }
    return null;
  }

  hasNumber(): boolean {
    this.skipSep();
    if (this.i >= this.s.length) return false;
    const ch = this.s[this.i];
    return (ch >= '0' && ch <= '9') || ch === '-' || ch === '+' || ch === '.';
  }

  tryNumber(): number | null {
    this.skipSep();
    const s = this.s;
    const st = this.i;
    let i = this.i;
    const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
    if (i < s.length && (s[i] === '+' || s[i] === '-')) i++;
    let digits = false;
    while (i < s.length && isDigit(s[i])) {
      i++;
      digits = true;
    }
    if (i < s.length && s[i] === '.') {
      i++;
      while (i < s.length && isDigit(s[i])) {
        i++;
        digits = true;
      }
    }
    if (!digits) {
      this.i = st;
      return null;
    }
    if (i < s.length && (s[i] === 'e' || s[i] === 'E')) {
      const save = i;
      i++;
      if (i < s.length && (s[i] === '+' || s[i] === '-')) i++;
      if (i < s.length && isDigit(s[i])) {
        while (i < s.length && isDigit(s[i])) i++;
      } else {
        i = save;
      }
    }
    this.i = i;
    return parseFloat(s.substring(st, i));
  }

  num(): number {
    const v = this.tryNumber();
    if (v === null) throw new Error(`Expected number at path offset ${this.i}`);
    return v;
  }

  flag(): boolean {
    this.skipSep();
    if (this.i < this.s.length && (this.s[this.i] === '0' || this.s[this.i] === '1')) {
      const f = this.s[this.i] === '1';
      this.i++;
      return f;
    }
    throw new Error(`Expected arc flag (0/1) at path offset ${this.i}`);
  }
}

function readNumbers(s: string): number[] {
  const out: number[] = [];
  if (!s) return out;
  const pr = new PathReader(s);
  let v: number | null;
  while ((v = pr.tryNumber()) !== null) out.push(v);
  return out;
}

function vecAngle(ux: number, uy: number, vx: number, vy: number): number {
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}

function ellPt(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  cp: number,
  sp: number,
  ux: number,
  uy: number
): Pt {
  const ex = rx * ux;
  const ey = ry * uy;
  return { x: cp * ex - sp * ey + cx, y: sp * ex + cp * ey + cy };
}

function arcTo(
  pb: PathBuilder,
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  fa: boolean,
  fs: boolean,
  x2: number,
  y2: number
): void {
  if (x1 === x2 && y1 === y2) return;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) {
    pb.lineTo(x2, y2);
    return;
  }
  const phi = (phiDeg * Math.PI) / 180;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy;
  const y1p = -sp * dx + cp * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const s = Math.sqrt(lam);
    rx *= s;
    ry *= s;
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  if (fa === fs) co = -co;
  const cxp = (co * rx * y1p) / ry;
  const cyp = (-co * ry * x1p) / rx;
  const ccx = cp * cxp - sp * cyp + (x1 + x2) / 2;
  const ccy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const th1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dth = vecAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dth > 0) dth -= 2 * Math.PI;
  else if (fs && dth < 0) dth += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2) - 1e-9));
  const delta = dth / segs;
  const kk = (4 / 3) * Math.tan(delta / 4);
  let t = th1;
  for (let i = 0; i < segs; i++) {
    const c1 = Math.cos(t);
    const s1 = Math.sin(t);
    const c2 = Math.cos(t + delta);
    const s2 = Math.sin(t + delta);
    const p1 = ellPt(ccx, ccy, rx, ry, cp, sp, c1 - kk * s1, s1 + kk * c1);
    const p2 = ellPt(ccx, ccy, rx, ry, cp, sp, c2 + kk * s2, s2 - kk * c2);
    const p = i === segs - 1 ? { x: x2, y: y2 } : ellPt(ccx, ccy, rx, ry, cp, sp, c2, s2);
    pb.cubicTo(p1.x, p1.y, p2.x, p2.y, p.x, p.y);
    t += delta;
  }
}

function parsePathIntoBuilder(d: string, pb: PathBuilder): void {
  if (!d) return;
  const r = new PathReader(d);
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lcx = 0;
  let lcy = 0;
  let prev = ' ';
  let cmd = ' ';
  let open = false;

  while (!r.atEnd()) {
    const c = r.tryCommand();
    if (c !== null) cmd = c;
    else if (cmd === ' ') throw new Error('Number without preceding SVG path command');
    else if (!r.hasNumber()) throw new Error('Unexpected token in SVG path');

    const rel = cmd === cmd.toLowerCase() && cmd !== cmd.toUpperCase();
    const C = cmd.toUpperCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;

    if (C === 'M') {
      const x = r.num() + ox;
      const y = r.num() + oy;
      pb.moveTo(x, y);
      open = true;
      cx = sx = x;
      cy = sy = y;
      cmd = rel ? 'l' : 'L';
      prev = 'M';
      continue;
    }
    if (C === 'Z') {
      if (open) pb.close();
      open = false;
      cx = sx;
      cy = sy;
      prev = 'Z';
      cmd = ' ';
      continue;
    }
    if (!open) {
      pb.moveTo(cx, cy);
      open = true;
      sx = cx;
      sy = cy;
    }

    switch (C) {
      case 'L': {
        const x = r.num() + ox;
        const y = r.num() + oy;
        pb.lineTo(x, y);
        cx = x;
        cy = y;
        break;
      }
      case 'H': {
        const x = r.num() + ox;
        pb.lineTo(x, cy);
        cx = x;
        break;
      }
      case 'V': {
        const y = r.num() + oy;
        pb.lineTo(cx, y);
        cy = y;
        break;
      }
      case 'C': {
        const x1 = r.num() + ox;
        const y1 = r.num() + oy;
        const x2 = r.num() + ox;
        const y2 = r.num() + oy;
        const x = r.num() + ox;
        const y = r.num() + oy;
        pb.cubicTo(x1, y1, x2, y2, x, y);
        lcx = x2;
        lcy = y2;
        cx = x;
        cy = y;
        break;
      }
      case 'S': {
        const x1 = prev === 'C' || prev === 'S' ? 2 * cx - lcx : cx;
        const y1 = prev === 'C' || prev === 'S' ? 2 * cy - lcy : cy;
        const x2 = r.num() + ox;
        const y2 = r.num() + oy;
        const x = r.num() + ox;
        const y = r.num() + oy;
        pb.cubicTo(x1, y1, x2, y2, x, y);
        lcx = x2;
        lcy = y2;
        cx = x;
        cy = y;
        break;
      }
      case 'Q': {
        const qx = r.num() + ox;
        const qy = r.num() + oy;
        const x = r.num() + ox;
        const y = r.num() + oy;
        pb.cubicTo(
          cx + (2 / 3) * (qx - cx),
          cy + (2 / 3) * (qy - cy),
          x + (2 / 3) * (qx - x),
          y + (2 / 3) * (qy - y),
          x,
          y
        );
        lcx = qx;
        lcy = qy;
        cx = x;
        cy = y;
        break;
      }
      case 'T': {
        const qx = prev === 'Q' || prev === 'T' ? 2 * cx - lcx : cx;
        const qy = prev === 'Q' || prev === 'T' ? 2 * cy - lcy : cy;
        const x = r.num() + ox;
        const y = r.num() + oy;
        pb.cubicTo(
          cx + (2 / 3) * (qx - cx),
          cy + (2 / 3) * (qy - cy),
          x + (2 / 3) * (qx - x),
          y + (2 / 3) * (qy - y),
          x,
          y
        );
        lcx = qx;
        lcy = qy;
        cx = x;
        cy = y;
        break;
      }
      case 'A': {
        const rx = r.num();
        const ry = r.num();
        const phi = r.num();
        const fa = r.flag();
        const fs = r.flag();
        const x = r.num() + ox;
        const y = r.num() + oy;
        arcTo(pb, cx, cy, rx, ry, phi, fa, fs, x, y);
        cx = x;
        cy = y;
        break;
      }
      default:
        throw new Error(`Unsupported path command '${cmd}'`);
    }
    prev = C;
  }
}

function flattenRawSubpaths(subs: RawSubpath[], segLen: number, eps: number): Contour[] {
  const contours: Contour[] = [];
  for (const sub of subs) {
    const pts: Pt[] = [sub.pts[0]];
    for (let i = 0; i < sub.cubic.length; i++) {
      const p0 = sub.pts[i];
      const p3 = sub.pts[i + 1];
      if (!sub.cubic[i]) {
        pts.push(p3);
        continue;
      }
      const c1 = sub.c1[i];
      const c2 = sub.c2[i];
      const l = dist(p0, c1) + dist(c1, c2) + dist(c2, p3);
      const n = Math.min(240, Math.max(4, Math.ceil(l / segLen)));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const mt = 1 - t;
        const a = mt * mt * mt;
        const b = 3 * mt * mt * t;
        const c = 3 * mt * t * t;
        const d = t * t * t;
        pts.push({
          x: a * p0.x + b * c1.x + c * c2.x + d * p3.x,
          y: a * p0.y + b * c1.y + c * c2.y + d * p3.y,
        });
      }
    }
    const clean: Pt[] = [];
    for (const p of pts) {
      if (clean.length === 0 || dist(clean[clean.length - 1], p) > eps) clean.push(p);
    }
    let closed = sub.closed;
    if (clean.length > 2 && dist(clean[0], clean[clean.length - 1]) <= eps) closed = true;
    while (clean.length > 1 && dist(clean[0], clean[clean.length - 1]) <= eps) clean.pop();
    if (clean.length < 2) continue;
    if (clean.length < 3 && closed) closed = false;
    contours.push({ pts: clean, closed });
  }
  return contours;
}

/** Pure path-d parser (usable in Node unit tests without DOMParser) */
export function parseSvgPathData(d: string, segLen = 0.5): Contour[] {
  const shape: RawShape = { subs: [], evenOdd: false, fill: 1, lum: 0, stroke: true };
  const pb = new PathBuilder(Mat2D.identity(), shape);
  parsePathIntoBuilder(d, pb);
  return flattenRawSubpaths(shape.subs, segLen, 1e-6);
}

function parseTransform(s: string): Mat2D {
  let m = Mat2D.identity();
  if (!s) return m;
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let mt: RegExpExecArray | null;
  while ((mt = re.exec(s)) !== null) {
    const f = mt[1];
    const a = readNumbers(mt[2]);
    let t = Mat2D.identity();
    switch (f) {
      case 'matrix':
        if (a.length >= 6) t = new Mat2D(a[0], a[1], a[2], a[3], a[4], a[5]);
        break;
      case 'translate':
        if (a.length >= 1) t = new Mat2D(1, 0, 0, 1, a[0], a.length > 1 ? a[1] : 0);
        break;
      case 'scale':
        if (a.length >= 1) t = new Mat2D(a[0], 0, 0, a.length > 1 ? a[1] : a[0], 0, 0);
        break;
      case 'rotate':
        if (a.length >= 1) {
          const r = (a[0] * Math.PI) / 180;
          const c = Math.cos(r);
          const sn = Math.sin(r);
          t = new Mat2D(c, sn, -sn, c, 0, 0);
          if (a.length >= 3) {
            t = Mat2D.mul(
              Mat2D.mul(new Mat2D(1, 0, 0, 1, a[1], a[2]), t),
              new Mat2D(1, 0, 0, 1, -a[1], -a[2])
            );
          }
        }
        break;
      case 'skewX':
        if (a.length >= 1) t = new Mat2D(1, 0, Math.tan((a[0] * Math.PI) / 180), 1, 0, 0);
        break;
      case 'skewY':
        if (a.length >= 1) t = new Mat2D(1, Math.tan((a[0] * Math.PI) / 180), 0, 1, 0, 0);
        break;
    }
    m = Mat2D.mul(m, t);
  }
  return m;
}

function parseStyleString(s: string): Record<string, string> {
  const d: Record<string, string> = {};
  if (!s) return d;
  for (const part of s.split(';')) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    const k = part.substring(0, i).trim().toLowerCase();
    let v = part.substring(i + 1).trim();
    if (/!important$/.test(v)) v = v.substring(0, v.length - 10).trim();
    d[k] = v;
  }
  return d;
}

function parseCssRules(text: string, css: Record<string, Record<string, string>>): void {
  if (!text) return;
  const cleaned = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^}]*)\}/g;
  let mt: RegExpExecArray | null;
  while ((mt = re.exec(cleaned)) !== null) {
    const props = parseStyleString(mt[2]);
    for (const selRaw of mt[1].split(',')) {
      const sel = selRaw.trim();
      if (sel.startsWith('.') && !/[ >:[\]]/.test(sel)) {
        const cls = sel.substring(1);
        css[cls] = { ...(css[cls] || {}), ...props };
      }
    }
  }
}

const NAMED_COLORS: Record<string, [number, number, number]> = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  lightgray: [211, 211, 211],
  lightgrey: [211, 211, 211],
  darkgray: [169, 169, 169],
  red: [255, 0, 0],
  green: [0, 128, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
  orange: [255, 165, 0],
  ivory: [250, 250, 250],
  snow: [250, 250, 250],
  whitesmoke: [250, 250, 250],
};

function parsePaint(v: string | undefined): { lum: number; light: boolean } | null {
  if (!v) return null;
  const f = v.trim().toLowerCase();
  if (f === 'none' || f === 'transparent' || f === '') return null;
  if (f.startsWith('url(')) return { lum: 0.5, light: false };
  if (f === 'currentcolor' || f === 'inherit') return { lum: 0, light: false };
  let r = 0;
  let g = 0;
  let b = 0;
  let ok = false;
  if (f.startsWith('#')) {
    let h = f.substring(1);
    if (h.length === 3 || h.length === 4) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length >= 6 && /^[0-9a-f]{6}/.test(h)) {
      r = parseInt(h.substring(0, 2), 16);
      g = parseInt(h.substring(2, 4), 16);
      b = parseInt(h.substring(4, 6), 16);
      ok = true;
    }
  } else if (f.startsWith('rgb')) {
    const mt = /\(([^)]*)\)/.exec(f);
    if (mt) {
      const parts = mt[1].split(/[,\s/]+/).filter(Boolean);
      if (parts.length >= 3) {
        const vals: number[] = [];
        ok = true;
        for (let i = 0; i < 3; i++) {
          let q = parts[i].trim();
          const pct = q.endsWith('%');
          if (pct) q = q.slice(0, -1);
          const d = Number(q);
          if (q === '' || Number.isNaN(d)) {
            ok = false;
            break;
          }
          vals.push(Math.round(pct ? d * 2.55 : d));
        }
        if (ok) [r, g, b] = vals;
      }
    }
  } else if (NAMED_COLORS[f]) {
    [r, g, b] = NAMED_COLORS[f];
    ok = true;
  }
  if (!ok) return { lum: 0, light: false };
  const lum = Math.min(1, Math.max(0, (0.299 * r + 0.587 * g + 0.114 * b) / 255));
  return { lum, light: r >= 230 && g >= 230 && b >= 230 };
}

function isZeroVal(s: string | undefined): boolean {
  if (!s) return false;
  let t = s.trim();
  if (t.endsWith('%')) t = t.slice(0, -1);
  const v = Number(t);
  return t !== '' && !Number.isNaN(v) && v === 0;
}

function attrStr(el: Element, name: string): string {
  return el.getAttribute(name) ?? '';
}

function attrLen(el: Element, name: string): number {
  const s = attrStr(el, name).trim();
  if (!s || s.endsWith('%')) return 0;
  const mt = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s);
  return mt ? parseFloat(mt[0]) : 0;
}

function buildEllipse(pb: PathBuilder, cx: number, cy: number, rx: number, ry: number): void {
  if (rx <= 0 || ry <= 0) return;
  const k = 0.5522847498307936;
  pb.moveTo(cx + rx, cy);
  pb.cubicTo(cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry);
  pb.cubicTo(cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy);
  pb.cubicTo(cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry);
  pb.cubicTo(cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy);
  pb.close();
}

function buildRect(el: Element, pb: PathBuilder): void {
  const x = attrLen(el, 'x');
  const y = attrLen(el, 'y');
  const w = attrLen(el, 'width');
  const h = attrLen(el, 'height');
  if (w <= 0 || h <= 0) return;
  const hasRx = attrStr(el, 'rx') !== '';
  const hasRy = attrStr(el, 'ry') !== '';
  let rx = attrLen(el, 'rx');
  let ry = attrLen(el, 'ry');
  if (hasRx && !hasRy) ry = rx;
  if (hasRy && !hasRx) rx = ry;
  rx = Math.min(Math.max(rx, 0), w / 2);
  ry = Math.min(Math.max(ry, 0), h / 2);
  if (rx <= 0 || ry <= 0) {
    pb.moveTo(x, y);
    pb.lineTo(x + w, y);
    pb.lineTo(x + w, y + h);
    pb.lineTo(x, y + h);
    pb.close();
    return;
  }
  const k = 0.5522847498307936;
  pb.moveTo(x + rx, y);
  pb.lineTo(x + w - rx, y);
  pb.cubicTo(x + w - rx + k * rx, y, x + w, y + ry - k * ry, x + w, y + ry);
  pb.lineTo(x + w, y + h - ry);
  pb.cubicTo(x + w, y + h - ry + k * ry, x + w - rx + k * rx, y + h, x + w - rx, y + h);
  pb.lineTo(x + rx, y + h);
  pb.cubicTo(x + rx - k * rx, y + h, x, y + h - ry + k * ry, x, y + h - ry);
  pb.lineTo(x, y + ry);
  pb.cubicTo(x, y + ry - k * ry, x + rx - k * rx, y, x + rx, y);
  pb.close();
}

export interface ParsedSvgDesign {
  shapes: VectorShape[];
  unitW: number;
  unitH: number;
  warnings: string[];
  fillCount: number;
  strokeCount: number;
}

const PAINT_ATTRS = [
  'fill',
  'fill-rule',
  'stroke',
  'fill-opacity',
  'stroke-opacity',
  'display',
  'visibility',
];

export function parseSvgDocument(svgText: string): ParsedSvgDesign {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Invalid SVG XML file.');
  }
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg') {
    throw new Error('File does not contain a root <svg> element.');
  }

  const css: Record<string, Record<string, string>> = {};
  const allEls = doc.getElementsByTagName('*');
  for (let i = 0; i < allEls.length; i++) {
    if (allEls[i].localName === 'style') parseCssRules(allEls[i].textContent || '', css);
  }

  const raw: RawShape[] = [];
  const warnings: string[] = [];
  const addWarn = (w: string) => {
    if (!warnings.includes(w)) warnings.push(w);
  };

  function walk(
    el: Element,
    parentMat: Mat2D,
    inh: Record<string, string>,
    isRoot: boolean
  ): void {
    const name = el.localName;
    if (SKIP_TAGS.has(name.toLowerCase())) return;
    if (name === 'text' || name === 'tspan' || name === 'textPath') {
      addWarn('SVG <text> elements are ignored — convert text to paths in Inkscape or Illustrator, or use the built-in Text tool.');
      return;
    }
    if (name === 'image') {
      addWarn('Embedded raster <image> inside SVG was skipped. Import PNG/JPG directly via Image import.');
      return;
    }

    const st: Record<string, string> = { ...inh };
    for (const a of PAINT_ATTRS) {
      const v = attrStr(el, a);
      if (v) st[a] = v.trim();
    }
    const cls = attrStr(el, 'class');
    if (cls) {
      for (const c of cls.split(/[ \t]+/)) {
        if (c && css[c]) Object.assign(st, css[c]);
      }
    }
    Object.assign(st, parseStyleString(attrStr(el, 'style')));

    if (st.display && st.display.toLowerCase() === 'none') return;
    delete st.display;
    if (isZeroVal(attrStr(el, 'opacity'))) return;

    let m = Mat2D.mul(parentMat, parseTransform(attrStr(el, 'transform')));
    if (name === 'svg' && !isRoot) {
      m = Mat2D.mul(m, new Mat2D(1, 0, 0, 1, attrLen(el, 'x'), attrLen(el, 'y')));
    }

    const shape: RawShape = { subs: [], evenOdd: false, fill: 0, lum: 0, stroke: false };
    const vis = st.visibility?.toLowerCase();
    const hidden = vis === 'hidden' || vis === 'collapse';
    shape.evenOdd = st['fill-rule']?.toLowerCase() === 'evenodd';

    const fp = parsePaint(st.fill);
    if (!hidden && fp && !isZeroVal(st['fill-opacity'])) {
      shape.fill = fp.light ? 2 : 1;
      shape.lum = fp.lum;
    }
    const sp = parsePaint(st.stroke);
    if (!hidden && sp && !sp.light && !isZeroVal(st['stroke-opacity'])) {
      shape.stroke = true;
    }
    if (name === 'line') shape.fill = 0;

    const pb = new PathBuilder(m, shape);
    let isShape = true;
    try {
      switch (name) {
        case 'path':
          parsePathIntoBuilder(attrStr(el, 'd'), pb);
          break;
        case 'rect':
          buildRect(el, pb);
          break;
        case 'circle': {
          const r = attrLen(el, 'r');
          buildEllipse(pb, attrLen(el, 'cx'), attrLen(el, 'cy'), r, r);
          break;
        }
        case 'ellipse':
          buildEllipse(
            pb,
            attrLen(el, 'cx'),
            attrLen(el, 'cy'),
            attrLen(el, 'rx'),
            attrLen(el, 'ry')
          );
          break;
        case 'line':
          pb.moveTo(attrLen(el, 'x1'), attrLen(el, 'y1'));
          pb.lineTo(attrLen(el, 'x2'), attrLen(el, 'y2'));
          break;
        case 'polygon':
        case 'polyline': {
          const nums = readNumbers(attrStr(el, 'points'));
          for (let i = 0; i + 1 < nums.length; i += 2) {
            if (i === 0) pb.moveTo(nums[i], nums[i + 1]);
            else pb.lineTo(nums[i], nums[i + 1]);
          }
          if (name === 'polygon') pb.close();
          break;
        }
        default:
          isShape = false;
      }
    } catch {
      shape.subs = [];
    }

    if (isShape) {
      if (shape.subs.length > 0) raw.push(shape);
      return;
    }
    for (let i = 0; i < el.children.length; i++) {
      walk(el.children[i], m, st, false);
    }
  }

  walk(root, Mat2D.identity(), { fill: 'black', 'fill-rule': 'nonzero', stroke: 'none' }, true);

  let usable = raw.filter((s) => s.subs.length > 0 && (s.fill === 1 || s.stroke));
  if (usable.length === 0) {
    for (const s of raw) {
      if (s.subs.length > 0 && s.fill === 0 && !s.stroke) {
        s.stroke = true;
        usable.push(s);
      }
    }
  }
  if (usable.length === 0) {
    throw new Error('No drawable vector paths were found in this SVG.');
  }

  const anyDark = usable.some((s) => s.fill === 1);
  const useSet = new Set(usable);
  for (const s of raw) {
    if (s.subs.length > 0 && s.fill === 2 && anyDark) useSet.add(s);
  }
  usable = raw.filter((s) => useSet.has(s));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of usable) {
    for (const sub of s.subs) {
      for (const p of sub.pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
  }
  const diag = Math.hypot(maxX - minX, maxY - minY);
  if (!(diag > 0)) throw new Error('SVG geometry has zero size.');

  const segLen = diag / 1200;
  const eps = diag * 1e-8;
  const shapes: VectorShape[] = [];
  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;
  let fillCount = 0;
  let strokeCount = 0;

  for (const s of usable) {
    const contours = flattenRawSubpaths(s.subs, segLen, eps);
    if (contours.length === 0) continue;
    const counts = s.fill === 1 || s.stroke;
    if (counts) {
      for (const c of contours) {
        for (const p of c.pts) {
          if (p.x < gMinX) gMinX = p.x;
          if (p.x > gMaxX) gMaxX = p.x;
          if (p.y < gMinY) gMinY = p.y;
          if (p.y > gMaxY) gMaxY = p.y;
        }
      }
    }
    shapes.push({ contours, evenOdd: s.evenOdd, fill: s.fill, lum: s.lum, stroke: s.stroke });
    if (s.fill === 1) fillCount++;
    if (s.stroke) strokeCount++;
  }

  if (shapes.length === 0 || !Number.isFinite(gMinX)) {
    throw new Error('SVG contained no usable shapes.');
  }

  let unitW = gMaxX - gMinX;
  let unitH = gMaxY - gMinY;
  if (unitW <= 0) {
    gMinX -= unitH * 0.5;
    unitW = unitH || 10;
  }
  if (unitH <= 0) {
    gMinY -= unitW * 0.5;
    unitH = unitW || 10;
  }

  // Normalize all coordinates to (0..unitW, 0..unitH)
  for (const s of shapes) {
    for (const c of s.contours) {
      c.pts = c.pts.map((p) => ({ x: p.x - gMinX, y: p.y - gMinY }));
    }
  }

  return { shapes, unitW, unitH, warnings, fillCount, strokeCount };
}

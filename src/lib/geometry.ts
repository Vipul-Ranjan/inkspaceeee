import { getStroke } from 'perfect-freehand';
import type { CanvasElement, StrokeElement, StrokeKind } from '../types';
import { calligraphyPath, variantOptions, type InkVariant } from './inks';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const uid = () =>
  (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 20);

// ---------- freehand ----------
/** Strokes thinner than this are shaped at a scaled-up size (see strokePath). */
const NORMAL_SIZE = 4;
export function strokeOptions(kind: StrokeKind, size: number, realPressure: boolean) {
  switch (kind) {
    case 'highlighter':
      return { size, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false, last: true };
    case 'pencil':
      return { size, thinning: realPressure ? 0.55 : 0.15, smoothing: 0.4, streamline: 0.35, simulatePressure: !realPressure, last: true };
    default:
      return {
        size,
        thinning: realPressure ? 0.6 : 0.5,
        smoothing: 0.55,
        streamline: 0.45,
        simulatePressure: !realPressure,
        start: { taper: 0, cap: true },
        end: { taper: 0, cap: true },
        last: true,
      };
  }
}

export function flatToTriples(points: number[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i + 2 < points.length + 1; i += 3) out.push([points[i], points[i + 1], points[i + 2] ?? 0.5]);
  return out;
}

const pathCache = new Map<string, Path2D>();
export function strokePath(el: Pick<StrokeElement, 'id' | 'updatedAt' | 'points' | 'kind' | 'size' | 'pressure' | 'variant'>, live = false): Path2D {
  const key = `${el.id}:${el.updatedAt}:${el.points.length}:${el.variant ?? ''}`;
  if (!live) {
    const c = pathCache.get(key);
    if (c) return c;
  }
  const variant = el.variant as InkVariant | undefined;
  let p: Path2D;
  if (variant === 'calligraphy') p = calligraphyPath(el.points, el.size);
  else {
    // perfect-freehand has fixed distance thresholds (it leaves the last 3 units of a live stroke undetailed),
    // which make thin strokes – the ones written while zoomed in – trail behind the pen. Shape those at a
    // normalised scale, so writing at 4x zoom behaves exactly like writing at 1x.
    const k = el.size > 0 && el.size < NORMAL_SIZE ? NORMAL_SIZE / el.size : 1;
    const size = el.size * k;
    const opts = variantOptions(variant, size, el.pressure) ?? strokeOptions(el.kind, size, el.pressure);
    const pts = flatToTriples(el.points);
    if (k !== 1) for (const q of pts) (q[0] *= k), (q[1] *= k);
    const outline = getStroke(pts, { ...opts, last: !live });
    if (k !== 1) for (const q of outline) (q[0] /= k), (q[1] /= k);
    p = new Path2D(outlineToSvg(outline));
  }
  if (!live) {
    if (pathCache.size > 5000) pathCache.clear();
    pathCache.set(key, p);
  }
  return p;
}

export function outlineToSvg(pts: number[][]): string {
  if (!pts.length) return '';
  if (pts.length < 3) {
    const [x, y] = pts[0];
    return `M${x - 0.5},${y}a0.5,0.5 0 1,0 1,0a0.5,0.5 0 1,0 -1,0`;
  }
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)} Q`;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    d += `${x0.toFixed(2)},${y0.toFixed(2)} ${((x0 + x1) / 2).toFixed(2)},${((y0 + y1) / 2).toFixed(2)} `;
  }
  return d + 'Z';
}

// ---------- bounds ----------
function localBounds(el: CanvasElement): Rect {
  switch (el.type) {
    case 'stroke':
    case 'line':
    case 'arrow': {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const step = el.type === 'stroke' ? 3 : 2;
      for (let i = 0; i < el.points.length; i += step) {
        const x = el.points[i], y = el.points[i + 1];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      if (!isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
      const pad = el.size / 2 + (el.type === 'arrow' ? el.size * 3 : 0);
      return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
    }
    case 'text':
      return { x: 0, y: 0, w: el.width, h: Math.max(el.fontSize * 1.3, estimateTextHeight(el.text, el.width, el.fontSize)) };
    default:
      return { x: 0, y: 0, w: el.width, h: el.height };
  }
}

export function estimateTextHeight(text: string, width: number, fontSize: number) {
  const charsPerLine = Math.max(1, Math.floor(width / (fontSize * 0.55)));
  const lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / charsPerLine)), 0);
  return lines * fontSize * 1.3;
}

export function elementBounds(el: CanvasElement): Rect {
  const b = localBounds(el);
  const corners = [
    [b.x, b.y],
    [b.x + b.w, b.y],
    [b.x, b.y + b.h],
    [b.x + b.w, b.y + b.h],
  ].map(([px, py]) => toWorld(el, px, py));
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

export function unionBounds(rs: Rect[]): Rect | null {
  if (!rs.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rs) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export const intersects = (a: Rect, b: Rect) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
export const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

// ---------- transforms ----------
export function toWorld(el: CanvasElement, lx: number, ly: number): [number, number] {
  const r = (el.rotation * Math.PI) / 180;
  const sx = lx * el.scaleX, sy = ly * el.scaleY;
  return [el.x + sx * Math.cos(r) - sy * Math.sin(r), el.y + sx * Math.sin(r) + sy * Math.cos(r)];
}
export function toLocal(el: CanvasElement, wx: number, wy: number): [number, number] {
  const r = (-el.rotation * Math.PI) / 180;
  const dx = wx - el.x, dy = wy - el.y;
  return [(dx * Math.cos(r) - dy * Math.sin(r)) / (el.scaleX || 1), (dx * Math.sin(r) + dy * Math.cos(r)) / (el.scaleY || 1)];
}

function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** Does a circle at world (wx,wy) with radius r touch this element? */
export function hitTest(el: CanvasElement, wx: number, wy: number, r: number): boolean {
  const scale = Math.max(Math.abs(el.scaleX), Math.abs(el.scaleY)) || 1;
  const [lx, ly] = toLocal(el, wx, wy);
  const lr = r / scale;
  switch (el.type) {
    case 'stroke': {
      const p = el.points;
      const tol = lr + el.size / 2;
      if (p.length < 6) return Math.hypot(lx - p[0], ly - p[1]) <= tol;
      for (let i = 0; i + 5 < p.length; i += 3) if (distToSeg(lx, ly, p[i], p[i + 1], p[i + 3], p[i + 4]) <= tol) return true;
      return false;
    }
    case 'line':
    case 'arrow':
      return distToSeg(lx, ly, el.points[0], el.points[1], el.points[2], el.points[3]) <= lr + el.size / 2 + 2;
    case 'pdfpage':
    case 'page':
      return false; // erasers never remove PDF pages
    default: {
      const b = localBounds(el);
      return lx >= b.x - lr && lx <= b.x + b.w + lr && ly >= b.y - lr && ly <= b.y + b.h + lr;
    }
  }
}

/**
 * Point eraser: remove the parts of a stroke within radius r of (wx,wy).
 * Returns null if untouched, otherwise the list of surviving point runs (local coords).
 */
export function splitStroke(el: StrokeElement, wx: number, wy: number, r: number): number[][] | null {
  const scale = Math.max(Math.abs(el.scaleX), Math.abs(el.scaleY)) || 1;
  const [lx, ly] = toLocal(el, wx, wy);
  const tol = r / scale + el.size / 3;
  const p = el.points;
  const runs: number[][] = [];
  let cur: number[] = [];
  let touched = false;
  for (let i = 0; i < p.length; i += 3) {
    const inside = Math.hypot(p[i] - lx, p[i + 1] - ly) <= tol;
    // a sparse stroke can pass through the eraser between two samples
    const crosses = !inside && cur.length >= 3 && distToSeg(lx, ly, cur[cur.length - 3], cur[cur.length - 2], p[i], p[i + 1]) <= tol;
    if (inside || crosses) {
      touched = true;
      if (cur.length >= 6) runs.push(cur);
      cur = inside ? [] : [p[i], p[i + 1], p[i + 2]];
    } else cur.push(p[i], p[i + 1], p[i + 2]);
  }
  if (cur.length >= 6) runs.push(cur);
  return touched ? runs : null;
}

// ---------- eraser sweeping along a path ----------
// The eraser covers everything within r of the line the pen swept in one movement (not just separate dots),
// so fast swipes never leave gaps and each movement is checked in one pass.

/** Distance between segments AB and CD (0 if they cross). */
export function segSegDist(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = o(cx, cy, dx, dy, ax, ay), d2 = o(cx, cy, dx, dy, bx, by), d3 = o(ax, ay, bx, by, cx, cy), d4 = o(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(distToSeg(ax, ay, cx, cy, dx, dy), distToSeg(bx, by, cx, cy, dx, dy), distToSeg(cx, cy, ax, ay, bx, by), distToSeg(dx, dy, ax, ay, bx, by));
}

/** The eraser path [x0,y0, x1,y1, …] (world) in an element's own coordinates, and the radius scaled to match. */
function localPath(el: CanvasElement, path: number[], r: number) {
  const scale = Math.max(Math.abs(el.scaleX), Math.abs(el.scaleY)) || 1;
  const lp: number[] = [];
  for (let i = 0; i < path.length; i += 2) lp.push(...toLocal(el, path[i], path[i + 1]));
  if (lp.length === 2) lp.push(lp[0], lp[1]); // a single touch: a zero-length segment
  return { lp, lr: r / scale };
}
/** Distance from point (px,py) to the swept path. */
function distToPath(px: number, py: number, lp: number[]) {
  let m = Infinity;
  for (let j = 0; j + 3 < lp.length; j += 2) m = Math.min(m, distToSeg(px, py, lp[j], lp[j + 1], lp[j + 2], lp[j + 3]));
  return m;
}
/** Distance from segment (ax,ay)-(bx,by) to the swept path. */
function segToPath(ax: number, ay: number, bx: number, by: number, lp: number[]) {
  let m = Infinity;
  for (let j = 0; j + 3 < lp.length; j += 2) m = Math.min(m, segSegDist(ax, ay, bx, by, lp[j], lp[j + 1], lp[j + 2], lp[j + 3]));
  return m;
}

/** Does an eraser of radius r, swept along `path` (world, [x0,y0,x1,y1,…]), touch this element? */
export function hitTestPath(el: CanvasElement, path: number[], r: number): boolean {
  if (el.type === 'pdfpage' || el.type === 'page') return false; // erasers never remove pages
  const { lp, lr } = localPath(el, path, r);
  if (el.type === 'stroke') {
    const p = el.points;
    const tol = lr + el.size / 2;
    if (p.length < 6) return distToPath(p[0], p[1], lp) <= tol;
    for (let i = 0; i + 5 < p.length; i += 3) if (segToPath(p[i], p[i + 1], p[i + 3], p[i + 4], lp) <= tol) return true;
    return false;
  }
  if (el.type === 'line' || el.type === 'arrow') return segToPath(el.points[0], el.points[1], el.points[2], el.points[3], lp) <= lr + el.size / 2 + 2;
  // boxes (shapes, text, stickies, images): the path enters the box grown by r
  const b = localBounds(el);
  const x0 = b.x - lr, y0 = b.y - lr, x1 = b.x + b.w + lr, y1 = b.y + b.h + lr;
  for (let j = 0; j < lp.length; j += 2) if (lp[j] >= x0 && lp[j] <= x1 && lp[j + 1] >= y0 && lp[j + 1] <= y1) return true;
  for (let j = 0; j + 3 < lp.length; j += 2) {
    const [ax, ay, bx, by] = [lp[j], lp[j + 1], lp[j + 2], lp[j + 3]];
    if (segSegDist(ax, ay, bx, by, x0, y0, x1, y0) === 0 || segSegDist(ax, ay, bx, by, x1, y0, x1, y1) === 0 || segSegDist(ax, ay, bx, by, x1, y1, x0, y1) === 0 || segSegDist(ax, ay, bx, by, x0, y1, x0, y0) === 0) return true;
  }
  return false;
}

/**
 * "Parts" eraser: cut away the parts of a stroke within r of the swept path. Returns the pieces that are left
 * (each a points array), or null if the eraser didn't touch the stroke.
 */
export function splitStrokeAlong(el: StrokeElement, path: number[], r: number): number[][] | null {
  const { lp, lr } = localPath(el, path, r);
  const tol = lr + el.size / 3;
  const p = el.points;
  const runs: number[][] = [];
  let cur: number[] = [];
  let touched = false;
  for (let i = 0; i < p.length; i += 3) {
    const inside = distToPath(p[i], p[i + 1], lp) <= tol;
    // the eraser can pass between two (sparse) points of the stroke
    const crosses = !inside && cur.length >= 3 && segToPath(cur[cur.length - 3], cur[cur.length - 2], p[i], p[i + 1], lp) <= tol;
    if (inside || crosses) {
      touched = true;
      if (cur.length >= 6) runs.push(cur);
      cur = inside ? [] : [p[i], p[i + 1], p[i + 2]];
    } else cur.push(p[i], p[i + 1], p[i + 2]);
  }
  if (cur.length >= 6) runs.push(cur);
  return touched ? runs : null;
}

export function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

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

export function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

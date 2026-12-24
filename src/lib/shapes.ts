/**
 * Hold-to-snap shape recognition: turns a hand-drawn stroke into a clean line, arrow, circle/ellipse,
 * triangle, rectangle or diamond. The result is still ink (a stroke), so it keeps the pen's colour,
 * width and type, and the eraser works on it as usual.
 */
export type SnapKind = 'line' | 'arrow' | 'circle' | 'ellipse' | 'triangle' | 'rectangle' | 'diamond' | 'polygon';
export interface Snapped {
  kind: SnapKind;
  /** Flat [x, y, pressure, …] in the same (board) coordinates as the input. */
  points: number[];
}

type P = { x: number; y: number };
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

/** Distance from p to the segment a–b. */
function segDist(p: P, a: P, b: P) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Ramer–Douglas–Peucker simplification. */
function simplify(pts: P[], eps: number): P[] {
  if (pts.length < 3) return pts.slice();
  let maxD = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxD) (maxD = d), (idx = i);
  }
  if (maxD <= eps) return [pts[0], pts[pts.length - 1]];
  const left = simplify(pts.slice(0, idx + 1), eps);
  return [...left.slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/** Largest distance from the points to the closed or open polyline. */
function fitError(pts: P[], poly: P[], closed: boolean) {
  const segs = closed ? poly.length : poly.length - 1;
  let worst = 0;
  for (const p of pts) {
    let best = Infinity;
    for (let i = 0; i < segs; i++) best = Math.min(best, segDist(p, poly[i], poly[(i + 1) % poly.length]));
    worst = Math.max(worst, best);
  }
  return worst;
}

/** Points along a polyline, about `step` apart, as flat [x, y, p] with even pressure. */
function densify(poly: P[], step: number, closed: boolean): number[] {
  const out: number[] = [];
  const path = closed ? [...poly, poly[0]] : poly;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, 0.5);
  }
  const last = path[path.length - 1];
  out.push(last.x, last.y, 0.5);
  if (closed && path.length > 1) {
    // run a little past the start so the round caps overlap and the outline closes without a notch
    const a = path[0], b = path[1];
    const d = dist(a, b) || 1;
    out.push(a.x + ((b.x - a.x) * Math.min(step, d)) / d, a.y + ((b.y - a.y) * Math.min(step, d)) / d, 0.5);
  }
  return out;
}

/** Snap an angle to a multiple of 45° when it is within `tol` degrees of one. */
function snapAngle(a: P, b: P, tol = 5): P {
  const len = dist(a, b);
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const step = Math.PI / 4;
  const snapped = Math.round(ang / step) * step;
  if (Math.abs(ang - snapped) > (tol * Math.PI) / 180) return b;
  return { x: a.x + Math.cos(snapped) * len, y: a.y + Math.sin(snapped) * len };
}

const edgeAngle = (a: P, b: P) => ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 180;
const nearAxis = (deg: number, tol: number) => Math.min(deg % 90, 90 - (deg % 90)) <= tol;

/**
 * Recognise a stroke. `flat` is [x, y, pressure, …] in board units; `scale` is the zoom (board → screen),
 * used so that size limits are in screen pixels. Returns null when it doesn't look like a shape.
 */
export function recognizeShape(flat: number[], scale: number): Snapped | null {
  const pts: P[] = [];
  for (let i = 0; i + 1 < flat.length; i += 3) pts.push({ x: flat[i], y: flat[i + 1] });
  if (pts.length < 6) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, len = 0;
  pts.forEach((p, i) => {
    minX = Math.min(minX, p.x), minY = Math.min(minY, p.y), maxX = Math.max(maxX, p.x), maxY = Math.max(maxY, p.y);
    if (i) len += dist(p, pts[i - 1]);
  });
  const w = maxX - minX, h = maxY - minY, diag = Math.hypot(w, h);
  if (diag * scale < 24) return null; // too small: handwriting, not a diagram
  const step = Math.max(0.5, 2 / scale);
  const start = pts[0];
  // drawn past the start (a circle that overlaps itself): cut the overlap off where the pen came back round
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    run += dist(pts[i], pts[i - 1]);
    if (run > 0.6 * len && dist(pts[i], start) < 0.12 * diag) {
      let j = i;
      while (j + 1 < pts.length && dist(pts[j + 1], start) < dist(pts[j], start)) j++; // closest approach
      pts.length = j + 1;
      len = run;
      break;
    }
  }
  const end = pts[pts.length - 1];
  const gap = dist(start, end);

  // ---- open shapes ----
  if (gap > 0.25 * diag) {
    // straight line
    // (path length is only a loose check: a shaky hand adds length without bending the line)
    if (len / gap < 1.35 && fitError(pts, [start, end], false) < Math.max(0.045 * gap, 3 / scale)) {
      return { kind: 'line', points: densify([start, snapAngle(start, end)], step, false) };
    }
    // arrow drawn in one go: shaft, then the head at its tip (A → B → barb → B → barb, or A → B → barb …)
    const s = simplify(pts, 0.07 * diag);
    if (s.length >= 3 && s.length <= 6) {
      const A = s[0], B = s[1];
      const shaft = dist(A, B);
      const head = s.slice(2);
      if (shaft > 0.6 * diag && head.every((q) => dist(q, B) < 0.45 * shaft) && fitError(pts.slice(0, Math.ceil(pts.length * 0.5)), [A, B], false) < 0.08 * shaft) {
        const tip = snapAngle(A, B);
        const ang = Math.atan2(tip.y - A.y, tip.x - A.x);
        const barb = Math.min(0.3 * shaft, Math.max(...head.map((q) => dist(q, B)), 12 / scale));
        const wing = (sgn: number) => ({ x: tip.x - Math.cos(ang - sgn * 0.5) * barb, y: tip.y - Math.sin(ang - sgn * 0.5) * barb });
        return { kind: 'arrow', points: densify([A, tip, wing(1), tip, wing(-1)], step, false) };
      }
    }
    return null;
  }

  // ---- closed shapes ----
  if (len < 1.6 * diag) return null; // a hook or a short scribble, not a closed outline
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const rx = Math.max(w / 2, 1e-6), ry = Math.max(h / 2, 1e-6);
  let ellErr = 0;
  for (const p of pts) ellErr += Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1);
  ellErr /= pts.length;

  // corners: simplify the closed outline (drop the closing gap first)
  let poly = simplify(pts, 0.08 * diag);
  if (poly.length > 2 && dist(poly[0], poly[poly.length - 1]) < 0.25 * diag) {
    const a = poly[0], b = poly[poly.length - 1];
    poly = [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ...poly.slice(1, -1)];
  }
  // a start point in the middle of an edge is not a corner
  if (poly.length > 3) {
    const prev = poly[poly.length - 1], next = poly[1];
    if (segDist(poly[0], prev, next) < 0.06 * diag) poly = poly.slice(1);
  }
  const polyErr = poly.length >= 3 ? fitError(pts, poly, true) / diag : Infinity;
  const polygonFits = poly.length >= 3 && poly.length <= 5 && polyErr < 0.07;

  if (polygonFits && (ellErr > 0.06 || polyErr < ellErr * 0.6)) {
    if (poly.length === 3) return { kind: 'triangle', points: densify(poly, step, true) };
    if (poly.length === 4) {
      const angles = poly.map((p, i) => edgeAngle(p, poly[(i + 1) % 4]));
      const box = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
      if (angles.every((a) => nearAxis(a, 15))) return { kind: 'rectangle', points: densify(box, step, true) };
      if (angles.every((a) => Math.abs((a % 90) - 45) < 18)) {
        const dia = [{ x: cx, y: minY }, { x: maxX, y: cy }, { x: cx, y: maxY }, { x: minX, y: cy }];
        return { kind: 'diamond', points: densify(dia, step, true) };
      }
      return { kind: 'polygon', points: densify(poly, step, true) };
    }
    return { kind: 'polygon', points: densify(poly, step, true) };
  }
  if (ellErr < 0.11) {
    const circle = Math.max(w, h) / Math.max(1e-6, Math.min(w, h)) < 1.2;
    const Rx = circle ? (rx + ry) / 2 : rx, Ry = circle ? (rx + ry) / 2 : ry;
    // start where the user started, going the same way round
    const a0 = Math.atan2((start.y - cy) / Ry, (start.x - cx) / Rx);
    const mid = pts[Math.floor(pts.length / 4)];
    const dir = Math.sign((start.x - cx) * (mid.y - cy) - (start.y - cy) * (mid.x - cx)) || 1;
    const n = Math.max(48, Math.min(720, Math.ceil((Math.PI * (Rx + Ry)) / step)));
    const out: number[] = [];
    for (let k = 0; k <= n + 2; k++) {
      const t = a0 + (dir * 2 * Math.PI * k) / n;
      out.push(cx + Rx * Math.cos(t), cy + Ry * Math.sin(t), 0.5);
    }
    return { kind: circle ? 'circle' : 'ellipse', points: out };
  }
  return null;
}

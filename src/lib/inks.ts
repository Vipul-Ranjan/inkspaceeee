import type { StrokeKind } from '../types';

/**
 * Pen and pencil types. A stroke stores its type in `variant`; strokes without one (everything drawn
 * before this feature) keep the original look.
 */
export type PenVariant = 'classic' | 'ballpoint' | 'fineliner' | 'fountain' | 'brush' | 'marker' | 'calligraphy';
export type PencilVariant = 'hard' | 'medium' | 'soft';
export type InkVariant = PenVariant | PencilVariant;

export const PEN_VARIANTS: { id: PenVariant; label: string; hint: string }[] = [
  { id: 'classic', label: 'Gel', hint: 'Smooth, gently pressure-sensitive (the original pen)' },
  { id: 'ballpoint', label: 'Ballpoint', hint: 'Even, slightly pressure-sensitive – everyday notes' },
  { id: 'fineliner', label: 'Fineliner', hint: 'Constant width – diagrams, tables, maths' },
  { id: 'fountain', label: 'Fountain', hint: 'Strong pressure response, tapered ends' },
  { id: 'brush', label: 'Brush', hint: 'Very expressive, thin-to-thick strokes' },
  { id: 'marker', label: 'Marker', hint: 'Bold and flat, slightly see-through' },
  { id: 'calligraphy', label: 'Calligraphy', hint: 'Angled nib: thick down-strokes, thin cross-strokes' },
];
export const PENCIL_VARIANTS: { id: PencilVariant; label: string; hint: string }[] = [
  { id: 'hard', label: 'Hard (2H)', hint: 'Light, crisp lines' },
  { id: 'medium', label: 'Medium (HB)', hint: 'Everyday pencil' },
  { id: 'soft', label: 'Soft (4B)', hint: 'Dark, grainy, pressure-sensitive' },
];

/** Opacity a new stroke gets for its tool/variant. */
export function inkOpacity(kind: StrokeKind, variant?: InkVariant) {
  if (kind === 'highlighter') return 0.4;
  if (kind === 'pencil') return variant === 'hard' ? 0.6 : variant === 'soft' ? 0.95 : variant === 'medium' ? 0.8 : 0.9;
  return variant === 'marker' ? 0.85 : 1;
}

/** perfect-freehand options per variant (undefined = the pre-existing look). */
export function variantOptions(variant: InkVariant | undefined, size: number, realPressure: boolean) {
  const sim = !realPressure;
  switch (variant) {
    case 'ballpoint':
      return { size, thinning: realPressure ? 0.2 : 0.1, smoothing: 0.5, streamline: 0.5, simulatePressure: sim, last: true };
    case 'fineliner':
      return { size, thinning: 0, smoothing: 0.5, streamline: 0.5, simulatePressure: false, last: true };
    case 'fountain':
      return { size, thinning: realPressure ? 0.75 : 0.6, smoothing: 0.6, streamline: 0.5, simulatePressure: sim, start: { taper: size * 2.5, cap: true }, end: { taper: size * 4, cap: true }, last: true };
    case 'brush':
      return { size: size * 1.4, thinning: realPressure ? 0.9 : 0.75, smoothing: 0.65, streamline: 0.55, simulatePressure: sim, start: { taper: size * 4, cap: true }, end: { taper: size * 7, cap: true }, last: true };
    case 'marker':
      return { size: size * 1.6, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false, last: true };
    case 'hard':
      return { size: size * 0.8, thinning: realPressure ? 0.35 : 0.1, smoothing: 0.4, streamline: 0.4, simulatePressure: sim, last: true };
    case 'medium':
      return { size, thinning: realPressure ? 0.5 : 0.15, smoothing: 0.4, streamline: 0.4, simulatePressure: sim, last: true };
    case 'soft':
      return { size: size * 1.3, thinning: realPressure ? 0.65 : 0.2, smoothing: 0.45, streamline: 0.4, simulatePressure: sim, last: true };
    default:
      return null;
  }
}

/** Calligraphy: sweep a 45° flat nib along the stroke (width depends on direction and pressure). */
export function calligraphyPath(points: number[], size: number): Path2D {
  const p = new Path2D();
  const a = -Math.PI / 4;
  for (let i = 0; i + 5 < points.length; i += 3) {
    const x1 = points[i], y1 = points[i + 1], x2 = points[i + 3], y2 = points[i + 4];
    const w1 = (size * (0.55 + 0.9 * points[i + 2])) / 2, w2 = (size * (0.55 + 0.9 * points[i + 5])) / 2;
    const c = Math.cos(a), s = Math.sin(a);
    p.moveTo(x1 + c * w1, y1 + s * w1);
    p.lineTo(x2 + c * w2, y2 + s * w2);
    p.lineTo(x2 - c * w2, y2 - s * w2);
    p.lineTo(x1 - c * w1, y1 - s * w1);
    p.closePath();
  }
  if (points.length < 6 && points.length >= 3) {
    const w = (size * (0.55 + 0.9 * (points[2] ?? 0.5))) / 2;
    p.moveTo(points[0] + Math.cos(a) * w, points[1] + Math.sin(a) * w);
    p.lineTo(points[0] - Math.cos(a) * w, points[1] - Math.sin(a) * w);
    p.lineTo(points[0] - Math.cos(a) * w + 1, points[1] - Math.sin(a) * w + 1);
    p.closePath();
  }
  return p;
}

// ---------- pencil grain ----------
const grain = new Map<string, HTMLCanvasElement>();
/** A small tile of graphite grain in the given colour (cached per colour). */
function grainTile(color: string, soft: boolean) {
  const key = color + (soft ? ':s' : ':h');
  let t = grain.get(key);
  if (!t) {
    t = document.createElement('canvas');
    t.width = t.height = 48;
    const g = t.getContext('2d')!;
    g.fillStyle = color;
    g.globalAlpha = soft ? 0.82 : 0.7;
    g.fillRect(0, 0, 48, 48);
    // deterministic speckle so a stroke looks the same everywhere (and in exports)
    let seed = 1234567;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < (soft ? 420 : 620); i++) {
      g.globalAlpha = 0.25 + rnd() * 0.6;
      g.fillRect(Math.floor(rnd() * 48), Math.floor(rnd() * 48), 1, 1 + Math.floor(rnd() * 2));
    }
    grain.set(key, t);
  }
  return t;
}

/** Fill style for a stroke: plain colour, or textured graphite for typed pencils. */
export function inkFill(ctx: CanvasRenderingContext2D, color: string, kind: StrokeKind, variant?: InkVariant): string | CanvasPattern {
  if (kind === 'pencil' && (variant === 'hard' || variant === 'medium' || variant === 'soft')) {
    return ctx.createPattern(grainTile(color, variant === 'soft'), 'repeat') ?? color;
  }
  return color;
}

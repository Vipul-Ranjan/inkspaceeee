import type { CSSProperties } from 'react';
import type { BackgroundKind, BgSettings, Camera } from '../types';

/**
 * Paper backgrounds, shared by the infinite canvas (CSS, never part of the ink layer),
 * blank pages (Konva shape under the ink) and exports (Canvas 2D). All sizes are world units.
 */

export const PAPER_PRESETS: { hex: string; label: string }[] = [
  { hex: '#ffffff', label: 'White' },
  { hex: '#f8fafc', label: 'Soft white' },
  { hex: '#fdfdf8', label: 'Ivory' },
  { hex: '#f8f1de', label: 'Cream' },
  { hex: '#fef9c3', label: 'Legal yellow' },
  { hex: '#e9f7ee', label: 'Eye-care green' },
  { hex: '#eaf2fe', label: 'Light blue' },
  { hex: '#e5e7eb', label: 'Grey' },
  { hex: '#1f2329', label: 'Dark paper' },
  { hex: '#1d3a2f', label: 'Chalkboard' },
];
export const LINE_PRESETS = ['#3b82f6', '#94a3b8', '#0f172a', '#ef4444', '#22c55e', '#a855f7', '#e5e7eb'];

export interface BgStyle {
  id: string;
  label: string;
  bg: BgSettings;
}
/** Tiles shown in the background picker (two are paper presets on top of a style). */
export const BG_STYLES: BgStyle[] = [
  { id: 'plain', label: 'Blank white', bg: { kind: 'plain', paper: '#ffffff' } },
  { id: 'lines', label: 'Ruled', bg: { kind: 'lines' } },
  { id: 'narrow', label: 'Narrow ruled', bg: { kind: 'narrow' } },
  { id: 'wide', label: 'Wide ruled', bg: { kind: 'wide' } },
  { id: 'graph', label: 'Graph (small)', bg: { kind: 'graph' } },
  { id: 'graphLarge', label: 'Graph (large)', bg: { kind: 'graphLarge' } },
  { id: 'grid', label: 'Square grid', bg: { kind: 'grid' } },
  { id: 'dots', label: 'Dotted', bg: { kind: 'dots' } },
  { id: 'cornell', label: 'Cornell notes', bg: { kind: 'cornell' } },
  { id: 'isometric', label: 'Isometric', bg: { kind: 'isometric' } },
  { id: 'dark', label: 'Dark paper', bg: { kind: 'lines', paper: '#1f2329' } },
  { id: 'cream', label: 'Cream paper', bg: { kind: 'lines', paper: '#f8f1de' } },
];

const SPACING: Record<BackgroundKind, number> = { plain: 32, lines: 32, narrow: 24, wide: 44, cornell: 32, graph: 8, graphLarge: 20, grid: 24, dots: 24, isometric: 24 };
const MAJOR_EVERY = 5; // graph paper: bold line every 5 squares
export const MARGIN_X = 64;
export const CORNELL_X = 220;
export const PAGE_HEADER = 88; // blank space at the top of a page

export const isRuled = (k: BackgroundKind) => k === 'lines' || k === 'narrow' || k === 'wide' || k === 'cornell';

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function isDarkColor(hex: string) {
  const rgb = hexToRgb(hex);
  if (!rgb) return false;
  const [r, g, b] = rgb.map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
}
const rgba = (hex: string, a: number) => {
  const rgb = hexToRgb(hex);
  return rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})` : hex;
};

export interface ResolvedBg {
  kind: BackgroundKind;
  paper: string;
  darkPaper: boolean;
  spacing: number;
  thickness: number;
  show: boolean;
  rule: string; // main line colour
  minor: string; // graph minor lines
  dot: string;
  margin: string; // red margin / cornell divider
}

/** Fill in defaults. `fallbackPaper` is used when the settings don't name a paper colour. */
export function resolveBg(bg: BgSettings, fallbackPaper = '#fdfdf8'): ResolvedBg {
  const paper = bg.paper || fallbackPaper;
  const darkPaper = isDarkColor(paper);
  const custom = bg.line && hexToRgb(bg.line) ? bg.line : null;
  const ruledDefault = darkPaper ? '#60a5fa' : '#3b82f6';
  const neutral = darkPaper ? '#ffffff' : '#0f172a';
  const ruled = isRuled(bg.kind);
  return {
    kind: bg.kind,
    paper,
    darkPaper,
    spacing: Math.max(4, bg.spacing || SPACING[bg.kind]),
    thickness: Math.max(0.5, Math.min(4, bg.thickness ?? 1)),
    show: bg.show !== false && bg.kind !== 'plain',
    rule: custom ? rgba(custom, 0.75) : ruled ? rgba(ruledDefault, darkPaper ? 0.22 : 0.28) : rgba(neutral, darkPaper ? 0.09 : 0.1),
    minor: custom ? rgba(custom, 0.3) : rgba(neutral, darkPaper ? 0.07 : 0.065),
    dot: custom ? rgba(custom, 0.8) : rgba(neutral, darkPaper ? 0.12 : 0.13),
    margin: bg.kind === 'cornell' ? (custom ? rgba(custom, 0.9) : rgba(ruledDefault, 0.6)) : darkPaper ? 'rgba(248,113,113,0.45)' : 'rgba(239,68,68,0.55)',
  };
}

/** Legacy boards only stored a style name; they keep looking exactly as before. */
export function boardBg(node: { background?: BackgroundKind; bg?: BgSettings } | undefined): { bg: BgSettings; custom: boolean } {
  if (node?.bg) return { bg: node.bg, custom: true };
  const kind = (node?.background as BackgroundKind) || 'dots';
  return { bg: { kind: kind in SPACING ? kind : 'dots' }, custom: false };
}
const legacyPaper = (k: BackgroundKind) => (isRuled(k) ? '#fdfdf8' : '#f8fafc');

/**
 * CSS background for the infinite canvas, following the camera.
 * In dark theme, boards that were never customised use a dark canvas; an explicitly chosen paper is honoured.
 */
export function cssBackground(bg: BgSettings, c: Camera, themeDark: boolean, custom: boolean): CSSProperties {
  const r = resolveBg(themeDark && !custom ? { ...bg, paper: '#111318' } : bg, legacyPaper(bg.kind));
  const base: CSSProperties = { backgroundColor: r.paper };
  if (!r.show) return base;
  const s = c.scale;
  const t = r.thickness;
  const fit = (step: number, min: number) => {
    let v = step * s;
    while (v < min) v *= 2;
    return v;
  };
  const pos = `${c.x}px ${c.y}px`;
  const dotR = Math.max(0.8, Math.min(2.2, 1.15 * t * Math.min(1.4, s)));
  switch (r.kind) {
    case 'dots': {
      const st = fit(r.spacing, 10);
      return { ...base, backgroundImage: `radial-gradient(${r.dot} ${dotR}px, transparent ${dotR + 0.4}px)`, backgroundSize: `${st}px ${st}px`, backgroundPosition: `${c.x - st / 2}px ${c.y - st / 2}px` };
    }
    case 'grid': {
      const st = fit(r.spacing, 10);
      return { ...base, backgroundImage: `linear-gradient(${r.rule} ${t}px, transparent ${t}px), linear-gradient(90deg, ${r.rule} ${t}px, transparent ${t}px)`, backgroundSize: `${st}px ${st}px`, backgroundPosition: pos };
    }
    case 'graph':
    case 'graphLarge': {
      const mi = r.spacing * s, ma = fit(r.spacing * MAJOR_EVERY, 14);
      const layers = [`linear-gradient(${r.rule} ${t}px, transparent ${t}px)`, `linear-gradient(90deg, ${r.rule} ${t}px, transparent ${t}px)`];
      const sizes = [`${ma}px ${ma}px`, `${ma}px ${ma}px`];
      if (mi >= 5) {
        const tm = Math.max(0.6, t * 0.8);
        layers.push(`linear-gradient(${r.minor} ${tm}px, transparent ${tm}px)`, `linear-gradient(90deg, ${r.minor} ${tm}px, transparent ${tm}px)`);
        sizes.push(`${mi}px ${mi}px`, `${mi}px ${mi}px`);
      }
      return { ...base, backgroundImage: layers.join(','), backgroundSize: sizes.join(','), backgroundPosition: layers.map(() => pos).join(',') };
    }
    case 'isometric': {
      const w = fit(r.spacing, 10), h = w * Math.sqrt(3);
      const dot = `radial-gradient(${r.dot} ${dotR}px, transparent ${dotR + 0.4}px)`;
      return { ...base, backgroundImage: `${dot}, ${dot}`, backgroundSize: `${w}px ${h}px, ${w}px ${h}px`, backgroundPosition: `${c.x - w / 2}px ${c.y - h / 2}px, ${c.x}px ${c.y}px` };
    }
    case 'lines':
    case 'narrow':
    case 'wide':
    case 'cornell': {
      const ls = fit(r.spacing, 7);
      const mx = (r.kind === 'cornell' ? CORNELL_X : MARGIN_X) * s + c.x;
      const mw = Math.max(1, 1.5 * t * Math.min(1, s));
      return {
        ...base,
        backgroundImage: `linear-gradient(90deg, transparent ${mx}px, ${r.margin} ${mx}px, ${r.margin} ${mx + mw}px, transparent ${mx + mw}px), linear-gradient(${r.rule} ${t}px, transparent ${t}px)`,
        backgroundSize: `100% 100%, 100% ${ls}px`,
        backgroundPosition: `0 0, 0 ${c.y + (r.spacing - 1) * s}px`,
        backgroundRepeat: 'no-repeat, repeat',
      };
    }
    default:
      return base;
  }
}

export interface PatternOpts {
  /** Page mode: anchor at the page corner, leave a header band, and lay out Cornell as a printed page. */
  page?: boolean;
  fallbackPaper?: string;
  fillPaper?: boolean;
}

/** Canvas 2D drawing of a background inside rect r (world units). */
export function drawPattern(ctx: CanvasRenderingContext2D, bg: BgSettings, r: { x: number; y: number; w: number; h: number }, opts: PatternOpts = {}) {
  const rb = resolveBg(bg, opts.fallbackPaper ?? (opts.page ? '#ffffff' : legacyPaper(bg.kind)));
  ctx.save();
  if (opts.fillPaper) {
    ctx.fillStyle = rb.paper;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  if (!rb.show) return ctx.restore();
  const ox = opts.page ? r.x : 0, oy = opts.page ? r.y : 0;
  const top = opts.page ? r.y + PAGE_HEADER : r.y;
  const bottom = opts.page && rb.kind === 'cornell' ? r.y + r.h * 0.8 : r.y + r.h;
  const first = (start: number, origin: number, step: number) => origin + Math.ceil((start - origin) / step) * step;
  const t = rb.thickness;
  const hline = (y: number) => {
    ctx.beginPath();
    ctx.moveTo(r.x, y + t / 2);
    ctx.lineTo(r.x + r.w, y + t / 2);
    ctx.stroke();
  };
  const vline = (x: number, y1 = r.y, y2 = r.y + r.h) => {
    ctx.beginPath();
    ctx.moveTo(x + t / 2, y1);
    ctx.lineTo(x + t / 2, y2);
    ctx.stroke();
  };
  const step = rb.spacing;
  ctx.lineWidth = t;
  switch (rb.kind) {
    case 'lines':
    case 'narrow':
    case 'wide':
    case 'cornell': {
      ctx.strokeStyle = rb.rule;
      for (let y = first(top, oy - 1, step); y < bottom; y += step) hline(y);
      const mx = ox + (rb.kind === 'cornell' ? (opts.page ? r.w * 0.28 : CORNELL_X) : MARGIN_X);
      if (mx > r.x && mx < r.x + r.w) {
        ctx.strokeStyle = rb.margin;
        ctx.lineWidth = 1.5 * t;
        vline(mx, opts.page ? top - step : r.y, bottom);
      }
      if (opts.page && rb.kind === 'cornell') {
        ctx.strokeStyle = rb.margin;
        ctx.lineWidth = 1.5 * t;
        hline(bottom);
        ctx.fillStyle = rb.margin;
        ctx.font = '12px Inter, system-ui, sans-serif';
        ctx.fillText('Cues', r.x + 12, top - step + 18);
        ctx.fillText('Notes', mx + 12, top - step + 18);
        ctx.fillText('Summary', r.x + 12, bottom + 22);
      }
      break;
    }
    case 'grid':
      ctx.strokeStyle = rb.rule;
      for (let x = first(r.x, ox, step); x < r.x + r.w; x += step) vline(x);
      for (let y = first(r.y, oy, step); y < r.y + r.h; y += step) hline(y);
      break;
    case 'graph':
    case 'graphLarge': {
      ctx.strokeStyle = rb.minor;
      ctx.lineWidth = Math.max(0.6, t * 0.8);
      for (let x = first(r.x, ox, step); x < r.x + r.w; x += step) vline(x);
      for (let y = first(r.y, oy, step); y < r.y + r.h; y += step) hline(y);
      ctx.strokeStyle = rb.rule;
      ctx.lineWidth = t;
      const M = step * MAJOR_EVERY;
      for (let x = first(r.x, ox, M); x < r.x + r.w; x += M) vline(x);
      for (let y = first(r.y, oy, M); y < r.y + r.h; y += M) hline(y);
      break;
    }
    case 'dots': {
      ctx.fillStyle = rb.dot;
      const d = 1.15 * t;
      for (let x = first(r.x, ox, step); x < r.x + r.w; x += step)
        for (let y = first(r.y, oy, step); y < r.y + r.h; y += step) {
          ctx.beginPath();
          ctx.arc(x, y, d, 0, Math.PI * 2);
          ctx.fill();
        }
      break;
    }
    case 'isometric': {
      ctx.fillStyle = rb.dot;
      const rowH = (step * Math.sqrt(3)) / 2;
      const d = 1.15 * t;
      for (let row = Math.ceil((r.y - oy) / rowH); oy + row * rowH < r.y + r.h; row++) {
        const shift = Math.abs(row) % 2 ? step / 2 : 0;
        for (let x = first(r.x, ox + shift, step); x < r.x + r.w; x += step) {
          ctx.beginPath();
          ctx.arc(x, oy + row * rowH, d, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
  }
  ctx.restore();
}

/** Writing-line geometry for the straight highlighter. */
export function rulingOf(bg: BgSettings, originY: number) {
  return isRuled(bg.kind) && bg.show !== false ? { gap: resolveBg(bg).spacing, originY } : null;
}

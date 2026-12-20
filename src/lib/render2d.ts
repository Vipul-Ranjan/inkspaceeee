import type { BackgroundKind, CanvasElement } from '../types';
import { elementBounds, strokePath, unionBounds, type Rect } from './geometry';
import { loadImage } from './assets';

/**
 * Viewport-independent renderer used for PNG/PDF export and annotated-PDF export.
 * Mirrors what the Konva canvas draws, using plain Canvas 2D.
 */
export interface RenderOpts {
  region?: Rect; // world rect to render; default = bounds of elements
  pixelRatio?: number;
  background?: string | null; // null = transparent
  padding?: number;
  skipTypes?: CanvasElement['type'][];
  maxPixels?: number;
  pattern?: BackgroundKind; // draw notebook lines / grid / dots behind content
}

export async function renderElements(elements: CanvasElement[], opts: RenderOpts = {}): Promise<HTMLCanvasElement | null> {
  const els = elements.filter((e) => !e.deleted && !opts.skipTypes?.includes(e.type)).sort((a, b) => a.z - b.z);
  const pad = opts.padding ?? 32;
  let region = opts.region;
  if (!region) {
    const u = unionBounds(els.map(elementBounds));
    if (!u) return null;
    region = { x: u.x - pad, y: u.y - pad, w: u.w + pad * 2, h: u.h + pad * 2 };
  }
  let pr = opts.pixelRatio ?? 2;
  const maxPx = opts.maxPixels ?? 16_000_000; // browsers cap canvas area
  if (region.w * region.h * pr * pr > maxPx) pr = Math.sqrt(maxPx / (region.w * region.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(region.w * pr));
  c.height = Math.max(1, Math.round(region.h * pr));
  const ctx = c.getContext('2d')!;
  if (opts.background) {
    ctx.fillStyle = opts.background;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.scale(pr, pr);
  ctx.translate(-region.x, -region.y);
  if (opts.pattern) drawPattern(ctx, opts.pattern, region);

  // preload images
  const imgs = new Map<string, HTMLImageElement>();
  await Promise.all(
    els
      .filter((e) => e.type === 'image' || e.type === 'pdfpage')
      .map(async (e) => {
        const id = (e as { assetId: string }).assetId;
        try {
          imgs.set(id, await loadImage(id));
        } catch {
          /* missing asset: drawn as placeholder */
        }
      }),
  );

  for (const e of els) {
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate((e.rotation * Math.PI) / 180);
    ctx.scale(e.scaleX, e.scaleY);
    drawOne(ctx, e, imgs);
    ctx.restore();
  }
  return c;
}

function drawOne(ctx: CanvasRenderingContext2D, e: CanvasElement, imgs: Map<string, HTMLImageElement>) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (e.type) {
    case 'stroke':
      ctx.globalAlpha = e.opacity;
      ctx.fillStyle = e.color;
      ctx.fill(strokePath(e));
      break;
    case 'line':
    case 'arrow': {
      const [x1, y1, x2, y2] = e.points;
      ctx.strokeStyle = e.color;
      ctx.fillStyle = e.color;
      ctx.lineWidth = e.size;
      if (e.dash) ctx.setLineDash([e.size * 3, e.size * 2]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (e.type === 'arrow') {
        ctx.setLineDash([]);
        const len = 8 + e.size * 2.5;
        const a = Math.atan2(y2 - y1, x2 - x1);
        ctx.beginPath();
        ctx.moveTo(x2 + Math.cos(a) * e.size * 0.5, y2 + Math.sin(a) * e.size * 0.5);
        ctx.lineTo(x2 - Math.cos(a) * len + Math.cos(a + Math.PI / 2) * len / 2, y2 - Math.sin(a) * len + Math.sin(a + Math.PI / 2) * len / 2);
        ctx.lineTo(x2 - Math.cos(a) * len - Math.cos(a + Math.PI / 2) * len / 2, y2 - Math.sin(a) * len - Math.sin(a + Math.PI / 2) * len / 2);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'rect':
    case 'ellipse':
    case 'diamond': {
      ctx.beginPath();
      if (e.type === 'rect') ctx.roundRect(0, 0, e.width, e.height, Math.min(10, e.width / 6, e.height / 6));
      else if (e.type === 'ellipse') ctx.ellipse(e.width / 2, e.height / 2, e.width / 2, e.height / 2, 0, 0, Math.PI * 2);
      else {
        ctx.moveTo(e.width / 2, 0);
        ctx.lineTo(e.width, e.height / 2);
        ctx.lineTo(e.width / 2, e.height);
        ctx.lineTo(0, e.height / 2);
        ctx.closePath();
      }
      if (e.fill !== 'transparent') {
        ctx.fillStyle = e.fill;
        ctx.fill();
      }
      ctx.strokeStyle = e.stroke;
      ctx.lineWidth = e.size;
      ctx.stroke();
      if (e.text) drawText(ctx, e.text, 8, 0, e.width - 16, e.fontSize ?? 18, e.stroke, 1.2, 'center', e.height);
      break;
    }
    case 'text':
      drawText(ctx, e.text, 0, 0, e.width, e.fontSize, e.color, 1.3, 'left', undefined, e.bold);
      break;
    case 'sticky':
      ctx.shadowColor = 'rgba(0,0,0,0.18)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = e.fill;
      ctx.beginPath();
      ctx.roundRect(0, 0, e.width, e.height, 4);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      drawText(ctx, e.text, 16, 16, e.width - 32, e.fontSize, '#1f2937', 1.35);
      break;
    case 'image':
    case 'pdfpage': {
      const img = imgs.get(e.assetId);
      if (e.type === 'pdfpage') {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, e.width, e.height);
      }
      if (img) ctx.drawImage(img, 0, 0, e.width, e.height);
      else {
        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(0, 0, e.width, e.height);
      }
      break;
    }
  }
}

function drawText(
  ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, color: string,
  lh: number, align: 'left' | 'center' = 'left', boxH?: number, bold?: boolean,
) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px Inter, system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (ctx.measureText(t).width > width && line) {
        lines.push(line);
        line = word;
      } else line = t;
    }
    lines.push(line);
  }
  const total = lines.length * size * lh;
  let yy = boxH !== undefined ? y + (boxH - total) / 2 : y;
  for (const l of lines) {
    const w = ctx.measureText(l).width;
    ctx.fillText(l, align === 'center' ? x + (width - w) / 2 : x, yy + (size * (lh - 1)) / 2);
    yy += size * lh;
  }
}

function drawPattern(ctx: CanvasRenderingContext2D, kind: BackgroundKind, r: Rect) {
  ctx.save();
  if (kind === 'lines') {
    ctx.fillStyle = '#fdfdf8';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = 'rgba(59,130,246,0.28)';
    ctx.lineWidth = 1;
    for (let y = Math.ceil(r.y / 32) * 32 - 1; y < r.y + r.h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(r.x, y + 0.5);
      ctx.lineTo(r.x + r.w, y + 0.5);
      ctx.stroke();
    }
    if (64 > r.x && 64 < r.x + r.w) {
      ctx.strokeStyle = 'rgba(239,68,68,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(64.75, r.y);
      ctx.lineTo(64.75, r.y + r.h);
      ctx.stroke();
    }
  } else if (kind === 'grid') {
    ctx.strokeStyle = 'rgba(15,23,42,0.10)';
    ctx.lineWidth = 1;
    for (let x = Math.ceil(r.x / 24) * 24; x < r.x + r.w; x += 24) (ctx.beginPath(), ctx.moveTo(x, r.y), ctx.lineTo(x, r.y + r.h), ctx.stroke());
    for (let y = Math.ceil(r.y / 24) * 24; y < r.y + r.h; y += 24) (ctx.beginPath(), ctx.moveTo(r.x, y), ctx.lineTo(r.x + r.w, y), ctx.stroke());
  }
  ctx.restore();
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/png', q?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type, q));
}

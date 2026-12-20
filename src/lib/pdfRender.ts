import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfPageElement } from '../types';
import { deleteAssets, getAsset, getMeta, putAsset, setMeta } from './db';
import { loadAssetBlob } from './assets';

/**
 * Lazy PDF page rendering.
 * Only the original PDF is stored and synced. A page bitmap is rendered the first time the page
 * scrolls into view, cached in this device's IndexedDB (never uploaded), and kept in a small
 * in-memory LRU so big PDFs don't exhaust memory.
 */
export async function pdfjs() {
  const lib = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  return lib;
}

const docs = new Map<string, Promise<PDFDocumentProxy>>();
export function pdfDoc(pdfAssetId: string): Promise<PDFDocumentProxy> {
  let d = docs.get(pdfAssetId);
  if (d) {
    docs.delete(pdfAssetId);
    docs.set(pdfAssetId, d); // LRU bump
    return d;
  }
  d = (async () => {
    const blob = await loadAssetBlob(pdfAssetId);
    if (!blob) throw new Error('Original PDF not available on this device yet');
    const lib = await pdfjs();
    return lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  })();
  d.catch(() => docs.delete(pdfAssetId));
  docs.set(pdfAssetId, d);
  while (docs.size > 3) {
    const [k, v] = docs.entries().next().value as [string, Promise<PDFDocumentProxy>];
    docs.delete(k);
    v.then((x) => x.destroy()).catch(() => {});
  }
  return d;
}

// one render at a time keeps the UI and pen input responsive
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

async function renderPage(pdfAssetId: string, index: number, targetWidthPx: number, type: 'image/jpeg' | 'canvas') {
  const doc = await pdfDoc(pdfAssetId);
  const page = await doc.getPage(index + 1);
  const vp1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: targetWidthPx / vp1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  if (type === 'canvas') return canvas;
  return new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/jpeg', 0.88));
}

class Lru<V> {
  private m = new Map<string, V>();
  constructor(private max: number) {}
  get(k: string) {
    const v = this.m.get(k);
    if (v !== undefined) {
      this.m.delete(k);
      this.m.set(k, v);
    }
    return v;
  }
  set(k: string, v: V) {
    this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
  }
  delete(k: string) {
    this.m.delete(k);
  }
}

const pages = new Lru<Promise<HTMLImageElement>>(40);
const RENDER_SCALE = 2.2;

export function pdfPageImage(el: Pick<PdfPageElement, 'pdfAssetId' | 'pageIndex' | 'width'>): Promise<HTMLImageElement> {
  const key = `pdfr:${el.pdfAssetId}:${el.pageIndex}`;
  let p = pages.get(key);
  if (!p) {
    p = (async () => {
      let rec = await getAsset(key);
      if (!rec) {
        const blob = (await serial(() => renderPage(el.pdfAssetId, el.pageIndex, Math.min(2400, el.width * RENDER_SCALE), 'image/jpeg'))) as Blob;
        rec = { id: key, mime: 'image/jpeg', blob, size: blob.size, createdAt: Date.now() };
        await putAsset(rec, false); // local cache only – never queued for upload
        noteCached(key);
      }
      const url = URL.createObjectURL(rec.blob);
      const img = new Image();
      img.src = url;
      await img.decode();
      URL.revokeObjectURL(url);
      return img;
    })();
    p.catch(() => pages.delete(key));
    pages.set(key, p);
  }
  return p;
}

export function usePdfPageImage(el: PdfPageElement, enabled: boolean) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    pdfPageImage(el)
      .then((i) => {
        if (alive) setImg(i);
        prefetchNeighbours(el);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [el.pdfAssetId, el.pageIndex, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { img, error };
}

const thumbs = new Lru<Promise<CanvasImageSource>>(300);
/** Small render for the page pane. Cached in IndexedDB on this device (works offline, never uploaded). */
export function pdfThumbnail(el: Pick<PdfPageElement, 'pdfAssetId' | 'pageIndex'>, widthPx: number): Promise<CanvasImageSource> {
  const key = `thumb:${el.pdfAssetId}:${el.pageIndex}:${widthPx}`;
  let p = thumbs.get(key);
  if (!p) {
    p = (async () => {
      const rec = await getAsset(key);
      if (rec) return blobToImage(rec.blob);
      const canvas = (await serial(() => renderPage(el.pdfAssetId, el.pageIndex, widthPx * 1.5, 'canvas'))) as HTMLCanvasElement;
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
      if (blob) {
        await putAsset({ id: key, mime: 'image/jpeg', blob, size: blob.size, createdAt: Date.now() }, false);
        noteCached(key);
      }
      return canvas;
    })();
    p.catch(() => thumbs.delete(key));
    thumbs.set(key, p);
  }
  return p;
}

async function blobToImage(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  await img.decode();
  URL.revokeObjectURL(url);
  return img;
}

// ---------- local render cache limits ----------
// Rendered pages (~150–300 KB each) and thumbnails (~5 KB) are disposable: they're re-rendered from the
// original PDF when needed. Keep the most recent ones so even 500-page PDFs don't fill the device.
const LIMITS = { 'pdfr:': 150, 'thumb:': 3000 } as const;
let order: string[] | null = null;
let trimTimer: number | undefined;
function noteCached(key: string) {
  void (async () => {
    order ??= (await getMeta<string[]>('renderCacheOrder')) ?? [];
    order = order.filter((k) => k !== key);
    order.push(key);
    clearTimeout(trimTimer);
    trimTimer = window.setTimeout(trimRenderCache, 2000);
  })();
}
export async function trimRenderCache() {
  order ??= (await getMeta<string[]>('renderCacheOrder')) ?? [];
  const drop: string[] = [];
  for (const [prefix, max] of Object.entries(LIMITS)) {
    const mine = order.filter((k) => k.startsWith(prefix));
    if (mine.length > max) drop.push(...mine.slice(0, mine.length - max));
  }
  if (drop.length) {
    await deleteAssets(drop);
    const gone = new Set(drop);
    order = order.filter((k) => !gone.has(k));
    for (const k of drop) pages.delete(k);
  }
  await setMeta('renderCacheOrder', order);
}

/** Pre-render the neighbouring pages while the browser is idle, so paging feels instant. */
export function prefetchNeighbours(el: PdfPageElement) {
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 300));
  for (const i of [el.pageIndex + 1, el.pageIndex - 1]) {
    if (i < 0 || i >= el.pageCount) continue;
    idle(() => void pdfPageImage({ ...el, pageIndex: i }).catch(() => {}), { timeout: 3000 });
  }
}

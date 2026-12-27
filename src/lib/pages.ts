import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { BgSettings, CanvasElement, PageElement, PdfPageElement } from '../types';
import { elementBounds, intersects, uid } from './geometry';
import { canvasToBlob, renderElements } from './render2d';
import { loadAssetBlob, loadImage } from './assets';
import { useToasts } from './toast';
import { ensureDriveAccess, fb, getDriveToken } from './firebase';
import { DriveAuthError, drivePathOf, uploadExportToDrive } from './drive';
import { download } from './pdf';
import { viewportCenter } from './insert';
import { pdfPageImage, pdfThumbnail, pdfDoc } from './pdfRender';
import { anchoringEnabled } from './anchors';
import { hiddenPages } from '../store/board';

/**
 * Pages
 * -----
 * A page is an element on the board: either a PDF page (`pdfpage`, which only *references* a page of the
 * untouched original PDF) or a blank notebook page (`page`, with its own background). Each has a stable id.
 * Page order is the vertical order of the notebook column; every page operation lays the column out again
 * and moves each page's own ink/text/images (anything whose centre lies on the page) along with it, as one
 * undoable change. Because pages and ink are ordinary elements they sync through the existing element sync.
 */
export type AnyPage = PdfPageElement | PageElement;
export const isPage = (e: CanvasElement): e is AnyPage => e.type === 'pdfpage' || e.type === 'page';

export const A4 = { w: 794, h: 1123 }; // A4 portrait at 96 dpi
export const PAGE_GAP = 48;

const W = (p: AnyPage) => p.width * p.scaleX;
const H = (p: AnyPage) => p.height * p.scaleY;
const pageRect = (p: AnyPage) => ({ x: p.x, y: p.y, w: W(p), h: H(p) });

/** Pages in notebook order (top → bottom; side-by-side columns left → right). */
export function orderedPages(elements: Record<string, CanvasElement>): AnyPage[] {
  return Object.values(elements)
    .filter(isPage)
    .sort((a, b) => {
      const overlapX = a.x < b.x + W(b) && b.x < a.x + W(a);
      return overlapX ? a.y - b.y || a.x - b.x : a.x - b.x;
    });
}

/**
 * Page numbers in notebook order: "1", "2", "3", then sub-pages stacked below page 3 are "3.1", "3.2", … and the
 * next main page is "4". The first page is always a main page.
 */
export function pageNumbers(pages: AnyPage[]): string[] {
  let main = 0, sub = 0;
  return pages.map((p, i) => {
    if (i > 0 && p.sub) return `${main}.${++sub}`;
    sub = 0;
    return String(++main);
  });
}

/** Index just past page i's sub-pages (where the next main page starts). */
function endOfGroup(order: AnyPage[], i: number) {
  let j = i + 1;
  while (j < order.length && order[j].sub) j++;
  return j;
}

/** Ink, text, images… that belong to a page: their centre lies on it. */
export function contentsOf(p: AnyPage, elements: Record<string, CanvasElement>) {
  const r = pageRect(p);
  return Object.values(elements).filter((e) => {
    if (isPage(e)) return false;
    if (e.pageId) return e.pageId === p.id; // anchored: stable page id
    const b = elementBounds(e); // older (unanchored) ink: by position
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
  });
}
/** Everything overlapping the page – for rendering and export, so strokes crossing the edge show. */
export function overlapping(p: AnyPage, elements: Record<string, CanvasElement>) {
  const r = pageRect(p);
  return Object.values(elements).filter((e) => !isPage(e) && intersects(elementBounds(e), r));
}

/**
 * Lay pages out as one centred column in the given order, starting where the first page currently is.
 * `contents` maps page id → its content (computed before anything moved). Returns the moved elements.
 */
/** The open board's page arrangement: 'vertical' (one column, default) or 'horizontal' (one row). */
export function pageDirection(): 'vertical' | 'horizontal' {
  const ws = useWorkspace.getState();
  return (ws.currentBoardId && ws.nodes[ws.currentBoardId]?.pageLayout) || 'vertical';
}

function layout(order: AnyPage[], contents: Map<string, CanvasElement[]>, anchor?: { cx: number; y: number; left?: number }): CanvasElement[] {
  if (!order.length) return [];
  const a = anchor ?? { cx: order[0].x + W(order[0]) / 2, y: order[0].y, left: order[0].x };
  const row = pageDirection() === 'horizontal';
  const out: CanvasElement[] = [];
  let y = a.y;
  let colX = a.left ?? a.cx - W(order[0]) / 2, colW = 0;
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    // column: pages centred under each other · row: pages side by side, tops aligned, and
    // sub-pages (3.1, 3.2 …) stacked under their page in the same column
    let nx: number;
    if (!row) nx = a.cx - W(p) / 2;
    else {
      if (i > 0 && !p.sub) {
        colX += colW + PAGE_GAP;
        colW = 0;
        y = a.y;
      }
      nx = colX;
      colW = Math.max(colW, W(p));
    }
    const ny = y;
    const dx = nx - p.x, dy = ny - p.y;
    if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
      out.push({ ...p, x: nx, y: ny });
      // anchored annotations follow their page by themselves (only the page record is written);
      // older unanchored ones are moved once and become anchored in the process
      for (const c of contents.get(p.id) ?? []) if (!c.pageId || !anchoringEnabled()) out.push({ ...c, x: c.x + dx, y: c.y + dy } as CanvasElement);
    } else if (!(p.id in useBoard.getState().elements)) {
      out.push(p); // a new page that happens to be in place already
    }
    y = ny + H(p) + PAGE_GAP;
  }
  return out;
}

function contentsMap(pages: AnyPage[], elements: Record<string, CanvasElement>) {
  const m = new Map<string, CanvasElement[]>();
  for (const p of pages) m.set(p.id, contentsOf(p, elements));
  return m;
}

function anchorOf(pages: AnyPage[]) {
  if (pages.length) return { cx: pages[0].x + W(pages[0]) / 2, y: pages[0].y, left: pages[0].x };
  const c = viewportCenter();
  return { cx: c.x, y: c.y - 200, left: c.x - A4.w / 2 };
}

/**
 * Arrange this board's pages top-to-bottom or side by side. Pages keep their order and their ink
 * (only page records are written). The choice is stored on the board, so it syncs to other devices.
 */
export async function setPageLayout(dir: 'vertical' | 'horizontal') {
  const ws = useWorkspace.getState();
  const id = ws.currentBoardId;
  if (!id || pageDirection() === dir) return;
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement | null;
  const cur = currentPage(pages, st.camera, cnv?.clientWidth ?? 800, cnv?.clientHeight ?? 600);
  await ws.update(id, { pageLayout: dir });
  if (!pages.length) return;
  st.commit(layout(pages, contentsMap(pages, st.elements), anchorOf(pages)));
  const moved = cur ? (useBoard.getState().elements[cur.id] as AnyPage | undefined) : undefined;
  if (moved) goToPage(moved);
}

const lowestZ = () => Math.min(0, ...Object.values(useBoard.getState().elements).map((e) => e.z)) - 1;

// ---------- navigation ----------
export function goToPage(p: AnyPage) {
  const st = useBoard.getState();
  const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement | null;
  if (!cnv) return;
  let scale = st.camera.scale;
  const fit = (cnv.clientWidth - 80) / W(p);
  if (W(p) * scale > cnv.clientWidth - 40 || scale < fit * 0.4) scale = Math.min(1.5, fit);
  st.setCamera({ scale, x: cnv.clientWidth / 2 - (p.x + W(p) / 2) * scale, y: 104 - p.y * scale });
}

/** The page under the middle of the screen (or nearest to it). */
export function currentPage(pages: AnyPage[], cam: { x: number; y: number; scale: number }, viewW: number, viewH: number) {
  if (!pages.length) return null;
  const cx = (viewW / 2 - cam.x) / cam.scale, cy = (viewH / 2 - cam.y) / cam.scale;
  let best = pages[0], bestD = Infinity;
  for (const p of pages) {
    const dx = Math.max(p.x - cx, 0, cx - (p.x + W(p)));
    const dy = Math.max(p.y - cy, 0, cy - (p.y + H(p)));
    const d = Math.hypot(dx, dy);
    if (d < bestD) (best = p), (bestD = d);
  }
  return best;
}

/** Go to the previous / next / first / last page from the one on screen. False if the board has no pages. */
export function stepPage(to: 'prev' | 'next' | 'first' | 'last') {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  if (!pages.length) return false;
  const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement | null;
  const cur = currentPage(pages, st.camera, cnv?.clientWidth ?? 800, cnv?.clientHeight ?? 600);
  const i = cur ? pages.findIndex((p) => p.id === cur.id) : 0;
  const j = to === 'first' ? 0 : to === 'last' ? pages.length - 1 : to === 'prev' ? Math.max(0, i - 1) : Math.min(pages.length - 1, i + 1);
  goToPage(pages[j]);
  return true;
}

// ---------- add / delete / duplicate / reorder ----------
export interface NewPageOpts {
  bg?: BgSettings;
  landscape?: boolean;
  /**
   * Default: at the end. 'after' a page goes after its sub-pages (a new main page); 'below' stacks a
   * sub-page (3.1 …) right under the page; 'before' a sub-page adds another sub-page.
   */
  where?: { id: string; side: 'before' | 'after' | 'below' } | null;
}

export function addBlankPage(opts: NewPageOpts = {}): PageElement | undefined {
  const st = useBoard.getState();
  if (!st.boardId) return;
  const pages = orderedPages(st.elements);
  const ref = opts.where ? (st.elements[opts.where.id] as AnyPage | undefined) : pages[pages.length - 1];
  let w = A4.w, h = A4.h;
  if (opts.landscape) [w, h] = [A4.h, A4.w];
  else if (ref && opts.landscape === undefined && ref.type === 'pdfpage') [w, h] = [W(ref), H(ref)]; // match the PDF's paper size
  else if (ref && opts.landscape === undefined && ref.type === 'page') [w, h] = [W(ref), H(ref)];
  const bg: BgSettings = opts.bg ?? (ref?.type === 'page' ? ref.bg : { kind: 'plain', paper: '#ffffff' });
  const order = [...pages];
  const i = opts.where ? order.findIndex((p) => p.id === opts.where!.id) : -1;
  const side = opts.where?.side;
  const sub = i >= 0 && (side === 'below' || (side === 'before' && i > 0 && !!order[i].sub));
  const page: PageElement = {
    id: uid(), boardId: st.boardId, type: 'page', x: 0, y: 0, width: w, height: h, bg,
    rotation: 0, scaleX: 1, scaleY: 1, z: lowestZ(), locked: true, updatedAt: 0,
    ...(sub ? { sub: true } : {}),
  };
  if (i < 0) order.push(page);
  else order.splice(side === 'before' ? i : side === 'below' ? i + 1 : endOfGroup(order, i), 0, page);
  const anchor = anchorOf(pages);
  const changes = layout(order, contentsMap(pages, st.elements), anchor);
  if (!changes.some((c) => c.id === page.id)) changes.push({ ...page, x: anchor.cx - w / 2, y: anchor.y });
  st.commit(changes);
  const placed = changes.find((c) => c.id === page.id) as PageElement;
  setTimeout(() => goToPage(placed), 0);
  return placed;
}

export function deletePages(ids: string[]) {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  const doomed = new Set(ids);
  const cm = contentsMap(pages, st.elements);
  const gone: CanvasElement[] = [];
  for (const id of ids) {
    const p = st.elements[id];
    if (!p || !isPage(p)) continue;
    if (p.type === 'pdfpage') {
      // PDF pages are only hidden from the arrangement: the original PDF and the page's ink stay, restorable.
      gone.push({ ...p, hidden: true });
      for (const c of cm.get(id) ?? []) if (!c.pageId) gone.push({ ...c, deleted: true } as CanvasElement); // older unanchored ink
    } else gone.push({ ...p, deleted: true }, ...(cm.get(id) ?? []).map((c) => ({ ...c, deleted: true }) as CanvasElement));
  }
  if (!gone.length) return;
  const rest = pages.filter((p) => !doomed.has(p.id));
  st.commit([...gone, ...layout(rest, cm, anchorOf(pages))]);
  useToasts.getState().push(`${ids.length > 1 ? ids.length + ' pages' : 'Page'} deleted – Ctrl+Z to undo`, 'info');
}

export function duplicatePage(id: string) {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  const p = st.elements[id] as AnyPage | undefined;
  if (!p || !isPage(p)) return;
  const cm = contentsMap(pages, st.elements);
  let z = st.nextZ();
  const copy = { ...p, id: uid(), label: p.label ? p.label + ' (copy)' : undefined, z: lowestZ() } as AnyPage;
  const order = [...pages];
  const at = order.findIndex((q) => q.id === id);
  order.splice(p.sub ? at + 1 : endOfGroup(order, at), 0, copy); // a main page's copy goes after its sub-pages
  const changes = layout(order, cm, anchorOf(pages));
  const placed = (changes.find((c) => c.id === copy.id) as AnyPage | undefined) ?? copy;
  if (!changes.some((c) => c.id === copy.id)) changes.push(placed);
  // copy the original's content onto the new page at the same spot relative to the page
  for (const c of cm.get(id) ?? []) {
    changes.push({ ...c, id: uid(), z: z++, pageId: undefined, docId: undefined, rel: undefined, x: placed.x + (c.x - p.x), y: placed.y + (c.y - p.y) } as CanvasElement);
  }
  st.commit(changes);
}

/** Turn a page into a sub-page of the page before it (3 → 2.1), or back into a main page. */
export function setSubPage(id: string, sub: boolean) {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  const i = pages.findIndex((p) => p.id === id);
  if (i <= 0 || !!pages[i].sub === sub) return;
  const order = pages.map((p, j) => (j === i ? ({ ...p, sub: sub || undefined } as AnyPage) : p));
  const changes = layout(order, contentsMap(pages, st.elements), anchorOf(pages));
  if (!changes.some((c) => c.id === id)) changes.push(order[i]);
  else changes.forEach((c, k) => c.id === id && (changes[k] = { ...c, sub: sub || undefined } as CanvasElement));
  st.commit(changes);
}

/** Move page `id` to position `toIndex` in notebook order. Its ink travels with it. */
export function reorderPage(id: string, toIndex: number) {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  const from = pages.findIndex((p) => p.id === id);
  if (from < 0) return;
  const order = [...pages];
  const [p] = order.splice(from, 1);
  order.splice(Math.max(0, Math.min(order.length, toIndex)), 0, p);
  if (order.every((q, i) => q.id === pages[i].id)) return;
  st.commit(layout(order, contentsMap(pages, st.elements), anchorOf(pages)));
}

export function renamePage(id: string, label: string) {
  const st = useBoard.getState();
  const p = st.elements[id];
  if (p && isPage(p)) st.commit([{ ...p, label: label.trim() || undefined }]);
}

export function setPageBg(id: string, bg: BgSettings) {
  const st = useBoard.getState();
  const p = st.elements[id];
  if (p?.type === 'page') st.commit([{ ...p, bg }], { merge: true }); // slider drags = one undo step
}

/** Append freshly created pages (e.g. an imported PDF) to the end of the notebook column. */
export function appendPages(newPages: AnyPage[], where?: { id: string; side: 'before' | 'after' }) {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  const order = [...pages];
  const i = where ? order.findIndex((p) => p.id === where.id) : -1;
  order.splice(i < 0 ? order.length : where!.side === 'before' ? i : i + 1, 0, ...newPages);
  const anchor = anchorOf(pages.length ? pages : newPages);
  const changes = layout(order, contentsMap(pages, st.elements), anchor);
  const ids = new Set(changes.map((c) => c.id));
  for (const p of newPages) if (!ids.has(p.id)) changes.push(p);
  st.commit(changes);
  return changes.filter((c) => newPages.some((n) => n.id === c.id)) as AnyPage[];
}

// ---------- PDF safety ----------
/** Pages of an imported PDF that were deleted on this board (the original file is never modified). */
export function missingPdfPages(elements: Record<string, CanvasElement>) {
  const byDoc = new Map<string, { title: string; count: number; have: Set<number> }>();
  for (const h of hiddenPages()) if (h.type === 'pdfpage' && !byDoc.has(h.pdfAssetId)) byDoc.set(h.pdfAssetId, { title: h.title, count: h.pageCount, have: new Set() });
  for (const e of Object.values(elements)) {
    if (e.type !== 'pdfpage') continue;
    const d = byDoc.get(e.pdfAssetId) ?? { title: e.title, count: e.pageCount, have: new Set<number>() };
    d.have.add(e.pageIndex);
    byDoc.set(e.pdfAssetId, d);
  }
  return [...byDoc.entries()]
    .map(([pdfAssetId, d]) => ({ pdfAssetId, title: d.title, missing: Array.from({ length: d.count }, (_, i) => i).filter((i) => !d.have.has(i)) }))
    .filter((d) => d.missing.length);
}

/** Bring back deleted pages of a PDF from the untouched original, each after its nearest earlier page. */
export async function restorePdfPages(pdfAssetId: string) {
  const st = useBoard.getState();
  const info = missingPdfPages(st.elements).find((d) => d.pdfAssetId === pdfAssetId);
  if (!info) return;
  const hiddenHere = hiddenPages().filter((p): p is PdfPageElement => p.type === 'pdfpage' && p.pdfAssetId === pdfAssetId);
  const doc = await pdfDoc(pdfAssetId);
  const sample = Object.values(st.elements).find((e): e is PdfPageElement => e.type === 'pdfpage' && e.pdfAssetId === pdfAssetId) ?? hiddenHere[0];
  for (const idx of info.missing) {
    // a hidden page comes back as it was – same id, with its ink
    const h = hiddenHere.find((p) => p.pageIndex === idx);
    if (h) {
      const cur = useBoard.getState();
      const siblings = orderedPages(cur.elements).filter((p): p is PdfPageElement => p.type === 'pdfpage' && p.pdfAssetId === pdfAssetId);
      const before = siblings.filter((p) => p.pageIndex < idx).pop();
      appendPages([{ ...h, hidden: false }], before ? { id: before.id, side: 'after' } : siblings[0] ? { id: siblings[0].id, side: 'before' } : undefined);
      continue;
    }
    const page = await doc.getPage(idx + 1);
    const vp = page.getViewport({ scale: 1 });
    const cur = useBoard.getState();
    const siblings = orderedPages(cur.elements).filter((p): p is PdfPageElement => p.type === 'pdfpage' && p.pdfAssetId === pdfAssetId);
    const before = siblings.filter((p) => p.pageIndex < idx).pop();
    const el: PdfPageElement = {
      ...sample, id: uid(), assetId: '', pageIndex: idx, label: undefined, width: vp.width * (96 / 72), height: vp.height * (96 / 72),
      z: lowestZ(), updatedAt: 0, deleted: false,
    };
    appendPages([el], before ? { id: before.id, side: 'after' } : siblings[0] ? { id: siblings[0].id, side: 'before' } : undefined);
  }
  useToasts.getState().push(`Restored ${info.missing.length} page${info.missing.length > 1 ? 's' : ''} of “${info.title}”`, 'success');
}

export async function downloadOriginalPdf(pdfAssetId: string, title: string) {
  const blob = await loadAssetBlob(pdfAssetId);
  if (!blob) return useToasts.getState().push('The original PDF is not available on this device yet', 'error');
  download(blob, `${title}.pdf`);
}

// ---------- thumbnails ----------
export async function pageThumbnail(p: AnyPage, elements: Record<string, CanvasElement>, width = 132): Promise<string | null> {
  const scale = width / W(p);
  const c = document.createElement('canvas');
  c.width = Math.round(width);
  c.height = Math.round(H(p) * scale);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  if (p.type === 'pdfpage') {
    const img = (p.assetId ? await loadImage(p.assetId).catch(() => null) : null) ?? (await pdfThumbnail(p, c.width).catch(() => null));
    if (img) ctx.drawImage(img, 0, 0, c.width, c.height);
    const ink = overlapping(p, elements);
    if (ink.length) {
      const layer = await renderElements(ink, { region: pageRect(p), pixelRatio: scale, background: null, maxPixels: 400_000 });
      if (layer) ctx.drawImage(layer, 0, 0, c.width, c.height);
    }
  } else {
    const layer = await renderElements([p, ...overlapping(p, elements)], { region: pageRect(p), pixelRatio: scale, background: '#ffffff', maxPixels: 400_000 });
    if (layer) ctx.drawImage(layer, 0, 0, c.width, c.height);
  }
  return c.toDataURL('image/jpeg', 0.75);
}

// ---------- export ----------
/**
 * Every visible page (PDF and blank) in notebook order, with ink, as one new PDF built locally in the browser.
 * PDF pages are copied from the untouched original (text stays selectable); ink is laid on top.
 * `to: 'download'` saves a file; `to: 'drive'` uploads ONE copy to Google Drive (only when the user asks).
 */
export async function exportPagesPdf(to: 'download' | 'drive' = 'download') {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  if (!pages.length) return useToasts.getState().push('This board has no pages yet', 'info');
  if (to === 'drive') {
    if (!fb()?.auth.currentUser) return useToasts.getState().push('Sign in with Google first (top-right sync button)', 'error', 5000);
    // The Drive key lasts an hour. Ask Google for a fresh one now, while we're still inside the click –
    // after building the PDF the browser would block the Google window.
    if (!getDriveToken()) {
      try {
        await ensureDriveAccess();
        driveReconnectedLater();
      } catch (e) {
        return useToasts.getState().push('Couldn’t connect Google Drive: ' + (e as Error).message, 'error', 7000);
      }
    }
  }
  const tid = useToasts.getState().push('Building PDF of pages…', 'progress');
  try {
    const { PDFDocument, PDFName, PDFString, StandardFonts, degrees, rgb } = await import('pdf-lib');
    const out = await PDFDocument.create();
    const numbers = pageNumbers(pages);
    const font = await out.embedFont(StandardFonts.Helvetica);
    // null = pdf-lib can't use this PDF's pages (password-protected or unreadable): draw them as shown on screen
    const sources = new Map<string, Awaited<ReturnType<typeof PDFDocument.load>> | null>();
    let drawnAsImages = 0;
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      useToasts.getState().update(tid, `Building PDF – page ${i + 1}/${pages.length}`);
      const anns = overlapping(p, st.elements);
      if (p.type === 'pdfpage') {
        let src = sources.get(p.pdfAssetId);
        if (src === undefined) {
          const blob = await loadAssetBlob(p.pdfAssetId);
          if (!blob) throw new Error(`The original of “${p.title}” isn't on this device`);
          try {
            const doc = await PDFDocument.load(await blob.arrayBuffer(), { ignoreEncryption: true });
            // pdf-lib cannot decrypt: copying pages of a protected PDF gives blank pages
            src = doc.isEncrypted ? null : doc;
          } catch {
            src = null;
          }
          sources.set(p.pdfAssetId, src);
        }
        if (!src) {
          // the page exactly as Inkspace shows it (PDF.js decrypts it), with the ink on top
          const r = pageRect(p);
          const page = out.addPage([r.w * 0.75, r.h * 0.75]); // px → pt
          const c = await renderElements([p, ...anns], { region: r, pixelRatio: 3, background: '#ffffff' });
          if (c) page.drawImage(await out.embedJpg(await (await canvasToBlob(c, 'image/jpeg', 0.92)).arrayBuffer()), { x: 0, y: 0, width: r.w * 0.75, height: r.h * 0.75 });
          drawnAsImages++;
          continue;
        }
        const [copied] = await out.copyPages(src, [p.pageIndex]);
        const page = out.addPage(copied);
        if (!anns.length) continue;
        const c = await renderElements(anns, { region: pageRect(p), pixelRatio: 3, background: null });
        if (!c) continue;
        const png = await out.embedPng(await (await canvasToBlob(c)).arrayBuffer());
        const { width, height } = page.getSize();
        const rot = page.getRotation().angle % 360;
        if (rot === 0) page.drawImage(png, { x: 0, y: 0, width, height });
        else if (rot === 90) page.drawImage(png, { x: width, y: 0, width: height, height: width, rotate: degrees(90) });
        else if (rot === 180) page.drawImage(png, { x: width, y: height, width, height, rotate: degrees(180) });
        else page.drawImage(png, { x: 0, y: height, width: height, height: width, rotate: degrees(270) });
      } else {
        const r = pageRect(p);
        const page = out.addPage([r.w * 0.75, r.h * 0.75]); // px → pt
        const c = await renderElements([p, ...anns], { region: r, pixelRatio: 2.5, background: '#ffffff' });
        if (!c) continue;
        const img = await out.embedJpg(await (await canvasToBlob(c, 'image/jpeg', 0.92)).arrayBuffer());
        page.drawImage(img, { x: 0, y: 0, width: r.w * 0.75, height: r.h * 0.75 });
      }
    }
    // page numbers (1, 2, 3, 3.1, 3.2, 4 …): printed in each page's bottom-right corner, and as the PDF's
    // page labels so viewers show the same numbers in their page box and thumbnails
    out.getPages().forEach((page, i) => stampPageNumber(page, numbers[i], font, degrees, rgb));
    out.catalog.set(
      PDFName.of('PageLabels'),
      out.context.obj({ Nums: numbers.flatMap((n, i) => [i, out.context.obj({ P: PDFString.of(n) })]) }),
    );
    const ws = useWorkspace.getState();
    const name = ws.currentBoardId ? ws.nodes[ws.currentBoardId]?.name ?? 'pages' : 'pages';
    out.setTitle(name);
    const blob = new Blob([(await out.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
    if (to === 'drive') {
      const { useSync } = await import('./sync');
      const user = useSync.getState().user;
      if (!user) throw new Error('Sign in with Google first (top-right sync button)');
      useToasts.getState().update(tid, 'Saving a copy to Google Drive…');
      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`; // local time
      await uploadExportToDrive(user.uid, blob, `${name} (exported ${stamp}).pdf`, { boardId: ws.currentBoardId ?? undefined });
      useToasts.getState().update(tid, `Saved a copy to Google Drive → “${await drivePathOf(ws.currentBoardId ?? undefined)}”`, 'success', 5000);
    } else {
      download(blob, `${name}.pdf`);
      const note = drawnAsImages ? ` (${drawnAsImages} page${drawnAsImages > 1 ? 's' : ''} from a protected PDF saved as images)` : '';
      useToasts.getState().update(tid, `PDF with ${pages.length} pages downloaded${note}`, 'success', note ? 7000 : 3500);
    }
  } catch (e) {
    console.error(e);
    if (to === 'drive' && e instanceof DriveAuthError) {
      // token was revoked/expired mid-way: offer a one-click reconnect that retries the upload
      useToasts.getState().update(tid, 'Google Drive needs reconnecting.', 'error', 15000, {
        label: 'Reconnect & save',
        run: () => void exportPagesPdf('drive'),
      });
      return;
    }
    useToasts.getState().update(tid, 'PDF export failed: ' + (e as Error).message, 'error', 6000);
  }
}

/** Tell background sync (lazy-loaded) that Drive works again so waiting images/PDFs upload. */
function driveReconnectedLater() {
  void import('./sync').then((m) => m.driveReconnected());
}

type PdfLib = typeof import('pdf-lib');
/** Print `text` small and grey in the page's bottom-right corner as the page is displayed (honours /Rotate). */
function stampPageNumber(page: import('pdf-lib').PDFPage, text: string, font: import('pdf-lib').PDFFont, degrees: PdfLib['degrees'], rgb: PdfLib['rgb']) {
  const size = 9, margin = 16;
  const { width: W, height: H } = page.getSize();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const dispW = rot === 90 || rot === 270 ? H : W;
  // position in display coordinates (origin bottom-left of the page as shown) …
  const u = dispW - margin - font.widthOfTextAtSize(text, size), v = margin;
  // … mapped into the page's own coordinates
  const [x, y] = rot === 90 ? [W - v, u] : rot === 180 ? [W - u, H - v] : rot === 270 ? [v, H - u] : [u, v];
  page.drawText(text, { x, y, size, font, color: rgb(0.45, 0.45, 0.5), rotate: degrees(rot) });
}

export { pdfPageImage };

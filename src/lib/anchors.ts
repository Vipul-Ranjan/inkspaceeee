import type { CanvasElement, PageElement, PdfPageElement } from '../types';
import { elementBounds } from './geometry';

/**
 * Page anchoring
 * --------------
 * In memory every element has canvas ("world") coordinates – all drawing code works with those.
 * In storage (IndexedDB → Firestore) an annotation that sits on a page is saved *relative to that page*
 * with the page's stable id (and the PDF's id), so:
 *  - reordering pages writes only the page records (a few small Firestore writes, not every stroke);
 *  - ink drawn on another device lands on the right page even if pages were reordered meanwhile.
 * Older data (no `rel`) keeps working unchanged: it's read as plain canvas coordinates.
 */
type Page = PdfPageElement | PageElement;
export const isPageEl = (e: CanvasElement): e is Page => e.type === 'pdfpage' || e.type === 'page';

const PREF = 'ink.anchorInk';
/** On by default. Turning it off (rollback helper) stores new ink in the classic canvas coordinates. */
export const anchoringEnabled = () => localStorage.getItem(PREF) !== '0';
export const setAnchoring = (on: boolean) => localStorage.setItem(PREF, on ? '1' : '0');

/** The visible page whose area contains the element's centre. */
export function owningPage(el: CanvasElement, pages: Iterable<Page>): Page | undefined {
  const b = elementBounds(el);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  for (const p of pages) {
    if (p.hidden || p.deleted) continue;
    if (cx >= p.x && cx <= p.x + p.width * p.scaleX && cy >= p.y && cy <= p.y + p.height * p.scaleY) return p;
  }
  return undefined;
}

/** Canvas form → stored form. */
export function toStored(el: CanvasElement, pages: Iterable<Page>): CanvasElement {
  if (isPageEl(el) || el.deleted) {
    const { rel: _r, ...rest } = el;
    return rest as CanvasElement;
  }
  const owner = anchoringEnabled() ? owningPage(el, pages) : undefined;
  if (!owner) {
    const { rel: _r, pageId: _p, docId: _d, ...rest } = el;
    return rest as CanvasElement;
  }
  return {
    ...el,
    pageId: owner.id,
    docId: owner.type === 'pdfpage' ? owner.pdfAssetId : undefined,
    rel: 1,
    x: el.x - owner.x,
    y: el.y - owner.y,
  } as CanvasElement;
}

/** Stored form → canvas form. Returns null when it shouldn't be shown (its page is hidden or not here). */
export function toCanvas(raw: CanvasElement, pagesById: Map<string, Page>): CanvasElement | null {
  if (raw.deleted) return null;
  if (isPageEl(raw)) return raw.hidden ? null : raw;
  if (!raw.rel || !raw.pageId) return raw; // classic canvas coordinates (all older data)
  const page = pagesById.get(raw.pageId);
  if (!page || page.hidden || page.deleted) return null;
  const { rel: _r, ...rest } = raw;
  return { ...rest, x: page.x + raw.x, y: page.y + raw.y } as CanvasElement;
}

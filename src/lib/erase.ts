import { useBoard, type EraserTarget } from '../store/board';
import type { CanvasElement } from '../types';
import { elementBounds } from './geometry';
import { currentPage, isPage, orderedPages, type AnyPage } from './pages';

/** Whether the eraser (with its "erase only…" filter) may remove this element. */
export function erasable(e: CanvasElement, target: EraserTarget) {
  if (target === 'all') return true;
  if (e.type !== 'stroke') return false;
  return target === 'highlighter' ? e.kind === 'highlighter' : e.kind !== 'highlighter';
}

/** The page the view is centred on, or null on a board without pages. */
export function viewedPage(): AnyPage | null {
  const st = useBoard.getState();
  const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement | null;
  return currentPage(orderedPages(st.elements), st.camera, cnv?.clientWidth ?? 800, cnv?.clientHeight ?? 600);
}

export type ClearScope = 'page' | 'board';

/** Elements the eraser filter would clear from the viewed page, or from the whole board (also used without pages). */
export function clearableElements(target: EraserTarget, scope: ClearScope = 'page') {
  const st = useBoard.getState();
  const page = scope === 'page' ? viewedPage() : null;
  const out: CanvasElement[] = [];
  for (const e of Object.values(st.elements)) {
    if (isPage(e) || e.locked || !erasable(e, target)) continue;
    if (page) {
      if (e.pageId ? e.pageId !== page.id : !onPage(e, page)) continue;
    }
    out.push(e);
  }
  return out;
}

function onPage(e: CanvasElement, p: AnyPage) {
  const b = elementBounds(e);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  return cx >= p.x && cx <= p.x + p.width * p.scaleX && cy >= p.y && cy <= p.y + p.height * p.scaleY;
}

/** Remove what clearableElements() finds, as one undoable step. Returns how many were removed. */
export function clearWithEraser(target: EraserTarget, scope: ClearScope = 'page') {
  const els = clearableElements(target, scope);
  if (els.length) useBoard.getState().remove(els.map((e) => e.id));
  return els.length;
}

import { useEffect } from 'react';
import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { Tool } from '../types';
import { duplicateSelection } from './clipboard';
import { resetZoom, zoomBy, zoomToFit } from '../components/Overlays';
import { openShortcuts } from '../components/TopBar';
import { currentPage, goToPage, orderedPages } from './pages';
import { keyCombo } from './colorKeys';

function pageStep(to: 'prev' | 'next' | 'first' | 'last') {
  const st = useBoard.getState();
  const pages = orderedPages(st.elements);
  if (!pages.length) return false;
  const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement;
  const cur = currentPage(pages, st.camera, cnv.clientWidth, cnv.clientHeight);
  const i = cur ? pages.findIndex((p) => p.id === cur.id) : 0;
  const j = to === 'first' ? 0 : to === 'last' ? pages.length - 1 : to === 'prev' ? Math.max(0, i - 1) : Math.min(pages.length - 1, i + 1);
  goToPage(pages[j]);
  return true;
}

const KEYS: Record<string, Tool> = { s: 'lasso', v: 'select', h: 'hand', p: 'pen', b: 'pencil', m: 'highlighter', e: 'eraser', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', d: 'diamond', t: 'text', n: 'sticky', k: 'laser' };

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const st = useBoard.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (mod && k === 'z') {
        e.preventDefault();
        return e.shiftKey ? st.redo() : st.undo();
      }
      if (mod && k === 'y') return (e.preventDefault(), st.redo());
      if (mod && k === 'a') {
        e.preventDefault();
        return useBoard.setState({ tool: 'select', selected: Object.values(st.elements).filter((x) => !x.locked).map((x) => x.id) });
      }
      if (mod && k === 'd') return (e.preventDefault(), duplicateSelection());
      if (mod && (k === '=' || k === '+')) return (e.preventDefault(), zoomBy(1.25));
      if (mod && k === '-') return (e.preventDefault(), zoomBy(0.8));
      if (mod && k === '0') return (e.preventDefault(), resetZoom());
      if (mod && k === '\\') return (e.preventDefault(), useWorkspace.getState().setSidebar(!useWorkspace.getState().sidebarOpen));
      // colour keys (customisable in Pen settings → Colour keys): they win over the built-in single-key shortcuts
      const inkKey = st.tool === 'pencil' || st.tool === 'highlighter' ? st.tool : st.tool === 'text' ? 'text' : ['line', 'arrow', 'rect', 'ellipse', 'diamond'].includes(st.tool) ? 'shape' : 'pen';
      const combo = keyCombo(e);
      const bound = combo && st.colorKeys[inkKey === 'highlighter' ? 'highlighter' : 'ink'].find((c) => c.key === combo);
      if (bound) {
        e.preventDefault();
        return st.setStyle(inkKey, { color: bound.color });
      }
      if (mod) return;

      if (e.shiftKey && (e.code === 'Digit1')) return zoomToFit();
      if (e.key === '\\') return st.set({ toolbarMin: !st.toolbarMin });
      // pages
      const pageKeys: Record<string, 'prev' | 'next' | 'first' | 'last'> = { PageUp: 'prev', PageDown: 'next', Home: 'first', End: 'last' };
      if (pageKeys[e.key] && pageStep(pageKeys[e.key])) return e.preventDefault();
      // quick tool / colour / size keys (handy for tablet express keys)
      if (k === 'q') return st.setTool(st.prevTool);
      if (e.key === ',' || e.key === '.') {
        if (st.tool === 'eraser') return st.set({ eraserSize: Math.max(6, Math.min(80, st.eraserSize + (e.key === '.' ? 4 : -4))) });
        const cur = st.styles[inkKey].size;
        const next = e.key === '.' ? cur * 1.25 + 0.5 : Math.max(0.5, cur / 1.25 - 0.2);
        return st.setStyle(inkKey, { size: Math.round(next * 2) / 2 });
      }
      if (e.key === '?') return openShortcuts();
      if (e.key === 'Escape') return useBoard.setState({ selected: [], editingId: null });
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.selected.length) return (e.preventDefault(), st.remove(st.selected));
      if (st.selected.length && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        return st.commit(st.selected.map((id) => ({ ...st.elements[id], x: st.elements[id].x + dx, y: st.elements[id].y + dy })), { merge: true });
      }
      if ((e.key === ']' || e.key === '[') && st.selected.length) {
        const zs = Object.values(st.elements).map((x) => x.z);
        let z = e.key === ']' ? Math.max(...zs) : Math.min(...zs) - st.selected.length - 1;
        return st.commit(st.selected.map((id) => ({ ...st.elements[id], z: ++z })));
      }
      if (e.key === 'Enter' && st.selected.length === 1) {
        const el = st.elements[st.selected[0]];
        if (el && ['text', 'sticky', 'rect', 'ellipse', 'diamond'].includes(el.type)) {
          e.preventDefault();
          return useBoard.setState({ editingId: el.id, selected: [] });
        }
      }
      if (!e.altKey && !e.shiftKey && KEYS[k]) st.setTool(KEYS[k]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

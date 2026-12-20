import { useEffect } from 'react';
import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { Tool } from '../types';
import { duplicateSelection } from './clipboard';
import { resetZoom, zoomBy, zoomToFit } from '../components/Overlays';
import { openShortcuts } from '../components/TopBar';

const KEYS: Record<string, Tool> = { v: 'select', h: 'hand', p: 'pen', b: 'pencil', m: 'highlighter', e: 'eraser', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', d: 'diamond', t: 'text', n: 'sticky', k: 'laser' };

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
      if (mod) return;

      if (e.shiftKey && (e.code === 'Digit1')) return zoomToFit();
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

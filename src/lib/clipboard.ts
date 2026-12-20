import { useBoard } from '../store/board';
import type { CanvasElement } from '../types';
import { elementBounds, uid, unionBounds } from './geometry';
import { insertImageFiles, viewportCenter } from './insert';
import { importPdfFile } from './pdf';

const MARK = 'inkspace-elements:';
let internal: CanvasElement[] = [];

function selection() {
  const st = useBoard.getState();
  return st.selected.map((id) => st.elements[id]).filter(Boolean);
}

export function pasteElements(src: CanvasElement[], at?: { x: number; y: number }) {
  const st = useBoard.getState();
  if (!src.length || !st.boardId) return;
  const b = unionBounds(src.map(elementBounds))!;
  const dx = at ? at.x - (b.x + b.w / 2) : 24;
  const dy = at ? at.y - (b.y + b.h / 2) : 24;
  let z = st.nextZ();
  const copies = [...src].sort((a, b2) => a.z - b2.z).map((e) => ({ ...e, id: uid(), boardId: st.boardId!, x: e.x + dx, y: e.y + dy, z: z++, locked: false, deleted: false }) as CanvasElement);
  st.commit(copies);
  useBoard.setState({ selected: copies.map((c) => c.id), tool: 'select' });
}

export function duplicateSelection() {
  pasteElements(selection());
}

export function installClipboard() {
  document.addEventListener('copy', (e) => {
    if (isEditable(e.target)) return;
    const sel = selection();
    if (!sel.length) return;
    internal = sel;
    e.clipboardData?.setData('text/plain', MARK + JSON.stringify(sel));
    e.preventDefault();
  });
  document.addEventListener('cut', (e) => {
    if (isEditable(e.target)) return;
    const sel = selection();
    if (!sel.length) return;
    internal = sel;
    e.clipboardData?.setData('text/plain', MARK + JSON.stringify(sel));
    e.preventDefault();
    useBoard.getState().remove(sel.map((s) => s.id));
  });
  document.addEventListener('paste', async (e) => {
    if (isEditable(e.target)) return;
    const dt = e.clipboardData;
    if (!dt) return;
    const files = [...dt.files];
    if (files.length) {
      e.preventDefault();
      for (const f of files.filter((f) => f.type === 'application/pdf')) await importPdfFile(f);
      await insertImageFiles(files.filter((f) => f.type.startsWith('image/')));
      return;
    }
    const text = dt.getData('text/plain');
    if (text.startsWith(MARK)) {
      e.preventDefault();
      try {
        pasteElements(JSON.parse(text.slice(MARK.length)), viewportCenter());
      } catch {
        pasteElements(internal, viewportCenter());
      }
      return;
    }
    if (text.trim()) {
      e.preventDefault();
      const st = useBoard.getState();
      const c = viewportCenter();
      const s = st.styles.text;
      st.commit([{ id: uid(), boardId: st.boardId!, type: 'text', x: c.x - 180, y: c.y, rotation: 0, scaleX: 1, scaleY: 1, z: st.nextZ(), updatedAt: 0, text: text.trim(), width: 480, fontSize: s.size, color: s.color }]);
    }
  });
}

function isEditable(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

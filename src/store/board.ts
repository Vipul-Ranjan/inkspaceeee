import { create } from 'zustand';
import type { BackgroundKind, Camera, CanvasElement, EraserMode, SaveState, Tool } from '../types';
import { addSnapshot, getBoardElements, putElements } from '../lib/db';
import { uid } from '../lib/geometry';
import { notifyLocalChange } from '../lib/syncBus';

interface HistoryEntry {
  before: Record<string, CanvasElement | null>;
  after: Record<string, CanvasElement>;
}

export interface ToolStyle {
  color: string;
  size: number;
}

export const PALETTE = ['#111827', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#ffffff'];
export const HIGHLIGHTS = ['#fde047', '#86efac', '#93c5fd', '#f9a8d4', '#fdba74'];
export const STICKY_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#fed7aa', '#e9d5ff'];

interface BoardState {
  boardId: string | null;
  loading: boolean;
  elements: Record<string, CanvasElement>;
  selected: string[];
  tool: Tool;
  styles: Record<'pen' | 'pencil' | 'highlighter' | 'shape' | 'text', ToolStyle>;
  fill: string;
  stickyColor: string;
  eraserMode: EraserMode;
  eraserSize: number;
  background: BackgroundKind;
  camera: Camera;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  saveState: SaveState;
  editingId: string | null;
  draft: CanvasElement | null; // a text element being typed that isn't committed yet
  penOnly: boolean; // palm rejection: touch never draws, only pans/zooms
  straightHighlight: boolean; // highlighter draws ruler-straight lines
  version: number; // bumps on every change, for snapshotting

  load: (boardId: string, background?: BackgroundKind) => Promise<void>;
  /** Apply local edits (adds undo entry unless history=false). Deleted elements are passed with deleted:true. */
  commit: (els: CanvasElement[], opts?: { history?: boolean; merge?: boolean; before?: Record<string, CanvasElement | null> }) => void;
  /** Apply edits from the cloud without touching undo history or the outbox. */
  applyRemote: (els: CanvasElement[]) => void;
  remove: (ids: string[]) => void;
  undo: () => void;
  redo: () => void;
  setTool: (t: Tool) => void;
  setSelected: (ids: string[]) => void;
  setCamera: (c: Camera) => void;
  set: (p: Partial<BoardState>) => void;
  setStyle: (key: keyof BoardState['styles'], s: Partial<ToolStyle>) => void;
  nextZ: () => number;
  flush: () => Promise<void>;
}

const dirty = new Map<string, CanvasElement>();
let flushTimer: number | undefined;
let lastTs = 0;
const stamp = () => (lastTs = Math.max(Date.now(), lastTs + 1));

const savedPrefs = (() => {
  try {
    return JSON.parse(localStorage.getItem('ink.prefs') || '{}');
  } catch {
    return {};
  }
})();

export const useBoard = create<BoardState>((set, get) => ({
  boardId: null,
  loading: false,
  elements: {},
  selected: [],
  tool: 'pen',
  styles: savedPrefs.styles ?? {
    pen: { color: '#111827', size: 4 },
    pencil: { color: '#374151', size: 2 },
    highlighter: { color: '#fde047', size: 18 },
    shape: { color: '#111827', size: 2 },
    text: { color: '#111827', size: 22 },
  },
  fill: 'transparent',
  stickyColor: STICKY_COLORS[0],
  eraserMode: savedPrefs.eraserMode ?? 'stroke',
  eraserSize: 16,
  background: 'dots',
  camera: { x: 0, y: 0, scale: 1 },
  undoStack: [],
  redoStack: [],
  saveState: 'saved',
  editingId: null,
  draft: null,
  penOnly: savedPrefs.penOnly ?? false,
  straightHighlight: savedPrefs.straightHighlight ?? true,
  version: 0,

  async load(boardId, background) {
    await get().flush();
    set({ loading: true, boardId, selected: [], editingId: null, undoStack: [], redoStack: [] });
    const els = await getBoardElements(boardId);
    if (get().boardId !== boardId) return;
    const map: Record<string, CanvasElement> = {};
    for (const e of els) if (!e.deleted) map[e.id] = e;
    const cam = (() => {
      try {
        return JSON.parse(localStorage.getItem('ink.cam.' + boardId) || 'null');
      } catch {
        return null;
      }
    })();
    set({ elements: map, loading: false, background: background ?? 'dots', camera: cam ?? { x: 80, y: 80, scale: 1 } });
  },

  commit(els, opts = {}) {
    const { elements, undoStack } = get();
    const next = { ...elements };
    const entry: HistoryEntry = { before: {}, after: {} };
    for (const raw of els) {
      const e = { ...raw, updatedAt: stamp() } as CanvasElement;
      entry.before[e.id] = opts.before && e.id in opts.before ? opts.before[e.id] : (elements[e.id] ?? null);
      entry.after[e.id] = e;
      if (e.deleted) delete next[e.id];
      else next[e.id] = e;
      dirty.set(e.id, e);
    }
    const history = opts.history !== false;
    let stack = undoStack;
    if (history) {
      // merge consecutive drags of the same element set into one entry
      const last = undoStack[undoStack.length - 1];
      if (opts.merge && last && sameKeys(last.after, entry.after)) {
        stack = [...undoStack.slice(0, -1), { before: last.before, after: entry.after }];
      } else stack = [...undoStack, entry].slice(-300);
    }
    const sel = get().selected.filter((id) => next[id]);
    set({ elements: next, undoStack: stack, redoStack: history ? [] : get().redoStack, selected: sel, version: get().version + 1 });
    scheduleFlush();
  },

  applyRemote(els) {
    const { elements, boardId } = get();
    const next = { ...elements };
    let changed = false;
    for (const e of els) {
      if (e.boardId !== boardId) continue;
      const local = elements[e.id] ?? dirty.get(e.id);
      if (local && local.updatedAt >= e.updatedAt) continue; // last-writer-wins per element
      changed = true;
      if (e.deleted) delete next[e.id];
      else next[e.id] = e;
    }
    if (changed) set({ elements: next, selected: get().selected.filter((id) => next[id]) });
  },

  remove(ids) {
    const { elements } = get();
    const dels = ids.map((id) => elements[id]).filter(Boolean).map((e) => ({ ...e, deleted: true }) as CanvasElement);
    if (dels.length) get().commit(dels);
    set({ selected: [] });
  },

  undo() {
    const { undoStack, redoStack } = get();
    const entry = undoStack[undoStack.length - 1];
    if (!entry) return;
    const restore = Object.entries(entry.before).map(([id, b]) =>
      b ? ({ ...b, deleted: false } as CanvasElement) : ({ ...entry.after[id], deleted: true } as CanvasElement),
    );
    get().commit(restore, { history: false });
    set({ undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, entry], selected: [] });
  },

  redo() {
    const { undoStack, redoStack } = get();
    const entry = redoStack[redoStack.length - 1];
    if (!entry) return;
    get().commit(Object.values(entry.after), { history: false });
    set({ redoStack: redoStack.slice(0, -1), undoStack: [...undoStack, entry] });
  },

  setTool: (tool) => set({ tool, selected: tool === 'select' ? get().selected : [], editingId: null }),
  setSelected: (selected) => set({ selected }),
  setCamera(camera) {
    set({ camera });
    const id = get().boardId;
    if (id) saveCamDebounced(id, camera);
  },
  set: (p) => {
    set(p);
    persistPrefs();
  },
  setStyle(key, s) {
    set({ styles: { ...get().styles, [key]: { ...get().styles[key], ...s } } });
    persistPrefs();
  },
  nextZ() {
    let max = 0;
    for (const e of Object.values(get().elements)) if (e.z > max) max = e.z;
    return max + 1;
  },
  async flush() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = undefined;
    if (!dirty.size) return;
    const batch = [...dirty.values()];
    dirty.clear();
    useBoard.setState({ saveState: 'saving' });
    try {
      await putElements(batch);
      useBoard.setState({ saveState: dirty.size ? 'saving' : 'saved' });
      notifyLocalChange();
    } catch (err) {
      console.error('Local save failed', err);
      for (const e of batch) if (!dirty.has(e.id)) dirty.set(e.id, e);
      useBoard.setState({ saveState: 'error' });
      scheduleFlush(2000);
    }
  },
}));

function sameKeys(a: Record<string, unknown>, b: Record<string, unknown>) {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b);
}

function scheduleFlush(ms = 250) {
  useBoard.setState({ saveState: 'saving' });
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => useBoard.getState().flush(), ms);
}

let camTimer: number | undefined;
function saveCamDebounced(id: string, c: Camera) {
  clearTimeout(camTimer);
  camTimer = window.setTimeout(() => localStorage.setItem('ink.cam.' + id, JSON.stringify(c)), 400);
}

function persistPrefs() {
  const s = useBoard.getState();
  localStorage.setItem('ink.prefs', JSON.stringify({ styles: s.styles, eraserMode: s.eraserMode, penOnly: s.penOnly, straightHighlight: s.straightHighlight }));
}

// Flush immediately when the tab is hidden / closed so a refresh never loses strokes.
if (typeof window !== 'undefined') {
  const flushNow = () => void useBoard.getState().flush();
  window.addEventListener('pagehide', flushNow);
  window.addEventListener('beforeunload', flushNow);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushNow());

  // Automatic version snapshots: every 5 minutes of editing activity.
  let lastSnapVersion = 0;
  setInterval(() => {
    const s = useBoard.getState();
    if (s.boardId && s.version - lastSnapVersion > 0 && Object.keys(s.elements).length) {
      lastSnapVersion = s.version;
      addSnapshot(s.boardId, Object.values(s.elements)).catch(() => {});
    }
  }, 5 * 60 * 1000);
}

export function newId() {
  return uid();
}

export function sortedElements(els: Record<string, CanvasElement>) {
  return Object.values(els).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
}

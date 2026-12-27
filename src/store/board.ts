import { create } from 'zustand';
import type { BgSettings, Camera, CanvasElement, CursorStyle, EraserMode, FingerMode, SaveState, StylusAction, Tool } from '../types';
import { addSnapshot, getBoardElements, putElements } from '../lib/db';
import { uid } from '../lib/geometry';
import { notifyLocalChange } from '../lib/syncBus';
import { isPageEl, toCanvas, toStored } from '../lib/anchors';
import type { PageElement, PdfPageElement } from '../types';
import { loadColorKeys, type ColorKeys } from '../lib/colorKeys';
import { HIGHLIGHTS, PALETTE, STICKY_COLORS } from '../lib/palette';
export { HIGHLIGHTS, PALETTE, STICKY_COLORS };

interface HistoryEntry {
  before: Record<string, CanvasElement | null>;
  after: Record<string, CanvasElement>;
}

export interface ToolStyle {
  color: string;
  size: number;
  /** Pen/pencil type (lib/inks.ts). */
  variant?: string;
  /** 0 = off … 10 = strongest smoothing of hand wobble. */
  stabilizer?: number;
}
export interface LaserPrefs {
  /** How long the trail stays visible, in ms. 0 = until the next laser stroke (or Esc). */
  duration: number;
  color: string;
}

export type EraserTarget = 'all' | 'ink' | 'highlighter';


export interface CursorPrefs {
  style: CursorStyle; // for mouse / trackpad
  stylusStyle: CursorStyle | 'same'; // separate choice while a pen hovers
  size: number; // px
  color: string;
  brushCircle: boolean; // circle cursor follows the brush size
}
export interface StylusPrefs {
  barrel: StylusAction; // side button held while writing
  second: StylusAction; // eraser end / second button
  longPress: StylusAction; // hold the pen still ~0.6 s, then drag
  doubleTap: StylusAction; // two quick taps with the pen tip
}
export interface PenPrefs {
  sensitivity: number; // 0..1.5 – how much pressure changes width
  curve: 'soft' | 'linear' | 'firm';
  fingerMode: FingerMode;
  palmRejection: boolean;
  /** Fast ink: the stroke being written is drawn on a low-latency canvas, a little ahead of the pen (prediction). */
  fastInk: boolean;
}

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
  /** What the eraser removes: everything, only pen/pencil ink, or only highlighter. */
  eraserTarget: EraserTarget;
  /** Toolbar collapsed to a small pill. */
  toolbarMin: boolean;
  /** Custom colours picked recently (newest first). */
  recentColors: string[];
  /** Keyboard shortcuts that pick a colour (customisable in Pen settings → Colour keys). */
  colorKeys: ColorKeys;
  /** Hold the pen still at the end of a stroke to snap it to a clean shape. */
  shapeSnap: boolean;
  /** Canvas background of the open board (synced on the board record). */
  bg: BgSettings;
  bgCustom: boolean; // true once the user customised it (then it's honoured in dark theme too)
  prevTool: Tool;
  /** After a long-press lasso, clicking empty space returns to this tool. */
  returnTool: Tool | null;
  showPages: boolean;
  /** Where the user dragged the toolbar (px from the board's top-left); null = centred at the top. */
  toolbarPos: { x: number; y: number } | null;
  /** Toolbar laid out as a column instead of a row. */
  toolbarVertical: boolean;
  /** A shape or line just drawn: it shows resize handles while the drawing tool stays active. */
  editShape: string | null;
  /** Per-device preferences (not synced: a tablet and a laptop usually want different ones). */
  cursor: CursorPrefs;
  stylus: StylusPrefs;
  pen: PenPrefs;
  laser: LaserPrefs;
  camera: Camera;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  saveState: SaveState;
  editingId: string | null;
  draft: CanvasElement | null; // a text element being typed that isn't committed yet
  straightHighlight: boolean; // highlighter draws ruler-straight lines
  version: number; // bumps on every change, for snapshotting

  load: (boardId: string, bg?: { bg: BgSettings; custom: boolean }) => Promise<void>;
  setPrefs: <K extends 'cursor' | 'stylus' | 'pen' | 'laser'>(key: K, patch: Partial<BoardState[K]>) => void;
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
/**
 * Stored form of every element of the open board (see lib/anchors.ts), including annotations of hidden
 * pages. `elements` in the store is the canvas view derived from it.
 */
const stored = new Map<string, CanvasElement>();
function storedPages() {
  const m = new Map<string, PdfPageElement | PageElement>();
  for (const e of stored.values()) if (isPageEl(e)) m.set(e.id, e);
  return m;
}
function canvasView() {
  const pages = storedPages();
  const map: Record<string, CanvasElement> = {};
  for (const r of stored.values()) {
    const v = toCanvas(r, pages);
    if (v) map[r.id] = v;
  }
  return map;
}
/** Pages that are hidden from the arrangement (for "restore"). */
export function hiddenPages() {
  return [...stored.values()].filter((e): e is PdfPageElement | PageElement => isPageEl(e) && !!e.hidden);
}
/** Stored annotations anchored to a page (including ones on hidden pages). */
export function storedOnPage(pageId: string) {
  return [...stored.values()].filter((e) => e.pageId === pageId && e.rel);
}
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
  styles: {
    pen: { color: '#111827', size: 4, variant: 'classic', stabilizer: 2, ...(savedPrefs.styles?.pen ?? {}) },
    pencil: { color: '#374151', size: 2, variant: 'medium', stabilizer: 2, ...(savedPrefs.styles?.pencil ?? {}) },
    highlighter: { color: '#fde047', size: 18, stabilizer: 3, ...(savedPrefs.styles?.highlighter ?? {}) },
    shape: { color: '#111827', size: 2, ...(savedPrefs.styles?.shape ?? {}) },
    text: { color: '#111827', size: 22, ...(savedPrefs.styles?.text ?? {}) },
  },
  fill: 'transparent',
  stickyColor: STICKY_COLORS[0],
  eraserMode: savedPrefs.eraserMode ?? 'stroke',
  eraserSize: savedPrefs.eraserSize ?? 16,
  eraserTarget: savedPrefs.eraserTarget ?? 'all',
  toolbarMin: savedPrefs.toolbarMin ?? false,
  recentColors: Array.isArray(savedPrefs.recentColors) ? savedPrefs.recentColors.slice(0, 6) : [],
  colorKeys: loadColorKeys(savedPrefs.colorKeys),
  shapeSnap: savedPrefs.shapeSnap ?? true,
  bg: { kind: 'dots' },
  bgCustom: false,
  prevTool: 'select',
  returnTool: null,
  showPages: savedPrefs.showPages ?? true,
  toolbarPos: savedPrefs.toolbarPos && typeof savedPrefs.toolbarPos.x === 'number' ? savedPrefs.toolbarPos : null,
  toolbarVertical: savedPrefs.toolbarVertical ?? false,
  editShape: null,
  cursor: { style: 'crosshair', stylusStyle: 'same', size: 16, color: '#111827', brushCircle: true, ...(savedPrefs.cursor ?? {}) },
  stylus: { barrel: 'eraser', second: 'eraser', longPress: 'lasso', doubleTap: 'toggle-eraser', ...(savedPrefs.stylus ?? {}) },
  laser: { duration: 900, color: '#ef4444', ...(savedPrefs.laser ?? {}) },
  pen: { sensitivity: 1, curve: 'linear', fingerMode: savedPrefs.penOnly ? 'navigate' : 'draw', palmRejection: true, fastInk: true, ...(savedPrefs.pen ?? {}) },
  camera: { x: 0, y: 0, scale: 1 },
  undoStack: [],
  redoStack: [],
  saveState: 'saved',
  editingId: null,
  draft: null,
  straightHighlight: savedPrefs.straightHighlight ?? true,
  version: 0,

  async load(boardId, bgInfo) {
    await get().flush();
    set({ loading: true, boardId, selected: [], editingId: null, editShape: null, undoStack: [], redoStack: [] });
    const els = await getBoardElements(boardId);
    if (get().boardId !== boardId) return;
    stored.clear();
    for (const e of els) if (!e.deleted) stored.set(e.id, e);
    const map = canvasView();
    const cam = (() => {
      try {
        return JSON.parse(localStorage.getItem('ink.cam.' + boardId) || 'null');
      } catch {
        return null;
      }
    })();
    set({ elements: map, loading: false, bg: bgInfo?.bg ?? { kind: 'dots' }, bgCustom: bgInfo?.custom ?? false, camera: cam ?? { x: 80, y: 80, scale: 1 } });
  },

  commit(els, opts = {}) {
    const { elements, undoStack } = get();
    const next = { ...elements };
    const entry: HistoryEntry = { before: {}, after: {} };
    const stamped = els.map((x) => ({ ...x, updatedAt: stamp() }) as CanvasElement);
    for (const e of stamped) {
      entry.before[e.id] = opts.before && e.id in opts.before ? opts.before[e.id] : (elements[e.id] ?? null);
      entry.after[e.id] = e;
    }
    // Pages first (they're stored as-is), then annotations relative to the page they now sit on.
    const movedPages = new Set<string>();
    for (const e of stamped) {
      if (!isPageEl(e)) continue;
      if (e.deleted) stored.delete(e.id);
      else stored.set(e.id, e);
      dirty.set(e.id, e);
      movedPages.add(e.id);
    }
    const pages = storedPages();
    const touched = new Set<string>(movedPages);
    for (const e of stamped) {
      if (isPageEl(e)) continue;
      const raw = toStored(e, pages.values());
      if (raw.deleted) stored.delete(raw.id);
      else stored.set(raw.id, raw);
      dirty.set(raw.id, raw);
      touched.add(raw.id);
    }
    // Annotations anchored to a page that moved / was hidden follow it on screen (no extra writes).
    if (movedPages.size) for (const r of stored.values()) if (r.pageId && movedPages.has(r.pageId)) touched.add(r.id);
    for (const id of touched) {
      const r = stored.get(id);
      const view = r ? toCanvas(r, pages) : null;
      if (view) next[id] = view;
      else delete next[id];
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
    const touched = new Set<string>();
    const movedPages = new Set<string>();
    for (const e of els) {
      if (e.boardId !== boardId) continue;
      const local = dirty.get(e.id) ?? stored.get(e.id);
      if (local && local.updatedAt >= e.updatedAt) continue; // last-writer-wins per element
      if (e.deleted) stored.delete(e.id);
      else stored.set(e.id, e);
      touched.add(e.id);
      if (isPageEl(e)) movedPages.add(e.id);
    }
    if (!touched.size) return;
    const pages = storedPages();
    if (movedPages.size) for (const r of stored.values()) if (r.pageId && movedPages.has(r.pageId)) touched.add(r.id);
    for (const id of touched) {
      const r = stored.get(id);
      const view = r ? toCanvas(r, pages) : null;
      if (view) next[id] = view;
      else delete next[id];
    }
    set({ elements: next, selected: get().selected.filter((id) => next[id]) });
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
    set({ undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, entry], selected: [], editShape: null });
  },

  redo() {
    const { undoStack, redoStack } = get();
    const entry = redoStack[redoStack.length - 1];
    if (!entry) return;
    get().commit(Object.values(entry.after), { history: false });
    set({ redoStack: redoStack.slice(0, -1), undoStack: [...undoStack, entry], editShape: null });
  },

  setTool: (tool) => set({ tool, prevTool: tool !== get().tool ? get().tool : get().prevTool, selected: tool === 'select' ? (get().editShape && get().elements[get().editShape!] ? [get().editShape!] : get().selected) : [], editingId: null, editShape: null, returnTool: tool === get().tool ? get().returnTool : null }),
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
  setPrefs(key, patch) {
    set({ [key]: { ...get()[key], ...patch } } as Partial<BoardState>);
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
  localStorage.setItem('ink.prefs', JSON.stringify({ styles: s.styles, eraserMode: s.eraserMode, eraserSize: s.eraserSize, eraserTarget: s.eraserTarget, toolbarMin: s.toolbarMin, recentColors: s.recentColors, colorKeys: s.colorKeys, shapeSnap: s.shapeSnap, straightHighlight: s.straightHighlight, showPages: s.showPages, toolbarPos: s.toolbarPos, toolbarVertical: s.toolbarVertical, cursor: s.cursor, stylus: s.stylus, pen: s.pen, laser: s.laser }));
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

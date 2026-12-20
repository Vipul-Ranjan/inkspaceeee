import { create } from 'zustand';
import type { BackgroundKind, BgSettings, CanvasElement, NodeKind, WorkspaceNode } from '../types';
import { boardBg } from '../lib/patterns';
import { getAllNodes, getBoardElements, getMeta, putElements, putNodes, setMeta } from '../lib/db';
import { uid } from '../lib/geometry';
import { notifyLocalChange } from '../lib/syncBus';
import { useBoard } from './board';

interface WorkspaceState {
  ready: boolean;
  nodes: Record<string, WorkspaceNode>;
  currentBoardId: string | null;
  expanded: Record<string, boolean>;
  sidebarOpen: boolean;
  theme: 'light' | 'dark';

  init: () => Promise<void>;
  create: (kind: NodeKind, parentId: string | null, name?: string) => Promise<WorkspaceNode>;
  update: (id: string, patch: Partial<WorkspaceNode>) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  move: (id: string, parentId: string | null) => Promise<void>;
  duplicate: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  openBoard: (id: string) => Promise<void>;
  toggleExpanded: (id: string) => void;
  setSidebar: (open: boolean) => void;
  setTheme: (t: 'light' | 'dark') => void;
  applyRemote: (nodes: WorkspaceNode[]) => void;
  /** Change the open board's canvas background (stored on the board record, so it syncs). */
  setBoardBg: (bg: BgSettings, makeDefault?: boolean) => void;
}

const now = () => Date.now();

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  ready: false,
  nodes: {},
  currentBoardId: null,
  expanded: JSON.parse(localStorage.getItem('ink.expanded') || '{}'),
  sidebarOpen: localStorage.getItem('ink.sidebar') !== '0',
  theme: (localStorage.getItem('ink.theme') as 'light' | 'dark') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),

  async init() {
    let all = await getAllNodes();
    if (!all.length && !(await getMeta('seeded'))) {
      all = seedWorkspace();
      await putNodes(all);
      await setMeta('seeded', true);
      await setMeta('seedIds', all.map((n) => n.id));
    }
    const nodes: Record<string, WorkspaceNode> = {};
    for (const n of all) nodes[n.id] = n;
    set({ nodes, ready: true });
    const fromHash = location.hash.match(/board=([\w-]+)/)?.[1];
    const last = (await getMeta<string>('lastBoard')) ?? undefined;
    const target = [fromHash, last].find((id) => id && nodes[id] && !nodes[id].deleted && nodes[id].kind === 'board');
    const fallback = Object.values(nodes)
      .filter((n) => n.kind === 'board' && !n.deleted)
      .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0]?.id;
    if (target || fallback) await get().openBoard((target || fallback)!);
  },

  async create(kind, parentId, name) {
    const siblings = Object.values(get().nodes).filter((n) => n.parentId === parentId && !n.deleted);
    const node: WorkspaceNode = {
      id: uid(),
      kind,
      name: name || (kind === 'board' ? 'Untitled board' : kind === 'notebook' ? 'New notebook' : 'New section'),
      parentId,
      order: siblings.length ? Math.max(...siblings.map((s) => s.order)) + 1 : 0,
      createdAt: now(),
      updatedAt: now(),
      background: kind === 'board' ? defaultBackground() : undefined,
      bg: kind === 'board' ? defaultBg() : undefined,
    };
    await save([node]);
    set({ nodes: { ...get().nodes, [node.id]: node } });
    if (parentId) set({ expanded: persistExpanded({ ...get().expanded, [parentId]: true }) });
    if (kind === 'board') await get().openBoard(node.id);
    return node;
  },

  async update(id, patch) {
    const n = get().nodes[id];
    if (!n) return;
    const next = { ...n, ...patch, updatedAt: now() };
    set({ nodes: { ...get().nodes, [id]: next } });
    await save([next]);
  },

  rename: (id, name) => get().update(id, { name: name.trim() || 'Untitled' }),

  async move(id, parentId) {
    // prevent moving into own descendant
    let p = parentId;
    while (p) {
      if (p === id) return;
      p = get().nodes[p]?.parentId ?? null;
    }
    await get().update(id, { parentId });
  },

  async duplicate(id) {
    const src = get().nodes[id];
    if (!src) return;
    const created: WorkspaceNode[] = [];
    const copyTree = async (node: WorkspaceNode, parentId: string | null, rename: boolean) => {
      const copy: WorkspaceNode = { ...node, id: uid(), parentId, name: rename ? node.name + ' (copy)' : node.name, createdAt: now(), updatedAt: now(), favorite: false };
      created.push(copy);
      if (node.kind === 'board') {
        const els = await getBoardElements(node.id);
        const copies = els.filter((e) => !e.deleted).map((e) => ({ ...e, boardId: copy.id, updatedAt: now() }) as CanvasElement);
        await putElements(copies);
      }
      for (const child of Object.values(get().nodes).filter((n) => n.parentId === node.id && !n.deleted)) await copyTree(child, copy.id, false);
    };
    await copyTree(src, src.parentId, true);
    await save(created);
    const nodes = { ...get().nodes };
    for (const c of created) nodes[c.id] = c;
    set({ nodes });
  },

  async remove(id) {
    const ids: string[] = [];
    const walk = (nid: string) => {
      ids.push(nid);
      Object.values(get().nodes).filter((n) => n.parentId === nid && !n.deleted).forEach((c) => walk(c.id));
    };
    walk(id);
    const tomb = ids.map((i) => ({ ...get().nodes[i], deleted: true, updatedAt: now() }));
    const nodes = { ...get().nodes };
    for (const t of tomb) nodes[t.id] = t;
    set({ nodes });
    await save(tomb);
    if (get().currentBoardId && ids.includes(get().currentBoardId!)) {
      const next = Object.values(nodes).find((n) => n.kind === 'board' && !n.deleted);
      if (next) await get().openBoard(next.id);
      else set({ currentBoardId: null });
    }
  },

  async openBoard(id) {
    const n = get().nodes[id];
    if (!n || n.kind !== 'board') return;
    set({ currentBoardId: id });
    history.replaceState(null, '', '#board=' + id);
    await setMeta('lastBoard', id);
    // expand ancestors so it's visible in the tree
    const exp = { ...get().expanded };
    let p = n.parentId;
    while (p) {
      exp[p] = true;
      p = get().nodes[p]?.parentId ?? null;
    }
    set({ expanded: persistExpanded(exp) });
    await useBoard.getState().load(id, boardBg(n));
    const updated = { ...n, lastOpenedAt: now() };
    set({ nodes: { ...get().nodes, [id]: updated } });
    await putNodes([updated], false); // lastOpenedAt is per-device; don't sync it
  },

  toggleExpanded(id) {
    set({ expanded: persistExpanded({ ...get().expanded, [id]: !get().expanded[id] }) });
  },
  setSidebar(open) {
    localStorage.setItem('ink.sidebar', open ? '1' : '0');
    set({ sidebarOpen: open });
  },
  setTheme(theme) {
    localStorage.setItem('ink.theme', theme);
    set({ theme });
  },
  applyRemote(incoming) {
    const nodes = { ...get().nodes };
    const accepted: WorkspaceNode[] = [];
    for (const n of incoming) {
      const local = nodes[n.id];
      if (local && local.updatedAt >= n.updatedAt) continue;
      nodes[n.id] = { ...n, lastOpenedAt: local?.lastOpenedAt };
      accepted.push(nodes[n.id]);
    }
    if (accepted.length) {
      set({ nodes });
      putNodes(accepted, false);
      // a background changed on another device → show it on the open board immediately
      const cur = get().currentBoardId;
      const mine = cur ? accepted.find((n) => n.id === cur) : undefined;
      if (mine) {
        const { bg, custom } = boardBg(mine);
        useBoard.setState({ bg, bgCustom: custom });
      }
    }
  },
  setBoardBg(bg, makeDefault) {
    useBoard.setState({ bg, bgCustom: true });
    if (makeDefault) localStorage.setItem('ink.defaultBgSettings', JSON.stringify(bg));
    const id = get().currentBoardId;
    if (id) get().update(id, { bg, background: bg.kind });
  },
}));

async function save(nodes: WorkspaceNode[]) {
  await putNodes(nodes);
  notifyLocalChange();
}

/** Background for new boards: the last one saved as default, else the simple ruled default. */
export function defaultBg(): BgSettings | undefined {
  try {
    const v = JSON.parse(localStorage.getItem('ink.defaultBgSettings') || 'null');
    if (v && typeof v.kind === 'string') return v;
  } catch {
    /* ignore */
  }
  return undefined;
}

export function defaultBackground(): BackgroundKind {
  return (localStorage.getItem('ink.defaultBg') as BackgroundKind) || 'lines';
}

function persistExpanded(e: Record<string, boolean>) {
  localStorage.setItem('ink.expanded', JSON.stringify(e));
  return e;
}

function seedWorkspace(): WorkspaceNode[] {
  const t = now();
  const mk = (kind: NodeKind, name: string, parentId: string | null, order: number): WorkspaceNode => ({
    id: uid(), kind, name, parentId, order, createdAt: t, updatedAt: t, background: kind === 'board' ? 'lines' : undefined,
  });
  const out: WorkspaceNode[] = [];
  const nb = (name: string, order: number, sections: string[]) => {
    const n = mk('notebook', name, null, order);
    out.push(n);
    sections.forEach((s, i) => {
      const sec = mk('folder', s, n.id, i);
      out.push(sec);
      out.push(mk('board', s + ' – Notes', sec.id, 0));
    });
  };
  nb('UGC NET Preparation', 0, ['Computer Science', 'Mathematics', 'General Studies']);
  nb('MTech Research', 1, ['Hinglish Research', 'Deep Learning', 'NLP']);
  const personal = mk('notebook', 'Personal Notes', null, 2);
  out.push(personal, mk('board', 'Scratchpad', personal.id, 0));
  const daily = mk('notebook', 'Daily Planning', null, 3);
  out.push(daily, mk('board', 'This week', daily.id, 0));
  const ideas = mk('notebook', 'Ideas and Mind Maps', null, 4);
  const welcome = mk('board', 'Welcome board', ideas.id, 0);
  out.push(ideas, welcome);
  return out;
}

export function childrenOf(nodes: Record<string, WorkspaceNode>, parentId: string | null) {
  return Object.values(nodes)
    .filter((n) => n.parentId === parentId && !n.deleted)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

export function pathOf(nodes: Record<string, WorkspaceNode>, id: string | null): WorkspaceNode[] {
  const out: WorkspaceNode[] = [];
  let cur = id ? nodes[id] : undefined;
  while (cur) {
    out.unshift(cur);
    cur = cur.parentId ? nodes[cur.parentId] : undefined;
  }
  return out;
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, ChevronRight, Clock, Copy, Download, Folder, FolderInput, LayoutGrid, MoreHorizontal, PanelLeftClose, Pencil, Plus, Search, Star, StarOff, Trash2, X,
} from 'lucide-react';
import { childrenOf, useWorkspace } from '../store/workspace';
import type { NodeKind, WorkspaceNode } from '../types';
import { IconButton, Menu, MenuItem, MenuSep, Modal, Button, cx } from './ui';
import { db } from '../lib/db';
import { exportBackup } from '../lib/exporters';

const kindIcon = (k: NodeKind, size = 15) =>
  k === 'notebook' ? <BookOpen size={size} className="text-brand-500" /> : k === 'folder' ? <Folder size={size} className="text-amber-500" /> : <LayoutGrid size={size} className="text-slate-400" />;

export function Sidebar() {
  const nodes = useWorkspace((s) => s.nodes);
  const current = useWorkspace((s) => s.currentBoardId);
  const ws = useWorkspace.getState;
  const [q, setQ] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [moving, setMoving] = useState<WorkspaceNode | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceNode | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const live = useMemo(() => Object.values(nodes).filter((n) => !n.deleted), [nodes]);
  const favorites = live.filter((n) => n.favorite);
  const recent = live.filter((n) => n.kind === 'board' && n.lastOpenedAt).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, 5);

  const create = async (kind: NodeKind, parentId: string | null) => {
    const n = await ws().create(kind, parentId);
    if (kind !== 'board') setRenaming(n.id);
  };

  const onDrop = (target: string | null, e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const id = e.dataTransfer.getData('text/ink-node');
    setDropTarget(null);
    if (id && id !== target) void ws().move(id, target);
  };

  const ctx: RowCtx = { nodes, current, renaming, setRenaming, dropTarget, setDropTarget, create, onDrop, setMoving, setDeleting };

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-slate-200 bg-white/95 dark:border-white/10 dark:bg-[#15171c]" data-testid="sidebar">
      <div className="flex h-14 items-center gap-2 px-4">
        <img src={import.meta.env.BASE_URL + 'icon.svg'} className="h-7 w-7" alt="" />
        <span className="flex-1 text-[15px] font-semibold tracking-tight text-slate-800 dark:text-slate-100">Inkspace</span>
        <IconButton title="Collapse sidebar ( Ctrl+\\ )" onClick={() => ws().setSidebar(false)}>
          <PanelLeftClose size={18} />
        </IconButton>
      </div>
      <div className="px-3 pb-2">
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 focus-within:border-brand-500 dark:border-white/10 dark:bg-white/5">
          <Search size={15} className="text-slate-400" />
          <input
            data-testid="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search boards & text…"
            className="h-8 flex-1 bg-transparent text-[13px] outline-none placeholder:text-slate-400 dark:text-slate-200"
          />
          {q && (
            <button onClick={() => setQ('')} className="text-slate-400">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-4" onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(null, e)}>
        {q ? (
          <SearchResults q={q} nodes={nodes} />
        ) : (
          <>
            {favorites.length > 0 && (
              <Section title="Favourites" icon={<Star size={12} />}>
                {favorites.map((n) => (
                  <Flat key={n.id} node={n} active={n.id === current} />
                ))}
              </Section>
            )}
            {recent.length > 0 && (
              <Section title="Recent" icon={<Clock size={12} />}>
                {recent.map((n) => (
                  <Flat key={n.id} node={n} active={n.id === current} />
                ))}
              </Section>
            )}
            <div className="mt-3 flex items-center justify-between px-2 pb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">My Workspace</span>
              <Menu
                align="right"
                trigger={(open) => (
                  <button data-testid="new-root" title="New…" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10" onClick={open}>
                    <Plus size={15} />
                  </button>
                )}
              >
                {(close) => (
                  <>
                    <MenuItem icon={<BookOpen size={14} />} onClick={() => (close(), create('notebook', null))}>New notebook</MenuItem>
                    <MenuItem icon={<Folder size={14} />} onClick={() => (close(), create('folder', null))}>New folder</MenuItem>
                    <MenuItem icon={<LayoutGrid size={14} />} onClick={() => (close(), create('board', null))}>New board</MenuItem>
                  </>
                )}
              </Menu>
            </div>
            {childrenOf(nodes, null).map((n) => (
              <Row key={n.id} node={n} depth={0} ctx={ctx} />
            ))}
            {!live.length && <p className="px-3 py-6 text-center text-[13px] text-slate-400">No notebooks yet. Click + to create one.</p>}
          </>
        )}
      </div>
      {moving && <MoveDialog node={moving} onClose={() => setMoving(null)} />}
      {deleting && (
        <Modal title={`Delete “${deleting.name}”?`} onClose={() => setDeleting(null)}>
          <p>
            {deleting.kind === 'board' ? 'This board' : 'This and everything inside it'} will be removed from all your devices. You can bring it back by restoring a backup file or from the board's version history before deleting.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button primary className="!bg-red-600 hover:!bg-red-700" onClick={() => (ws().remove(deleting.id), setDeleting(null))}>
              Delete
            </Button>
          </div>
        </Modal>
      )}
    </aside>
  );
}

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mb-1 mt-2">
      <div className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {icon}
        {title}
      </div>
      {children}
    </div>
  );
}

function Flat({ node, active, sub }: { node: WorkspaceNode; active: boolean; sub?: string }) {
  const ws = useWorkspace.getState;
  return (
    <div
      onClick={() => (node.kind === 'board' ? ws().openBoard(node.id) : (ws().toggleExpanded(node.id), undefined))}
      className={cx(
        'flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px]',
        active ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-100' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5',
      )}
    >
      {kindIcon(node.kind, 14)}
      <span className="flex-1 truncate">{node.name}</span>
      {sub && <span className="max-w-[90px] truncate text-[11px] text-slate-400">{sub}</span>}
    </div>
  );
}

function RenameInput({ node, done }: { node: WorkspaceNode; done: () => void }) {
  const [v, setV] = useState(node.name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = () => {
    void useWorkspace.getState().rename(node.id, v);
    done();
  };
  return (
    <input
      ref={ref}
      value={v}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') done();
      }}
      className="h-6 flex-1 rounded border border-brand-500 bg-white px-1.5 text-[13px] outline-none dark:bg-[#0f1115]"
    />
  );
}

function SearchResults({ q, nodes }: { q: string; nodes: Record<string, WorkspaceNode> }) {
  const current = useWorkspace((s) => s.currentBoardId);
  const [contentHits, setContentHits] = useState<{ boardId: string; snippet: string }[]>([]);
  const needle = q.trim().toLowerCase();
  const nameHits = Object.values(nodes).filter((n) => !n.deleted && n.name.toLowerCase().includes(needle));

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      const hits: { boardId: string; snippet: string }[] = [];
      const seen = new Set<string>();
      const idb = await db();
      let cur = await idb.transaction('elements').store.openCursor();
      while (cur) {
        const e = cur.value;
        if (!e.deleted && 'text' in e && e.text && !seen.has(e.boardId) && e.text.toLowerCase().includes(needle) && nodes[e.boardId] && !nodes[e.boardId].deleted) {
          seen.add(e.boardId);
          const i = e.text.toLowerCase().indexOf(needle);
          hits.push({ boardId: e.boardId, snippet: e.text.slice(Math.max(0, i - 12), i + needle.length + 18).replace(/\n/g, ' ') });
        }
        cur = await cur.continue();
      }
      if (alive) setContentHits(hits);
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [needle, nodes]);

  return (
    <div className="mt-1">
      {nameHits.length > 0 && (
        <Section title="Names" icon={<Search size={12} />}>
          {nameHits.map((n) => (
            <Flat key={n.id} node={n} active={n.id === current} />
          ))}
        </Section>
      )}
      {contentHits.length > 0 && (
        <Section title="Text on boards" icon={<Search size={12} />}>
          {contentHits.map((h) => (
            <Flat key={h.boardId} node={nodes[h.boardId]} active={h.boardId === current} sub={'…' + h.snippet} />
          ))}
        </Section>
      )}
      {!nameHits.length && !contentHits.length && <p className="px-3 py-6 text-center text-[13px] text-slate-400">No matches for “{q}”</p>}
      <p className="px-3 pt-3 text-[11px] text-slate-400">Searches names, typed text, sticky notes and shape labels. Handwriting isn't searchable.</p>
    </div>
  );
}

function MoveDialog({ node, onClose }: { node: WorkspaceNode; onClose: () => void }) {
  const nodes = useWorkspace((s) => s.nodes);
  const isDesc = (id: string) => {
    let p: string | null = id;
    while (p) {
      if (p === node.id) return true;
      p = nodes[p]?.parentId ?? null;
    }
    return false;
  };
  const targets: { id: string | null; label: string; depth: number }[] = [{ id: null, label: 'My Workspace (top level)', depth: 0 }];
  const walk = (pid: string | null, depth: number) => {
    for (const c of childrenOf(nodes, pid)) {
      if (c.kind === 'board' || isDesc(c.id)) continue;
      targets.push({ id: c.id, label: c.name, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 1);
  return (
    <Modal title={`Move “${node.name}”`} onClose={onClose}>
      <div className="space-y-0.5">
        {targets.map((t) => (
          <button
            key={t.id ?? 'root'}
            disabled={t.id === node.parentId}
            onClick={() => {
              void useWorkspace.getState().move(node.id, t.id);
              onClose();
            }}
            className="flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-[13px] hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-white/5"
            style={{ paddingLeft: 8 + t.depth * 16 }}
          >
            {t.id ? kindIcon(nodes[t.id].kind, 14) : <LayoutGrid size={14} />}
            {t.label}
            {t.id === node.parentId && <span className="text-[11px] text-slate-400">(current)</span>}
          </button>
        ))}
      </div>
    </Modal>
  );
}

interface RowCtx {
  nodes: Record<string, WorkspaceNode>;
  current: string | null;
  renaming: string | null;
  setRenaming: (id: string | null) => void;
  dropTarget: string | null;
  setDropTarget: React.Dispatch<React.SetStateAction<string | null>>;
  create: (kind: NodeKind, parentId: string | null) => Promise<void>;
  onDrop: (target: string | null, e: React.DragEvent) => void;
  setMoving: (n: WorkspaceNode) => void;
  setDeleting: (n: WorkspaceNode) => void;
}

function Row({ node, depth, ctx }: { node: WorkspaceNode; depth: number; ctx: RowCtx }) {
const { nodes, current, renaming, setRenaming, dropTarget, setDropTarget, create, onDrop, setMoving, setDeleting } = ctx;
const ws = useWorkspace.getState;
  const expanded = useWorkspace((s) => !!s.expanded[node.id]);
  const kids = node.kind === 'board' ? [] : childrenOf(nodes, node.id);
  const isCurrent = node.id === current;
  return (
    <div>
      <div
        draggable={renaming !== node.id}
        onDragStart={(e) => e.dataTransfer.setData('text/ink-node', node.id)}
        onDragOver={(e) => {
          if (node.kind !== 'board') {
            e.preventDefault();
            setDropTarget(node.id);
          }
        }}
        onDragLeave={() => setDropTarget((t) => (t === node.id ? null : t))}
        onDrop={(e) => node.kind !== 'board' && onDrop(node.id, e)}
        onClick={() => (node.kind === 'board' ? ws().openBoard(node.id) : ws().toggleExpanded(node.id))}
        onDoubleClick={() => setRenaming(node.id)}
        className={cx(
          'group flex h-8 cursor-pointer items-center gap-1.5 rounded-lg pr-1 text-[13px]',
          isCurrent ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/20 dark:text-brand-100' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5',
          dropTarget === node.id && 'ring-2 ring-brand-500',
        )}
        style={{ paddingLeft: 6 + depth * 14 }}
      >
        <span className="flex w-4 justify-center">
          {node.kind !== 'board' && <ChevronRight size={14} className={cx('text-slate-400 transition-transform', expanded && 'rotate-90')} />}
        </span>
        {kindIcon(node.kind)}
        {renaming === node.id ? (
          <RenameInput node={node} done={() => setRenaming(null)} />
        ) : (
          <span className="flex-1 truncate">{node.name}</span>
        )}
        {node.favorite && renaming !== node.id && <Star size={12} className="fill-amber-400 text-amber-400" />}
        {renaming !== node.id && (
          <div className="flex opacity-0 group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
            {node.kind !== 'board' && (
              <button title="New board here" className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10" onClick={() => create('board', node.id)}>
                <Plus size={14} />
              </button>
            )}
            <Menu
              align="right"
              trigger={(open) => (
                <button title="More" data-testid={`node-menu-${node.name}`} className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10" onClick={open}>
                  <MoreHorizontal size={14} />
                </button>
              )}
            >
              {(close) => (
                <>
                  {node.kind !== 'board' && (
                    <>
                      <MenuItem icon={<LayoutGrid size={14} />} onClick={() => (close(), create('board', node.id))}>New board</MenuItem>
                      <MenuItem icon={<Folder size={14} />} onClick={() => (close(), create('folder', node.id))}>New section</MenuItem>
                      <MenuSep />
                    </>
                  )}
                  <MenuItem icon={<Pencil size={14} />} onClick={() => (close(), setRenaming(node.id))}>Rename</MenuItem>
                  <MenuItem icon={node.favorite ? <StarOff size={14} /> : <Star size={14} />} onClick={() => (close(), ws().update(node.id, { favorite: !node.favorite }))}>
                    {node.favorite ? 'Remove from favourites' : 'Add to favourites'}
                  </MenuItem>
                  <MenuItem icon={<Copy size={14} />} onClick={() => (close(), ws().duplicate(node.id))}>Duplicate</MenuItem>
                  <MenuItem icon={<FolderInput size={14} />} onClick={() => (close(), setMoving(node))}>Move to…</MenuItem>
                  <MenuItem icon={<Download size={14} />} onClick={() => (close(), exportBackup(node.id))}>Export data (.json)</MenuItem>
                  <MenuSep />
                  <MenuItem danger icon={<Trash2 size={14} />} onClick={() => (close(), setDeleting(node))}>Delete</MenuItem>
                </>
              )}
            </Menu>
          </div>
        )}
      </div>
      {expanded && kids.map((k) => <Row key={k.id} node={k} depth={depth + 1} ctx={ctx} />)}
      {expanded && node.kind !== 'board' && !kids.length && (
        <div className="py-1 text-[12px] italic text-slate-400" style={{ paddingLeft: 34 + depth * 14 }}>
          Empty – <button className="underline" onClick={() => create('board', node.id)}>add a board</button>
        </div>
      )}
    </div>
  );
}

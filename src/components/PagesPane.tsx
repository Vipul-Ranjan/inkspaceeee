import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ArrowDownToLine, Columns3, CornerDownRight, CornerLeftUp, Rows3, CloudUpload, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Copy, Download, FileDown, FilePlus2, FileUp, MoreHorizontal, PanelLeftClose, Paintbrush, Pencil, RotateCcw, Trash2,
} from 'lucide-react';
import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { BgSettings, CanvasElement } from '../types';
import {
  addBlankPage, setPageLayout, currentPage, deletePages, downloadOriginalPdf, duplicatePage, exportPagesPdf, goToPage, isPage, missingPdfPages, orderedPages, pageNumbers, pageThumbnail, renamePage, reorderPage, restorePdfPages, setPageBg, setSubPage, type AnyPage,
} from '../lib/pages';
import { elementBounds } from '../lib/geometry';
import { Button, IconButton, Menu, MenuItem, MenuSep, Modal, cx } from './ui';
import { BackgroundPanel } from './BackgroundPanel';
import { pickFiles } from '../lib/insert';
import { importPdfFile } from '../lib/pdf';

const THUMB_W = 132;

/** Change signature per page (page + everything overlapping it), computed with a y-sorted sweep. */
function pageSignatures(pages: AnyPage[], elements: Record<string, CanvasElement>) {
  const sig = new Map<string, number>();
  const ranges = pages.map((p) => ({ id: p.id, x1: p.x, x2: p.x + p.width * p.scaleX, y1: p.y, y2: p.y + p.height * p.scaleY }));
  for (const p of pages) sig.set(p.id, p.updatedAt);
  const sorted = [...ranges].sort((a, b) => a.y1 - b.y1);
  for (const e of Object.values(elements)) {
    if (isPage(e)) continue;
    const b = elementBounds(e);
    // binary search the first page that could overlap
    let lo = 0, hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid].y2 < b.y) lo = mid + 1;
      else hi = mid;
    }
    for (let i = Math.max(0, lo - 1); i < sorted.length && sorted[i].y1 <= b.y + b.h; i++) {
      const r = sorted[i];
      if (b.x <= r.x2 && b.x + b.w >= r.x1 && b.y <= r.y2 && b.y + b.h >= r.y1) sig.set(r.id, (sig.get(r.id) ?? 0) + e.updatedAt * 1e-6 + 1);
    }
  }
  return sig;
}

export function PagesPane() {
  const elements = useBoard((s) => s.elements);
  const camera = useBoard((s) => s.camera);
  const pages = useMemo(() => orderedPages(elements), [elements]);
  const nums = useMemo(() => pageNumbers(pages), [pages]);
  const mainCount = nums.filter((n) => !n.includes('.')).length;
  const direction = useWorkspace((s) => (s.currentBoardId && s.nodes[s.currentBoardId]?.pageLayout) || 'vertical');
  const [sigs, setSigs] = useState<Map<string, number>>(new Map());
  const [confirm, setConfirm] = useState<AnyPage | null>(null);
  const [bgFor, setBgFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // recompute thumbnail signatures shortly after edits stop (keeps writing smooth)
  useEffect(() => {
    const t = setTimeout(() => setSigs(pageSignatures(pages, elements)), 450);
    return () => clearTimeout(t);
  }, [pages, elements]);

  const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement | null;
  const cur = currentPage(pages, camera, cnv?.clientWidth ?? 800, cnv?.clientHeight ?? 600);
  const curIndex = cur ? pages.findIndex((p) => p.id === cur.id) : -1;
  const missing = missingPdfPages(elements);
  const pdfDocs = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of pages) if (p.type === 'pdfpage') m.set(p.pdfAssetId, p.title);
    return [...m.entries()];
  }, [pages]);

  // keep the current page's thumbnail in view
  useEffect(() => {
    if (!cur || drag) return;
    listRef.current?.querySelector(`[data-page="${cur.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (i: number) => pages[i] && goToPage(pages[i]);
  const where = cur ? { id: cur.id, side: 'after' as const } : null;
  const boardBg = useBoard.getState().bg;

  return (
    <aside data-overlay data-testid="pages-pane" className="flex h-full w-[184px] shrink-0 flex-col border-r border-slate-200 bg-white/95 dark:border-white/10 dark:bg-[#15171c]">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-slate-100 px-2 dark:border-white/10">
        <span className="flex-1 pl-1 text-[13px] font-semibold text-slate-700 dark:text-slate-200">
          Pages <span className="font-normal text-slate-400">{pages.length || ''}</span>
        </span>
        <Menu
          align="left"
          trigger={(open) => (
            <IconButton title="Add page" onClick={open} testid="add-page" className="!h-8 !w-8">
              <FilePlus2 size={17} />
            </IconButton>
          )}
        >
          {(close) => (
            <>
              <div className="px-2.5 pb-1 pt-1.5 text-[11px] text-slate-400">{cur ? `After page ${nums[curIndex]}` : 'New page'}</div>
              <MenuItem onClick={() => (close(), addBlankPage({ where, bg: { kind: 'plain', paper: '#ffffff' } }))}>Blank page</MenuItem>
              <MenuItem onClick={() => (close(), addBlankPage({ where, bg: { ...boardBg } }))}>Page with board background</MenuItem>
              <MenuItem onClick={() => (close(), addBlankPage({ where, bg: { kind: 'lines', paper: '#ffffff' } }))}>Ruled page</MenuItem>
              <MenuItem onClick={() => (close(), addBlankPage({ where, bg: { kind: 'graph', paper: '#ffffff' } }))}>Graph page</MenuItem>
              <MenuItem onClick={() => (close(), addBlankPage({ where, bg: { kind: 'cornell', paper: '#ffffff' } }))}>Cornell notes page</MenuItem>
              <MenuItem onClick={() => (close(), addBlankPage({ where, landscape: true, bg: { kind: 'plain', paper: '#ffffff' } }))}>Blank page (landscape)</MenuItem>
              {cur && (
                <MenuItem icon={<ArrowDownToLine size={14} />} onClick={() => (close(), addBlankPage({ where: { id: cur.id, side: 'below' } }))}>
                  <span data-testid="add-page-below">Page below {nums[curIndex]} (sub-page)</span>
                </MenuItem>
              )}
              <MenuSep />
              <div className="px-2.5 pb-1 pt-1.5 text-[11px] text-slate-400">Arrange pages</div>
              <MenuItem icon={<Rows3 size={14} />} hint={direction === 'vertical' ? '✓' : undefined} onClick={() => (close(), setPageLayout('vertical'))}>
                <span data-testid="layout-vertical">Top to bottom</span>
              </MenuItem>
              <MenuItem icon={<Columns3 size={14} />} hint={direction === 'horizontal' ? '✓' : undefined} onClick={() => (close(), setPageLayout('horizontal'))}>
                <span data-testid="layout-horizontal">Side by side</span>
              </MenuItem>
              <MenuSep />
              <MenuItem icon={<FileUp size={14} />} onClick={async () => {
                close();
                for (const f of await pickFiles('application/pdf')) await importPdfFile(f);
              }}>Import PDF pages…</MenuItem>
            </>
          )}
        </Menu>
        <IconButton title="Hide pages" className="!h-8 !w-8" onClick={() => useBoard.getState().set({ showPages: false })}>
          <PanelLeftClose size={17} />
        </IconButton>
      </div>

      {pages.length > 0 && (
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-1 py-1 dark:border-white/10" data-testid="page-nav">
          <IconButton title="First page (Home)" className="!h-7 !w-7" disabled={curIndex <= 0} onClick={() => go(0)}>
            <ChevronFirst size={16} />
          </IconButton>
          <IconButton title="Previous page (Page Up)" className="!h-7 !w-7" disabled={curIndex <= 0} onClick={() => go(curIndex - 1)} testid="prev-page">
            <ChevronLeft size={16} />
          </IconButton>
          <span className="text-[12px] tabular-nums text-slate-500" data-testid="page-indicator" title={curIndex >= 0 ? `Page ${curIndex + 1} of ${pages.length}` : undefined}>
            {nums[curIndex] ?? 0} / {mainCount}
          </span>
          <IconButton title="Next page (Page Down)" className="!h-7 !w-7" disabled={curIndex >= pages.length - 1} onClick={() => go(curIndex + 1)} testid="next-page">
            <ChevronRight size={16} />
          </IconButton>
          <IconButton title="Last page (End)" className="!h-7 !w-7" disabled={curIndex >= pages.length - 1} onClick={() => go(pages.length - 1)}>
            <ChevronLast size={16} />
          </IconButton>
        </div>
      )}

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2" onDragOver={(e) => e.preventDefault()}>
        {!pages.length && (
          <div className="space-y-2 px-1 pt-6 text-center text-[12px] text-slate-500">
            <p>This board is an open canvas. Add pages to use it like a notebook.</p>
            <Button className="w-full" onClick={() => addBlankPage({ bg: { kind: 'lines', paper: '#ffffff' } })}>
              <FilePlus2 size={15} /> Add a page
            </Button>
            <Button className="w-full" onClick={async () => {
              for (const f of await pickFiles('application/pdf')) await importPdfFile(f);
            }}>
              <FileUp size={15} /> Import a PDF
            </Button>
          </div>
        )}
        {pages.map((p, i) => (
          <div
            key={p.id}
            data-page={p.id}
            data-testid="page-item"
            draggable={renaming !== p.id}
            onDragStart={(e) => {
              e.dataTransfer.setData('text/ink-page', p.id);
              e.dataTransfer.effectAllowed = 'move';
              setDrag({ id: p.id, over: i });
            }}
            onDragOver={(e) => {
              e.preventDefault();
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const over = e.clientY < r.top + r.height / 2 ? i : i + 1;
              if (drag && drag.over !== over) setDrag({ ...drag, over });
            }}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData('text/ink-page') || drag?.id;
              if (id && drag) {
                const from = pages.findIndex((q) => q.id === id);
                reorderPage(id, drag.over > from ? drag.over - 1 : drag.over);
              }
              setDrag(null);
            }}
            onDragEnd={() => setDrag(null)}
            className={cx('relative pb-3', p.sub && i > 0 && 'pl-3')}
          >
            {p.sub && i > 0 && <CornerDownRight size={12} className="absolute left-0 top-2 text-slate-300" />}
            {drag && drag.over === i && drag.id !== p.id && <div className="absolute -top-1.5 left-0 right-0 h-0.5 rounded bg-brand-500" />}
            {drag && i === pages.length - 1 && drag.over === pages.length && <div className="absolute -bottom-0.5 left-0 right-0 h-0.5 rounded bg-brand-500" />}
            <div className={cx('group relative cursor-pointer rounded-lg p-1', cur?.id === p.id ? 'bg-brand-50 ring-2 ring-brand-500 dark:bg-brand-500/15' : 'hover:bg-slate-100 dark:hover:bg-white/5', drag?.id === p.id && 'opacity-40')}>
              <div onClick={() => goToPage(p)}>
                <Thumb page={p} sig={sigs.get(p.id) ?? p.updatedAt} />
              </div>
              <div className="mt-1 flex items-center gap-1 px-0.5">
                <span className={cx('min-w-[18px] rounded px-1 text-center text-[11px] font-semibold tabular-nums', cur?.id === p.id ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300')} data-testid="page-number">{nums[i]}</span>
                {renaming === p.id ? (
                  <input
                    autoFocus
                    defaultValue={p.label ?? ''}
                    placeholder={p.type === 'pdfpage' ? `${p.title} p${p.pageIndex + 1}` : `Page ${nums[i]}`}
                    onBlur={(e) => (renamePage(p.id, e.target.value), setRenaming(null))}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                    className="h-5 min-w-0 flex-1 rounded border border-brand-500 bg-white px-1 text-[11px] outline-none dark:bg-[#0f1115]"
                  />
                ) : (
                  <span className="block min-w-0 flex-1 truncate text-[11px] text-slate-500" onDoubleClick={() => setRenaming(p.id)} title="Double-click to rename">
                    {p.label ?? (p.type === 'pdfpage' ? `${p.title} · p${p.pageIndex + 1}` : `Page ${nums[i]}`)}
                  </span>
                )}
                <Menu
                  align="right"
                  portal
                  trigger={(open) => (
                    <button data-testid="page-menu" title="Page actions" className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10" onClick={open}>
                      <MoreHorizontal size={15} />
                    </button>
                  )}
                >
                  {(close) => (
                    <>
                      <MenuItem icon={<Pencil size={14} />} onClick={() => (close(), setRenaming(p.id))}>Rename</MenuItem>
                      <MenuItem icon={<FilePlus2 size={14} />} onClick={() => (close(), addBlankPage({ where: { id: p.id, side: 'before' } }))}>Add blank page before</MenuItem>
                      <MenuItem icon={<FilePlus2 size={14} />} onClick={() => (close(), addBlankPage({ where: { id: p.id, side: 'after' } }))}>Add blank page after</MenuItem>
                      <MenuItem icon={<ArrowDownToLine size={14} />} onClick={() => (close(), addBlankPage({ where: { id: p.id, side: 'below' } }))}>
                        <span data-testid="menu-add-below">Add page below ({nums[i].split('.')[0]}.{(nums[i].split('.')[1] ? +nums[i].split('.')[1] : 0) + 1})</span>
                      </MenuItem>
                      {i > 0 &&
                        (p.sub ? (
                          <MenuItem icon={<CornerLeftUp size={14} />} onClick={() => (close(), setSubPage(p.id, false))}>Make it a main page</MenuItem>
                        ) : (
                          <MenuItem icon={<CornerDownRight size={14} />} onClick={() => (close(), setSubPage(p.id, true))}>
                            Make sub-page of {nums[i - 1].split('.')[0]}
                          </MenuItem>
                        ))}
                      <MenuItem icon={<Copy size={14} />} onClick={() => (close(), duplicatePage(p.id))}>Duplicate</MenuItem>
                      {p.type === 'page' && <MenuItem icon={<Paintbrush size={14} />} onClick={() => (close(), setBgFor(p.id))}>Page background…</MenuItem>}
                      <MenuItem icon={<ArrowUp size={14} />} onClick={() => (close(), reorderPage(p.id, i - 1))}>Move up</MenuItem>
                      <MenuItem icon={<ArrowDown size={14} />} onClick={() => (close(), reorderPage(p.id, i + 1))}>Move down</MenuItem>
                      <MenuSep />
                      <MenuItem danger icon={<Trash2 size={14} />} onClick={() => (close(), setConfirm(p))}>Delete page…</MenuItem>
                    </>
                  )}
                </Menu>
              </div>
            </div>
          </div>
        ))}
      </div>

      {(pages.length > 0 || missing.length > 0) && (
        <div className="shrink-0 space-y-1 border-t border-slate-100 p-2 dark:border-white/10">
          {missing.map((d) => (
            <button key={d.pdfAssetId} onClick={() => restorePdfPages(d.pdfAssetId)} className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11px] text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10">
              <RotateCcw size={13} /> Restore {d.missing.length} deleted page{d.missing.length > 1 ? 's' : ''} of “{d.title.slice(0, 18)}”
            </button>
          ))}
          {pdfDocs.map(([id, title]) => (
            <button key={id} onClick={() => downloadOriginalPdf(id, title)} className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5" title="The original file, exactly as imported">
              <Download size={13} /> Original “{title.slice(0, 20)}”
            </button>
          ))}
          {pages.length > 0 && (
            <div className="flex gap-1">
              <Button className="flex-1 !px-2 !py-1.5 !text-[12px]" onClick={() => exportPagesPdf('download')}>
                <FileDown size={14} /> Export PDF
              </Button>
              <Button className="!px-2 !py-1.5" onClick={() => exportPagesPdf('drive')}>
                <span title="Save a copy of the exported PDF to Google Drive (only when you click)" data-testid="export-drive">
                  <CloudUpload size={14} />
                </span>
              </Button>
            </div>
          )}
        </div>
      )}

      {confirm && (
        <Modal title={`Delete page ${nums[pages.findIndex((q) => q.id === confirm.id)] ?? ''}?`} onClose={() => setConfirm(null)}>
          <p>The page and the handwriting, text and images on it will be removed. Other pages aren't affected.</p>
          {confirm.type === 'pdfpage' && <p className="mt-2 text-[12px] text-slate-500">The original PDF file is kept unchanged – you can restore deleted PDF pages from the bottom of the page list.</p>}
          <p className="mt-2 text-[12px] text-slate-500">You can also undo this with Ctrl+Z.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button primary className="!bg-red-600 hover:!bg-red-700" onClick={() => (deletePages([confirm.id]), setConfirm(null))}>
              <span data-testid="confirm-delete-page">Delete page</span>
            </Button>
          </div>
        </Modal>
      )}
      {bgFor && <PageBgDialog pageId={bgFor} onClose={() => setBgFor(null)} />}
    </aside>
  );
}

function PageBgDialog({ pageId, onClose }: { pageId: string; onClose: () => void }) {
  const page = useBoard((s) => s.elements[pageId]);
  if (!page || page.type !== 'page') return null;
  const applyAll = (bg: BgSettings) => {
    const st = useBoard.getState();
    st.commit(Object.values(st.elements).filter((e) => e.type === 'page').map((e) => ({ ...e, bg }) as CanvasElement));
  };
  return (
    <Modal title="Page background" onClose={onClose} wide>
      <BackgroundPanel value={page.bg} onChange={(bg) => setPageBg(pageId, bg)} pageMode onApplyAll={applyAll} />
    </Modal>
  );
}

const Thumb = memo(function Thumb({ page, sig }: { page: AnyPage; sig: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const done = useRef<number | null>(null);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '200px' });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || done.current === sig) return;
    let alive = true;
    const t = setTimeout(() => {
      pageThumbnail(page, useBoard.getState().elements, THUMB_W)
        .then((u) => {
          if (alive && u) {
            setUrl(u);
            done.current = sig;
          }
        })
        .catch(() => {});
    }, url ? 250 : 0);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [visible, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const ratio = (page.height * page.scaleY) / (page.width * page.scaleX);
  return (
    <div ref={ref} className="overflow-hidden rounded border border-slate-200 bg-white dark:border-white/10" style={{ aspectRatio: `1 / ${ratio}` }}>
      {url ? <img src={url} alt="" className="h-full w-full object-cover" draggable={false} /> : <div className="h-full w-full animate-pulse bg-slate-100 dark:bg-white/5" />}
    </div>
  );
});

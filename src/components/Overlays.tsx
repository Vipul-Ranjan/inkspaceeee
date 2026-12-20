import { useState } from 'react';
import { CheckCircle2, FileText, Info, Loader2, Maximize, Minus, Plus, XCircle } from 'lucide-react';
import { useBoard } from '../store/board';
import { useToasts } from '../lib/toast';
import { elementBounds, unionBounds } from '../lib/geometry';
import { IconButton, cx } from './ui';
import { goToPage, pdfDocsOnBoard } from '../lib/pdf';
import { useRegisterSW } from 'virtual:pwa-register/react';

export function zoomBy(factor: number) {
  const st = useBoard.getState();
  const el = document.querySelector('[data-testid="canvas"]') as HTMLElement;
  const sx = el.clientWidth / 2, sy = el.clientHeight / 2;
  const c = st.camera;
  const scale = Math.max(0.05, Math.min(8, c.scale * factor));
  const wx = (sx - c.x) / c.scale, wy = (sy - c.y) / c.scale;
  st.setCamera({ scale, x: sx - wx * scale, y: sy - wy * scale });
}
export function zoomToFit() {
  const st = useBoard.getState();
  const el = document.querySelector('[data-testid="canvas"]') as HTMLElement;
  const els = st.selected.length ? st.selected.map((id) => st.elements[id]).filter(Boolean) : Object.values(st.elements);
  const b = unionBounds(els.map(elementBounds));
  if (!b) return st.setCamera({ x: 80, y: 80, scale: 1 });
  const pad = 80;
  const scale = Math.max(0.05, Math.min(2, (el.clientWidth - pad * 2) / Math.max(b.w, 1), (el.clientHeight - pad * 2) / Math.max(b.h, 1)));
  st.setCamera({ scale, x: el.clientWidth / 2 - (b.x + b.w / 2) * scale, y: el.clientHeight / 2 - (b.y + b.h / 2) * scale });
}
export function resetZoom() {
  zoomBy(1 / useBoard.getState().camera.scale);
}

export function ZoomControls() {
  const scale = useBoard((s) => s.camera.scale);
  return (
    <div data-overlay className="pointer-events-auto flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-float dark:border-white/10 dark:bg-[#1b1e25]/95">
      <IconButton title="Zoom out (Ctrl+-)" onClick={() => zoomBy(1 / 1.25)}>
        <Minus size={16} />
      </IconButton>
      <button data-testid="zoom-label" title="Reset to 100% (Ctrl+0)" onClick={resetZoom} className="w-12 text-center text-[12px] tabular-nums text-slate-600 hover:text-brand-600 dark:text-slate-300">
        {Math.round(scale * 100)}%
      </button>
      <IconButton title="Zoom in (Ctrl++)" onClick={() => zoomBy(1.25)}>
        <Plus size={16} />
      </IconButton>
      <IconButton title="Zoom to fit (Shift+1)" onClick={zoomToFit}>
        <Maximize size={16} />
      </IconButton>
    </div>
  );
}

export function PdfNavigator() {
  const elements = useBoard((s) => s.elements);
  const docs = pdfDocsOnBoard(elements);
  const [open, setOpen] = useState<string | null>(null);
  if (!docs.length) return null;
  return (
    <div data-overlay className="pointer-events-auto max-w-xs rounded-xl border border-slate-200 bg-white/95 p-1.5 shadow-float dark:border-white/10 dark:bg-[#1b1e25]/95">
      {docs.map((d) => (
        <div key={d.pdfAssetId}>
          <button onClick={() => setOpen(open === d.pdfAssetId ? null : d.pdfAssetId)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10">
            <FileText size={14} className="text-red-500" />
            <span className="flex-1 truncate">{d.title}</span>
            <span className="text-slate-400">{d.pages.length}p</span>
          </button>
          {open === d.pdfAssetId && (
            <div className="grid max-h-40 grid-cols-6 gap-1 overflow-y-auto p-1">
              {d.pages.map((p) => (
                <button key={p.id} onClick={() => goToPage(p)} className="rounded bg-slate-100 py-1 text-[11px] text-slate-600 hover:bg-brand-100 dark:bg-white/10 dark:text-slate-300">
                  {p.pageIndex + 1}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-20 left-1/2 z-[70] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div key={t.id} className={cx('pointer-events-auto flex max-w-md items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] shadow-float', t.kind === 'error' ? 'bg-red-600 text-white' : 'bg-slate-900 text-white dark:bg-white dark:text-slate-900')}>
          {t.kind === 'progress' ? <Loader2 size={15} className="animate-spin" /> : t.kind === 'success' ? <CheckCircle2 size={15} /> : t.kind === 'error' ? <XCircle size={15} /> : <Info size={15} />}
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh && !offlineReady) return null;
  return (
    <div className="fixed bottom-4 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-[13px] text-white shadow-float">
      {needRefresh ? 'A new version is available.' : 'Ready to work offline.'}
      {needRefresh && (
        <button className="rounded-lg bg-brand-500 px-2.5 py-1 font-medium" onClick={() => useBoard.getState().flush().then(() => updateServiceWorker(true))}>
          Update
        </button>
      )}
      <button className="text-white/60" onClick={() => (setNeedRefresh(false), setOfflineReady(false))}>
        Dismiss
      </button>
    </div>
  );
}

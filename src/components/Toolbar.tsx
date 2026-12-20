import {
  ArrowUpRight, Circle, Ruler, Diamond, Eraser, FileUp, Hand, Highlighter, ImagePlus, Minus, MousePointer2, Pen, Pencil, Square, StickyNote, Type, Zap,
} from 'lucide-react';
import { HIGHLIGHTS, PALETTE, STICKY_COLORS, useBoard } from '../store/board';
import type { Tool } from '../types';
import { IconButton, cx } from './ui';
import { insertImageFiles, pickFiles } from '../lib/insert';
import { importPdfFile } from '../lib/pdf';

const TOOLS: { id: Tool; icon: React.ReactNode; label: string; key: string }[] = [
  { id: 'select', icon: <MousePointer2 size={18} />, label: 'Select', key: 'V' },
  { id: 'hand', icon: <Hand size={18} />, label: 'Pan', key: 'H' },
  { id: 'pen', icon: <Pen size={18} />, label: 'Pen', key: 'P' },
  { id: 'pencil', icon: <Pencil size={18} />, label: 'Pencil', key: 'B' },
  { id: 'highlighter', icon: <Highlighter size={18} />, label: 'Highlighter', key: 'M' },
  { id: 'eraser', icon: <Eraser size={18} />, label: 'Eraser', key: 'E' },
  { id: 'line', icon: <Minus size={18} />, label: 'Line', key: 'L' },
  { id: 'arrow', icon: <ArrowUpRight size={18} />, label: 'Arrow', key: 'A' },
  { id: 'rect', icon: <Square size={18} />, label: 'Rectangle', key: 'R' },
  { id: 'ellipse', icon: <Circle size={18} />, label: 'Circle / ellipse', key: 'O' },
  { id: 'diamond', icon: <Diamond size={18} />, label: 'Diamond (decision)', key: 'D' },
  { id: 'text', icon: <Type size={18} />, label: 'Text', key: 'T' },
  { id: 'sticky', icon: <StickyNote size={18} />, label: 'Sticky note', key: 'N' },
  { id: 'laser', icon: <Zap size={18} />, label: 'Laser pointer', key: 'K' },
];

export function Toolbar() {
  const tool = useBoard((s) => s.tool);
  const setTool = useBoard((s) => s.setTool);
  return (
    <div data-overlay className="pointer-events-auto flex flex-col items-center gap-2">
      <div className="flex items-center gap-0.5 rounded-2xl border border-slate-200 bg-white/95 p-1 shadow-float backdrop-blur dark:border-white/10 dark:bg-[#1b1e25]/95" data-testid="toolbar">
        {TOOLS.map((t, i) => (
          <span key={t.id} className="flex items-center">
            {(i === 2 || i === 6 || i === 11) && <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-white/10" />}
            <IconButton testid={`tool-${t.id}`} title={`${t.label} (${t.key})`} active={tool === t.id} onClick={() => setTool(t.id)}>
              {t.icon}
            </IconButton>
          </span>
        ))}
        <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-white/10" />
        <IconButton title="Insert image (or paste / drop)" onClick={async () => insertImageFiles(await pickFiles('image/*'))}>
          <ImagePlus size={18} />
        </IconButton>
        <IconButton title="Import PDF to annotate" testid="import-pdf" onClick={async () => {
          for (const f of await pickFiles('application/pdf')) await importPdfFile(f);
        }}>
          <FileUp size={18} />
        </IconButton>
      </div>
      <StylePanel />
    </div>
  );
}

function Swatch({ color, active, onClick, ring }: { color: string; active: boolean; onClick: () => void; ring?: boolean }) {
  return (
    <button
      type="button"
      title={color}
      onClick={onClick}
      className={cx('h-6 w-6 rounded-full border transition-transform hover:scale-110', active ? 'ring-2 ring-brand-500 ring-offset-2 dark:ring-offset-[#1b1e25]' : '', ring || color === '#ffffff' ? 'border-slate-300' : 'border-black/10')}
      style={{ background: color === 'transparent' ? 'repeating-conic-gradient(#e2e8f0 0 25%, #fff 0 50%) 50% / 8px 8px' : color }}
    />
  );
}

function StylePanel() {
  const tool = useBoard((s) => s.tool);
  const styles = useBoard((s) => s.styles);
  const setStyle = useBoard((s) => s.setStyle);
  const fill = useBoard((s) => s.fill);
  const stickyColor = useBoard((s) => s.stickyColor);
  const eraserMode = useBoard((s) => s.eraserMode);
  const eraserSize = useBoard((s) => s.eraserSize);
  const set = useBoard((s) => s.set);
  const straight = useBoard((s) => s.straightHighlight);

  const key = tool === 'pen' || tool === 'pencil' || tool === 'highlighter' ? tool : tool === 'text' ? 'text' : ['line', 'arrow', 'rect', 'ellipse', 'diamond'].includes(tool) ? 'shape' : null;

  const panel = 'flex items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-float backdrop-blur dark:border-white/10 dark:bg-[#1b1e25]/95';

  if (tool === 'eraser')
    return (
      <div className={panel}>
        {(['stroke', 'point'] as const).map((m) => (
          <button key={m} onClick={() => set({ eraserMode: m })} className={cx('rounded-lg px-2.5 py-1 text-[12px]', eraserMode === m ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/25 dark:text-brand-100' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10')}>
            {m === 'stroke' ? 'Erase whole strokes' : 'Erase parts'}
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
        <input type="range" min={6} max={80} value={eraserSize} onChange={(e) => set({ eraserSize: +e.target.value })} className="w-24 accent-brand-600" title="Eraser size" />
      </div>
    );
  if (tool === 'sticky')
    return (
      <div className={panel}>
        {STICKY_COLORS.map((c) => (
          <Swatch key={c} color={c} active={c === stickyColor} onClick={() => set({ stickyColor: c })} />
        ))}
      </div>
    );
  if (!key) return null;
  const s = styles[key];
  const colors = key === 'highlighter' ? HIGHLIGHTS : PALETTE;
  const sizes = key === 'highlighter' ? [12, 18, 28] : key === 'text' ? [16, 22, 32, 48] : key === 'pencil' ? [1, 2, 3] : [2, 4, 7, 12];
  return (
    <div className={panel} data-testid="style-panel">
      {colors.map((c) => (
        <Swatch key={c} color={c} active={c === s.color} onClick={() => setStyle(key, { color: c })} />
      ))}
      <label className="relative h-6 w-6 cursor-pointer overflow-hidden rounded-full border border-slate-300" title="Custom colour" style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}>
        <input type="color" value={s.color} onChange={(e) => setStyle(key, { color: e.target.value })} className="absolute inset-0 cursor-pointer opacity-0" />
      </label>
      <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
      {sizes.map((z) => (
        <button key={z} onClick={() => setStyle(key, { size: z })} title={`Size ${z}`} className={cx('flex h-7 w-7 items-center justify-center rounded-lg', s.size === z ? 'bg-brand-100 dark:bg-brand-500/25' : 'hover:bg-slate-100 dark:hover:bg-white/10')}>
          {key === 'text' ? (
            <span className="text-slate-700 dark:text-slate-200" style={{ fontSize: Math.min(18, 8 + z / 3) }}>A</span>
          ) : (
            <span className="rounded-full bg-slate-700 dark:bg-slate-200" style={{ width: Math.min(20, 2 + z * (key === 'highlighter' ? 0.6 : 1.3)), height: Math.min(20, 2 + z * (key === 'highlighter' ? 0.6 : 1.3)) }} />
          )}
        </button>
      ))}
      {tool === 'highlighter' && (
        <>
          <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
          <button
            data-testid="straight-toggle"
            onClick={() => set({ straightHighlight: !straight })}
            title="Straight highlighter: draws ruler-straight lines (hold Shift to get straight lines in freehand mode)"
            className={cx('flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px]', straight ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/25 dark:text-brand-100' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10')}
          >
            <Ruler size={14} /> {straight ? 'Straight' : 'Freehand'}
          </button>
        </>
      )}
      {(tool === 'rect' || tool === 'ellipse' || tool === 'diamond') && (
        <>
          <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
          <span className="text-[11px] text-slate-400">Fill</span>
          {['transparent', '#e0e7ff', '#dcfce7', '#fef9c3', '#fee2e2'].map((c) => (
            <Swatch key={c} color={c} ring active={fill === c} onClick={() => set({ fill: c })} />
          ))}
        </>
      )}
    </div>
  );
}

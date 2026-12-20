import { useEffect, useState } from 'react';
import {
  ArrowUpRight, ChevronDown, Waves, Circle, Diamond, Eraser, FileUp, Grid3x3, Hand, Highlighter, ImagePlus, Lasso, Minus, MousePointer2, Pen, Pencil, Redo2, Ruler, Square, StickyNote, Type, Undo2, Zap, BookOpen,
} from 'lucide-react';
import { HIGHLIGHTS, PALETTE, STICKY_COLORS, useBoard } from '../store/board';
import type { Tool } from '../types';
import { IconButton, Menu, cx } from './ui';
import { insertImageFiles, pickFiles } from '../lib/insert';
import { importPdfFile } from '../lib/pdf';
import { BackgroundPanel } from './BackgroundPanel';
import { PEN_VARIANTS, PENCIL_VARIANTS } from '../lib/inks';
import { useWorkspace } from '../store/workspace';

type T = { id: Tool; icon: React.ReactNode; label: string; key: string };
const NAV: T[] = [
  { id: 'select', icon: <MousePointer2 size={18} />, label: 'Select', key: 'V' },
  { id: 'lasso', icon: <Lasso size={18} />, label: 'Lasso select', key: 'S' },
  { id: 'hand', icon: <Hand size={18} />, label: 'Pan', key: 'H' },
];
const INK: T[] = [
  { id: 'pen', icon: <Pen size={18} />, label: 'Pen', key: 'P' },
  { id: 'pencil', icon: <Pencil size={18} />, label: 'Pencil', key: 'B' },
  { id: 'highlighter', icon: <Highlighter size={18} />, label: 'Highlighter', key: 'M' },
  { id: 'eraser', icon: <Eraser size={18} />, label: 'Eraser', key: 'E' },
];
export const SHAPES: T[] = [
  { id: 'rect', icon: <Square size={18} />, label: 'Rectangle', key: 'R' },
  { id: 'ellipse', icon: <Circle size={18} />, label: 'Circle / ellipse', key: 'O' },
  { id: 'diamond', icon: <Diamond size={18} />, label: 'Diamond (decision)', key: 'D' },
  { id: 'line', icon: <Minus size={18} />, label: 'Line', key: 'L' },
  { id: 'arrow', icon: <ArrowUpRight size={18} />, label: 'Arrow', key: 'A' },
];
const MORE: T[] = [
  { id: 'text', icon: <Type size={18} />, label: 'Text', key: 'T' },
  { id: 'sticky', icon: <StickyNote size={18} />, label: 'Sticky note', key: 'N' },
  { id: 'laser', icon: <Zap size={18} />, label: 'Laser pointer', key: 'K' },
];

const Sep = () => <span className="mx-0.5 h-6 w-px shrink-0 bg-slate-200 dark:bg-white/10" />;

export function Toolbar() {
  const tool = useBoard((s) => s.tool);
  const setTool = useBoard((s) => s.setTool);
  const canUndo = useBoard((s) => s.undoStack.length > 0);
  const canRedo = useBoard((s) => s.redoStack.length > 0);
  const showPages = useBoard((s) => s.showPages);
  const bg = useBoard((s) => s.bg);
  const [lastShape, setLastShape] = useState<Tool>('rect');
  useEffect(() => {
    if (SHAPES.some((x) => x.id === tool)) setLastShape(tool);
  }, [tool]);
  const shape = SHAPES.find((x) => x.id === (SHAPES.some((x) => x.id === tool) ? tool : lastShape))!;
  const btn = (t: T) => (
    <IconButton key={t.id} testid={`tool-${t.id}`} title={`${t.label} (${t.key})`} active={tool === t.id} onClick={() => setTool(t.id)}>
      {t.icon}
    </IconButton>
  );

  return (
    <div data-overlay className="pointer-events-auto flex max-w-full flex-col items-center gap-2">
      <div className="relative z-10 flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-2xl border border-slate-200 bg-white/95 p-1 shadow-float backdrop-blur dark:border-white/10 dark:bg-[#1b1e25]/95" data-testid="toolbar">
        <IconButton title={showPages ? 'Hide page list' : 'Show page list'} active={showPages} onClick={() => useBoard.getState().set({ showPages: !showPages })} testid="toggle-pages">
          <BookOpen size={18} />
        </IconButton>
        <Sep />
        {NAV.map(btn)}
        <Sep />
        {INK.map(btn)}
        <Sep />
        <Menu
          trigger={(open) => (
            <span className="flex items-center">
              <IconButton testid="tool-shape" title={`${shape.label} (${shape.key})`} active={SHAPES.some((x) => x.id === tool)} onClick={() => setTool(shape.id)}>
                {shape.icon}
              </IconButton>
              <button title="More shapes" data-testid="shapes-menu" onClick={open} className="-ml-1 flex h-9 w-4 items-center justify-center rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10">
                <ChevronDown size={12} />
              </button>
            </span>
          )}
        >
          {(close) => (
            <div className="flex gap-0.5 p-0.5">
              {SHAPES.map((t) => (
                <IconButton key={t.id} testid={`tool-${t.id}`} title={`${t.label} (${t.key})`} active={tool === t.id} onClick={() => (setTool(t.id), close())}>
                  {t.icon}
                </IconButton>
              ))}
            </div>
          )}
        </Menu>
        {MORE.map(btn)}
        <Sep />
        <IconButton title="Insert image (or paste / drop)" onClick={async () => insertImageFiles(await pickFiles('image/*'))}>
          <ImagePlus size={18} />
        </IconButton>
        <IconButton title="Import PDF to annotate" testid="import-pdf" onClick={async () => {
          for (const f of await pickFiles('application/pdf')) await importPdfFile(f);
        }}>
          <FileUp size={18} />
        </IconButton>
        <Menu
          align="right"
          trigger={(open) => (
            <IconButton title="Board background" onClick={open} testid="bg-button">
              <Grid3x3 size={18} />
            </IconButton>
          )}
        >
          {() => (
            <BackgroundPanel
              value={bg}
              onChange={(b) => useWorkspace.getState().setBoardBg(b)}
              onMakeDefault={(b) => useWorkspace.getState().setBoardBg(b, true)}
            />
          )}
        </Menu>
        <Sep />
        <IconButton title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => useBoard.getState().undo()} testid="undo">
          <Undo2 size={18} />
        </IconButton>
        <IconButton title="Redo (Ctrl+Shift+Z / Ctrl+Y)" disabled={!canRedo} onClick={() => useBoard.getState().redo()} testid="redo">
          <Redo2 size={18} />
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
  if (tool === 'laser') return <LaserPanel className={panel} />;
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
      {(key === 'pen' || key === 'pencil') && (
        <>
          <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
          <Menu
            align="right"
            trigger={(open) => (
              <button data-testid="ink-type" onClick={open} title="Pen type" className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10">
                {(key === 'pen' ? PEN_VARIANTS : PENCIL_VARIANTS).find((v) => v.id === s.variant)?.label ?? 'Type'}
                <ChevronDown size={12} />
              </button>
            )}
          >
            {(close) => (
              <div className="w-60 p-1">
                {(key === 'pen' ? PEN_VARIANTS : PENCIL_VARIANTS).map((v) => (
                  <button
                    key={v.id}
                    data-testid={`ink-${v.id}`}
                    onClick={() => (setStyle(key, { variant: v.id }), close())}
                    className={cx('flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left', s.variant === v.id ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-slate-100 dark:hover:bg-white/10')}
                  >
                    <span className="text-[13px] text-slate-800 dark:text-slate-100">{v.label}</span>
                    <span className="text-[11px] text-slate-500">{v.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </Menu>
        </>
      )}
      {(key === 'pen' || key === 'pencil' || key === 'highlighter') && (
        <>
          <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
          <label className="flex items-center gap-1.5 text-[11px] text-slate-500" title="Stabilizer: smooths hand wobble for steadier lines (0 = off)">
            <Waves size={14} />
            <input
              type="range"
              min={0}
              max={10}
              step={1}
              value={s.stabilizer ?? 0}
              onChange={(e) => setStyle(key, { stabilizer: +e.target.value })}
              className="w-16 accent-brand-600"
              data-testid="stabilizer"
            />
            <span className="w-3 tabular-nums">{s.stabilizer ?? 0}</span>
          </label>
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

const LASER_DURATIONS: { ms: number; label: string }[] = [
  { ms: 900, label: '1 s' },
  { ms: 3000, label: '3 s' },
  { ms: 10000, label: '10 s' },
  { ms: 0, label: 'Until next stroke' },
];
const LASER_COLORS = ['#ef4444', '#22c55e', '#3b82f6', '#a855f7', '#f59e0b'];

function LaserPanel({ className }: { className: string }) {
  const laser = useBoard((s) => s.laser);
  const setPrefs = useBoard((s) => s.setPrefs);
  return (
    <div className={className} data-testid="laser-panel">
      {LASER_COLORS.map((c) => (
        <Swatch key={c} color={c} active={laser.color === c} onClick={() => setPrefs('laser', { color: c })} />
      ))}
      <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
      <span className="text-[11px] text-slate-400">Trail</span>
      {LASER_DURATIONS.map((d) => (
        <button
          key={d.ms}
          data-testid={`laser-${d.ms}`}
          onClick={() => setPrefs('laser', { duration: d.ms })}
          title={d.ms ? `The trail fades after ${d.label}` : 'The trail stays until you draw the next laser stroke (Esc clears it)'}
          className={cx('rounded-lg px-2 py-1 text-[12px]', laser.duration === d.ms ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/25 dark:text-brand-100' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10')}
        >
          {d.label}
        </button>
      ))}
    </div>
  );
}

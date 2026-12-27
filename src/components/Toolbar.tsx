import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpRight, Columns2, GripHorizontal, GripVertical, Rows2, ChevronDown, ChevronsDown, ChevronsUp, Trash2, Waves, Circle, Diamond, Eraser, FileUp, Grid3x3, Hand, Highlighter, ImagePlus, Lasso, Minus, MousePointer2, Pen, Pencil, Redo2, Ruler, Square, StickyNote, Type, Undo2, Zap, BookOpen,
} from 'lucide-react';
import { HIGHLIGHTS, PALETTE, STICKY_COLORS, useBoard, type EraserTarget } from '../store/board';
import { keyFor } from '../lib/colorKeys';
import { clearWithEraser, clearableElements, viewedPage, type ClearScope } from '../lib/erase';
import type { Tool } from '../types';
import { IconButton, Menu, cx } from './ui';
import { insertImageFiles, pickFiles } from '../lib/insert';
import { importPdfFile } from '../lib/pdf';
import { BackgroundPanel } from './BackgroundPanel';
import { PEN_VARIANTS, PENCIL_VARIANTS } from '../lib/inks';
import { useWorkspace } from '../store/workspace';
import { SelectionBar } from './SelectionBar';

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

type InkKey = 'pen' | 'pencil' | 'highlighter' | 'shape' | 'text';
function inkKeyOf(tool: Tool): InkKey | null {
  if (tool === 'pen' || tool === 'pencil' || tool === 'highlighter' || tool === 'text') return tool;
  return ['line', 'arrow', 'rect', 'ellipse', 'diamond'].includes(tool) ? 'shape' : null;
}

const Sep = () => <span className="mx-0.5 h-6 w-px shrink-0 bg-slate-200 dark:bg-white/10" />;

/**
 * Holds the toolbar. By default it sits centred at the top with the selection bar under it; once the user
 * drags it (grip) or stands it up (column), it floats where they put it, kept inside the board area.
 */
export function ToolbarDock() {
  const pos = useBoard((s) => s.toolbarPos);
  const vertical = useBoard((s) => s.toolbarVertical);
  const floating = !!pos || vertical;
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ aw: 0, ah: 0, dw: 0, dh: 0 });
  useLayoutEffect(() => {
    const dock = ref.current, area = dock?.parentElement;
    if (!dock || !area) return;
    const measure = () => setBox({ aw: area.clientWidth, ah: area.clientHeight, dw: dock.offsetWidth, dh: dock.offsetHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(dock);
    ro.observe(area);
    measure();
    return () => ro.disconnect();
  }, [floating]);
  const p = pos ?? { x: 12, y: 64 };
  // keep it on screen (the window got smaller, the style panel grew, …)
  const left = Math.max(0, Math.min(p.x, box.aw - box.dw));
  const top = Math.max(0, Math.min(p.y, box.ah - box.dh));
  return (
    <>
      <div
        ref={ref}
        data-toolbar-dock
        data-testid="toolbar-dock"
        className={floating ? 'pointer-events-none absolute z-30 flex flex-col items-start gap-2' : 'pointer-events-none absolute inset-x-0 top-16 z-20 flex flex-col items-center gap-2 px-2 max-lg:top-[68px]'}
        style={floating ? { left, top, maxWidth: box.aw || undefined } : undefined}
      >
        <Toolbar />
        {!floating && <SelectionBar />}
      </div>
      {floating && (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex flex-col items-center px-2 max-lg:top-[68px]">
          <SelectionBar />
        </div>
      )}
    </>
  );
}

/** Drag handle: move the toolbar anywhere on the board. Double-click puts it back at the top. */
function Grip({ vertical }: { vertical: boolean }) {
  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const grip = e.currentTarget;
    const dock = grip.closest('[data-toolbar-dock]') as HTMLElement | null;
    const bar = grip.closest('[data-toolbar-box]') as HTMLElement | null;
    const area = dock?.parentElement;
    if (!dock || !bar || !area) return;
    e.preventDefault();
    const a = area.getBoundingClientRect(), b = bar.getBoundingClientRect();
    const start = { x: b.left - a.left, y: b.top - a.top };
    const ox = e.clientX, oy = e.clientY;
    let moved = false;
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {
      /* pointer gone */
    }
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - ox, dy = ev.clientY - oy;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      useBoard.setState({ toolbarPos: { x: Math.round(start.x + dx), y: Math.round(start.y + dy) } });
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      if (moved) useBoard.getState().set({ toolbarPos: useBoard.getState().toolbarPos }); // remember it
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  };
  return (
    <button
      type="button"
      data-testid="toolbar-grip"
      title="Drag to move the toolbar (double-click: back to the top)"
      onPointerDown={onPointerDown}
      onDoubleClick={() => useBoard.getState().set({ toolbarPos: null, toolbarVertical: false })}
      className={cx('flex shrink-0 cursor-grab touch-none items-center justify-center rounded text-slate-400 hover:bg-slate-100 active:cursor-grabbing dark:hover:bg-white/10', vertical ? 'h-5 w-9' : 'h-9 w-5')}
    >
      {vertical ? <GripHorizontal size={16} /> : <GripVertical size={16} />}
    </button>
  );
}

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
  const min = useBoard((s) => s.toolbarMin);
  const styles = useBoard((s) => s.styles);
  const toggleMin = () => useBoard.getState().set({ toolbarMin: !min });
  const vertical = useBoard((s) => s.toolbarVertical);
  const pos = useBoard((s) => s.toolbarPos);
  const floating = vertical || !!pos;
  // a column of buttons wraps into a second column when the window is not tall enough
  const [rows, setRows] = useState(() => Math.max(6, Math.floor((innerHeight - 150) / 38)));
  useEffect(() => {
    const r = () => setRows(Math.max(6, Math.floor((innerHeight - 150) / 38)));
    addEventListener('resize', r);
    return () => removeEventListener('resize', r);
  }, []);
  const turn = () => useBoard.getState().set({ toolbarVertical: !vertical, toolbarPos: !vertical && !pos ? { x: 12, y: 64 } : pos });
  const sep = vertical ? null : <Sep />;
  const btn = (t: T) => (
    <IconButton key={t.id} testid={`tool-${t.id}`} title={`${t.label} (${t.key})`} active={tool === t.id} onClick={() => setTool(t.id)}>
      {t.icon}
    </IconButton>
  );

  if (min) {
    const cur = [...NAV, ...INK, ...SHAPES, ...MORE].find((x) => x.id === tool);
    const key = inkKeyOf(tool);
    return (
      <div data-overlay data-toolbar-box className="pointer-events-auto">
        <div className={cx('flex items-center gap-0.5 rounded-full border border-slate-200 bg-white/95 p-1 shadow-float backdrop-blur dark:border-white/10 dark:bg-[#1b1e25]/95', vertical && 'flex-col')} data-testid="toolbar-min">
          <Grip vertical={vertical} />
          <IconButton title={`${cur?.label ?? 'Tool'}: expand the toolbar (\\)`} active onClick={toggleMin} className="!rounded-full">
            {cur?.icon ?? <MousePointer2 size={18} />}
          </IconButton>
          {key && (
            <span className="m-1 h-4 w-4 rounded-full border border-black/10" style={{ background: styles[key].color }} title={`Colour ${styles[key].color}`} />
          )}
          <IconButton title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => useBoard.getState().undo()} className="!rounded-full">
            <Undo2 size={18} />
          </IconButton>
          <IconButton title="Redo (Ctrl+Shift+Z / Ctrl+Y)" disabled={!canRedo} onClick={() => useBoard.getState().redo()} className="!rounded-full">
            <Redo2 size={18} />
          </IconButton>
          <IconButton title="Expand toolbar (\)" onClick={toggleMin} testid="toolbar-expand" className="!rounded-full">
            <ChevronsDown size={18} />
          </IconButton>
        </div>
      </div>
    );
  }

  const barClass = 'relative z-10 gap-0.5 rounded-2xl border border-slate-200 bg-white/95 p-1 shadow-float backdrop-blur dark:border-white/10 dark:bg-[#1b1e25]/95';
  return (
    <div data-overlay data-toolbar-box className={cx('pointer-events-auto flex max-w-full gap-2', vertical ? 'flex-row items-start' : floating ? 'flex-col items-start' : 'flex-col items-center')}>
      <div
        className={cx(barClass, vertical ? 'grid shrink-0 grid-flow-col justify-items-center' : 'flex max-w-full flex-wrap items-center justify-center')}
        style={vertical ? { gridTemplateRows: `repeat(${rows}, auto)` } : undefined}
        data-testid="toolbar"
        data-vertical={vertical ? '1' : undefined}
      >
        <Grip vertical={vertical} />
        <IconButton title={showPages ? 'Hide page list' : 'Show page list'} active={showPages} onClick={() => useBoard.getState().set({ showPages: !showPages })} testid="toggle-pages">
          <BookOpen size={18} />
        </IconButton>
        {sep}
        {NAV.map(btn)}
        {sep}
        {INK.map(btn)}
        {sep}
        <Menu
          portal={floating}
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
        {sep}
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
          portal={floating}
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
        {sep}
        <IconButton title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => useBoard.getState().undo()} testid="undo">
          <Undo2 size={18} />
        </IconButton>
        <IconButton title="Redo (Ctrl+Shift+Z / Ctrl+Y)" disabled={!canRedo} onClick={() => useBoard.getState().redo()} testid="redo">
          <Redo2 size={18} />
        </IconButton>
        {sep}
        <IconButton title={vertical ? 'Lay the toolbar out in a row' : 'Stand the toolbar up (a column you can move anywhere)'} onClick={turn} testid="toolbar-turn">
          {vertical ? <Rows2 size={18} /> : <Columns2 size={18} />}
        </IconButton>
        <IconButton title="Minimise toolbar (\)" onClick={toggleMin} testid="toolbar-minimise">
          <ChevronsUp size={18} />
        </IconButton>
      </div>
      <StylePanel narrow={vertical} floating={floating} />
    </div>
  );
}

function Swatch({ color, active, onClick, ring, hint }: { color: string; active: boolean; onClick: () => void; ring?: boolean; hint?: string }) {
  return (
    <button
      type="button"
      title={hint ? `${color} (key ${hint})` : color}
      onClick={onClick}
      className={cx('h-6 w-6 rounded-full border transition-transform hover:scale-110', active ? 'ring-2 ring-brand-500 ring-offset-2 dark:ring-offset-[#1b1e25]' : '', ring || color === '#ffffff' ? 'border-slate-300' : 'border-black/10')}
      style={{ background: color === 'transparent' ? 'repeating-conic-gradient(#e2e8f0 0 25%, #fff 0 50%) 50% / 8px 8px' : color }}
    />
  );
}

function StylePanel({ narrow = false, floating = false }: { narrow?: boolean; floating?: boolean }) {
  const tool = useBoard((s) => s.tool);
  const styles = useBoard((s) => s.styles);
  const setStyle = useBoard((s) => s.setStyle);
  const fill = useBoard((s) => s.fill);
  const stickyColor = useBoard((s) => s.stickyColor);
  const set = useBoard((s) => s.set);
  const straight = useBoard((s) => s.straightHighlight);

  const recent = useBoard((s) => s.recentColors);
  const colorKeys = useBoard((s) => s.colorKeys);
  const recentTimer = useRef<number>();
  const key = inkKeyOf(tool);

  const panel = (narrow ? 'w-[272px] justify-start ' : 'justify-center ') + 'flex max-w-full flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-float backdrop-blur dark:border-white/10 dark:bg-[#1b1e25]/95';

  if (tool === 'eraser') return <EraserPanel className={panel} />;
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
        <Swatch key={c} color={c} active={c === s.color} onClick={() => setStyle(key, { color: c })} hint={keyFor(colorKeys[key === 'highlighter' ? 'highlighter' : 'ink'], c)} />
      ))}
      <label className="relative h-6 w-6 cursor-pointer overflow-hidden rounded-full border border-slate-300" title="Custom colour" style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}>
        <input
          type="color"
          value={s.color}
          onChange={(e) => {
            const c = e.target.value.toLowerCase();
            setStyle(key, { color: c });
            // remember it once the user stops dragging in the picker
            clearTimeout(recentTimer.current);
            recentTimer.current = window.setTimeout(() => {
              if (colors.includes(c)) return;
              set({ recentColors: [c, ...useBoard.getState().recentColors.filter((x) => x !== c)].slice(0, 6) });
            }, 700);
          }}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
      {recent.filter((c) => !colors.includes(c)).length > 0 && (
        <span className="flex items-center gap-1" data-testid="recent-colors" title="Recent custom colours">
          {recent
            .filter((c) => !colors.includes(c))
            .map((c) => (
              <button
                key={c}
                type="button"
                title={`${c} (right-click to forget)`}
                onClick={() => setStyle(key, { color: c })}
                onContextMenu={(e) => (e.preventDefault(), set({ recentColors: recent.filter((x) => x !== c) }))}
                className={cx('h-4 w-4 rounded-full border border-black/10 transition-transform hover:scale-125', c === s.color && 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-[#1b1e25]')}
                style={{ background: c }}
              />
            ))}
        </span>
      )}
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
            portal={floating}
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

const ERASER_TARGETS: { id: EraserTarget; label: string; hint: string }[] = [
  { id: 'all', label: 'Everything', hint: 'Ink, highlighter, shapes, text, notes and images' },
  { id: 'ink', label: 'Ink', hint: 'Only pen and pencil strokes: highlighting underneath is kept' },
  { id: 'highlighter', label: 'Highlighter', hint: 'Only highlighter strokes: your writing is kept' },
];
const ERASER_SIZES = [8, 16, 32, 56];

function EraserPanel({ className }: { className: string }) {
  const mode = useBoard((s) => s.eraserMode);
  const size = useBoard((s) => s.eraserSize);
  const target = useBoard((s) => s.eraserTarget);
  const set = useBoard((s) => s.set);
  const [confirm, setConfirm] = useState<{ scope: ClearScope; count: number } | null>(null);
  useEffect(() => {
    if (confirm === null) return;
    const t = setTimeout(() => setConfirm(null), 5000);
    return () => clearTimeout(t);
  }, [confirm]);
  useEffect(() => setConfirm(null), [target]);
  const seg = (on: boolean) => cx('rounded-lg px-2.5 py-1 text-[12px]', on ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/25 dark:text-brand-100' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10');
  const div = <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />;
  const hasPages = !!viewedPage();
  const what = target === 'all' ? '' : target === 'ink' ? ' ink' : ' highlighting';
  const clearBtn = (scope: ClearScope) => (
    <button
      key={scope}
      data-testid={scope === 'page' ? 'eraser-clear' : 'eraser-clear-board'}
      onClick={() => setConfirm({ scope, count: clearableElements(target, scope).length })}
      title={scope === 'page' ? `Remove all${what} on this page (Ctrl+Z brings it back)` : `Remove all${what} on every page and the whole board (Ctrl+Z brings it back)`}
      className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
    >
      <Trash2 size={14} /> Clear {scope}
    </button>
  );

  return (
    <div className={className} data-testid="eraser-panel">
      {(['stroke', 'point'] as const).map((m) => (
        <button key={m} onClick={() => set({ eraserMode: m })} className={seg(mode === m)} title={m === 'stroke' ? 'Touching a stroke removes all of it' : 'Rub out only the part you touch, like a real eraser'}>
          {m === 'stroke' ? 'Whole strokes' : 'Parts'}
        </button>
      ))}
      {div}
      <span className="text-[11px] text-slate-400">Erase</span>
      {ERASER_TARGETS.map((t) => (
        <button key={t.id} data-testid={`eraser-target-${t.id}`} onClick={() => set({ eraserTarget: t.id })} title={t.hint} className={seg(target === t.id)}>
          {t.label}
        </button>
      ))}
      {div}
      {ERASER_SIZES.map((z) => (
        <button key={z} onClick={() => set({ eraserSize: z })} title={`Size ${z} (, and . change it)`} className={cx('flex h-7 w-7 items-center justify-center rounded-lg', size === z ? 'bg-brand-100 dark:bg-brand-500/25' : 'hover:bg-slate-100 dark:hover:bg-white/10')}>
          <span className="rounded-full border-2 border-slate-500 dark:border-slate-300" style={{ width: 4 + z / 3.5, height: 4 + z / 3.5 }} />
        </button>
      ))}
      <input type="range" min={6} max={80} value={size} onChange={(e) => set({ eraserSize: +e.target.value })} className="w-20 accent-brand-600" title="Eraser size" />
      <span className="w-5 text-[11px] tabular-nums text-slate-500">{size}</span>
      {div}
      {confirm === null ? (
        hasPages ? [clearBtn('page'), clearBtn('board')] : clearBtn('board')
      ) : confirm.count === 0 ? (
        <span className="px-1 text-[12px] text-slate-500">Nothing{what} to clear {confirm.scope === 'page' ? 'on this page' : 'on the board'}</span>
      ) : (
        <span className="flex items-center gap-1 text-[12px]">
          <span className="text-slate-600 dark:text-slate-300">
            Remove {confirm.count}{what} item{confirm.count > 1 ? 's' : ''} {confirm.scope === 'page' ? 'from this page' : 'from the whole board'}?
          </span>
          <button data-testid="eraser-clear-confirm" onClick={() => (clearWithEraser(target, confirm.scope), setConfirm(null))} className="rounded-lg bg-red-600 px-2 py-1 text-white hover:bg-red-700">
            Clear
          </button>
          <button onClick={() => setConfirm(null)} className="rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10">
            Cancel
          </button>
        </span>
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

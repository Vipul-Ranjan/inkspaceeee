import { useEffect, useState } from 'react';
import { cacheKeys, deleteAssets, storageEstimate } from '../lib/db';
import { convertToClassicCoordinates, enableAnchoring, legacyPdfStats, switchLegacyPdfPages } from '../lib/migrations';
import { anchoringEnabled } from '../lib/anchors';
import { Button } from './ui';
import { toast } from '../lib/toast';
import { Check, Circle, Crosshair, Dot, EyeOff, MousePointer2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { BUILT_IN, defaultColorKeys, keyCombo, type ColorKey, type ColorKeys } from '../lib/colorKeys';
import { PALETTE, useBoard } from '../store/board';
import type { CursorStyle, FingerMode, StylusAction } from '../types';
import { ACTION_LABELS, recordPen, shapePressure, useStylusCaps } from '../lib/stylus';
import { cursorCss } from '../canvas/BoardCanvas';
import { Modal, cx } from './ui';

type Tab = 'pen' | 'colours' | 'stylus' | 'cursor' | 'storage';

export function PenSettings({ onClose, initial = 'pen' }: { onClose: () => void; initial?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial);
  return (
    <Modal title="Pen, stylus & cursor" onClose={onClose} wide>
      <div className="mb-4 flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/5" role="tablist">
        {(['pen', 'colours', 'stylus', 'cursor', 'storage'] as Tab[]).map((t) => (
          <button key={t} role="tab" data-testid={`tab-${t}`} onClick={() => setTab(t)} className={cx('flex-1 rounded-lg py-1.5 text-[13px] font-medium capitalize', tab === t ? 'bg-white text-slate-800 shadow-sm dark:bg-white/15 dark:text-white' : 'text-slate-500')}>
            {t === 'stylus' ? 'Stylus shortcuts' : t === 'colours' ? 'Colour keys' : t}
          </button>
        ))}
      </div>
      {tab === 'pen' && <PenTab />}
      {tab === 'colours' && <ColourKeysTab />}
      {tab === 'stylus' && <StylusTab />}
      {tab === 'cursor' && <CursorTab />}
      {tab === 'storage' && <StorageTab />}
      {tab !== 'storage' && <p className="mt-5 text-[11px] text-slate-400">These settings are saved on this device only, so your tablet and laptop can be set up differently.</p>}
    </Modal>
  );
}

// ---------------- Pen ----------------
function PenTab() {
  const pen = useBoard((s) => s.pen);
  const style = useBoard((s) => s.styles.pen);
  const eraserSize = useBoard((s) => s.eraserSize);
  const shapeSnap = useBoard((s) => s.shapeSnap);
  const st = useBoard.getState();
  return (
    <div className="space-y-5">
      <Field label="Pressure sensitivity" hint="0% = constant width, 100% = normal, 150% = very expressive">
        <input type="range" min={0} max={1.5} step={0.05} value={pen.sensitivity} onChange={(e) => st.setPrefs('pen', { sensitivity: +e.target.value })} className="w-full accent-brand-600" data-testid="pen-sensitivity" />
        <span className="w-12 text-right text-[12px] tabular-nums">{Math.round(pen.sensitivity * 100)}%</span>
      </Field>
      <Field label="Pressure curve" hint="Soft: light touch gets thick quickly. Firm: you must press harder.">
        <div className="flex gap-2">
          {(['soft', 'linear', 'firm'] as const).map((c) => (
            <button key={c} onClick={() => st.setPrefs('pen', { curve: c })} className={cx('flex flex-col items-center rounded-lg border px-3 py-1.5 text-[12px] capitalize', pen.curve === c ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-100' : 'border-slate-200 text-slate-600 dark:border-white/10 dark:text-slate-300')}>
              <CurveIcon curve={c} />
              {c}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Pen colour & thickness">
        <div className="flex flex-wrap items-center gap-1.5">
          {PALETTE.map((c) => (
            <button key={c} title={c} onClick={() => st.setStyle('pen', { color: c })} className={cx('h-6 w-6 rounded-full border border-black/15', style.color === c && 'ring-2 ring-brand-500 ring-offset-1')} style={{ background: c }} />
          ))}
          <input type="range" min={1} max={24} step={0.5} value={style.size} onChange={(e) => st.setStyle('pen', { size: +e.target.value })} className="ml-2 w-28 accent-brand-600" />
          <span className="text-[12px] tabular-nums">{style.size}</span>
        </div>
      </Field>
      <Field label="Eraser size">
        <input type="range" min={6} max={80} value={eraserSize} onChange={(e) => st.set({ eraserSize: +e.target.value })} className="w-full accent-brand-600" />
        <span className="w-12 text-right text-[12px] tabular-nums">{eraserSize}</span>
      </Field>
      <Field label="Fingers on the screen" hint="Two-finger pinch always zooms and pans.">
        <select value={pen.fingerMode} onChange={(e) => st.setPrefs('pen', { fingerMode: e.target.value as FingerMode })} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[13px] dark:border-white/10 dark:bg-[#0f1115]" data-testid="finger-mode">
          <option value="draw">Draw (like the pen)</option>
          <option value="navigate">Navigate – one finger pans (pen-only drawing)</option>
          <option value="ignore">Ignore single fingers</option>
        </select>
      </Field>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" className="mt-1 accent-brand-600" checked={pen.palmRejection} onChange={(e) => st.setPrefs('pen', { palmRejection: e.target.checked })} />
        <span>
          <b className="text-[13px]">Palm rejection</b>
          <br />
          <span className="text-[12px] text-slate-500">Ignore touches while the pen is near the screen or writing, and large contact patches (a resting hand).</span>
        </span>
      </label>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" className="mt-1 accent-brand-600" checked={pen.fastInk} onChange={(e) => st.setPrefs('pen', { fastInk: e.target.checked })} data-testid="fast-ink" />
        <span>
          <b className="text-[13px]">Fast ink</b>
          <br />
          <span className="text-[12px] text-slate-500">Draws the line you are writing on a low-latency layer, slightly ahead of the pen (the browser predicts where it is going), so ink keeps up with the pen – also while screen sharing. Only what you actually wrote is saved. Turn off if the line flickers on your device.</span>
        </span>
      </label>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" className="mt-1 accent-brand-600" checked={shapeSnap} onChange={(e) => st.set({ shapeSnap: e.target.checked })} data-testid="shape-snap" />
        <span>
          <b className="text-[13px]">Hold to snap shapes</b>
          <br />
          <span className="text-[12px] text-slate-500">Draw a line, circle, rectangle, triangle or arrow and keep the pen still at the end for half a second: it becomes a clean shape. Ordinary writing is never changed.</span>
        </span>
      </label>
      <PressureTester />
    </div>
  );
}

function CurveIcon({ curve }: { curve: 'soft' | 'linear' | 'firm' }) {
  const g = curve === 'soft' ? 0.6 : curve === 'firm' ? 1.6 : 1;
  const pts = Array.from({ length: 11 }, (_, i) => `${i * 3},${30 - Math.pow(i / 10, g) * 28}`).join(' ');
  return (
    <svg width="32" height="32" className="mb-0.5">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function PressureTester() {
  const pen = useBoard((s) => s.pen);
  const [info, setInfo] = useState('Write here with your stylus to test pressure');
  const [raw, setRaw] = useState(0);
  return (
    <div>
      <b className="text-[13px]">Test pad</b>
      <div
        data-overlay
        className="mt-2 flex h-24 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 text-[12px] text-slate-500 dark:border-white/20"
        style={{ touchAction: 'none' }}
        onPointerMove={(e) => {
          recordPen(e.nativeEvent);
          if (!e.buttons) return;
          setRaw(e.pressure);
          setInfo(`${e.pointerType} · raw ${e.pressure.toFixed(2)} → ink ${(e.pointerType === 'pen' ? shapePressure(e.pressure || 0.5, pen) : 0.5).toFixed(2)} · tilt ${e.tiltX}/${e.tiltY}`);
        }}
      >
        <span>{info}</span>
        <span className="h-2 w-48 overflow-hidden rounded bg-slate-200 dark:bg-white/10">
          <span className="block h-full bg-brand-500" style={{ width: `${raw * 100}%` }} />
        </span>
      </div>
    </div>
  );
}

// ---------------- Stylus ----------------
function StylusTab() {
  const stylus = useBoard((s) => s.stylus);
  const caps = useStylusCaps();
  const st = useBoard.getState();
  const options = (allowed: StylusAction[]) => allowed.map((a) => <option key={a} value={a}>{ACTION_LABELS[a]}</option>);
  const all: StylusAction[] = ['none', 'eraser', 'lasso', 'pan', 'highlighter', 'undo', 'redo', 'toggle-eraser', 'prev-tool', 'prev-page', 'next-page'];
  const rows: { key: keyof typeof stylus; label: string; detected: boolean | null; note: string; allowed: StylusAction[] }[] = [
    { key: 'barrel', label: 'Side button (press while writing)', detected: caps.barrel, note: 'Most Wacom, XP-Pen, Huion and Surface pens.', allowed: all },
    { key: 'second', label: 'Eraser end / second side button', detected: caps.eraserEnd || caps.secondButton, note: 'Pens with an eraser tip (Surface, Wacom) or a second button.', allowed: all },
    { key: 'longPress', label: 'Long press (hold still ~½ s, then drag)', detected: null, note: 'Works with any stylus – done by the app.', allowed: ['none', 'lasso', 'pan', 'eraser', 'undo', 'toggle-eraser'] },
    { key: 'doubleTap', label: 'Double-tap the pen tip on the same spot', detected: null, note: 'Works with any stylus – done by the app. Two quick dots on the exact same spot trigger it.', allowed: ['none', 'toggle-eraser', 'undo', 'redo', 'prev-tool', 'next-page', 'prev-page', 'lasso', 'highlighter'] },
  ];
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 p-3 dark:border-white/10" data-testid="stylus-caps">
        <div className="mb-2 text-[13px] font-semibold">What your pen reports {caps.seenPen ? '' : '(touch the test pad or canvas with your pen)'}</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] sm:grid-cols-3">
          <Cap ok={caps.seenPen} label="Pen detected" />
          <Cap ok={caps.pressure} label="Pressure" />
          <Cap ok={caps.tilt} label="Tilt" />
          <Cap ok={caps.hover} label="Hover" />
          <Cap ok={caps.barrel} label="Side button" />
          <Cap ok={caps.eraserEnd || caps.secondButton} label="Eraser end / 2nd button" />
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          Press each button while touching the test pad (Pen tab) to detect it. Browsers only expose pressure, tilt, hover, side buttons and the eraser end. Apple Pencil squeeze/double-tap and the Surface Pen top-button click are handled by the operating system and can't reach a web app – use the app's own long-press and double-tap gestures below instead.
        </p>
      </div>
      {rows.map((r) => (
        <div key={r.key} className="flex flex-wrap items-center gap-3">
          <div className="min-w-[220px] flex-1">
            <div className="text-[13px] font-medium">{r.label}</div>
            <div className="text-[11px] text-slate-500">
              {r.detected === null ? r.note : r.detected ? 'Detected on this pen ✓' : `Not detected yet. ${r.note}`}
            </div>
          </div>
          <select data-testid={`stylus-${r.key}`} value={stylus[r.key]} onChange={(e) => st.setPrefs('stylus', { [r.key]: e.target.value as StylusAction })} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[13px] dark:border-white/10 dark:bg-[#0f1115]">
            {options(r.allowed)}
          </select>
        </div>
      ))}
      <div className="rounded-xl bg-slate-50 p-3 text-[12px] dark:bg-white/5">
        <b>Tablet express keys / keyboard shortcuts</b> – map your tablet's buttons to these keys in its driver:
        <div className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-3">
          {[
            ['P', 'Pen'], ['E', 'Eraser'], ['M', 'Highlighter'], ['S', 'Lasso'], ['Q', 'Previous tool'], ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
            [', / .', 'Thinner / thicker'], ['1 – 9', 'Colour 1–9'], ['PgUp / PgDn', 'Previous / next page'], ['Space (hold)', 'Pan'],
          ].map(([k, v]) => (
            <span key={k}>
              <kbd className="rounded bg-white px-1 font-mono text-[11px] shadow-sm dark:bg-white/10">{k}</kbd> {v}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function Cap({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={cx('flex items-center gap-1', ok ? 'text-emerald-600' : 'text-slate-400')}>
      {ok ? <Check size={13} /> : <X size={13} />} {label}
    </span>
  );
}

// ---------------- Cursor ----------------
const STYLES: { id: CursorStyle; label: string; icon: React.ReactNode }[] = [
  { id: 'arrow', label: 'Arrow', icon: <MousePointer2 size={18} /> },
  { id: 'crosshair', label: 'Crosshair (+)', icon: <Crosshair size={18} /> },
  { id: 'dot', label: 'Small dot', icon: <Dot size={18} /> },
  { id: 'circle', label: 'Circle', icon: <Circle size={18} /> },
  { id: 'none', label: 'Invisible', icon: <EyeOff size={18} /> },
];

function CursorTab() {
  const c = useBoard((s) => s.cursor);
  const st = useBoard.getState();
  const preview = cursorCss(c.style, c, false);
  return (
    <div className="space-y-5">
      <Field label="Cursor style (mouse & trackpad)">
        <div className="flex flex-wrap gap-2">
          {STYLES.map((s) => (
            <button key={s.id} data-testid={`cursor-${s.id}`} onClick={() => st.setPrefs('cursor', { style: s.id })} className={cx('flex w-[88px] flex-col items-center gap-1 rounded-lg border py-2 text-[11px]', c.style === s.id ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-100' : 'border-slate-200 text-slate-600 dark:border-white/10 dark:text-slate-300')}>
              {s.icon}
              {s.label}
            </button>
          ))}
        </div>
      </Field>
      <Field label="While a stylus hovers" hint="Many people prefer no cursor (or a dot) with a pen, because the pen tip already shows where ink lands.">
        <select value={c.stylusStyle} onChange={(e) => st.setPrefs('cursor', { stylusStyle: e.target.value as CursorStyle | 'same' })} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[13px] dark:border-white/10 dark:bg-[#0f1115]" data-testid="cursor-stylus">
          <option value="same">Same as mouse</option>
          {STYLES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Size">
        <input type="range" min={6} max={48} value={c.size} onChange={(e) => st.setPrefs('cursor', { size: +e.target.value })} className="w-full accent-brand-600" data-testid="cursor-size" />
        <span className="w-12 text-right text-[12px] tabular-nums">{c.size}px</span>
      </Field>
      <Field label="Colour">
        <div className="flex flex-wrap items-center gap-1.5">
          {['#111827', '#ef4444', '#2563eb', '#16a34a', '#9333ea', '#f59e0b', '#ffffff'].map((col) => (
            <button key={col} onClick={() => st.setPrefs('cursor', { color: col })} className={cx('h-6 w-6 rounded-full border border-black/15', c.color === col && 'ring-2 ring-brand-500 ring-offset-1')} style={{ background: col }} />
          ))}
          <input type="color" value={c.color} onChange={(e) => st.setPrefs('cursor', { color: e.target.value })} className="h-6 w-8 cursor-pointer" />
        </div>
      </Field>
      <label className="flex cursor-pointer items-center gap-2 text-[13px]">
        <input type="checkbox" className="accent-brand-600" checked={c.brushCircle} onChange={(e) => st.setPrefs('cursor', { brushCircle: e.target.checked })} />
        Circle cursor shows the real brush size (pen, pencil, highlighter)
      </label>
      <div>
        <b className="text-[13px]">Preview</b> <span className="text-[12px] text-slate-500">– move your mouse or pen over the box</span>
        <div data-testid="cursor-preview" className="mt-2 flex h-28 items-center justify-center rounded-xl border border-slate-200 bg-[#fdfdf8] text-[12px] text-slate-400 dark:border-white/10" style={{ cursor: preview }}>
          {c.style === 'none' ? 'Cursor hidden' : c.style === 'arrow' ? 'Standard arrow' : ''}
          {(c.style === 'crosshair' || c.style === 'dot' || c.style === 'circle') && (
            <img alt="cursor preview" src={preview.slice(5, preview.indexOf('")'))} style={{ width: c.size, height: c.size }} />
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[13px] font-semibold">{label}</div>
      <div className="flex items-center gap-3">{children}</div>
      {hint && <div className="mt-1 text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

// ---------------- Colour keys ----------------
function ColourKeysTab() {
  const keys = useBoard((s) => s.colorKeys);
  const save = (next: ColorKeys) => useBoard.getState().set({ colorKeys: next });
  return (
    <div className="space-y-6" data-testid="colour-keys">
      <p className="text-[12px] text-slate-500">
        Press a key to switch the colour of the tool you are using. Click a key box and press any key or combination (letters, numbers,
        F-keys, Alt/Shift/Ctrl + key – handy for tablet express keys). Backspace clears it, Esc cancels.
      </p>
      <KeyList title="Pen, pencil, shapes & text" list={keys.ink} onChange={(ink) => save({ ...keys, ink })} which="ink" />
      <KeyList title="Highlighter" list={keys.highlighter} onChange={(highlighter) => save({ ...keys, highlighter })} which="highlighter" />
      <Button onClick={() => save(defaultColorKeys())}>
        <RotateCcw size={14} /> Reset to 1–9
      </Button>
    </div>
  );
}

function KeyList({ title, list, onChange, which }: { title: string; list: ColorKey[]; onChange: (l: ColorKey[]) => void; which: string }) {
  const [listening, setListening] = useState<number | null>(null);
  useEffect(() => {
    if (listening === null) return;
    // capture phase: runs before the app's own shortcuts, which must not fire while a key is being assigned
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') return setListening(null);
      if (e.key === 'Backspace' || e.key === 'Delete') {
        onChange(list.map((k, i) => (i === listening ? { ...k, key: '' } : k)));
        return setListening(null);
      }
      const combo = keyCombo(e);
      if (!combo) return; // a lone modifier: wait for the real key
      // a key can pick only one colour per list: take it away from any other row
      onChange(list.map((k, i) => (i === listening ? { ...k, key: combo } : k.key === combo ? { ...k, key: '' } : k)));
      setListening(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening, list, onChange]);

  return (
    <div>
      <div className="mb-2 text-[13px] font-semibold">{title}</div>
      <div className="space-y-1.5">
        {list.map((k, i) => (
          <div key={i} className="flex items-center gap-2" data-testid={`colour-key-${which}-${i}`}>
            <label className="relative h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-full border border-black/15" style={{ background: k.color }} title="Change colour">
              <input type="color" value={k.color} onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} className="absolute inset-0 cursor-pointer opacity-0" />
            </label>
            <button
              type="button"
              data-testid="key-capture"
              onClick={() => setListening(listening === i ? null : i)}
              className={cx(
                'min-w-[110px] rounded-lg border px-2.5 py-1 text-left font-mono text-[12px]',
                listening === i ? 'animate-pulse border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-100' : 'border-slate-200 text-slate-700 dark:border-white/10 dark:text-slate-200',
              )}
            >
              {listening === i ? 'Press a key…' : k.key || <span className="text-slate-400">no key</span>}
            </button>
            {k.key && BUILT_IN[k.key] && <span className="text-[11px] text-amber-600 dark:text-amber-400">replaces “{BUILT_IN[k.key]}”</span>}
            <button type="button" title="Remove" onClick={() => onChange(list.filter((_, j) => j !== i))} className="ml-auto rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-white/10">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      {list.length < 20 && (
        <button
          type="button"
          data-testid={`add-colour-key-${which}`}
          onClick={() => (onChange([...list, { key: '', color: '#3b82f6' }]), setListening(list.length))}
          className="mt-2 flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-white/5"
        >
          <Plus size={14} /> Add a colour
        </button>
      )}
    </div>
  );
}

// ---------------- Storage ----------------
function StorageTab() {
  const [est, setEst] = useState<StorageEstimate | null>(null);
  const [cache, setCache] = useState({ pages: 0, thumbs: 0 });
  const [legacy, setLegacy] = useState({ withPreviews: 0, switched: 0 });
  const [anchored, setAnchored] = useState(anchoringEnabled());
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setEst(await storageEstimate());
    setCache({ pages: (await cacheKeys('pdfr:')).length, thumbs: (await cacheKeys('thumb:')).length });
    setLegacy(await legacyPdfStats());
    setAnchored(anchoringEnabled());
  };
  useEffect(() => {
    void refresh();
  }, []);
  const run = async (f: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await f();
      toast(done, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
      void refresh();
    }
  };
  return (
    <div className="space-y-5 text-[13px]" data-testid="storage-tab">
      <div className="rounded-xl bg-slate-50 p-3 text-[12px] leading-relaxed dark:bg-white/5">
        <b>Where things are kept</b>
        <ul className="mt-1 list-disc pl-4 text-slate-600 dark:text-slate-300">
          <li>Original PDFs and images you insert → your Google Drive (“Inkspace Files”, in the same notebook and board folders as the sidebar), uploaded once.</li>
          <li>Handwriting, page order, hidden pages, backgrounds → Firestore (small records).</li>
          <li>PDF page previews and thumbnails → this device only (re-created from the PDF whenever needed).</li>
          <li>Exported PDFs → downloaded; saved to Drive only when you press the Drive button.</li>
        </ul>
      </div>
      <div>
        <div className="font-semibold">This device</div>
        <p className="text-[12px] text-slate-500">
          {est ? `${((est.usage ?? 0) / 1e6).toFixed(1)} MB used of ~${((est.quota ?? 0) / 1e9).toFixed(1)} GB available. ` : ''}
          Cached previews: {cache.pages} pages, {cache.thumbs} thumbnails (oldest are dropped automatically).
        </p>
        <Button className="mt-2" disabled={busy} onClick={() => run(async () => deleteAssets([...(await cacheKeys('pdfr:')), ...(await cacheKeys('thumb:'))]), 'Preview cache cleared')}>
          Clear preview cache
        </Button>
      </div>
      <div>
        <div className="font-semibold">PDFs imported with older versions</div>
        <p className="text-[12px] text-slate-500">
          {legacy.withPreviews} page{legacy.withPreviews === 1 ? '' : 's'} still use a stored JPG preview; {legacy.switched} switched to on-device rendering.
          Switching is reversible and never deletes anything from Google Drive – once you're happy, you can delete the old “…-pN.jpg” files from the board’s folder in Inkspace Files yourself.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button disabled={busy || !legacy.withPreviews} onClick={() => run(() => switchLegacyPdfPages(true), 'Old PDF pages now render from the original PDF')}>
            <span data-testid="switch-legacy">Render old PDF pages on this device</span>
          </Button>
          <Button disabled={busy || !legacy.switched} onClick={() => run(() => switchLegacyPdfPages(false), 'Switched back to the stored JPG previews')}>
            Switch back to JPG previews
          </Button>
        </div>
      </div>
      <div>
        <div className="font-semibold">Page-anchored annotations {anchored ? '(on)' : '(off)'}</div>
        <p className="text-[12px] text-slate-500">
          Ink is stored relative to its page, so reordering pages writes only small page records and ink drawn on another device always lands on the right page.
          Before going back to an older Inkspace build, use “Prepare data for an older version”: it converts anchored ink back to plain canvas coordinates.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {anchored ? (
            <Button disabled={busy} onClick={() => run(convertToClassicCoordinates, 'Annotations converted for older versions; anchoring is off on this device')}>
              Prepare data for an older version
            </Button>
          ) : (
            <Button disabled={busy} onClick={() => run(async () => enableAnchoring(), 'Page anchoring is on again')}>
              Turn page anchoring back on
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

import type { BgSettings } from '../types';
import { BG_STYLES, LINE_PRESETS, PAPER_PRESETS, cssBackground, resolveBg } from '../lib/patterns';
import { Button, cx } from './ui';

interface Props {
  value: BgSettings;
  onChange: (bg: BgSettings) => void;
  pageMode?: boolean;
  onMakeDefault?: (bg: BgSettings) => void;
  onApplyAll?: (bg: BgSettings) => void;
}

const sameStyle = (a: BgSettings, b: BgSettings) => a.kind === b.kind && (b.paper ? (a.paper ?? '').toLowerCase() === b.paper.toLowerCase() : true);

/** Background chooser: styles, paper colour, line colour, spacing, thickness, pattern on/off. */
export function BackgroundPanel({ value, onChange, pageMode, onMakeDefault, onApplyAll }: Props) {
  const r = resolveBg(value, pageMode ? '#ffffff' : undefined);
  const set = (patch: Partial<BgSettings>) => onChange({ ...value, ...patch });
  return (
    <div className="w-[340px] max-w-full space-y-3 p-1" data-testid="bg-panel">
      <div className="grid grid-cols-4 gap-1.5">
        {BG_STYLES.map((s) => {
          const preview = { ...s.bg, paper: s.bg.paper ?? value.paper, line: value.line, thickness: value.thickness };
          const active = sameStyle(value, s.bg);
          return (
            <button
              key={s.id}
              data-testid={`bg-${s.id}`}
              title={s.label}
              onClick={() => onChange({ ...value, kind: s.bg.kind, paper: s.bg.paper ?? (s.id === 'plain' ? '#ffffff' : value.paper), spacing: undefined })}
              className={cx('flex flex-col items-center gap-1 rounded-lg p-1 text-[10px] leading-tight text-slate-600 dark:text-slate-300', active ? 'bg-brand-50 ring-2 ring-brand-500 dark:bg-brand-500/20' : 'hover:bg-slate-100 dark:hover:bg-white/5')}
            >
              <span className="h-11 w-full rounded border border-slate-200 dark:border-white/10" style={cssBackground(preview, { x: 2, y: 2, scale: 0.55 }, false, true)} />
              <span className="text-center">{s.label}</span>
            </button>
          );
        })}
      </div>

      <Row label="Paper">
        {PAPER_PRESETS.map((p) => (
          <Swatch key={p.hex} color={p.hex} title={p.label} active={r.paper.toLowerCase() === p.hex} onClick={() => set({ paper: p.hex })} />
        ))}
        <ColorInput value={r.paper} onChange={(paper) => set({ paper })} title="Custom paper colour" />
      </Row>

      <Row label="Lines">
        <button onClick={() => set({ line: undefined })} className={cx('h-6 rounded-full border px-2 text-[10px]', !value.line ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-100' : 'border-slate-300 text-slate-500')}>
          Auto
        </button>
        {LINE_PRESETS.map((c) => (
          <Swatch key={c} color={c} active={value.line?.toLowerCase() === c} onClick={() => set({ line: c })} />
        ))}
        <ColorInput value={value.line ?? '#3b82f6'} onChange={(line) => set({ line })} title="Custom line colour" />
      </Row>

      <Slider label="Spacing" min={4} max={80} step={1} value={r.spacing} unit="" onChange={(spacing) => set({ spacing })} onReset={value.spacing ? () => set({ spacing: undefined }) : undefined} testid="bg-spacing" />
      <Slider label="Thickness" min={0.5} max={3} step={0.25} value={r.thickness} unit="px" onChange={(thickness) => set({ thickness })} onReset={value.thickness !== undefined ? () => set({ thickness: undefined }) : undefined} />

      <label className="flex cursor-pointer items-center gap-2 text-[12px] text-slate-600 dark:text-slate-300">
        <input type="checkbox" className="accent-brand-600" checked={value.show !== false} onChange={(e) => set({ show: e.target.checked })} data-testid="bg-show" />
        Show lines / grid (off = paper colour only)
      </label>

      {(onMakeDefault || onApplyAll) && (
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-white/10">
          {onMakeDefault && <Button className="!py-1.5 !text-[12px]" onClick={() => onMakeDefault(value)}>Use for new boards</Button>}
          {onApplyAll && <Button className="!py-1.5 !text-[12px]" onClick={() => onApplyAll(value)}>Apply to all blank pages</Button>}
        </div>
      )}
      <p className="text-[11px] text-slate-400">
        {pageMode ? 'Applies to this page only. ' : 'Applies to this board’s canvas and syncs to your other devices. Blank pages keep their own background. '}
        Backgrounds are never part of your ink – erasers can’t touch them.
      </p>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span className="w-14 shrink-0 pt-1 text-[11px] font-medium text-slate-500">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function Swatch({ color, active, onClick, title }: { color: string; active: boolean; onClick: () => void; title?: string }) {
  return (
    <button title={title ?? color} onClick={onClick} className={cx('h-6 w-6 rounded-full border border-black/15', active && 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-[#1b1e25]')} style={{ background: color }} />
  );
}

function ColorInput({ value, onChange, title }: { value: string; onChange: (v: string) => void; title: string }) {
  return (
    <label className="relative h-6 w-6 cursor-pointer overflow-hidden rounded-full border border-slate-300" title={title} style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}>
      <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
    </label>
  );
}

function Slider({ label, min, max, step, value, unit, onChange, onReset, testid }: { label: string; min: number; max: number; step: number; value: number; unit: string; onChange: (v: number) => void; onReset?: () => void; testid?: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-[11px] font-medium text-slate-500">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="flex-1 accent-brand-600" data-testid={testid} />
      <span className="w-10 text-right text-[11px] tabular-nums text-slate-500">
        {value}
        {unit}
      </span>
      <button onClick={onReset} disabled={!onReset} className="text-[10px] text-brand-600 disabled:invisible">
        reset
      </button>
    </div>
  );
}

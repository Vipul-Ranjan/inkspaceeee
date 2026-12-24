import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

export function IconButton({
  title, onClick, active, disabled, children, className, testid,
}: { title: string; onClick?: (e: React.MouseEvent) => void; active?: boolean; disabled?: boolean; children: ReactNode; className?: string; testid?: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      data-testid={testid}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors disabled:opacity-35',
        active ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/25 dark:text-brand-100' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10',
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * A dropdown menu. `portal` renders it on top of everything, positioned at the trigger and kept on screen –
 * for triggers inside a scrolling or narrow container (e.g. the page list) that would otherwise clip it.
 */
export function Menu({ trigger, children, align = 'left', up, portal }: { trigger: (open: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; up?: boolean; portal?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    // a portalled menu doesn't follow its trigger when something scrolls: close it instead
    const s = (e: Event) => portal && !pop.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', h, true);
    window.addEventListener('keydown', k);
    window.addEventListener('scroll', s, true);
    return () => {
      window.removeEventListener('pointerdown', h, true);
      window.removeEventListener('keydown', k);
      window.removeEventListener('scroll', s, true);
    };
  }, [open, portal]);
  useLayoutEffect(() => {
    if (!open || !portal || !ref.current || !pop.current) return setPos(null);
    const t = ref.current.getBoundingClientRect();
    const m = pop.current.getBoundingClientRect();
    let left = align === 'right' ? t.right - m.width : t.left;
    left = Math.max(8, Math.min(left, innerWidth - m.width - 8));
    let top = up ? t.top - m.height - 8 : t.bottom + 4;
    if (top + m.height > innerHeight - 8) top = t.top - m.height - 4; // no room below: open upwards
    setPos({ left, top: Math.max(8, top) });
  }, [open, portal, align, up]);
  if (portal)
    return (
      <div className="relative" ref={ref}>
        {trigger(() => setOpen((o) => !o))}
        {open &&
          createPortal(
            <div
              ref={pop}
              data-overlay
              className="pointer-events-auto fixed z-[70] min-w-[210px] rounded-xl border border-slate-200 bg-white p-1 shadow-float animate-in dark:border-white/10 dark:bg-[#1b1e25]"
              style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: 'hidden' }}
            >
              {children(() => setOpen(false))}
            </div>,
            document.body,
          )}
      </div>
    );
  return (
    <div className="relative" ref={ref}>
      {trigger(() => setOpen((o) => !o))}
      {open && (
        <div
          data-overlay
          className={cx(
            'absolute z-50 min-w-[210px] rounded-xl border border-slate-200 bg-white p-1 shadow-float animate-in dark:border-white/10 dark:bg-[#1b1e25]',
            align === 'right' ? 'right-0' : 'left-0',
            up ? 'bottom-full mb-2' : 'top-full mt-1',
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, children, onClick, danger, hint }: { icon?: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; hint?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px]',
        danger ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10',
      )}
    >
      <span className="flex w-4 justify-center opacity-80">{icon}</span>
      <span className="flex-1">{children}</span>
      {hint && <span className="text-[11px] text-slate-400">{hint}</span>}
    </button>
  );
}
export const MenuSep = () => <div className="my-1 h-px bg-slate-100 dark:bg-white/10" />;

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div data-overlay className="pointer-events-auto fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[2px]" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('max-h-[85vh] w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-float dark:border-white/10 dark:bg-[#1b1e25]', wide ? 'max-w-2xl' : 'max-w-md')}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-white/10">
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">{title}</h2>
          <IconButton title="Close" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        <div className="max-h-[calc(85vh-60px)] overflow-y-auto p-5 text-sm text-slate-700 dark:text-slate-300">{children}</div>
      </div>
    </div>
  );
}

export function Button({ children, onClick, primary, className, disabled }: { children: ReactNode; onClick?: () => void; primary?: boolean; className?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-[13px] font-medium transition-colors disabled:opacity-50',
        primary ? 'bg-brand-600 text-white hover:bg-brand-700' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10',
        className,
      )}
    >
      {children}
    </button>
  );
}

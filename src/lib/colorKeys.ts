import { HIGHLIGHTS, PALETTE } from './palette';

/** One colour shortcut: a key combination ("1", "R", "Alt+2", "F5", "Num3") and the colour it picks. */
export interface ColorKey {
  key: string;
  color: string;
}
export interface ColorKeys {
  /** Pen, pencil, shapes and text. */
  ink: ColorKey[];
  highlighter: ColorKey[];
}

/** Keys 1–9 pick the palette colours. */
export function defaultColorKeys(): ColorKeys {
  return {
    ink: PALETTE.slice(0, 9).map((color, i) => ({ key: String(i + 1), color })),
    highlighter: HIGHLIGHTS.map((color, i) => ({ key: String(i + 1), color })),
  };
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS']);

/**
 * A layout-independent name for the key combination of a keydown, or null for a lone modifier.
 * Digits and letters come from the physical key, so Shift+1 is "Shift+1" (not "!").
 */
export function keyCombo(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  let main: string;
  if (/^Digit\d$/.test(e.code)) main = e.code.slice(5);
  else if (/^Key[A-Z]$/.test(e.code)) main = e.code.slice(3);
  else if (/^Numpad\d$/.test(e.code)) main = 'Num' + e.code.slice(6);
  else if (e.key === ' ') main = 'Space';
  else main = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const mods = [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : ''].filter(Boolean);
  return [...mods, main].join('+');
}

/** Built-in shortcuts a colour key would replace (the colour key wins while a drawing tool is active). */
export const BUILT_IN: Record<string, string> = {
  V: 'Select tool', S: 'Lasso tool', H: 'Pan tool', P: 'Pen tool', B: 'Pencil tool', M: 'Highlighter tool', E: 'Eraser tool',
  L: 'Line tool', A: 'Arrow tool', R: 'Rectangle tool', O: 'Ellipse tool', D: 'Diamond tool', T: 'Text tool', N: 'Sticky note tool',
  K: 'Laser pointer', Q: 'Previous tool', ',': 'Smaller pen', '.': 'Bigger pen', '[': 'Send to back', ']': 'Bring to front',
  '\\': 'Minimise toolbar', 'Shift+/': 'Keyboard shortcuts', '?': 'Keyboard shortcuts', Escape: 'Deselect', Delete: 'Delete selection',
  Backspace: 'Delete selection', Enter: 'Edit text', PageUp: 'Previous page', PageDown: 'Next page', Home: 'First page', End: 'Last page',
  Space: 'Hold to pan', 'Shift+1': 'Zoom to fit', 'Ctrl+Z': 'Undo', 'Ctrl+Shift+Z': 'Redo', 'Ctrl+Y': 'Redo', 'Ctrl+A': 'Select all',
  'Ctrl+D': 'Duplicate', 'Ctrl+C': 'Copy', 'Ctrl+V': 'Paste', 'Ctrl+X': 'Cut', 'Ctrl+0': 'Reset zoom', 'Ctrl+=': 'Zoom in', 'Ctrl+-': 'Zoom out',
  'Ctrl+\\': 'Toggle sidebar', ArrowUp: 'Move selection', ArrowDown: 'Move selection', ArrowLeft: 'Move selection', ArrowRight: 'Move selection',
};

/** Read saved colour keys, falling back to the defaults for anything missing or malformed. */
export function loadColorKeys(saved: unknown): ColorKeys {
  const ok = (l: unknown): l is ColorKey[] => Array.isArray(l) && l.every((k) => k && typeof k.key === 'string' && typeof k.color === 'string');
  const s = (saved ?? {}) as Partial<ColorKeys>;
  const d = defaultColorKeys();
  return { ink: ok(s.ink) ? s.ink : d.ink, highlighter: ok(s.highlighter) ? s.highlighter : d.highlighter };
}

/** The key bound to a colour in a list, for hints on swatches. */
export function keyFor(list: ColorKey[], color: string) {
  return list.find((k) => k.key && k.color.toLowerCase() === color.toLowerCase())?.key;
}

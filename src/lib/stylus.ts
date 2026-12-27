import { create } from 'zustand';
import type { PenPrefs } from '../store/board';
import type { StylusAction } from '../types';

/**
 * What the connected pen has actually reported in this session. Browsers expose pens through
 * Pointer Events only: pressure, tilt, hover, the side (barrel) button (buttons & 2), sometimes a
 * second side button (buttons & 4) and the eraser end (buttons & 32). Pen-specific gestures such as
 * Apple Pencil squeeze/double-tap or Surface Pen top-button clicks are NOT exposed to web pages.
 */
export interface StylusCaps {
  seenPen: boolean;
  pressure: boolean;
  tilt: boolean;
  hover: boolean;
  barrel: boolean;
  secondButton: boolean;
  eraserEnd: boolean;
  lastPressure: number;
}
export const useStylusCaps = create<StylusCaps>(() => ({
  seenPen: false, pressure: false, tilt: false, hover: false, barrel: false, secondButton: false, eraserEnd: false, lastPressure: 0,
}));

export function recordPen(e: PointerEvent) {
  if (e.pointerType !== 'pen') return;
  const c = useStylusCaps.getState();
  const patch: Partial<StylusCaps> = {};
  if (!c.seenPen) patch.seenPen = true;
  if (!c.pressure && e.pressure > 0 && e.pressure !== 0.5 && e.buttons) patch.pressure = true;
  if (!c.tilt && (e.tiltX || e.tiltY)) patch.tilt = true;
  if (!c.hover && !e.buttons && e.type === 'pointermove') patch.hover = true;
  if (!c.barrel && (e.buttons & 2) === 2) patch.barrel = true;
  if (!c.secondButton && (e.buttons & 4) === 4) patch.secondButton = true;
  if (!c.eraserEnd && ((e.buttons & 32) === 32 || e.button === 5)) patch.eraserEnd = true;
  if (e.buttons) patch.lastPressure = e.pressure;
  if (Object.keys(patch).length) useStylusCaps.setState(patch);
}

/** Pressure curve + sensitivity, applied as ink is recorded (so strokes look the same on every device). */
export function shapePressure(p: number, prefs: PenPrefs) {
  const g = prefs.curve === 'soft' ? 0.6 : prefs.curve === 'firm' ? 1.6 : 1;
  const curved = Math.pow(Math.max(0, Math.min(1, p)), g);
  const v = 0.5 + (curved - 0.5) * prefs.sensitivity;
  return Math.max(0.04, Math.min(1, v));
}

/** Actions that happen once on press (no drawing) vs. ones that apply while the button is held. */
export const INSTANT_ACTIONS: StylusAction[] = ['undo', 'redo', 'toggle-eraser', 'prev-tool', 'prev-page', 'next-page'];

export const ACTION_LABELS: Record<StylusAction, string> = {
  none: 'Do nothing',
  eraser: 'Eraser (while held)',
  lasso: 'Lasso select',
  pan: 'Pan the page',
  highlighter: 'Highlighter (while held)',
  undo: 'Undo',
  redo: 'Redo',
  'toggle-eraser': 'Switch pen ⇄ eraser',
  'prev-tool': 'Previous tool',
  'prev-page': 'Previous page',
  'next-page': 'Next page',
};

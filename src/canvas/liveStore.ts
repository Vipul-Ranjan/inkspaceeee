import { create } from 'zustand';
import type Konva from 'konva';
import type { CanvasElement } from '../types';
import type { Rect } from '../lib/geometry';

/** Fast-changing interaction state kept apart from the board store so the element tree doesn't re-render. */
interface LiveState {
  preview: CanvasElement | null;
  marquee: Rect | null;
  cursor: { x: number; y: number; r: number; brush?: boolean; color?: string } | null;
  set: (p: Partial<LiveState>) => void;
}
export const useLive = create<LiveState>((set) => ({ preview: null, marquee: null, cursor: null, set }));

export const stageRef: { current: Konva.Stage | null } = { current: null };

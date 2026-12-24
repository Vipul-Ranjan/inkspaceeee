import { create } from 'zustand';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success' | 'progress';
  /** Optional button shown on the toast; clicking it dismisses the toast and runs `run`. */
  action?: ToastAction;
}
export interface ToastAction {
  label: string;
  run: () => void;
}
interface ToastState {
  toasts: Toast[];
  push: (text: string, kind?: Toast['kind'], ms?: number) => number;
  update: (id: number, text: string, kind?: Toast['kind'], ms?: number, action?: ToastAction) => void;
  dismiss: (id: number) => void;
}
let n = 1;
export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push(text, kind = 'info', ms = 3500) {
    const id = n++;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    if (kind !== 'progress') setTimeout(() => get().dismiss(id), ms);
    return id;
  },
  update(id, text, kind, ms = 3500, action) {
    set({ toasts: get().toasts.map((t) => (t.id === id ? { ...t, text, kind: kind ?? t.kind, action } : t)) });
    if (kind && kind !== 'progress') setTimeout(() => get().dismiss(id), ms);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
export const toast = (text: string, kind?: Toast['kind'], ms?: number) => useToasts.getState().push(text, kind, ms);

import { ArrowDownToLine, ArrowUpToLine, Copy, Image as ImageIcon, Lock, Trash2, Unlock } from 'lucide-react';
import { PALETTE, useBoard } from '../store/board';
import type { CanvasElement } from '../types';
import { IconButton } from './ui';
import { exportBoardPng } from '../lib/exporters';
import { duplicateSelection } from '../lib/clipboard';

export function recolor(e: CanvasElement, color: string): CanvasElement {
  switch (e.type) {
    case 'stroke':
    case 'line':
    case 'arrow':
    case 'text':
      return { ...e, color };
    case 'rect':
    case 'ellipse':
    case 'diamond':
      return { ...e, stroke: color };
    default:
      return e;
  }
}

export function SelectionBar() {
  const selected = useBoard((s) => s.selected);
  const elements = useBoard((s) => s.elements);
  const tool = useBoard((s) => s.tool);
  if (tool !== 'select' || !selected.length) return null;
  const els = selected.map((id) => elements[id]).filter(Boolean);
  const st = useBoard.getState();
  const allLocked = els.every((e) => e.locked);
  const colorable = els.some((e) => ['stroke', 'line', 'arrow', 'text', 'rect', 'ellipse', 'diamond'].includes(e.type));

  const zs = Object.values(elements).map((e) => e.z);
  const toFront = () => {
    let z = Math.max(...zs);
    st.commit([...els].sort((a, b) => a.z - b.z).map((e) => ({ ...e, z: ++z })));
  };
  const toBack = () => {
    let z = Math.min(...zs) - els.length - 1;
    st.commit([...els].sort((a, b) => a.z - b.z).map((e) => ({ ...e, z: z++ })));
  };

  return (
    <div data-overlay className="pointer-events-auto flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-2 py-1 shadow-float dark:border-white/10 dark:bg-[#1b1e25]/95" data-testid="selection-bar">
      <span className="px-1.5 text-[12px] text-slate-500">{els.length} selected</span>
      {colorable && (
        <div className="flex items-center gap-1 px-1">
          {PALETTE.slice(0, 8).map((c) => (
            <button key={c} title={c} className="h-5 w-5 rounded-full border border-black/10 hover:scale-110" style={{ background: c }} onClick={() => st.commit(els.map((e) => recolor(e, c)))} />
          ))}
        </div>
      )}
      <span className="mx-0.5 h-5 w-px bg-slate-200 dark:bg-white/10" />
      <IconButton title="Bring to front ( ] )" onClick={toFront}>
        <ArrowUpToLine size={16} />
      </IconButton>
      <IconButton title="Send to back ( [ )" onClick={toBack}>
        <ArrowDownToLine size={16} />
      </IconButton>
      <IconButton title="Duplicate (Ctrl+D)" onClick={duplicateSelection}>
        <Copy size={16} />
      </IconButton>
      <IconButton title={allLocked ? 'Unlock' : 'Lock (prevents moving & erasing)'} onClick={() => st.commit(els.map((e) => ({ ...e, locked: !allLocked })))}>
        {allLocked ? <Unlock size={16} /> : <Lock size={16} />}
      </IconButton>
      <IconButton title="Export selection as PNG" onClick={() => exportBoardPng(true)}>
        <ImageIcon size={16} />
      </IconButton>
      <IconButton title="Delete (Del)" onClick={() => st.remove(selected)}>
        <Trash2 size={16} className="text-red-500" />
      </IconButton>
    </div>
  );
}

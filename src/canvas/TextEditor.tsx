import { useLayoutEffect, useRef, useState } from 'react';
import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { CanvasElement } from '../types';
import { displayColor } from './ElementNode';

const measureCtx = document.createElement('canvas').getContext('2d')!;
function measureWidth(text: string, fontSize: number, bold?: boolean) {
  measureCtx.font = `${bold ? 'bold ' : ''}${fontSize}px Inter, system-ui, sans-serif`;
  return Math.max(...text.split('\n').map((l) => measureCtx.measureText(l || ' ').width));
}

/** HTML textarea overlaid on the canvas for typing into text, sticky notes and shapes. */
export function TextEditor() {
  const editingId = useBoard((s) => s.editingId);
  const draft = useBoard((s) => s.draft);
  const existing = useBoard((s) => (s.editingId ? s.elements[s.editingId] : undefined));
  const camera = useBoard((s) => s.camera);
  const dark = useWorkspace((s) => s.theme === 'dark');
  const el: CanvasElement | undefined = existing ?? (draft && draft.id === editingId ? draft : undefined);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState('');
  const doneRef = useRef(false);
  const armed = useRef(false);

  // Focus synchronously when the editor appears, so the very first keystrokes are never lost or selected over.
  useLayoutEffect(() => {
    if (!el) return;
    doneRef.current = false;
    const initial = 'text' in el ? (el.text ?? '') : '';
    setValue(initial);
    const t = ref.current;
    armed.current = false;
    if (t) {
      t.value = initial;
      t.focus();
      t.select();
    }
    // The click that opened the editor can still move focus away during this frame: ignore that blur,
    // re-focus, and only select the text if nothing has been typed yet.
    const raf = requestAnimationFrame(() => {
      const t2 = ref.current;
      if (t2 && document.activeElement !== t2) t2.focus();
      if (t2 && t2.value === initial) t2.select();
      armed.current = true;
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  useLayoutEffect(() => {
    const t = ref.current;
    if (!t || !el || el.type !== 'text') return;
    t.style.height = '0px';
    t.style.height = t.scrollHeight + 'px';
  });

  if (!el || !(el.type === 'text' || el.type === 'sticky' || el.type === 'rect' || el.type === 'ellipse' || el.type === 'diamond')) return null;

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    const st = useBoard.getState();
    const text = value.replace(/\s+$/, '');
    if (el.type === 'text') {
      if (!existing) {
        if (text) {
          st.commit([{ ...el, text, width: Math.min(640, Math.max(40, measureWidth(text, el.fontSize, el.bold) + 12)) }]);
          useBoard.setState({ tool: 'select', selected: [] });
        }
      } else if (!text) st.remove([el.id]);
      else if (text !== el.text) st.commit([{ ...el, text }]);
    } else if (!existing) st.commit([{ ...el, text }]); // new sticky note: one undo step
    else if (text !== (el.text ?? '')) st.commit([{ ...el, text }]);
    useBoard.setState({ editingId: null, draft: null });
  };

  const s = camera.scale;
  const left = el.x * s + camera.x;
  const top = el.y * s + camera.y;
  const common: React.CSSProperties = {
    position: 'absolute',
    left,
    top,
    transformOrigin: '0 0',
    transform: `rotate(${el.rotation}deg) scale(${el.scaleX}, ${el.scaleY})`,
    resize: 'none',
    outline: 'none',
    background: 'transparent',
    fontFamily: 'Inter, system-ui, sans-serif',
    overflow: 'hidden',
    zIndex: 20,
  };
  let style: React.CSSProperties;
  if (el.type === 'text') {
    style = {
      ...common,
      width: Math.max(el.width, measureWidth(value || ' ', el.fontSize, el.bold) + 24) * s,
      fontSize: el.fontSize * s,
      lineHeight: 1.3,
      color: displayColor(el.color, dark),
      fontWeight: el.bold ? 700 : 400,
      padding: 0,
      border: `1px dashed ${dark ? '#6366f1' : '#a5b4fc'}`,
      whiteSpace: 'pre-wrap',
    };
  } else if (el.type === 'sticky') {
    style = { ...common, width: el.width * s, height: el.height * s, padding: 16 * s, fontSize: el.fontSize * s, lineHeight: 1.35, color: '#1f2937', border: 'none', background: el.fill, borderRadius: 4 * s, boxShadow: '0 4px 12px rgba(0,0,0,.18)' };
  } else {
    style = { ...common, width: el.width * s, height: el.height * s, padding: 8 * s, fontSize: (el.fontSize ?? 18) * s, textAlign: 'center', color: displayColor(el.stroke, dark), border: 'none', paddingTop: Math.max(0, el.height / 2 - 14) * s };
  }

  return (
    <textarea
      data-overlay
      ref={ref}
      value={value}
      placeholder={el.type === 'text' ? 'Type…' : el.type === 'sticky' ? 'Write a note…' : ''}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => (armed.current ? finish() : requestAnimationFrame(() => ref.current?.focus()))}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          finish();
        }
      }}
      style={style}
      spellCheck
    />
  );
}

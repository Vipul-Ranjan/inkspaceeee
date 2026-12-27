import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Circle, Layer, Rect, Shape, Stage, Transformer } from 'react-konva';
import Konva from 'konva';
import { sortedElements, useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { Camera, CanvasElement, ShapeElement, StrokeElement, StrokeKind } from '../types';
import { clamp, elementBounds, hitTest, hitTestPath, intersects, splitStrokeAlong, strokePath, uid, type Rect as R } from '../lib/geometry';
import { ElementNode, displayColor } from './ElementNode';
import { stageRef, useLive } from './liveStore';
import { TextEditor } from './TextEditor';
import { insertImageFiles } from '../lib/insert';
import { importPdfFile } from '../lib/pdf';
import { erasable } from '../lib/erase';
import { recognizeShape } from '../lib/shapes';
import { cssBackground, hexToRgb, rulingOf } from '../lib/patterns';
import { inkFill, inkOpacity, type InkVariant } from '../lib/inks';
import { INSTANT_ACTIONS, recordPen, shapePressure } from '../lib/stylus';
import { stepPage } from '../lib/pages';
import type { StylusAction, Tool } from '../types';

Konva.dragButtons = [0];
Konva.hitOnDragEnabled = false;

type Mode = null | 'draw' | 'shape' | 'erase' | 'pan' | 'marquee' | 'laser' | 'pinch' | 'lasso' | 'ignore';

interface Gesture {
  mode: Mode;
  pointerId: number;
  startX: number; // world
  startY: number;
  lastSX: number; // screen
  lastSY: number;
  camStart?: Camera;
  stroke?: { kind: StrokeKind; points: number[]; color: string; size: number; opacity: number; pressure: boolean; variant?: string };
  /** stabilizer: smoothed pen position + the real last position (to catch up on lift) */
  smooth?: { x: number; y: number; p: number; k: number; kp: number; rx: number; ry: number; rp: number };
  eraseBefore?: Map<string, CanvasElement>;
  eraseCreated?: Set<string>;
  /**
   * While erasing, the board data isn't touched until the pen lifts (that would rebuild the whole board on
   * every movement): `work` is the board as it will be, erased items are hidden on the canvas (`hidden`),
   * and pieces left by the "Parts" eraser are drawn on the live layer (`pieces`).
   */
  work?: Record<string, CanvasElement>;
  hidden?: Set<string>;
  pieces?: Map<string, { el: StrokeElement; dark: boolean }>;
  shift?: boolean;
  downAt?: number; // ms, for tap / long-press detection
  downSX?: number;
  downSY?: number;
  moved?: boolean; // moved beyond the tap threshold
  /** hold-to-snap: where the pen last came to rest (screen), and whether the stroke became a clean shape */
  hold?: { sx: number; sy: number };
  snapped?: boolean;
  /** mouse / pen / touch – which kind of pointer started this gesture */
  ptype?: string;
}

const MIN_SCALE = 0.05;
const MAX_SCALE = 8;

export function BoardCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const liveLayerRef = useRef<Konva.Layer>(null);
  const mainLayerRef = useRef<Konva.Layer>(null);
  const trRef = useRef<Konva.Transformer>(null);
  /** The stroke being written is drawn here (not on Konva): a low-latency canvas when "Fast ink" is on. */
  const inkCanvas = useRef<HTMLCanvasElement | null>(null);
  const inkCtx = useRef<CanvasRenderingContext2D | null>(null);
  const inkHas = useRef(false);
  const inkRaf = useRef(0);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const g = useRef<Gesture>({ mode: null, pointerId: -1, startX: 0, startY: 0, lastSX: 0, lastSY: 0 });
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mx: number; my: number; cam: Camera } | null>(null);
  const spaceDown = useRef(false);
  const laser = useRef<{ x: number; y: number; t: number; s: number }[]>([]);
  const laserStroke = useRef(0);
  const laserRaf = useRef(0);
  const lassoPts = useRef<number[]>([]);
  const lastPenAt = useRef(0);
  const longPressTimer = useRef<number | undefined>(undefined);
  const snapTimer = useRef<number | undefined>(undefined);
  const lastTap = useRef<{ t: number; sx: number; sy: number; ids: string[] } | null>(null);
  const [pointerKind, setPointerKind] = useState<'mouse' | 'pen' | 'touch'>('mouse');
  const pointerKindRef = useRef<string>('mouse');
  const setPointerKindRef = (k: 'mouse' | 'pen' | 'touch') => {
    pointerKindRef.current = k;
    setPointerKind(k);
  };

  const elements = useBoard((s) => s.elements);
  const selected = useBoard((s) => s.selected);
  const tool = useBoard((s) => s.tool);
  const camera = useBoard((s) => s.camera);
  const background = useBoard((s) => s.bg);
  const editingId = useBoard((s) => s.editingId);
  const editShape = useBoard((s) => s.editShape);
  const fastInk = useBoard((s) => s.pen.fastInk);
  const lineEdit = (() => {
    const id = tool === 'select' ? (selected.length === 1 ? selected[0] : null) : editShape;
    return id && isLine(elements[id]) ? id : null;
  })();
  const dark = useWorkspace((s) => s.theme === 'dark');

  // ---------- sizing ----------
  useLayoutEffect(() => {
    const el = containerRef.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // ---------- visible elements (viewport culling) ----------
  const sorted = useMemo(() => sortedElements(elements), [elements]);
  const boundsCache = useRef(new Map<string, { u: number; b: R }>());
  const viewport = useMemo(() => {
    const m = 200 / camera.scale;
    return { x: -camera.x / camera.scale - m, y: -camera.y / camera.scale - m, w: size.w / camera.scale + 2 * m, h: size.h / camera.scale + 2 * m };
  }, [camera, size]);
  const visible = useMemo(() => {
    const cache = boundsCache.current;
    return sorted.filter((e) => {
      let c = cache.get(e.id);
      if (!c || c.u !== e.updatedAt) {
        c = { u: e.updatedAt, b: elementBounds(e) };
        cache.set(e.id, c);
      }
      return intersects(c.b, viewport) || selected.includes(e.id);
    });
  }, [sorted, viewport, selected]);

  // In dark mode ink is lightened for contrast – except where it sits on a white PDF page, image or sticky.
  const onLight = useMemo(() => {
    const set = new Set<string>();
    if (!dark) return set;
    const lights = visible.filter((e) => e.type === 'pdfpage' || e.type === 'page' || e.type === 'image' || e.type === 'sticky').map((e) => ({ z: e.z, b: boundsCache.current.get(e.id)!.b }));
    if (!lights.length) return set;
    for (const e of visible) {
      if (e.type === 'pdfpage' || e.type === 'page' || e.type === 'image' || e.type === 'sticky') continue;
      const b = boundsCache.current.get(e.id)?.b;
      if (b && lights.some((l) => l.z < e.z && intersects(l.b, b))) set.add(e.id);
    }
    return set;
  }, [visible, dark]);

  const onLightRef = useRef(onLight);
  onLightRef.current = onLight;
  const darkRef = useRef(dark);
  darkRef.current = dark;

  // ---------- helpers ----------
  const toWorld = useCallback((sx: number, sy: number) => {
    const c = useBoard.getState().camera;
    return { x: (sx - c.x) / c.scale, y: (sy - c.y) / c.scale };
  }, []);
  const localXY = (e: PointerEvent | WheelEvent | DragEvent) => {
    const r = containerRef.current!.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  };
  const zoomAt = useCallback((sx: number, sy: number, factor: number) => {
    const c = useBoard.getState().camera;
    const scale = clamp(c.scale * factor, MIN_SCALE, MAX_SCALE);
    const wx = (sx - c.x) / c.scale, wy = (sy - c.y) / c.scale;
    useBoard.getState().setCamera({ scale, x: sx - wx * scale, y: sy - wy * scale });
  }, []);

  // ---------- transformer attachment ----------
  useEffect(() => {
    const tr = trRef.current;
    const stage = stageRef.current;
    if (!tr || !stage) return;
    // select tool: the selection; drawing tools: the shape/line just drawn (resize it, then keep drawing)
    let ids = tool === 'select' ? selected : editShape && elements[editShape] ? [editShape] : [];
    if (ids.length === 1 && isLine(elements[ids[0]])) ids = []; // a single line/arrow gets end-point handles instead
    const nodes = ids.map((id) => stage.findOne('#' + id)).filter((n): n is Konva.Node => !!n);
    tr.nodes(nodes);
    const types = ids.map((id) => elements[id]?.type);
    tr.keepRatio(types.some((t) => t === 'image' || t === 'pdfpage' || t === 'text'));
    tr.enabledAnchors(
      types.length === 1 && (types[0] === 'line' || types[0] === 'arrow')
        ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
        : ['top-left', 'top-center', 'top-right', 'middle-right', 'middle-left', 'bottom-left', 'bottom-center', 'bottom-right'],
    );
    tr.getLayer()?.batchDraw();
  }, [selected, elements, tool, visible, editShape]);

  // redraw hit graph when interactivity changes so the first click after a tool switch lands
  useEffect(() => {
    stageRef.current?.getLayers()[0]?.draw();
  }, [tool]);

  // ---------- live layer drawing (in-progress strokes, laser, cursor) ----------
  /** Draw the stroke being written (plus predicted points just ahead of the pen) on the ink canvas. */
  const paintInk = useCallback((pred?: number[]) => {
    const cnv = inkCanvas.current, c = inkCtx.current;
    if (!cnv || !c) return;
    const s = g.current.stroke;
    if (!inkHas.current && !s) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cnv.width, cnv.height);
    inkHas.current = false;
    if (!s || !s.points.length) return;
    const cam = useBoard.getState().camera;
    const r = cnv.width / Math.max(1, cnv.clientWidth);
    c.setTransform(r * cam.scale, 0, 0, r * cam.scale, r * cam.x, r * cam.y);
    c.globalAlpha = s.opacity;
    c.fillStyle = inkFill(c, displayColor(s.color, darkRef.current), s.kind, s.variant as InkVariant | undefined);
    const pts = pred && pred.length ? s.points.concat(pred) : s.points;
    c.fill(strokePath({ id: 'live', updatedAt: 0, points: pts, kind: s.kind, size: s.size, pressure: s.pressure, variant: s.variant }, true));
    c.globalAlpha = 1;
    inkHas.current = true;
  }, []);
  const drawLive = useCallback(() => {
    liveLayerRef.current?.batchDraw();
    if (inkRaf.current) return;
    inkRaf.current = requestAnimationFrame(() => {
      inkRaf.current = 0;
      if (g.current.stroke) return paintInk();
      // the stroke was just saved: wipe it here only once the board shows it, so it never blinks
      requestAnimationFrame(() => requestAnimationFrame(() => !g.current.stroke && paintInk()));
    });
  }, [paintInk]);

  // ---------- pointer handling (native, for stylus fidelity) ----------
  useEffect(() => {
    const el = containerRef.current!;

    const isTouch = (e: PointerEvent) => e.pointerType === 'touch';
    const penEraser = (e: PointerEvent) => e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) === 32);

    const startPan = (e: PointerEvent, sx: number, sy: number) => {
      g.current = { ...g.current, mode: 'pan', pointerId: e.pointerId, lastSX: sx, lastSY: sy };
      el.style.cursor = 'grabbing';
      try {
        el.setPointerCapture(e.pointerId); // so letting go over a panel still ends the pan
      } catch {
        /* pointer already gone */
      }
    };

    const onDown = (e: PointerEvent) => {
      startGesture(e);
      // remember which kind of pointer owns the new gesture
      if (g.current.mode && g.current.pointerId === e.pointerId) g.current.ptype = e.pointerType;
    };
    const startGesture = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('[data-overlay]')) return;
      const st = useBoard.getState();
      const { sx, sy } = localXY(e);

      recordPen(e);
      if (e.pointerType === 'pen') lastPenAt.current = performance.now();
      if (e.pointerType !== pointerKindRef.current && e.pointerType !== 'touch') setPointerKindRef(e.pointerType as 'mouse');

      if (isTouch(e)) {
        // Palm rejection: ignore big contact patches and any touch while the pen is in use / hovering.
        if (st.pen.palmRejection && (performance.now() - lastPenAt.current < 600 || Math.max(e.width || 0, e.height || 0) > 40)) return;
        touches.current.set(e.pointerId, { x: sx, y: sy });
        if (touches.current.size === 2) {
          // second finger: cancel any single-finger gesture and pinch
          cancelGesture();
          const [a, b] = [...touches.current.values()];
          pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cam: st.camera };
          g.current.mode = 'pinch';
          return;
        }
        if (touches.current.size > 2) return;
        // Finger mode: navigate = one finger pans; ignore = fingers only pinch-zoom; draw = like a pen
        if (st.pen.fingerMode === 'ignore') return;
        if (st.pen.fingerMode === 'navigate' && st.tool !== 'select') return startPan(e, sx, sy);
      }
      // A stroke is still open although this pointer (or another mouse/pen – only one can be pressed) is going
      // down again: its "lifted" event was lost. Finish it where it ended instead of continuing it from here.
      if (g.current.mode && g.current.mode !== 'pinch' && (g.current.pointerId === e.pointerId || (g.current.ptype !== 'touch' && !isTouch(e)))) finishGesture(null);
      // a pen touching down ends any accidental palm pan
      if (e.pointerType === 'pen' && g.current.mode === 'pan' && g.current.pointerId !== e.pointerId) cancelGesture();
      if (g.current.mode && g.current.mode !== 'pan') return;

      // Stylus buttons → user-chosen shortcut actions.
      let action: StylusAction | null = null;
      if (e.pointerType === 'pen') {
        if (penEraser(e)) action = st.stylus.second;
        else if (e.button === 2 || (e.buttons & 2) === 2) action = st.stylus.barrel;
        else if (e.button === 1 || (e.buttons & 4) === 4) action = st.stylus.second;
      }
      if (action === 'none') return;
      if (action && INSTANT_ACTIONS.includes(action)) {
        runInstant(action);
        g.current = { ...g.current, mode: 'ignore', pointerId: e.pointerId };
        return;
      }
      if (e.button === 1 && e.pointerType !== 'pen' || spaceDown.current || st.tool === 'hand' || action === 'pan' || (e.button === 2 && e.pointerType === 'mouse')) {
        e.preventDefault();
        return startPan(e, sx, sy);
      }
      if (st.editingId) return; // clicking outside the editor blurs it first

      // the shape just drawn shows resize handles: grabbing one resizes it, anything else carries on drawing
      if (st.editShape && st.tool !== 'select') {
        const hit = stageRef.current?.getIntersection({ x: sx, y: sy });
        if (hit && hit.hasName('_anchor')) return;
        useBoard.setState({ editShape: null });
      }

      const w = toWorld(sx, sy);
      const tool: Tool = action === 'eraser' ? 'eraser' : action === 'lasso' ? 'lasso' : action === 'highlighter' ? 'highlighter' : st.tool;
      const isPen = e.pointerType === 'pen';

      if (tool === 'select') {
        const stage = stageRef.current!;
        const hit = stage.getIntersection({ x: sx, y: sy });
        if (hit && hit.hasName('_anchor')) return; // a resize / line-end handle: Konva drags it
        if (hit && (hit.findAncestor('.element') || hit.findAncestor('Transformer') || hit.getParent()?.className === 'Transformer')) return; // Konva handles
        // Fallback geometric hit-test (Konva's hit canvas can lag a frame right after a tool switch)
        const tol = 4 / st.camera.scale;
        const geo = Object.values(st.elements)
          .filter((x) => !x.locked && hitTest(x, w.x, w.y, tol))
          .sort((a, b) => b.z - a.z)[0];
        if (geo) {
          st.setSelected(e.shiftKey ? [...new Set([...st.selected, geo.id])] : st.selected.includes(geo.id) ? st.selected : [geo.id]);
          stage.findOne('#' + geo.id)?.startDrag();
          return;
        }
        if (st.returnTool) {
          // empty-space tap after a long-press lasso: drop the selection and go back to writing
          useBoard.setState({ selected: [], tool: st.returnTool, returnTool: null });
          return;
        }
        if (!e.shiftKey) st.setSelected([]);
        g.current = { mode: 'marquee', pointerId: e.pointerId, startX: w.x, startY: w.y, lastSX: sx, lastSY: sy, shift: e.shiftKey };
        el.setPointerCapture(e.pointerId);
        return;
      }

      el.setPointerCapture(e.pointerId);
      const down = { downAt: performance.now(), downSX: sx, downSY: sy, moved: false };
      if (tool === 'lasso') {
        lassoPts.current = [w.x, w.y];
        g.current = { mode: 'lasso', pointerId: e.pointerId, startX: w.x, startY: w.y, lastSX: sx, lastSY: sy, ...down };
        drawLive();
        return;
      }
      // Long press with the pen (still for ~0.55 s) → configured action, e.g. lasso.
      if (isPen && st.stylus.longPress !== 'none' && (tool === 'pen' || tool === 'pencil' || tool === 'highlighter' || tool === 'eraser')) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = window.setTimeout(() => onLongPress(w.x, w.y), 550);
      }

      if (tool === 'pen' || tool === 'pencil' || tool === 'highlighter') {
        const s = st.styles[tool];
        const variant = tool === 'highlighter' ? undefined : s.variant;
        const p0 = isPen ? shapePressure(e.pressure || 0.5, st.pen) : 0.5;
        // stabilizer: each new point moves only part of the way towards the pen (0 = off, 10 = strongest)
        const stab = Math.max(0, Math.min(10, s.stabilizer ?? 0));
        g.current = {
          mode: 'draw',
          smooth: { x: w.x, y: w.y, p: p0, k: 1 - stab * 0.085, kp: 1 - stab * 0.05, rx: w.x, ry: w.y, rp: p0 },
          pointerId: e.pointerId,
          startX: w.x,
          startY: w.y,
          lastSX: sx,
          lastSY: sy,
          stroke: {
            kind: tool,
            points: [w.x, w.y, p0],
            color: s.color,
            size: inkSize(tool, s.size, st.camera.scale),
            opacity: inkOpacity(tool, variant as InkVariant | undefined),
            pressure: isPen,
            variant,
          },
          ...down,
        };
        if (st.pen.fastInk) paintInk();
        else drawLive();
        return;
      }
      if (tool === 'eraser') {
        g.current = { mode: 'erase', pointerId: e.pointerId, startX: w.x, startY: w.y, lastSX: sx, lastSY: sy, ...eraseState(), ...down };
        eraseAlong([w.x, w.y]);
        return;
      }
      if (tool === 'laser') {
        g.current = { mode: 'laser', pointerId: e.pointerId, startX: w.x, startY: w.y, lastSX: sx, lastSY: sy };
        if (st.laser.duration === 0) laser.current = []; // "until next stroke": the new stroke replaces the old one
        laserStroke.current++;
        laser.current.push({ x: w.x, y: w.y, t: performance.now(), s: laserStroke.current });
        runLaser();
        return;
      }
      if (tool === 'text') {
        const s = st.styles.text;
        const draft: CanvasElement = { id: uid(), boardId: st.boardId!, type: 'text', x: w.x, y: w.y - s.size * 0.65, rotation: 0, scaleX: 1, scaleY: 1, z: st.nextZ(), updatedAt: 0, text: '', width: 360, fontSize: s.size, color: s.color };
        el.releasePointerCapture(e.pointerId);
        useBoard.setState({ draft, editingId: draft.id });
        return;
      }
      if (tool === 'sticky') {
        const sticky: CanvasElement = { id: uid(), boardId: st.boardId!, type: 'sticky', x: w.x - 100, y: w.y - 100, rotation: 0, scaleX: 1, scaleY: 1, z: st.nextZ(), updatedAt: 0, text: '', width: 200, height: 200, fill: st.stickyColor, fontSize: 20 };
        el.releasePointerCapture(e.pointerId);
        useBoard.setState({ draft: sticky, editingId: sticky.id, tool: 'select' });
        return;
      }
      // shapes & lines
      g.current = { mode: 'shape', pointerId: e.pointerId, startX: w.x, startY: w.y, lastSX: sx, lastSY: sy };
    };

    /**
     * Where the browser expects the pen to be over the next few milliseconds, smoothed like the real stroke:
     * drawn as a short tail so the ink keeps up with a fast pen. Never saved – the lift uses real points only.
     */
    const predict = (e: PointerEvent, gs: Gesture, r: DOMRect): number[] | undefined => {
      if (!gs.stroke || gs.snapped || typeof e.getPredictedEvents !== 'function') return;
      const pe = e.getPredictedEvents();
      if (!pe.length) return;
      const pts = gs.stroke.points;
      const sm = gs.smooth;
      let x = sm ? sm.x : pts[pts.length - 3], y = sm ? sm.y : pts[pts.length - 2];
      const p = pts[pts.length - 1];
      const x0 = pts[pts.length - 3], y0 = pts[pts.length - 2];
      const maxD = 40 / useBoard.getState().camera.scale; // never run more than ~40 px ahead
      const out: number[] = [];
      for (const ev of pe) {
        const w = toWorld(ev.clientX - r.left, ev.clientY - r.top);
        x = sm ? x + (w.x - x) * sm.k : w.x;
        y = sm ? y + (w.y - y) * sm.k : w.y;
        if (Math.hypot(x - x0, y - y0) > maxD) break;
        out.push(x, y, p);
      }
      return out;
    };

    const onMove = (e: PointerEvent) => {
      const { sx, sy } = localXY(e);
      const st = useBoard.getState();
      const gs = g.current;
      if (e.pointerType === 'pen') {
        lastPenAt.current = performance.now();
        recordPen(e);
      }
      if (e.pointerType !== pointerKindRef.current && e.pointerType !== 'touch') setPointerKindRef(e.pointerType as 'mouse');
      // anything beyond a few pixels is a stroke, not a tap / long-press
      if (gs.mode && gs.pointerId === e.pointerId && !gs.moved && gs.downSX !== undefined && Math.hypot(sx - gs.downSX, sy - (gs.downSY ?? 0)) > 6) {
        gs.moved = true;
        clearTimeout(longPressTimer.current);
      }

      if (isTouch(e) && touches.current.has(e.pointerId)) {
        touches.current.set(e.pointerId, { x: sx, y: sy });
        if (gs.mode === 'pinch' && pinch.current && touches.current.size >= 2) {
          const [a, b] = [...touches.current.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          const p = pinch.current;
          const scale = clamp(p.cam.scale * (d / p.d), MIN_SCALE, MAX_SCALE);
          const wx = (p.mx - p.cam.x) / p.cam.scale, wy = (p.my - p.cam.y) / p.cam.scale;
          st.setCamera({ scale, x: mx - wx * scale, y: my - wy * scale });
          return;
        }
      }

      // eraser/pen cursor drawn on the board: follows the pointer while hovering, erasing AND writing
      if (!gs.mode || gs.mode === 'erase' || (gs.mode === 'draw' && gs.pointerId === e.pointerId)) {
        if (st.tool === 'eraser' || (penEraser(e) && st.stylus.second === 'eraser') || (e.pointerType === 'pen' && (e.buttons & 2) === 2 && st.stylus.barrel === 'eraser')) {
          const w = toWorld(sx, sy);
          useLive.getState().set({ cursor: { x: w.x, y: w.y, r: st.eraserSize / 2 / st.camera.scale } });
        } else if (cursorFor(st, e.pointerType) === 'circle' && st.cursor.brushCircle && (st.tool === 'pen' || st.tool === 'pencil' || st.tool === 'highlighter')) {
          const w = toWorld(sx, sy);
          useLive.getState().set({ cursor: { x: w.x, y: w.y, r: Math.max(1.5 / st.camera.scale, inkSize(st.tool, st.styles[st.tool].size, st.camera.scale) / 2), brush: true, color: st.cursor.color } });
        } else if (useLive.getState().cursor) useLive.getState().set({ cursor: null });
      }

      if (gs.pointerId !== e.pointerId || !gs.mode) return;
      // a mouse/pen moving with nothing pressed has been lifted, even if that event never reached us
      if (e.pointerType !== 'touch' && e.buttons === 0 && gs.mode !== 'pinch') {
        finishGesture(null);
        return;
      }

      if (gs.mode === 'pan') {
        const c = st.camera;
        st.setCamera({ ...c, x: c.x + sx - gs.lastSX, y: c.y + sy - gs.lastSY });
        gs.lastSX = sx;
        gs.lastSY = sy;
        return;
      }

      const evts = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const samples = evts.length ? evts : [e];

      if (gs.mode === 'ignore') return;
      if (gs.mode === 'lasso') {
        const r = containerRef.current!.getBoundingClientRect();
        for (const ce of samples) {
          const cw = toWorld(ce.clientX - r.left, ce.clientY - r.top);
          lassoPts.current.push(cw.x, cw.y);
        }
        drawLive();
        return;
      }
      if (gs.mode === 'draw' && gs.stroke) {
        if (gs.snapped) return; // already a clean shape: further wobble is ignored until the pen lifts
        const r = containerRef.current!.getBoundingClientRect();
        const pts = gs.stroke.points;
        const minDist = 0.6 / st.camera.scale;
        if (gs.stroke.kind === 'highlighter' && (st.straightHighlight || e.shiftKey)) {
          const end = toWorld(e.clientX - r.left, e.clientY - r.top);
          gs.stroke.points = straightLine(gs.startX, gs.startY, end.x, end.y, rulingAt(gs.startX, gs.startY));
          drawLive();
          return;
        }
        const sm = gs.smooth;
        for (const ce of samples) {
          const w = toWorld(ce.clientX - r.left, ce.clientY - r.top);
          const pr = ce.pointerType === 'pen' ? shapePressure(ce.pressure || 0.5, st.pen) : 0.5;
          let x = w.x, y = w.y, pp = pr;
          if (sm) {
            sm.rx = w.x;
            sm.ry = w.y;
            sm.rp = pr;
            sm.x += (w.x - sm.x) * sm.k;
            sm.y += (w.y - sm.y) * sm.k;
            sm.p += (pr - sm.p) * sm.kp;
            x = sm.x;
            y = sm.y;
            pp = sm.p;
          }
          const lx = pts[pts.length - 3], ly = pts[pts.length - 2];
          if (Math.hypot(x - lx, y - ly) < minDist) continue;
          pts.push(x, y, pp);
        }
        // hold to snap: each time the pen moves on, restart a short timer; if it stays still, try to snap
        if (st.shapeSnap && (gs.stroke.kind === 'pen' || gs.stroke.kind === 'pencil') && (!gs.hold || Math.hypot(sx - gs.hold.sx, sy - gs.hold.sy) > 4)) {
          gs.hold = { sx, sy };
          clearTimeout(snapTimer.current);
          const pid = gs.pointerId;
          snapTimer.current = window.setTimeout(() => trySnap(pid), 500);
        }
        if (st.pen.fastInk) paintInk(predict(e, gs, r));
        else drawLive();
        return;
      }
      const w = toWorld(sx, sy);
      if (gs.mode === 'erase') {
        // the whole path the eraser swept since the last movement, handled in one go (one redraw)
        const r = containerRef.current!.getBoundingClientRect();
        const path = [gs.startX, gs.startY];
        for (const ce of samples) {
          const cw = toWorld(ce.clientX - r.left, ce.clientY - r.top);
          path.push(cw.x, cw.y);
        }
        eraseAlong(path);
        gs.startX = path[path.length - 2];
        gs.startY = path[path.length - 1];
        return;
      }
      if (gs.mode === 'laser') {
        laser.current.push({ x: w.x, y: w.y, t: performance.now(), s: laserStroke.current });
        return;
      }
      if (gs.mode === 'marquee') {
        useLive.getState().set({ marquee: normRect(gs.startX, gs.startY, w.x, w.y) });
        return;
      }
      if (gs.mode === 'shape') {
        useLive.getState().set({ preview: buildShape(gs.startX, gs.startY, w.x, w.y, e.shiftKey, 'preview') });
      }
    };

    /** The pen has rested at the end of the stroke: replace it with a clean shape if it looks like one. */
    const trySnap = (pointerId: number) => {
      const gs = g.current;
      if (gs.mode !== 'draw' || gs.pointerId !== pointerId || !gs.stroke || gs.snapped) return;
      const shape = recognizeShape(gs.stroke.points, useBoard.getState().camera.scale);
      if (!shape) return;
      gs.stroke.points = shape.points;
      gs.snapped = true;
      drawLive();
    };

    const onUp = (e: PointerEvent) => finishGesture(e);
    /** The pen/finger/mouse was lifted (e), or its lift was lost (null): finish the stroke where it ended. */
    function finishGesture(e: PointerEvent | null) {
      try {
        endGesture(e);
      } finally {
        // never leave a stroke open, even if finishing it failed
        if (g.current.mode && g.current.mode !== 'pinch' && (!e || g.current.pointerId === e.pointerId)) {
          g.current = { ...g.current, mode: null, pointerId: -1, stroke: undefined };
          useLive.getState().set({ preview: null, marquee: null });
          drawLive();
        }
      }
    }
    function endGesture(e: PointerEvent | null) {
      if (e && isTouch(e)) {
        touches.current.delete(e.pointerId);
        if (g.current.mode === 'pinch') {
          if (touches.current.size < 2) {
            pinch.current = null;
            g.current.mode = null;
          }
          return;
        }
      }
      const gs = g.current;
      if (!gs.mode || (e && gs.pointerId !== e.pointerId)) return;
      clearTimeout(longPressTimer.current);
      clearTimeout(snapTimer.current);
      const st = useBoard.getState();
      try {
        el.releasePointerCapture(gs.pointerId);
      } catch {
        /* not captured */
      }
      const isTap = !!e && e.pointerType === 'pen' && !gs.moved && gs.downAt !== undefined && performance.now() - gs.downAt < 250;
      const idsBefore = isTap ? new Set(Object.keys(st.elements)) : null;

      if (gs.mode === 'draw' && gs.stroke) {
        const s = gs.stroke;
        const sm = gs.smooth;
        if (sm && e) {
          // the pen's real lift-off position
          const up = toWorld(localXY(e).sx, localXY(e).sy);
          sm.rx = up.x;
          sm.ry = up.y;
        }
        if (sm && sm.k < 1 && s.kind !== 'highlighter' && !gs.snapped && Math.hypot(sm.rx - sm.x, sm.ry - sm.y) > 0.5) {
          // the smoothed line lags behind the pen: finish it where the pen was lifted
          for (let i = 1; i <= 4; i++) s.points.push(sm.x + ((sm.rx - sm.x) * i) / 4, sm.y + ((sm.ry - sm.y) * i) / 4, sm.p + ((sm.rp - sm.p) * i) / 4);
        }
        const ox = s.points[0], oy = s.points[1];
        const rel = s.points.map((v, i) => (i % 3 === 0 ? round(v - ox) : i % 3 === 1 ? round(v - oy) : round(v, 3)));
        const stroke: StrokeElement = {
          id: uid(), boardId: st.boardId!, type: 'stroke', kind: s.kind, x: ox, y: oy, rotation: 0, scaleX: 1, scaleY: 1,
          z: s.kind === 'highlighter' ? lowestZ() : st.nextZ(), updatedAt: 0, points: rel, color: s.color, size: s.size, opacity: s.opacity, pressure: s.pressure,
          ...(s.variant ? { variant: s.variant } : {}),
        };
        st.commit([stroke]);
        if (gs.snapped) useBoard.setState({ editShape: stroke.id }); // a snapped shape gets resize handles
      } else if (gs.mode === 'erase') {
        finishErase();
      } else if (gs.mode === 'marquee') {
        const m = useLive.getState().marquee;
        if (m && (m.w > 2 / st.camera.scale || m.h > 2 / st.camera.scale)) {
          const ids = Object.values(st.elements).filter((x) => !x.locked && intersects(elementBounds(x), m)).map((x) => x.id);
          st.setSelected(gs.shift ? [...new Set([...st.selected, ...ids])] : ids);
        }
        useLive.getState().set({ marquee: null });
      } else if (gs.mode === 'shape') {
        const prev = useLive.getState().preview;
        useLive.getState().set({ preview: null });
        if (e) {
          const w = toWorld(localXY(e).sx, localXY(e).sy);
          const shape = buildShape(gs.startX, gs.startY, w.x, w.y, e.shiftKey, uid());
          if (shape) {
            st.commit([shape]);
            useBoard.setState({ editShape: shape.id }); // handles appear: resize it straight away
          }
        } else if (prev) st.commit([{ ...prev, id: uid() }]); // keep the shape as last seen
      } else if (gs.mode === 'lasso') {
        finishLasso();
      } else if (gs.mode === 'pan') {
        el.style.cursor = '';
      }
      g.current = { ...g.current, mode: null, pointerId: -1, stroke: undefined };
      drawLive();
      // Double-tap with the pen tip on the same spot → configured action (default: pen ⇄ eraser)
      if (isTap && idsBefore && e) {
        const { sx, sy } = localXY(e);
        const after = useBoard.getState();
        const created = Object.keys(after.elements).filter((id) => !idsBefore.has(id));
        const prev = lastTap.current;
        if (prev && performance.now() - prev.t < 320 && Math.hypot(sx - prev.sx, sy - prev.sy) < 8 && after.stylus.doubleTap !== 'none') {
          lastTap.current = null;
          // remove the two tap dots (and their undo entries) before running the action
          const dots = [...prev.ids, ...created].map((id) => after.elements[id]).filter(Boolean);
          if (dots.length) {
            after.commit(dots.map((d) => ({ ...d, deleted: true }) as CanvasElement), { history: false });
            const gone = new Set(dots.map((d) => d.id));
            useBoard.setState({ undoStack: useBoard.getState().undoStack.filter((h) => !Object.keys(h.after).every((k) => gone.has(k))) });
          }
          const a = after.stylus.doubleTap;
          if (INSTANT_ACTIONS.includes(a)) runInstant(a);
          else if (a === 'eraser' || a === 'highlighter' || a === 'lasso') after.setTool(a);
        } else lastTap.current = { t: performance.now(), sx, sy, ids: created };
      }
    };

    function runInstant(a: StylusAction) {
      const st = useBoard.getState();
      if (a === 'undo') st.undo();
      else if (a === 'redo') st.redo();
      else if (a === 'toggle-eraser') st.setTool(st.tool === 'eraser' ? (st.prevTool === 'eraser' ? 'pen' : st.prevTool) : 'eraser');
      else if (a === 'prev-tool') st.setTool(st.prevTool);
      else if (a === 'next-page' || a === 'prev-page') stepPage(a === 'next-page' ? 'next' : 'prev');
    }

    function onLongPress(wx: number, wy: number) {
      const gs = g.current;
      if (!gs.mode || gs.moved || (gs.mode !== 'draw' && gs.mode !== 'erase')) return;
      const st = useBoard.getState();
      const a = st.stylus.longPress;
      if (gs.mode === 'erase') finishErase();
      gs.stroke = undefined;
      if (a === 'lasso') {
        lassoPts.current = [wx, wy];
        g.current = { ...gs, mode: 'lasso', moved: true };
        navigator.vibrate?.(15);
      } else if (a === 'pan') {
        g.current = { ...gs, mode: 'pan', moved: true };
      } else if (a === 'eraser') {
        g.current = { ...gs, mode: 'erase', ...eraseState(), moved: true };
      } else if (INSTANT_ACTIONS.includes(a)) {
        runInstant(a);
        g.current = { ...gs, mode: 'ignore', moved: true };
      } else g.current = { ...gs, mode: 'ignore', moved: true };
      drawLive();
    }

    function finishLasso() {
      const st = useBoard.getState();
      const poly = lassoPts.current;
      lassoPts.current = [];
      if (poly.length < 6) return;
      const ids = Object.values(st.elements).filter((x) => !x.locked && x.type !== 'page' && x.type !== 'pdfpage' && insideLasso(x, poly)).map((x) => x.id);
      if (!ids.length) return;
      const from = st.tool === 'lasso' ? null : st.tool; // long-press from the pen: come back to it afterwards
      useBoard.setState({ tool: 'select', selected: ids, returnTool: from, prevTool: st.tool === 'select' ? st.prevTool : st.tool });
    }

    function cancelGesture() {
      clearTimeout(longPressTimer.current);
      lassoPts.current = [];
      const gs = g.current;
      if (gs.mode === 'erase') finishErase();
      g.current = { ...gs, mode: null, pointerId: -1, stroke: undefined };
      useLive.getState().set({ preview: null, marquee: null });
      el.style.cursor = '';
      drawLive();
    }

    function lowestZ() {
      let min = 0;
      for (const x of Object.values(useBoard.getState().elements)) if (x.type !== 'pdfpage' && x.type !== 'page' && x.type !== 'image' && x.z < min) min = x.z;
      // highlighter goes under ink but above pdf pages/images
      const pdfMax = Math.max(-1e9, ...Object.values(useBoard.getState().elements).filter((x) => x.type === 'pdfpage' || x.type === 'page' || x.type === 'image').map((x) => x.z));
      return pdfMax > -1e9 ? pdfMax + 0.5 : min - 1;
    }

    function eraseState() {
      return { eraseBefore: new Map<string, CanvasElement>(), eraseCreated: new Set<string>(), work: { ...useBoard.getState().elements }, hidden: new Set<string>(), pieces: new Map() };
    }

    /** The canvas node drawing each item, looked up once per eraser stroke. */
    let nodeIndex: Map<string, Konva.Node> | null = null;
    function nodeOf(id: string) {
      if (!nodeIndex) {
        nodeIndex = new Map();
        for (const n of mainLayerRef.current?.getChildren() ?? []) if (n.id()) nodeIndex.set(n.id(), n);
      }
      return nodeIndex.get(id);
    }

    /** Erase everything the eraser touched while sweeping along `path` (world, [x0,y0,x1,y1,…]). */
    function eraseAlong(path: number[]) {
      const st = useBoard.getState();
      const gs = g.current;
      if (!gs.work) Object.assign(gs, eraseState());
      const work = gs.work!;
      const r = st.eraserSize / 2 / st.camera.scale;
      // only items whose outline comes near the swept path are looked at closely
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < path.length; i += 2) {
        x0 = Math.min(x0, path[i]); x1 = Math.max(x1, path[i]);
        y0 = Math.min(y0, path[i + 1]); y1 = Math.max(y1, path[i + 1]);
      }
      const reach = { x: x0 - r - 50, y: y0 - r - 50, w: x1 - x0 + 2 * r + 100, h: y1 - y0 + 2 * r + 100 }; // + room for thick ink
      const cache = boundsCache.current;
      let hid = false, live = false;
      const remove = (id: string) => {
        delete work[id];
        if (gs.pieces!.delete(id)) live = true; // a piece made earlier in this stroke
        else {
          gs.hidden!.add(id);
          nodeOf(id)?.visible(false);
          hid = true;
        }
      };
      for (const id of Object.keys(work)) {
        const x = work[id];
        if (x.locked || x.type === 'pdfpage' || x.type === 'page') continue;
        let c = cache.get(id);
        if (!c || c.u !== x.updatedAt) {
          c = { u: x.updatedAt, b: elementBounds(x) };
          cache.set(id, c);
        }
        if (!intersects(c.b, reach)) continue;
        if (!erasable(x, st.eraserTarget)) continue;
        if (st.eraserMode === 'point' && x.type === 'stroke') {
          const runs = splitStrokeAlong(x, path, r);
          if (!runs) continue;
          if (!gs.eraseCreated!.has(id) && !gs.eraseBefore!.has(id)) gs.eraseBefore!.set(id, x);
          const dark = gs.pieces!.get(id)?.dark ?? (darkRef.current && !onLightRef.current.has(id));
          remove(id);
          for (const run of runs) {
            const nid = uid();
            const piece = { ...x, id: nid, points: run, updatedAt: Date.now() } as StrokeElement;
            gs.eraseCreated!.add(nid);
            work[nid] = piece;
            gs.pieces!.set(nid, { el: piece, dark });
            live = true;
          }
        } else if (hitTestPath(x, path, r)) {
          if (!gs.eraseCreated!.has(id)) gs.eraseBefore!.set(id, x);
          remove(id);
        }
      }
      if (hid) mainLayerRef.current?.batchDraw();
      useLive.getState().set({ cursor: { x: path[path.length - 2], y: path[path.length - 1], r } });
      if (live) drawLive();
    }

    /** The pen lifted: save the eraser stroke to the board in one go (one undo step). */
    function finishErase() {
      const gs = g.current;
      const st = useBoard.getState();
      const hidden = gs.hidden;
      const work = gs.work;
      const before: Record<string, CanvasElement | null> = {};
      const after: CanvasElement[] = [];
      for (const [id, b] of gs.eraseBefore ?? []) {
        before[id] = b;
        after.push({ ...b, deleted: true } as CanvasElement);
      }
      for (const id of gs.eraseCreated ?? []) {
        const cur = work?.[id];
        if (cur) {
          before[id] = null;
          after.push(cur);
        }
      }
      gs.eraseBefore = new Map();
      gs.eraseCreated = new Set();
      gs.work = undefined;
      gs.pieces = undefined;
      gs.hidden = undefined;
      nodeIndex = null;
      if (after.length) st.commit(after, { before });
      // anything hidden that is still on the board (nothing, normally) becomes visible again
      if (hidden?.size) {
        const els = useBoard.getState().elements;
        for (const id of hidden) if (els[id]) stageRef.current?.findOne('#' + id)?.visible(true);
        mainLayerRef.current?.batchDraw();
      }
      drawLive();
    }

    function runLaser() {
      cancelAnimationFrame(laserRaf.current);
      const tick = () => {
        const now = performance.now();
        const dur = useBoard.getState().laser.duration;
        if (dur > 0) laser.current = laser.current.filter((p) => now - p.t < dur);
        // a trail that stays until the next stroke needs no animation once the pen is lifted
        if (dur === 0 && g.current.mode !== 'laser') {
          drawLive();
          return;
        }
        drawLive();
        if (laser.current.length || g.current.mode === 'laser') laserRaf.current = requestAnimationFrame(tick);
      };
      laserRaf.current = requestAnimationFrame(tick);
    }

    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('[data-overlay]')) return;
      e.preventDefault();
      // don't scroll/zoom the board out from under a stroke that is being written or erased
      const m = g.current.mode;
      if (m === 'draw' || m === 'erase' || m === 'lasso' || m === 'shape' || m === 'marquee') return;
      const { sx, sy } = localXY(e);
      if (e.ctrlKey || e.metaKey) {
        zoomAt(sx, sy, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025) * (e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 50 ? 4 : 1)));
      } else {
        const c = useBoard.getState().camera;
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        useBoard.getState().setCamera({ ...c, x: c.x - dx, y: c.y - dy });
      }
    };
    const onLeave = () => useLive.getState().set({ cursor: null });
    // The drawn cursor is kept in board units. When the board scrolls/zooms under a pointer that is not moving,
    // move it so it stays under the pointer (same spot, same size on screen); a tool change removes it until
    // the pointer moves again, so an eraser circle never lingers over the pen.
    const offCursor = useBoard.subscribe((s, p) => {
      const cur = useLive.getState().cursor;
      if (!cur) return;
      if (s.tool !== p.tool) return useLive.getState().set({ cursor: null });
      if (s.camera === p.camera) return;
      const a = p.camera, b = s.camera;
      const sx = cur.x * a.scale + a.x, sy = cur.y * a.scale + a.y;
      const keepOnPage = cur.brush && s.tool === 'highlighter'; // highlighter width is fixed on the page
      useLive.getState().set({ cursor: { ...cur, x: (sx - b.x) / b.scale, y: (sy - b.y) / b.scale, r: keepOnPage ? cur.r : (cur.r * a.scale) / b.scale } });
    });
    // the browser took the pointer away (or the window lost focus) without telling us it was lifted
    const onLostCapture = (e: PointerEvent) => {
      if (g.current.mode && g.current.mode !== 'pinch' && g.current.pointerId === e.pointerId) finishGesture(null);
    };
    const onBlur = () => {
      if (g.current.mode === 'pinch') {
        pinch.current = null;
        g.current = { ...g.current, mode: null, pointerId: -1 };
      } else if (g.current.mode) finishGesture(null);
      touches.current.clear();
    };
    const noMenu = (e: Event) => e.preventDefault();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && laser.current.length) {
        laser.current = [];
        drawLive();
      }
      if (e.code === 'Space' && !isTyping(e)) {
        spaceDown.current = true;
        el.style.cursor = 'grab';
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDown.current = false;
        el.style.cursor = '';
      }
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('lostpointercapture', onLostCapture);
    window.addEventListener('blur', onBlur);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', noMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      offCursor();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('lostpointercapture', onLostCapture);
      window.removeEventListener('blur', onBlur);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('contextmenu', noMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [toWorld, zoomAt, drawLive, paintInk]);

  // "desynchronized": the browser shows this canvas without waiting for the next composited frame
  const inkRefCb = useCallback(
    (c: HTMLCanvasElement | null) => {
      inkCanvas.current = c;
      inkCtx.current = c ? c.getContext('2d', { desynchronized: fastInk }) : null;
      inkHas.current = false;
    },
    [fastInk],
  );

  // ---------- Konva-level selection / drag / transform ----------
  const onStagePointerDown = (e: Konva.KonvaEventObject<PointerEvent>) => {
    const st = useBoard.getState();
    if (st.tool !== 'select' || spaceDown.current || e.evt.button !== 0) return;
    const group = e.target.findAncestor('.element', true) as Konva.Node | undefined;
    if (!group) return;
    const id = group.id();
    if (e.evt.shiftKey) st.setSelected(st.selected.includes(id) ? st.selected.filter((s) => s !== id) : [...st.selected, id]);
    else if (!st.selected.includes(id)) st.setSelected([id]);
  };

  const onDragEnd = useCallback(() => {
    const st = useBoard.getState();
    const stage = stageRef.current!;
    const changed: CanvasElement[] = [];
    for (const id of st.selected) {
      const n = stage.findOne('#' + id);
      const el = st.elements[id];
      if (n && el && (n.x() !== el.x || n.y() !== el.y)) changed.push({ ...el, x: n.x(), y: n.y() });
    }
    if (changed.length) st.commit(changed);
  }, []);
  const onDragStart = useCallback((e: Konva.KonvaEventObject<DragEvent>) => {
    const st = useBoard.getState();
    const id = e.target.id();
    if (!st.selected.includes(id)) st.setSelected([id]);
  }, []);
  const onDblClick = useCallback((id: string) => {
    const st = useBoard.getState();
    const el = st.elements[id];
    if (st.tool === 'select' && el && (el.type === 'text' || el.type === 'sticky' || el.type === 'rect' || el.type === 'ellipse' || el.type === 'diamond')) {
      useBoard.setState({ editingId: id, selected: [] });
    }
  }, []);

  const onTransformEnd = () => {
    const st = useBoard.getState();
    const tr = trRef.current!;
    const changed: CanvasElement[] = [];
    for (const n of tr.nodes()) {
      const el = st.elements[n.id()];
      if (!el) continue;
      const sx = n.scaleX(), sy = n.scaleY();
      const base = { ...el, x: n.x(), y: n.y(), rotation: n.rotation() } as CanvasElement;
      if (base.type === 'rect' || base.type === 'ellipse' || base.type === 'diamond' || base.type === 'sticky' || base.type === 'image' || base.type === 'pdfpage') {
        base.width = Math.max(8, base.width * Math.abs(sx));
        base.height = Math.max(8, base.height * Math.abs(sy));
        base.scaleX = 1;
        base.scaleY = 1;
      } else if (base.type === 'text') {
        base.width = Math.max(40, base.width * Math.abs(sx));
        base.fontSize = Math.max(6, round(base.fontSize * Math.abs(sy), 1));
        base.scaleX = 1;
        base.scaleY = 1;
      } else if (base.type === 'line' || base.type === 'arrow' || (base.type === 'stroke' && st.editShape === base.id)) {
        // stretch the points, not the line: it keeps its width (and an arrow its head size)
        const step = base.type === 'stroke' ? 3 : 2;
        base.points = base.points.map((v, i) => (i % step === 0 ? round(v * sx) : i % step === 1 ? round(v * sy) : v));
        base.scaleX = 1;
        base.scaleY = 1;
      } else {
        base.scaleX = sx;
        base.scaleY = sy;
      }
      n.scaleX(base.scaleX);
      n.scaleY(base.scaleY);
      changed.push(base);
    }
    if (changed.length) st.commit(changed);
  };

  // ---------- drag & drop files ----------
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    const r = containerRef.current!.getBoundingClientRect();
    const at = toWorld(e.clientX - r.left, e.clientY - r.top);
    for (const f of files) {
      if (f.type === "application/pdf") await importPdfFile(f);
    }
    await insertImageFiles(files.filter((f) => f.type.startsWith('image/')), at);
  };

  const cursorPrefs = useBoard((s) => s.cursor);
  const bgCustom = useBoard((s) => s.bgCustom);
  const inking = tool === 'pen' || tool === 'pencil' || tool === 'highlighter' || tool === 'lasso' || ['line', 'arrow', 'rect', 'ellipse', 'diamond'].includes(tool);
  const cursor =
    tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : tool === 'text' ? 'text' : tool === 'eraser' ? 'none' : tool === 'laser' ? 'pointer'
      : inking ? cursorCss(cursorFor({ cursor: cursorPrefs }, pointerKind), cursorPrefs, tool === 'lasso' ? false : cursorPrefs.brushCircle) : 'crosshair';

  const bg = cssBackground(background, camera, dark, bgCustom);
  const dpr = window.devicePixelRatio || 1;
  const drawable = tool !== 'select';

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden select-none"
      style={{ ...bg, cursor, touchAction: 'none' }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
      data-testid="canvas"
    >
      <Stage
        ref={(s) => {
          stageRef.current = s;
        }}
        width={size.w}
        height={size.h}
        x={camera.x}
        y={camera.y}
        scaleX={camera.scale}
        scaleY={camera.scale}
        onPointerDown={onStagePointerDown}
      >
        <Layer ref={mainLayerRef} listening={!drawable || !!editShape}>
          {visible.map((el) => (
            <ElementNode
              key={el.id}
              el={el}
              dark={dark && !onLight.has(el.id)}
              editing={editingId === el.id}
              listening={!drawable && !el.locked}
              draggable={!drawable && !el.locked && selected.includes(el.id)}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDblClick={onDblClick}
            />
          ))}
          <Transformer
            ref={trRef}
            rotateEnabled
            rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
            rotationSnapTolerance={4}
            anchorSize={9}
            anchorCornerRadius={5}
            anchorStroke="#6366f1"
            borderStroke="#6366f1"
            borderStrokeWidth={1.5}
            padding={4}
            ignoreStroke
            shouldOverdrawWholeArea={!drawable}
            onTransformEnd={onTransformEnd}
            onDragEnd={onDragEnd}
            boundBoxFunc={(o, n) => ((Math.abs(n.width) < 6 && Math.abs(n.width) < Math.abs(o.width)) || (Math.abs(n.height) < 6 && Math.abs(n.height) < Math.abs(o.height)) ? o : n)}
          />
          {lineEdit && <LineHandles id={lineEdit} />}
        </Layer>
        <Layer ref={liveLayerRef} listening={false}>
          <Shape
            sceneFunc={(ctx) => {
              const c = ctx._context;
              // pieces left by the "Parts" eraser while the pen is still down
              const pieces = g.current.pieces;
              if (pieces?.size) {
                for (const { el: pc, dark: dk } of pieces.values()) {
                  c.save();
                  c.translate(pc.x, pc.y);
                  if (pc.rotation) c.rotate((pc.rotation * Math.PI) / 180);
                  c.scale(pc.scaleX || 1, pc.scaleY || 1);
                  c.globalAlpha = pc.opacity ?? 1;
                  c.fillStyle = inkFill(c, displayColor(pc.color, dk), pc.kind, pc.variant as InkVariant | undefined);
                  c.fill(strokePath(pc));
                  c.restore();
                }
              }
              const lp = lassoPts.current;
              if (lp.length >= 4) {
                const sc = useBoard.getState().camera.scale;
                c.save();
                c.beginPath();
                c.moveTo(lp[0], lp[1]);
                for (let i = 2; i < lp.length; i += 2) c.lineTo(lp[i], lp[i + 1]);
                c.closePath();
                c.fillStyle = 'rgba(99,102,241,0.08)';
                c.fill();
                c.setLineDash([6 / sc, 4 / sc]);
                c.lineWidth = 1.5 / sc;
                c.strokeStyle = '#6366f1';
                c.stroke();
                c.restore();
              }
              const pts = laser.current;
              if (pts.length > 1) {
                const now = performance.now();
                const { camera, laser: lp } = useBoard.getState();
                const sc = camera.scale;
                const rgb = hexToRgb(lp.color) ?? [239, 68, 68];
                c.save();
                c.lineCap = 'round';
                c.lineJoin = 'round';
                c.shadowColor = lp.color;
                c.shadowBlur = 8;
                for (let i = 1; i < pts.length; i++) {
                  if (pts[i].s !== pts[i - 1].s) continue; // don't join separate laser strokes
                  const a = lp.duration > 0 ? 1 - (now - pts[i].t) / lp.duration : 1;
                  c.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, a)})`;
                  c.lineWidth = (6 * Math.max(0.2, a)) / sc;
                  c.beginPath();
                  c.moveTo(pts[i - 1].x, pts[i - 1].y);
                  c.lineTo(pts[i].x, pts[i].y);
                  c.stroke();
                }
                c.restore();
              }
            }}
          />
          <LiveOverlay dark={dark} />
        </Layer>
      </Stage>
      <canvas
        key={fastInk ? 'fast' : 'std'}
        ref={inkRefCb}
        data-testid="ink-canvas"
        className="pointer-events-none absolute left-0 top-0"
        width={Math.round(size.w * dpr)}
        height={Math.round(size.h * dpr)}
        style={{ width: size.w, height: size.h }}
      />
      <TextEditor />
    </div>
  );
}

const isLine = (e: CanvasElement | undefined): e is Extract<CanvasElement, { type: 'line' | 'arrow' }> => !!e && (e.type === 'line' || e.type === 'arrow');

/** Both ends of a line/arrow on the board (its points through position, rotation and scale). */
function lineEnds(el: Extract<CanvasElement, { type: 'line' | 'arrow' }>) {
  const a = ((el.rotation || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const sx = el.scaleX || 1, sy = el.scaleY || 1;
  const f = (px: number, py: number) => ({ x: el.x + c * px * sx - s * py * sy, y: el.y + s * px * sx + c * py * sy });
  const p = el.points;
  return [f(p[0], p[1]), f(p[p.length - 2], p[p.length - 1])];
}

/** Drag either end of a line or arrow (one undo step per drag). */
function LineHandles({ id }: { id: string }) {
  const el = useBoard((s) => s.elements[id]);
  const scale = useBoard((s) => s.camera.scale);
  const orig = useRef<CanvasElement | null>(null);
  if (!isLine(el)) return null;
  const drag = (i: number) => (e: Konva.KonvaEventObject<DragEvent>) => {
    const st = useBoard.getState();
    const cur = st.elements[id];
    if (!isLine(cur)) return;
    if (!orig.current) orig.current = cur;
    const [a, b] = lineEnds(cur);
    const p = { x: e.target.x(), y: e.target.y() };
    const [p0, p1] = i === 0 ? [p, b] : [a, p];
    const next = { ...cur, x: round(p0.x), y: round(p0.y), rotation: 0, scaleX: 1, scaleY: 1, points: [0, 0, round(p1.x - p0.x), round(p1.y - p0.y)] } as CanvasElement;
    if (e.type === 'dragend') {
      st.commit([next], { before: { [id]: orig.current } });
      orig.current = null;
    } else st.commit([next], { history: false });
  };
  return (
    <>
      {lineEnds(el).map((p, i) => (
        <Circle
          key={i}
          name={`_anchor line-end-${i}`}
          x={p.x}
          y={p.y}
          radius={6 / scale}
          hitStrokeWidth={12 / scale}
          fill="#ffffff"
          stroke="#6366f1"
          strokeWidth={1.5 / scale}
          draggable
          onDragMove={drag(i)}
          onDragEnd={drag(i)}
        />
      ))}
    </>
  );
}

function LiveOverlay({ dark }: { dark: boolean }) {
  const preview = useLive((s) => s.preview);
  const marquee = useLive((s) => s.marquee);
  const cursor = useLive((s) => s.cursor);
  const scale = useBoard((s) => s.camera.scale);
  return (
    <>
      {preview && <ElementNode el={preview} draggable={false} listening={false} dark={dark} />}
      {marquee && <Rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="rgba(99,102,241,0.08)" stroke="#6366f1" strokeWidth={1 / scale} dash={[4 / scale, 4 / scale]} />}
      {cursor && (
        <Shape
          sceneFunc={(ctx) => {
            const c = ctx._context;
            c.beginPath();
            c.arc(cursor.x, cursor.y, cursor.r, 0, Math.PI * 2);
            if (!cursor.brush) {
              c.fillStyle = dark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.06)';
              c.fill();
            }
            c.lineWidth = (cursor.brush ? 1.5 : 1) / scale;
            c.strokeStyle = cursor.brush && cursor.color ? cursor.color : dark ? '#e5e7eb' : '#374151';
            c.stroke();
          }}
        />
      )}
    </>
  );
}

// ---------- shape construction ----------
function buildShape(x1: number, y1: number, x2: number, y2: number, shift: boolean, id: string): CanvasElement | null {
  const st = useBoard.getState();
  const tool = st.tool;
  const s = st.styles.shape;
  const base = { id, boardId: st.boardId!, rotation: 0, scaleX: 1, scaleY: 1, z: st.nextZ(), updatedAt: 0 };
  const isClick = Math.hypot(x2 - x1, y2 - y1) * st.camera.scale < 4;
  if (tool === 'line' || tool === 'arrow') {
    if (isClick) return id === 'preview' ? null : null;
    let dx = x2 - x1, dy = y2 - y1;
    if (shift) {
      const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(dx, dy);
      dx = Math.cos(ang) * len;
      dy = Math.sin(ang) * len;
    }
    return { ...base, type: tool, x: x1, y: y1, points: [0, 0, round(dx), round(dy)], color: s.color, size: s.size };
  }
  if (tool === 'rect' || tool === 'ellipse' || tool === 'diamond') {
    let w = x2 - x1, h = y2 - y1;
    if (isClick) {
      w = 160;
      h = tool === 'rect' ? 100 : 120;
      if (id === 'preview') return null;
      return { ...base, type: tool, x: x1 - w / 2, y: y1 - h / 2, width: w, height: h, stroke: s.color, fill: st.fill, size: s.size } as ShapeElement;
    }
    if (shift) {
      const m = Math.max(Math.abs(w), Math.abs(h));
      w = Math.sign(w || 1) * m;
      h = Math.sign(h || 1) * m;
    }
    const r = normRect(x1, y1, x1 + w, y1 + h);
    return { ...base, type: tool, x: r.x, y: r.y, width: Math.max(2, r.w), height: Math.max(2, r.h), stroke: s.color, fill: st.fill, size: s.size } as ShapeElement;
  }
  return null;
}

function normRect(x1: number, y1: number, x2: number, y2: number): R {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}
/**
 * Ruler-straight highlighter: near-horizontal drags snap flat, and on ruled paper (canvas or a blank page)
 * the line snaps onto the writing band it started in. Points are densely sampled so the partial eraser works.
 */
function straightLine(x1: number, y1: number, x2: number, y2: number, rule: { gap: number; originY: number } | null): number[] {
  const ang = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  const nearFlat = Math.abs(ang) < 10 || Math.abs(Math.abs(ang) - 180) < 10;
  let sy = y1, ey = y2;
  if (nearFlat) {
    if (rule) {
      const lineY = rule.originY - 1;
      const band = Math.floor((y1 - lineY) / rule.gap);
      sy = lineY + band * rule.gap + rule.gap / 2;
    }
    ey = sy;
  }
  const len = Math.hypot(x2 - x1, ey - sy);
  const n = Math.max(1, Math.ceil(len / 4));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(x1 + ((x2 - x1) * i) / n, sy + ((ey - sy) * i) / n, 0.5);
  return out;
}

/** Which ruling is under a world point: a ruled blank page wins over the canvas background. */
function rulingAt(x: number, y: number) {
  const st = useBoard.getState();
  for (const e of Object.values(st.elements)) {
    if (e.type === 'page' && x >= e.x && x <= e.x + e.width && y >= e.y && y <= e.y + e.height) return rulingOf(e.bg, e.y);
    if (e.type === 'pdfpage' && x >= e.x && x <= e.x + e.width && y >= e.y && y <= e.y + e.height) return null;
  }
  return rulingOf(st.bg, 0);
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

/** Which cursor style applies for this kind of pointer (a stylus can have its own). */
export function cursorFor(st: { cursor: { style: string; stylusStyle: string } }, pointerType: string) {
  return pointerType === 'pen' && st.cursor.stylusStyle !== 'same' ? st.cursor.stylusStyle : st.cursor.style;
}

const svgCursor = (svg: string, hot: number, fallback: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hot} ${hot}, ${fallback}`;

/**
 * Width of a new stroke in board units. Pen and pencil keep the chosen width on screen at any zoom (write
 * zoomed in → finer lines on the page). The highlighter keeps its width on the page, so it still covers a
 * line of text whatever the zoom.
 */
export function inkSize(tool: Tool, size: number, scale: number) {
  if (tool !== 'pen' && tool !== 'pencil') return size;
  return Math.round((size / scale) * 1000) / 1000;
}

/** Build a CSS cursor (SVG data URI) for a style, size and colour. */
export function cursorCss(style: string, p: { size: number; color: string }, brushCircle = false) {
  const S = Math.round(Math.max(6, Math.min(48, p.size)));
  const h = S / 2;
  const col = p.color;
  switch (style) {
    case 'arrow':
      return 'default';
    case 'none':
      return 'none';
    case 'dot': {
      const r = Math.max(1.5, S / 6);
      return svgCursor(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><circle cx="${h}" cy="${h}" r="${r}" fill="${col}" stroke="white" stroke-width="1"/></svg>`, h, 'crosshair');
    }
    case 'circle':
      if (brushCircle) return 'none'; // drawn on the canvas at the real brush size
      return svgCursor(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><circle cx="${h}" cy="${h}" r="${h - 1.5}" fill="none" stroke="white" stroke-width="2.5"/><circle cx="${h}" cy="${h}" r="${h - 1.5}" fill="none" stroke="${col}" stroke-width="1.2"/></svg>`, h, 'crosshair');
    default: {
      const g = Math.max(2, S / 6);
      const line = (stroke: string, w: number) =>
        `<path d="M${h} 1V${h - g}M${h} ${h + g}V${S - 1}M1 ${h}H${h - g}M${h + g} ${h}H${S - 1}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round"/>`;
      return svgCursor(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">${line('white', 3)}${line(col, 1.3)}</svg>`, h, 'crosshair');
    }
  }
}

/** Is an element inside a lasso polygon? Strokes need most of their points inside; others their centre. */
function insideLasso(el: CanvasElement, poly: number[]) {
  const inPoly = (x: number, y: number) => {
    let inside = false;
    for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
      const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  if (el.type === 'stroke') {
    let n = 0, hit = 0;
    const step = Math.max(3, Math.floor(el.points.length / 3 / 40) * 3);
    for (let i = 0; i < el.points.length; i += step) {
      const r = (el.rotation * Math.PI) / 180;
      const lx = el.points[i] * el.scaleX, ly = el.points[i + 1] * el.scaleY;
      n++;
      if (inPoly(el.x + lx * Math.cos(r) - ly * Math.sin(r), el.y + lx * Math.sin(r) + ly * Math.cos(r))) hit++;
    }
    return n > 0 && hit / n >= 0.6;
  }
  const b = elementBounds(el);
  return inPoly(b.x + b.w / 2, b.y + b.h / 2);
}

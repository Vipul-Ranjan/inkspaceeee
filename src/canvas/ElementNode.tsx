import { memo, useLayoutEffect, useRef } from 'react';
import { Arrow, Ellipse, Group, Image as KImage, Line, Rect, Shape, Text } from 'react-konva';
import type Konva from 'konva';
import type { CanvasElement, StrokeElement } from '../types';
import { strokePath } from '../lib/geometry';
import { inkFill, type InkVariant } from '../lib/inks';
import { useAssetImage } from '../lib/assets';
import { usePdfPageImage } from '../lib/pdfRender';
import type { PdfPageElement } from '../types';
import { drawPattern, resolveBg } from '../lib/patterns';

interface Props {
  el: CanvasElement;
  draggable: boolean;
  listening: boolean;
  dark: boolean;
  hidden?: boolean;
  editing?: boolean;
  onDragStart?: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd?: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDblClick?: (id: string) => void;
}

/** Ink drawn in near-black reads poorly on the dark theme; invert it on display only. */
export function displayColor(c: string, dark: boolean) {
  if (!dark) return c;
  const l = c.toLowerCase();
  if (l === '#111827' || l === '#000000' || l === '#000' || l === '#374151') return '#e5e7eb';
  return c;
}

/** The stroke's own box (points ± half the line width): Konva can't measure a custom-drawn shape itself. */
function strokeBox(el: StrokeElement) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const p = el.points;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < x0) x0 = p[i];
    if (p[i] > x1) x1 = p[i];
    if (p[i + 1] < y0) y0 = p[i + 1];
    if (p[i + 1] > y1) y1 = p[i + 1];
  }
  if (x0 === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  const m = el.size / 2;
  return { x: x0 - m, y: y0 - m, width: x1 - x0 + 2 * m, height: y1 - y0 + 2 * m };
}

function StrokeShape({ el, dark }: { el: StrokeElement; dark: boolean }) {
  const ref = useRef<Konva.Shape>(null);
  // so selection handles / resizing surround the ink instead of collapsing to a point
  useLayoutEffect(() => {
    const n = ref.current;
    if (!n) return;
    const box = strokeBox(el);
    n.getSelfRect = () => box;
  }, [el]);
  return (
    <Shape
      ref={ref}
      opacity={el.opacity}
      perfectDrawEnabled={false}
      sceneFunc={(ctx) => {
        const c = ctx._context;
        c.fillStyle = inkFill(c, displayColor(el.color, dark), el.kind, el.variant as InkVariant | undefined);
        c.fill(strokePath(el));
      }}
      hitFunc={(ctx, shape) => {
        const c = ctx._context;
        const p = strokePath(el);
        c.fillStyle = shape.colorKey;
        c.strokeStyle = shape.colorKey;
        c.lineWidth = 8;
        c.fill(p);
        c.stroke(p);
      }}
    />
  );
}

function AssetImage({ assetId, width, height, pdf }: { assetId: string; width: number; height: number; pdf?: boolean }) {
  const { img, error } = useAssetImage(assetId);
  return <ImageOrPlaceholder img={img} error={error} width={width} height={height} pdf={pdf} />;
}
/** Older imports stored a JPG per page. Use it if this device has it, otherwise render from the original PDF. */
function LegacyPdfImage({ el }: { el: PdfPageElement }) {
  const { img, error } = useAssetImage(el.assetId);
  if (error) return <LazyPdfImage el={el} />;
  return <ImageOrPlaceholder img={img} error={false} width={el.width} height={el.height} pdf />;
}
function LazyPdfImage({ el }: { el: PdfPageElement }) {
  const { img, error } = usePdfPageImage(el, true);
  return <ImageOrPlaceholder img={img} error={error} width={el.width} height={el.height} pdf />;
}
function ImageOrPlaceholder({ img, error, width, height, pdf }: { img: HTMLImageElement | null; error: boolean; width: number; height: number; pdf?: boolean }) {
  if (!img)
    return (
      <>
        <Rect width={width} height={height} fill={error ? '#fee2e2' : '#e5e7eb'} cornerRadius={pdf ? 0 : 6} />
        <Text
          width={width}
          height={height}
          align="center"
          verticalAlign="middle"
          fontSize={14}
          fill="#6b7280"
          text={error ? 'File not available on this device yet (sign in to sync)' : pdf ? 'Rendering page…' : 'Loading…'}
        />
      </>
    );
  return <KImage image={img} width={width} height={height} />;
}

function ElementNodeInner({ el, draggable, listening, dark, hidden, editing, onDragStart, onDragEnd, onDblClick }: Props) {
  const common = {
    id: el.id,
    name: 'element',
    x: el.x,
    y: el.y,
    rotation: el.rotation,
    scaleX: el.scaleX,
    scaleY: el.scaleY,
    draggable,
    listening,
    opacity: hidden ? 0.2 : editing && el.type === 'text' ? 0 : 1,
    onDragStart,
    onDragEnd,
    onDblClick: () => onDblClick?.(el.id),
    onDblTap: () => onDblClick?.(el.id),
  };
  switch (el.type) {
    case 'stroke':
      return (
        <Group {...common}>
          <StrokeShape el={el} dark={dark} />
        </Group>
      );
    case 'line':
      return (
        <Group {...common}>
          <Line points={el.points} stroke={displayColor(el.color, dark)} strokeWidth={el.size} lineCap="round" dash={el.dash ? [el.size * 3, el.size * 2] : undefined} hitStrokeWidth={Math.max(12, el.size + 8)} />
        </Group>
      );
    case 'arrow':
      return (
        <Group {...common}>
          <Arrow
            points={el.points}
            stroke={displayColor(el.color, dark)}
            fill={displayColor(el.color, dark)}
            strokeWidth={el.size}
            pointerLength={8 + el.size * 2.5}
            pointerWidth={8 + el.size * 2.5}
            lineCap="round"
            lineJoin="round"
            dash={el.dash ? [el.size * 3, el.size * 2] : undefined}
            hitStrokeWidth={Math.max(12, el.size + 8)}
          />
        </Group>
      );
    case 'rect':
    case 'ellipse':
    case 'diamond': {
      const stroke = displayColor(el.stroke, dark);
      const fill = el.fill === 'transparent' ? undefined : el.fill;
      return (
        <Group {...common}>
          {el.type === 'rect' && <Rect width={el.width} height={el.height} stroke={stroke} fill={fill} strokeWidth={el.size} cornerRadius={Math.min(10, el.width / 6, el.height / 6)} hitStrokeWidth={12} fillEnabled />}
          {el.type === 'ellipse' && <Ellipse x={el.width / 2} y={el.height / 2} radiusX={el.width / 2} radiusY={el.height / 2} stroke={stroke} fill={fill} strokeWidth={el.size} hitStrokeWidth={12} />}
          {el.type === 'diamond' && (
            <Line points={[el.width / 2, 0, el.width, el.height / 2, el.width / 2, el.height, 0, el.height / 2]} closed stroke={stroke} fill={fill} strokeWidth={el.size} lineJoin="round" hitStrokeWidth={12} />
          )}
          {/* transparent fill still needs a hit area so you can grab the middle */}
          {!fill && <Rect width={el.width} height={el.height} fill="rgba(0,0,0,0.001)" />}
          {el.text && !editing ? (
            <Text width={el.width} height={el.height} padding={8} text={el.text} align="center" verticalAlign="middle" fontSize={el.fontSize ?? 18} fill={stroke} fontFamily="Inter, system-ui, sans-serif" listening={false} />
          ) : null}
        </Group>
      );
    }
    case 'text':
      return (
        <Group {...common}>
          <Text
            width={el.width}
            text={el.text}
            fontSize={el.fontSize}
            fill={displayColor(el.color, dark)}
            fontFamily={el.fontFamily ?? 'Inter, system-ui, sans-serif'}
            fontStyle={el.bold ? 'bold' : 'normal'}
            lineHeight={1.3}
            wrap="word"
          />
        </Group>
      );
    case 'sticky':
      return (
        <Group {...common}>
          <Rect width={el.width} height={el.height} fill={el.fill} cornerRadius={4} shadowColor="#000" shadowOpacity={0.18} shadowBlur={12} shadowOffsetY={4} />
          <Text width={el.width} height={el.height} padding={16} text={editing ? '' : el.text} fontSize={el.fontSize} fill="#1f2937" fontFamily="Inter, system-ui, sans-serif" lineHeight={1.35} wrap="word" ellipsis />
        </Group>
      );
    case 'image':
      return (
        <Group {...common}>
          <AssetImage assetId={el.assetId} width={el.width} height={el.height} />
        </Group>
      );
    case 'page':
      return (
        <Group {...common}>
          <Rect width={el.width} height={el.height} fill={resolveBg(el.bg, '#ffffff').paper} shadowColor="#000" shadowOpacity={0.15} shadowBlur={16} shadowOffsetY={4} />
          <Shape
            listening={false}
            perfectDrawEnabled={false}
            sceneFunc={(ctx) => drawPattern(ctx._context, el.bg, { x: 0, y: 0, w: el.width, h: el.height }, { page: true })}
          />
        </Group>
      );
    case 'pdfpage':
      return (
        <Group {...common}>
          <Rect width={el.width} height={el.height} fill="#fff" shadowColor="#000" shadowOpacity={0.15} shadowBlur={16} shadowOffsetY={4} />
          {el.assetId ? <LegacyPdfImage el={el} /> : <LazyPdfImage el={el} />}
          <Text y={el.height + 8} width={el.width} align="center" text={el.label ? el.label : `${el.title} · page ${el.pageIndex + 1} of ${el.pageCount}`} fontSize={13} fill={dark ? '#9ca3af' : '#6b7280'} listening={false} />
        </Group>
      );
  }
}

export const ElementNode = memo(ElementNodeInner, (a, b) => a.el === b.el && a.draggable === b.draggable && a.listening === b.listening && a.dark === b.dark && a.hidden === b.hidden && a.editing === b.editing);

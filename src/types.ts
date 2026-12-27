// ---------- Workspace tree ----------
export type NodeKind = 'notebook' | 'folder' | 'board';

export interface WorkspaceNode {
  id: string;
  kind: NodeKind;
  name: string;
  parentId: string | null; // null = top level of "My Workspace"
  order: number;
  favorite?: boolean;
  background?: BackgroundKind; // legacy/simple style (kept for existing boards)
  bg?: BgSettings; // full background settings, set once the user customises
  /** How a board's pages are arranged: one column (default) or one row, side by side. */
  pageLayout?: 'vertical' | 'horizontal';
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
  deleted?: boolean; // tombstone so deletions sync across devices
}

// ---------- Canvas elements ----------
export type ElementType =
  | 'stroke'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'text'
  | 'sticky'
  | 'image'
  | 'pdfpage'
  | 'page';

export type StrokeKind = 'pen' | 'pencil' | 'highlighter';

export interface BaseElement {
  id: string;
  boardId: string;
  type: ElementType;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  z: number; // stacking order (fractional indexes allowed)
  locked?: boolean;
  updatedAt: number;
  deleted?: boolean; // tombstone
  /**
   * Page anchoring (stored form only). An annotation on a page stores the stable id of that page,
   * the PDF it belongs to (docId = original PDF's asset id) and – with rel = 1 – x/y relative to the
   * page's top-left corner, so reordering pages only rewrites the small page records.
   */
  pageId?: string;
  docId?: string;
  rel?: 1;
}

export interface StrokeElement extends BaseElement {
  type: 'stroke';
  kind: StrokeKind;
  /** flat [x0,y0,p0,x1,y1,p1,...] relative to x,y. Flat because Firestore forbids nested arrays. */
  points: number[];
  color: string;
  size: number;
  opacity: number;
  pressure: boolean; // true = real stylus pressure was recorded
  /** Pen/pencil type (see lib/inks.ts). Missing on older strokes, which keep their original look. */
  variant?: string;
}

export interface LineElement extends BaseElement {
  type: 'line' | 'arrow';
  points: number[]; // [x1,y1,x2,y2] relative
  color: string;
  size: number;
  dash?: boolean;
}

export interface ShapeElement extends BaseElement {
  type: 'rect' | 'ellipse' | 'diamond';
  width: number;
  height: number;
  stroke: string;
  fill: string; // 'transparent' allowed
  size: number;
  text?: string;
  fontSize?: number;
}

export interface TextElement extends BaseElement {
  type: 'text';
  text: string;
  width: number;
  fontSize: number;
  color: string;
  fontFamily?: string;
  bold?: boolean;
}

export interface StickyElement extends BaseElement {
  type: 'sticky';
  text: string;
  width: number;
  height: number;
  fill: string;
  fontSize: number;
}

export interface ImageElement extends BaseElement {
  type: 'image';
  assetId: string;
  width: number;
  height: number;
}

export interface PdfPageElement extends BaseElement {
  type: 'pdfpage';
  /** Pre-rendered bitmap (older imports). New imports leave this '' and render lazily from the original PDF. */
  assetId: string;
  /** Set when an old JPG-preview page was switched to on-device rendering (kept so it can be switched back). */
  legacyAssetId?: string;
  label?: string;
  /** Stacked below the previous page (side-by-side layout). Numbered like 3.1, 3.2 after page 3. */
  sub?: boolean;
  /** "Deleted" from the arrangement. The original PDF and this page's ink are kept, so it can be restored. */
  hidden?: boolean;
  pdfAssetId: string; // original pdf file
  pageIndex: number;
  pageCount: number;
  width: number;
  height: number;
  title: string;
}

/** A blank notebook page (A4 by default) you can write on, reorder, delete and export. */
export interface PageElement extends BaseElement {
  type: 'page';
  width: number;
  height: number;
  bg: BgSettings;
  label?: string;
  /** Stacked below the previous page (side-by-side layout). Numbered like 3.1, 3.2 after page 3. */
  sub?: boolean;
  hidden?: boolean;
}

export type CanvasElement =
  | StrokeElement
  | LineElement
  | ShapeElement
  | TextElement
  | StickyElement
  | ImageElement
  | PdfPageElement
  | PageElement;

// ---------- Assets (binary blobs: images, PDFs, rendered pages) ----------
export interface AssetRecord {
  id: string;
  mime: string;
  blob: Blob;
  name?: string;
  size: number;
  createdAt: number;
  driveFileId?: string; // set once uploaded to Google Drive
  sha256?: string; // content fingerprint, used to avoid uploading the same file twice
}

// ---------- Tools ----------
export type Tool =
  | 'select'
  | 'hand'
  | 'pen'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'text'
  | 'sticky'
  | 'laser'
  | 'lasso';

export type EraserMode = 'stroke' | 'point';
export type BackgroundKind = 'plain' | 'lines' | 'narrow' | 'wide' | 'graph' | 'graphLarge' | 'grid' | 'dots' | 'cornell' | 'isometric';

/** Background of the board canvas or of one page. Every field but kind is optional (defaults per kind). */
export interface BgSettings {
  kind: BackgroundKind;
  paper?: string; // hex colour
  line?: string; // hex colour of lines/dots
  spacing?: number; // base step in world units
  thickness?: number; // line thickness in px
  show?: boolean; // false = paper only, pattern hidden
}
export type CursorStyle = 'crosshair' | 'dot' | 'circle' | 'arrow' | 'none';
export type StylusAction = 'none' | 'eraser' | 'lasso' | 'pan' | 'highlighter' | 'undo' | 'redo' | 'toggle-eraser' | 'prev-tool' | 'prev-page' | 'next-page';
export type FingerMode = 'draw' | 'navigate' | 'ignore';

export interface Camera {
  x: number; // screen offset of world origin
  y: number;
  scale: number;
}

export type SaveState = 'saved' | 'saving' | 'error';
export type SyncState = 'disabled' | 'signed-out' | 'offline' | 'syncing' | 'synced' | 'error';

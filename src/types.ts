// ---------- Workspace tree ----------
export type NodeKind = 'notebook' | 'folder' | 'board';

export interface WorkspaceNode {
  id: string;
  kind: NodeKind;
  name: string;
  parentId: string | null; // null = top level of "My Workspace"
  order: number;
  favorite?: boolean;
  background?: BackgroundKind;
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
  | 'pdfpage';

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
  assetId: string; // rendered page bitmap
  pdfAssetId: string; // original pdf file
  pageIndex: number;
  pageCount: number;
  width: number;
  height: number;
  title: string;
}

export type CanvasElement =
  | StrokeElement
  | LineElement
  | ShapeElement
  | TextElement
  | StickyElement
  | ImageElement
  | PdfPageElement;

// ---------- Assets (binary blobs: images, PDFs, rendered pages) ----------
export interface AssetRecord {
  id: string;
  mime: string;
  blob: Blob;
  name?: string;
  size: number;
  createdAt: number;
  driveFileId?: string; // set once uploaded to Google Drive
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
  | 'laser';

export type EraserMode = 'stroke' | 'point';
export type BackgroundKind = 'dots' | 'grid' | 'lines' | 'plain';

export interface Camera {
  x: number; // screen offset of world origin
  y: number;
  scale: number;
}

export type SaveState = 'saved' | 'saving' | 'error';
export type SyncState = 'disabled' | 'signed-out' | 'offline' | 'syncing' | 'synced' | 'error';

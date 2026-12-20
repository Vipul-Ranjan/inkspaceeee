import { useBoard } from '../store/board';
import type { CanvasElement, PdfPageElement } from '../types';
import { createAsset, loadAssetBlob } from './assets';
import { elementBounds, intersects, uid } from './geometry';
import { canvasToBlob, renderElements } from './render2d';
import { toast, useToasts } from './toast';
import { viewportCenter } from './insert';

async function pdfjs() {
  const lib = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  return lib;
}

const WORLD_SCALE = 96 / 72; // PDF points -> CSS px
const RENDER_SCALE = 2.2; // bitmap sharpness relative to world size

/** Import a PDF: keep the original file, render each page to a bitmap, lay pages out vertically (locked). */
export async function importPdfFile(file: File, at = viewportCenter()) {
  const st = useBoard.getState();
  if (!st.boardId) return;
  const tid = useToasts.getState().push(`Importing ${file.name}…`, 'progress');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdfAsset = await createAsset(new Blob([bytes], { type: 'application/pdf' }), file.name);
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: bytes.slice() }).promise;
    const n = doc.numPages;
    const title = file.name.replace(/\.pdf$/i, '');
    let y = at.y;
    let x = at.x;
    const created: CanvasElement[] = [];
    let z = Math.min(0, ...Object.values(st.elements).map((e) => e.z)) - n - 1; // under everything
    for (let i = 1; i <= n; i++) {
      useToasts.getState().update(tid, `Importing ${file.name} – page ${i}/${n}`);
      const page = await doc.getPage(i);
      const vp1 = page.getViewport({ scale: 1 });
      const w = vp1.width * WORLD_SCALE, h = vp1.height * WORLD_SCALE;
      if (i === 1) x = at.x - w / 2;
      const scale = Math.min(RENDER_SCALE * WORLD_SCALE, 2400 / vp1.width);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
      const pageAsset = await createAsset(blob, `${title}-p${i}.jpg`);
      const el: PdfPageElement = {
        id: uid(), boardId: st.boardId, type: 'pdfpage', assetId: pageAsset.id, pdfAssetId: pdfAsset.id, pageIndex: i - 1, pageCount: n,
        title, x, y, width: w, height: h, rotation: 0, scaleX: 1, scaleY: 1, z: z++, locked: true, updatedAt: 0,
      };
      created.push(el);
      y += h + 48;
      page.cleanup();
    }
    await doc.destroy();
    st.commit(created);
    useToasts.getState().update(tid, `Imported ${n} page${n > 1 ? 's' : ''}. Pages are locked so you can write on them.`, 'success');
    // jump to first page
    const first = created[0];
    if (first) {
      const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement;
      const scale = Math.min(1.2, (cnv.clientWidth - 80) / (first as PdfPageElement).width);
      st.setCamera({ scale, x: cnv.clientWidth / 2 - (first.x + (first as PdfPageElement).width / 2) * scale, y: 40 - first.y * scale });
    }
  } catch (e) {
    console.error(e);
    useToasts.getState().update(tid, 'Could not import that PDF: ' + (e as Error).message, 'error', 6000);
  }
}

export function pdfDocsOnBoard(elements: Record<string, CanvasElement>) {
  const map = new Map<string, { title: string; pages: PdfPageElement[] }>();
  for (const e of Object.values(elements)) {
    if (e.type !== 'pdfpage') continue;
    const d = map.get(e.pdfAssetId) ?? { title: e.title, pages: [] };
    d.pages.push(e);
    map.set(e.pdfAssetId, d);
  }
  for (const d of map.values()) d.pages.sort((a, b) => a.pageIndex - b.pageIndex);
  return [...map.entries()].map(([pdfAssetId, d]) => ({ pdfAssetId, ...d }));
}

/**
 * Export the original PDF with all ink/text/shapes that overlap each page flattened on top.
 * The original page content stays vector (selectable text) – annotations are a transparent PNG overlay.
 */
export async function exportAnnotatedPdf(pdfAssetId: string) {
  const st = useBoard.getState();
  const docInfo = pdfDocsOnBoard(st.elements).find((d) => d.pdfAssetId === pdfAssetId);
  if (!docInfo) return;
  const tid = useToasts.getState().push('Building annotated PDF…', 'progress');
  try {
    const { PDFDocument, degrees } = await import('pdf-lib');
    const blob = await loadAssetBlob(pdfAssetId);
    if (!blob) throw new Error('Original PDF is not available on this device');
    const pdf = await PDFDocument.load(await blob.arrayBuffer(), { ignoreEncryption: true });
    const pages = pdf.getPages();
    const others = Object.values(st.elements).filter((e) => e.type !== 'pdfpage');
    for (const pe of docInfo.pages) {
      const page = pages[pe.pageIndex];
      if (!page) continue;
      const region = { x: pe.x, y: pe.y, w: pe.width * pe.scaleX, h: pe.height * pe.scaleY };
      const anns = others.filter((e) => intersects(elementBounds(e), region));
      if (!anns.length) continue;
      const c = await renderElements(anns, { region, pixelRatio: 3, background: null });
      if (!c) continue;
      const png = await pdf.embedPng(await (await canvasToBlob(c)).arrayBuffer());
      const { width, height } = page.getSize();
      const rot = page.getRotation().angle % 360;
      // Draw in the page's unrotated coordinate space so the overlay lines up with what was shown.
      if (rot === 0) page.drawImage(png, { x: 0, y: 0, width, height });
      else if (rot === 90) page.drawImage(png, { x: width, y: 0, width: height, height: width, rotate: degrees(90) });
      else if (rot === 180) page.drawImage(png, { x: width, y: height, width, height, rotate: degrees(180) });
      else page.drawImage(png, { x: 0, y: height, width: height, height: width, rotate: degrees(270) });
    }
    const out = await pdf.save();
    download(new Blob([out as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), `${docInfo.title} (annotated).pdf`);
    useToasts.getState().update(tid, 'Annotated PDF downloaded', 'success');
  } catch (e) {
    console.error(e);
    useToasts.getState().update(tid, 'Export failed: ' + (e as Error).message, 'error', 6000);
  }
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[\\/:*?"<>|]/g, '_');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function goToPage(p: PdfPageElement) {
  const st = useBoard.getState();
  const cnv = document.querySelector('[data-testid="canvas"]') as HTMLElement;
  const scale = st.camera.scale;
  st.setCamera({ scale, x: cnv.clientWidth / 2 - (p.x + (p.width * p.scaleX) / 2) * scale, y: 24 - p.y * scale });
}

export { toast };

import { useBoard } from '../store/board';
import type { PdfPageElement } from '../types';
import { createAsset } from './assets';
import { uid } from './geometry';
import { toast, useToasts } from './toast';
import { appendPages, goToPage } from './pages';
import { pdfjs } from './pdfRender';

const WORLD_SCALE = 96 / 72; // PDF points -> CSS px

/**
 * Import a PDF. The original file is stored untouched (and synced to Drive); each page becomes a locked
 * `pdfpage` element that only references the original, appended to the notebook's page column.
 * Page bitmaps are rendered lazily when a page scrolls into view (see pdfRender.ts).
 */
export async function importPdfFile(file: File) {
  const st = useBoard.getState();
  if (!st.boardId) return;
  const tid = useToasts.getState().push(`Importing ${file.name}…`, 'progress');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: bytes.slice() }).promise;
    const n = doc.numPages;
    // Only the original PDF is stored/uploaded – once. Re-importing the same file reuses it.
    const pdfAsset = await createAsset(new Blob([bytes], { type: 'application/pdf' }), file.name, { dedupe: true });
    const title = file.name.replace(/\.pdf$/i, '');
    const created: PdfPageElement[] = [];
    for (let i = 1; i <= n; i++) {
      if (i % 20 === 1) useToasts.getState().update(tid, `Importing ${file.name} – page ${i}/${n}`);
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      created.push({
        id: uid(), boardId: st.boardId, type: 'pdfpage', assetId: '', pdfAssetId: pdfAsset.id, pageIndex: i - 1, pageCount: n, title,
        x: 0, y: 0, width: vp.width * WORLD_SCALE, height: vp.height * WORLD_SCALE, rotation: 0, scaleX: 1, scaleY: 1,
        z: -1e6 + i, locked: true, updatedAt: 0,
      });
      page.cleanup();
    }
    await doc.destroy();
    const placed = appendPages(created);
    useToasts.getState().update(tid, `Imported ${n} page${n > 1 ? 's' : ''}. Pages are locked so you can write on them.`, 'success');
    const first = placed.find((p) => p.id === created[0]?.id);
    if (first) setTimeout(() => goToPage(first), 0);
  } catch (e) {
    console.error(e);
    useToasts.getState().update(tid, 'Could not import that PDF: ' + (e as Error).message, 'error', 6000);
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

export { toast };

import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { AssetRecord, CanvasElement, WorkspaceNode } from '../types';
import { getAllAssets, getAllNodes, getAsset, getBoardElements, putAsset, putElements, putNodes } from './db';
import { canvasToBlob, renderElements } from './render2d';
import { download } from './pdf';
import { useToasts } from './toast';
import { notifyLocalChange } from './syncBus';
import { boardBg } from './patterns';

const boardName = () => {
  const ws = useWorkspace.getState();
  return ws.currentBoardId ? ws.nodes[ws.currentBoardId]?.name ?? 'board' : 'board';
};

export async function exportBoardPng(onlySelected = false) {
  const st = useBoard.getState();
  const els = Object.values(st.elements).filter((e) => !onlySelected || st.selected.includes(e.id));
  const c = await renderElements(els, { background: '#ffffff', pixelRatio: 2, canvasBg: onlySelected ? undefined : st.bg });
  if (!c) return useToasts.getState().push('Nothing to export yet', 'info');
  download(await canvasToBlob(c), `${boardName()}.png`);
}

export async function exportBoardPdf() {
  const st = useBoard.getState();
  const els = Object.values(st.elements);
  const tid = useToasts.getState().push('Creating PDF…', 'progress');
  try {
    const c = await renderElements(els, { background: '#ffffff', pixelRatio: 2, canvasBg: st.bg });
    if (!c) return useToasts.getState().update(tid, 'Nothing to export yet', 'info');
    const { PDFDocument } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    const img = await pdf.embedJpg(await (await canvasToBlob(c, 'image/jpeg', 0.92)).arrayBuffer());
    // Fit content width onto A4-wide pages, slicing tall boards into multiple pages.
    const pageW = 595.28, pageH = 841.89, margin = 24;
    const scale = (pageW - margin * 2) / c.width;
    const contentH = c.height * scale;
    if (contentH <= pageH - margin * 2 || c.width > c.height) {
      // single page sized to content
      const s = Math.min((pageW * 1.5 - margin * 2) / c.width, 1);
      const w = c.width * s + margin * 2, h = c.height * s + margin * 2;
      const p = pdf.addPage([w, h]);
      p.drawImage(img, { x: margin, y: margin, width: c.width * s, height: c.height * s });
    } else {
      const sliceH = pageH - margin * 2;
      for (let top = 0; top < contentH; top += sliceH) {
        const p = pdf.addPage([pageW, pageH]);
        // draw the full image shifted up; the page box crops it
        p.drawImage(img, { x: margin, y: pageH - margin - contentH + top, width: c.width * scale, height: contentH });
      }
    }
    pdf.setTitle(boardName());
    download(new Blob([(await pdf.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), `${boardName()}.pdf`);
    useToasts.getState().update(tid, 'PDF downloaded', 'success');
  } catch (e) {
    useToasts.getState().update(tid, 'PDF export failed: ' + (e as Error).message, 'error');
  }
}

// ---------- JSON backup / restore ----------
interface BackupFile {
  app: 'inkspace';
  format: 1;
  createdAt: number;
  scope: 'workspace' | 'subtree';
  nodes: WorkspaceNode[];
  elements: CanvasElement[];
  assets: { id: string; mime: string; name?: string; createdAt: number; data: string }[];
}

async function blobToB64(b: Blob) {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBlob(d: string, mime: string) {
  const bin = atob(d);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function assetIdsOf(els: CanvasElement[]) {
  const ids = new Set<string>();
  for (const e of els) {
    if (e.type === 'image') ids.add(e.assetId);
    if (e.type === 'pdfpage') {
      ids.add(e.assetId);
      ids.add(e.pdfAssetId);
    }
  }
  return ids;
}

/** Export the whole workspace, or one notebook/folder/board subtree. */
export async function exportBackup(rootId?: string) {
  await useBoard.getState().flush();
  const tid = useToasts.getState().push('Preparing backup…', 'progress');
  try {
    const all = (await getAllNodes()).filter((n) => !n.deleted);
    let nodes = all;
    if (rootId) {
      const keep = new Set<string>([rootId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const n of all) if (n.parentId && keep.has(n.parentId) && !keep.has(n.id)) (keep.add(n.id), (grew = true));
      }
      nodes = all.filter((n) => keep.has(n.id));
    }
    const elements: CanvasElement[] = [];
    for (const b of nodes.filter((n) => n.kind === 'board')) elements.push(...(await getBoardElements(b.id)).filter((e) => !e.deleted));
    const wanted = assetIdsOf(elements);
    const assetsRaw: AssetRecord[] = rootId ? (await Promise.all([...wanted].map((id) => getAsset(id)))).filter((a): a is AssetRecord => !!a) : (await getAllAssets()).filter((a) => wanted.has(a.id));
    const assets = [];
    for (const a of assetsRaw) assets.push({ id: a.id, mime: a.mime, name: a.name, createdAt: a.createdAt, data: await blobToB64(a.blob) });
    const file: BackupFile = { app: 'inkspace', format: 1, createdAt: Date.now(), scope: rootId ? 'subtree' : 'workspace', nodes, elements, assets };
    const name = rootId ? all.find((n) => n.id === rootId)?.name ?? 'notebook' : 'inkspace-backup';
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    download(new Blob([JSON.stringify(file)], { type: 'application/json' }), `${name}-${stamp}.inkspace.json`);
    useToasts.getState().update(tid, `Backup downloaded (${nodes.length} items, ${elements.length} objects)`, 'success');
  } catch (e) {
    useToasts.getState().update(tid, 'Backup failed: ' + (e as Error).message, 'error');
  }
}

/** Restore merges the backup into the workspace. Restored items get a fresh timestamp so they win sync. */
export async function restoreBackup(file: File) {
  const tid = useToasts.getState().push('Restoring backup…', 'progress');
  try {
    const data = JSON.parse(await file.text()) as BackupFile;
    if (data.app !== 'inkspace' || !Array.isArray(data.nodes)) throw new Error('Not an Inkspace backup file');
    const now = Date.now();
    const existing = new Set((await getAllNodes()).map((n) => n.id));
    for (const a of data.assets ?? []) {
      const blob = b64ToBlob(a.data, a.mime);
      await putAsset({ id: a.id, mime: a.mime, name: a.name, createdAt: a.createdAt, blob, size: blob.size });
    }
    const nodes = data.nodes.map((n) => ({ ...n, deleted: false, updatedAt: now, parentId: n.parentId && !data.nodes.some((m) => m.id === n.parentId) && !existing.has(n.parentId) ? null : n.parentId }));
    await putNodes(nodes);
    await putElements(data.elements.map((e) => ({ ...e, deleted: false, updatedAt: now })));
    notifyLocalChange();
    const ws = useWorkspace.getState();
    const map = { ...ws.nodes };
    for (const n of nodes) map[n.id] = n;
    useWorkspace.setState({ nodes: map });
    if (ws.currentBoardId) await useBoard.getState().load(ws.currentBoardId, boardBg(map[ws.currentBoardId]));
    useToasts.getState().update(tid, `Restored ${nodes.length} items from ${new Date(data.createdAt).toLocaleString()}`, 'success', 5000);
  } catch (e) {
    useToasts.getState().update(tid, 'Restore failed: ' + (e as Error).message, 'error', 6000);
  }
}

export async function restoreSnapshot(elements: CanvasElement[]) {
  const st = useBoard.getState();
  const keep = new Map(elements.map((e) => [e.id, e]));
  const changes: CanvasElement[] = [];
  for (const cur of Object.values(st.elements)) if (!keep.has(cur.id)) changes.push({ ...cur, deleted: true } as CanvasElement);
  for (const e of elements) changes.push({ ...e, deleted: false, boardId: st.boardId! } as CanvasElement);
  st.commit(changes); // undoable
}

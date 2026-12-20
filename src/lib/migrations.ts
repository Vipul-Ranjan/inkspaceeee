import { db, putElements } from './db';
import { notifyLocalChange } from './syncBus';
import { setAnchoring } from './anchors';
import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import { boardBg } from './patterns';
import type { CanvasElement, PageElement, PdfPageElement } from '../types';

/**
 * Optional, reversible data migrations. Nothing here deletes files in Drive or clears local storage;
 * every change is an ordinary element update that syncs to the other devices.
 */

async function allElements() {
  const d = await db();
  return (await d.getAll('elements')).filter((e) => !e.deleted);
}

async function saveAndReload(changes: CanvasElement[]) {
  await useBoard.getState().flush();
  if (changes.length) await putElements(changes);
  notifyLocalChange();
  const ws = useWorkspace.getState();
  if (ws.currentBoardId) await useBoard.getState().load(ws.currentBoardId, boardBg(ws.nodes[ws.currentBoardId]));
  return changes.length;
}

export async function legacyPdfStats() {
  const els = await allElements();
  const pages = els.filter((e): e is PdfPageElement => e.type === 'pdfpage');
  return { withPreviews: pages.filter((p) => p.assetId).length, switched: pages.filter((p) => !p.assetId && p.legacyAssetId).length };
}

/**
 * Old imports show one stored JPG per PDF page. Switch them to rendering from the original PDF on each
 * device (the JPG id is kept in `legacyAssetId`), or switch back. JPG files already in Drive are not deleted.
 */
export async function switchLegacyPdfPages(toOnDevice: boolean) {
  const now = Date.now();
  const changes: CanvasElement[] = [];
  for (const e of await allElements()) {
    if (e.type !== 'pdfpage') continue;
    if (toOnDevice && e.assetId) changes.push({ ...e, legacyAssetId: e.assetId, assetId: '', updatedAt: now });
    if (!toOnDevice && !e.assetId && e.legacyAssetId) changes.push({ ...e, assetId: e.legacyAssetId, legacyAssetId: undefined, updatedAt: now });
  }
  return saveAndReload(changes);
}

/**
 * Rollback helper: rewrite page-anchored annotations back to plain canvas coordinates (the format older
 * Inkspace versions understand) and stop anchoring new ink on this device.
 */
export async function convertToClassicCoordinates() {
  setAnchoring(false);
  const now = Date.now();
  const els = await allElements();
  const pages = new Map<string, PdfPageElement | PageElement>();
  for (const e of els) if (e.type === 'pdfpage' || e.type === 'page') pages.set(`${e.boardId}:${e.id}`, e);
  const changes: CanvasElement[] = [];
  for (const e of els) {
    if (!e.rel || !e.pageId) continue;
    const p = pages.get(`${e.boardId}:${e.pageId}`);
    if (!p) continue;
    changes.push({ ...e, x: p.x + e.x, y: p.y + e.y, rel: undefined, pageId: undefined, docId: undefined, updatedAt: now } as CanvasElement);
  }
  return saveAndReload(changes);
}

export function enableAnchoring() {
  setAnchoring(true);
}

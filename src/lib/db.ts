import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AssetRecord, CanvasElement, WorkspaceNode } from '../types';

/**
 * Local-first storage. Every change lands here first (within ~250 ms), so a
 * crash, refresh or network loss never loses work. Cloud sync reads the outbox.
 */
export interface OutboxItem {
  key: string; // `${kind}:${boardId}:${id}`
  kind: 'node' | 'element' | 'asset';
  boardId: string;
  id: string;
  queuedAt: number;
}

export interface Snapshot {
  id?: number;
  boardId: string;
  createdAt: number;
  count: number;
  elements: CanvasElement[];
}

interface InkDB extends DBSchema {
  nodes: { key: string; value: WorkspaceNode };
  elements: { key: [string, string]; value: CanvasElement; indexes: { byBoard: string } };
  assets: { key: string; value: AssetRecord };
  outbox: { key: string; value: OutboxItem };
  snapshots: { key: number; value: Snapshot; indexes: { byBoard: string } };
  meta: { key: string; value: unknown };
}

let dbPromise: Promise<IDBPDatabase<InkDB>> | null = null;

export function db() {
  if (!dbPromise) {
    // Keep the database at version 1: an older Inkspace build can't open a newer database version,
    // so bumping it would break rolling back. New lookups live in the existing `meta` store instead.
    dbPromise = openDB<InkDB>('inkspace', 1, {
      upgrade(d) {
        d.createObjectStore('nodes', { keyPath: 'id' });
        const el = d.createObjectStore('elements', { keyPath: ['boardId', 'id'] });
        el.createIndex('byBoard', 'boardId');
        d.createObjectStore('assets', { keyPath: 'id' });
        d.createObjectStore('outbox', { keyPath: 'key' });
        const sn = d.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true });
        sn.createIndex('byBoard', 'boardId');
        d.createObjectStore('meta');
      },
    });
    // Ask the browser not to evict our data under storage pressure.
    navigator.storage?.persist?.().catch(() => {});
  }
  return dbPromise;
}

// ---------- nodes ----------
export async function getAllNodes() {
  return (await db()).getAll('nodes');
}
export async function putNodes(nodes: WorkspaceNode[], queue = true) {
  const d = await db();
  const tx = d.transaction(['nodes', 'outbox'], 'readwrite');
  for (const n of nodes) {
    tx.objectStore('nodes').put(n);
    if (queue) tx.objectStore('outbox').put(ob('node', '_', n.id));
  }
  await tx.done;
}

// ---------- elements ----------
export async function getBoardElements(boardId: string) {
  return (await db()).getAllFromIndex('elements', 'byBoard', boardId);
}
export async function putElements(els: CanvasElement[], queue = true) {
  if (!els.length) return;
  const d = await db();
  const tx = d.transaction(['elements', 'outbox'], 'readwrite');
  for (const e of els) {
    tx.objectStore('elements').put(e);
    if (queue) tx.objectStore('outbox').put(ob('element', e.boardId, e.id));
  }
  await tx.done;
}

// ---------- assets ----------
export async function getAsset(id: string) {
  return (await db()).get('assets', id);
}
export async function putAsset(a: AssetRecord, queue = true) {
  const d = await db();
  const tx = d.transaction(['assets', 'outbox', 'meta'], 'readwrite');
  tx.objectStore('assets').put(a);
  if (a.sha256) tx.objectStore('meta').put(a.id, 'sha:' + a.sha256); // content fingerprint → file id
  if (queue) tx.objectStore('outbox').put(ob('asset', '_', a.id));
  await tx.done;
}
export async function getAssetBySha(sha: string) {
  const d = await db();
  const id = (await d.get('meta', 'sha:' + sha)) as string | undefined;
  return id ? d.get('assets', id) : undefined;
}
/** Ids of local cache entries (rendered PDF pages / thumbnails) with a given prefix, oldest first. */
export async function cacheKeys(prefix: string) {
  const d = await db();
  const keys = await d.getAllKeys('assets', IDBKeyRange.bound(prefix, prefix + '\uffff'));
  return keys as string[];
}
export async function deleteAssets(ids: string[]) {
  const d = await db();
  const tx = d.transaction('assets', 'readwrite');
  for (const id of ids) tx.store.delete(id);
  await tx.done;
}
export async function getAllAssets() {
  return (await db()).getAll('assets');
}

// ---------- outbox ----------
function ob(kind: OutboxItem['kind'], boardId: string, id: string): OutboxItem {
  return { key: `${kind}:${boardId}:${id}`, kind, boardId, id, queuedAt: Date.now() };
}
export async function getOutbox() {
  return (await db()).getAll('outbox');
}
export async function outboxCount() {
  return (await db()).count('outbox');
}
export async function removeOutbox(items: OutboxItem[]) {
  const d = await db();
  const tx = d.transaction('outbox', 'readwrite');
  for (const it of items) {
    // Only delete if not re-queued after we read it.
    const cur = await tx.store.get(it.key);
    if (cur && cur.queuedAt === it.queuedAt) await tx.store.delete(it.key);
  }
  await tx.done;
}

// ---------- snapshots (version history) ----------
const MAX_SNAPSHOTS = 25;
export async function addSnapshot(boardId: string, elements: CanvasElement[]) {
  const d = await db();
  const live = elements.filter((e) => !e.deleted);
  await d.add('snapshots', { boardId, createdAt: Date.now(), count: live.length, elements: live });
  const all = await d.getAllKeysFromIndex('snapshots', 'byBoard', boardId);
  if (all.length > MAX_SNAPSHOTS) {
    const tx = d.transaction('snapshots', 'readwrite');
    for (const k of all.slice(0, all.length - MAX_SNAPSHOTS)) tx.store.delete(k);
    await tx.done;
  }
}
export async function listSnapshots(boardId: string) {
  const d = await db();
  const s = await d.getAllFromIndex('snapshots', 'byBoard', boardId);
  return s.sort((a, b) => b.createdAt - a.createdAt);
}

// ---------- meta ----------
export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db()).get('meta', key) as Promise<T | undefined>;
}
export async function setMeta(key: string, value: unknown) {
  await (await db()).put('meta', value, key);
}

export async function storageEstimate() {
  try {
    return await navigator.storage.estimate();
  } catch {
    return null;
  }
}

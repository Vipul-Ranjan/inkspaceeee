import { create } from 'zustand';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, Timestamp, where, writeBatch, type Unsubscribe,
} from 'firebase/firestore';
import { fb, firebaseConfigured, getDriveToken, OWNER_EMAIL } from './firebase';
import { db, getAsset, getMeta, getOutbox, outboxCount, putAsset, putElements, removeOutbox, setMeta, type OutboxItem } from './db';
import { onLocalChange } from './syncBus';
import { setRemoteAssetFetcher, setRemoteShaLookup, sha256 } from './assets';
import { arrangeDriveFolders, DriveAuthError, downloadFromDrive, moveIntoBoardFolder, syncNodeFolder, uploadToDrive, type DriveTarget } from './drive';
import { useBoard } from '../store/board';
import { useWorkspace } from '../store/workspace';
import type { CanvasElement, SyncState, WorkspaceNode } from '../types';

interface SyncStore {
  state: SyncState;
  user: User | null;
  pending: number;
  lastSyncedAt: number | null;
  needsDrive: boolean;
  error: string | null;
}
export const useSync = create<SyncStore>(() => ({
  state: firebaseConfigured ? 'signed-out' : 'disabled',
  user: null,
  pending: 0,
  lastSyncedAt: null,
  needsDrive: false,
  error: null,
}));

let nodesUnsub: Unsubscribe | null = null;
let boardUnsub: Unsubscribe | null = null;
let pushTimer: number | undefined;
let pushing = false;
let watchedBoard: string | null = null;

const userPath = (uid: string) => `users/${uid}`;
/** Fields that are local-only and never uploaded. */
const stripNode = (n: WorkspaceNode) => {
  const { lastOpenedAt: _l, ...rest } = n;
  return rest;
};
function clean<T extends object>(o: T): T {
  // Firestore rejects `undefined` values
  return JSON.parse(JSON.stringify(o));
}

export function startSync() {
  void refreshPending();
  onLocalChange(() => {
    void refreshPending();
    schedulePush();
  });
  window.addEventListener('online', () => {
    setOnlineState();
    schedulePush(500);
  });
  window.addEventListener('offline', setOnlineState);

  const f = fb();
  if (!f) return;
  setRemoteAssetFetcher(fetchRemoteAsset);
  setRemoteShaLookup(remoteAssetBySha);

  onAuthStateChanged(f.auth, async (user) => {
    if (user && OWNER_EMAIL && user.email?.toLowerCase() !== OWNER_EMAIL) user = null;
    useSync.setState({ user, needsDrive: !!user && !getDriveToken() });
    nodesUnsub?.();
    boardUnsub?.();
    nodesUnsub = boardUnsub = null;
    watchedBoard = null;
    if (!user) {
      useSync.setState({ state: 'signed-out' });
      return;
    }
    // Link this device's local data to the account the first time.
    const owner = await getMeta<string>('ownerUid');
    if (!owner) await setMeta('ownerUid', user.uid);
    await reconcileSeed(user.uid);
    setOnlineState();
    watchNodes(user.uid);
    watchBoard(useWorkspace.getState().currentBoardId);
    schedulePush(300);
  });

  // follow board switches
  useWorkspace.subscribe((s, prev) => {
    if (s.currentBoardId !== prev.currentBoardId) watchBoard(s.currentBoardId);
  });
}

function setOnlineState() {
  const { user, state } = useSync.getState();
  if (!firebaseConfigured) return;
  if (!user) return useSync.setState({ state: 'signed-out' });
  if (!navigator.onLine) return useSync.setState({ state: 'offline' });
  if (state === 'offline' || state === 'signed-out') useSync.setState({ state: 'syncing' });
}

async function refreshPending() {
  useSync.setState({ pending: await outboxCount() });
}

// ---------- pull ----------
/**
 * Upload time (`su`) of a record, in ms. Normally a Firestore Timestamp, but a record can also hold a
 * plain number or a {seconds, nanoseconds} map (older writes, copies). Never throws, so one odd record
 * can't stop the rest from loading.
 */
function suMillis(v: unknown): number {
  if (!v) return 0;
  if (typeof (v as Timestamp).toMillis === 'function') return (v as Timestamp).toMillis();
  if (typeof v === 'number') return v;
  const s = (v as { seconds?: unknown }).seconds;
  if (typeof s === 'number') return s * 1000 + Math.floor((((v as { nanoseconds?: number }).nanoseconds) ?? 0) / 1e6);
  return 0;
}

function sinceKey(kind: string) {
  return `since:${useSync.getState().user?.uid}:${kind}`;
}

function watchNodes(uid: string) {
  const f = fb()!;
  void (async () => {
    const since = (await getMeta<number>(sinceKey('nodes'))) ?? 0;
    const q = collection(f.db, userPath(uid), 'nodes');
    nodesUnsub = onSnapshot(
      q,
      { includeMetadataChanges: false },
      async (snap) => {
        const incoming: WorkspaceNode[] = [];
        let max = since;
        for (const ch of snap.docChanges()) {
          if (ch.doc.metadata.hasPendingWrites) continue;
          const d = ch.doc.data();
          const su = suMillis(d.su);
          if (su > max) max = su;
          const { su: _su, ...n } = d;
          incoming.push(n as WorkspaceNode);
        }
        if (incoming.length) useWorkspace.getState().applyRemote(incoming);
        if (max > since) await setMeta(sinceKey('nodes'), max);
        markSynced();
        arrangeOnce(uid); // the sidebar is known now: put the Drive folders in the same places
      },
      (err) => syncError(err),
    );
  })();
}

function watchBoard(boardId: string | null) {
  boardUnsub?.();
  boardUnsub = null;
  watchedBoard = boardId;
  const user = useSync.getState().user;
  if (!boardId || !user) return;
  const f = fb()!;
  void (async () => {
    const key = sinceKey('board:' + boardId);
    const since = (await getMeta<number>(key)) ?? 0;
    if (watchedBoard !== boardId) return;
    const q = query(collection(f.db, userPath(user.uid), 'boards', boardId, 'elements'), where('su', '>', Timestamp.fromMillis(since)), orderBy('su'));
    boardUnsub = onSnapshot(
      q,
      async (snap) => {
        const incoming: CanvasElement[] = [];
        let max = since;
        for (const ch of snap.docChanges()) {
          if (ch.doc.metadata.hasPendingWrites) continue;
          const d = ch.doc.data();
          const su = suMillis(d.su);
          if (su > max) max = su;
          const { su: _su, ...e } = d;
          incoming.push(e as CanvasElement);
        }
        if (incoming.length) {
          // merge into IndexedDB with last-writer-wins, then into the open board
          const idb = await db();
          const accepted: CanvasElement[] = [];
          for (const e of incoming) {
            const local = await idb.get('elements', [e.boardId, e.id]);
            if (!local || local.updatedAt < e.updatedAt) accepted.push(e);
          }
          await putElements(accepted, false);
          useBoard.getState().applyRemote(accepted);
        }
        if (max > since) await setMeta(key, max);
        markSynced();
        void tidyBoardFiles(user.uid, boardId);
      },
      (err) => syncError(err),
    );
  })();
}

// ---------- push ----------
export function schedulePush(ms = 2500) {
  clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => void pushNow(), ms);
}

export async function pushNow() {
  const { user } = useSync.getState();
  if (!user || pushing) return;
  if (!navigator.onLine) return useSync.setState({ state: 'offline' });
  pushing = true;
  useSync.setState({ state: 'syncing' });
  const f = fb()!;
  try {
    await useBoard.getState().flush();
    const items = await getOutbox();
    const idb = await db();
    const done: OutboxItem[] = [];
    let needsDrive = false;

    // assets first (Drive), so element docs never point at missing files for long
    const assetItems = items.filter((i) => i.kind === 'asset');
    // Page images made by older versions of the PDF importer are previews, not user files:
    // they're never uploaded (pages render from the original PDF instead). Existing ones are left alone.
    const previewIds = assetItems.length ? await legacyPreviewAssetIds() : new Set<string>();
    // each file goes into its board's folder ("Inkspace Files/<board name>")
    const boardOf = assetItems.length ? await assetBoards() : new Map<string, string>();
    for (const it of assetItems) {
      const a = await getAsset(it.id);
      if (!a || previewIds.has(it.id)) {
        done.push(it);
        continue;
      }
      try {
        let fileId = a.driveFileId;
        if (!fileId) {
          const sha = a.sha256 ?? (await sha256(a.blob));
          fileId = await uploadToDrive(user.uid, a.blob, a.name || a.id, a.id, sha, await driveTarget(boardOf.get(a.id)));
          await putAsset({ ...a, sha256: sha, driveFileId: fileId }, false);
          a.sha256 = sha;
        }
        const b = writeBatch(f.db);
        b.set(doc(f.db, userPath(user.uid), 'assets', a.id), { driveFileId: fileId, mime: a.mime, name: a.name ?? null, size: a.size, createdAt: a.createdAt, sha256: a.sha256 ?? null, su: serverTimestamp() });
        await b.commit();
        done.push(it);
      } catch (e) {
        if (e instanceof DriveAuthError) needsDrive = true;
        else throw e;
      }
    }

    let batch = writeBatch(f.db);
    let n = 0;
    let batchItems: OutboxItem[] = [];
    const commit = async () => {
      if (!n) return;
      await batch.commit();
      done.push(...batchItems);
      batch = writeBatch(f.db);
      n = 0;
      batchItems = [];
    };
    for (const it of items) {
      if (it.kind === 'node') {
        const node = await idb.get('nodes', it.id);
        if (node) batch.set(doc(f.db, userPath(user.uid), 'nodes', node.id), { ...clean(stripNode(node)), su: serverTimestamp() });
      } else if (it.kind === 'element') {
        const el = await idb.get('elements', [it.boardId, it.id]);
        if (el) batch.set(doc(f.db, userPath(user.uid), 'boards', el.boardId, 'elements', el.id), { ...clean(el), su: serverTimestamp() });
      } else continue;
      batchItems.push(it);
      if (++n >= 400) await commit();
    }
    await commit();
    await removeOutbox(done);
    if (getDriveToken()) {
      // notebooks/folders/boards renamed or moved in the app: rename/move their Drive folders to match
      const changed = items.filter((i) => i.kind === 'node').map((i) => useWorkspace.getState().nodes[i.id]).filter((n) => n && !n.deleted);
      for (const n of changed) await syncNodeFolder(user.uid, n.id).catch((e) => console.warn('Updating the Drive folder failed', e));
      if (!needsDrive && useWorkspace.getState().ready) arrangeOnce(user.uid);
    }
    await refreshPending();
    useSync.setState({ needsDrive, error: needsDrive ? 'Images/PDFs are waiting for Google Drive access' : null });
    markSynced();
    if (useSync.getState().pending > 0 && !needsDrive) schedulePush(1500);
  } catch (e) {
    syncError(e);
    schedulePush(15_000); // retry with backoff
  } finally {
    pushing = false;
  }
}

function markSynced() {
  const { pending, needsDrive } = useSync.getState();
  if (!navigator.onLine) return useSync.setState({ state: 'offline' });
  useSync.setState({ state: pending > (needsDrive ? Number.MAX_SAFE_INTEGER : 0) ? 'syncing' : 'synced', lastSyncedAt: Date.now() });
}

function syncError(e: unknown) {
  console.error('Sync error', e);
  const msg = (e as Error)?.message ?? String(e);
  useSync.setState({ state: navigator.onLine ? 'error' : 'offline', error: /quota|resource-exhausted/i.test(msg) ? 'Daily free Firestore quota reached – changes are safe locally and will sync tomorrow.' : msg });
}

async function fetchRemoteAsset(id: string) {
  const { user } = useSync.getState();
  const f = fb();
  if (!user || !f) return undefined;
  const snap = await getDoc(doc(f.db, userPath(user.uid), 'assets', id));
  if (!snap.exists()) return undefined;
  const d = snap.data();
  let blob: Blob;
  try {
    blob = await downloadFromDrive(d.driveFileId);
  } catch (e) {
    if (e instanceof DriveAuthError) useSync.setState({ needsDrive: true });
    throw e;
  }
  const rec = { id, mime: d.mime, name: d.name ?? undefined, size: blob.size, createdAt: d.createdAt, blob: new Blob([blob], { type: d.mime }), driveFileId: d.driveFileId };
  await putAsset(rec, false);
  return rec;
}

export function driveReconnected() {
  useSync.setState({ needsDrive: false });
  const { user } = useSync.getState();
  if (user) arrangeOnce(user.uid);
  if (user && watchedBoard) void tidyBoardFiles(user.uid, watchedBoard);
  schedulePush(100);
}

/**
 * A fresh device creates a starter workspace. If the account already has a workspace in the cloud,
 * drop the untouched starter items so they don't get duplicated across devices.
 */
async function reconcileSeed(uid: string) {
  const key = 'seedReconciled:' + uid;
  if (await getMeta(key)) return;
  const f = fb()!;
  try {
    const cloud = await getDocs(query(collection(f.db, userPath(uid), 'nodes'), limit(1)));
    const seedIds = (await getMeta<string[]>('seedIds')) ?? [];
    if (!cloud.empty && seedIds.length) {
      const idb = await db();
      const ws = useWorkspace.getState();
      const drop: string[] = [];
      for (const id of seedIds) {
        const n = ws.nodes[id];
        if (!n || n.updatedAt !== n.createdAt) continue;
        if (n.kind === 'board' && (await idb.countFromIndex('elements', 'byBoard', id)) > 0) continue;
        drop.push(id);
      }
      // keep containers that still hold kept items
      const keep = new Set(Object.keys(ws.nodes).filter((id) => !drop.includes(id)));
      const finalDrop = drop.filter((id) => ![...keep].some((k) => ws.nodes[k]?.parentId === id));
      const tx = idb.transaction(['nodes', 'outbox'], 'readwrite');
      for (const id of finalDrop) {
        tx.objectStore('nodes').delete(id);
        tx.objectStore('outbox').delete(`node:_:${id}`);
      }
      await tx.done;
      const nodes = { ...ws.nodes };
      for (const id of finalDrop) delete nodes[id];
      useWorkspace.setState({ nodes, currentBoardId: finalDrop.includes(ws.currentBoardId ?? '') ? null : ws.currentBoardId });
    }
    await setMeta(key, true);
  } catch (e) {
    console.warn('Seed reconcile skipped', e);
  }
}

/** Ids of image files that older Inkspace versions generated as PDF page previews (referenced by pdfpage.assetId). */
/** Which board each file (image, original PDF) is used on, from the elements stored on this device. */
async function assetBoards() {
  const map = new Map<string, string>();
  const idb = await db();
  let cur = await idb.transaction('elements').store.openCursor();
  while (cur) {
    const e = cur.value as CanvasElement & { assetId?: string; pdfAssetId?: string; legacyAssetId?: string };
    // images: assetId; PDF pages: the original PDF, plus page pictures made by older versions
    for (const id of [e.assetId, e.pdfAssetId, e.legacyAssetId]) if (id && (!map.has(id) || !e.deleted)) map.set(id, e.boardId);
    cur = await cur.continue();
  }
  return map;
}

async function driveTarget(boardId: string | undefined): Promise<DriveTarget | undefined> {
  return boardId ? { boardId } : undefined;
}

/** Once per session: put every Inkspace folder in Drive where the sidebar has it (and merge duplicates). */
let arrangedFor: string | null = null;
function arrangeOnce(uid: string) {
  if (arrangedFor === uid || !getDriveToken()) return;
  arrangedFor = uid;
  arrangeDriveFolders(uid)
    .then((n) => n && console.info(`Drive: put ${n} folder(s) where the sidebar has them`))
    .catch((e) => {
      arrangedFor = null; // try again next time
      if (e instanceof DriveAuthError) useSync.setState({ needsDrive: true });
      else console.warn('Arranging Drive folders failed', e);
    });
}

/**
 * Files uploaded before boards had their own Drive folders sit directly in "Inkspace Files". Once per board and
 * device, after the board has loaded, move that board's files into its folder (nothing is copied or deleted;
 * files you moved elsewhere yourself are left alone). Retried on a later open if Drive isn't connected.
 */
const tidying = new Set<string>();
async function tidyBoardFiles(uid: string, boardId: string) {
  const flag = `driveBoardTidy:${uid}:${boardId}`;
  if (tidying.has(flag) || !getDriveToken()) return;
  tidying.add(flag);
  try {
    // put this board's folder (and its notebooks' folders) where the sidebar has them – e.g. folders made by the
    // previous version sat directly in "Inkspace Files"
    await syncNodeFolder(uid, boardId);
    if (await getMeta(flag)) return;
    const idb = await db();
    const ids = new Set<string>();
    for (const e of (await idb.getAllFromIndex('elements', 'byBoard', boardId)) as (CanvasElement & { assetId?: string; pdfAssetId?: string; legacyAssetId?: string })[])
      for (const id of [e.assetId, e.pdfAssetId, e.legacyAssetId]) if (id) ids.add(id);
    const f = fb()!;
    const target = await driveTarget(boardId);
    const seen = new Set<string>();
    for (const id of ids) {
      let fileId = (await idb.get('assets', id))?.driveFileId as string | undefined;
      if (!fileId) {
        const snap = await getDoc(doc(f.db, userPath(uid), 'assets', id));
        fileId = snap.exists() ? (snap.data().driveFileId as string | undefined) : undefined;
      }
      if (!fileId || seen.has(fileId)) continue; // not uploaded yet: it will go straight into the folder
      seen.add(fileId);
      await moveIntoBoardFolder(uid, fileId, target!);
    }
    await setMeta(flag, Date.now());
  } catch (e) {
    if (e instanceof DriveAuthError) useSync.setState({ needsDrive: true });
    else console.warn('Moving Drive files into the board folder failed', e);
  } finally {
    tidying.delete(flag);
  }
}

async function legacyPreviewAssetIds() {
  const ids = new Set<string>();
  const idb = await db();
  let cur = await idb.transaction('elements').store.openCursor();
  while (cur) {
    const e = cur.value;
    if (e.type === 'pdfpage' && e.assetId) ids.add(e.assetId);
    cur = await cur.continue();
  }
  return ids;
}

/** A file with this content fingerprint that some device already uploaded (for de-duplicating imports). */
async function remoteAssetBySha(sha: string) {
  const { user } = useSync.getState();
  const f = fb();
  if (!user || !f || !navigator.onLine) return undefined;
  const snap = await getDocs(query(collection(f.db, userPath(user.uid), 'assets'), where('sha256', '==', sha), limit(1)));
  const d = snap.docs[0];
  return d ? { id: d.id, driveFileId: d.data().driveFileId as string } : undefined;
}

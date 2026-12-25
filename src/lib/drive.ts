import { clearDriveToken, getDriveToken } from './firebase';
import { db, getMeta, setMeta } from './db';
import { useWorkspace } from '../store/workspace';
import type { WorkspaceNode } from '../types';

/** Minimal Google Drive v3 client (REST, no SDK) for storing PDFs and images. */
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export class DriveAuthError extends Error {}
const EXPIRED = 'Google Drive access has expired';

async function call(url: string, init: RequestInit = {}) {
  const token = getDriveToken();
  if (!token) throw new DriveAuthError(EXPIRED);
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  if (res.status === 401 || res.status === 403) {
    const body = await res.text();
    if (res.status === 401 || /insufficient|auth/i.test(body)) {
      clearDriveToken(); // revoked or expired early – don't keep reusing it
      throw new DriveAuthError(EXPIRED);
    }
    throw new Error('Drive error ' + res.status + ': ' + body.slice(0, 200));
  }
  if (!res.ok) throw new Error('Drive error ' + res.status + ': ' + (await res.text()).slice(0, 200));
  return res;
}

const FOLDER = 'application/vnd.google-apps.folder';
const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'"); // quote a value inside a Drive query
const json = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/**
 * Folder work runs one step at a time: uploading and tidying can happen together, and two lookups that both
 * find "no folder yet" would otherwise each create one (duplicate folders).
 */
let folderQueue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = folderQueue.then(job, job);
  folderQueue = run.catch(() => {});
  return run;
}

/** The top "Inkspace Files" folder. */
async function rootFolder(uid: string): Promise<string> {
  const key = 'driveFolder:' + uid;
  const cached = await getMeta<string>(key);
  if (cached) return cached;
  const query = encodeURIComponent(`name='Inkspace Files' and mimeType='${FOLDER}' and trashed=false`);
  const found = await (await call(`${API}/files?q=${query}&fields=files(id,appProperties)&spaces=drive`)).json();
  // skip a notebook/board folder that happens to be called "Inkspace Files"
  let id = (found.files as { id: string; appProperties?: Record<string, string> }[] | undefined)?.find((f) => !f.appProperties?.inkspaceBoardId && !f.appProperties?.inkspaceNodeId)?.id;
  if (!id) id = (await (await call(`${API}/files?fields=id`, json({ name: 'Inkspace Files', mimeType: FOLDER }))).json()).id as string;
  await setMeta(key, id);
  return id;
}

/** A folder name for a notebook/folder/board: its name, made safe for Drive. */
export function driveFolderName(name: string | undefined) {
  return (name ?? '').replace(/[\u0000-\u001f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled';
}

async function nodeOf(id: string): Promise<WorkspaceNode | undefined> {
  return useWorkspace.getState().nodes[id] ?? ((await (await db()).get('nodes', id)) as WorkspaceNode | undefined);
}

/** "Inkspace Files/Notebook/Sub-folder/Board" – the Drive path a board's files go to, as shown to the user. */
export async function drivePathOf(nodeId: string | undefined) {
  const names: string[] = [];
  for (let id = nodeId, depth = 0; id && depth < 32; depth++) {
    const n = await nodeOf(id);
    if (!n) break;
    names.unshift(driveFolderName(n.name));
    id = n.parentId ?? undefined;
  }
  return ['Inkspace Files', ...names].join('/');
}

interface CachedFolder {
  id: string;
  name: string;
  parent: string;
}
const cacheKey = (uid: string, nodeId: string) => `driveNodeFolder:${uid}:${nodeId}`;

/**
 * The Drive folder of a notebook, folder or board, inside its parent's folder – the same tree as the
 * sidebar: "Inkspace Files/<notebook>/<folder>/<board>". Each folder carries the item's id, so every device
 * finds the same one, and it is renamed/moved in Drive when the item is renamed/moved in the app.
 */
async function nodeFolder(uid: string, nodeId: string, depth = 0): Promise<string> {
  const node = await nodeOf(nodeId);
  const parent = node?.parentId && depth < 32 ? await nodeFolder(uid, node.parentId, depth + 1) : await rootFolder(uid);
  const name = driveFolderName(node?.name);
  const key = cacheKey(uid, nodeId);
  let cached = await getMeta<CachedFolder>(key);
  if (!cached) {
    // a board folder made by the previous version (directly in "Inkspace Files")
    const old = await getMeta<{ id: string; name: string }>(`driveBoardFolder:${uid}:${nodeId}`);
    if (old) cached = { ...old, parent: await rootFolder(uid) };
  }
  if (!cached) {
    const query = encodeURIComponent(
      `mimeType='${FOLDER}' and (appProperties has { key='inkspaceNodeId' and value='${q(nodeId)}' } or appProperties has { key='inkspaceBoardId' and value='${q(nodeId)}' }) and trashed=false`,
    );
    const found = await (await call(`${API}/files?q=${query}&fields=files(id,name,parents)&spaces=drive`)).json();
    const hit = found.files?.[0] as { id: string; name: string; parents?: string[] } | undefined;
    if (hit) cached = { id: hit.id, name: hit.name, parent: hit.parents?.[0] ?? parent };
  }
  if (!cached) {
    const id = (await (await call(`${API}/files?fields=id`, json({ name, mimeType: FOLDER, parents: [parent], appProperties: { inkspaceNodeId: nodeId } }))).json()).id as string;
    cached = { id, name, parent };
  } else if (cached.name !== name || cached.parent !== parent) {
    const move = cached.parent !== parent ? `&addParents=${encodeURIComponent(parent)}&removeParents=${encodeURIComponent(cached.parent)}` : '';
    await call(`${API}/files/${encodeURIComponent(cached.id)}?fields=id${move}`, { ...json({ name }), method: 'PATCH' });
    cached = { id: cached.id, name, parent };
  }
  await setMeta(key, cached);
  return cached.id;
}

/**
 * After a notebook/folder/board is renamed or moved in the app, rename/move its Drive folder to match.
 * Only touches folders that already exist (nothing is created for items without files).
 */
export function syncNodeFolder(uid: string, nodeId: string) {
  return serial(async () => {
    if ((await getMeta(cacheKey(uid, nodeId))) || (await getMeta(`driveBoardFolder:${uid}:${nodeId}`))) await nodeFolder(uid, nodeId);
  });
}

interface DriveFolder {
  id: string;
  name: string;
  parents?: string[];
  appProperties?: Record<string, string>;
}
async function listAll(query: string, fields: string): Promise<DriveFolder[]> {
  const out: DriveFolder[] = [];
  let page = '';
  do {
    const res = await (await call(`${API}/files?q=${encodeURIComponent(query)}&fields=nextPageToken,files(${fields})&pageSize=1000&spaces=drive${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`)).json();
    out.push(...((res.files ?? []) as DriveFolder[]));
    page = res.nextPageToken ?? '';
  } while (page);
  return out;
}

/** Move everything inside `from` into `to`; then bin `from` if it ended up empty (recoverable from Drive's bin). */
async function mergeFolder(from: string, to: string) {
  for (const f of await listAll(`'${q(from)}' in parents and trashed=false`, 'id')) {
    await call(`${API}/files/${encodeURIComponent(f.id)}?addParents=${encodeURIComponent(to)}&removeParents=${encodeURIComponent(from)}&fields=id`, { method: 'PATCH' });
  }
  if (!(await listAll(`'${q(from)}' in parents and trashed=false`, 'id')).length) {
    await call(`${API}/files/${encodeURIComponent(from)}?fields=id`, { ...json({ trashed: true }), method: 'PATCH' });
  }
}

/**
 * Put every Inkspace folder in Drive where the sidebar has it: each notebook/folder/board folder inside its
 * parent's folder, named like the item. Duplicate folders for the same item (or extra "Inkspace Files" folders)
 * are merged into one. Items deleted in the app keep their folder untouched. Files are never deleted.
 */
export function arrangeDriveFolders(uid: string) {
  return serial(async () => {
    const folders = await listAll(`mimeType='${FOLDER}' and trashed=false`, 'id,name,parents,appProperties');
    // 1. one "Inkspace Files"
    const root = await rootFolder(uid);
    for (const f of folders) {
      if (f.id !== root && f.name === 'Inkspace Files' && !f.appProperties?.inkspaceNodeId && !f.appProperties?.inkspaceBoardId) await mergeFolder(f.id, root);
    }
    // 2. one folder per item, starting from what Drive really has
    const byNode = new Map<string, DriveFolder[]>();
    for (const f of folders) {
      const nid = f.appProperties?.inkspaceNodeId ?? f.appProperties?.inkspaceBoardId;
      if (nid) byNode.set(nid, [...(byNode.get(nid) ?? []), f]);
    }
    let fixed = 0;
    for (const [nid, list] of byNode) {
      const node = await nodeOf(nid);
      if (!node || node.deleted) continue;
      const cached = await getMeta<CachedFolder>(cacheKey(uid, nid));
      const keep = list.find((f) => f.id === cached?.id) ?? list[0];
      await setMeta(cacheKey(uid, nid), { id: keep.id, name: keep.name, parent: keep.parents?.[0] ?? root } satisfies CachedFolder);
      for (const dup of list) if (dup !== keep) await mergeFolder(dup.id, keep.id);
    }
    // 3. rename/move into place (parents first, so children land in the right spot)
    for (const nid of byNode.keys()) {
      const node = await nodeOf(nid);
      if (!node || node.deleted) continue;
      const before = await getMeta<CachedFolder>(cacheKey(uid, nid));
      await nodeFolder(uid, nid);
      const after = await getMeta<CachedFolder>(cacheKey(uid, nid));
      if (before?.parent !== after?.parent || before?.name !== after?.name) fixed++;
    }
    return fixed;
  });
}

/** Where a file goes: its board's folder, or the top folder when it isn't on any board. */
export interface DriveTarget {
  boardId?: string;
}
const targetFolder = (uid: string, t?: DriveTarget) => serial(() => (t?.boardId ? nodeFolder(uid, t.boardId) : rootFolder(uid)));

/** A cached folder may have been deleted in Drive meanwhile: forget the folders on the way and try once more. */
async function withFolder<T>(uid: string, t: DriveTarget | undefined, run: (folder: string) => Promise<T>): Promise<T> {
  try {
    return await run(await targetFolder(uid, t));
  } catch (e) {
    if (!/Drive error 404/.test((e as Error).message)) throw e;
    // a folder on the way was deleted in Drive: forget it and look again (from what Drive has)
    await setMeta('driveFolder:' + uid, undefined);
    for (let id = t?.boardId, depth = 0; id && depth < 32; depth++) {
      await setMeta(cacheKey(uid, id), undefined);
      await setMeta(`driveBoardFolder:${uid}:${id}`, undefined);
      id = (await nodeOf(id))?.parentId ?? undefined;
    }
    return run(await targetFolder(uid, t));
  }
}

async function upload(parent: string, blob: Blob, name: string, appProperties: Record<string, string>) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: [parent], appProperties })], { type: 'application/json' }));
  form.append('file', blob);
  const res = await call(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', body: form });
  return (await res.json()).id as string;
}

/**
 * Upload a user file (original PDF or inserted image) into its board's folder. Files are private to your Drive –
 * no sharing permissions are ever created. If a file with the same content fingerprint already exists in Drive it
 * is reused (a file used on two boards stays in the first board's folder).
 */
export async function uploadToDrive(uid: string, blob: Blob, name: string, assetId: string, sha?: string, target?: DriveTarget): Promise<string> {
  if (sha) {
    const query = encodeURIComponent(`appProperties has { key='inkspaceSha256' and value='${sha}' } and trashed=false`);
    const found = await (await call(`${API}/files?q=${query}&fields=files(id)&spaces=drive`)).json();
    if (found.files?.[0]?.id) return found.files[0].id as string;
  }
  const props: Record<string, string> = { inkspaceAssetId: assetId };
  if (sha) props.inkspaceSha256 = sha;
  return withFolder(uid, target, (parent) => upload(parent, blob, name, props));
}

/** Explicit "Save a copy to Google Drive" of an exported PDF, into the board's folder. Only ever called from a button press. */
export async function uploadExportToDrive(uid: string, blob: Blob, name: string, target?: DriveTarget): Promise<string> {
  return withFolder(uid, target, (parent) => upload(parent, blob, name, { inkspaceExport: '1' }));
}

/**
 * Move files uploaded before boards had their own folders out of "Inkspace Files" into their board's folder.
 * Files already somewhere else (moved by you, or used by another board) are left where they are.
 */
export function moveIntoBoardFolder(uid: string, fileId: string, target: DriveTarget) {
  return serial(() => moveIntoBoardFolderNow(uid, fileId, target));
}
async function moveIntoBoardFolderNow(uid: string, fileId: string, target: DriveTarget) {
  const root = await rootFolder(uid);
  const res = await fetchParents(fileId);
  if (!res || !res.includes(root)) return false;
  const folder = await nodeFolder(uid, target.boardId!);
  await call(`${API}/files/${encodeURIComponent(fileId)}?addParents=${encodeURIComponent(folder)}&removeParents=${encodeURIComponent(root)}&fields=id`, { method: 'PATCH' });
  return true;
}
async function fetchParents(fileId: string): Promise<string[] | null> {
  try {
    return ((await (await call(`${API}/files/${encodeURIComponent(fileId)}?fields=parents`)).json()).parents ?? []) as string[];
  } catch (e) {
    if (/Drive error 404/.test((e as Error).message)) return null; // deleted in Drive
    throw e;
  }
}

export async function downloadFromDrive(fileId: string): Promise<Blob> {
  const res = await call(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.blob();
}

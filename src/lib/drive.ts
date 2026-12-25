import { clearDriveToken, getDriveToken } from './firebase';
import { getMeta, setMeta } from './db';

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

/** The top "Inkspace Files" folder. */
async function rootFolder(uid: string): Promise<string> {
  const key = 'driveFolder:' + uid;
  const cached = await getMeta<string>(key);
  if (cached) return cached;
  const query = encodeURIComponent(`name='Inkspace Files' and mimeType='${FOLDER}' and trashed=false`);
  const found = await (await call(`${API}/files?q=${query}&fields=files(id,appProperties)&spaces=drive`)).json();
  // skip a board's own folder that happens to be called "Inkspace Files"
  let id = (found.files as { id: string; appProperties?: Record<string, string> }[] | undefined)?.find((f) => !f.appProperties?.inkspaceBoardId)?.id;
  if (!id) id = (await (await call(`${API}/files?fields=id`, json({ name: 'Inkspace Files', mimeType: FOLDER }))).json()).id as string;
  await setMeta(key, id);
  return id;
}

/** A board's own folder name: its name, made safe for Drive and shown the same on every device. */
export function boardFolderName(name: string | undefined) {
  return (name ?? '').replace(/[\u0000-\u001f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled board';
}

/**
 * "Inkspace Files/<board name>": one folder per board, found again by the board's id (stored on the folder),
 * so it is reused on every device and follows the board when it is renamed.
 */
async function boardFolder(uid: string, boardId: string, boardName: string | undefined): Promise<string> {
  const key = `driveBoardFolder:${uid}:${boardId}`;
  const name = boardFolderName(boardName);
  const cached = await getMeta<{ id: string; name: string }>(key);
  if (cached) {
    if (cached.name !== name) await renameFolder(key, cached.id, name);
    return cached.id;
  }
  const parent = await rootFolder(uid);
  const query = encodeURIComponent(`mimeType='${FOLDER}' and appProperties has { key='inkspaceBoardId' and value='${q(boardId)}' } and trashed=false`);
  const found = await (await call(`${API}/files?q=${query}&fields=files(id,name)&spaces=drive`)).json();
  const hit = found.files?.[0] as { id: string; name: string } | undefined;
  if (hit) {
    await setMeta(key, hit);
    if (hit.name !== name) await renameFolder(key, hit.id, name);
    return hit.id;
  }
  const id = (await (await call(`${API}/files?fields=id`, json({ name, mimeType: FOLDER, parents: [parent], appProperties: { inkspaceBoardId: boardId } }))).json()).id as string;
  await setMeta(key, { id, name });
  return id;
}

async function renameFolder(key: string, id: string, name: string) {
  await call(`${API}/files/${encodeURIComponent(id)}?fields=id`, { ...json({ name }), method: 'PATCH' });
  await setMeta(key, { id, name });
}

/** Keep a board's Drive folder named like the board (after a rename). Only touches folders that already exist. */
export async function renameBoardFolder(uid: string, boardId: string, boardName: string | undefined) {
  const key = `driveBoardFolder:${uid}:${boardId}`;
  const cached = await getMeta<{ id: string; name: string }>(key);
  const name = boardFolderName(boardName);
  if (cached && cached.name !== name) await renameFolder(key, cached.id, name);
}

/** Where a file goes: its board's folder, or the top folder when it isn't on any board. */
export interface DriveTarget {
  boardId?: string;
  boardName?: string;
}
const targetFolder = (uid: string, t?: DriveTarget) => (t?.boardId ? boardFolder(uid, t.boardId, t.boardName) : rootFolder(uid));

/** A cached folder may have been deleted in Drive meanwhile: forget it and try once more. */
async function withFolder<T>(uid: string, t: DriveTarget | undefined, run: (folder: string) => Promise<T>): Promise<T> {
  try {
    return await run(await targetFolder(uid, t));
  } catch (e) {
    if (!/Drive error 404/.test((e as Error).message)) throw e;
    await setMeta('driveFolder:' + uid, undefined);
    if (t?.boardId) await setMeta(`driveBoardFolder:${uid}:${t.boardId}`, undefined);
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
export async function moveIntoBoardFolder(uid: string, fileId: string, target: DriveTarget) {
  const root = await rootFolder(uid);
  const res = await fetchParents(fileId);
  if (!res || !res.includes(root)) return false;
  const folder = await boardFolder(uid, target.boardId!, target.boardName);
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

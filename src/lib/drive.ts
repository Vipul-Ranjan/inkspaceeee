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

async function folderId(uid: string): Promise<string> {
  const key = 'driveFolder:' + uid;
  const cached = await getMeta<string>(key);
  if (cached) return cached;
  const q = encodeURIComponent("name='Inkspace Files' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  const found = await (await call(`${API}/files?q=${q}&fields=files(id)&spaces=drive`)).json();
  let id: string | undefined = found.files?.[0]?.id;
  if (!id) {
    const res = await call(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Inkspace Files', mimeType: 'application/vnd.google-apps.folder' }),
    });
    id = (await res.json()).id as string;
  }
  await setMeta(key, id);
  return id;
}

/**
 * Upload a user file (original PDF or inserted image). Files are private to your Drive – no sharing permissions
 * are ever created. If a file with the same content fingerprint already exists in the Inkspace folder it is reused.
 */
export async function uploadToDrive(uid: string, blob: Blob, name: string, assetId: string, sha?: string): Promise<string> {
  const parent = await folderId(uid);
  if (sha) {
    const q = encodeURIComponent(`appProperties has { key='inkspaceSha256' and value='${sha}' } and trashed=false`);
    const found = await (await call(`${API}/files?q=${q}&fields=files(id)&spaces=drive`)).json();
    if (found.files?.[0]?.id) return found.files[0].id as string;
  }
  const props: Record<string, string> = { inkspaceAssetId: assetId };
  if (sha) props.inkspaceSha256 = sha;
  const meta = { name, parents: [parent], appProperties: props };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob);
  const res = await call(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', body: form });
  return (await res.json()).id;
}

/** Explicit "Save a copy to Google Drive" of an exported PDF. Only ever called from a button press. */
export async function uploadExportToDrive(uid: string, blob: Blob, name: string): Promise<string> {
  const parent = await folderId(uid);
  const meta = { name, parents: [parent], appProperties: { inkspaceExport: '1' } };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob);
  const res = await call(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', body: form });
  return (await res.json()).id;
}

export async function downloadFromDrive(fileId: string): Promise<Blob> {
  const res = await call(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.blob();
}

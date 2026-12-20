import { useEffect, useState } from 'react';
import { getAsset, getAssetBySha, putAsset } from './db';
import { uid } from './geometry';
import type { AssetRecord } from '../types';
import { notifyLocalChange } from './syncBus';

const imgCache = new Map<string, Promise<HTMLImageElement>>();
const ready = new Map<string, HTMLImageElement>();

/** Set by the sync engine: downloads an asset that exists in the cloud but not on this device. */
let remoteFetcher: ((id: string) => Promise<AssetRecord | undefined>) | null = null;
export const setRemoteAssetFetcher = (f: typeof remoteFetcher) => {
  remoteFetcher = f;
};

/** Set by the sync engine: finds a file with this fingerprint that's already in the cloud (any device). */
let remoteBySha: ((sha: string) => Promise<{ id: string; driveFileId: string } | undefined>) | null = null;
export const setRemoteShaLookup = (f: typeof remoteBySha) => {
  remoteBySha = f;
};

export async function sha256(blob: Blob) {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Store a user file (PDF or image). With `dedupe`, a file whose exact bytes were imported before –
 * on this device or on any synced device – is reused instead of being stored and uploaded again.
 */
export async function createAsset(blob: Blob, name?: string, opts: { dedupe?: boolean } = {}): Promise<AssetRecord & { reused?: boolean }> {
  const sha = await sha256(blob).catch(() => undefined);
  if (opts.dedupe && sha) {
    const local = await getAssetBySha(sha).catch(() => undefined);
    if (local) return { ...local, reused: true };
    const remote = await remoteBySha?.(sha).catch(() => undefined);
    if (remote) {
      // already uploaded from another device: keep the bytes locally, nothing to upload
      const rec: AssetRecord = { id: remote.id, mime: blob.type || 'application/octet-stream', blob, name, size: blob.size, createdAt: Date.now(), driveFileId: remote.driveFileId, sha256: sha };
      await putAsset(rec, false);
      return { ...rec, reused: true };
    }
  }
  const rec: AssetRecord = { id: uid(), mime: blob.type || 'application/octet-stream', blob, name, size: blob.size, createdAt: Date.now(), sha256: sha };
  await putAsset(rec);
  notifyLocalChange();
  return rec;
}

export async function loadAssetBlob(id: string): Promise<Blob | undefined> {
  let a = await getAsset(id);
  if (!a && remoteFetcher) {
    a = await remoteFetcher(id);
    if (a) await putAsset(a, false);
  }
  return a?.blob;
}

export function loadImage(id: string): Promise<HTMLImageElement> {
  let p = imgCache.get(id);
  if (!p) {
    p = (async () => {
      const blob = await loadAssetBlob(id);
      if (!blob) throw new Error('Asset not available offline: ' + id);
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.src = url;
      await img.decode();
      ready.set(id, img);
      return img;
    })();
    p.catch(() => imgCache.delete(id));
    imgCache.set(id, p);
    // keep memory bounded on big boards: forget the oldest decoded images (they reload on demand)
    while (imgCache.size > 80) {
      const oldest = imgCache.keys().next().value as string;
      imgCache.delete(oldest);
      ready.delete(oldest);
    }
  }
  return p;
}

export function useAssetImage(id: string): { img: HTMLImageElement | null; error: boolean } {
  const [img, setImg] = useState<HTMLImageElement | null>(() => ready.get(id) ?? null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (ready.get(id)) return setImg(ready.get(id)!);
    let alive = true;
    loadImage(id)
      .then((i) => alive && setImg(i))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [id]);
  return { img, error };
}

export function readImageSize(blob: Blob): Promise<{ w: number; h: number }> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const i = new Image();
    i.onload = () => {
      res({ w: i.naturalWidth, h: i.naturalHeight });
      URL.revokeObjectURL(url);
    };
    i.onerror = rej;
    i.src = url;
  });
}

/** Downscale very large images (phone photos) so boards stay fast and within storage limits. */
export async function normalizeImage(file: Blob, maxSide = 2400): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml' || file.type === 'image/gif') return file;
  const { w, h } = await readImageSize(file);
  if (Math.max(w, h) <= maxSide && file.size < 1.5e6) return file;
  const s = Math.min(1, maxSide / Math.max(w, h));
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return new Promise((res) => c.toBlob((b) => res(b ?? file), type, 0.9));
}

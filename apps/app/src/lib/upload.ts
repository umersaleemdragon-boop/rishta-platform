import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { supabase } from './supabase';

export type Picked = { uri: string; type: string; ext: string };

const MAX_BYTES = 5 * 1024 * 1024;
const OK_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export async function pickImage(opts?: { camera?: boolean; front?: boolean }): Promise<Picked | null> {
  // On the web the camera option opens the phone's camera directly (front camera for selfies).
  const res = opts?.camera
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, ...(opts.front ? { cameraType: ImagePicker.CameraType.front } : {}) })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  const type = a.mimeType ?? 'image/jpeg';
  return { uri: a.uri, type, ext: (type.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg') };
}

// Web: redraw the picture at most `max` px on its longest side and save it as JPEG.
// A 4 MB phone photo becomes ~150-300 KB, so uploads are faster and every later
// view uses far less data. Returns null if the browser can't read the picture
// (e.g. HEIC on Chrome); the caller then falls back to the original file.
async function shrink(blob: Blob, max: number, quality: number): Promise<Blob | null> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return null;
  const src = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new window.Image();
      i.onload = () => ok(i); i.onerror = () => fail(new Error('decode'));
      i.src = src;
    });
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    if (!w0 || !h0) return null;
    const k = Math.min(1, max / Math.max(w0, h0));
    const w = Math.round(w0 * k), h = Math.round(h0 * k);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // transparent PNGs -> white, not black
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob | null>((ok) => c.toBlob((b) => ok(b), 'image/jpeg', quality));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(src);
  }
}

type Prepared = { body: Blob | ArrayBuffer; type: string; ext: string; thumb: Blob | null };

// Shrinks the picked picture (web), checks size and type. `max` is the longest
// side in px; CNIC pictures keep more detail so the text stays readable.
export async function prepareImage(img: Picked, opts: { max: number; thumb?: boolean }): Promise<Prepared> {
  const blob = await (await fetch(img.uri)).blob();
  const small = await shrink(blob, opts.max, 0.82);
  if (small && small.size < blob.size) {
    const thumb = opts.thumb ? await shrink(blob, 320, 0.78) : null;
    return { body: small, type: 'image/jpeg', ext: 'jpg', thumb };
  }
  const type = (blob.type || img.type || '').toLowerCase();
  if (!OK_TYPES.includes(type)) throw new Error('image_type_not_supported');
  if (blob.size > MAX_BYTES) throw new Error('image_too_large');
  const thumb = opts.thumb && small ? await shrink(blob, 320, 0.78) : null;
  return { body: blob, type, ext: type === 'image/jpeg' ? 'jpg' : type.split('/')[1], thumb };
}

// Storage path of a photo's small copy (made at upload; older photos have none).
export const thumbPath = (path: string) => path.replace(/\.[a-z0-9]+$/i, '.t.jpg');

// Uploads to a PRIVATE bucket at "<profileId>/<random>.<ext>" (the folder is what
// storage security rules check). Profile photos also get a 320 px "<random>.t.jpg"
// copy for cards and lists. Returns the storage path of the main picture.
export async function uploadImage(bucket: 'profile-photos' | 'verification-docs', profileId: string, img: Picked) {
  const photo = bucket === 'profile-photos';
  const p = await prepareImage(img, { max: photo ? 1600 : 2000, thumb: photo });
  const path = `${profileId}/${randomUUID()}.${p.ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, p.body, { contentType: p.type });
  if (error) throw error;
  if (p.thumb) {
    // Best effort: if this fails the full picture is used everywhere.
    await supabase.storage.from(bucket).upload(thumbPath(path), p.thumb, { contentType: 'image/jpeg' }).catch(() => null);
  }
  return path;
}

export type PhotoUrl = { id: string; url: string; is_primary: boolean; status: string };

// Signed links from the photo-urls Edge Function (permission checked server-side).
// They last an hour, so the browser can keep each picture instead of downloading
// it again on every screen. `thumb` asks for the small copy (cards, lists).
const urlCache = new Map<string, { at: number; list: PhotoUrl[] }>();
const URL_TTL = 50 * 60 * 1000;

export async function fetchPhotoUrls(owner: string, viewer?: string | null, opts?: { thumb?: boolean; fresh?: boolean }): Promise<PhotoUrl[]> {
  const key = `${owner}:${viewer ?? ''}:${opts?.thumb ? 't' : 'f'}`;
  const hit = urlCache.get(key);
  if (!opts?.fresh && hit && Date.now() - hit.at < URL_TTL) return hit.list;
  const { data, error } = await supabase.functions.invoke('photo-urls', { body: { owner, viewer: viewer ?? null, thumb: !!opts?.thumb } });
  if (error) throw error;
  const list = ((data as { photos?: PhotoUrl[] })?.photos ?? []);
  urlCache.set(key, { at: Date.now(), list });
  return list;
}

// Forget cached links for a profile (after adding, removing or approving photos).
export function forgetPhotoUrls(owner: string) {
  for (const k of urlCache.keys()) if (k.startsWith(`${owner}:`)) urlCache.delete(k);
}

// Display pictures for cards: requests made in the same moment (a page of cards)
// are sent together as one call, and results are kept for 50 minutes.
const displayCache = new Map<string, { at: number; url: string | null }>();
let pending: { owner: string; viewer: string; done: (u: string | null) => void; fail: (e: unknown) => void }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  const batch = pending; pending = [];
  const byViewer = new Map<string, typeof batch>();
  for (const r of batch) byViewer.set(r.viewer, [...(byViewer.get(r.viewer) ?? []), r]);
  for (const [viewer, reqs] of byViewer) {
    for (let i = 0; i < reqs.length; i += 30) {
      const chunk = reqs.slice(i, i + 30);
      supabase.functions.invoke('photo-urls', { body: { owners: chunk.map((r) => r.owner), viewer } })
        .then(({ data, error }) => {
          if (error) throw error;
          const display = (data as { display?: Record<string, string | null> })?.display ?? {};
          for (const r of chunk) {
            const u = display[r.owner] ?? null;
            displayCache.set(`${r.owner}:${viewer}`, { at: Date.now(), url: u });
            r.done(u);
          }
        })
        .catch((e) => chunk.forEach((r) => r.fail(e)));
    }
  }
}

export function cachedDisplayUrl(owner: string, viewer: string): string | null | undefined {
  const hit = displayCache.get(`${owner}:${viewer}`);
  return hit && Date.now() - hit.at < URL_TTL ? hit.url : undefined;
}

export function fetchDisplayUrl(owner: string, viewer: string): Promise<string | null> {
  const hit = cachedDisplayUrl(owner, viewer);
  if (hit !== undefined) return Promise.resolve(hit);
  return new Promise((done, fail) => {
    pending.push({ owner, viewer, done, fail });
    if (!timer) timer = setTimeout(flush, 30);
  });
}

// The asset registry: content hash -> blob and lazy object URL, so equal files
// are stored once. holdFile() takes a file before it is read, under a stand-in
// id that never leaves the session (realIds).

import { sha256 } from '../crypto.ts';
import { extOf } from '../util.ts';
import { fromMemory, isInMemory } from '../bytes.ts';

// `url` is null until assetURL() mints it, and null again after pagehide revokes it.
export type Asset = {
  blob: Blob,
  url: string | null,
  mime: string,
  ext: string,
  size: number,
  name: string,
  /** The dropped file itself, on the disk. `blob` holds its bytes until the
   *  board is saved (letGo()): the file can be deleted or changed at any time. */
  disk?: Blob,
};

type AssetMeta = Partial<Pick<Asset, 'mime' | 'ext' | 'name' | 'disk'>>;

const store = new Map<string, Asset>();

// Accepts null/undefined so callers can pass item.asset?.hash directly.
export function getAsset(hash: string | null | undefined) {
  // SAFETY: the Map holds only string keys, so null or undefined misses, the result wanted.
  return store.get(real(hash as string));
}
export function allAssets() { return store; }

// Total bytes in memory (pre-deflate) and file count.
export function assetBytes() {
  let bytes = 0;
  for (const a of store.values()) bytes += a.size;
  return { bytes, count: store.size };
}

// Object URL for an asset, created on first call and reused after.
export function assetURL(hash: string): string | null {
  const a = getAsset(hash);
  if (!a) return null;
  // Off the disk while it can be: a URL keeps its bytes in memory for good.
  if (!a.url) a.url = URL.createObjectURL(a.disk ?? a.blob);
  return a.url;
}

/** assetURL() for a hash read off a board, which may be anything. */
export const urlOf = (hash: unknown): string | null => (typeof hash === 'string' ? assetURL(hash) : null);

// For a file that came with no type: out of a ZIP, or from the desktop shell.
const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  ogv: 'video/ogg', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/opus',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  xml: 'application/xml', html: 'text/html', css: 'text/css', js: 'text/javascript',
  pdf: 'application/pdf', zip: 'application/zip',
};

export function mimeFor(ext: string) {
  return MIME_BY_EXT[(ext || '').toLowerCase()] || '';
}

/** The file with a type, without which no small, cropped or cut-out copy is made
 *  of a picture. slice() relabels it without copying bytes. */
const typed = (file: File): Blob => {
  const mime = file.type || mimeFor(extOf(file.name));
  return mime === file.type ? file : file.slice(0, file.size, mime);
};

// Register a blob under a known hash (used by .mbrd unpack).
export function putAsset(id: string, blob: Blob, meta: AssetMeta = {}): Asset {
  // A clipboard may still name the stand-in a file was held under.
  const hash = real(id);
  const existing = store.get(hash);
  if (existing) return existing;
  const entry: Asset = {
    blob,
    url: null,
    mime: meta.mime || blob.type || 'application/octet-stream',
    ext: meta.ext || '',
    size: blob.size,
    name: meta.name || '',
  };
  if (meta.disk) entry.disk = meta.disk;
  store.set(hash, entry);
  return entry;
}

// ---------------------------------------------------------------------------
// Held files: a card can land before its file is read (import/fill.ts), under a
// hash-shaped stand-in no digest starts with. It answers all session (undo and
// copies name it); realIds() keeps it out of anything written.
// ---------------------------------------------------------------------------

const HELD = '0'.repeat(24);
const HELD_ID = new RegExp(HELD + '[0-9a-f]{40}', 'g');
/** Held and not read yet, each with the small picture to show meanwhile. */
const held = new Map<string, { preview: string | null }>();
/** Stand-in -> the content id it turned out to be. */
const known = new Map<string, string>();
const onSettled: (() => void)[] = [];

const real = (id: string) => (known.size ? known.get(id) ?? id : id);

/** Take a file in unread. Every call must be answered by one settleFile(). */
export function holdFile(file: File, preview: Blob | null = null): string {
  const id = HELD + Array.from(crypto.getRandomValues(new Uint8Array(20)), b => b.toString(16).padStart(2, '0')).join('');
  held.set(id, { preview: preview && URL.createObjectURL(preview) });
  putAsset(id, typed(file), { ext: extOf(file.name), name: file.name });
  return id;
}

/** The file has been read: `hash` is its content id, or null when it would not be. */
export function settleFile(id: string, hash: string | null): void {
  const was = held.get(id);
  if (!was) return;
  held.delete(id);
  // After the cards have been redrawn from the file's own copies.
  if (was.preview) setTimeout(URL.revokeObjectURL, 1000, was.preview);
  const entry = store.get(id);
  store.delete(id);
  if (hash) {
    known.set(id, hash);
    if (entry && !store.has(hash)) store.set(hash, entry);
  }
  if (held.size) return;
  for (const done of onSettled.splice(0)) done();
}

/** The small picture of a file still being read ('' when it has none), or null once it has been. */
export function heldPreview(hash: unknown): string | null {
  const wait = typeof hash === 'string' ? held.get(hash) : undefined;
  return wait ? wait.preview ?? '' : null;
}

/** Whether any file on the board is still being read. */
export const holding = () => held.size > 0;

/** Resolves once every held file has been read. */
export const settled = (): Promise<void> =>
  (held.size ? new Promise(done => { onSettled.push(done); }) : Promise.resolve());

/** Stand-ins replaced by content ids, awaiting files still being read. All that
 *  leaves the session goes through here, or the next open calls it damaged. */
export async function realIds<T>(data: T): Promise<T> {
  if (!held.size && !known.size) return data;
  const text = JSON.stringify(data);
  if (!text.includes(HELD)) return data;
  await settled();
  // SAFETY: the same document, with some of its strings replaced.
  return JSON.parse(text.replace(HELD_ID, real)) as T;
}

/** The file itself, in place of a smaller copy that stood for it (live/guest.ts). */
export function putWhole(hash: string, blob: Blob, meta: AssetMeta): Asset {
  const a = store.get(hash);
  if (!a) return putAsset(hash, blob, meta);
  keepAs(a, blob);
  a.size = blob.size;
  a.mime = meta.mime || blob.type || a.mime;
  return a;
}

// Hash a File/Blob and register it. Same bytes -> same hash.
export async function addFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const hash = await sha256(buf);
  const had = store.get(hash);
  // One read off the disk again may be a file that has gone, and this is it back.
  if (had && had.blob !== had.disk) return hash;
  const disk = typed(file);
  if (isInMemory(file)) {
    if (had) keepAs(had, disk);
    else putAsset(hash, disk, { ext: extOf(file.name), name: file.name });
    return hash;
  }
  const blob = await copyOf(buf, disk.type) ?? disk;
  const entry = had ?? putAsset(hash, blob, { ext: extOf(file.name), name: file.name });
  if (had) keepAs(had, blob);
  entry.disk = disk;
  return hash;
}

/** The bytes as a Blob of their own, or null when the browser has no room for them. */
async function copyOf(buf: ArrayBuffer, type: string): Promise<Blob | null> {
  try {
    const copy = new Blob([buf], { type });
    // One that found no room is made all the same, and fails when it is read.
    await copy.slice(0, 1).arrayBuffer();
    return copy;
  } catch {
    return null;
  }
}

/** The board is saved, so what a drop holds in memory goes. `stored` is the copy
 *  to read instead; without one it is the file again, and mendAssets() answers
 *  for its being gone. */
export function letGo(hash: string, stored?: Blob) {
  const a = store.get(hash);
  if (!a?.disk) return;
  if (stored) keepAs(a, stored);
  else a.blob = a.disk;
}

/** A card already drawn keeps its URL; the next one asks for another. */
function keepAs(a: Asset, blob: Blob) {
  a.blob = blob;
  a.url = null;
  delete a.disk;
}

/** Bytes out of the board's own file, by hash. Injected by storage.ts; the web
 *  has none and needs none, since its store is what letGo() is given. */
let fromFile: (() => Promise<Map<string, Asset> | null>) | null = null;
export function setMender(fn: typeof fromFile) { fromFile = fn; }

/** Dropped files that have gone since the save, read back from the board's file.
 *  True when any was. */
export async function mendAssets(): Promise<boolean> {
  if (!fromFile) return false;
  const lost: [string, Asset][] = [];
  await Promise.all([...store].map(async entry => {
    const { blob, disk } = entry[1];
    if (blob === disk) await blob.slice(0, 1).arrayBuffer().catch(() => { lost.push(entry); });
  }));
  if (!lost.length) return false;
  const kept = await fromFile().catch(() => null);
  let found = false;
  for (const [hash, a] of lost) {
    const blob = kept?.get(hash)?.blob;
    if (!blob) continue;
    // Copied out: a slice would keep the whole board file in memory.
    keepAs(a, new Blob([await blob.arrayBuffer()], { type: a.blob.type }));
    found = true;
  }
  return found;
}

// Wrap a derived picture blob as a correctly-typed File.
// The MIME must match the actual encoding or blob-URL <img> will not render
// (Safari never encodes WebP, so it hands back PNG with no type).
export function derivedFile(blob: Blob, stem: string): File {
  const type = /^image\/[a-z0-9.+-]+$/i.test(blob.type) ? blob.type.toLowerCase() : 'image/webp';
  return fromMemory(new File([blob], `${stem}.${type.slice('image/'.length)}`, { type }));
}

// Read an asset as text (used by the text renderer).
export async function readText(hash: string, limit = 20000): Promise<string> {
  const a = store.get(hash);
  if (!a) return '';
  const slice = a.blob.size > limit ? a.blob.slice(0, limit) : a.blob;
  return slice.text();
}

// Drop everything and revoke all object URLs (board close/open).
export function clearAssets() {
  for (const a of store.values()) if (a.url) URL.revokeObjectURL(a.url);
  store.clear();
}

// Deleted items keep their assets for undo; clearAssets() frees them on board close.

// Remove specific assets (bin empty). Returns hash -> size for the tombstone.
// Called via main.ts injection because storage/ cannot be imported from the base layer.
export function forgetAssets(hashes: Iterable<string>): Map<string, number> {
  const freed = new Map<string, number>();
  for (const hash of hashes) {
    const a = store.get(hash);
    if (!a) continue;
    // Revoke before delete or the URL outlives its only reference.
    if (a.url) URL.revokeObjectURL(a.url);
    freed.set(hash, a.size);
    store.delete(hash);
  }
  return freed;
}

// Revoke object URLs on real pagehide (not bfcache).
// Skips persisted hides: revoking into bfcache breaks every <img> on restore.
// Registered from main.ts to keep this module loadable outside a browser.
export function initAssets() {
  addEventListener('pagehide', event => {
    if (event.persisted) return;
    for (const a of store.values()) {
      if (!a.url) continue;
      URL.revokeObjectURL(a.url);
      a.url = null;
    }
  });
}

// The .mbrd container: one ZIP of manifest.json, board.json, timeline/,
// content-addressed assets/, notes/, waveforms/ and a picture for board lists.
// Items reference bytes as `asset: { hash, embedded: true }`.

import { appendZip, lanes, layoutFromTail, readZip, readZipBlob, readZipEntry, writeZip, writeZipLayout } from './zip.ts';
import type { ZipEntry, ZipLayout } from './zip.ts';
import { getAsset, mendAssets, mimeFor, putAsset, realIds } from './assets.ts';
import type { Asset } from './assets.ts';
import { fromBase64, toBase64 } from '../bytes.ts';
import { sha256 } from '../crypto.ts';
// Aliased — this module has its own fileKey() and nameOf().
import { withLift, fileKey as consentKey, nameOf as blobName } from '../consent.ts';
import { cardlessHashes, isHash, isRecord, itemHashes, wallpaperHashes } from '../util.ts';
// Read from stored document, not live ledger — must match what the file carries.
import { timelineHashes } from '../timeline.ts';
import { VERSION } from '../version.js';
// Pure functions of the format's Markdown flavour — needed for sidecar reconciliation.
import { parseNoteText, flattenNoteRich } from '../canvas/note-model.ts';
import type { Item, TrashEntry, FontSpec } from '../board-model.ts';
import { docItems, MAX_CHILD_BOARDS } from '../board-tree.ts';

const FORMAT = 'mbrd';
const FORMAT_VERSION = 1;
export const MIME = 'application/vnd.mbrd+zip';

/** An unsupported `requires` entry makes a reader refuse rather than drop it
 *  (`version` refuses nothing). A file names only what it uses. `boards`: child
 *  boards under boards/<id>/, which a reader without it would lose on save. */
const SUPPORTED_FEATURES: ReadonlySet<string> = new Set<string>(['boards']);

/** Where each board inside the board lives, by id. Flat: a grandchild is
 *  `boards/<id>/` too, so a path never grows with the depth. */
const BOARDS_DIR = 'boards/';
const CHILD_DOC = /^boards\/([A-Za-z0-9_-]{1,64})\/board\.json$/;

const ASSETS_DIR = 'assets/';

// Hash shape (util.ts/isHash) enforced in both directions: it is interpolated
// into ZIP paths, so a malformed id like `../escape` would be a path traversal.
// Also load-bearing for dedup, waveform sidecars, and the autosave sweep.

/** Extensions we will put in a path. Long enough for `jpeg`, `webm`, `tiff`. */
const ASSET_EXT = /^[a-z0-9]{1,12}$/;

/** Ids safe in a filename. uid() always produces one; anything else loses its
 *  readable .md sidecar rather than naming a file. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

// ---------------------------------------------------------------------------
// Out, serializeBoard() guarantees real Items. In, anyone can edit the ZIP:
// fields are `unknown`, narrowed at use; hashes and bytes are checked strictly.
// ---------------------------------------------------------------------------

/** The board as serializeBoard() hands it over, of which the packer reads four. */
export type PackedBoard = {
  title?: string;
  items: Item[];
  trash?: TrashEntry[];
  settings?: { fonts?: FontSpec[] };
  /** The board's own wallpaper picture (ui/wallpaper.ts), on no item. `unknown`
   *  for the timeline's reason: only the hashes are asked of it, by wallpaperHashes(). */
  wallpaper?: unknown;
  /** The step ledger; only timelineHashes() reads its shape. */
  timeline?: unknown;
  /** The boards inside this one, by id, each in this same shape plus its own
   *  picture as a data URL. Only ever on the top board. */
  boards?: Record<string, unknown>;
};

/** A board inside the board, as the packer takes it. */
type PackedChild = PackedBoard & { thumb?: string | null };

/** The children worth writing: an id that can name a directory, a document
 *  with a list of items, and no more than MAX_CHILD_BOARDS of them. */
function childrenOf(boardData: PackedBoard): [string, PackedChild][] {
  if (!isRecord(boardData.boards)) return [];
  const out: [string, PackedChild][] = [];
  for (const [id, doc] of Object.entries(boardData.boards)) {
    if (!SAFE_ID.test(id) || !isRecord(doc) || !Array.isArray(doc.items)) continue;
    // SAFETY: a child is serializeLevel()'s document, as the top board is, or
    // a cloud copy of one - the same shape packBoard() has always trusted the
    // top's to be. The two checks above are what the loops below lean on.
    out.push([id, doc as PackedChild]);
    if (out.length >= MAX_CHILD_BOARDS) break;
  }
  return out;
}

/** One item out of a file, before anything has held it to a shape. */
type FileItem = Record<string, unknown>;

/** A board out of a file. `items` and `trash` are typed as arrays so a file
 *  whose lists are not lists throws instead of opening empty. */
type FileBoard = {
  title?: unknown,
  items?: unknown[],
  trash?: unknown[],
  boards?: Record<string, FileBoard & { thumb?: string | null, timeline?: unknown }>,
};

const enc = new TextEncoder();
const dec = new TextDecoder();
const json = (obj: unknown) => enc.encode(JSON.stringify(obj, null, 2));

/**
 * Every hash a board names at every level: items and bin (through `each`),
 * faces, timeline, wallpaper. Used for what cloud sync uploads and what the web
 * autosave keeps (storage/session.ts); tests/mbrd.test.js holds it to the
 * packer. Unchecked input: a malformed level is skipped, not thrown, and every
 * child counts, or the sweep deletes a picture still named.
 */
export function boardHashes(
  board: unknown, each: (item: Record<string, unknown>) => string[] = itemHashes,
): Set<string> {
  const out = new Set<string>();
  const level = (doc: unknown) => {
    if (!isRecord(doc)) return;
    for (const it of docItems(doc)) for (const h of each(it)) out.add(h);
    for (const hash of cardlessHashes(doc)) out.add(hash);
    // The one class whose purpose is naming what the board no longer has.
    // Null when it has none: left out, it would be asked about the board on screen.
    for (const hash of timelineHashes(doc.timeline ?? null)) out.add(hash);
  };
  level(board);
  if (isRecord(board) && isRecord(board.boards)) for (const doc of Object.values(board.boards)) level(doc);
  return out;
}

/** Every asset hash the board references, for the cloud sync. Malformed hashes
 *  skipped (not thrown) — refusing to sync a whole board over one bad id would
 *  strand it. */
export function boardAssetHashes(boardData: PackedBoard): Set<string> {
  return new Set([...boardHashes(boardData)].filter(isHash));
}

/** Once more when a dropped file it reads has gone and its bytes were got back. */
async function mending<T>(pack: () => Promise<T>): Promise<T> {
  try {
    return await pack();
  } catch (err) {
    if (!(await mendAssets())) throw err;
    return pack();
  }
}

/** A .mbrd of the board and only the assets it still references. */
export const packBoard = (boardData: PackedBoard, opts: PackOptions = {}) => mending(async () => {
  const { entries, manifest, now } = await boardEntries(boardData, opts);
  return { blob: await writeZip(entries, { date: now, mime: MIME }), manifest };
});

/**
 * A save to the board's own file: whole, or with `prior` only the changed tail
 * for the shell to append (appendZip()); `appended` says which. Assets compare
 * by name (it carries the hash), the rest by checksum. Written whole once more
 * than half would be dead.
 */
export const packBoardFile = (
  boardData: PackedBoard, { prior = null, ...opts }: PackOptions & { prior?: ZipLayout | null } = {},
) => mending(async () => {
  const { entries, manifest, now } = await boardEntries(boardData, opts);
  const zip = { date: now, mime: MIME };
  if (prior) {
    const { tail, layout, waste } = await appendZip(heldNames(entries, prior), prior, name => name.startsWith(ASSETS_DIR), zip);
    if (waste * 2 <= layout.size) return { blob: tail, manifest, layout, appended: true };
  }
  const { blob, layout } = await writeZipLayout(entries, zip);
  return { blob, manifest, layout, appended: false };
});

/**
 * Keep the name the file already holds each asset under. The slug in it is not
 * read back, so a rebuilt name can differ, and appendZip() matches by name: the
 * same bytes would be written twice.
 */
function heldNames(entries: ZipEntry[], prior: ZipLayout): ZipEntry[] {
  const held = new Map<string, string>();
  for (const name of prior.records.keys()) {
    const id = assetId(name);
    if (id) held.set(id, name);
  }
  return entries.map(entry => {
    const id = assetId(entry.name);
    const was = id && held.get(id);
    return was && was !== entry.name ? { ...entry, name: was } : entry;
  });
}

/** An asset entry's name taken apart, unchecked. The slug before `--` is for
 *  human readers and is dropped; what follows it is the identity. */
function assetParts(name: string) {
  const file = name.slice(ASSETS_DIR.length);
  const sep = file.lastIndexOf('--');
  const tail = sep >= 0 ? file.slice(sep + 2) : file;
  const dot = tail.lastIndexOf('.');
  return {
    tail,
    hash: dot > 0 ? tail.slice(0, dot) : tail,
    ext: dot > 0 ? tail.slice(dot + 1).toLowerCase() : '',
  };
}

/** An asset entry's identity: its hash and extension, without the slug. Null for anything else. */
function assetId(name: string): string | null {
  if (!name.startsWith(ASSETS_DIR)) return null;
  const { tail, hash } = assetParts(name);
  return isHash(hash) ? tail.toLowerCase() : null;
}

/** `thumb` is the board's picture as a data URL, boardThumb()'s answer. */
type PackOptions = { created?: string | null, allowMissing?: boolean, thumb?: string | null };

/** Every entry a .mbrd of this board holds, in the order they are written. */
async function boardEntries(
  board: PackedBoard,
  { created = null, allowMissing = false, thumb = null }: PackOptions = {},
) {
  const boardData = await realIds(board);
  const now = new Date();
  const children = childrenOf(boardData);
  const manifest = {
    format: FORMAT,
    version: FORMAT_VERSION,
    app: 'mbrd ' + VERSION,
    created: created || now.toISOString(),
    modified: now.toISOString(),
    title: boardData.title || 'Untitled board',
    // Always present (even empty) so every implementer sees it exists, and
    // naming only what this file uses. See SUPPORTED_FEATURES.
    requires: children.length ? ['boards'] : [],
  };

  // Every level of the tree, the top first. Binned items count — without their
  // bytes the bin lists things that can no longer be restored.
  const { boards: _children, ...topData } = boardData;
  const levels: { prefix: string, data: PackedBoard, thumb: string | null }[] = [
    { prefix: '', data: topData, thumb: null },
    ...children.map(([id, { thumb: picture = null, ...data }]) =>
      ({ prefix: `${BOARDS_DIR}${id}/`, data, thumb: picture })),
  ];
  const referenced = levels.flatMap(({ data }) => [
    ...data.items,
    ...(data.trash || []).map(t => t.item),
  ]);

  // Before serialisation — waveform peaks are stripped from board.json when
  // they get their own sidecar file. One waveforms/ for the whole tree, like assets/.
  const waveforms = collectWaveforms(referenced);

  const entries: ZipEntry[] = [
    // First entry, stored, no extra field — MIME at fixed offset (ODF/EPUB
    // convention) so file(1) can identify a .mbrd. Written for other software;
    // this reader trusts manifest.format, not this entry.
    { name: 'mimetype', data: enc.encode(MIME), compress: false },
    { name: 'manifest.json', data: json(manifest), compress: true },
  ];
  for (const { prefix, data } of levels) {
    // The history goes in its own files, so board.json stays the board.
    const ledger = timelineFiles(data.timeline);
    const doc = withoutPeaks(data, waveforms);
    if (ledger) delete doc.timeline;
    entries.push({ name: `${prefix}board.json`, data: json(doc), compress: true });
    if (ledger) {
      entries.push({ name: prefix + TIMELINE_BASE, data: ledger.base, compress: true });
      for (const [name, bytes] of ledger.pieces) entries.push({ name: prefix + name, data: bytes, compress: true });
    }
  }

  // Gather all referenced assets before writing. Fatal on missing: a board
  // with a hole must not claim success.
  const missing = [];
  const seen = new Set();
  // First-reference label captured here — by write time the naming item is
  // out of reach. Fixed order keeps archives reproducible.
  const assets: { hash: string, asset: Asset, label: string }[] = [];
  for (const item of referenced) {
    // An item can reference multiple hashes (own asset + cover).
    for (const hash of itemHashes(item)) {
      if (seen.has(hash)) continue;
      seen.add(hash);
      // This is where the hash becomes a path — must be valid.
      if (!isHash(hash)) {
        throw new Error(
          `"${nameOf(item, String(hash))}" has a malformed content id. ` +
          'Nothing was written - the board is unchanged.'
        );
      }
      const asset = getAsset(hash);
      if (asset) assets.push({ hash, asset, label: assetLabel(item, asset) });
      else missing.push(nameOf(item, hash));
    }
  }

  // Fonts — missing is non-fatal (degrades to fallback stack, same as any
  // machine that never had the face).
  for (const font of levels.flatMap(({ data }) => data.settings?.fonts || [])) {
    if (!isHash(font?.hash) || seen.has(font.hash)) continue;
    seen.add(font.hash);
    const asset = getAsset(font.hash);
    // Family name, not filename (Inter.woff2 on disk is often a long variant name).
    if (asset) assets.push({ hash: font.hash, asset, label: font.family || '' });
  }

  // The board's own wallpaper pictures - missing is non-fatal, as a face is: the
  // built-in pieces stand in for it (ui/wallpaper.ts).
  for (const { data } of levels) {
    for (const hash of wallpaperHashes(data.wallpaper)) {
      if (seen.has(hash)) continue;
      seen.add(hash);
      const asset = getAsset(hash);
      if (asset) assets.push({ hash, asset, label: 'wallpaper' });
    }
  }

  // Timeline assets — a step that deleted a photo is the only thing naming it.
  // Missing is non-fatal: a step can reference bytes the optimiser discarded,
  // and refusing to export the board over a history entry would be backwards.
  for (const hash of levels.flatMap(({ data }) => [...timelineHashes(data.timeline ?? null)])) {
    if (!isHash(hash) || seen.has(hash)) continue;
    seen.add(hash);
    const asset = getAsset(hash);
    // No item to ask — stored filename is all we have.
    if (asset) assets.push({ hash, asset, label: assetLabel(null, asset) });
  }

  // `allowMissing` is for the shelf only: Export refuses, but Open/New/Switch
  // must not be blocked by one lost picture.
  if (missing.length && !allowMissing) {
    const shown = missing.slice(0, 3).join(', ');
    const rest = missing.length > 3 ? ` and ${missing.length - 3} more` : '';
    throw new Error(
      `${missing.length} item${missing.length === 1 ? '' : 's'} ` +
      `${missing.length === 1 ? 'has' : 'have'} no stored data (${shown}${rest}). ` +
      'Nothing was written - the board is unchanged.'
    );
  }

  for (const { hash, asset, label } of assets) {
    const ext = ASSET_EXT.test((asset.ext || '').toLowerCase()) ? '.' + asset.ext.toLowerCase() : '';
    // Slug for human readability when unzipped; hash for the reader.
    const slug = slugify(label);
    entries.push({
      name: `${ASSETS_DIR}${slug ? slug + '--' : ''}${hash}${ext}`,
      // Pass Blob, not bytes — avoids loading every asset into memory at once.
      data: asset.blob,
      // Media is already compressed; deflating it burns time for ~0 bytes.
      compress: shouldCompress(asset.mime, asset.ext),
    });
  }

  // Sticky notes as readable .md sidecars, each in its own board's notes/.
  // Unsafe ids skip the sidecar — board.json always has the text.
  for (const { prefix, data } of levels) {
    for (const item of [...data.items, ...(data.trash || []).map(t => t.item)]) {
      if (item.type !== 'note' || !SAFE_ID.test(item.id)) continue;
      entries.push({ name: prefix + noteFile(item), data: enc.encode(noteMarkdown(noteTextOf(item))), compress: true });
    }
  }

  // ...and every waveform that has been measured, one per audio file.
  for (const [hash, peaks] of waveforms) {
    entries.push({ name: waveformFile(hash), data: enc.encode(waveformJSON(peaks)), compress: true });
  }

  // Each child's picture of itself, for the card that opens it.
  for (const { prefix, thumb: picture } of levels) {
    const entry = prefix ? thumbnailEntry(picture, prefix) : null;
    if (entry) entries.push(entry);
  }

  // The picture last, so a whole write puts it beside the directory and a list
  // of boards reads it from the file's end (thumbnailFromTail()).
  const picture = thumbnailEntry(thumb);
  if (picture) entries.push(picture);

  return { entries, manifest, now };
}

// ---------------------------------------------------------------------------
// The thumbnail: the board's own picture, for a list of boards to show
// without opening one. Optional, and a reader that ignores it loses nothing.
// ---------------------------------------------------------------------------

/** The name the picture goes under, by its type. */
const THUMB_NAMES: Record<string, string> = {
  'image/webp': 'thumbnail.webp',
  'image/jpeg': 'thumbnail.jpg',
};

/** A 360px picture is tens of KB. Past this it is not one, and is not read. */
const THUMB_MAX = 512 * 1024;

function thumbnailEntry(url: string | null, prefix = ''): ZipEntry | null {
  const m = /^data:(image\/(?:webp|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url || '');
  if (!m) return null;
  const bytes = fromBase64(m[2]);
  if (bytes.length > THUMB_MAX || thumbType(bytes) !== m[1]) return null;
  // Stored: a WebP or a JPEG does not deflate, and a stored entry is what
  // thumbnailFromTail() can lift straight out of the bytes.
  return { name: prefix + THUMB_NAMES[m[1]], data: bytes, compress: false };
}

/** The picture's type from its own first bytes, never from its name: the
 *  answer becomes a data URL, and only these two are let through. */
function thumbType(b: Uint8Array): string | null {
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

/** A picture out of a file as a data URL for an <img>, or null. */
function thumbnailUrl(bytes: Uint8Array): string | null {
  if (bytes.length > THUMB_MAX) return null;
  const type = thumbType(bytes);
  return type ? `data:${type};base64,${toBase64(bytes)}` : null;
}

function thumbnailIn(files: Map<string, Uint8Array>, prefix = ''): string | null {
  for (const name of Object.values(THUMB_NAMES)) {
    const bytes = files.get(prefix + name);
    if (bytes) return thumbnailUrl(bytes);
  }
  return null;
}

/**
 * The picture from a board's last bytes (`tail`, `size` as layoutFromTail()).
 * Returns it, or how many bytes from the end are needed, or null when there is
 * none or the bytes do not add up. Stored entries only.
 */
export function thumbnailFromTail(tail: Uint8Array, size: number): string | number | null {
  const layout = layoutFromTail(tail, size);
  if (layout === null || typeof layout === 'number') return layout;
  for (const name of Object.values(THUMB_NAMES)) {
    const rec = layout.records.get(name);
    if (!rec) continue;
    if (rec.method !== 0 || rec.csize > THUMB_MAX) return null;
    const base = size - tail.length;
    if (rec.offset < base) return size - rec.offset;
    const at = rec.offset - base;
    if (at + 30 > tail.length) return null;
    const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    if (view.getUint32(at, true) !== 0x04034b50) return null;
    const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    if (start + rec.csize > tail.length) return null;
    return thumbnailUrl(tail.subarray(start, start + rec.csize));
  }
  return null;
}

/** The note's text from meta, narrowed once for the three readers below. */
const noteTextOf = (item: Item) => (typeof item.meta?.text === 'string' ? item.meta.text : '');

/** Human label for an item in error messages: name > note text > hash prefix. */
function nameOf(item: Item, hash: string) {
  if (item.name) return item.name;
  if (item.type === 'note') {
    const first = noteTextOf(item).split('\n')[0].trim();
    if (first) return `note "${first.slice(0, 24)}"`;
  }
  return `${item.type || 'item'} ${hash.slice(0, 8)}`;
}

// ---------------------------------------------------------------------------
// Notes as Markdown — each note gets a .md sidecar (readable, greppable).
// Unpack prefers the sidecar over board.json, so hand-edits round-trip.
// ---------------------------------------------------------------------------

const NOTES_DIR = 'notes/';

/** As long as a slug may be, in either directory. Long enough to be a sentence. */
const SLUG_MAX = 48;

/** Lowercase, hyphenated slug for ZIP entry names. Allow-list only (a-z, 0-9,
 *  dash) — the result is interpolated into paths, so no traversal by construction.
 *  Shared by note sidecars and asset names so `--` separator stays unambiguous. */
function slugify(text: string, fallback = '') {
  return (text || '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    // The slice can land mid-run and leave the dash it cut through behind.
    .replace(/-+$/, '') || fallback;
}

/** Label for an asset entry: card name (user's rename wins) > stored filename. */
const assetLabel = (item: Item | null, asset: Asset) => {
  const label = item?.name || asset.name || '';
  const ext = (asset.ext || '').toLowerCase();
  // Drop the extension that the entry will get anyway (avoid `photo-jpg--hash.jpg`).
  // Matched against the asset's own ext, not a pattern — avoids eating "Notes v1.2".
  return ext && label.toLowerCase().endsWith('.' + ext)
    ? label.slice(0, -(ext.length + 1)) : label;
};

function noteFile(item: Item) {
  // `--` separator: slug has single dashes only, uid has one dash.
  const first = noteTextOf(item).split('\n')[0];
  return `${NOTES_DIR}${slugify(first, 'note')}--${item.id}.md`;
}

/** First line as heading, rest as body. Skips `# ` prefix when the line
 *  already has one (rich notes store their own markers). */
function noteMarkdown(text: string) {
  const [title, ...rest] = text.split('\n');
  const head = title.trim();
  const marker = /^#+\s/.test(head) ? '' : '# ';
  const body = rest.join('\n').trim();
  return (head ? marker + head + '\n' : '') + (body ? '\n' + body + '\n' : '');
}

/** Parse an edited note sidecar, tolerantly. The `# ` marker is kept. */
function parseNote(text: string) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const title = (lines.shift() || '').trim();
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return [title, ...lines].join('\n').replace(/\n+$/, '');
}

/** The id a note file was written for, or null if this is not one of ours.
 *  `prefix` is the board's directory, empty for the top board. */
function noteId(name: string, prefix = '') {
  const dir = prefix + NOTES_DIR;
  if (!name.startsWith(dir) || !name.endsWith('.md')) return null;
  const stem = name.slice(dir.length, -'.md'.length);
  const cut = stem.lastIndexOf('--');
  return cut === -1 ? null : stem.slice(cut + 2) || null;
}

// ---------------------------------------------------------------------------
// Waveforms as JSON sidecars, one per audio hash. They outrank board.json,
// whose copy is stripped (withoutPeaks). Unreadable: re-measured, never fatal.
// ---------------------------------------------------------------------------

const WAVES_DIR = 'waveforms/';

/** Collect hash→peaks, one per distinct audio. First valid set wins. */
function collectWaveforms(items: Item[]) {
  const out = new Map<string, number[]>();
  for (const item of items) {
    const hash = item?.asset?.hash;
    if (!hash || out.has(hash)) continue;
    const peaks = item.meta?.peaks;
    if (isReadings(peaks)) out.set(hash, peaks);
  }
  return out;
}

/** board.json without the readings written as sidecars (the same map drives
 *  both). Copies: `meta` is the live object. */
function withoutPeaks(boardData: PackedBoard, waveforms: Map<string, number[]>) {
  const strip = (item: Item) => {
    if (!item?.meta) return item;
    // The same question twice below, asked once: whether this item's bytes are
    // getting a sidecar. An item with no hash at all is not, which is what
    // has(undefined) always answered.
    const hash = item.asset?.hash;
    const sidecar = !!hash && waveforms.has(hash);
    // The optimiser's originals stay in the browser for undo and are not
    // packed, so `was` must not name them in the file. Readings that stay go last,
    // as docFingerprint() signs them.
    const drop = 'was' in item.meta || 'wasCover' in item.meta || 'peaks' in item.meta;
    if (!drop && !sidecar) return item;
    const { peaks, was, wasCover, ...meta } = item.meta;
    // Only the readings that were actually written to a sidecar come out; a
    // board whose audio has no waveform file keeps them inline as before.
    if (!sidecar && item.meta.peaks) meta.peaks = item.meta.peaks;
    return { ...item, meta };
  };
  const out = { ...boardData, items: boardData.items.map(strip) };
  if (boardData.trash) out.trash = boardData.trash.map(t => ({ ...t, item: strip(t.item) }));
  return out;
}

/** A board, and those inside it, not naming the optimiser's originals: for the
 *  cloud, which holds their bytes only while a step names them. */
export function withoutOriginals(data: PackedBoard): PackedBoard {
  const out = withoutPeaks(data, new Map());
  const children = childrenOf(data).map(([id, doc]) => [id, withoutPeaks(doc, new Map())]);
  return children.length ? { ...out, boards: { ...data.boards, ...Object.fromEntries(children) } } : out;
}

const waveformFile = (hash: string) => `${WAVES_DIR}${hash}.json`;

/** The hash a waveform file was written for, or null if this is not one. */
function waveformHash(name: string) {
  if (!name.startsWith(WAVES_DIR) || !name.endsWith('.json')) return null;
  const hash = name.slice(WAVES_DIR.length, -'.json'.length);
  // Content id must be a valid hash, same rule as assets/.
  return isHash(hash) ? hash : null;
}

/** Hand-formatted JSON (16 per row for visual scanning). `res` = count,
 *  so a deleted row is caught on read (header/body disagree → dropped). */
function waveformJSON(peaks: number[]) {
  const rows = [];
  for (let i = 0; i < peaks.length; i += 16) rows.push('    ' + peaks.slice(i, i + 16).join(', '));
  return `{\n  "res": ${peaks.length},\n  "peaks": [\n${rows.join(',\n')}\n  ]\n}\n`;
}

/** ...and back, or null for anything that is not a set of readings. */
function parseWaveform(text: string): number[] | null {
  try {
    const data: unknown = JSON.parse(text);
    // Anything that is not an object answers no readings, which is what
    // `data?.peaks` said before there was a type to say it in.
    if (!isRecord(data)) return null;
    const peaks = data.peaks;
    if (!isReadings(peaks) || data.res !== peaks.length) return null;
    return peaks;
  } catch {
    return null;
  }
}

/** Plausible readings: normalised [0,1] numbers, 2–4096 long. Resolution is
 *  canvas/audio.ts's business; ceiling only prevents absurd hand-edited files. */
function isReadings(v: unknown): v is number[] {
  return Array.isArray(v) && v.length >= 2 && v.length <= 4096
    && v.every(n => typeof n === 'number' && n >= 0 && n <= 1);
}

// ---------------------------------------------------------------------------
// The timeline: timeline/base.json (all but the steps, plus their count) and
// timeline/steps-<k>.jsonl, a step a line, oldest first. These outrank a
// `timeline` in board.json, where older files keep it. Unreadable: no past.
// ---------------------------------------------------------------------------

const TIMELINE_BASE = 'timeline/base.json';
/** The one file the steps were in before the pieces (v0.464 and older). Still read. */
const TIMELINE_STEPS = 'timeline/steps.jsonl';
const TIMELINE_PIECE = /^timeline\/steps-(\d{1,7})\.jsonl$/;

/**
 * Steps per piece, so a save rewrites only the last piece. Piece k counts over
 * the ledger's whole life (`first` is how many were folded away).
 */
const STEPS_PER_PIECE = 500;

/** The ledger as its files - base.json and the pieces - or null when there is none to write. */
function timelineFiles(timeline: unknown) {
  if (!isRecord(timeline) || !Array.isArray(timeline.steps)) return null;
  const { steps, ...head } = timeline;
  const first = Number.isSafeInteger(head.first) && Number(head.first) > 0 ? Number(head.first) : 0;
  const pieces = new Map<string, string[]>();
  steps.forEach((step, i) => {
    const name = `timeline/steps-${Math.floor((first + i) / STEPS_PER_PIECE)}.jsonl`;
    let lines = pieces.get(name);
    if (!lines) pieces.set(name, lines = []);
    lines.push(JSON.stringify(step) + '\n');
  });
  return {
    base: json({ ...head, count: steps.length }),
    pieces: [...pieces].map(([name, lines]) => [name, enc.encode(lines.join(''))] as const),
  };
}

/**
 * Back to what adoptTimeline() reads, or null. A bad line stays as null and a
 * lost tail adds one, so adoptTimeline() marks the history stale.
 */
function readTimelineFiles(files: Map<string, Uint8Array>, prefix = '') {
  const head = files.get(prefix + TIMELINE_BASE);
  if (!head) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(dec.decode(head)); } catch { return null; }
  if (!isRecord(parsed)) return null;
  const { count, ...rest } = parsed;
  const steps: unknown[] = [];
  // The pieces in their order, or the one file an older save wrote. A piece
  // missing from the middle leaves fewer steps than `count`, which is stale.
  const pieces = [...files.keys()]
    .filter(name => name.startsWith(prefix))
    .map(name => [name, TIMELINE_PIECE.exec(name.slice(prefix.length))?.[1]] as const)
    .filter((p): p is readonly [string, string] => p[1] !== undefined)
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map(([name]) => files.get(name));
  const bodies = pieces.length ? pieces : [files.get(prefix + TIMELINE_STEPS)];
  for (const body of bodies) {
    for (const line of body ? dec.decode(body).split('\n') : []) {
      if (!line.trim()) continue;
      try { steps.push(JSON.parse(line)); } catch { steps.push(null); }
    }
  }
  if (typeof count === 'number' && count > steps.length) steps.push(null);
  return { ...rest, steps };
}

// Old `versions/<id>.json` entries (removed in v0.198) are silently skipped —
// they match no loop below, so the board opens without that history.

/** All items (board + bin). Sidecar readers need both — binned items keep
 *  their notes and waveforms until the bin is emptied. */
function* allItems(board: FileBoard): Generator<FileItem> {
  // Readers below need objects; a damaged items array can hold anything.
  for (const item of board.items || []) if (isRecord(item)) yield item;
  for (const t of board.trash || []) if (isRecord(t) && isRecord(t.item)) yield t.item;
}

/** Note sidecars somebody edited outrank board.json. Keyed by item id from the filename, in
 *  the board's own notes/ - `prefix` is its directory, empty for the top. */
function readNotes(board: FileBoard, files: Map<string, Uint8Array>, prefix: string) {
  const notes = new Map<unknown, FileItem>();
  for (const item of allItems(board)) if (item.type === 'note') notes.set(item.id, item);
  for (const [name, bytes] of files) {
    const id = noteId(name, prefix);
    const item = id && notes.get(id);
    if (!item) continue;
    const md = dec.decode(bytes);
    const held = isRecord(item.meta) ? item.meta.text : null;
    // Nobody edited it: board.json has the words exactly, and with their style.
    if (typeof held === 'string' && md === noteMarkdown(held)) continue;
    const text = parseNote(md);
    const meta: Record<string, unknown> = { ...(isRecord(item.meta) ? item.meta : null), text };
    item.meta = meta;
    // Rich blocks that disagree with the sidecar text are re-derived, or the
    // card shows other words than Find matches; its other metadata stays.
    const rich = meta.rich;
    if (isRecord(rich) && flattenNoteRich(rich) !== text) {
      meta.rich = { ...rich, blocks: parseNoteText(text) };
    }
  }
}

/** A label ("1.0.967") or a manifest `app` ("mbrd 1.0.967", up to 1.0 "mbrd
 *  0.740", older "mbrd v0.21") as three numbers, a missing one 0. Null otherwise. */
export function versionParts(label: unknown): [number, number, number] | null {
  const m = typeof label === 'string' ? /^(?:mbrd\s+)?v?(\d{1,6})\.(\d{1,9})(?:\.(\d{1,9}))?$/.exec(label.trim()) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

/** The version a manifest's `app` names, when it is newer than this build's
 *  `ours`; null for the same, older, or unreadable. */
export function newerWriter(app: unknown, ours: string = VERSION): string | null {
  const them = versionParts(app);
  const us = versionParts(ours);
  if (!them || !us) return null;
  const at = them.findIndex((n, i) => n !== us[i]);
  return at >= 0 && them[at] > us[at] ? String(app).trim().replace(/^mbrd\s+v?/, '') : null;
}

/** A manifest is a few hundred bytes. Past this one is not, and is not peeked at. */
const MANIFEST_PEEK = 64 * 1024;

/** The writer's version when newer than this build, from the manifest alone.
 *  Null otherwise, or unreadable (unpackBoard() judges that). */
export async function newerWriterOf(blob: Blob): Promise<string | null> {
  try {
    const bytes = await readZipEntry(blob, 'manifest.json', MANIFEST_PEEK);
    if (!bytes) return null;
    const parsed: unknown = JSON.parse(dec.decode(bytes));
    return isRecord(parsed) ? newerWriter(parsed.app) : null;
  } catch {
    return null;
  }
}

/** The type a stored asset entry is kept as, or null for any other entry. */
function assetType(name: string) {
  if (!name.startsWith(ASSETS_DIR)) return null;
  const dot = name.lastIndexOf('.');
  return dot > name.lastIndexOf('/') ? mimeFor(name.slice(dot + 1)) : '';
}

/** A file past this is verified with nothing else in memory beside it. */
export const VERIFY_ALONE = 16 * 2 ** 20;

/**
 * Read a .mbrd, registering its assets. `owned`: a Blob nothing else can change
 * (read by the shell), whose pictures stay slices of it; never a picked or
 * dropped File. `into`: for a board read in the background, whose assets go
 * there and not into the registry, and which asks nothing: past a ceiling it
 * throws.
 */
export async function unpackBoard(
  blob: Blob, { owned = false, into }: { owned?: boolean, into?: Map<string, Asset> } = {},
) {
  // Read, and if oversized, ask the user and retry with `lift`. Keyed by name
  // + size so a declined board does not re-prompt in the same session.
  const name = blobName(blob, 'This board');
  const read = async (lifted: boolean) => owned
    ? readZipBlob(blob, { lift: lifted, keep: assetType })
    : { files: await readZip(blob, { lift: lifted }), blobs: new Map<string, Blob>() };
  const { files, blobs } = await (into ? read(false) : withLift(read, consentKey(blob), name, 'Open it'));

  // A leading `mimetype` entry names another ZIP format (EPUB, ODF), refused.
  // Without it (older or rezipped boards) the contents decide.
  const [first] = files.keys();
  const mime = files.get('mimetype');
  if (first === 'mimetype' && mime && dec.decode(mime).trim() !== MIME) {
    throw new Error('This is not an mbrd board (its mimetype says it is something else)');
  }
  const boardBytes = files.get('board.json');
  if (!boardBytes) throw new Error('This is not an mbrd board (no board.json inside)');

  // Read manifest one key at a time — non-object is treated as empty.
  let manifest: Record<string, unknown> = {};
  const manifestBytes = files.get('manifest.json');
  if (manifestBytes) {
    try {
      const parsed: unknown = JSON.parse(dec.decode(manifestBytes));
      if (isRecord(parsed)) manifest = parsed;
    } catch { /* keep going */ }
  }
  if (manifest.format && manifest.format !== FORMAT) {
    throw new Error(`Unknown board format "${String(manifest.format)}"`);
  }
  // Number() for loose comparison — hand-written `"2"` still warns.
  if (Number(manifest.version) > FORMAT_VERSION) {
    console.warn('[mbrd] file was written by a newer version; loading anyway');
  }
  // Unsupported features → refuse rather than silently drop data.
  // Non-strings ignored (a number names no feature).
  const required = (Array.isArray(manifest.requires) ? manifest.requires : [])
    .filter((f): f is string => typeof f === 'string' && !SUPPORTED_FEATURES.has(f));
  if (required.length) {
    throw new Error(
      `This board needs ${required.length === 1 ? 'a feature' : 'features'} this ` +
      `version of mbrd does not have (${required.slice(0, 3).join(', ')}). ` +
      'Nothing was opened - update mbrd and try again.'
    );
  }

  // Type-checked: a string or null would otherwise open as a blank board.
  let parsed: unknown;
  try {
    parsed = JSON.parse(dec.decode(boardBytes));
  } catch {
    throw new Error('The board inside this file is not readable (board.json will not parse)');
  }
  if (!isRecord(parsed)) throw new Error('The board inside this file is not a board (board.json is not an object)');
  // SAFETY: isRecord() above. FileBoard types items and trash as unknown[], and allItems()
  // isRecord-filters every element of both.
  const board = parsed as FileBoard;
  if (manifest.title && !board.title) board.title = manifest.title;

  // The timeline's own files outrank board.json, as the sidecars below do.
  const timeline = readTimelineFiles(files);
  if (timeline) parsed.timeline = timeline;
  readNotes(board, files, '');
  // Never from board.json: a `boards` key there is not this format's.
  delete board.boards;

  // The boards inside this one, each read as the top is, from its directory.
  // A child whose board.json will not parse is left out and said so; the board
  // card that names it then shows it missing rather than the file failing.
  const children: NonNullable<FileBoard['boards']> = {};
  let unread = 0;
  let count = 0;
  for (const name of files.keys()) {
    const id = CHILD_DOC.exec(name)?.[1];
    if (!id) continue;
    if (++count > MAX_CHILD_BOARDS) { unread++; continue; }
    const prefix = `${BOARDS_DIR}${id}/`;
    const bytes = files.get(name);
    let doc: unknown = null;
    try { if (bytes) doc = JSON.parse(dec.decode(bytes)); } catch { doc = null; }
    if (!isRecord(doc) || !Array.isArray(doc.items)) { unread++; continue; }
    // SAFETY: isRecord() and Array.isArray() above; every reader below
    // isRecord-filters what it takes out of items and trash, as for the top.
    const child = doc as NonNullable<FileBoard['boards']>[string];
    const history = readTimelineFiles(files, prefix);
    if (history) child.timeline = history;
    readNotes(child, files, prefix);
    child.thumb = thumbnailIn(files, prefix);
    delete child.boards;
    children[id] = child;
  }
  if (unread) console.warn(`[mbrd] ${unread} board${unread === 1 ? '' : 's'} inside this file could not be read`);
  const levels: FileBoard[] = [board, ...Object.values(children)];
  if (Object.keys(children).length) board.boards = children;

  // Waveforms the same, but one file can answer for several cards: the sidecar
  // is named after the audio, and every card holding that audio wants it - on
  // any level, since waveforms/ is shared as assets/ is.
  const waves = new Map<unknown, FileItem[]>();
  for (const item of levels.flatMap(level => [...allItems(level)])) {
    const asset = item.asset;
    const hash = isRecord(asset) ? asset.hash : undefined;
    if (!hash) continue;
    let holders = waves.get(hash);
    if (!holders) waves.set(hash, holders = []);
    holders.push(item);
  }
  for (const [name, bytes] of files) {
    const hash = waveformHash(name);
    const holders = hash && waves.get(hash);
    if (!holders) continue;
    const peaks = parseWaveform(dec.decode(bytes));
    if (!peaks) {
      // Non-fatal — falls back to board.json or re-measuring.
      console.warn('[mbrd] unreadable waveform', name, '- will re-measure');
      continue;
    }
    for (const item of holders) item.meta = { ...(isRecord(item.meta) ? item.meta : null), peaks };
  }

  // Assets last, strictly validated — this is where archive names become
  // trusted identities. Hash must match content (see HASH comment above).
  const assets = new Map<string, { name: string, ext: string, data: Uint8Array | Blob }>();
  const entries: [string, Uint8Array | Blob][] = [...files, ...blobs];
  for (const [name, data] of entries) {
    if (!name.startsWith(ASSETS_DIR)) continue;
    const { hash, ext } = assetParts(name);
    if (!isHash(hash) || (ext && !ASSET_EXT.test(ext))) {
      throw new Error(`Not a readable .mbrd: "${name}" is not a valid asset path`);
    }
    // One hash, one file — duplicates would make the result order-dependent.
    if (assets.has(hash)) {
      throw new Error(`Not a readable .mbrd: content ${hash.slice(0, 8)} is stored twice`);
    }
    assets.set(hash, { name, ext, data });
  }
  // The only check of content addressing (dedup, waveforms and the sweep rely
  // on it). Read a few at a time to keep memory small.
  const verify = async ([hash, { name, ext, data }]: [string, { name: string, ext: string, data: Uint8Array | Blob }]) => {
    const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    if (await sha256(bytes) !== hash) {
      throw new Error(`"${name}" does not contain the data its name claims`);
    }
    // A slice of an owned archive is kept as it is. Bytes are copied out of
    // the archive buffer: subarrays keep the whole ZIP alive.
    const kept = data instanceof Blob ? data : new Blob([bytes.slice()], { type: mimeFor(ext) });
    const mime = mimeFor(ext);
    if (into) into.set(hash, { blob: kept, url: null, mime, ext, size: kept.size, name: '' });
    else putAsset(hash, kept, { ext, mime });
  };
  const sizeOf = (d: Uint8Array | Blob) => (d instanceof Blob ? d.size : d.length);
  const all = [...assets], big = (e: typeof all[number]) => sizeOf(e[1].data) > VERIFY_ALONE;
  await lanes(all.filter(e => !big(e)), 6, verify);
  await lanes(all.filter(big), 1, verify);

  return { manifest, board, thumb: thumbnailIn(files) };
}

/** Cheap sniff so a wrong-extension drop fails with a useful message. A transfer
 *  (transfer.ts) counts: openFile() tells the two apart by what is inside. */
export function looksLikeMbrd(file: File) {
  return /\.mbrd(?:_trnsfr)?$/i.test(file.name) || file.type === MIME;
}

const ALREADY_COMPRESSED = /^(image\/(?!svg|bmp|x-)|video\/|audio\/)|zip|gzip|compressed/i;
const RAW_EXT = new Set(['bmp', 'svg', 'txt', 'md', 'json', 'csv', 'xml', 'html', 'wav', 'tif', 'tiff']);

/** Already-compressed font formats (WOFF/WOFF2 use Brotli/zlib internally).
 *  TTF/OTF deliberately excluded — deflate halves their uncompressed tables. */
const SELF_COMPRESSED_EXT = new Set(['woff', 'woff2']);

function shouldCompress(mime: string, ext: string) {
  const lower = (ext || '').toLowerCase();
  if (RAW_EXT.has(lower)) return true;
  if (SELF_COMPRESSED_EXT.has(lower)) return false;
  if (mime && ALREADY_COMPRESSED.test(mime)) return false;
  return true;
}

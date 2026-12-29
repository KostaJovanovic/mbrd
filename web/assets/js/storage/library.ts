// The board shelf in IndexedDB: each board a packed .mbrd blob, so the asset
// sweep cannot touch it, plus an index and a few snapshots. CRUD only; storage.ts
// orchestrates.

import { idbGet, idbSet, idbDel, idbKeys, idbDelMany } from './idb.ts';
import { acrossTabs, isRecord, serial } from '../util.ts';
import { readZipEntry } from './zip.ts';

const STORE = 'library';
const INDEX_KEY = 'library-index';
const BOARD_DOC_MAX = 256 * 1024 ** 2;

/** One shelf entry. `thumb` is a data URL (goes straight into <img> src). */
export type LibraryEntry = {
  id: string,
  title: string,
  at: number,
  thumb: string | null,
  /** Desktop only. With a path the file on disk *is* the board (no blob stored).
   *  Without one the packed blob is the only copy. Never both — two copies
   *  diverge on first write and there's no way to pick which is right. */
  path?: string,
  /** When that file was written, for a board brought in under an older `at`. */
  written?: number,
};

/** Shelf index, newest first. Stored in kv — the switcher never unpacks a board. */
export async function libraryIndex(): Promise<LibraryEntry[]> {
  const list = await idbGet('kv', INDEX_KEY);
  // SAFETY: writeIndex() in this module is the one writer of this key, and it takes
  // LibraryEntry[]. Array.isArray is the shape check.
  const rows = Array.isArray(list) ? list as LibraryEntry[] : await lostRows();
  return [...rows].sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** The rows of an index that is missing, from the boards themselves: without one
 *  they were on no list, and the next sweep deleted them. Kept by the next write.
 *  A board with only snapshots counts too, but not the one on screen, which has
 *  some before it is ever filed. */
async function lostRows(): Promise<LibraryEntry[]> {
  const keys = (await idbKeys(STORE)).filter(k => typeof k === 'string');
  if (!keys.length) return [];
  const open = await idbGet('kv', 'current-board');
  const ids = new Set(keys.map(k => snapshotBoard(k) ?? k).filter(id => id !== open || keys.includes(id)));
  return Promise.all([...ids].map(async id => ({
    id, title: await titleInside(await getLibraryBoard(id)), at: (await snapshotKeys(id))[0]?.at || Date.now(), thumb: null,
  })));
}

/** The name a packed board carries. One that cannot be read is still listed. */
async function titleInside(blob: Blob | null): Promise<string> {
  try {
    const bytes = blob && await readZipEntry(blob, 'board.json', BOARD_DOC_MAX);
    const doc: unknown = bytes && JSON.parse(new TextDecoder().decode(bytes));
    if (isRecord(doc) && typeof doc.title === 'string' && doc.title) return doc.title;
  } catch { /* listed all the same */ }
  return 'Recovered board';
}

async function writeIndex(list: LibraryEntry[]) {
  await idbSet('kv', INDEX_KEY, list);
}

/** Whether the shelf holds a board under this id. */
export async function hasLibraryBoard(id: string) {
  return (await libraryIndex()).some(e => e.id === id);
}

/** Store a board on the shelf. Existing id is overwritten in place. */
export async function putLibraryBoard(
  id: string, blob: Blob | null, { title, at, thumb, path, written }: Partial<Omit<LibraryEntry, 'id'>>,
) {
  // Serialised: two stashes would race the index and orphan a blob (two stores,
  // so no one transaction). sweepLibrary() clears a half-finished write.
  return inTurn(async () => {
    // Before the blob: with no index yet, the blob would count as a row.
    const list = await libraryIndex();
    if (blob) await idbSet(STORE, id, blob);
    const rest = list.filter(e => e.id !== id);
    const isNew = rest.length === list.length;
    // Default `at` to now, not 0 — 0 is 1970 and sinks the row to the bottom
    // of the shelf forever.
    const entry: LibraryEntry = {
      id, title: title || 'Untitled board', at: at || Date.now(), thumb: thumb || null,
    };
    // Absent (not undefined) so `'path' in entry` is unambiguous.
    if (path) entry.path = path;
    if (written) entry.written = written;
    rest.push(entry);
    try {
      await writeIndex(rest);
    } catch (err) {
      // A blob with no row is a permanent leak — clean it up on failure. One
      // whose row is there from before is that board's only copy.
      if (blob && isNew) await idbDel(STORE, id).catch(() => {});
      throw err;
    }
    // null blob = path row (file-backed). Delete the old blob, once the row says
    // where the file is — leaving it would create the two-copy divergence this
    // design exists to avoid.
    if (!blob) await idbDel(STORE, id).catch(() => {});
  });
}

/** A row's picture, and nothing else about it. A no-op for an id with no row.
 *  Not putLibraryBoard(), which would drop a blob row's blob for want of one. */
export async function setLibraryThumb(id: string, thumb: string) {
  return inTurn(async () => {
    const list = await libraryIndex();
    const row = list.find(e => e.id === id);
    if (!row || row.thumb === thumb) return;
    row.thumb = thumb;
    await writeIndex(list);
  });
}

/** A row's title, and its path when its file was renamed with it. Like
 *  setLibraryThumb(), never putLibraryBoard(), which would drop a blob row's blob. */
export async function setLibraryTitle(id: string, title: string, path?: string) {
  return inTurn(async () => {
    const list = await libraryIndex();
    const row = list.find(e => e.id === id);
    if (!row) return false;
    row.title = title;
    if (path) row.path = path;
    await writeIndex(list);
    return true;
  });
}

const queue = serial();
/** Index writes, one at a time in every tab and window, each caller handed its
 *  own outcome; one failed stash does not wedge the shelf for the session. */
const inTurn = <T>(work: () => Promise<T>) => queue(() => acrossTabs('mbrd-library', work));

/** Orphan blobs and snapshots of gone boards (keys only). Run after a shelving,
 *  when the board just filed has its row. In turn: another tab filing between the
 *  two reads would have its blob taken for an orphan. */
export async function sweepLibrary() {
  return inTurn(async () => {
    const known = new Set((await libraryIndex()).map(e => e.id));
    const keys = await idbKeys(STORE);
    const orphans = keys.filter(k => typeof k === 'string' && !known.has(snapshotBoard(k) ?? k));
    if (orphans.length) {
      // SAFETY: filter above already narrowed to strings.
      await idbDelMany(STORE, orphans as string[]);
    }
    return orphans.length;
  });
}

/** The packed blob for a board, or null if the shelf has no such id. A row from
 *  lostRows() may have no blob of its own: its newest snapshot is the board. */
export async function getLibraryBoard(id: string): Promise<Blob | null> {
  // SAFETY: putLibraryBoard() is the one writer of this store, and it writes only Blobs.
  // The caller opens the blob as a zip, so a hand-edited value is refused there.
  const blob = ((await idbGet(STORE, id)) || null) as Blob | null;
  if (blob) return blob;
  const row = await idbGet('kv', INDEX_KEY);
  // A path row's board is its file, and never an older copy.
  if (Array.isArray(row) && row.some(e => e.id === id && e.path)) return null;
  const [newest] = await snapshotKeys(id);
  return newest ? getSnapshot(newest.key) : null;
}

/** Take a board off the shelf - its blob, its snapshots and its index row. */
export async function removeLibraryBoard(id: string) {
  // Same write chain as put — avoids racing the index read-modify-write.
  return inTurn(async () => {
    await idbDel(STORE, id);
    await idbDelMany(STORE, (await snapshotKeys(id)).map(s => s.key));
    await writeIndex((await libraryIndex()).filter(e => e.id !== id));
  });
}

// ---------------------------------------------------------------------------
// Snapshots, the web's earlier versions (apps: desktop/backups.mts), keyed
// `snap\n<board id>\n<time>` in this store, so no schema upgrade. storage.ts
// takes them at most every fifteen minutes; the newest SNAPSHOTS_KEPT stay.
// ---------------------------------------------------------------------------

const SNAP = 'snap\n';

/** How many earlier versions of one board the browser keeps. */
export const SNAPSHOTS_KEPT = 5;

/** The board a snapshot key belongs to, or null for a key that is not one. */
function snapshotBoard(key: unknown): string | null {
  if (typeof key !== 'string' || !key.startsWith(SNAP)) return null;
  const rest = key.slice(SNAP.length);
  const cut = rest.lastIndexOf('\n');
  return cut > 0 ? rest.slice(0, cut) : null;
}

/** One board's snapshot keys and times, newest first. */
async function snapshotKeys(id: string): Promise<{ key: string, at: number }[]> {
  const prefix = `${SNAP}${id}\n`;
  return (await idbKeys(STORE))
    .filter((k): k is string => typeof k === 'string' && k.startsWith(prefix))
    .map(key => ({ key, at: Number(key.slice(prefix.length)) || 0 }))
    .sort((a, b) => b.at - a.at);
}

/** Keep a packed copy of board `id`, and drop the oldest past SNAPSHOTS_KEPT. */
export async function putSnapshot(id: string, blob: Blob, at = Date.now()) {
  return inTurn(async () => {
    await idbSet(STORE, `${SNAP}${id}\n${at}`, blob);
    const stale = (await snapshotKeys(id)).slice(SNAPSHOTS_KEPT);
    if (stale.length) await idbDelMany(STORE, stale.map(s => s.key));
  });
}

/** A board's snapshots, newest first, as the shelf lists them. */
export async function snapshotsOf(id: string): Promise<{ path: string, at: number, size: number }[]> {
  const keys = await snapshotKeys(id);
  const out = [];
  for (const { key, at } of keys) {
    const blob = await idbGet(STORE, key);
    if (blob instanceof Blob) out.push({ path: key, at, size: blob.size });
  }
  return out;
}

/** One snapshot's packed board, or null when it has gone. */
export async function getSnapshot(key: string): Promise<Blob | null> {
  if (snapshotBoard(key) === null) return null;
  const blob = await idbGet(STORE, key);
  return blob instanceof Blob ? blob : null;
}

/** Max boards on the shelf. Without eviction, every Open/New/Switch accumulates
 *  packed archives until QuotaExceededError hits writeSnapshot() and stops
 *  autosave for the *live* board. 24 is generous; oldest first. */
export const SHELF_MAX = 24;

/** What trimLibrary() would take once `filing` is filed, without writing. Blob
 *  rows only: a path row's board is its file. */
export async function wouldTrim(filing: string, spare = '', keep = SHELF_MAX) {
  const rest = (await libraryIndex()).filter(e => e.id !== filing);
  // `filing` takes the top slot, so one fewer of the rest stays.
  return rest.slice(Math.max(0, keep - 1)).filter(e => e.id !== spare && !e.path);
}

/** Drop oldest boards past the ceiling. Separate from put so filing and
 *  eviction are distinct operations. `spare` is the board about to be opened:
 *  it is often the oldest row, and evicting it would lose its only copy.
 *  `agreed`: the only boards that may go with their only copy, when given. */
export async function trimLibrary(keep = SHELF_MAX, spare = '', agreed: ReadonlySet<string> | null = null) {
  // One index read/write instead of removeLibraryBoard() per row.
  return inTurn(async () => {
    const index = await libraryIndex();          // newest first
    const drop = index.slice(Math.max(0, keep))
      .filter(e => e.id !== spare && (!agreed || !!e.path || agreed.has(e.id)));
    if (!drop.length) return 0;
    const gone = new Set(drop.map(e => e.id));
    await idbDelMany(STORE, drop.map(e => e.id));
    await writeIndex(index.filter(e => !gone.has(e.id)));
    return drop.length;
  });
}

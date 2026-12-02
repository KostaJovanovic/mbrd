// Board library: multiple boards in IndexedDB. Each is a packed .mbrd blob
// (self-contained, like Export) under its own id, plus a lightweight index for
// the switcher, and a few earlier snapshots of each beside it. Packed blobs (not shared asset rows) so the asset sweep stays
// per-board and a shelved board cannot be corrupted by the active one.
// CRUD only — orchestration (pack, swap, load) lives in storage.ts.

import { idbGet, idbSet, idbDel, idbKeys, idbDelMany } from './idb.ts';
import { serial } from '../util.ts';

const STORE = 'library';
const INDEX_KEY = 'library-index';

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
};

/** Shelf index, newest first. Stored in kv — the switcher never unpacks a board. */
export async function libraryIndex(): Promise<LibraryEntry[]> {
  const list = await idbGet('kv', INDEX_KEY);
  if (!Array.isArray(list)) return [];
  // SAFETY: writeIndex() in this module is the one writer of this key, and it takes
  // LibraryEntry[]. Array.isArray above is the shape check.
  const rows = list as LibraryEntry[];
  return [...rows].sort((a, b) => (b.at || 0) - (a.at || 0));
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
  id: string, blob: Blob | null, { title, at, thumb, path }: Partial<Omit<LibraryEntry, 'id'>>,
) {
  // Serialised: two overlapping stashes race the read-modify-write index and
  // the loser's blob becomes an orphan holding quota forever. A promise chain
  // (not IDB transaction) because blob and index live in different stores.
  // Tab-close between the two writes → orphan cleaned by sweepLibrary().
  return inTurn(async () => {
    // null blob = path row (file-backed). Delete the old blob — leaving it
    // would create the two-copy divergence this design exists to avoid.
    if (blob) await idbSet(STORE, id, blob);
    else await idbDel(STORE, id).catch(() => {});
    const rest = (await libraryIndex()).filter(e => e.id !== id);
    // Default `at` to now, not 0 — 0 is 1970 and sinks the row to the bottom
    // of the shelf forever.
    const entry: LibraryEntry = {
      id, title: title || 'Untitled board', at: at || Date.now(), thumb: thumb || null,
    };
    // Absent (not undefined) so `'path' in entry` is unambiguous.
    if (path) entry.path = path;
    rest.push(entry);
    try {
      await writeIndex(rest);
    } catch (err) {
      // A blob with no row is a permanent leak — clean it up on failure.
      await idbDel(STORE, id).catch(() => {});
      throw err;
    }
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

/** Index writes, one at a time, each caller handed its own outcome; one failed
 *  stash does not wedge the shelf for the session. */
const inTurn = serial();

/** Remove orphaned blobs (tab closed between blob write and index write), and
 *  the snapshots of boards no longer on the shelf. Cheap — key walk only, no
 *  blob reads. Runs right after a shelving, when the board just filed has its
 *  row, so the board on screen never loses its own. */
export async function sweepLibrary() {
  const known = new Set((await libraryIndex()).map(e => e.id));
  const keys = await idbKeys(STORE);
  const orphans = keys.filter(k => typeof k === 'string' && !known.has(snapshotBoard(k) ?? k));
  if (orphans.length) {
    // SAFETY: filter above already narrowed to strings.
    await idbDelMany(STORE, orphans as string[]);
  }
  return orphans.length;
}

/** The packed blob for a board, or null if the shelf has no such id. */
export async function getLibraryBoard(id: string): Promise<Blob | null> {
  // SAFETY: putLibraryBoard() is the one writer of this store, and it writes only Blobs.
  // The caller opens the blob as a zip, so a hand-edited value is refused there.
  return ((await idbGet(STORE, id)) || null) as Blob | null;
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
// Snapshots: the web's earlier versions
// ---------------------------------------------------------------------------
//
// The apps keep rolling copies of each board file (desktop/backups.mts). The
// web has no file, so a few packed copies of a board are kept here, in this
// store beside its blob, under `snap\n<board id>\n<time>`: no new store, so
// no schema upgrade. Taken from the board on screen at most every fifteen
// minutes while it is being edited (storage.ts), the newest SNAPSHOTS_KEPT.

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

/**
 * The rows trimLibrary() would take once `filing` is filed as the newest -
 * read, never written, so a caller can ask before the shelving rather than
 * report after it. Only blob rows: a path row's board is its file, and dropping
 * the row loses nothing.
 */
export async function wouldTrim(filing: string, spare = '', keep = SHELF_MAX) {
  const rest = (await libraryIndex()).filter(e => e.id !== filing);
  // `filing` takes the top slot, so one fewer of the rest stays.
  return rest.slice(Math.max(0, keep - 1)).filter(e => e.id !== spare && !e.path);
}

/** Drop oldest boards past the ceiling. Separate from put so filing and
 *  eviction are distinct operations. `spare` is the board about to be opened:
 *  it is often the oldest row, and evicting it would lose its only copy. */
export async function trimLibrary(keep = SHELF_MAX, spare = '') {
  // One index read/write instead of removeLibraryBoard() per row.
  return inTurn(async () => {
    const index = await libraryIndex();          // newest first
    const drop = index.slice(Math.max(0, keep)).filter(e => e.id !== spare);
    if (!drop.length) return 0;
    const gone = new Set(drop.map(e => e.id));
    await idbDelMany(STORE, drop.map(e => e.id));
    await writeIndex(index.filter(e => !gone.has(e.id)));
    return drop.length;
  });
}

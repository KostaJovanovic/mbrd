// Cloud sync to the user's Drive folder: content-addressed assets upload once,
// board.json each time, with copies of the older ones beside it. Conflicts by
// Drive's modifiedTime against the last seen, kept in a local `kv` row; the
// board last in step is kept too, for combining (combine.ts).

import { idbDel, idbGet, idbKeys, idbSet } from '../idb.ts';
import { getAsset, mendAssets, mimeFor, putAsset } from '../assets.ts';
import { boardAssetHashes, VERIFY_ALONE } from '../mbrd.ts';
import { lanes } from '../zip.ts';
import { acrossTabs, isHash, isRecord, serial } from '../../util.ts';
import { sha256 } from '../../crypto.ts';
import { readPref, readPrefJSON, writePref } from '../../prefs.ts';

import type { Asset } from '../assets.ts';
import type { PackedBoard } from '../mbrd.ts';
import type { CloudFile, CloudStore, ShareProvider } from './provider.ts';

/** The one folder in the person's Drive that everything else sits under. */
export const APP_FOLDER = 'mbrd';

/** The board itself, inside its folder. One name, read from two directions. */
const BOARD_FILE = 'board.json';

/** The board's title and picture beside it, for another device's board list. */
const CARD_FILE = 'card.json';

/** An earlier board.json, named for when Drive says it was written. */
const VERSION_FILE = /^version (\d{4}-\d\d-\d\dT[\d:.]+Z)\.json$/;
const versionName = (at: string) => `version ${at}.json`;

/** Where the per-board bookkeeping lives in `kv`. */
const SYNC_KEY = 'cloud-sync';

/** And the board as it last was on both sides, one entry each. */
const BASE_KEY = 'cloud-base:';

/** What this browser remembers about one board's life in the cloud. */
export interface BoardSync {
  provider: string;
  folder: string;
  /** board.json's file id — re-sync replaces rather than duplicates. */
  file: string | null;
  /** modifiedTime from Drive after our last write. Mismatch = conflict. */
  seen: string | null;
  /** When the last push began, by this device's clock. */
  at: number;
  /** Every edit made here is in the copy up there, so a newer one may replace
   *  this board unasked. Absent on a row from before the key: not known, so no. */
  sent?: boolean;
  /** Hash of the card.json last written, so it is sent only when it changes. */
  card?: string;
}

type SyncTable = Record<string, BoardSync>;

// ---------------------------------------------------------------------------
// Which boards are kept: each one asked for, or all of them but those left out.
// Preferences of this device, like the sign-in, and read synchronously.
// ---------------------------------------------------------------------------

const ALL_KEY = 'mbrd.cloud.all';
const OUT_KEY = 'mbrd.cloud.out';

export const keepAll = () => readPref(ALL_KEY) === '1';
export const setKeepAll = (on: boolean) => writePref(ALL_KEY, on ? '1' : '0');

const outList = (): unknown[] => {
  const kept = readPrefJSON(OUT_KEY);
  return Array.isArray(kept) ? kept : [];
};
export const isLeftOut = (boardId: string) => outList().includes(boardId);
export function setLeftOut(boardId: string, out: boolean): void {
  if (isLeftOut(boardId) === out) return;
  const rest = outList().filter(id => id !== boardId);
  writePref(OUT_KEY, JSON.stringify(out ? [...rest, boardId] : rest));
}

/** Whose Drive the rows are for, by Drive's own id for the account. Kept after a
 *  log out, so the boards stay marked until somebody else signs in. */
const WHO_KEY = 'mbrd.cloud.who';
export const cloudAccount = () => readPref(WHO_KEY) ?? '';

/** A row's key: the account, then the board. A folder id means nothing in another
 *  account, where the board would read as deleted. A row from before 1.0.44 is
 *  under the board's id alone, until noteAccount() finds whose it is. */
const rowKey = (boardId: string) => (cloudAccount() ? `${cloudAccount()} ${boardId}` : boardId);
const unclaimed = (key: string) => !key.includes(' ');

/** The rows of every account. Never throws. */
async function allRows(): Promise<SyncTable> {
  const raw = await idbGet('kv', SYNC_KEY).catch(() => null);
  // SAFETY: only this module writes this key; syncFor() field-checks each row.
  return (raw && typeof raw === 'object' ? raw as SyncTable : {});
}

/** Everything this browser knows about the boards synced to this account. Never throws. */
export async function syncTable(): Promise<SyncTable> {
  const mine = rowKey('');
  return Object.fromEntries(Object.entries(await allRows())
    .filter(([key]) => (mine ? key.startsWith(mine) : unclaimed(key)))
    .map(([key, row]) => [key.slice(mine.length), row]));
}

/** A board that changed is unsent in every account but `except`: back in that one,
 *  its newer copy would else replace the board unasked. True when a row moved. */
function markUnsent(table: SyncTable, boardId: string, except = ''): boolean {
  const stale = Object.keys(table).filter(key =>
    key !== except && table[key]?.sent && (key === boardId || key.endsWith(` ${boardId}`)));
  for (const key of stale) table[key] = { ...table[key], sent: false };
  return stale.length > 0;
}

/** Signed in as `who`. `folders` asks that Drive for its board folders, for the
 *  rows that do not say whose they are. */
export async function noteAccount(who: string, folders: () => Promise<Set<string>>): Promise<void> {
  const mine = Object.keys(await allRows()).some(unclaimed) ? await folders() : null;
  writePref(WHO_KEY, who);
  if (!mine) return;
  await inTurn(async () => {
    const table = await allRows();
    for (const [key, row] of Object.entries(table)) {
      if (!unclaimed(key) || !mine.has(row.folder)) continue;
      delete table[key];
      table[rowKey(key)] ??= row;
    }
    await idbSet('kv', SYNC_KEY, table);
  });
}

/** What is known about one board, or null. Field-checked, because it is storage. */
export async function syncFor(boardId: string): Promise<BoardSync | null> {
  const row = (await syncTable())[boardId];
  if (!row || typeof row.folder !== 'string' || !row.folder) return null;
  if (typeof row.provider !== 'string' || !row.provider) return null;
  return row;
}

/**
 * Synchronous mirror of the current board's sync row for ui/settings-schema.ts.
 * Updated on board load, push, stop, and adopt. Null = not synced or not yet read.
 */
let current: BoardSync | null = null;

export const syncedNow = (): BoardSync | null => current;

/** Update the mirror. Separate from writeSyncRow because arrival changes the mirror without writing. */
export function noteCurrentSync(row: BoardSync | null): void {
  current = row;
}

/** Which of the boards sent in the background is on its way, and of how many
 *  (storage.ts, sendShelf()). Null while none is. */
let shelf: { at: number, total: number } | null = null;
export const shelfProgress = () => shelf;
export function noteShelf(now: { at: number, total: number } | null): void {
  shelf = now;
}

const queue = serial();
/** One change to the table at a time, in every tab and window: each reads it
 *  whole and writes it back. */
const inTurn = <T>(work: () => Promise<T>) => queue(() => acrossTabs('mbrd-cloud-sync', work));

/** Write a sync row. Called after the board is on screen — a failed load must not leave a stale row. */
export function writeSyncRow(boardId: string, row: BoardSync | null): Promise<void> {
  return inTurn(async () => {
    const table = await allRows();
    const key = rowKey(boardId);
    if (row) {
      table[key] = row;
      markUnsent(table, boardId, key);
    } else delete table[key];
    await idbSet('kv', SYNC_KEY, table);
  });
}

/** An edit to the board on screen. The mirror at once, for a pull about to
 *  replace the board; the row behind it, for the next start. */
export async function noteUnsent(boardId: string): Promise<void> {
  if (current && !current.sent) return;
  if (current) current = { ...current, sent: false };
  await inTurn(async () => {
    const table = await allRows();
    if (markUnsent(table, boardId)) await idbSet('kv', SYNC_KEY, table);
  });
}

/** What the automatic push saw when it stopped: the row's push stamp and the sign-in. */
export interface SyncStop {
  at: number | null;
  signedIn: boolean;
}

/**
 * Whether the automatic push may start again after `stop`. It waits for a
 * gesture: a push that landed since (Sync now, or Sync off and on) moves the
 * row's `at`, and a sign-in that the stop did not have is a reconnect.
 */
export function syncResumes(stop: SyncStop, at: number | null, signedIn: boolean): boolean {
  return at !== stop.at || (signedIn && !stop.signedIn);
}

/** Stop syncing — clears the row but leaves the remote folder. Purge is a separate action. */
export async function forgetSync(boardId: string): Promise<void> {
  await writeSyncRow(boardId, null);
  await idbDel('kv', BASE_KEY + boardId);
}

/** Clear this account's sync bookkeeping. Must run after the remote purge — this table is the recovery record. */
export async function forgetAllSyncs(): Promise<void> {
  await inTurn(async () => {
    const table = await allRows();
    for (const boardId of Object.keys(await syncTable())) delete table[rowKey(boardId)];
    await idbSet('kv', SYNC_KEY, table);
  });
  noteCurrentSync(null);
  for (const key of await idbKeys('kv')) {
    if (typeof key === 'string' && key.startsWith(BASE_KEY)) await idbDel('kv', key);
  }
}

/** Keep the board the two sides now share. Without its history, which can weigh
 *  more than the board. A failure costs only the combining. */
export async function writeBase(boardId: string, seen: string | null, board: PackedBoard): Promise<void> {
  const { timeline: _, ...doc } = board;
  await idbSet('kv', BASE_KEY + boardId, { seen, board: doc })
    .catch(err => console.warn('[mbrd] could not keep the board to combine from:', err));
}

/** The board as it was at `seen`, or null when that is not what was kept. */
export async function baseFor(boardId: string, seen: string | null): Promise<PackedBoard | null> {
  const kept = await idbGet('kv', BASE_KEY + boardId).catch(() => null);
  // SAFETY: only writeBase() writes this key, and the caller normalises the board.
  return isRecord(kept) && seen && kept.seen === seen && isRecord(kept.board) ? kept.board as PackedBoard : null;
}

/** `<hash>.<ext>`, which is exactly the .mbrd archive's convention minus its slug. */
function assetName(hash: string, ext: string): string {
  const clean = /^[a-z0-9]{1,12}$/.test((ext || '').toLowerCase()) ? '.' + ext.toLowerCase() : '';
  return hash + clean;
}

/** And back again. A name this app did not write answers null and is ignored. */
function hashOf(name: string): { hash: string, ext: string } | null {
  const dot = name.indexOf('.');
  const hash = dot < 0 ? name : name.slice(0, dot);
  const ext = dot < 0 ? '' : name.slice(dot + 1);
  return isHash(hash) ? { hash, ext } : null;
}

/** What a caller is told while a push runs. Files, not bytes - see the note below. */
export interface SyncProgress {
  (done: number, total: number): void;
}

const noProgress: SyncProgress = () => {};

/** How a board looks on another device's list. `thumb` is a data URL. */
export interface BoardCard {
  title: string;
  thumb: string | null;
}

export type PushOptions = {
  known?: BoardSync | null, force?: boolean, onProgress?: SyncProgress,
  /** Only look: a board with nothing unsent is not uploaded again. */
  check?: boolean,
  card?: BoardCard | null,
  /** Where the pictures are, for a board that is not the one on screen. */
  held?: (hash: string) => Asset | undefined,
  /** Asked before each picture: true throws an AbortError, with board.json not
   *  written. What went up stays for the next try. */
  stop?: () => boolean,
};

/** Push result. Row returned (not written) to keep this testable without a browser. */
export type SyncOutcome =
  /** `removed` counts old assets the board no longer names, moved to the trash. */
  | { ok: true, uploaded: number, removed: number, row: BoardSync }
  /** Remote was modified by another machine. With nothing unsent here the caller
   *  takes it; else it asks, and `force` overwrites. */
  | { ok: false, conflict: true, theirs: string, remote: RemoteBoard, sent: boolean }
  /** Kept there before and gone since: deleted from another device, or by hand. */
  | { ok: false, gone: true };

/** Unwrap provider.store or throw naming the service. */
function storeOf(provider: ShareProvider) {
  const store = provider.store;
  if (!store) throw new Error(`${provider.label} cannot keep boards in sync`);
  return store;
}

/** Pictures sent or fetched at once. Most are small, and one sent is two or three requests. */
const AT_ONCE = 4;

/** Write card.json if it changed since `known`; its hash, for the row. */
async function putCard(store: CloudStore, folder: string, listing: CloudFile[], card: BoardCard | null, known: BoardSync | null) {
  if (!card) return known?.card;
  const text = JSON.stringify(card);
  const sum = await sha256(new TextEncoder().encode(text));
  if (sum !== known?.card) {
    await store.put(folder, CARD_FILE, new Blob([text], { type: 'application/json' }), listing.find(f => f.name === CARD_FILE)?.id ?? null);
  }
  return sum;
}

/** The title and picture alone, for a board sent before there was a card. Its new
 *  row, or null when the board up there is not the one `known` saw. */
export async function pushCard(provider: ShareProvider, known: BoardSync, card: BoardCard): Promise<BoardSync | null> {
  const store = storeOf(provider);
  const listing = await store.list(known.folder);
  if (listing.find(f => f.name === BOARD_FILE)?.modifiedTime !== known.seen) return null;
  return { ...known, card: await putCard(store, known.folder, listing, card, known) };
}

/**
 * Upload missing assets then board.json (last, so a partial push leaves a
 * complete older board). `force` skips conflict check (user said overwrite).
 */
export async function pushBoard(
  provider: ShareProvider,
  boardId: string,
  data: PackedBoard,
  {
    known = null, force = false, onProgress = noProgress, check = false, card = null, held: find = getAsset, stop,
  }: PushOptions = {},
): Promise<SyncOutcome> {
  const store = storeOf(provider);
  // When the board was as it is sent, not when it lands: what is filed on the
  // shelf after this is newer than the copy up there (needsSending()).
  const at = Date.now();

  // The pictures themselves, before anything is awaited: opening another board
  // while this runs empties the registry, and a board.json sent without its
  // pictures was reported as a sync that worked. One already gone is a hole on
  // this board too, and is skipped.
  const want = boardAssetHashes(data);
  const held = [...want].flatMap(hash => {
    const asset = find(hash);
    return asset ? [{ hash, asset }] : [];
  });

  // Find or create the board folder (cached in kv after first push).
  const folder = known?.folder
    ?? await store.folder(boardId, await store.folder(APP_FOLDER, null));

  const listing = await store.list(folder);
  const byName = new Map(listing.map(f => [f.name, f]));
  const remote = byName.get(BOARD_FILE) ?? null;

  // Conflict: modifiedTime differs from what we last saw (or never pushed from here).
  const conflict = (theirs: CloudFile): SyncOutcome => ({
    ok: false, conflict: true, theirs: theirs.modifiedTime, sent: !!known?.sent,
    remote: { boardId, folder, modifiedTime: theirs.modifiedTime },
  });
  if (!force && remote && remote.modifiedTime !== known?.seen) return conflict(remote);
  // Never made again unasked, or one device brings back what another deleted.
  if (!force && !remote && known?.seen) return { ok: false, gone: true };

  // The card goes before the board: a failure past board.json reads as somebody
  // else's edit at the next push.
  if (check && known?.sent) {
    return { ok: true, uploaded: 0, removed: 0, row: { ...known, card: await putCard(store, folder, listing, card, known) } };
  }

  const missing = held.filter(({ hash, asset }) => !byName.has(assetName(hash, asset.ext)));
  // A dropped file may have been deleted from its folder since the save.
  if (missing.length) await mendAssets();

  // Progress in files, not bytes — each upload is separate.
  const total = missing.length + 1;
  let done = 0, stopped = false;
  const errors: unknown[] = [];
  // Never rejects: a failure is thrown once the others in flight have ended, or
  // a retry would send those a second time beside them.
  await lanes(missing, AT_ONCE,async ({ hash, asset }) => {
    if (errors.length || (stopped ||= !!stop?.())) return;
    try {
      await store.put(folder, assetName(hash, asset.ext), asset.blob, null);
      onProgress(++done, total);
    } catch (err) {
      errors.push(err);
    }
  });
  if (errors.length) throw errors[0];
  if (stopped) throw Object.assign(new Error('stopped'), { name: 'AbortError' });
  const cardSum = await putCard(store, folder, listing, card, known);
  if (remote) await keepVersion(store, folder, listing, remote, force);

  // Looked at again: the pictures can take minutes, and another device may have
  // written the board in them. Drive has no write that is refused for that, so a
  // write in the moment between this and the next line still gets by.
  if (!force) {
    const now = (await store.list(folder)).find(f => f.name === BOARD_FILE);
    if (now && now.modifiedTime !== remote?.modifiedTime) return conflict(now);
    if (!now && remote) return { ok: false, gone: true };
  }

  const json = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const file = await store.put(folder, BOARD_FILE, json, remote?.id ?? null);
  onProgress(total, total);

  // Read back modifiedTime from Drive's clock — guessing would trigger false conflicts.
  const listed = await store.list(folder);
  const after = listed.find(f => f.name === BOARD_FILE);
  await thinVersions(store, listed);
  const removed = await sweep(store, listed, want);
  return {
    ok: true,
    uploaded: missing.length,
    removed,
    row: {
      provider: provider.id, folder, file, seen: after?.modifiedTime ?? null, at, sent: true, card: cardSum,
    },
  };
}

/** Age before an unnamed asset is trashed: another machine's push sends assets
 *  before board.json. */
const ORPHAN_MS = 24 * 60 * 60 * 1000;

/**
 * Trash assets the written board no longer names, past ORPHAN_MS. After
 * board.json, never before: the old board up there may still name them. A
 * failure waits for the next push.
 */
async function sweep(store: CloudStore, listing: CloudFile[], want: Set<string>): Promise<number> {
  const now = Date.now();
  let removed = 0;
  for (const file of listing) {
    const named = hashOf(file.name);
    if (!named || want.has(named.hash)) continue;
    if (!(now - Date.parse(file.modifiedTime) > ORPHAN_MS)) continue;
    try {
      await store.trash(file.id);
      removed++;
    } catch (err) {
      console.warn('[mbrd] could not clear an old asset out of the cloud:', err);
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// Earlier versions. Files of our own and not Drive's revisions: Drive keeps a
// hundred of those, which a board being edited goes through in an hour.
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** As long as Drive keeps a trashed picture, which an old version may need. */
const VERSIONS_MS = 30 * DAY_MS;

/** An earlier board.json up there. `at` is when it was written, `kept` when it
 *  was replaced: a board left alone for a year is a version for a month too. */
export interface CloudVersion {
  id: string;
  at: number;
  kept: number;
}

const versionsIn = (listing: CloudFile[]): CloudVersion[] => listing.flatMap(({ id, name, modifiedTime }) => {
  const at = Date.parse(VERSION_FILE.exec(name)?.[1] ?? '');
  return Number.isNaN(at) ? [] : [{ id, at, kept: Date.parse(modifiedTime) }];
}).sort((a, b) => b.at - a.at);

/** Set aside the board.json about to be replaced: one an hour while the board is
 *  being edited, the one it was left at, and any that is another device's. */
async function keepVersion(store: CloudStore, folder: string, listing: CloudFile[], remote: CloudFile, force: boolean) {
  const at = Date.parse(remote.modifiedTime);
  const last = versionsIn(listing)[0]?.at ?? 0;
  if (last === at || !(force || at - last >= HOUR_MS || Date.now() - at > HOUR_MS)) return;
  try {
    await store.copy(remote.id, folder, versionName(remote.modifiedTime));
  } catch (err) {
    console.warn('[mbrd] could not keep the earlier version in the cloud:', err);
  }
}

/** All of the last day, then the last of each day, and none past a month. */
async function thinVersions(store: CloudStore, listing: CloudFile[]) {
  const now = Date.now();
  const days = new Set<string>();
  for (const { id, at, kept } of versionsIn(listing)) {
    const day = new Date(at).toDateString();
    if (now - kept < VERSIONS_MS && (now - kept < DAY_MS || !days.has(day))) { days.add(day); continue; }
    try {
      await store.trash(id);
    } catch (err) {
      console.warn('[mbrd] could not clear an old version out of the cloud:', err);
    }
  }
}

/** The earlier versions of a board in `folder`, newest first. */
export async function cloudVersions(provider: ShareProvider, folder: string): Promise<CloudVersion[]> {
  return versionsIn(await storeOf(provider).list(folder));
}

/** A board found in the cloud, before anything has been fetched of it. */
export interface RemoteBoard {
  boardId: string;
  folder: string;
  modifiedTime: string;
  /** Its card.json, for readCard(). None on a board last sent before there was one. */
  card?: CloudFile;
}

/** Every synced board, newest first, so a second machine finds them. */
export async function remoteBoards(provider: ShareProvider): Promise<RemoteBoard[]> {
  const store = storeOf(provider);
  const root = await store.folder(APP_FOLDER, null);
  // Two questions however many boards there are, not one for each.
  const [folders, files] = await Promise.all([store.list(root), store.find([BOARD_FILE, CARD_FILE])]);
  const at = (name: string) => new Map(files.filter(f => f.name === name).map(f => [f.folder, f]));
  const boards = at(BOARD_FILE), cards = at(CARD_FILE);
  const out = folders.flatMap(({ id, name }): RemoteBoard[] => {
    const board = boards.get(id);
    // A folder with no board.json is a push that died before its last step, or
    // a folder somebody made by hand. Not an error and not a board.
    return board ? [{ boardId: name, folder: id, modifiedTime: board.modifiedTime, card: cards.get(id) }] : [];
  });
  return out.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
}

/** Cards read this run, by file id, so the list fetches each once until it changes. */
const cardsRead = new Map<string, { at: string, card: BoardCard | null }>();
const CARD_MAX = 2 * 1024 * 1024;

/** A board's title and picture without the board. Null when it has none to read. */
export async function readCard(provider: ShareProvider, { card }: RemoteBoard): Promise<BoardCard | null> {
  if (!card) return null;
  const known = cardsRead.get(card.id);
  if (known?.at === card.modifiedTime) return known.card;
  const blob = await storeOf(provider).fetch(card.id);
  let read: BoardCard | null = null;
  try {
    const said: unknown = blob.size <= CARD_MAX ? JSON.parse(await blob.text()) : null;
    if (isRecord(said) && typeof said.title === 'string') {
      const { title, thumb } = said;
      read = { title, thumb: typeof thumb === 'string' && /^data:image\/(?:png|jpeg|webp|avif);base64,/.test(thumb) ? thumb : null };
    }
  } catch {
    // Not JSON: a card without words, as for a board that has none.
  }
  cardsRead.set(card.id, { at: card.modifiedTime, card: read });
  return read;
}

type PullOptions = {
  onProgress?: SyncProgress,
  reuse?: Map<string, Asset> | null,
  /** The file id of an earlier version, for that instead of the board. */
  version?: string | null,
  /** What is downloaded goes here and not into the registry, whose sweep would
   *  drop pictures no card on the board names yet. */
  into?: Map<string, Asset> | null,
};

/**
 * board.json, then every asset not already held, registered before returning so
 * loadBoard() never mounts empty frames. All or it throws.
 */
export async function pullBoard(
  provider: ShareProvider,
  remote: RemoteBoard,
  { onProgress = noProgress, reuse = null, version = null, into = null }: PullOptions = {},
): Promise<{ board: PackedBoard, seen: string }> {
  const store = storeOf(provider);
  const listing = await store.list(remote.folder);
  const boardFile = listing.find(f => (version ? f.id === version : f.name === BOARD_FILE));
  if (!boardFile) throw new Error(version ? 'that version is not in the cloud any more' : 'that board is not in the cloud any more');

  const text = await (await store.fetch(boardFile.id)).text();
  // Parsed here and validated nowhere: normalizeBoard() is the thing that holds
  // a board to a shape, and it runs at the caller on exactly the same terms as a
  // board out of a .mbrd. What this owns is that the bytes are JSON at all.
  let board: PackedBoard;
  try {
    // SAFETY: asserted and then handed straight to the caller, which puts it
    // through normalizeBoard() - the same door a .mbrd's board.json goes
    // through, and for the same reason. Nothing here reads a field of it except
    // boardAssetHashes(), which checks every value it touches.
    board = JSON.parse(text) as PackedBoard;
  } catch {
    throw new Error('the stored board is not readable');
  }

  // Move across what the outgoing board held (withFreshAssets() set it aside).
  if (reuse) {
    for (const hash of boardAssetHashes(board)) {
      if (getAsset(hash)) continue;
      const held = reuse.get(hash);
      if (held) putAsset(hash, held.blob, held);
    }
  }

  const wanted = [...boardAssetHashes(board)].filter(hash => !getAsset(hash));
  const byHash = new Map<string, CloudFile>();
  const index = (files: CloudFile[]) => {
    for (const file of files) {
      const parsed = hashOf(file.name);
      if (parsed) byHash.set(parsed.hash, file);
    }
  };
  index(listing);
  // A picture taken off the board since is in the account's trash for a month,
  // and can be read from there.
  if (version && wanted.some(hash => !byHash.has(hash))) {
    index([...await store.list(remote.folder, true), ...listing]);
  }

  let done = 0;
  const errors: unknown[] = [];
  // The digest needs a whole file in memory, so the big ones take turns.
  const alone = serial();
  const digest = async (blob: Blob) => sha256(await blob.arrayBuffer());
  const pull = async (hash: string) => {
    const file = byHash.get(hash);
    // A hash with no file behind it is the remote equivalent of a .mbrd with a
    // hole in it. Not fatal, for the reason unpackBoard gives: the item keeps
    // its hash, the card comes back if the bytes ever do, and refusing the whole
    // board over one missing picture helps nobody.
    if (!file) return;
    const ext = hashOf(file.name)?.ext ?? '';
    const blob = await store.fetch(file.id);
    // The name is a claim. Bytes filed under a hash they do not have go into
    // the next .mbrd, and unpackBoard() then refuses that whole file. A hole.
    if (await (blob.size > VERIFY_ALONE ? alone(() => digest(blob)) : digest(blob)) !== hash) {
      console.warn(`[mbrd] ${file.name} in the cloud does not hold the bytes its name claims, so it was left out`);
      return;
    }
    const kept = { ext, mime: mimeFor(ext) || blob.type, name: '' };
    if (into) into.set(hash, { blob, url: null, size: blob.size, ...kept });
    else putAsset(hash, blob, kept);
    onProgress(++done, wanted.length);
  };
  // As for the uploads: a failure waits for the others in flight, or they would
  // register pictures after the caller has given up on this board.
  await lanes(wanted, AT_ONCE, async hash => {
    if (!errors.length) await pull(hash).catch(err => { errors.push(err); });
  });
  if (errors.length) throw errors[0];

  return { board, seen: boardFile.modifiedTime };
}

/** The row a freshly pulled board should be filed under, once it has loaded. */
export function adoptedRow(provider: ShareProvider, remote: RemoteBoard, seen: string): BoardSync {
  return { provider: provider.id, folder: remote.folder, file: null, seen, at: Date.now(), sent: true };
}

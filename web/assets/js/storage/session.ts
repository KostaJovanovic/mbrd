// IndexedDB working cache, autosave and boot restore. storage.ts owns the file
// handle and passes `d`; nothing here imports it back. On the web this is crash
// recovery; in the apps the board's file is the save and no copy is kept.

import { heldHashes, itemHashes, isRecord, uid } from '../util.ts';
import { docItems } from '../board-tree.ts';
import { boardHashes } from './mbrd.ts';
import type { PackedBoard } from './mbrd.ts';
import { toast, busy } from '../notify.ts';
import type { ToastAction } from '../notify.ts';
import { clearPrefs } from '../prefs.ts';
import {
  board, serializeBoard, loadBoard, markDirty, isDirty, bus, isNotFoundBoard, notUsersBoard,
  isBenchBoard,
} from '../state.ts';
import { allAssets, getAsset, letGo, putAsset, realIds, settled } from './assets.ts';
import {
  idbGet, idbSet, idbDel, idbClear, idbKeys, idbGetMany, idbSetMany, idbDelMany,
} from './idb.ts';
import { clearMatteCache } from './matte-cache.ts';
// Type only — errors.ts sits in the base layer, reads through setBoardProbe().
import type { BoardSafety } from '../errors.ts';
import { platform, isDesktop } from '../platform/platform.ts';

/** What this engine borrows from the file half. Filled by initSession(). */
export interface SessionDeps {
  fileName: () => string | null;
  /** The board's first-created stamp, as packBoard writes it: an ISO string. */
  created: () => string | null;
  setCreated: (at: string | null) => void;
  exportBoard: () => Promise<boolean>;
  prompt: (opts: PromptOptions) => Promise<string | null>;
  // The apps. Absent, as in a test wired by hand, is the web.
  /** Whether the board on screen is a file in the boards folder, which is then
   *  the save: the autosave writes it, and the store keeps no copy. */
  fileBacked?: () => boolean;
  filePath?: () => string | null;
  /** Resolves once the boards folder is known (adoptFolder()). */
  settled?: () => Promise<void>;
  /** Write the board to its file (saveDocument()). */
  saveFile?: () => Promise<boolean>;
  /** An empty board or the untouched example, which is never stored. Both shells
   *  of the app and the web. */
  nothingToKeep?: () => Promise<boolean>;
  /** Boot: open the board file the last run was on. */
  reopen?: (path: string) => Promise<boolean>;
  /** The shelf id of the board on screen, stored with each snapshot. */
  boardId?: () => Promise<string>;
  /** Boot: make the restored snapshot's id the current one. */
  adoptBoardId?: (id: string) => Promise<void>;
  /** Put a board that is not on screen on the shelf under `id`, and give the
   *  one on screen another id if that is its own. */
  shelve?: (board: PackedBoard, id: string, assets: StoredAsset[]) => Promise<void>;
}

/** A picture as the store holds it, with the hash it is kept under. */
export type StoredAsset = { hash: string, blob: Blob, ext?: string, mime?: string, name?: string };

/** The one dialog this module asks for - see ask() in ui/dialog.ts. */
export interface PromptOptions {
  title: string;
  body?: string;
  keep?: string;
  cancel?: string;
  go?: string;
    /** Whether `go` is styled destructive. Absent = decide from shape. */
  danger?: boolean;
}

/** Null until initSession(). Every `d!` below runs from a command, bus event
 *  or autosave — all downstream of init. */
let d: SessionDeps | null = null;

/** Hand the session engine what it needs from the file half. Called once. */
export function initSession(deps: SessionDeps) {
  d = deps;
  // A boot has started, so what is in the store is not known until
  // restoreSession() has been in and looked. See boardSafety(), and `opened`
  // for why the default is the other way round.
  opened = false;
}

/** Loose board shape for what is read back out of the store — asked of both
 *  serializeBoard() output and raw IndexedDB data (`unknown` until inspected). */
type BoardLike = {
  items?: unknown, trash?: unknown, settings?: unknown, timeline?: unknown, boards?: unknown, wallpaper?: unknown,
};

/** A string, or nothing. The narrowing the records below need at each key. */
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** A stored picture's record as writeSnapshot() wrote it, or null for none. */
function storedPicture(rec: unknown): Omit<StoredAsset, 'hash'> | null {
  if (!isRecord(rec) || !(rec.blob instanceof Blob)) return null;
  return { blob: rec.blob, ext: str(rec.ext), mime: str(rec.mime), name: str(rec.name) };
}

// ---------------------------------------------------------------------------
// IndexedDB working cache
// ---------------------------------------------------------------------------

const SESSION_KEY = 'session';
/** How often the background autosave writes, if anything has changed. */
const AUTOSAVE_MS = 20000;
let cacheOk = true;
/** True when caching is off deliberately (not-found board), not due to a write
 *  failure. Same latch as cacheOk, different error message. */
let suspended = false;
/** Last failure reason. Read via lastSaveFailure(), cleared by resetSessionLatches(). */
let lastFailure = '';
/** Whether the "some bytes are missing" toast has already been shown. */
let warnedIncomplete = false;
/** Failed writes in a row that were not a full store, and how long to wait
 *  after each before the next try. Past the last, the cache goes off. */
let failures = 0;
const RETRY_MS = [2000, 8000, 30000];

// ---------------------------------------------------------------------------
// One tab writes: tabs share one slot and each snapshot deletes pictures its
// board does not name. A Web Lock picks the writer; the others say their changes
// are not kept, and take over when it closes.
// ---------------------------------------------------------------------------

const LOCK = 'mbrd-session';
const OTHER_TAB = 'mbrd is open in another tab, and that is the tab this browser keeps - changes here are not saved until it closes';
/** Null until asked; then whether this tab holds the slot. */
let owner: boolean | null = null;
let claiming: Promise<boolean> | null = null;

/** The engine's lock manager, where there is one (Safari 15.4 and later). */
function lockManager(): LockManager | null {
  const nav = globalThis.navigator;
  return nav && 'locks' in nav && typeof nav.locks?.request === 'function' ? nav.locks : null;
}

/** Whether this tab may write the slot. Without Web Locks every tab may, as before. */
export function claimSlot(): Promise<boolean> {
  const locks = lockManager();
  if (!locks) return Promise.resolve(true);
  if (owner !== null) return Promise.resolve(owner);
  claiming ??= new Promise<boolean>(resolve => {
    // Held by a promise that never settles, so released only when the tab goes.
    locks.request(LOCK, { ifAvailable: true }, lock => {
      resolve(!!lock);
      return lock ? new Promise<never>(() => {}) : undefined;
    }).catch(() => resolve(true));
  }).then(got => {
    owner = got;
    if (!got) waitForSlot(locks);
    return got;
  });
  return claiming;
}

/** A second tab: say so, guard the close, and take the slot when it frees. */
function waitForSlot(locks: LockManager) {
  setRefused(true);
  toast(OTHER_TAB, 'error');
  void locks.request(LOCK, async () => {
    try {
      await takeSlot();
    } catch (err) {
      // Written over blind, the slot would lose the other tab's work.
      console.warn('[mbrd] could not take over from the other tab:', err);
      await holdUnreadable();
    }
    owner = true;
    if (!unreadable) {
      lastFailure = '';
      setRefused(false);
      toast('This tab is the one this browser keeps now');
      noteChange();
      void autosaveTick();
    }
    return new Promise<never>(() => {});
  }).catch(() => {});
}

/** Whether anything was done in this tab since its board came out of the store:
 *  an edit, or another board opened. Not isDirty(), which a stored board comes
 *  back with. */
let touched = false;
for (const evt of ['history', 'comments'] as const) bus.on(evt, () => { touched = true; });
bus.on('board:load', () => { touched = true; });

/**
 * The browser refused a write (distinct from the deliberate `!cacheOk` of the
 * not-found board, /patch, the bench and a wipe): the HUD keeps a mark and the
 * tab asks before closing. The beforeunload guard only lasts while this holds,
 * since it keeps the page out of the back-forward cache.
 */
let refused = false;

function guardClose(e: BeforeUnloadEvent) {
  if (!isDirty()) return;
  e.preventDefault();
  // The legacy half, which some engines still need to show the question.
  e.returnValue = '';
}

function setRefused(on: boolean) {
  if (refused === on) return;
  refused = on;
  paintGuard();
  bus.emit('save:refused', on);
}

/** Drops of photographs still being read, which no save can write down yet. */
let reading = 0;

function paintGuard() {
  // Not in the apps: there a beforeunload that answers closes nothing, and
  // silently, and the board is a file with its own save anyway.
  if (isDesktop()) return;
  if (refused || reading) globalThis.addEventListener?.('beforeunload', guardClose);
  else globalThis.removeEventListener?.('beforeunload', guardClose);
}

/** Ask before the tab closes until `done`: the save it would otherwise lean on waits for it too. */
export function guardWhile(done: Promise<unknown>) {
  reading++;
  paintGuard();
  void done.finally(() => { reading--; paintGuard(); });
}

/** Whether the browser has stopped keeping this board - see `refused`. */
export const saveRefused = () => refused;

/** Suppresses the first autosave announcement per board load. Two gates:
 *  `isDirty` (pan is not an edit) and `quiet` (a restored session bumps the
 *  generation but nobody touched it). Failures are already toasted by autosave(). */
let quiet = true;
const hushNextSave = () => { quiet = true; };

// Bump the change generation so a later save knows this edit is not yet on disk.
// This runs even while caching is off; the tick below is what gates on cacheOk.
const noteChange = () => { saveGen++; };

async function autosaveTick() {
  if (committedGen >= saveGen || !cacheOk) return;   // nothing new, or caching off
  const announce = isDirty() && !quiet;
  quiet = false;
  const ok = await autosave().catch(() => false);
  if (ok && announce && !unkept) bus.emit('autosaved');
}

/** The last save had nothing to keep, so there is no saving to announce. */
let unkept = false;

// Cooldown between background autosaves — bursts of edits coalesce into one
// write. Explicit Save (Ctrl+S) and pagehide bypass this.
const AUTOSAVE_COOLDOWN_MS = 5000;
let lastAutosaveAt = 0;
let coolTimer = 0;

function requestAutosave() {
  const wait = AUTOSAVE_COOLDOWN_MS - (Date.now() - lastAutosaveAt);
  if (wait <= 0) {
    lastAutosaveAt = Date.now();
    autosaveTick().catch(() => {});
  } else if (!coolTimer) {
    // Inside the cooldown: fire once when it lifts, catching the newest edit.
    coolTimer = setTimeout(() => {
      coolTimer = 0;
      lastAutosaveAt = Date.now();
      autosaveTick().catch(() => {});
    }, wait);
  }
}

/** What a snapshot needs, from the serialised board, optimiser originals
 *  included (an undo puts them back). The same walk cloud sync uploads from. */
const referencedHashes = (data: BoardLike) => boardHashes(data, heldHashes);

// ---------------------------------------------------------------------------
// Save coordinator: one writer at a time, looping while `saveGen` moved during
// the write, so no stale snapshot or sweep.
// ---------------------------------------------------------------------------
let saveGen = 0;         // bumped by every change worth a snapshot
let committedGen = -1;   // saveGen of the last durable write (-1: nothing yet)
let saving: Promise<boolean> | null = null;   // in-flight run, or null
let lastResult = false;  // result of the most recent completed run
/** Whether the store has been read. initSession() → false, restoreSession() →
 *  true. Used by boardSafety() alone — true by default so tests and manual
 *  loads are never in doubt. */
let opened = true;

/** Persist working state. Concurrent callers coalesce into one writer.
 *  Mid-write changes trigger a follow-up write. */
export function autosave() {
  const wanted = saveGen;
  if (!saving && committedGen >= wanted) return Promise.resolve(lastResult);
  if (!saving) saving = runSaves();
  return saving.then(() => (committedGen >= wanted ? lastResult : false));
}

async function runSaves() {
  try {
    for (;;) {
      const gen = saveGen;
      const ok = await writeSnapshot();
      lastResult = ok;
      if (ok) committedGen = gen;
      // Stop on failure - a full disk must not spin - or when no newer edit
      // landed while this write ran. Otherwise loop and write the newest.
      if (!ok || saveGen === gen) return ok;
    }
  } finally {
    saving = null;
  }
}

/** Wait for any in-flight save. Called before clearing the store so an
 *  in-flight write does not repopulate after the wipe. */
export async function drainSave() {
  if (saving) { try { await saving; } catch { /* not our result */ } }
}

/** New assets, then the snapshot, then delete the unreferenced, so a failure at
 *  any step leaves the previous snapshot whole (no multi-store transactions in
 *  idb.ts's file backend). */
async function writeSnapshot() {
  // Suspended at boot as well (main.ts), but that latch has doors that lift it
  // and this one has none: the benchmark's board is never the session.
  if (isBenchBoard()) {
    lastFailure = 'This is the benchmark board - nothing on it is saved';
    return false;
  }
  if (!cacheOk) {
    // Different message for suspended (deliberate) vs. broken (quota/block).
    lastFailure = suspended
      ? 'This address has no board of its own yet - put something on it, or export a file'
      : 'This browser will not store the board (full, or blocked) - export it to a file';
    return false;
  }
  // Not before the folder is known, or a write at start would put a copy of
  // the whole board back into the store.
  await d!.settled?.();
  // Nor before the photographs a drop landed unread have their ids (import/fill.ts).
  await settled();
  // The first thing on a new board makes its file. Refused, the store below
  // keeps the board instead.
  if (!d!.fileBacked?.()) await d!.saveFile?.();
  if (d!.fileBacked?.()) return writeToFile();
  if (!(await claimSlot())) {
    lastFailure = OTHER_TAB;
    return false;
  }
  try {
    unkept = !!(await d!.nothingToKeep?.());
    if (unkept) {
      // Out of the store as well, or what was on the board would be back.
      await idbDel('kv', SESSION_KEY);
      await idbClear('assets');
      lastFailure = '';
      failures = 0;
      return true;
    }
    // Read before the serialise, so no await falls between the id and the board.
    const boardId = await d!.boardId?.();
    // Serialise once — snapshot and asset set must describe the same board.
    // A drop that landed since the wait above is waited for in realIds().
    const data = await realIds(serializeBoard());
    const referenced = referencedHashes(data);
    const known = new Set(await idbKeys('assets'));
    const store = allAssets();

    // Collect missing hashes (board with a hole must not claim success).
    // Written in one batch — sequential transactions were too slow for large imports.
    const missing: string[] = [];
    const arriving: [IDBValidKey, unknown][] = [];
    for (const hash of referenced) {
      if (known.has(hash)) continue;
      const asset = store.get(hash);
      if (!asset) { missing.push(hash); continue; }
      arriving.push([hash, {
        blob: asset.blob, ext: asset.ext, mime: asset.mime, name: asset.name,
      }]);
    }
    await idbSetMany('assets', arriving);
    // Held in memory since the drop: from here on they are read out of the store.
    const held = [...referenced].filter(hash => store.get(hash)?.disk);
    for (const [i, rec] of (await idbGetMany('assets', held)).entries()) {
      const kept = storedPicture(rec);
      if (kept) letGo(held[i], kept.blob);
    }

    // Written even when incomplete (a partial snapshot beats none), but
    // returned as failure so the board stays dirty.
    await idbSet('kv', SESSION_KEY, {
      board: data,
      boardId: boardId ?? null,
      created: d!.created(),
      fileName: d!.fileName() || null,
      dirty: isDirty() || missing.length > 0,
      at: Date.now(),
      incomplete: missing.length > 0,
    });

    // Non-string keys cannot be content hashes — always unreferenced.
    await idbDelMany('assets',
      [...known].filter(key => typeof key !== 'string' || !referenced.has(key)));

    if (missing.length) {
      lastFailure = `${describeMissing(data, missing)} - the board cannot be saved complete`;
      // Once per run of trouble, not once per tick.
      if (!warnedIncomplete) {
        warnedIncomplete = true;
        toast(lastFailure, 'error', showMissing());
      }
      return false;
    }
    warnedIncomplete = false;
    lastFailure = '';
    failures = 0;
    return true;
  } catch (err) {
    // A full store is final. Anything else may be the engine having a bad
    // moment - a transaction aborted, a store closed under a version change -
    // so it is tried again a few times, further apart, before it is given up.
    const quota = isRecord(err) && err.name === 'QuotaExceededError';
    if (!quota && failures < RETRY_MS.length) {
      const wait = RETRY_MS[failures++];
      console.warn(`[mbrd] autosave failed, trying again in ${wait / 1000}s:`, err);
      lastFailure = 'The last save into this browser failed - it is being tried again';
      setTimeout(() => { void autosaveTick(); }, wait);
      return false;
    }
    // Quota, a private-mode refusal, or a failure that kept coming back: stop
    // trying and say so once.
    cacheOk = false;
    console.warn('[mbrd] autosave disabled:', err);
    lastFailure = 'This browser will not store the board (full, or blocked) - export it to a file';
    const deps = d!;
    toast(lastFailure, 'error', { label: 'Export', run: () => { void deps.exportBoard(); } });
    setRefused(true);
    return false;
  }
}

/** The apps: the store keeps the file and the view (a pan is no edit), and
 *  drops any pictures an older copy kept once the file holds the board. */
async function writeToFile() {
  if (!(await d!.saveFile!())) {
    lastFailure = 'The board could not be written to its file';
    return false;
  }
  lastFailure = '';
  unkept = false;
  try {
    const { pan, zoom } = board.view;
    await idbSet('kv', SESSION_KEY, { file: d!.filePath!(), view: { pan: { ...pan }, zoom }, at: Date.now() });
    const left = await idbKeys('assets');
    if (left.length) await idbDelMany('assets', left);
  } catch (err) {
    // The board is in its file. What failed is the note of where it is.
    console.warn('[mbrd] could not note which file the board is:', err);
  }
  return true;
}

/** Boot, in the apps: the board is its file, and the record says which. */
async function restoreFile(file: string, view: unknown) {
  if (!(await d!.reopen!(file))) return false;
  const pan = isRecord(view) && isRecord(view.pan) ? view.pan : null;
  if (isRecord(view) && pan) {
    board.view = { pan: { x: Number(pan.x) || 0, y: Number(pan.y) || 0 }, zoom: Number(view.zoom) || 1 };
  }
  return true;
}

/** "Show them" for missing files: select and frame the cards naming one. None
 *  for a lost cover or font. */
function showMissing(): ToastAction | undefined {
  const ids = board.items
    .filter(it => itemHashes(it).some(h => !getAsset(h)))
    .map(it => it.id);
  if (!ids.length) return undefined;
  return { label: 'Show them', run: () => bus.emit('reveal', ids) };
}

/** "2 items (photo.jpg, note) have no stored data", for a message. */
function describeMissing(data: BoardLike, hashes: string[]) {
  const wanted = new Set(hashes);
  const names: string[] = [];
  for (const item of docItems(data)) {
    const hash = isRecord(item.asset) ? str(item.asset.hash) : undefined;
    if (!hash || !wanted.has(hash)) continue;
    wanted.delete(hash);
    names.push(str(item.name) || str(item.type) || 'item');
  }
  // Missing hash may be a cover, original, or font — no item to name.
  if (!names.length) {
    return `${wanted.size} file${wanted.size === 1 ? '' : 's'} this board needs ` +
      `${wanted.size === 1 ? 'is' : 'are'} not stored`;
  }
  const shown = names.slice(0, 3).join(', ');
  const rest = names.length > 3 ? ` and ${names.length - 3} more` : '';
  return `${names.length} item${names.length === 1 ? '' : 's'} ` +
    `(${shown}${rest}) ${names.length === 1 ? 'has' : 'have'} no stored data`;
}

/** Restore the last working state. Returns true when a board was recovered. */
export async function restoreSession() {
  unreadable = false;
  try {
    // Comes back as `unknown` — narrowed one key at a time.
    const session = await idbGet('kv', SESSION_KEY);
    // The record is one for all the desktop's windows, and says where the last
    // of them to save was. So a window asks the shell for its own board first.
    const mine = await platform.windows?.mine().catch(() => null);
    if (mine?.path && d?.reopen) {
      return await restoreFile(mine.path, isRecord(session) && session.file === mine.path ? session.view : null);
    }
    if (mine?.blank) {
      await d?.adoptBoardId?.(uid('brd'));
      return false;
    }
    if (!isRecord(session)) return false;
    if (typeof session.file === 'string' && d?.reopen) return await restoreFile(session.file, session.view);
    const stored = session.board;
    if (!isRecord(stored) || !stored.items) return false;
    // Same referencedHashes() as the sweep — bin included. Previously only
    // checked `asset.hash`, missing covers, stills, and fonts.
    const needed = referencedHashes(stored);
    let lost = 0;
    // Chunked reads: one-at-a-time was hundreds of sequential round trips;
    // all-at-once removes the progress bar. Chunks give both speed and feedback.
    const CHUNK = 32;
    const list = [...needed];
    const job = busy('Restoring your board');
    try {
      for (let i = 0; i < list.length; i += CHUNK) {
        job.step(i, list.length);
        const slice = list.slice(i, i + CHUNK);
        const recs = await idbGetMany('assets', slice);
        recs.forEach((rec, k) => {
          const pic = storedPicture(rec);
          if (pic) putAsset(slice[k], pic.blob, pic);
          else lost++;
        });
      }
    } finally {
      job.end();
    }
    d!.setCreated(str(session.created) || null);
    // A switch names the next board at once, and the slot keeps the last one
    // until the next write. The snapshot's own id wins, or a later shelving
    // files this board over the other board's only copy.
    const id = str(session.boardId);
    if (id) await d!.adoptBoardId?.(id);
    loadBoard(stored);
    // Mark dirty if any assets were lost — the user needs to know before
    // they try to export.
    markDirty(!!session.dirty || lost > 0);
    if (lost) {
      console.warn(`[mbrd] ${lost} asset(s) missing from the working cache`);
      toast(`${lost} item${lost === 1 ? '' : 's'} came back without ${lost === 1 ? 'its' : 'their'} data`, 'error',
        showMissing());
    }
    return true;
  } catch (err) {
    console.warn('[mbrd] no session restored:', err);
    await holdUnreadable();
    return false;
  } finally {
    // Store has been read — boardSafety() can now give a definite answer.
    opened = true;
    touched = false;
  }
}

let unreadable = false;
/** Whether the last restoreSession() found a store it could not read, which is
 *  not the same as finding no board in it. */
export const restoreFailed = () => unreadable;

/** The store could not be read, so a board may still be in it: the blank one
 *  gets its own id and nothing is written to the web slot. */
async function holdUnreadable() {
  unreadable = true;
  await d?.adoptBoardId?.(uid('brd'));
  if (isDesktop()) return;
  cacheOk = false;
  lastFailure = 'Your board could not be read back, so nothing is saved over it - reload to try again';
  toast(lastFailure, 'error', { label: 'Reload', run: () => { platform.relaunch(); } });
  setRefused(true);
}

/** Took over the slot, which holds the other tab's last write. Untouched here:
 *  show it. Edited here: shelve it, and save this one as a board of its own. */
async function takeSlot() {
  if (!touched) { await restoreSession(); return; }
  const session = await idbGet('kv', SESSION_KEY);
  if (!isRecord(session) || !isRecord(session.board) || !session.board.items) return;
  // SAFETY: serializeBoard() in this app's other tab wrote it, and it is packed
  // as that tab would have packed it.
  await d?.shelve?.(session.board as PackedBoard, str(session.boardId) || uid('brd'), await storedAssets(session.board));
}

/** The pictures a stored board names, out of the store. */
async function storedAssets(stored: BoardLike) {
  const hashes = [...referencedHashes(stored)];
  const recs = await idbGetMany('assets', hashes);
  return hashes.flatMap((hash, i) => {
    const pic = storedPicture(recs[i]);
    return pic ? [{ hash, ...pic }] : [];
  });
}

/** Wipe working-cache stores. Throws on failure, so success is never claimed
 *  while data remains. */
export async function clearSession() {
  await idbClear('kv');
  await idbClear('assets');
  // The other boards: their list went with `kv`, so nothing could open them.
  await idbClear('library');
  // Matte cache too — a cut-out left after "clear everything" is that photo.
  await clearMatteCache();
}

/** The session record and the assets only: `kv` also holds the board list
 *  (library.ts). */
export async function clearBoardSlot() {
  // Another tab's board is in the slot, and its pictures.
  if (!(await claimSlot())) return;
  await idbDel('kv', SESSION_KEY);
  await idbClear('assets');
}

/** Delete SW caches and registration (app code, not user data). Best-effort —
 *  a failure here only leaves re-downloadable scripts behind. */
async function clearAppCaches() {
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(names.map(n => caches.delete(n)));
    }
    const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
    await Promise.all(regs.map(r => r.unregister()));
  } catch (err) {
    console.warn('[mbrd] could not clear app caches:', err);
  }
}

/** Wipe everything: board, assets, preferences, SW caches. Wider than New
 *  (keeps preferences) — this is "hand the machine back". Does not touch files
 *  on disk. Ends with a relaunch because too much in-memory state to reset. */
export async function clearAllData(): Promise<boolean> {
  // Not-found boards have nothing to clear — the dialog would ask about a
  // board the visitor was never shown.
  if (notUsersBoard()) {
    toast(isNotFoundBoard()
      ? 'This address has no board to clear - go to your board first'
      : 'This is the benchmark board - go back to your board first');
    return false;
  }
  const answer = await d!.prompt({
    title: 'Clear everything?',
    body: isDesktop()
      ? 'All of mbrd, not just this board: its list of boards, your cut-outs '
        + 'and every setting. Board files on this device stay.'
      : 'All of mbrd, not just this board: every board in this browser, your '
        + 'cut-outs and every setting. Boards exported to a file stay.',
    keep: board.items.length ? 'Export first' : '',
    cancel: 'Cancel',
    go: 'Delete it all',
  });
  if (answer === 'cancel') return false;
  // Export can fail or be cancelled — re-ask if so.
  if (answer === 'keep') return (await d!.exportBoard()) ? clearAllData() : false;

  // Stop saves before the wipe — a snapshot landing after clear would
  // repopulate the store.
  cacheOk = false;
  await drainSave();
  // Surface a failed wipe instead of reloading over it (AUD-03).
  try {
    await clearSession();
  } catch (err) {
    console.error('[mbrd] clear everything failed:', err);
    toast('Could not clear this browser’s storage: '
      + ((err instanceof Error && err.message) || String(err)), 'error');
    cacheOk = true;
    return false;
  }
  clearPrefs();
  await platform.auth.forget().catch(err => console.warn('[mbrd] the shell kept the Google sign-in:', err));
  // App code too — after session, since it is re-downloadable.
  await clearAppCaches();
  // Relaunch through the platform port (desktop relaunches the process).
  platform.relaunch();
  return true;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

export function initSessionStorage() {
  // 'trash': emptying the bin needs a gen bump or purged items come back.
  // 'view': not dirty, but must be snapshotted so the board reopens where left.
  // 'tour', 'audioOrder', 'timeline': nothing else says these, and on a board
  // that is dirty already markDirty() emits nothing.
  // `as const` so typos are caught at compile time.
  for (const evt of ['items', 'geom', 'item', 'settings', 'board', 'trash', 'view', 'comments', 'tour', 'audioOrder', 'timeline'] as const) {
    bus.on(evt, noteChange);
  }
  setInterval(requestAutosave, AUTOSAVE_MS);
  // Save promptly after committed actions. 'history' fires once per commit
  // (not during live drag), throttled to the 5s cooldown.
  bus.on('history', requestAutosave);
  bus.on('comments', requestAutosave);
  // A board load is not an edit — suppress the first autosave announcement.
  // The first edit is one, though, and its save is announced: an arriving board
  // clears its history before it says it has loaded.
  bus.on('history', () => { quiet = false; });
  bus.on('board:load', hushNextSave);
  bus.on('board:new', hushNextSave);
  // No standing beforeunload guard — autosave + pagehide flush already persist
  // the board. The one exception arms its own: see `refused`.
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// What the file half reaches for
// ---------------------------------------------------------------------------

/** Why the last write into this browser failed, or '' if it did not. */
export const lastSaveFailure = () => lastFailure;

/** Is the work safe? Synchronous, for errors.ts at crash time; 'unknown' rather
 *  than false comfort. The dirty flag ignores pans, which bump saveGen. */
export function boardSafety(): BoardSafety {
  // Suspended = not-found address, no work at risk.
  if (suspended) {
    return { state: 'unknown', detail: 'this address has no board of its own, so nothing here was being saved' };
  }
  if (!cacheOk) {
    return { state: 'unsaved', detail: 'your board is not being kept in this browser, export it to a file' };
  }
  if (owner === false && isDirty()) {
    return { state: 'unsaved', detail: 'another tab is the one this browser keeps, export this board to a file' };
  }
  // Still booting — what is in the store is not known yet.
  if (!opened) {
    return { state: 'unknown', detail: 'your board was still being read back, so what is in this browser is not known yet' };
  }
  // Every change is covered by a write that succeeded.
  if (committedGen >= saveGen && lastResult) return { state: 'saved' };
  // Nothing the person did is waiting, whatever the generation says.
  if (!isDirty()) return { state: 'saved' };
  // Save in flight — outcome not yet known.
  if (saving) return { state: 'unknown', detail: 'a save was still running, so the last few changes may not have landed' };
  return { state: 'unsaved' };
}

/** Stop writes so a closing board's autosave cannot repopulate after clear. */
export function suspendCache() {
  cacheOk = false;
  suspended = true;
}

/** Reset all latches (cacheOk, suspended, incomplete warning, failure reason).
 *  Previous failures belonged to the closed board — a fresh start should write. */
export function resetSessionLatches() {
  cacheOk = true;
  suspended = false;
  warnedIncomplete = false;
  lastFailure = '';
  failures = 0;
  // A second tab is still a second tab on a fresh board.
  setRefused(owner === false);
}

/** Clear `suspended` only (not `cacheOk`). After a failed handover the board
 *  may be half-restored — the writer must stay off, but the "no board of its
 *  own" message should stop applying. */
export function failHandover() {
  suspended = false;
}

// Board persistence, file half: picker, Save, Export, Open, New. This module
// owns the file handle; the browser's own copy is session.ts, which gets what
// it needs through initSession() at the foot and never imports back.

import { acrossTabs, extOf, uid, isRecord, plural as some, serial, shellWords } from '../util.ts';
import { isContent, isFurniture } from '../board-model.ts';
import { EXAMPLE_TITLE, isExampleId } from './example.ts';
import { toast, busy } from '../notify.ts';
// Platform abstraction — browser vs desktop file handling.
import { platform, isDesktop, fileNameOf } from '../platform/platform.ts';
import type { BoardVersion, DocumentRef, FolderBoard, PickSpec } from '../platform/platform.ts';
import { idbGet, idbSet, idbDel, idbKeys, idbGetMany } from './idb.ts';
import type { StoreName } from './idb.ts';
import {
  libraryIndex, putLibraryBoard, getLibraryBoard, removeLibraryBoard, hasLibraryBoard,
  trimLibrary, sweepLibrary, wouldTrim, setLibraryThumb, setLibraryTitle, SHELF_MAX,
  putSnapshot, snapshotsOf, getSnapshot,
} from './library.ts';
import type { LibraryEntry } from './library.ts';
import {
  board, serializeBoard, loadBoard, markDirty, isDirty, bus, mergeBoard, byId, select,
  defaultBoardTitle, isNotFoundBoard, isBenchBoard, notUsersBoard, hasContent, isDefaultTitle,
  fileTitle, setFileTitle, atTop, levelSwap, renameBoard, cleanBoardTitle, historyDepth, layCombined, timelinePlaying,
} from '../state.ts';
import { combine } from '../combine.ts';
import { normalizeBoard } from '../board-schema.ts';
import { planMerge } from '../merge.ts';
import { boardAssetHashes, packBoard, packBoardFile, unpackBoard, thumbnailFromTail, newerWriter, newerWriterOf, withoutOriginals, MIME } from './mbrd.ts';
import { VERSION } from '../version.js';
import type { PackedBoard } from './mbrd.ts';
import { layoutFromTail, deadBytes, readZipEntry } from './zip.ts';
import type { Parts, ZipLayout } from './zip.ts';
import { allAssets, assetBytes, clearAssets, getAsset, letGo, mendAssets, putAsset, realIds, setMender, settled } from './assets.ts';
import { viewingCopy } from './viewing-copy.ts';
import type { Asset } from './assets.ts';
import { fileNameFor, titleFromFileName, titleForOpenedBoard } from './naming.ts';
import {
  TRANSFER_EXT, isTransfer, readTransfer, packTransfer, inParts, boardPrint, settingsNow, applySettings,
} from './transfer.ts';
import type { Transfer } from './transfer.ts';
import { bringCutouts, cutoutsToMove } from './cutouts.ts';
import { freezePrefs } from '../prefs.ts';
// Session engine — handed deps through initSession(), never imports back.
import {
  initSession, autosave, drainSave, claimSlot, clearBoardSlot,
  initSessionStorage, lastSaveFailure, suspendCache,
  resetSessionLatches, restoreFailed,
} from './session.ts';
import type { PromptOptions } from './session.ts';
import { PROVIDER_IDS } from './cloud/provider.ts';
import {
  adoptedRow, baseFor, cloudAccount, cloudVersions, forgetSync, isLeftOut, keepAll, noteCurrentSync, noteShelf, noteUnsent, pullBoard,
  pushBoard, pushCard, remoteBoards, setLeftOut, syncedNow, syncFor, syncTable, writeBase, writeSyncRow,
} from './cloud/sync.ts';
import type { BoardSync, RemoteBoard } from './cloud/sync.ts';
import type { ShareProvider } from './cloud/provider.ts';

/** Dialog answer: one of the button names, or null. */
export type Prompt = (opts: PromptOptions) => Promise<string | null>;

/** Extract error message for toasts. */
const detailOf = (err: unknown) => shellWords(String(isRecord(err) ? err.message : undefined));

/** The one throw every picker and share sheet makes when it is dismissed. */
export const isAbort = (err: unknown) => isRecord(err) && err.name === 'AbortError';

/** Log and say that something failed. False, for a door to answer with. */
function failed(what: string, err: unknown) {
  console.error(err);
  toast(`${what}: ${detailOf(err)}`, 'error');
  return false;
}

/** A manifest's first-created stamp, or null when it is not text. */
const createdIn = (manifest: { created?: unknown }) =>
  (typeof manifest.created === 'string' && manifest.created) || null;

// Prompt injected (ui/ sits above storage in layering). Unset = 'cancel'.
// No "discard unsaved?" — Open/New shelve the outgoing board instead.
let prompt: Prompt = async () => 'cancel';
export function setPrompt(fn: Prompt | null | undefined) {
  prompt = typeof fn === 'function' ? fn : async () => 'cancel';
}

/** Whether the board on screen may give way to another: asked while people are on it
 *  (ui/live-host.ts). Injected, as prompt() is. */
let mayLeave: () => Promise<boolean> = async () => true;
export function setMayLeave(fn: () => Promise<boolean>) {
  mayLeave = fn;
}

/** Put words still being typed on the board, before it is filed. Injected, as prompt() is. */
let flushEdits: () => Promise<void> = async () => {};
export function setFlushEdits(fn: (() => Promise<void>) | null) {
  flushEdits = fn ?? (async () => {});
}

/** Update now, for the newer-board question. Injected (commands sit above storage). */
let updateNow: () => void = () => {};
export function setUpdateNow(fn: (() => void) | null | undefined) {
  updateNow = typeof fn === 'function' ? fn : () => {};
}

/** The board the newer-board question was asked about, kept across the update's restart. */
const REOPEN_KEY = 'reopen-after-update';

/** Kept by its path where it has one, so a file on disk is read fresh after
 *  the restart; by its bytes otherwise (a drop, a picked file on the web). */
async function keepForReopen(file: Blob, name: string, ref: DocumentRef | null) {
  const where = ref?.path ? { path: ref.path } : { blob: file };
  await idbSet('kv', REOPEN_KEY, { name, from: VERSION, ...where })
    .catch(err => console.warn('[mbrd] could not keep the board to reopen after the update:', err));
}

/**
 * Boot: open the board an update was asked for. A start on the version that
 * asked means no update happened, and the board is let go.
 */
export async function reopenAfterUpdate(): Promise<boolean> {
  const kept = await idbGet('kv', REOPEN_KEY).catch(() => null);
  if (!isRecord(kept)) return false;
  await idbDel('kv', REOPEN_KEY).catch(() => {});
  if (kept.from === VERSION) return false;
  const name = typeof kept.name === 'string' && kept.name ? kept.name : fileNameFor('board');
  if (typeof kept.path === 'string' && kept.path) {
    const ref: DocumentRef = { name: fileNameOf(kept.path), path: kept.path };
    if (!(await platform.files.exists(ref).catch(() => false))) {
      toast(`${name} has moved or been deleted, so it could not be reopened`, 'error');
      return false;
    }
    return openFile(await platform.files.read(ref), ref);
  }
  if (kept.blob instanceof Blob) return openFile(new File([kept.blob], name, { type: MIME }));
  return false;
}

/**
 * A board about to open, possibly saved by a newer mbrd: 'open', 'copy' (no
 * file behind it, since writing over it would drop what this build does not
 * understand) or 'stop'. Asked before the board on screen is filed.
 */
async function askIfNewer(file: Blob, name: string, ref: DocumentRef | null): Promise<'open' | 'copy' | 'stop'> {
  const theirs = await newerWriterOf(file);
  if (!theirs) return 'open';
  const answer = await prompt({
    title: 'Made in a newer mbrd',
    body: `${name} was saved by mbrd ${theirs}, and this is mbrd ${VERSION}. It may hold things `
      + 'this version cannot show. Opened anyway, the file is left as it is and your changes are '
      + 'saved to a new one.',
    go: 'Check for updates',
    keep: 'Open anyway',
    cancel: '',
    danger: false,
  });
  if (answer === 'keep') return 'copy';
  if (answer === 'go') {
    await keepForReopen(file, name, ref);
    updateNow();
  }
  return 'stop';
}

/** Said when a newer board opened as a copy without the question, because the
 *  manifest could only be read whole: the same outcome, said instead of asked. */
const copyNote = (name: string, app: unknown) =>
  `${name} was saved by mbrd ${newerWriter(app)}, so it is left as it is and your changes go to a new file`;

/** Board thumbnail for the shelf. Injected (ui/ sits above storage).
 *  Unwired → null, which is a shelf row without a picture. */
type ThumbMaker = () => Promise<string | null>;
let makeThumb: ThumbMaker = async () => null;
export function setBoardThumb(fn: ThumbMaker | null | undefined) {
  makeThumb = typeof fn === 'function' ? fn : async () => null;
}

/**
 * The picture of the board on screen, for its file and its shelf row. `gen` is
 * `edits` when it was taken. Emptied by every load; a door that brings a picture
 * puts it back (carryShot()).
 */
let shot: { url: string, gen: number, carried?: boolean } | null = null;
let shotFiled = true;
// Not a level change: the file's picture is the top board's, wherever one is.
bus.on('board:load', () => { if (!levelSwap()) { shot = null; shotFiled = true; } });

/** The picture a board arrived with, as the one its file already holds. */
function carryShot(url: string | null) {
  shot = url ? { url, gen: edits, carried: true } : null;
  shotFiled = true;
}

/** The board's picture, drawn again only if it has changed since the last, or
 *  if this run has not drawn it: the one it came with may be old or half drawn.
 *  A failed drawing keeps the last one: an old picture beats a blank. */
async function takeThumb() {
  // Inside a child the screen is not the file's picture; the last one is.
  if (!atTop() || (shot && !shot.carried && shot.gen === edits)) return shot?.url ?? null;
  // A photograph still being read would be decoded whole to be drawn this small.
  await settled();
  const gen = edits;
  const url = await makeThumb().catch(() => null);
  if (url) {
    // A board only looked at is not written for a better picture, or two
    // computers would take turns uploading it. Its next save carries it.
    if (url !== shot?.url && !(shot?.carried && shot.gen === gen)) shotFiled = false;
    shot = { url, gen };
  }
  return shot?.url ?? null;
}

/**
 * Redraw the picture if the board changed, for its shelf row and its file.
 * Only where nobody waits on a gesture: the autosave never draws.
 */
export async function refreshBoardThumb() {
  if (notUsersBoard()) return null;
  const id = await ensureBoardId();
  const url = await takeThumb();
  if (!url) return null;
  await setLibraryThumb(id, url).catch(() => {});
  if (folder && !shotFiled) await saveDocument();
  return url;
}

/** The save before the app goes away. False when the last changes are nowhere,
 *  which a desktop asks about before it closes. */
export async function saveBeforeLeaving(): Promise<boolean> {
  const kept = await autosave().catch(() => false);
  // The board's picture as it is leaving, into its file, so the board list
  // shows it next time. Apps only: a browser tab hides on every tab switch.
  if (folder) await refreshBoardThumb().catch(() => {});
  // The board's file too, on a desktop with a boards folder. A no-op elsewhere.
  const filed = await saveDocument().catch(() => false);
  return kept || (!!folder && filed) || !isDirty() || notUsersBoard();
}

/** File picker spec for .mbrd. Two accept lists because iOS UTI resolution
 *  greys out unknown extensions — octet-stream keeps the door open. */
const PICK_SPEC: PickSpec = {
  types: [{ description: 'mbrd board', accept: { [MIME]: ['.mbrd'] } }],
  accept: '.mbrd,application/zip,application/octet-stream',
  mode: 'mbrd',
};

/** The file this board is, when it is one. A DocumentRef (not a raw handle) —
 *  web: name + handle in platform.ts; desktop: name + path; Safari: name only. */
let doc: DocumentRef | null = null;
/** First-created timestamp, carried across saves of the same board. */
let created: string | null = null;

/** The shell's title bar, or the tab's title on the web. */
function reportDocument() {
  platform.setDocument({
    title: fileTitle(), ref: doc, dirty: isDirty(),
    owned: !notUsersBoard() && (!isDefaultTitle(fileTitle()) || hasContent()),
  });
}
bus.on('board', reportDocument);
bus.on('board:load', reportDocument);
bus.on('items', reportDocument);

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

/** Something of the person's own is on the board or in its bin: a fence counts,
 *  the title card, the hints, the TV and the example's cards do not. Nor does a
 *  note with no words: it is one still being written, which may be discarded. */
const hasOwn = () => !atTop() || board.comments.length > 0
  || [...board.items, ...board.trash.map(t => t.item)].some(it => !isFurniture(it) && !isExampleId(it.id)
    && !(it.type === 'note' && !String(it.meta.text ?? '').trim()));

/**
 * An empty board, or the example as it came, is never stored: no file, no shelf
 * row, no session. One that is stored already goes on saving, or what was
 * deleted from it would be back at the next start.
 */
async function nothingToKeep() {
  return !hasOwn() && !doc?.path && !(await hasLibraryBoard(await ensureBoardId()));
}

/** nothingToKeep(), for the interface. */
export async function notKeptYet() {
  await adopted;
  return nothingToKeep();
}

/** The example board is on screen and nothing was added to it yet. */
let example = false;
bus.on('board:load', () => { if (!levelSwap()) example = board.items.some(it => isExampleId(it.id)) && !hasOwn(); });
// 'item' for a new note, which is something once its words are in it.
for (const evt of ['items', 'item'] as const) {
  bus.on(evt, () => {
    if (!example || !hasOwn()) return;
    example = false;
    // Only the name it came with: one the person gave it stays.
    if (board.title === EXAMPLE_TITLE) setFileTitle(defaultBoardTitle());
  });
}

/** Ask for durable storage, once: WebKit may evict best-effort origins. The
 *  answer affects the receipt, never whether the save succeeded. */
let persistent: boolean | null = null;   // null: not asked yet; else the engine's answer

async function ensurePersistence() {
  if (persistent !== null) return persistent;
  const store = navigator.storage;
  if (!store || typeof store.persist !== 'function') { persistent = false; return persistent; }
  try {
    persistent = (await store.persisted?.()) || (await store.persist());
  } catch {
    persistent = false;   // an engine that refuses to answer is not a durable one
  }
  return persistent;
}

/**
 * On the web the browser's store is the only copy until a file is saved, so
 * after this many edits with none written, one toast per board offers it.
 */
const NUDGE_EDITS = 40;
let sinceCopy = 0;
let nudged = false;
bus.on('history', () => {
  if (isDesktop() || notUsersBoard()) return;
  void ensurePersistence();
  if (++sinceCopy < NUDGE_EDITS || nudged || !hasContent() || !hasOwn()) return;
  nudged = true;
  toast('This board is kept only in this browser - save a copy as a file to keep it safe', '',
    { label: 'Save a copy', run: () => { void exportBoard(); } });
});
bus.on('board:load', () => { if (!levelSwap()) { sinceCopy = 0; nudged = false; } });

/** For "Is my work saved?", so it never asks for the permission. `persisted` is null
 *  until somebody has asked. */
export async function storageReport() {
  const est = await navigator.storage?.estimate?.().catch(() => null) || null;
  return {
    persisted: persistent,
    used: typeof est?.usage === 'number' ? est.usage : null,
    quota: typeof est?.quota === 'number' ? est.quota : null,
  };
}

/** One storage source (e.g. `idb:library`, `cache:mbrd-v263`).
 *  `what` is a machine name, not a label: it goes to the console. */
export type StorageSlice = { what: string, bytes: number, count: number };

/** Approximate bytes of a stored value: enough to tell which store is big. */
function weigh(value: unknown, seen: Set<object>): number {
  if (value == null) return 1;
  if (typeof value === 'string') return value.length;
  if (typeof value === 'boolean') return 1;
  if (typeof value === 'number') return 8;
  if (typeof value !== 'object') return 8;
  if (value instanceof Blob) return value.size;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  // A structured clone may carry a cycle even though nothing here writes one.
  if (seen.has(value)) return 0;
  seen.add(value);
  let n = 0;
  if (Array.isArray(value)) {
    for (const v of value) n += weigh(v, seen);
    return n;
  }
  for (const [k, v] of Object.entries(value)) n += k.length + weigh(v, seen);
  return n;
}

/** One store of the `mbrd` database, weighed. Unreadable reads as empty. */
async function weighStore(store: StoreName): Promise<StorageSlice> {
  try {
    const keys = await idbKeys(store);
    const values = await idbGetMany(store, keys);
    const seen = new Set<object>();
    let bytes = 0;
    for (const v of values) bytes += weigh(v, seen);
    return { what: `idb:${store}`, bytes, count: keys.length };
  } catch {
    return { what: `idb:${store}`, bytes: 0, count: 0 };
  }
}

/** One slice per cache, origin-wide. More than one `mbrd-*` row means a worker
 *  that never activated. */
async function weighCaches(): Promise<StorageSlice[]> {
  const store = globalThis.caches;   // absent on an insecure origin
  if (!store) return [];
  const out: StorageSlice[] = [];
  for (const name of await store.keys()) {
    const cache = await store.open(name);
    const reqs = await cache.keys();
    let bytes = 0;
    for (const req of reqs) {
      const res = await cache.match(req);
      if (!res) continue;
      const len = Number(res.headers.get('content-length'));
      bytes += Number.isFinite(len) && len > 0 ? len : (await res.blob()).size;
    }
    out.push({ what: `cache:${name}`, bytes, count: reqs.length });
  }
  return out;
}

/** `rest` is the estimate minus what was measured: padding, overhead, and other
 *  databases, which cannot be opened without their version. */
export async function storageBreakdown() {
  const { persisted, used, quota } = await storageReport();
  const stores: StoreName[] = ['kv', 'assets', 'library', 'matte'];
  const slices = [
    ...await Promise.all(stores.map(weighStore)),
    ...await weighCaches().catch(() => []),
  ];
  const measured = slices.reduce((n, s) => n + s.bytes, 0);
  let others: string[] = [];
  try {
    // Chrome and Safari list them; Firefox has no such method and answers with
    // the empty list, which reads as "nothing else here" rather than as a hole.
    const dbs = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
    others = dbs.map(d => d.name || '').filter(name => name && name !== 'mbrd');
  } catch { others = []; }
  slices.sort((a, b) => b.bytes - a.bytes);
  // `persisted` travels along: two calls could disagree.
  return { slices, measured, others, persisted, used, quota, rest: used == null ? null : used - measured };
}

/** Save to IndexedDB (same store as autosave, flushed immediately). */
export async function saveBoard() {
  const ok = await autosave();
  if (!ok) {
    // autosave() throttles its own errors for background use. Save is explicit —
    // always give an answer.
    toast(lastSaveFailure() || 'Could not save in this browser', 'error');
    return false;
  }
  markDirty(false);
  // Receipt reflects actual durability — non-persistent (common on Safari)
  // tells the user to export for a durable copy.
  // Firefox asks the person, and a question left open must not hold Save: until
  // it is answered the copy is not durable.
  const durable = await Promise.race([
    ensurePersistence(), new Promise<false>(done => { setTimeout(() => done(false), 500); }),
  ]);
  if (durable) toast('Saved in this browser');
  else {
    toast('Saved in this browser. Export a file to keep a durable copy', '',
      { label: 'Export', run: () => { void exportBoard(); } });
  }
  return true;
}

/** `pickNew` forces the picker. `copy` writes a new file without binding or
 *  renaming the board, which stays unsaved. `save` is the apps' Save, which
 *  says "Saved" rather than "Exported". */
export async function exportBoard({ pickNew = false, copy = false, save = false } = {}) {
  // Desktop: native dialog. Safari/Firefox: no picker, every export is a download.
  const picking = platform.files.canPick();
  try {
    // Picker runs first: choosing a filename renames the board, and the packed
    // title must match. Cancel throws AbortError before any state moves.
    const picked = picking && (copy || pickNew || !doc);
    let copyTo: DocumentRef | null = null;
    if (picked && copy) copyTo = await platform.files.pickSave(fileNameFor(fileTitle()), PICK_SPEC);
    else if (picked) {
      doc = await platform.files.pickSave(fileNameFor(fileTitle()), PICK_SPEC);
      reportDocument();
    }
    // Only a name chosen now renames the board: a rename made since the last
    // pick must survive the next export to the same file.
    if (picked && !copy) setFileTitle(titleFromFileName(doc!.name));

    let gen = edits;
    // Busy strip after the picker — packing is the slow half, and showing
    // "working" over a file browser would be a lie.
    const job = busy('Packing the board');
    try {
      await settled();
      // An edit made while the pack runs is not in the file.
      gen = edits;
      const data = serializeBoard();
      // Port writes to handle or downloads. `data.title` for the fallback name
      // (no picker = no rename). `picking &&` keeps the two paths distinct —
      // a stale doc must not write to a file the user never picked. In turn
      // with the file timer, which writes the same file (saveDocument()).
      const target = copyTo ?? (picking && doc ? doc : { name: fileNameFor(data.title) });
      await inTurn(() => writeBoardFile(target, data, {
        allowMissing: false,
        whole: picked,
        picked,
        compact: true,
        copy: !!copyTo,
        writing: () => { if (picking) job.label('Writing the file'); },
      }));
    } finally {
      job.end();
    }

    // Exporting is also a save — bytes are on disk. A copy is not: the
    // board's own file is as unsaved as it was.
    if (!copyTo && edits === gen) markDirty(false);
    sinceCopy = 0;
    toast((save ? 'Saved ' : 'Exported ') + (copyTo?.name ?? (picking && doc ? doc.name : fileNameFor(fileTitle()))));
    return true;
  } catch (err) {
    return isAbort(err) ? false : failed(save ? 'Save failed' : 'Export failed', err);
  }
}

/** Write a non-.mbrd blob to disk (PNG, PDF). Uses the same write path as
 *  export but never touches the document or picker spec. */
export function saveBlob(blob: Blob, name: string) {
  return platform.files.write({ name }, blob);
}

/** The OS share sheet, or exportBoard() where files cannot be shared. */
export async function shareBoard() {
  try {
    await settled();
    const { blob, manifest } = await packBoard(serializeBoard(), { created, thumb: shot?.url });
    created = manifest.created;
    const file = new File([blob], fileNameFor(fileTitle()), { type: MIME });
    // canShare({files}) is the real probe — a browser can have share() for
    // text but refuse files.
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: fileTitle() });
      return true;
    }
    return exportBoard();
  } catch (err) {
    return isAbort(err) ? false : failed('Share failed', err);
  }
}

/** A board that is not the one on screen, filed as one of this device's own: a guest's
 *  copy (ui/live-copy.ts). `id` is an earlier copy to write over. */
export async function fileCopy(blob: Blob, title: string, thumb: string | null, id = copyId(null)) {
  await fileNewBoard(id, blob, title, thumb);
  return id;
}

/** Pack for a share link. Throws on failure, unlike Export and Share, so the
 *  uploader catches once. `viewing` packs the lighter viewing copy. */
export async function packForShare({ history, viewing = false }: { history: boolean, viewing?: boolean }) {
  await settled();
  let data = serializeBoard();
  if (!history) delete data.timeline;
  if (viewing) data = viewingCopy(data, hash => !!getAsset(hash));
  const { blob, manifest } = await packBoard(data, { created, thumb: shot?.url });
  created = manifest.created;
  return { blob, name: fileNameFor(data.title) };
}

// ---------------------------------------------------------------------------
// Open
// ---------------------------------------------------------------------------

/** Pick and open a .mbrd. Picker runs first — no confirmation until a file
 *  is actually in hand (openFile() handles that). */
export async function openBoard() {
  try {
    // Both picker implementations (FSA and hidden <input>) are behind this call.
    const { file, ref } = await platform.files.pickOpen(PICK_SPEC);
    return await openFile(file, ref);
  } catch (err) {
    return isAbort(err) ? false : failed('Open failed', err);
  }
}

/** The one door that replaces the board with a file. Shelves the current board
 *  before unpacking, because withFreshAssets() swaps the asset store. A transfer
 *  file is no board and is brought in instead, outside this turn: it ends by
 *  switching to one, which takes a turn of its own. */
export async function openFile(file: File, ref: DocumentRef | null = null): Promise<boolean> {
  const opened = await swapTurn(async () => ((await isTransfer(file)) ? null : replaceWithFile(file, ref)));
  return opened ?? bringTurn(() => bringTransfer(file, ref));
}

async function replaceWithFile(file: File, ref: DocumentRef | null) {
  try {
    // The board on screen, asked for again: `file` was read before its last
    // edits were written, so loading it would undo them, unless the disk changed.
    const isOpen = () => !!ref?.path && !!doc?.path && pathKey(ref.path) === pathKey(doc.path);
    if (isOpen()) {
      if (folder && !(await saveDocument())) return false;
      if (doc && isOpen() && !(await changedElsewhere(doc))) {
        toast(file.name + ' is open already');
        return true;
      }
    }
    // Two windows on one file would write over each other.
    if (ref?.path && await platform.windows?.show(ref.path)) return true;
    const fate = await askIfNewer(file, file.name, ref);
    if (fate === 'stop') return false;
    let copy = fate === 'copy';
    // If the outgoing board couldn't be shelved, refuse — opening would destroy it.
    if (!(await shelveCurrent('', { same: isOpen() && !copy }))) return false;
    // Unpack and load inside the same transaction — committing assets before
    // loadBoard() succeeds would leave the old items pointing at revoked URLs.
    const job = busy('Opening ' + file.name);
    // Set inside the transaction, read in finally to decide shelf-row ownership.
    let opened = false;
    try {
      return await withFreshAssets(async () => {
        // A file the shell read is the app's own copy, and its pictures stay
        // where they are in it (readZipBlob()). A picked or dropped File is not.
        const { manifest, board: data, thumb } = await unpackBoard(file, { owned: isDesktop() && !!ref?.path });
        // manifest.app decides whether the stored title needs its underscores
        // decoding - see titleForOpenedBoard(). The field was documented as
        // informational; this is the one thing that reads it.
        const unasked = !copy && !!newerWriter(manifest.app);
        if (unasked) copy = true;
        // A file already on the shelf keeps its row; a copy gets its own.
        // Found before the load: nothing may be awaited between the board, its
        // file and its id changing.
        const row = await rowForFile(ref);
        const id = copy || !row ? copyId(row) : row;
        loadBoard({ ...data, title: titleForOpenedBoard(data.title, file.name, manifest.app) });
        carryShot(thumb);
        // A copy has no file, so the next save makes one rather than writing this.
        doc = copy ? null : ref;
        seen = seenAs(doc, file);
        const idKept = setCurrentBoardId(id);
        reportDocument();
        created = createdIn(manifest);
        opened = true;
        toast(unasked ? copyNote(file.name, manifest.app) : 'Opened ' + file.name);
        await idKept;
        return true;
      });
    } finally {
      job.end();
      // Latches belong to the outgoing board (same as switchBoard/New).
      resetSessionLatches();
      // With a boards folder, file it now: a drop or a share link has no file.
      if (opened && folder) {
        if (doc?.path) await fileRow().catch(err => console.warn('[mbrd] no row for the file:', err));
        else await saveDocument();
      }
    }
  } catch (err) {
    return failed('Could not open that file', err);
  }
}

/** A share link: fetched anonymously, then openFile(). The provider is loaded
 *  dynamically, which keeps this module off the OAuth graph. */
export async function openSharedBoard(ref: { provider: string, id: string }) {
  const job = busy('Fetching the shared board');
  try {
    const { shareProvider } = await import('./cloud/cloud.ts');
    const provider = shareProvider(ref.provider);
    if (!provider) {
      // Unknown provider — either this build doesn't know it or it's not configured.
      toast('This app cannot open that kind of share link', 'error');
      return false;
    }
    const blob = await provider.download(ref.id);
    // The name shows only where board.json has no title.
    const file = new File([blob], fileNameFor('shared board'), { type: MIME });
    return await openFile(file);
  } catch (err) {
    return failed('Could not open the shared board', err);
  } finally {
    job.end();
  }
}

// ---------------------------------------------------------------------------
// The cloud copy: here because it needs the board id, serialiser and board swap.
// The algorithm is cloud/sync.ts, which knows no app state.
// ---------------------------------------------------------------------------

/** Which board is on screen, for the sync table to file it under. */
export const currentBoardId = () => ensureBoardId();

/** Whether this board is kept in the cloud; also updates the synchronous mirror
 *  syncedNow() (cloud/sync.ts). */
export async function boardSyncState() {
  const row = await syncFor(await ensureBoardId());
  noteCurrentSync(row);
  return row;
}

/** Whether a board with no copy up there gets one by itself: every board is
 *  kept, this one is not left out, and there is something on it. */
export async function startsSyncing() {
  return keepAll() && !notUsersBoard() && hasContent() && hasOwn() &&!isLeftOut(await ensureBoardId());
}

/** Edits this run by board id, for whether a push sent all of them. */
const changes = new Map<string, number>();
function noteChanged() {
  if (notUsersBoard() || !boardId) return;
  changes.set(boardId, (changes.get(boardId) ?? 0) + 1);
  void noteUnsent(boardId).catch(err => console.warn('[mbrd] could not note an unsent edit:', err));
}
// At the edit, not at the save: a tab closed in between still stores it. Empty
// stacks are a board arriving (clearHistory()), and what is no step, a setting,
// is heard at the autosave.
bus.on('history', () => { const { undo, redo } = historyDepth(); if (undo || redo) noteChanged(); });
bus.on('autosaved', noteChanged);

type PushAsk = {
  force?: boolean,
  /** Asked for by hand: it starts a board that has no copy up there. */
  start?: boolean,
  /** Only look for a newer copy, and send what is unsent. */
  check?: boolean,
  onProgress?: (done: number, total: number) => void,
};

/**
 * Push the board on screen. The row is written only after the push lands, and
 * never on a conflict. `force` only after a person said overwrite. One push at
 * a time: two that overlap both pass the conflict check and one wins silently.
 */
export function pushBoardToCloud(how: PushAsk = {}) {
  // A plain push that is still waiting will serialise the board when it
  // starts, so a second one behind it would only upload the same board again.
  const plain = !how.force && !how.start && !how.onProgress;
  if (plain && waitingPush) return waitingPush;
  const run: ReturnType<typeof pushOnce> = askedTurn(() => {
    if (waitingPush === run) waitingPush = null;
    return pushOnce(how);
  });
  if (plain && !how.check) waitingPush = run;
  return run;
}

/** Cloud pushes, one after another. */
const cloudTurn = serial();
/** Work waiting behind a push that is not sendShelf()'s own, which then gives way. */
let asked = 0;
export function askedTurn<T>(work: () => Promise<T>): Promise<T> {
  asked++;
  return cloudTurn(() => { asked--; return work(); });
}
/** One push of a board at a time in every tab and window, or the second takes
 *  the first for another device's. */
const boardTurn = <T>(id: string, work: () => Promise<T>) => acrossTabs('mbrd-cloud-board-' + id, work);
/** A plain push queued behind another and not started yet, for sharing. */
let waitingPush: ReturnType<typeof pushOnce> | null = null;

/** The provider a board goes to, signed in, or a throw that says why not. */
async function cloudFor(providerId: string) {
  const { shareProvider } = await import('./cloud/cloud.ts');
  const provider = shareProvider(providerId);
  if (!provider) throw new Error('that cloud account is not available in this build');
  if (!provider.signedIn()) throw new Error(`sign in to ${provider.label} first`);
  return provider;
}

/** The board's title and picture, for the other devices' lists. Drawn only for
 *  a board that has no picture yet. */
async function cardOf(id: string) {
  const thumb = shot?.url ?? (await libraryIndex()).find(e => e.id === id)?.thumb ?? await takeThumb();
  return { title: fileTitle(), thumb };
}

/** Null for a board that is not to be kept: a push queued behind a Stop must not
 *  upload and write the row back. */
async function pushOnce({ force, start, check, onProgress }: PushAsk) {
  if (notUsersBoard()) return null;
  // Behind any board still arriving, and read together: a swap in between would
  // send one board under another's id.
  const it = await oneDoor(async () => {
    const id = await ensureBoardId();
    const known = await syncFor(id);
    if (!known && !start && !(await startsSyncing())) return null;
    const card = await cardOf(id);
    await settled();
    const was = changes.get(id);
    return { id, known, card, was, data: withoutOriginals(await realIds(serializeBoard())) };
  });
  if (!it) return null;
  const { id, card } = it;
  const provider = await cloudFor(it.known?.provider ?? PROVIDER_IDS[0]);
  return boardTurn(id, async () => {
    // Again, now that no other tab is sending it.
    const known = await syncFor(id);
    if (it.known && !known) return null;
    // The row is the other tab's as much as this one's, so what that tab sent
    // reads as seen here, and the older board here would go over it.
    if (await otherTabFiled(id)) {
      if (onProgress) toast('This board is open or was changed in another tab, and that one sends it to Drive', 'error');
      return null;
    }
    const out = await pushBoard(provider, id, it.data, { known, force, check, card, onProgress });
    // Only once it landed, and never on a conflict, so the next asks again.
    if (out.ok) await landed(id, out.row, it.was, it.data);
    else if ('gone' in out) await dropSync(id);
    return out;
  });
}

/** File a push: its row, and the board as both sides now have it. `was`: the
 *  edits counted when the board was read. */
async function landed(id: string, row: BoardSync, was: number | undefined, data: PackedBoard) {
  await keepRow(id, row, was);
  unsendable.delete(id);
  if (!(await baseFor(id, row.seen))) await writeBase(id, row.seen, data);
}

async function keepRow(id: string, sentRow: BoardSync, was: number | undefined) {
  const row = { ...sentRow, sent: sentRow.sent && changes.get(id) === was };
  await writeSyncRow(id, row);
  if (id === boardId) noteCurrentSync(row);
}

// ---------------------------------------------------------------------------
// The boards that are not on screen, sent in the background one at a time: with
// every board kept, those never sent; and any left with something unsent.
// ---------------------------------------------------------------------------

function shelfStep(at: number, total: number) {
  noteShelf(at ? { at, total } : null);
  bus.emit('cloud:shelf');
}

/** Boards not tried again this run: unreadable, too big to open unasked, or
 *  different up there, which is settled when they are opened. In one account. */
const unsendable = new Set<string>();
let unsendableIn = '';

function needsSending(b: BoardEntry, known: BoardSync | undefined) {
  // `online`: reading the file would download it.
  if (b.current || b.elsewhere || b.online || unsendable.has(b.id) || isLeftOut(b.id)) return false;
  if (!known) return keepAll();
  // From before boards had a card, its title and picture alone.
  if (known.sent && !b.newer) return !known.card;
  return b.at > known.at;
}

let shelfTurn: Promise<void> | null = null;
/** Send what the list of boards holds and Drive does not. Quiet, and it gives
 *  way to the board on screen. */
export function pushShelf(): Promise<void> {
  return shelfTurn ??= acrossTabs('mbrd-cloud-shelf', sendShelf).finally(() => { shelfTurn = null; });
}

async function sendShelf() {
  if (notUsersBoard()) return;
  const { shareProvider } = await import('./cloud/cloud.ts');
  const provider = shareProvider(PROVIDER_IDS[0]);
  const online = () => !!provider?.signedIn() && !(typeof navigator !== 'undefined' && navigator.onLine === false);
  if (!provider || !online()) return;
  if (unsendableIn !== cloudAccount()) { unsendableIn = cloudAccount(); unsendable.clear(); }
  const table = await syncTable();
  const wants = (await listBoards()).filter(b => needsSending(b, table[b.id]));
  if (!wants.length) return;
  const there = new Map((await remoteBoards(provider)).map(r => [r.boardId, r.modifiedTime]));
  const boards = wants.filter(b => {
    const same = (there.get(b.id) ?? null) === (table[b.id]?.seen ?? null);
    if (!same) unsendable.add(b.id);
    return same;
  });
  let missed = 0;
  try {
    for (let i = 0; i < boards.length && online();) {
      shelfStep(i + 1, boards.length);
      try {
        await cloudTurn(() => sendBoard(provider, boards[i]));
      } catch (err) {
        // Gave way: again, behind what was waiting.
        if (isAbort(err)) continue;
        if (!online()) break;
        console.warn('[mbrd] a board could not be sent to the cloud:', err);
        unsendable.add(boards[i].id);
        missed++;
      }
      i++;
    }
  } finally {
    if (boards.length) shelfStep(0, 0);
  }
  if (missed) toast(`${some(missed, 'board')} could not be sent to ${provider.label}. Open ${missed === 1 ? 'it' : 'one'} to try again`, 'error');
}

async function sendBoard(provider: ShareProvider, b: BoardEntry) {
  // Kept on the entry, or a second go at this board makes a second row.
  const id = b.id = await rowIdOf(b);
  await boardTurn(id, async () => {
    const known = await syncFor(id);
    // Opened, left out or stopped since the list was read.
    if (id === boardId || isLeftOut(id) || (!known && !keepAll())) return;
    const title = b.title || 'Untitled board';
    const was = changes.get(id);
    if (known?.sent && !b.newer) {
      const row = await pushCard(provider, known, { title, thumb: b.thumb ?? (b.path ? await boardFileThumb(id, b.path, b.at) : null) });
      if (row) await keepRow(id, row, was);
      return;
    }
    const blob = b.path ? await platform.files.read({ name: fileNameOf(b.path), path: b.path }) : await getLibraryBoard(id);
    if (!blob) throw new Error('it is not on the shelf');
    const held = new Map<string, Asset>();
    const { board: read, thumb } = await unpackBoard(blob, { owned: true, into: held });
    // Nothing on it, so nothing to keep: not asked about again this run.
    if (!Array.isArray(read.items) || !read.items.some(isContent)) { unsendable.add(id); return; }
    // The row's name wins, as when the board is opened.
    // SAFETY: a stored board.json, checked by unpackBoard(). It goes up as it is and is
    // normalised by whoever opens it; boardAssetHashes() checks every value it reads.
    const data = { ...read, title } as PackedBoard;
    const out = await pushBoard(provider, id, data, {
      known, card: { title, thumb: (b.newer ? null : b.thumb) ?? thumb }, held: hash => held.get(hash), stop: () => asked > 0,
    });
    if (out.ok) await landed(id, out.row, was, data);
    else unsendable.add(id);
  });
}

/** What is already up there stays. With every board kept, this one is left out,
 *  or its next edit would send it again. */
async function dropSync(id: string) {
  if (keepAll()) setLeftOut(id, true);
  await forgetSync(id);
  if (id === boardId) noteCurrentSync(null);
}

/** Keep the board on screen up there from now on, one left out before included. */
export async function startSyncingBoard(how: PushAsk = {}) {
  setLeftOut(await ensureBoardId(), false);
  return pushBoardToCloud({ ...how, start: true });
}

/** In turn with the pushes, or one in flight lands after it and writes the row
 *  back. */
export function stopSyncingBoard(): Promise<void> {
  // Queued before anything is awaited, so a push asked for after it waits behind it.
  return askedTurn(async () => dropSync(await ensureBoardId()));
}

/** The id a board on the list goes by. A file with no row yet gets one, or
 *  opening it would give it another. */
async function rowIdOf(b: LibraryEntry) {
  if (!b.id.startsWith(FILE_ID)) return b.id;
  const id = uid('brd');
  await putLibraryBoard(id, null, { title: b.title, at: b.at, thumb: b.thumb, path: b.path });
  return id;
}

/** Leave a board on the list out of Drive, or let it in again. */
export async function leaveOutOfCloud(b: LibraryEntry, out: boolean) {
  const id = await rowIdOf(b);
  setLeftOut(id, out);
  if (out) await askedTurn(() => dropSync(id));
  else bus.emit('cloud:look');
}

/** Move a board's copy up there to the trash. In turn with the pushes, as a
 *  Stop is. */
export function deleteCloudBoard(id: string, cloudFolder: string): Promise<void> {
  return askedTurn(async () => {
    const { store } = await cloudFor(PROVIDER_IDS[0]);
    await store?.trash(cloudFolder);
    await forgetSync(id);
  });
}

/** An id for a copy of a board, left out of the cloud as the board itself is. */
function copyId(from: string | null | undefined) {
  const id = uid('brd');
  if (from && isLeftOut(from)) setLeftOut(id, true);
  return id;
}

/**
 * Open a cloud board over the one on screen, with openFile()'s shelve-and-swap.
 * The pull is inside the transaction: pullBoard() registers what it downloads
 * through putAsset(), into the store that must survive.
 */
export function openCloudBoard(remote: RemoteBoard) {
  return swapTurn(() => replaceWithCloud(remote));
}

/**
 * The newer copy of the board on screen, taken in its place: the same board, in
 * the same file. Unasked only while nothing here is unsent. `asked` after a
 * person chose it, and what was here is then kept as a board of its own.
 */
export function takeCloudCopy(remote: RemoteBoard, { asked = false } = {}) {
  return swapTurn(async () => (boardId === remote.boardId ? replaceWithCloud(remote, asked ? 'keep' : 'unless-edited') : false));
}

/** True while such a copy loads: the same board, so the view stays where it is. */
let refreshing = false;
export const isRefresh = () => refreshing;

/** What was on screen, beside the board that replaces it. */
async function keepBeside(id: string) {
  const blob = doc?.path ? await platform.files.read(doc) : await getLibraryBoard(id);
  if (!blob) throw new Error('what is here could not be kept first');
  await fileNewBoard(copyId(id), blob, `${fileTitle()} (before Drive)`, shot?.url);
}

/** `version` opens an earlier one of `remote`, under a title of its own. */
async function replaceWithCloud(
  remote: RemoteBoard, over?: 'keep' | 'unless-edited' | null, version?: { id: string, title: string },
) {
  const { shareProvider } = await import('./cloud/cloud.ts');
  const provider = shareProvider(PROVIDER_IDS[0]);
  if (!provider) throw new Error('that cloud account is not available in this build');

  try {
    if (!(await shelveCurrent('', { same: !!over }))) return false;
    // The board on screen takes no edits while this runs, and a request may
    // hang, so there has to be a way out of it.
    let stop = () => {};
    const stopped = new Promise<never>((_, reject) => {
      stop = () => reject(Object.assign(new Error('stopped'), { name: 'AbortError' }));
    });
    stopped.catch(() => {});
    const job = busy('Fetching the board', { onCancel: () => stop() });
    let pulledAt: string | null = null;
    try {
      // Asked here, with no more edits let in: one made since the look is unsent.
      // And a file changed elsewhere has made this another board (writeDocument()).
      if (over && (boardId !== remote.boardId || (over === 'unless-edited' && !syncedNow()?.sent))) return false;
      if (over === 'keep') await keepBeside(remote.boardId);
      await withFreshAssets(async stash => {
        const pulled = await Promise.race([stopped, pullBoard(provider, remote, {
          onProgress: (done, total) => job.step(done, total),
          // Bytes the outgoing board already holds are not downloaded again.
          reuse: stash,
          version: version?.id,
        })]);
        if (!version) {
          pulledAt = pulled.seen;
          // Before the load, which takes the board apart.
          await writeBase(remote.boardId, pulled.seen, pulled.board);
        }
        // Raw: loadBoard() normalises, and a second pass reads a normalised
        // board as a file with no settings, look or timeline.
        refreshing = !!over;
        try { loadBoard(version ? { ...pulled.board, title: version.title } : pulled.board); } finally { refreshing = false; }
        if (over) return;
        doc = null;
        created = null;
        // Take the remote's id: the cloud folder is named for it. A version is a board of its own.
        const idKept = setCurrentBoardId(version ? copyId(remote.boardId) : remote.boardId);
        reportDocument();
        await idKept;
      });
    } finally {
      job.end();
      // Failed or not: the board that stayed has to go on saving too.
      resetSessionLatches();
    }
    // Stored first: a file of its own in the boards folder, as every board has in
    // the apps, or the browser's slot. The row says this device holds that copy,
    // and an older board read back under it would be pushed over the newer one.
    if (over && folder) markDirty();
    const kept = await (folder ? saveDocument() : autosave()).catch(() => false);
    if (pulledAt && kept) {
      const row = adoptedRow(provider, remote, pulledAt);
      await writeSyncRow(remote.boardId, row);
      if (boardId === remote.boardId) noteCurrentSync(row);
    }
    toast(over ? 'Updated from ' + provider.label : version ? `Opened ${version.title}` : 'Opened the cloud copy');
    return true;
  } catch (err) {
    // An abort is Stop on the busy strip.
    return isAbort(err) ? false : failed('Could not open that board', err);
  }
}

/**
 * The newer copy of the board on screen and the unsent edits here, together
 * (combine.ts), as one undo step. False when that takes a person: the same card
 * was changed on both, or nothing is kept to tell from. Only the row moves on
 * here, so the next push sends the result. `ready` puts down words being typed.
 */
export async function combineCloudCopy(remote: RemoteBoard, ready: () => Promise<void> = async () => {}): Promise<boolean> {
  const id = remote.boardId;
  const here = () => boardId === id && atTop() && !timelinePlaying() && !notUsersBoard();
  if (!here()) return false;
  const known = await syncFor(id);
  const base = known && await baseFor(id, known.seen);
  if (!base) return false;
  // Their pictures go in just before the cards that name them.
  const pictures = new Map<string, Asset>();
  const pulled = await pullBoard(await cloudFor(known.provider), remote, { into: pictures });
  await ready();
  return oneDoor(async () => {
    let was, mine;
    do {
      if (!here()) return false;
      await settled();
      was = changes.get(id);
      mine = await realIds(serializeBoard());
    } while (was !== changes.get(id));
    if (!here()) return false;
    const both = combine(base, mine, pulled.board);
    if (!both) return false;
    for (const [hash, { blob, mime, ext, name }] of pictures) putAsset(hash, blob, { mime, ext, name });
    if (layCombined(both)) toast('Changes from another device were added to this board');
    // Stored first, as in replaceWithCloud(): a row that has seen theirs over a
    // board without it would push the one over the other at the next start.
    if (folder) markDirty();
    const kept = await (folder ? saveDocument() : autosave()).catch(() => false);
    // Not stored: nothing is lost, and a true here would try again for ever.
    if (!kept || boardId !== id) return false;
    await writeBase(id, pulled.seen, pulled.board);
    const row = { ...known, seen: pulled.seen, sent: false };
    await writeSyncRow(id, row);
    noteCurrentSync(row);
    return true;
  });
}

/** The camera, for the merge receipt's Show. Injected: storage is below it. */
let showItems: ((ids: readonly string[]) => void) | null = null;
export function setShowItems(fn: ((ids: readonly string[]) => void) | null) { showItems = fn; }

/**
 * Fold a .mbrd into the open board, as one undo step.
 *
 * No withFreshAssets(): both boards' bytes are wanted, and blobs left over by a
 * failure are swept by the next autosave. The incoming title, settings, look,
 * Mobile geometry and bin are dropped; its bin would push the host's own
 * deleted items out against TRASH_LIMIT.
 */
export async function mergeBoardFile(file: File) {
  const same = onThisBoard();
  if (await isTransfer(file)) return openFile(file);
  const job = busy('Merging ' + file.name);
  try {
    const { board: data } = await unpackBoard(file);
    if (!(await same())) return false;
    const incoming = normalizeBoard(data);
    // The bin's ids too: a restored card comes back with the id it had.
    const taken = new Set([
      ...board.items.map(i => i.id),
      ...board.trash.map(t => t.item.id),
    ]);
    const plan = planMerge(incoming, taken, board.items);
    // With its boards inside, which its board cards are copied with.
    const n = mergeBoard(plan, 'Merge ' + file.name, data.boards);
    if (!n) { toast('There was nothing on that board to merge'); return false; }
    // Picked, so whatever is done next is done to them, and a Show that flies
    // there - the block is beside the whole board, off screen as a rule.
    const ids = plan.items.map(i => i.id).filter(id => !!byId(id));
    select(ids);
    const show = showItems;
    toast(`Merged ${n} item${n === 1 ? '' : 's'} from ${file.name}`, '',
      show && board.layoutMode !== 'mobile' ? { label: 'Show', run: () => show(ids) } : undefined);
    return true;
  } catch (err) {
    return failed('Could not merge that file', err);
  } finally {
    job.end();
  }
}

/**
 * A .mbrd dropped on the board: merge or open? Not asked on an empty board,
 * where both do the same. Merge leads, since the drop was onto a board.
 */
export async function openOrMergeFile(file: File) {
  if (!hasContent() || await isTransfer(file)) return openFile(file);
  const answer = await prompt({
    title: 'Two boards',
    body: `Add ${file.name} to the board you have here, or open it on its own?`,
    go: 'Merge it in',
    keep: 'Open it',
    cancel: 'Cancel',
    danger: false,
  });
  if (answer === 'go') return mergeBoardFile(file);
  if (answer === 'keep') return openFile(file);
  return false;
}

/**
 * Open, New, a switch and a cloud copy run one at a time. While one is under
 * way an edit would be lost, so 'board:swap' tells main.ts to keep input off.
 */
const oneDoor = serial();
let swapHeld = false;
function swapTurn<T>(door: () => Promise<T>): Promise<T> {
  return oneDoor(async () => {
    try { return await door(); }
    finally { if (swapHeld) { swapHeld = false; bus.emit('board:swap', false); } }
  });
}

/** Boards put on screen so far, a level of the same file included. */
let arrivals = 0;
bus.on('board:load', () => { arrivals++; });

/**
 * For work that reads files, then adds to the board: call before the first
 * await; ask what it returns after the last. False, with a toast, when the
 * board has been swapped.
 */
export function onThisBoard(): () => Promise<boolean> {
  const began = arrivals;
  return async () => {
    await oneDoor(() => {});
    if (began === arrivals) return true;
    toast('Another board was opened while that was being read, so it was not added', 'error');
    return false;
  };
}

/**
 * Run `commit` against a clean asset registry, atomically: the old assets are
 * set aside and released only once the new board is in, so a corrupt file
 * leaves the open one intact.
 *
 * Takes a turn with the file writes (inTurn()), which read the pictures. So
 * `commit` changes the board, `doc` and the board id together, and must not
 * await a write.
 */
function withFreshAssets<T>(commit: (stash: Map<string, Asset>) => Promise<T>): Promise<T> {
  return inTurn(() => swapAssets(commit));
}

async function swapAssets<T>(commit: (stash: Map<string, Asset>) => Promise<T>): Promise<T> {
  const store = allAssets();
  const stash = new Map(store);
  store.clear();
  try {
    // Only the cloud pull reads the stash, to skip downloads. Not to be kept.
    const result = await commit(stash);
    for (const a of stash.values()) if (a.url) URL.revokeObjectURL(a.url);
    return result;
  } catch (err) {
    store.clear();
    for (const [k, v] of stash) store.set(k, v);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// New
// ---------------------------------------------------------------------------

/** The one answer every board-replacing door gives on the benchmark's board. */
function refuseOnBench() {
  toast('This is the benchmark board - go back to your board first');
  return false;
}

/** `seed` is a board.json to start from instead of an empty one: the example
 *  board. `pictures` are the files its cards name, by content hash. */
export function newBoard(seed?: Record<string, unknown>, pictures?: ReadonlyMap<string, File>) {
  return swapTurn(() => replaceWithNew(seed, pictures));
}

async function replaceWithNew(seed?: Record<string, unknown>, pictures?: ReadonlyMap<string, File>) {
  // A not-found board is not the visitor's: New here would clear their session
  // slot and file the blank message under their board's id.
  if (isNotFoundBoard()) {
    toast('This address has no board to start over - put something on it first');
    return false;
  }
  if (isBenchBoard()) return refuseOnBench();
  // Shelve before clearAssets(): the stash packs from the asset store, so the
  // other order files an empty board and the one on screen is gone.
  if (!(await shelveCurrent())) return false;
  // In turn with the file writes, as withFreshAssets() is and for its reasons.
  await inTurn(() => startFresh(seed, pictures));
  // Only warned on failure: the new board's first autosave overwrites the slot.
  try { await clearBoardSlot(); }
  catch (err) { console.warn('[mbrd] could not clear the old session:', err); }
  // The latches (full quota, lost asset) belonged to the board just closed.
  resetSessionLatches();
  // In the apps a seed with something of its own on it is a file at once. An
  // empty board gets its file with the first thing put on it.
  if (folder) await saveDocument();
  return true;
}

/** The new board itself, for replaceWithNew(): no await between the pictures
 *  going, `doc`, the id and the board changing. */
function startFresh(seed?: Record<string, unknown>, pictures: ReadonlyMap<string, File> = new Map()): Promise<void> {
  clearAssets();
  for (const [hash, file] of pictures) putAsset(hash, file, { ext: extOf(file.name), name: file.name });
  doc = null;
  created = null;
  // A new id, or the next stash overwrites the row of the board just filed.
  const idKept = setCurrentBoardId(uid('brd'));
  reportDocument();
  // ui/appearance.ts resets the look. Before the load: the reset marks the board
  // dirty and loadBoard() clears that.
  bus.emit('board:new');
  // No settings carried over: a new board starts as a first-run board does.
  loadBoard(seed ?? { title: defaultBoardTitle() });
  return idKept;
}

// ---------------------------------------------------------------------------
// The library: several boards kept in this browser, each a packed .mbrd blob
// under a board id (storage/library.ts), beside the single session slot.
// ---------------------------------------------------------------------------

/** The active board's library id, restored on boot and minted on first need. */
let boardId: string | null = null;

async function ensureBoardId() {
  if (boardId) return boardId;
  const saved = await idbGet('kv', 'current-board').catch(() => null);
  boardId = (typeof saved === 'string' && saved) || uid('brd');
  await idbSet('kv', 'current-board', boardId).catch(() => {});
  return boardId;
}

async function setCurrentBoardId(id: string) {
  boardId = id;
  await idbSet('kv', 'current-board', id).catch(() => {});
}

/** The shelf, each row flagged with whether it is the board on screen now. */
export async function listLibrary() {
  const id = await ensureBoardId();
  return (await libraryIndex()).map(e => ({ ...e, current: e.id === id }));
}

/** File the board on screen onto the shelf, over its own row. A failed picture
 *  is not a failed stash. */
export async function stashCurrent() {
  let id = await ensureBoardId();
  // The id is the user's board's, and the board on screen is not: filing it
  // would put the benchmark's pictures over their row. Nothing to file.
  if (isBenchBoard()) return id;
  // The wait is for adoptFolder(), which sets `folder`.
  if (await notKeptYet()) return id;
  // Into the file too: saveDocument() below writes it there.
  const thumb = await takeThumb();
  // With a boards folder the file is written first, so the row is a pointer.
  if (folder && !(await saveDocument())) throw new Error('the board could not be written to its file');
  // Asked again: a file changed elsewhere made this a new board (writeDocument()).
  id = await ensureBoardId();
  // A board that is a file gets a row pointing at it and no copy, which the
  // next Save would leave stale.
  if (isDesktop() && doc?.path) {
    await putLibraryBoard(id, null, { title: fileTitle(), at: Date.now(), thumb, path: doc.path });
    return id;
  }
  if (await otherTabFiled(id)) {
    // Nothing done here: what the other tab has is this board, and newer.
    if (!worked) return id;
    const title = fileTitle();
    id = copyId(id);
    await setCurrentBoardId(id);
    toast(`The other tab's ${title} is in your boards. The board here is saved as a separate one`);
  }
  await settled();
  const data = serializeBoard();
  // allowMissing: every door out of a board shelves first, so refusing a lost
  // picture here would trap the board on screen. Export still refuses.
  const { blob, manifest } = await packBoard(data, { created, allowMissing: true, thumb });
  created = manifest.created;
  shownAt = Date.now();
  await putLibraryBoard(id, blob, { title: fileTitle(), at: shownAt, thumb });
  return id;
}

/** When the board on screen was read or last filed here, and whether anything
 *  was done to it since it was read. */
let shownAt = 0;
let worked = false;
bus.on('board:load', () => { if (!levelSwap()) { shownAt = Date.now(); worked = false; } });
bus.on('history', () => { worked = true; });

/** Web: another tab filed this same board since, or has it open and is the one
 *  this browser keeps. Filing the copy here would replace its newer work. */
async function otherTabFiled(id: string) {
  if (isDesktop()) return false;
  const row = (await libraryIndex()).find(e => e.id === id);
  if (row && row.at > shownAt) return true;
  if (await claimSlot()) return false;
  const slot = await idbGet('kv', 'session').catch(() => null);
  return isRecord(slot) && slot.boardId === id;
}

/**
 * Asked only for a dirty desktop board with a file: its row will point at the
 * file, so unsaved changes would be lost. Cancel refuses the shelving.
 */
async function askBeforeLeaving() {
  // With a boards folder the stash writes the file on the way out, so the
  // changes do reach it and there is nothing to ask. This stays for Android.
  if (folder) return true;
  if (!isDesktop() || !doc || !isDirty()) return true;
  const answer = await prompt({
    title: 'Save changes to ' + doc.name + '?',
    body: 'This board is a file on disk. Changes you have not saved are not in it yet.',
    go: 'Save',
    keep: "Don't save",
    cancel: 'Cancel',
    danger: false,
  });
  // Null is the dialog closing without an answer, which is a cancel - the same
  // reading every other caller of prompt() takes.
  if (answer !== 'go' && answer !== 'keep') return false;
  // A failed or cancelled save keeps the board; it is not "don't save".
  if (answer === 'go') return await exportBoard();
  return true;
}

/** "3 weeks ago", for a shelf row's last filing. Rough on purpose: it is there
 *  to say which board is meant, not when. */
function ago(at: number) {
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 14) return days === 1 ? 'yesterday' : `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return `${Math.floor(days / 30)} months ago`;
}

/**
 * The shelf is full and filing this board would delete one whose only copy is
 * there: ask first. Before the writer comes down, so Cancel leaves it saving.
 * Answers the ids that may go, or null for a cancel.
 */
async function askBeforeEvicting(opening: string): Promise<Set<string> | null> {
  const id = await ensureBoardId();
  const doomed = await wouldTrim(id, opening).catch(() => []);
  const agreed = new Set(doomed.map(e => e.id));
  if (!doomed.length) return agreed;
  const named = doomed.map(e => `"${e.title}" (last filed ${ago(e.at)})`).join(', ');
  const one = doomed.length === 1;
  const answer = await prompt({
    title: 'Make room on the shelf?',
    body: `This browser keeps the last ${SHELF_MAX} boards. Filing this one deletes ${named}, `
      + `and the shelf holds ${one ? 'its' : 'their'} only copy.`,
    go: one ? 'Delete it' : 'Delete them',
    keep: 'Save a copy first',
    cancel: 'Cancel',
    danger: true,
  });
  if (answer === 'go') return agreed;
  if (answer !== 'keep') return null;
  for (const row of doomed) {
    const blob = await getLibraryBoard(row.id).catch(() => null);
    if (!blob) continue;
    try {
      await saveBlob(blob, fileNameFor(row.title));
    } catch (err) {
      // A dismissed picker is a "not yet", so nothing is deleted and the board
      // on screen stays where it is.
      if (!isAbort(err)) toast('Could not save ' + row.title + ': ' + detailOf(err), 'error');
      return null;
    }
  }
  return agreed;
}

/**
 * Suspend the autosave, let a write in flight finish, and file the board on the
 * shelf. Every door that replaces the board starts here. Does not clear the
 * dirty flag (loadBoard() does).
 *
 * False when the board is not on the shelf, and the caller must then keep it:
 * a failed write (full disk, broken IndexedDB) would otherwise destroy it.
 */
async function shelveCurrent(opening = '', { same = false } = {}) {
  // On the bench board the arriving one would autosave over the user's session
  // with nothing of theirs filed.
  if (isBenchBoard()) return refuseOnBench();
  // `same`: this board again, from its file or the cloud, which nobody has to leave.
  if (!same && !(await mayLeave())) return false;
  if (!(await askBeforeLeaving())) return false;
  // A board that is not filed takes no room, so nothing goes for it.
  const agreed = await notKeptYet() ? new Set<string>() : await askBeforeEvicting(opening);
  if (!agreed) return false;
  // Past the questions, and before the board is read to be filed: swapTurn()
  // takes it back. Set by hand nowhere else.
  swapHeld = true;
  bus.emit('board:swap', true);
  suspendCache();
  await drainSave();
  // An AI app or the system can open a board while a document is being typed in.
  await flushEdits().catch(err => console.warn('[mbrd] what was being typed could not be written down:', err));
  try {
    await stashCurrent();
    // A failed eviction must not fail the stash. `opening` is spared, or a
    // switch to the oldest row would evict its target.
    await trimLibrary(undefined, opening, agreed).catch(err => console.warn('[mbrd] shelf not trimmed:', err));
    await sweepLibrary().catch(() => {});
    return true;
  } catch (err) {
    console.error('[mbrd] could not file the board on the shelf:', err);
    toast('Could not file this board, so it has been left where it is. '
      + 'Export it before opening another.', 'error');
    // The board is staying, so its autosave comes back up.
    resetSessionLatches();
    return false;
  }
}

/** Give the board on screen a shelf row if it has none, so "Your boards" lists
 *  it, unless there is nothing on it to keep. Called by the library before it draws. */
export async function ensureCurrentOnShelf() {
  const id = await ensureBoardId();
  if (isBenchBoard()) return id;
  if (await hasLibraryBoard(id).catch(() => true)) return id;
  await stashCurrent().catch(err => {
    console.warn('[mbrd] could not file the current board on the shelf:', err);
  });
  return id;
}

/** Shelve the board on screen and open a shelf row, which keeps its id. */
export async function switchBoard(id: string) {
  if (!id || id === boardId) return false;
  // A file in the boards folder with no row yet: opened as a file, which
  // gives it its row.
  if (id.startsWith(FILE_ID)) return openBoardFile(id.slice(FILE_ID.length));
  return swapTurn(() => replaceWithRow(id));
}

async function replaceWithRow(id: string) {
  // Asked for twice while the first was still loading.
  if (id === boardId) return false;
  const job = busy('Switching boards');
  // Whether shelving began: the writer comes down there, and back up in finally.
  let shelving = false;
  try {
    // A path row has no blob; the file is read before the board on screen is
    // filed, so a question about it comes first.
    const row = (await libraryIndex()).find(e => e.id === id);
    const ref: DocumentRef | null =
      row?.path ? { name: fileNameOf(row.path), path: row.path } : null;
    let file: File;
    if (ref) {
      // In another window: that one comes forward, and the board here stays.
      if (row?.path && await platform.windows?.show(row.path)) return true;
      // A moved file says so plainly; the row stays, and Locate repairs it.
      if (!(await platform.files.exists(ref))) {
        // The repair on the message itself, and the board opened once it is found.
        toast('That file has moved or been deleted', 'error', {
          label: 'Locate…',
          run: () => { void relocateLibraryBoard(id).then(found => { if (found) void switchBoard(id); }); },
        });
        return false;
      }
      file = await platform.files.read(ref);
    } else {
      const blob = await getLibraryBoard(id);
      if (!blob) { toast('That board is not on the shelf any more', 'error'); return false; }
      file = new File([blob], 'board.mbrd', { type: MIME });
    }
    const name = row?.title || ref?.name || 'This board';
    const fate = await askIfNewer(file, name, ref);
    if (fate === 'stop') return false;
    let copy = fate === 'copy';
    shelving = true;
    if (!(await shelveCurrent(id))) return false;
    await withFreshAssets(async () => {
      const { manifest, board: data, thumb } = await unpackBoard(file, { owned: isDesktop() });
      if (!copy && newerWriter(manifest.app)) { copy = true; toast(copyNote(name, manifest.app)); }
      loadBoard(data);
      // A copy gets no file and its own row. Set before the title below, which
      // renames and writes whatever `doc` names.
      doc = copy ? null : ref;
      seen = seenAs(doc, file);
      const idKept = setCurrentBoardId(copy ? copyId(id) : id);
      reportDocument();
      // The row's name wins: renames, "copy" and version dates are written on
      // the row only. Dirty, so the next write puts it in the file.
      if (row?.title && row.title !== fileTitle()) { setFileTitle(row.title); markDirty(); }
      // A board filed before boards carried their picture has it on its row,
      // and its file is given it at the next write.
      carryShot(thumb ?? row?.thumb ?? null);
      if (!thumb && shot) shotFiled = false;
      created = createdIn(manifest);
      await idKept;
    });
    // Its new file at once, as openFile() gives a board that came with none.
    if (copy && folder) await saveDocument();
    return true;
  } catch (err) {
    return failed('Could not open that board', err);
  } finally {
    if (shelving) resetSessionLatches();
    job.end();
  }
}

/** Desktop: point a path row at its moved file, without opening the board. */
export async function relocateLibraryBoard(id: string) {
  try {
    const { ref } = await platform.files.pickOpen(PICK_SPEC);
    if (!ref.path) return false;
    const row = (await libraryIndex()).find(e => e.id === id);
    await putLibraryBoard(id, null, {
      title: row?.title, at: row?.at, thumb: row?.thumb, path: ref.path,
    });
    return true;
  } catch (err) {
    return isAbort(err) ? false : failed('Could not find that board', err);
  }
}

/** File a packed board as a new one: a file in the boards folder where there is
 *  one, a shelf row holding the blob otherwise. Answers the file's path. */
async function fileNewBoard(id: string, blob: Blob, title: string, thumb?: string | null, at?: number) {
  if (folder && platform.files.folder) {
    const ref = await platform.files.folder.create(fileNameFor(title), blob);
    await putLibraryBoard(id, null, { title, thumb, at, path: ref.path, written: at && Date.now() });
    return ref.path;
  }
  await putLibraryBoard(id, blob, { title, thumb, at });
  return undefined;
}

// ---------------------------------------------------------------------------
// Everything at once, from the website to an app (storage/transfer.ts).
// ---------------------------------------------------------------------------

/** Every board, the cut-outs and the settings as transfer files, each handed to
 *  `each` before the next is packed. Nothing here is changed. `lost` counts the
 *  boards that could not be read. */
async function packEverything(each: (blob: Blob, i: number, of: number) => Promise<void>) {
  const open = await ensureBoardId();
  // An untouched first board is not worth carrying.
  if (hasContent() || await hasLibraryBoard(open)) await swapTurn(stashCurrent);
  const boards = [];
  let lost = 0;
  for (const { id, title, at, thumb } of await libraryIndex()) {
    const blob = await getLibraryBoard(id);
    if (blob) boards.push({ id, title, at, thumb, blob });
    else lost++;
  }
  const cuts = await cutoutsToMove();
  const cutBytes = [...cuts?.pictures.values() ?? []].reduce((n, b) => n + b.size, 0);
  const parts = inParts(boards, cutBytes);
  for (const [i, part] of parts.entries()) {
    // The board on screen is the newest row, so it is in the first with the rest.
    await each(await packTransfer({
      boards: part, open: i ? null : open, cuts: i ? null : cuts, settings: i ? {} : settingsNow(),
    }), i, parts.length);
  }
  return { parts: parts.length, lost };
}

/** Transfer all to app: every board, the cut-outs and the settings, downloaded as
 *  one file, or as several past PART_BYTES. */
export async function transferAll(): Promise<boolean> {
  if (notUsersBoard()) { toast('This board is not one of yours. Go to your board first'); return false; }
  const job = busy('Packing everything');
  try {
    const day = new Date().toISOString().slice(0, 10);
    const { parts, lost } = await packEverything(async (blob, i, of) => {
      job.step(i, of);
      await saveBlob(blob, `mbrd transfer ${day}${of > 1 ? ` ${i + 1} of ${of}` : ''}${TRANSFER_EXT}`);
    });
    toast(parts > 1
      ? `Saved ${parts} files. Open each of them in the mbrd app`
      : 'Saved. Open the file in the mbrd app and everything comes over');
    if (lost) toast(`${some(lost, 'board')} could not be read, so the file is without ${lost === 1 ? 'it' : 'them'}`, 'error');
    return true;
  } catch (err) {
    return isAbort(err) ? false : failed('Could not pack everything', err);
  } finally {
    job.end();
  }
}

/** Which boards came from a transfer, by the id and the contents they had there:
 *  the same file opened twice brings nothing twice, and one changed since comes
 *  in beside the first. */
const MOVED_KEY = 'transferred';
const MOVED_MAX = 2000;
type Moved = [print: string, id: string, path?: string];

async function movedBoards(): Promise<Moved[]> {
  const kept = await idbGet('kv', MOVED_KEY).catch(() => null);
  // SAFETY: fileMoved() is the one writer of this key, and it writes Moved[].
  return Array.isArray(kept) ? kept as Moved[] : [];
}

/** Whether the board a transfer made is still here: its row, or its file. */
async function stillHere([, id, path]: Moved): Promise<boolean> {
  const row = (await libraryIndex()).find(e => e.id === id);
  const at = row ? row.path : path;
  return at ? platform.files.exists({ name: fileNameOf(at), path: at }) : !!row;
}

/** Two files opened at once come in one after the other. */
const bringTurn = serial();

/** A transfer's boards, each filed as a new one. `missed` are the titles that could
 *  not be, `opens` is the id here of the board that was on screen there. */
async function fileMoved({ boards, open }: Pick<Transfer, 'boards' | 'open'>, step: (i: number, of: number) => void) {
  const moved = await movedBoards();
  const missed: string[] = [];
  let came = 0, had = 0, opens = '';
  for (const [i, b] of boards.entries()) {
    step(i, boards.length);
    const title = cleanBoardTitle(b.title) || 'Untitled board';
    try {
      if (!b.blob) throw new Error('it is not in the file');
      const print = `${b.id}:${await boardPrint(b.blob)}`;
      const before = moved.find(m => m[0] === print);
      let id = before?.[1] ?? '';
      if (before && await stillHere(before)) had++;
      else {
        id = b.id && !(await hasLibraryBoard(b.id)) ? b.id : uid('brd');
        const path = await fileNewBoard(id, b.blob, title, b.thumb, b.at);
        came++;
        if (before) moved.splice(moved.indexOf(before), 1);
        moved.push(path ? [print, id, path] : [print, id]);
        // After each: stopped half way, the next try goes on from here.
        await idbSet('kv', MOVED_KEY, moved.slice(-MOVED_MAX));
      }
      if (b.id && b.id === open) opens = id;
    } catch (err) {
      console.error('[mbrd] could not bring a board in:', err);
      missed.push(title);
    }
  }
  return { missed, came, had, opens };
}

// The website's own move to a new address (ui/moving.ts): the same files, handed
// from the old page to the new one instead of downloaded.

/** Nothing of the person's is kept in this browser: no board, no cut-out. Throws
 *  when the store cannot say. */
export async function nothingStored(): Promise<boolean> {
  return !restoreFailed() && await nothingToKeep() && !(await libraryIndex()).length && !(await cutoutsToMove());
}

/** Everything here, in transfer files. Answers how many boards could not be read. */
export async function sendEverything(each: (blob: Blob) => Promise<void>): Promise<number> {
  if (notUsersBoard()) throw new Error('this board is not one of yours');
  return (await packEverything(each)).lost;
}

/** One of those files, brought in with no question: it was answered at the old
 *  address. The settings come too where nothing was kept before. Answers how many
 *  boards did not come; throws when what came could not be stored. */
export function receiveEverything(file: Blob): Promise<number> {
  return bringTurn(async () => {
    if (notUsersBoard()) throw new Error('this board is not one of yours');
    const fresh = await nothingStored();
    const { boards, cuts, settings, open } = await readTransfer(file);
    const { missed, opens } = await fileMoved({ boards, open }, () => {});
    if (cuts) await bringCutouts(cuts.box, cuts.pictures);
    // An empty board was on screen there, and is not carried: the newest instead, or
    // the new address opens blank, as if nothing had come.
    const show = opens || (fresh && (await libraryIndex())[0]?.id) || '';
    if (show) await switchBoard(show);
    // False for an empty board, which is never stored, too.
    if (show && !(await autosave())) throw new Error('the board could not be stored');
    if (fresh) {
      applySettings(settings);
      // The page is about to be left, and nothing may write over them until then.
      if (Object.keys(settings).length) freezePrefs();
    }
    return missed.length;
  });
}

/** One of those files, asked for from the board list: its boards and cut-outs, filed
 *  beside what is here. The board on screen and the settings stay. */
export function receiveBoards(file: Blob): Promise<{ came: number, missed: number }> {
  return bringTurn(async () => {
    if (notUsersBoard()) throw new Error('this board is not one of yours');
    const { boards, cuts, open } = await readTransfer(file);
    const { missed, came } = await fileMoved({ boards, open }, () => {});
    if (cuts) await bringCutouts(cuts.box, cuts.pictures);
    return { came, missed: missed.length };
  });
}

/** A transfer file, opened. Every board is filed as a new one and nothing here is
 *  written over; then the board that was on screen there is opened. */
async function bringTransfer(file: File, ref: DocumentRef | null): Promise<boolean> {
  if (!isDesktop()) {
    toast('This file is for the mbrd app. Open it there and everything comes over');
    return false;
  }
  if (isBenchBoard()) return refuseOnBench();
  const fate = await askIfNewer(file, file.name, ref);
  if (fate === 'stop') return false;
  let job = busy('Reading ' + file.name);
  try {
    await adopted;
    const { boards, cuts, settings, open } = await readTransfer(file);
    job.end();
    const wants = Object.keys(settings).length > 0;
    const cutCount = cuts && isRecord(cuts.box) && Array.isArray(cuts.box.list) ? cuts.box.list.length : 0;
    const held = [
      boards.length ? some(boards.length, 'board') : '', cutCount ? some(cutCount, 'cut-out') : '', wants ? 'your settings' : '',
    ].filter(Boolean);
    const answer = await prompt({
      title: 'Bring everything into mbrd?',
      body: `This file holds ${held.length > 1 ? held.slice(0, -1).join(', ') + ' and ' : ''}${held[held.length - 1] ?? 'nothing'}. `
        + 'Every board that is here already stays as it is.'
        + (wants ? ' The settings here are replaced, and mbrd restarts to use them.' : ''),
      go: 'Bring everything', keep: wants ? 'Keep my settings' : '', cancel: 'Cancel', danger: false,
    });
    if (answer !== 'go' && answer !== 'keep') return false;

    job = busy('Bringing everything in');
    const { missed, came, had, opens } = await fileMoved({ boards, open }, job.step);
    const cutsIn = cuts ? await bringCutouts(cuts.box, cuts.pictures) : 0;
    job.end();

    if (missed.length) {
      await prompt({
        title: `${some(missed.length, 'board')} did not come over`,
        body: `${missed.slice(0, 5).join(', ')}${missed.length > 5 ? ` and ${missed.length - 5} more` : ''}. `
          + 'Everything else is here. Nothing was removed from the website, so export '
          + `${missed.length === 1 ? 'it' : 'them'} there and open the file here.`,
        go: 'OK', keep: '', cancel: '', danger: false,
      });
    } else if (folder && ref?.path && platform.files.folder && pathKey(folderOf(ref.path)) === pathKey(folder)) {
      // Android copies what it opens into the boards folder, where this would
      // stand among the boards as one.
      await platform.files.folder.trash(ref).catch(err => console.warn('[mbrd] transfer file not put away:', err));
    }
    // Not after "Open anyway": the board would ask the same question again.
    if (opens && fate === 'open' && await hasLibraryBoard(opens)) await switchBoard(opens);
    const news = [came ? some(came, 'board') : '', cutsIn ? some(cutsIn, 'cut-out') : ''].filter(Boolean).join(' and ');
    toast((news ? `Brought in ${news}` : 'Nothing new to bring in') + (had ? `. ${some(had, 'board')} ${had === 1 ? 'was' : 'were'} here already` : ''));
    if (answer === 'go' && wants) {
      // A restart over a board that cannot be stored would lose its last edits.
      if (!(await autosave())) {
        toast('Your settings were left out, because the board here could not be saved', 'error');
        return true;
      }
      applySettings(settings);
      // Until the restart nothing may write over them, a look still waiting to be stored included.
      freezePrefs();
      platform.relaunch();
    }
    return true;
  } catch (err) {
    return failed('Could not bring that file in', err);
  } finally {
    job.end();
  }
}

/**
 * The same contents under "<title> copy". The board on screen is filed first.
 * The title inside the copy stays the original's until it is opened.
 */
export async function duplicateLibraryBoard(id: string) {
  const current = id === await ensureBoardId();
  if (current && notUsersBoard()) { toast('This board is not one of yours to copy'); return false; }
  try {
    if (current) id = await stashCurrent();
    const row = (await libraryIndex()).find(e => e.id === id);
    const path = row?.path ?? (id.startsWith(FILE_ID) ? id.slice(FILE_ID.length) : '');
    const title = `${row?.title || (path ? titleFromFileName(fileNameOf(path)) : 'Untitled board')} copy`;
    const blob = path ? await platform.files.read({ name: fileNameOf(path), path }) : await getLibraryBoard(id);
    if (!blob) { toast('That board has nothing on the shelf to copy', 'error'); return false; }
    await fileNewBoard(copyId(id), blob, title, row?.thumb);
    toast(`Made ${title}`);
    return true;
  } catch (err) {
    return failed('Could not copy that board', err);
  }
}

/** A portable copy of the app: copy a board to the computer, or in from it. The
 *  new file, or null. The board on screen is saved first. */
export async function copyToOtherPlace(b: BoardEntry): Promise<string | null> {
  const send = platform.files.folder?.send;
  if (!send) return null;
  try {
    if (b.current) await stashCurrent();
    const path = b.current ? doc?.path : b.path;
    if (!path) return null;
    return (await send({ name: fileNameOf(path), path })).path ?? null;
  } catch (err) {
    failed('Could not copy that board', err);
    return null;
  }
}

/**
 * Rename from the board list.The board on screen takes it as one undo step;
 * any other on its row (and file), and into itself when next opened. A folder
 * file with no row gets one, or opening it would rename the file back.
 */
export async function renameLibraryBoard(b: LibraryEntry, title: string) {
  const name = cleanBoardTitle(title);
  if (!name) return false;
  if (b.id === await ensureBoardId()) {
    if (notUsersBoard()) { toast('This board is not one of yours to rename'); return false; }
    renameBoard(name);
    return true;
  }
  try {
    let path = b.path ?? '';
    const port = platform.files.folder;
    if (path && folder && port) {
      const moved = await port.rename({ name: fileNameOf(path), path }, fileNameFor(name));
      if (moved?.path) path = moved.path;
    }
    if (b.id.startsWith(FILE_ID)) {
      await putLibraryBoard(uid('brd'), null, { title: name, at: b.at, thumb: b.thumb, path });
    } else if (!(await setLibraryTitle(b.id, name, path || undefined))) {
      return false;
    }
    return true;
  } catch (err) {
    return failed('Could not rename that board', err);
  }
}

/** Save a shelf board out before deleting it, its only web copy. False when not
 *  saved, a dismissed picker included, so the delete waits. */
export async function saveLibraryCopy(id: string) {
  const row = (await libraryIndex()).find(e => e.id === id);
  const blob = await getLibraryBoard(id).catch(() => null);
  if (!blob) { toast('That board has nothing on the shelf to save', 'error'); return false; }
  try {
    await saveBlob(blob, fileNameFor(row?.title || 'Untitled board'));
    return true;
  } catch (err) {
    if (!isAbort(err)) toast('Could not save that board: ' + detailOf(err), 'error');
    return false;
  }
}

// ---------------------------------------------------------------------------
// Earlier versions: a shell keeps copies of each board file in .autosave/
// (desktop/backups.mts, MbrdBackups.java); the web keeps snapshots on the shelf
// (library.ts); Drive has its own of a board kept there (cloud/sync.ts). Each
// opens as a new board.
// ---------------------------------------------------------------------------

/** At most one web snapshot this often, while the board is being edited. */
const SNAPSHOT_EVERY_MS = 15 * 60 * 1000;
/** A board whose pictures come to more than this keeps no snapshots: five
 *  packed copies of it would take the quota the board itself needs. */
const SNAPSHOT_MAX_BYTES = 96 * 1024 * 1024;
let lastSnapshot = 0;
let snapping = false;
// 'autosaved' is an edit reaching the store, not a pan or a restore.
bus.on('autosaved', () => { void snapshotBoard(); });
// A board just opened is snapshotted at its first edit, not fifteen minutes on.
bus.on('board:load', () => { if (!levelSwap()) lastSnapshot = 0; });

async function snapshotBoard() {
  if (isDesktop() || snapping || notUsersBoard()) return;
  if (Date.now() - lastSnapshot < SNAPSHOT_EVERY_MS) return;
  if (assetBytes().bytes > SNAPSHOT_MAX_BYTES) return;
  snapping = true;
  lastSnapshot = Date.now();
  try {
    // In turn, or a switch part way would take the pictures from under the pack.
    await inTurn(async () => {
      const id = await ensureBoardId();
      await settled();
      const { blob } = await packBoard(serializeBoard(), { created, allowMissing: true });
      await putSnapshot(id, blob);
    });
  } catch (err) {
    console.warn('[mbrd] no snapshot this time:', err);
  } finally {
    snapping = false;
  }
}

/** `cloud`: the version is in this folder in Drive, and `path` is its file there.
 *  Its size is not known: the pictures it needs are kept apart from it. */
export type SavedVersion = BoardVersion & { cloud?: string };

/** The earlier versions of a shelf board, newest first: those kept here, and
 *  those in Drive if the board is and an account is connected. */
export async function boardVersions(b: BoardEntry): Promise<SavedVersion[]> {
  const listed = (what: Promise<SavedVersion[]>) => what.catch((err: unknown): SavedVersion[] => {
    console.warn('[mbrd] could not list earlier versions:', err);
    return [];
  });
  const [here, there] = await Promise.all([
    listed(b.path
      ? (async () => await platform.files.versions?.({ name: fileNameOf(b.path ?? ''), path: b.path }) ?? [])()
      : snapshotsOf(b.id)),
    listed(versionsInCloud(b.id)),
  ]);
  return [...here, ...there].sort((x, y) => y.at - x.at);
}

async function versionsInCloud(id: string): Promise<SavedVersion[]> {
  const row = await syncFor(id);
  if (!row) return [];
  const { shareProvider } = await import('./cloud/cloud.ts');
  const provider = shareProvider(row.provider);
  if (!provider?.signedIn()) return [];
  return (await cloudVersions(provider, row.folder)).map(v => ({ path: v.id, at: v.at, size: 0, cloud: row.folder }));
}

/**
 * Open an earlier version as its own board, "<title> (<when>)". Refused while
 * the board on screen is not the user's, since the switch would file it.
 */
export async function openBoardVersion(b: BoardEntry, v: SavedVersion, when: string) {
  if (notUsersBoard()) { toast('This board is not one of yours to leave from here'); return false; }
  const { cloud } = v;
  if (cloud) {
    return swapTurn(() => replaceWithCloud(
      { boardId: b.id, folder: cloud, modifiedTime: '' }, null, { id: v.path, title: `${b.title || 'Untitled board'} (${when})` }));
  }
  try {
    const blob = b.path
      ? await platform.files.read({ name: fileNameOf(v.path), path: v.path })
      : await getSnapshot(v.path);
    if (!blob) { toast('That earlier version has gone', 'error'); return false; }
    const title = `${b.title || 'Untitled board'} (${when})`;
    const id = copyId(b.id);
    await fileNewBoard(id, blob, title, b.thumb);
    return await switchBoard(id);
  } catch (err) {
    return failed('Could not open that version', err);
  }
}

/** Not the board on screen. `file`, in the boards folder, goes to the bin with
 *  its row, or the folder would list it again. */
export async function deleteLibraryBoard(id: string, { file = '' } = {}) {
  if (id === boardId) {
    toast('That is the board you are on - switch away from it first');
    return false;
  }
  if (file) {
    try {
      await platform.files.folder?.trash({ name: fileNameOf(file), path: file });
    } catch (err) {
      return failed('Could not move that board to the bin', err);
    }
  }
  if (!id.startsWith(FILE_ID)) await removeLibraryBoard(id);
  return true;
}

// ---------------------------------------------------------------------------
// The boards folder (the apps): every board is a .mbrd file, the only copy,
// and the autosave (session.ts) writes to it. Android keeps the same folder
// (MbrdBoards.java). On the web `folder` stays null and all this stands down.
// ---------------------------------------------------------------------------

/** The boards folder, once the shell has named one. */
let folder: string | null = null;

/** Where the boards are, for the board list's Open folder. Null on the web. */
export const boardFolder = () => folder;

/** Where they are when no folder was picked. Null where none can be (Android). */
let standard: string | null = null;
export const standardFolder = () => standard;

/** Whether the folder may hold boards the shell cannot list (FolderListing.blind). */
let blind = false;
export const mayHideBoards = () => blind;

/** A file in the folder with no shelf row is listed under this id. */
const FILE_ID = 'file:';

/** Where this session's last write left each entry, so the next one appends
 *  only what changed. */
let fileLayout: { path: string, layout: ZipLayout } | null = null;

/** Set by Optimize: the next write is whole, so what it shrank leaves the
 *  file rather than staying in it as dead bytes. */
let writeWhole = false;

/** The next save to the board's file writes it whole, compacting it. */
export function forgetFileLayout() { fileLayout = null; writeWhole = true; }

/** Read from a board's end for its directory: 1500 entries make one near
 *  200 KB. A longer one is read again at its own length, up to TAIL_MAX. */
const TAIL_READ = 256 * 1024;
const TAIL_MAX = 32 * 1024 * 1024;

/** Else read from the file's end. Null for no path, no file or an unreadable
 *  directory. */
async function priorLayout(ref: DocumentRef): Promise<ZipLayout | null> {
  if (!ref.path || writeWhole) return null;
  if (fileLayout?.path === ref.path) return fileLayout.layout;
  const tail = platform.files.tail;
  if (!tail) return null;
  try {
    let read = await tail(ref, TAIL_READ);
    let found = layoutFromTail(read.bytes, read.size);
    if (typeof found === 'number' && found <= TAIL_MAX) {
      read = await tail(ref, found);
      found = layoutFromTail(read.bytes, read.size);
    }
    return typeof found === 'number' ? null : found;
  } catch {
    // Most often a file that is not there yet. Written whole, as before.
    return null;
  }
}

/**
 * The file's length as this app last saw it. Another length means something
 * else wrote it (a second computer, through OneDrive or Dropbox).
 * shortcut: a change that keeps the length is not seen; compare a time or a
 * hash if that ever happens.
 */
let seen: { path: string, size: number } | null = null;
const seenAs = (ref: DocumentRef | null, file: Blob) =>
  (ref?.path ? { path: ref.path, size: file.size } : null);

/** Thrown instead of writing over a file something else has changed. */
class ChangedElsewhere extends Error {}

async function changedElsewhere(ref: DocumentRef): Promise<boolean> {
  const tail = platform.files.tail;
  const was = seen;
  if (!tail || !was || was.path !== ref.path) return false;
  // Gone or unreadable is not changed: the write makes it again, as before.
  const now = await tail(ref, 1).catch(() => null);
  return !!now && now.size !== was.size;
}

async function refuseIfChanged(ref: DocumentRef) {
  if (await changedElsewhere(ref)) {
    throw new ChangedElsewhere(ref.name + ' was changed by another program or computer');
  }
}

/** Bumped by every change the file should hear about, so a write that ran
 *  while somebody kept working does not mark the newer work as written. */
let edits = 0;
for (const evt of ['items', 'geom', 'item', 'settings', 'board', 'trash', 'comments', 'tour', 'audioOrder', 'timeline'] as const) {
  bus.on(evt, () => { edits++; });
}

/** File work, one piece at a time: a write, a rename, Save. A rename between
 *  a write's temp file and its rename would leave two files. */
const inTurn = serial();

/** Set by adoptFolder(). A write waits for it, or the board on screen could
 *  get a second file before its first one is found. */
let adopted: Promise<void> = Promise.resolve();

/** The title the file is named for, so that only a rename renames it. */
let namedTitle = '';

/** Said once per run of trouble, not once per tick. */
let warnedFile = false;

// A rename is the one title change that arrives with the board dirty.
bus.on('board', () => {
  if (isDirty() && folder && fileTitle() !== namedTitle) void renameDocument();
});
bus.on('board:load', () => { namedTitle = fileTitle(); });

/** The id of the shelf row that already points at this file, if one does. */
async function rowForFile(ref: DocumentRef | null) {
  if (!ref?.path) return undefined;
  return (await libraryIndex()).find(e => e.path === ref.path)?.id;
}

/** Point the shelf row at the file. No render: the timer runs mid-work. */
async function fileRow() {
  if (!doc?.path) return;
  const id = await ensureBoardId();
  const row = (await libraryIndex()).find(e => e.id === id);
  await putLibraryBoard(id, null, {
    title: fileTitle(), at: Date.now(), thumb: shot?.url ?? row?.thumb ?? null, path: doc.path,
  });
}

/** Write the board to its file, making it first if needed. Quiet on success.
 *  True when the file holds the board, or there is nothing on it to keep. */
export async function saveDocument(): Promise<boolean> {
  await adopted;
  return writeDocument();
}

/**
 * Write the board to `ref`, from inside inTurn(). Appends what changed when it
 * can; writes whole for a file just picked (`whole`), one appends have left too
 * dead (`compact`) or a refused append.
 */
async function writeBoardFile(
  ref: DocumentRef, data: PackedBoard,
  { allowMissing, whole = false, compact = false, copy = false, picked = false, writing }:
    {
      allowMissing: boolean, whole?: boolean, compact?: boolean, copy?: boolean, picked?: boolean,
      writing?: () => void,
    },
) {
  // Not a file just picked: replacing that one was the answer to a question.
  if (ref === doc && !picked) await refuseIfChanged(ref);
  const append = platform.files.append;
  let prior = append && !whole ? await priorLayout(ref) : null;
  // A Save somebody waits for anyway: the moment to drop what appends left.
  if (prior && compact && worthCompacting(deadBytes(prior), prior.size)) prior = null;
  // Every write carries the picture: one without it drops it from the file.
  const thumb = shot?.url ?? null;
  let packed = await packBoardFile(data, { created, allowMissing, prior, thumb });
  created = packed.manifest.created;
  writing?.();
  if (packed.appended && append && prior) {
    // Refused when the file changed length under the page: written whole.
    try { await append(ref, packed.blob, prior.size); }
    catch (err) {
      // It may have been changed since the look above, by the length again.
      if (ref === doc) await refuseIfChanged(ref);
      console.warn('[mbrd] could not append to the board file, writing it whole:', err);
      packed = await packBoardFile(data, { created, allowMissing, thumb });
      await platform.files.write(ref, packed.blob);
    }
  } else {
    await platform.files.write(ref, packed.blob);
  }
  // A copy is another file: the board's own layout, and an Optimize's
  // pending whole write, still describe the board's file.
  if (copy) return;
  fileLayout = ref.path ? { path: ref.path, layout: packed.layout } : null;
  seen = ref.path ? { path: ref.path, size: packed.layout.size } : null;
  writeWhole = false;
  if (ref === doc && (shot?.url ?? null) === thumb) shotFiled = true;
}

/** Dead bytes worth a whole write at a quiet moment: a fifth of the file once
 *  that is COMPACT_MIN, or 64 MB at any size. */
const COMPACT_MIN = 4 * 1024 * 1024;
const COMPACT_ANY = 64 * 1024 * 1024;
export function worthCompacting(dead: number, size: number) {
  return dead >= COMPACT_ANY || (dead >= COMPACT_MIN && dead * 5 >= size);
}

/** Rewrite whole when enough of the file is dead; true if it did. For quiet
 *  moments. Both shells rename over the old file atomically. */
export async function compactDocument(): Promise<boolean> {
  await adopted;
  if (!folder || !platform.files.append || notUsersBoard()) return false;
  return inTurn(async () => {
    const ref = doc;
    if (!ref?.path) return false;
    const prior = await priorLayout(ref);
    if (!prior || !worthCompacting(deadBytes(prior), prior.size)) return false;
    await settled();
    const gen = edits;
    try {
      await writeBoardFile(ref, serializeBoard(), { allowMissing: true, whole: true });
      if (edits === gen) markDirty(false);
      return true;
    } catch (err) {
      // The appends go on as before; the next quiet moment tries again.
      console.warn('[mbrd] could not compact the board file:', err);
      return false;
    }
  });
}

/** saveDocument() without the wait, for adoptFolder(), which is what it waits for. */
function writeDocument(): Promise<boolean> {
  const port = platform.files.folder;
  if (!folder || !port || notUsersBoard()) return Promise.resolve(true);
  return inTurn(async () => {
    // A clean board is written for a picture its file does not hold yet.
    if (doc?.path && !isDirty() && shotFiled) return true;
    let gen = edits;
    if (await nothingToKeep()) {
      // Nothing is waiting to be saved, so the window shows no unsaved mark.
      if (edits === gen) markDirty(false);
      return true;
    }
    // Photographs that landed unread have no ids to write down yet (import/fill.ts).
    await settled();
    gen = edits;
    try {
      // A board a picture short still goes to its file, as it goes to the
      // shelf. Refusing would stop the file hearing about every later edit.
      const data = serializeBoard();
      if (doc?.path) {
        try {
          await writeBoardFile(doc, data, { allowMissing: true });
        } catch (err) {
          if (!(err instanceof ChangedElsewhere)) throw err;
          // Both are kept: that file and its row as they are, and this board as
          // a new one beside it, made below.
          const theirs = doc.name;
          // While `doc` still names the file that may hold a gone picture's bytes.
          await mendAssets().catch(() => false);
          doc = null;
          const idKept = setCurrentBoardId(copyId(boardId));
          toast(`${theirs} was changed by another program or computer. That file is left as it is, `
            + 'and the board here is saved as a new one beside it', 'error');
          await idKept;
        }
      }
      if (!doc?.path) {
        const thumb = shot?.url ?? null;
        const packed = await packBoardFile(data, { created, allowMissing: true, thumb });
        created = packed.manifest.created;
        doc = await port.create(fileNameFor(fileTitle()), packed.blob);
        if ((shot?.url ?? null) === thumb) shotFiled = true;
        fileLayout = doc.path ? { path: doc.path, layout: packed.layout } : null;
        seen = doc.path ? { path: doc.path, size: packed.layout.size } : null;
        namedTitle = fileTitle();
        reportDocument();
      }
      for (const hash of boardAssetHashes(data)) letGo(hash);
      await fileRow();
      warnedFile = false;
      // Work done while this wrote is the next autosave's: it loops on it.
      if (edits === gen) markDirty(false);
      return true;
    } catch (err) {
      console.error('[mbrd] could not write the board to its file:', err);
      if (!warnedFile) {
        warnedFile = true;
        toast('Could not write ' + (doc?.name || 'the board file') + ': ' + detailOf(err), 'error');
      }
      return false;
    }
  });
}

/** Rename the file after the board, when the board was renamed. The shell
 *  renames only a board in the folder, and leaves a file elsewhere alone. */
async function renameDocument() {
  await adopted;
  const port = platform.files.folder;
  if (!folder || !port) return;
  await inTurn(async () => {
    const ref = doc;
    const title = fileTitle();
    if (!ref?.path || title === namedTitle) return;
    namedTitle = title;
    // "My Board.mbrd" and My_Board.mbrd name one board: do not move a file for a spelling.
    if (titleFromFileName(ref.name) === title) return;
    try {
      const moved = await port.rename(ref, fileNameFor(title));
      if (!moved || moved.path === ref.path) return;
      doc = moved;
      if (moved.path && seen?.path === ref.path) seen = { path: moved.path, size: seen.size };
      reportDocument();
      await fileRow();
    } catch (err) {
      console.error('[mbrd] could not rename the board file:', err);
      toast('Could not rename ' + ref.name + ': ' + detailOf(err), 'error');
    }
  });
}

/**
 * Once at start: find the boards folder and turn every packed shelf copy into a
 * file, its row into a pointer. The board on screen gets its file back.
 */
export function adoptFolder(): Promise<void> {
  adopted = (async () => {
    const port = platform.files.folder;
    if (!port) return;
    const listing = await port.list();
    if (!listing) return;
    folder = listing.folder;
    standard = listing.standard ?? null;
    blind = listing.blind ?? false;
    const id = await ensureBoardId();
    const rows = await libraryIndex();
    // The board on screen, back at its file. A file that has gone since is
    // made again at the next write, under the board's name.
    const mine = rows.find(e => e.id === id);
    if (!doc && mine?.path) {
      const ref = { name: fileNameOf(mine.path), path: mine.path };
      if (await platform.files.exists(ref)) {
        doc = ref;
        reportDocument();
      }
    }
    namedTitle = fileTitle();
    const packed = rows.filter(e => !e.path && e.id !== id);
    let moved = 0;
    if (packed.length) {
      const job = busy('Moving your boards into their folder');
      try {
        for (const [i, row] of packed.entries()) {
          job.step(i, packed.length);
          try {
            const blob = await getLibraryBoard(row.id);
            // A row with nothing behind it was a lost board already.
            if (!blob) { await removeLibraryBoard(row.id); continue; }
            const ref = await port.create(fileNameFor(row.title), blob);
            await putLibraryBoard(row.id, null, {
              title: row.title, at: row.at, thumb: row.thumb, path: ref.path,
            });
            moved++;
          } catch (err) {
            // The row keeps its blob, and the next start tries it again.
            console.error('[mbrd] could not move a board into the folder:', err);
          }
        }
      } finally {
        job.end();
      }
      if (moved) toast(`Moved ${moved} board${moved === 1 ? '' : 's'} into ${folder}`);
      if (moved < packed.length) {
        toast(`${packed.length - moved} board${packed.length - moved === 1 ? '' : 's'} stayed `
          + 'inside the app. mbrd tries again at the next start.', 'error');
      }
    }
    // The board on screen last. Its own blob row goes when its file is written.
    await writeDocument();
  })().catch(err => {
    console.error('[mbrd] could not open the boards folder:', err);
    toast('Could not open the boards folder: ' + detailOf(err), 'error');
  });
  return adopted;
}

/** Settings > Boards folder: the standard one, or one the person picks. The
 *  boards already made move there only on a yes; left, they stay on the list. */
export async function changeBoardFolder(toStandard: boolean): Promise<void> {
  await adopted;
  const port = platform.files.folder;
  if (!folder || !port?.place || !port.bring) return;
  try {
    if (!(await port.place(toStandard))) return;
    const listing = await port.list();
    if (!listing) return;
    folder = listing.folder;
    const home = pathKey(folder);
    // Not the computer's own, which a portable copy only lists.
    const theirs = pathKey(listing.computer ?? '');
    const left = listing.files.filter(f => ![home, theirs].includes(pathKey(folderOf(f.path))));
    if (!left.length) { toast(`Boards are now kept in ${folder}`); return; }
    const online = left.filter(f => f.online).length;
    const from = [...new Set(left.map(f => folderOf(f.path)))].join(' and ');
    const one = left.length === 1;
    const answer = await prompt({
      title: one ? 'Move your board there too?' : `Move your ${left.length} boards there too?`,
      body: `New boards go to ${folder}. ${one ? 'The one you have is' : 'The ones you have are'} in ${from}. `
        + `Left there, ${one ? 'it stays on the board list and opens' : 'they stay on the board list and open'} as before.`
        + (online ? ` Only online now, and downloaded first if moved: ${online}.` : ''),
      go: one ? 'Move it' : 'Move them',
      keep: one ? 'Leave it there' : 'Leave them there',
      cancel: '',
      danger: false,
    });
    if (answer === 'go') await bringBoards(left, port.bring);
  } catch (err) {
    failed('Could not change the boards folder', err);
  }
}

async function bringBoards(files: FolderBoard[], bring: (ref: DocumentRef) => Promise<DocumentRef>) {
  const job = busy('Moving your boards');
  let moved = 0;
  let mine = false;
  try {
    for (const [i, file] of files.entries()) {
      job.step(i, files.length);
      const key = pathKey(file.path);
      try {
        // In turn, so no save writes the old file while it moves.
        await inTurn(async () => {
          const to = await bring({ name: file.name, path: file.path });
          if (doc?.path && pathKey(doc.path) === key) {
            doc = to;
            fileLayout = null;
            if (to.path && seen) seen = { path: to.path, size: seen.size };
            mine = true;
            reportDocument();
          }
          for (const row of await libraryIndex()) {
            if (row.path && pathKey(row.path) === key) await setLibraryTitle(row.id, row.title, to.path);
          }
        });
        moved++;
      } catch (err) {
        console.error('[mbrd] could not move a board to the new folder:', err);
      }
    }
  } finally {
    job.end();
  }
  // The next start reopens the board by the path the autosave notes.
  if (mine) await autosave().catch(() => {});
  if (moved) toast(`Moved ${moved} board${moved === 1 ? '' : 's'} to ${folder}`);
  const stuck = files.length - moved;
  if (stuck) toast(`${stuck} board${stuck === 1 ? '' : 's'} could not be moved and stayed where ${stuck === 1 ? 'it was' : 'they were'}`, 'error');
}

/** Boot, in the apps: the last board, read from its file. */
async function reopenFile(path: string): Promise<boolean> {
  const ref: DocumentRef = { name: fileNameOf(path), path };
  const job = busy('Opening ' + ref.name);
  try {
    if (!(await platform.files.exists(ref))) {
      toast(`${ref.name} has moved or been deleted, so it could not be reopened`, 'error');
      await setCurrentBoardId(uid('brd'));
      return false;
    }
    const file = await platform.files.read(ref);
    // A newer mbrd may have saved it. Opened as a copy or not at all, this run
    // must leave its row.
    const fate = await askIfNewer(file, ref.name, ref);
    if (fate !== 'open') await setCurrentBoardId(copyId(await rowForFile(ref)));
    // The id kept in the store may be another window's board's: only one that no
    // row has taken can be this file's.
    else {
      const id = await rowForFile(ref);
      if (id) await setCurrentBoardId(id);
      else if (await hasLibraryBoard(await ensureBoardId())) await setCurrentBoardId(uid('brd'));
    }
    if (fate === 'stop') return false;
    let copy = fate === 'copy';
    await withFreshAssets(async () => {
      const { manifest, board: data, thumb } = await unpackBoard(file, { owned: true });
      loadBoard(data);
      if (!copy && newerWriter(manifest.app)) {
        copy = true;
        await setCurrentBoardId(copyId(await ensureBoardId()));
        toast(copyNote(ref.name, manifest.app));
      }
      carryShot(thumb);
      created = createdIn(manifest);
    });
    // No file: adoptFolder() makes the copy its new one at its first write.
    doc = copy ? null : ref;
    seen = seenAs(doc, file);
    reportDocument();
    return true;
  } catch (err) {
    console.error(err);
    // Off its row, or the blank board on screen now would be written over it.
    await setCurrentBoardId(uid('brd'));
    toast('Could not reopen ' + ref.name + ': ' + detailOf(err), 'error');
    return false;
  } finally {
    job.end();
  }
}

/** Another window, on a board file or on a new board. Not before this window's
 *  start has moved its boards into the folder, or the two would do it at once. */
export async function openWindow(path?: string): Promise<void> {
  await adopted;
  await platform.windows?.open(path);
}

/** Open a board in the folder that has no shelf row yet. */
async function openBoardFile(path: string) {
  const ref: DocumentRef = { name: fileNameOf(path), path };
  try {
    if (!(await platform.files.exists(ref))) {
      toast('That board has moved or been deleted', 'error');
      return false;
    }
    return await openFile(await platform.files.read(ref), ref);
  } catch (err) {
    return failed('Could not open that board', err);
  }
}

/** One board in the list: a shelf row, or a file in the folder with no row yet.
 *  `online` as FolderBoard's. `newer`: another computer wrote the file since the
 *  row, so the row's picture is out of date. `elsewhere`: on screen in another window.
 *  `size`: the file's, for one in the folder. `portable`: in a portable copy of the
 *  app, whether the board is in that copy or on the computer. */
export type BoardEntry = LibraryEntry & {
  current: boolean, inFolder: boolean, online?: boolean, newer?: boolean, elsewhere?: boolean, size?: number,
  portable?: boolean,
};

/** Paths compared without case, slash direction or the slash a drive ends in.
 *  Windows and macOS match names without case, and one board listed twice is
 *  the worse mistake. */
const pathKey = (path: string) => path.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));

/**
 * The shelf, plus on the desktop every board in the folder (FILE_ID when it has
 * no row). A row whose folder file is gone goes; one for a file elsewhere stays
 * for Locate.
 */
export async function listBoards(): Promise<BoardEntry[]> {
  const rows = await listLibrary();
  const listing = folder ? await platform.files.folder?.list().catch(() => null) : null;
  if (!listing) return rows.map(r => ({ ...r, inFolder: false }));
  const homes = new Set((listing.folders ?? [listing.folder]).map(pathKey));
  const within = (path: string) => homes.has(pathKey(folderOf(path)));
  const files = new Map(listing.files.map(f => [pathKey(f.path), f]));
  const others = new Set((await platform.windows?.others() ?? []).map(pathKey));
  // A file outside every folder is the computer's.
  const side = (inIt: boolean) => (listing.computer ? { portable: inIt } : {});
  const seen = new Set<string>();
  const out: BoardEntry[] = [];
  for (const row of rows) {
    if (!row.path) { out.push({ ...row, inFolder: false, ...side(true) }); continue; }
    const key = pathKey(row.path);
    // Two rows for one file, from before a reopen found its row: the newer one.
    if (seen.has(key)) continue;
    seen.add(key);
    const elsewhere = others.has(key);
    if (within(row.path) && !files.has(key) && !row.current && !elsewhere) {
      await removeLibraryBoard(row.id).catch(() => {});
      continue;
    }
    const file = files.get(key);
    // A row is stamped just after its own write, so a later file is not ours.
    const newer = !!file && !row.current && file.at > (row.written ?? row.at);
    out.push({ ...row, at: newer ? file.at : row.at, inFolder: within(row.path), online: file?.online, size: file?.size, newer, elsewhere, ...side(!!file?.portable) });
  }
  for (const [key, f] of files) {
    if (seen.has(key)) continue;
    out.push({
      id: FILE_ID + f.path, title: titleFromFileName(f.name), at: f.at, thumb: null,
      path: f.path, current: false, inFolder: true, online: f.online, size: f.size, elsewhere: others.has(key), ...side(!!f.portable),
    });
  }
  return out.sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** Pictures read out of files, by path and the file's `at`, so the list asks
 *  each file once a run until it changes. Null is a file with none. */
const fileThumbs = new Map<string, { at: number, url: string | null }>();

/** How far from a file's end its picture may be and still be read. A whole
 *  write puts it beside the directory; appends can leave it further back. */
const THUMB_REACH = 4 * 1024 * 1024;

/** A card's picture from the end of its file, or of the board kept in the browser
 *  when it has no path. Kept on its row if it has one. */
export async function boardFileThumb(id: string, path = '', at = 0): Promise<string | null> {
  const fileTail = platform.files.tail;
  if (path && !fileTail) return null;
  const key = path ? pathKey(path) : id;
  const known = fileThumbs.get(key);
  if (known && known.at === at) return known.url;
  const ref: DocumentRef = { name: fileNameOf(path), path };
  let url: string | null = null;
  try {
    const kept = path ? null : await getLibraryBoard(id);
    const tail = async (n: number) => (kept
      ? { size: kept.size, bytes: new Uint8Array(await kept.slice(-n).arrayBuffer()) }
      : path && fileTail ? fileTail(ref, n) : { size: 0, bytes: new Uint8Array() });
    let read = await tail(TAIL_READ);
    let found = thumbnailFromTail(read.bytes, read.size);
    // Read again at most twice: once to reach the directory, once the picture.
    for (let i = 0; i < 2 && typeof found === 'number' && found <= THUMB_REACH; i++) {
      read = await tail(found);
      found = thumbnailFromTail(read.bytes, read.size);
    }
    url = typeof found === 'string' ? found : null;
  } catch {
    // Gone, or not readable: the card stays blank, as it was.
  }
  fileThumbs.set(key, { at, url });
  if (url && !id.startsWith(FILE_ID)) await setLibraryThumb(id, url).catch(() => {});
  return url;
}

/** Whether an entry is the board in memory, which is newer than any copy of it. */
const onScreen = (b: BoardEntry) => b.current && !notUsersBoard();

/** A stored board to read one entry of: its file a part at a time, or the
 *  browser's copy. Null when there is neither. */
async function packedOf(b: BoardEntry): Promise<Parts | null> {
  if (!b.path) return getLibraryBoard(b.id);
  const tail = platform.files.tail;
  if (!tail) return null;
  const ref: DocumentRef = { name: fileNameOf(b.path), path: b.path };
  return {
    // Not off the listing: a save since then has moved the file's end.
    size: (await tail(ref, 0)).size,
    slice: (from, to) => ({ arrayBuffer: async () => (await tail(ref, to - from, to)).bytes.slice().buffer }),
  };
}

/** One JSON entry of a stored board, or null when it cannot be read. */
async function jsonIn(packed: Parts, name: string, cap: number): Promise<Record<string, unknown> | null> {
  try {
    const bytes = await readZipEntry(packed, name, cap);
    const said: unknown = bytes && JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(said) ? said : null;
  } catch (err) {
    console.warn(`[mbrd] could not read ${name} of a board in the list:`, err);
    return null;
  }
}

/** When each stored board was made, by path or id, and the `at` it was read under. */
const madeAt = new Map<string, { at: number, made: number }>();

/**
 * A board's size in bytes and when it was made, 0 for what is not known. Never
 * reads a file that is only online; one outside the folder may be, so it is
 * read only when the person `asked` about that board.
 */
export async function boardFacts(b: BoardEntry, asked = false): Promise<{ size: number, made: number }> {
  const live = onScreen(b);
  let made = live && created ? Date.parse(created) || 0 : 0;
  if (live && !b.path) {
    // The copy in the browser is from the last time this board was left.
    const data = serializeBoard();
    let size = new Blob([JSON.stringify(data)]).size;
    for (const hash of boardAssetHashes(data)) size += getAsset(hash)?.size ?? 0;
    return { size, made };
  }
  if (b.online) return { size: b.size ?? 0, made };
  const packed = await packedOf(b).catch(() => null);
  if (!packed) return { size: b.size ?? 0, made };
  if (!made && (!b.path || b.inFolder || asked)) {
    const key = b.path ? pathKey(b.path) : b.id;
    const known = madeAt.get(key);
    if (known?.at === b.at) made = known.made;
    else {
      const manifest = await jsonIn(packed, 'manifest.json', 64 * 1024);
      made = Date.parse((manifest && createdIn(manifest)) ?? '') || 0;
      if (made) madeAt.set(key, { at: b.at, made });
    }
  }
  return { size: packed.size, made };
}

/** The kind of every card on a board, or null when it cannot be read. */
export async function boardCardTypes(b: BoardEntry): Promise<string[] | null> {
  if (b.online) return null;
  const packed = onScreen(b) ? null : await packedOf(b).catch(() => null);
  const doc = onScreen(b) ? serializeBoard() : packed && await jsonIn(packed, 'board.json', 64 * 1024 ** 2);
  if (!doc || !Array.isArray(doc.items)) return null;
  return doc.items.flatMap((it: unknown) => (isRecord(it) && typeof it.type === 'string' ? [it.type] : []));
}

/** The board list's Find old boards: the ones from before a reinstall, or copied
 *  in from a PC. True when the list has more boards than before. */
export async function findOldBoards(): Promise<boolean> {
  const job = busy('Looking for your boards');
  try {
    const got = await platform.files.folder?.find?.();
    if (!got) return false;
    const { found, failed: left } = got;
    if (left) toast(`${left} board${left === 1 ? '' : 's'} could not be brought back, and ${left === 1 ? 'is' : 'are'} still in the folder.`, 'error');
    if (found) toast(`Brought back ${found} board${found === 1 ? '' : 's'}`);
    else if (!left) toast('No other boards in that folder');
    return found > 0;
  } catch (err) {
    failed('Could not look for your boards', err);
    return false;
  } finally {
    job.end();
  }
}

/** Open the boards folder in the file manager. */
export async function revealBoardFolder() {
  try {
    await platform.files.folder?.reveal();
  } catch (err) {
    failed('Could not open the boards folder', err);
  }
}

// Callers reach session.ts through this module. Listed by name, so a missing
// one breaks at the import.
export {
  autosave, restoreSession, restoreFailed, clearAllData, clearSession,
  // For main.ts's global error handler.
  boardSafety,
  // The engine's own text, for the Debug safety row.
  lastSaveFailure,
  // A not-found boot stops the writer before it can save over the visitor's
  // board; leaveNotFound() in main.ts restarts it. failHandover is for a
  // handover that reaches neither end.
  suspendCache, resetSessionLatches, failHandover,
} from './session.ts';
export { fileNameFor, titleFromFileName, titleForOpenedBoard } from './naming.ts';

/** Hand session.ts what it borrows, then start it. Getters, because opening a
 *  file reassigns both values. */
export function initStorage() {
  initSession({
    fileName: () => doc?.name || null,
    created: () => created,
    setCreated: at => { created = at; },
    exportBoard,
    prompt: opts => prompt(opts),
    fileBacked: () => !!folder && !!doc?.path,
    filePath: () => doc?.path ?? null,
    settled: () => adopted,
    saveFile: () => saveDocument(),
    nothingToKeep,
    reopen: reopenFile,
    boardId: ensureBoardId,
    adoptBoardId: async id => { if (id !== boardId) await setCurrentBoardId(id); },
    shelve: async (data, id, assets) => {
      // The packer reads the registry. What the board on screen does not use
      // is swept from the store at its next write, as after a merge.
      for (const { hash, blob, ...kept } of assets) if (!getAsset(hash)) putAsset(hash, blob, kept);
      const { blob } = await packBoard(data, { allowMissing: true });
      const title = data.title || defaultBoardTitle();
      await putLibraryBoard(id, blob, { title, at: Date.now() });
      if (id === await ensureBoardId()) await setCurrentBoardId(uid('brd'));
      toast(`The other tab's ${title} is in your boards. The board here is saved as a separate one`);
    },
  });
  initSessionStorage();
  setMender(async () => {
    if (!folder || !doc?.path) return null;
    const into = new Map<string, Asset>();
    await unpackBoard(await platform.files.read(doc), { owned: true, into });
    return into;
  });
}

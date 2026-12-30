// The boards folder: the page lists, makes, renames and bins .mbrd files here.
// The one picked in Settings, or else Documents/mbrd, or boards/ in the data
// folder of a portable copy or a --user-data-dir run. Folders used before are
// listed too, so a board left in one is never lost sight of, and a portable copy
// lists the computer's Documents/mbrd. The naming rules are in board-names.mts.

import { app, shell } from 'electron';
import type { BrowserWindow } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { moveTo, sweepTemps, writeAtomic } from './atomic.mts';
import { moveBackups } from './backups.mts';
import { isFolderBoard, nthName, plainName } from './board-names.mts';
import { backupsOf, checked, open, setBackupDir, there, trustFolder, vouch } from './files.ts';
import type { Ref } from './files.ts';
import { log } from './log.ts';

let root = '';
/** Where boards go when no folder was picked. */
let standard = '';
/** The folders used before `root`. */
let earlier: string[] = [];
/** The picked folder, when it was not there at the start. */
let lost = '';

/** A portable copy's: the boards folder an installed mbrd has on this computer. */
let computer = '';

const roots = () => [root, ...earlier, ...(computer && !same(computer, root) ? [computer] : [])];
const noteFile = () => join(app.getPath('userData'), 'boards-folder.json');

/** What place() wrote. Only main writes it, so its paths are as good as a dialog's. */
function kept(): { folder: string, earlier: string[] } {
  try {
    const note: unknown = JSON.parse(readFileSync(noteFile(), 'utf8'));
    // SAFETY: a JSON value, read for two fields that are checked here.
    const { folder, earlier: before } = (note ?? {}) as { folder?: unknown, earlier?: unknown };
    const full = (path: unknown): path is string => typeof path === 'string' && isAbsolute(path);
    return { folder: full(folder) ? folder : '', earlier: Array.isArray(before) ? before.filter(full) : [] };
  } catch {
    // No file: never picked.
    return { folder: '', earlier: [] };
  }
}

/** Choose the folder. Called once after `ready`. `inData` keeps the standard
 *  one inside the data folder: a portable copy keeps its new boards to itself.
 *  `portable` lists the computer's own beside them. */
export function chooseFolder(inData: boolean, portable = false): string {
  standard = join(app.getPath('userData'), 'boards');
  if (!inData || portable) {
    try {
      const documents = join(app.getPath('documents'), 'mbrd');
      if (portable) computer = documents;
      else standard = documents;
    } catch (err) {
      log('warn', 'no Documents folder, so the boards stay in the data folder', { err: String(err) });
    }
  }
  const note = kept();
  // Never made again here: on a drive that is unplugged, an empty folder in its
  // place would read as every board deleted.
  if (note.folder && !existsSync(note.folder)) lost = note.folder;
  root = lost || !note.folder ? standard : note.folder;
  earlier = [...(lost ? [lost] : []), ...note.earlier].filter(path => !same(path, root) && !same(path, computer));
  // The page may name a board here before it lists the folder: a start
  // reopens the board it closed on.
  trustFolder(path => roots().some(dir => isFolderBoard(path, dir)));
  return root;
}

export const folder = () => root;
export const lostFolder = () => lost;

/** Use another folder: the standard one, or one the person picks. False when
 *  nothing changed. No board moves here; bring() does that, one at a time. */
export async function place(win: BrowserWindow | null, toStandard: unknown): Promise<boolean> {
  let next = standard;
  if (toStandard !== true) {
    const { canceled, filePaths } = await open(win, {
      title: 'Choose the folder for your boards', buttonLabel: 'Use this folder',
      defaultPath: root, properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths[0]) return false;
    next = resolve(filePaths[0]);
    if (same(next, standard)) next = standard;
  }
  if (same(next, root) && !lost) return false;
  await mkdir(next, { recursive: true });
  // A folder that takes no files is refused now, not at the first save.
  const probe = join(next, '.mbrd-writable');
  await writeAtomic(probe, '', probe + '.mbrd-tmp');
  await unlink(probe);
  // The computer's is found anew on each one, so it is not noted down.
  const before = roots().filter(path => !same(path, next) && !same(path, computer));
  await writeAtomic(noteFile(), JSON.stringify({ folder: next === standard ? '' : next, earlier: before }), noteFile() + '.tmp');
  root = next;
  earlier = before;
  lost = '';
  setBackupDir(join(root, '.autosave'));
  log('info', 'boards folder changed', { path: root });
  return true;
}

/** Move a board and its backups from an earlier folder into today's. */
export function bring(path: unknown): Promise<Ref> {
  const from = checked(path);
  if (!inFolder(from)) return Promise.reject(new Error('only a board in an earlier boards folder moves from here'));
  return inTurn(async () => {
    if (same(dirname(from), root)) return refOf(from);
    const to = await freePath(basename(from));
    const backups = backupsOf(from);
    await moveTo(from, to);
    vouch(to);
    log('info', 'board moved to the boards folder', { from, to });
    await carryBackups(from, to, backups);
    return refOf(to);
  });
}

/** Whether a file is inside the portable copy's own folder, wherever that is by now. */
function inPortable(path: string): boolean {
  const from = relative(fold(dirname(app.getPath('userData'))), fold(path));
  return !!from && !from.startsWith('..') && !isAbsolute(from);
}

/** Portable only: copy a board out of the portable copy onto the computer, or in from it. */
export function send(path: unknown): Promise<Ref> {
  const from = checked(path);
  if (!computer) return Promise.reject(new Error('only a portable copy has two places for boards'));
  return inTurn(async () => {
    const dir = inPortable(from) ? computer : standard;
    await mkdir(dir, { recursive: true });
    const to = await freePath(basename(from), '', dir);
    // Under its name only once whole.
    const tmp = to + '.mbrd-tmp';
    try {
      await copyFile(from, tmp);
      await moveTo(tmp, to);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    vouch(to);
    log('info', 'board copied to the other place', { from, to });
    return refOf(to);
  });
}

/** The board itself has moved by now, so a failure is only logged. */
async function carryBackups(from: string, to: string, dir: string): Promise<void> {
  try {
    await moveBackups(from, to, dir, Date.now(), backupsOf(to));
  } catch (err) {
    log('warn', 'could not move the backups of a board', { from, to, err: String(err) });
  }
}

// Windows and macOS match names without case, so two spellings name one file.
const fold = (path: string) => (process.platform === 'linux' ? path : path.toLowerCase());
const same = (a: string, b: string) => fold(a) === fold(b);
const inFolder = (path: string) => roots().some(dir => same(dirname(path), dir));

const refOf = (path: string): Ref => ({ name: basename(path), path });

/** The first free path for `name`. `self` is the file being renamed, which
 *  stays in its folder, and whose own name does not count as taken. */
async function freePath(name: string, self = '', dir = self ? dirname(self) : root): Promise<string> {
  for (let n = 1; n <= 999; n++) {
    const path = join(dir, nthName(name, n));
    if ((self && same(path, self)) || !(await there(path))) return path;
  }
  throw new Error('the boards folder has too many boards with that name');
}

// One change at a time, so two new boards never take the same free name.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => {});
  return run;
}

type Listed = Ref & { at: number, size: number, online: boolean, portable?: boolean };

/** The folder, made if it is missing, and the boards in it and in the earlier
 *  ones. `folders` are those that could be read. `computer` is set in a portable
 *  copy, and each file then says whether it is inside that copy. */
export async function list(): Promise<{ folder: string, standard: string, computer: string, folders: string[], files: Listed[] }> {
  await mkdir(root, { recursive: true });
  const folders = [root];
  const files = await boardsIn(root);
  for (const dir of roots().slice(1)) {
    try {
      files.push(...await boardsIn(dir));
      folders.push(dir);
    } catch {
      // Deleted since, or on a drive that is not plugged in.
    }
  }
  if (computer) for (const f of files) f.portable = inPortable(f.path);
  return { folder: root, standard, computer, folders, files };
}

/** Hidden files and the temp files of a write (`.mbrd-tmp`) are not boards; a
 *  stale temp file is deleted here, since nothing else ever sees it. */
async function boardsIn(dir: string): Promise<Listed[]> {
  const files: Listed[] = [];
  for (const name of await sweepTemps(dir, '.mbrd-tmp', Date.now())) {
    log('info', 'deleted a temp file a write left behind', { path: join(dir, name) });
  }
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith('.') || !/\.mbrd$/i.test(entry.name)) continue;
    const path = join(dir, entry.name);
    try {
      const { mtimeMs, size, blocks } = await stat(path);
      vouch(path);
      // OneDrive and iCloud keep a file that is only online at its full size with
      // nothing on the disk. A stat does not download it; any read does.
      const online = process.platform !== 'linux' && size > 0 && blocks === 0;
      files.push({ ...refOf(path), at: mtimeMs, size, online });
    } catch {
      // Gone between the listing and the stat.
    }
  }
  return files;
}

/** A new board file under the first free name like `suggested`. */
export function create(suggested: unknown, data: unknown): Promise<Ref> {
  if (!(data instanceof ArrayBuffer)) return Promise.reject(new Error('expected bytes to write'));
  return inTurn(async () => {
    await mkdir(root, { recursive: true });
    const path = await freePath(plainName(suggested));
    // The temp file and the rename of files.ts's write: a board is whole or absent.
    await writeAtomic(path, Buffer.from(data), path + '.mbrd-tmp', true);
    vouch(path);
    log('info', 'board made in the folder', { path });
    return refOf(path);
  });
}

/** Rename a board in the folder. A file elsewhere keeps its name, and the
 *  answer is null: it is somebody's own file, where they put it. */
export function rename(path: unknown, suggested: unknown): Promise<Ref | null> {
  const from = checked(path);
  if (!inFolder(from)) return Promise.resolve(null);
  return inTurn(async () => {
    const to = await freePath(plainName(suggested), from);
    if (to === from) return refOf(from);
    // A change of case only is still a rename: NTFS and APFS keep the case they
    // are given, and a rename to the same name in other letters takes.
    await moveTo(from, to);
    vouch(to);
    log('info', 'board renamed', { from, to });
    await carryBackups(from, to, backupsOf(from));
    return refOf(to);
  });
}

/** Move a board in the folder to the bin, where it can still be restored. */
export async function trash(path: unknown): Promise<void> {
  const file = checked(path);
  if (!inFolder(file)) throw new Error('only a board in the boards folder goes to the bin from here');
  await shell.trashItem(file);
  log('info', 'board moved to the bin', { path: file });
}

/** A benchmark result's name, as benchFileName() in perf/bench.ts makes it. */
const BENCH_NAME = /^mbrd-bench-[a-z0-9.-]{1,160}\.json$/;

/**
 * A benchmark result into bench/, numbered if the name is taken. Answers the
 * path. The one write the page names itself, so name, folder and type are fixed.
 */
export function saveBench(name: unknown, json: unknown): Promise<string> {
  if (typeof name !== 'string' || !BENCH_NAME.test(name)) return Promise.reject(new Error('not a benchmark result\'s name'));
  if (typeof json !== 'string') return Promise.reject(new Error('expected the result as text'));
  return inTurn(async () => {
    const dir = join(root, 'bench');
    await mkdir(dir, { recursive: true });
    const stem = name.slice(0, -'.json'.length);
    let path = join(dir, name);
    for (let n = 2; await there(path); n++) {
      if (n > 999) throw new Error('bench/ has too many results with that name');
      path = join(dir, `${stem} (${n}).json`);
    }
    await writeAtomic(path, json, path + '.part');
    log('info', 'benchmark result saved', { path });
    return path;
  });
}

/** Open the folder in the file manager. */
export async function reveal(): Promise<void> {
  await mkdir(root, { recursive: true });
  const err = await shell.openPath(root);
  if (err) throw new Error(err);
}

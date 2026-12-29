// A card's file outside the app: dragged into a folder or another program, or
// opened in one and brought back into its card whenever it is saved there.
// Each goes into a folder of its own under outside/ in the data folder, since a
// drag and a program both need a real file. Every name and kind is checked here.

import { app, dialog, nativeImage, shell } from 'electron';
import type { BrowserWindow, NativeImage, WebContents } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { iconPath } from './app-icon.ts';
import { lastChange } from './atomic.mts';
import { log } from './log.ts';
import { distinct, extOf, plainFile } from './outside-names.mts';
import { opensOutside } from '../web/assets/js/import/outside.ts';

const root = () => join(app.getPath('userData'), 'outside');

/** Left alone this long, in case a program still has one open.
 *  shortcut: a file saved there while mbrd is closed stays out of its card;
 *  look at these at the start if anybody misses it. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** Delete the files of earlier runs. Once, at boot. */
export async function sweepOutside(): Promise<void> {
  for (const name of await readdir(root()).catch(() => [])) {
    const path = join(root(), name);
    try {
      if (Date.now() - await lastChange(path) > KEEP_MS) await rm(path, { recursive: true, force: true });
    } catch (err) {
      log('warn', 'could not delete a file kept for another program', { path, err: String(err) });
    }
  }
}

interface Sent { name: string, data: ArrayBuffer }

function held(said: unknown): Sent[] {
  if (!Array.isArray(said)) throw new Error('expected files');
  return said.map((file: unknown) => {
    if (!file || typeof file !== 'object' || !('data' in file) || !(file.data instanceof ArrayBuffer)) {
      throw new Error('expected a file');
    }
    return { name: plainFile('name' in file ? file.name : ''), data: file.data };
  });
}

/** The files on disk, in a new folder. */
async function lay(files: Sent[]): Promise<string[]> {
  const dir = join(root(), randomUUID());
  await mkdir(dir, { recursive: true });
  const names = distinct(files.map(f => f.name));
  const paths = names.map(name => join(dir, name));
  await Promise.all(files.map((file, i) => writeFile(paths[i], Buffer.from(file.data))));
  return paths;
}

/** What hangs from the pointer: the picture itself, or its kind's icon. */
async function dragIcon(path: string): Promise<NativeImage> {
  if (process.platform !== 'linux') {
    const small = await nativeImage.createThumbnailFromPath(path, { width: 96, height: 96 }).catch(() => null);
    if (small && !small.isEmpty()) return small;
  }
  const kind = await app.getFileIcon(path).catch(() => null);
  // startDrag() throws on an empty one.
  return kind && !kind.isEmpty() ? kind : nativeImage.createFromPath(iconPath()).resize({ width: 48 });
}

/** Go on with a drag that has left the window, as the system's own. */
export async function dragOut(board: WebContents, said: unknown): Promise<void> {
  const files = held(said);
  if (!files.length) return;
  const paths = await lay(files);
  const icon = await dragIcon(paths[0]);
  if (!board.isDestroyed()) board.startDrag({ file: paths[0], files: paths, icon });
}

// ---------------------------------------------------------------------------
// Open in another program
// ---------------------------------------------------------------------------

interface Edited {
  id: string;
  board: string;
  /** Every id the card has had: each file it takes makes it a new one. */
  items: string[];
  name: string;
  path: string;
  /** The contents the card has. */
  hash: string;
  /** The contents handed to the page, the card's only once followCard() says so. */
  sent: string;
  /** Saved over there, and not in the card yet. */
  changed: boolean;
  watcher: FSWatcher | null;
}

const opened = new Map<string, Edited>();
const hashOf = (data: Buffer | ArrayBuffer) =>
  createHash('sha256').update(data instanceof ArrayBuffer ? Buffer.from(data) : data).digest('hex');

/** Tell the boards' pages. The one that has the card takes it (takeEdited()). */
let tell: (edit: { id: string, board: string, items: string[] }) => void = () => {};
export function onEdited(fn: typeof tell): void { tell = fn; }

const said = ({ id, board, items }: Edited) => ({ id, board, items });

export async function openOutside(win: BrowserWindow, card: unknown, file: unknown): Promise<void> {
  if (!card || typeof card !== 'object' || !('board' in card) || !('item' in card)
    || typeof card.board !== 'string' || typeof card.item !== 'string') throw new Error('expected a card');
  const { board, item } = card;
  const [sent] = held([file]);
  if (!opensOutside(extOf(sent.name))) throw new Error('mbrd does not open that kind of file in another program');
  const hash = hashOf(sent.data);
  // Open already, and as the card has it: the same file again, not a second one.
  const before = [...opened.values()].find(e => e.board === board && e.items.includes(item));
  if (before?.hash === hash && !before.changed && await stat(before.path).then(() => true, () => false)) {
    await choose(win, before.path);
    return;
  }
  const [path] = await lay([sent]);
  const edit: Edited = {
    id: randomUUID(), board, items: [item], name: sent.name, path, hash, sent: hash, changed: false, watcher: null,
  };
  if (before) { before.watcher?.close(); opened.delete(before.id); }
  opened.set(edit.id, edit);
  follow(edit);
  await choose(win, path);
}

/** Watch the folder and not the file: most programs save by putting a new file
 *  in the old one's place. */
function follow(edit: Edited): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let size = -1;
  const look = async () => {
    const now = await stat(edit.path).then(s => s.size, () => 0);
    // Empty or gone in the middle of a save, whose end is another event.
    if (!now) return;
    // Still being written, until two looks agree.
    if (now !== size) { size = now; timer = setTimeout(look, 500); return; }
    const data = await readFile(edit.path).catch(() => null);
    if (!data) { timer = setTimeout(look, 500); return; }
    if (hashOf(data) === edit.hash) return;
    edit.changed = true;
    log('info', 'a card’s file was saved in another program', { name: edit.name });
    tell(said(edit));
  };
  edit.watcher = watch(join(edit.path, '..'), () => {
    clearTimeout(timer);
    size = -1;
    timer = setTimeout(look, 300);
  });
  edit.watcher.on('error', err => log('warn', 'no longer watching a card’s file', { path: edit.path, err: String(err) }));
}

/** The edits waiting for a board that has just come on screen. */
export const waitingFor = (board: unknown) => [...opened.values()].filter(e => e.changed && e.board === board).map(said);

/** The file as it was saved, for the page that has the card. */
export async function takeEdited(id: unknown): Promise<{ name: string, data: ArrayBuffer } | null> {
  const edit = opened.get(String(id));
  if (!edit?.changed) return null;
  const raw = await readFile(edit.path);
  edit.changed = false;
  edit.sent = hashOf(raw);
  if (edit.sent === edit.hash) return null;
  // Copy: `.buffer` of a pooled Buffer holds other data too.
  return { name: edit.name, data: new Uint8Array(raw).buffer };
}

/** The card took the file, and is this one now. */
export function followCard(id: unknown, item: unknown): void {
  const edit = opened.get(String(id));
  if (!edit || typeof item !== 'string') return;
  edit.items.push(item);
  edit.hash = edit.sent;
}

/** Ask which program. The system's default for a picture is mostly a viewer. */
async function choose(win: BrowserWindow, path: string): Promise<void> {
  if (process.platform === 'win32') {
    // The rest of this command's line is the path as it is: quotes would be part of it.
    spawn('rundll32.exe', [`shell32.dll,OpenAs_RunDLL ${path}`], { windowsVerbatimArguments: true, stdio: 'ignore' })
      .on('error', err => log('error', 'could not ask which program', { err: String(err) }));
    return;
  }
  if (process.platform === 'darwin') {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      message: 'Open with', buttonLabel: 'Open', defaultPath: '/Applications', properties: ['openFile'],
      filters: [{ name: 'Applications', extensions: ['app'] }],
    });
    if (canceled || !filePaths[0]) return;
    await new Promise<void>((done, lost) => {
      execFile('/usr/bin/open', ['-a', filePaths[0], path], err => (err ? lost(err) : done()));
    });
    return;
  }
  const err = await shell.openPath(path);
  if (err) throw new Error(err);
}

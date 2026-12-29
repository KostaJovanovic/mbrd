// Folders a fence watches: a new file in one lands in the fence. Kept here and
// not in the board's file, which can go to somebody else with no such folder,
// and only for the board it was picked on. What came while that board was not
// open is found when it opens. A file is `seen` once the page has saved it.

import { app } from 'electron';
import type { BrowserWindow, WebContents } from 'electron';
import { readFileSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { writeAtomic } from './atomic.mts';
import { open } from './files.ts';
import { log } from './log.ts';
import { extOf } from './outside-names.mts';
import { fresh, readable, readWatches } from './watched-list.mts';
import type { Watch } from './watched-list.mts';
import { opensOutside } from '../web/assets/js/import/outside.ts';

/** Handed over at once: a folder of thousands comes in a part at a time. */
const BATCH = 20;
const BATCH_BYTES = 256 * 1024 * 1024;

const file = () => join(app.getPath('userData'), 'watched-folders.json');

let kept: Watch[] | null = null;
function all(): Watch[] {
  if (!kept) {
    try { kept = readWatches(readFileSync(file(), 'utf8')); } catch { kept = []; }
  }
  return kept;
}

const save = () => writeAtomic(file(), JSON.stringify(all()), file() + '.tmp')
  .catch(err => log('warn', 'could not keep the watched folders', { err: String(err) }));

const find = (board: unknown, fence: unknown) => all().find(w => w.board === board && w.fence === fence);

/** What a fence takes: no hidden file, no download under way, and no board or
 *  font, which would open or change the board instead. */
async function filesIn(folder: string): Promise<string[]> {
  return (await readdir(folder, { withFileTypes: true }))
    .filter(e => e.isFile() && !e.name.startsWith('.') && opensOutside(extOf(e.name)))
    .map(e => e.name).sort();
}

// --- Each window's board ---

const watching = new Map<WebContents, { board: string, watchers: FSWatcher[] }>();

export function stopWatching(page: WebContents): void {
  for (const w of watching.get(page)?.watchers ?? []) w.close();
  watching.delete(page);
}

/** A board came on screen. Answers its fences' folders. */
export function startWatching(page: WebContents, board: unknown): { fence: string, folder: string }[] {
  stopWatching(page);
  if (typeof board !== 'string') return [];
  const mine = all().filter(w => w.board === board);
  watching.set(page, { board, watchers: [] });
  for (const w of mine) follow(page, w);
  return mine.map(({ fence, folder }) => ({ fence, folder: basename(folder) || folder }));
}

function follow(page: WebContents, { board, fence, folder }: Watch): void {
  const now = watching.get(page);
  if (!now) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tell = () => { if (!page.isDestroyed()) page.send('watched:new', { board, fence }); };
  try {
    const watcher = watch(folder, () => { clearTimeout(timer); timer = setTimeout(tell, 500); });
    watcher.on('error', err => log('warn', 'no longer watching a folder', { folder, err: String(err) }));
    now.watchers.push(watcher);
  } catch (err) {
    // Deleted, or on a drive that is not plugged in. Tried again at the next open.
    log('warn', 'could not watch a folder', { folder, err: String(err) });
  }
}

/** Pick a folder for a fence. What is in it already stays where it is. */
export async function pickWatched(win: BrowserWindow, page: WebContents, board: unknown, fence: unknown): Promise<string | null> {
  if (typeof board !== 'string' || typeof fence !== 'string') throw new Error('expected a fence');
  const { canceled, filePaths } = await open(win, {
    title: 'Choose a folder for this fence', buttonLabel: 'Watch this folder', properties: ['openDirectory', 'createDirectory'],
  });
  const folder = filePaths[0];
  if (canceled || !folder) return null;
  const watched: Watch = { board, fence, folder, seen: await filesIn(folder) };
  kept = [...all().filter(w => w.board !== board || w.fence !== fence), watched];
  await save();
  if (watching.get(page)?.board === board) startWatching(page, board);
  log('info', 'a fence watches a folder', { folder });
  return basename(folder) || folder;
}

export async function forgetWatched(page: WebContents, board: unknown, fence: unknown): Promise<void> {
  kept = all().filter(w => w.board !== board || w.fence !== fence);
  await save();
  if (typeof board === 'string' && watching.get(page)?.board === board) startWatching(page, board);
}

/** Written to its end: two looks half a second apart agree, and it can be read. */
async function whole(path: string): Promise<number> {
  const size = async () => stat(path).then(s => s.size, () => 0);
  const first = await size();
  await new Promise(done => setTimeout(done, 500));
  return first && first === await size() ? first : 0;
}

/** The next new files of a fence. `later` when some are still being written. */
export async function takeWatched(board: unknown, fence: unknown):
Promise<{ files: { name: string, data: ArrayBuffer, mtime: number }[], later: boolean }> {
  const watched = find(board, fence);
  if (!watched) return { files: [], later: false };
  let here: string[];
  try { here = await filesIn(watched.folder); } catch { return { files: [], later: false }; }
  const { news, seen } = fresh(watched.seen, here);
  watched.seen = seen;
  const next = await readable(watched.folder, news, BATCH);
  const sizes = await Promise.all(next.map(name => whole(join(watched.folder, name))));
  const files: { name: string, data: ArrayBuffer, mtime: number }[] = [];
  let bytes = 0, later = false;
  for (const [i, name] of next.entries()) {
    if (!sizes[i]) { later = true; continue; }
    if (files.length && bytes + sizes[i] > BATCH_BYTES) break;
    try {
      const path = join(watched.folder, name);
      const mtime = Math.trunc((await stat(path)).mtimeMs);
      // Copy: `.buffer` of a pooled Buffer holds other data too.
      files.push({ name, data: new Uint8Array(await readFile(path)).buffer, mtime });
      bytes += sizes[i];
    } catch {
      later = true;
    }
  }
  return { files, later };
}

/** These are on the board, and the board is saved. */
export async function tookWatched(board: unknown, fence: unknown, names: unknown): Promise<void> {
  const watched = find(board, fence);
  if (!watched || !Array.isArray(names)) return;
  watched.seen = [...new Set([...watched.seen, ...names.filter((n): n is string => typeof n === 'string')])];
  await save();
}

// Rolling backups of each board file before a save overwrites it: atomic writes
// guard a torn save, not a whole save of something wrong. Plain node:fs, so the
// tests run it as is.

import { copyFile, mkdir, readdir, stat, unlink, utimes } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { moveTo, sweepTemps } from './atomic.mts';

/** A save every few seconds would otherwise copy the board every few seconds. */
export const INTERVAL_MS = 15 * 60 * 1000;
export const KEEP = 10;
/** All of one board's copies together stay under this, the newest two aside. */
export const BUDGET_BYTES = 2 * 1024 ** 3;
const MIN_KEEP = 2;

const plain = (target: string) => basename(target).replace(/\.mbrd$/i, '').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 40) || 'board';
const named = (target: string, key: string) => `${plain(target)}-${createHash('sha256').update(key).digest('hex').slice(0, 8)}`;

/** One folder per board file: its name, and a hash of its path so two boards
 *  named alike in different folders keep apart. Of its file name alone where
 *  `dir` is beside it, so a boards folder that moves takes the copies along. */
export const folderFor = (dir: string, target: string): string =>
  join(dir, named(target, dirname(dir) === dirname(target) ? basename(target) : target));

const settled = new Map<string, Promise<void>>();

/**
 * Up to v1.0.48 a boards folder's copies were under the whole path too. Give
 * those the name they have now, once a run and before `dir` is used. When none
 * fits a board by today's path the folder has moved since, and a board takes the
 * one folder that has its name. `gone` is a board that has just left.
 */
export function settleBackups(dir: string, gone = ''): Promise<void> {
  let done = settled.get(dir);
  if (!done) settled.set(dir, done = settle(dir, gone).catch(() => {}));
  return done;
}

async function settle(dir: string, gone: string): Promise<void> {
  const kept = new Set(await readdir(dir));
  const home = dirname(dir);
  const boards = (await readdir(home)).filter(n => /\.mbrd$/i.test(n)).map(n => join(home, n));
  if (gone && dirname(gone) === home && !boards.includes(gone)) boards.push(gone);
  const give = async (from: string, board: string) => {
    if (!kept.has(from)) return false;
    const to = folderFor(dir, board);
    if (!kept.has(basename(to))) await moveIfThere(join(dir, from), to).catch(() => {});
    return true;
  };
  let inPlace = boards.some(b => kept.has(basename(folderFor(dir, b))));
  for (const b of boards) if (await give(named(b, b), b)) inPlace = true;
  if (inPlace) return;
  for (const b of boards) {
    const stem = `${plain(b)}-`;
    const like = [...kept].filter(n => n.startsWith(stem) && /^[0-9a-f]{8}$/.test(n.slice(stem.length)));
    if (like.length === 1 && boards.filter(o => plain(o) === plain(b)).length === 1) await give(like[0], b);
  }
}

/** A file name that sorts by time and is legal on every system. */
const stampOf = (at: number) => new Date(at).toISOString().replace(/[:.]/g, '-') + '.mbrd';

/**
 * Copy `target` into its backup folder under `dir`, unless the newest copy is
 * younger than INTERVAL_MS, then drop the oldest past KEEP and BUDGET_BYTES.
 * Resolves to the copy it made, or null. A board not yet on disk has nothing to
 * keep. Throws only on a failed copy, which the caller logs and saves anyway.
 */
export async function keepBackup(target: string, dir: string, now = Date.now()): Promise<string | null> {
  let size: number;
  try {
    size = (await stat(target)).size;
  } catch {
    return null;
  }
  if (size === 0) return null;
  await settleBackups(dir);
  const folder = folderFor(dir, target);
  await mkdir(folder, { recursive: true });
  const names = (await readdir(folder)).filter(n => n.endsWith('.mbrd')).sort();
  const newest = names.at(-1);
  if (newest) {
    const at = (await stat(join(folder, newest))).mtimeMs;
    if (now - at < INTERVAL_MS) return null;
  }
  const copy = join(folder, stampOf(now));
  // Under its name only once whole, or a copy that was cut off is listed as a version.
  await sweepTemps(folder, '.mbrd-tmp', now);
  const tmp = copy + '-tmp';
  await copyFile(target, tmp);
  // Windows copies the board's own time along, and INTERVAL_MS counts from this one.
  await utimes(tmp, now / 1000, now / 1000);
  await moveTo(tmp, copy);
  names.push(basename(copy));
  await prune(folder, names);
  return copy;
}

/** Move a folder, or do nothing when there is none by that name. */
const moveIfThere = (from: string, to: string) => moveTo(from, to).catch((err: NodeJS.ErrnoException) => {
  if (err.code !== 'ENOENT') throw err;
});

/**
 * The backups follow a renamed board, and one moved to a folder that keeps them
 * in `into`. Any already under the new name are a deleted board's and are set
 * aside, or prune() would count them as this one's.
 */
export async function moveBackups(from: string, to: string, dir: string, now = Date.now(), into = dir): Promise<void> {
  await settleBackups(dir, from);
  await settleBackups(into);
  if (into !== dir) await mkdir(into, { recursive: true });
  const folder = folderFor(into, to);
  await moveIfThere(folder, `${folder}-${now}`);
  await moveIfThere(folderFor(dir, from), folder);
}

/** Oldest first out, until both limits hold. `names` is sorted, oldest first. */
async function prune(folder: string, names: string[]): Promise<void> {
  const sizes = await Promise.all(names.map(n => stat(join(folder, n)).then(s => s.size, () => 0)));
  let total = sizes.reduce((a, b) => a + b, 0);
  for (let i = 0; i < names.length; i++) {
    const left = names.length - i;
    if (left <= MIN_KEEP) break;
    if (left <= KEEP && total <= BUDGET_BYTES) break;
    await unlink(join(folder, names[i])).catch(() => {});
    total -= sizes[i];
  }
}

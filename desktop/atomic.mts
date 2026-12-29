// A file replaced whole or not at all: a temp file beside the target, flushed
// to the disk, then renamed over it. Without the flush a power loss can keep
// the rename and lose the bytes, and the only copy of a board opens as zeros.
// Pure Node with no `app`, like format.mts, so the root suite runs it.

import { cp, open, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

/** The write each target is on, so the next waits for it. */
const writing = new Map<string, Promise<void>>();

/** Write `data` to `tmp`, flush it, and rename it over `target`. `durable`
 *  also flushes the folder, so the rename itself outlives a power loss. A
 *  write that fails (a full disk) takes its temp file with it: nothing else
 *  would, and a board's half-written copy is the size of the board.
 *
 *  Two writes to one target take turns, in the order they were asked for: side
 *  by side, Windows could refuse one, and the older could land last. */
export function writeAtomic(
  target: string, data: Uint8Array | string, tmp: string, durable = false,
): Promise<void> {
  const write = (writing.get(target) ?? Promise.resolve()).then(() => replace(target, data, tmp, durable));
  const settled = write.catch(() => {}).then(() => {
    if (writing.get(target) === settled) writing.delete(target);
  });
  writing.set(target, settled);
  return write;
}

async function replace(target: string, data: Uint8Array | string, tmp: string, durable: boolean): Promise<void> {
  try {
    const handle = await open(tmp, 'w');
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await moveOver(tmp, target);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
  if (durable) await syncFolder(dirname(target));
}

/** The rename, tried again for a third of a second: Windows refuses it while
 *  anything has the target open, a reader or a virus scanner for a moment. */
async function moveOver(tmp: string, target: string): Promise<void> {
  for (let ms = 10; ; ms *= 2) {
    try {
      return await rename(tmp, target);
    } catch (err) {
      const code = err instanceof Error && 'code' in err ? String(err.code) : '';
      if (process.platform !== 'win32' || ms > 160 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw err;
    }
    await wait(ms);
  }
}

/** Move a file or a folder to a free path, on another disk too. */
export async function moveTo(from: string, to: string): Promise<void> {
  try {
    await moveOver(from, to);
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'EXDEV')) throw err;
    await copyAway(from, to);
  }
}

/** The move no rename can make: the old copy goes only once the new one is
 *  whole and on the disk. */
export async function copyAway(from: string, to: string): Promise<void> {
  const tmp = `${to}.mbrd-tmp`;
  const isFile = (await stat(from)).isFile();
  try {
    await cp(from, tmp, { recursive: true, preserveTimestamps: true });
    if (isFile) {
      const handle = await open(tmp, 'r+');
      try { await handle.sync(); } finally { await handle.close(); }
    }
    await moveOver(tmp, to);
  } catch (err) {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  await syncFolder(dirname(to));
  try {
    await rm(from, { recursive: true });
  } catch (err) {
    // Held open by something: one board and not two, so the old one stays.
    if (isFile) await unlink(to).catch(() => {});
    throw err;
  }
}

/** A temp file older than this was left by a process that died mid-write: no
 *  live write takes an hour. */
export const STALE_TMP_MS = 60 * 60 * 1000;

/** Delete the stale temp files in `dir`, those ending in `suffix`, and answer
 *  their names. Nothing else ever does, once the process that made them is gone. */
export async function sweepTemps(dir: string, suffix: string, now: number): Promise<string[]> {
  const gone: string[] = [];
  for (const name of await readdir(dir)) {
    if (!name.endsWith(suffix)) continue;
    const path = join(dir, name);
    try {
      if (now - (await stat(path)).mtimeMs <= STALE_TMP_MS) continue;
      await unlink(path);
      gone.push(name);
    } catch {
      // Gone already, or not ours to delete.
    }
  }
  return gone;
}

/** When a folder or anything directly in it last changed. A program that saves
 *  a file in place leaves the folder's own time as it was. */
export async function lastChange(dir: string): Promise<number> {
  const paths = [dir, ...(await readdir(dir)).map(name => join(dir, name))];
  return Math.max(...await Promise.all(paths.map(async path => (await stat(path)).mtimeMs)));
}

/** Windows cannot open a folder for a flush, and NTFS journals the rename. */
async function syncFolder(dir: string): Promise<void> {
  if (process.platform === 'win32') return;
  let handle;
  try {
    handle = await open(dir, 'r');
    await handle.sync();
  } catch {
    // A file system that refuses a folder flush still has the file flushed.
  } finally {
    await handle?.close();
  }
}

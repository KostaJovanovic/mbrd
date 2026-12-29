// Which files in a watched folder are new, and can be read (watched.ts). No
// `app`, so the root suite tests it.

import { stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface Watch {
  /** The board's id on this computer, and the fence on it. */
  board: string;
  fence: string;
  folder: string;
  /** The files that are on the board already, or were there from the start. */
  seen: string[];
}

/** What was kept, each row held to its shape. */
export function readWatches(text: string): Watch[] {
  let kept: unknown;
  try { kept = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(kept)) return [];
  return kept.flatMap((row: unknown) => {
    // SAFETY: every field is typed unknown and checked below.
    const { board, fence, folder, seen } = (row ?? {}) as { [K in keyof Watch]?: unknown };
    if (typeof board !== 'string' || typeof fence !== 'string' || typeof folder !== 'string' || !folder) return [];
    return [{ board, fence, folder, seen: Array.isArray(seen) ? seen.filter(n => typeof n === 'string') : [] }];
  });
}

/** The names not seen yet, and `seen` without those that have gone: a file put
 *  there again under an old name is a new one. */
export function fresh(seen: readonly string[], here: readonly string[]): { news: string[], seen: string[] } {
  const known = new Set(seen), there = new Set(here);
  return { news: here.filter(n => !known.has(n)), seen: seen.filter(n => there.has(n)) };
}

/** readFile() takes no more than this at once. */
const READ_MAX = 2 ** 31 - 1;

/** The first `most` of `names` with something in them to read. An empty file or
 *  one too large is passed over and not waited for, or it would hold up the
 *  rest for ever: the folder tells again when it changes. */
export async function readable(folder: string, names: readonly string[], most: number): Promise<string[]> {
  const found: string[] = [];
  for (const name of names) {
    const size = await stat(join(folder, name)).then(s => s.size, () => 0);
    if (size && size <= READ_MAX) found.push(name);
    if (found.length === most) break;
  }
  return found;
}

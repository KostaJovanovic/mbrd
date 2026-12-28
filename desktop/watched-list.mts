// Which files in a watched folder are new (watched.ts). Pure, so the root suite
// tests it.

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

// The boards opened last, newest first: the list behind the taskbar's menu
// (recent.ts). Pure, with no `app`, so the root suite runs it.

export interface Recent {
  path: string;
  title: string;
}

/** As many as Windows shows there unasked. */
export const RECENT_MAX = 10;

/** What was kept, each row held to its shape. */
export function readRecent(text: string): Recent[] {
  let kept: unknown;
  try { kept = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(kept)) return [];
  return kept.flatMap((row: unknown) =>
    (row && typeof row === 'object' && 'path' in row && 'title' in row
      && typeof row.path === 'string' && typeof row.title === 'string' && row.path
      ? [{ path: row.path, title: row.title }] : [])).slice(0, RECENT_MAX);
}

/** `list` with `board` first, or the same list when it is already there as it is.
 *  Windows and macOS match names without case, so two spellings are one board. */
export function noted(list: Recent[], board: Recent, caseless: boolean): Recent[] {
  if (list[0]?.path === board.path && list[0].title === board.title) return list;
  const key = (path: string) => (caseless ? path.toLowerCase() : path);
  return [board, ...list.filter(r => key(r.path) !== key(board.path))].slice(0, RECENT_MAX);
}

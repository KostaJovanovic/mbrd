// The boards and the link named on a command line: a double-click, "Open with", or a second
// launch handing its argv to the first. Pure Node with no `app`, like
// format.mts, so the root suite runs it.
// A relative path is resolved against the launch's own folder, never against
// the running copy's, which is somewhere else after a second launch.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The board somebody shares that a link names (mbrd://join/<room>.<key>, from the
 *  website's own page for it), as the page wants it: `#join=<room>.<key>`. Any page
 *  can open such a link, so it is matched whole and nothing else of it is kept. */
export function joinIn(argv: readonly string[]): string | null {
  for (const arg of argv) {
    const m = /^mbrd:\/\/join\/([0-9a-f]{32}\.[\w-]{22})\/?$/.exec(arg);
    if (m) return `#join=${m[1]}`;
  }
  return null;
}

/** The .mbrd and .mbrd_trnsfr files in `argv`, named in full. Flags and the
 *  executable are skipped. A Linux launcher can hand a file:// URL, since the .deb's desktop
 *  entry takes %U, so one is turned back into its path. */
export function boardsIn(argv: readonly string[], cwd: string): string[] {
  const out: string[] = [];
  for (const arg of argv) {
    if (arg.startsWith('-') || !/\.mbrd(?:_trnsfr)?$/i.test(arg)) continue;
    if (!/^file:\/\//i.test(arg)) { out.push(resolve(cwd, arg)); continue; }
    try { out.push(fileURLToPath(arg)); } catch { /* not a local file: skipped */ }
  }
  return out;
}

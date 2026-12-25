// Board file names in the boards folder, and which paths there the page may
// name. Pure, so the root suite tests it. Main's own check: a page with an XSS
// can send any string.

import { posix, win32 } from 'node:path';

const EXT = '.mbrd';

/** Windows refuses these names, with or without an extension. */
const DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A plain file name that ends in .mbrd: no folder, no hidden dot, and no
 *  character that Windows refuses. Anything left empty becomes "board". */
export function plainName(suggested: unknown): string {
  let stem = (typeof suggested === 'string' ? suggested : '')
    .replace(/\.mbrd$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  if (!stem) stem = 'board';
  if (DEVICE.test(stem.split('.')[0])) stem = '_' + stem;
  return stem + EXT;
}

/** `name.mbrd`, then `name_(2).mbrd`. The underscore is fileNameFor()'s space,
 *  so titleFromFileName round-trips. */
export function nthName(name: string, n: number): string {
  if (n <= 1) return name;
  return name.slice(0, -EXT.length) + `_(${n})` + EXT;
}

/**
 * Whether the page may name `path`: a board file directly in `root`, as
 * boards.ts's list() names one. A colon on Windows would name a stream inside
 * another file.
 */
export function isFolderBoard(path: string, root: string, platform: string = process.platform): boolean {
  const p = platform === 'win32' ? win32 : posix;
  if (!root || !p.isAbsolute(path) || p.resolve(path) !== path) return false;
  const fold = (s: string) => (platform === 'linux' ? s : s.toLowerCase());
  if (fold(p.dirname(path)) !== fold(root)) return false;
  const name = p.basename(path);
  if (platform === 'win32' && name.includes(':')) return false;
  return !name.startsWith('.') && /\.mbrd$/i.test(name);
}

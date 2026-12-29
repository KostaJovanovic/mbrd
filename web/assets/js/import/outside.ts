// A card's file outside the app (desktop/outside.ts, ui/outside.ts): which kinds
// may be opened in another program, and which drop is this app's own drag come
// back. The desktop shell reads the first too. No DOM and no board.

import { EXT_FAMILY, FAMILIES } from './formats.ts';

const KINDS = new Set(['images', 'audio', 'video', 'design', 'documents', 'threed']);
/** Plain text the catalogue files under code. */
const TEXT = new Set(['txt', 'md', 'csv', 'json']);
/** Documents that can run something: a board is a file anybody can have made. */
const RUNS = /^(?:chm|swf|html?|xhtml|mht|mhtml|maff|xps|oxps|(?:do[ct]|p[op]t|pps|xl[sta])m)$/;

/** Whether a file of this kind may be handed to another program to open. An
 *  allow-list: opening a .exe or a script is running it. */
export function opensOutside(ext: string): boolean {
  if (RUNS.test(ext)) return false;
  return TEXT.has(ext) || KINDS.has(FAMILIES[EXT_FAMILY[ext]]?.category ?? '');
}

type Sized = { name: string, size: number };
let out: Sized[] = [];

/** The files a drag has just taken out of the window. */
export function noteDraggedOut(files: readonly Sized[]): void {
  out = files.map(({ name, size }) => ({ name, size }));
}

/** Whether a drop is that same drag, brought back: its cards never left. Said
 *  once: the same file dropped again later is somebody adding it. */
export function isDraggedOut(files: readonly Sized[]): boolean {
  const back = files.length > 0 && files.length === out.length
    && files.every(f => out.some(o => o.name === f.name && o.size === f.size));
  if (back) out = [];
  return back;
}

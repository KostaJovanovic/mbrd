// A card's file outside the desktop app (desktop/outside.ts): dragged past the
// window's edge into a folder or another program, or opened in one, whose saves
// come back into the card. Both answer nothing where there is no such shell.

import { extOf } from '../util.ts';
import { bus, byId, timelinePlaying } from '../state.ts';
import { busy, toast } from '../notify.ts';
import { reportCaught } from '../errors.ts';
import { platform } from '../platform/platform.ts';
import type { OutsideEdit } from '../platform/platform.ts';
import { currentBoardId } from '../storage/storage.ts';
import { replaceItemFile } from '../import/drop.ts';
import { noteDraggedOut, opensOutside } from '../import/outside.ts';

/** A card's own file, as Save the file names it. */
export type OwnFile = { blob: Blob, name: string };

export const canOpenOutside = (own: OwnFile | null) => !!platform.outside && !!own && opensOutside(extOf(own.name));

export async function openOutside(id: string, own: OwnFile): Promise<void> {
  try {
    await platform.outside?.open({ board: await currentBoardId(), item: id }, own);
  } catch (err) {
    reportCaught(err, `opening ${own.name} in another app`);
  }
}

/** Hand a drag that left the window to the system. False with no file to hand
 *  over, and the drag then goes on as it was. */
export function dragOut(files: OwnFile[]): boolean {
  const { outside } = platform;
  if (!outside || !files.length) return false;
  noteDraggedOut(files.map(f => ({ name: f.name, size: f.blob.size })));
  void outside.drag(files).catch(err => reportCaught(err, 'dragging a file out'));
  return true;
}

/** Edits being read into their cards, so that one is not taken twice. */
const taking = new Set<string>();
/** Those saved once more meanwhile. */
const again = new Set<string>();

/** What was saved while its board was not on screen, or while it was being taken. */
async function ask(): Promise<void> {
  for (const edit of await platform.outside?.waiting(await currentBoardId()) ?? []) await take(edit);
}

/** Put a saved file in its card, if that card is on screen. Left waiting
 *  otherwise: every board that comes on screen asks again. */
async function take({ id, board, items }: OutsideEdit): Promise<void> {
  if (taking.has(id)) { again.add(id); return; }
  if (timelinePlaying() || board !== await currentBoardId()) return;
  // The newest that is there: an undo brings back an earlier one.
  const item = [...items].reverse().find(i => byId(i));
  if (!item) return;
  taking.add(id);
  const job = busy('Taking the picture back in');
  try {
    const file = await platform.outside?.take(id);
    if (!file || !byId(item)) return;
    const now = await replaceItemFile(item, file, { edited: true });
    if (now) await platform.outside?.follow(id, now);
  } catch (err) {
    console.error('[mbrd] could not take an edited file back:', err);
    toast('Could not read what the other app saved. Save it there again', 'error');
  } finally {
    job.end();
    taking.delete(id);
  }
  if (again.delete(id)) await ask();
}

/** Called once by main.ts, once the first board is up. */
export function initOutside(): void {
  const { outside } = platform;
  if (!outside) return;
  outside.onEdited(edit => { void take(edit); });
  // A board's id is set just after 'board:load', in the same turn (storage.ts).
  bus.on('board:load', () => { void Promise.resolve().then(ask).catch(err => console.warn('[mbrd] could not ask for edited files:', err)); });
}

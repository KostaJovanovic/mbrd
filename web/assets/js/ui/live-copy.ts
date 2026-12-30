// What a guest may take with them: the board as it is now, as a board of their
// own. The owner's machine sends every card and every file; nobody's tags, no
// bin, no history and no comments are in it.

import { busy, toast } from '../notify.ts';
import { reportCaught } from '../errors.ts';
import { boardHashes, MIME, packBoard } from '../storage/mbrd.ts';
import type { PackedBoard } from '../storage/mbrd.ts';
import { fileCopy, fileNameFor, isAbort, saveBlob } from '../storage/storage.ts';
import type { joinBoard } from '../live/guest.ts';
import { str } from '../util.ts';
import { boardThumb } from './snapshot.ts';

/** Save writes over this visit's own earlier copy; Duplicate makes another each time. */
export type Take = 'save' | 'duplicate' | 'export' | 'share';

let saved: string | undefined, taking = false;

export async function takeCopy(guest: ReturnType<typeof joinBoard>, how: Take): Promise<void> {
  if (taking) return;
  taking = true;
  const job = busy('Getting the board');
  try {
    const doc = await guest.copy();
    if (!doc) { toast('The owner cannot be reached now', 'error'); return; }
    const need = [...boardHashes(doc)].filter(hash => !guest.has(hash));
    let came = 0;
    const missing = await guest.need(need, () => job.step(++came, need.length));
    const title = str(doc.title) || 'Untitled board', thumb = await boardThumb().catch(() => null);
    // SAFETY: serializeBoard()'s own document, off the owner's machine; the packer checks its files and ids.
    const { blob } = await packBoard({ ...doc, title } as Record<string, unknown> & PackedBoard, { thumb, allowMissing: missing > 0 });
    const file = new File([blob], fileNameFor(title), { type: MIME });
    if (how === 'save') saved = await fileCopy(blob, title, thumb, saved);
    else if (how === 'duplicate') await fileCopy(blob, `${title} copy`, thumb);
    else if (how === 'share' && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title });
    else await saveBlob(blob, file.name);
    if (missing) toast(`${missing} ${missing === 1 ? 'file' : 'files'} did not come, and ${missing === 1 ? 'is' : 'are'} not in your copy`, 'error');
    else if (how === 'save' || how === 'duplicate') toast(how === 'save' ? 'Saved to your boards' : `Made ${title} copy, in your boards`);
  } catch (err) {
    if (isAbort(err)) return;
    reportCaught(err, 'keeping a copy of the board');
  } finally {
    job.end();
    taking = false;
  }
}

/** Whether this browser can hand a file to another app. */
export const canSend = () => typeof navigator.canShare === 'function';

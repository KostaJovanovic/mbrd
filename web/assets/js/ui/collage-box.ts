// The Collage letters pop-up in the app (Settings, the Debug fold): ui/collage.ts
// in a box over the board. The board's own wallpaper pictures (ui/wallpaper.ts)
// are cut-outs here too, and one added here is one of them. The page at /collage
// is the same thing without a board (ui/collage-page.ts).

import { el } from '../util.ts';
import { cue } from '../cuelume/engine.ts';
import { canvasBlocked } from '../notify.ts';
import { canvasReads } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import { filesFrom, importFiles } from '../import/drop.ts';
import { getAsset } from '../storage/assets.ts';
import type { Point } from '../geometry.ts';
import { clearCollage, wireCollage } from './collage.ts';
import { openModal } from './dialog.ts';
import { undoAction } from '../state.ts';
import { addPicturesAside, editPicture, ownPictures, removePicture } from './wallpaper.ts';

// Wired on first open: most sessions never do.
let refresh: (() => void) | null = null;

/** Open the box. `centre` is where a picture put on the board lands. */
export async function openCollage(centre: () => Point): Promise<void> {
  // SAFETY: a <dialog> in index.html.
  const dlg = el('collage') as HTMLDialogElement | null;
  if (!dlg || dlg.open) return;
  if (!canvasReads()) { canvasBlocked(); return; }
  if (!refresh) {
    el('collage-close')!.addEventListener('click', () => { cue('pick'); dlg.close(); });
    refresh = wireCollage({
      own: ownPictures,
      picture: hash => getAsset(hash)!.blob,
      add: addPicturesAside,
      edit: editPicture,
      remove: hash => { removePicture(hash); return undoAction()?.run; },
      dropped: async data => (await filesFrom(data)).files,
      finish: async file => {
        const made = await file;
        dlg.close();
        await importFiles([made], centre());
      },
    });
  }
  const closed = openModal(dlg, () => {});
  // In the box while it is up: outside it they are under the backdrop, Cancel out of reach.
  const seat = document.createComment(''), status = [el('busy')!, el('toast')!];
  status[0].before(seat);
  dlg.append(...status);
  // SAFETY: an <input> in the same block.
  const word = el('collage-word') as HTMLInputElement;
  if (onTouch()) { dlg.tabIndex = -1; dlg.focus(); } else word.select();
  refresh();
  await closed;
  seat.replaceWith(...status);
  await clearCollage();
}

// The Collage letters pop-up in the app (Settings, the Debug fold): ui/collage.ts
// in a box over the board. The board's own wallpaper pictures (ui/wallpaper.ts)
// are cut-outs here too, and one added here is one of them. A card made here keeps
// its recipe in meta.collage and opens here again. The page at /collage is the
// same thing without a board (ui/collage-page.ts).

import { el } from '../util.ts';
import { cue } from '../cuelume/engine.ts';
import { canvasBlocked } from '../notify.ts';
import { canvasReads } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import { filesFrom, importFiles, replaceItemFile } from '../import/drop.ts';
import { getAsset } from '../storage/assets.ts';
import type { Point } from '../geometry.ts';
import { clearCollage, readRecipe, wireCollage, type Recipe } from './collage.ts';
import { openModal } from './dialog.ts';
import { byId, undoAction } from '../state.ts';
import { addPicturesAside, editPicture, ownPictures, removePicture } from './wallpaper.ts';

// Wired on first open: most sessions never do.
let refresh: ((recipe: Recipe | null) => void) | null = null;
/** The card the box was opened from, which the last button changes. */
let card: string | null = null;

/** How a card's letters were made, or null when it is not a collage. */
export function collageOf(id: string): Recipe | null {
  const item = byId(id);
  return item?.type === 'image' ? readRecipe(item.meta.collage) : null;
}

/** Open the box, on the letters of a card when one is named. `centre` is where a picture put on the board lands. */
export async function openCollage(centre: () => Point, from: string | null = null): Promise<void> {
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
      finish: async (file, collage) => {
        const made = await file, id = card;
        dlg.close();
        if (id && byId(id)) await replaceItemFile(id, made, { collage });
        else await importFiles([made], centre(), { meta: { collage } });
      },
    });
  }
  card = from;
  el('collage-put')!.textContent = from ? 'Update card' : 'Put on board';
  const closed = openModal(dlg, () => {});
  // In the box while it is up: outside it they are under the backdrop, Cancel out of reach.
  const seat = document.createComment(''), status = [el('busy')!, el('toast')!];
  status[0].before(seat);
  dlg.append(...status);
  // SAFETY: an <input> in the same block.
  const word = el('collage-word') as HTMLInputElement;
  if (onTouch()) { dlg.tabIndex = -1; dlg.focus(); } else word.select();
  refresh(from ? collageOf(from) : null);
  await closed;
  seat.replaceWith(...status);
  await clearCollage();
}

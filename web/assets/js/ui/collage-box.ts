// The Collage letters pop-up in the app (Settings, the Debug fold): ui/collage.ts
// in a box over the board. A card made here keeps its recipe in meta.collage and
// opens here again. The page at /collage is the same thing without a board
// (ui/collage-page.ts).

import { el } from '../util.ts';
import { canvasBlocked } from '../notify.ts';
import { canvasReads } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import { importFiles, replaceItemFile } from '../import/drop.ts';
import type { Point } from '../geometry.ts';
import { clearCollage, ofPicks, ofWords, readRecipe, wireCollage, type Recipe } from './collage.ts';
import { holdStatus, openModal } from './dialog.ts';
import { byId } from '../state.ts';

// Wired on first open: most sessions never do.
let refresh: ((recipe: Partial<Recipe> | null) => void) | null = null;
/** The card the box was opened from, which the last button changes. */
let card: string | null = null;

/** How a card's letters were made, or null when it is not a collage. */
export function collageOf(id: string): Recipe | null {
  const item = byId(id);
  return item?.type === 'image' ? readRecipe(item.meta.collage) : null;
}

/** Open the box, on the letters of a card when one is named, or made of the cut-outs in `picks`; those go into it when it
 *  is open already. `centre` is where a picture put on the board lands, `words` what is in its field. */
export async function openCollage(centre: () => Point, from: string | null = null, picks: readonly string[] | null = null,
  words = ''): Promise<void> {
  // SAFETY: a <dialog> in index.html.
  const dlg = el('collage') as HTMLDialogElement | null;
  if (dlg?.open && picks) refresh?.(ofPicks(picks));
  if (!dlg || dlg.open) return;
  if (!canvasReads()) { canvasBlocked(); return; }
  if (!refresh) {
    el('collage-close')!.addEventListener('click', () => dlg.close());
    refresh = wireCollage({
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
  const closed = openModal(dlg, () => {}), letGo = holdStatus(dlg);
  // SAFETY: an <input> in the same block.
  const word = el('collage-word') as HTMLInputElement;
  if (onTouch()) { dlg.tabIndex = -1; dlg.focus(); } else word.select();
  refresh(from ? collageOf(from) : words ? ofWords(words) : picks && ofPicks(picks));
  await closed;
  letGo();
  await clearCollage();
}

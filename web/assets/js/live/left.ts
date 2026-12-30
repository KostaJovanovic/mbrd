// What a guest did that the owner never answered, over a line that dropped or a
// board they have left since. Laid again on the owner's board once that is here,
// only where it still is as this guest found it, so nobody else's word is undone.

import { board, childOf } from '../state.ts';
import { childDoc, putChild, subtreeOf } from '../board-tree.ts';
import type { Docs } from '../board-tree.ts';
import { heldPreview } from '../storage/assets.ts';
import type { Delta } from '../timeline.ts';
import { here } from './feed.ts';
import { layEdit, seeLive } from './lay.ts';
import { againOn, changesOf, parsed } from './patch.ts';

/** A card nobody else has seen, as text, and the board it is on. */
export type Unseen = { at: string, items: string, desktop: string | null };

/** The change that puts it there. */
export const arrival = (id: string, { items, desktop }: Unseen): Delta => ({
  items: { changed: { [id]: [null, items] } }, ...(desktop ? { desktop: { changed: { [id]: [null, desktop] } } } : null),
});

export function startLeft() {
  let list: { at: string, delta: Delta }[] = [];
  const kids: Docs = {};
  /** Before the owner's board takes the place of this one: the boards its cards open go with it. */
  const keep = (at: string, delta: Delta) => {
    const cards = changesOf(delta, 'items').flatMap(([, , to]) => { const card = parsed(to); return card && childOf(card) ? [card] : []; });
    for (const [id, doc] of Object.entries(subtreeOf(cards))) if (!doc.stub) kids[id] = doc;
    list.push({ at, delta });
  };
  return {
    keep,
    /** The cards on screen whose file is still being read, which are told of only after. */
    keepHeld() {
      for (const it of board.items) {
        if (heldPreview(it.asset?.hash) !== null) keep(here(), arrival(it.id, { at: here(), items: seeLive('items', it.id)!, desktop: seeLive('desktop', it.id) }));
      }
    },
    /** On the board on screen, the owner's: what it lacks of this guest's is an edit of theirs again. */
    replay() {
      const mine = list.filter(l => l.at === here());
      list = list.filter(l => l.at !== here());
      for (const { delta } of mine) {
        const next = againOn(delta, false, seeLive, board.connections, board.title);
        if (!next) continue;
        for (const [id, from, to] of changesOf(next, 'items')) {
          // It had reached the owner, and is in the bin since.
          if (from === null && seeLive('trash', id) && !next.trash?.changed[id]) { delete next.items!.changed[id]; delete next.desktop?.changed[id]; continue; }
          const card = parsed(to), inner = card && childOf(card);
          if (inner && kids[inner]) for (const [one, doc] of Object.entries(kids)) if (!childDoc(one)) putChild(one, doc);
        }
        layEdit(next);
      }
    },
  };
}

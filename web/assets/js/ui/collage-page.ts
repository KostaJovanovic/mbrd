// The page at /collage: the Collage letters pop-up (ui/collage-box.ts) on its own,
// to be sent to somebody. No board: the last button copies. The choices are kept,
// and the cut-outs in the same box the app has in this browser (ui/cutout-box.ts).
// web/collage.html is written by tools/gen-shell.mjs from index.html; the bundle is
// web/assets/collage.js.

import { el } from '../util.ts';
import { initCuelume } from '../cuelume/engine.ts';
import { canvasBlocked, toast } from '../notify.ts';
import { canvasReads } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import { ofPicks, wireCollage } from './collage.ts';
import { setCutHost } from './cutout-box.ts';
import { initMenu } from './menu.ts';
import { initOverlays } from './overlays.ts';

/** Called from the page, not at import (tests/imports.test.js). */
export function initCollagePage(): void {
  initOverlays();
  initCuelume();
  initMenu(null, null);
  if (!canvasReads()) { canvasBlocked(); return; }
  setCutHost({ letters: ids => make(ofPicks(ids)), dropped: async data => [...data.files] });
  const make = wireCollage({
    // The promise and not the picture: Safari lets a page copy only while the press is fresh.
    finish: async file => {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]);
      toast('Picture copied');
    },
  });
  // SAFETY: an <input> in the block copied from index.html.
  const word = el('collage-word') as HTMLInputElement;
  if (!onTouch()) word.select();
  make();
}

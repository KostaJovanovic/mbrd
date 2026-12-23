// The page at /collage: the Collage letters pop-up (ui/collage-box.ts) on its own,
// to be sent to somebody. No board and no storage: pictures added here last until
// the page is closed, and the last button copies. web/collage.html is written by
// tools/gen-shell.mjs from index.html; the bundle is web/assets/collage.js.

import { el } from '../util.ts';
import { initCuelume } from '../cuelume/engine.ts';
import { canvasBlocked, toast } from '../notify.ts';
import { canvasReads } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import { wireCollage } from './collage.ts';
import { initMenu } from './menu.ts';
import { initOverlays } from './overlays.ts';
import { cutOut, pickPictures, sayUncut } from './wallpaper-cut.ts';

/** Called from the page, not at import (tests/imports.test.js). */
export function initCollagePage(): void {
  initOverlays();
  initCuelume();
  initMenu(null, null);
  if (!canvasReads()) { canvasBlocked(); return; }
  const kept = new Map<string, Blob>();
  const make = wireCollage({
    own: () => [...kept.keys()],
    picture: name => kept.get(name)!,
    add: async files => {
      const had = kept.size, asked = (files ?? await pickPictures()).map(file => ({ name: file.name, blob: file }));
      sayUncut(await cutOut(asked, made => { kept.set(`own-${kept.size}`, made.blob); }));
      return kept.size > had;
    },
    dropped: async data => [...data.files],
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

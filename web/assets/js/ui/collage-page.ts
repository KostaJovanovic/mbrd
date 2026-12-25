// The page at /collage: the Collage letters pop-up (ui/collage-box.ts) on its own,
// to be sent to somebody. No board: the choices are kept, but pictures added here
// last until the page is closed, and the last button copies. web/collage.html is
// written by tools/gen-shell.mjs from index.html; the bundle is web/assets/collage.js.

import { el } from '../util.ts';
import { initCuelume } from '../cuelume/engine.ts';
import { canvasBlocked, toast } from '../notify.ts';
import { canvasReads } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import { wireCollage } from './collage.ts';
import { editCut } from './cut-editor.ts';
import { initMenu } from './menu.ts';
import { initOverlays } from './overlays.ts';
import { cutOut, pickPictures, sayUncut, type Photo } from './wallpaper-cut.ts';

/** Called from the page, not at import (tests/imports.test.js). */
export function initCollagePage(): void {
  initOverlays();
  initCuelume();
  initMenu(null, null);
  if (!canvasReads()) { canvasBlocked(); return; }
  let kept: { name: string, blob: Blob, photo?: Photo }[] = [], named = 0;
  // Each its own for good: a letter made of the one before is known by its name.
  const name = () => `own-${named++}`;
  const make = wireCollage({
    own: () => kept.map(cut => cut.name),
    picture: which => kept.find(cut => cut.name === which)!.blob,
    add: async files => {
      const had = kept.length, asked = (files ?? await pickPictures()).map(file => ({ name: file.name, blob: file }));
      sayUncut(await cutOut(asked, ({ blob, photo }) => { kept.push({ name: name(), blob, photo }); }));
      return kept.length > had;
    },
    edit: async which => {
      const cut = kept.find(one => one.name === which);
      const made = cut && await editCut(cut.blob, cut.photo ?? null);
      if (!made) return false;
      const next = { name: name(), blob: made.blob, photo: { blob: (cut.photo ?? cut).blob, x: made.now.x, y: made.now.y } };
      kept = kept.map(one => (one === cut ? next : one));
      return true;
    },
    remove: which => {
      const had = kept;
      kept = kept.filter(cut => cut.name !== which);
      return () => { kept = had; };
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

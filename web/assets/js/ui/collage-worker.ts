// Packs one letter of a collage and cuts its paper off the page, so all of a word's
// are made at the same time: ui/collage.ts keeps several of these. Fetched by URL,
// so it is a bundle of its own, web/assets/collage-worker.js, which only
// `npm run build` makes. No DOM.

import { cutPaper, pack, scrapFor, seeded, type Laid, type Mask, type Piece, type Snips } from './collage-pack.ts';

/** `fat` is the letter's `mask` made as fat as its paper. The `pieces` of a `set` come only the first time it is named. */
export type Ask = { mask: Mask, fat: Mask, set: string, pieces: readonly Piece[] | null, big: number, seed: number, overlap: boolean };
/** Where the pieces lie, how the paper and the scrap under each are cut, and how far off that scrap lies. */
export type Answer = { laid: Laid[], paper: Snips[], scraps: { cut: Snips, x: number, y: number }[] };

const sets = new Map<string, readonly Piece[]>();

globalThis.onmessage = ({ data: { mask, fat, set, pieces: sent, big, seed, overlap } }: MessageEvent<Ask>) => {
  if (sent) sets.set(set, sent);
  const pieces = sets.get(set)!;
  const rnd = seeded(seed), laid = pack(mask, pieces, big, rnd, overlap);
  const answer: Answer = {
    laid,
    paper: cutPaper(fat, rnd),
    scraps: laid.map(b => ({ cut: scrapFor(pieces[b.piece], b.size * .9, 2.7, rnd), x: rnd() * 1.6 - .8, y: rnd() * 1.6 - .8 })),
  };
  postMessage(answer);
};

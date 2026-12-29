// Optimize UI — dialog, progress, result toast. Separate from optimize.ts
// (the work) for the same reason look.ts is separate from appearance.ts.

import { ask } from '../ui/dialog.ts';
import { formatBytes } from '../util.ts';
import { toast, busy } from '../notify.ts';
import { board, discardOriginals, originalsHeld, replaceOldVersions, timelinePlaying } from '../state.ts';
import { otherLevels } from '../board-tree.ts';
import { forgetAssets, settled } from '../storage/assets.ts';
import { boardHashes } from '../storage/mbrd.ts';
import { forgetFileLayout } from '../storage/storage.ts';
import { planOptimize, runOptimize, describeSaving, clipsWantingStills } from './optimize.ts';
import type { Plan } from './optimize.ts';
import { opusAvailable, OPUS_KBPS } from './opus.ts';

/** Phase labels for the progress strip. Unlisted phases are the main encode. */
const PHASE: Record<string, [string, string]> = {
  thumbs: ['Making thumbnails', 'Thumbnail'],
  posters: ['Taking video stills', 'Video still'],
};
const MAIN: [string, string] = ['Optimizing', 'Optimizing'];

// The files a run rewrites, by bucket, empty ones left out. Every bucket
// runOptimize() encodes must be here.
export function workCounts(plan: Plan): [number, string][] {
  const counts: [number, string][] = [
    [plan.pictures.length, 'picture'],
    [plan.sounds.length, 'sound file'],
    [plan.clips.length, 'video'],
  ];
  return counts.filter(([n]) => n);
}

/** Ask, run, and report. Dialog text is built from the plan, not a fixed sentence. */
export async function optimizeBoard() {
  // Photographs still being read have no copies to weigh yet (import/fill.ts).
  await settled();
  const plan = planOptimize();
  const counts = workCounts(plan);

  // plan.posters only counts clips with no cover. A blank cover needs a decode,
  // which the synchronous plan cannot do, so ask here when the cheap count is 0.
  const posters = plan.posters || (await clipsWantingStills()).length;

  if (!counts.length && !posters && !plan.empty.length) {
    // Two different nothings, and telling them apart is the difference between
    // "this is done" and "this button does not work".
    toast(plan.done
      ? `Already optimized - ${plan.done} file${plan.done === 1 ? '' : 's'}, nothing left to do`
      : 'There is nothing on this board to optimize');
    return;
  }

  const lines = counts.length
    ? [counts.map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`).join(', ') +
        ` - ${formatBytes(plan.total)} in total.`]
    // Only clips needing stills, or empty files: say so first, rather than listing
    // zero files.
    : [posters
        ? `Nothing on this board is worth shrinking, but ${posters} ` +
          `video${posters === 1 ? '' : 's'} ${posters === 1 ? 'has' : 'have'} no still yet.`
        : 'Nothing on this board is worth shrinking, but there are empty files on it.'];

  if (plan.pictures.length) lines.push('Pictures are capped at 1200px and rewritten as WebP.');
  // Said because it is the slow part: seconds a file, where a JPEG is a blink.
  const raws = plan.pictures.filter(job => job.raw).length;
  if (raws) {
    lines.push(`${raws === 1 ? 'The camera RAW is' : `${raws} camera RAWs are`} demosaiced first, ` +
      'which takes a few seconds each.');
  }
  // HEIC too: without WebCodecs it is libheif, about a second a photograph.
  const heics = plan.pictures.filter(job => job.heif).length;
  if (heics) {
    lines.push(heics === 1
      ? 'The HEIC photograph is decoded first, and becomes an ordinary picture '
        + 'any browser can open.'
      : `${heics} HEIC photographs are decoded first, and become ordinary pictures `
        + 'any browser can open.');
  }
  if (plan.sounds.length) {
    lines.push(opusAvailable()
      ? `Sound becomes Opus at ${OPUS_KBPS}k, keeping its tags and its album art.`
      : 'Sound is left alone - this browser has no Opus encoder.');
  }
  if (plan.clips.length) lines.push('Videos are capped at 1600px and rewritten as MP4.');
  // Clips are not optimised on the web (see optimize.ts). Say how many are left,
  // so the smaller count does not read as a bug.
  const skippedVideos = plan.skipped.filter(e => e.kind === 'video').length;
  if (skippedVideos && counts.length) {
    lines.push(`${skippedVideos} video${skippedVideos === 1 ? ' is' : 's are'} left as ` +
      `${skippedVideos === 1 ? 'it is' : 'they are'} - clips are not optimised.`);
  }
  // Posters: without one a touch device shows a black box until the clip is
  // tapped.
  if (posters) {
    lines.push(`${posters} clip${posters === 1 ? '' : 's'} will have a still taken ` +
      'from the first frame, so the card shows something before it is played.');
  }
  // The one thing that removes rather than shrinks. A card whose own file is empty
  // goes; one that only wears an empty picture loses the picture.
  const goneCards = plan.empty.filter(e => e.asset).length;
  const goneCovers = plan.empty.filter(e => e.cover && !e.asset).length;
  if (goneCards) {
    lines.push(`${goneCards} card${goneCards === 1 ? '' : 's'} hold${goneCards === 1 ? 's' : ''} ` +
      `an empty file with nothing in it and will be thrown away - ` +
      `${goneCards === 1 ? 'it goes' : 'they go'} to the bin, and one undo brings ` +
      `${goneCards === 1 ? 'it' : 'them'} back.`);
  }
  if (goneCovers) {
    lines.push(`${goneCovers} card${goneCovers === 1 ? '' : 's'} will lose an empty picture ` +
      `and keep everything else.`);
  }
  // Say what was already done, so it does not look like half the board.
  if (plan.done) {
    lines.push(`${plan.done} more ${plan.done === 1 ? 'file has' : 'files have'} been optimized already and will be left alone.`);
  }
  // Only when files are rewritten: a stills-only pass changes no file.
  if (counts.length) {
    lines.push('The originals stay here until you discard them, and one undo puts them back.');
  }

  const answer = await ask({
    title: 'Optimize this board',
    body: lines.join(' '),
    go: 'Optimize',
    cancel: 'Cancel',
  });
  if (answer !== 'go') return;

  // The busy strip (notify.ts), not a toast per file: this is a state, not a
  // receipt.
  const job = busy('Optimizing');
  let report;
  try {
    report = await runOptimize({
      // The plan the dialog was built from, so the run does what was promised
      // rather than re-deriving it from a board that may have moved since.
      plan,
      // Count, filename and phase: the two sweeps at the end run the bar again.
      onProgress: ({ done, total, name, phase }) => {
        const [bare, one] = (phase && PHASE[phase]) || MAIN;
        job.step(done, total);
        job.label(name ? `${one} - ${name}` : bare);
      },
    });
  } catch (err) {
    console.error('[mbrd] optimize failed:', err);
    toast('The board could not be optimized - nothing was changed', 'error');
    return;
  } finally {
    job.end();
  }
  if (!report) {
    toast('Optimize stopped, because another board was opened', 'error');
    return;
  }
  // The next save writes the board's file whole, so what Optimize shrank
  // leaves the file rather than sitting in it as dead bytes.
  forgetFileLayout();
  toast(describeSaving(report));
}

// Discard the originals. Asked separately: the one part that cannot be undone.
export async function discardOptimizeOriginals() {
  if (timelinePlaying()) {
    toast('The timeline cannot be changed while it plays');
    return;
  }
  const held = originalsHeld();
  if (!held) {
    toast('There are no originals from an earlier Optimize');
    return;
  }
  const answer = await ask({
    title: 'Discard the originals?',
    body: `${held} file${held === 1 ? '' : 's'} still have their original version stored here. ` +
      'Discarding frees the space, and the optimisation can no longer be undone.',
    go: 'Discard',
    cancel: 'Keep them',
  });
  if (answer !== 'go') return;
  const n = freeOriginals();
  toast(`${n} original${n === 1 ? '' : 's'} released`);
}

/** The originals out of the cards, the history and the memory; how many went.
 *  freeThePast() in ui/inventory.ts does the same with every earlier version. */
export function freeOriginals(): number {
  const doomed = new Set(discardOriginals());
  // An original can also be a wallpaper, or the picture of another card.
  for (const doc of [board, ...otherLevels()]) for (const hash of boardHashes(doc)) doomed.delete(hash);
  replaceOldVersions(doomed);
  return forgetAssets(doomed).size;
}

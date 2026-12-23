// Optimize UI — dialog, progress, result toast. Separate from optimize.ts
// (the work) for the same reason look.ts is separate from appearance.ts.

import { ask } from '../ui/dialog.ts';
import { formatBytes } from '../util.ts';
import { toast, busy } from '../notify.ts';
import { discardOriginals, originalsHeld } from '../state.ts';
import { settled } from '../storage/assets.ts';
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

/**
 * The files a run rewrites, by bucket, with the empty ones left out. Every
 * bucket runOptimize() encodes must be here: a board of nothing but clips on
 * the desktop was told there was nothing to optimize.
 */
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

  // The plan's own poster count is a hash test - a clip with no cover at all -
  // and it misses the case that matters most here: a cover that is there and
  // has nothing in it. Telling those apart means decoding each one, which the
  // plan may not do (boardWeight() calls it, and it is synchronous), so the
  // question is asked separately and only when the cheap count came back zero.
  // Without this the dialog said "already optimized, nothing left to do" to
  // precisely the board that needed the run: every clip a black rectangle, and
  // the one button that would have fixed them refusing to open.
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
    // A board with nothing to shrink but clips to take stills from, or empty
    // files to clear out. Said first and on its own, because otherwise the
    // dialog opens by listing zero files and then asks to be run anyway.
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
  // Said for the same reason, at a tenth the cost: a HEIC has to be decoded
  // before it can be shrunk, and on a page with no WebCodecs that is libheif
  // rather than the machine's own decoder, which is about a second a photograph.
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
  // Video is not optimised: shrinking a clip needs ffmpeg, and that is not worth
  // waking for a moodboard (see optimize.ts). Say how many are being left alone,
  // so a count smaller than the board holds does not read as a bug.
  const skippedVideos = plan.skipped.filter(e => e.kind === 'video').length;
  if (skippedVideos && counts.length) {
    lines.push(`${skippedVideos} video${skippedVideos === 1 ? ' is' : 's are'} left as ` +
      `${skippedVideos === 1 ? 'it is' : 'they are'} - clips are not optimised.`);
  }
  // The one thing done *to* a video, and worth saying plainly because it is why
  // a phone shows a black box where a clip should be: the card has no picture
  // until the clip is played, and on a touch device it is not played until it
  // is tapped.
  if (posters) {
    lines.push(`${posters} clip${posters === 1 ? '' : 's'} will have a still taken ` +
      'from the first frame, so the card shows something before it is played.');
  }
  // The one thing here that takes something away rather than making it smaller,
  // so it is said plainly and it says where what it takes ends up. The two
  // halves read differently on purpose: a card whose own file is empty has
  // nothing on it at all and goes, while a card that merely wears an empty
  // picture keeps everything else and only loses the picture.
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
  // Said out loud rather than left as a smaller number than expected: a board
  // half of which has already been done should not look like half a board.
  if (plan.done) {
    lines.push(`${plan.done} more ${plan.done === 1 ? 'file has' : 'files have'} been optimized already and will be left alone.`);
  }
  // Only when something is actually being rewritten. A stills-only pass has no
  // originals to keep and nothing to take back - it adds a picture beside a
  // clip and changes no file on the board.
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

  // The waiting strip rather than a toast per file, which is what this was.
  // A toast is a receipt and this is a state: forty of them in a row was the
  // same sentence rewritten forty times, each one resetting its own dismissal
  // timer, and the count buried in a line of prose. See busy() in notify.ts,
  // and ui/overlays.ts for the strip it puts up.
  const job = busy('Optimizing');
  let report;
  try {
    report = await runOptimize({
      // The plan the dialog was built from, so the run does what was promised
      // rather than re-deriving it from a board that may have moved since.
      plan,
      // Named as well as counted: the count says how long is left, the filename
      // says which one is taking it, and the phase says which pass it is on -
      // the two sweeps at the end are each their own pass over their own list,
      // so without that the bar would appear to run three times for no stated
      // reason.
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
  // The next save writes the board's file whole, so what Optimize shrank
  // leaves the file rather than sitting in it as dead bytes.
  forgetFileLayout();
  toast(describeSaving(report));
}

/**
 * Let go of the originals.
 *
 * Its own question, and a plain one: this is the only part of the feature that
 * cannot be taken back, so it is never folded into the optimise itself.
 */
export async function discardOptimizeOriginals() {
  const held = originalsHeld();
  if (!held) {
    toast('There are no originals to discard');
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
  const n = discardOriginals().length;
  toast(`${n} original${n === 1 ? '' : 's'} released`);
}

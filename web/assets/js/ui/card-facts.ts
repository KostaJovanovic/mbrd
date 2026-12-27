// What a card is arranged by that is not on it yet: the colour of its picture
// (meta.tone) and the day its photo was taken (meta.taken). Read once, the first
// time something is arranged by it, then kept on the card and saved with it.

import { noteFacts, markDirty } from '../state.ts';
import { shownHash } from '../board-model.ts';
import { busy } from '../notify.ts';
import { photoHead } from '../import/budget.ts';
import { assetURL, getAsset } from '../storage/assets.ts';
import { toneOfHex } from '../arrange/arrangements.ts';
import { oklch } from '../color.ts';
import { noteTint } from '../canvas/note-model.ts';
import { tokenHex } from './flyout.ts';
import { dominantColors, samplePixels } from './pigments.ts';
import type { Chunk } from './pigments.ts';
import type { Item } from '../board-model.ts';

/** Pictures read at once. */
const AT_ONCE = 6;

/** The smallest copy of what a card shows, or null for a card with no picture. */
function pictureOf(it: Item): string | null {
  const shown = it.type === 'image' ? [it.meta.thumb, it.meta.display, shownHash(it)]
    : [it.meta.thumb, it.meta.cover, it.meta.art];
  return shown.find((h): h is string => typeof h === 'string' && !!getAsset(h)) ?? null;
}

/** Which picture a tone was read off, so another picture on the card is read again. */
const markOf = (hash: string) => hash.slice(0, 8);

/** A picture's strongest colour as its hue, and how light it is over all. */
function toneOfPixels(chunk: Chunk): [number, number] {
  let light = 0, seen = 0;
  for (let i = 0; i < chunk.length; i += 4) {
    if (chunk[i + 3] < 128) continue;
    light += oklch(chunk[i], chunk[i + 1], chunk[i + 2]).L;
    seen++;
  }
  const [strongest] = dominantColors(chunk, 1);
  return [seen ? light / seen : 0, strongest ? toneOfHex(strongest).hue : -1];
}

const round = (n: number) => Math.round(n * 1000) / 1000;

async function readTone(it: Item, hash: string) {
  const url = assetURL(hash);
  const [chunk] = url ? await samplePixels([url], 1) : [];
  // One that cannot be read counts as a grey of middle light, or it is asked for ever.
  const [light, hue] = chunk ? toneOfPixels(chunk) : [0.5, -1];
  noteFacts(it.id, { tone: [round(light), round(hue), markOf(hash)] });
}

/** The file the camera wrote: the original beside a decoded HEIC or RAW, else the card's own. */
const photoOf = (it: Item) =>
  getAsset(typeof it.meta.source === 'string' ? it.meta.source : null) ?? getAsset(it.asset?.hash);

async function readTaken(it: Item) {
  const file = photoOf(it);
  const head = file && await photoHead(file.blob).catch(() => null);
  // 0 is kept too: this one was looked at and says nothing.
  noteFacts(it.id, { taken: head?.taken ?? 0 });
}

/** Notes take the board's palette, so theirs is read every time, with no file to wait for. */
function readNotes(items: readonly Item[]) {
  const sheets = new Map<number, [number, number, string]>();
  for (const it of items) {
    if (it.type !== 'note') continue;
    const tint = noteTint(it.meta.tint) || 1;
    let tone = sheets.get(tint);
    if (!tone) {
      const { light, hue } = toneOfHex(tokenHex(`--note-${tint}`));
      sheets.set(tint, tone = [round(light), round(hue), `note-${tint}`]);
    }
    if (String(it.meta.tone) !== String(tone)) noteFacts(it.id, { tone });
  }
}

/** The readings these cards still need before they can go by `by`. */
function missing(items: readonly Item[], by: string): (() => Promise<void>)[] {
  if (by === 'date') {
    return items.filter(it => it.type === 'image' && !('taken' in it.meta) && photoOf(it))
      .map(it => () => readTaken(it));
  }
  if (by !== 'colour' && by !== 'light') return [];
  return items.flatMap(it => {
    const hash = pictureOf(it);
    const read = Array.isArray(it.meta.tone) ? it.meta.tone[2] : null;
    return hash && read !== markOf(hash) ? [() => readTone(it, hash)] : [];
  });
}

let running: Promise<void> | null = null;

/** Read what these cards need to be arranged by `by`. Null when it is all there already. */
export function readFacts(items: readonly Item[], by: string): Promise<void> | null {
  if (by === 'colour' || by === 'light') readNotes(items);
  const jobs = missing(items, by);
  if (!jobs.length) return null;
  // One run at a time: a second ask waits, then reads only what the first did not.
  running = (running ?? Promise.resolve()).catch(() => {}).then(() => readAll(missing(items, by)));
  return running;
}

async function readAll(jobs: (() => Promise<void>)[]) {
  if (!jobs.length) return;
  const bar = busy(`Reading ${jobs.length} picture${jobs.length === 1 ? '' : 's'}`);
  let next = 0, done = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, jobs.length) }, async () => {
      while (next < jobs.length) {
        await jobs[next++]();
        bar.step(++done, jobs.length);
      }
    }));
  } finally {
    bar.end();
  }
  markDirty();
}

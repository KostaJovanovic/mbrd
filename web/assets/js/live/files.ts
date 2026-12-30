// The files a guest is sent: small ones as they are, and of a big picture the
// board's own small copy, which answers to the picture's id there too, so a crop
// or a turn is made from it. The files themselves go when they are asked for.

import { childOf } from '../state.ts';
import { shownHash } from '../board-model.ts';
import type { Item } from '../board-model.ts';
import { getAsset } from '../storage/assets.ts';
import { bakeDisplayFor, isAnimated } from '../optimize/picture.ts';
import { sha256 } from '../crypto.ts';
import { itemHashes, str } from '../util.ts';
import type { FileHead } from './protocol.ts';

/** A picture this small is sent itself. */
const SMALL_PICTURE = 400_000;
/** The most of anything else, and of a picture that moves, which has no small copy. */
const SMALL_FILE = 2_000_000, MOVING = 8_000_000;
/** Fonts and wallpaper, which the whole board wears. */
export const WORN_FILE = 8_000_000;

export type Parcel = { head: FileHead, blob: Blob };

function parcel(as: string[], from: string): Parcel | null {
  const a = getAsset(from);
  if (!a || !a.size) return null;
  return { head: { as, size: a.size, mime: a.mime, ext: a.ext, name: a.name }, blob: a.blob };
}

/** The very file, or null. */
export function itself(hash: string): Parcel | null {
  const made = parcel([hash], hash);
  return made && { ...made, head: { ...made.head, full: true } };
}

/** Whether what came is what it says it is. */
export const isItself = async (head: FileHead, blob: Blob) => head.as.length === 1 && await sha256(await blob.arrayBuffer()) === head.as[0];

/** One file by its id, when it is no bigger than `most`. */
export const whole = (hash: string, most: number) => ((getAsset(hash)?.size ?? Infinity) <= most ? parcel([hash], hash) : null);

/** What a card's looks need, the thumbnail first. `sent` are ids already on their way. */
export async function* parcelsFor(it: Item, sent: Set<string>): AsyncGenerator<Parcel> {
  if (childOf(it)) return;
  const thumb = str(it.meta?.thumb), small = str(it.meta?.display);
  const one = (made: Parcel | null) => {
    if (made) for (const hash of made.head.as) sent.add(hash);
    return made;
  };
  if (thumb && !sent.has(thumb)) { const made = one(whole(thumb, SMALL_FILE)); if (made) yield made; }
  const picture = it.type === 'image' ? shownHash(it) : null;
  const a = picture ? getAsset(picture) : null;
  if (picture && a && !sent.has(picture)) {
    const vector = a.mime.includes('svg');
    if (a.size <= SMALL_PICTURE || vector || await isAnimated(a.blob)) {
      const made = one(whole(picture, vector ? SMALL_FILE : MOVING));
      if (made) yield made;
    } else {
      const copy = small && getAsset(small) ? small : await bakeDisplayFor(picture).catch(() => null);
      // Not again while this is made: two cards may show one picture.
      const made = sent.has(picture) ? null : one(copy ? parcel([...new Set([picture, copy, ...(small ? [small] : [])])], copy) : whole(picture, MOVING));
      if (made) yield made;
    }
  }
  for (const hash of itemHashes(it)) {
    // The camera's own file behind a picture is nobody's to look at here.
    if (sent.has(hash) || hash === picture || hash === str(it.meta?.source)) continue;
    const made = one(whole(hash, SMALL_FILE));
    if (made) yield made;
  }
}

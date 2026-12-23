// Photographs land first and are read after. A drop of many JPEGs is on the
// board as soon as their headers are in, each card wearing the small copy the
// camera left in the file; reading, hashing and the two copies the board draws
// (meta.display, meta.thumb) follow here, a few files at a time.
// Until then a card holds a stand-in id - see holdFile() in storage/assets.ts.

import { fillHeld, fillRecorded } from '../state.ts';
import { busy, toast } from '../notify.ts';
import { extOf } from '../util.ts';
import { addFile, assetURL, derivedFile, holdFile, settleFile, settled } from '../storage/assets.ts';
import { guardWhile } from '../storage/session.ts';
import { makeThumb, shrinkPicture, DISPLAY_SIDE } from '../optimize/picture.ts';
import { classify, fitToBox, noteDecoded, noteNaturalSize } from '../canvas/renderers.ts';
import { photoHead, IMPORT_LIMITS } from './budget.ts';
import type { PhotoHead } from './budget.ts';
import type { ItemMeta } from '../board-model.ts';

/** Headers read at once. A hard disk answers a queue faster than one at a time. */
const HEADS_AT_ONCE = 24;

/** A drop this small is read before anybody has time to wait for it. */
const FEW = 6;

/** A photograph that can land unread, and its size the way up it is seen. */
export type Quick = { file: File, preview: Blob | null, w: number, h: number };

/** Run `job` over `list`, `n` at a time, in order. */
async function pool<T>(list: readonly T[], n: number, job: (it: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) await job(list[next++]);
  }));
}

/**
 * The files of a drop that can land unread, by file: JPEGs whose header gives
 * their size and their turn, inside every ceiling. None when there are only a
 * few. Everything else is read before it lands, as it always was.
 */
export async function quickPhotos(files: readonly File[]): Promise<Map<File, Quick>> {
  const out = new Map<File, Quick>();
  const photos = files.filter(f => /^image\/jpe?g$/i.test(f.type) && classify(f) === 'image' && f.size <= IMPORT_LIMITS.warnBytes);
  if (photos.length <= FEW) return out;
  const job = busy(`Checking ${photos.length} files`);
  let done = 0;
  await pool(photos, HEADS_AT_ONCE, async file => {
    const head = await photoHead(file).catch(() => null);
    const size = head && uprightSize(head);
    if (size) out.set(file, { file, preview: head.preview, ...size });
    job.step(++done, photos.length);
  });
  job.end();
  return out.size > FEW ? out : new Map();
}

function uprightSize({ dims, turn, jpeg }: PhotoHead) {
  if (!jpeg || !turn || !dims || !(dims.w > 0 && dims.h > 0)) return null;
  if (dims.w * dims.h > IMPORT_LIMITS.pixels) return null;
  return turn > 4 ? { w: dims.h, h: dims.w } : dims;
}

/** The card of a photograph not read yet. prepareFile()'s own shape (import/drop.ts), less the copies. */
export function quickDraft({ file, w, h }: Quick) {
  const meta: ItemMeta = {
    mime: file.type, ext: extOf(file.name), size: file.size, mtime: file.lastModified || 0,
    origName: file.name, sized: true,
  };
  return { type: 'image' as const, name: file.name, x: 0, y: 0, ...fitToBox('image', w, h), meta };
}

/** Take a photograph in unread, for the card that is about to land. */
export function holdPhoto({ file, preview, w, h }: Quick): string {
  const id = holdFile(file, preview);
  // Or fitting the card to its picture would decode the whole of it to ask.
  noteNaturalSize(id, { w, h });
  return id;
}

/** How many photographs are read at once: the decoding is not the page's thread, but it is the machine's. */
const atOnce = () => Math.max(2, Math.min(8, (globalThis.navigator?.hardwareConcurrency || 4) - 2));

/** Read what landed unread, first card first. */
export async function fillPhotos(held: readonly { id: string, photo: Quick }[]) {
  if (!held.length) return;
  guardWhile(settled());
  const job = busy(`Reading ${held.length} photos`);
  const failed: string[] = [];
  let done = 0;
  let undecodable = 0;
  await pool(held, atOnce(), async ({ id, photo }) => {
    let hash: string | null = null;
    const meta: Record<string, unknown> = {};
    try {
      hash = await addFile(photo.file);
      noteNaturalSize(hash, photo);
      Object.assign(meta, await copies(photo.file, photo.w));
    } catch (err) {
      console.error('[mbrd] could not read', photo.file.name, err);
      if (!hash) failed.push(photo.file.name);
    }
    // No copy came out of it: either it needs none, or nothing can draw it.
    const picture = !!(meta.display || meta.thumb)
      || await createImageBitmap(photo.file).then(b => { b.close(); return true; }, () => false);
    if (hash && !picture) undecodable++;
    const shown = await decoded(meta.display);
    // Always, or everything that saves would wait on this file for good.
    settleFile(id, hash);
    fillHeld(id, hash, meta, picture);
    // In the same breath as the last settleFile(), before anything it lets go on.
    if (++done === held.length) fillRecorded();
    // Held past the frame that paints the card, or the decode may be let go first.
    if (shown) setTimeout(() => shown.removeAttribute('src'), 1000);
    job.step(done, held.length);
  });
  job.end();
  if (failed.length) {
    toast(`Could not read ${failed.length === 1 ? failed[0] : `${failed.length} of the photos`}`, 'error');
  } else if (undecodable) {
    // The import's own words for it (importFiles() in drop.ts).
    toast(`${undecodable} shown as cards (this browser can’t decode ${undecodable === 1 ? 'it' : 'them'})`);
  }
}

/**
 * The copy a card is about to show, decoded and held until the card has it. An
 * image whose picture is not decoded yet paints nothing, and every card would
 * blink white on its way from the camera's small copy to this one. Two seconds
 * at most: a browser may leave a hidden tab's decode waiting, and every save
 * waits on this.
 */
async function decoded(display: unknown): Promise<HTMLImageElement | null> {
  const hash = typeof display === 'string' ? display : '';
  const url = hash && typeof Image === 'function' ? assetURL(hash) : null;
  if (!url) return null;
  const img = new Image();
  img.src = url;
  await Promise.race([
    img.decode().then(() => noteDecoded(hash), () => {}),
    new Promise(done => { setTimeout(done, 2000); }),
  ]);
  return img;
}

/** The two copies the board draws a photograph from, filed. Either may be absent, as in prepareFile(). */
async function copies(file: File, width: number) {
  const made = await shrinkPicture(file, { maxSide: DISPLAY_SIDE }).catch(() => null);
  const thumb = made && made.width >= 200
    ? await makeThumb(made.blob, made.width)
    : await makeThumb(file, width);
  const [display, small] = await Promise.all([
    made && addFile(derivedFile(made.blob, 'display')),
    thumb && addFile(derivedFile(thumb.blob, 'thumb')),
  ]);
  const meta: Record<string, unknown> = {};
  if (small) meta.thumb = small;
  if (display) meta.display = display;
  return meta;
}

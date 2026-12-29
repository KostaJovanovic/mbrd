// Board optimizer — strictly user-initiated, lossy, undoable (originals kept
// under meta.was). Pictures via canvas WebP, sound via WebCodecs Opus+Ogg.
// Will not touch files that shrink less than WORTH_IT, will not drop embedded
// art. Video is left alone (ffmpeg is too heavy for a board you look at).

import { board, bus, byId, swapAssets, setItemThumb, setItemPoster, removeItems } from '../state.ts';
import { lanes } from '../storage/zip.ts';
import type { AssetSwap } from '../state.ts';
import type { Asset } from '../storage/assets.ts';
import { toast } from '../notify.ts';
import { addFile, derivedFile, getAsset } from '../storage/assets.ts';
import { formatBytes, itemHashes, extOf, serial } from '../util.ts';
import { PHOTO_EXTS, AUDIO_EXTS, VIDEO_EXTS, SVG_EXTS } from '../import/formats.ts';
import { coverArt, audioTags } from '../import/artwork.ts';
import { shrinkPicture, makeThumb, MAX_SIDE, MAX_SIDE_COVER, QUALITY } from './picture.ts';
import { toOpus, opusAvailable } from './opus.ts';
import { demosaic, isRaw } from './demosaic.ts';
import { heifPicture, isHeic } from '../import/heif.ts';
import { platform } from '../platform/platform.ts';

/** Which of the encoders a file belongs to. Null is "leave it alone". */
type MediaKind = 'image' | 'audio' | 'video';

/** One set of bytes the plan has decided about. */
type Job = {
  hash: string,
  size: number,
  name: string,
  isCover: boolean,
  kind: MediaKind | null,
  // A camera RAW, developed first (encodeOne()). `developed` is the picture the
  // Demosaic row already made, if any.
  raw?: boolean,
  developed?: string,
  // A HEIC, decoded first. No `developed` twin: a decode is cheap.
  heif?: boolean,
};

/** A card carrying a file with no bytes in it, and which half of it is hollow. */
type EmptyEntry = { id: string, asset: boolean, cover: boolean, name: string };

/** What optimising this board would do - see planOptimize(). */
export type Plan = {
  pictures: Job[],
  sounds: Job[],
  // Clips this shell can shrink. Always none on the web, where video is left
  // alone (see optimize/media.ts); the desktop's native ffmpeg encodes them.
  clips: Job[],
  skipped: Job[],
  empty: EmptyEntry[],
  done: number,
  total: number,
  posters: number,
};

// Progress of a run. `phase` names the two sweeps at the end; the main pass has
// none (optimize/ui.ts).
export type Progress = {
  done: number,
  total: number,
  name: string,
  phase?: 'thumbs' | 'posters',
};

// What a run did. The last four counts are optional, filled as their passes
// finish.
export type Report = {
  done: number,
  changed: number,
  before: number,
  after: number,
  failed: number,
  skipped: number,
  emptied?: number,
  items?: number,
  thumbs?: number,
  posters?: number,
};

// As much of a card as this module reads.
type ItemMeta = {
  cover?: string,
  poster?: string,
  shot?: string,
  preview?: string,
  thumb?: string,
  display?: string,
  ext?: string,
  opt?: string[],
  demosaiced?: boolean,
  // The .heic or the camera RAW this card's picture was decoded from at
  // import (import/drop.ts). Never encoded and never kept - see planOptimize().
  source?: string,
};

type ItemView = {
  id: string,
  type?: string,
  name?: string,
  asset?: { hash?: string } | null,
  meta?: ItemMeta | null,
};

/** The board's cards, `meta` seen as typed keys. A function rather than a
 *  binding because loading a board replaces the array. */
const cards = (): ItemView[] => board.items;

// What optimising this board would do, without doing it: the files bucketed by
// what would happen to them, with each bucket's exact size.
export function planOptimize(): Plan {
  const seen = new Set<string>();
  const plan: Plan = { pictures: [], sounds: [], clips: [], skipped: [], empty: [], done: 0, total: 0, posters: 0 };

  for (const item of cards()) {
    // Empty files are removed, not re-encoded: they can never draw. Counted per item,
    // not per hash, because every empty file hashes to the same digest.
    const emptyAsset = !!item.asset?.hash && getAsset(item.asset.hash)?.size === 0;
    const emptyCover = !!item.meta?.cover && getAsset(item.meta.cover)?.size === 0;
    if (emptyAsset || emptyCover) {
      plan.empty.push({
        id: item.id, asset: emptyAsset, cover: emptyCover,
        name: item.name || getAsset(item.asset?.hash)?.name || '',
      });
    }

    // Clips with no still yet, counted so a board of only video still has work
    // (backfillPosters()). The clip itself is not rewritten.
    if (item.type === 'video' && item.asset?.hash && !(item.meta?.cover && getAsset(item.meta.cover))) {
      plan.posters++;
    }
  }

  // Every card's own file before the covers: the first card to reach a hash sets
  // its size ceiling, and a file met as a cover would get the cover's.
  for (const onCover of [false, true]) for (const item of cards()) {
    // What the optimiser already looked at (swapAssets() in state.ts). Re-encoding
    // its own output would be a second generation of loss.
    const marked = new Set(item.meta?.opt || []);
    // A RAW is developed and shrunk, and the result replaces it, preview and display
    // copy included. Only where asset.hash is still the undecodable file (older
    // boards): newer imports keep the picture there and the original at meta.source.
    const stale = !item.meta?.source;
    const raw = stale && isRaw(item) && !!getAsset(item.asset?.hash);
    // A HEIC likewise: createImageBitmap() refuses it, so encodeOne() decodes it.
    const heif = stale && !raw && isHeic(item) && !!getAsset(item.asset?.hash);
    // Only the two references runOptimize() can rewrite: asset.hash and meta.cover.
    // A job for any other would be counted as saved and never applied.
    const hash = onCover ? item.meta?.cover : item.asset?.hash;
    if (!hash || seen.has(hash)) continue;
    const ownRaw = raw && !onCover;
    const ownHeif = heif && !onCover;
    const own = ownRaw || ownHeif;
    const asset = getAsset(hash);
    if (!asset) continue;
    seen.add(hash);
    // Already bucketed as a removal.
    if (!asset.size) continue;
    // Not for a RAW or HEIC: the mark may mean that build or origin could not decode
    // it (WebCodecs needs a secure context), so offer it again.
    if (marked.has(hash) && !own) { plan.done++; continue; }
    plan.total += asset.size;
    const isCover = onCover;
    const name = asset.name || item.name || '';
    const kind = own ? 'image' : mediaKind({
      mime: asset.mime || '',
      ext: extOf(name) || item.meta?.ext || extOf(item.name) || '',
      type: item.type,
      isCover,
    });
    const entry: Job = { hash, size: asset.size, name, isCover, kind };
    if (ownRaw) {
      entry.raw = true;
      if (item.meta?.demosaiced && item.meta.preview) entry.developed = item.meta.preview;
    }
    if (ownHeif) entry.heif = true;
    if (kind === 'image') plan.pictures.push(entry);
    else if (kind === 'audio') plan.sounds.push(entry);
    // Video is counted as skipped on the web and encoded where a native encoder
    // exists.
    else if (kind === 'video' && platform.native.canTranscode()) plan.clips.push(entry);
    else plan.skipped.push(entry);
  }
  return plan;
}

// Which encoder a file belongs to, or null to leave it alone. For audio/video
// the extension leads, because an .m4a is often handed over as video/mp4 or no
// type. Pictures go by MIME. A cover is always a picture: the card's type
// describes the sound, so `isCover` never falls through to it.
function mediaKind({ mime, ext, type, isCover }: {
  mime: string,
  ext: string,
  // The item's own type, which a card is not obliged to carry - the three
  // branches above answer for most files without ever reaching it.
  type: string | undefined,
  isCover: boolean,
}): MediaKind | null {
  if (/^image\//i.test(mime) || SVG_EXTS.has(ext) || PHOTO_EXTS.has(ext)) return 'image';
  if (ext && AUDIO_EXTS.has(ext)) return 'audio';
  // A .ts can be TypeScript, which only the card knows.
  if (type === 'text' && !isCover) return null;
  if (ext && VIDEO_EXTS.has(ext)) return 'video';
  if (/^audio\//i.test(mime)) return 'audio';
  if (/^video\//i.test(mime)) return 'video';
  if (!isCover && (type === 'audio' || type === 'video' || type === 'image')) return type;
  return null;
}

// The long edge a clip is shrunk to (desktop only): a card with room to spare on
// a retina screen. Smaller clips are not scaled up.
const MAX_VIDEO_EDGE = 1600;
const VIDEO_BITRATE = 2_500_000;

// How many of each job run at once, bounded by what a decode costs: a 24 Mpx
// photograph is about 100 MB. Posters stay low because iOS rations video
// decoders hard enough to lose the tab. A stalled clip costs POSTER_MS
// (canvas/poster.ts). Thumbnails are cheap: they decode straight to 100px.
const LANES = {
  get media() { return Math.max(1, Math.min(4, cores() - 1)); },
  get thumbs() { return Math.max(1, Math.min(6, cores() - 1)); },
  posters: 3,
};

/** Cores, where the runtime admits to having any. Node and old engines say 4. */
const cores = () => globalThis.navigator?.hardwareConcurrency || 4;

// Do it. `onProgress` is called as each file finishes. The board is rewritten
// once, at the end, in one undoable commit (swapAssets()); removing empty files
// is a separate commit before it. Null when another board was opened before the
// rewrite: that one was not asked about, and this one is as it was.
export async function runOptimize(
  { onProgress = () => {}, plan = planOptimize() }:
    { onProgress?: (p: Progress) => void, plan?: Plan } = {},
): Promise<Report | null> {
  let left = false;
  const off = bus.on('board:load', () => { left = true; });
  try {
    return await optimize(plan, onProgress, () => left);
  } finally {
    off();
  }
}

async function optimize(
  plan: Plan, onProgress: (p: Progress) => void, left: () => boolean,
): Promise<Report | null> {
  // The dialog's plan is reused, so the run does what was agreed to.

  // Empty files first. A card whose own file is empty is deleted, to the bin. Its
  // own commit, so undoing an optimisation does not bring broken cards back.
  const doomed = plan.empty.filter(e => e.asset).map(e => e.id);
  if (doomed.length) {
    removeItems(doomed, doomed.length > 1
      ? `Remove ${doomed.length} empty files` : 'Remove empty file');
  }

  const jobs = [...plan.pictures, ...plan.sounds, ...plan.clips];
  // hash -> the hash of the smaller replacement. One per set of bytes, not per
  // card. `undefined` is admitted as a key so lookups need no guard.
  const replacement = new Map<string | undefined, string>();
  const report: Report = { done: 0, changed: 0, before: 0, after: 0, failed: 0, skipped: 0 };

  // How wide each replacement came out, so the thumbnail pass can ask the
  // decoder for a small bitmap instead of a full one - see backfillThumbs().
  const width = new Map<string, number>();
  // What each replacement is, for a RAW that becomes a plain picture.
  const typeOf = new Map<string, string>();

  // Counted on completion: a count of started jobs would fill the bar at once.
  let n = 0;
  await lanes(jobs, LANES.media, async job => {
    if (left()) return;
    const asset = getAsset(job.hash);
    if (!asset) { report.skipped++; onProgress({ done: ++n, total: jobs.length, name: job.name }); return; }
    try {
      const smaller = await encodeOne(asset, job);
      if (left()) return;
      report.done++;
      if (!smaller) { report.skipped++; return; }
      const hash = await addFile(new File(
        [smaller.blob], renameFor(asset.name || job.name, smaller.blob.type), { type: smaller.blob.type },
      ));
      // The new bytes hashed to the old id: the file was already exactly this.
      // Nothing to swap, and swapping would leave `was` pointing at itself.
      if (hash === job.hash) { report.skipped++; return; }
      replacement.set(job.hash, hash);
      typeOf.set(hash, smaller.blob.type);
      if (smaller.width) width.set(hash, smaller.width);
      report.changed++;
      report.before += asset.size;
      report.after += smaller.blob.size;
    } catch (err) {
      // One unreadable file is not a failed optimisation. It stays as it is and
      // is counted, and the rest of the board still gets smaller.
      console.warn('[mbrd] could not optimize', job.name || job.hash, err);
      report.failed++;
    } finally {
      onProgress({ done: ++n, total: jobs.length, name: job.name });
    }
  });
  if (left()) return null;
  onProgress({ done: jobs.length, total: jobs.length, name: '' });

  // swapAssets() gets everything looked at, not only what changed, so the next run
  // does not decide it again.
  const looked = new Set(jobs.map(j => j.hash));
  // Empty covers: the card keeps its file and loses the picture. `null` in a swap
  // means drop the reference. Read off the live board, since emptied cards are
  // already gone.
  const hollowCover = new Set(
    plan.empty.filter(e => e.cover).map(e => e.id).filter(id => byId(id)));
  const swaps: AssetSwap[] = [];
  for (const item of cards()) {
    const asset = replacement.get(item.asset?.hash);
    const cover = hollowCover.has(item.id) ? null : replacement.get(item.meta?.cover);
    // `!== undefined`, because null is an instruction. A developed RAW or decoded
    // HEIC is now a plain photograph. Read before swapAssets() rewrites the ext.
    const type = asset ? typeOf.get(asset) || '' : '';
    const plain = asset && (isRaw(item) || isHeic(item)) && type.startsWith('image/')
      ? { ext: type.slice('image/'.length), mime: type } : undefined;
    // The one original not kept under meta.was: a .heic or .dng behind a picture the
    // card already draws. Undo restores the reference; the bytes go on the first
    // save after that.
    const dropSource = typeof item.meta?.source === 'string' && !!item.meta.source;
    if (asset !== undefined || cover !== undefined || dropSource
      || itemHashes(item).some(h => looked.has(h))) {
      swaps.push({ id: item.id, asset, cover, plain, dropSource });
    }
  }
  report.emptied = plan.empty.length;
  report.items = swapAssets(swaps);
  // Items whose picture is not the picture it was a moment ago. Their old
  // thumbnail is a thumbnail of bytes that no longer exist on this card.
  const restaged = new Set(swaps.filter(s => s.asset).map(s => s.id));
  // Posters first: a thumbnail is cut from the item's picture, and a clip's picture
  // is its poster.
  report.posters = await backfillPosters(onProgress, left);
  report.thumbs = left() ? 0 : await backfillThumbs(restaged, width, onProgress, left);
  return report;
}

// Clips with no usable still: a missing cover (a hash lookup) or a blank one (a
// decode, tried only if the lookup passes). Exported because the dialog asks the
// same before offering the run.
export async function clipsWantingStills(): Promise<ItemView[]> {
  const clips = cards().filter(it => it.type === 'video' && it.asset?.hash);
  if (!clips.length) return [];
  const { pictureIsFlat } = await import('../canvas/poster.ts');
  const wanted: ItemView[] = [];
  for (const it of clips) {
    const cover = typeof it.meta?.cover === 'string' ? it.meta.cover : '';
    const held = cover ? getAsset(cover) : null;
    if (!held || await pictureIsFlat(held.blob)) wanted.push(it);
  }
  return wanted;
}
// Give every video a still of its first frame if it has none. Only adds:
// setItemPoster() refuses an item that already has a picture. This is the one
// pass that may fall back to ffmpeg's 30 MB download (optimize/media.ts),
// because the user asked for it; import and idle backfill never do.
async function backfillPosters(onProgress: (p: Progress) => void, left: () => boolean): Promise<number> {
  const wanted = await clipsWantingStills();
  if (!wanted.length) return 0;

  // Loaded here, and from canvas/poster.ts rather than the renderer, which would
  // bring the whole card-building module.
  const { videoFrame } = await import('../canvas/poster.ts');

  let made = 0, n = 0;
  await lanes(wanted, LANES.posters, async item => {
    if (left()) return;
    const asset = getAsset(item.asset?.hash);
    if (!asset) { onProgress({ done: ++n, total: wanted.length, name: item.name || '', phase: 'posters' }); return; }
    try {
      const shot = await videoFrame(asset.blob);
      // ffmpeg, a 32 MB download, only when the browser's own decoder came
      // back with nothing.
      const frame = shot?.blob ?? await viaFfmpeg(asset.blob, asset.name || item.name || 'clip', asset.mime);
      if (!frame) return;
      const hash = await addFile(derivedFile(frame, 'poster'));
      if (left()) return;
      // `true`: the filter above took only clips whose cover has no bytes behind it.
      setItemPoster(item.id, hash, true);
      made++;
    } catch (err) {
      // One clip with no frame is not a failed pass.
      console.warn('[mbrd] no poster for', item.name || item.id, err);
    } finally {
      onProgress({ done: ++n, total: wanted.length, name: item.name || '', phase: 'posters' });
    }
  });
  return made;
}

// A frame from a clip the browser would not open, through ffmpeg, imported only
// here. The name keeps the real extension, which picks the demuxer. Null on any
// failure.
async function viaFfmpeg(blob: Blob, name: string, mime: string): Promise<Blob | null> {
  try {
    const { firstFrame } = await import('./media.ts');
    // Say so: a 30 MB download must not happen silently.
    return await firstFrame(new File([blob], name, { type: mime }), msg => toast(msg));
  } catch {
    return null;
  }
}

// Which bytes an item's thumbnail is cut from, or null if it has no picture: a
// photograph, a clip's poster, or a document's preview (preview first, since the
// asset underneath may not decode).
function thumbSource(it: ItemView): string | null {
  if (it.meta?.preview && getAsset(it.meta.preview)) return it.meta.preview;
  if (it.type === 'image' && it.asset?.hash) return it.asset.hash;
  // The poster, under whichever key it landed on: setItemPoster writes cover,
  // and older boards carry it as poster.
  if (it.type === 'video') {
    for (const key of ['cover', 'poster', 'shot'] as const) {
      if (it.meta?.[key] && getAsset(it.meta[key])) return it.meta[key];
    }
  }
  return null;
}

// Give everything with a picture a thumbnail if it lacks a current one: older
// boards, and pictures just replaced. Runs after swapAssets(), which decides the
// final bytes. Not undoable: a thumbnail is a derived copy.
async function backfillThumbs(
  restaged: Set<string>,
  width: Map<string, number>,
  onProgress: (p: Progress) => void,
  left: () => boolean,
): Promise<number> {
  const wanted = cards().filter(it => {
    if (!thumbSource(it)) return false;
    // Its picture was rewritten, so its thumbnail is stale.
    if (restaged.has(it.id)) return true;
    // A thumb hash with no asset behind it counts as absent.
    return !(it.meta?.thumb && getAsset(it.meta.thumb));
  });
  if (!wanted.length) return 0;

  let made = 0, n = 0;
  await lanes(wanted, LANES.thumbs, async item => {
    if (left()) return;
    const source = thumbSource(item);
    const asset = getAsset(source);
    if (!asset) { onProgress({ done: ++n, total: wanted.length, name: item.name || '', phase: 'thumbs' }); return; }
    try {
      // The width lets makeThumb() decode small. Known for what was just rewritten; 0
      // means a full decode.
      const small = await makeThumb(asset.blob, (source && width.get(source)) || 0);
      if (!small) return;
      const hash = await addFile(derivedFile(small.blob, 'thumb'));
      if (left()) return;
      setItemThumb(item.id, hash);
      made++;
    } catch (err) {
      // An undecodable picture keeps drawing full size.
      console.warn('[mbrd] no thumbnail for', item.name || item.id, err);
    } finally {
      onProgress({ done: ++n, total: wanted.length, name: item.name || '', phase: 'thumbs' });
    }
  });
  return made;
}

// One file, by kind. Null where the only encoder would be ffmpeg (video, or
// sound without WebCodecs Opus): left as it was.
async function encodeOne(asset: Asset, job: Job): Promise<{ blob: Blob, width?: number } | null> {
  // A camera RAW: developed, then shrunk like any photograph. The picture the
  // Demosaic row made is the same development, so it is used where it exists.
  if (job.raw) {
    const developed = job.developed ? getAsset(job.developed)?.blob : null;
    const picture = developed || (await inTurn(() => demosaic(asset.blob))).blob;
    return shrinkPicture(picture, { maxSide: MAX_SIDE, quality: QUALITY });
  }
  // Decoded again, not taken from meta.preview, which may be the camera's small
  // embedded JPEG.
  if (job.heif) {
    const picture = await heifPicture(new File([asset.blob], job.name || 'photo.heic'));
    if (!picture) return null;
    return shrinkPicture(picture, { maxSide: MAX_SIDE, quality: QUALITY });
  }
  // job.kind, not asset.mime: see mediaKind().
  if (job.kind === 'image') {
    return shrinkPicture(asset.blob, {
      // A cover is drawn at a fraction of the card it sits on, so it gets the
      // smaller ceiling. It is never dropped - see the module note.
      maxSide: job.isCover ? MAX_SIDE_COVER : MAX_SIDE,
      quality: QUALITY,
    });
  }
  if (job.kind === 'audio' && opusAvailable()) return toOpus(asset.blob, await carried(asset));
  if (job.kind === 'video') {
    // Only reached on a shell that can transcode. Null means ffmpeg could not read
    // the clip.
    const smaller = await platform.native.transcode(
      await asset.blob.arrayBuffer(), job.name, { maxEdge: MAX_VIDEO_EDGE, bitrate: VIDEO_BITRATE });
    // A result that is not smaller is not worth a generation of loss.
    return smaller && smaller.size < asset.size ? { blob: smaller } : null;
  }
  return null;
}

// One RAW at a time, whatever LANES.media allows: several wasm heaps that size
// lose a phone's tab.
const inTurn = serial();

// A track's tags, and its cover shrunk. JPEG rather than WebP, because some
// players will not draw a WebP from a comment header.
async function carried(asset: Asset) {
  // Both read the same blob independently, so they run together. Lifted: a cover
  // past the ceiling was said yes to when the file came in, and is shrunk here.
  const [tags, art] = await Promise.all([
    audioTags(asset.blob, true).catch(() => []),
    coverArt(asset.blob, true).catch(() => null),
  ]);
  if (!art) return { tags };
  const small = await shrinkPicture(art, {
    maxSide: MAX_SIDE_COVER, quality: QUALITY, type: 'image/jpeg',
  }).catch(() => null);
  if (!small) return { tags, cover: art };
  // shrinkPicture already decoded the cover to resize it; carry its dimensions
  // through so pictureBlock does not decode the same image a second time.
  return {
    tags,
    cover: new File([small.blob], 'cover.jpg', { type: 'image/jpeg' }),
    coverW: small.width, coverH: small.height,
  };
}

// The old name with the new extension. Every type an encoder here returns needs
// an entry: addFile() takes the ext from this name, and `.bin` has no type after
// a reopen.
export function renameFor(name: string, mime: string) {
  const exts: Record<string, string> = {
    'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png',
    'audio/ogg': 'opus', 'video/webm': 'webm', 'video/mp4': 'mp4',
  };
  const ext = exts[mime] || 'bin';
  const stem = String(name || 'file').replace(/\.[^.]*$/, '') || 'file';
  return `${stem}.${ext}`;
}

/** "3 files, 41.2 MB smaller" - the sentence the toast says afterwards. */
export function describeSaving(report: Report) {
  // Derived passes count as work done: on some boards they are all of it.
  const derived = [
    report.thumbs && `${report.thumbs} thumbnail${report.thumbs === 1 ? '' : 's'} made`,
    report.posters && `${report.posters} video still${report.posters === 1 ? '' : 's'} taken`,
    // Named, not folded into the byte count: an empty file frees nothing.
    report.emptied && `${report.emptied} empty file${report.emptied === 1 ? '' : 's'} removed`,
  ].filter(Boolean).join(', ');
  if (!report.changed) return derived || 'Nothing on this board was worth shrinking';
  const saved = report.before - report.after;
  return `${report.changed} file${report.changed === 1 ? '' : 's'} rewritten, ` +
    `${formatBytes(saved)} smaller` +
    (derived ? `, ${derived}` : '') +
    (report.failed ? ` - ${report.failed} could not be read` : '');
}

/** The weight of everything the board is carrying, for the dialog's first line. */
export const boardWeight = () => planOptimize().total;

// Getting things onto the board: drop, paste, picker, .mbrd open.
// All paths funnel into importFiles() — hash, classify, arrange, add.

import { extOf, itemHashes, readToken } from '../util.ts';
import { platform, isDesktop } from '../platform/platform.ts';
import { toast, busy } from '../notify.ts';
import type { ToastAction } from '../notify.ts';
import {
  board, bus, addItems, replaceItem, select, setItemCover, NOTE_MAX, baseStep, startSettling,
  timelinePlaying, retypeItem, byId, arrangedBy, markDirty,
} from '../state.ts';
import { cleanPath } from './archive.ts';
import { addFile, derivedFile, getAsset } from '../storage/assets.ts';
import { makeByteBudget, overPixelBudget, photoHead, pixelCrossing, IMPORT_LIMITS } from './budget.ts';
import { quickPhotos, quickDraft, holdPhoto, fillPhotos } from './fill.ts';
import type { Quick } from './fill.ts';
import { isDraggedOut, noteDraggedOut } from './outside.ts';
import { allow, isAllowed, isOversize, fileKey, mb, withLift } from '../consent.ts';
import {
  classify, defaultSize, measureSize, fitToBox, linkDraft, isRetryable, swatchHex, SWATCH_DEFAULT,
} from '../canvas/renderers.ts';
import { videoFrame, videoDrawsBlank, pictureIsFlat } from '../canvas/poster.ts';
import { linkURL } from '../canvas/links.ts';
import { iframeURL, embedFor } from '../canvas/embed.ts';
import { arrange, mobileOrder } from '../arrange/arrangements.ts';
import { coverArt, mayHaveArt } from './artwork.ts';
import { isSourceCode, mediaFacts } from './containers.ts';
import { embeddedPreview, NOT_PORTABLE, PORTABLE_MIN_EDGE } from './preview.ts';
import { heifPicture } from './heif.ts';
import { HEIC_EXTS, RAW_EXTS } from './formats.ts';
// Statically, unlike import/pdf.ts below it: this one reaches storage/zip.ts and
// nothing else, and the zip reader is already in memory - it is what opens every
// .mbrd. There is no dependency to defer and so no reason to defer it.
import { hasBakedPreview, bakedPreview } from './document.ts';
import { isDeck, slideOneRaster } from './slide.ts';
import { isWordDoc, pageOneRaster } from './page-one.ts';
import { isTiffFile, tiffRaster } from './tiff.ts';
import { makeThumb, shrinkPicture, DISPLAY_SIDE } from '../optimize/picture.ts';
import { looksLikeMbrd } from '../storage/mbrd.ts';
import { openOrMergeFile, mergeBoardFile, onThisBoard } from '../storage/storage.ts';
import { importCanvas, looksLikeCanvas } from './canvas-file.ts';
import { importPur, looksLikePur } from './pur-file.ts';
import { stickerShape, stickerTint, DEFAULT_SHAPE } from '../stickers/catalogue.ts';
import { tilePictures } from '../style-tile.ts';
import { NOTE_TINTS } from '../canvas/note-model.ts';
import type { Point } from '../arrange/arrangements.ts';
import type { Size } from '../canvas/renderers.ts';
import type { Item, ItemMeta } from '../board-model.ts';
import { noteNameOf } from '../board-model.ts';

/** Pre-layout item draft. x/y are placeholders until the arrangement fills them. */
export type Draft = {
  type: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  // Absent on a link, which points at an address rather than carrying bytes -
  // the same shape linkDraft() makes for a pasted URL.
  asset?: { hash: string, embedded: boolean };
  meta: ItemMeta;
};

/** One file under a folder dropped from the disk, by its path below that folder. */
type DiskFile = { path: string, file: File };

/** A folder inside a dropped folder: it lands as one folder card holding every file under it. */
type DiskFolder ={ name: string, entries: DiskFile[] };

/** What importFiles() takes: files, cards already made (a folder out of an archive), and disk folders. */
export type Incoming = File | Draft | DiskFolder;

const isFile = (x: Incoming): x is File => x instanceof File;

/** How Unzip and Open land what a card held (import/unpack.ts): as one undo step with its leaving. */
type Replace = { id: string, label: string, verb: string };

/** Wider than MeasuredSize: absent `decodable` is the falsy default the reads below rely on. */
type DraftSize = Size & { decodable?: boolean, measured?: boolean, natural?: Size };

/** Narrow FileSystemEntry to its subtypes (where file()/createReader() live). */
const isFileEntry = (e: FileSystemEntry): e is FileSystemFileEntry => e.isFile;
const isDirEntry = (e: FileSystemEntry): e is FileSystemDirectoryEntry => e.isDirectory;

/** Extensions a browser can turn into a FontFace. Here (not ui/fonts.ts) to avoid a layer edge. */
const FONT_EXTS = new Set(['woff2', 'woff', 'ttf', 'otf']);

/** Internet-shortcut files: Windows .url (INI text), macOS .webloc (plist). */
const SHORTCUT_EXTS = new Set(['url', 'webloc']);

/** The address in a Windows .url (INI) or macOS .webloc (plist), pattern-matched
 *  and held to linkURL(). Null for a binary .webloc or nothing openable. */
async function shortcutURL(file: File): Promise<URL | null> {
  const text = await file.text().catch(() => '');
  if (!text) return null;
  const url = text.match(/^\s*URL\s*=\s*(\S.*?)\s*$/im)?.[1]
    ?? text.match(/<key>\s*URL\s*<\/key>\s*<string>([\s\S]*?)<\/string>/i)?.[1]
    ?? text.match(/<string>\s*(https?:\/\/[\s\S]*?)\s*<\/string>/i)?.[1];
  return url ? linkURL(url) : null;
}

/** Guard against someone dropping a whole photo library by accident. */
export const MAX_FILES = 500;

/** The large-import prompt, injected (ui/ is above). Unwired it allows
 *  everything: a courtesy, not a destructive-action guard. */
export type ImportPrompt =
  (opts: { title: string, body: string, go: string, cancel?: string }) => Promise<string>;

let confirmImport: ImportPrompt | null = null;
export function setImportPrompt(fn: ImportPrompt | null | undefined) {
  confirmImport = typeof fn === 'function' ? fn : null;
}

/** The camera, for the summary's "Show them". Injected: import/ is below it. */
type ImportRevealer = {
  offScreen: (items: readonly Item[]) => boolean,
  show: (ids: readonly string[]) => void,
};

let revealer: ImportRevealer | null = null;
export function setImportRevealer(r: ImportRevealer | null) { revealer = r; }

/** How many failed names the "Which?" answer spells out before counting the rest. */
const WHICH_NAMES = 6;

/** "Which?" for failures, else "Show them" when the cards landed off screen. */
function summaryAction(failed: readonly string[], added: readonly Item[]): ToastAction | undefined {
  if (failed.length) {
    return {
      label: 'Which?',
      run: () => {
        const named = failed.slice(0, WHICH_NAMES).join(', ');
        const more = failed.length - WHICH_NAMES;
        toast(`Could not read ${named}${more > 0 ? ` and ${more} more` : ''}`, 'error');
      },
    };
  }
  if (!revealer || !added.length || board.layoutMode === 'mobile' || !revealer.offScreen(added)) return undefined;
  const ids = added.map(i => i.id);
  const show = revealer.show;
  return { label: 'Show them', run: () => show(ids) };
}

/** On Oversize, ask and retry lifted. Null when it fails. Keyed by file: one
 *  question however many ceilings it hits. */
function asking<T>(file: File, read: (lift: boolean) => Promise<T | null>): Promise<T | null> {
  return withLift(read, fileKey(file), `${file.name} - ${mb(file.size || 0)}`, 'Import', () => null)
    .catch(() => null);
}

/** The shared hidden file input. Three entry points take turns via `dataset.mode`. */
// SAFETY: #file-input is an <input type="file"> in index.html.
const fileInput = () => document.getElementById('file-input') as HTMLInputElement;

/** Concurrency for prepareFile(). Low: each holds a whole file in memory while hashing/measuring. */
const IMPORT_WORKERS = 6;

/** Minimal viewport surface — screen-to-world and view centre. Narrow to stay loadable without a browser. */
export interface DropViewport {
  toWorld(x: number, y: number): Point;
  centreWorld(): Point;
  cursor?: Point | null;
}

export function initDrop(vp: DropViewport) {
  // Both ids declared in index.html — absent = broken build.
  const overlay = document.getElementById('drop-overlay')!;
  let depth = 0;                       // dragenter/dragleave fire per child element
  let lastPoint: Point | null = null;

  // Also hide when dragover stops: GTK leaves the window without a dragleave.
  const DRAG_IDLE_MS = 600;
  let idle = 0;
  const show = () => { overlay.hidden = false; };
  const hide = () => { depth = 0; clearTimeout(idle); overlay.hidden = true; };
  const stillDragging = () => { clearTimeout(idle); idle = window.setTimeout(hide, DRAG_IDLE_MS); };

  // Type-guard predicate: narrows dt so handlers can read the payload they accepted.
  const takes = (dt: DataTransfer | null): dt is DataTransfer => hasFiles(dt) || hasLink(dt);

  addEventListener('dragenter', e => {
    if (!takes(e.dataTransfer)) return;
    e.preventDefault();
    // No overlay while the Timeline plays: nothing lands on the board then.
    if (timelinePlaying()) return;
    depth++;
    show();
    stillDragging();
  });

  addEventListener('dragover', e => {
    if (!takes(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = timelinePlaying() ? 'none' : 'copy';
    lastPoint = { x: e.clientX, y: e.clientY };
    stillDragging();
  });

  // A drag that ends anywhere, dropped or cancelled, takes the overlay with it.
  addEventListener('dragend', hide);

  addEventListener('dragleave', e => {
    if (!takes(e.dataTransfer)) return;
    if (--depth <= 0) hide();
  });

  // A press here means a drag out of the window is over.
  addEventListener('pointerdown', () => noteDraggedOut([]), true);

  addEventListener('drop', async e => {
    if (!takes(e.dataTransfer)) return;
    e.preventDefault();
    hide();
    // Still prevented above, or the browser would open the file in the tab.
    if (timelinePlaying()) { bus.emit('readonly'); return; }
    const pt = lastPoint || { x: e.clientX, y: e.clientY };
    const at = vp.toWorld(pt.x, pt.y);
    // Files first: a drag can carry both files and a URL; files are the intent.
    if (hasFiles(e.dataTransfer)) {
      // The overlay is already down and importFiles() has not started, so a
      // folder walk of any size happens on a screen showing nothing at all.
      const walk = busy('Reading the drop');
      const same = onThisBoard();
      const incoming = await filesFrom(e.dataTransfer).finally(() => walk.end());
      if (isDraggedOut(incoming.files)) return;
      if (!(await same())) return;
      await importFiles([...incoming.files, ...incoming.folders], at, {
        avoidOverlap: incoming.fromFolder,
        truncated: incoming.truncated,
        whole: async () => {
          const all = await incoming.all();
          return [...all.files, ...all.folders];
        },
      });
      return;
    }
    const urls = urlsFrom(e.dataTransfer);
    // Overlay already accepted (drag contents unreadable until drop), so toast on empty.
    if (!urls.length) { toast('That link is not one this can open'); return; }
    addLinks(at, urls);
  });

  addEventListener('paste', async e => {
    const target = e.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /INPUT|TEXTAREA/.test(target.tagName))) return;
    // Nor a paste aimed into a dialog: with a ribbon button or a dialog's Cancel
    // focused, the text landed on the board behind it as a .md card, unseen.
    if (target instanceof Element && target.closest('dialog[open]')) return;
    // Under cursor if known, otherwise centre of view (touch device or no prior pointer).
    const centre = vp.cursor
      ? vp.toWorld(vp.cursor.x, vp.cursor.y)
      : vp.centreWorld();
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) {
      e.preventDefault();
      await importFiles(files, centre);
      return;
    }
    const text = e.clipboardData?.getData('text/plain');
    if (text && text.trim()) {
      e.preventDefault();
      // Strict: linkURL() only accepts a bare URL, not a paragraph mentioning one.
      const url = linkURL(text);
      if (url) { addLink(centre, url); return; }
      // Pasted <iframe> embed block (YouTube/Spotify share markup). Canonicalised
      // to its page URL here — an embed address is plumbing, unlike a typed URL
      // which is left as-is.
      const framed = iframeURL(text, linkURL);
      if (framed) addLink(centre, embedPage(framed));
      else await importFiles([pastedFile(text)], centre);
    }
  });

  // Shared hidden input — Add files, picker fallback, and cover picker.
  const input = fileInput();
  input.addEventListener('change', async () => {
    const mode = input.dataset.mode;
    // Not ours — storage.ts uses the same input for .mbrd opens.
    if (mode !== 'content' && mode !== 'cover' && mode !== 'replace') return;
    const files = [...(input.files || [])];
    input.value = '';
    delete input.dataset.mode;
    // Reset so the next "Add files" is not still filtered to images.
    input.accept = '';
    input.multiple = true;
    if (mode === 'cover') {
      const id = pickedFor;
      pickedFor = null;
      if (id && files[0]) await applyCover(id, files[0]);
      return;
    }
    if (mode === 'replace') {
      const id = pickedFor;
      pickedFor = null;
      if (id && files[0]) await replaceItemFile(id, files[0]);
      return;
    }
    if (files.length) await importFiles(files, vp.centreWorld());
  });
}

/** Pasted text as an .md document, not a note. `asTyped` keeps the text's ends,
 *  for a sticky still being written. */
function pastedFile(text: string, asTyped = false): File {
  // Normalise CRLF on the way in, same as renderMarkdown().
  const lf = text.replace(/\r\n?/g, '\n');
  const body = asTyped ? lf : lf.trim();
  return new File([body], `${pastedName(body)}.md`, { type: 'text/markdown' });
}

/** How much of the first line a pasted document is named after. */
const PASTE_NAME_MAX = 48;

/** A filename-safe title from the first line of prose: the zip entry name. */
function pastedName(text: string): string {
  for (const line of text.split('\n')) {
    if (PASTE_NAME_SKIP.test(line)) continue;
    const title = line
      .replace(/^ {0,3}(#{1,6} +|> ?|[-*+] +|\d{1,9}[.)] +)/, '')
      .replace(/[\p{Cc}/\\:*?"<>|]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, PASTE_NAME_MAX)
      .trim();
    if (title) return title;
  }
  // All punctuation or empty — caller already refused empty pastes.
  return 'Pasted text';
}

/** A fence or a thematic break: a line of Markdown with no words in it. */
const PASTE_NAME_SKIP = /^ {0,3}(```|~~~|((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$)/;

/** A long note as the card of an .md document, its place left out. */
export async function noteDraft(markdown: string, opening = false) {
  const { x: _x, y: _y, ...draft } = await prepareFile(pastedFile(markdown, opening));
  return draft;
}

/**
 * A note past NOTE_SHEET_MAX becomes an .md document where it was, as one step
 * (setNoteOverflow, wired by main.ts). `opening`: the editor takes over
 * mid-sentence, so no toast and the words kept as typed. The new id, or null.
 */
export async function noteToFile(id: string, markdown: string, opening = false): Promise<string | null> {
  try {
    const draft = await noteDraft(markdown, opening);
    // The note may have been deleted while the file was hashed.
    const made = retypeItem(id, draft, 'Turn note into file');
    if (!made) return null;
    if (!opening) toast(`Too long for a sticky - saved as ${draft.name}`);
    return made.id;
  } catch (err) {
    console.error('[mbrd] note to file failed', err);
    toast('Could not save the note as a file', 'error');
    return null;
  }
}

/** The card a cover or replacement picker was opened for. Every picker sets it:
 *  a cancelled one fires no change and would leave it armed. */
let pickedFor: string | null = null;

/** Attributes are set every time, since a cancelled picker leaves them as they were. */
function openPicker(mode: 'content' | 'replace' | 'cover', id: string | null, accept = '', camera = false) {
  const input = fileInput();
  input.accept = accept;
  input.multiple = mode === 'content' && !camera;
  // A phone opens its camera in place of its files (MbrdChromeClient.java in the app).
  if (camera) input.setAttribute('capture', 'environment');
  else input.removeAttribute('capture');
  input.dataset.mode = mode;
  pickedFor = id;
  input.click();
}

/** Open OS file picker for content. */
export function pickFiles() {
  openPicker('content', null);
}

/** A phone's own photo picker. */
export function pickPhotos() {
  openPicker('content', null, 'image/*,video/*');
}

/** A phone's camera; what it takes lands as a card. */
export function takePhoto() {
  openPicker('content', null, 'image/*', true);
}

/** Choose the file a card should hold instead of its own. See replaceItemFile(). */
export function pickReplacement(id: string) {
  openPicker('replace', id);
}

/** Hashes the board names and the registry lacks. Take it before an import,
 *  which registers what it reads. */
function missingHashes(): Set<string> {
  const out = new Set<string>();
  for (const it of board.items) for (const h of itemHashes(it)) if (!getAsset(h)) out.add(h);
  return out;
}

/** Redraw the cards whose missing file just arrived; returns how many. */
function heal(hashes: ReadonlySet<string>): number {
  let n = 0;
  for (const it of board.items) {
    if (!itemHashes(it).some(h => hashes.has(h))) continue;
    n++;
    bus.emit('item', it.id);
  }
  // The board reads the same, but its file still lacks the bytes.
  if (n) markDirty();
  return n;
}

/** What a card keeps through a replace: its own say, not the file's. */
const KEPT_META = ['tags', 'locked', 'fit'] as const;

/**
 * Another file in the same card, as one step. Kept: place, width, tags, anchor,
 * fit and relations (retypeItem()); the height follows the new shape. Kept key
 * by key on purpose: a rotation or crop belonged to the old picture. With
 * `collage` it is the same letters made anew (ui/collage-box.ts), so the tilt,
 * a bare card and a name given by hand stay too. `edited` is the card's own file
 * saved by another program (ui/outside.ts): name and tilt stay, and with the
 * same number of pixels so does what was done to the picture here. Answers the
 * card's new id.
 */
export async function replaceItemFile(
  id: string, file: File, { retry = false, collage, edited = false }: { retry?: boolean, collage?: unknown, edited?: boolean } = {},
): Promise<string | undefined> {
  const was = byId(id);
  if (!was) return;
  if (!(await pixelsAllowed(file))) return;
  const sameSize = edited && was.type === 'image' && await sameNatural(was.asset?.hash, file);
  const missing = missingHashes();
  let draft: Draft;
  try {
    draft = await prepareFile(file);
  } catch (err) {
    console.error('[mbrd] replace failed for', file.name, err);
    toast(`Could not read ${file.name}`, 'error');
    return;
  }
  // The card may have gone while the file was read.
  const card = byId(id);
  if (!card) return;
  // The very file the card lost: the card is whole again as it was, so it is
  // healed rather than rebuilt - nothing about it changes but its bytes.
  const same = draft.asset?.hash;
  if (same && same === card.asset?.hash && missing.has(same)) {
    heal(new Set([same]));
    toast(`Found the file for ${card.name || 'this card'}`);
    return;
  }
  // A retry that came out a named card again changes nothing, so it makes no
  // undo step either.
  if (retry && draft.type !== 'image') {
    toast(`Still no picture for ${card.name || file.name} - this browser cannot draw it`);
    return;
  }
  // Saved as something that cannot be drawn: the picture the card has is better.
  if (edited && card.type === 'image' && draft.type !== 'image') {
    toast(`${file.name} was saved, but it cannot be drawn, so the card keeps its picture`, 'error');
    return;
  }
  const { x: _x, y: _y, ...rest } = draft;
  const meta: ItemMeta = { ...rest.meta };
  for (const key of sameSize ? [...KEPT_META, ...PICTURE_META] : KEPT_META) if (key in card.meta) meta[key] = structuredClone(card.meta[key]);
  if (collage) {
    meta.collage = collage;
    // Off as well as on: a cut-out arrives with no card.
    if ('bare' in card.meta) meta.bare = card.meta.bare; else delete meta.bare;
  }
  const w = card.w;
  const h = !sameSize && rest.w > 0 && rest.h > 0 ? Math.round(w * rest.h / rest.w) : card.h;
  // A retry is the same file, so a rename still stands.
  const name = retry || edited || (collage && card.name !== card.meta.origName) ? card.name : rest.name;
  const rot = collage || edited ? card.rot : 0;
  const made = retypeItem(id, { ...rest, name, w, h, rot, meta },
    retry ? 'Retry picture' : collage ? 'Edit letters' : edited ? 'Edit in another app' : 'Replace file');
  if (!made) return;
  toast(retry ? `Made a picture for ${card.name || file.name}` : collage ? 'Card updated'
    : edited ? `${card.name || file.name} is as you saved it` : `Replaced with ${file.name}`);
  return made.id;
}

/** What was done to a picture here, which a file of other proportions would undo. */
const PICTURE_META = ['crop', 'flip', 'rotate', 'adjust', 'matte'] as const;

/** Whether a new file has exactly as many pixels each way as the picture under `hash`. */
async function sameNatural(hash: string | undefined, file: File) {
  const old = getAsset(hash)?.blob;
  if (!old) return false;
  const [a, b] = await Promise.all([new File([old], file.name, { type: old.type }), file]
    .map(f => measureSize('image', f).then(s => s.natural, () => undefined)));
  return !!a && !!b && a.w === b.w && a.h === b.h;
}

/** Cards being retried now. A second press while the first is reading does nothing. */
const retrying = new Set<string>();

/** Read a named card's picture again: a decoder may have loaded since, or the
 *  answer to a ceiling changed. */
export async function retryPicture(id: string) {
  const card = byId(id);
  const asset = card?.asset ? getAsset(card.asset.hash) : null;
  if (!card || !asset || !isRetryable(card) || retrying.has(id)) return;
  const origName = card.meta?.origName;
  const name = typeof origName === 'string' && origName ? origName : asset.name || card.name || 'picture';
  const file = new File([asset.blob], name, { type: asset.mime || asset.blob.type || '' });
  retrying.add(id);
  const job = busy('Making a picture');
  try {
    await replaceItemFile(id, file, { retry: true });
  } finally {
    job.end();
    retrying.delete(id);
  }
}

/** Choose a picture for one card. See setItemCover() in state.ts. */
export function pickCover(id: string) {
  openPicker('cover', id, 'image/*');
}

/** The header is asked before any decode: a small file that declares 65535 x
 *  65535 is a question, not a draw. */
async function pixelsAllowed(file: File) {
  const px = await pixelCrossing(file).catch(() => null);
  return !px || allow(fileKey(file), `${file.name} - ${mb(file.size)}`, [px], 'Use it');
}

/** Attach a chosen picture. Checks decodability — accept="image/*" lets through HEIC/RAW.
 *  Exported for tests/cover-budget.test.js. */
export async function applyCover(id: string, file: File) {
  if (classify(file) !== 'image') {
    toast(`${file.name} is not a picture`, 'error');
    return;
  }
  if (!(await pixelsAllowed(file))) return;
  const { decodable } = await measureSize('image', file);
  if (!decodable) {
    toast(`This browser cannot draw ${file.name}`, 'error');
    return;
  }
  setItemCover(id, await addFile(file));
  toast('Picture set');
}

/** A drop less the files `gone` names, those in its folders too. A folder emptied by it goes. */
function without(files: Incoming[], gone: (f: File) => boolean): Incoming[] {
  return files.flatMap((f): Incoming[] => {
    if (isFile(f)) return gone(f) ? [] : [f];
    if (!('entries' in f)) return [f];
    const entries = f.entries.filter(e => !gone(e.file));
    return entries.length || !f.entries.length ? [{ ...f, entries }] : [];
  });
}

/** Files into items around `centre`. A lone .mbrd opens as a board. */
export async function importFiles(
  incoming: Incoming[],
  centre: Point,
  { avoidOverlap = false, truncated = false, replace = null, whole = null, counted = false, meta = null }:
    {
      /** What each card carries beside what its file says. */
      meta?: ItemMeta | null,
      avoidOverlap?: boolean, truncated?: boolean, replace?: Replace | null,
      /** Part of a drop whose size was asked about already. */
      counted?: boolean,
      /** The whole of a `truncated` drop, walked again with no cap. */
      whole?: (() => Promise<Incoming[]>) | null,
    } = {},
): Promise<Item[]> {
  let files = incoming.filter(f => f && (!isFile(f) || f.size > 0 || f.type));
  if (!files.length) return [];
  const same = onThisBoard();

  // A .mbrd or a JSON Canvas is a board, not content; the rest of a canvas
  // drop is read as its files. Not out of an archive: Unzip wants cards here.
  const canvases = replace ? [] : files.filter((f): f is File => isFile(f) && looksLikeCanvas(f));
  // A PureRef file is a board of pictures; whatever came with it lands as usual.
  const purs = replace ? [] : files.filter((f): f is File => isFile(f) && looksLikePur(f));
  /** The boards of this drop, and the files a canvas took. */
  const landed = new Set<File>([...canvases, ...purs]);
  if (landed.size) {
    const beside = files.flatMap(f => isFile(f) ? { file: f, path: f.webkitRelativePath || f.name }
      : 'entries' in f ? f.entries.map(e => ({ file: e.file, path: `${f.name}/${e.path}` })) : [])
      .filter(c => !looksLikeCanvas(c.file));
    for (const c of canvases) for (const used of await importCanvas(c, beside)) landed.add(used);
    for (const p of purs) await importPur(p);
    files = without(files, f => landed.has(f));
    if (!files.length || !(await same())) return [];
  }
  const sole = files.length === 1 ? files[0] : null;
  if (!replace && sole && isFile(sole) && looksLikeMbrd(sole)) {
    await openOrMergeFile(sole);
    return [];
  }
  // Several boards in one drop cannot all be opened, and as file cards they
  // are nothing anybody wanted: offered as merges, each into this board.
  const boards = replace ? [] : files.filter((f): f is File => isFile(f) && looksLikeMbrd(f));
  if (boards.length && confirmImport) {
    const answer = await confirmImport({
      title: `Merge ${boards.length} boards?`,
      body: `${boards.length === 1 ? boards[0].name : `${boards.length} board files`} would be folded into this board, `
        + 'each beside what is here, each its own undo step.',
      go: 'Merge them', cancel: 'Add as files',
    });
    if (answer === 'go') {
      for (const f of boards) await mergeBoardFile(f);
      files = files.filter(f => !isFile(f) || !boards.includes(f));
      if (!files.length) return [];
    }
  }

  // A cut walk is walked again on "take all": files past the cap were never
  // read. Asked before fonts and large files are sorted out.
  let trimmed = !counted && (truncated || files.length > MAX_FILES);
  if (trimmed) {
    const wanted = files.length;
    const keepAll = await allow(
      `count:${wanted}`,
      `${wanted > MAX_FILES ? wanted : 'More than ' + MAX_FILES} files at once.`,
      [{
        ceiling: 'file-count',
        what: `This is ${wanted > MAX_FILES ? wanted : 'more than ' + MAX_FILES} files, past the `
          + `${MAX_FILES} taken at once. Declining brings in the first ${MAX_FILES}.`,
      }],
      'Take all of them',
    );
    if (!keepAll && files.length > MAX_FILES) files = files.slice(0, MAX_FILES);
    if (keepAll) {
      trimmed = false;
      if (truncated && whole) {
        // Another walk hands out new File objects for the same files.
        const known = new Set([...landed].map(f => `${fileKey(f)}:${f.lastModified}`));
        files = without((await whole()).filter(f => f && (!isFile(f) || f.size > 0 || f.type)),
          f => known.has(`${fileKey(f)}:${f.lastModified}`));
      }
    }
  }

  // Fonts are board settings, not content. Announced via bus — ui/fonts.ts handles registration.
  const isFont = (f: Incoming): f is File => isFile(f) && FONT_EXTS.has(extOf(f.name));
  const fonts = files.filter(isFont);
  if (fonts.length) {
    bus.emit('fonts:add', fonts);
    files = files.filter(f => !isFont(f));
    if (!files.length) return [];
  }

  // Asked before anything is read - see missingHashes(). Not for Unzip and
  // Open, whose files are a card's own contents rather than somebody's fix.
  const lost = replace ? new Set<string>() : missingHashes();
  // Photographs that can land before they are read (import/fill.ts). Not while a
  // card is missing its file: only the bytes say whether this is that file.
  const quick: ReadonlyMap<File, Quick> = lost.size ? new Map() : await quickPhotos(files.filter(isFile));
  // Whatever has to be read first would hold them all up, so it lands after.
  if (quick.size && quick.size < files.length && !replace) {
    const isQuick = (f: Incoming) => isFile(f) && quick.has(f);
    const first = await importFiles(files.filter(isQuick), centre, { avoidOverlap, counted: true });
    if (!(await same())) return first;
    return [...first, ...await importFiles(files.filter(f => !isQuick(f)), centre, { avoidOverlap, counted: true })];
  }

  // One warning for the whole drop if anything is over warnBytes.
  // After .mbrd and font extraction — those are not imported as content.
  const big = files.filter((f): f is File => isFile(f) && (f.size || 0) > IMPORT_LIMITS.warnBytes);
  // Declined by the user rather than refused by the app. Counted from here
  // because the large-file answer below is the first thing that can skip one.
  let overBudget = 0;
  if (big.length && confirmImport) {
    const rest = files.length - big.length;
    const answer = await confirmImport({
      title: big.length === 1 ? 'Large file' : 'Large files',
      // Name+size for one file, count for several. When there is something else
      // in the drop, say what declining leaves behind — the button skips rather
      // than cancels, and that is not what a Cancel usually means.
      body: (big.length === 1
        ? `${big[0].name} is ${mb(big[0].size)}.`
        : `${big.length} files are over ${mb(IMPORT_LIMITS.warnBytes)}.`)
        + (rest ? ` The other ${rest === 1 ? 'file comes' : rest + ' come'} in either way.` : ''),
      go: 'Import',
      cancel: big.length === 1 ? 'Skip it' : 'Skip them',
    });
    // Declining skips the large files, not the drop: one heavy file in a folder
    // of two hundred must not throw the other hundred and ninety-nine away.
    // Calling off the whole import is the Cancel on the busy strip below.
    if (answer !== 'go') {
      const skip = new Set<Incoming>(big);
      files = files.filter(f => !skip.has(f));
      overBudget += big.length;
    }
  }

  // Byte budget: the memory boundary (the 500-file cap is UX only). Sequential —
  // budget questions must be answered one at a time. See import/budget.ts.
  const budget = makeByteBudget();
  const keep: Incoming[] = [];
  // Cancel button on the busy strip: during the scan it takes the whole import,
  // during the read it stops starting new files and keeps what finished.
  const control = new AbortController();
  let cancelled = false;
  // The strip goes up before pixelCrossing(), which takes seconds on a phone
  // with many files; it is relabelled for the read.
  const job = busy(files.length > 1 ? `Checking ${files.length} files` : 'Checking',
    files.length > 1 ? { onCancel: () => { cancelled = true; control.abort(); } } : {});
  let scanned = 0;
  for (const f of files) {
    // Nothing has landed yet, so cancelling here means none of it.
    if (control.signal.aborted) { keep.length = 0; break; }
    if (!isFile(f) && 'entries' in f) {
      const total = f.entries.reduce((n, e) => n + e.file.size, 0);
      const largest = f.entries.reduce((n, e) => Math.max(n, e.file.size), 0);
      const over = [
        ...budget.check(largest).filter(c => c.ceiling === 'file-bytes'),
        ...budget.check(total).filter(c => c.ceiling === 'batch-bytes'),
      ];
      if (!over.length || await allow(fileKey({ name: f.name, size: total }), `${f.name} - ${mb(total)}`, over)) {
        budget.charge(total);
        keep.push(f);
      } else {
        overBudget++;
      }
      continue;
    }
    // Read later, one at a time and inside every ceiling, so there is nothing to ask.
    if (!isFile(f) || quick.has(f)) { keep.push(f); continue; }
    job.step(++scanned, files.length);
    const reasons = budget.check(f.size || 0);
    // Decode-bomb check from header dimensions, folded into the same question.
    const px = await pixelCrossing(f).catch(() => null);
    if (px) reasons.push(px);
    if (!reasons.length || await allow(fileKey(f), `${f.name} - ${mb(f.size || 0)}`, reasons)) {
      budget.charge(f.size || 0);
      keep.push(f);
    } else {
      overBudget++;
    }
  }
  files = keep;
  if (!files.length) {
    job.end();
    budget.release();
    if (cancelled) { toast('Import stopped'); return []; }
    // Not an error — every file was described and the user declined.
    toast(overBudget ? 'Nothing imported' : 'Those files are too large to import', overBudget ? '' : 'error');
    return [];
  }
  // Same strip, second half. step() resets the count so the scan's full bar
  // does not stand there looking finished until the first file is read.
  job.label(files.length > 1 ? `Reading ${files.length} files` : 'Reading');
  job.step(0, files.length);

  // Bounded work pool (IMPORT_WORKERS at a time). Results land by index
  // so the arrangement sees file order, not completion order.
  const prepared: (Draft | null)[] = new Array(files.length).fill(null);
  /** The cards of this drop that land before their files are read. */
  const unread = new Map<Draft, Quick>();
  const failed: string[] = [];
  // Undecodable photos that fell back to named cards — counted for one final toast.
  const stats = { undecodable: 0 };
  let firstError: unknown = null;
  let next = 0;
  // How many started (not finished) — workers finish out of order.
  let settled = 0;
  const worker = async () => {
    for (;;) {
      if (control.signal.aborted) return;
      const i = next++;
      if (i >= files.length) return;
      const file = files[i];
      const photo = isFile(file) ? quick.get(file) : undefined;
      try {
        const draft = photo ? quickDraft(photo) : await prepareOne(file, stats, failed);
        if (photo) unread.set(draft, photo);
        prepared[i] = draft;
      } catch (err) {
        console.error('[mbrd] import failed for', file.name, err);
        firstError ??= err;
        failed.push(file.name);
      }
      job.step(++settled, files.length);
    }
  };
  try {
    await Promise.all(
      Array.from({ length: Math.min(IMPORT_WORKERS, files.length) }, worker)
    );
  } finally {
    job.end();
    // Release the byte budget so overlapping imports do not double-count.
    budget.release();
  }
  // Reading may have taken minutes, and the board they were dropped on gone.
  if (!(await same())) return [];
  // A file a card on the board lost, dropped back: that card is healed and no
  // second card is made for it - the person was putting it back, not adding it.
  const found = new Set<string>();
  const drafts = prepared.filter((d): d is Draft => {
    const hash = d?.asset?.hash;
    if (hash && lost.has(hash)) { found.add(hash); return false; }
    return !!d;
  });
  const healed = found.size ? heal(found) : 0;
  if (healed) toast(`Found the file for ${healed} card${healed === 1 ? '' : 's'}`);

  if (cancelled && !drafts.length) {
    toast('Import stopped');
    return [];
  }
  if (meta) for (const d of drafts) d.meta = { ...d.meta, ...meta };
  if (!drafts.length && healed) return [];
  if (!drafts.length) {
    // Show the reason when every file failed the same way (e.g. crypto.subtle
    // missing on plain HTTP).
    const why = String((firstError instanceof Error && firstError.message) || '').slice(0, 80);
    toast(why ? `Nothing could be imported - ${why}` : 'Nothing could be imported', 'error');
    return [];
  }

  const desktop = board.layoutMode !== 'mobile';
  // Unzip keeps the archive's own order on both surfaces.
  if (!desktop && !replace) {
    // Mobile: only reorder, no 2D layout.
    const ordered = mobileOrder(drafts, { name: board.arrangement });
    drafts.length = 0;
    drafts.push(...ordered);
  }
  // "Free" preserves positions, but fresh imports have none — fall back to grid.
  // Unzip and Open spiral out from the card, from the centre in the archive's
  // own order, whatever the board is arranged by.
  const name = replace ? 'spiral' : board.arrangement === 'free' ? 'grid' : board.arrangement;
  if (desktop) {
    const spots = arrange(drafts, {
      name,
      by: replace ? '' : arrangedBy(),
      center: centre,
      spacing: board.settings.spacing,
      // Snapped drops need whole-cell reservations to avoid overlap after rounding.
      cellStep: board.settings.snap ? baseStep() : 0,
      // Every drop and paste flows around what is already there, as near the
      // point as the free room allows. Mobile does this in placeMobileItems().
      // What lands from a card flows round everything but the card it replaces.
      obstacles: landingObstacles(replace?.id),
    });
    drafts.forEach((d, i) => { d.x = spots[i].x; d.y = spots[i].y; });
  } else if (replace) {
    // The Feed reads "As placed" top to bottom and left to right, so a row at
    // the card's own spot, in the archive's order, is the card's place in the
    // column. The other orders put each card where they put any card.
    drafts.forEach((d, i) => { d.x = centre.x + i * 0.01; d.y = centre.y; });
  }

  // Taken in here and not sooner: from this line every one of them is read.
  const held = drafts.flatMap(d => {
    const photo = unread.get(d);
    if (!photo) return [];
    const id = holdPhoto(photo);
    d.asset = { hash: id, embedded: true };
    return [{ id, photo }];
  });
  const added = replace
    ? replaceItem(replace.id, drafts, replace.label)
    : addItems(
      drafts,
      drafts.length > 1 ? `Add ${drafts.length} items` : 'Add item',
      { avoidOverlap: avoidOverlap || board.layoutMode === 'mobile' }
    );
  select(added.map((i: Item) => i.id));

  const verb = cancelled ? 'Stopped, kept' : replace ? replace.verb : 'Added';
  let msg = `${verb} ${added.length} item${added.length === 1 ? '' : 's'}`;
  if (trimmed) msg += ` (capped at ${MAX_FILES})`;
  // "Skipped" — these were declined by the user, not refused by the app.
  if (overBudget) msg += `, ${overBudget} skipped`;
  if (failed.length) msg += `, ${failed.length} failed`;
  // Undecodable photos came in as named cards — info tone, not error.
  if (stats.undecodable && !failed.length) {
    msg += `, ${stats.undecodable} shown as cards (this browser can’t decode ${stats.undecodable === 1 ? 'it' : 'them'})`;
  }
  toast(msg, failed.length ? 'error' : '', summaryAction(failed, added));

  // Layering: import/ cannot touch document, so it announces and ui/ acts.
  bus.emit('imported', added);
  void fillPhotos(held);
  return added;
}

/** Register a thumbnail asset. Returns hash and cutout flag, or null. */
export async function thumbFor(blob: Blob, naturalWidth = 0) {
  const small = await makeThumb(blob, naturalWidth);
  if (!small) return null;
  const hash = await addFile(derivedFile(small.blob, 'thumb'));
  // cutout is measured while the thumbnail is decoded — avoids a second decode.
  return { hash, cutout: small.cutout };
}

/** The ~1024px WebP cards mount (meta.display). Null when the original serves:
 *  small enough, a vector or an animation. */
export async function displayFor(blob: Blob) {
  const made = await shrinkPicture(blob, { maxSide: DISPLAY_SIDE }).catch(() => null);
  if (!made) return null;
  return { hash: await addFile(derivedFile(made.blob, 'display')), blob: made.blob, width: made.width, natural: made.natural };
}

/** A poster frame: the browser's decoder, else ffmpeg (30 MB, on demand) for
 *  H.265 or blank canvases. Null on any failure. */
async function posterFor(file: File, decodable: boolean | undefined) {
  if (decodable) {
    try {
      const frame = await videoFrame(file);
      if (frame) {
        const named = derivedFile(frame.blob, 'poster');
        // The file comes back beside the hash so the caller can cut a thumbnail
        // from it without going to the asset store for bytes it just handed over.
        return { hash: await addFile(named), w: frame.w, h: frame.h, file: named };
      }
    } catch { /* fall through - a clip with no poster is what it was before */ }
    // Fall through to ffmpeg only if the *entire engine* draws blank canvases
    // (videoDrawsBlank()), not just this one clip.
    if (!videoDrawsBlank()) return null;
  }
  try {
    const { firstFrame } = await import('../optimize/media.ts');
    const frame = await firstFrame(file, msg => toast(msg));
    if (!frame) return null;
    // Reject a flat (all-black) poster for decodable clips — storing it would
    // make repair passes skip this card forever.
    if (decodable && await pictureIsFlat(frame)) return null;
    const named = new File([frame], 'poster.' + (frame.type === 'image/png' ? 'png' : 'jpg'),
                           { type: frame.type });
    // Deduplicated like any other asset.
    const [shape, hash] = await Promise.all([measureSize('image', named), addFile(named)]);
    return {
      hash,
      w: shape.measured ? shape.w : 0,
      h: shape.measured ? shape.h : 0,
      file: named,
    };
  } catch {
    return null;
  }
}

/** .ai is a PDF since ~2000 (artwork tucked inside as private data). Pre-2000 EPS-based .ai falls through. */
const isPdf = (file: File) => file.type === 'application/pdf'
  || PDF_EXTS.has(extOf(file.name));

const PDF_EXTS = new Set(['pdf', 'ai']);

/** A file is read and measured, a disk folder has its files filed, and a card already made passes through. */
async function prepareOne(x: Incoming, stats: { undecodable: number }, failed: string[]): Promise<Draft> {
  if (isFile(x)) return prepareFile(x, stats);
  if ('entries' in x) return diskFolderDraft(x, failed);
  return x;
}

/** A folder card, before the arrangement places it. See import/unpack.ts for Open. */
export function folderDraft(name: string, meta: ItemMeta): Draft {
  return { type: 'folder', name, x: 0, y: 0, ...defaultSize('folder'), meta };
}

/**
 * A folder card for a folder inside a dropped folder. Its files are filed as
 * assets now, while the drop can still read them, and the card lists each by
 * path and content id. The leftovers an OS writes into folders are skipped,
 * as they are out of an archive (cleanPath()), and one that cannot be read
 * goes into `failed`; a folder with nothing readable fails itself.
 */
async function diskFolderDraft(folder: DiskFolder, failed: string[]): Promise<Draft> {
  const files: { path: string, hash: string, size: number }[] = [];
  const bad: string[] = [];
  let why: unknown;
  for (const { path, file } of folder.entries) {
    const clean = cleanPath(path);
    if (!clean) continue;
    try {
      files.push({ path: clean, hash: await addFile(file), size: file.size });
    } catch (err) {
      why = err;
      bad.push(`${folder.name}/${clean}`);
    }
  }
  if (bad.length && !files.length) throw why;
  failed.push(...bad);
  return folderDraft(folder.name, { files, count: files.length });
}

/** A decodable picture drawn in place of a file the board cannot draw itself. */
type StandIn = { file: File, hash: string, size: DraftSize };

/** A rendered page or slide as a stand-in. derivedFile() picks the extension from the blob's real type. */
async function fromRaster(
  r: { blob?: Blob | null, w: number, h: number } | null,
  stem: string,
): Promise<StandIn | null> {
  if (!r?.blob) return null;
  const file = derivedFile(r.blob, stem);
  const size = { ...fitToBox('image', r.w, r.h), measured: true, decodable: true };
  return { file, hash: await addFile(file), size };
}

/** A picture file as a stand-in, when this engine can measure it and so draw it. */
async function fromPicture(file: File | null): Promise<StandIn | null> {
  const size = file ? await measureSize('image', file) : null;
  if (!file || !size?.decodable) return null;
  return { file, hash: await addFile(file), size };
}

/** Documents that can give a picture of themselves, tried in order; the first
 *  to answer wins. */
const STAND_INS: { when: (file: File) => boolean, make: (file: File) => Promise<StandIn | null> }[] = [
  // PDF: page one via pdf.js, a dynamic import. Its own .catch rather than
  // asking(): pdf.ts has no ceiling to ask about.
  {
    when: isPdf,
    make: async file => {
      const { firstPageRaster } = await import('./pdf.ts');
      return fromRaster(await firstPageRaster(file).catch(() => null), 'page');
    },
  },
  // Documents with baked-in thumbnails (OOXML, ODF, Krita, PSD, etc.).
  // Pixel-budgeted too - a crafted thumbnail could be a decode bomb. A prior
  // allow on the file itself carries over.
  {
    when: hasBakedPreview,
    make: async file => {
      const baked = await asking(file, l => bakedPreview(file, l));
      const ok = baked && (isAllowed(fileKey(file)) || !(await overPixelBudget(baked)));
      return fromPicture(ok ? baked : null);
    },
  },
  // A deck with no docProps/thumbnail, which is most: import/slide.ts draws the
  // first slide.
  {
    when: file => isDeck(extOf(file.name)),
    make: async file => fromRaster(await asking(file, l => slideOneRaster(file, l)), 'slide'),
  },
  // A Word file, for the same reason: Word bakes a thumbnail in only when "Save
  // preview picture" is on. import/page-one.ts sets page one's text and
  // pictures on a page of the document's own size.
  {
    when: file => isWordDoc(extOf(file.name)),
    make: async file => fromRaster(await asking(file, l => pageOneRaster(file, l)), 'page'),
  },
  // A TIFF, decoded by import/tiff.ts. Even where the browser can draw it (only
  // Safari): the board travels (NOT_PORTABLE in import/preview.ts).
  {
    when: isTiffFile,
    make: async file => fromPicture(await asking(file, l => tiffRaster(file, l))),
  },
];

/** The first stand-in STAND_INS can make for this file, or null. */
async function standIn(file: File): Promise<StandIn | null> {
  for (const { when, make } of STAND_INS) {
    if (!when(file)) continue;
    const made = await make(file);
    if (made) return made;
  }
  return null;
}

/** Classify, measure, hash one file into a Draft. `stats` accumulates soft outcomes for importFiles. */
async function prepareFile(file: File, stats = { undecodable: 0 }): Promise<Draft> {
  // A shortcut becomes the link it names, keeping its filename (the page title).
  if (SHORTCUT_EXTS.has(extOf(file.name))) {
    const url = await shortcutURL(file);
    if (url) {
      const draft = linkDraft(url);
      const stem = file.name.replace(/\.[^.]+$/, '').trim();
      return { ...draft, name: stem || draft.name, x: 0, y: 0 };
    }
  }
  let type = await isSourceCode(file) ? 'text' : classify(file);
  // A document's picture, drawn in its place (see STAND_INS). The original stays
  // asset.hash and this becomes meta.preview; none found, it is a named card.
  const stand = await standIn(file);
  let size: DraftSize | undefined = stand?.size;
  if (stand) type = 'image';
  // Decodable stand-in from an undecodable picture (HEIC, RAW), or the one above.
  let previewHash: string | null = stand?.hash ?? null;
  let previewFile: File | null = stand?.file ?? null;
  // A decode bomb is caught from its header before createImageBitmap()
  // (import/budget.ts). importFiles() already asked; isAllowed() honours a yes.
  // The display copy: undefined is "not asked yet", null is "declined".
  let display: Awaited<ReturnType<typeof displayFor>> | undefined;
  if (size) {
    // Already decided - a stand-in above was found and measured.
  } else if (type === 'image' && !isAllowed(fileKey(file)) && await overPixelBudget(file)) {
    type = 'generic';
    size = defaultSize('generic');
  } else {
    // Measured before layout, so the arrangement reserves the right cell. The
    // display copy first: it needs the same full decode.
    const portable = !NOT_PORTABLE.has(extOf(file.name));
    if (type === 'image' && portable) display = await displayFor(file).catch(() => null);
    size = display
      ? { ...fitToBox('image', display.natural.w, display.natural.h), measured: true, decodable: true, natural: display.natural }
      : await measureSize(type, file);
    // A photo this browser cannot decode (HEIC, JPEG XL, RAW) gets a stand-in if
    // one can be found, and asset.hash stays the original. Also for a format
    // only this browser draws (NOT_PORTABLE in import/preview.ts).
    if (type === 'image' && (!size.decodable || !portable)) {
      // Each null for a file it is not for:
      //   nativePreview   the shell's own decoder, where there is a shell
      //   heifPicture     the HEVC in a .heic, through WebCodecs
      //   embeddedPreview the JPEG the camera baked in
      //   developedRaw    the demosaiced sensor, for a RAW with no preview
      //                   (Samsung .dng)
      const preview = await nativePreview(file)
        ?? await heifPicture(file)
        ?? await asking(file, l => embeddedPreview(file, l))
        ?? await asking(file, l => developedRaw(file, l));
      // preview.ts checks no dimensions: a tiny embedded JPEG can declare
      // 65535x65535.
      const previewOk = preview && !(await overPixelBudget(preview));
      const shot = previewOk ? await measureSize('image', preview) : null;
      // A drawable picture gives way only to a big enough stand-in
      // (PORTABLE_MIN_EDGE); an undrawable one takes any.
      const bigEnough = !!shot?.natural
        && Math.max(shot.natural.w, shot.natural.h) >= PORTABLE_MIN_EDGE;
      if (preview && shot?.decodable && (!size.decodable || bigEnough)) {
        previewFile = preview;
        previewHash = await addFile(preview);
        // Only when the original had no measurement of its own. A decodable
        // HEIC was already measured from the real thing, and the card's shape
        // is the photograph's rather than its preview's.
        if (!size.decodable) size = shot;
      } else if (!size.decodable) {
        type = 'generic';
        size = defaultSize('generic');
        stats.undecodable++;
      }
    }
  }
  const original = await addFile(file);
  /**
   * A HEIC or RAW decoded here: the picture is the card's file and the original
   * is kept at meta.source. Everything else undecodable keeps the original at
   * asset.hash and a stand-in at meta.preview, which older boards also use for
   * HEIC and RAW. Not for the rest: their preview may be a thumbnail.
   */
  const decodedHere = !!previewFile && !!previewHash
    && (HEIC_EXTS.has(extOf(file.name)) || RAW_EXTS.has(extOf(file.name)));
  const hash = decodedHere && previewHash ? previewHash : original;
  // Duration and picture size from the header (import/containers.ts): for AVI,
  // WMV or AC-3 the only answer there is.
  const facts = type === 'video' || type === 'audio'
    ? await mediaFacts(file, extOf(file.name)).catch(() => null)
    : null;
  // Before posterFor(), so the shape is right without the ffmpeg download.
  if (type === 'video' && !size.measured && facts?.width && facts.height) {
    size = { ...size, ...fitToBox('video', facts.width, facts.height), measured: true };
  }
  // Every clip gets a still pulled out of it, because a video card has nothing
  // to show until it is played - on a phone, where the source is held back
  // entirely, that is a black rectangle. See posterFor() below.
  const poster = type === 'video' ? await posterFor(file, size.decodable) : null;
  // The poster gives the shape when measuring failed (an upright phone video).
  if (poster && !size.measured && poster.w && poster.h) {
    size = { ...size, ...fitToBox('video', poster.w, poster.h), measured: true };
  }
  // Embedded cover art, read before the item exists so the card never flashes
  // plain.
  const cover = type === 'audio' && mayHaveArt(file.name)
    ? await asking(file, l => coverArt(file, l)).then(art => art && addFile(art)).catch(() => null)
    : null;
  // The small copy for a zoomed-out board (makeThumb(), canvas/stills.ts), made
  // now rather than for a whole board at once later. From the preview when
  // there is one, and from the poster for a clip.
  const thumbSource = type === 'image' ? (previewFile || file)
    : type === 'video' ? poster?.file || null
    : null;
  // A width hint for makeThumb(), only where `size` describes this file.
  const thumbWidth = type === 'image' && !previewFile ? size.natural?.w || 0 : 0;
  // The baked display copy, for photos only - a video shows its poster, which is
  // already small. From the same source the thumbnail uses (the file, or the
  // preview pulled out of a HEIC/RAW), so an undecodable original still bakes one.
  if (type !== 'image' || !thumbSource) display = null;
  else if (display === undefined || previewFile) display = await displayFor(thumbSource).catch(() => null);
  // And the thumbnail from that copy rather than from the picture again, unless
  // the picture is so tall that the copy is hardly wider than a thumbnail.
  const [from, wide] = display && display.width >= 200 ? [display.blob, display.width] : [thumbSource, thumbWidth];
  const thumb = from ? await thumbFor(from, wide).catch(() => null) : null;
  // Optional keys are assigned, never set to undefined: renderers test
  // `'preview' in meta`.
  const meta: ItemMeta = {
    // What the card's own file is, which for a decoded HEIC or RAW is the
    // WebP rather than the thing that was dropped. origName below still says
    // what that was, and meta.source below still holds its bytes.
    mime: decodedHere ? previewFile!.type : (file.type || ''),
    ext: decodedHere ? extOf(previewFile!.name) : extOf(file.name),
    size: decodedHere ? previewFile!.size : file.size,
    mtime: file.lastModified || 0,
    // Clearing a name gives this back (renameItem). On the item, since the
    // archive carries no filenames.
    origName: file.name,
    // Tells adoptAspect() the size is already right; only unmeasurable media
    // leaves this off and gets resized once it loads.
    sized: !!size.measured,
  };
  // Kept now: Optimize shrinks the file, and its EXIF goes with it.
  const taken = type === 'image' && !stand ? (await photoHead(file).catch(() => null))?.taken : 0;
  if (taken) meta.taken = taken;
  // One slot: an audio card's art or a video's poster.
  if (cover) meta.cover = cover;
  else if (poster?.hash) meta.cover = poster.hash;
  if (thumb) meta.thumb = thumb.hash;
  if (display) meta.display = display.hash;
  // Saved in the .mbrd, so times show where the format cannot be decoded. Not an
  // estimate: that is the engine's (runProbe() in ui/playlist.ts).
  if (facts?.duration && !facts.estimated) meta.duration = facts.duration;
  // A mostly transparent rim is a cut-out: land it with no card ("No card" in
  // the menu changes it).
  if (type === 'image' && !previewFile && thumb?.cutout) meta.bare = true;
  // Never both, and both packed (META_HASH_KEYS in board-model.ts):
  //   source  - asset.hash is the decoded picture; the optimiser may drop this
  //   preview - asset.hash is the original; the card draws this
  if (decodedHere) meta.source = original;
  else if (previewHash !== null) meta.preview = previewHash;
  return {
    type,
    name: file.name,
    // Placeholders: the arrangement fills both before this draft is handed to
    // addItems(), and an absent coordinate reads as the same zero anyway.
    x: 0,
    y: 0,
    w: size.w,
    h: size.h,
    asset: { hash, embedded: true },
    meta,
  };
}

/** One card added and selected. `settle`: just put down, so it lies loose for a
 *  while before it sticks to what is under it (sticky.ts). */
function addOne(draft: Record<string, unknown>, label: string, settle = false) {
  const [item] = addItems([draft], label);
  if (settle) startSettling([item.id]);
  select([item.id]);
  return item;
}

/** A text card with no file. `want` picks a tint, 1..NOTE_TINTS (the Note
 *  flyout); otherwise they cycle. */
export function addNote(centre: Point, text = '', want = 0) {
  text = text.slice(0, NOTE_MAX);
  const size = defaultSize('note');
  // Cycled, not random. Out of range is no answer: the tints are not a scale.
  const asked = Number.isInteger(want) && want >= 1 && want <= NOTE_TINTS ? want : 0;
  const tint = asked
    || board.items.filter(i => i.type === 'note').length % NOTE_TINTS + 1;
  // Settling, or a note added over a photograph is pinned from the first keystroke.
  return addOne({
    type: 'note',
    name: noteNameOf(text || ''),
    x: centre.x, y: centre.y, w: size.w, h: size.h,
    meta: { text, tint },
  }, 'Add note', true);
}

/** A sticker leans this many times --tilt-max: about eight degrees at the
 *  scrapbook end, and it straightens with the board. */
const STICKER_TILT_X = 2.7;

/** --tilt-max in degrees; 1.5 is the token's default, for tests. */
function cardTiltMax(): number {
  if (typeof document === 'undefined') return 1.5;
  const deg = parseFloat(readToken('--tilt-max'));
  return Number.isFinite(deg) ? deg : 1.5;
}

/**
 * A sticker, with no file. It gets a fresh tilt on every drop (never per frame,
 * which would shimmer); `rot` is in GEOM_KEYS, so undo restores it. The tint is
 * the shape's own from the catalogue unless given.
 */
export function addSticker(shape: string, centre: Point, tint?: string) {
  // Non-null on the fallback: DEFAULT_SHAPE is the first catalogue entry's own
  // id, which is what makes it the default - it always resolves.
  const entry = stickerShape(shape) || stickerShape(DEFAULT_SHAPE)!;
  const size = defaultSize('sticker');
  return addOne({
    type: 'sticker',
    name: entry.name,
    x: centre.x, y: centre.y, w: size.w, h: size.h,
    rot: (Math.random() * 2 - 1) * STICKER_TILT_X * cardTiltMax(),
    meta: { shape: entry.id, tint: stickerTint(tint, entry.id) },
  }, 'Add sticker', true);
}

/**
 * The page an embed URL is the embed of, when a provider recognises it.
 *
 * Falls through to the URL itself for everything else, including a provider URL
 * that is already a page - so callers can hand it anything.
 */
function embedPage(url: URL) {
  const spec = embedFor(url);
  if (!spec) return url;
  try { return new URL(spec.page); } catch { return url; }
}

/** A swatch. The hex is its name too (setSwatchHex()). */
export function addSwatch(centre: Point, hex: string = SWATCH_DEFAULT) {
  const value = swatchHex(hex);
  const size = defaultSize('swatch');
  return addOne({
    type: 'swatch',
    name: value.toUpperCase(),
    x: centre.x, y: centre.y, w: size.w, h: size.h,
    meta: { hex: value },
  }, 'Add swatch');
}

/** The board's look as a card. The pictures are chosen now and recorded; the
 *  palette and faces follow the board. */
export function addStyleTile(centre: Point, selected: Set<string> | null = null) {
  const size = defaultSize('style-tile');
  return addOne({
    type: 'style-tile',
    name: 'Style tile',
    x: centre.x, y: centre.y, w: size.w, h: size.h,
    meta: { shots: tilePictures(selected).map(it => it.id) },
  }, 'Add style tile');
}

/** A specimen card for a dropped face (ui/fonts.ts). `family` is the one
 *  document.fonts carries; asset.hash packs the face with the board. */
export function addFontCard(centre: Point, hash: string, family: string) {
  const size = defaultSize('font');
  const [item] = addItems([{
    type: 'font',
    name: family,
    x: centre.x, y: centre.y, w: size.w, h: size.h,
    asset: { hash, family },
  }], 'Add font');
  return item;
}

export function addLink(centre: Point, url: URL) {
  return addOne({ ...linkDraft(url), x: centre.x, y: centre.y }, 'Add link');
}

/** Cascaded, not arranged: the first link lands under the pointer. */
function addLinks(at: Point, urls: URL[]) {
  if (!urls.length) return [];
  const drafts = urls.map((url: URL, i: number) => ({
    ...linkDraft(url),
    x: at.x + i * LINK_STEP.x,
    y: at.y + i * LINK_STEP.y,
  }));
  // A cascade that would land on a card is laid out round the board's cards
  // instead, from the same point, as a file drop is.
  const blocked = landingObstacles();
  if (board.layoutMode !== 'mobile' && drafts.some(d => blocked.some(o => overlaps(d, o)))) {
    const spots = arrange(drafts.map(d => ({ x: d.x, y: d.y, w: d.w, h: d.h })), {
      name: 'grid', center: at, spacing: board.settings.spacing,
      cellStep: board.settings.snap ? baseStep() : 0, obstacles: blocked,
    });
    drafts.forEach((d, i) => { d.x = spots[i].x; d.y = spots[i].y; });
  }
  const made = addItems(
    drafts,
    drafts.length > 1 ? `Add ${drafts.length} links` : 'Add link',
    { avoidOverlap: board.layoutMode === 'mobile' },
  );
  select(made.map((i: Item) => i.id));
  return made;
}

/** Enough that each card's corner and title clear the one beneath it. */
const LINK_STEP = { x: 26, y: -26 };

/** What new cards land clear of. Not ghosts: they leave when content lands. */
function landingObstacles(except?: string) {
  return board.items.filter(it => it.type !== 'ghost' && it.id !== except)
    .map(it => ({ x: it.x, y: it.y, w: it.w, h: it.h }));
}

type Rect = { x: number, y: number, w: number, h: number };
const overlaps = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

// --- drag payload helpers --------------------------------------------------

function hasFiles(dt: DataTransfer | null): dt is DataTransfer {
  return !!dt && [...(dt.types || [])].includes('Files');
}

/** Only text/uri-list: data cannot be read during dragover, and any dragged
 *  selection sets text/plain. */
function hasLink(dt: DataTransfer | null): dt is DataTransfer {
  return !!dt && [...(dt.types || [])].includes('text/uri-list');
}

/** text/uri-list lines ('#' are comments), else text/plain, since some sources
 *  fill only that. All held to linkURL(). */
function urlsFrom(dt: DataTransfer) {
  const raw = (dt.getData('text/uri-list') || dt.getData('text/plain') || '');
  return raw.split(/[\r\n]+/)
    .filter(line => line && !line.startsWith('#'))
    .map(linkURL)
    .filter((url): url is URL => !!url);
}

/** Files from a drop, walking folders where the entries API exists. Exported
 *  for the test of `truncated`. */
export async function filesFrom(dt: DataTransfer) {
  const items = [...(dt.items || [])];
  // Captured now: dt.files is usually emptied after the first await.
  const flat = [...dt.files];
  const folders: DiskFolder[] = [];
  const canWalk = items.length && typeof items[0].webkitGetAsEntry === 'function';
  if (!canWalk) {
    return {
      files: flat, folders, fromFolder: flat.some(file => !!file.webkitRelativePath), truncated: false,
      all: async () => ({ files: flat, folders, more: false }),
    };
  }

  // Taken now, while the drop still hands them out: a DataTransfer is empty
  // once the event returns, and `all` below walks these same entries again.
  const entries = items.map(i => i.webkitGetAsEntry())
    .filter((entry): entry is FileSystemEntry => !!entry);
  const fromFolder = entries.some(entry => entry.isDirectory);
  const first = await walkEntries(entries, MAX_FILES);
  // `truncated` means a file past MAX_FILES was seen; importFiles() cannot tell
  // from a count, since the walk stops at the cap.
  const walked = first.files.length || first.folders.length;
  return {
    files: walked ? first.files : flat,
    folders: first.folders,
    fromFolder,
    truncated: first.more,
    /** The same drop walked with no file cap, for "Take all of them". */
    all: () => walkEntries(entries, Infinity),
  };
}

/** Every file under these entries, up to `cap`. `more` says a file past it was found. */
async function walkEntries(entries: FileSystemEntry[], cap: number) {
  const files: File[] = [];
  const folders: DiskFolder[] = [];
  const walk: Walk = { count: 0, dirs: 0, cap, more: false };
  for (const entry of entries) {
    // A dropped folder spreads its own files over the board, and each folder
    // inside it lands as one folder card holding everything under it.
    if (isDirEntry(entry)) {
      await spreadFolder(entry, files, folders, walk);
    } else {
      const got: DiskFile[] = [];
      await walkEntry(entry, '', got, walk);
      files.push(...got.map(g => g.file));
    }
    if (walk.more) break;
  }
  return { files, folders, more: walk.more };
}

/** Walk bounds: MAX_FILES counts files, so a symlink loop or empty folders
 *  would never trip it, and entries have no identity to remember. */
const MAX_DEPTH = 32;
const MAX_DIRS = 8192;

/** One drop's walk. `more`: a file was seen past `cap` and not read. */
type Walk = { count: number, dirs: number, cap: number, more: boolean };

/** Each child of a directory, in turn, until the walk finds a file past its cap. */
async function eachChild(dir: FileSystemDirectoryEntry, walk: Walk, visit: (child: FileSystemEntry) => Promise<void>) {
  const reader = dir.createReader();
  // readEntries returns at most ~100 per call and must be drained in a loop.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>(res => reader.readEntries(res, () => res([])));
    if (!batch.length) break;
    for (const child of batch) await visit(child);
    if (walk.more) break;
  }
}

/** Every file under an entry, each with its path below `prefix`. */
async function walkEntry(entry: FileSystemEntry, prefix: string, out: DiskFile[], walk: Walk, depth = 0) {
  if (walk.more) return;
  if (isFileEntry(entry)) {
    if (walk.count >= walk.cap) { walk.more = true; return; }
    const file = await new Promise<File | null>(res => entry.file(res, () => res(null)));
    if (file) {
      out.push({ path: prefix + file.name, file });
      walk.count++;
    }
    return;
  }
  if (!isDirEntry(entry)) return;
  if (depth >= MAX_DEPTH || ++walk.dirs > MAX_DIRS) return;
  const below = `${prefix}${entry.name}/`;
  await eachChild(entry, walk, child => walkEntry(child, below, out, walk, depth + 1));
}

/** A folder's own files onto `files`, each subfolder onto `folders` with all
 *  under it. */
async function spreadFolder(dir: FileSystemDirectoryEntry, files: File[], folders: DiskFolder[], walk: Walk) {
  if (++walk.dirs > MAX_DIRS) return;
  await eachChild(dir, walk, async child => {
    const got: DiskFile[] = [];
    if (isDirEntry(child)) {
      if (++walk.dirs > MAX_DIRS) return;
      await eachChild(child, walk, inner => walkEntry(inner, '', got, walk, 2));
      if (got.length) folders.push({ name: child.name, entries: got });
    } else {
      await walkEntry(child, '', got, walk, 1);
      files.push(...got.map(g => g.file));
    }
  });
}


/** The shell decoder's PNG (desktop/native/decode.ts). Null on any failure and
 *  in a browser. */
async function nativePreview(file: File): Promise<File | null> {
  // Checked first: the port reads the whole file. Past about 2 GB arrayBuffer()
  // throws, which is also a null.
  if (!isDesktop()) return null;
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return null;
  }
  const bitmap = await platform.native.decode(bytes, file.name);
  if (!bitmap) return null;
  try {
    // Back to bytes, because everything downstream measures and stores a File.
    // Drawn rather than re-read: the decoder handed back a bitmap, and this is
    // the one place that has a canvas to put it on.
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const stem = file.name.replace(/\.[^.]*$/, '');
    return new File([blob], stem + '.png', { type: 'image/png' });
  } catch {
    return null;
  } finally {
    // The bitmap holds decoded pixels until it is closed, and a board of
    // photographs would otherwise hold every one of them at once.
    bitmap.close();
  }
}

/** Develop a RAW that has no preview; null for anything else. Half-size (see
 *  demosaic()). LibRaw is imported on demand. */
async function developedRaw(file: File, lift: boolean): Promise<File | null> {
  if (!RAW_EXTS.has(extOf(file.name))) return null;
  try {
    const { demosaic } = await import('../optimize/demosaic.ts');
    const made = await demosaic(file, lift, true);
    const stem = file.name.replace(/\.[^.]*$/, '');
    // The name follows the bytes, never the other way round: demosaic() writes
    // a WebP where the canvas will make one and falls back to a JPEG where it
    // will not, and this File is what the card's mime and ext are read from.
    const ext = made.blob.type === 'image/webp' ? '.webp' : '.jpg';
    return new File([made.blob], stem + ext, { type: made.blob.type || 'image/jpeg' });
  } catch (err) {
    // The sensor ceiling is a question for asking() to put; everything else -
    // a format LibRaw will not open, a wasm that would not load - is this
    // path having nothing to offer, and the caller has a grey card behind it.
    if (isOversize(err)) throw err;
    return null;
  }
}

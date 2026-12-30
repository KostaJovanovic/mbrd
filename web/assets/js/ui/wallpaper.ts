// The wallpaper (research/wallpaper-graphics-2026-10-20.md): photos that come
// in part by part from the window's left and right edges, once all of one has
// loaded, chosen and tinted by the board's palette, fixed to the window under
// the paper grain. Only the one a board shows is fetched. On at Softish unless
// turned off, off at Middle and Harsh unless turned on. The arithmetic is
// wallpaper-pieces.ts. A phone gets some of the parts in its corners, or behind
// the Feed's title (wallpaper-phone.ts), and at Full only. This reads the page, owns #wallpaper, and takes a board's
// own pictures in. initWallpaper() wires it; nothing touches document at import.

import { board, bus, commit, setSetting, notUsersBoard } from '../state.ts';
import { oklch, type OKLCh } from '../color.ts';
import { DARK_PAPER } from './pigments.ts';
import { toast } from '../notify.ts';
import { readPref, writePref } from '../prefs.ts';
import { addFile, assetURL, derivedFile, getAsset } from '../storage/assets.ts';
import { currentBoardId, onThisBoard } from '../storage/storage.ts';
import { cutoutPicture, cutoutsNow } from '../storage/cutouts.ts';
import { editCut, type Edited } from './cut-editor.ts';
import { addCutouts } from './cutout-box.ts';
import { keepCut, keepEdit, type Source } from './wallpaper-cut.ts';
import { customLayout, customNumber, edgeShare, entrance, familyOf, FAMILY_ACCENT, kindOf, kindOfPart, nudge, phoneFit, phoneShare, PHONE_ALONG, photoURL, pieceByName, restingAt, tierSwitch, pieceFor, wallpaperTones, PALETTE_PIECE, reach, refit, slideShare, TONES, type Family, type Kind } from './wallpaper-pieces.ts';
import { sameWallpaper } from '../board-schema.ts';
import { PHOTOS, type PhotoPart } from './wallpaper-photos.ts';
import { PHONE, type PhoneEnd, type PhonePart } from './wallpaper-phone.ts';
import { MAX_CUSTOM_PARTS, type Item, type Wallpaper, type WallpaperPart } from '../board-model.ts';
import type { Point } from '../geometry.ts';
import { BASE_ZOOM, carried, onSmallScreen, onTouch, type Viewport } from '../canvas/viewport.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** How long a part takes to leave (.wp-side.is-leaving, wallpaper.css), and the last one's wait after the first, in seconds. */
const LEAVE = 0.5, LEAVE_SPREAD = 0.35;
/** The ids of the filters that tone a board's own picture and tint the photos (see paintTones()). */
const TONE_FILTER = 'wp-tone', TINT_FILTER = 'wp-tint';
/** How much of the board's tones the photos take on: enough to belong, their own colours still theirs. */
const TINT = 0.4;

let host: HTMLElement | null = null;
let funcs: SVGElement[] = [];
/** What is on the edges now, as a key: `green-3`, `custom-1:<hashes>:<tone>`, or ''. */
let shown = '';
/** The sides on screen, so a swap can send exactly those out. */
let sides: HTMLElement[] = [];
/** The board's seed for the pick, read from its library id on each load. */
let seed = '';
let queued = 0;
/** Counts refreshes, so one that awaited a fetch does not undo a newer one. */
let gen = 0;

/** One piece chosen by hand over the palette's pick, as `pink-1` or the
 *  board's own as `custom-1`, or '' for the palette's: from the chooser (ui/wallpaper-picker.ts), and the board's, in
 *  its wallpaper record, so a new board starts from the palette's pick. A name
 *  this version has no piece for reads as the palette's. The tones stay the
 *  palette's either way. */
export function chosenWallpaper(): string {
  const name = board.wallpaper.piece ?? '';
  return pieceByName(name) || customParts(name).length ? name : '';
}

/** The pictures of a board's own wallpaper that are here to be drawn; none for any other name. */
const customParts = (name: string) => (board.wallpaper.customs.find(c => c.n === customNumber(name))?.parts ?? []).filter(part => !!getAsset(part.asset));

/** The 'settings' event this sends is what repaints. A board coloured to match
 *  its piece follows it to the next one, and back to its own colours with none. */
export function setChosenWallpaper(name: string) {
  const was = board.wallpaper;
  // Choosing one is wanting to see it: the tier's switch goes on with it.
  const key = tierSwitch(document.documentElement.dataset.whimsy);
  const next = { ...was, piece: pieceByName(name) || customParts(name).length ? name : null, ...(key && { [key]: true }) };
  if (sameWallpaper(was, next)) return;
  const matched = wallpaperMatched();
  const put = (to: Wallpaper) => {
    // Colours first: the setting's event is what repaints the panel, and its
    // switch reads the colours against the new piece.
    const piece = pieceByName(to.piece ?? '');
    if (matched || wallpaperMatched()) pigment?.match(piece ? FAMILY_ACCENT[piece.family] : null);
    setSetting('wallpaper', to);
  };
  commit('Choose wallpaper', () => put(next), () => put(was));
}

/** The family the board's colours ask for, which the chooser opens on. */
export const wallpaperFamily = (): Family => readTones()?.family ?? 'grey';

/**
 * The look's pigment, handed in by main.ts: ui/appearance.ts cannot be imported
 * here, since settings-schema.ts reaches this module and the panel reaches it.
 * Unwired, nothing matches and the switch does nothing.
 */
type PigmentHooks = { accent: () => string, match: (hex: string | null) => void };
let pigment: PigmentHooks | null = null;

/** Whether the board is in the chosen piece's colours: read off the look, so
 *  the switch cannot disagree with the screen, a reload or an undo included. */
export function wallpaperMatched(): boolean {
  const piece = pieceByName(chosenWallpaper());
  return !!piece && !!pigment && pigment.accent() === FAMILY_ACCENT[piece.family];
}

/** The board in the chosen piece's family's colours, or back out of them. */
export function matchWallpaper(on: boolean) {
  const piece = pieceByName(chosenWallpaper());
  if (on && piece) pigment?.match(FAMILY_ACCENT[piece.family]);
  else if (!on) pigment?.match(null);
}

/** The Debug fold's slider: how solid the pieces are, in percent. Kept on the device, never in a board. */
const OPACITY_KEY = 'mbrd.wallpaper-opacity';
/** The slider's since the page was opened: the benchmark board stores nothing. */
let opacity: number | null = null;
/** What wallpaper.css draws them at with nothing set. */
export const DEFAULT_OPACITY = 70;
export const wallpaperOpacity = () => opacity ?? Number(readPref(OPACITY_KEY, String(DEFAULT_OPACITY)));
const showOpacity = () => host?.style.setProperty('--wp-opacity', String(wallpaperOpacity() / 100));
export function setWallpaperOpacity(percent: number) {
  opacity = percent;
  writePref(OPACITY_KEY, percent);
  showOpacity();
}

export function initWallpaper(viewport: Viewport, hooks?: PigmentHooks) {
  pigment = hooks ?? null;
  host = document.getElementById('wallpaper');
  if (!host) return;
  showOpacity();
  view = viewport;
  view.onChange(vp => {
    placeSides();
    pullAlong(vp);
  });
  host.append(toneFilters());
  const root = document.documentElement;
  new MutationObserver(schedule).observe(root, {
    attributes: true,
    attributeFilter: ['data-whimsy', 'data-palette', 'data-scheme', 'data-amoled', 'data-board-mode', 'data-quality', 'style', 'class'],
  });
  bus.on('settings', (key: unknown) => { if (key === 'wallpaper' || key === 'appearance') schedule(); });
  bus.on('board:load', () => { seed = ''; schedule(); });
  // A swap held while the sidebar covered the screen (swap()) runs once it has
  // slid away, so the pieces come in where they can be seen.
  const panel = document.getElementById('sidebar');
  if (panel) {
    new MutationObserver(() => {
      if (!panel.classList.contains('is-open')) setTimeout(schedule, slideOutMs(panel));
    }).observe(panel, { attributes: true, attributeFilter: ['class'] });
  }
  addEventListener('resize', () => { placeParts(); placeSides(true); }, { passive: true });
  // A phone's corners move at Full only, so they go back to their places on leaving it.
  new MutationObserver(() => placeSides(true)).observe(root, { attributes: true, attributeFilter: ['data-quality'] });
  // The Feed's title is made after this and is not on screen in every lens: placed whenever it gets a size.
  if (typeof ResizeObserver === 'function') titleSize = new ResizeObserver(() => placeParts());
  phoneShaped();
  phoneQuery?.addEventListener('change', schedule);
  schedule();
}

/** One refresh per frame, however many changes asked for it. */
function schedule() {
  if (queued) return;
  queued = requestAnimationFrame(() => { queued = 0; refresh().catch(() => {}); });
}

/**
 * A window the shape of a phone, either way up: taller than 3:5, or wider than
 * 5:3 and no more than 500px high. The pictures go in its corners, and in the
 * Feed behind the title. Matches wallpaper.css.
 */
const PHONE_SHAPE = '(max-aspect-ratio: 3/5), (min-aspect-ratio: 5/3) and (max-height: 500px)';
let phoneQuery: MediaQueryList | null = null;

export function phoneShaped(): boolean {
  if (typeof matchMedia !== 'function') return false;
  phoneQuery ??= matchMedia(PHONE_SHAPE);
  return phoneQuery.matches;
}

/** Whether this device draws a wallpaper at its quality level: a phone does at Full only. A narrow window on a PC is no phone. */
export const wallpaperAllowed = () => !(onTouch() && phoneShaped()) || document.documentElement.dataset.quality === 'full';

/** Whether the pieces belong on screen at all: the current tier's switch is on. */
function wanted(w: Wallpaper) {
  const root = document.documentElement;
  const key = tierSwitch(root.dataset.whimsy);
  return wallpaperAllowed() && !!key && w[key] && (root.dataset.boardMode !== 'mobile' || phoneShaped());
}

let titleSize: ResizeObserver | null = null;

/** Where the pictures go: the window, or on a phone's Feed the box behind its title (ui/feed.ts), which scrolls with it. */
function ground(): HTMLElement | null {
  if (!phoneShaped() || document.documentElement.dataset.boardMode !== 'mobile') return host;
  const title = document.querySelector<HTMLElement>('.feed-art');
  if (title) titleSize?.observe(title);
  return title ?? host;
}

async function refresh() {
  if (!host) return;
  const mine = ++gen;
  const w = board.wallpaper;
  // A look change cross-fades the page's colours for --dur-palette (.is-fading,
  // tokens.css; .is-reshaping for a new tier). The tones follow the fade frame
  // by frame, and the pieces swap at its start, as the colours begin to move:
  // wallpaper.css exempts their transitions from the rule that holds every
  // other one at 0s for the length of it.
  const { classList } = document.documentElement;
  const fading = classList.contains('is-fading') || classList.contains('is-reshaping');
  if (!wanted(w)) { swap('', null); return; }
  const onPhone = phoneShaped(), on = ground();
  // The same picture somewhere else is another key, so a turn of the phone or the Feed swaps it over.
  const where = !onPhone ? '' : on === host ? '@canvas' : '@feed';
  const tones = readTones();
  if (!tones) return;
  paintTones(tones.values);
  if (fading) followFade();
  const own = customParts(w.piece ?? '');
  if (own.length) {
    const group = `${w.piece}:${w.tone}${where}`;
    if (!onPhone && (relay(group, own) || await joinIn(mine, group, own, w.tone))) return;
    if (mine !== gen) return;
    // A phone's corners are picked by where the parts lie, so a move there is another picture.
    const key = `${group}:${own.map(p => p.asset).join()}${onPhone ? JSON.stringify(own) : ''}`;
    if (key === shown || held()) return;
    const parts = await customPhoto(key, own, w.tone, onPhone);
    if (mine !== gen) return;
    swap(parts ? key : '', parts, on);
    if (parts && shown === key) { ownShown = group; ownAs = JSON.stringify(own); }
    return;
  }
  if (!seed) seed = await currentBoardId().catch(() => 'board');
  if (mine !== gen) return;
  const chosen = pieceByName(chosenWallpaper()) ?? paletteDefault() ?? { family: tones.family, n: pieceFor(seed, tones.family) };
  const name = `${chosen.family}-${chosen.n}`;
  const key = name + where;
  if (key === shown || held()) return;
  const parts = await (onPhone ? phonePhoto(key, name) : photo(name));
  if (mine === gen) swap(parts ? key : '', parts, on);
}

/**
 * The palette's own piece (PALETTE_PIECE), while its colours are the sheet's.
 * An inline --accent on :root is Dynamic's or a hand-set pigment, and the
 * family then follows that accent as before.
 */
function paletteDefault() {
  const root = document.documentElement;
  if (root.style.getPropertyValue('--accent')) return null;
  return pieceByName(PALETTE_PIECE[root.dataset.palette ?? ''] ?? '');
}

let following = 0;

/**
 * The tones, every frame of a look change: the colours move without an
 * attribute saying so. A loop of its own rather than a refresh a frame, which
 * would start a new pick each frame and drop the one waiting on its file.
 */
function followFade() {
  if (following) return;
  const step = () => {
    const { classList } = document.documentElement;
    if (!classList.contains('is-fading') && !classList.contains('is-reshaping')) { following = 0; return; }
    const tones = readTones();
    if (tones) paintTones(tones.values);
    following = requestAnimationFrame(step);
  };
  following = requestAnimationFrame(step);
}

/** One moving part of a picture: its image for each side, and where it lies on
 *  the sheet (null on a phone, where `corner` says which end it is part of and
 *  where it lies in that). */
type Corner = { end: PhoneEnd, which: 'foot' | 'top', part: PhonePart };
type Want = { url: string, at: PhotoPart | null, className: string, corner?: Corner, whole?: boolean };
/** `whole`: cut out of one photo with the others, so the zoom moves them as one. `kind`: how it moves, where that is not the picture's. */
type Part = { imgs: HTMLImageElement[], at: PhotoPart | null, corner?: Corner, own?: WallpaperPart, whole?: boolean, kind?: Kind };
/** Part's `whole` for one of a board's own. */
const joined = (own: WallpaperPart, at: PhotoPart) => !at[7] && kindOfPart(own) !== 'own';
/** Where a part lies, and for one of the board's own how it is turned about its middle, and whether it is turned over. */
type Laid = { at: PhotoPart, turn: number, flip: boolean };

/** What is being fetched, so the many refreshes a look change asks for wait on one load. */
let fetching: { key: string, parts: Promise<Part[] | null> } | null = null;

/** A picture's parts with every image decoded, or null when one would not load:
 *  nothing moves before all of it can be drawn. */
function load(key: string, wants: Want[]) {
  if (fetching?.key === key) return fetching.parts;
  const parts = wants.map(({ url, at, className, corner, whole }) => ({
    at,
    corner,
    whole,
    imgs: [0, 1].map(() => {
      const img = document.createElement('img');
      img.className = className;
      img.alt = '';
      img.src = url;
      return img;
    }),
  }));
  const done = Promise.all(parts.flatMap(p => p.imgs.map(img => img.decode()))).then(() => parts, () => null);
  fetching = { key, parts: done };
  // Let go once settled: the elements move into the page, and a failure may be tried again.
  void done.then(() => { if (fetching?.parts === done) fetching = null; });
  return done;
}

const photo = (name: string) => load(name, PHOTOS[name][2].map((at, i) => ({ url: photoURL(name, i), at, className: 'wp-photo', whole: !at[7] })));

/** What a phone shows of a picture, and so all that it fetches: the foot's parts, then the top's. */
const phonePhoto = (key: string, name: string) => load(key, PHONE[name].flatMap((end, n) => end[4].map((part): Want => (
  { url: photoURL(name, part[0]), at: null, className: 'wp-photo', corner: { end, which: n ? 'top' : 'foot', part }, whole: !PHOTOS[name][2][part[0]][7] }))));

/** A board's own wallpaper, laid out once its pictures' shapes are known. The big one is drawn last, so it lies on top. */
async function customPhoto(key: string, own: WallpaperPart[], tone: boolean, onPhone: boolean): Promise<Part[] | null> {
  const loaded = await load(key, own.map(part => ({ url: assetURL(part.asset) || '', at: null, className: ownClass(tone, part) })));
  if (!loaded) return null;
  const { parts, phone } = customLayout(loaded.map(({ imgs: [img] }) => shapeOf(img)), own);
  if (!onPhone) return loaded.map((part, i) => ({ ...part, at: parts[i], own: own[i], whole: joined(own[i], parts[i]), kind: kindOfPart(own[i]) })).reverse();
  return phone.flatMap((end, n) => end[4].map((part): Part => ({
    // The same picture can be at both ends, and an element only in one place.
    imgs: loaded[part[0]].imgs.map(img => { const twin = document.createElement('img'); twin.className = img.className; twin.alt = ''; twin.src = img.src; return twin; }),
    at: null, corner: { end, which: n ? 'top' : 'foot', part }, kind: kindOfPart(own[part[0]]),
  })));
}

/** Whether the editor (ui/wallpaper-editor.ts) is up. */
const editing = () => document.documentElement.classList.contains('is-wallpaper-edit');

/** A name for each part that its element keeps, the same picture used twice told apart by which of them it is. */
function keysOf(parts: readonly WallpaperPart[]): string[] {
  const seen = new Map<string, number>();
  return parts.map(({ asset }) => {
    const n = (seen.get(asset) ?? 0) + 1;
    seen.set(asset, n);
    return `${asset}:${n}`;
  });
}

/**
 * Pictures that have joined the wallpaper on screen brought in on their own, the
 * rest staying where they are: while it is edited, and where every one has a
 * place by hand. False when it is not that, and the whole comes in anew.
 */
async function joinIn(mine: number, group: string, own: readonly WallpaperPart[], tone: boolean): Promise<boolean> {
  if (!ownShown || ownShown !== group || held() || !(editing() || own.every(p => p.at))) return false;
  const keys = keysOf(own), here = new Set(piecesIn(sides[0]).map(piece => piece.dataset.key));
  const fresh = own.map((part, i) => ({ part, key: keys[i] })).filter(({ key }) => !here.has(key));
  const loaded = await load(`${group}+${fresh.map(f => f.key).join()}`, fresh.map(({ part }) => ({ url: assetURL(part.asset) || '', at: null, className: ownClass(tone, part) })));
  // Something newer is on its way, or it could not be read, which the whole then finds out too.
  if (mine !== gen) return true;
  if (!loaded || ownShown !== group) return false;
  const added = sides.flatMap((side, s) => fresh.map(({ key }, i) => {
    const piece = document.createElement('div');
    piece.className = 'wp-piece is-out';
    piece.dataset.key = key;
    piece.append(loaded[i].imgs[s]);
    carried(piece);
    side.append(piece);
    return piece;
  }));
  relay(group, own);
  requestAnimationFrame(() => requestAnimationFrame(() => { for (const piece of added) piece.classList.remove('is-out'); }));
  return true;
}

const ownClass = (tone: boolean, { stock }: WallpaperPart) => (tone ? 'wp-photo is-toned' : stock ? 'wp-photo' : 'wp-photo is-own');
const shapeOf = (img: HTMLImageElement) => img.naturalWidth / (img.naturalHeight || 1);

/** The board's own wallpaper on the edges, as `custom-1:<tone>`, or '', and its parts as they lie there. */
let ownShown = '', ownAs = '';

/**
 * The board's own wallpaper put as `own` says, with the pictures already on the
 * edges: moved, turned, reordered or fewer, and no entrance again. False when it
 * is not the one on screen, or has a picture that is not.
 */
function relay(group: string, own: readonly WallpaperPart[]): boolean {
  // No parts: a built-in one was chosen with the editor up, and comes in by itself.
  if (!ownShown || ownShown !== group || !own.length) return false;
  const as = JSON.stringify(own);
  if (as === ownAs) return true;
  const keys = keysOf(own);
  const here = (side: HTMLElement) => new Map(piecesIn(side).map(piece => [piece.dataset.key, piece]));
  const held = sides.map(here);
  if (!held.length || keys.some(key => !held[0].has(key))) return false;
  const imgs = keys.map(key => held[0].get(key)?.querySelector('img'));
  const { parts } = customLayout(imgs.map(img => (img ? shapeOf(img) : 1)), own);
  sides.forEach((side, s) => {
    const want = keys.map(key => held[s].get(key)).filter(piece => !!piece).reverse();
    // Only when it changes: taking an element out and back ends its entrance.
    if (want.length !== held[s].size || want.some((piece, i) => piece !== side.children[i])) side.replaceChildren(...want);
    want.forEach(piece => { if (own.some(p => p.at)) piece.style.setProperty('--wp-rest', '0deg'); });
  });
  laid = own.map((p, i) => layOwn(parts[i], p)).reverse();
  byHand = own.some(p => p.at);
  if (byHand) rests = laid.map(() => 0);
  shifts.length = laid.length;
  wholes = own.map((p, i) => joined(p, parts[i])).reverse();
  shown =`${group}:${own.map(p => p.asset).join()}`;
  ownAs = as;
  placeParts();
  measure();
  placeSides(true);
  return true;
}

const layOwn = (at: PhotoPart, own?: WallpaperPart): Laid => ({ at, turn: own?.at?.[3] ?? 0, flip: !!own?.flip });

/** Whether any wallpaper is on the edges: the tier's switch may be off. */
export const wallpaperUp = () => !!shown;

/** The board's own wallpaper on screen as the editor needs it (ui/wallpaper-editor.ts): each part with a place of its own, its
 *  shape, its picture on each side, and the px a sheet unit is and its top lies at. Null for any other, and before it has come in. */
export function ownWallpaperOnScreen(): { n: number, parts: (WallpaperPart & { at: [number, number, number, number] })[], shapes: number[], imgs: HTMLImageElement[][], scale: number, top: number } | null {
  const own = customParts(board.wallpaper.piece ?? '');
  if (!own.length || !ownShown.startsWith(`${board.wallpaper.piece}:`) || phoneShaped() || !sides[0]) return null;
  const imgs = sides.map(side => {
    const here = piecesIn(side);
    return keysOf(own).map(key => here.find(piece => piece.dataset.key === key)?.querySelector('img')).filter(img => !!img);
  });
  if (imgs.some(list => list.length < own.length)) return null;
  const shapes = imgs[0].map(shapeOf);
  return { n: customNumber(board.wallpaper.piece), shapes, imgs, scale: fit.scale, top: fit.top, parts: placed(own, shapes) };
}

/** Each part with a place of its own: the one it was given, or else where it is laid out. */
export function placed(own: readonly WallpaperPart[], shapes: readonly number[]): (WallpaperPart & { at: [number, number, number, number] })[] {
  const { parts } = customLayout(shapes, own);
  return own.map((p, i) => ({ ...p, at: p.at ?? [parts[i][0], parts[i][1], parts[i][2], 0] }));
}

/** The parts put as an edit in hand has them, the board not told yet; with none given, back as the board has them. */
export const previewOwnWallpaper = (parts: readonly WallpaperPart[] = customParts(board.wallpaper.piece ?? '')) => { relay(ownShown, parts); };

/** One of the app's own cut-outs as a file. */
export async function stockFile(photo: string, i: number): Promise<File> {
  const res = await fetch(photoURL(photo, i));
  if (!res.ok) throw new Error(`${photo}-${i}: ${res.status}`);
  return new File([await res.blob()], `${photo}-${i}.avif`, { type: 'image/avif' });
}

/** One of them as a part of a board's wallpaper: its bytes go with the board. */
export async function stockPart(photo: string, i: number): Promise<WallpaperPart> {
  const file = await stockFile(photo, i);
  const [x, y, w] = PHOTOS[photo][2][i];
  return { asset: await addFile(file), at: [x, y, w, 0], stock: true, from: `${photo}-${i}` };
}

/** A built-in wallpaper made the board's own to be edited: the record before and after, and the one it was. Until something
 *  is changed it can be let go again, and the first change is undone to `from`. */
let copied: { from: Wallpaper, to: Wallpaper, name: string } | null = null;

/** Make the built-in wallpaper on the edges one of the board's own, with nothing on screen moving. True once the one there is its own. */
export async function ownTheWallpaper(): Promise<boolean> {
  if (ownWallpaperOnScreen()) return true;
  const name = shown, from = { ...board.wallpaper };
  // With one of the board's own chosen, the built-in one is only still on its way out.
  if (!pieceByName(name) || customNumber(chosenWallpaper()) || notUsersBoard()) return false;
  const same = onThisBoard();
  const { scale, top, h: high } = fit;
  const parts = await Promise.all(PHOTOS[name][2].map(async (at, i): Promise<WallpaperPart> => {
    // Tucked past the edges as it is drawn (paintShifts()), which one of the board's own is not.
    const box = reach(at), [x, y, w, turn] = restingAt(at, rests[i] ?? 0);
    const dx = nudge(0, box.left * scale, box.right * scale, Infinity, PULL_MAX), dy = nudge(0, box.top * scale + top, box.foot * scale + top, high, PULL_MAX);
    return { ...await stockPart(name, i), at: [x + dx / scale, y + dy / scale, w, turn] };
  }));
  if (!(await same()) || shown !== name || !sameWallpaper(from, board.wallpaper)) return false;
  // The top one first, where the page has it last.
  const own = parts.reverse(), keys = keysOf(own).reverse();
  const n = Math.max(0, ...from.customs.map(c => c.n)) + 1;
  for (const side of sides) piecesIn(side).forEach((piece, i) => {
    piece.dataset.key = keys[i];
    if (piece.firstElementChild) piece.firstElementChild.className = ownClass(from.tone, own[own.length - 1 - i]);
    // The turn goes from the piece to its picture in one frame, so neither may ease.
    piece.style.setProperty('--wp-time', '0s');
    requestAnimationFrame(() => requestAnimationFrame(() => piece.style.removeProperty('--wp-time')));
  });
  ownShown = `custom-${n}:${from.tone}`;
  ownAs = '';
  setSetting('wallpaper', { ...from, customs: [...from.customs, { n, parts: own }], piece: `custom-${n}` });
  copied = { from, to: board.wallpaper, name };
  return relay(ownShown, customParts(`custom-${n}`));
}

/** The editor is shut: a copy nothing was done to is the built-in one again. */
export function letGoOfCopy() {
  if (copied && sameWallpaper(board.wallpaper, copied.to)) {
    // What is on the edges is the same pictures in the same places, so it is not sent out and in again.
    shown = copied.name;
    ownShown = '';
    byHand = false;
    setSetting('wallpaper', copied.from);
    placeSides();
  }
  copied = null;
}

/** A small seeded generator, so a board's pieces rest the same way every time. */
function seeded(text: string) {
  let s = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) s = Math.imul(s ^ text.charCodeAt(i), 0x85ebca6b);
  return () => {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0;
    return ((s ^ (s >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Whether the sidebar is open over the whole screen, as it is on a phone. A
 * palette, a switch or a board changed from it would otherwise come in under
 * it, unseen, and the pieces wait for it to shut instead (initWallpaper()).
 * Read off the page rather than asked of ui/sidebar.ts, which reaches this
 * module back through the panel.
 */
function underSidebar() {
  return onSmallScreen() && !!document.getElementById('sidebar')?.classList.contains('is-open');
}

/** Whether a swap has to wait for the sidebar. */
const held = () => underSidebar();

/** The sidebar's slide out, the first of its transitions (sidebar.css), in ms. */
function slideOutMs(panel: HTMLElement) {
  const first = getComputedStyle(panel).transitionDuration.split(',')[0]?.trim() ?? '';
  const n = parseFloat(first);
  return Number.isFinite(n) ? (first.endsWith('ms') ? n : n * 1000) : 0;
}

/** Send what is on the edges out, and bring `parts` in on both. */
function swap(key: string, parts: Part[] | null, on: HTMLElement | null = host) {
  if (!on || key === shown) return;
  // Held, not dropped: refresh() asks again when the sidebar has shut.
  if (held()) return;
  shown = key;
  ownShown = '';
  for (const side of sides) {
    side.classList.add('is-leaving', 'is-out');
    setTimeout(() => side.remove(), (LEAVE + LEAVE_SPREAD) * 1000 + 200);
  }
  sides = [];
  if (!parts?.length) return;
  // Each piece's own rest angle, the angle it comes in at and how long it takes:
  // all start together, they land one after another, and then they are still.
  const rand = seeded(seed + key);
  // Eight parts land in about the time of four.
  const step = Math.min(0.32, 1.1 / Math.max(parts.length - 1, 1));
  const wait = Math.min(0.05, LEAVE_SPREAD / Math.max(parts.length - 1, 1));
  const all = kindOf(key.split('@')[0]);
  const motion = parts.map(({ at, corner, own, kind = all }, i) => {
    // A photo cut off at the window's edge has nothing past it, so it rests straight, and one put by hand as it was left.
    const swing = !corner && at?.[7] && !own?.at ? 3.5 : 0;
    const rest = (rand() * 2 - 1) * swing;
    const { from, turn, slow } = entrance(kind, corner ? null : at, i, rand());
    return {
      rest,
      from,
      turn: rest + turn,
      slow,
      dur: 1.1 + (at?.[6] ?? i) * step + rand() * 0.2,
      leave: i * wait,
    };
  });
  const keys = keysOf([...parts].reverse().map(p => p.own ?? { asset: '' })).reverse();
  for (const [s, which] of ['wp-left', 'wp-right'].entries()) {
    const side = document.createElement('div');
    side.className = `wp-side ${which} is-out${phoneShaped() ? ' wp-phone' : ''}`;
    parts.forEach((part, i) => {
      const m = motion[i];
      const item = document.createElement('div');
      if (part.own) item.dataset.key = keys[i];
      item.className = `wp-piece is-${part.kind ?? all}${part.corner?.which === 'top' ? ' is-top' : ''}`;
      item.style.setProperty('--wp-rest', `${m.rest.toFixed(2)}deg`);
      item.style.setProperty('--wp-in', m.from);
      item.style.setProperty('--wp-from', `${m.turn.toFixed(2)}deg`);
      item.style.setProperty('--wp-dur', `${(m.dur * m.slow).toFixed(2)}s`);
      item.style.setProperty('--wp-turn-in', `${(i * step).toFixed(2)}s`);
      item.style.setProperty('--wp-leave', `${m.leave.toFixed(2)}s`);
      item.append(part.imgs[s]);
      // Held whether it moves or not: a layer without it has Chromium sort every card again each frame of a pan.
      carried(item);
      side.append(item);
    });
    // Under the Feed's title and over the paper; #wallpaper holds nothing else.
    on.append(side);
    sides.push(side);
  }
  laid = parts.map(p => p.at && layOwn(p.at, p.own));
  corners = parts.map(p => p.corner ?? null);
  wholes = parts.map(p => !!p.whole);
  byHand = parts.some(p => p.own?.at);
  rests = motion.map(m => m.rest);
  paces = motion.map(m => m.dur * PACE);
  shifts = parts.map(() => 0);
  placeParts();
  measure();
  placeSides(true);
  // Two frames: the first lays the pieces out where they start, the second lets
  // them go, so the transition has a from to run from.
  const enter = sides;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const side of enter) side.classList.remove('is-out');
  }));
}

/** Where each part on the edges lies, in the order of the pieces in a side. */
let laid: (Laid | null)[] = [];
/** Whether somebody put them there (ui/wallpaper-editor.ts), and the angle each rests at. */
let byHand = false;
let rests: number[] = [];
/** Each side's pieces, and what each part covers in px from its own side's edge: kept by placeParts(), so a moving frame reads nothing off the page. */
let drawn: HTMLElement[][] = [];
let boxes: ReturnType<typeof reach>[] = [];
const piecesIn = (side: HTMLElement) => [...side.querySelectorAll<HTMLElement>('.wp-piece')];
/** The same for a phone's. */
let corners: (Corner | null)[] = [];
/** Whether each goes with the others as the board is zoomed (Part's `whole`). */
let wholes: boolean[] = [];

/**
 * Each part put where its picture has it, and its pivot with it. The sheet they
 * are given on (600 by 1000) covers the side's box, so a unit is the larger of
 * the two scales and the sheet is centred vertically.
 */
function placeParts() {
  drawn = sides.map(piecesIn);
  if (corners.some(Boolean)) { placeCorners(); return; }
  for (const side of sides) {
    const w = side.clientWidth, h = side.clientHeight;
    const scale = Math.max(w / 600, h / 1000);
    const top = (h - 1000 * scale) / 2;
    fit = { w, h, scale, top };
    boxes = laid.map(part => {
      const { left, right, top: y0, foot } = part ? reach(part.at, part.turn) : reach([0, 0, 0, 0]);
      return { left: left * scale, right: right * scale, top: y0 * scale + top, foot: foot * scale + top };
    });
    const px = (units: number, from = 0) => `${(units * scale + from).toFixed(1)}px`;
    piecesIn(side).forEach((item, i) => {
      const part = laid[i], img = item.firstElementChild;
      if (part && img instanceof HTMLElement) {
        const { at, turn, flip } = part;
        img.style.rotate = turn ? `${turn}deg` : '';
        img.style.scale = flip ? '-1 1' : '';
        item.style.transformOrigin = `${px(at[4])} ${px(at[5], top)}`;
        img.style.left = px(at[0]);
        img.style.top = px(at[1], top);
        img.style.width = px(at[2]);
        img.style.height = px(at[3]);
      }
    });
  }
}

/** Each part of a phone's picture put in its corner. The box's top padding is the room its buttons take (wallpaper.css). */
function placeCorners() {
  const box = sides[0]?.parentElement;
  if (!box?.clientWidth) return;
  const on = box === host ? 'canvas' : 'feed';
  const room = { w: box.clientWidth, h: box.clientHeight, along: Math.min(innerWidth, innerHeight) * PHONE_ALONG, clear: parseFloat(getComputedStyle(box).paddingTop) || 0 };
  fit = { w: room.w, h: room.h, scale: 1, top: 0 };
  boxes = corners.map(corner => {
    if (!corner) return reach([0, 0, 0, 0]);
    const { k, at } = phoneFit(corner.end, corner.which, on, room), [, x, y, w, h, turn] = corner.part;
    return reach([x * k, at + y * k, w * k, h * k], turn);
  });
  extent = Math.max(...boxes.map(b => b.right));
  for (const side of sides) {
    piecesIn(side).forEach((item, i) => {
      const corner = corners[i], img = item.querySelector('img');
      if (!corner || !img) return;
      const { k, at } = phoneFit(corner.end, corner.which, on, room);
      const [, x, y, w, h, turn, over] = corner.part;
      item.style.transformOrigin = `0 ${(at + (y + h / 2) * k).toFixed(1)}px`;
      img.style.left = `${(x * k).toFixed(1)}px`;
      img.style.top = `${(at + y * k).toFixed(1)}px`;
      img.style.width = `${(w * k).toFixed(1)}px`;
      img.style.height = `${(h * k).toFixed(1)}px`;
      img.style.rotate = turn ? `${turn}deg` : '';
      img.style.scale = over === 2 ? '-1 1' : over ? '1 -1' : '';
    });
  }
}

let view: Viewport | null = null;
/** A side's width and height, the art's px per sheet unit and where the sheet's top lies, kept by placeParts() so a zoom frame reads no layout. */
let fit = { w: 0, h: 0, scale: 1, top: 0 };
/** How far in the art on the edges reaches at rest, in the sheet's units; in px on a phone, from placeCorners(). */
let extent: number | null = null;

/** The art's farthest x across its parts, each turned to its rest angle about its pivot. */
function measure() {
  if (corners.some(Boolean)) return;
  let far = -Infinity;
  laid.forEach((part, i) => {
    if (!part) return;
    const { at: [x, y, w, h, px, py], turn } = part;
    const { left, right, top, foot } = reach([x, y, w, h], turn);
    const rest = (rests[i] ?? 0) * Math.PI / 180, cos = Math.cos(rest), sin = Math.sin(rest);
    for (const cx of [left, right]) for (const cy of [top, foot]) far = Math.max(far, px + (cx - px) * cos - (cy - py) * sin);
  });
  extent = Number.isFinite(far) ? far : null;
}

/**
 * The parts slid along so the art takes as much of the window as the zoom
 * gives it (edgeShare()), each by its own reach (slideShare()): out past the edge as the board is zoomed in, back
 * in as it is zoomed out, but never further in than where the piece is drawn
 * to sit, so zoomed out each piece reaches as far as its own drawing does.
 * At Full they glide there as they came in, all starting at once and landing
 * one after another; `snap` (new pieces, a resize) and every other tier put
 * them there at once.
 */
function placeSides(snap = false) {
  if (!view || !sides.length) return;
  let to = 0;
  if (!still()) {
    far = extent === null ? fit.w : extent * fit.scale;
    const zoom = view.zoom / BASE_ZOOM;
    // One laid out by hand reaches as far in as it was put, the board zoomed out.
    // The viewport's width for the reason in pullAlong().
    const whole = byHand ? Math.max(view.width, far / edgeShare(0)) : view.width;
    to = phoneShaped() ? (phoneShare(zoom) - 1) * far : Math.min(edgeShare(zoom) * whole - far, 0);
  }
  if (snap || !glides() || still()) {
    if (!snap && target === to && !gliding) return;
    cancelAnimationFrame(gliding);
    gliding = 0;
    target = to;
    shifts = Array.from(shifts, (_, i) => aim(i));
    pulls = [];
    strain = { x: 0, y: 0 };
    paintShifts();
    return;
  }
  if (target === to) return;
  target = to;
  startGlide();
}

function startGlide() {
  if (!gliding) { lastFrame = performance.now(); gliding = requestAnimationFrame(glide); }
}

/** Where the board last was, and how far a pan has pulled on the parts, in px: it drains away as fast as PULL_FADE says. */
let was = { x: 0, y: 0, zoom: 0 };
let strain = { x: 0, y: 0 };
/** How far each part is pulled and how fast it moves, as a spring. */
let pulls: { x: number, y: number, vx: number, vy: number }[] = [];
/** The most a part is pulled, in px, and the seconds a pan's pull takes to drain. */
const PULL_MAX = 16;
const PULL_FADE = 0.12;

/** A pan pulls the parts along with the board, and they spring back as it slows. At Full only, and not while they are edited. */
function pullAlong(vp: Viewport) {
  const dx = (was.x - vp.pan.x) * vp.zoom, dy = (vp.pan.y - was.y) * vp.zoom, zoomed = was.zoom !== vp.zoom;
  was = { x: vp.pan.x, y: vp.pan.y, zoom: vp.zoom };
  // A zoom moves the pan too, and a jump is another place, not a pull. The
  // viewport's width, not innerWidth, which lays the page out again on every
  // frame of a pan, the board having just moved: 150ms a pan on a Galaxy S10.
  if (zoomed || !(dx || dy) || Math.hypot(dx, dy) > vp.width / 2) return;
  if (!sides.length || still() || !glides() || editing() || !(phoneShaped() ? phoneShare : edgeShare)(vp.zoom / BASE_ZOOM)) return;
  strain.x += dx;
  strain.y += dy;
  startGlide();
}

/** Each part's shift on screen, in px, in the order of the pieces in a side. */
let shifts: number[] = [];
/** How each part follows the zoom: its time constant, in seconds. */
let paces: number[] = [];
/** The shift the zoom asks for of the part that reaches farthest in, that reach in px, and so each one's own. */
let target = 0;
let far = 0;
const aim = (i: number) => target * slideShare(!wholes[i], boxes[i]?.right ?? far, far);
let gliding = 0;
let lastFrame = 0;
/** The share of its entrance's length that is a part's time constant: 0.09s to 0.2s behind the zoom, felt but not waited for. */
const PACE = 0.08;
let stillMotion: MediaQueryList | null = null;

function glides() {
  stillMotion ??= matchMedia('(prefers-reduced-motion: reduce)');
  return document.documentElement.dataset.quality === 'full' && !stillMotion.matches;
}

/** Whether the parts stay where they are drawn: behind the Feed's title, and in a phone's corners below Full. */
const still = () => phoneShaped() && (document.documentElement.dataset.boardMode === 'mobile' || !glides());

/** Each frame closes the same share of what is left, so a wheel step eases out and a pinch, which asks anew every frame, is followed with no restart. */
function glide(now: number) {
  // A frame's stamp can come before the performance.now() that started the glide.
  const dt = Math.min(0.064, Math.max(0, now - lastFrame) / 1000);
  lastFrame = now;
  let resting = true;
  shifts.forEach((shift, i) => {
    const to = aim(i), next = shift + (to - shift) * (1 - Math.exp(-dt / (paces[i] ?? 0.1)));
    // The last pixel lands at once: an exponential's tail creeps on for seconds unseen.
    shifts[i] = Math.abs(to - next) < 0.75 ? to : next;
    if (shifts[i] !== to) resting = false;
  });
  if (spring(dt)) resting = false;
  paintShifts();
  gliding = resting ? 0 : requestAnimationFrame(glide);
}

/** One frame of every part's pull, each at its own stiffness and share of it; whether any still moves. */
function spring(dt: number): boolean {
  strain.x *= Math.exp(-dt / PULL_FADE);
  strain.y *= Math.exp(-dt / PULL_FADE);
  if (Math.hypot(strain.x, strain.y) < 0.5) strain = { x: 0, y: 0 };
  // The same room whichever way it is pulled: x / (x + 80) of the most there is.
  const long = Math.hypot(strain.x, strain.y), most = PULL_MAX / (long + 80);
  let moving = !!long;
  pulls = shifts.map((_, i) => {
    const p = pulls[i] ?? { x: 0, y: 0, vx: 0, vy: 0 };
    const share = most * (1 - (i % 3) * 0.2), w = 1.6 / (paces[i] ?? 0.1);
    // Quarter steps, so a long frame cannot throw a stiff one.
    for (let n = 0, h = dt / 4; n < 4; n++) {
      p.vx += ((strain.x * share - p.x) * w * w - 1.2 * w * p.vx) * h;
      p.vy += ((strain.y * share - p.y) * w * w - 1.2 * w * p.vy) * h;
      p.x += p.vx * h;
      p.y += p.vy * h;
    }
    if (long || Math.hypot(p.x, p.y) > 0.05 || Math.hypot(p.vx, p.vy) > 1) { moving = true; return p; }
    return { x: 0, y: 0, vx: 0, vy: 0 };
  });
  return moving;
}

/** `translate` and not the transform, which is the entrance's and the rest angle's. */
function paintShifts() {
  // The board's own are left where they were put, so one set against an edge only moves out over it.
  const tuck = ownShown || still() ? 0 : PULL_MAX;
  drawn.forEach((pieces, s) => pieces.forEach((piece, i) => {
    const box = boxes[i], pull = pulls[i];
    let x = shifts[i] ?? 0, y = 0;
    if (box) {
      // The right side is the left one mirrored, so the same pull is the other way there.
      x += nudge((s ? -1 : 1) * (pull?.x ?? 0), box.left, box.right, Infinity, tuck);
      y = nudge(pull?.y ?? 0, box.top, box.foot, fit.h, tuck);
    }
    piece.style.translate = x || y ? `${x.toFixed(2)}px ${y.toFixed(2)}px` : '';
  }));
}

// ---------------------------------------------------------------------------
// Tones
// ---------------------------------------------------------------------------

let probeCanvas: CanvasRenderingContext2D | null = null;

/**
 * Where a look change is taking a token: the end of the transition fading it
 * on :root (its colours are registered, tokens.css, so the fade is a
 * CSSTransition of its own), or '' when none is running or it cannot be read.
 */
function headingTo(token: string): string {
  for (const anim of document.documentElement.getAnimations()) {
    if (!(anim instanceof CSSTransition) || anim.transitionProperty !== token) continue;
    if (!(anim.effect instanceof KeyframeEffect)) continue;
    const frames = anim.effect.getKeyframes();
    const end = frames[frames.length - 1]?.[token];
    if (typeof end === 'string' && end) return end;
  }
  return '';
}

/**
 * A token as OKLCh, whatever syntax the sheet wrote it in: the canvas resolves
 * it. `settled` asks for where a running fade is going rather than where it is.
 */
function readColour(token: string, settled = false): OKLCh | null {
  let css = settled ? headingTo(token) : '';
  if (!css) {
    const probe = document.createElement('span');
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    css = getComputedStyle(probe).color;
    probe.remove();
  }
  probeCanvas ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probeCanvas || !css) return null;
  probeCanvas.clearRect(0, 0, 1, 1);
  probeCanvas.fillStyle = '#000';
  probeCanvas.fillStyle = css;
  probeCanvas.fillRect(0, 0, 1, 1);
  try {
    const [r, g, b] = probeCanvas.getImageData(0, 0, 1, 1).data;
    return oklch(r, g, b);
  } catch {
    return null;
  }
}

function readTones() {
  const { scheme, amoled, whimsy } = document.documentElement.dataset;
  // On AMOLED's black the pieces keep the dark sheet's tones: its lightness, and its
  // colour, which --rule still has.
  const rule = amoled === undefined ? null : readColour('--rule');
  const paper = rule ? { ...rule, L: DARK_PAPER[Number(whimsy ?? 1)] } : readColour('--paper');
  const accent = readColour('--accent');
  if (!paper || !accent) return null;
  const dark = scheme === 'dark';
  // The tones follow the fade frame by frame; the family is the one it is
  // heading for, so the pieces can swap as it starts rather than as it ends.
  const family = familyOf(readColour('--accent', true) ?? accent);
  // --control, not the accent: they are one colour, but Neutral's blue would dye its magnolias.
  return { family, values: wallpaperTones(paper, readColour('--control') ?? accent, dark) };
}

/** The tones into the filters. */
function paintTones(values: Record<string, string>) {
  // Dark to light, so a picture's shadows land on tone 5 and its highlights on hi.
  const ramp = [...TONES].reverse().map(t => values[t]);
  for (const [i, fn] of funcs.entries()) {
    const c = (i % 3) * 2;
    const table = ramp.map(h => (parseInt(h.slice(1 + c, 3 + c), 16) / 255).toFixed(3)).join(' ');
    // Written only when it changes: each write has the browser filter every picture again.
    if (fn.getAttribute('tableValues') !== table) fn.setAttribute('tableValues', table);
  }
}

/** The filters: a board's own picture in the tones outright, the photos with a
 *  share of them over their own colours, and the editor's two outlines. */
function toneFilters(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'wp-defs');
  svg.setAttribute('aria-hidden', 'true');
  funcs = [];
  svg.append(toneFilter(TONE_FILTER, 1), toneFilter(TINT_FILTER, TINT), outlineFilter('wp-over', 0.12, 0.05), outlineFilter('wp-on', 0.15, 0.03));
  return svg;
}

const svgEl = (name: string, attrs: Record<string, string>) => {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
};

/**
 * A line of the accent round a picture's own shape, for the editor. A soft shadow in the photograph is not picture. The
 * shape is blurred, and the line is where that is between `near` and `far`: a few px out, round, and past the gaps between petals.
 */
function outlineFilter(id: string, near: number, far: number): SVGElement {
  // Steep enough for a clean edge, and no more, or it would be jagged.
  const cut = (level: number, slope: number, result: string) => {
    const el = svgEl('feComponentTransfer', { in: 'soft', result });
    el.append(svgEl('feFuncA', { type: 'linear', slope: String(slope), intercept: String(0.5 - slope * level) }));
    return el;
  };
  const filter = svgEl('filter', { id, 'color-interpolation-filters': 'sRGB', x: '-0.1', y: '-0.1', width: '1.2', height: '1.2' });
  const solid = svgEl('feComponentTransfer', { in: 'SourceAlpha', result: 'solid' });
  solid.append(svgEl('feFuncA', { type: 'linear', slope: '6', intercept: '-3' }));
  filter.append(
    solid,
    svgEl('feGaussianBlur', { in: 'solid', stdDeviation: '3', result: 'soft' }),
    cut(far, 30, 'outer'),
    cut(near, 13, 'inner'),
    svgEl('feComposite', { in: 'outer', in2: 'inner', operator: 'out', result: 'ring' }),
    svgEl('feFlood', {}),
    svgEl('feComposite', { in2: 'ring', operator: 'in', result: 'line' }),
  );
  const both = svgEl('feMerge', {});
  both.append(svgEl('feMergeNode', { in: 'SourceGraphic' }), svgEl('feMergeNode', { in: 'line' }));
  filter.append(both);
  return filter;
}

/** Greyscale by luminance, each channel mapped through the tones, and that laid over the picture at `share`. */
function toneFilter(id: string, share: number): SVGFilterElement {
  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.id = id;
  // The picture's own box: the default adds a tenth all round for nothing.
  for (const [key, value] of Object.entries({ 'color-interpolation-filters': 'sRGB', x: '0', y: '0', width: '1', height: '1' })) filter.setAttribute(key, value);
  const row = '0.2126 0.7152 0.0722 0 0';
  const transfer = svgEl('feComponentTransfer', { result: 'toned' });
  for (const name of ['feFuncR', 'feFuncG', 'feFuncB']) {
    const fn = svgEl(name, { type: 'table' });
    funcs.push(fn);
    transfer.append(fn);
  }
  filter.append(svgEl('feColorMatrix', { type: 'matrix', values: `${row} ${row} ${row} 0 0 0 1 0` }), transfer);
  if (share < 1) {
    filter.append(svgEl('feComposite', { in: 'toned', in2: 'SourceGraphic', operator: 'arithmetic', k1: '0', k2: String(share), k3: String(1 - share), k4: '0' }));
  }
  return filter;
}

// ---------------------------------------------------------------------------
// The board's own wallpapers
// ---------------------------------------------------------------------------

/** A cut-out out of the box (storage/cutouts.ts) as a part of a wallpaper: its bytes go with the board, and its photo's. */
export async function boxPart(id: string): Promise<WallpaperPart> {
  const row = cutoutsNow().list.find(c => c.id === id), blob = await cutoutPicture(id);
  if (!row || !blob) throw new Error(`cut-out ${id} is gone`);
  const from = row.photo, photo = from && await cutoutPicture(from.id);
  return {
    asset: await addFile(derivedFile(blob, 'wallpaper')), ...(row.flip && { flip: true as const }),
    ...(from && photo && { photo: { asset: await addFile(derivedFile(photo, 'photo')), x: from.x, y: from.y } }),
  };
}

/** A card's picture to cut out, cropped and turned as it is there. */
export function cardSource(item: Item): Source | null {
  const asset = getAsset(item.asset?.hash);
  return asset ? { name: item.name || 'that picture', blob: asset.blob, item } : null;
}

/** Put in the box what this board's own wallpapers have and it has not: they were made before there was a box, or on another device. */
export async function adoptCutouts() {
  if (notUsersBoard()) return;
  const { list, gone } = cutoutsNow(), known = new Set([...list.map(c => c.id), ...gone]);
  // From the last, since each goes in at the front.
  for (const { asset, flip, stock, photo } of board.wallpaper.customs.flatMap(c => c.parts).reverse()) {
    const blob = getAsset(asset)?.blob, whole = getAsset(photo?.asset)?.blob;
    if (stock || !blob || known.has(asset)) continue;
    known.add(asset);
    await keepCut({ blob, flip: !!flip, ...(photo && whole && { photo: { blob: whole, x: photo.x, y: photo.y } }) });
  }
}

/** Pictures cut out into the box and put in the wallpaper being edited, `spot` being where on the sheet when it matters. */
export async function addToWallpaper(asked: readonly Source[], spot?: Point) {
  if (notUsersBoard()) return;
  const same = onThisBoard(), ids = await addCutouts(asked);
  if (editing() && await same()) await putCutouts(ids, spot);
}

/** A new piece's size while editing: the side of a square of its area, in the sheet's units. */
export const NEW_SIDE = 260;

/** Cut-outs put on top of the wallpaper being edited, the rest staying as they are on screen. */
export async function putCutouts(ids: readonly string[], spot: Point = { x: 170, y: 450 }) {
  const same = onThisBoard();
  const parts = await Promise.all(ids.map(async (id, i): Promise<WallpaperPart> => {
    const part = await boxPart(id), img = await createImageBitmap(getAsset(part.asset)!.blob), shape = img.width / img.height;
    img.close();
    // A little off each other, and round again before they are out of the window.
    const w = NEW_SIDE * Math.sqrt(shape), step = 40 * (i % 8);
    return { ...part, at: [spot.x - w / 2 + step, spot.y - w / shape / 2 + step, w, 0] };
  }));
  if (await same()) addPieces(parts);
}

/** Pieces that came in while another was in the hand, or null with none in it. */
let waiting: WallpaperPart[] | null = null;

/** While a piece is dragged the ones that come in wait: the drag is saved with the list it began with. */
export function holdPieces(on: boolean) {
  const came = waiting ?? [];
  waiting = on ? came : null;
  if (!on) addPieces(came);
}

/** Pieces put on top of the wallpaper being edited. */
export function addPieces(parts: readonly WallpaperPart[]) {
  if (waiting) { waiting.push(...parts); return; }
  const { customs, piece } = board.wallpaper, n = customNumber(piece), there = ownWallpaperOnScreen()?.parts ?? customs.find(c => c.n === n)?.parts;
  if (!there || !parts.length) return;
  const all = [...[...parts].reverse(), ...there];
  if (all.length > MAX_CUSTOM_PARTS) { toast(`A wallpaper holds ${MAX_CUSTOM_PARTS} pictures`, 'error'); return; }
  setWallpaper({ ...board.wallpaper, customs: customs.map(c => (c.n === n ? { n, parts: all } : c)) },
    parts.length > 1 ? 'Add wallpaper pictures' : 'Add a wallpaper picture');
}

/** A new wallpaper of cut-outs from the box, and that one on screen. */
export async function makeWallpaper(ids: readonly string[]) {
  if (notUsersBoard()) return;
  const same = onThisBoard(), parts = await Promise.all(ids.slice(0, MAX_CUSTOM_PARTS).map(boxPart));
  if (!(await same())) return;
  const { customs } = board.wallpaper, n = Math.max(0, ...customs.map(c => c.n)) + 1, key = tierSwitch(document.documentElement.dataset.whimsy);
  setWallpaper({ ...board.wallpaper, customs: [...customs, { n, parts }], piece: `custom-${n}`, ...(key && { [key]: true }) }, 'Make a wallpaper');
  if (ids.length > parts.length) toast(`A wallpaper holds ${MAX_CUSTOM_PARTS} pictures, so it has the first ${MAX_CUSTOM_PARTS}`);
}

/** The photo one of the board's own pictures was cut from, as its parts say. */
const photoOf = (hash: string) => board.wallpaper.customs.flatMap(c => c.parts).find(p => p.asset === hash && p.photo)?.photo;

/** Put the brush on one of the board's own pictures (ui/cut-editor.ts): it is changed wherever on the board it is used, and in the box. */
export async function editPicture(hash: string) {
  const cut = getAsset(hash), from = photoOf(hash), photo = getAsset(from?.asset);
  if (notUsersBoard() || !cut) return;
  const same = onThisBoard();
  const made = await editCut(cut.blob, from && photo ? { ...from, blob: photo.blob } : null);
  if (!made) return;
  await keepEdit(hash, made);
  if (await same()) await cutEdited(hash, made);
}

/** A cut-out put right, wherever on this board it is used. */
export async function cutEdited(hash: string, { blob, was, now }: Edited) {
  if (notUsersBoard() || !board.wallpaper.customs.some(c => c.parts.some(p => p.asset === hash))) return;
  const same = onThisBoard(), from = photoOf(hash), asset = await addFile(derivedFile(blob, 'wallpaper'));
  if (!(await same())) return;
  // One cut before photos were kept has itself, as it was, for one from now on.
  const kept = from && getAsset(from.asset) ? { asset: from.asset, x: now.x, y: now.y } : { asset: hash, x: now.x - was.x, y: now.y - was.y };
  setWallpaper({ ...board.wallpaper, customs: board.wallpaper.customs.map(c => ({ n: c.n, parts: c.parts.map(p => (
    p.asset === hash ? { ...p, asset, photo: kept, ...(p.at && { at: refit(p.at, !!p.flip, was, now) }) } : p)) })) }, 'Edit a cut-out');
}

/** Take away one of the board's own wallpapers, the one on screen when none is named; that one gives way to the palette's pick. */
export function removeCustomWallpaper(name = chosenWallpaper()) {
  const n = customNumber(name), { piece } = board.wallpaper;
  if (n) setWallpaper({ ...board.wallpaper, piece: piece === name ? null : piece, customs: board.wallpaper.customs.filter(c => c.n !== n) }, `Remove Custom ${n}`);
}

/** One undo step for any change to the record. */
export function setWallpaper(next: Wallpaper, label: string) {
  const prev = { ...board.wallpaper };
  // The first change to a copy goes back to the built-in one, unless it is still being edited.
  const from = copied && sameWallpaper(prev, copied.to) ? copied.from : prev;
  commit(label, () => setSetting('wallpaper', next), () => setSetting('wallpaper', editing() ? prev : from));
}
